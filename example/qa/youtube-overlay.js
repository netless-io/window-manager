// Real example E2E: two writable clients and a read-only client, original 0.2.12 sync.
// playwright-cli -s=plyr-top-toolbar run-code --filename example/qa/youtube-overlay.js
async (page) => {
  const checks = [];
  const contexts = [];
  let id;
  let other;
  let viewer;
  let previousFocus;
  const assert = (v, message) => { if (!v) throw Error(message); };
  const inspect = p => p.evaluate(id => {
    const c = window.manager.queryOne(id).appResult.controller;
    return {
      shared: c.playTimeState, expected: c.progressTime / 1000,
      actual: c.player.embed.getCurrentTime(), state: c.player.embed.getPlayerState(),
      ui: c.customControls.ui.querySelector('.custom-plyr-current-time').textContent,
      uiPlaying: c.customControls.ui.querySelector('.custom-plyr-play-button').classList.contains('playing'),
      writes: c.__qaWrites, calls: c.__qaCalls,
    };
  }, id);
  const instrument = p => p.evaluate(id => {
    const c = window.manager.queryOne(id).appResult.controller;
    c.playerContainer.dataset.qaApp = id;
    c.__qaWrites = []; c.__qaCalls = [];
    const set = c.context.storage.setState.bind(c.context.storage);
    c.context.storage.setState = value => { c.__qaWrites.push(value); c.__qaCalls.push({ type: 'storage', value, timestamp: c.calibrationTimestamp }); return set(value); };
    for (const name of ['playVideo', 'pauseVideo', 'seekTo']) {
      const original = c.player.embed[name].bind(c.player.embed);
      c.player.embed[name] = (...args) => { c.__qaCalls.push({ type: name, args }); return original(...args); };
    }
  }, id);
  const ready = async p => {
    await p.waitForFunction(id => {
      const c = window.manager?.queryOne(id)?.appResult?.controller;
      return c?.player?.ready && c.duration > 0 && c.youtubePlayerReady;
    }, id, { timeout: 45000 });
    await instrument(p);
  };
  const actual = async (p, paused, tolerance = 1.5) => {
    await p.waitForFunction(({ id, paused, tolerance }) => {
      const c = window.manager?.queryOne(id)?.appResult?.controller;
      if (!c?.playTimeState || c.playTimeState[0] !== paused) return false;
      const engine = c.player.embed;
      return engine.getPlayerState() === (paused ? 2 : 1) &&
        Math.abs(engine.getCurrentTime() - c.progressTime / 1000) < tolerance;
    }, { id, paused, tolerance }, { timeout: 30000 });
  };
  const geometry = async p => {
    const frame = await (await p.locator(`[data-qa-app="${id}"] iframe`).elementHandle()).contentFrame();
    const inner = await frame.evaluate(() => {
      const r = selector => document.querySelector(selector)?.getBoundingClientRect().toJSON();
      const seek = Array.from(document.querySelectorAll('[role="slider"], .ytp-progress-bar'))
        .map(e => e.getBoundingClientRect()).find(r => r.width > innerWidth / 2 && r.height < 50);
      return { width: innerWidth, height: innerHeight,
        cc: r('.ytmClosedCaptioningButtonButton, .ytp-subtitles-button'),
        settings: r('.player-settings-icon, .ytp-settings-button, button[aria-label*="设置"], button[aria-label*="Settings"]'),
        play: r('.player-control-play-pause-icon, .ytp-play-button'),
        mute: r('.ytdVolumeControlsMuteIconButton, .ytp-mute-button'),
        seek: seek?.toJSON(),
        videoTime: document.querySelector('video')?.currentTime,
      };
    });
    const outer = await p.evaluate(id => {
      const c = window.manager.queryOne(id).appResult.controller;
      return { iframe: c.playerContainer.querySelector('iframe').getBoundingClientRect().toJSON(),
        play: c.playerContainer.querySelector('.youtube-interaction-play').getBoundingClientRect().toJSON(),
        playHidden: c.playerContainer.querySelector('.youtube-interaction-play').hidden,
        layout: c.playerContainer.querySelector('.youtube-interaction-overlay').dataset.layout,
        topControlsOpen: c.playerContainer.querySelector('.youtube-interaction-overlay').dataset.topControlsOpen };
    }, id);
    const point = r => r && ({ x: outer.iframe.x + (r.x + r.width / 2) * outer.iframe.width / inner.width,
      y: outer.iframe.y + (r.y + r.height / 2) * outer.iframe.height / inner.height });
    return { frame, inner, outer, cc: point(inner.cc), settings: point(inner.settings), play: point(inner.play), mute: point(inner.mute), seek: point(inner.seek) };
  };
  const click = (p, point) => p.mouse.click(point.x, point.y);
  const overlayButton = p => p.locator(`[data-qa-app="${id}"] .youtube-interaction-play`);
  const customButton = p => p.locator(`[data-qa-app="${id}"] .custom-plyr-play-button`);
  const newClient = async (uid, writable) => {
    const context = await page.context().browser().newContext({ viewport: { width: 1280, height: 720 } });
    contexts.push(context);
    const p = await context.newPage();
    const url = new URL(page.url());
    url.searchParams.set('uid', uid); url.searchParams.set('writable', String(writable));
    await p.goto(url.href);
    await ready(p);
    return p;
  };
  const captionToggle = async p => {
    const g = await geometry(p);
    assert(g.cc && g.outer.topControlsOpen === 'true', 'top toolbar opening unavailable');
    await p.mouse.move(g.cc.x, g.cc.y);
    const button = g.frame.locator('.ytmClosedCaptioningButtonButton, .ytp-subtitles-button');
    const read = () => button.evaluate(e => ({ pressed: e.getAttribute('aria-pressed'), label: e.getAttribute('aria-label') }));
    const before = await read();
    const writes = (await inspect(p)).writes.length;
    await click(p, g.cc);
    await g.frame.waitForFunction(before => {
      const e = document.querySelector('.ytmClosedCaptioningButtonButton, .ytp-subtitles-button');
      return e && (e.getAttribute('aria-pressed') !== before.pressed || e.getAttribute('aria-label') !== before.label);
    }, before, { timeout: 5000 });
    assert((await inspect(p)).writes.length === writes, 'CC wrote shared state');
    return { before, after: await read() };
  };
  const customSeek = async (p, seconds, drag) => {
    const bar = p.locator(`[data-qa-app="${id}"] .custom-plyr-progress-slider-container`);
    await p.locator(`[data-qa-app="${id}"]`).hover();
    const r = await bar.boundingBox();
    const duration = await p.evaluate(id => window.manager.queryOne(id).appResult.controller.duration, id);
    const target = { x: r.x + r.width * seconds / duration, y: r.y + r.height / 2 };
    if (drag) {
      const handle = await p.locator(`[data-qa-app="${id}"] .custom-plyr-progress-slider-button`).boundingBox();
      await p.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2);
      await p.mouse.down();
      // Preserve the original handle's offset-based algorithm, including its
      // CSS translation. Calculate the pointer endpoint from its captured origin.
      const drag = await p.evaluate(id => {
        const controls = window.manager.queryOne(id).appResult.controller.customControls;
        return { origin: controls.dragStartX, width: controls.ProgressSliderContainer.offsetWidth };
      }, id);
      assert(drag.origin, 'original progress drag did not start');
      await p.mouse.move(drag.origin[0] + drag.width * seconds / duration - drag.origin[1], target.y, { steps: 8 });
      await p.mouse.up();
    } else await click(p, target);
    return p.evaluate(id => {
      const c = window.manager.queryOne(id).appResult.controller;
      const command = c.__qaCalls.filter(v => v.type === 'storage' && v.value.playTimeState).at(-1);
      const state = command.value.playTimeState;
      return { command, submittedPosition: ((state[0] ? state[2] : command.timestamp) - state[1]) / 1000 };
    }, id);
  };
  const synchronizedSnapshot = async (label, pages, paused) => {
    // Read all clients together: a client's successful earlier sample is stale
    // while another client is still buffering or applying the shared seek.
    let states;
    const deadline = Date.now() + 30000;
    while (Date.now() < deadline) {
      states = await Promise.all(pages.map(inspect));
      if (states.every(s => s.shared?.[0] === paused && s.state === (paused ? 2 : 1) &&
          Math.abs(s.actual - s.expected) < 1.5) &&
          states.every(s => JSON.stringify(s.shared) === JSON.stringify(states[0].shared)) &&
          Math.max(...states.map(s => s.actual)) - Math.min(...states.map(s => s.actual)) < 1.5) break;
      await page.waitForTimeout(250);
    }
    assert(states.every(s => s.shared?.[0] === paused && s.state === (paused ? 2 : 1) &&
      Math.abs(s.actual - s.expected) < 1.5), `${label}: actual players did not converge: ${JSON.stringify(states)}`);
    assert(states.every(s => JSON.stringify(s.shared) === JSON.stringify(states[0].shared)), 'shared targets differ');
    assert(Math.max(...states.map(s => s.actual)) - Math.min(...states.map(s => s.actual)) < 1.5, 'actual content positions differ');
    const nativeTimes = await Promise.all(pages.map(async p => (await geometry(p)).inner.videoTime));
    for (let i = 0; i < states.length; i++) assert(Math.abs(nativeTimes[i] - states[i].expected) < 1.5, 'native video content disagrees with shared position');
    checks.push({ name: label, states, nativeVideoTimes: nativeTimes });
  };
  try {
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.waitForFunction(() => window.manager && window.room?.isWritable, null, { timeout: 30000 });
    const before = await page.evaluate(() => ({ ids: window.manager.queryAll().map(a => a.id), focus: window.manager.focused }));
    previousFocus = before.focus;
    await page.getByRole('button', { name: 'YouTube (Plyr)', exact: true }).click();
    await page.waitForFunction(ids => window.manager.queryAll().some(a => !ids.includes(a.id)), before.ids);
    id = await page.evaluate(ids => window.manager.queryAll().find(a => !ids.includes(a.id)).id, before.ids);
    await ready(page);
    await overlayButton(page).click();
    await actual(page, false);
    const first = await inspect(page);
    assert(first.calls[0].type === 'storage', 'playback bypassed shared-state listener');
    checks.push({ name: 'actual example button, overlay writes shared state before original listener calls engine', state: first });

    // Exact reproduction: both pages have writable=1 and distinct UIDs.
    other = await newClient('overlay-e2e-B', true);
    await synchronizedSnapshot('two writable clients: late join aligns actual content', [page, other], false);
    await overlayButton(page).click();
    await synchronizedSnapshot('A overlay pause reaches B', [page, other], true);
    checks.push({ name: 'teacher CC toggles locally with zero room writes', result: await captionToggle(page) });
    // Test-only cross-origin DOM access through the browser automation protocol.
    // A real translation extension is not installed: simulate its horizontal shift.
    const originalGeometry = await geometry(page);
    const originalStyle = await originalGeometry.frame.locator('.ytmClosedCaptioningButtonButton, .ytp-subtitles-button').evaluate(e => {
      const original = e.getAttribute('style');
      e.style.transform = 'translateX(-144px)'; e.style.position = 'relative'; e.style.zIndex = '100';
      return original;
    });
    try {
      const shifted = await geometry(page);
      assert(originalGeometry.inner.cc.x - shifted.inner.cc.x > 100, 'test did not shift native CC');
      checks.push({ name: 'simulated extension shifts CC left; real CC remains clickable without coordinate recalibration',
        original: originalGeometry.inner.cc, shifted: shifted.inner.cc, result: await captionToggle(page) });
    } finally {
      await originalGeometry.frame.locator('.ytmClosedCaptioningButtonButton, .ytp-subtitles-button').evaluate((e, style) => {
        if (style === null) e.removeAttribute('style'); else e.setAttribute('style', style);
      }, originalStyle);
    }
    await overlayButton(other).click();
    await synchronizedSnapshot('B overlay play reaches A', [page, other], false);

    const forward = await customSeek(other, 120, false);
    assert(Math.abs(forward.submittedPosition - 120) < 1, `custom seek did not submit 120s: ${JSON.stringify(forward)}`);
    await synchronizedSnapshot('B original custom progress click seeks both actual players', [page, other], false);
    await customButton(page).click();
    await synchronizedSnapshot('A original custom pause reaches B', [page, other], true);
    await customSeek(other, 60, true);
    await synchronizedSnapshot('B original custom drag backward seeks both paused contents', [page, other], true);
    assert(Math.abs((await inspect(page)).expected - 60) < 2, 'custom drag did not reach 60s');

    viewer = await newClient('overlay-e2e-student', false);
    await synchronizedSnapshot('late read-only student seeks to the existing paused position', [page, other, viewer], true);
    let v = await geometry(viewer);
    const writes = (await inspect(viewer)).writes.length;
    await click(viewer, v.play);
    const hits = await viewer.evaluate(({ cc, settings, play, mute, seek, iframe }) => {
      const hit = p => { const e = document.elementFromPoint(p.x, p.y); return { tag: e?.tagName, cls: e?.className }; };
      return { cc: hit(cc), settings: settings && hit(settings), play: hit(play), mute: hit(mute), seek: seek && hit(seek),
        toolbar: [0.1, 0.5, 0.9].map(fraction => hit({ x: iframe.x + iframe.width * fraction, y: cc.y })) };
    }, { cc: v.cc, settings: v.settings, play: v.play, mute: v.mute, seek: v.seek, iframe: v.outer.iframe });
    assert(hits.cc.tag === 'IFRAME' && hits.play.tag !== 'IFRAME' && hits.mute.tag === 'IFRAME' &&
      hits.toolbar.every(v => v.tag === 'IFRAME'), `read-only hit targets incorrect: ${JSON.stringify({ hits, layout: v.outer })}`);
    assert(hits.settings && hits.settings.tag === 'IFRAME', 'native settings button was shielded');
    assert(hits.seek && hits.seek.tag !== 'IFRAME', 'native seek region not shielded');
    assert((await inspect(viewer)).writes.length === writes, 'read-only iframe play wrote state');
    checks.push({ name: 'read-only whole top toolbar passes; native play/seek remain blocked', hits, captions: await captionToggle(viewer) });

    await other.reload();
    await ready(other);
    await synchronizedSnapshot('writable page refresh restores actual 60s paused content', [page, other, viewer], true);
    await overlayButton(other).click();
    await synchronizedSnapshot('B play reaches A and read-only student', [page, other, viewer], false);

    // Simulated engine drift verifies the ORIGINAL automatic seek correction still runs.
    const drift = await other.evaluate(id => {
      const c = window.manager.queryOne(id).appResult.controller;
      const expected = c.progressTime / 1000;
      // Mark this test-injected seek using the baseline's existing suppression
      // set, so it models drift rather than a new user's seek command.
      c.notSyncSeekTimeSet.add(Math.floor(expected - 12));
      c.player.embed.seekTo(expected - 12, true);
      return { expected, timer: c.timeIntervaler };
    }, id);
    assert(drift.timer, 'original calibration timer is not running');
    await other.waitForFunction(id => {
      const c = window.manager.queryOne(id).appResult.controller;
      return c.progressTime / 1000 - c.player.embed.getCurrentTime() > 8;
    }, id, { timeout: 5000 });
    await synchronizedSnapshot('original automatic seek corrects >8s engine drift', [page, other, viewer], false);

    await overlayButton(page).click();
    await synchronizedSnapshot('final pause: all actual contents match', [page, other, viewer], true);
    // Small windows must keep CC accessible; only hide the centre input when it
    // no longer fits between the top toolbar and the original custom controls.
    for (const viewport of [{ width: 1600, height: 900 }, { width: 1100, height: 720 },
      { width: 760, height: 600 }, { width: 660, height: 600 }]) {
      await page.setViewportSize(viewport);
      await page.waitForTimeout(400);
      const g = await geometry(page);
      assert(g.outer.layout !== 'blocked' && g.outer.topControlsOpen === 'true', 'small window blocked the entire native toolbar');
      if (!g.outer.playHidden) {
        assert(Math.abs(g.play.x - (g.outer.play.x + g.outer.play.width / 2)) < 1, 'play region drifted');
      }
      const tag = await page.evaluate(p => document.elementFromPoint(p.x, p.y)?.tagName, g.cc);
      assert(tag === 'IFRAME', 'top toolbar opening drifted');
      if (viewport.width === 660) assert(g.outer.playHidden, 'centre input overlaps native toolbar in compact window');
      checks.push({ name: 'toolbar stays interactive after resize', viewport, inner: g.inner, outer: g.outer,
        captions: await captionToggle(page) });
      if (viewport.width === 760) {
        await overlayButton(page).click();
        await synchronizedSnapshot('small writable window still synchronizes play', [page, other, viewer], false);
        await overlayButton(page).click();
        await synchronizedSnapshot('small writable window still synchronizes pause', [page, other, viewer], true);
        await page.screenshot({ path: 'output/playwright/plyr-top-toolbar-small.png' });
      }
    }
    await viewer.setViewportSize({ width: 760, height: 600 });
    await viewer.waitForTimeout(400);
    assert(!(await overlayButton(viewer).isEnabled()), 'small read-only window enabled playback input');
    checks.push({ name: 'small read-only window keeps local CC accessible and playback disabled',
      captions: await captionToggle(viewer), geometry: (await geometry(viewer)).outer });
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.waitForTimeout(400);
    for (const [p, name] of [[page, 'teacher-A'], [other, 'teacher-B'], [viewer, 'student']]) {
      await p.screenshot({ path: `output/playwright/plyr-top-toolbar-${name}.png` });
    }
    return { passed: true, appId: id, checks };
  } catch (error) {
    await page.screenshot({ path: 'output/playwright/plyr-top-toolbar-failure.png' });
    return { passed: false, appId: id, error: String(error), checks,
      states: await Promise.all([page, other, viewer].filter(Boolean).map(p => inspect(p).catch(() => null))) };
  } finally {
    for (const context of contexts) await context.close();
    if (id) await page.evaluate(async ({ id, previousFocus }) => {
      await window.manager.closeApp(id);
      if (previousFocus && window.manager.queryOne(previousFocus)) await window.manager.focusApp(previousFocus);
    }, { id, previousFocus });
  }
}
