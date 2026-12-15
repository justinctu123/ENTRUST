const MAX_RIPPLES = 12;

export function createWaterEffects(canvas, field, items) {
  const context = canvas.getContext("2d", { alpha: true });
  if (!context) throw new Error("無法啟用水面漣漪畫布。");

  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
  const ripples = [];
  const latestStates = new Map(items.map((item) => [item.stone.id, item]));
  let width = 0;
  let height = 0;
  let painted = false;

  function resize() {
    const bounds = field.getBoundingClientRect();
    width = bounds.width;
    height = bounds.height;
    const pixelRatio = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(width * pixelRatio);
    canvas.height = Math.round(height * pixelRatio);
    context.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
    painted = false;
  }

  function pulseAt(x, y, intensity = 0.4) {
    if (reducedMotion.matches || !width || !height) return;
    ripples.push({ x, y, intensity: Math.max(0.1, Math.min(1, intensity)), age: 0 });
    if (ripples.length > MAX_RIPPLES) ripples.shift();
  }

  function update(states, now, deltaSeconds) {
    if (!width || !height || reducedMotion.matches || document.hidden) return;
    latestStates.clear();
    for (const state of states) latestStates.set(state.id, state);
    if (!ripples.length && !painted) return;
    context.clearRect(0, 0, width, height);
    painted = ripples.length > 0;
    for (let index = ripples.length - 1; index >= 0; index -= 1) {
      const ripple = ripples[index];
      ripple.age += Math.min(deltaSeconds, 0.08);
      const progress = ripple.age / 2;
      if (progress >= 1) {
        ripples.splice(index, 1);
        continue;
      }
      const radius = (28 + ripple.intensity * 110) * (1 - (1 - progress) ** 2);
      const opacity = (1 - progress) * ripple.intensity * 0.32;
      context.save();
      context.translate(ripple.x, ripple.y);
      context.rotate(-0.08);
      context.scale(1, 0.78);
      context.beginPath();
      context.arc(0, 0, radius, 0, Math.PI * 2);
      context.strokeStyle = `rgba(255, 255, 255, ${opacity})`;
      context.lineWidth = 2;
      context.stroke();
      context.restore();
    }
  }

  resize();
  return {
    resize,
    update,
    addStone(id) {
      const item = items.find((entry) => entry.stone.id === id);
      if (item) latestStates.set(id, item);
    },
    removeStone(id) {
      latestStates.delete(id);
    },
    pulseAt,
    pulseStone(id, intensity = 0.55) {
      const state = latestStates.get(id);
      if (state) pulseAt(state.x, state.y, intensity);
    },
    destroy() {
      context.clearRect(0, 0, width, height);
      ripples.length = 0;
      latestStates.clear();
    },
  };
}
