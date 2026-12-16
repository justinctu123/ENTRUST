import { test } from "node:test";
import assert from "node:assert/strict";
import { StoneModelEditor } from "../drawing/stone-model-editor.js";

test("eraser removes drawing marks on a separate layer without erasing the stone tone", () => {
  const editor = Object.create(StoneModelEditor.prototype);
  const operations = [];
  const drawing = {
    clearRect() {},
    beginPath() {},
    moveTo() {},
    lineTo() {},
    stroke() { operations.push(this.globalCompositeOperation); },
  };
  const texture = {
    clearRect() {},
    fillRect() { operations.push("tone"); },
    drawImage() { operations.push("composite"); },
  };
  Object.assign(editor, {
    tone: "river",
    drawingContext: drawing,
    textureContext: texture,
    drawingCanvas: { width: 1024, height: 1024 },
    textureCanvas: { width: 1024, height: 1024 },
    texture: {},
    activeStroke: null,
    strokes: [
      { color: "#27383a", width: 8, textureScale: 1, paths: [[{ u: 0.1, v: 0.1 }, { u: 0.2, v: 0.2 }]] },
      { color: "#27383a", width: 8, textureScale: 1, eraser: true, paths: [[{ u: 0.1, v: 0.1 }, { u: 0.2, v: 0.2 }]] },
    ],
  });

  editor.drawTexture();
  assert.deepEqual(operations, ["source-over", "destination-out", "tone", "composite"]);
  assert.equal(drawing.globalCompositeOperation, "source-over");
});

test("two touches on the stone zoom and pan without leaving an accidental stroke", () => {
  const editor = Object.create(StoneModelEditor.prototype);
  const captured = new Set();
  const strokes = [{ paths: [[{ u: 0.1, v: 0.1 }]] }];
  let saved = 0;
  Object.assign(editor, {
    locked: true,
    currentModel: {},
    pointerGesture: null,
    pinchGesture: null,
    touchPointers: new Map(),
    panX: 0,
    panY: 0,
    zoom: 1,
    viewport: { clientWidth: 400, clientHeight: 400 },
    camera: {
      updateProjectionMatrix() {},
      setViewOffset(width, height, x, y) { this.view = { enabled: true, x, y }; },
      clearViewOffset() { this.view = null; },
    },
    onZoomChange() {},
    onStrokesChange() { saved += 1; },
    hit: (event) => event.clientY > 50 ? { uv: { x: event.clientX / 400, y: event.clientY / 400 } } : null,
    getTextureStrokeScale: () => 1,
    drawTexture() {},
    strokes,
    pointCount: 1,
    activeStroke: null,
    brushColor: "#000000",
    brushSize: 8,
    renderer: { domElement: {
      style: {},
      setPointerCapture(id) { captured.add(id); },
      hasPointerCapture(id) { return captured.has(id); },
      releasePointerCapture(id) { captured.delete(id); },
    } },
  });
  const touch = (pointerId, clientX, clientY) => ({
    pointerId, clientX, clientY, pointerType: "touch", preventDefault() {},
  });

  editor.startStroke(touch(1, 100, 100));
  editor.updateStroke(touch(1, 110, 100));
  assert.ok(editor.activeStroke);
  editor.startStroke(touch(2, 210, 100));
  assert.equal(editor.activeStroke, null);
  assert.equal(editor.pointCount, 1);
  editor.updateStroke(touch(2, 310, 100));
  assert.equal(editor.zoom, 2);
  assert.equal(editor.panX, 0.125);
  assert.equal(editor.camera.view.x, -50);
  editor.finishStroke(touch(2, 310, 100));
  editor.updateStroke(touch(1, 120, 100));
  editor.finishStroke(touch(1, 120, 100));
  assert.equal(editor.strokes.length, 1);
  assert.equal(saved, 0);
  assert.equal(editor.touchPointers.size, 0);
  assert.equal(captured.size, 0);

  editor.startStroke(touch(3, 100, 100));
  editor.finishStroke(touch(3, 100, 100));
  assert.equal(editor.strokes.length, 2);
  assert.equal(saved, 1);

  editor.setZoom(0.1);
  assert.equal(editor.zoom, 0.75);
  editor.resetView();
  assert.equal(editor.zoom, 1);
  assert.equal(editor.panX, 0);
  assert.equal(editor.camera.view, null);
});

