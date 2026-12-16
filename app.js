import { completeDeposit } from "./deposit.js";
import { createWaterLoop } from "./exhibition/water-surface.js";
import { supabase } from "./supabaseClient.js";
import { isStoneShape } from "./supabase/functions/_shared/stone-shapes.ts";

// Development only: /index.html?test-stones runs the whole flow with a pretend save, so nothing is
// sent to the server. Vite removes this branch, including the samples, from production builds.
const testStones = import.meta.env.DEV && new URLSearchParams(window.location.search).has("test-stones")
  ? import("./tests/fixtures/test-stones.js")
  : null;
const STORAGE_KEY = testStones ? "entrust.test.deposit.v1" : "entrust.deposit.v1";
const SHAPES = ["smooth", "angular", "flat"];
const MATERIALS = ["river", "sand", "slate"];
const COLORS = ["#27383a", "#f5f0e5", "#779b9a", "#a57762", "#a7b59d", "#d2b5a6", "#b9a8b7", "#c9b884"];
const SCENE_IDS = ["home", "next", "select", "draw", "author", "confirm", "well", "complete"];

const scenes = new Map(
  SCENE_IDS.map((id) => [id, document.getElementById(id)])
);
const storageNotice = document.getElementById("storage-notice");
const aboutLink = document.getElementById("about-link");
const brushSizeInput = document.getElementById("brush-size");
const drawingZoomLevel = document.getElementById("drawing-zoom-level");
const drawingToolsToggle = document.getElementById("drawing-tools-toggle");
const artworkForm = document.getElementById("artwork-form");
const artworkTitleInput = document.getElementById("artwork-title");
const artworkPublicTextInput = document.getElementById("artwork-public-text");
const confirmStoneTitle = document.getElementById("confirm-stone-title");
const confirmStoneDescription = document.getElementById("confirm-stone-description");
const well = document.querySelector(".well");
const wellWaterCanvas = document.getElementById("well-water-canvas");
// The pool shows the pattern smaller than the exhibition does, so it sways less.
const wellWater = createWaterLoop(wellWaterCanvas, wellWaterCanvas.parentElement, { amplitude: 6 });
const castButton = document.querySelector('[data-action="cast-stone"]');
const backToConfirmButton = document.querySelector('[data-action="back-to-confirm"]');
const homeStoneSlot = document.getElementById("home-stone-slot");
const homeStoneWrap = document.querySelector("#home .stone-wrap");
const nextStoneSlot = document.getElementById("next-stone-slot");
const nextStoneWrap = document.querySelector(".next-stone-wrap");
const modelOptions = document.getElementById("stone-model-options");
const modelLibraryStatus = document.getElementById("model-library-status");
const selectedModelName = document.getElementById("selected-model-name");
const canvases = [
  document.getElementById("confirm-canvas"),
  document.getElementById("well-canvas"),
  document.getElementById("complete-canvas"),
];
let stoneModels = [];
let modelEditor = null;
let coverEditor = null;
let modelLibraryPromise = null;
let coverModelPromise = null;
let previewImage = null;
let startFlowPending = false;
let drawingTool = "brush";

function freshState() {
  return {
    version: 1,
    started: false,
    confirmed: false,
    finished: false,
    shape: "smooth",
    material: "river",
    modelId: null,
    title: "",
    publicText: "",
    brushColor: COLORS[0],
    brushSize: 8,
    strokes: [],
    artworkStrokes: [],
    modelPosesById: {},
    previewDataUrl: "",
  };
}

function showStorageNotice(message) {
  storageNotice.hidden = false;
  storageNotice.textContent = message;
}

function validateDrawingStrokes(strokes) {
  if (!Array.isArray(strokes) || strokes.length > 500) return false;
  let pointCount = 0;
  for (const stroke of strokes) {
    if (
      !stroke ||
      !COLORS.includes(stroke.color) ||
      (stroke.eraser !== undefined && typeof stroke.eraser !== "boolean") ||
      !Number.isFinite(stroke.width) ||
      stroke.width < 1 ||
      stroke.width > 40 ||
      (stroke.textureScale !== undefined && (
        !Number.isFinite(stroke.textureScale) ||
        stroke.textureScale <= 0 ||
        stroke.textureScale > 256
      )) ||
      !Array.isArray(stroke.paths) ||
      stroke.paths.length > 100
    ) return false;
    for (const path of stroke.paths) {
      if (
        !Array.isArray(path) ||
        path.length > 8000 ||
        !path.every((point) => (
          point &&
          Number.isFinite(point.u) &&
          Number.isFinite(point.v) &&
          point.u >= 0 &&
          point.u <= 1 &&
          point.v >= 0 &&
          point.v <= 1
        ))
      ) return false;
      pointCount += path.length;
    }
  }
  return pointCount <= 3500;
}

