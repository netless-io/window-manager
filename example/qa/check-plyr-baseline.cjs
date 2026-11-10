// Verify legacy playback/seek/UI remain 0.2.12, allowing explicit owner-mode branches.
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const repo = path.resolve(__dirname, '../../../slide-app');
const ts = require(path.join(repo, 'node_modules/typescript'));
const file = 'packages/app-plyr/src/controller.ts';
const baseline = execFileSync('git', ['show', `a80584e:${file}`], { cwd: repo, encoding: 'utf8' });
const current = fs.readFileSync(path.join(repo, file), 'utf8');
const parse = text => ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
const oldAST = parse(baseline), newAST = parse(current);
const findClass = (ast, name) => ast.statements.find(s => ts.isClassDeclaration(s) && s.name.text === name);
const before = findClass(oldAST, 'Controller'), after = findClass(newAST, 'Controller');
const allowed = new Set(['constructor', 'mountPlayer', 'destroy']);
const checked = [];
for (const member of before.members) {
  const name = ts.isConstructorDeclaration(member) ? 'constructor' : member.name?.getText(oldAST);
  if (!name || allowed.has(name)) continue;
  const next = after.members.find(m => m.kind === member.kind && m.name?.getText(newAST) === name);
  let expected = member.getText(oldAST);
  if (name === 'progressTime') expected = expected.replace('get progressTime(): number {', `get progressTime(): number {
    if (this.youtubeOwnerMode && this.context.storage.state.youtubePlayback) {
      const { state, rate } = this.context.storage.state.youtubePlayback;
      return Math.max(0, Math.min(((state[0] ? state[2] : this.calibrationTimestamp) - state[1]) * rate,
        this.duration ? this.duration * 1000 : Infinity));
    }`);
  if (name === 'playTimeState') expected = expected.replace('get playTimeState(): PlayTimeState | undefined {',
    'get playTimeState(): PlayTimeState | undefined {\n    if (this.youtubeOwnerMode) return this.context.storage.state.youtubePlayback?.state;');
  if (name === 'willsyncPlayTimeState') expected = expected.replace('=> {',
    '=> {\n    if (this.youtubeOwnerMode) { this.youtubePlaybackSync?.refresh(); return; }');
  if (name === 'calibrationProgressTime' || name === 'keepCheckPlayerStateInSync') {
    expected = expected.replace('if (this.isDestroying)', 'if (this.isDestroying || this.youtubeOwnerMode)');
  }
  if (name === 'cancleCalibrationProgressTime') expected = expected.replace('=> {', '=> {\n    if (this.youtubeOwnerMode) return;');
  if (name === 'setPlayTimeStateData') expected = expected.replace('    this.context.storage.setState({ playTimeState });', `    if (this.youtubeOwnerMode) {
      const seconds = ((playTimeState[0] ? playTimeState[2] : this.calibrationTimestamp) - playTimeState[1]) / 1000;
      this.writeYouTubePlayback(playTimeState[0], seconds, this.context.storage.state.youtubePlayback?.rate || 1, "command");
      this.youtubePlaybackSync?.refresh();
      return;
    }
    this.context.storage.setState({ playTimeState });`);
  if (name === 'volume' || name === 'volumeData') expected = expected.replace('state.volume || 1', 'state.volume ?? 1');
  if (name === 'hasPermission' || name === 'attrsUpdateHandler') expected = expected.replaceAll('this.context.storage.state.syncMuted', 'this.syncMuted');
  if (name === 'willSyncPlayerState') expected = expected
    .replace('const { volume, muted, playTimeState } = target;', 'const { volume, muted, playTimeState } = target;\n      const audioMuted = isNumber(volume) && this.syncMuted\n        ? this.mutedData : muted;')
    .replace('this.player.volume = volume as number;', 'if (this.player.volume !== volume) this.player.volume = volume as number;')
    .replace('this.customControls.volume(volume);', 'this.customControls.volume(volume, this.player.muted);')
    .replace('if (isBoolean(muted))', 'if (isBoolean(audioMuted))')
    .replace('this.player.muted = muted as boolean;', 'if (this.player.muted !== audioMuted) this.player.muted = audioMuted as boolean;')
    .replace('volume || this.player.volume, muted', 'volume ?? this.player.volume, audioMuted');
  if (!next || expected !== next.getText(newAST)) throw Error(`Original Controller member changed beyond specified audio fixes: ${name}`);
  checked.push(name);
}
if (findClass(oldAST, 'CustomPlyrControls').getText(oldAST) !== findClass(newAST, 'CustomPlyrControls').getText(newAST)) {
  throw Error('Original CustomPlyrControls changed');
}
// The mount method only adds options and attaches a separate overlay. Player callbacks must be identical.
const getMount = ast => findClass(ast, 'Controller').members.find(m => m.name?.getText(ast) === 'mountPlayer');
const events = ast => {
  const result = [];
  const visit = node => {
    if (ts.isCallExpression(node) && node.expression.getText(ast) === 'this.player.on') result.push(node.getText(ast)
      .replace('            this.mountYouTubePlaybackSync();\n', '')
      .replace('          if (this.isDestroying) return;\n', '')
      .replace('!this.context.storage.state.syncVolume || !this.syncMuted', '!syncVolume || !syncMuted')
      .replaceAll('if (!this.youtubeOwnerMode && ', 'if ('));
    ts.forEachChild(node, visit);
  };
  visit(getMount(ast));
  return result;
};
if (JSON.stringify(events(oldAST)) !== JSON.stringify(events(newAST))) throw Error('Original player callbacks changed');
console.log(JSON.stringify({ passed: true, baseline: 'a80584e / 0.2.12',
  checkedControllerMembers: checked, audioFixes: ['zero volume defaults', 'skip equal audio targets and render mute with volume', 'volume sync includes mute; preserve shared mute when applying volume'],
  unchangedCustomControls: true, unchangedLegacyMountPlayerEvents: true,
  ownerModeBranches: ['rate-aware timeline', 'atomic command target', 'separate engine reconciliation', 'native event publication disabled in original handlers'] }, null, 2));
