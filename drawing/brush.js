function createRandom(stroke, state, key, seedOffset = 0) {
  const first = stroke.points[0];
  const colorSeed = [...stroke.color].reduce((value, character) => value * 31 + character.charCodeAt(0), 0);
  let seed = state[key] ?? (
    Math.floor(first.x * 65535) ^
    (Math.floor(first.y * 65535) << 16) ^
    Math.floor(stroke.width * 1_000_000) ^
    colorSeed ^
    seedOffset
  ) >>> 0;
  if (!seed) seed = 1;

  return () => {
    seed = (Math.imul(seed, 1_664_525) + 1_013_904_223) >>> 0;
    state[key] = seed;
    return seed / 4_294_967_296;
  };
}

function tracePath(context, points, width, height) {
  context.beginPath();
  context.moveTo(points[0].x * width, points[0].y * height);
  for (const point of points.slice(1)) {
    context.lineTo(point.x * width, point.y * height);
  }
}

function addBristle(context, x, y, directionX, directionY, normalX, normalY, offset, length, along) {
  const centerX = x + normalX * offset + directionX * along;
  const centerY = y + normalY * offset + directionY * along;
  context.moveTo(centerX - directionX * length / 2, centerY - directionY * length / 2);
  context.lineTo(centerX + directionX * length / 2, centerY + directionY * length / 2);
}

export function drawCrayonStroke(context, stroke, width, height, brushState = {}, { joinStart = false } = {}) {
  const lineWidth = stroke.width * Math.min(width, height);
  const points = stroke.points;
  const random = createRandom(stroke, brushState, "bristleSeed");

  context.save();
  context.strokeStyle = stroke.color;
  context.fillStyle = stroke.color;
  context.globalAlpha = 1;
  context.lineWidth = lineWidth;
  context.lineCap = "round";
  context.lineJoin = "round";

  if (points.length === 1) {
    context.beginPath();
    context.arc(points[0].x * width, points[0].y * height, lineWidth / 2, 0, Math.PI * 2);
    context.fill();
    context.restore();
    return;
  }

  tracePath(context, points, width, height);
  context.stroke();
  if (joinStart) {
    context.beginPath();
    context.arc(points[0].x * width, points[0].y * height, lineWidth / 2, 0, Math.PI * 2);
    context.fill();
  }

  const spacing = Math.max(3, lineWidth * 0.35);
  context.lineCap = "butt";
  context.lineWidth = Math.max(0.7, lineWidth * 0.1);
  context.beginPath();
  let distanceSinceBristle = brushState.bristleDistance ?? spacing * random();

  for (let index = 1; index < points.length; index += 1) {
    const start = points[index - 1];
    const end = points[index];
    const dx = (end.x - start.x) * width;
    const dy = (end.y - start.y) * height;
    const length = Math.hypot(dx, dy);
    if (!length) continue;

    const directionX = dx / length;
    const directionY = dy / length;
    const normalX = -directionY;
    const normalY = directionX;
    let distance = spacing - distanceSinceBristle;

    while (distance < length) {
      const progress = distance / length;
      const x = (start.x + (end.x - start.x) * progress) * width;
      const y = (start.y + (end.y - start.y) * progress) * height;
      const edgeOffset = (random() - 0.5) * lineWidth * 1.18;
      const alongOffset = (random() - 0.5) * spacing * 0.35;
      const bristleLength = spacing * (0.45 + random() * 1.35);
      addBristle(
        context,
        x,
        y,
        directionX,
        directionY,
        normalX,
        normalY,
        edgeOffset,
        bristleLength,
        alongOffset,
      );
      distance += spacing;
    }

    distanceSinceBristle = length - (distance - spacing);
  }
  brushState.bristleDistance = distanceSinceBristle;

  context.stroke();
  context.restore();
}
