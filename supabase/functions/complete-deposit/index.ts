import { createAdminClient } from "../_shared/admin.ts";
import { corsFor, jsonResponse, readJsonBody, requiredEnv } from "../_shared/http.ts";
import { consumeRateLimit } from "../_shared/rate-limit.ts";
import { isStoneShape } from "../_shared/stone-shapes.ts";

const MATERIALS = new Set(["river", "sand", "slate"]);
const MAX_IMAGE_BYTES = 3 * 1024 * 1024;
const MAX_BODY_BYTES = 5 * 1024 * 1024;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function cleanText(value: unknown, maxLength: number, fallback = "") {
  if (value === undefined || value === null) return fallback;
  if (typeof value !== "string") throw new Error("文字欄位格式不正確。");
  const text = value.normalize("NFC").replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "").trim();
  if (text.length > maxLength) throw new Error(`文字不得超過 ${maxLength} 個字元。`);
  return text;
}

function decodeImage(base64: unknown, contentType: unknown) {
  if (typeof base64 !== "string" || base64.length > MAX_BODY_BYTES) {
    throw new Error("石頭圖片缺失或檔案過大。");
  }
  if (contentType !== "image/png" && contentType !== "image/webp") {
    throw new Error("石頭圖片只接受 PNG 或 WebP 格式。");
  }

  let binary: string;
  try {
    binary = atob(base64);
  } catch {
    throw new Error("石頭圖片編碼格式不正確。");
  }

  if (!binary.length || binary.length > MAX_IMAGE_BYTES) {
    throw new Error("石頭圖片不得超過 3 MB。");
  }

  const bytes = Uint8Array.from(binary, (character) => character.charCodeAt(0));
  const isPng = contentType === "image/png" &&
    [137, 80, 78, 71, 13, 10, 26, 10].every((byte, index) => bytes[index] === byte);
  const isWebp = contentType === "image/webp" &&
    String.fromCharCode(...bytes.slice(0, 4)) === "RIFF" &&
    String.fromCharCode(...bytes.slice(8, 12)) === "WEBP";

  if (!isPng && !isWebp) throw new Error("圖片內容與檔案格式不符。");
  return bytes;
}

