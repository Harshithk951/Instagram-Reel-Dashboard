import { describe, it, before, after } from "node:test";
import assert from "node:assert";
import fs from "node:fs";
import path from "node:path";
import { tmpdir } from "node:os";
import { mkdtempSync } from "node:fs";

const mod = await import("../scripts/lib/pick-asset.mjs");

describe("pick-asset", () => {
  let dir;
  before(() => {
    dir = mkdtempSync(path.join(tmpdir(), "pick-asset-"));
    fs.writeFileSync(path.join(dir, "b.wav"), "");
    fs.writeFileSync(path.join(dir, "a.wav"), "");
    fs.writeFileSync(path.join(dir, "c.wav"), "");
  });
  after(() => { fs.rmSync(dir, { recursive: true, force: true }); });

  it("returns deterministic file for same seedKey", () => {
    const a = mod.pickAsset("test-id", dir);
    const b = mod.pickAsset("test-id", dir);
    assert.strictEqual(a, b);
  });

  it("different seedKeys may pick different files", () => {
    const results = new Set();
    for (let i = 0; i < 20; i++) results.add(mod.pickAsset(`key-${i}`, dir));
    assert.ok(results.size > 1);
  });

  it("returns null for empty dir", () => {
    const empty = mkdtempSync(path.join(tmpdir(), "pick-asset-empty-"));
    assert.strictEqual(mod.pickAsset("any", empty), null);
    fs.rmSync(empty, { recursive: true, force: true });
  });

  it("returns null for nonexistent dir", () => {
    assert.strictEqual(mod.pickAsset("any", "/nonexistent/xyz"), null);
  });

  it("returns null for null seedKey", () => {
    assert.strictEqual(mod.pickAsset(null, dir), null);
  });
});
