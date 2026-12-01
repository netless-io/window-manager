// One throttled terminal, real YouTube media and room; Chromium CDP Fast 4G.
async (page) => {
  const checks = [], contexts = [], sessions = [], network = [], stallRoutes = [];
  const mediaStallMs = 3000;
  const profile = { name: 'Fast 4G', latency: 60, downloadThroughput: 9 * 1000 * 1000 / 8,
    uploadThroughput: 1.5 * 1000 * 1000 / 8, connectionType: 'cellular4g', offline: false };
  let id, follower, throttled = false;
  const assert = (value, message) => { if (!value) throw Error(message); };
  const ready = async p => {
    await p.waitForFunction(id => window.manager?.queryOne(id)?.appResult?.controller?.youtubePlaybackSync, id, { timeout: 90000 });
    await p.evaluate(id => {
      const c = window.manager.queryOne(id).appResult.controller;
      c.playerContainer.dataset.networkApp = id;
      c.__networkWrites = []; c.__networkSamples = []; c.__networkCalls = []; c.__networkEvents = [];
      const set = c.context.storage.setState.bind(c.context.storage);
      c.context.storage.setState = data => {
        c.__networkWrites.push({ ...data, observedCode: c.player.embed.getPlayerState(), at: performance.now() });
        return set(data);
      };
      const sync = c.youtubePlaybackSync, original = sync.refresh.bind(sync);
      sync.refresh = () => {
        const api = c.player.embed, code = api.getPlayerState(), time = api.getCurrentTime();
        const before = c.__networkSamples.at(-1);
        if (!before || before.code !== code || performance.now() - before.at > 100) {
          c.__networkSamples.push({ at: performance.now(), code, time, expected: c.progressTime / 1000,
            target: c.context.storage.state.youtubePlayback.id, writes: c.__networkWrites.length, phase: sync.phase });
        }
        original();
      };
      c.player.on('statechange', event => c.__networkEvents.push({ code: event.detail.code,
        at: performance.now(), time: c.player.embed.getCurrentTime(), expected: c.progressTime / 1000,
        target: c.context.storage.state.youtubePlayback.id, writes: c.__networkWrites.length }));
      for (const method of ['seekTo', 'setPlaybackRate']) {
        const original = c.player.embed[method].bind(c.player.embed);
        c.player.embed[method] = (...args) => {
          c.__networkCalls.push({ method, value: args[0], at: performance.now() }); return original(...args);
        };
      }
    }, id);
  };
  const frame = async p => (await p.locator(`[data-network-app="${id}"] iframe`).elementHandle()).contentFrame();
  const inspect = p => p.evaluate(id => {
    const c = window.manager.queryOne(id).appResult.controller, a = c.player.embed;
    return { time: a.getCurrentTime(), expected: c.progressTime / 1000, code: a.getPlayerState(), rate: a.getPlaybackRate(),
      target: c.context.storage.state.youtubePlayback, phase: c.youtubePlaybackSync.phase, publisher: c.isYouTubePublisher(),
      writes: c.__networkWrites, samples: c.__networkSamples, calls: c.__networkCalls, events: c.__networkEvents };
  }, id);
  const converge = async (paused, name) => {
    const end = Date.now() + 90000;
    let states, videos;
    while (Date.now() < end) {
      states = await Promise.all([page, follower].map(inspect));
      videos = await Promise.all([page, follower].map(async p => (await frame(p)).evaluate(() => {
        const v = document.querySelector('video');
        return { time: v?.currentTime, paused: v?.paused, ready: v?.readyState };
      })));
      if (states.every(s => s.target.state[0] === paused && s.target.id === states[0].target.id &&
          Math.abs(s.time - s.expected) < 1.5 && s.rate === s.target.rate) &&
          videos.every((v, i) => v.ready >= 2 && v.paused === paused && Math.abs(v.time - states[i].expected) < 1.5)) {
        checks.push({ name, states, videos }); return states;
      }
      await page.waitForTimeout(150);
    }
    throw Error(name + ': actual video did not converge ' + JSON.stringify({ states, videos }));
  };
  const customPlay = p => p.locator(`[data-network-app="${id}"] .custom-plyr-play-button`).click();
  const customSeek = async (p, seconds) => {
    await p.locator(`[data-network-app="${id}"]`).hover();
    const r = await p.locator(`[data-network-app="${id}"] .custom-plyr-progress-slider-container`).boundingBox();
    const duration = await p.evaluate(id => window.manager.queryOne(id).appResult.controller.duration, id);
    await p.mouse.click(r.x + r.width * seconds / duration, r.y + r.height / 2);
  };
  const attachNetwork = async (context, target, label) => {
    const session = await context.newCDPSession(target);
    sessions.push(session);
    await session.send('Network.enable');
    await session.send('Network.setCacheDisabled', { cacheDisabled: true });
    const { name, ...conditions } = profile;
    await session.send('Network.emulateNetworkConditions', conditions);
    const requests = new Set();
    session.on('Network.responseReceived', e => {
      if (/googlevideo\.com/.test(e.response.url)) {
        requests.add(e.requestId); network.push({ terminal: label, type: 'media-response', at: Date.now(), status: e.response.status });
      }
    });
    session.on('Network.dataReceived', e => {
      if (requests.has(e.requestId)) network.push({ terminal: label, type: 'media-bytes', bytes: e.dataLength, at: Date.now() });
    });
    return session;
  };
  const stallMedia = async (context, terminal) => {
    const pattern = /https:\/\/[^/]+\.googlevideo\.com\/videoplayback/;
    let remaining = 2; // The initial audio/video requests; later media flows normally.
    const handler = async route => {
      if (remaining-- <= 0) { await route.continue().catch(() => {}); return; }
      // A controlled media interruption makes >1s recovery repeatable. Keep
      // the Fast 4G profile in place; never stall room signaling or peers.
      network.push({ type: 'injected-media-stall', terminal, ms: mediaStallMs, at: Date.now() });
      await new Promise(resolve => setTimeout(resolve, mediaStallMs));
      await route.continue().catch(() => {});
    };
    await context.route(pattern, handler);
    stallRoutes.push({ context, pattern, handler });
  };
  const restore = async () => {
    for (const { context, pattern, handler } of stallRoutes) await context.unroute(pattern, handler).catch(() => {});
    stallRoutes.length = 0;
    for (const session of sessions) await session.send('Network.emulateNetworkConditions', {
      offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1,
    }).catch(() => {});
    for (const session of sessions) await session.send('Network.setCacheDisabled', { cacheDisabled: false }).catch(() => {});
    for (const session of sessions) await session.detach().catch(() => {});
    sessions.length = 0;
    throttled = false;
  };
  try {
    await page.setViewportSize({ width: 1280, height: 720 });
    const old = await page.evaluate(() => window.manager.queryAll().map(a => a.id));
    await page.getByRole('button', { name: 'YouTube (Plyr)', exact: true }).click();
    await page.waitForFunction(old => window.manager.queryAll().some(a => !old.includes(a.id)), old);
    id = await page.evaluate(old => window.manager.queryAll().find(a => !old.includes(a.id)).id, old);
    await ready(page);
    const context = await page.context().browser().newContext({ viewport: { width: 1280, height: 720 } });
    contexts.push(context); follower = await context.newPage();
    await attachNetwork(context, follower, 'read-only-follower'); throttled = true;
    const url = new URL(page.url()); url.searchParams.set('uid', 'owner-fast4g-student'); url.searchParams.set('writable', '0');
    await follower.goto(url.href); await ready(follower);
    await attachNetwork(context, await frame(follower), 'read-only-youtube-iframe');
    await customPlay(page);
    await converge(false, 'Fast 4G read-only cold playback follows the normal creator');
    await stallMedia(context, 'read-only-follower');
    await customSeek(page, 420);
    let states = await converge(false, 'Fast 4G + media stall: follower catches up after an uncached far seek using real video time');
    const slow = states[1];
    assert(slow.samples.some(s => s.code === 3), 'weak-network scenario never observed actual YouTube buffering');
    assert(slow.samples.some(s => Math.abs(s.time - s.expected) > 1), 'weak-network scenario never required progress correction');
    assert(slow.calls.some(c => c.method === 'seekTo' || c.method === 'setPlaybackRate'), 'follower did not run progress correction');
    assert(!slow.writes.length && !slow.publisher, 'weak-network follower published local buffering or progress');
    checks.push({ name: 'Fast 4G buffering and >1s deviation observed; follower correction emits no room writes',
      bufferingSamples: slow.samples.filter(s => s.code === 3), calls: slow.calls });
    await customPlay(page); await converge(true, 'pause during a Fast 4G session aligns both actual videos');
    await restore();

    // Swap the throttled terminal. The other client remains on its normal network.
    await customPlay(page); await converge(false, 'resume before throttling creator playback');
    await attachNetwork(page.context(), page, 'creator'); throttled = true;
    await attachNetwork(page.context(), await frame(page), 'creator-youtube-iframe');
    await stallMedia(page.context(), 'creator');
    const before = (await inspect(page)).events.length;
    // Real iframe progress input, away from already buffered content.
    await page.bringToFront();
    await page.locator(`[data-network-app="${id}"] iframe`).hover();
    const f = await frame(page), outer = await page.locator(`[data-network-app="${id}"] iframe`).boundingBox();
    const bar = await f.evaluate(() => {
      const r = Array.from(document.querySelectorAll('[role="slider"], .ytp-progress-bar'))
        .map(e => e.getBoundingClientRect()).find(r => r.width > innerWidth / 2 && r.height < 50);
      return { r: r?.toJSON(), w: innerWidth, h: innerHeight, duration: document.querySelector('video').duration };
    });
    assert(bar.r, 'creator native seek bar not available');
    const destination = bar.duration / 3;
    const point = { x: outer.x + (bar.r.x + bar.r.width * destination / bar.duration) * outer.width / bar.w,
      y: outer.y + (bar.r.y + bar.r.height / 2) * outer.height / bar.h };
    assert(await page.evaluate(p => document.elementFromPoint(p.x, p.y)?.tagName, point) === 'IFRAME', 'native seek point covered');
    await page.mouse.click(point.x, point.y);
    await page.waitForFunction(({ id, before }) => window.manager.queryOne(id).appResult.controller.__networkEvents
      .slice(before).some(s => s.code === 3), { id, before }, { timeout: 15000 });
    await page.waitForFunction(({ id, destination }) => Math.abs(window.manager.queryOne(id).appResult.controller.progressTime / 1000 - destination) < 5,
      { id, destination }, { timeout: 90000 });
    const paused = (await inspect(page)).target.state[0];
    states = await converge(paused, 'Fast 4G creator recovers native seek and peers follow its stable actual progress');
    const observations = states[0].events.slice(before), writes = states[0].writes;
    assert(writes.filter(w => w.youtubePlayback?.source === 'native').every(w => [0, 1, 2].includes(w.observedCode)),
      'creator published transport while buffering or unstarted');
    assert(writes.some(w => w.youtubePlayback?.source === 'native'), 'creator recovery never published a native target');
    assert(states[1].writes.length === 0, 'normal follower echoed weak creator recovery');
    checks.push({ name: 'buffering creator emits no transport writes; stable recovery publishes and normal peer follows', observations });
    await restore();
    await converge(paused, 'removing network throttling preserves current room target and actual alignment');
    for (const [p, name] of [[page, 'creator'], [follower, 'student']]) await p.screenshot({ path: `output/playwright/plyr-owner-fast4g-${name}.png` });
    assert(network.some(n => n.type === 'injected-media-stall'), 'no real media request was stalled');
    return { passed: true, profile, mediaStallMs, checks,
      injectedStalls: network.filter(n => n.type === 'injected-media-stall'),
      mediaResponses: network.filter(n => n.type === 'media-response').length,
      receivedMediaBytes: network.filter(n => n.type === 'media-bytes').reduce((a, n) => a + n.bytes, 0) };
  } catch (error) {
    await page.screenshot({ path: 'output/playwright/plyr-owner-fast4g-failure.png' });
    return { passed: false, error: String(error), profile, mediaStallMs, checks, throttled,
      mediaResponses: network.filter(n => n.type === 'media-response').length,
      receivedMediaBytes: network.filter(n => n.type === 'media-bytes').reduce((a, n) => a + n.bytes, 0),
      states: await Promise.all([page, follower].filter(Boolean).map(p => inspect(p).catch(() => null))) };
  } finally {
    await restore();
    for (const context of contexts) await context.close().catch(() => {});
    if (id) await page.evaluate(id => window.manager.closeApp(id), id).catch(() => {});
  }
}
