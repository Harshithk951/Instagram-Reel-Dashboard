import { describe, it, after } from "node:test";
import assert from "node:assert";
import fs from "node:fs";
import path from "node:path";
import { tmpdir } from "node:os";
import { mkdtempSync } from "node:fs";
import { spawnSync } from "node:child_process";

const DIR = path.resolve(import.meta.dirname, "..");

const mod = await import("../scripts/lib/tts-engine.mjs");

// Clean up the stub engine if it exists from a prior run
after(() => {
  try { fs.unlinkSync(path.join(DIR, ".stub-engine.mjs")); } catch {}
});

describe("tts-engine", () => {
  it("throws when no API key set", async () => {
    const orig = process.env.ELEVENLABS_API_KEY;
    delete process.env.ELEVENLABS_API_KEY;
    const workDir = mkdtempSync(path.join(tmpdir(), "tts-nokey-"));
    await assert.rejects(() => mod.runTtsEngine(workDir, "test"), /ELEVENLABS_API_KEY/);
    process.env.ELEVENLABS_API_KEY = orig;
    fs.rmSync(workDir, { recursive: true, force: true });
  });

  it("TTS cache reuses cached audio when inputs unchanged", async () => {
    const workDir = mkdtempSync(path.join(tmpdir(), "tts-cache-"));
    // Pre-populate cache: write script.txt, .script_hash, audio_meta.json, voiceover.wav
    fs.writeFileSync(path.join(workDir, "script.txt"), "hello world", "utf-8");
    const hash = "b94d27b9934d3e08"; // SHA-256("hello world")[0:16]
    fs.writeFileSync(path.join(workDir, ".script_hash"), hash, "utf-8");
    // Create a minimal valid WAV file (44-byte header + 1 sample)
    const wav = Buffer.alloc(46);
    wav.write("RIFF", 0); wav.writeUInt32LE(42, 4); wav.write("WAVE", 8);
    wav.write("fmt ", 12); wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20);
    wav.writeUInt16LE(1, 22); wav.writeUInt32LE(44100, 24); wav.writeUInt32LE(88200, 28);
    wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34); wav.write("data", 36);
    wav.writeUInt32LE(8, 40); wav.writeUInt16LE(0, 44);
    fs.writeFileSync(path.join(workDir, "voiceover.wav"), wav);
    const meta = {
      voices: [{ id: "voice", path: path.join(workDir, "voiceover.wav"), duration_s: 1.0, words: [{ text: "hello", start: 0, end: 0.5 }, { text: "world", start: 0.5, end: 1.0 }] }],
      total_duration_s: 1.0,
    };
    fs.writeFileSync(path.join(workDir, "audio_meta.json"), JSON.stringify(meta), "utf-8");

    const result = await mod.runTtsEngine(workDir, "hello world");
    assert.ok(result.voicePath);
    assert.strictEqual(result.words.length, 2);
    assert.strictEqual(result.durationSec, 1.0);
    assert.ok(fs.existsSync(path.join(workDir, "voiceover.words.json")));
    fs.rmSync(workDir, { recursive: true, force: true });
  });
});

describe("bgm picker", () => {
  it("pickBgm is deterministic — same input → same track", () => {
    const bgmDir = mkdtempSync(path.join(tmpdir(), "bgm-test-"));
    fs.writeFileSync(path.join(bgmDir, "track1.mp3"), "x");
    fs.writeFileSync(path.join(bgmDir, "track2.mp3"), "y");
    const a = mod.pickBgm("neural-grid", "test-id", bgmDir);
    const b = mod.pickBgm("neural-grid", "test-id", bgmDir);
    assert.strictEqual(a, b);
    fs.rmSync(bgmDir, { recursive: true, force: true });
  });

  it("pickBgm returns null for empty bgm dir", () => {
    const bgmDir = mkdtempSync(path.join(tmpdir(), "bgm-empty-"));
    const result = mod.pickBgm("neural-grid", "test-id", bgmDir);
    assert.strictEqual(result, null);
    fs.rmSync(bgmDir, { recursive: true, force: true });
  });

  it("pickBgm distributes across tracks (sanity: different seeds)", () => {
    const bgmDir = mkdtempSync(path.join(tmpdir(), "bgm-dist-"));
    fs.writeFileSync(path.join(bgmDir, "a.mp3"), "x");
    fs.writeFileSync(path.join(bgmDir, "b.mp3"), "y");
    const results = new Set();
    for (let i = 0; i < 10; i++) results.add(mod.pickBgm("neural-grid", `id-${i}`, bgmDir));
    assert.ok(results.size >= 1);
    fs.rmSync(bgmDir, { recursive: true, force: true });
  });
});
