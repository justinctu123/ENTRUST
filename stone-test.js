import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";

const MODEL_OPTIONS = {
  low: {
    label: "低面數 · 620 triangles",
    url: new URL("./test-models/stone-low.glb", import.meta.url).href,
  },
  medium: {
    label: "中面數 · 2,600 triangles",
    url: new URL("./test-models/stone-medium.glb", import.meta.url).href,
  },
  high: {
    label: "高面數 · 6,476 triangles",
    url: new URL("./test-models/stone-high.glb", import.meta.url).href,
  },
};

const stage = document.getElementById("model-stage");
const loadingStatus = document.getElementById("loading-status");
const modelCaption = document.getElementById("model-caption");
const status = document.getElementById("test-status");
const drawToggle = document.getElementById("draw-toggle");
const brushSize = document.getElementById("brush-size");
const stageCaption = stage.querySelector(".lab-stage-caption");

const renderer = new THREE.WebGLRenderer({
  antialias: true,
  alpha: false,
  preserveDrawingBuffer: true,
});
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.15;
stage.insertBefore(renderer.domElement, stageCaption);

const scene = new THREE.Scene();
scene.background = new THREE.Color("#dcebed");

const camera = new THREE.PerspectiveCamera(36, 1, 0.1, 100);
camera.position.set(3.2, 2.2, 3.6);

const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.dampingFactor = 0.06;
controls.minDistance = 2.7;
controls.maxDistance = 8;
controls.target.set(0, 0, 0);

let renderFrame = 0;
// Renders one frame only when something changed; damping keeps requesting frames until it settles.
function requestRender() {
  if (renderFrame) return;
  renderFrame = requestAnimationFrame(() => {
    renderFrame = 0;
    controls.update();
    renderer.render(scene, camera);
  });
}
controls.addEventListener("change", requestRender);
renderer.domElement.addEventListener("webglcontextrestored", requestRender);

scene.add(new THREE.HemisphereLight("#ffffff", "#7c887f", 2.1));

const keyLight = new THREE.DirectionalLight("#fff5df", 3.2);
keyLight.position.set(-3, 5, 4);
scene.add(keyLight);

const fillLight = new THREE.DirectionalLight("#d9eaff", 1.25);
fillLight.position.set(4, 1, -3);
scene.add(fillLight);

const shadow = new THREE.Mesh(
  new THREE.CircleGeometry(0.82, 64),
  new THREE.MeshBasicMaterial({ color: "#627b7a", transparent: true, opacity: 0.14 }),
);
shadow.rotation.x = -Math.PI / 2;
shadow.position.y = -0.91;
scene.add(shadow);

const textureCanvas = document.createElement("canvas");
textureCanvas.width = 1024;
textureCanvas.height = 1024;
const textureContext = textureCanvas.getContext("2d");
if (!textureContext) throw new Error("無法建立石頭貼圖畫布。");

const stoneTexture = new THREE.CanvasTexture(textureCanvas);
stoneTexture.colorSpace = THREE.SRGBColorSpace;
stoneTexture.anisotropy = renderer.capabilities.getMaxAnisotropy();

const stoneMaterial = new THREE.MeshStandardMaterial({
  map: stoneTexture,
  color: "#ffffff",
  roughness: 0.9,
  metalness: 0,
});

const loader = new GLTFLoader();
const raycaster = new THREE.Raycaster();
const pointer = new THREE.Vector2();
const modelCache = new Map();
const strokes = [];
let currentModel = null;
let currentMaterialColor = "#a79f8b";
let currentBrushColor = "#293432";
let isDrawing = false;
let lastStrokePoint = null;
let loading = false;

function drawTexture() {
  textureContext.clearRect(0, 0, textureCanvas.width, textureCanvas.height);
  textureContext.fillStyle = currentMaterialColor;
  textureContext.fillRect(0, 0, textureCanvas.width, textureCanvas.height);
  textureContext.lineCap = "round";
  textureContext.lineJoin = "round";

  for (const stroke of strokes) {
    textureContext.beginPath();
    textureContext.moveTo(stroke.from.x, stroke.from.y);
    textureContext.lineTo(stroke.to.x, stroke.to.y);
    textureContext.strokeStyle = stroke.color;
    textureContext.lineWidth = stroke.width;
    textureContext.stroke();
  }

  stoneTexture.needsUpdate = true;
  requestRender();
}

async function loadModel(key) {
  if (loading || !MODEL_OPTIONS[key]) return;
  loading = true;
  loadingStatus.hidden = false;
  loadingStatus.textContent = "正在載入石頭模型……";
  status.textContent = "載入中，請稍候。";

  try {
    let model = modelCache.get(key);
    if (!model) {
      const gltf = await loader.loadAsync(MODEL_OPTIONS[key].url);
      model = gltf.scene;
      const bounds = new THREE.Box3().setFromObject(model);
      const center = bounds.getCenter(new THREE.Vector3());
      const size = bounds.getSize(new THREE.Vector3());
      const longestSide = Math.max(size.x, size.y, size.z);
      model.position.sub(center);
      model.scale.setScalar(2 / longestSide);
      model.traverse((object) => {
        if (object.isMesh) {
          object.material = stoneMaterial;
          object.castShadow = true;
          object.receiveShadow = true;
        }
      });
      modelCache.set(key, model);
    }

    if (currentModel) {
      scene.remove(currentModel);
    }
    currentModel = model;
    scene.add(currentModel);
    requestRender();
    modelCaption.textContent = MODEL_OPTIONS[key].label;
    document.querySelectorAll("[data-model]").forEach((button) => {
      button.setAttribute("aria-pressed", String(button.dataset.model === key));
    });
    loadingStatus.hidden = true;
    status.textContent = "模型已載入。可拖曳旋轉，或切換繪圖模式測試 UV 貼圖。";
  } catch (error) {
    console.error("Could not load the 3D stone test model.", error);
    loadingStatus.textContent = "模型載入失敗，請確認本機預覽伺服器可讀取測試模型。";
    status.textContent = "載入失敗；請查看瀏覽器主控台取得詳細錯誤。";
  } finally {
    loading = false;
  }
}

