import { describe, it } from "node:test";
import assert from "node:assert";

describe("pipeline smoke test", () => {
  it("node:test is wired correctly", () => {
    assert.strictEqual(1 + 1, 2);
  });
});
