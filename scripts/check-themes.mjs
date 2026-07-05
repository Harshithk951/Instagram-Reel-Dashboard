import fs from "node:fs";
import path from "node:path";
import { tmpdir } from "node:os";
import { mkdtempSync } from "node:fs";
import { execSync } from "node:child_process";

const ROOT = path.resolve(import.meta.dirname, "..");
const THEMES = JSON.parse(fs.readFileSync(path.join(ROOT, "scripts/lib/themes.json"), "utf-8")).themes;
const CAPTION_TEXT = fs.readFileSync(path.join(ROOT, "pipeline-input/queue/000-fixture/caption.txt"), "utf-8").trim();
const BGM_PATH = path.join(ROOT, "pipeline-input/bgm/STANDIN-ambient.wav");

const { buildComposition } = await import(path.join(ROOT, "scripts/lib/build-composition.mjs"));

// Build mock chunks from caption words
const words = CAPTION_TEXT.split(/\s+/).filter(Boolean);
const nWords = words.length;
const durPerWord = 15.5 / nWords; // ~15s total
const chunkSize = 4;
const mockChunks = [];
for (let i = 0; i < words.length; i += chunkSize) {
  const slice = words.slice(i, i + chunkSize);
  const startSec = i * durPerWord;
  const endSec = Math.min((i + chunkSize) * durPerWord, 15.5);
  const wds = slice.map((w, j) => ({
    text: w,
    id: `w-${i + j}`,
    startSec: (i + j) * durPerWord,
    endSec: (i + j + 1) * durPerWord,
  }));
  mockChunks.push({ text: slice.join(" "), words: wds, fontSize: 72, startSec, endSec });
}

let passed = 0;
let failed = 0;

for (const theme of THEMES) {
  const workDir = mkdtempSync(path.join(tmpdir(), `theme-check-${theme.id}-`));
  try {
    const outPath = buildComposition(
      workDir,
      "2026-07-04",
      `check-${theme.id}`,
      theme.id,
      BGM_PATH,
      BGM_PATH,
      15.5,
      mockChunks,
      theme.palette.accent,
      theme.palette.text,
      theme.palette.bg
    );
    // Run hyperframes lint
    const result = execSync(`npx hyperframes lint "${workDir}" 2>&1`, {
      encoding: "utf-8", timeout: 15000, cwd: ROOT,
    });
    const hasErrors = result.includes("✗");
    const hasWarnings = result.includes("⚠");
    const status = hasErrors ? "FAIL" : hasWarnings ? "WARN" : "PASS";
    console.log(`  [${status}] ${theme.id}${hasErrors ? "\n" + result.split("\n").slice(1).filter(l => l.includes("✗")).map(l => "         " + l.trim()).join("\n") : ""}`);
    if (hasErrors) failed++; else passed++;
  } catch (e) {
    console.log(`  [FAIL] ${theme.id}: ${e.message}`);
    failed++;
  } finally {
    fs.rmSync(workDir, { recursive: true, force: true });
  }
}

const total = passed + failed;
console.log(`\n${passed}/${total} themes passed lint`);
if (failed > 0) process.exit(1);