function validateState(value) {
  if (
    !value ||
    value.version !== 1 ||
    !SHAPES.includes(value.shape) ||
    !MATERIALS.includes(value.material) ||
    !COLORS.includes(value.brushColor) ||
    !Number.isFinite(value.brushSize) ||
    value.brushSize < 3 ||
    value.brushSize > 22 ||
    (value.title !== undefined && (typeof value.title !== "string" || value.title.length > 80)) ||
    (value.publicText !== undefined && (typeof value.publicText !== "string" || value.publicText.length > 500)) ||
    !Array.isArray(value.strokes) ||
    (value.modelId !== null && value.modelId !== undefined && typeof value.modelId !== "string") ||
    (value.drawingLocked !== undefined && typeof value.drawingLocked !== "boolean") ||
    (value.previewDataUrl !== undefined && (
      typeof value.previewDataUrl !== "string" ||
      value.previewDataUrl.length > 4 * 1024 * 1024 ||
      (value.previewDataUrl && !value.previewDataUrl.startsWith("data:image/png;base64,"))
    )) ||
    (value.artworkStrokes !== undefined && !validateDrawingStrokes(value.artworkStrokes)) ||
    (value.modelStrokesById !== undefined && (
      !value.modelStrokesById ||
      typeof value.modelStrokesById !== "object" ||
      Array.isArray(value.modelStrokesById) ||
      Object.entries(value.modelStrokesById).some(
        ([modelId, strokes]) => !modelId || !validateDrawingStrokes(strokes),
      )
    )) ||
    (value.modelPosesById !== undefined && (
      !value.modelPosesById ||
      typeof value.modelPosesById !== "object" ||
      Array.isArray(value.modelPosesById)
    )) ||
    (value.lockedPosesById !== undefined && (
      !value.lockedPosesById ||
      typeof value.lockedPosesById !== "object" ||
      Array.isArray(value.lockedPosesById)
    ))
  ) {
    return false;
  }

  const legacyStrokesValid = value.strokes.every((stroke) => (
    stroke &&
    COLORS.includes(stroke.color) &&
    Number.isFinite(stroke.width) &&
    stroke.width > 0 &&
    stroke.width <= 0.1 &&
    Array.isArray(stroke.points) &&
    stroke.points.length > 0 &&
    stroke.points.every((point) => (
      Number.isFinite(point.x) &&
      Number.isFinite(point.y) &&
      point.x >= 0 &&
      point.x <= 1 &&
      point.y >= 0 &&
      point.y <= 1
    ))
  ));
  if (!legacyStrokesValid) return false;

  return true;
}

function loadState() {
  let serialized;
  try {
    serialized = sessionStorage.getItem(STORAGE_KEY);
  } catch (error) {
    console.error("Could not read the PONDUS session.", error);
    showStorageNotice("無法讀取本次暫存。瀏覽器可能限制了工作階段儲存空間。");
    return freshState();
  }

  if (!serialized) return freshState();

  try {
    const restored = JSON.parse(serialized);
    if (!validateState(restored)) {
      showStorageNotice("暫存內容格式不符，已開啟新的寄託流程。");
      return freshState();
    }

    const restoredState = { ...freshState(), ...restored };
    restoredState.artworkStrokes = Array.isArray(restored.artworkStrokes)
      ? restored.artworkStrokes
      : restored.modelStrokesById?.[restoredState.modelId] || [];
    delete restoredState.modelStrokesById;
    delete restoredState.drawingLocked;
    delete restoredState.lockedPosesById;
    return restoredState;
  } catch (error) {
    console.error("Could not parse the saved PONDUS session.", error);
    showStorageNotice("暫存內容無法讀取，已開啟新的寄託流程。");
    return freshState();
  }
}

let state = loadState();
artworkTitleInput.value = state.title;
artworkPublicTextInput.value = state.publicText;
let castTimer = null;
let isSubmittingDeposit = false;

function persistState() {
  try {
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    storageNotice.hidden = true;
    storageNotice.textContent = "";
  } catch (error) {
    console.error("Could not save the PONDUS session.", error);
    showStorageNotice("無法暫存進度。請確認瀏覽器允許此分頁使用工作階段儲存空間。");
  }
}

function clearSavedState() {
  try {
    sessionStorage.removeItem(STORAGE_KEY);
    storageNotice.hidden = true;
    storageNotice.textContent = "";
  } catch (error) {
    console.error("Could not clear the PONDUS session.", error);
    showStorageNotice("無法清除本次暫存，請關閉此分頁以結束本次操作。");
  }
}

