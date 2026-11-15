#!/usr/bin/env node
/* Loads saved progress records (tests/fixtures/progress-*.json) through the app's own
   normalizeProgress and mergeProgress, taken straight out of index.html.
   Usage:  node tests/progress.test.js        (plain Node; exits 1 on failure) */
const fs = require('fs');
const path = require('path');
const assert = require('assert');

const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
// Pull one top-level function's source out of index.html by matching its braces.
function fnSource(name) {
  const at = html.indexOf('\nfunction ' + name + '(');
  if (at < 0) throw new Error('function not found: ' + name);
  let i = html.indexOf('{', at), depth = 0;
  for (; i < html.length; i++) {
    if (html[i] === '{') depth++;
    else if (html[i] === '}' && --depth === 0) break;
  }
  return html.slice(at + 1, i + 1);
}
const lib = new Function(['normalizeProgress', 'mergeProgress', 'daysBetween', 'todayStr'].map(fnSource).join('\n')
  + '\nreturn { normalizeProgress, mergeProgress };')();

const dir = path.join(__dirname, 'fixtures');
const load = f => JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
const files = fs.readdirSync(dir).filter(f => /^progress-.*\.json$/.test(f));
assert.ok(files.length >= 3, 'expected at least three fixtures');

let checks = 0;
files.forEach(f => {
  const raw = load(f);
  const p = lib.normalizeProgress(JSON.parse(JSON.stringify(raw)));
  ['xp', 'streak', 'chapters', 'selectedTrack'].forEach(k => assert.ok(k in p, `${f}: ${k} missing after normalize`));
  // nothing the learner earned is dropped
  Object.keys(raw.chapters || {}).forEach(id => assert.deepStrictEqual(p.chapters[id], raw.chapters[id], `${f}: chapter ${id} changed`));
  assert.strictEqual(p.xp, raw.xp || 0, `${f}: xp changed`);
  checks++;
  // merging with itself and with every other fixture loses nothing
  files.forEach(g => {
    const other = load(g);
    const m = lib.mergeProgress(JSON.parse(JSON.stringify(raw)), JSON.parse(JSON.stringify(other)));
    assert.strictEqual(m.xp, Math.max(raw.xp || 0, other.xp || 0), `${f}+${g}: xp`);
    [raw, other].forEach(src => Object.entries(src.chapters || {}).forEach(([id, ch]) => {
      Object.entries(ch.exercises || {}).forEach(([ex, pct]) =>
        assert.ok(m.chapters[id].exercises[ex] >= pct, `${f}+${g}: chapter ${id} ${ex} lost its score`));
      (ch.speakAttemptedIdx || []).forEach(i =>
        assert.ok(m.chapters[id].speakAttemptedIdx.includes(i), `${f}+${g}: chapter ${id} lost speaking ${i}`));
    }));
    checks++;
  });
});
console.log(`OK — ${files.length} fixtures, ${checks} load/merge checks passed.`);
