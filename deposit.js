import { ensureAnonymousSession, supabase } from "./supabaseClient.js";

export async function completeDeposit({
  shape,
  material,
  modelId,
  previewDataUrl,
  drawingData,
  title,
  publicText,
}) {
  await ensureAnonymousSession();

  if (typeof modelId !== "string" || !modelId) {
    throw new Error("請重新選擇一顆石頭。");
  }
  if (typeof previewDataUrl !== "string" || !previewDataUrl.startsWith("data:image/png;base64,")) {
    throw new Error("石頭預覽圖片無效，請返回繪圖頁重新確認。");
  }
  const imageBase64 = previewDataUrl.slice("data:image/png;base64,".length);
  if (!imageBase64) throw new Error("石頭繪圖資料是空的。");

  const { data, error } = await supabase.functions.invoke("complete-deposit", {
    body: {
      shapeKey: shape,
      materialKey: material,
      modelId,
      imageType: "image/png",
      imageBase64,
      drawingData,
      title,
      description: "",
      publicText,
      galleryVisibility: "public",
    },
  });

  if (error) throw error;
  if (typeof data?.stone?.id !== "string" || typeof data?.stone?.title !== "string") {
    throw new Error("寄託服務未回傳有效的石頭資料。");
  }

  return data.stone;
}
