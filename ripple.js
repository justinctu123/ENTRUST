import "./ripple.css";

const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
const activeRipples = new Set();
const excludedTargets = "input, textarea, select, option, label, [contenteditable]:not([contenteditable='false']), #drawing-stage, .lab-stage";
const userAgent = navigator.userAgent;
// SVG backdrop filters are unreliable in WebKit and Firefox even when CSS.supports accepts them.
const supportsRefraction = /(?:Chrome|Chromium|Edg|OPR)\//.test(userAgent)
  && !/(?:iPhone|iPad|iPod)/.test(userAgent)
  && CSS.supports("backdrop-filter", 'url("#pondus-ripple-refraction")');
let pointer = null;

if (supportsRefraction) {
  const namespace = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(namespace, "svg");
  const filter = document.createElementNS(namespace, "filter");
  const noise = document.createElementNS(namespace, "feTurbulence");
  const displacement = document.createElementNS(namespace, "feDisplacementMap");
  const blur = document.createElementNS(namespace, "feGaussianBlur");
  svg.setAttribute("width", "0");
  svg.setAttribute("height", "0");
  svg.setAttribute("aria-hidden", "true");
  svg.style.position = "fixed";
  svg.style.pointerEvents = "none";
  filter.id = "pondus-ripple-refraction";
  noise.setAttribute("type", "fractalNoise");
  noise.setAttribute("baseFrequency", "0.018");
  noise.setAttribute("numOctaves", "1");
  noise.setAttribute("result", "noise");
  displacement.setAttribute("in", "SourceGraphic");
  displacement.setAttribute("in2", "noise");
  displacement.setAttribute("scale", "14");
  displacement.setAttribute("xChannelSelector", "R");
  displacement.setAttribute("yChannelSelector", "G");
  blur.setAttribute("stdDeviation", "1.5");
  filter.append(noise, displacement, blur);
  svg.append(filter);
  document.body.append(svg);
}

function removeRipple(ripple) {
  activeRipples.delete(ripple);
  ripple.remove();
}

function showRipple(x, y, target) {
  if (reducedMotion.matches) return;
  while (activeRipples.size >= 2) removeRipple(activeRipples.values().next().value);

  const radius = Math.max(
    Math.hypot(x, y),
    Math.hypot(window.innerWidth - x, y),
    Math.hypot(x, window.innerHeight - y),
    Math.hypot(window.innerWidth - x, window.innerHeight - y),
  ) * 1.12;
  const ripple = document.createElement("span");
  ripple.className = supportsRefraction ? "pondus-ripple pondus-ripple--refract" : "pondus-ripple";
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
