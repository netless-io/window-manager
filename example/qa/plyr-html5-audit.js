// Real HTML5 media + original custom controls in the isolated whiteboard room.
async (page) => {
  const checks = [];
  let id;
  const assert = (v, m) => { if (!v) throw Error(m); };
  const inspect = () => page.evaluate(id => {
    const c = window.manager.queryOne(id).appResult.controller;
    return { time: c.player.currentTime, paused: c.player.paused, volume: c.player.volume, muted: c.player.muted,
      state: { volume: c.context.storage.state.volume, muted: c.context.storage.state.muted,
        playTimeState: c.context.storage.state.playTimeState }, audioAdapter: !!c.youtubeAudioSync,
      playbackAdapter: !!c.youtubePlaybackSync, effectiveMute: c.syncMuted, writes: c.__html5Writes };
  }, id);
  const wait = expression => page.waitForFunction(expression, id, { timeout: 15000 });
  const configure = update => page.evaluate(({ id, update }) => window.manager.queryOne(id).appResult.controller.context.storage.setState(update), { id, update });
  const mute = () => page.locator(`[data-html5-audit="${id}"] .custom-plyr-mute-button`).click();
  try {
    await page.waitForFunction(() => window.manager && window.room?.isWritable);
    id = await page.evaluate(async () => {
      // A 30s 8-bit PCM silent WAV gives deterministic local duration/seek with
      // no external media host or YouTube adapter in the HTML5 path.
      const n = 8000 * 30, data = new Uint8Array(44 + n); data.fill(128, 44);
      const view = new DataView(data.buffer);
      const text = (at, s) => [...s].forEach((c, i) => view.setUint8(at + i, c.charCodeAt(0)));
      text(0, 'RIFF'); view.setUint32(4, 36 + n, true); text(8, 'WAVE'); text(12, 'fmt ');
      view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
      view.setUint32(24, 8000, true); view.setUint32(28, 8000, true); view.setUint16(32, 1, true);
      view.setUint16(34, 8, true); text(36, 'data'); view.setUint32(40, n, true);
      window.__html5AuditURL = URL.createObjectURL(new Blob([data], { type: 'audio/wav' }));
      return window.manager.addApp({ kind: 'Plyr', options: { title: 'HTML5 regression' }, attributes: {
        src: window.__html5AuditURL, type: 'audio/wav', useNewPlayer: true, useCustomControls: true,
        syncVolume: true, syncMuted: false, volume: .5, muted: true, paused: true,
      } });
    });
    await wait(id => {
      const c = window.manager.queryOne(id)?.appResult?.controller;
      return c?.player?.duration === 30 && c.customControls && c.player.muted && c.player.volume === .5;
    });
    await page.evaluate(id => {
      const c = window.manager.queryOne(id).appResult.controller;
      c.playerContainer.dataset.html5Audit = id; c.__html5Writes = [];
      const set = c.context.storage.setState.bind(c.context.storage);
      c.context.storage.setState = data => { c.__html5Writes.push(data); return set(data); };
    }, id);
    let s = await inspect();
    assert(!s.audioAdapter && !s.playbackAdapter && s.effectiveMute, 'HTML5 entered a YouTube adapter or mute flag was wrong');
    checks.push({ name: 'HTML5 loads real 30s media; shared mute is applied with syncVolume=true/syncMuted=false', state: s });
    await mute(); await wait(id => !window.manager.queryOne(id).appResult.controller.player.muted);
    s = await inspect(); assert(!s.state.muted && s.writes.some(w => w.muted === false), 'custom mute stayed local with syncVolume=true');
    checks.push({ name: 'original HTML5 custom mute writes shared muted state when only syncVolume is enabled', state: s });
    await page.evaluate(id => { const c = window.manager.queryOne(id).appResult.controller; c.setMute(true); c.setVolume(.4); }, id);
    await wait(id => { const c = window.manager.queryOne(id).appResult.controller; return c.player.volume === .4 && c.player.muted; });
    checks.push({ name: 'applying a changed shared HTML5 volume preserves shared mute', state: await inspect() });
    await page.evaluate(id => window.manager.queryOne(id).appResult.controller.setVolume(0), id);
    await wait(id => window.manager.queryOne(id).appResult.controller.player.volume === 0);
    s = await inspect(); assert(s.state.volume === 0, 'HTML5 zero volume became 100%');
    checks.push({ name: 'shared 0% volume stays zero in HTML5 and room state', state: s });

    await configure({ syncVolume: false, syncMuted: true });
    await page.evaluate(id => window.manager.queryOne(id).appResult.controller.setMute(false), id);
    await wait(id => !window.manager.queryOne(id).appResult.controller.player.muted);
    s = await inspect(); assert(!s.state.muted && s.state.volume === 0, 'mute-only synchronization changed shared volume');
    checks.push({ name: 'syncMuted alone still shares mute while volume sync is disabled', state: s });

    await configure({ syncVolume: false, syncMuted: false });
    const before = (await inspect()).writes.length;
    await mute(); await wait(id => window.manager.queryOne(id).appResult.controller.player.muted);
    s = await inspect(); assert(s.writes.length === before && !s.state.muted, 'local HTML5 mute wrote the room');
    checks.push({ name: 'both audio sync flags off keep custom mute local', state: s });
    await mute();

    await page.locator(`[data-html5-audit="${id}"] .custom-plyr-play-button`).click();
    await wait(id => !window.manager.queryOne(id).appResult.controller.player.paused);
    await page.locator(`[data-html5-audit="${id}"] .custom-plyr-play-button`).click();
    await wait(id => window.manager.queryOne(id).appResult.controller.player.paused);
    await page.locator(`[data-html5-audit="${id}"]`).hover();
    const r = await page.locator(`[data-html5-audit="${id}"] .custom-plyr-progress-slider-container`).boundingBox();
    await page.mouse.click(r.x + r.width / 3, r.y + r.height / 2);
    await wait(id => { const c = window.manager.queryOne(id).appResult.controller; return c.player.paused && Math.abs(c.player.currentTime - 10) < .3; });
    s = await inspect(); assert(s.writes.some(w => w.playTimeState), 'original HTML5 transport stopped writing original timeline');
    checks.push({ name: 'original HTML5 custom play/pause/seek still drive real media through playTimeState', state: s });
    await page.screenshot({ path: 'output/playwright/plyr-audit-html5.png' });
    return { passed: true, checks };
  } catch (error) {
    return { passed: false, error: String(error), checks, state: id ? await inspect().catch(() => null) : null };
  } finally {
    if (id) await page.evaluate(id => window.manager.closeApp(id), id);
    await page.evaluate(() => { if (window.__html5AuditURL) URL.revokeObjectURL(window.__html5AuditURL); });
  }
}
