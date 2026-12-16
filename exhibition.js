import { loadExhibitionStones, getStonePreviewUrl } from "./exhibition/data.js";
import { createStoneField } from "./exhibition/field.js";
import { createWaterEffects } from "./exhibition/effects.js";
import { createWaterSurface } from "./exhibition/water-surface.js";
import { createMotionController } from "./exhibition/motion.js";
import { bindStoneInteractions } from "./exhibition/interaction.js";
import { collisionShapeFromImage } from "./exhibition/collision-shape.js";

const field = document.getElementById("stone-field");
const canvas = document.getElementById("water-effects-canvas");
const status = document.getElementById("exhibition-status");
const dialog = document.getElementById("stone-dialog");
const shuffleButton = document.getElementById("shuffle-stones");
const SYNC_INTERVAL = 30_000;
const FULL_SYNC_INTERVAL = 5 * 60_000;
const ARRIVAL_INTERVAL = 1800;

function randomSample(items, count) {
  const shuffled = [...items];
  for (let index = shuffled.length - 1; index > 0; index -= 1) {
    const other = Math.floor(Math.random() * (index + 1));
    [shuffled[index], shuffled[other]] = [shuffled[other], shuffled[index]];
  }
  return shuffled.slice(0, count);
}

async function startExhibition() {
  try {
    const stones = await loadExhibitionStones();
    const available = new Map(stones.map((stone) => [stone.id, stone]));
    const failedPreviews = new Set();
    const failedShapes = new Set();
    const collisionShapes = new WeakMap();
    const warnings = new Set();
    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
    let cursor = stones.at(-1)?.completed_at || null;
    let lastFullSync = Date.now();
    let syncing = false;
    let arrivalTimer = null;
    let pendingArrivals = [];
    let fieldView;
    let motion;

    const capacity = () => field.clientWidth <= 600 ? 8 : 15;
    const displayed = (id) => fieldView.items.some((item) => item.stone.id === id);
    function updateStatus() {
      const base = available.size ? "" : "水面尚無公開且已啟用展示的寄託。";
      const previewWarning = failedPreviews.size ? `有 ${failedPreviews.size} 張石頭圖片暫時無法載入。` : "";
      const shapeWarning = failedShapes.size ? "部分石頭的碰撞範圍暫以近似值呈現。" : "";
      status.textContent = [base, previewWarning, shapeWarning, ...warnings].filter(Boolean).join(" ");
    }

    async function loadVisiblePreview(stoneId, image) {
      let previewUrl = null;
      let retriedWithoutCors = false;
      const failed = () => {
        image.hidden = true;
        failedPreviews.add(stoneId);
        updateStatus();
      };
      image.onload = () => {
        image.hidden = false;
        failedPreviews.delete(stoneId);
        try {
          const shape = collisionShapes.get(image) || collisionShapeFromImage(image);
          collisionShapes.set(image, shape);
          motion?.setCollisionShape(stoneId, shape);
          failedShapes.delete(stoneId);
        } catch (error) {
          console.error("Could not measure an exhibition stone collision shape.", error);
          failedShapes.add(stoneId);
        }
        updateStatus();
      };
      image.onerror = () => {
        if (!retriedWithoutCors && previewUrl) {
          retriedWithoutCors = true;
          image.removeAttribute("crossorigin");
          image.src = previewUrl;
        } else {
          failed();
        }
      };
      try {
        image.crossOrigin = "anonymous";
        previewUrl = await getStonePreviewUrl(stoneId);
        image.src = previewUrl;
      } catch (error) {
        console.error("Could not load an exhibition stone preview.", error);
        failed();
      }
    }

    fieldView = createStoneField(
      field, randomSample(stones, capacity()), loadVisiblePreview, (image) => collisionShapes.get(image),
    );
    motion = createMotionController(field, fieldView.items);
    let effects = null;
    try {
      effects = createWaterEffects(canvas, field, fieldView.items);
      motion.subscribe((states, now, delta) => effects.update(states, now, delta));
      motion.onCollision((x, y, speed) => effects.pulseAt(x, y, Math.min(0.5, 0.18 + speed / 100)));
    } catch (error) {
      console.error("Could not initialize the exhibition water effects.", error);
      effects?.destroy();
      effects = null;
      warnings.add("水波效果目前無法啟用，石頭仍可展示。");
    }

    let surface = null;
    try {
      surface = createWaterSurface(
        document.getElementById("water-surface-canvas"),
        document.querySelector(".exhibition-shell"),
      );
      if (surface) motion.subscribe((states, now, delta) => surface.update(delta));
    } catch (error) {
      // The static water pattern stays visible, so visitors need no warning.
      console.error("Could not animate the exhibition water surface.", error);
    }

    const interactions = bindStoneInteractions({
      field, dialog, items: fieldView.items, loadPreview: getStonePreviewUrl, motion, effects,
    });

    function removeStone(id) {
      fieldView.removeStone(id);
      motion.removeStone(id);
      effects?.removeStone(id);
      interactions.removeStone(id);
    }

    function addStone(stone, arriving = false) {
      const item = fieldView.addStone(stone, { arriveFromCenter: arriving && !reducedMotion.matches });
      motion.addStone(item);
      effects?.addStone(stone.id);
      interactions.addStone(stone);
      if (arriving) effects?.pulseAt(item.x, item.y, 0.85);
    }

    function fillVacancies() {
      const queued = new Set(pendingArrivals);
      const choices = [...available.values()].filter((stone) => !displayed(stone.id) && !queued.has(stone.id));
      for (const stone of randomSample(choices, Math.max(0, capacity() - fieldView.items.length))) {
        addStone(stone);
      }
    }

    function nextArrival() {
      arrivalTimer = null;
      if (document.hidden) return;
      while (pendingArrivals.length) {
        const stone = available.get(pendingArrivals.shift());
        if (!stone || displayed(stone.id)) continue;
        if (fieldView.items.length >= capacity()) removeStone(fieldView.items[0].stone.id);
        addStone(stone, true);
        motion.resize();
        break;
      }
      if (pendingArrivals.length) arrivalTimer = window.setTimeout(nextArrival, ARRIVAL_INTERVAL);
    }

    function enqueueArrivals(stonesToAdd) {
      for (const stone of stonesToAdd) {
        if (!displayed(stone.id) && !pendingArrivals.includes(stone.id)) pendingArrivals.push(stone.id);
      }
      if (pendingArrivals.length && arrivalTimer === null) nextArrival();
    }

    function shuffle() {
      clearTimeout(arrivalTimer);
      arrivalTimer = null;
      pendingArrivals = [];
      for (const item of [...fieldView.items]) removeStone(item.stone.id);
      for (const stone of randomSample([...available.values()], capacity())) addStone(stone);
      motion.resize();
      updateStatus();
    }
    shuffleButton.addEventListener("click", shuffle);

    function resize() {
      while (fieldView.items.length > capacity()) removeStone(fieldView.items[0].stone.id);
      fillVacancies();
      motion.resize();
      effects?.resize();
      surface?.resize();
    }
    const resizeObserver = new ResizeObserver(resize);
    resizeObserver.observe(field);

    window.entrustExhibition = Object.freeze({
      applyExternalForce: interactions.applyExternalForce,
      setStoneMotion: interactions.setStoneMotion,
      getStoneIds: interactions.getStoneIds,
    });

    async function syncGallery() {
      if (syncing || document.hidden) return;
      syncing = true;
      try {
        const full = Date.now() - lastFullSync >= FULL_SYNC_INTERVAL;
        const latest = await loadExhibitionStones(full ? null : cursor);
        const arrivals = latest.filter((stone) => !available.has(stone.id));
        if (full) {
          available.clear();
          for (const stone of latest) available.set(stone.id, stone);
          pendingArrivals = pendingArrivals.filter((id) => available.has(id));
          for (const item of [...fieldView.items]) {
            if (!available.has(item.stone.id)) removeStone(item.stone.id);
          }
          for (const id of failedPreviews) {
            if (!available.has(id)) failedPreviews.delete(id);
          }
          for (const id of failedShapes) {
            if (!available.has(id)) failedShapes.delete(id);
          }
          lastFullSync = Date.now();
        } else {
          for (const stone of latest) available.set(stone.id, stone);
        }
        for (const stone of latest) {
          if (displayed(stone.id)) {
            fieldView.updateStone(stone);
            interactions.addStone(stone);
          }
        }
        const newest = latest.at(-1)?.completed_at;
        if (newest && (!cursor || newest > cursor)) cursor = newest;
        enqueueArrivals(arrivals);
        fillVacancies();
        motion.resize();
        warnings.delete("與收藏館同步失敗，將繼續重試。");
        updateStatus();
      } catch (error) {
        console.error("Could not sync the exhibition with the public gallery.", error);
        warnings.add("與收藏館同步失敗，將繼續重試。");
        updateStatus();
      } finally {
        syncing = false;
      }
    }

    window.setInterval(() => { void syncGallery(); }, SYNC_INTERVAL);
    document.addEventListener("visibilitychange", () => {
      if (!document.hidden) {
        if (pendingArrivals.length && arrivalTimer === null) nextArrival();
        void syncGallery();
      }
    });
    updateStatus();
  } catch (error) {
    console.error("Could not load the exhibition stones.", error);
    field.replaceChildren();
    shuffleButton.disabled = true;
    status.textContent = "展場水面目前無法載入，請確認網路連線後重新整理。";
  }
}

startExhibition();
