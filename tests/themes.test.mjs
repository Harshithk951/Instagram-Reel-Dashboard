import { describe, it } from "node:test";
import assert from "node:assert";
import fs from "node:fs";

const themes = JSON.parse(fs.readFileSync("scripts/lib/themes.json", "utf-8"));
const keywords = JSON.parse(fs.readFileSync("scripts/lib/theme-keywords.json", "utf-8"));

describe("themes.json", () => {
  it("has exactly 7 themes", () => {
    assert.strictEqual(themes.themes.length, 7);
  });

  it("all theme ids are unique and valid", () => {
    const ids = themes.themes.map((t) => t.id);
    assert.strictEqual(new Set(ids).size, ids.length);
    for (const id of ids) {
      assert.ok(id.length > 0, `empty id`);
      assert.match(id, /^[a-z-]+$/, `invalid id: ${id}`);
    }
  });

  it("every palette has valid hex colors", () => {
    for (const theme of themes.themes) {
      const { bg, accent, text } = theme.palette;
      assert.match(bg, /^#[0-9a-f]{6}$/, `${theme.id} bg`);
      assert.match(accent, /^#[0-9a-f]{6}$/, `${theme.id} accent`);
      assert.match(text, /^#[0-9a-f]{6}$/, `${theme.id} text`);
    }
  });

  it("every theme has non-empty hashtags array", () => {
    for (const theme of themes.themes) {
      assert.ok(Array.isArray(theme.hashtags), `${theme.id} missing hashtags`);
      assert.ok(theme.hashtags.length >= 3, `${theme.id} has < 3 hashtags`);
    }
  });
});

describe("theme-keywords.json", () => {
  it("every key maps to a valid theme id", () => {
    const themeIds = new Set(themes.themes.map((t) => t.id));
    for (const key of Object.keys(keywords)) {
      assert.ok(themeIds.has(key), `unknown theme id: ${key}`);
    }
  });

  it("every theme id has at least one keyword", () => {
    for (const [id, words] of Object.entries(keywords)) {
      assert.ok(Array.isArray(words) && words.length > 0, `${id} has no keywords`);
    }
  });

  it("minimal-mono is the default (present with general keywords)", () => {
    assert.ok(keywords["minimal-mono"].includes("general"));
  });
});
