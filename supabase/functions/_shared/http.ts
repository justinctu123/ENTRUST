export function corsFor(request: Request) {
  const origin = request.headers.get("origin");
  const allowedOrigin = Deno.env.get("SITE_ORIGIN");
  const allowed = Boolean(origin && allowedOrigin && origin === allowedOrigin);
  const headers: Record<string, string> = {
    "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Content-Type": "application/json",
    "Vary": "Origin",
  };

  if (allowed) headers["Access-Control-Allow-Origin"] = origin;
  return { allowed, headers };
}

export function jsonResponse(
  body: Record<string, unknown>,
  status: number,
  headers: Record<string, string>,
) {
  return new Response(JSON.stringify(body), { status, headers });
}

export async function readJsonBody(request: Request, maxBytes: number) {
  const contentType = request.headers.get("content-type")?.toLowerCase() ?? "";
  if (!contentType.includes("application/json")) {
    return { ok: false as const, status: 415, error: "請求格式必須是 JSON。" };
  }

  const declaredLength = Number(request.headers.get("content-length") || 0);
  if (declaredLength > maxBytes) {
    return { ok: false as const, status: 413, error: "提交內容超過允許大小。" };
  }

  const reader = request.body?.getReader();
  if (!reader) return { ok: false as const, status: 400, error: "請求內容不可為空。" };

  const chunks: Uint8Array[] = [];
  let totalBytes = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    totalBytes += value.byteLength;
    if (totalBytes > maxBytes) {
      await reader.cancel();
      return { ok: false as const, status: 413, error: "提交內容超過允許大小。" };
    }
    chunks.push(value);
  }

  const bytes = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }

  try {
    return { ok: true as const, value: JSON.parse(new TextDecoder().decode(bytes)) as unknown };
  } catch {
    return { ok: false as const, status: 400, error: "請求內容不是有效的 JSON。" };
  }
}

export function requiredEnv(name: string) {
  const value = Deno.env.get(name);
  if (!value) throw new Error(`Missing required environment variable: ${name}`);
  return value;
}

export function getClientAddress(request: Request) {
  const cloudflareAddress = request.headers.get("cf-connecting-ip");
  const forwardedAddress = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  return cloudflareAddress || forwardedAddress || null;
}
