/* =====================================================================
   VOICE MODULE — recorded clips first (playArabic), then native TTS +
   Speech Recognition via Capacitor plugins, with an automatic fallback
   to browser speech APIs.

   This one file serves two deployments from the same source:
     - Inside the Android/iOS app (Capacitor WebView): uses the native
       @capacitor-community/text-to-speech and speech-recognition plugins,
       which sound better and actually work in a WebView (unlike the
       browser APIs, which don't exist there at all).
     - On the plain web (e.g. the Firebase/GitHub Pages deployment): the
       `Capacitor` global isn't injected at all, so this falls back to
       window.speechSynthesis and webkitSpeechRecognition automatically.

   Every function name, signature, and call site is identical either way,
   so nothing else in the app needs to know which path is active.
===================================================================== */

const hasNativeVoice = typeof Capacitor !== 'undefined'
  && typeof Capacitor.isNativePlatform === 'function'
  && Capacitor.isNativePlatform()
  && Capacitor.Plugins && Capacitor.Plugins.TextToSpeech && Capacitor.Plugins.SpeechRecognition;

const { SpeechRecognition, TextToSpeech } = hasNativeVoice ? Capacitor.Plugins : {};

// ---------- Text-to-Speech ----------

async function speakArabicText(text, statusElId) {
  const statusEl = statusElId ? document.getElementById(statusElId) : null;
  if (hasNativeVoice) {
    if (statusEl) statusEl.textContent = '🔊 Playing...';
    try {
      await TextToSpeech.speak({
        text: text,
        lang: 'ar-SA',       // most devices ship Saudi/MSA Arabic as the default installed voice
        rate: 0.85,
        pitch: 1.0,
        volume: 1.0,
        category: 'ambient', // audio ducks politely instead of interrupting other sound
      });
      if (statusEl) statusEl.textContent = '';
    } catch (err) {
      console.error('TTS failed:', err);
      if (statusEl) statusEl.textContent = '⚠️ Playback failed — check that Arabic voice data is installed on this device.';
    }
    return;
  }

  // Browser fallback
  if (!('speechSynthesis' in window)) {
    if (statusEl) statusEl.textContent = "⚠️ This browser doesn't support text-to-speech.";
    return;
  }
  window.speechSynthesis.cancel();
  const utter = new SpeechSynthesisUtterance(text);
  utter.lang = 'ar-SA';
  utter.rate = 0.85;
  const arVoice = window.speechSynthesis.getVoices().find(v => v.lang && v.lang.toLowerCase().startsWith('ar'));
  if (arVoice) utter.voice = arVoice;
  if (statusEl) {
    statusEl.textContent = '🔊 Playing...';
    utter.onend = () => { statusEl.textContent = ''; };
    utter.onerror = () => { statusEl.textContent = '⚠️ Playback failed.'; };
  }
  window.speechSynthesis.speak(utter);
}

// ---------- Recorded clips (audio/manifest.json), device voice as the fallback ----------

/* CLEAN-AR START — also loaded by scripts/extract-arabic.js: keep this block self-contained. */
// The spoken name of each letter: a bare letter is voiced by its name, not by its sound.
const AR_LETTER_NAMES = {
  'ا':'أَلِف', 'أ':'أَلِف', 'ب':'بَاء', 'ت':'تَاء', 'ث':'ثَاء', 'ج':'جِيم', 'ح':'حَاء', 'خ':'خَاء',
  'د':'دَال', 'ذ':'ذَال', 'ر':'رَاء', 'ز':'زَاي', 'س':'سِين', 'ش':'شِين', 'ص':'صَاد', 'ض':'ضَاد',
  'ط':'طَاء', 'ظ':'ظَاء', 'ع':'عَيْن', 'غ':'غَيْن', 'ف':'فَاء', 'ق':'قَاف', 'ك':'كَاف', 'ل':'لَام',
  'م':'مِيم', 'ن':'نُون', 'ه':'هَاء', 'و':'وَاو', 'ي':'يَاء'
};
// One spelling per clip: NFC, no tatweel, no markup or Latin, single spaces, no comma at the edges.
function cleanAr(text) {
  return String(text == null ? '' : text).normalize('NFC')
    .replace(/<[^>]*>/g, ' ')
    .replace(/ـ/g, '')
    .replace(/[^؀-ۿ]+/g, ' ')
    .replace(/^[\s،؛]+|[\s،؛]+$/g, '')
    .replace(/\s+/g, ' ');
}
// The clip texts for one string as the app shows it: "A / B" and "A ← B" are two clips; a bare letter is its name.
function arSpeakable(text) {
  return String(text == null ? '' : text).split(/[\/←→]/).map(cleanAr).filter(Boolean)
    .map(t => AR_LETTER_NAMES[t] || t);
}
/* CLEAN-AR END */

