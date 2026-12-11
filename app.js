import { completeDeposit } from "./deposit.js";
import { drawCrayonStroke } from "./drawing/brush.js";

const STORAGE_KEY = "entrust.deposit.v1";
const SHAPES = ["smooth", "angular", "flat"];
const MATERIALS = ["river", "sand", "slate"];
const COLORS = ["#27383a", "#f5f0e5", "#779b9a", "#a57762"];
const SCENE_IDS = ["home", "next", "select", "draw", "author", "confirm", "well", "complete"];

const scenes = new Map(
  SCENE_IDS.map((id) => [id, document.getElementById(id)])
);
const storageNotice = document.getElementById("storage-notice");
const drawCanvas = document.getElementById("draw-canvas");
const brushSizeInput = document.getElementById("brush-size");
const artworkForm = document.getElementById("artwork-form");
const artworkTitleInput = document.getElementById("artwork-title");
const artworkPublicTextInput = document.getElementById("artwork-public-text");
const confirmStoneTitle = document.getElementById("confirm-stone-title");
const confirmStoneDescription = document.getElementById("confirm-stone-description");
const well = document.querySelector(".well");
const castButton = document.querySelector('[data-action="cast-stone"]');
const canvases = [
  drawCanvas,
  document.getElementById("confirm-canvas"),
  document.getElementById("well-canvas"),
  document.getElementById("complete-canvas"),
];

