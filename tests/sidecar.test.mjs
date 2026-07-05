import { describe, it, before, after } from "node:test";
import assert from "node:assert";
import fs from "node:fs";
import path from "node:path";
import { tmpdir } from "node:os";
import { mkdtempSync } from "node:fs";

const mod = await import("../scripts/lib/sidecar.mjs");

describe("sidecar", () => {
  it("buildSidecar contains title, caption, and hashtag sections", () => {
    const script = "**AI Future**\nsome body";
    const caption = "AI gurinchi interesting facts";
    const output = mod.buildSidecar(script, caption, "neural-grid");
    assert.match(output, /Title:/);
    assert.match(output, /AI gurinchi/);
    assert.match(output, /#AI/);
    assert.match(output, /#InstagramReels/);
  });

  it("title is derived from script first line, trimmed, ≤100 chars", () => {
    const script = "**A very long title that should be truncated after one hundred characters because that is the limit we have set for this particular field**";
    const caption = "some text";
    const output = mod.buildSidecar(script, caption, "minimal-mono");
    const titleLine = output.split("\n")[0];
    assert.ok(titleLine.length <= 107); // "Title: " prefix + 100 chars
    assert.ok(titleLine.startsWith("Title: "));
  });

  it("handles empty caption gracefully", () => {
    const output = mod.buildSidecar("**Test**", "", "minimal-mono");
    assert.match(output, /Title:/);
    // Caption section is empty — line between title and hashtags should have minimal content
    assert.ok(output.includes("#GeneralTech"), "hashtags present");
  });

  it("uses theme hashtags + generic tags", () => {
    const output = mod.buildSidecar("**Test**", "caption", "city-pulse");
    assert.match(output, /#SmartCity/);
    assert.match(output, /#InstagramReels/);
    assert.match(output, /#YouTubeShorts/);
  });

  it("falls back to minimal-mono for unknown theme id", () => {
    const output = mod.buildSidecar("**Test**", "caption", "nonexistent-theme");
    assert.match(output, /#GeneralTech/);
  });

  it("writeSidecar writes file to disk", () => {
    const tmpDir = mkdtempSync(path.join(tmpdir(), "sidecar-test-"));
    const fp = mod.writeSidecar(tmpDir, "test-id", "**Title**", "caption text", "code-editor");
    assert.ok(fs.existsSync(fp));
    const content = fs.readFileSync(fp, "utf-8");
    assert.match(content, /#Programming/);
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it("overrideHashtags replaces theme+GENERIC hashtags entirely", () => {
    const output = mod.buildSidecar("**Test**", "caption", "minimal-mono", ["#CustomTag", "#AnotherTag"]);
    assert.match(output, /#CustomTag/);
    assert.match(output, /#AnotherTag/);
    assert.doesNotMatch(output, /#GeneralTech/);
    assert.doesNotMatch(output, /#InstagramReels/);
  });

  it("overrideHashtags null uses theme defaults", () => {
    const output = mod.buildSidecar("**Test**", "caption", "neural-grid", null);
    assert.match(output, /#AI/);
    assert.match(output, /#InstagramReels/);
  });

  it("output contains no secrets or env vars", () => {
    const output = mod.buildSidecar("**Test**", "caption", "neural-grid");
    assert.doesNotMatch(output, /API_KEY/i);
    assert.doesNotMatch(output, /secret/i);
    assert.doesNotMatch(output, /token/i);
  });
});
