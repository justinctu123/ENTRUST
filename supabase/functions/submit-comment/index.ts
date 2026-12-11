import { createAdminClient } from "../_shared/admin.ts";
import {
  corsFor,
  getClientAddress,
  jsonResponse,
  readJsonBody,
  requiredEnv,
} from "../_shared/http.ts";
import { consumeRateLimit } from "../_shared/rate-limit.ts";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function cleanPlainText(value: unknown, maxLength: number, fallback = "") {
  if (value === undefined || value === null) return fallback;
  if (typeof value !== "string" || value.length > maxLength * 4) {
    throw new Error("留言欄位格式不正確。");
  }
  const text = value.normalize("NFC")
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "")
    .trim();
  if (text.length > maxLength) throw new Error(`內容不得超過 ${maxLength} 個字元。`);
  return text;
}

async function verifyTurnstile(token: string, remoteAddress: string | null) {
  const secret = requiredEnv("TURNSTILE_SECRET_KEY");
  const form = new FormData();
  form.set("secret", secret);
  form.set("response", token);
  if (remoteAddress) form.set("remoteip", remoteAddress);

  const response = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
    method: "POST",
    body: form,
  });
  if (!response.ok) {
    console.error("Turnstile verification endpoint returned an error.", response.status);
    return false;
  }
  const result: unknown = await response.json();
  if (!isRecord(result)) return false;

  const allowedHost = new URL(requiredEnv("SITE_ORIGIN")).hostname;
  return result.success === true && result.hostname === allowedHost;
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

  const parsedBody = await readJsonBody(request, 32 * 1024);
  if (!parsedBody.ok) {
    return jsonResponse({ error: parsedBody.error }, parsedBody.status, cors.headers);
  }
  const body: unknown = parsedBody.value;
  if (!isRecord(body)) return jsonResponse({ error: "請求資料格式不正確。" }, 400, cors.headers);

  const stoneId = body.stoneId;
  if (typeof stoneId !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(stoneId)) {
    return jsonResponse({ error: "石頭識別碼格式不正確。" }, 400, cors.headers);
  }

  let authorName: string;
  let commentBody: string;
  let captchaToken: string;
  try {
    authorName = cleanPlainText(body.authorName, 40, "訪客");
    commentBody = cleanPlainText(body.body, 500);
    captchaToken = cleanPlainText(body.captchaToken, 4096);
  } catch (error) {
    const message = error instanceof Error ? error.message : "留言內容無效。";
    return jsonResponse({ error: message }, 400, cors.headers);
  }

  if (!authorName) authorName = "訪客";
  if (!commentBody) return jsonResponse({ error: "留言內容不可空白。" }, 400, cors.headers);
  if (!captchaToken) return jsonResponse({ error: "請先完成防濫用驗證。" }, 400, cors.headers);

  let admin: ReturnType<typeof createAdminClient>;
  let rateLimit: Awaited<ReturnType<typeof consumeRateLimit>>;
  try {
    admin = createAdminClient();
    rateLimit = await consumeRateLimit(admin, request, "submit-comment", 5, 900);
  } catch (error) {
    console.error("Comment service configuration is incomplete.", error);
    return jsonResponse({ error: "留言服務尚未完成設定，請稍後再試。" }, 503, cors.headers);
  }
  if (rateLimit.unavailable) {
    return jsonResponse({ error: "目前無法驗證留言頻率，請稍後再試。" }, 503, cors.headers);
  }
  if (!rateLimit.allowed) {
    return jsonResponse({ error: "留言次數過多，請稍後再試。" }, 429, cors.headers);
  }

  let captchaValid: boolean;
  try {
    captchaValid = await verifyTurnstile(captchaToken, getClientAddress(request));
  } catch (error) {
    console.error("Turnstile verification could not run.", error);
    return jsonResponse({ error: "防濫用驗證服務暫時無法使用。" }, 503, cors.headers);
  }
  if (!captchaValid) {
    return jsonResponse({ error: "防濫用驗證未通過，請重試。" }, 400, cors.headers);
  }

  const { data: stone, error: stoneError } = await admin
    .from("stones")
    .select("id")
    .eq("id", stoneId)
    .eq("gallery_visibility", "public")
    .maybeSingle();

  if (stoneError) {
    console.error("Public stone lookup failed.", stoneError.message);
    return jsonResponse({ error: "目前無法確認石頭資料，請稍後再試。" }, 502, cors.headers);
  }
  if (!stone) return jsonResponse({ error: "找不到這顆公開石頭。" }, 404, cors.headers);

  const { data: comment, error: commentError } = await admin
    .from("comments")
    .insert({
      stone_id: stoneId,
      author_name: authorName,
      body: commentBody,
      moderation_status: "pending",
    })
    .select("id, moderation_status, created_at")
    .single();

  if (commentError) {
    console.error("Comment submission failed.", commentError.message);
    return jsonResponse({ error: "留言未能送出，請稍後再試。" }, 502, cors.headers);
  }

  return jsonResponse({ comment }, 201, cors.headers);
});
