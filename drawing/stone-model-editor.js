import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";

const TONES = {
  river: "#a79f8b",
  sand: "#c5b394",
  slate: "#596361",
};

const MAX_DRAWING_POINTS = 3500;
const DRAW_MOVE_THRESHOLD = 5;

export class StoneModelEditor {
  constructor(slot, onStrokesChange, onPointLimit) {
    this.onStrokesChange = onStrokesChange;
    this.onPointLimit = onPointLimit || (() => {});
    this.strokes = [];
    this.pointCount = 0;
    this.activeStroke = null;
    this.brushColor = "#27383a";
    this.brushSize = 8;
    this.drawingTool = "brush";
    this.zoom = 1;
    this.onZoomChange = () => {};
    this.touchPointers = new Map();
    this.pinchGesture = null;
    this.panX = 0;
    this.panY = 0;
    this.tone = "river";
    this.locked = false;
    this.pointerGesture = null;
    this.active = false;
    this.animationFrame = 0;
    this.currentModel = null;
    this.currentModelId = null;
    this.loadGeneration = 0;

    this.viewport = document.createElement("div");
    this.viewport.className = "stone-model-viewport";
    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: true,
      preserveDrawingBuffer: true,
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.15;
    this.renderer.setClearColor(0x000000, 0);
    this.viewport.append(this.renderer.domElement);
    this.renderer.domElement.setAttribute("aria-label", "可旋轉的 3D 石頭模型");

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(36, 1, 0.1, 100);
    this.camera.position.set(3.2, 2.2, 3.6);
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.06;
    this.controls.minDistance = 2.4;
    this.controls.maxDistance = 8;
    this.controls.target.set(0, 0, 0);
    this.controls.addEventListener("change", () => this.requestRender());

    this.scene.add(new THREE.HemisphereLight("#ffffff", "#7c887f", 2.1));
    const keyLight = new THREE.DirectionalLight("#fff5df", 3.2);
    keyLight.position.set(-3, 5, 4);
    this.scene.add(keyLight);
    const fillLight = new THREE.DirectionalLight("#d9eaff", 1.25);
    fillLight.position.set(4, 1, -3);
    this.scene.add(fillLight);

    this.textureCanvas = document.createElement("canvas");
    this.textureCanvas.width = 1024;
    this.textureCanvas.height = 1024;
    this.textureContext = this.textureCanvas.getContext("2d");
    if (!this.textureContext) throw new Error("無法建立石頭貼圖畫布。");
    this.drawingCanvas = document.createElement("canvas");
    this.drawingCanvas.width = this.textureCanvas.width;
    this.drawingCanvas.height = this.textureCanvas.height;
    this.drawingContext = this.drawingCanvas.getContext("2d");
    if (!this.drawingContext) throw new Error("無法建立繪圖圖層。");

    this.texture = new THREE.CanvasTexture(this.textureCanvas);
    this.texture.colorSpace = THREE.SRGBColorSpace;
    this.texture.anisotropy = this.renderer.capabilities.getMaxAnisotropy();
    this.stoneMaterial = new THREE.MeshStandardMaterial({
      map: this.texture,
      color: "#ffffff",
      roughness: 0.9,
      metalness: 0,
    });

    this.loader = new GLTFLoader();
    this.raycaster = new THREE.Raycaster();
    this.pointer = new THREE.Vector2();
    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(this.viewport);
    this.renderer.domElement.addEventListener("pointerdown", (event) => this.startStroke(event));
    this.renderer.domElement.addEventListener("pointermove", (event) => this.updateStroke(event));
    this.renderer.domElement.addEventListener("pointerup", (event) => this.finishStroke(event));
    this.renderer.domElement.addEventListener("pointercancel", (event) => this.finishStroke(event, true));

    this.renderer.domElement.addEventListener("webglcontextrestored", () => this.requestRender());
    this.mount(slot);
  }

  mount(slot) {
    slot.append(this.viewport);
    this.resize();
  }

