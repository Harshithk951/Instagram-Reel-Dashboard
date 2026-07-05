import { describe, it } from "node:test";
import assert from "node:assert";

const mod = await import("../scripts/lib/gemini-theme.mjs");

function mockFetch(responseText, shouldThrow = false) {
  return async () => {
    if (shouldThrow) throw new Error("network error");
    return {
      ok: true,
      json: async () => ({
        candidates: [{ content: { parts: [{ text: responseText }] } }],
      }),
    };
  };
}

describe("gemini-theme", () => {
  it("clean pick returns gemini with attempts:1", async () => {
    const result = await mod.pickTheme("AI and machine learning are transforming the world", "", {
      fetch: mockFetch("neural-grid"),
    });
    assert.strictEqual(result.theme, "neural-grid");
    assert.strictEqual(result.pickedBy, "gemini");
    assert.strictEqual(result.attempts, 1);
    assert.ok(result.palette.bg);
    assert.ok(result.hashtags.length > 0);
  });

  it("garbage response retries and succeeds on second attempt", async () => {
    let callCount = 0;
    const customFetch = async () => {
      callCount++;
      const text = callCount === 1 ? "invalid-theme-name" : "data-stream";
      return {
        ok: true,
        json: async () => ({
          candidates: [{ content: { parts: [{ text }] } }],
        }),
      };
    };
    const result = await mod.pickTheme("data privacy security", "", { fetch: customFetch });
    assert.strictEqual(result.theme, "data-stream");
    assert.strictEqual(result.pickedBy, "gemini");
    assert.strictEqual(result.attempts, 2);
  });

  it("garbage twice falls back to keywords", async () => {
    const result = await mod.pickTheme("data privacy security hacking", "", {
      fetch: mockFetch("not-a-valid-theme"),
    });
    assert.strictEqual(result.theme, "data-stream");
    assert.strictEqual(result.pickedBy, "fallback");
    assert.strictEqual(result.attempts, 2);
  });

  it("network error falls back to keywords", async () => {
    const result = await mod.pickTheme("software development apps", "", {
      fetch: mockFetch("", true),
    });
    assert.strictEqual(result.theme, "code-editor");
    assert.strictEqual(result.pickedBy, "fallback");
    assert.strictEqual(result.attempts, 1);
  });

  it("tie between themes returns minimal-mono", () => {
    // Keywords "ai" and "data" present — neural-grid and data-stream tie
    const theme = mod.pickThemeByKeywords("ai and data topics", "some caption");
    assert.strictEqual(theme, "minimal-mono");
  });

  it("no keyword match returns minimal-mono", () => {
    const theme = mod.pickThemeByKeywords("completely unrelated content", "xyz");
    assert.strictEqual(theme, "minimal-mono");
  });

  it("keyword picker works with script+caption text", () => {
    const theme = mod.pickThemeByKeywords("programming in python", "web development react");
    assert.strictEqual(theme, "code-editor");
  });

  it("thinly normalized response with quotes/backticks is accepted", async () => {
    const result = await mod.pickTheme("hardware chips devices", "", {
      fetch: mockFetch("`circuit-flow`"),
    });
    assert.strictEqual(result.theme, "circuit-flow");
    assert.strictEqual(result.pickedBy, "gemini");
  });
});