const AUDIO_DIR = 'audio/ar/';
const AUDIO_CACHE = 'arabic-audio-v1';
let AUDIO_MANIFEST = null;   // { version, voice, format, items: { text: { f, d, check } } }

// Loaded once, after the first screen is drawn. Any failure leaves the device voice in charge.
function loadAudioManifest() {
  if (typeof fetch !== 'function') return Promise.resolve(null);
  return fetch('audio/manifest.json')
    .then(r => (r.ok ? r.json() : null))
    .then(m => { if (m && m.items && typeof m.items === 'object') AUDIO_MANIFEST = m; return AUDIO_MANIFEST; })
    .catch(() => null);
}
if (typeof window !== 'undefined') {
  if (document.readyState === 'complete') setTimeout(loadAudioManifest, 0);
  else window.addEventListener('load', () => setTimeout(loadAudioManifest, 0));
}

// The clip for one cleaned text — only when it exists and has passed its check ("asr" or "ear").
function clipFor(cleanText) {
  const hit = AUDIO_MANIFEST && AUDIO_MANIFEST.items[cleanText];
  return hit && hit.f && (hit.check === 'asr' || hit.check === 'ear') ? AUDIO_DIR + hit.f + '.mp3' : null;
}

let currentClip = null;
// Plays one file: from Cache Storage when it is there (so it works offline), else from the network.
async function playFile(url) {
  let src = url, blobUrl = null;
  try {
    if ('caches' in window) {
      const cached = await caches.match(url);
      if (cached) { blobUrl = URL.createObjectURL(await cached.blob()); src = blobUrl; }
    }
  } catch (e) { /* no cache: use the network */ }
  if (currentClip) { try { currentClip.pause(); } catch (e) {} }
  if ('speechSynthesis' in window) window.speechSynthesis.cancel();
  const audio = new Audio(src);
  currentClip = audio;
  try {
    await new Promise((resolve, reject) => {
      audio.onended = resolve;
      audio.onpause = resolve;            // another clip took over
      audio.onerror = () => reject(new Error('clip failed: ' + url));
      const started = audio.play();
      if (started && started.catch) started.catch(reject);
    });
  } finally {
    if (blobUrl) URL.revokeObjectURL(blobUrl);
    if (currentClip === audio) currentClip = null;
  }
}

// The one way the app says Arabic: the recorded clip when there is one, otherwise the device voice.
// Always pass the vowelled text.
async function playArabic(text, statusElId) {
  const parts = arSpeakable(text);
  const urls = parts.map(clipFor);
  if (parts.length && urls.every(Boolean)) {
    const statusEl = statusElId ? document.getElementById(statusElId) : null;
    try {
      if (statusEl) statusEl.textContent = '🔊 Playing...';
      for (const url of urls) await playFile(url);
      if (statusEl) statusEl.textContent = '';
      return;
    } catch (e) { /* fall through to the device voice */ }
  }
  return speakArabicText(text, statusElId);
}

// Every Arabic string a chapter can play (lesson examples, word cards, speaking phrases).
function chapterAudioTexts(ch) {
  const out = [];
  (ch.content || []).forEach(b => { if (b.ar) out.push(b.ar); (b.items || []).forEach(i => i && i.ar && out.push(i.ar)); });
  (ch.vocabCategories || []).forEach(cat => (cat.words || []).forEach(w => out.push(w.ar)));
  (ch.speakingPhrases || []).forEach(p => out.push(p.ar));
  return out;
}
// When a chapter opens, fetch its clips in the background into Cache Storage, so 🔊 is instant and
// works offline afterwards. Nothing is fetched for chapters that are not opened, or without clips.
async function precacheChapterAudio(ch) {
  try {
    if (!ch || !('caches' in window)) return 0;
    if (!AUDIO_MANIFEST) await loadAudioManifest();
    if (!AUDIO_MANIFEST) return 0;
    const urls = [...new Set(chapterAudioTexts(ch).flatMap(arSpeakable).map(clipFor).filter(Boolean))];
    if (!urls.length) return 0;
    const cache = await caches.open(AUDIO_CACHE);
    let added = 0;
    for (const url of urls) {
      if (await cache.match(url)) continue;
      try { const r = await fetch(url); if (r.ok) { await cache.put(url, r); added++; } } catch (e) { /* offline: next time */ }
    }
    return added;
  } catch (e) { return 0; }
}

function listenToTarget() {
  const p = currentChapter.speakingPhrases[speakIndex];
  // The vowelled text, so the voice reads the vowel marks (plain is only for scoring speech).
  playArabic(p.ar, 'voiceStatus');
}

// Stops event bubbling so a 🔊 button inside a clickable flip-card doesn't
// also trigger the card's own flip/click handler — same behavior as before.
function speakWord(text, evt) {
  if (evt) evt.stopPropagation();
  playArabic(text);
}

// ---------- Speech Recognition ----------