  async loadModel(model, tone, strokes = [], pose = null) {
    const generation = ++this.loadGeneration;
    this.currentModelId = model.id;
    this.strokes = strokes;
    this.pointCount = this.countPoints(strokes);
    this.tone = tone;
    this.drawTexture(tone);

    const gltf = await this.loader.loadAsync(model.url);
    const nextModel = gltf.scene;
    const bounds = new THREE.Box3().setFromObject(nextModel);
    const center = bounds.getCenter(new THREE.Vector3());
    const size = bounds.getSize(new THREE.Vector3());
    const longestSide = Math.max(size.x, size.y, size.z);
    if (!Number.isFinite(longestSide) || longestSide <= 0) {
      this.disposeModel(nextModel, true);
      throw new Error("石頭模型沒有有效的尺寸。");
    }
    if (generation !== this.loadGeneration) {
      this.disposeModel(nextModel, true);
      return;
    }
    nextModel.position.sub(center);
    nextModel.scale.setScalar(2 / longestSide);
    const disposedMaterials = new Set();
    nextModel.traverse((object) => {
      if (object.isMesh) {
        const materials = Array.isArray(object.material) ? object.material : [object.material];
        for (const material of materials) {
          if (disposedMaterials.has(material)) continue;
          disposedMaterials.add(material);
          this.disposeMaterial(material);
        }
        object.material = this.stoneMaterial;
        object.castShadow = true;
        object.receiveShadow = true;
      }
    });

    if (this.currentModel) {
      this.scene.remove(this.currentModel);
      this.currentModel.traverse((object) => object.geometry?.dispose());
    }
    this.currentModel = nextModel;
    this.scene.add(nextModel);
    this.camera.position.set(3.2, 2.2, 3.6);
    this.controls.target.set(0, 0, 0);
    this.controls.update();
    if (pose) this.setPose(pose);
    this.drawTexture(tone);
  }

  setTone(tone) {
    this.tone = tone;
    this.drawTexture();
  }

  setBrush(color, size) {
    this.brushColor = color;
    this.brushSize = size;
  }

  setDrawingTool(tool) {
    this.drawingTool = tool;
  }

  setZoom(zoom) {
    this.zoom = THREE.MathUtils.clamp(zoom, 0.75, 3);
    this.camera.zoom = this.zoom;
    this.camera.updateProjectionMatrix();
    this.requestRender();
    this.onZoomChange(this.zoom);
  }

  setPan(x, y) {
    this.panX = THREE.MathUtils.clamp(x, -0.45, 0.45);
    this.panY = THREE.MathUtils.clamp(y, -0.45, 0.45);
    this.applyPan();
  }

  applyPan() {
    const width = this.viewport.clientWidth;
    const height = this.viewport.clientHeight;
    if (!width || !height) return;
    if (this.panX || this.panY) {
      this.camera.setViewOffset(width, height, -this.panX * width, -this.panY * height, width, height);
    } else if (this.camera.view?.enabled) {
      this.camera.clearViewOffset();
    }
    this.requestRender();
  }

  resetView() {
    this.setPan(0, 0);
    this.setZoom(1);
  }

  setLocked(locked) {
    this.cancelPointerGesture();
    if (!locked) this.setPan(0, 0);
    this.locked = locked;
    this.controls.enabled = !locked;
    this.renderer.domElement.style.cursor = locked ? "crosshair" : "grab";
    this.renderer.domElement.setAttribute(
      "aria-label",
      locked ? "固定正面視角的石頭，可在表面繪製" : "可旋轉的 3D 石頭模型",
    );
  }

  setActive(active) {
    this.active = active;
    if (active) {
      this.resize();
      this.renderer.render(this.scene, this.camera);
      this.requestRender();
    } else if (this.animationFrame) {
      cancelAnimationFrame(this.animationFrame);
      this.animationFrame = 0;
    }
  }

  setStrokes(strokes, tone = this.tone) {
    this.tone = tone;
    this.strokes = strokes;
    this.drawTexture(tone);
  }

