import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const DIR = path.resolve(import.meta.dirname);
const metrics = JSON.parse(fs.readFileSync(path.join(DIR, "font-metrics.json"), "utf-8"));

const FRAME_WIDTH = 1080;
const MAX_WIDTH_RATIO = 0.85;
const MAX_WIDTH = FRAME_WIDTH * MAX_WIDTH_RATIO;

const BASE_FONT_SIZE = 72;
const MIN_FONT_SIZE = 32;
const FONT_STEP = 4;
const WORDS_PER_CHUNK = 4;

const PUNCTUATION_PAUSE_SEC = {
  ".": 0.2,
  "!": 0.2,
  "?": 0.2,
  ";": 0.133,
  ":": 0.133,
  "—": 0.1,
  ",": 0.1,
};

const ALIGNMENT_MISMATCH_TOLERANCE = 0.2;

function pauseWeight(word) {
  const lastChar = word.charAt(word.length - 1);
  return PUNCTUATION_PAUSE_SEC[lastChar] ?? 0;
}

function textWidth(text, fontSize) {
  const scale = fontSize / metrics.unitsPerEm;
  let total = 0;
  for (const ch of text) {
    const advance = metrics.widths[ch] ?? metrics.defaultWidth;
    total += advance * scale;
  }
  return total;
}

function fitFontSize(text) {
  let fontSize = BASE_FONT_SIZE;
  while (fontSize > MIN_FONT_SIZE && textWidth(text, fontSize) > MAX_WIDTH) {
    fontSize -= FONT_STEP;
  }
  return Math.max(fontSize, MIN_FONT_SIZE);
}

function estimateWordTimings(captionText, durationSec) {
  const words = captionText.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0 || durationSec <= 0) return [];

  const weights = words.map((w) => {
    const letters = w.replace(/[^\p{L}\p{N}]/gu, "").length || 1;
    return letters + pauseWeight(w);
  });
  const totalWeight = weights.reduce((s, v) => s + v, 0);

  let cursor = 0;
  const timings = [];
  for (let i = 0; i < weights.length; i++) {
    const isLast = i === weights.length - 1;
    const startSec = cursor;
    const endSec = isLast
      ? durationSec
      : Math.min(durationSec, cursor + (weights[i] / totalWeight) * durationSec);
    timings.push({ text: words[i], startSec, endSec });
    cursor = endSec;
  }
  return timings;
}

function alignWithWhisperTimings(captionWords, whisperWords, durationSec) {
  const mismatchRatio =
    Math.abs(captionWords.length - whisperWords.length) / captionWords.length;
  if (mismatchRatio > ALIGNMENT_MISMATCH_TOLERANCE) return null;

  const matchedCount = Math.min(captionWords.length, whisperWords.length);
  const timings = [];
  for (let i = 0; i < matchedCount; i++) {
    timings.push({
      text: captionWords[i],
      startSec: whisperWords[i].start,
      endSec: whisperWords[i].end,
    });
  }

  if (captionWords.length > matchedCount) {
    const leftoverWords = captionWords.slice(matchedCount);
    const tailStart = timings.length > 0 ? timings[timings.length - 1].endSec : 0;
    const tailTimings = estimateWordTimings(leftoverWords.join(" "), Math.max(0, durationSec - tailStart));
    for (const t of tailTimings) {
      t.startSec += tailStart;
      t.endSec += tailStart;
    }
    timings.push(...tailTimings);
  }

  if (timings.length > 0) {
    timings[timings.length - 1].endSec = durationSec;
  }
  return timings;
}

export function buildWordTimings(captionText, durationSec, whisperWords) {
  const captionWords = captionText.trim().split(/\s+/).filter(Boolean);
  if (captionWords.length === 0 || durationSec <= 0) return [];

  if (whisperWords && whisperWords.length > 0) {
    const aligned = alignWithWhisperTimings(captionWords, whisperWords, durationSec);
    if (aligned) return aligned;
    console.warn(
      `[caption-timing] whisper word count (${whisperWords.length}) too far from ` +
      `caption.txt word count (${captionWords.length}) — falling back to estimated timing.`
    );
  }

  return estimateWordTimings(captionText, durationSec);
}

export function buildCaptionChunks(timedWords) {
  const chunks = [];
  let idx = 0;

  for (let i = 0; i < timedWords.length; i += WORDS_PER_CHUNK) {
    const words = timedWords.slice(i, i + WORDS_PER_CHUNK);
    const text = words.map((w) => w.text).join(" ");

    chunks.push({
      text,
      words: words.map((w) => ({
        text: w.text,
        id: `w-${idx++}`,
        startSec: w.startSec,
        endSec: w.endSec,
      })),
      fontSize: fitFontSize(text),
      startSec: words[0].startSec,
      endSec: words[words.length - 1].endSec,
    });
  }

  return chunks;
}
