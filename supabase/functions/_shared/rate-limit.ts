import type { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";
import { getClientAddress, requiredEnv } from "./http.ts";

async function hashAddress(address: string) {
  const encoder = new TextEncoder();
  const secret = encoder.encode(requiredEnv("RATE_LIMIT_SECRET"));
  const key = await crypto.subtle.importKey(
    "raw",
    secret,
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const digest = await crypto.subtle.sign("HMAC", key, encoder.encode(address));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export async function consumeRateLimit(
  admin: SupabaseClient,
  request: Request,
  bucket: string,
  limit: number,
  windowSeconds: number,
) {
  const address = getClientAddress(request);
  if (!address) return { allowed: false, unavailable: true };

  const keyHash = await hashAddress(address);
  const { data, error } = await admin.rpc("consume_api_rate_limit", {
    p_key_hash: keyHash,
    p_bucket: bucket,
    p_limit: limit,
    p_window_seconds: windowSeconds,
  });

  if (error) {
    console.error("Rate-limit check failed.", error.message);
    return { allowed: false, unavailable: true };
  }
  return { allowed: data === true, unavailable: false };
}
