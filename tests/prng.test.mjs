import { describe, it } from "node:test";
import assert from "node:assert";
import fs from "node:fs";

const prngSrc = fs.readFileSync("scripts/themes/_shared/seeded-prng.js", "utf-8");
// Extract and evaluate the mulberry32 function
const fn = new Function(prngSrc.replace("const rng = mulberry32({{SEED}});", "return mulberry32;"));
const mulberry32 = fn();

describe("seeded PRNG", () => {
  it("same seed produces same sequence", () => {
    const a = mulberry32(42);
    const b = mulberry32(42);
    const seqA = Array.from({ length: 5 }, () => a());
    const seqB = Array.from({ length: 5 }, () => b());
    assert.deepStrictEqual(seqA, seqB);
  });

  it("different seeds produce different sequences", () => {
    const a = mulberry32(1);
    const b = mulberry32(2);
    const seqA = Array.from({ length: 5 }, () => a());
    const seqB = Array.from({ length: 5 }, () => b());
    assert.notDeepStrictEqual(seqA, seqB);
  });

  it("values are in [0, 1) range", () => {
    const rng = mulberry32(12345);
    for (let i = 0; i < 100; i++) {
      const v = rng();
      assert.ok(v >= 0 && v < 1, `value ${v} out of range`);
    }
  });

  it("known seed produces known first value", () => {
    const rng = mulberry32(0);
    assert.strictEqual(rng(), 0.26642920868471265);
  });
});