  getStrokes() {
    return this.strokes;
  }

  stabilizeStrokeScales() {
    if (
      !this.currentModel ||
      !this.renderer.domElement.clientWidth ||
      !this.renderer.domElement.clientHeight
    ) return false;

    const textureScale = this.getTextureStrokeScale();
    let changed = false;
    for (const stroke of this.strokes) {
      if (Number.isFinite(stroke.textureScale)) continue;
      stroke.textureScale = textureScale;
      changed = true;
    }
    if (changed) this.drawTexture();
    return changed;
  }

  getPose() {
    return {
      camera: this.camera.position.toArray(),
      target: this.controls.target.toArray(),
    };
  }

  setFrontView() {
    this.resetView();
    this.camera.position.set(5, 0, 0);
    this.controls.target.set(0, 0, 0);
    this.controls.update();
  }

  setPose(pose) {
    if (!Array.isArray(pose.camera) || !Array.isArray(pose.target)) return;
    if (![...pose.camera, ...pose.target].every(Number.isFinite)) return;
    this.camera.position.fromArray(pose.camera);
    this.controls.target.fromArray(pose.target);
    this.controls.update();
  }

  capturePreview() {
    if (!this.currentModel) throw new Error("請先載入石頭模型。");
    const oldSize = this.renderer.getSize(new THREE.Vector2());
    const oldPixelRatio = this.renderer.getPixelRatio();
    const oldAspect = this.camera.aspect;
    const oldZoom = this.camera.zoom;
    try {
      this.renderer.setPixelRatio(1);
      this.renderer.setSize(1024, 768, false);
      this.camera.aspect = 1024 / 768;
      this.camera.zoom = 1;
      if (this.camera.view?.enabled) this.camera.clearViewOffset();
      this.camera.updateProjectionMatrix();
      this.renderer.render(this.scene, this.camera);
      return this.renderer.domElement.toDataURL("image/png");
    } finally {
      this.camera.aspect = oldAspect;
      this.camera.zoom = oldZoom;
      this.camera.updateProjectionMatrix();
      this.renderer.setPixelRatio(oldPixelRatio);
      this.renderer.setSize(oldSize.x, oldSize.y, false);
      this.resize();
    }
  }

  resize() {
    const width = this.viewport.clientWidth;
    const height = this.viewport.clientHeight;
    if (!width || !height) return;
    this.renderer.setSize(width, height, false);
    this.camera.aspect = width / height;
    this.applyPan();
    this.camera.updateProjectionMatrix();
    this.requestRender();
  }

  // Renders one frame only when something changed. While rotation damping settles,
  // controls.update() emits "change", which requests the next frame.
  requestRender() {
    if (!this.active || this.animationFrame) return;
    this.animationFrame = requestAnimationFrame(() => {
      this.animationFrame = 0;
      this.controls.update();
      this.renderer.render(this.scene, this.camera);
    });
  }

  getScreenBounds() {
    if (!this.currentModel) return null;
    const canvasBounds = this.renderer.domElement.getBoundingClientRect();
    if (!canvasBounds.width || !canvasBounds.height) return null;

    this.scene.updateMatrixWorld(true);
    this.camera.updateMatrixWorld();
    const vertex = new THREE.Vector3();
    const bounds = { left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity };
    this.currentModel.traverseVisible((object) => {
      if (!object.isMesh || !object.geometry.attributes.position) return;
      const position = object.geometry.attributes.position;
      for (let index = 0; index < position.count; index += 1) {
        object.getVertexPosition(index, vertex).applyMatrix4(object.matrixWorld).project(this.camera);
        const x = canvasBounds.left + (vertex.x + 1) * canvasBounds.width / 2;
        const y = canvasBounds.top + (1 - vertex.y) * canvasBounds.height / 2;
        bounds.left = Math.min(bounds.left, x);
        bounds.right = Math.max(bounds.right, x);
        bounds.top = Math.min(bounds.top, y);
        bounds.bottom = Math.max(bounds.bottom, y);
      }
    });
    return Number.isFinite(bounds.left) ? bounds : null;
  }