function updateStoneAppearance() {
  document.querySelectorAll(".drawing-stone").forEach((element) => {
    element.dataset.modelId = state.modelId || "";
  });
  document.querySelectorAll("[data-shape]").forEach((element) => {
    element.dataset.shape = state.shape;
  });
  document.querySelectorAll("[data-material]").forEach((element) => {
    element.dataset.material = state.material;
  });

  document.querySelectorAll("[data-model-choice]").forEach((button) => {
    const selected = button.dataset.modelChoice === state.modelId;
    button.setAttribute("aria-pressed", String(selected));
  });
  document.querySelectorAll("[data-material-choice]").forEach((button) => {
    const selected = button.dataset.materialChoice === state.material;
    button.setAttribute("aria-pressed", String(selected));
  });

  document.querySelectorAll("[data-color]").forEach((button) => {
    const selected = drawingTool === "brush" && button.dataset.color === state.brushColor;
    button.setAttribute("aria-pressed", String(selected));
    button.classList.toggle("is-selected", selected);
  });

  document.querySelectorAll("[data-drawing-tool]").forEach((button) => {
    const selected = button.dataset.drawingTool === drawingTool;
    button.setAttribute("aria-pressed", String(selected));
    button.classList.toggle("is-selected", selected);
  });
  brushSizeInput.value = String(state.brushSize);
  modelEditor?.setBrush(state.brushColor, state.brushSize);
  modelEditor?.setDrawingTool(drawingTool);
  coverEditor?.setTone(state.material);
}

async function ensureCoverStone() {
  if (coverEditor) return;
  if (coverModelPromise) return coverModelPromise;

  coverModelPromise = (async () => {
    try {
      const { StoneModelEditor } = await import("./drawing/stone-model-editor.js");
      const targetSlot = currentSceneFromHash() === "next" ? nextStoneSlot : homeStoneSlot;
      coverEditor = new StoneModelEditor(targetSlot, () => {}, () => {});
      const modelNumber = Math.floor(Math.random() * 10) + 1;
      const modelFile = `/models/stone-${String(modelNumber).padStart(2, "0")}.glb`;
      await coverEditor.loadModel(
        {
          id: `cover-${modelNumber}`,
          model_name: `石頭 ${String(modelNumber).padStart(2, "0")}`,
          url: modelFile,
        },
        state.material,
      );
      coverEditor.setFrontView();
      coverEditor.setLocked(false);
      coverEditor.setActive(["home", "next"].includes(currentSceneFromHash()));
      homeStoneWrap.classList.add("has-3d");
      nextStoneWrap.classList.add("has-3d");
    } catch (error) {
      console.error("Could not load a random home stone model.", error);
      coverEditor?.destroy();
      coverEditor = null;
      showStorageNotice("封面石頭暫時無法載入，原有展示仍會保留。");
    } finally {
      coverModelPromise = null;
    }
  })();
  return coverModelPromise;
}

function redrawCanvas(canvas) {
  if (!canvas) return;
  const bounds = canvas.getBoundingClientRect();
  if (!bounds.width || !bounds.height) return;

  const pixelRatio = Math.min(window.devicePixelRatio || 1, 2);
  const pixelWidth = Math.round(bounds.width * pixelRatio);
  const pixelHeight = Math.round(bounds.height * pixelRatio);
  if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
    canvas.width = pixelWidth;
    canvas.height = pixelHeight;
  }

  const context = canvas.getContext("2d");
  if (!context) {
    showStorageNotice("此瀏覽器無法啟用繪圖畫布，請改用較新的瀏覽器。");
    return;
  }

  context.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
  context.clearRect(0, 0, bounds.width, bounds.height);
  if (!state.previewDataUrl) return;
  if (!previewImage || previewImage.src !== state.previewDataUrl) {
    previewImage = new Image();
    previewImage.onload = redrawAllCanvases;
    previewImage.src = state.previewDataUrl;
    return;
  }
  if (previewImage.complete && previewImage.naturalWidth && previewImage.naturalHeight) {
    const scale = Math.min(
      bounds.width / previewImage.naturalWidth,
      bounds.height / previewImage.naturalHeight,
    );
    const width = previewImage.naturalWidth * scale;
    const height = previewImage.naturalHeight * scale;
    context.drawImage(
      previewImage,
      (bounds.width - width) / 2,
      (bounds.height - height) / 2,
      width,
      height,
    );
  }
}

function redrawAllCanvases() {
  for (const canvas of canvases) redrawCanvas(canvas);
}