// Can this device listen at all? (Firefox and some others cannot.)
function canRecognizeSpeech() {
  return !!(hasNativeVoice || window.SpeechRecognition || window.webkitSpeechRecognition);
}
// Without speech recognition the learner says the phrase aloud and confirms it.
function markSaidIt() {
  markSpeakingAttempt(speakIndex);
  renderSpeakTracker();
  const status = document.getElementById('voiceStatus');
  if (status) status.textContent = '✓ Well done — marked as practised.';
}

let micPermissionGranted = false;

async function ensureMicPermission() {
  if (!hasNativeVoice) return true; // browser prompts for mic access itself on start()
  if (micPermissionGranted) return true;
  try {
    const status = await SpeechRecognition.checkPermissions();
    if (status.speechRecognition === 'granted') {
      micPermissionGranted = true;
      return true;
    }
    const req = await SpeechRecognition.requestPermissions();
    micPermissionGranted = req.speechRecognition === 'granted';
    return micPermissionGranted;
  } catch (err) {
    console.error('Permission check failed:', err);
    return false;
  }
}

function scoreAndShowResult(transcript) {
  const resultBox = document.getElementById('speakResult');
  const target = normalizeAr(currentChapter.speakingPhrases[speakIndex].plain);
  const heard = normalizeAr(transcript);
  const dist = levenshtein(target, heard);
  const maxLen = Math.max(target.length, heard.length) || 1;
  const similarity = Math.max(0, 1 - dist / maxLen);
  const pct = Math.round(similarity * 100);

  resultBox.classList.add('show');
  document.getElementById('heardText').textContent = transcript || '(nothing recognized)';
  const fill = document.getElementById('similarityFill');
  fill.style.width = pct + '%';
  const verdictEl = document.getElementById('speakVerdict');
  if (similarity > 0.85) {
    fill.style.background = 'var(--success)'; verdictEl.style.color = 'var(--success-text)';
    verdictEl.textContent = 'Heard clearly ✓';
  } else if (similarity > 0.55) {
    fill.style.background = 'var(--warning-line)'; verdictEl.style.color = 'var(--warning-text)';
    verdictEl.textContent = 'Almost — listen again and try once more.';
  } else {
    fill.style.background = 'var(--danger)'; verdictEl.style.color = 'var(--danger-text)';
    verdictEl.textContent = 'The phone did not catch it — try again, a little slower.';
  }

  markSpeakingAttempt(speakIndex);
  renderSpeakTracker();
}

function showRecordingError(message) {
  const resultBox = document.getElementById('speakResult');
  resultBox.classList.add('show');
  document.getElementById('heardText').textContent = '—';
  const verdictEl = document.getElementById('speakVerdict');
  verdictEl.textContent = message;
  verdictEl.style.color = 'var(--danger-text)';
}

async function startRecording() {
  const micBtn = document.getElementById('micBtn');

  const allowed = await ensureMicPermission();
  if (!allowed) {
    showRecordingError('Microphone/speech permission was denied — enable it in your device settings to use this feature.');
    return;
  }

  if (hasNativeVoice) {
    micBtn.classList.add('listening');
    micBtn.textContent = '🎙️ Listening...';
    try {
      const { matches } = await SpeechRecognition.start({
        language: 'ar-SA',
        maxResults: 1,
        prompt: 'Say the phrase now',
        partialResults: false,
        popup: false,
      });
      scoreAndShowResult((matches && matches[0]) || '');
    } catch (err) {
      console.error('Speech recognition failed:', err);
      showRecordingError(`Couldn't capture audio (${err.message || err}). Try again.`);
    } finally {
      micBtn.classList.remove('listening');
      micBtn.textContent = '🎙️ Speak & check';
    }
    return;
  }

  // Browser fallback
  const BrowserSpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!BrowserSpeechRecognition) {
    showRecordingError("⚠️ The speaking check needs Chrome or Edge. You can still listen and repeat out loud.");
    return;
  }
  const recognizer = new BrowserSpeechRecognition();
  recognizer.lang = 'ar-SA';
  recognizer.maxAlternatives = 1;
  recognizer.interimResults = false;

  micBtn.classList.add('listening');
  micBtn.textContent = '🎙️ Listening...';

  recognizer.onresult = (event) => {
    const transcript = event.results[0][0].transcript || '';
    scoreAndShowResult(transcript);
  };
  recognizer.onerror = (event) => {
    console.error('Speech recognition failed:', event.error);
    showRecordingError(`Couldn't capture audio (${event.error}). Try again.`);
  };
  recognizer.onend = () => {
    micBtn.classList.remove('listening');
    micBtn.textContent = '🎙️ Speak & check';
  };

  try {
    recognizer.start();
  } catch (err) {
    console.error('Speech recognition failed:', err);
    showRecordingError(`Couldn't capture audio (${err.message || err}). Try again.`);
    micBtn.classList.remove('listening');
    micBtn.textContent = '🎙️ Speak & check';
  }
}
