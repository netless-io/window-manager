// Actual built Controller + delayed YouTube audio/cache setters, no live iframe.
async (page) => page.evaluate(async () => {
  const { Controller } = await import('/node_modules/@netless/app-plyr/dist/main.es.js');
  const checks = [], commands = [], writes = [];
  const assert = (v, m) => { if (!v) throw Error(m); };
  const state = { src: 'POq5FCnwCbI', provider: 'youtube', youtubeInteractionMode: 'owner', youtubeOwnerUid: 'A',
    volume: .42, muted: true, syncVolume: true, syncMuted: false };
  const room = { uid: 'B', observerId: 2, isWritable: false, phase: 'connected',
    state: { roomMembers: [] } };
  const context = { getRoom: () => room, getIsWritable: () => room.isWritable,
    storage: { state, setState(v) { writes.push(v); Object.assign(state, v); }, addStateChangedListener: () => () => {} },
    emitter: { on: () => () => {} } };
  const actual = { volume: 42, muted: true };
  let delayed = false, rendered;
  const api = { getVolume: () => actual.volume, isMuted: () => actual.muted,
    setVolume(v) { commands.push(['volume', v]); if (!delayed) actual.volume = Math.round(v); },
    mute() { commands.push(['muted', true]); if (!delayed) actual.muted = true; },
    unMute() { commands.push(['muted', false]); if (!delayed) actual.muted = false; } };
  const media = document.createElement('div');
  let volume = .42, muted = true;
  const change = () => media.dispatchEvent(new Event('volumechange', { bubbles: true }));
  Object.defineProperties(media, {
    volume: { get: () => volume, set(v) { volume = v; api.setVolume(v * 100); change(); } },
    muted: { get: () => muted, set(v) { muted = v; api[v ? 'mute' : 'unMute'](); api.setVolume(volume * 100); change(); } },
  });
  const player = { embed: api, media, config: { volume, muted },
    get volume() { return media.volume; }, set volume(v) { media.volume = v; if (v > 0 && this.muted) this.muted = false; },
    get muted() { return media.muted; }, set muted(v) { media.muted = v; }, destroy() {} };
  const c = new Controller(context, { info() {}, warn() {}, error() {} });
  c.player = player;
  c.customControls = { volume(v, m) { rendered = { volume: v, muted: m }; }, destory() {} };
  c.youtubePlaybackSync = { phase: 'following', isPriming: false, destroy() {} };
  c.mountYouTubeAudioSync();
  const sync = c.youtubeAudioSync, sample = () => sync.sample();
  const at = (v, m) => actual.volume === v && actual.muted === m && player.volume === v / 100 &&
    player.muted === m && rendered.volume === v / 100 && rendered.muted === m;
  try {
    sample(); actual.volume = 19; actual.muted = false; sample(); sample();
    assert(at(42, true) && !writes.length, 'read-only native audio did not return to shared volume/mute');
    checks.push('read-only native volume and mute return to room state, including syncVolume=true/syncMuted=false');
    room.isWritable = true; actual.volume = 23; actual.muted = false; sample(); sample();
    assert(at(42, true) && !writes.length, 'non-owner writer published native audio or failed correction');
    checks.push('other writable user native audio follows room without publishing');

    state.syncVolume = state.syncMuted = false; const beforeLocal = commands.length;
    actual.volume = 31; actual.muted = false; sample();
    assert(at(31, false) && commands.length === beforeLocal && !writes.length, 'local audio was corrected or shared');
    checks.push('both sync flags off preserve native audio and mirror UI without commands or room writes');
    state.syncMuted = true; actual.volume = 27; sample(); sample();
    assert(at(27, true) && !writes.length, 'mute-only sync overwrote local volume');
    checks.push('mute-only sync restores shared mute and preserves actual local volume');

    state.syncVolume = true; state.volume = .375; actual.volume = 38; sample(); sample();
    const rounded = commands.length; for (let n = 0; n < 1000; n++) sample();
    assert(at(38, true) && commands.length === rounded, 'fractional shared volume caused repeated rounded commands');
    checks.push('YouTube percentage rounding does not generate repeated correction commands');

    state.volume = .55; delayed = true; sample();
    const pending = commands.length; for (let n = 0; n < 1000; n++) sample();
    assert(commands.length === pending && sync.pendingVolume, 'slow audio acknowledgement was flooded');
    actual.volume = 55; delayed = false; sample();
    assert(at(55, true) && !writes.length, 'delayed shared audio failed confirmation');
    checks.push('slow audio getters wait for the shared target without flooding commands or publishing stale values');

    c.youtubePlaybackSync.phase = 'applying'; c.youtubePlaybackSync.isPriming = true;
    state.muted = false; actual.muted = true; player.muted = true; sample();
    const priming = commands.length; for (let n = 0; n < 20; n++) sample();
    assert(commands.length === priming && actual.muted, 'follower audio prematurely unmuted decoder priming');
    c.youtubePlaybackSync.phase = 'following'; c.youtubePlaybackSync.isPriming = false;
    sample(); sample();
    assert(at(55, false), 'shared audio did not reconcile after priming when observation stayed unchanged');
    checks.push('decoder priming keeps temporary mute, then unchanged audio is reconciled once following resumes');

    state.muted = true; sample(); sample();
    api.unMute(); sample(); sample();
    assert(at(55, true) && !writes.length, 'implicit unmute acknowledgement left follower different from room');
    checks.push('implicit Plyr unmute still converges to shared mute rather than being lost in command echo filtering');

    state.syncVolume = state.syncMuted = false; api.unMute(); sample();
    assert(at(55, false) && !writes.length, 'local implicit audio change failed UI mirroring');
    checks.push('without sync, final implicit audio value is mirrored to UI and never shared');
    await c.destroy(); const count = commands.length; sample();
    assert(commands.length === count && !writes.length, 'destroyed follower audio continued reconciling');
    checks.push('follower correction is disposed without retained room writes');
    return { passed: true, checks };
  } finally { if (c.player) await c.destroy(); }
})
