// Deterministic delayed-API tests against the actual built Controller.
async (page) => page.evaluate(async () => {
  const { Controller } = await import('/node_modules/@netless/app-plyr/dist/main.es.js');
  const assert = (v, message) => { if (!v) throw Error(message); };
  const writes = [], commands = [], checks = [];
  let writable = true;
  let rendered;
  let forwarded = 0;
  const native = { volume: 100, muted: false };
  const state = { src: 'POq5FCnwCbI', provider: 'youtube', youtubeInteractionMode: 'overlay',
    volume: 1, muted: false, syncVolume: false, syncMuted: false };
  const room = { isWritable: true, phase: 'connected', calibrationTimestamp: 100000,
    callbacks: { on() {}, off() {} } };
  const context = { storage: { state, setState(update) { writes.push(update); Object.assign(state, update); },
    addStateChangedListener() { return () => {}; } }, emitter: { on() { return () => {}; } },
    getIsWritable: () => writable, getRoom: () => room };
  const c = new Controller(context, { info() {}, warn() {}, error() {} });
  const media = document.createElement('div');
  let volume = 1, muted = false;
  const api = { getVolume: () => native.volume, isMuted: () => native.muted,
    setVolume: value => commands.push(['volume', value]),
    mute: () => commands.push(['muted', true]), unMute: () => commands.push(['muted', false]) };
  const original = { setVolume: api.setVolume, mute: api.mute, unMute: api.unMute };
  const changed = () => media.dispatchEvent(new Event('volumechange', { bubbles: true }));
  // Match Plyr 3.7's nonconfigurable provider cache, including the mute setter's
  // use of the cached volume. An adoption that commands YouTube fails assertions.
  Object.defineProperties(media, {
    volume: { get: () => volume, set(value) { volume = value; api.setVolume(value * 100); changed(); } },
    muted: { get: () => muted, set(value) { muted = value; api[value ? 'mute' : 'unMute'](); api.setVolume(volume * 100); changed(); } },
  });
  const engine = { media, embed: api, config: { volume: 1, muted: false }, duration: 300,
    get volume() { return media.volume; }, set volume(v) { media.volume = v; if (v > 0 && this.muted) this.muted = false; },
    get muted() { return media.muted; }, set muted(v) { media.muted = v; }, destroy() {} };
  c.player = engine;
  c.customControls = { volume(v, m) { rendered = { volume: v, muted: m }; }, destory() {} };
  c.mountYouTubeAudioSync();
  const sync = c.youtubeAudioSync;
  media.addEventListener('volumechange', () => forwarded++);
  const sample = () => sync.sample();
  const visible = (v, m) => engine.volume === v && engine.muted === m && rendered.volume === v && rendered.muted === m;
  try {
    native.volume = 36; native.muted = true; sample();
    assert(visible(.36, true) && !writes.length && !commands.length && forwarded === 0, 'native local adoption caused a command/event/write');
    c.setMute(false);
    assert(commands.at(-1)[0] === 'volume' && commands.at(-1)[1] === 36, 'unmute used stale pre-native volume');
    native.muted = false; sample();
    checks.push('native audio updates Plyr cache and UI locally; subsequent custom unmute preserves native volume');

    c.setVolume(.62);
    for (let i = 0; i < 1000; i++) sample();
    assert(sync.pendingVolume?.target === .62 && engine.volume === .62 && rendered.volume === .36 && !writes.length, 'slow target lost or actual UI froze');
    c.setVolume(.45);
    native.volume = 62; sample();
    assert(sync.pendingVolume?.target === .45 && rendered.volume === .62 && !writes.length, 'older command acknowledgement was published or actual UI froze');
    native.volume = 45; sample();
    assert(sync.pendingVolume === undefined && visible(.45, false) && !writes.length, 'latest target not acknowledged');
    checks.push('delayed and superseded API acknowledgements use target matching, without expiry windows or room echoes');

    c.setVolume(.62); native.volume = 70; sample();
    assert(!sync.pendingVolume && visible(.70, false) && !writes.length, 'unobserved intermediate target latched native audio');
    native.volume = 71; sample();
    assert(visible(.71, false) && !writes.length, 'native audio after command supersession stopped updating');
    checks.push('native 70% supersedes unobserved 62% target; later 71% continues mirroring without a timeout');
    c.setVolume(.45); native.volume = 45; sample();

    state.syncVolume = state.syncMuted = true; state.volume = .45;
    // Simulate the baseline room listener's already-applied audio snapshot.
    c.lastSyncState = { volume: .45, muted: false };
    native.volume = 28; native.muted = true; sample();
    assert(writes.length === 1 && writes[0].volume === .28 && writes[0].muted === true && visible(.28, true), 'native synchronized fields not published');
    const beforeEcho = commands.length;
    await c.willSyncPlayerState(writes[0]); sample();
    assert(commands.length === beforeEcho && writes.length === 1 && visible(.28, true), 'room echo reissued native audio commands');
    checks.push('writable native volume/mute publish once; matching room targets issue no redundant commands');

    state.volume = 0; state.muted = false;
    await c.willSyncPlayerState({ volume: 0, muted: false });
    for (let i = 0; i < 1000; i++) sample();
    assert(writes.length === 1, 'stale native audio overwrote incoming room target');
    native.volume = 0; native.muted = false; sample();
    assert(c.volumeData === 0 && c.volume === 0 && visible(0, false) && writes.length === 1, 'zero volume/default or room acknowledgement failed');
    checks.push('incoming room state suppresses stale observations; 0% stays 0% in room, player and UI');

    state.syncMuted = false;
    c.lastSyncState = { volume: state.volume, muted: state.muted };
    native.volume = 53; native.muted = true; sample();
    assert(writes.at(-1).volume === .53 && writes.at(-1).muted === true && state.muted === true && visible(.53, true), 'volume synchronization did not include mute');
    const mixedCommands = commands.length;
    await c.willSyncPlayerState({ volume: .53 }); sample();
    assert(commands.length === mixedCommands && visible(.53, true), 'volume-only echo unexpectedly unmuted the native player');
    checks.push('syncVolume=true includes native mute even when syncMuted=false; matching echoes preserve mute');

    writable = false; c.updateCustomControlCursor();
    const beforeDenied = writes.length;
    let denied = false;
    try { c.setMute(false); } catch { denied = true; }
    assert(denied && writes.length === beforeDenied && c.playerContainer.classList.contains('plyr-disabled-muted'),
      'read-only custom mute remained local/interactive with volume-only synchronization');
    writable = true; c.updateCustomControlCursor();
    checks.push('syncVolume=true/syncMuted=false disables read-only custom mute and its permission cursor');

    state.syncMuted = true; state.muted = true; state.volume = .62;
    const beforeRestore = writes.length;
    await c.willSyncPlayerState({ volume: .62 });
    native.volume = 62; native.muted = true; sample();
    assert(visible(.62, true) && writes.length === beforeRestore, 'reapplying shared volume lost synchronized mute');
    checks.push('reapplying volume preserves the shared mute target when mute synchronization is enabled');

    const beforeReadOnly = writes.length;
    state.syncMuted = true; room.isWritable = false;
    native.volume = 19; native.muted = false; sample();
    assert(writes.length === beforeReadOnly && visible(.19, false), 'read-only native audio wrote room state');
    room.isWritable = true; writable = false;
    native.volume = 20; native.muted = true; sample();
    assert(writes.length === beforeReadOnly && visible(.20, true), 'App read-only permission ignored');
    writable = true; room.phase = 'reconnecting';
    native.volume = 21; sample();
    assert(writes.length === beforeReadOnly && visible(.21, true), 'disconnected native audio wrote room state');
    checks.push('room/App read-only and disconnected audio stay local and keep the UI current');

    await c.destroy();
    assert(api.setVolume === original.setVolume && api.mute === original.mute && api.unMute === original.unMute, 'API hooks not restored');
    const lastRender = rendered;
    native.volume = 99; sample();
    assert(rendered === lastRender && writes.length === beforeReadOnly, 'destroyed monitor continued updating');
    checks.push('destroy cancels monitoring, removes listener and restores all API methods');
    return { passed: true, checks };
  } finally { if (c.player) await c.destroy(); }
})
