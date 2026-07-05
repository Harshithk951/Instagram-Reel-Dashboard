import { describe, it } from "node:test";
import assert from "node:assert";

const mod = await import("../scripts/lib/caption-timing.mjs");

describe("caption-timing", () => {
  it("buildWordTimings aligned path — uses whisper timings when counts match", () => {
    const captionText = "hello world this is a test";
    const durationSec = 10;
    const whisperWords = [
      { word: "hello", start: 0, end: 0.5 },
      { word: "world", start: 0.5, end: 1.0 },
      { word: "this", start: 1.0, end: 1.5 },
      { word: "is", start: 1.5, end: 1.8 },
      { word: "a", start: 1.8, end: 1.9 },
      { word: "test", start: 1.9, end: 2.5 },
    ];
    const result = mod.buildWordTimings(captionText, durationSec, whisperWords);
    assert.strictEqual(result.length, 6);
    assert.strictEqual(result[0].text, "hello");
    assert.strictEqual(result[0].startSec, 0);
    assert.strictEqual(result[0].endSec, 0.5);
    assert.strictEqual(result[5].text, "test");
  });

  it("buildWordTimings mismatch fallback — uses estimate when counts diverge >20%", () => {
    const captionText = "hello world this is a test with extra words";
    const durationSec = 10;
    const whisperWords = [
      { word: "hello", start: 0, end: 0.5 },
      { word: "world", start: 0.5, end: 1.0 },
    ];
    const result = mod.buildWordTimings(captionText, durationSec, whisperWords);
    // 9 caption words vs 2 whisper words = 77% mismatch → fallback to estimate
    assert.strictEqual(result.length, 9);
    assert.strictEqual(result[0].text, "hello");
    assert.strictEqual(result[8].text, "words");
    assert(result[8].endSec <= durationSec);
  });

  it("buildWordTimings empty input returns empty array", () => {
    assert.strictEqual(mod.buildWordTimings("", 10, []).length, 0);
    assert.strictEqual(mod.buildWordTimings("hello", 0, []).length, 0);
  });

  it("buildCaptionChunks creates 4-word chunks", () => {
    const timedWords = [
      { text: "a", startSec: 0, endSec: 0.1 },
      { text: "b", startSec: 0.1, endSec: 0.2 },
      { text: "c", startSec: 0.2, endSec: 0.3 },
      { text: "d", startSec: 0.3, endSec: 0.4 },
      { text: "e", startSec: 0.4, endSec: 0.5 },
    ];
    const chunks = mod.buildCaptionChunks(timedWords);
    assert.strictEqual(chunks.length, 2);
    assert.strictEqual(chunks[0].words.length, 4);
    assert.strictEqual(chunks[1].words.length, 1);
  });

  it("buildCaptionChunks ids are unique", () => {
    const timedWords = [
      { text: "one", startSec: 0, endSec: 0.2 },
      { text: "two", startSec: 0.2, endSec: 0.4 },
      { text: "three", startSec: 0.4, endSec: 0.6 },
      { text: "four", startSec: 0.6, endSec: 0.8 },
      { text: "five", startSec: 0.8, endSec: 1.0 },
    ];
    const chunks = mod.buildCaptionChunks(timedWords);
    const ids = chunks.flatMap((c) => c.words.map((w) => w.id));
    assert.strictEqual(new Set(ids).size, ids.length);
  });

  it("buildCaptionChunks font-size steps down for long chunks", () => {
    // A very long chunk of repeated wide characters should trigger step-down
    const timedWords = [
      { text: "MMMMMMMMMM", startSec: 0, endSec: 0.5 },
      { text: "MMMMMMMMMM", startSec: 0.5, endSec: 1.0 },
      { text: "MMMMMMMMMM", startSec: 1.0, endSec: 1.5 },
      { text: "MMMMMMMMMM", startSec: 1.5, endSec: 2.0 },
    ];
    const chunks = mod.buildCaptionChunks(timedWords);
    // "MMMMMMMMMM MMMMMMMMMM MMMMMMMMMM MMMMMMMMMM" at 72px should be too wide
    assert.ok(chunks[0].fontSize < 72, `fontSize ${chunks[0].fontSize} should be < 72`);
    assert.ok(chunks[0].fontSize >= 32, `fontSize ${chunks[0].fontSize} should be >= 32`);
  });

  it("buildCaptionChunks short chunk uses base font size", () => {
    const timedWords = [
      { text: "hi", startSec: 0, endSec: 0.3 },
      { text: "there", startSec: 0.3, endSec: 0.6 },
      { text: "ok", startSec: 0.6, endSec: 0.9 },
      { text: "bye", startSec: 0.9, endSec: 1.2 },
    ];
    const chunks = mod.buildCaptionChunks(timedWords);
    assert.strictEqual(chunks[0].fontSize, 72);
  });

  it("buildCaptionChunks chunk timing matches word boundaries", () => {
    const timedWords = [
      { text: "first", startSec: 0, endSec: 0.5 },
      { text: "second", startSec: 0.5, endSec: 1.0 },
      { text: "third", startSec: 1.0, endSec: 1.5 },
      { text: "fourth", startSec: 1.5, endSec: 2.0 },
    ];
    const chunks = mod.buildCaptionChunks(timedWords);
    // All 4 words → 1 chunk
    assert.strictEqual(chunks.length, 1);
    assert.strictEqual(chunks[0].startSec, 0);
    assert.strictEqual(chunks[0].endSec, 2.0);
    assert.strictEqual(chunks[0].words[0].id, "w-0");
    assert.strictEqual(chunks[0].words[3].id, "w-3");
  });
});
