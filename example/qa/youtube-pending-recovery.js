// Real room + YouTube/native input. Only the initial parent API commands are
// deliberately withheld to reproduce a command replaced before acknowledgement.
async (page) => {
  const checks = [];
  let id, context, other;
  const assert = (v, m) => { if (!v) throw Error(m); };
  const controller = (p, fn, value) => p.evaluate(({ id, source, value }) =>
    (0, eval)(source)(window.manager.queryOne(id).appResult.controller, value),
    { id, source: fn.toString(), value });
  const frame = async p => (await p.locator(`[data-recovery="${id}"] iframe`).elementHandle()).contentFrame();
  const ready = async p => {
    await p.waitForFunction(id => window.manager?.queryOne(id)?.appResult?.controller?.youtubePlaybackSync, id, { timeout: 45000 });
    await p.evaluate(id => {
      const c = window.manager.queryOne(id).appResult.controller;
      c.playerContainer.dataset.recovery = id; c.__recoveryEvents = [];
      c.player.on('statechange seeked', event => c.__recoveryEvents.push({ type: event.type, code: event.detail?.code,
        actual: c.player.embed.getPlayerState(), time: c.player.embed.getCurrentTime(), pending: c.youtubePlaybackSync.pendingSeek }));
    }, id);
  };
  const inspect = p => controller(p, c => ({ target: c.context.storage.state.youtubePlayback,
    phase: c.youtubePlaybackSync.phase, pendingSeek: c.youtubePlaybackSync.pendingSeek,
    pendingRate: c.youtubePlaybackSync.pendingRate, time: c.player.embed.getCurrentTime(),
    rate: c.player.embed.getPlaybackRate(), writes: c.__recoveryWrites, fault: c.__recoveryFault,
    events: c.__recoveryEvents }));
  const at = async (seconds, rate = 1) => {
    for (const p of [page, other]) {
      await p.waitForFunction(({ id, seconds, rate }) => {
        const c = window.manager.queryOne(id).appResult.controller;
        return ['following', 'publishing'].includes(c.youtubePlaybackSync.phase) &&
          c.player.embed.getPlayerState() === 2 && Math.abs(c.player.embed.getCurrentTime() - seconds) < 1 &&
          c.player.embed.getPlaybackRate() === rate;
      }, { id, seconds, rate }, { timeout: 45000 });
      await (await frame(p)).waitForFunction(({ seconds, rate }) => {
        const v = document.querySelector('video');
        return v?.paused && v.readyState >= 2 && Math.abs(v.currentTime - seconds) < 1 && v.playbackRate === rate;
      }, { seconds, rate }, { timeout: 45000 });
    }
  };
  const nativeSeek = async seconds => {
    await page.bringToFront();
    const f = await frame(page);
    // Locate the wide native progress bar, rather than a volume slider.
    const point = await f.evaluate(seconds => {
      const e = Array.from(document.querySelectorAll('[role="slider"], .ytp-progress-bar'))
        .find(e => { const r = e.getBoundingClientRect(); return r.width > innerWidth / 2 && r.height < 50; });
      const r = e?.getBoundingClientRect(), duration = document.querySelector('video')?.duration;
      return r && { x: r.x + r.width * seconds / duration, y: r.y + r.height / 2, width: innerWidth, height: innerHeight };
    }, seconds);
    assert(point, 'native progress slider unavailable');
    const outer = await page.locator(`[data-recovery="${id}"] iframe`).boundingBox();
    await page.mouse.click(outer.x + point.x * outer.width / point.width, outer.y + point.y * outer.height / point.height);
  };
  const fault = async method => controller(page, (c, method) => {
    const api = c.player.embed, original = api[method].bind(api);
    c.__recoveryFault = { method, block: true, calls: [] };
    api[method] = (...args) => {
      const f = c.__recoveryFault;
      f.calls.push({ args, dropped: f.block });
      if (!f.block) return original(...args);
    };
  }, method);
  const seek = seconds => controller(other, (c, seconds) => c.seekTime(seconds), seconds);
  const pending = seconds => page.waitForFunction(({ id, seconds }) => {
    const c = window.manager.queryOne(id).appResult.controller;
    return c.youtubePlaybackSync.phase === 'applying' && Math.abs(c.youtubePlaybackSync.pendingSeek - seconds) < .01;
  }, { id, seconds });
  try {
    await page.waitForFunction(() => window.manager && window.room?.isWritable);
    const before = await page.evaluate(() => window.manager.queryAll().map(a => a.id));
    await page.getByRole('button', { name: 'YouTube (Plyr)', exact: true }).click();
    await page.waitForFunction(before => window.manager.queryAll().some(a => !before.includes(a.id)), before);
    id = await page.evaluate(before => window.manager.queryAll().find(a => !before.includes(a.id)).id, before);
    await ready(page);
    await page.locator(`[data-recovery="${id}"] .custom-plyr-play-button`).click();
    await page.waitForFunction(id => window.manager.queryOne(id).appResult.controller.player.embed.getPlayerState() === 1, id);
    await page.locator(`[data-recovery="${id}"] .custom-plyr-play-button`).click();
    context = await page.context().browser().newContext({ viewport: { width: 1280, height: 720 } });
    other = await context.newPage();
    const url = new URL(page.url()); url.searchParams.set('uid', 'pending-recovery-writer');
    await other.goto(url.href); await ready(other);
    await seek(20); await at(20);
    await controller(page, c => {
      c.__recoveryWrites = [];
      const original = c.context.storage.setState.bind(c.context.storage);
      c.context.storage.setState = data => { c.__recoveryWrites.push(data); return original(data); };
    });
    await fault('seekTo'); await seek(100); await pending(100);
    const initial = await inspect(page);
    assert(Math.abs(initial.time - 20) < 1, 'withheld seek was unexpectedly applied');
    await controller(page, async c => {
      const before = c.__recoveryFault.calls.length;
      for (let n = 0; n < 5; n++) await new Promise(requestAnimationFrame);
      if (c.__recoveryFault.calls.length !== before) throw Error('sampling repeated an unconfirmed seek');
      c.__recoveryFault.block = false;
    });
    await nativeSeek(30); await at(100);
    let result = await inspect(page);
    assert(result.target.id === initial.target.id && !result.writes.length &&
      result.fault.calls.some(v => !v.dropped && Math.abs(v.args[0] - 100) < 1), 'native seek replaced or failed to recover room goal');
    checks.push({ name: 'withheld seek100 overwritten by real native seek30 recovers to room100 without echo', initial, result });

    // The same wrapper can gate another command without stacking wrappers.
    await controller(page, c => { c.__recoveryFault.block = true; c.__recoveryFault.calls = []; });
    // Reuse the decoded 20s position to isolate command recovery from fetching
    // another cold media segment; the Fast 4G suite covers media interruption.
    await seek(120); await pending(120); await seek(20); await pending(20);
    const newest = await inspect(page);
    await controller(page, c => { c.__recoveryFault.block = false; });
    await nativeSeek(45); await at(20);
    result = await inspect(page);
    assert(result.target.id === newest.target.id && !result.writes.length &&
      result.fault.calls.filter(v => !v.dropped).every(v => Math.abs(v.args[0] - 20) < 1), 'stale result replayed an older target');
    checks.push({ name: 'newer room20 supersedes pending120; real native completion only retries newest target', result });

    await fault('setPlaybackRate');
    await controller(other, c => c.writeYouTubePlayback(true, 20, 2, 'command'));
    await page.waitForFunction(id => window.manager.queryOne(id).appResult.controller.youtubePlaybackSync.pendingRate === 2, id);
    const rateTarget = (await inspect(page)).target.id;
    await page.bringToFront(); const f = await frame(page);
    await f.locator('.player-settings-icon, .ytp-settings-button, button[aria-label*="设置"], button[aria-label*="Settings"]').click();
    await f.getByText(/^(?:速度|播放速度|Playback speed)$/).click();
    await controller(page, c => { c.__recoveryFault.block = false; });
    await f.getByText(/^1\.5(?:x|倍)?$/).click();
    await at(20, 2); result = await inspect(page);
    assert(result.target.id === rateTarget && !result.writes.length &&
      result.fault.calls.some(v => !v.dropped && v.args[0] === 2), 'native rate blocked pending target or published an echo');
    checks.push({ name: 'withheld 2x overwritten by real native menu1.5x recovers to room2x without echo', result });
    return { passed: true, faultInjection: 'parent seekTo/setPlaybackRate withheld until real native operation', checks };
  } catch (error) {
    const videos = [];
    for (const p of [page, other].filter(Boolean)) videos.push(await (await frame(p)).evaluate(() => {
      const v = document.querySelector('video');
      return { time: v?.currentTime, paused: v?.paused, ready: v?.readyState, rate: v?.playbackRate };
    }).catch(() => null));
    return { passed: false, error: String(error), checks, videos, state: id ? await inspect(page).catch(() => null) : null };
  } finally {
    if (context) await context.close();
    if (id) await page.evaluate(id => window.manager.closeApp(id), id).catch(() => {});
  }
}
