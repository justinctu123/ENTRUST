import { createAdminClient } from "../_shared/admin.ts";
import { corsFor, jsonResponse, readJsonBody } from "../_shared/http.ts";
import { consumeRateLimit } from "../_shared/rate-limit.ts";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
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

  const parsedBody = await readJsonBody(request, 4 * 1024);
  if (!parsedBody.ok) {
    return jsonResponse({ error: parsedBody.error }, parsedBody.status, cors.headers);
  }
  const body: unknown = parsedBody.value;
  if (!isRecord(body)) return jsonResponse({ error: "請求資料格式不正確。" }, 400, cors.headers);

  const stoneId = body.stoneId;
  const assetType = body.assetType ?? "preview";
  if (
    typeof stoneId !== "string" ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(stoneId)
  ) {
    return jsonResponse({ error: "石頭識別碼格式不正確。" }, 400, cors.headers);
  }
  if (assetType !== "preview" && assetType !== "drawing") {
    return jsonResponse({ error: "圖片類型無效。" }, 400, cors.headers);
  }

  let admin: ReturnType<typeof createAdminClient>;
  let rateLimit: Awaited<ReturnType<typeof consumeRateLimit>>;
  try {
    admin = createAdminClient();
    rateLimit = await consumeRateLimit(admin, request, "get-stone-asset", 180, 900);
  } catch (error) {
    console.error("Stone asset service configuration is incomplete.", error);
    return jsonResponse({ error: "圖片服務尚未完成設定，請稍後再試。" }, 503, cors.headers);
  }
  if (rateLimit.unavailable) {
    return jsonResponse({ error: "目前無法驗證圖片請求頻率，請稍後再試。" }, 503, cors.headers);
  }
  if (!rateLimit.allowed) {
    return jsonResponse({ error: "圖片請求次數過多，請稍後再試。" }, 429, cors.headers);
  }

  const { data: stone, error: stoneError } = await admin
    .from("stones")
    .select("preview_path, drawing_path, gallery_visibility, display_enabled")
    .eq("id", stoneId)
    .maybeSingle();

  if (stoneError) {
    console.error("Stone asset lookup failed.", stoneError.message);
    return jsonResponse({ error: "目前無法讀取石頭資料，請稍後再試。" }, 502, cors.headers);
  }
  if (!stone) return jsonResponse({ error: "找不到這顆石頭。" }, 404, cors.headers);

  const authorization = request.headers.get("authorization");
  const token = authorization?.match(/^Bearer\s+(.+)$/i)?.[1];
  let roleKey: string | null = null;
  if (token) {
    const { data: authData, error: authError } = await admin.auth.getUser(token);
    if (!authError && authData.user) {
      const { data: profile, error: profileError } = await admin
        .from("users")
        .select("role_key, is_active")
        .eq("id", authData.user.id)
        .maybeSingle();
      if (profileError) {
        console.error("Stone asset role lookup failed.", profileError.message);
        return jsonResponse({ error: "目前無法驗證存取權限，請稍後再試。" }, 502, cors.headers);
      }
      if (profile?.is_active) roleKey = profile.role_key;
    }
  }

  const isCreator = roleKey === "creator";
  const isDisplayDevice = roleKey === "display_device" && stone.display_enabled;
  const isPublicPreview = stone.gallery_visibility === "public" && assetType === "preview";
  const canRead = assetType === "drawing"
    ? isCreator
    : isPublicPreview || isCreator || isDisplayDevice;

  if (!canRead) return jsonResponse({ error: "找不到這張公開圖片。" }, 404, cors.headers);

  const path = assetType === "preview" ? stone.preview_path : stone.drawing_path;
  if (!path) return jsonResponse({ error: "這顆石頭沒有可用的繪圖資料。" }, 404, cors.headers);

  const { data: signedAsset, error: signedUrlError } = await admin
    .storage
    .from("stone-art")
    .createSignedUrl(path, 120);
  if (signedUrlError) {
    console.error("Stone asset URL creation failed.", signedUrlError.message);
    return jsonResponse({ error: "圖片暫時無法讀取，請稍後再試。" }, 502, cors.headers);
  }

  return jsonResponse({ url: signedAsset.signedUrl, expiresIn: 120 }, 200, cors.headers);
});