function resizeRenderer() {
  const width = Math.max(1, stage.clientWidth);
  const height = Math.max(1, stage.clientHeight);
  renderer.setSize(width, height, false);
  camera.aspect = width / height;
  camera.updateProjectionMatrix();
  requestRender();
}

const resizeObserver = new ResizeObserver(resizeRenderer);
resizeObserver.observe(stage);
resizeRenderer();

function getIntersection(event) {
  if (!currentModel) return null;
  const bounds = renderer.domElement.getBoundingClientRect();
  pointer.x = ((event.clientX - bounds.left) / bounds.width) * 2 - 1;
  pointer.y = -((event.clientY - bounds.top) / bounds.height) * 2 + 1;
  raycaster.setFromCamera(pointer, camera);
  return raycaster.intersectObject(currentModel, true).find((hit) => hit.uv) ?? null;
}

function getTexturePoint(uv) {
  return {
    x: uv.x * textureCanvas.width,
    y: (1 - uv.y) * textureCanvas.height,
  };
}

renderer.domElement.addEventListener("pointerdown", (event) => {
  if (!isDrawing || !currentModel) return;
  const hit = getIntersection(event);
  if (!hit?.uv) return;
  renderer.domElement.setPointerCapture(event.pointerId);
  lastStrokePoint = getTexturePoint(hit.uv);
});

renderer.domElement.addEventListener("pointermove", (event) => {
  if (!isDrawing || !lastStrokePoint) return;
  const hit = getIntersection(event);
  if (!hit?.uv) return;
  const point = getTexturePoint(hit.uv);
  const distance = Math.hypot(point.x - lastStrokePoint.x, point.y - lastStrokePoint.y);
  if (distance > textureCanvas.width * 0.25) {
    lastStrokePoint = point;
    return;
  }

  strokes.push({
    from: lastStrokePoint,
    to: point,
    color: currentBrushColor,
    width: Number(brushSize.value),
  });
  lastStrokePoint = point;
  drawTexture();
});

function finishDrawing(event) {
  lastStrokePoint = null;
  if (event?.pointerId !== undefined && renderer.domElement.hasPointerCapture(event.pointerId)) {
    renderer.domElement.releasePointerCapture(event.pointerId);
  }
}

renderer.domElement.addEventListener("pointerup", finishDrawing);
renderer.domElement.addEventListener("pointercancel", finishDrawing);

drawToggle.addEventListener("click", () => {
  isDrawing = !isDrawing;
  drawToggle.setAttribute("aria-pressed", String(isDrawing));
  drawToggle.textContent = isDrawing ? "結束繪圖" : "開始繪圖";
  controls.enabled = !isDrawing;
  renderer.domElement.style.cursor = isDrawing ? "crosshair" : "grab";
  status.textContent = isDrawing
    ? "繪圖模式已開啟；在石頭表面拖曳留下筆觸。"
    : "旋轉模式已開啟；拖曳模型可查看不同角度。";
});

document.getElementById("clear-drawing").addEventListener("click", () => {
  strokes.length = 0;
  drawTexture();
  status.textContent = "已清除模型上的測試筆觸。";
});

document.querySelectorAll("[data-model]").forEach((button) => {
  button.addEventListener("click", () => loadModel(button.dataset.model));
});

document.querySelectorAll("[data-color]").forEach((button) => {
  button.addEventListener("click", () => {
    currentMaterialColor = button.dataset.color;
    document.querySelectorAll("[data-color]").forEach((option) => {
      option.classList.toggle("is-selected", option === button);
      option.setAttribute("aria-pressed", String(option === button));
    });
    drawTexture();
  });
});

document.querySelectorAll("[data-brush]").forEach((button) => {
  button.style.setProperty("--brush-color", button.dataset.brush);
  button.addEventListener("click", () => {
    currentBrushColor = button.dataset.brush;
    document.querySelectorAll("[data-brush]").forEach((option) => {
      option.classList.toggle("is-selected", option === button);
      option.setAttribute("aria-pressed", String(option === button));
    });
  });
});

document.getElementById("save-preview").addEventListener("click", () => {
  renderer.render(scene, camera);
  renderer.domElement.toBlob((blob) => {
    if (!blob) {
      status.textContent = "無法匯出 PNG 預覽。";
      return;
    }
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `pondus-${document.querySelector('[data-model][aria-pressed="true"]').dataset.model}-preview.png`;
    link.click();
    URL.revokeObjectURL(url);
    status.textContent = "已下載目前視角的 PNG 預覽。";
  }, "image/png");
});

drawTexture();
loadModel("low");