  hit(event) {
    if (!this.currentModel) return null;
    const bounds = this.renderer.domElement.getBoundingClientRect();
    this.pointer.x = ((event.clientX - bounds.left) / bounds.width) * 2 - 1;
    this.pointer.y = -((event.clientY - bounds.top) / bounds.height) * 2 + 1;
    this.raycaster.setFromCamera(this.pointer, this.camera);
    return this.raycaster.intersectObject(this.currentModel, true).find((intersection) => intersection.uv) ?? null;
  }

  startStroke(event) {
    if (!this.locked || !this.currentModel || (event.pointerType === "mouse" && event.button !== 0)) return;
    event.preventDefault();
    if (event.pointerType === "touch") {
      this.touchPointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
      this.renderer.domElement.setPointerCapture(event.pointerId);
      if (this.touchPointers.size === 2 && !this.pinchGesture) {
        this.pointerGesture = null;
        if (this.activeStroke) {
          this.activeStroke = null;
          this.pointCount = this.countPoints(this.strokes);
          this.drawTexture();
        }
        const [first, second] = this.touchPointers.values();
        this.pinchGesture = {
          ids: [...this.touchPointers.keys()],
          distance: Math.max(1, Math.hypot(first.x - second.x, first.y - second.y)),
          centerX: (first.x + second.x) / 2,
          centerY: (first.y + second.y) / 2,
          zoom: this.zoom,
          panX: this.panX,
          panY: this.panY,
        };
      }
      if (this.touchPointers.size > 1 || this.pinchGesture) return;
    }
    if (this.pointerGesture || !this.hit(event)) return;
    if (event.pointerType !== "touch") this.renderer.domElement.setPointerCapture(event.pointerId);
    const point = { x: event.clientX, y: event.clientY };
    const gesture = {
      pointerId: event.pointerId,
      down: point,
      mode: "pending",
    };
    this.pointerGesture = gesture;
  }

  updateStroke(event) {
    if (this.touchPointers.has(event.pointerId)) {
      this.touchPointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
      if (this.pinchGesture) {
        const [first, second] = this.pinchGesture.ids.map((id) => this.touchPointers.get(id));
        if (!first || !second) return;
        const distance = Math.hypot(first.x - second.x, first.y - second.y);
        this.setZoom(this.pinchGesture.zoom * distance / this.pinchGesture.distance);
        const width = this.viewport.clientWidth;
        const height = this.viewport.clientHeight;
        if (width && height) {
          this.setPan(
            this.pinchGesture.panX + ((first.x + second.x) / 2 - this.pinchGesture.centerX) / width,
            this.pinchGesture.panY + ((first.y + second.y) / 2 - this.pinchGesture.centerY) / height,
          );
        }
        return;
      }
    }
    const gesture = this.pointerGesture;
    if (!gesture || event.pointerId !== gesture.pointerId) return;

    if (gesture.mode === "pending") {
      if (Math.hypot(event.clientX - gesture.down.x, event.clientY - gesture.down.y) < DRAW_MOVE_THRESHOLD) return;
      gesture.mode = "draw";
      this.beginStroke(gesture.down);
      this.extendStroke(event);
      return;
    }

    this.extendStroke(event);
  }

  beginStroke(point) {
    if (this.pointCount >= MAX_DRAWING_POINTS) {
      this.onPointLimit();
      return;
    }
    const intersection = this.hit({ clientX: point.x, clientY: point.y });
    if (!intersection?.uv) return;
    const uv = { u: intersection.uv.x, v: intersection.uv.y };
    this.activeStroke = {
      color: this.brushColor,
      ...(this.drawingTool === "eraser" ? { eraser: true } : {}),
      width: this.brushSize,
      textureScale: this.getTextureStrokeScale(),
      paths: [[uv]],
    };
    this.pointCount += 1;
    this.drawTexture();
  }

