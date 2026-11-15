#!/usr/bin/env node
/* Measures how repetitive the practice is, per track.
   Usage:  node scripts/measure-repetition.js

   Loads the chapter data out of index.html the same way validate-content.js does and counts:
   - question slots: one multiple-choice item, one matching pair, one translate item,
     one build-the-sentence item, or one speaking phrase ("write your own" is not a slot);
   - slots that test a sentence (Arabic of two words or more), and how many different
     sentences those are across the whole track;
   - sentences asked in two or more question types inside the same chapter;
   - exact duplicate questions: same type, same prompt and same answer as an earlier
     question anywhere in the app. */
const fs = require('fs');
const path = require('path');

const src = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const start = src.indexOf('<script>\n/* ====') + 9;
const end = src.lastIndexOf('</script>');
const code = src.slice(start, end);
const data = code.slice(0, code.indexOf('const firebaseConfig'));
const { tracks, chapters } = new Function(data + '\nreturn { units, tracks, chapters };')();

const AR = /[؀-ۿ]/;
const clean = s => String(s || '').replace(/<[^>]*>/g, '').replace(/[؟?!.،,]/g, '').replace(/\s+/g, ' ').trim();
const isSentence = s => AR.test(s) && clean(s).split(' ').length >= 2;

// The Arabic text a slot is about (null when it tests no Arabic at all).
function arabicOf(slot) {
  const cands = slot.texts.filter(t => AR.test(clean(t)));
  return cands.length ? clean(cands[0]) : null;
}

const seenQuestions = new Map();
let duplicatesAll = 0;
const report = [];

tracks.forEach(tr => {
  const list = chapters.filter(c => (c.track || 'classical') === tr.id && !c.locked);
  let slots = 0, sentenceSlots = 0, multiType = 0, dups = 0;
  const distinct = new Set();
  list.forEach(ch => {
    const typesBySentence = new Map();
    const add = (type, texts, key) => {
      slots++;
      const a = arabicOf({ texts });
      if (a && isSentence(a)) {
        sentenceSlots++;
        distinct.add(a);
        if (!typesBySentence.has(a)) typesBySentence.set(a, new Set());
        typesBySentence.get(a).add(type);
      }
      if (key) {
        const k = type + '\u0000' + key;
        if (seenQuestions.has(k)) { dups++; duplicatesAll++; } else seenQuestions.set(k, ch.id);
      }
    };
    (ch.exercises || []).forEach(ex => {
      if (ex.type === 'mcq') ex.items.forEach(it => {
        const prompt = it.promptAr || it.promptText || '';
        const answer = it.options[it.correct];
        add('mcq', [it.promptAr || '', answer, it.promptText || ''], clean(prompt) + '\u0000' + clean(answer));
      });
      else if (ex.type === 'matching') ex.pairs.forEach(p => add('match', [p.left, p.right], null));
      else if (ex.type === 'translate') ex.items.forEach(it => add('translate', [it.ar], clean(it.ar)));
      else if (ex.type === 'sentence') ex.items.forEach(it => add('build', [it.answer.join(' ')], clean(it.answer.join(' '))));
    });
    (ch.speakingPhrases || []).forEach(p => add('speak', [p.ar], null));
    typesBySentence.forEach(set => { if (set.size >= 2) multiType++; });
  });
  report.push({ track: tr.id, chapters: list.length, slots, sentenceSlots, distinct: distinct.size, multiType, dups });
});

console.log('track      chapters  slots  sentence-slots  distinct-sentences  in-2+-types  exact-duplicates');
report.forEach(r => console.log(
  `${r.track.padEnd(10)} ${String(r.chapters).padStart(8)} ${String(r.slots).padStart(6)} ${String(r.sentenceSlots).padStart(15)} ${String(r.distinct).padStart(19)} ${String(r.multiType).padStart(12)} ${String(r.dups).padStart(17)}`));
console.log(`exact duplicate questions across all tracks: ${duplicatesAll}`);
