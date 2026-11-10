// Real YouTube + real room: creator, another writer and a read-only follower.
async (page) => {
  const checks = [], contexts = [];
  let id, other, viewer, duplicate;
  const assert = (value, message) => { if (!value) throw Error(message); };
  const inspect = p => p.evaluate(id => {
    const c = window.manager.queryOne(id).appResult.controller, api = c.player.embed;
    return { uid: c.uid, owner: c.context.storage.state.youtubeOwnerUid, publisher: c.isYouTubePublisher(),
      phase: c.youtubePlaybackSync.phase, target: c.context.storage.state.youtubePlayback,
      expected: c.progressTime / 1000, time: api.getCurrentTime(), code: api.getPlayerState(), rate: api.getPlaybackRate(),
      loaded: api.getVideoLoadedFraction(), muted: api.isMuted(), visibility: document.visibilityState,
      priming: c.youtubePlaybackSync.priming, pendingSeek: c.youtubePlaybackSync.pendingSeek,
      pendingPaused: c.youtubePlaybackSync.pendingPaused,
      writes: c.__ownerWrites, events: c.__ownerEvents,
      overlay: !!c.playerContainer.querySelector('.youtube-interaction-overlay') };
  }, id);
  const ready = async p => {
    await p.waitForFunction(id => window.manager?.queryOne(id)?.appResult?.controller?.youtubePlaybackSync, id, { timeout: 45000 });
    await p.evaluate(id => {
      const c = window.manager.queryOne(id).appResult.controller;
      c.playerContainer.dataset.ownerApp = id;
      c.__ownerWrites = []; c.__ownerEvents = [];
      const set = c.context.storage.setState.bind(c.context.storage);
      c.context.storage.setState = value => { c.__ownerWrites.push(value); return set(value); };
      c.player.on('statechange', event => c.__ownerEvents.push({ code: event.detail.code,
        time: c.player.embed.getCurrentTime(), target: c.context.storage.state.youtubePlayback.id, writes: c.__ownerWrites.length }));
    }, id);
  };
  const clients = () => [page, other, viewer, duplicate].filter(Boolean);
  const allAt = async (paused, pages = clients()) => {
    let values;
    const end = Date.now() + 45000;
    while (Date.now() < end) {
      values = await Promise.all(pages.map(inspect));
      if (values.every(s => s.target.state[0] === paused && (paused ? [0, 2, -1, 5].includes(s.code) : s.code === 1) &&
          Math.abs(s.time - s.expected) < 1.5 && s.rate === s.target.rate) &&
          values.every(s => s.target.id === values[0].target.id) &&
          Math.max(...values.map(s => s.time)) - Math.min(...values.map(s => s.time)) < 1.5) {
        const content = await Promise.all(pages.map(async p => (await frame(p)).evaluate(() => {
          const v = document.querySelector('video'); return { time: v?.currentTime, paused: v?.paused, ready: v?.readyState };
        })));
        if (content.every((v, index) => v.ready >= 2 && v.paused === paused && Math.abs(v.time - values[index].expected) < 1.5)) return values;
      }
      await page.waitForTimeout(150);
    }
    throw Error('actual players did not converge: ' + JSON.stringify(values));
  };
  const record = async (name, paused, pages) => {
    const values = await allAt(paused, pages);
    const nativeVideos = await Promise.all((pages || clients()).map(async p => (await frame(p)).evaluate(() => {
      const v = document.querySelector('video');
      return { time: v?.currentTime, paused: v?.paused, readyState: v?.readyState };
    })));
    assert(nativeVideos.every((v, index) => v.paused === paused && Math.abs(v.time - values[index].expected) < 1.5),
      'native video content disagrees with room: ' + JSON.stringify(nativeVideos));
    checks.push({ name, values, nativeVideos }); return values;
  };
  const frame = async p => (await p.locator(`[data-owner-app="${id}"] iframe`).elementHandle()).contentFrame();
  const nativePlay = async p => {
    await p.bringToFront();
    const r = await p.locator(`[data-owner-app="${id}"] iframe`).boundingBox();
    const point = { x: r.x + r.width / 2, y: r.y + r.height / 2 };
    const hit = await p.evaluate(point => document.elementFromPoint(point.x, point.y)?.tagName, point);
    assert(hit === 'IFRAME', 'native play area is still shielded');
    await p.mouse.click(point.x, point.y);
  };
  const nativeSeek = async (p, seconds) => {
    await p.bringToFront();
    const f = await frame(p), outer = await p.locator(`[data-owner-app="${id}"] iframe`).boundingBox();
    const inner = await f.evaluate(() => {
      const bar = Array.from(document.querySelectorAll('[role="slider"], .ytp-progress-bar'))
        .map(e => e.getBoundingClientRect()).find(r => r.width > innerWidth / 2 && r.height < 50);
      return { width: innerWidth, height: innerHeight, bar: bar?.toJSON(), duration: document.querySelector('video')?.duration };
    });
    assert(inner.bar, 'native progress slider unavailable');
    const point = { x: outer.x + (inner.bar.x + inner.bar.width * seconds / inner.duration) * outer.width / inner.width,
      y: outer.y + (inner.bar.y + inner.bar.height / 2) * outer.height / inner.height };
    assert(await p.evaluate(p => document.elementFromPoint(p.x, p.y)?.tagName, point) === 'IFRAME', 'native seek point covered by custom UI');
    await p.mouse.click(point.x, point.y);
  };
  const customPlay = p => p.locator(`[data-owner-app="${id}"] .custom-plyr-play-button`).click();
  const customSeek = async (p, seconds, drag = false) => {
    await p.bringToFront();
    await p.locator(`[data-owner-app="${id}"]`).hover();
    const bar = await p.locator(`[data-owner-app="${id}"] .custom-plyr-progress-slider-container`).boundingBox();
    const duration = await p.evaluate(id => window.manager.queryOne(id).appResult.controller.duration, id);
    if (drag) {
      const handle = await p.locator(`[data-owner-app="${id}"] .custom-plyr-progress-slider-button`).boundingBox();
      await p.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2); await p.mouse.down();
      const origin = await p.evaluate(id => {
        const ui = window.manager.queryOne(id).appResult.controller.customControls;
        return { start: ui.dragStartX, width: ui.ProgressSliderContainer.offsetWidth };
      }, id);
      await p.mouse.move(origin.start[0] + origin.width * seconds / duration - origin.start[1], bar.y + bar.height / 2, { steps: 8 });
      await p.mouse.up();
    } else await p.mouse.click(bar.x + bar.width * seconds / duration, bar.y + bar.height / 2);
  };
  const join = async (uid, writable) => {
    const context = await page.context().browser().newContext({ viewport: { width: 1280, height: 720 } });
    contexts.push(context);
    const p = await context.newPage();
    const url = new URL(page.url()); url.searchParams.set('uid', uid); url.searchParams.set('writable', String(writable));
    await p.goto(url.href); await ready(p); return p;
  };
  const cc = async p => {
    await p.bringToFront();
    const f = await frame(p), button = f.locator('.ytmClosedCaptioningButtonButton, .ytp-subtitles-button');
    const before = await button.evaluate(e => [e.getAttribute('aria-pressed'), e.getAttribute('aria-label')]);
    const target = (await inspect(p)).target.id;
    await button.click();
    await f.waitForFunction(before => {
      const e = document.querySelector('.ytmClosedCaptioningButtonButton, .ytp-subtitles-button');
      return e && (e.getAttribute('aria-pressed') !== before[0] || e.getAttribute('aria-label') !== before[1]);
    }, before);
    assert((await inspect(p)).target.id === target, 'CC changed shared transport');
    return { before, after: await button.evaluate(e => [e.getAttribute('aria-pressed'), e.getAttribute('aria-label')]) };
  };
  try {
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.waitForFunction(() => window.manager && window.room?.isWritable);
    const ids = await page.evaluate(() => window.manager.queryAll().map(a => a.id));
    await page.getByRole('button', { name: 'YouTube (Plyr)', exact: true }).click();
    await page.waitForFunction(ids => window.manager.queryAll().some(a => !ids.includes(a.id)), ids);
    id = await page.evaluate(ids => window.manager.queryAll().find(a => !ids.includes(a.id)).id, ids);
    await ready(page);
    await page.waitForFunction(id => window.manager.queryOne(id).appResult.controller.youtubePlaybackSync.phase === 'publishing', id);
    const initial = await inspect(page);
    assert(initial.owner === 'owner-e2e-A' && initial.publisher && !initial.overlay, 'creator identity or shield removal incorrect');
    checks.push({ name: 'creator UID persisted; native iframe is open without an overlay', initial });
    await nativePlay(page);
    await record('first real native play publishes room target', false, [page]);
    other = await join('owner-e2e-B', true); viewer = await join('owner-e2e-student', false);
    let values = await record('writer and read-only late joins follow actual playback', false);
    assert(values.filter(s => s.publisher).length === 1 && values[0].publisher, 'more than one native publisher');
    await nativePlay(page); await record('creator native pause synchronizes to both peers', true);
    checks.push({ name: 'creator and read-only CC toggle locally', creator: await cc(page), student: await cc(viewer) });

    // Unlike the former toolbar opening, the full native volume dropdown now
    // accepts pointer input below the button row.
    await page.bringToFront();
    const audioFrame = await frame(page);
    const mute = audioFrame.locator('.ytdVolumeControlsMuteIconButton, .ytp-mute-button');
    await mute.hover(); await mute.focus();
    const input = audioFrame.locator('.ytdVolumeControlsNativeSlider');
    await input.waitFor({ state: 'visible', timeout: 5000 });
    const volumeRect = await input.boundingBox();
    assert(volumeRect?.height > 20, 'native volume dropdown did not expand');
    await page.mouse.click(volumeRect.x + volumeRect.width / 2, volumeRect.y + volumeRect.height * .7);
    await page.waitForFunction(id => {
      const c = window.manager.queryOne(id).appResult.controller;
      const raw = Math.round(c.player.embed.getVolume()) / 100;
      return raw > 0 && raw < .8 && c.player.volume === raw;
    }, id);
    await page.screenshot({ path: 'output/playwright/plyr-owner-volume-menu.png' });
    checks.push({ name: 'native volume dropdown accepts a real pointer click and updates original custom UI' });
    await page.mouse.move(0, 0);

    const nativeBefore = (await inspect(page)).writes.filter(v => v.youtubePlayback?.source === 'native').length;
    await customSeek(other, 90);
    values = await record('other writer original custom seek wins over creator old actual state', true);
    assert(Math.abs(values[0].time - 90) < 1.5 && values[0].target.source === 'command', 'custom seek target was overwritten');
    assert(values[0].writes.filter(v => v.youtubePlayback?.source === 'native').length === nativeBefore, 'creator echoed or overwrote remote command');
    await customPlay(other); await record('other writer original custom play synchronizes all engines', false);

    for (const [p, name] of [[other, 'writer'], [viewer, 'read-only']]) {
      const before = await inspect(p), count = before.events.length;
      await nativePlay(p);
      await p.waitForFunction(({ id, count }) => window.manager.queryOne(id).appResult.controller.__ownerEvents.slice(count).some(e => e.code === 2), { id, count });
      values = await record(`${name} native pause is corrected locally without room publication`, false);
      assert(values.every(s => s.target.id === before.target.id), 'follower native pause changed room');
      const seekCount = (await inspect(p)).events.length;
      await nativeSeek(p, 30);
      await p.waitForFunction(({ id, count }) => window.manager.queryOne(id).appResult.controller.__ownerEvents.slice(count)
        .some(e => Math.abs(e.time - 30) < 2), { id, count: seekCount });
      values = await record(`${name} native seek returns to shared progress without publication`, false);
      assert(values.every(s => s.target.id === before.target.id), 'follower native seek changed room');
    }
    await customPlay(other); await record('original custom pause still works', true);
    await customSeek(other, 60, true); values = await record('original custom drag backward still seeks all actual contents', true);
    assert(Math.abs(values[0].time - 60) < 1.5, 'custom drag did not reach 60s');

    // Real menu interaction proves the old toolbar shield no longer blocks it.
    await page.bringToFront(); const f = await frame(page);
    await f.locator('.player-settings-icon, .ytp-settings-button, button[aria-label*="设置"], button[aria-label*="Settings"]').click();
    await f.getByText(/^(?:速度|播放速度|Playback speed)$/).click();
    await f.getByText(/^1\.5(?:x|倍)?$/).click();
    await page.waitForFunction(id => window.manager.queryOne(id).appResult.controller.context.storage.state.youtubePlayback.rate === 1.5, id);
    values = await record('native settings speed menu is operable and creator rate synchronizes', true);
    await customPlay(other); await record('shared timeline advances at the selected native 1.5x rate', false);
    await customPlay(other); await record('custom pause retains native shared rate', true);
    await customSeek(other, 75); values = await record('custom seek uses video seconds while shared rate is 1.5x', true);
    assert(Math.abs(values[0].time - 75) < 1.5, 'rate-scaled custom seek incorrect');

    await nativeSeek(page, 150);
    await page.waitForFunction(id => {
      const c = window.manager.queryOne(id).appResult.controller;
      return c.context.storage.state.youtubePlayback.source === 'native' && c.progressTime / 1000 > 140;
    }, id);
    await record('creator real native seek publishes its stable actual progress', (await inspect(page)).target.state[0]);
    if (!(await inspect(page)).target.state[0]) {
      await customPlay(other); await record('custom pause after native seek still controls the room', true);
    }

    await viewer.locator(`[data-owner-app="${id}"] .custom-plyr-play-button`).click();
    assert((await inspect(viewer)).target.state[0] === true, 'read-only custom play changed room');
    checks.push({ name: 'read-only custom transport cannot publish room commands' });

    await page.reload(); await ready(page);
    values = await record('creator refresh restores shared progress/rate before native publication', true);
    assert(values[0].publisher && values[0].writes.length === 0, 'creator refresh published initial defaults');
    duplicate = await join('owner-e2e-A', true);
    await page.waitForFunction(id => !window.manager.queryOne(id).appResult.controller.isYouTubePublisher(), id);
    await duplicate.waitForFunction(id => window.manager.queryOne(id).appResult.controller.isYouTubePublisher() &&
      window.manager.queryOne(id).appResult.controller.youtubePlaybackSync.phase === 'publishing', id);
    await nativePlay(duplicate); values = await record('newest same-UID session is the only native publisher', false);
    assert(values.filter(s => s.publisher).length === 1 && values[3].publisher, 'duplicate creator publishers');
    const old = await inspect(page); await nativePlay(page);
    await record('older creator session follows room after its native pause', false);
    assert((await inspect(page)).target.id === old.target.id, 'older creator session published');
    await duplicate.context().close(); contexts.splice(contexts.indexOf(duplicate.context()), 1); duplicate = undefined;
    await page.waitForFunction(id => window.manager.queryOne(id).appResult.controller.isYouTubePublisher() &&
      window.manager.queryOne(id).appResult.controller.youtubePlaybackSync.phase === 'publishing', id);
    await nativePlay(page); await record('creator handback confirms latest room state then publishes native pause', true);

    await page.evaluate(() => window.room.setWritable(false));
    await page.waitForFunction(() => !window.room.isWritable);
    await nativePlay(page); await record('creator losing writable access follows room and cannot publish native play', true);
    await customSeek(other, 120); await record('another writer custom controls remain usable while creator is read-only', true);
    await page.evaluate(() => window.room.setWritable(true));
    await page.waitForFunction(id => window.manager.queryOne(id).appResult.controller.youtubePlaybackSync.phase === 'publishing', id);
    checks.push({ name: 'writable permission changes require restoring current room state before publication' });

    await page.evaluate(() => window.room.disconnect());
    await customSeek(other, 110);
    values = await record('creator disconnected: other writer custom seek still controls followers', true, [other, viewer]);
    assert(values.every(s => !s.publisher && Math.abs(s.time - 110) < 1.5), 'another UID was promoted or could not issue room commands');
    await page.reload(); await ready(page);
    values = await record('creator reconnect restores commands issued while offline without publishing defaults', true);
    assert(values[0].publisher && values[0].writes.length === 0, 'reconnect overwrote current room target');

    for (const viewport of [{ width: 760, height: 600 }, { width: 660, height: 600 }]) {
      await page.setViewportSize(viewport); await page.waitForTimeout(300);
      checks.push({ name: 'small native player CC stays operable without geometry configuration', viewport, cc: await cc(page) });
    }
    await page.screenshot({ path: 'output/playwright/plyr-owner-small.png' });
    await page.setViewportSize({ width: 1280, height: 720 });
    for (const [p, label] of [[page, 'creator'], [other, 'writer'], [viewer, 'student']]) {
      await p.screenshot({ path: `output/playwright/plyr-owner-${label}.png` });
    }
    return { passed: true, checks };
  } catch (error) {
    await page.screenshot({ path: 'output/playwright/plyr-owner-failure.png' });
    let frameText; try { frameText = (await (await frame(page)).locator('body').innerText()).slice(-4000); } catch {}
    return { passed: false, error: String(error), checks, frameText,
      values: await Promise.all(clients().map(p => inspect(p).catch(() => null))) };
  } finally {
    for (const context of contexts) await context.close().catch(() => {});
    if (id) await page.evaluate(id => window.manager.closeApp(id), id).catch(() => {});
  }
}
