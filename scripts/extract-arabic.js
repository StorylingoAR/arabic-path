#!/usr/bin/env node
/* Lists every Arabic string the app can say, for the recorded voice clips.
   Usage:  node scripts/extract-arabic.js            writes audio/strings.json and prints a report
           node scripts/extract-arabic.js --check    report only, writes nothing

   It reads the lesson data out of index.html the same way validate-content.js does, cleans each
   string with the SAME code the app uses (the CLEAN-AR block of voice-module.js), and writes
     audio/strings.json = [ { text, id, kind, tracks, chapters }, … ]
   id = first 10 hex characters of the SHA-1 of the cleaned text = the clip's file name (audio/ar/<id>.mp3).
   No dependencies. The voice clips themselves are made in the video project, never here. */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const root = path.join(__dirname, '..');
const src = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const start = src.indexOf('<script>\n/* ====') + 9;
const code = src.slice(start, src.lastIndexOf('</script>'));
const data = code.slice(0, code.indexOf('const firebaseConfig'));
const { tracks, chapters } = new Function(data + '\nreturn { units, tracks, chapters };')();

// The app's own cleaning code, so a clip's key here is exactly what the app looks up.
const voice = fs.readFileSync(path.join(root, 'voice-module.js'), 'utf8');
const block = voice.slice(voice.indexOf('/* CLEAN-AR START'), voice.indexOf('/* CLEAN-AR END */'));
if (!block) { console.error('CLEAN-AR block not found in voice-module.js'); process.exit(2); }
const { cleanAr, arSpeakable, AR_LETTER_NAMES } = new Function(block + '\nreturn { cleanAr, arSpeakable, AR_LETTER_NAMES };')();

const MARKS = /[ً-ْٰ]/;            // vowel marks, tanween, shadda, sukun, dagger alif
const LETTER = /[ء-غف-ي]/;
const AR_RUN = /[؀-ۿ][؀-ۿ\s]*/g;   // a run of Arabic (with its spaces) inside mixed text
const idOf = text => crypto.createHash('sha1').update(text, 'utf8').digest('hex').slice(0, 10);

const found = new Map();    // text -> { text, id, kind, tracks:Set, chapters:Set }
const dropped = new Map();  // reason -> count
const drop = why => dropped.set(why, (dropped.get(why) || 0) + 1);

function add(raw, ch) {
  if (typeof raw !== 'string' || !raw.trim()) return;
  // Patterns and fill-in frames are not speakable ("هَذَا + اسم", "___").
  if (/[+…]|_{2,}|\.{3}/.test(raw)) return drop('pattern or blank');
  raw.split(/[\/←→]/).forEach(part => {      // "A / B" and "A ← B" are separate clips
    const hadTatweel = /ـ/.test(part);
    const clean = cleanAr(part);
    if (!clean || !LETTER.test(clean)) return;
    const bareLetter = AR_LETTER_NAMES[clean];
    // Fragments: a prefix or suffix written with a joining line (سَـ , ـِي), and the bare article.
    if (hadTatweel && !bareLetter) return drop('fragment written with a joining line');
    if (clean === 'ال') return drop('the bare article ال');
    const text = bareLetter || clean;
    const words = text.split(' ').length;
    const kind = bareLetter ? 'letter' : words === 1 ? 'word' : 'sentence';
    let e = found.get(text);
    if (!e) { e = { text, id: idOf(text), kind, tracks: new Set(), chapters: new Set() }; found.set(text, e); }
    if (bareLetter) e.letter = e.letter || clean;
    e.tracks.add(ch.track || 'classical');
    e.chapters.add(ch.id);
  });
}
// Arabic inside English prompts and options: take each Arabic run on its own.
function addRuns(raw, ch) {
  if (typeof raw !== 'string') return;
  const plain = raw.replace(/<[^>]*>/g, ' ');
  (plain.match(AR_RUN) || []).forEach(run => add(run, ch));
}

