const BACKGROUND_PARTICLE_COUNT = 38;
const MAX_STONE_MOTES = 180;
const MAX_TRAIL_PARTICLES = 150;
const MAX_RIPPLES = 24;
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

function randomBetween(min, max) {
  return min + Math.random() * (max - min);
}

function makeBackgroundParticle(width, height) {
  return {
    x: Math.random() * width,
    y: Math.random() * height,
    vx: randomBetween(-2.2, 2.2),
    vy: randomBetween(-1.6, 1.6),
    radius: randomBetween(0.6, 1.7),
    opacity: randomBetween(0.08, 0.2),
    phase: randomBetween(0, Math.PI * 2),
  };
}

export function createWaterEffects(canvas, field, items) {
  const context = canvas.getContext("2d", { alpha: true });
  if (!context) throw new Error("無法啟用水面粒子畫布。");

  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
  const backgroundParticles = [];
  const trailParticles = [];
  const ripples = [];
  const stoneMotes = new Map();
  const lastRippleAt = new Map();
  const lastTrailAt = new Map();
  const proximityCooldowns = new Map();
  const latestStates = new Map(
    items.map((item) => [item.stone.id, { id: item.stone.id, x: item.x, y: item.y, vx: 0, vy: 0, size: item.size }]),
  );
  let width = 0;
  let height = 0;
  let pixelRatio = 1;
  let lastProximityCheck = 0;

  const moteCount = items.length
    ? Math.max(0, Math.min(2, Math.floor(MAX_STONE_MOTES / items.length)))
    : 0;

  function createMotes(count) {
    return Array.from({ length: count }, () => ({
      angle: randomBetween(0, Math.PI * 2),
      orbit: randomBetween(0.55, 0.82),
      speed: randomBetween(0.08, 0.22),
      radius: randomBetween(0.7, 1.6),
      phase: randomBetween(0, Math.PI * 2),
    }));
  }

  for (const item of items) {
    stoneMotes.set(item.stone.id, createMotes(moteCount));
    lastRippleAt.set(item.stone.id, randomBetween(-4500, -1200));
    lastTrailAt.set(item.stone.id, randomBetween(0, 900));
  }

  function resize() {
    const bounds = field.getBoundingClientRect();
    width = bounds.width;
    height = bounds.height;
    pixelRatio = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(width * pixelRatio);
    canvas.height = Math.round(height * pixelRatio);
    context.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
    context.clearRect(0, 0, width, height);
    backgroundParticles.length = 0;
    for (let index = 0; index < BACKGROUND_PARTICLE_COUNT; index += 1) {
      backgroundParticles.push(makeBackgroundParticle(width, height));
    }
  }

  function addRipple(x, y, intensity = 0.35) {
    if (!width || !height) return;
    const strength = clamp(intensity, 0.08, 1);
    ripples.push({
      x: clamp(x, 0, width),
      y: clamp(y, 0, height),
      age: 0,
      duration: 1.8 + strength * 0.8,
      maxRadius: 38 + strength * 100,
      opacity: 0.1 + strength * 0.15,
      phase: randomBetween(0, 0.4),
    });
    if (ripples.length > MAX_RIPPLES) ripples.shift();
  }

  function addTrailParticle(state, directionX, directionY, speed) {
    const spread = state.size * 0.22;
    trailParticles.push({
      x: state.x - directionX * spread + randomBetween(-4, 4),
      y: state.y - directionY * spread + randomBetween(-4, 4),
      vx: directionX * randomBetween(2, 7) + randomBetween(-2, 2),
      vy: directionY * randomBetween(2, 7) + randomBetween(-2, 2),
      radius: randomBetween(0.8, 2.2),
      opacity: clamp(0.08 + speed * 0.003, 0.08, 0.2),
      age: 0,
      duration: randomBetween(1.2, 2.6),
    });
    if (trailParticles.length > MAX_TRAIL_PARTICLES) trailParticles.shift();
  }

  function maybeCreateProximityRipples(states, now) {
    if (now - lastProximityCheck < 1800) return;
    lastProximityCheck = now;
    const cellSize = 220;
    const grid = new Map();

    for (const state of states) {
      const key = `${Math.floor(state.x / cellSize)}:${Math.floor(state.y / cellSize)}`;
      const cell = grid.get(key);
      if (cell) cell.push(state);
      else grid.set(key, [state]);
    }

    for (const state of states) {
      const cellX = Math.floor(state.x / cellSize);
      const cellY = Math.floor(state.y / cellSize);
      for (let x = cellX - 1; x <= cellX + 1; x += 1) {
        for (let y = cellY - 1; y <= cellY + 1; y += 1) {
          for (const nearby of grid.get(`${x}:${y}`) || []) {
            if (state.id >= nearby.id) continue;
            const distance = Math.hypot(state.x - nearby.x, state.y - nearby.y);
            if (distance > (state.size + nearby.size) * 0.48 + 24) continue;

            const key = `${state.id}|${nearby.id}`;
            if (now - (proximityCooldowns.get(key) || 0) < 5000) continue;
            proximityCooldowns.set(key, now);
            addRipple((state.x + nearby.x) / 2, (state.y + nearby.y) / 2, 0.16);
          }
        }
      }
    }

    for (const [key, time] of proximityCooldowns) {
      if (now - time > 30000) proximityCooldowns.delete(key);
    }
  }

  function drawBackground(deltaSeconds, now) {
    for (const particle of backgroundParticles) {
      particle.x += particle.vx * deltaSeconds;
      particle.y += particle.vy * deltaSeconds;
      if (particle.x < -3) particle.x = width + 3;
      if (particle.x > width + 3) particle.x = -3;
      if (particle.y < -3) particle.y = height + 3;
      if (particle.y > height + 3) particle.y = -3;

      const breathe = 0.72 + Math.sin(now * 0.00022 + particle.phase) * 0.28;
      context.beginPath();
      context.fillStyle = `rgba(255, 255, 255, ${particle.opacity * breathe})`;
      context.arc(particle.x, particle.y, particle.radius, 0, Math.PI * 2);
      context.fill();
    }
  }

  function drawStoneMotes(states, deltaSeconds, now) {
    for (const state of states) {
      const motes = stoneMotes.get(state.id) || [];
      for (const mote of motes) {
        mote.angle += mote.speed * deltaSeconds;
        const distance = state.size * mote.orbit;
        const x = state.x + Math.cos(mote.angle) * distance;
        const y = state.y + Math.sin(mote.angle) * distance * 0.7;
        const breathe = 0.6 + Math.sin(now * 0.00035 + mote.phase) * 0.4;
        context.beginPath();
        context.fillStyle = `rgba(255, 255, 244, ${0.1 * breathe})`;
        context.arc(x, y, mote.radius, 0, Math.PI * 2);
        context.fill();
      }
    }
  }

  function drawRipples(deltaSeconds) {
    for (let index = ripples.length - 1; index >= 0; index -= 1) {
      const ripple = ripples[index];
      ripple.age += deltaSeconds;
      const progress = ripple.age / ripple.duration;
      if (progress >= 1) {
        ripples.splice(index, 1);
        continue;
      }

      const fade = (1 - progress) ** 1.45;
      const radius = ripple.maxRadius * progress;
      context.save();
      context.translate(ripple.x, ripple.y);
      context.scale(1, 0.68 + ripple.phase);
      context.beginPath();
      context.strokeStyle = `rgba(255, 255, 255, ${ripple.opacity * fade})`;
      context.lineWidth = 1.4;
      context.arc(0, 0, radius, 0, Math.PI * 2);
      context.stroke();
      context.beginPath();
      context.strokeStyle = `rgba(118, 157, 157, ${ripple.opacity * fade * 0.55})`;
      context.lineWidth = 0.8;
      context.arc(0, 0, Math.max(0, radius - 7), 0, Math.PI * 2);
      context.stroke();
      context.restore();
    }
  }

  function drawTrailParticles(deltaSeconds) {
    for (let index = trailParticles.length - 1; index >= 0; index -= 1) {
      const particle = trailParticles[index];
      particle.age += deltaSeconds;
      if (particle.age >= particle.duration) {
        trailParticles.splice(index, 1);
        continue;
      }
      particle.x += particle.vx * deltaSeconds;
      particle.y += particle.vy * deltaSeconds;
      const fade = 1 - particle.age / particle.duration;
      context.beginPath();
      context.fillStyle = `rgba(255, 255, 244, ${particle.opacity * fade})`;
      context.arc(particle.x, particle.y, particle.radius * fade, 0, Math.PI * 2);
      context.fill();
    }
  }

  function update(states, now, deltaSeconds) {
    if (!width || !height || reducedMotion.matches || document.hidden) return;
    const delta = Math.min(deltaSeconds, 0.08);
    const statesById = new Map(states.map((state) => [state.id, state]));
    latestStates.clear();

    for (const state of states) {
      latestStates.set(state.id, state);
      const speed = Math.hypot(state.vx, state.vy);
      const lastRipple = lastRippleAt.get(state.id) || 0;
      if (speed > 0.65 && now - lastRipple > 4200) {
        addRipple(state.x, state.y, clamp(speed / 40, 0.12, 0.42));
        lastRippleAt.set(state.id, now);
      }

      const lastTrail = lastTrailAt.get(state.id) || 0;
      if (speed > 0.5 && now - lastTrail > clamp(1000 - speed * 14, 420, 900)) {
        const directionX = state.vx / speed;
        const directionY = state.vy / speed;
        const particleCount = speed > 22 ? 2 : 1;
        for (let index = 0; index < particleCount; index += 1) {
          addTrailParticle(state, directionX, directionY, speed);
        }
        lastTrailAt.set(state.id, now);
      }
    }

    maybeCreateProximityRipples(states, now);
    context.clearRect(0, 0, width, height);
    drawBackground(delta, now);
    drawStoneMotes(statesById.values(), delta, now);
    drawRipples(delta);
    drawTrailParticles(delta);
  }

  resize();

  return {
    resize,
    update,
    addStone(stoneId) {
      if (stoneMotes.has(stoneId)) return;
      const currentMoteCount = [...stoneMotes.values()]
        .reduce((total, motes) => total + motes.length, 0);
      const count = Math.min(2, Math.max(0, MAX_STONE_MOTES - currentMoteCount));
      stoneMotes.set(stoneId, createMotes(count));
      lastRippleAt.set(stoneId, randomBetween(-4500, -1200));
      lastTrailAt.set(stoneId, randomBetween(0, 900));
    },
    removeStone(stoneId) {
      stoneMotes.delete(stoneId);
      lastRippleAt.delete(stoneId);
      lastTrailAt.delete(stoneId);
      latestStates.delete(stoneId);
      for (const key of proximityCooldowns.keys()) {
        if (key.split("|").includes(stoneId)) proximityCooldowns.delete(key);
      }
    },
    pulseStone(stoneId, intensity = 0.55) {
      const state = latestStates.get(stoneId);
      if (!state) return;
      addRipple(state.x, state.y, intensity);
      const speed = Math.hypot(state.vx, state.vy);
      const directionX = speed ? state.vx / speed : randomBetween(-1, 1);
      const directionY = speed ? state.vy / speed : randomBetween(-1, 1);
      for (let index = 0; index < 5; index += 1) {
        addTrailParticle(state, directionX, directionY, 20 + intensity * 20);
      }
    },
    pulseAt(x, y, intensity = 0.4, direction = { x: 0, y: 0 }) {
      addRipple(x, y, intensity);
      const virtualState = { x, y, size: 60 };
      for (let index = 0; index < 8; index += 1) {
        addTrailParticle(virtualState, direction.x, direction.y, 20 + intensity * 20);
      }
    },
    destroy() {
      context.clearRect(0, 0, width, height);
      backgroundParticles.length = 0;
      trailParticles.length = 0;
      ripples.length = 0;
      stoneMotes.clear();
      latestStates.clear();
    },
  };
}