function freshState() {
  return {
    version: 1,
    started: false,
    confirmed: false,
    finished: false,
    shape: "smooth",
    material: "river",
    title: "",
    publicText: "",
    brushColor: COLORS[0],
    brushSize: 8,
    strokes: [],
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
    !Array.isArray(value.strokes)
  ) {
    return false;
  }

  return value.strokes.every((stroke) => (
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
let activeStroke = null;
let activeStrokeRenderedPoint = null;
let activeBrushState = null;
let pendingStrokePoints = [];
let strokeFrameId = 0;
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
  document.querySelectorAll("[data-shape]").forEach((element) => {
    element.dataset.shape = state.shape;
  });
  document.querySelectorAll("[data-material]").forEach((element) => {
    element.dataset.material = state.material;
  });

  document.querySelectorAll("[data-shape-choice]").forEach((button) => {
    const selected = button.dataset.shapeChoice === state.shape;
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
  for (const stroke of state.strokes) {
    drawCrayonStroke(context, stroke, bounds.width, bounds.height);
  }
  if (canvas === drawCanvas && activeStroke) {
    drawCrayonStroke(context, activeStroke, bounds.width, bounds.height);
  }
}

function redrawAllCanvases() {
  for (const canvas of canvases) redrawCanvas(canvas);
}

function drawActiveStrokeSegment(points) {
  const bounds = drawCanvas.getBoundingClientRect();
  if (!bounds.width || !bounds.height) return;

  const pixelRatio = Math.min(window.devicePixelRatio || 1, 2);
  const pixelWidth = Math.round(bounds.width * pixelRatio);
  const pixelHeight = Math.round(bounds.height * pixelRatio);
  if (drawCanvas.width !== pixelWidth || drawCanvas.height !== pixelHeight) {
    redrawCanvas(drawCanvas);
    activeBrushState = { hasSegment: true };
    return;
  }

  const context = drawCanvas.getContext("2d");
  if (!context) {
    showStorageNotice("此瀏覽器無法啟用繪圖畫布，請改用較新的瀏覽器。");
    return;
  }

  context.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
  drawCrayonStroke(
    context,
    { ...activeStroke, points },
    bounds.width,
    bounds.height,
    activeBrushState,
    { joinStart: activeBrushState.hasSegment },
  );
  activeBrushState.hasSegment = true;
}

function flushPendingStrokePoints() {
  strokeFrameId = 0;
  if (!activeStroke || !pendingStrokePoints.length) return;

  const points = [activeStrokeRenderedPoint, ...pendingStrokePoints];
  drawActiveStrokeSegment(points);
  activeStrokeRenderedPoint = pendingStrokePoints.at(-1);
  pendingStrokePoints = [];
}

function scheduleStrokeFrame() {
  if (strokeFrameId) return;
  strokeFrameId = requestAnimationFrame(flushPendingStrokePoints);
}

function getPoint(event, canvas) {
  const bounds = canvas.getBoundingClientRect();
  return {
    x: Math.min(1, Math.max(0, (event.clientX - bounds.left) / bounds.width)),
    y: Math.min(1, Math.max(0, (event.clientY - bounds.top) / bounds.height)),
  };
}

drawCanvas.addEventListener("pointerdown", (event) => {
  if (event.pointerType === "mouse" && event.button !== 0) return;
  event.preventDefault();
  drawCanvas.setPointerCapture(event.pointerId);
  const bounds = drawCanvas.getBoundingClientRect();
  activeStroke = {
    color: state.brushColor,
    width: state.brushSize / Math.min(bounds.width, bounds.height),
    points: [getPoint(event, drawCanvas)],
  };
  activeStrokeRenderedPoint = activeStroke.points[0];
  activeBrushState = {};
  pendingStrokePoints = [];
  redrawCanvas(drawCanvas);
});

drawCanvas.addEventListener("pointermove", (event) => {
  if (!activeStroke) return;
  const coalescedEvents = event.getCoalescedEvents?.();
  const events = coalescedEvents?.length ? coalescedEvents : [event];
  for (const pointerEvent of events) {
    const point = getPoint(pointerEvent, drawCanvas);
    const previous = activeStroke.points.at(-1);
    if (point.x === previous.x && point.y === previous.y) continue;
    activeStroke.points.push(point);
    pendingStrokePoints.push(point);
  }
  if (pendingStrokePoints.length) scheduleStrokeFrame();
});

function finishStroke() {
  if (!activeStroke) return;
  if (strokeFrameId) cancelAnimationFrame(strokeFrameId);
  flushPendingStrokePoints();
  state.strokes.push(activeStroke);
  activeStroke = null;
  activeStrokeRenderedPoint = null;
  activeBrushState = null;
  pendingStrokePoints = [];
  persistState();
}

function handleCanvasResize() {
  redrawAllCanvases();
  if (!activeStroke) return;

  if (strokeFrameId) cancelAnimationFrame(strokeFrameId);
  strokeFrameId = 0;
  activeStrokeRenderedPoint = activeStroke.points.at(-1);
  activeBrushState = { hasSegment: true };
  pendingStrokePoints = [];
}

drawCanvas.addEventListener("pointerup", finishStroke);
drawCanvas.addEventListener("pointercancel", finishStroke);
window.addEventListener("resize", handleCanvasResize);

function canOpenScene(id) {
  if (["home", "next", "select"].includes(id)) return true;
  if (["draw", "author"].includes(id)) return state.started;
  if (id === "confirm") return state.started && Boolean(state.title.trim());
  if (id === "well") return state.started && state.confirmed && Boolean(state.title.trim());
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

  for (const [sceneId, scene] of scenes) {
    const active = sceneId === id;
    scene.classList.toggle("is-active", active);
    scene.setAttribute("aria-hidden", String(!active));
  }

  if (id === "confirm") {
    confirmStoneTitle.textContent = state.title;
    confirmStoneDescription.textContent = state.publicText || "（沒有填寫作品說明）";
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
    well: "投入水井｜寄物 ENTRUST",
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
  history.pushState({ scene: id }, "", `#${id}`);
  renderScene(id);
}

function currentSceneFromHash() {
  return window.location.hash.slice(1) || "home";
}

function resetFlow() {
  clearTimeout(castTimer);
  castTimer = null;
  activeStroke = null;
  state = freshState();
  clearSavedState();
  well.classList.remove("is-casting");
  castButton.disabled = false;
  updateStoneAppearance();
  artworkForm.reset();
  confirmStoneTitle.textContent = "";
  confirmStoneDescription.textContent = "";
}

document.addEventListener("click", (event) => {
  const shapeButton = event.target.closest("[data-shape-choice]");
  if (shapeButton) {
    state.shape = shapeButton.dataset.shapeChoice;
    state.confirmed = false;
    state.finished = false;
    updateStoneAppearance();
    persistState();
    redrawAllCanvases();
    return;
  }

  const materialButton = event.target.closest("[data-material-choice]");
  if (materialButton) {
    state.material = materialButton.dataset.materialChoice;
    state.confirmed = false;
    state.finished = false;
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
      state.started = true;
      state.confirmed = false;
      state.finished = false;
      persistState();
      updateStoneAppearance();
      navigate("select");
      break;
    case "back-to-intro":
      navigate("next");
      break;
    case "go-to-drawing":
      state.started = true;
      state.confirmed = false;
      state.finished = false;
      persistState();
      navigate("draw");
      break;
    case "go-to-author":
      navigate("author");
      break;
    case "back-to-selection":
      navigate("select");
      break;
    case "back-to-drawing":
      navigate("draw");
      break;
    case "undo-stroke":
      state.strokes.pop();
      persistState();
      redrawAllCanvases();
      break;
    case "clear-drawing":
      state.strokes = [];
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
            strokes: state.strokes,
            title: state.title,
            publicText: state.publicText,
          });
          state.finished = true;
          state.stoneId = stone.id;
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
      navigate("select");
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
  artworkTitleInput.setCustomValidity(title ? "" : "請輸入作品名稱。");
  if (!artworkForm.reportValidity()) {
    artworkTitleInput.setCustomValidity("");
    return;
  }
  artworkTitleInput.setCustomValidity("");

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
  persistState();
});

window.addEventListener("popstate", () => {
  renderScene(currentSceneFromHash(), { focus: false });
});
window.addEventListener("hashchange", () => {
  renderScene(currentSceneFromHash(), { focus: false });
});

updateStoneAppearance();
if (!window.location.hash) history.replaceState({ scene: "home" }, "", "#home");
renderScene(currentSceneFromHash(), { replace: true, focus: false });