chapters.filter(c => !c.locked).forEach(c => {
  (c.vocabCategories || []).forEach(cat => (cat.words || []).forEach(w => add(w.ar, c)));
  (c.content || []).forEach(b => {
    if (b.type === 'wordcard') add(b.ar, c);
    if (b.type === 'examples') (b.items || []).forEach(i => add(i && i.ar, c));
  });
  (c.speakingPhrases || []).forEach(p => add(p.ar, c));          // the vowelled one, never `plain`
  (c.exercises || []).forEach(ex => {
    if (ex.type === 'mcq') (ex.items || []).forEach(it => {
      add(it.promptAr, c); addRuns(it.promptText, c); (it.options || []).forEach(o => addRuns(o, c));
    });
    if (ex.type === 'matching') (ex.pairs || []).forEach(p => { addRuns(p.left, c); addRuns(p.right, c); });
    if (ex.type === 'translate') (ex.items || []).forEach(it => add(it.ar, c));
    // The whole sentence, and each word chip (a chip is a word the learner taps and can hear).
    if (ex.type === 'sentence') (ex.items || []).forEach(it => { add((it.answer || []).join(' '), c); (it.words || []).forEach(w => add(w, c)); });
  });
});

// Order of work for the voice job: the new course first (when it exists), Classical, Kids, Spoken last.
const TRACK_ORDER = ['book1', 'classical', 'kids', 'spoken'];
const rank = e => Math.min(...[...e.tracks].map(t => { const i = TRACK_ORDER.indexOf(t); return i < 0 ? 99 : i; }));
const list = [...found.values()].sort((a, b) =>
  rank(a) - rank(b) || Math.min(...a.chapters) - Math.min(...b.chapters) || (a.text < b.text ? -1 : 1));

// ---- report ----
const lastWordBare = t => { const w = t.replace(/[؟!،؛\s]+$/, '').split(' ').pop(); return !MARKS.test(w.slice(-1)) && !/[اىوي]$/.test(w); };
console.log('Playable Arabic strings (duplicates merged):');
tracks.map(t => t.id).forEach(t => {
  const own = list.filter(e => e.tracks.has(t));
  const by = k => own.filter(e => e.kind === k).length;
  console.log(`  ${t.padEnd(10)} ${String(own.length).padStart(5)}   (letters ${by('letter')}, single words ${by('word')}, longer ${by('sentence')})`);
});
console.log(`  ${'ALL'.padEnd(10)} ${String(list.length).padStart(5)}`);
if (dropped.size) console.log('Left out: ' + [...dropped].map(([k, n]) => `${n} × ${k}`).join('; '));

const ids = new Map();
list.forEach(e => { if (ids.has(e.id)) console.log(`  ERROR: two texts share the id ${e.id}`); ids.set(e.id, e.text); });

const noMarks = list.filter(e => e.kind !== 'letter' && !MARKS.test(e.text));
const where = e => `${[...e.tracks].join('+')} ch ${[...e.chapters].slice(0, 4).join(',')}`;
console.log(`\nStrings with no vowel marks at all: ${noMarks.length}`);
noMarks.forEach(e => console.log(`  ${e.text}   [${where(e)}]`));
// Pause forms are how the Kids and Spoken tracks are written on purpose; in Classical they are to be fixed.
const bare = list.filter(e => e.kind !== 'letter' && MARKS.test(e.text) && lastWordBare(e.text));
const bareClassical = bare.filter(e => e.tracks.has('classical'));
console.log(`\nLast word has no ending: ${bare.length}  (Classical ${bareClassical.length} — fix these in the data; Kids and Spoken are written in pause form on purpose)`);
bareClassical.forEach(e => console.log(`  ${e.text}   [${where(e)}]`));

if (!process.argv.includes('--check')) {
  const out = list.map(e => Object.assign(
    { text: e.text, id: e.id, kind: e.kind },
    e.letter ? { letter: e.letter } : {},
    { tracks: [...e.tracks].sort((a, b) => TRACK_ORDER.indexOf(a) - TRACK_ORDER.indexOf(b)), chapters: [...e.chapters].sort((a, b) => a - b) }));
  const dir = path.join(root, 'audio');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'strings.json'), '[\n' + out.map(o => '  ' + JSON.stringify(o)).join(',\n') + '\n]\n');
  console.log(`\nWrote audio/strings.json (${out.length} strings).`);
}
