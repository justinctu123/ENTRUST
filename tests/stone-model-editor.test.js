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

test("only two touches starting on blank space start a pinch", () => {
  const editor = Object.create(StoneModelEditor.prototype);
  const captured = new Set();
  Object.assign(editor, {
    locked: true,
    currentModel: {},
    pointerGesture: null,
    pinchGesture: null,
    blankPointers: new Map(),
    zoom: 1,
    camera: { updateProjectionMatrix() {} },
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

  editor.startStroke(touch(1, 0, 0));
  editor.startStroke(touch(2, 100, 0));
  editor.updateStroke(touch(2, 200, 0));
  assert.equal(editor.zoom, 2);
  editor.finishStroke(touch(1, 0, 0));
  assert.equal(editor.blankPointers.size, 0);
  assert.equal(captured.size, 0);

  editor.startStroke(touch(3, 0, 0));
  editor.startStroke(touch(4, 0, 100));
  assert.equal(editor.pinchGesture, null);
  assert.equal(editor.pointerGesture.pointerId, 4);
  assert.equal(editor.blankPointers.size, 0);
});

test("preview capture temporarily resets zoom and restores the editing view", () => {
  const editor = Object.create(StoneModelEditor.prototype);
  let capturedZoom;
  Object.assign(editor, {
    currentModel: {},
    scene: {},
    camera: { aspect: 1, zoom: 3, updateProjectionMatrix() {} },
    renderer: {
      getSize: (target) => target.set(400, 400),
      getPixelRatio: () => 2,
      setPixelRatio() {},
      setSize() {},
      render(scene, camera) { capturedZoom = camera.zoom; },
      domElement: { toDataURL: () => "preview" },
    },
    resize() {},
  });

  assert.equal(editor.capturePreview(), "preview");
  assert.equal(capturedZoom, 1);
  assert.equal(editor.camera.zoom, 3);
  assert.equal(editor.camera.aspect, 1);
});
