import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const DIR = path.resolve(import.meta.dirname);
const PROJECT_ROOT = path.resolve(DIR, "..");
const QUEUE_DIR = path.join(PROJECT_ROOT, "pipeline-input/queue");
const BGM_DIR = path.join(PROJECT_ROOT, "pipeline-input/bgm");
const OUTPUT_DIR = process.env.PIPELINE_OUTPUT_DIR || path.join(PROJECT_ROOT, "pipeline-output");
const WORK_DIR_ROOT = path.join(PROJECT_ROOT, "pipeline-work");

let RUN_DATE; // assigned once at startup

import { runTtsEngine, pickBgm } from "./lib/tts-engine.mjs";
import { pickTheme } from "./lib/gemini-theme.mjs";
import { buildWordTimings, buildCaptionChunks } from "./lib/caption-timing.mjs";
import { buildComposition } from "./lib/build-composition.mjs";
import { writeSidecar } from "./lib/sidecar.mjs";
import { appendRow, findRow } from "./lib/log.mjs";

function loadEnv() {
  const envPath = path.join(PROJECT_ROOT, ".env");
  if (fs.existsSync(envPath)) {
    for (const line of fs.readFileSync(envPath, "utf-8").split("\n")) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#")) continue;
      const parts = trimmed.split("=");
      const key = parts[0].trim();
      let value = parts.slice(1).join("=").trim();
      if (value.startsWith('"') && value.endsWith('"')) value = value.slice(1, -1);
      else if (value.startsWith("'") && value.endsWith("'")) value = value.slice(1, -1);
      process.env[key] = value;
    }
  }
}

function emitEvent(evt) {
  const line = JSON.stringify(evt) + "\n";
  if (process.env.RENDER_EVENTS === "jsonl") {
    process.stdout.write(line);
  } else {
    const { id, stage, status, detail } = evt;
    const icon = status === "done" ? "✓" : status === "error" ? "✗" : "→";
    const msg = detail ? ` (${detail})` : "";
    console.log(`  ${icon} [${id || "batch"}] ${stage}${msg}`);
  }
}

function parseArgs() {
  const args = process.argv.slice(2);
  let only = null, dryRun = false, force = false;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--only" && args[i + 1]) only = args[++i];
    if (args[i] === "--dry-run") dryRun = true;
    if (args[i] === "--force") force = true;
  }
  return { only, dryRun, force };
}

function queueItems(only) {
  let entries;
  try { entries = fs.readdirSync(QUEUE_DIR, { withFileTypes: true }); }
  catch { return []; }
  const items = entries.filter(e => e.isDirectory()).map(e => e.name).sort();
  if (only) return items.filter(i => i === only);
  return items;
}

function readItem(id) {
  const dir = path.join(QUEUE_DIR, id);
  const scriptPath = path.join(dir, "script.txt");
  const captionPath = path.join(dir, "caption.txt");
  if (!fs.existsSync(scriptPath)) throw new Error(`script.txt missing for item ${id}`);
  if (!fs.existsSync(captionPath)) throw new Error(`caption.txt missing for item ${id}`);
  return {
    scriptText: fs.readFileSync(scriptPath, "utf-8").trim(),
    captionText: fs.readFileSync(captionPath, "utf-8").trim(),
  };
}

