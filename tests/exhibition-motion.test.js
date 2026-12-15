import { test } from "node:test";
import assert from "node:assert/strict";
import { createMotionController, stepStonePhysics } from "../exhibition/motion.js";
import { collisionShapeFromPixels } from "../exhibition/collision-shape.js";

test("colliding stones separate and exchange momentum", () => {
  const stones = [
    { x: 100, y: 100, size: 100, vx: 10, vy: 0 },
    { x: 150, y: 100, size: 100, vx: -10, vy: 0 },
  ];
  const collisions = [];
  stepStonePhysics(stones, { width: 400, height: 300 }, 0, (...args) => collisions.push(args));
  assert.ok(stones[1].x - stones[0].x > 63);
  assert.ok(stones[0].vx < 0);
  assert.ok(stones[1].vx > 0);
  assert.equal(collisions.length, 1);
});
test("overlapping centers stay finite and edges reflect movement", () => {
  const stones = [
    { x: 10, y: 10, size: 100, vx: -10, vy: -10 },
    { x: 10, y: 10, size: 100, vx: 0, vy: 0 },
  ];
  stepStonePhysics(stones, { width: 400, height: 300 }, 0);
  for (const stone of stones) {
    assert.ok([stone.x, stone.y, stone.vx, stone.vy].every(Number.isFinite));
    assert.ok(stone.x >= 32 && stone.y >= 32);
  }
  const edgeStone = { x: 10, y: 10, size: 100, vx: -10, vy: -10 };
  stepStonePhysics([edgeStone], { width: 400, height: 300 }, 0);
  assert.ok(edgeStone.vx >= 0 && edgeStone.vy >= 0);
});

test("transparent margins do not contribute to a stone's collision shape", () => {
  const width = 128;
  const height = 96;
  const pixels = new Uint8ClampedArray(width * height * 4);
  for (let y = 30; y < 70; y += 1) {
    for (let x = 40; x < 90; x += 1) pixels[(y * width + x) * 4 + 3] = 255;
  }
  const shape = collisionShapeFromPixels(pixels, width, height);
  const xs = shape.vertices.map((point) => point.x);
  const ys = shape.vertices.map((point) => point.y);
  assert.ok(Math.abs((Math.max(...xs) - Math.min(...xs)) - 50 / 128 * 1.4) < 1e-10);
  assert.ok(Math.abs((Math.max(...ys) - Math.min(...ys)) - 40 / 96 * 1.05) < 1e-10);
  assert.throws(() => collisionShapeFromPixels(new Uint8ClampedArray(width * height * 4), width, height));
});

test("collision geometry follows each stone's size and rotation", () => {
  const shape = {
    vertices: [{ x: -0.3, y: -0.12 }, { x: 0.3, y: -0.12 }, { x: 0.3, y: 0.12 }, { x: -0.3, y: 0.12 }],
    radius: Math.hypot(0.3, 0.12),
  };
  const bounds = { width: 400, height: 300 };
  const stones = [
    { x: 100, y: 100, size: 100, vx: 0, vy: 10, collisionShape: shape },
    { x: 100, y: 130, size: 100, vx: 0, vy: -10, collisionShape: shape },
  ];
  stepStonePhysics(stones, bounds, 0);
  assert.equal(stones[0].y, 100);
  assert.equal(stones[1].y, 130);

  stones[1].y = 120;
  stepStonePhysics(stones, bounds, 0);
  assert.ok(stones[1].y - stones[0].y >= 24);
  assert.ok(stones[0].vy < 0 && stones[1].vy > 0);

  const rotated = { x: 5, y: 100, size: 100, vx: -1, vy: 0, angle: 90, collisionShape: shape };
  stepStonePhysics([rotated], bounds, 0);
  assert.ok(Math.abs(rotated.x - 12) < 1e-10);
  assert.ok(rotated.vx > 0);
});

test("pushing a stone increases its movement", () => {
  const previous = {
    window: globalThis.window,
    document: globalThis.document,
    requestAnimationFrame: globalThis.requestAnimationFrame,
    cancelAnimationFrame: globalThis.cancelAnimationFrame,
    random: Math.random,
  };
  let frame;
  const style = new Map();
  try {
    globalThis.window = { matchMedia: () => ({ matches: false, addEventListener() {} }) };
    globalThis.document = { hidden: false, addEventListener() {}, removeEventListener() {} };
    globalThis.requestAnimationFrame = (callback) => { frame = callback; return 1; };
    globalThis.cancelAnimationFrame = () => {};
    Math.random = () => 0.5;
    const field = { clientWidth: 500, clientHeight: 500 };
    const item = {
      stone: { id: "stone" },
      x: 250,
      y: 250,
      size: 100,
      element: { style: { setProperty: (key, value) => style.set(key, value) } },
    };
    const motion = createMotionController(field, [item]);
    frame(1000);
    const before = parseFloat(style.get("--stone-x"));
    motion.pushStone("stone");
    frame(1040);
    const after = parseFloat(style.get("--stone-x"));
    assert.ok(before - after > 1);
    motion.destroy();
  } finally {
    globalThis.window = previous.window;
    globalThis.document = previous.document;
    globalThis.requestAnimationFrame = previous.requestAnimationFrame;
    globalThis.cancelAnimationFrame = previous.cancelAnimationFrame;
    Math.random = previous.random;
  }
});
