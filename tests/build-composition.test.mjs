import { describe, it, before, after } from "node:test";
import assert from "node:assert";
import fs from "node:fs";
import path from "node:path";
import { tmpdir } from "node:os";
import { mkdtempSync } from "node:fs";

const mod = await import("../scripts/lib/build-composition.mjs");

describe("build-composition", () => {
  it("builds composition with no unreplaced placeholders", () => {
    const workDir = mkdtempSync(path.join(tmpdir(), "comp-test-"));
    const chunks = [{
      text: "hello world",
      words: [
        { text: "hello", id: "w-0", startSec: 0, endSec: 0.5 },
        { text: "world", id: "w-1", startSec: 0.5, endSec: 1.0 },
      ],
      fontSize: 72, startSec: 0, endSec: 1.0,
    }];
    const outPath = mod.buildComposition(
      workDir, "2026-07-04", "test-id", "minimal-mono",
      null, null, 15.5, chunks,
      "#d4a574", "#f0ebe3", "#2a2a2a"
    );
    const content = fs.readFileSync(outPath, "utf-8");
    assert.doesNotMatch(content, /\{\{/);
    fs.rmSync(workDir, { recursive: true, force: true });
  });

  it("generates unique word span ids", () => {
    const workDir = mkdtempSync(path.join(tmpdir(), "comp-unique-"));
    const chunks = [{
      text: "a b c d",
      words: [
        { text: "a", id: "w-0", startSec: 0, endSec: 0.2 },
        { text: "b", id: "w-1", startSec: 0.2, endSec: 0.4 },
        { text: "c", id: "w-2", startSec: 0.4, endSec: 0.6 },
        { text: "d", id: "w-3", startSec: 0.6, endSec: 1.0 },
      ],
      fontSize: 72, startSec: 0, endSec: 1.0,
    }];
    const outPath = mod.buildComposition(
      workDir, "2026-07-04", "test-2", "minimal-mono",
      null, null, 10, chunks,
      "#d4a574", "#f0ebe3", "#2a2a2a"
    );
    const content = fs.readFileSync(outPath, "utf-8");
    const ids = [...content.matchAll(/id="(w-\d+)"/g)].map((m) => m[1]);
    assert.strictEqual(new Set(ids).size, ids.length);
    fs.rmSync(workDir, { recursive: true, force: true });
  });

  it("throws for missing theme template", () => {
    assert.throws(() => {
      mod.buildComposition("/tmp", "date", "id", "nonexistent-theme", null, null, 10, [], "#000", "#fff", "#fff");
    }, /Theme template not found/);
  });

  it("copies audio assets into work dir", () => {
    const workDir = mkdtempSync(path.join(tmpdir(), "comp-assets-"));
    const tmpAudio = path.join(tmpdir(), "comp-assets-test-voice.wav");
    fs.writeFileSync(tmpAudio, "dummy", "utf-8");
    const chunks = [{ text: "hi", words: [{ text: "hi", id: "w-0", startSec: 0, endSec: 1 }], fontSize: 72, startSec: 0, endSec: 1 }];
    const outPath = mod.buildComposition(
      workDir, "2026-07-04", "test-3", "minimal-mono",
      tmpAudio, null, 10, chunks,
      "#d4a574", "#f0ebe3", "#2a2a2a"
    );
    assert.ok(fs.existsSync(path.join(workDir, "assets", path.basename(tmpAudio))));
    fs.rmSync(workDir, { recursive: true, force: true });
  });
});
