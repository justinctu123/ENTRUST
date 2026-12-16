import { supabase } from "../supabaseClient.js";

const PAGE_SIZE = 100;
const previewUrls = new Map();
// Development only: /exhibition.html?test-stones shows local sample stones instead of real
// deposits. Vite removes this branch, including the sample images, from production builds.
const testStones = import.meta.env.DEV && new URLSearchParams(window.location.search).has("test-stones")
  ? import("../tests/fixtures/test-stones.js")
  : null;
const STONE_COLUMNS = "id, shape_key, material_key, title, public_text, completed_at";

export async function loadExhibitionStones(since = null) {
  if (testStones) return (await testStones).stones;
  const stones = [];

  for (let offset = 0; ; offset += PAGE_SIZE) {
    let query = supabase
      .from("stones")
      .select(STONE_COLUMNS)
      .eq("gallery_visibility", "public")
      .eq("display_enabled", true)
      .order("completed_at", { ascending: true })
      .order("id", { ascending: true });
    if (since) query = query.gte("completed_at", since);
    const { data, error } = await query
      .range(offset, offset + PAGE_SIZE - 1);

    if (error) throw error;
    stones.push(...(data || []));
    if (!data || data.length < PAGE_SIZE) break;
  }

  return stones;
}

export async function getStonePreviewUrl(stoneId) {
  if (testStones) return (await testStones).previewUrl(stoneId);
  const cached = previewUrls.get(stoneId);
  if (cached && cached.expiresAt > Date.now()) return cached.url;
  previewUrls.delete(stoneId);

  const { data, error } = await supabase.functions.invoke("get-stone-asset", {
    body: { stoneId, assetType: "preview" },
  });
  if (error) throw error;
  if (typeof data?.url !== "string" || !data.url) {
    throw new Error("圖片服務未回傳有效的預覽網址。");
  }

  const expiresIn = Number.isFinite(data.expiresIn) ? data.expiresIn : 120;
  previewUrls.set(stoneId, {
    url: data.url,
    expiresAt: Date.now() + Math.max(0, expiresIn - 5) * 1000,
  });
  return data.url;
}
