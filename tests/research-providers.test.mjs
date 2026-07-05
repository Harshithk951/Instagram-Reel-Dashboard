import { describe, it, before, after } from "node:test";
import assert from "node:assert";

const origEnv = { ...process.env };

function mockFetch(responseData, status = 200) {
  return async () => ({
    ok: status >= 200 && status < 300,
    status,
    json: async () => responseData,
    text: async () => JSON.stringify(responseData),
  });
}

describe("research-providers", () => {
  before(() => {
    process.env.FIRECRAWL_API_KEY = "test-fc-key";
    process.env.TAVILY_API_KEY = "test-tv-key";
    process.env.EXA_API_KEY = "test-exa-key";
  });
  after(() => {
    // Restore to what we had before this suite
    for (const k of ["FIRECRAWL_API_KEY", "TAVILY_API_KEY", "EXA_API_KEY"]) {
      if (origEnv[k] === undefined) delete process.env[k];
      else process.env[k] = origEnv[k];
    }
  });

  describe("getProviderChain", () => {
    it("returns all configured providers in priority order", async () => {
      const mod = await import("../scripts/lib/research-providers/index.mjs");
      const chain = mod.getProviderChain();
      assert.ok(chain.length >= 3);
      assert.strictEqual(chain[0].name, "Firecrawl");
      assert.strictEqual(chain[1].name, "Tavily");
      assert.strictEqual(chain[2].name, "Exa");
    });

    it("throws when no providers configured", async () => {
      // Save current. We'll be deleting keys.
      const saved = { fc: process.env.FIRECRAWL_API_KEY, tv: process.env.TAVILY_API_KEY, ex: process.env.EXA_API_KEY };
      delete process.env.FIRECRAWL_API_KEY;
      delete process.env.TAVILY_API_KEY;
      delete process.env.EXA_API_KEY;
      const mod = await import("../scripts/lib/research-providers/index.mjs");
      assert.throws(() => mod.getProviderChain(), /No research API keys found/);
      // Restore
      process.env.FIRECRAWL_API_KEY = saved.fc;
      process.env.TAVILY_API_KEY = saved.tv;
      process.env.EXA_API_KEY = saved.ex;
    });
  });

  describe("firecrawl", () => {
    it("parses search results correctly", async () => {
      const mod = await import("../scripts/lib/research-providers/firecrawl.mjs");
      const orig = globalThis.fetch;
      globalThis.fetch = mockFetch({
        data: [{
          title: "Test Title",
          url: "https://example.com",
          description: "Test snippet",
          metadata: { publishedDate: "2026-07-01" },
        }],
      });
      const results = await mod.search("test query");
      assert.strictEqual(results.length, 1);
      assert.strictEqual(results[0].title, "Test Title");
      assert.strictEqual(results[0].snippet, "Test snippet");
      assert.strictEqual(results[0].publishedAt, "2026-07-01");
      globalThis.fetch = orig;
    });

    it("throws on 429", async () => {
      const mod = await import("../scripts/lib/research-providers/firecrawl.mjs");
      const orig = globalThis.fetch;
      globalThis.fetch = mockFetch({}, 429);
      await assert.rejects(() => mod.search("test"), /Firecrawl HTTP 429/);
      globalThis.fetch = orig;
    });
  });

  describe("tavily", () => {
    it("parses search results correctly", async () => {
      const mod = await import("../scripts/lib/research-providers/tavily.mjs");
      const orig = globalThis.fetch;
      globalThis.fetch = mockFetch({
        results: [{ title: "Tavily Title", url: "https://tavily.com", content: "Tavily snippet", publishedDate: "2026-07-02" }],
      });
      const results = await mod.search("test");
      assert.strictEqual(results.length, 1);
      assert.strictEqual(results[0].title, "Tavily Title");
      assert.strictEqual(results[0].publishedAt, "2026-07-02");
      globalThis.fetch = orig;
    });

    it("throws on 401", async () => {
      const mod = await import("../scripts/lib/research-providers/tavily.mjs");
      const orig = globalThis.fetch;
      globalThis.fetch = mockFetch({}, 401);
      await assert.rejects(() => mod.search("test"), /Tavily HTTP 401/);
      globalThis.fetch = orig;
    });
  });

  describe("exa", () => {
    it("parses search results correctly", async () => {
      const mod = await import("../scripts/lib/research-providers/exa.mjs");
      const orig = globalThis.fetch;
      globalThis.fetch = mockFetch({
        results: [{ title: "Exa Title", url: "https://exa.com", snippet: "Exa snippet", publishedDate: "2026-07-03" }],
      });
      const results = await mod.search("test");
      assert.strictEqual(results.length, 1);
      assert.strictEqual(results[0].title, "Exa Title");
      globalThis.fetch = orig;
    });
  });

  describe("runSearch failover", () => {
    it("falls through to next provider when first fails", async () => {
      const mod = await import("../scripts/lib/research-providers/index.mjs");
      const orig = globalThis.fetch;
      let callCount = 0;
      globalThis.fetch = async (url) => {
        callCount++;
        if (callCount === 1) return { ok: false, status: 429, json: async () => ({}), text: async () => "" };
        return {
          ok: true, status: 200,
          json: async () => ({ results: [{ title: "Fallback", url: "", content: "", publishedDate: "" }] }),
        };
      };
      const result = await mod.runSearch("test");
      assert.ok(result.results.length > 0);
      assert.strictEqual(result.providerUsed, "Tavily");
      globalThis.fetch = orig;
    });

    it("throws when all providers fail", async () => {
      const mod = await import("../scripts/lib/research-providers/index.mjs");
      const orig = globalThis.fetch;
      globalThis.fetch = async () => ({ ok: false, status: 500, json: async () => ({}), text: async () => "" });
      await assert.rejects(() => mod.runSearch("test"), /All research providers failed/);
      globalThis.fetch = orig;
    });
  });
});