  extendStroke(event) {
    if (!this.activeStroke) return;
    const intersection = this.hit(event);
    if (!intersection?.uv) return;
    const point = { u: intersection.uv.x, v: intersection.uv.y };
    const path = this.activeStroke.paths.at(-1);
    const previous = path.at(-1);
    if (point.u === previous.u && point.v === previous.v) return;
    if (this.pointCount >= MAX_DRAWING_POINTS) {
      this.onPointLimit();
      return;
    }
    if (Math.hypot(point.u - previous.u, point.v - previous.v) > 0.25) {
      this.activeStroke.paths.push([point]);
    } else {
      path.push(point);
    }
    this.pointCount += 1;
    this.drawTexture();
  }

  finishStroke(event, cancelled = false) {
    if (this.touchPointers.has(event.pointerId)) {
      this.touchPointers.delete(event.pointerId);
      if (this.renderer.domElement.hasPointerCapture(event.pointerId)) {
        this.renderer.domElement.releasePointerCapture(event.pointerId);
      }
      if (this.pinchGesture) {
        if (!this.touchPointers.size) this.pinchGesture = null;
        return;
      }
    }
    const gesture = this.pointerGesture;
    if (!gesture || (event?.pointerId !== undefined && event.pointerId !== gesture.pointerId)) return;

    if (gesture.mode === "pending" && !cancelled) {
      const moved = event?.clientX !== undefined && Math.hypot(
        event.clientX - gesture.down.x,
        event.clientY - gesture.down.y,
      ) >= DRAW_MOVE_THRESHOLD;
      if (moved) {
        gesture.mode = "draw";
        this.beginStroke(gesture.down);
        this.extendStroke(event);
      } else {
        this.beginStroke(gesture.down);
      }
    }
    if (gesture.mode === "draw" || (gesture.mode === "pending" && !cancelled)) {
      this.commitStroke();
    }

    const pointerId = gesture.pointerId;
    this.pointerGesture = null;
    if (pointerId !== undefined && this.renderer.domElement.hasPointerCapture(pointerId)) {
      this.renderer.domElement.releasePointerCapture(pointerId);
    }
    this.renderer.domElement.style.cursor = this.locked ? "crosshair" : "grab";
  }

  commitStroke() {
    if (!this.activeStroke) return;
    this.strokes.push(this.activeStroke);
    this.activeStroke = null;
    this.onStrokesChange(this.strokes);
    this.drawTexture();
  }

  cancelPointerGesture() {
    const pointerIds = [...this.touchPointers.keys()];
    this.touchPointers.clear();
    this.pinchGesture = null;
    for (const pointerId of pointerIds) {
      if (this.renderer.domElement.hasPointerCapture(pointerId)) {
        this.renderer.domElement.releasePointerCapture(pointerId);
      }
    }
    const gesture = this.pointerGesture;
    if (!gesture) return;
    this.pointerGesture = null;
    if (this.activeStroke) {
      this.activeStroke = null;
      this.pointCount = this.countPoints(this.strokes);
      this.drawTexture();
    }
    if (this.renderer.domElement.hasPointerCapture(gesture.pointerId)) {
      this.renderer.domElement.releasePointerCapture(gesture.pointerId);
    }
  }

  getTextureStrokeScale() {
    if (!this.currentModel) return 1;
    const bounds = new THREE.Box3().setFromObject(this.currentModel);
    const projected = [
      new THREE.Vector3(bounds.min.x, bounds.min.y, bounds.min.z),
      new THREE.Vector3(bounds.min.x, bounds.min.y, bounds.max.z),
      new THREE.Vector3(bounds.min.x, bounds.max.y, bounds.min.z),
      new THREE.Vector3(bounds.min.x, bounds.max.y, bounds.max.z),
      new THREE.Vector3(bounds.max.x, bounds.min.y, bounds.min.z),
      new THREE.Vector3(bounds.max.x, bounds.min.y, bounds.max.z),
      new THREE.Vector3(bounds.max.x, bounds.max.y, bounds.min.z),
      new THREE.Vector3(bounds.max.x, bounds.max.y, bounds.max.z),
    ].map((point) => point.project(this.camera));
    const projectedWidth = Math.max(...projected.map((point) => point.x))
      - Math.min(...projected.map((point) => point.x));
    const pixelsWide = Math.max(1, projectedWidth * this.renderer.domElement.clientWidth / 2);
    return this.textureCanvas.width / pixelsWide;
  }