test("pinching also works when the first touch starts outside the stone", () => {
  const editor = Object.create(StoneModelEditor.prototype);
  const captured = new Set();
  Object.assign(editor, {
    locked: true, currentModel: {}, pointerGesture: null, pinchGesture: null,
    touchPointers: new Map(), panX: 0, panY: 0, zoom: 1,
    viewport: { clientWidth: 400, clientHeight: 400 },
    camera: { updateProjectionMatrix() {}, setViewOffset() {} },
    onZoomChange() {},
    hit: (event) => event.clientY > 50 ? { uv: {} } : null,
    renderer: { domElement: {
      style: {},
      setPointerCapture(id) { captured.add(id); },
      hasPointerCapture(id) { return captured.has(id); },
      releasePointerCapture(id) { captured.delete(id); },
    } },
  });
  const touch = (pointerId, clientX, clientY) => ({
    pointerId, clientX, clientY, pointerType: "touch", preventDefault() {},
  });
  editor.startStroke(touch(1, 100, 0));
  editor.startStroke(touch(2, 100, 100));
  editor.updateStroke(touch(2, 100, 200));
  assert.equal(editor.zoom, 2);
  editor.finishStroke(touch(1, 100, 0), true);
  editor.finishStroke(touch(2, 100, 200));
  assert.equal(captured.size, 0);
});

test("preview capture temporarily resets zoom and restores the editing view", () => {
  const editor = Object.create(StoneModelEditor.prototype);
  let capturedZoom;
  let capturedPan;
  Object.assign(editor, {
    currentModel: {},
    scene: {},
    camera: {
      aspect: 1, zoom: 3, view: { enabled: true, x: -40 },
      updateProjectionMatrix() {},
      clearViewOffset() { this.view = { enabled: false }; },
    },
    renderer: {
      getSize: (target) => target.set(400, 400),
      getPixelRatio: () => 2,
      setPixelRatio() {},
      setSize() {},
      render(scene, camera) { capturedZoom = camera.zoom; capturedPan = camera.view.enabled; },
      domElement: { toDataURL: () => "preview" },
    },
    resize() { this.camera.view = { enabled: true, x: -40 }; },
  });

  assert.equal(editor.capturePreview(), "preview");
  assert.equal(capturedZoom, 1);
  assert.equal(capturedPan, false);
  assert.equal(editor.camera.zoom, 3);
  assert.equal(editor.camera.aspect, 1);
  assert.equal(editor.camera.view.x, -40);
});

test("the model renders only on request and stops once rotation settles", (t) => {
  const frames = new Map();
  let nextId = 0;
  const originals = [globalThis.requestAnimationFrame, globalThis.cancelAnimationFrame];
  globalThis.requestAnimationFrame = (callback) => {
    frames.set(++nextId, callback);
    return nextId;
  };
  globalThis.cancelAnimationFrame = (id) => frames.delete(id);
  t.after(() => {
    [globalThis.requestAnimationFrame, globalThis.cancelAnimationFrame] = originals;
  });
  const runFrame = () => {
    const callbacks = [...frames.values()];
    frames.clear();
    for (const callback of callbacks) callback();
  };

  const editor = Object.create(StoneModelEditor.prototype);
  let renders = 0;
  let dampingFrames = 2;
  Object.assign(editor, {
    active: true,
    animationFrame: 0,
    // OrbitControls emits "change" while damping is still moving the camera.
    controls: { update() { if (dampingFrames-- > 0) editor.requestRender(); } },
    renderer: { render() { renders += 1; } },
  });

  editor.requestRender();
  editor.requestRender();
  assert.equal(frames.size, 1);
  for (let index = 0; index < 10; index += 1) runFrame();
  assert.equal(renders, 3);
  assert.equal(frames.size, 0);

  editor.requestRender();
  editor.setActive(false);
  assert.equal(frames.size, 0);
  editor.requestRender();
  assert.equal(frames.size, 0);
});
