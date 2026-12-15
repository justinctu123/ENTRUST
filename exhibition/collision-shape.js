function cross(origin, a, b) {
  return (a.x - origin.x) * (b.y - origin.y) - (a.y - origin.y) * (b.x - origin.x);
}

export function collisionShapeFromPixels(pixels, width, height) {
  const points = [];
  for (let y = 0; y < height; y += 1) {
    let left = width;
    let right = -1;
    for (let x = 0; x < width; x += 1) {
      if (pixels[(y * width + x) * 4 + 3] > 32) {
        left = Math.min(left, x);
        right = x;
      }
    }
    if (right >= 0) {
      points.push({ x: left, y }, { x: right + 1, y });
      points.push({ x: left, y: y + 1 }, { x: right + 1, y: y + 1 });
    }
  }
  if (points.length < 3) throw new Error("石頭預覽圖沒有可見的碰撞輪廓。");

  points.sort((a, b) => a.x - b.x || a.y - b.y);
  const halfHull = (input) => {
    const hull = [];
    for (const point of input) {
      while (hull.length >= 2 && cross(hull.at(-2), hull.at(-1), point) <= 0) hull.pop();
      hull.push(point);
    }
    return hull;
  };
  const lower = halfHull(points);
  const upper = halfHull([...points].reverse());
  const scale = Math.min(1.4 / width, 1.05 / height);
  const vertices = lower.slice(0, -1).concat(upper.slice(0, -1)).map((point) => ({
    x: (point.x - width / 2) * scale,
    y: (point.y - height / 2) * scale,
  }));
  return {
    vertices,
    radius: Math.max(...vertices.map((point) => Math.hypot(point.x, point.y))),
  };
}

export function collisionShapeFromImage(image) {
  const scale = 128 / Math.max(image.naturalWidth, image.naturalHeight);
  const width = Math.max(1, Math.round(image.naturalWidth * scale));
  const height = Math.max(1, Math.round(image.naturalHeight * scale));
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) throw new Error("無法啟用石頭碰撞輪廓畫布。");
  context.drawImage(image, 0, 0, width, height);
  return collisionShapeFromPixels(context.getImageData(0, 0, width, height).data, width, height);
}