function saveCurrentModelPose() {
  if (!modelEditor || modelEditor.locked || !state.modelId) return;
  state.modelPosesById[state.modelId] = modelEditor.getPose();
  persistState();
}

function getSelectionPose(modelId) {
  const pose = state.modelPosesById[modelId];
  if (
    !pose ||
    !Array.isArray(pose.camera) ||
    pose.camera.length !== 3 ||
    !Array.isArray(pose.target) ||
    pose.target.length !== 3 ||
    ![...pose.camera, ...pose.target].every(Number.isFinite)
  ) return null;

  const defaultCamera = [3.2, 2.2, 3.6];
  const isLegacyDefaultPose =
    pose.camera.every((value, index) => Math.abs(value - defaultCamera[index]) < 0.01) &&
    pose.target.every((value) => Math.abs(value) < 0.01);

  return isLegacyDefaultPose ? null : pose;
}

function renderModelOptions() {
  const buttons = stoneModels.map((model) => {
    const button = document.createElement("button");
    button.className = "choice-card model-choice";
    button.type = "button";
    button.dataset.modelChoice = model.id;
    button.setAttribute("aria-pressed", String(model.id === state.modelId));
    button.textContent = model.model_name;
    button.addEventListener("click", () => {
      void selectModel(model.id);
    });
    return button;
  });
  modelOptions.replaceChildren(...buttons);
}

async function loadModelLibrary() {
  modelLibraryStatus.textContent = "正在載入石頭模型……";
  const { data, error } = await supabase
    .from("stone_models")
    .select("id, model_name, shape_key, asset_kind, asset_path")
    .eq("is_active", true)
    .order("sort_order", { ascending: true })
    .order("created_at", { ascending: true });

  if (error) {
    console.error("Could not load the shared stone model library.", error);
    modelLibraryStatus.textContent = "無法載入模型庫，請確認模型庫 migration 已套用後重試。";
    return false;
  }
  if (!data?.length) {
    modelLibraryStatus.textContent = "目前沒有可用的石頭模型。";
    return false;
  }
  if (data.some((model) => !isStoneShape(model.shape_key))) {
    console.error("The stone model library contains an invalid shape.");
    modelLibraryStatus.textContent = "模型分類資料無效，請聯絡創作者。";
    return false;
  }

  stoneModels = data.map((model) => ({
    ...model,
    url: model.asset_kind === "static"
      ? model.asset_path
      : supabase.storage.from("stone-models").getPublicUrl(model.asset_path).data.publicUrl,
  }));
  if (!stoneModels.some((model) => model.id === state.modelId)) {
    state.modelId = stoneModels[0].id;
  }
  state.shape = stoneModels.find((model) => model.id === state.modelId).shape_key;
  if (state.strokes.length) {
    if (!state.artworkStrokes.length) {
      state.artworkStrokes = state.strokes.map((stroke) => ({
        color: stroke.color,
        width: Math.min(40, Math.max(1, stroke.width * 1024)),
        paths: [stroke.points.map((point) => ({ u: point.x, v: 1 - point.y }))],
      }));
    }
    state.strokes = [];
  }
  renderModelOptions();
  selectedModelName.textContent = stoneModels.find((model) => model.id === state.modelId)?.model_name || "";
  modelLibraryStatus.textContent = "";
  const { StoneModelEditor } = await import("./drawing/stone-model-editor.js");
  modelEditor = new StoneModelEditor(
    document.getElementById("stone-model-select-slot"),
    (strokes) => {
      state.artworkStrokes = strokes;
      state.previewDataUrl = "";
      state.confirmed = false;
      state.finished = false;
      previewImage = null;
      persistState();
      redrawAllCanvases();
    },
    () => {
      showStorageNotice("這顆石頭的筆觸已達暫存上限，請先復原或清除部分圖案。");
    },
  );
  modelEditor.onZoomChange = (zoom) => {
    drawingZoomLevel.textContent = `${Math.round(zoom * 100)}%`;
  };
  try {
    await loadSelectedModel();
  } catch (loadError) {
    console.error("Could not load the selected stone model.", loadError);
    modelLibraryStatus.textContent = "石頭模型載入失敗，請重新選擇或稍後重試。";
  }
  persistState();
  return true;
}

async function ensureModelLibrary() {
  if (stoneModels.length && modelEditor) return true;
  if (!modelLibraryPromise) {
    modelLibraryPromise = loadModelLibrary()
      .catch((error) => {
        console.error("Stone model library initialization failed.", error);
        modelLibraryStatus.textContent = "模型庫連線失敗，請檢查網路後重試。";
        return false;
      })
      .finally(() => {
        modelLibraryPromise = null;
      });
  }
  return modelLibraryPromise;
}

