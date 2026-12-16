import { test } from "node:test";
import assert from "node:assert/strict";
import { coverScale, createWaterSurface } from "../exhibition/water-surface.js";

test("the live pattern is framed like the static CSS cover background", () => {
  assert.deepEqual(coverScale(2000, 1200, 2000, 1200), [1, 1]);
  assert.deepEqual(coverScale(1000, 1200, 2000, 1200), [0.5, 1]);
  assert.deepEqual(coverScale(2000, 600, 2000, 1200), [1, 0.5]);
});

test("without WebGL the static pattern is left in place", () => {
  assert.equal(createWaterSurface({ getContext: () => null }, {}), null);
});