async function processItem(id, { dryRun, force }) {
  const item = readItem(id);

  // Idempotency check
  const existing = findRow(RUN_DATE, id);
  if (!force && existing && (existing.status === "rendered" || existing.status === "posted-manual")) {
    emitEvent({ ts: Date.now(), id, stage: "skip", status: "done", detail: `already ${existing.status}` });
    return;
  }

  const workDir = path.join(WORK_DIR_ROOT, RUN_DATE, id);
  const outputDir = path.join(OUTPUT_DIR, RUN_DATE);
  fs.mkdirSync(workDir, { recursive: true });
  fs.mkdirSync(outputDir, { recursive: true });

  let voicePath, words, durationSec, themeResult, chunks, bgmPath;

  try {
    // Stage B: TTS
    emitEvent({ ts: Date.now(), id, stage: "audio-start", status: "progress" });
    const ttsResult = await runTtsEngine(workDir, item.scriptText);
    voicePath = ttsResult.voicePath;
    words = ttsResult.words;
    durationSec = ttsResult.durationSec;
    emitEvent({ ts: Date.now(), id, stage: "audio-done", status: "done", detail: `${durationSec.toFixed(1)}s` });

    // Stage C: Theme pick
    emitEvent({ ts: Date.now(), id, stage: "theme-picking", status: "progress" });
    themeResult = await pickTheme(item.scriptText, item.captionText);
    emitEvent({ ts: Date.now(), id, stage: "theme-picked", status: "done", detail: `${themeResult.theme} (${themeResult.pickedBy})` });
    // Write theme.json
    fs.writeFileSync(path.join(workDir, "theme.json"), JSON.stringify(themeResult, null, 2), "utf-8");

    // Stage D: Caption timing
    const timedWords = buildWordTimings(item.captionText, durationSec, words);
    chunks = buildCaptionChunks(timedWords);
    emitEvent({ ts: Date.now(), id, stage: "caption-timed", status: "done", detail: `${chunks.length} chunks` });

    // Pick BGM
    bgmPath = pickBgm(themeResult.theme, id, BGM_DIR);

    // Stage E: Build composition
    emitEvent({ ts: Date.now(), id, stage: "composing", status: "progress" });
    buildComposition(
      workDir, RUN_DATE, id, themeResult.theme,
      voicePath, bgmPath, durationSec, chunks,
      themeResult.palette.accent, themeResult.palette.text, themeResult.palette.bg
    );
    emitEvent({ ts: Date.now(), id, stage: "composed", status: "done" });

    // Stage F: Render (skip if dry-run)
    if (dryRun) {
      emitEvent({ ts: Date.now(), id, stage: "render", status: "done", detail: "dry-run (skipped)" });
    } else {
      // Handle partial-failure cleanup: move old partial artifacts
      const existingMp4 = path.join(outputDir, `${id}.mp4`);
      const existingTxt = path.join(outputDir, `${id}.txt`);
      for (const f of [existingMp4, existingTxt]) {
        if (fs.existsSync(f)) {
          let bak = f + ".partial-prev";
          let n = 0;
          while (fs.existsSync(bak)) bak = f + ".partial-prev." + (++n);
          fs.renameSync(f, bak);
        }
      }

      emitEvent({ ts: Date.now(), id, stage: "rendering", status: "progress" });
      const result = spawnSync("npx", ["hyperframes", "render", workDir, "-o", path.join(outputDir, `${id}.mp4`), "--quiet"], {
        cwd: PROJECT_ROOT, stdio: "pipe", timeout: 300000, encoding: "utf-8",
      });
      if (result.status !== 0) {
        throw new Error(`HyperFrames render failed (exit ${result.status}): ${result.stderr?.slice(0, 500) || result.stdout?.slice(0, 500)}`);
      }

      // Delete partial-prev siblings after successful render
      for (const f of [existingMp4, existingTxt]) {
        const bak = f + ".partial-prev";
        if (fs.existsSync(bak)) fs.unlinkSync(bak);
        let n = 0;
        while (fs.existsSync(bak + "." + n)) fs.unlinkSync(bak + "." + (n++));
      }

      emitEvent({ ts: Date.now(), id, stage: "rendered", status: "done" });
    }

    // Stage G: Sidecar + log
    writeSidecar(outputDir, id, item.scriptText, item.captionText, themeResult.theme);
    appendRow(RUN_DATE, {
      date: RUN_DATE, id,
      topic: item.scriptText.split("\n")[0].trim().slice(0, 100),
      caption: item.captionText.trim().slice(0, 200),
      theme: themeResult.theme,
      status: dryRun ? "dry-run" : "rendered",
      durationSec,
      mp4Path: `${RUN_DATE}/${id}.mp4`,
      sidecarPath: `${RUN_DATE}/${id}.txt`,
    });
    emitEvent({ ts: Date.now(), id, stage: "done", status: "done", detail: id === "000-fixture" ? "" : "" });

    // Cleanup work dir unless KEEP_WORK=1
    if (!process.env.KEEP_WORK) {
      fs.rmSync(workDir, { recursive: true, force: true });
    }

  } catch (err) {
    const errMsg = err.message || String(err);
    emitEvent({ ts: Date.now(), id, stage: "failed", status: "error", detail: errMsg });
    appendRow(RUN_DATE, {
      date: RUN_DATE, id,
      topic: item?.scriptText?.split("\n")[0]?.trim()?.slice(0, 100) || "",
      caption: item?.captionText?.trim()?.slice(0, 200) || "",
      theme: themeResult?.theme || "unknown",
      status: "failed",
      error: errMsg,
      durationSec: durationSec || 0,
    });
    throw err; // rethrow so batch continues
  }
}

async function main() {
  loadEnv();
  const { only, dryRun, force } = parseArgs();

  RUN_DATE = new Date().toISOString().slice(0, 10); // run-assigned, never re-derived

  const items = queueItems(only);
  if (items.length === 0) {
    console.log("No queue items found.");
    return;
  }

  const total = items.length;
  let passed = 0, failed = 0;

  for (const id of items) {
    emitEvent({ ts: Date.now(), id, stage: "queued", status: "progress" });
    try {
      await processItem(id, { dryRun, force });
      passed++;
    } catch {
      failed++;
    }
  }

  const summary = `${passed}/${total} items rendered`;
  if (failed > 0) {
    console.log(`${summary}, ${failed} failed`);
    process.exit(1);
  }
  console.log(summary);
}

main().catch((err) => {
  console.error("Fatal:", err.message || err);
  process.exit(1);
});