async function loadSelectedModel() {
  const model = stoneModels.find((item) => item.id === state.modelId);
  if (!model || !modelEditor) return;

  const savedStrokes = state.artworkStrokes;
  const drawing = currentSceneFromHash() === "draw";
  const selectionPose = drawing ? null : getSelectionPose(model.id);
  renderModelOptions();
  selectedModelName.textContent = model.model_name;
  modelLibraryStatus.textContent = "正在載入 3D 石頭……";
  await modelEditor.loadModel(
    model,
    state.material,
    savedStrokes,
    selectionPose,
  );
  modelEditor.mount(
    currentSceneFromHash() === "draw"
      ? document.getElementById("stone-model-draw-slot")
      : document.getElementById("stone-model-select-slot"),
  );
  modelEditor.setActive(["select", "draw"].includes(currentSceneFromHash()));
  modelEditor.setBrush(state.brushColor, state.brushSize);
  if (drawing || !selectionPose) modelEditor.setFrontView();
  modelEditor.setLocked(drawing);
  if (drawing && modelEditor.stabilizeStrokeScales()) persistState();
  modelLibraryStatus.textContent = "";
  updateStoneAppearance();
}

async function selectModel(modelId) {
  if (modelId === state.modelId) return;
  const model = stoneModels.find((item) => item.id === modelId);
  if (!model) {
    modelLibraryStatus.textContent = "找不到選擇的石頭模型，請重新整理後再試。";
    return;
  }
  if (
    state.artworkStrokes.length &&
    !window.confirm("更換石頭模型會開始新的作品並清除目前圖案，要繼續嗎？")
  ) return;
  saveCurrentModelPose();
  state.modelId = modelId;
  state.shape = model.shape_key;
  state.artworkStrokes = [];
  state.strokes = [];
  state.confirmed = false;
  state.finished = false;
  state.previewDataUrl = "";
  previewImage = null;
  persistState();
  try {
    await loadSelectedModel();
  } catch (error) {
    console.error("Could not switch the selected stone model.", error);
    modelLibraryStatus.textContent = "模型切換失敗，請稍後再試。";
  }
}

function canOpenScene(id) {
  if (["home", "next", "select"].includes(id)) return true;
  if (["draw", "author"].includes(id)) return state.started;
  if (id === "confirm") return state.started;
  if (id === "well") return state.started && state.confirmed;
  if (id === "complete") return state.started && state.confirmed && state.finished;
  return false;
}

function setupShowcaseDrag(sceneId, wrap, slot) {
  const target = wrap.querySelector(".showcase-stone-drag-target");
  let drag = null;
  let returnTimer = null;

  function reset(immediate = false) {
    clearTimeout(returnTimer);
    returnTimer = null;
    const pointerId = drag?.pointerId;
    drag = null;
    if (pointerId !== undefined && target.hasPointerCapture(pointerId)) {
      target.releasePointerCapture(pointerId);
    }
    wrap.classList.remove("is-dragging");
    if (immediate) {
      wrap.classList.remove("is-returning");
    } else {
      wrap.classList.add("is-returning");
      returnTimer = setTimeout(() => {
        wrap.classList.remove("is-returning");
        returnTimer = null;
      }, 650);
    }
    wrap.style.removeProperty("--stone-x");
    wrap.style.removeProperty("--stone-y");
  }

  target.addEventListener("pointerdown", (event) => {
    if (
      currentSceneFromHash() !== sceneId ||
      drag ||
      !event.isPrimary ||
      (event.pointerType === "mouse" && event.button !== 0) ||
      (wrap.classList.contains("has-3d") && !coverEditor?.hit(event))
    ) return;

    const movingStone = wrap.classList.contains("has-3d")
      ? slot
      : wrap.querySelector(".stone");
    const position = new DOMMatrixReadOnly(getComputedStyle(movingStone).transform);
    clearTimeout(returnTimer);
    returnTimer = null;
    wrap.style.setProperty("--stone-x", `${position.m41}px`);
    wrap.style.setProperty("--stone-y", `${position.m42}px`);
    wrap.classList.remove("is-returning");
    wrap.classList.add("is-dragging");
    const bounds = wrap.classList.contains("has-3d")
      ? coverEditor?.getScreenBounds()
      : movingStone.getBoundingClientRect();
    if (!bounds) {
      console.error("Could not determine the showcase stone bounds.");
      showStorageNotice("封面石頭暫時無法拖曳，請重新整理後再試。");
      reset(true);
      return;
    }
    drag = {
      pointerId: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      offsetX: position.m41,
      offsetY: position.m42,
      bounds,
    };
    target.setPointerCapture(event.pointerId);
  });

  target.addEventListener("pointermove", (event) => {
    if (!drag || event.pointerId !== drag.pointerId) return;
    const x = drag.offsetX + event.clientX - drag.x;
    const y = drag.offsetY + event.clientY - drag.y;
    const viewport = window.visualViewport;
    const left = viewport?.offsetLeft ?? 0;
    const top = viewport?.offsetTop ?? 0;
    const right = left + (viewport?.width ?? window.innerWidth);
    const bottom = top + (viewport?.height ?? window.innerHeight);
    const minX = drag.offsetX + left + 1 - drag.bounds.left;
    const maxX = drag.offsetX + right - 1 - drag.bounds.right;
    const minY = drag.offsetY + top + 1 - drag.bounds.top;
    const maxY = drag.offsetY + bottom - 1 - drag.bounds.bottom;
    const clampedX = minX > maxX ? (minX + maxX) / 2 : Math.max(minX, Math.min(maxX, x));
    const clampedY = minY > maxY ? (minY + maxY) / 2 : Math.max(minY, Math.min(maxY, y));
    wrap.style.setProperty("--stone-x", `${clampedX}px`);
    wrap.style.setProperty("--stone-y", `${clampedY}px`);
  });

  function finish(event) {
    if (drag && event.pointerId === drag.pointerId) reset();
  }

  target.addEventListener("pointerup", finish);
  target.addEventListener("pointercancel", finish);
  target.addEventListener("lostpointercapture", finish);
  return reset;
}

