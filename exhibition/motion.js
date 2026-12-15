import { DEFAULT_COLLISION_RADIUS, getStoneSize } from "./field.js";

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const randomBetween = (min, max) => min + Math.random() * (max - min);
const DEFAULT_SHAPE = {
  radius: DEFAULT_COLLISION_RADIUS,
  vertices: Array.from({ length: 16 }, (_, index) => {
    const angle = index * Math.PI * 2 / 16;
    return { x: Math.cos(angle) * DEFAULT_COLLISION_RADIUS, y: Math.sin(angle) * DEFAULT_COLLISION_RADIUS };
  }),
};

function verticesOf(state) {
  const angle = (state.angle || 0) * Math.PI / 180;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  return (state.collisionShape || DEFAULT_SHAPE).vertices.map((point) => ({
    x: state.x + state.size * (point.x * cos - point.y * sin),
    y: state.y + state.size * (point.x * sin + point.y * cos),
  }));
}

function findOverlap(a, b) {
  let minimum = Infinity;
  let normal = null;
  for (const polygon of [a, b]) {
    for (let index = 0; index < polygon.length; index += 1) {
      const current = polygon[index];
      const next = polygon[(index + 1) % polygon.length];
      const dx = next.x - current.x;
      const dy = next.y - current.y;
      const length = Math.hypot(dx, dy);
      if (!length) continue;
      const axis = { x: -dy / length, y: dx / length };
      const project = (vertices) => {
        let min = Infinity;
        let max = -Infinity;
        for (const point of vertices) {
          const value = point.x * axis.x + point.y * axis.y;
          min = Math.min(min, value);
          max = Math.max(max, value);
        }
        return { min, max };
      };
      const pa = project(a);
      const pb = project(b);
      if (pa.max <= pb.min || pb.max <= pa.min) return null;
      const forward = pa.max - pb.min;
      const backward = pb.max - pa.min;
      const overlap = Math.min(forward, backward);
      if (overlap < minimum) {
        minimum = overlap;
        const direction = forward <= backward ? 1 : -1;
        normal = { x: axis.x * direction, y: axis.y * direction };
      }
    }
  }
  return normal ? { normal, overlap: minimum } : null;
}

export function stepStonePhysics(states, bounds, delta, onCollision = () => {}) {
  for (const state of states) {
    state.x += state.vx * delta;
    state.y += state.vy * delta;
  }

  for (let i = 0; i < states.length; i += 1) {
    for (let j = i + 1; j < states.length; j += 1) {
      const a = states[i];
      const b = states[j];
      const radiusA = (a.collisionShape || DEFAULT_SHAPE).radius * a.size;
      const radiusB = (b.collisionShape || DEFAULT_SHAPE).radius * b.size;
      if (Math.hypot(b.x - a.x, b.y - a.y) >= radiusA + radiusB) continue;
      const collision = findOverlap(verticesOf(a), verticesOf(b));
      if (!collision) continue;
      const { overlap, normal: { x: nx, y: ny } } = collision;
      a.x -= nx * overlap / 2;
      a.y -= ny * overlap / 2;
      b.x += nx * overlap / 2;
      b.y += ny * overlap / 2;
      const relativeVelocity = (b.vx - a.vx) * nx + (b.vy - a.vy) * ny;
      if (relativeVelocity < 0) {
        const impulse = -relativeVelocity * 0.7;
        a.vx -= impulse * nx;
        a.vy -= impulse * ny;
        b.vx += impulse * nx;
        b.vy += impulse * ny;
        onCollision(a, b, (a.x + b.x) / 2, (a.y + b.y) / 2, -relativeVelocity);
      }
    }
  }

  for (const state of states) {
    const vertices = verticesOf(state);
    const left = Math.min(...vertices.map((point) => point.x - state.x));
    const right = Math.max(...vertices.map((point) => point.x - state.x));
    const top = Math.min(...vertices.map((point) => point.y - state.y));
    const bottom = Math.max(...vertices.map((point) => point.y - state.y));
    const minX = Math.min(-left, (bounds.width - left - right) / 2);
    const minY = Math.min(-top, (bounds.height - top - bottom) / 2);
    const maxX = Math.max(minX, bounds.width - right);
    const maxY = Math.max(minY, bounds.height - bottom);
    if (state.x < minX || state.x > maxX) {
      state.x = clamp(state.x, minX, maxX);
      state.vx = state.x === minX ? Math.abs(state.vx) : -Math.abs(state.vx);
    }
    if (state.y < minY || state.y > maxY) {
      state.y = clamp(state.y, minY, maxY);
      state.vy = state.y === minY ? Math.abs(state.vy) : -Math.abs(state.vy);
    }
  }
}