  drawTexture(tone = this.tone) {
    this.tone = tone;
    const context = this.drawingContext;
    context.clearRect(0, 0, this.drawingCanvas.width, this.drawingCanvas.height);
    context.lineCap = "round";
    context.lineJoin = "round";
    for (const stroke of [...this.strokes, ...(this.activeStroke ? [this.activeStroke] : [])]) {
      context.globalCompositeOperation = stroke.eraser ? "destination-out" : "source-over";
      for (const path of stroke.paths || []) {
        if (!path.length) continue;
        context.beginPath();
        context.moveTo(path[0].u * this.textureCanvas.width, (1 - path[0].v) * this.textureCanvas.height);
        for (const point of path.slice(1)) {
          context.lineTo(point.u * this.textureCanvas.width, (1 - point.v) * this.textureCanvas.height);
        }
        context.strokeStyle = stroke.color;
        const strokeScale = Number.isFinite(stroke.textureScale)
          ? stroke.textureScale
          : this.getTextureStrokeScale();
        const strokeWidth = THREE.MathUtils.clamp(stroke.width * strokeScale, 2, 256);
        context.lineWidth = strokeWidth;
        context.stroke();
        if (path.length === 1) {
          context.beginPath();
          context.arc(path[0].u * this.textureCanvas.width, (1 - path[0].v) * this.textureCanvas.height, strokeWidth / 2, 0, Math.PI * 2);
          context.fillStyle = stroke.color;
          context.fill();
        }
      }
    }
    context.globalCompositeOperation = "source-over";
    this.textureContext.clearRect(0, 0, this.textureCanvas.width, this.textureCanvas.height);
    this.textureContext.fillStyle = TONES[tone] || TONES.river;
    this.textureContext.fillRect(0, 0, this.textureCanvas.width, this.textureCanvas.height);
    this.textureContext.drawImage(this.drawingCanvas, 0, 0);
    this.texture.needsUpdate = true;
    this.requestRender();
  }

  undo() {
    if (!this.strokes.length) return;
    this.strokes.pop();
    this.pointCount = this.countPoints(this.strokes);
    this.onStrokesChange(this.strokes);
    this.drawTexture();
  }

  clear() {
    this.activeStroke = null;
    this.strokes = [];
    this.pointCount = 0;
    this.onStrokesChange(this.strokes);
    this.drawTexture();
  }

  destroy() {
    this.cancelPointerGesture();
    this.setActive(false);
    this.resizeObserver.disconnect();
    this.controls.dispose();
    if (this.currentModel) this.disposeModel(this.currentModel, false);
    this.stoneMaterial.dispose();
    this.texture.dispose();
    this.renderer.dispose();
  }

  countPoints(strokes) {
    return strokes.reduce(
      (total, stroke) => total + (stroke.paths || []).reduce((sum, path) => sum + path.length, 0),
      0,
    );
  }

  disposeModel(model, disposeMaterials) {
    const disposedMaterials = new Set();
    model.traverse((object) => {
      object.geometry?.dispose();
      if (!disposeMaterials || !object.isMesh) return;
      const materials = Array.isArray(object.material) ? object.material : [object.material];
      for (const material of materials) {
        if (disposedMaterials.has(material)) continue;
        disposedMaterials.add(material);
        this.disposeMaterial(material);
      }
    });
  }

  disposeMaterial(material) {
    if (!material) return;
    for (const value of Object.values(material)) {
      if (value?.isTexture) value.dispose();
    }
    material.dispose();
  }
}