const resetHomeStoneDrag = setupShowcaseDrag("home", homeStoneWrap, homeStoneSlot);
const resetNextStoneDrag = setupShowcaseDrag("next", nextStoneWrap, nextStoneSlot);

function renderScene(id, { replace = false, focus = true } = {}) {
  if (!scenes.has(id)) {
    showStorageNotice("找不到這個畫面，已返回首頁。");
    id = "home";
    replace = true;
  }
  if (!canOpenScene(id)) {
    showStorageNotice("請依序完成前一個步驟，再進入這個畫面。");
    id = state.started ? "select" : "home";
    replace = true;
  }
  if (id !== "draw") setDrawingToolsExpanded(false);
  if (id !== "home") resetHomeStoneDrag(true);
  if (id !== "next") resetNextStoneDrag(true);

  for (const [sceneId, scene] of scenes) {
    const active = sceneId === id;
    scene.classList.toggle("is-active", active);
    scene.setAttribute("aria-hidden", String(!active));
  }

  if (modelEditor && (id === "select" || id === "draw")) {
    modelEditor.mount(document.getElementById(
      id === "draw" ? "stone-model-draw-slot" : "stone-model-select-slot",
    ));
    if (id === "draw") {
      modelEditor.setFrontView();
    } else {
      modelEditor.setZoom(1);
      const selectionPose = getSelectionPose(state.modelId);
      if (selectionPose) modelEditor.setPose(selectionPose);
      else modelEditor.setFrontView();
    }
    modelEditor.setLocked(id === "draw");
  }
  modelEditor?.setActive(id === "select" || id === "draw");
  if (id === "well") wellWater.start();
  else wellWater.stop();
  if (coverEditor && (id === "home" || id === "next")) {
    const targetSlot = id === "next" ? nextStoneSlot : homeStoneSlot;
    if (coverEditor.viewport.parentElement !== targetSlot) coverEditor.mount(targetSlot);
  }
  coverEditor?.setActive(id === "home" || id === "next");
  if (id === "home" || id === "next") void ensureCoverStone();

  aboutLink.hash = id;

  if (id === "confirm") {
    confirmStoneTitle.textContent = state.title.trim() || "將自動編號";
    confirmStoneDescription.textContent = state.publicText || "（沒有填寫想寄託的話）";
  }

  const title = scenes.get(id).querySelector("h1, h2");
  if (title && focus) title.focus({ preventScroll: true });

  const pageTitles = {
    home: "pondus",
    next: "慢一點也沒關係｜pondus",
    select: "選擇石頭｜pondus",
    draw: "描繪石頭｜pondus",
    author: "作品資訊｜pondus",
    confirm: "確認寄託｜pondus",
    well: "投入湖中｜pondus",
    complete: "寄託完成｜pondus",
  };
  document.title = pageTitles[id];

  if (replace) history.replaceState({ scene: id }, "", `#${id}`);
  if (id === "draw" || id === "confirm" || id === "well" || id === "complete") {
    requestAnimationFrame(redrawAllCanvases);
  }
  if (id === "draw") {
    requestAnimationFrame(() => {
      if (currentSceneFromHash() !== "draw" || !modelEditor) return;
      modelEditor.resize();
      if (modelEditor.stabilizeStrokeScales()) persistState();
    });
  }
}

