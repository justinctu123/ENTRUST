import { supabase } from "../supabaseClient.js";

const PAGE_SIZE = 100;
const previewUrls = new Map();

export async function loadExhibitionStones() {
  const stones = [];

  for (let offset = 0; ; offset += PAGE_SIZE) {
    const { data, error } = await supabase
      .from("stones")
      .select("id, shape_key, material_key, base_color, title, public_text, gallery_visibility, display_enabled, completed_at")
      .eq("gallery_visibility", "public")
      .eq("display_enabled", true)
      .order("completed_at", { ascending: true })
      .range(offset, offset + PAGE_SIZE - 1);

    if (error) throw error;
    stones.push(...(data || []));
    if (!data || data.length < PAGE_SIZE) break;
  }

  return stones;
}

export async function getStonePreviewUrl(stoneId) {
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
