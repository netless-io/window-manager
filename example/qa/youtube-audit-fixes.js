// Real room/YouTube regression, plus controlled missing-readback and late-ready faults.
async (page) => {
  const checks = [], ids = [];
  const assert = (value, message) => { if (!value) throw Error(message); };
  const ready = id => page.waitForFunction(id => window.manager?.queryOne(id)?.appResult?.controller?.youtubePlaybackSync, id, { timeout: 45000 });
  const create = async attributes => {
    const id = await page.evaluate(attributes => window.manager.addApp({ kind: 'Plyr',
      options: { title: 'Audit regression' }, attributes: {
        src: 'https://www.youtube.com/embed/POq5FCnwCbI', provider: 'youtube', useNewPlayer: true,
        useCustomControls: true, youtubeInteractionMode: 'owner', youtubeOwnerUid: window.room.uid,
        muted: true, ...attributes,
      } }), attributes);
    ids.push(id); await ready(id); return id;
  };
  const close = async id => {
    await page.evaluate(id => window.manager.closeApp(id), id);
    await page.waitForFunction(id => !window.manager.queryOne(id), id);
  };
  try {
    await page.waitForFunction(() => window.manager && window.room?.isWritable);
    const auto = await create({ paused: false });
    await page.waitForFunction(id => {
      const c = window.manager.queryOne(id).appResult.controller;
      return c.context.storage.state.youtubePlayback.state[0] === false && c.player.embed.getPlayerState() === 1;
    }, auto, { timeout: 30000 });
    let target = await page.evaluate(id => window.manager.queryOne(id).appResult.controller.context.storage.state.youtubePlayback, auto);
    assert(!target.state[0], 'paused:false became a paused target');
    checks.push({ name: 'paused:false initializes a playing target and the real muted YouTube video plays', target });
    await close(auto);

    const paused = await create({});
    target = await page.evaluate(id => window.manager.queryOne(id).appResult.controller.context.storage.state.youtubePlayback, paused);
    assert(target.state[0], 'default paused state changed');
    checks.push({ name: 'default new owner player remains paused', target });
    const oldID = target.id;
    await page.reload(); await ready(paused);
    target = await page.evaluate(id => window.manager.queryOne(id).appResult.controller.context.storage.state.youtubePlayback, paused);
    assert(target.id === oldID && target.state[0], 'refresh replaced existing initial target');
    checks.push({ name: 'refresh preserves the existing target and paused state', target });
    await close(paused);

    const supplied = await page.evaluate(() => ({ id: 'audit-supplied', author: window.room.uid, source: 'command',
      state: [true, window.room.calibrationTimestamp, window.room.calibrationTimestamp], rate: 1 }));
    const existing = await create({ paused: false, youtubePlayback: supplied });
    target = await page.evaluate(id => window.manager.queryOne(id).appResult.controller.context.storage.state.youtubePlayback, existing);
    assert(target.id === supplied.id && target.state[0], 'setup overwrote explicit youtubePlayback');
    checks.push({ name: 'explicit atomic playback target wins over paused:false', target });
    await close(existing);

    const legacy = await page.evaluate(() => [false, window.room.calibrationTimestamp]);
    const migrated = await create({ paused: true, playTimeState: legacy });
    target = await page.evaluate(id => window.manager.queryOne(id).appResult.controller.context.storage.state.youtubePlayback, migrated);
    assert(JSON.stringify(target.state) === JSON.stringify(legacy), 'old timeline lost precedence');
    checks.push({ name: 'existing legacy playTimeState is preserved when creating the atomic target', target });
    await close(migrated);

    const audioID = await create({ paused: false, muted: false });
    await page.waitForFunction(id => window.manager.queryOne(id).appResult.controller.player.embed.getPlayerState() === 1, audioID);
    await page.evaluate(id => {
      const c = window.manager.queryOne(id).appResult.controller;
      c.pause(); c.playerContainer.dataset.auditApp = id;
      c.setVolume(.36);
    }, audioID);
    await page.waitForFunction(id => Math.round(window.manager.queryOne(id).appResult.controller.player.embed.getVolume()) === 36, audioID);
    const f = await (await page.locator(`[data-audit-app="${audioID}"] iframe`).elementHandle()).contentFrame();
    await page.evaluate(id => {
      const c = window.manager.queryOne(id).appResult.controller, api = c.player.embed;
      c.__realGetVolume = api.getVolume;
      c.__holdVolume = true;
      c.__seenVolumes = [];
      api.getVolume = function() { const v = c.__holdVolume ? 36 : c.__realGetVolume.call(api); c.__seenVolumes.push(v); return v; };
      c.setVolume(.62);
    }, audioID);
    await page.mouse.move(0, 0);
    const button = f.locator('.ytdVolumeControlsMuteIconButton, .ytp-mute-button');
    await button.hover(); await button.focus();
    const input = f.locator('.ytdVolumeControlsNativeSlider, input[type="range"][aria-label*="volume"]');
    await input.waitFor({ state: 'visible' });
    await input.press('Home');
    for (let n = 0; n < 7; n++) await input.press('PageUp');
    await f.waitForFunction(() => Math.round(document.querySelector('video').volume * 100) === 70);
    await page.waitForFunction(id => {
      const c = window.manager.queryOne(id).appResult.controller;
      return Math.round(c.__realGetVolume.call(c.player.embed)) === 70;
    }, audioID);
    await page.evaluate(id => { window.manager.queryOne(id).appResult.controller.__holdVolume = false; }, audioID);
    await page.waitForFunction(id => {
      const c = window.manager.queryOne(id).appResult.controller;
      return !c.youtubeAudioSync.pendingVolume && c.player.volume === .7 &&
        parseFloat(c.customControls.VolumeSlider.style.width) === 70;
    }, audioID);
    const fault = await page.evaluate(id => {
      const c = window.manager.queryOne(id).appResult.controller;
      const result = { seen: [...new Set(c.__seenVolumes)], volume: c.player.volume, muted: c.player.muted,
        uiVolume: c.customControls.VolumeSlider.style.width };
      c.player.embed.getVolume = c.__realGetVolume;
      return result;
    }, audioID);
    assert(!fault.seen.includes(62) && fault.seen.includes(70), 'test accidentally observed the intermediate command acknowledgement');
    checks.push({ name: 'real native 70% replaces unobserved custom 62% target; actual UI and cache converge', fault });

    // Keep references before close removes the AppProxy; dispatch the exact DOM
    // ready event during Controller.destroy's await to reproduce the race.
    await page.evaluate(id => {
      const c = window.manager.queryOne(id).appResult.controller;
      window.__auditClosing = { c, media: c.player.elements.container, audio: c.youtubeAudioSync, playback: c.youtubePlaybackSync };
      window.manager.closeApp(id);
    }, audioID);
    await page.waitForFunction(() => window.__auditClosing.c.isDestroying);
    await page.evaluate(() => {
      const { c, media } = window.__auditClosing;
      if (!c.player) throw Error('late-ready fault missed the destroy await');
      media.dispatchEvent(new CustomEvent('ready', { bubbles: true }));
      c.mountYouTubeAudioSync(); c.mountYouTubePlaybackSync();
      if (c.youtubeAudioSync || c.youtubePlaybackSync) throw Error('closing player recreated an adapter');
    });
    await page.waitForFunction(() => !window.__auditClosing.c.player);
    const cleanup = await page.evaluate(() => {
      const { c, audio, playback } = window.__auditClosing;
      return { audioDestroyed: audio.destroyed, playbackDestroyed: playback.destroyed,
        hasAudio: !!c.youtubeAudioSync, hasPlayback: !!c.youtubePlaybackSync };
    });
    assert(cleanup.audioDestroyed && cleanup.playbackDestroyed && !cleanup.hasAudio && !cleanup.hasPlayback, 'adapters survived close');
    checks.push({ name: 'late ready during real player destruction cannot recreate either adapter', cleanup });
    const reopened = await create({ paused: true });
    checks.push({ name: 'new owner player initializes normally after closing the previous player' });
    await close(reopened);
    return { passed: true, checks };
  } catch (error) {
    await page.screenshot({ path: 'output/playwright/plyr-audit-fixes-failure.png' });
    return { passed: false, error: String(error), checks };
  } finally {
    await page.evaluate(ids => { for (const id of ids) if (window.manager?.queryOne(id)) window.manager.closeApp(id); delete window.__auditClosing; }, ids);
  }
}