function navigate(id) {
  if (!canOpenScene(id)) {
    renderScene(id);
    return;
  }
  if (currentSceneFromHash() === "select") saveCurrentModelPose();
  history.pushState({ scene: id }, "", `#${id}`);
  renderScene(id);
}

function currentSceneFromHash() {
  return window.location.hash.slice(1) || "home";
}

function resetFlow() {
  clearTimeout(castTimer);
  castTimer = null;
  state = freshState();
  clearSavedState();
  castButton.disabled = false;
  backToConfirmButton.disabled = false;
  updateStoneAppearance();
  artworkForm.reset();
  confirmStoneTitle.textContent = "";
  confirmStoneDescription.textContent = "";
  previewImage = null;
  if (stoneModels.length) {
    state.modelId = stoneModels[0].id;
    state.shape = stoneModels[0].shape_key;
    void loadSelectedModel().catch((error) => {
      console.error("Could not reset the stone model.", error);
      showStorageNotice("石頭模型重設失敗，請重新整理頁面後再試。");
    });
  }
}

async function startDepositFlow() {
  if (startFlowPending) return;
  startFlowPending = true;
  showStorageNotice("正在載入共用石頭模型……");
  try {
    if (!await ensureModelLibrary()) {
      showStorageNotice("模型庫目前無法使用，請稍後再試。");
      return;
    }
    state.started = true;
    state.confirmed = false;
    state.finished = false;
    persistState();
    updateStoneAppearance();
    navigate("select");
  } finally {
    startFlowPending = false;
  }
}

function setDrawingToolsExpanded(expanded) {
  drawingToolsToggle.setAttribute("aria-expanded", String(expanded));
  drawingToolsToggle.setAttribute("aria-label", expanded ? "收合繪畫工具" : "展開繪畫工具");
  drawingToolsToggle.querySelector(".drawing-tools-toggle__label").textContent = expanded ? "收合工具" : "繪畫工具";
}

drawingToolsToggle.addEventListener("click", () => {
  setDrawingToolsExpanded(drawingToolsToggle.getAttribute("aria-expanded") !== "true");
});

