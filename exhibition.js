import { loadExhibitionStones, getStonePreviewUrl } from "./exhibition/data.js";
import { createStoneField } from "./exhibition/field.js";
import { createWaterEffects } from "./exhibition/effects.js";
import { createMotionController } from "./exhibition/motion.js";
import { bindStoneInteractions } from "./exhibition/interaction.js";

const field = document.getElementById("stone-field");
const canvas = document.getElementById("water-effects-canvas");
const status = document.getElementById("exhibition-status");
const dialog = document.getElementById("stone-dialog");
const GALLERY_SYNC_INTERVAL_MS = 30_000;

async function startExhibition() {
  try {
    const stones = await loadExhibitionStones();
    const failedPreviews = new Set();
    const warnings = new Set();
    let previewWarning = "";
    let gallerySyncWarning = "";
    let baseStatus = stones.length
      ? `水面上有 ${stones.length} 份公開且已啟用展示的寄託。`
      : "水面尚無公開且已啟用展示的寄託。";
    const updateStatus = () => {
      status.textContent = [
        baseStatus,
        previewWarning,
        ...warnings,
        gallerySyncWarning,
      ].filter(Boolean).join(" ");
    };

    async function loadVisiblePreview(stoneId, image) {
      try {
        image.src = await getStonePreviewUrl(stoneId);
      } catch (error) {
        console.error("Could not load an exhibition stone preview.", error);
        image.hidden = true;
        failedPreviews.add(stoneId);
        previewWarning = `有 ${failedPreviews.size} 張石頭圖片暫時無法載入。`;
        updateStatus();
      }
    }

    const fieldView = createStoneField(field, stones, loadVisiblePreview);
    const motion = createMotionController(field, fieldView.items);
    let effects = null;
    try {
      effects = createWaterEffects(canvas, field, fieldView.items);
      motion.subscribe((states, now, deltaSeconds) => effects.update(states, now, deltaSeconds));
    } catch (error) {
      console.error("Could not initialize the exhibition water effects.", error);
      effects?.destroy();
      effects = null;
      warnings.add("水波粒子效果目前無法啟用，石頭仍可展示。");
    }

    const interactions = bindStoneInteractions({
      field,
      dialog,
      items: fieldView.items,
      loadPreview: getStonePreviewUrl,
      motion,
      effects,
    });

    const resizeObserver = new ResizeObserver(() => {
      motion.resize();
      effects?.resize();
    });
    resizeObserver.observe(field);
    window.entrustExhibition = Object.freeze({
      applyExternalForce: interactions.applyExternalForce,
      setStoneMotion: interactions.setStoneMotion,
      getStoneIds: interactions.getStoneIds,
    });

    let isSyncingGallery = false;
    async function syncGallery() {
      if (isSyncingGallery || document.hidden) return;
      isSyncingGallery = true;

      try {
        const latest = await loadExhibitionStones();
        const latestById = new Map(latest.map((stone) => [stone.id, stone]));
        const currentById = new Map(fieldView.items.map((item) => [item.stone.id, item]));

        for (const [stoneId, item] of currentById) {
          if (latestById.has(stoneId)) continue;
          fieldView.removeStone(stoneId);
          motion.removeStone(stoneId);
          effects?.removeStone(stoneId);
          interactions.removeStone(stoneId);
          currentById.delete(stoneId);
        }

        let arrivalIndex = 0;
        for (const stone of latest) {
          if (currentById.has(stone.id)) {
            interactions.addStone(stone);
            continue;
          }

          const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
          const item = fieldView.addStone(stone, {
            arriveFromCenter: !reducedMotion,
            arrivalIndex,
          });
          motion.addStone(item);
          effects?.addStone(stone.id);
          interactions.addStone(stone);
          currentById.set(stone.id, item);

          if (!reducedMotion) {
            effects?.pulseAt(item.x, item.y, 0.88);
          }
          arrivalIndex += 1;
        }

        baseStatus = latest.length
          ? `水面上有 ${latest.length} 份公開且已啟用展示的寄託。`
          : "水面尚無公開且已啟用展示的寄託。";
        gallerySyncWarning = "";
        updateStatus();
      } catch (error) {
        console.error("Could not sync the exhibition with the public gallery.", error);
        gallerySyncWarning = "與收藏館同步失敗，將繼續重試。";
        updateStatus();
      } finally {
        isSyncingGallery = false;
      }
    }

    window.setInterval(() => {
      void syncGallery();
    }, GALLERY_SYNC_INTERVAL_MS);
    document.addEventListener("visibilitychange", () => {
      if (!document.hidden) void syncGallery();
    });

    updateStatus();
  } catch (error) {
    console.error("Could not load the exhibition stones.", error);
    field.replaceChildren();
    status.textContent = "展場水面目前無法載入，請確認網路連線後重新整理。";
  }
}

startExhibition();
