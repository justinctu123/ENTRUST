import { completeDeposit } from "./deposit.js";
import { supabase } from "./supabaseClient.js";

const STORAGE_KEY = "entrust.deposit.v1";
const SHAPES = ["smooth", "angular", "flat"];
const MATERIALS = ["river", "sand", "slate"];
const COLORS = ["#27383a", "#f5f0e5", "#779b9a", "#a57762"];
const SCENE_IDS = ["home", "next", "select", "draw", "author", "confirm", "well", "complete"];

const scenes = new Map(
  SCENE_IDS.map((id) => [id, document.getElementById(id)])
);
const storageNotice = document.getElementById("storage-notice");
const aboutLink = document.getElementById("about-link");
const brushSizeInput = document.getElementById("brush-size");
const artworkForm = document.getElementById("artwork-form");
const artworkTitleInput = document.getElementById("artwork-title");
const artworkPublicTextInput = document.getElementById("artwork-public-text");
const confirmStoneTitle = document.getElementById("confirm-stone-title");
const confirmStoneDescription = document.getElementById("confirm-stone-description");
const well = document.querySelector(".well");
const castButton = document.querySelector('[data-action="cast-stone"]');
const modelOptions = document.getElementById("stone-model-options");
const modelLibraryStatus = document.getElementById("model-library-status");
const selectedModelName = document.getElementById("selected-model-name");
const drawingViewStatus = document.getElementById("drawing-view-status");
const drawingLockButton = document.querySelector('[data-action="toggle-drawing-lock"]');
const canvases = [
  document.getElementById("confirm-canvas"),
  document.getElementById("well-canvas"),
  document.getElementById("complete-canvas"),
];
let stoneModels = [];
let modelEditor = null;
let modelLibraryPromise = null;
let previewImage = null;
let startFlowPending = false;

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
    modelStrokesById: {},
    modelPosesById: {},
    lockedPosesById: {},
    drawingLocked: false,
    previewDataUrl: "",
  };
}

