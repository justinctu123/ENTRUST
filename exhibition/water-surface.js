// Bends the water pattern in place. Grain, tint and text stay in CSS, so if WebGL is
// unavailable the static CSS pattern behind the canvas simply remains visible.
const DEFAULT_AMPLITUDE = 10; // Maximum sway in CSS pixels.
const EASE_IN_SECONDS = 2.5;
const LIVE_CLASS = "has-live-water";

const VERTEX_SHADER = `
attribute vec2 position;
varying vec2 point;
void main() {
  point = vec2(position.x, -position.y) * 0.5 + 0.5;
  gl_Position = vec4(position, 0.0, 1.0);
}`;

// Standing waves (space * time) sway in place; travelling waves would make the surface drift.
const FRAGMENT_SHADER = `
precision highp float;
varying vec2 point;
uniform sampler2D pattern;
uniform vec2 size;
uniform vec2 cover;
uniform float time;
uniform float amplitude;
void main() {
  vec2 p = point * size;
  vec2 sway = vec2(
    0.55 * sin(p.y * 0.0135 + 0.4) * sin(time * 0.698)
      + 0.45 * sin((p.x * 0.6 + p.y) * 0.0105 + 2.1) * cos(time * 0.571),
    0.55 * sin(p.x * 0.0125 + 1.3) * cos(time * 0.661)
      + 0.45 * sin((p.x - p.y * 0.7) * 0.0095 + 0.7) * sin(time * 0.602)
  );
  vec2 uv = ((p + sway * amplitude) / size - 0.5) * cover + 0.5;
  gl_FragColor = texture2D(pattern, uv);
}`;

// Same framing as CSS "background-size: cover": the visible fraction of the image per axis.
export function coverScale(width, height, imageWidth, imageHeight) {
  const scale = Math.max(width / imageWidth, height / imageHeight);
  return [width / (imageWidth * scale), height / (imageHeight * scale)];
}

function createProgram(gl) {
  const program = gl.createProgram();
  for (const [type, source] of [[gl.VERTEX_SHADER, VERTEX_SHADER], [gl.FRAGMENT_SHADER, FRAGMENT_SHADER]]) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
    gl.deleteShader(shader);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS) && !gl.isContextLost()) {
    throw new Error(`水面動態著色器無法啟用：${gl.getProgramInfoLog(program)}`);
  }
  return program;
}

export function createWaterSurface(canvas, shell, { amplitude = DEFAULT_AMPLITUDE } = {}) {
  const gl = canvas.getContext("webgl", {
    alpha: true, antialias: false, depth: false, stencil: false, powerPreference: "low-power",
  });
  if (!gl) return null;

  let uniforms = null;
  let image = null;
  let imageUrl = "";
  let elapsed = 0;
  let width = 0;
  let height = 0;

  function setup() {
    const program = createProgram(gl);
    gl.useProgram(program);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const position = gl.getAttribLocation(program, "position");
    gl.enableVertexAttribArray(position);
    gl.vertexAttribPointer(position, 2, gl.FLOAT, false, 0, 0);
    gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    uniforms = Object.fromEntries(["size", "cover", "time", "amplitude"]
      .map((name) => [name, gl.getUniformLocation(program, name)]));
  }

  function applyLayout() {
    if (!uniforms || !image || !width || !height) return;
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.uniform2f(uniforms.size, width, height);
    gl.uniform2f(uniforms.cover, ...coverScale(width, height, image.naturalWidth, image.naturalHeight));
  }

  function upload() {
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
    applyLayout();
  }

  function loadImage() {
    const orientation = height >= width ? "portrait" : "landscape";
    const url = `/water-caustics-${orientation}.webp`;
    if (url === imageUrl) return;
    imageUrl = url;
    const next = new Image();
    next.onload = () => {
      if (url !== imageUrl) return;
      image = next;
      if (uniforms) upload();
    };
    next.onerror = () => {
      console.error("Could not load the water pattern.", url);
      if (url === imageUrl) imageUrl = "";
    };
    next.src = url;
  }

  function draw() {
    const ease = Math.min(1, elapsed / EASE_IN_SECONDS);
    gl.uniform1f(uniforms.time, elapsed);
    gl.uniform1f(uniforms.amplitude, amplitude * ease * ease * (3 - 2 * ease));
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  function resize() {
    width = canvas.clientWidth;
    height = canvas.clientHeight;
    if (!width || !height) return;
    // The pattern is soft, so phones can render at 1x to save battery.
    const pixelRatio = Math.min(window.devicePixelRatio || 1, Math.min(width, height) <= 600 ? 1 : 1.5);
    const pixelWidth = Math.round(width * pixelRatio);
    const pixelHeight = Math.round(height * pixelRatio);
    if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
      canvas.width = pixelWidth;
      canvas.height = pixelHeight;
    }
    loadImage();
    applyLayout();
    // Resizing clears the canvas; redraw now so the pattern does not flash or disappear.
    if (shell.classList.contains(LIVE_CLASS)) draw();
  }

  canvas.addEventListener("webglcontextlost", (event) => {
    event.preventDefault();
    uniforms = null;
    shell.classList.remove(LIVE_CLASS);
  });
  canvas.addEventListener("webglcontextrestored", () => {
    setup();
    if (image) upload();
  });

  setup();
  resize();

  return {
    resize,
    update(deltaSeconds) {
      if (!uniforms || !image || !width || !height) return;
      elapsed += deltaSeconds;
      draw();
      shell.classList.add(LIVE_CLASS);
    },
  };
}

// For pages without the exhibition's motion loop: animates only between start() and stop().
export function createWaterLoop(canvas, shell, options) {
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
  let surface;
  let running = false;
  let frameId = 0;
  let lastFrame = 0;

  function frame(now) {
    frameId = requestAnimationFrame(frame);
    // The small tolerance keeps a steady 30 fps on 60 Hz screens.
    if (lastFrame && now - lastFrame < 1000 / 30 - 2) return;
    const delta = lastFrame ? Math.min((now - lastFrame) / 1000, 0.08) : 0;
    lastFrame = now;
    surface.update(delta);
  }

  function refresh() {
    cancelAnimationFrame(frameId);
    frameId = 0;
    lastFrame = 0;
    if (!running || reducedMotion.matches) return;
    if (surface === undefined) {
      surface = null;
      try {
        surface = createWaterSurface(canvas, shell, options);
      } catch (error) {
        console.error("Could not animate the water surface.", error);
      }
      if (surface) new ResizeObserver(() => surface.resize()).observe(canvas);
    }
    if (surface) frameId = requestAnimationFrame(frame);
  }

  reducedMotion.addEventListener("change", refresh);
  return {
    start() {
      running = true;
      refresh();
    },
    stop() {
      running = false;
      refresh();
    },
  };
}