Deno.serve(async (request) => {
  const cors = corsFor(request);
  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: cors.headers });
  }
  if (!cors.allowed) return jsonResponse({ error: "不允許此來源呼叫。" }, 403, cors.headers);
  if (request.method !== "POST") {
    return jsonResponse({ error: "只接受 POST 請求。" }, 405, cors.headers);
  }

  const parsedBody = await readJsonBody(request, MAX_BODY_BYTES);
  if (!parsedBody.ok) {
    return jsonResponse({ error: parsedBody.error }, parsedBody.status, cors.headers);
  }
  const body: unknown = parsedBody.value;
  if (!isRecord(body)) return jsonResponse({ error: "請求資料格式不正確。" }, 400, cors.headers);

  let shape = body.shapeKey;
  const material = body.materialKey;
  const modelId = body.modelId;
  if (!isStoneShape(shape)) {
    return jsonResponse({ error: "石頭形狀選項無效。" }, 400, cors.headers);
  }
  if (typeof material !== "string" || !MATERIALS.has(material)) {
    return jsonResponse({ error: "石頭材質選項無效。" }, 400, cors.headers);
  }
  if (
    modelId !== undefined &&
    modelId !== null &&
    (
      typeof modelId !== "string" ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(modelId)
    )
  ) {
    return jsonResponse({ error: "石頭模型選項無效。" }, 400, cors.headers);
  }

  let title: string;
  let description: string;
  let publicText: string;
  let image: Uint8Array;
  try {
    title = cleanText(body.title, 80);
    description = cleanText(body.description, 1200);
    publicText = cleanText(body.publicText, 500);
    image = decodeImage(body.imageBase64, body.imageType);
  } catch (error) {
    const message = error instanceof Error ? error.message : "提交資料無效。";
    return jsonResponse({ error: message }, 400, cors.headers);
  }

  if (
    body.galleryVisibility !== undefined &&
    body.galleryVisibility !== "public" &&
    body.galleryVisibility !== "hidden"
  ) {
    return jsonResponse({ error: "公開狀態選項無效。" }, 400, cors.headers);
  }
  const galleryVisibility = body.galleryVisibility === "hidden" ? "hidden" : "public";

  let admin: ReturnType<typeof createAdminClient>;
  let rateLimit: Awaited<ReturnType<typeof consumeRateLimit>>;
  try {
    admin = createAdminClient();
    rateLimit = await consumeRateLimit(admin, request, "complete-deposit", 5, 3600);
    requiredEnv("SITE_ORIGIN");
  } catch (error) {
    console.error("Deposit service configuration is incomplete.", error);
    return jsonResponse({ error: "寄託服務尚未完成設定，請稍後再試。" }, 503, cors.headers);
  }
  if (rateLimit.unavailable) {
    return jsonResponse({ error: "目前無法驗證提交頻率，請稍後再試。" }, 503, cors.headers);
  }
  if (!rateLimit.allowed) {
    return jsonResponse({ error: "短時間內提交次數過多，請稍後再試。" }, 429, cors.headers);
  }

  if (typeof modelId === "string") {
    const { data: model, error: modelError } = await admin
      .from("stone_models")
      .select("id, is_active, shape_key")
      .eq("id", modelId)
      .maybeSingle();
    if (modelError) {
      console.error("Deposit model lookup failed.", modelError.message);
      return jsonResponse({ error: "石頭模型目前無法驗證，請稍後再試。" }, 503, cors.headers);
    }
    if (!model?.is_active) {
      return jsonResponse({ error: "這顆石頭已無法使用，請返回重新選擇。" }, 400, cors.headers);
    }
    if (!isStoneShape(model.shape_key)) {
      console.error("Deposit model has an invalid shape.", modelId);
      return jsonResponse({ error: "石頭模型分類無效，請聯絡創作者。" }, 503, cors.headers);
    }
    shape = model.shape_key;
  }

  const stoneId = crypto.randomUUID();
  const extension = body.imageType === "image/png" ? "png" : "webp";
  const previewPath = `${stoneId}/preview.${extension}`;
  const drawingPath = `${stoneId}/drawing.json`;
  const drawingData = body.drawingData;
  let drawingJson: string | null = null;
  if (drawingData !== undefined) {
    if (!isRecord(drawingData)) {
      return jsonResponse({ error: "繪圖資料格式不正確。" }, 400, cors.headers);
    }
    drawingJson = JSON.stringify(drawingData);
    if (new TextEncoder().encode(drawingJson).byteLength > 256 * 1024) {
      return jsonResponse({ error: "繪圖資料不得超過 256 KB。" }, 413, cors.headers);
    }
  }

  const storage = admin.storage.from("stone-art");
  const imageUpload = await storage.upload(previewPath, image, {
    contentType: body.imageType as string,
    upsert: false,
  });
  if (imageUpload.error) {
    console.error("Stone image upload failed.", imageUpload.error.message);
    return jsonResponse({ error: "石頭圖片上傳失敗，請稍後再試。" }, 502, cors.headers);
  }

  const uploadedPaths = [previewPath];
  if (drawingJson !== null) {
    const drawingUpload = await storage.upload(
      drawingPath,
      new Blob([drawingJson], { type: "application/json" }),
      { contentType: "application/json", upsert: false },
    );
    if (drawingUpload.error) {
      const cleanup = await storage.remove(uploadedPaths);
      if (cleanup.error) console.error("Orphan image cleanup failed.", cleanup.error.message);
      console.error("Stone drawing upload failed.", drawingUpload.error.message);
      return jsonResponse({ error: "繪圖資料上傳失敗，請稍後再試。" }, 502, cors.headers);
    }
    uploadedPaths.push(drawingPath);
  }

  if (!title) {
    const { data: generatedTitle, error: titleError } = await admin.rpc("next_unnamed_stone_title");
    if (titleError || typeof generatedTitle !== "string" || !generatedTitle) {
      const cleanup = await storage.remove(uploadedPaths);
      if (cleanup.error) console.error("Automatic title cleanup failed.", cleanup.error.message);
      console.error("Automatic stone title generation failed.", titleError?.message);
      return jsonResponse({ error: "作品編號目前無法產生，請稍後再試。" }, 503, cors.headers);
    }
    title = generatedTitle;
  }

  const { data, error } = await admin
    .from("stones")
    .insert({
      id: stoneId,
      model_id: typeof modelId === "string" ? modelId : null,
      shape_key: shape,
      material_key: material,
      title,
      description,
      public_text: publicText,
      preview_path: previewPath,
      drawing_path: drawingJson === null ? null : drawingPath,
      gallery_visibility: galleryVisibility,
      display_enabled: true,
      completed_at: new Date().toISOString(),
    })
    .select("id, title, completed_at, gallery_visibility")
    .single();

  if (error) {
    const cleanup = await storage.remove(uploadedPaths);
    if (cleanup.error) console.error("Orphan deposit cleanup failed.", cleanup.error.message);
    console.error("Completed stone record creation failed.", error.message);
    return jsonResponse({ error: "寄託資料儲存失敗，請稍後再試。" }, 502, cors.headers);
  }

  return jsonResponse({ stone: data }, 201, cors.headers);
});
