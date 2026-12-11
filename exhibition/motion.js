const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const lerp = (from, to, amount) => from + (to - from) * amount;
const smoothStep = (value) => value * value * (3 - 2 * value);

function randomBetween(min, max) {
  return min + Math.random() * (max - min);
}

export function createMotionController(field, items) {
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
  const bounds = { width: field.clientWidth, height: field.clientHeight };
  const states = new Map();
  const frameListeners = new Set();
  let frameId = 0;
  let lastFrame = 0;

  function planTarget(state, now, preferred = null) {
    const margin = state.size * 0.48;
    const minX = Math.min(margin, bounds.width / 2);
    const maxX = Math.max(minX, bounds.width - margin);
    const minY = Math.min(margin, bounds.height / 2);
    const maxY = Math.max(minY, bounds.height - margin);
    let target = preferred;

    if (!target) {
      for (let attempt = 0; attempt < 16; attempt += 1) {
        const candidate = {
          x: clamp(state.x + randomBetween(-bounds.width * 0.12, bounds.width * 0.12), minX, maxX),
          y: clamp(state.y + randomBetween(-bounds.height * 0.12, bounds.height * 0.12), minY, maxY),
        };
        const distantEnough = [...states.values()].every((other) => (
          other === state ||
          Math.hypot(candidate.x - other.x, candidate.y - other.y) >
            (state.size + other.size) * 0.28 + 14
        ));
        if (distantEnough) {
          target = candidate;
          break;
        }
      }
    }

    target ||= {
      x: clamp(state.x + randomBetween(-12, 12), minX, maxX),
      y: clamp(state.y + randomBetween(-12, 12), minY, maxY),
    };

    state.fromX = state.x;
    state.fromY = state.y;
    state.toX = clamp(target.x, minX, maxX);
    state.toY = clamp(target.y, minY, maxY);
    state.start = now;
    state.duration = randomBetween(18000, 38000);
    state.fromAngle = state.angle;
    state.toAngle = state.angle + randomBetween(-5, 5);
  }

  function createState(item) {
    return {
      ...item,
      angle: randomBetween(-16, 16),
      phase: randomBetween(0, Math.PI * 2),
      x: item.x,
      y: item.y,
      vx: 0,
      vy: 0,
    };
  }

  for (const item of items) {
    const state = createState(item);
    states.set(item.stone.id, state);
    planTarget(state, performance.now());
  }

  function draw(now) {
    if (document.hidden || reducedMotion.matches) {
      frameId = 0;
      return;
    }

    if (lastFrame && now - lastFrame < 1000 / 30) {
      frameId = requestAnimationFrame(draw);
      return;
    }
    const deltaSeconds = lastFrame ? Math.min((now - lastFrame) / 1000, 0.1) : 1 / 30;
    lastFrame = now;

    for (const state of states.values()) {
      if (now - state.start >= state.duration) planTarget(state, now);
      const progress = smoothStep(clamp((now - state.start) / state.duration, 0, 1));
      const bob = Math.sin(now * 0.00028 + state.phase) * 2.5;
      const previousX = state.x;
      const previousY = state.y;
      state.x = lerp(state.fromX, state.toX, progress);
      state.y = lerp(state.fromY, state.toY, progress) + bob;
      state.angle = lerp(state.fromAngle, state.toAngle, progress);
      state.vx = (state.x - previousX) / deltaSeconds;
      state.vy = (state.y - previousY) / deltaSeconds;
      state.element.style.setProperty("--stone-x", `${state.x}px`);
      state.element.style.setProperty("--stone-y", `${state.y}px`);
      state.element.style.setProperty("--stone-angle", `${state.angle}deg`);
    }

    const frameStates = [...states.values()].map((state) => ({
      id: state.stone.id,
      x: state.x,
      y: state.y,
      vx: state.vx,
      vy: state.vy,
      rotation: state.angle,
      size: state.size,
    }));
    for (const listener of frameListeners) listener(frameStates, now, deltaSeconds);

    frameId = requestAnimationFrame(draw);
  }

  function start() {
    if (frameId || reducedMotion.matches || document.hidden) return;
    lastFrame = 0;
    frameId = requestAnimationFrame(draw);
  }

  function stop() {
    if (!frameId) return;
    cancelAnimationFrame(frameId);
    frameId = 0;
    lastFrame = 0;
  }

  function applyForce({ x, y, radius, dx, dy, strength }) {
    for (const state of states.values()) {
      const distance = Math.hypot(state.x / bounds.width - x, state.y / bounds.height - y);
      if (distance > radius) continue;
      const weight = 1 - distance / radius;
      planTarget(state, performance.now(), {
        x: state.x + dx * bounds.width * strength * weight,
        y: state.y + dy * bounds.height * strength * weight,
      });
    }
    start();
  }

  function setStoneMotion(id, { x, y, rotation } = {}) {
    const state = states.get(id);
    if (!state) return false;
    const now = performance.now();
    const target = {
      x: x === undefined ? state.x : x * bounds.width,
      y: y === undefined ? state.y : y * bounds.height,
    };
    planTarget(state, now, target);
    if (Number.isFinite(rotation)) state.toAngle = rotation;
    start();
    return true;
  }

  function resize() {
    const nextWidth = field.clientWidth;
    const nextHeight = field.clientHeight;
    if (!nextWidth || !nextHeight) return;

    const scaleX = nextWidth / bounds.width;
    const scaleY = nextHeight / bounds.height;
    bounds.width = nextWidth;
    bounds.height = nextHeight;

    for (const state of states.values()) {
      state.size = Math.min(state.size, nextWidth * 0.24, nextHeight * 0.24);
      state.element.style.setProperty("--stone-size", `${state.size}px`);
      state.x = clamp(state.x * scaleX, state.size / 2, nextWidth - state.size / 2);
      state.y = clamp(state.y * scaleY, state.size / 2, nextHeight - state.size / 2);
      state.vx = 0;
      state.vy = 0;
      planTarget(state, performance.now());
    }
  }

  function subscribe(listener) {
    if (typeof listener !== "function") {
      throw new TypeError("動畫影格監聽器必須是函式。");
    }
    frameListeners.add(listener);
    return () => frameListeners.delete(listener);
  }

  function addStone(item) {
    const id = item.stone.id;
    if (states.has(id)) return false;
    const state = createState(item);
    states.set(id, state);
    planTarget(state, performance.now());
    start();
    return true;
  }

  function onVisibilityChange() {
    if (document.hidden) stop();
    else start();
  }

  document.addEventListener("visibilitychange", onVisibilityChange);
  reducedMotion.addEventListener("change", () => {
    if (reducedMotion.matches) stop();
    else start();
  });
  start();

  return {
    applyForce,
    addStone,
    removeStone: (id) => states.delete(id),
    setStoneMotion,
    subscribe,
    resize,
    destroy() {
      stop();
      document.removeEventListener("visibilitychange", onVisibilityChange);
      frameListeners.clear();
      states.clear();
    },
  };
}