function showStorageNotice(message) {
  storageNotice.hidden = false;
  storageNotice.textContent = message;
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
    (value.modelStrokesById !== undefined && (
      !value.modelStrokesById ||
      typeof value.modelStrokesById !== "object" ||
      Array.isArray(value.modelStrokesById)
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

  for (const [modelId, strokes] of Object.entries(value.modelStrokesById || {})) {
    if (!modelId || !Array.isArray(strokes) || strokes.length > 500) return false;
    let pointCount = 0;
    for (const stroke of strokes) {
      if (
        !stroke ||
        !COLORS.includes(stroke.color) ||
        !Number.isFinite(stroke.width) ||
        stroke.width < 1 ||
        stroke.width > 40 ||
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
    if (pointCount > 3500) return false;
  }
  return true;
}

function loadState() {
  let serialized;
  try {
    serialized = sessionStorage.getItem(STORAGE_KEY);
  } catch (error) {
    console.error("Could not read the Entrust session.", error);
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

    return { ...freshState(), ...restored };
  } catch (error) {
    console.error("Could not parse the saved Entrust session.", error);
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
    console.error("Could not save the Entrust session.", error);
    showStorageNotice("無法暫存進度。請確認瀏覽器允許此分頁使用工作階段儲存空間。");
  }
}

function clearSavedState() {
  try {
    sessionStorage.removeItem(STORAGE_KEY);
    storageNotice.hidden = true;
    storageNotice.textContent = "";
  } catch (error) {
    console.error("Could not clear the Entrust session.", error);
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
    const selected = button.dataset.color === state.brushColor;
    button.setAttribute("aria-pressed", String(selected));
    button.classList.toggle("is-selected", selected);
  });

  brushSizeInput.value = String(state.brushSize);
  modelEditor?.setBrush(state.brushColor, state.brushSize);
  drawingLockButton.setAttribute("aria-pressed", String(state.drawingLocked));
  drawingLockButton.textContent = state.drawingLocked
    ? "重新選面・清除圖案"
    : "鎖定視角・開始繪圖";
  drawingViewStatus.textContent = state.drawingLocked
    ? "視角已鎖定，只能在目前可見的一面留下圖案。"
    : "旋轉模型，挑選想留下圖案的一面。";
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
  if (previewImage.complete) context.drawImage(previewImage, 0, 0, bounds.width, bounds.height);
}

function redrawAllCanvases() {
  for (const canvas of canvases) redrawCanvas(canvas);
}

function saveCurrentModelPose() {
  if (!modelEditor || !state.modelId) return;
  state.modelPosesById[state.modelId] = modelEditor.getPose();
  persistState();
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
    .select("id, model_name, asset_kind, asset_path")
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

  stoneModels = data.map((model) => ({
    ...model,
    url: model.asset_kind === "static"
      ? model.asset_path
      : supabase.storage.from("stone-models").getPublicUrl(model.asset_path).data.publicUrl,
  }));
  if (!stoneModels.some((model) => model.id === state.modelId)) {
    state.modelId = stoneModels[0].id;
  }
  if (state.strokes.length && !state.modelStrokesById[state.modelId]) {
    state.modelStrokesById[state.modelId] = state.strokes.map((stroke) => ({
      color: stroke.color,
      width: Math.min(40, Math.max(1, stroke.width * 1024)),
      paths: [stroke.points.map((point) => ({ u: point.x, v: 1 - point.y }))],
    }));
    state.strokes = [];
  }
  renderModelOptions();
  selectedModelName.textContent = stoneModels.find((model) => model.id === state.modelId)?.model_name || "";
  modelLibraryStatus.textContent = "";
  const { StoneModelEditor } = await import("./drawing/stone-model-editor.js");
  modelEditor = new StoneModelEditor(
    document.getElementById("stone-model-select-slot"),
    (strokes, pose) => {
      state.modelStrokesById[state.modelId] = strokes;
      state.modelPosesById[state.modelId] = pose;
      state.previewDataUrl = "";
      state.confirmed = false;
      state.finished = false;
      previewImage = null;
      persistState();
      redrawAllCanvases();
    },
    () => {
      drawingViewStatus.textContent = "這顆石頭的筆觸已達暫存上限，請先復原或清除部分圖案。";
    },
  );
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

  const savedStrokes = state.modelStrokesById[model.id] || [];
  const lockedPose = state.lockedPosesById[model.id];
  if (savedStrokes.length && lockedPose) state.drawingLocked = true;
  renderModelOptions();
  selectedModelName.textContent = model.model_name;
  modelLibraryStatus.textContent = "正在載入 3D 石頭……";
  await modelEditor.loadModel(
    model,
    state.material,
    savedStrokes,
    lockedPose || state.modelPosesById[model.id] || null,
  );
  modelEditor.mount(
    currentSceneFromHash() === "draw"
      ? document.getElementById("stone-model-draw-slot")
      : document.getElementById("stone-model-select-slot"),
  );
  modelEditor.setActive(["select", "draw"].includes(currentSceneFromHash()));
  modelEditor.setBrush(state.brushColor, state.brushSize);
  modelEditor.setLocked(state.drawingLocked && currentSceneFromHash() === "draw");
  modelLibraryStatus.textContent = "";
  updateStoneAppearance();
}

async function selectModel(modelId) {
  if (modelId === state.modelId) return;
  saveCurrentModelPose();
  state.modelId = modelId;
  state.drawingLocked = false;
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

  if (modelEditor && (id === "select" || id === "draw")) {
    modelEditor.mount(document.getElementById(
      id === "draw" ? "stone-model-draw-slot" : "stone-model-select-slot",
    ));
    if (id === "draw" && state.lockedPosesById[state.modelId]) {
      modelEditor.setPose(state.lockedPosesById[state.modelId]);
    }
    modelEditor.setLocked(id === "draw" && state.drawingLocked);
  }
  modelEditor?.setActive(id === "select" || id === "draw");

  for (const [sceneId, scene] of scenes) {
    const active = sceneId === id;
    scene.classList.toggle("is-active", active);
    scene.setAttribute("aria-hidden", String(!active));
  }

  aboutLink.hash = id;

  if (id === "confirm") {
    confirmStoneTitle.textContent = state.title.trim() || "將自動編號";
    confirmStoneDescription.textContent = state.publicText || "（沒有填寫想寄託的話）";
  }

  const title = scenes.get(id).querySelector("h1, h2");
  if (title && focus) title.focus({ preventScroll: true });

  const pageTitles = {
    home: "寄物 ENTRUST",
    next: "慢一點也沒關係｜寄物 ENTRUST",
    select: "選擇石頭｜寄物 ENTRUST",
    draw: "描繪石頭｜寄物 ENTRUST",
    author: "作品資訊｜寄物 ENTRUST",
    confirm: "確認寄託｜寄物 ENTRUST",
    well: "投入湖中｜寄物 ENTRUST",
    complete: "寄託完成｜寄物 ENTRUST",
  };
  document.title = pageTitles[id];

  if (replace) history.replaceState({ scene: id }, "", `#${id}`);
  if (id === "draw" || id === "confirm" || id === "well" || id === "complete") {
    requestAnimationFrame(redrawAllCanvases);
  }
}

function navigate(id) {
  if (!canOpenScene(id)) {
    renderScene(id);
    return;
  }
  if (currentSceneFromHash() === "select" || currentSceneFromHash() === "draw") {
    saveCurrentModelPose();
  }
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
  well.classList.remove("is-casting");
  castButton.disabled = false;
  updateStoneAppearance();
  artworkForm.reset();
  confirmStoneTitle.textContent = "";
  confirmStoneDescription.textContent = "";
  previewImage = null;
  if (stoneModels.length) {
    state.modelId = stoneModels[0].id;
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
    updateStoneAppearance();
    persistState();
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
      if (!state.drawingLocked) {
        showStorageNotice("請先旋轉石頭並鎖定想繪製的一面。");
        break;
      }
      try {
        state.previewDataUrl = modelEditor.capturePreview();
        previewImage = null;
        state.modelPosesById[state.modelId] = modelEditor.getPose();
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
    case "clear-drawing":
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
    case "cast-stone":
      if (castTimer || isSubmittingDeposit || state.finished) return;
      isSubmittingDeposit = true;
      well.classList.add("is-casting");
      castButton.disabled = true;
      showStorageNotice("石頭落入水中，正在保存寄託……");
      castTimer = window.setTimeout(async () => {
        castTimer = null;
        try {
          const stone = await completeDeposit({
            shape: state.shape,
            material: state.material,
            modelId: state.modelId,
            previewDataUrl: state.previewDataUrl,
            drawingData: {
              version: 2,
              strokes: state.modelStrokesById[state.modelId] || [],
              view: state.lockedPosesById[state.modelId] || modelEditor.getPose(),
            },
            title: state.title,
            publicText: state.publicText,
          });
          state.finished = true;
          state.stoneId = stone.id;
          state.title = stone.title;
          persistState();
          document.querySelector(".local-note").textContent =
            "石頭已保存至 ENTRUST 雲端，並公開於收藏館。";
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
        }
      }, window.matchMedia("(prefers-reduced-motion: reduce)").matches ? 120 : 1800);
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

drawingLockButton.addEventListener("click", () => {
  if (!modelEditor || !state.modelId) return;
  if (!state.drawingLocked) {
    state.drawingLocked = true;
    state.lockedPosesById[state.modelId] = modelEditor.getPose();
    modelEditor.setLocked(true);
    drawingViewStatus.textContent = "視角已鎖定，只能在目前可見的一面留下圖案。";
  } else {
    const strokes = state.modelStrokesById[state.modelId] || [];
    if (strokes.length && !window.confirm("重新選面會清除這顆石頭目前的圖案，要繼續嗎？")) return;
    if (strokes.length) {
      modelEditor.clear();
      delete state.modelStrokesById[state.modelId];
    }
    delete state.lockedPosesById[state.modelId];
    state.drawingLocked = false;
    state.previewDataUrl = "";
    previewImage = null;
    modelEditor.setLocked(false);
    drawingViewStatus.textContent = "旋轉模型，挑選想留下圖案的一面。";
  }
  persistState();
  updateStoneAppearance();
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
