import "./ripple.css";

const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
const activeRipples = new Set();
const excludedTargets = "input, textarea, select, option, label, [contenteditable]:not([contenteditable='false']), #drawing-stage, .lab-stage, .exhibition-stone";
let pointer = null;

function removeRipple(ripple) {
  activeRipples.delete(ripple);
  ripple.remove();
}

function showRipple(x, y, target) {
  if (reducedMotion.matches) return;
  while (activeRipples.size >= 1) removeRipple(activeRipples.values().next().value);

  const radius = Math.max(
    Math.hypot(x, y),
    Math.hypot(window.innerWidth - x, y),
    Math.hypot(x, window.innerHeight - y),
    Math.hypot(window.innerWidth - x, window.innerHeight - y),
  ) * 1.12;
  const ripple = document.createElement("span");
  ripple.className = "pondus-ripple";
  ripple.setAttribute("aria-hidden", "true");
  ripple.style.setProperty("--ripple-x", `${x}px`);
  ripple.style.setProperty("--ripple-y", `${y}px`);
  ripple.style.setProperty("--ripple-size", `${radius * 2}px`);
  ripple.addEventListener("animationend", () => removeRipple(ripple), { once: true });
  ripple.addEventListener("animationcancel", () => removeRipple(ripple), { once: true });
  const dialog = target.closest("dialog:modal");
  (dialog || document.body).append(ripple);
  activeRipples.add(ripple);
}

document.addEventListener("pointerdown", (event) => {
  if (
    reducedMotion.matches ||
    !event.isPrimary ||
    (event.pointerType === "mouse" && event.button !== 0) ||
    !(event.target instanceof Element) ||
    event.target.closest(excludedTargets)
  ) {
    pointer = null;
    return;
  }
  pointer = { id: event.pointerId, x: event.clientX, y: event.clientY, target: event.target, moved: false };
}, true);

document.addEventListener("pointermove", (event) => {
  if (pointer && event.pointerId === pointer.id && Math.hypot(event.clientX - pointer.x, event.clientY - pointer.y) > 8) {
    pointer.moved = true;
  }
}, true);

document.addEventListener("pointerup", (event) => {
  if (!pointer || event.pointerId !== pointer.id) return;
  const start = pointer;
  pointer = null;
  if (start.moved || Math.hypot(event.clientX - start.x, event.clientY - start.y) > 8) return;
  if (!start.target.isConnected) return;
  showRipple(event.clientX, event.clientY, start.target);
}, true);

document.addEventListener("pointercancel", (event) => {
  if (pointer?.id === event.pointerId) pointer = null;
}, true);

reducedMotion.addEventListener("change", (event) => {
  if (event.matches) {
    pointer = null;
    for (const ripple of activeRipples) removeRipple(ripple);
  }
});
