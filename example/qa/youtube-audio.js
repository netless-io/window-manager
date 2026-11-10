// Real native mute clicks and native range keyboard input; three independent clients.
async (page) => {
  const checks = [], contexts = [];
  let id, other, viewer;
  const assert = (v, m) => { if (!v) throw Error(m); };
  const inspect = p => p.evaluate(id => {
    const c = window.manager.queryOne(id).appResult.controller;
    return { volume: Math.round(c.player.embed.getVolume()) / 100, muted: c.player.embed.isMuted(),
      plyrVolume: c.player.volume, plyrMuted: c.player.muted,
      uiMuted: c.customControls.ui.querySelector('.custom-plyr-mute-button').classList.contains('muted'),
      uiPercent: parseFloat(c.customControls.ui.querySelector('.custom-plyr-volume-slider').style.width),
      shared: { volume: c.context.storage.state.volume, muted: c.context.storage.state.muted,
        syncVolume: c.context.storage.state.syncVolume, syncMuted: c.context.storage.state.syncMuted },
      writes: c.__audioWrites, apiCalls: c.__audioAPICalls,
      observations: c.__audioObservations,
      pendingMuted: c.youtubeAudioSync.pendingMuted, priming: c.youtubePlaybackSync?.priming };
  }, id);
  const consistent = async p => {
    await p.waitForFunction(id => {
      const c = window.manager.queryOne(id)?.appResult?.controller;
      if (!c?.youtubeAudioSync) return false;
      const volume = Math.round(c.player.embed.getVolume()) / 100, muted = c.player.embed.isMuted();
      const ui = c.customControls.ui;
      return c.player.volume === volume && c.player.muted === muted &&
        ui.querySelector('.custom-plyr-mute-button').classList.contains('muted') === muted &&
        parseFloat(ui.querySelector('.custom-plyr-volume-slider').style.width) === (muted ? 0 : Math.floor(volume * 100));
    }, id, { timeout: 15000 });
  };
  const ready = async p => {
    await p.waitForFunction(id => window.manager?.queryOne(id)?.appResult?.controller?.youtubeAudioSync, id, { timeout: 45000 });
    await p.waitForFunction(id => {
      const c = window.manager.queryOne(id).appResult.controller;
      return ['following', 'publishing'].includes(c.youtubePlaybackSync?.phase) && !c.youtubePlaybackSync.priming;
    }, id, { timeout: 45000 });
    await p.evaluate(id => {
      const c = window.manager.queryOne(id).appResult.controller;
      c.playerContainer.dataset.audioApp = id;
      c.__audioWrites = []; c.__audioAPICalls = []; c.__audioObservations = [];
      const set = c.context.storage.setState.bind(c.context.storage);
      c.context.storage.setState = data => { c.__audioWrites.push(data); return set(data); };
      for (const name of ['mute', 'unMute']) {
        const original = c.player.embed[name].bind(c.player.embed);
        c.player.embed[name] = () => {
          c.__audioAPICalls.push({ name, at: performance.now(), stack: new Error().stack }); return original();
        };
      }
      for (const name of ['getVolume', 'isMuted']) {
        const original = c.player.embed[name].bind(c.player.embed);
        let previous;
        c.player.embed[name] = () => {
          const value = original();
          if (value !== previous) c.__audioObservations.push({ name, value });
          previous = value;
          return value;
        };
      }
    }, id);
  };
  const frame = async p => (await p.locator(`[data-audio-app="${id}"] iframe`).elementHandle()).contentFrame();
  const nativeMute = async p => {
    await p.bringToFront();
    const before = await p.evaluate(id => window.manager.queryOne(id).appResult.controller.player.embed.isMuted(), id);
    const f = await frame(p);
    const button = f.locator('.ytdVolumeControlsMuteIconButton, .ytp-mute-button');
    await p.mouse.move(0, 0);
    await button.hover(); await button.focus();
    const label = await button.getAttribute('aria-label');
    await button.click();
    // YouTube's compact UI can use its first click to open the volume popup.
    // Decide from the native button/popup DOM, then exercise the actual toggle.
    try {
      await p.waitForFunction(({ id, before }) => window.manager.queryOne(id).appResult.controller.player.embed.isMuted() !== before,
        { id, before }, { timeout: 1500 });
      return;
    } catch {}
    const openedOnly = await f.evaluate(({ label, before }) => {
      const b = document.querySelector('.ytdVolumeControlsMuteIconButton, .ytp-mute-button');
      const range = document.querySelector('.ytdVolumeControlsNativeSlider');
      return document.querySelector('video')?.muted === before && b && range?.getBoundingClientRect().height > 0;
    }, { label, before });
    if (openedOnly) await button.click();
    await p.waitForFunction(({ id, before }) => window.manager.queryOne(id).appResult.controller.player.embed.isMuted() !== before,
      { id, before }, { timeout: 10000 });
  };
  const nativeVolume = async (p, percent) => {
    await p.bringToFront();
    if (await p.evaluate(id => window.manager.queryOne(id).appResult.controller.player.embed.isMuted(), id)) await nativeMute(p);
    const f = await frame(p);
    // Blur can close YouTube's volume popup while the pointer is still over its
    // button. A fresh real pointer entry opens it again for keyboard interaction.
    await p.mouse.move(0, 0);
    const button = f.locator('.ytdVolumeControlsMuteIconButton, .ytp-mute-button');
    await button.hover();
    await button.focus();
    const input = f.locator('.ytdVolumeControlsNativeSlider, input[type="range"][aria-label*="volume"]');
    await input.waitFor({ state: 'visible', timeout: 5000 });
    // Exercise the native input's real keyboard handler instead of a parent API;
    // the transport suite separately verifies pointer input on the open dropdown.
    await input.press('Home');
    const valueAt = percent => p.waitForFunction(({ id, percent }) =>
      Math.round(window.manager.queryOne(id).appResult.controller.player.embed.getVolume()) === percent,
      { id, percent }, { timeout: 10000 });
    await valueAt(0);
    for (let n = 1; n <= Math.floor(percent / 10); n++) { await input.press('PageUp'); await valueAt(n * 10); }
    for (let n = 1; n <= percent % 10; n++) { await input.press('ArrowUp'); await valueAt(Math.floor(percent / 10) * 10 + n); }
  };
  const followerInput = async (p, type) => {
    await p.bringToFront();
    const f = await frame(p);
    const before = (await inspect(p)).observations.length;
    // The adapter can correct a native input before an asynchronous test read.
    // Keep the real API getter results without replacing their behavior.
    const observed = () => p.waitForFunction(({ id, before, type }) =>
      window.manager.queryOne(id).appResult.controller.__audioObservations.slice(before)
        .some(o => type === 'mute' ? o.name === 'isMuted' && o.value === false : o.name === 'getVolume' && o.value !== 42),
      { id, before, type }, { timeout: 1500 });
    await p.mouse.move(0, 0);
    const button = f.locator('.ytdVolumeControlsMuteIconButton, .ytp-mute-button');
    await button.hover(); await button.focus();
    if (type === 'mute') {
      await button.click();
      try { await observed(); }
      catch {
        const popup = f.locator('.ytdVolumeControlsNativeSlider, input[type="range"][aria-label*="volume"]');
        assert(await popup.isVisible(), 'mute click neither opened popup nor changed native audio');
        await button.click();
      }
      await observed();
    } else {
      const input = f.locator('.ytdVolumeControlsNativeSlider, input[type="range"][aria-label*="volume"]');
      await input.waitFor({ state: 'visible' });
      const r = await input.boundingBox();
      assert(r, 'native volume slider has no bounds');
      await p.mouse.click(r.x + r.width * (r.width > r.height ? .3 : .5),
        r.y + r.height * (r.height > r.width ? .7 : .5));
      await observed();
    }
    return (await inspect(p)).observations.slice(before);
  };
  const configure = async value => {
    await page.evaluate(({ id, value }) => window.manager.queryOne(id).appResult.controller.context.storage.setState(value), { id, value });
    for (const p of [page, other, viewer]) {
      await p.waitForFunction(({ id, value }) => {
        const s = window.manager.queryOne(id)?.appResult?.controller?.context.storage.state;
        return s && Object.entries(value).every(([key, v]) => s[key] === v);
      }, { id, value });
    }
  };
  const allAt = async (volume, muted) => {
    for (const p of [page, other, viewer]) {
      await p.waitForFunction(({ id, volume, muted }) => {
        const c = window.manager.queryOne(id).appResult.controller;
        return (volume === null || Math.round(c.player.embed.getVolume()) === volume) &&
          (muted === null || c.player.embed.isMuted() === muted);
      }, { id, volume, muted }, { timeout: 15000 });
      await consistent(p);
    }
  };
  const snapshot = async name => {
    const states = await Promise.all([page, other, viewer].map(inspect));
    checks.push({ name, states });
    return states;
  };
  const join = async (uid, writable) => {
    const context = await page.context().browser().newContext({ viewport: { width: 1280, height: 720 } });
    contexts.push(context);
    const p = await context.newPage();
    const url = new URL(page.url()); url.searchParams.set('uid', uid); url.searchParams.set('writable', String(writable));
    await p.goto(url.href); await ready(p); return p;
  };
  try {
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.waitForFunction(() => window.manager && window.room?.isWritable);
    const ids = await page.evaluate(() => window.manager.queryAll().map(a => a.id));
    await page.getByRole('button', { name: 'YouTube (Plyr)', exact: true }).click();
    await page.waitForFunction(ids => window.manager.queryAll().some(a => !ids.includes(a.id)), ids);
    id = await page.evaluate(ids => window.manager.queryAll().find(a => !ids.includes(a.id)).id, ids);
    await ready(page);
    await page.locator(`[data-audio-app="${id}"] .custom-plyr-play-button`).click();
    await page.waitForFunction(id => window.manager.queryOne(id).appResult.controller.player.embed.getPlayerState() === 1, id);
    await page.locator(`[data-audio-app="${id}"] .custom-plyr-play-button`).click();
    other = await join('youtube-audio-B', true); viewer = await join('youtube-audio-student', false);

    await nativeVolume(page, 37); await consistent(page);
    let states = await snapshot('native volume stays local with syncVolume=false and updates Plyr/UI');
    assert(states[0].writes.every(v => !('volume' in v) && !('muted' in v)), 'local volume wrote room');
    const beforeMute = states[0].muted;
    await nativeMute(page);
    await page.waitForFunction(({ id, before }) => window.manager.queryOne(id).appResult.controller.player.embed.isMuted() !== before, { id, before: beforeMute });
    await consistent(page);
    states = await snapshot('native mute stays local with syncMuted=false and updates custom mute icon');
    assert(states[0].writes.every(v => !('volume' in v) && !('muted' in v)), 'local mute wrote room');

    if (states[0].muted) {
      await page.locator(`[data-audio-app="${id}"] .custom-plyr-mute-button`).click();
      await page.waitForFunction(id => !window.manager.queryOne(id).appResult.controller.player.embed.isMuted(), id);
      await consistent(page);
      assert((await inspect(page)).volume === .37, 'custom unmute reset native volume');
      await snapshot('custom unmute after native volume preserves 37%');
    }

    await configure({ syncVolume: true, syncMuted: true, volume: .55, muted: false });
    await allAt(55, false); await snapshot('shared audio applies to all native players and custom UIs');
    const beforeNative = await Promise.all([page, other, viewer].map(inspect));
    await nativeVolume(page, 42); await allAt(42, null);
    states = await snapshot('native volume publishes shared volume and reaches writable/read-only peers');
    assert(states.every(s => s.shared.volume === .42), 'native volume not shared');
    assert(states[1].writes.length === beforeNative[1].writes.length && states[2].writes.length === beforeNative[2].writes.length, 'received volume echoed from peer');
    await nativeMute(page); await allAt(42, true);
    states = await snapshot('native mute publishes shared muted state and reaches both peers');
    assert(states.every(s => s.shared.muted === true), 'native mute not shared');

    const readOnlyWrites = (await inspect(viewer)).writes.length;
    const readOnlyMuteEvents = await followerInput(viewer, 'mute'); await allAt(42, true);
    const readOnlyVolumeEvents = await followerInput(viewer, 'volume'); await allAt(42, true);
    states = await snapshot('read-only native mute/volume inputs return to shared audio and keep custom UI consistent; no room write');
    checks.at(-1).inputEvents = { mute: readOnlyMuteEvents, volume: readOnlyVolumeEvents };
    assert(states[2].writes.length === readOnlyWrites && states.every(s => s.shared.volume === .42 && s.shared.muted === true), 'read-only changed shared audio');
    const otherWrites = (await inspect(other)).writes.length;
    await followerInput(other, 'mute'); await allAt(42, true);
    await followerInput(other, 'volume'); await allAt(42, true);
    states = await snapshot('other writable non-owner native audio also follows room without publishing');
    assert(states[1].writes.length === otherWrites, 'non-owner writer published native audio');

    await configure({ syncVolume: false, syncMuted: false });
    await nativeVolume(viewer, 19); await consistent(viewer);
    states = await snapshot('read-only native audio remains local and mirrors custom UI with synchronization off');
    assert(states[2].volume === .19 && states[2].writes.length === readOnlyWrites, 'local read-only audio was overwritten or published');
    await configure({ syncVolume: true, syncMuted: true }); await allAt(42, true);

    await page.evaluate(id => {
      const c = window.manager.queryOne(id).appResult.controller; c.setVolume(0); c.setMute(false);
    }, id);
    await allAt(0, false);
    states = await snapshot('original custom-controller commands synchronize 0% without defaulting to 100%');
    assert(states.every(s => s.shared.volume === 0 && s.shared.muted === false), 'zero volume shared state wrong');

    await page.locator(`[data-audio-app="${id}"]`).hover();
    const bar = page.locator(`[data-audio-app="${id}"] .custom-plyr-volume-slider-container`);
    const r = await bar.boundingBox();
    await page.mouse.click(r.x + r.width * .62, r.y + r.height / 2);
    await page.waitForFunction(id => window.manager.queryOne(id).appResult.controller.context.storage.state.volume > .4, id);
    const custom = Math.round((await inspect(page)).shared.volume * 100);
    await allAt(custom, false); await snapshot('original custom volume slider still synchronizes all native players');

    await configure({ syncVolume: false, syncMuted: true });
    const beforeMixed = (await inspect(page)).writes.length;
    await nativeVolume(page, 23); await consistent(page);
    states = await snapshot('syncVolume=false keeps native volume local while syncMuted remains enabled');
    assert(states[0].shared.volume === custom / 100 && states[0].writes.length === beforeMixed, 'local volume ignored independent sync flags');
    await nativeMute(page); await allAt(null, true);
    states = await snapshot('syncMuted=true still shares native mute with volume synchronization disabled');
    assert(states[0].volume === .23 && states.every(s => s.shared.muted), 'mixed mute changed native volume unexpectedly');

    // Enabling sync with the SAME room target must restore it after local changes.
    await configure({ syncVolume: true });
    await allAt(custom, true); await snapshot('enabling volume sync reapplies existing room volume after local adjustment');
    await configure({ syncMuted: false, volume: .44, muted: false }); await allAt(44, false);
    const beforeLocalMute = (await inspect(page)).writes.length;
    await nativeMute(page); await allAt(44, true);
    states = await snapshot('syncVolume=true shares native mute even when syncMuted=false');
    assert(states.every(s => s.muted && s.shared.muted) && states[0].writes.length > beforeLocalMute, 'volume sync did not share native mute');
    await nativeVolume(page, 17); await allAt(17, null);
    const nativeMuted = (await inspect(page)).muted;
    await allAt(17, nativeMuted);
    states = await snapshot('native volume and mute converge with syncVolume=true and syncMuted=false');
    assert(states.every(s => s.shared.volume === .17 && s.shared.muted === nativeMuted), 'volume and native mute did not converge');

    await configure({ syncVolume: true, syncMuted: true, volume: .44, muted: false }); await allAt(44, false);
    await page.evaluate(id => {
      const c = window.manager.queryOne(id).appResult.controller; c.setVolume(.72); c.setVolume(.31);
    }, id);
    await allAt(31, false); await snapshot('rapid original custom commands converge on newest shared target without native echo');
    await other.reload(); await ready(other); await allAt(31, false);
    states = await snapshot('refresh restores shared volume to native/Plyr/UI without publishing initial native defaults');
    assert(states[1].writes.length === 0 && states[2].writes.length === 0, 'peer echoed initialization or received audio');

    // Delay only the audio sampler to reproduce native mute -> Plyr pause in
    // one sampling window. Both controls are still real iframe pointer input.
    for (const shared of [false, true]) for (const [p, role] of [[page, 'publisher'], [viewer, 'read-only']]) {
      await configure({ syncVolume: shared, syncMuted: shared, muted: false });
      const paused = await page.evaluate(id => window.manager.queryOne(id).appResult.controller.context.storage.state.youtubePlayback.state[0], id);
      if (paused) await page.locator(`[data-audio-app="${id}"] .custom-plyr-play-button`).click();
      await p.waitForFunction(id => window.manager.queryOne(id).appResult.controller.player.embed.getPlayerState() === 1, id);
      await consistent(p);
      await p.evaluate(id => {
        const c = window.manager.queryOne(id).appResult.controller, sync = c.youtubeAudioSync;
        c.__heldAudioSample = sync.sample; sync.sample = () => {};
        c.__audioRaceEvents = [];
        c.player.on('statechange', e => c.__audioRaceEvents.push(e.detail.code));
      }, id);
      await nativeMute(p);
      const beforePause = await inspect(p);
      assert(beforePause.muted && !beforePause.plyrMuted, 'audio sampler delay did not create the audited stale-cache race');
      const r = await p.locator(`[data-audio-app="${id}"] iframe`).boundingBox();
      await p.mouse.click(r.x + r.width / 2, r.y + r.height / 2);
      await p.waitForFunction(id => window.manager.queryOne(id).appResult.controller.__audioRaceEvents.includes(2), id);
      await p.waitForFunction(id => !window.manager.queryOne(id).appResult.controller.player.embed.isMuted(), id);
      await p.evaluate(id => {
        const c = window.manager.queryOne(id).appResult.controller;
        c.youtubeAudioSync.sample = c.__heldAudioSample; delete c.__heldAudioSample;
        c.youtubeAudioSync.sample();
      }, id);
      if (shared) await allAt(31, false);
      else await consistent(p);
      states = await snapshot(`${role} mute then pause with delayed rAF: final ${shared ? 'shared audio' : 'local UI'} remains consistent after Plyr implicit unmute`);
      checks.at(-1).controlledFault = 'audio sampler withheld until real native mute and pause complete';
      assert(states.every(s => s.shared.muted === false), 'implicit pause unmute left a different shared mute state');
      assert(states[role === 'publisher' ? 0 : 2].muted === false, 'native final mute was not mirrored');
    }
    for (const [p, name] of [[page, 'teacher-A'], [other, 'teacher-B'], [viewer, 'student']]) {
      await p.screenshot({ path: `output/playwright/plyr-youtube-audio-${name}.png` });
    }
    return { passed: true, checks };
  } catch (error) {
    await page.screenshot({ path: 'output/playwright/plyr-youtube-audio-failure.png' });
    const native = [];
    for (const [p, label] of [[page, 'creator'], [other, 'writer'], [viewer, 'student']].filter(([p]) => p)) {
      await p.screenshot({ path: `output/playwright/plyr-youtube-audio-failure-${label}.png` });
      native.push(await (await frame(p)).evaluate(() => ({
        video: (() => { const v = document.querySelector('video'); return { time: v?.currentTime, paused: v?.paused, muted: v?.muted, volume: v?.volume, ready: v?.readyState }; })(),
        buttons: Array.from(document.querySelectorAll('button')).map(e => ({ label: e.getAttribute('aria-label'), rect: e.getBoundingClientRect().toJSON() })),
      })).catch(() => null));
    }
    return { passed: false, error: String(error), checks,
      native,
      states: await Promise.all([page, other, viewer].filter(Boolean).map(p => inspect(p).catch(() => null))) };
  } finally {
    for (const p of [page, other, viewer].filter(Boolean)) await p.evaluate(id => {
      const c = window.manager?.queryOne(id)?.appResult?.controller;
      if (c?.__heldAudioSample) { c.youtubeAudioSync.sample = c.__heldAudioSample; delete c.__heldAudioSample; }
    }, id).catch(() => {});
    for (const context of contexts) await context.close();
    if (id) await page.evaluate(id => window.manager.closeApp(id), id);
  }
}
