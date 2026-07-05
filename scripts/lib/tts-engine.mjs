import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import crypto from "node:crypto";
import { pickAsset } from "./pick-asset.mjs";

const DIR = path.resolve(import.meta.dirname);
const PROJECT_ROOT = path.resolve(DIR, "../..");

function hashFile(filePath) {
  if (!fs.existsSync(filePath)) return "";
  return crypto.createHash("sha256").update(fs.readFileSync(filePath, "utf-8")).digest("hex").slice(0, 16);
}

export function pickBgm(theme, id, bgmDir) {
  const file = pickAsset(`${theme}:${id}`, bgmDir);
  return file ? path.join(bgmDir, file) : null;
}

function estimateDuration(wavPath) {
  const r = spawnSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", wavPath], {
    stdio: "pipe", encoding: "utf-8", timeout: 10000,
  });
  if (r.status !== 0) return 0;
  return parseFloat(r.stdout.trim()) || 0;
}

function generateWordTimings(scriptText, durationSec) {
  const words = scriptText.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0 || durationSec <= 0) return [];
  const weights = words.map((w) => w.replace(/[^\p{L}\p{N}]/gu, "").length || 1);
  const totalWeight = weights.reduce((s, v) => s + v, 0);
  let cursor = 0;
  return words.map((text, i) => {
    const startSec = cursor;
    const isLast = i === words.length - 1;
    const endSec = isLast ? durationSec : Math.min(durationSec, cursor + (weights[i] / totalWeight) * durationSec);
    cursor = endSec;
    return { text, start: startSec, end: endSec };
  });
}

export async function runTtsEngine(workDir, scriptText) {
  const audioMetaPath = path.join(workDir, "audio_meta.json");
  const voiceWavPath = path.join(workDir, "voiceover.wav");
  const voiceMp3Path = path.join(workDir, "voiceover.mp3");
  const scriptHashPath = path.join(workDir, ".script_hash");

  fs.mkdirSync(workDir, { recursive: true });
  fs.writeFileSync(path.join(workDir, "script.txt"), scriptText, "utf-8");

  const currentHash = crypto.createHash("sha256").update(scriptText).digest("hex").slice(0, 16);
  const prevHash = fs.existsSync(scriptHashPath) ? fs.readFileSync(scriptHashPath, "utf-8").trim() : "";

  if (prevHash === currentHash && fs.existsSync(voiceWavPath)) {
    const sel = fs.existsSync(audioMetaPath) ? JSON.parse(fs.readFileSync(audioMetaPath, "utf-8")) : null;
    if (sel?.voices?.[0]?.path && fs.existsSync(sel.voices[0].path)) {
      return readAudioMeta(audioMetaPath, voiceWavPath);
    }
  }

  const apiKey = process.env.ELEVENLABS_API_KEY;
  if (!apiKey) throw new Error("ELEVENLABS_API_KEY not set");
  const voiceId = "TX3LPaxmHKxFdv7VOQHJ";

  const res = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${voiceId}`, {
    method: "POST",
    headers: { "xi-api-key": apiKey, "Content-Type": "application/json" },
    body: JSON.stringify({ text: scriptText, model_id: "eleven_v3", voice_settings: { stability: 0.5, similarity_boost: 0.75 } }),
  });
  if (!res.ok) throw new Error(`ElevenLabs API error ${res.status}: ${(await res.text()).slice(0, 300)}`);

  const buf = Buffer.from(await res.arrayBuffer());
  fs.writeFileSync(voiceMp3Path, buf);

  const ff = spawnSync("ffmpeg", ["-y", "-i", voiceMp3Path, "-acodec", "pcm_s16le", "-ar", "44100", "-ac", "1", voiceWavPath], {
    stdio: "pipe", timeout: 30000, encoding: "utf-8",
  });
  if (ff.status !== 0) throw new Error(`ffmpeg conversion failed: ${ff.stderr?.slice(0, 200)}`);
  fs.unlinkSync(voiceMp3Path);

  const durationSec = estimateDuration(voiceWavPath);
  if (durationSec <= 0) throw new Error("Voiceover has zero duration");

  const words = generateWordTimings(scriptText, durationSec);

  const meta = { voices: [{ id: "voice", path: voiceWavPath, duration_s: durationSec, words }], total_duration_s: durationSec };
  fs.writeFileSync(audioMetaPath, JSON.stringify(meta, null, 2), "utf-8");
  fs.writeFileSync(scriptHashPath, currentHash, "utf-8");

  return readAudioMeta(audioMetaPath, voiceWavPath);
}

function readAudioMeta(audioMetaPath, voicePath) {
  const meta = JSON.parse(fs.readFileSync(audioMetaPath, "utf-8"));
  const v = meta.voices[0];
  const durationSec = meta.total_duration_s || v.duration_s;
  fs.writeFileSync(path.join(path.dirname(voicePath), "voiceover.words.json"), JSON.stringify(v.words, null, 2), "utf-8");
  return { voicePath: v.path, words: v.words, durationSec };
}