export function createMotionController(field, items) {
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
  const bounds = { width: field.clientWidth, height: field.clientHeight };
  const states = new Map();
  const frameListeners = new Set();
  const collisionListeners = new Set();
  const collisionTimes = new Map();
  let frameId = 0;
  let lastFrame = 0;

  function createState(item) {
    const angle = randomBetween(0, Math.PI * 2);
    const speed = randomBetween(5, 11);
    return {
      ...item,
      angle: randomBetween(-12, 12),
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed,
      driftX: Math.cos(angle) * speed,
      driftY: Math.sin(angle) * speed,
      nextDrift: performance.now() + randomBetween(8000, 18000),
    };
  }

  function render(state) {
    state.element.style.setProperty("--stone-x", `${state.x}px`);
    state.element.style.setProperty("--stone-y", `${state.y}px`);
    state.element.style.setProperty("--stone-angle", `${state.angle}deg`);
  }

  function collision(a, b, x, y, speed, now) {
    const key = [a.stone.id, b.stone.id].sort().join("|");
    if (speed < 2 || now - (collisionTimes.get(key) || -Infinity) < 1600) return;
    collisionTimes.set(key, now);
    for (const listener of collisionListeners) listener(x, y, speed);
  }

  for (const item of items) {
    const state = createState(item);
    states.set(item.stone.id, state);
    render(state);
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
    const delta = lastFrame ? Math.min((now - lastFrame) / 1000, 0.08) : 1 / 30;
    lastFrame = now;
    const current = [...states.values()];
    for (const state of current) {
      if (now >= state.nextDrift) {
        const angle = randomBetween(0, Math.PI * 2);
        const speed = randomBetween(5, 11);
        state.driftX = Math.cos(angle) * speed;
        state.driftY = Math.sin(angle) * speed;
        state.nextDrift = now + randomBetween(8000, 18000);
      }
      const damping = Math.min(1, delta * 0.25);
      state.vx += (state.driftX - state.vx) * damping;
      state.vy += (state.driftY - state.vy) * damping;
      const speed = Math.hypot(state.vx, state.vy);
      if (speed > 80) {
        state.vx *= 80 / speed;
        state.vy *= 80 / speed;
      }
      state.angle += clamp(state.vx * 0.01, -0.5, 0.5) * delta;
    }
    stepStonePhysics(current, bounds, delta, (a, b, x, y, speed) => collision(a, b, x, y, speed, now));
    for (const state of current) render(state);
    const frameStates = current.map((state) => ({
      id: state.stone.id, x: state.x, y: state.y,
      vx: state.vx, vy: state.vy, rotation: state.angle, size: state.size,
    }));
    for (const listener of frameListeners) listener(frameStates, now, delta);
    frameId = requestAnimationFrame(draw);
  }

  function start() {
    if (frameId || reducedMotion.matches || document.hidden) return;
    lastFrame = 0;
    frameId = requestAnimationFrame(draw);
  }

  function stop() {
    if (frameId) cancelAnimationFrame(frameId);
    frameId = 0;
    lastFrame = 0;
  }

  function pushStone(id) {
    const state = states.get(id);
    if (!state || reducedMotion.matches) return;
    const angle = randomBetween(0, Math.PI * 2);
    state.vx += Math.cos(angle) * 55;
    state.vy += Math.sin(angle) * 55;
    start();
  }

  function applyForce({ x, y, radius, dx, dy, strength }) {
    if (reducedMotion.matches) return;
    for (const state of states.values()) {
      const distance = Math.hypot(state.x / bounds.width - x, state.y / bounds.height - y);
      if (distance > radius) continue;
      const weight = 1 - distance / radius;
      state.vx += dx * 70 * strength * weight;
      state.vy += dy * 70 * strength * weight;
    }
    start();
  }

  function setStoneMotion(id, { x, y, rotation } = {}) {
    const state = states.get(id);
    if (!state) return false;
    if (x !== undefined) state.x = x * bounds.width;
    if (y !== undefined) state.y = y * bounds.height;
    if (rotation !== undefined) state.angle = rotation;
    stepStonePhysics([state], bounds, 0);
    render(state);
    start();
    return true;
  }

  function resize() {
    const width = field.clientWidth;
    const height = field.clientHeight;
    if (!width || !height) return;
    const scaleX = bounds.width ? width / bounds.width : 1;
    const scaleY = bounds.height ? height / bounds.height : 1;
    bounds.width = width;
    bounds.height = height;
    for (const state of states.values()) {
      state.size = getStoneSize(width, height, states.size);
      state.element.style.setProperty("--stone-size", `${state.size}px`);
      state.x *= scaleX;
      state.y *= scaleY;
      stepStonePhysics([state], bounds, 0);
      render(state);
    }
  }

  function onVisibilityChange() {
    if (document.hidden) stop();
    else start();
  }

  document.addEventListener("visibilitychange", onVisibilityChange);
  reducedMotion.addEventListener("change", () => reducedMotion.matches ? stop() : start());
  start();

  return {
    applyForce,
    pushStone,
    setStoneMotion,
    resize,
    setCollisionShape(id, shape) {
      const state = states.get(id);
      if (state) {
        state.collisionShape = shape;
        stepStonePhysics([state], bounds, 0);
        render(state);
      }
    },
    subscribe(listener) {
      frameListeners.add(listener);
      return () => frameListeners.delete(listener);
    },
    onCollision(listener) {
      collisionListeners.add(listener);
      return () => collisionListeners.delete(listener);
    },
    addStone(item) {
      if (states.has(item.stone.id)) return false;
      const state = createState(item);
      states.set(item.stone.id, state);
      render(state);
      start();
      return true;
    },
    removeStone(id) {
      states.delete(id);
      for (const key of collisionTimes.keys()) {
        if (key.split("|").includes(id)) collisionTimes.delete(key);
      }
    },
    destroy() {
      stop();
      document.removeEventListener("visibilitychange", onVisibilityChange);
      frameListeners.clear();
      collisionListeners.clear();
    },
  };
}
