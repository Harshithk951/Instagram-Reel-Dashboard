import { describe, it, before, after } from "node:test";
import assert from "node:assert";
import fs from "node:fs";
import path from "node:path";
import { tmpdir } from "node:os";
import { mkdtempSync } from "node:fs";

// Dynamically reset module state by controlling env
const origEnv = { ...process.env };

const mod = await import("../scripts/research.mjs");

describe("research", () => {
  before(() => {
    process.env.GEMINI_API_KEY = "test-gemini-key";
  });
  after(() => {
    if (!origEnv.GEMINI_API_KEY) delete process.env.GEMINI_API_KEY;
  });

  describe("isRecent", () => {
    it("returns true for empty publishedAt", () => {
      assert.strictEqual(mod.isRecent(""), true);
    });
    it("returns true for today", () => {
      const today = new Date().toISOString().slice(0, 10);
      assert.strictEqual(mod.isRecent(today), true);
    });
    it("returns false for old date", () => {
      assert.strictEqual(mod.isRecent("2024-01-01"), false);
    });
    it("returns true for date within maxDays", () => {
      const d = new Date();
      d.setDate(d.getDate() - 1);
      assert.strictEqual(mod.isRecent(d.toISOString().slice(0, 10)), true);
    });
  });

  describe("normalizeFeatureSlug", () => {
    it("lowercases and hyphenates", () => {
      assert.strictEqual(mod.normalizeFeatureSlug("New Feature Launch!"), "new-feature-launch");
    });
    it("trims to 40 chars", () => {
      const long = "a".repeat(50);
      assert.strictEqual(mod.normalizeFeatureSlug(long).length, 40);
    });
  });

  describe("validateResponse", () => {
    const valid = {
      tool: "Cursor", feature: "New feature", category: "code-editor",
      sourceUrl: "https://example.com", scriptTelugu: "ఒక రెండు మూడు నాలుగు ఐదు ఆరు ఏడు ఎనిమిది తొమ్మిది పది",
      captionTransliterated: "test caption", hashtags: ["#test"],
    };
    it("accepts valid response", () => {
      const r = mod.validateResponse(valid);
      assert.strictEqual(r.valid, true);
      assert.strictEqual(r.noCandidate, undefined);
    });
    it("accepts noCandidate", () => {
      const r = mod.validateResponse({ noCandidate: true, reason: "nothing new" });
      assert.strictEqual(r.valid, true);
      assert.strictEqual(r.noCandidate, true);
    });
    it("rejects missing field", () => {
      const r = mod.validateResponse({ tool: "test" });
      assert.strictEqual(r.valid, false);
    });
    it("rejects invalid category", () => {
      const r = mod.validateResponse({ ...valid, category: "invalid" });
      assert.strictEqual(r.valid, false);
      assert.ok(r.reason.includes("Invalid category"));
    });
    it("rejects script > 100 words", () => {
      const longScript = Array(101).fill("పదం").join(" ");
      const r = mod.validateResponse({ ...valid, scriptTelugu: longScript });
      assert.strictEqual(r.valid, false);
      assert.ok(r.reason.includes("too long"));
    });
    it("rejects non-array hashtags", () => {
      const r = mod.validateResponse({ ...valid, hashtags: "not-array" });
      assert.strictEqual(r.valid, false);
    });
  });

  describe("buildPrompt", () => {
    it("includes search results", () => {
      const results = [{ title: "Test", url: "https://x.com", snippet: "Desc", publishedAt: "2026-07-04" }];
      const prompt = mod.buildPrompt(results, []);
      assert.ok(prompt.includes("Test"));
      assert.ok(prompt.includes("https://x.com"));
    });
    it("includes covered pair exclusions", () => {
      const results = [{ title: "Test", url: "https://x.com", snippet: "", publishedAt: "" }];
      const pairs = [{ tool: "Cursor", feature: "old-feature" }];
      const prompt = mod.buildPrompt(results, pairs);
      assert.ok(prompt.includes("Already covered"));
      assert.ok(prompt.includes("Cursor: old-feature"));
    });
  });
});
