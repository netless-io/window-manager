// Delayed API and command arbitration against the built Controller; no time windows.
async (page) => page.evaluate(async () => {
  const { Controller } = await import('/node_modules/@netless/app-plyr/dist/main.es.js');
  const checks = [], writes = [], calls = [];
  const assert = (value, message) => { if (!value) throw Error(message); };
  const actual = { code: 2, time: 10, rate: 1, loaded: 1 };
  const state = { src: 'POq5FCnwCbI', provider: 'youtube', youtubeInteractionMode: 'owner', youtubeOwnerUid: 'A',
    youtubePlayback: { id: 'initial', author: 'A', source: 'command', state: [true, 90000, 100000], rate: 1 } };
  const room = { uid: 'A', observerId: 1, isWritable: true, phase: 'connected', calibrationTimestamp: 100000,
    state: { roomMembers: [{ memberId: 1, payload: { uid: 'A' } }] } };
  const context = { storage: { state, setState(value) { writes.push(value); Object.assign(state, value); },
    addStateChangedListener() { return () => {}; } }, getRoom: () => room, getIsWritable: () => room.isWritable,
    emitter: { on() { return () => {}; } } };
  const media = document.createElement('div'); media.volume = 1; media.muted = false;
  const api = { getPlayerState: () => actual.code, getCurrentTime: () => actual.time, getDuration: () => 300,
    getVideoLoadedFraction: () => actual.loaded,
    getPlaybackRate: () => actual.rate, getAvailablePlaybackRates: () => [.5, .75, 1, 1.25, 1.5, 2],
    getVolume: () => 100, isMuted: () => false, setVolume() {}, mute() {}, unMute() {} };
  const listeners = new Map();
  const emit = name => { for (const listener of listeners.get(name) || []) listener(); };
  const engine = { embed: api, media, config: { volume: 1, muted: false }, duration: 300,
    on(name, fn) { if (!listeners.has(name)) listeners.set(name, new Set()); listeners.get(name).add(fn); },
    off(name, fn) { listeners.get(name)?.delete(fn); }, destroy() {},
    get currentTime() { return actual.time; }, set currentTime(value) { calls.push(['seek', value]); },
    get speed() { return actual.rate; }, set speed(value) { calls.push(['rate', value]); },
    get paused() { return actual.code !== 1; }, play() { calls.push(['play']); }, pause() { calls.push(['pause']); },
    volume: 1, muted: false };
  const c = new Controller(context, { info() {}, warn() {}, error() {} });
  c.player = engine;
  c.mountYouTubePlaybackSync();
  const sync = c.youtubePlaybackSync;
  const sample = () => sync.refresh();
  const target = (id, paused, seconds, rate = 1) => {
    const now = room.calibrationTimestamp;
    state.youtubePlayback = { id, author: 'B', source: 'command', rate,
      state: paused ? [true, now - seconds * 1000 / rate, now] : [false, now - seconds * 1000 / rate] };
  };
  try {
    sample(); assert(sync.phase === 'publishing' && !writes.length, 'initial room state was published as native defaults');
    actual.code = 1; sample();
    assert(writes.length === 1 && state.youtubePlayback.state[0] === false, 'native play not published');
    actual.code = 2; sample();
    assert(writes.length === 2 && state.youtubePlayback.state[0] === true, 'native pause under 1s was lost');
    checks.push('creator publishes play/pause immediately even with zero progress difference; initialization emits no native write');

    actual.code = 3; actual.time = 5;
    for (let i = 0; i < 1000; i++) sample();
    assert(writes.length === 2, 'buffering published a false pause or old progress');
    actual.code = 1; sample();
    assert(writes.length === 3 && Math.abs(c.progressTime / 1000 - 5) < .01, 'buffer recovery did not re-anchor actual progress');
    checks.push('buffering never publishes; stable recovery re-anchors actual progress without a suppression timeout');

    target('remote120', false, 120); sample();
    for (let i = 0; i < 1000; i++) sample();
    assert(writes.length === 3 && calls.some(v => v[0] === 'seek' && v[1] === 120), 'old engine state overwrote incoming command');
    target('newest45', false, 45); sample();
    actual.time = 120; sample();
    assert(writes.length === 3 && sync.phase === 'applying', 'older seek result overwrote the newest room target');
    actual.time = 45; sample();
    assert(sync.phase === 'publishing' && writes.length === 3, 'latest target acknowledgement caused an echo');
    actual.time = 45.8; sample();
    assert(writes.length === 3, 'sub-second native drift needlessly rewrote the shared timeline');
    actual.time = 45;
    checks.push('slow and superseded commands block native publication until the newest target is observed; acknowledgements do not echo');

    target('rate2', false, 45, 2); sample();
    actual.rate = 2; sample();
    room.calibrationTimestamp += 1000; actual.time += 2; sample();
    assert(Math.abs(c.progressTime / 1000 - 47) < .01 && writes.length === 3, 'shared playback rate did not advance the timeline');
    actual.rate = 1.5; sample();
    assert(writes.length === 4 && state.youtubePlayback.rate === 1.5, 'native playback rate not published');
    checks.push('shared rate controls the timeline; creator native rate changes publish one atomic target');

    room.isWritable = false; sample();
    actual.code = 2; sample();
    assert(writes.length === 4 && calls.at(-1)[0] === 'play', 'read-only creator changed the room instead of following');
    actual.code = 1; sample(); actual.time += 20; sample();
    assert(calls.at(-1)[0] === 'seek' && writes.length === 4, 'follower native seek did not align locally');
    actual.time = c.progressTime / 1000; sample();
    target('paused60', true, 60, 1.5); sample(); actual.code = 2; actual.time = 60; sample();
    actual.time = 70; sample();
    assert(calls.slice(-2).some(v => v[0] === 'seek' && v[1] === 60) && writes.length === 4, 'paused follower progress was not checked');
    checks.push('read-only creator follows room play/seek locally, including paused drift, and never publishes');

    room.phase = 'reconnecting'; const before = calls.length;
    target('duringDisconnect', true, 80); sample();
    assert(calls.length === before && writes.length === 4 && sync.phase === 'offline', 'disconnected engine was driven or published');
    room.phase = 'connected'; room.isWritable = true; sample();
    assert(sync.phase === 'applying' && writes.length === 4, 'reconnect published defaults before restoring the room');
    actual.time = 80; actual.rate = 1; sample();
    checks.push('reconnect restores the newest room target before enabling native publication');

    room.state.roomMembers.push({ memberId: 2, payload: { uid: 'A' } }); sample();
    assert(!c.isYouTubePublisher(), 'duplicate UID has two publishers');
    actual.code = 1; sample(); assert(writes.length === 4, 'old duplicate session published native play');
    room.state.roomMembers.pop(); sample();
    assert(sync.phase === 'applying' && writes.length === 4, 'publisher handback skipped applying the current target');
    actual.code = 2; sample(); assert(sync.phase === 'publishing', 'publisher handback never confirmed');
    checks.push('newest live connection for the creator UID owns publication; handback first confirms current room state');

    target('pausedCued100', true, 100); sample(); actual.time = 100; actual.code = -1; sample(); sample();
    assert(sync.phase === 'publishing' && writes.length === 4, 'paused cued/unstarted seek remained pending or was republished');
    checks.push('paused seek can confirm a matching cued/unstarted position without treating loading as native playback');

    target('loading110', true, 110); actual.loaded = 0; actual.time = 110; sample();
    assert(sync.phase === 'applying' && writes.length === 4, 'unloaded reported seek position was prematurely confirmed');
    assert(engine.muted && calls.at(-1)[0] === 'play', 'unloaded paused seek did not start muted decoder priming');
    target('loadingNewest130', true, 130); sample();
    actual.loaded = 1; actual.code = 1; actual.time = 110; sample();
    assert(sync.phase === 'applying' && writes.length === 4, 'old decoder result confirmed a superseded paused target');
    actual.time = 130;
    actual.loaded = 1; actual.code = 1; sample();
    assert(calls.at(-1)[0] === 'pause' && writes.length === 4, 'play after cued seek escaped the latest paused command');
    actual.code = 2; sample();
    assert(sync.phase === 'publishing' && !engine.muted && writes.length === 4, 'loaded paused target was not confirmed or local mute was not restored');
    checks.push('unloaded cued positions prime muted, confirm only the newest paused target, restore local mute and never publish');

    target('primeShared140', true, 140); actual.code = -1; actual.loaded = 0; actual.time = 140; sample();
    state.syncMuted = true; state.muted = true;
    actual.loaded = 1; actual.code = 1; sample(); actual.code = 2; sample();
    assert(engine.muted && writes.length === 4, 'decoder priming restored stale local mute over current shared mute');
    state.syncMuted = false; engine.muted = false;
    checks.push('decoder priming respects a shared mute command arriving while loading');

    target('primeVolumeSync150', true, 150); actual.code = -1; actual.loaded = 0; actual.time = 150; sample();
    state.syncVolume = true; state.muted = true;
    actual.loaded = 1; actual.code = 1; sample(); actual.code = 2; sample();
    assert(engine.muted && writes.length === 4, 'volume sync did not include mute during decoder priming');
    state.syncVolume = false; engine.muted = false;
    checks.push('syncVolume=true/syncMuted=false restores shared mute after decoder priming');

    room.isWritable = false; target('drift100', false, 100); actual.time = 100; actual.code = 1; sample();
    actual.time = 98; sample();
    assert(calls.at(-1)[0] === 'rate' && calls.at(-1)[1] === 1.5 && writes.length === 4, 'small follower drift did not use rate correction');
    actual.rate = 1.5; actual.time = 99.5; sample();
    assert(calls.at(-1)[0] === 'rate' && calls.at(-1)[1] === 1 && writes.length === 4, 'follower did not restore shared base rate');
    checks.push('small follower drift uses supported correction rates and returns to the shared base without publication');

    actual.rate = 1; actual.time = 20;
    target('interruptedPaused100', true, 100); sample();
    actual.code = 2;
    const beforeRetry = calls.filter(v => v[0] === 'seek').length;
    for (let i = 0; i < 1000; i++) sample();
    assert(calls.filter(v => v[0] === 'seek').length === beforeRetry, 'rAF spammed an unconfirmed seek');
    actual.time = 20.25; sample();
    assert(calls.filter(v => v[0] === 'seek').length === beforeRetry + 1 && calls.at(-2)?.[1] === 100,
      'new paused position without a state event did not retry overwritten seek');
    for (let i = 0; i < 1000; i++) sample();
    assert(calls.filter(v => v[0] === 'seek').length === beforeRetry + 1, 'unchanged native position flooded recovery commands');
    actual.time = 100; emit('statechange');
    assert(sync.phase === 'following' && writes.length === 4, 'paused seek recovery published or failed confirmation');
    checks.push('paused native seek without state event retries room goal once per new position; unchanged observations never flood seek');

    target('buffering120', false, 120); sample(); actual.code = 3;
    const duringLoad = calls.length; emit('statechange');
    for (let i = 0; i < 1000; i++) sample();
    assert(calls.length === duringLoad, 'buffering cleared pending transport');
    actual.code = 1; actual.time = 30; emit('statechange');
    assert(calls.at(-1)[0] === 'seek' && calls.at(-1)[1] === 120, 'stable recovery did not retry pending seek');
    target('newer90', false, 90); sample();
    actual.time = 120; emit('statechange');
    assert(calls.at(-1)[0] === 'seek' && calls.at(-1)[1] === 90 && writes.length === 4, 'old completion replayed the old target');
    actual.time = 90; emit('statechange');
    assert(sync.phase === 'following', 'newest room goal did not recover');
    checks.push('buffering does not retry; stale completion after a newer room command only retries the newest goal');

    target('interruptedRate2', false, 90, 2); sample(); actual.rate = 1.5;
    const beforeRate = calls.filter(v => v[0] === 'rate').length;
    for (let i = 0; i < 1000; i++) sample();
    assert(calls.filter(v => v[0] === 'rate').length === beforeRate, 'rAF spammed rate changes');
    emit('ratechange');
    assert(calls.filter(v => v[0] === 'rate').length === beforeRate + 1 && calls.at(-1)[1] === 2, 'native rate overwrote pending rate forever');
    actual.rate = 2; emit('ratechange');
    assert(sync.phase === 'following' && writes.length === 4, 'rate acknowledgement caused a room echo');
    checks.push('native rate superseding pending 2x is corrected on ratechange and acknowledgement never echoes');

    target('interruptedPause', true, 90, 2); sample(); actual.code = 1;
    const beforePause = calls.filter(v => v[0] === 'pause').length;
    emit('statechange');
    assert(calls.filter(v => v[0] === 'pause').length === beforePause + 1, 'same-code stable native play blocked pending pause');
    actual.code = 2; emit('statechange');
    assert(sync.phase === 'following' && writes.length === 4, 'pause recovery changed the room');
    checks.push('native play before pause acknowledgement re-executes room pause without changing authority');

    await c.destroy(); const count = calls.length; sample(); emit('statechange'); emit('ratechange');
    assert(calls.length === count && [...listeners.values()].every(v => !v.size), 'destroyed sync retained monitoring or issued commands');
    checks.push('destroy removes monitoring and blocks further engine commands');
    return { passed: true, checks };
  } finally { if (c.player) await c.destroy(); }
})
