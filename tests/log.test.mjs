import { describe, it, before, after } from "node:test";
import assert from "node:assert";
import fs from "node:fs";
import path from "node:path";
import { tmpdir } from "node:os";
import { mkdtempSync } from "node:fs";

let tmpDir;
let logModule;

before(() => {
  tmpDir = mkdtempSync(path.join(tmpdir(), "log-test-"));
  process.env.PIPELINE_OUTPUT_DIR = tmpDir;
});

after(() => {
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

describe("log.mjs", () => {
  it("loads the module", async () => {
    logModule = await import("../scripts/lib/log.mjs");
    assert.ok(logModule.appendRow);
    assert.ok(logModule.readAllRows);
    assert.ok(logModule.findRow);
  });

  it("appendRow creates file + parent dirs", () => {
    const row = { date: "2026-07-04", id: "test-001", topic: "Test", caption: "Test caption", theme: "minimal-mono", status: "rendered", durationSec: 15.5, mp4Path: "test.mp4", sidecarPath: "test.txt" };
    logModule.appendRow("2026-07-04", row);
    const logPath = path.join(tmpDir, "2026-07-04", "log.jsonl");
    assert.ok(fs.existsSync(logPath));
  });

  it("rows round-trip via readAllRows", () => {
    const row1 = { date: "2026-07-10", id: "rt-001", topic: "RT1", caption: "RT1 cap", theme: "minimal-mono", status: "rendered", durationSec: 15.5, mp4Path: "rt1.mp4", sidecarPath: "rt1.txt" };
    const row2 = { date: "2026-07-10", id: "rt-002", topic: "RT2", caption: "RT2 cap", theme: "neural-grid", status: "failed", durationSec: 0, error: "broke", mp4Path: "", sidecarPath: "" };
    logModule.appendRow("2026-07-10", row1);
    logModule.appendRow("2026-07-10", row2);
    const all = logModule.readAllRows();
    const filtered = all.filter(r => r.date === "2026-07-10");
    assert.strictEqual(filtered.length, 2);
    assert.strictEqual(filtered[0].id, "rt-001");
    assert.strictEqual(filtered[1].id, "rt-002");
    assert.strictEqual(filtered[1].error, "broke");
  });

  it("findRow returns correct row", () => {
    const row = { date: "2026-07-04", id: "test-find", topic: "Findable", caption: "Find me", theme: "cosmic-ai", status: "rendered", durationSec: 10, mp4Path: "f.mp4", sidecarPath: "f.txt" };
    logModule.appendRow("2026-07-04", row);
    const found = logModule.findRow("2026-07-04", "test-find");
    assert.ok(found);
    assert.strictEqual(found.id, "test-find");
    assert.strictEqual(found.status, "rendered");
  });

  it("findRow returns undefined for missing id", () => {
    const found = logModule.findRow("2026-07-04", "nonexistent");
    assert.strictEqual(found, undefined);
  });

  it("malformed lines are skipped with a warning", () => {
    const dateDir = "2026-07-04";
    const logPath = path.join(tmpDir, dateDir, "log.jsonl");
    fs.appendFileSync(logPath, "this is not json\n", "utf-8");
    const all = logModule.readAllRows();
    const dateRows = all.filter(r => r.date === dateDir);
    assert.ok(dateRows.length > 0);
    assert.strictEqual(dateRows[dateRows.length - 1].id, "test-find");
  });

  it("latest row per id wins (last-write-wins)", () => {
    const row1 = { date: "2026-07-05", id: "dup-id", topic: "First", caption: "", theme: "minimal-mono", status: "failed", durationSec: 0, error: "fail", mp4Path: "", sidecarPath: "" };
    const row2 = { date: "2026-07-05", id: "dup-id", topic: "Second", caption: "", theme: "neural-grid", status: "rendered", durationSec: 20, mp4Path: "ok.mp4", sidecarPath: "ok.txt" };
    logModule.appendRow("2026-07-05", row1);
    logModule.appendRow("2026-07-05", row2);
    const found = logModule.findRow("2026-07-05", "dup-id");
    assert.strictEqual(found.status, "rendered");
    assert.strictEqual(found.topic, "Second");
  });
});
