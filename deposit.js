import { ensureAnonymousSession, supabase } from "./supabaseClient.js";

const STONE_SHAPES = {
  smooth: [[8, 31], [18, 13], [40, 4], [63, 10], [83, 21], [94, 43], [89, 68], [73, 87], [49, 96], [27, 88], [10, 70], [3, 50]],
  angular: [[5, 34], [24, 8], [49, 14], [72, 2], [95, 31], [88, 65], [69, 91], [43, 82], [18, 95], [4, 68]],
  flat: [[4, 41], [19, 17], [45, 12], [70, 19], [94, 38], [91, 67], [72, 84], [39, 88], [13, 74]],
};

const MATERIAL_GRADIENTS = {
  river: ["#b4a991", "#a39781", "#827d70", "#676d65"],
  sand: ["#d6c6a9", "#aa9473", "#84765f"],
  slate: ["#818b88", "#515e5e", "#354345"],
};

function renderStoneImage(shape, material, strokes) {
  const width = 1024;
  const height = Math.round(width / 1.35);
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;

  const context = canvas.getContext("2d");
  if (!context) throw new Error("無法建立石頭圖片。");

  const points = STONE_SHAPES[shape];
  if (!points) throw new Error("石頭形狀無效。");

  context.beginPath();
  points.forEach(([x, y], index) => {
    const pointX = (x / 100) * width;
    const pointY = (y / 100) * height;
    if (index === 0) context.moveTo(pointX, pointY);
    else context.lineTo(pointX, pointY);
  });
  context.closePath();
  context.save();
  context.clip();

  const gradient = context.createLinearGradient(0, 0, width, height);
  MATERIAL_GRADIENTS[material].forEach((color, index, colors) => {
    gradient.addColorStop(index / (colors.length - 1), color);
  });
  context.fillStyle = gradient;
  context.fillRect(0, 0, width, height);

  const highlight = context.createRadialGradient(
    width * 0.34, height * 0.22, 0, width * 0.34, height * 0.22, width * 0.5,
  );
  highlight.addColorStop(0, "rgb(255 251 238 / 46%)");
  highlight.addColorStop(1, "rgb(255 251 238 / 0%)");
  context.fillStyle = highlight;
  context.fillRect(0, 0, width, height);

  for (const stroke of strokes) {
    const lineWidth = stroke.width * Math.min(width, height);
    context.strokeStyle = stroke.color;
    context.fillStyle = stroke.color;
    context.lineWidth = lineWidth;
    context.lineCap = "round";
    context.lineJoin = "round";

    const first = stroke.points[0];
    if (stroke.points.length === 1) {
      context.beginPath();
      context.arc(first.x * width, first.y * height, lineWidth / 2, 0, Math.PI * 2);
      context.fill();
      continue;
    }

    context.beginPath();
    context.moveTo(first.x * width, first.y * height);
    for (const point of stroke.points.slice(1)) {
      context.lineTo(point.x * width, point.y * height);
    }
    context.stroke();
  }
  context.restore();

  return canvas.toDataURL("image/png");
}

export async function completeDeposit({ shape, material, strokes, title, publicText }) {
  await ensureAnonymousSession();

  let imageData;
  try {
    imageData = renderStoneImage(shape, material, strokes);
  } catch (error) {
    throw new Error("無法讀取石頭繪圖，請重新整理後再試。", { cause: error });
  }

  const imageBase64 = imageData.split(",")[1];
  if (!imageBase64) throw new Error("石頭繪圖資料是空的。");

  const { data, error } = await supabase.functions.invoke("complete-deposit", {
    body: {
      shapeKey: shape,
      materialKey: material,
      imageType: "image/png",
      imageBase64,
      drawingData: { version: 1, strokes },
      title,
      description: "",
      publicText,
      galleryVisibility: "public",
    },
  });

  if (error) throw error;
  if (typeof data?.stone?.id !== "string") {
    throw new Error("寄託服務未回傳有效的石頭資料。");
  }

  return data.stone;
}
