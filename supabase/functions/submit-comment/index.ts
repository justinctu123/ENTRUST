import { createAdminClient } from "../_shared/admin.ts";
import {
  corsFor,
  getClientAddress,
  jsonResponse,
  readJsonBody,
  requiredEnv,
} from "../_shared/http.ts";
import { consumeRateLimit } from "../_shared/rate-limit.ts";
import { countCharacters, findBlockedTerm } from "../_shared/comment-rules.ts";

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
  if (countCharacters(text) > maxLength) throw new Error(`內容不得超過 ${maxLength} 個字元。`);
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
  let result: unknown;
  try {
    result = await response.json();
  } catch {
    console.error("Turnstile verification endpoint returned invalid JSON.", response.status);
    return false;
  }
  if (!isRecord(result)) {
    console.error("Turnstile verification endpoint returned an invalid response.", response.status);
    return false;
  }
  if (!response.ok || result.success !== true) {
    const knownCodes = [
      "missing-input-secret", "invalid-input-secret", "missing-input-response",
      "invalid-input-response", "bad-request", "timeout-or-duplicate", "internal-error",
    ];
    const codes = Array.isArray(result["error-codes"])
      ? result["error-codes"].filter((code: unknown): code is string =>
        typeof code === "string" && knownCodes.includes(code)
      )
      : [];
    console.error("Turnstile verification failed.", response.status, codes.length ? codes : ["unknown"]);
    return false;
  }

  const allowedHost = new URL(requiredEnv("SITE_ORIGIN")).hostname;
  if (result.hostname !== allowedHost) {
    console.error("Turnstile verification hostname did not match SITE_ORIGIN.");
    return false;
  }
  return true;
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
    authorName = cleanPlainText(body.authorName, 40);
    commentBody = cleanPlainText(body.body, 500);
    captchaToken = cleanPlainText(body.captchaToken, 4096);
  } catch (error) {
    const message = error instanceof Error ? error.message : "留言內容無效。";
    return jsonResponse({ error: message }, 400, cors.headers);
  }

  if (!commentBody) return jsonResponse({ error: "留言內容不可空白。" }, 400, cors.headers);
  if (!captchaToken) return jsonResponse({ error: "請先完成防濫用驗證。" }, 400, cors.headers);

  let admin: ReturnType<typeof createAdminClient>;
  try {
    admin = createAdminClient();
  } catch (error) {
    console.error("Comment service configuration is incomplete.", error);
    return jsonResponse({ error: "留言服務尚未完成設定，請稍後再試。" }, 503, cors.headers);
  }

  let settingsResult;
  try {
    settingsResult = await admin
      .from("comment_settings")
      .select("comment_max_length, author_name_max_length, blocked_prompt, rate_limit_max_attempts, rate_limit_window_minutes")
      .eq("singleton_id", true)
      .maybeSingle();
  } catch (error) {
    console.error("Comment settings could not be requested.", error);
    return jsonResponse({ error: "留言設定目前無法讀取，請稍後再試。" }, 503, cors.headers);
  }
  const { data: settings, error: settingsError } = settingsResult;
  if (settingsError || !settings) {
    console.error("Comment settings could not be loaded.", settingsError?.message);
    return jsonResponse({ error: "留言設定目前無法讀取，請稍後再試。" }, 503, cors.headers);
  }

  let rateLimit: Awaited<ReturnType<typeof consumeRateLimit>>;
  try {
    rateLimit = await consumeRateLimit(
      admin,
      request,
      "submit-comment",
      settings.rate_limit_max_attempts,
      settings.rate_limit_window_minutes * 60,
    );
  } catch (error) {
    console.error("Comment rate limit could not be checked.", error);
    return jsonResponse({ error: "目前無法驗證留言頻率，請稍後再試。" }, 503, cors.headers);
  }
  if (rateLimit.unavailable) {
    return jsonResponse({ error: "目前無法驗證留言頻率，請稍後再試。" }, 503, cors.headers);
  }
  if (!rateLimit.allowed) {
    return jsonResponse({ error: "留言次數過多，請稍後再試。" }, 429, cors.headers);
  }

  let filterResult;
  try {
    filterResult = await admin.from("comment_filter_terms").select("term");
  } catch (error) {
    console.error("Comment rules could not be requested.", error);
    return jsonResponse({ error: "留言設定目前無法讀取，請稍後再試。" }, 503, cors.headers);
  }
  const { data: filterRows, error: filterError } = filterResult;

  if (filterError) {
    console.error("Comment rules could not be loaded.", filterError.message);
    return jsonResponse({ error: "留言設定目前無法讀取，請稍後再試。" }, 503, cors.headers);
  }

  const blockedTerms = (filterRows || []).map((row) => row.term);
  if (countCharacters(commentBody) > settings.comment_max_length) {
    return jsonResponse(
      { error: `留言不得超過 ${settings.comment_max_length} 個字元。` },
      400,
      cors.headers,
    );
  }
  if (countCharacters(authorName) > settings.author_name_max_length) {
    return jsonResponse(
      { error: `署名不得超過 ${settings.author_name_max_length} 個字元。` },
      400,
      cors.headers,
    );
  }
  if (findBlockedTerm(commentBody, blockedTerms) || findBlockedTerm(authorName, blockedTerms)) {
    return jsonResponse({ error: settings.blocked_prompt }, 400, cors.headers);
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

  if (!authorName) {
    let aliases;
    let aliasesError;
    try {
      ({ data: aliases, error: aliasesError } = await admin
        .from("comment_aliases")
        .select("alias"));
    } catch (error) {
      console.error("Random comment aliases could not be requested.", error);
      return jsonResponse({ error: "隨機署名目前無法使用，請稍後再試。" }, 503, cors.headers);
    }

    if (aliasesError) {
      console.error("Random comment aliases could not be loaded.", aliasesError.message);
      return jsonResponse({ error: "隨機署名目前無法使用，請稍後再試。" }, 503, cors.headers);
    }

    const availableAliases = (aliases || [])
      .map((row) => row.alias)
      .filter((alias) =>
        countCharacters(alias) <= settings.author_name_max_length &&
        !findBlockedTerm(alias, blockedTerms)
      );
    if (!availableAliases.length) {
      return jsonResponse({ error: "目前沒有可用的隨機署名，請稍後再試。" }, 503, cors.headers);
    }
    authorName = availableAliases[Math.floor(Math.random() * availableAliases.length)];
  }

  const { data: comment, error: commentError } = await admin
    .from("comments")
    .insert({
      stone_id: stoneId,
      author_name: authorName,
      body: commentBody,
      moderation_status: "approved",
    })
    .select("id, author_name, body, moderation_status, created_at")
    .single();

  if (commentError) {
    console.error("Comment submission failed.", commentError.message);
    return jsonResponse({ error: "留言未能送出，請稍後再試。" }, 502, cors.headers);
  }

  return jsonResponse({ comment }, 201, cors.headers);
});
