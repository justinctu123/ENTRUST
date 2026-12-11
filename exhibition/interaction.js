import { getStoneLabels } from "./field.js";

function validUnit(value) {
  return Number.isFinite(value) && value >= 0 && value <= 1;
}

export function bindStoneInteractions({ field, dialog, items, loadPreview, motion, effects }) {
  const image = document.getElementById("stone-dialog-image");
  const visual = document.getElementById("stone-dialog-visual");
  const title = document.getElementById("stone-dialog-title");
  const meta = document.getElementById("stone-dialog-meta");
  const text = document.getElementById("stone-dialog-text");
  const commentLink = document.getElementById("stone-comment-link");
  const status = document.getElementById("exhibition-status");
  const byId = new Map(items.map((item) => [item.stone.id, item.stone]));

  async function showStone(stone) {
    const labels = getStoneLabels(stone);
    title.textContent = stone.title;
    meta.textContent = `${labels.shape} ・ ${labels.material}`;
    text.textContent = stone.public_text || "這顆石頭沒有留下公開文字。";
    commentLink.href = `/gallery.html?${new URLSearchParams({ stone: stone.id })}`;
    visual.dataset.shape = stone.shape_key;
    visual.dataset.material = stone.material_key;
    image.removeAttribute("src");
    dialog.showModal();

    image.hidden = false;
    try {
      image.src = await loadPreview(stone.id);
    } catch (error) {
      console.error("Could not load the selected exhibition stone.", error);
      image.hidden = true;
      status.textContent = "這顆石頭的圖片暫時無法載入。";
    }
  }

  field.addEventListener("click", (event) => {
    const button = event.target.closest(".exhibition-stone");
    if (!button || !field.contains(button)) return;
    const stone = byId.get(button.dataset.stoneId);
    if (stone) {
      effects?.pulseStone(stone.id, 0.78);
      showStone(stone);
    }
  });

  field.addEventListener("pointerover", (event) => {
    const button = event.target.closest(".exhibition-stone");
    if (!button ||
        !field.contains(button) ||
        (event.relatedTarget instanceof Node && button.contains(event.relatedTarget))) {
      return;
    }
    effects?.pulseStone(button.dataset.stoneId, 0.42);
  });

  document.getElementById("stone-dialog-close").addEventListener("click", () => dialog.close());
  dialog.addEventListener("click", (event) => {
    if (event.target === dialog) dialog.close();
  });

  function applyExternalForce(input) {
    const { x, y, radius, dx, dy, strength } = input || {};
    if (![x, y, radius, dx, dy, strength].every(Number.isFinite) ||
        !validUnit(x) || !validUnit(y) || radius <= 0 || radius > 1 ||
        Math.abs(dx) > 1 || Math.abs(dy) > 1 || strength < 0 || strength > 1) {
      throw new TypeError("外部推力需要有效的正規化座標、方向與強度。");
    }
    motion.applyForce({ x, y, radius, dx, dy, strength });
    effects?.pulseAt(
      x * field.clientWidth,
      y * field.clientHeight,
      strength,
      { x: dx, y: dy },
    );
  }

  function setStoneMotion(id, motionState) {
    if (typeof id !== "string" || !byId.has(id)) return false;
    const { x, y, rotation } = motionState || {};
    if ((x !== undefined && !validUnit(x)) ||
        (y !== undefined && !validUnit(y)) ||
        (rotation !== undefined && !Number.isFinite(rotation))) {
      throw new TypeError("石頭位置需為 0 至 1 的正規化座標，旋轉角度需為數字。");
    }
    return motion.setStoneMotion(id, { x, y, rotation });
  }

  function addStone(stone) {
    byId.set(stone.id, stone);
  }

  function removeStone(stoneId) {
    byId.delete(stoneId);
  }

  return {
    applyExternalForce,
    addStone,
    removeStone,
    setStoneMotion,
    getStoneIds: () => [...byId.keys()],
  };
}