document.addEventListener("click", (event) => {
  const materialButton = event.target.closest("[data-material-choice]");
  if (materialButton) {
    state.material = materialButton.dataset.materialChoice;
    state.confirmed = false;
    state.finished = false;
    state.previewDataUrl = "";
    previewImage = null;
    modelEditor?.setTone(state.material);
    updateStoneAppearance();
    persistState();
    redrawAllCanvases();
    return;
  }

  const colorButton = event.target.closest("[data-color]");
  if (colorButton) {
    state.brushColor = colorButton.dataset.color;
    drawingTool = "brush";
    updateStoneAppearance();
    persistState();
    return;
  }

  const toolButton = event.target.closest("[data-drawing-tool]");
  if (toolButton) {
    drawingTool = toolButton.dataset.drawingTool;
    updateStoneAppearance();
    return;
  }

  const actionButton = event.target.closest("[data-action]");
  if (!actionButton) return;

  switch (actionButton.dataset.action) {
    case "begin":
      navigate("next");
      break;
    case "back":
      navigate("home");
      break;
    case "start-deposit":
      void startDepositFlow();
      break;
    case "back-to-intro":
      navigate("next");
      break;
    case "go-to-drawing":
      if (!modelEditor?.currentModel) {
        showStorageNotice("石頭模型尚未載入，請稍後再試。");
        break;
      }
      state.started = true;
      state.confirmed = false;
      state.finished = false;
      persistState();
      navigate("draw");
      break;
    case "go-to-author":
      if (!modelEditor?.currentModel) {
        showStorageNotice("石頭模型尚未載入，請稍後再試。");
        break;
      }
      try {
        state.previewDataUrl = modelEditor.capturePreview();
        previewImage = null;
        persistState();
        redrawAllCanvases();
      } catch (error) {
        console.error("Could not capture the completed stone preview.", error);
        showStorageNotice("無法產生石頭預覽，請確認瀏覽器支援 WebGL 後再試。");
        break;
      }
      navigate("author");
      break;
    case "back-to-selection":
      navigate("select");
      break;
    case "back-to-drawing":
      navigate("draw");
      break;
    case "undo-stroke":
      modelEditor?.undo();
      break;
    case "zoom-in":
      if (modelEditor) modelEditor.setZoom(modelEditor.zoom + 0.25);
      break;
    case "zoom-out":
      if (modelEditor) modelEditor.setZoom(modelEditor.zoom - 0.25);
      break;
    case "zoom-reset":
      modelEditor?.resetView();
      break;
    case "clear-drawing":
      if (!modelEditor?.getStrokes().length || !window.confirm("確定清除所有圖案嗎？此操作無法復原。")) break;
      modelEditor?.clear();
      state.previewDataUrl = "";
      previewImage = null;
      persistState();
      redrawAllCanvases();
      break;
    case "back-to-author":
      navigate("author");
      break;
    case "confirm-stone":
      state.confirmed = true;
      state.finished = false;
      persistState();
      navigate("well");
      break;
    case "back-to-confirm":
      if (!isSubmittingDeposit) navigate("confirm");
      break;
    case "cast-stone":
      if (castTimer || isSubmittingDeposit || state.finished) return;
      isSubmittingDeposit = true;
      well.classList.add("is-casting");
      castButton.disabled = true;
      backToConfirmButton.disabled = true;
      showStorageNotice("石頭落入水中，正在保存寄託……");
      castTimer = window.setTimeout(async () => {
        castTimer = null;
        try {
          const saveDeposit = testStones ? (await testStones).completeTestDeposit : completeDeposit;
          const stone = await saveDeposit({
            shape: state.shape,
            material: state.material,
            modelId: state.modelId,
            previewDataUrl: state.previewDataUrl,
            drawingData: {
              version: 2,
              strokes: state.artworkStrokes,
              view: modelEditor.getPose(),
            },
            title: state.title,
            publicText: state.publicText,
          });
          state.finished = true;
          state.stoneId = stone.id;
          state.title = stone.title;
          persistState();
          document.querySelector(".local-note").textContent =
            "石頭已保存至 pondus 雲端，並公開於收藏館。";
          navigate("complete");
        } catch (error) {
          console.error("Could not complete the cloud deposit.", error);
          well.classList.remove("is-casting");
          castButton.disabled = false;
          const anonymousSignInDisabled =
            error instanceof Error && error.message === "Anonymous sign-ins are disabled";
          showStorageNotice(anonymousSignInDisabled
            ? "此 Supabase 專案尚未啟用匿名登入。請到 Dashboard 的 Authentication 設定啟用 Anonymous sign-ins，再重新提交。你的選擇與繪圖仍保留在此分頁。"
            : "寄託尚未確認成功，請檢查網路後再試。你的選擇與繪圖仍保留在此分頁。");
        } finally {
          isSubmittingDeposit = false;
          well.classList.remove("is-casting");
          backToConfirmButton.disabled = false;
        }
      }, window.matchMedia("(prefers-reduced-motion: reduce)").matches ? 120 : 3900);
      break;
    case "restart":
      resetFlow();
      void startDepositFlow();
      break;
    case "return-home":
      resetFlow();
      navigate("home");
      break;
    default:
      break;
  }
});

artworkTitleInput.addEventListener("input", () => {
  state.title = artworkTitleInput.value;
  artworkTitleInput.setCustomValidity("");
  persistState();
});

artworkPublicTextInput.addEventListener("input", () => {
  state.publicText = artworkPublicTextInput.value;
  persistState();
});

artworkForm.addEventListener("submit", (event) => {
  event.preventDefault();
  const title = artworkTitleInput.value.trim();
  if (!artworkForm.reportValidity()) {
    return;
  }

  state.title = title;
  state.publicText = artworkPublicTextInput.value.trim();
  state.confirmed = false;
  state.finished = false;
  artworkTitleInput.value = state.title;
  artworkPublicTextInput.value = state.publicText;
  persistState();
  navigate("confirm");
});

brushSizeInput.addEventListener("input", () => {
  state.brushSize = Number(brushSizeInput.value);
  modelEditor?.setBrush(state.brushColor, state.brushSize);
  persistState();
});

window.addEventListener("popstate", () => {
  saveCurrentModelPose();
  renderScene(currentSceneFromHash(), { focus: false });
});
window.addEventListener("hashchange", () => {
  saveCurrentModelPose();
  renderScene(currentSceneFromHash(), { focus: false });
});

updateStoneAppearance();
if (!window.location.hash) history.replaceState({ scene: "home" }, "", "#home");
renderScene(currentSceneFromHash(), { replace: true, focus: false });
if (state.started && currentSceneFromHash() !== "home" && currentSceneFromHash() !== "next") {
  void ensureModelLibrary();
}
