const SHAPE_LABELS = { smooth: "圓潤", angular: "稜角", flat: "扁平" };
const MATERIAL_LABELS = { river: "溪石・霧灰", sand: "砂岩・暖米", slate: "頁岩・深墨" };

function seededRandom(value) {
  let seed = 2166136261;
  for (const character of value) {
    seed ^= character.charCodeAt(0);
    seed = Math.imul(seed, 16777619);
  }

  return () => {
    seed += 0x6d2b79f5;
    let result = seed;
    result = Math.imul(result ^ (result >>> 15), result | 1);
    result ^= result + Math.imul(result ^ (result >>> 7), result | 61);
    return ((result ^ (result >>> 14)) >>> 0) / 4294967296;
  };
}

function distanceBetween(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function placeStones(stones, width, height) {
  const random = seededRandom(stones.map((stone) => stone.id).join("|"));
  const areaSize = Math.sqrt((width * height) / Math.max(stones.length, 1));
  const positions = [];
  const grid = new Map();
  const gridSize = 140;

  for (const stone of stones) {
    const size = Math.max(34, Math.min(132, areaSize * (0.44 + random() * 0.12)));
    const halfSize = size * 0.5;
    let best = null;
    let bestDistance = -Infinity;

    for (let attempt = 0; attempt < 110; attempt += 1) {
      const candidate = {
        x: halfSize + random() * Math.max(1, width - halfSize * 2),
        y: halfSize + random() * Math.max(1, height - halfSize * 2),
        size,
      };
      const cellX = Math.floor(candidate.x / gridSize);
      const cellY = Math.floor(candidate.y / gridSize);
      let clearance = Infinity;

      for (let x = cellX - 1; x <= cellX + 1; x += 1) {
        for (let y = cellY - 1; y <= cellY + 1; y += 1) {
          for (const position of grid.get(`${x}:${y}`) || []) {
            clearance = Math.min(
              clearance,
              distanceBetween(candidate, position) - (size + position.size) * 0.27,
            );
          }
        }
      }

      if (clearance > bestDistance) {
        bestDistance = clearance;
        best = candidate;
      }
      if (clearance >= 16) {
        best = candidate;
        break;
      }
    }

    const position = best || { x: width / 2, y: height / 2, size };
    positions.push(position);
    const cellKey = `${Math.floor(position.x / gridSize)}:${Math.floor(position.y / gridSize)}`;
    grid.set(cellKey, [...(grid.get(cellKey) || []), position]);
  }

  return positions;
}

function findOpenPosition(stone, size, items, width, height) {
  const random = seededRandom(`${stone.id}|${items.length}`);
  const halfSize = size * 0.5;
  let best = null;
  let bestDistance = -Infinity;

  for (let attempt = 0; attempt < 110; attempt += 1) {
    const candidate = {
      x: halfSize + random() * Math.max(1, width - halfSize * 2),
      y: halfSize + random() * Math.max(1, height - halfSize * 2),
      size,
    };
    const clearance = items.reduce((minimum, item) => Math.min(
      minimum,
      distanceBetween(candidate, item) - (size + item.size) * 0.27,
    ), Infinity);

    if (clearance > bestDistance) {
      bestDistance = clearance;
      best = candidate;
    }
    if (clearance >= 16) break;
  }

  return best || { x: width / 2, y: height / 2, size };
}

export function createStoneField(field, stones, onPreviewNeeded) {
  const initialBounds = field.getBoundingClientRect();
  const positions = placeStones(stones, initialBounds.width, initialBounds.height);
  const items = [];
  const previewObserver = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      previewObserver.unobserve(entry.target);
      onPreviewNeeded(
        entry.target.dataset.stoneId,
        entry.target.querySelector("img"),
      );
    }
  }, { rootMargin: "180px" });

  field.replaceChildren();

  function appendStone(stone, position, arriving = false) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = arriving
      ? "exhibition-stone exhibition-stone--arriving"
      : "exhibition-stone";
    button.dataset.stoneId = stone.id;
    button.dataset.shape = stone.shape_key;
    button.dataset.material = stone.material_key;
    button.setAttribute(
      "aria-label",
      `查看石頭：${stone.title}，${SHAPE_LABELS[stone.shape_key] || "石頭"}，${MATERIAL_LABELS[stone.material_key] || "未知質地"}`,
    );
    button.style.setProperty("--stone-size", `${position.size}px`);
    button.style.setProperty("--stone-x", `${position.x}px`);
    button.style.setProperty("--stone-y", `${position.y}px`);

    const surface = document.createElement("span");
    surface.className = "exhibition-stone__surface";
    const image = document.createElement("img");
    image.alt = "";
    image.loading = "lazy";
    image.decoding = "async";
    image.dataset.stoneId = stone.id;
    surface.append(image);
    previewObserver.observe(button);

    button.append(surface);
    field.append(button);
    const item = { stone, element: button, x: position.x, y: position.y, size: position.size };
    items.push(item);

    if (arriving) {
      surface.addEventListener("animationend", () => {
        button.classList.remove("exhibition-stone--arriving");
      }, { once: true });
    }

    return item;
  }

  stones.forEach((stone, index) => appendStone(stone, positions[index]));

  return {
    items,
    addStone(stone, { arriveFromCenter = false, arrivalIndex = 0 } = {}) {
      const bounds = field.getBoundingClientRect();
      const size = Math.max(
        34,
        Math.min(132, Math.sqrt((bounds.width * bounds.height) / (items.length + 1)) * 0.48),
      );
      let position;
      if (arriveFromCenter) {
        const angle = arrivalIndex * 2.4;
        const radius = arrivalIndex ? Math.min(18 + (arrivalIndex - 1) * 12, 60) : 0;
        position = {
          x: bounds.width / 2 + Math.cos(angle) * radius,
          y: bounds.height / 2 + Math.sin(angle) * radius,
          size,
        };
      } else {
        position = findOpenPosition(stone, size, items, bounds.width, bounds.height);
      }
      return appendStone(stone, position, arriveFromCenter);
    },
    removeStone(stoneId) {
      const index = items.findIndex((item) => item.stone.id === stoneId);
      if (index < 0) return null;
      const [item] = items.splice(index, 1);
      previewObserver.unobserve(item.element);
      item.element.remove();
      return item;
    },
    destroy() {
      previewObserver.disconnect();
    },
  };
}

export function getStoneLabels(stone) {
  return {
    shape: SHAPE_LABELS[stone.shape_key] || "石頭",
    material: MATERIAL_LABELS[stone.material_key] || "未知質地",
  };
}
