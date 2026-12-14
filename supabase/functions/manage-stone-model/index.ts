import { createAdminClient } from "../_shared/admin.ts";
import { corsFor, jsonResponse, readJsonBody } from "../_shared/http.ts";
import { inspectGlb } from "../_shared/glb-validation.ts";
import { isStoneShape } from "../_shared/stone-shapes.ts";

const MODEL_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const UPLOAD_PATH_PATTERN = /^uploads\/([0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})\.glb$/i;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function cleanModelName(value: unknown) {
  if (typeof value !== "string") throw new Error("模型名稱格式不正確。");
  const name = value.normalize("NFC").trim();
  if (!name || name.length > 80) throw new Error("模型名稱不可空白，且不得超過 80 個字元。");
  return name;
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

  const parsedBody = await readJsonBody(request, 8 * 1024);
  if (!parsedBody.ok) {
    return jsonResponse({ error: parsedBody.error }, parsedBody.status, cors.headers);
  }
  const body: unknown = parsedBody.value;
  if (!isRecord(body)) return jsonResponse({ error: "請求資料格式不正確。" }, 400, cors.headers);

  const authorization = request.headers.get("authorization");
  const token = authorization?.match(/^Bearer\s+(.+)$/i)?.[1];
  if (!token) return jsonResponse({ error: "請先登入創作者帳號。" }, 401, cors.headers);

  let admin: ReturnType<typeof createAdminClient>;
  try {
    admin = createAdminClient();
  } catch (error) {
    console.error("Stone model service configuration is incomplete.", error);
    return jsonResponse({ error: "模型管理服務尚未完成設定，請稍後再試。" }, 503, cors.headers);
  }

  const { data: authData, error: authError } = await admin.auth.getUser(token);
  if (authError || !authData.user) {
    return jsonResponse({ error: "登入狀態已失效，請重新登入。" }, 401, cors.headers);
  }
  const { data: profile, error: profileError } = await admin
    .from("users")
    .select("role_key, is_active")
    .eq("id", authData.user.id)
    .maybeSingle();
  if (profileError) {
    console.error("Stone model creator verification failed.", profileError.message);
    return jsonResponse({ error: "目前無法驗證創作者權限，請稍後再試。" }, 502, cors.headers);
  }
  if (!profile?.is_active || profile.role_key !== "creator") {
    return jsonResponse({ error: "此帳號沒有模型管理權限。" }, 403, cors.headers);
  }

  if (body.operation === "register") {
    const assetPath = body.assetPath;
    const shapeKey = body.shapeKey === undefined ? "smooth" : body.shapeKey;
    let modelName: string;
    if (typeof assetPath !== "string" || !UPLOAD_PATH_PATTERN.test(assetPath)) {
      return jsonResponse({ error: "模型檔案路徑格式不正確。" }, 400, cors.headers);
    }
    if (!isStoneShape(shapeKey)) {
      return jsonResponse({ error: "石頭形狀選項無效。" }, 400, cors.headers);
    }
    try {
      modelName = cleanModelName(body.modelName);
    } catch (error) {
      return jsonResponse({ error: error instanceof Error ? error.message : "模型名稱無效。" }, 400, cors.headers);
    }

    const { data: file, error: downloadError } = await admin.storage
      .from("stone-models")
      .download(assetPath);
    if (downloadError || !file) {
      console.error("Uploaded GLB could not be read for validation.", downloadError?.message);
      return jsonResponse({ error: "無法讀取上傳的 GLB，請重新上傳。" }, 400, cors.headers);
    }
    try {
      inspectGlb(await file.arrayBuffer());
    } catch (error) {
      return jsonResponse({
        error: error instanceof Error ? error.message : "GLB 模型驗證失敗。",
      }, 400, cors.headers);
    }

    const { data: model, error: insertError } = await admin
      .from("stone_models")
      .insert({
        model_name: modelName,
        shape_key: shapeKey,
        asset_kind: "storage",
        asset_path: assetPath,
        is_builtin: false,
        created_by: authData.user.id,
      })
      .select("id, model_name, shape_key, asset_kind, asset_path, is_active, is_builtin")
      .single();
    if (insertError) {
      console.error("Stone model record creation failed.", insertError.message);
      return jsonResponse({ error: "模型資料儲存失敗，請稍後再試。" }, 502, cors.headers);
    }
    return jsonResponse({ model }, 201, cors.headers);
  }

  const modelId = body.modelId;
  if (typeof modelId !== "string" || !MODEL_ID_PATTERN.test(modelId)) {
    return jsonResponse({ error: "模型識別碼格式不正確。" }, 400, cors.headers);
  }

  if (body.operation === "rename" || body.operation === "update") {
    let modelName: string;
    try {
      modelName = cleanModelName(body.modelName);
    } catch (error) {
      return jsonResponse({ error: error instanceof Error ? error.message : "模型名稱無效。" }, 400, cors.headers);
    }
    if (body.operation === "update" && !isStoneShape(body.shapeKey)) {
      return jsonResponse({ error: "石頭形狀選項無效。" }, 400, cors.headers);
    }
    const changes = body.operation === "update"
      ? { model_name: modelName, shape_key: body.shapeKey }
      : { model_name: modelName };
    const { data, error } = await admin
      .from("stone_models")
      .update(changes)
      .eq("id", modelId)
      .select("id, model_name, shape_key, asset_kind, asset_path, is_active, is_builtin")
      .maybeSingle();
    if (error) {
      console.error("Stone model update failed.", error.message);
      return jsonResponse({ error: "模型資料更新失敗，請稍後再試。" }, 502, cors.headers);
    }
    if (!data) return jsonResponse({ error: "找不到這個石頭模型。" }, 404, cors.headers);
    return jsonResponse({ model: data }, 200, cors.headers);
  }

  if (body.operation === "activate") {
    const { data, error } = await admin
      .from("stone_models")
      .update({ is_active: true })
      .eq("id", modelId)
      .select("id, model_name, asset_kind, asset_path, is_active, is_builtin")
      .maybeSingle();
    if (error) {
      console.error("Stone model reactivation failed.", error.message);
      return jsonResponse({ error: "模型重新上架失敗，請稍後再試。" }, 502, cors.headers);
    }
    if (!data) return jsonResponse({ error: "找不到這個石頭模型。" }, 404, cors.headers);
    return jsonResponse({ model: data }, 200, cors.headers);
  }

  if (body.operation === "remove") {
    const { data: model, error: modelError } = await admin
      .from("stone_models")
      .select("id, asset_kind, asset_path, is_active")
      .eq("id", modelId)
      .maybeSingle();
    if (modelError) {
      console.error("Stone model lookup failed.", modelError.message);
      return jsonResponse({ error: "模型資料讀取失敗，請稍後再試。" }, 502, cors.headers);
    }
    if (!model) return jsonResponse({ error: "找不到這個石頭模型。" }, 404, cors.headers);

    const { error: archiveError } = await admin
      .from("stone_models")
      .update({ is_active: false })
      .eq("id", modelId);
    if (archiveError) {
      console.error("Stone model archival failed.", archiveError.message);
      return jsonResponse({ error: "模型下架失敗，請稍後再試。" }, 502, cors.headers);
    }

    const { count, error: usageError } = await admin
      .from("stones")
      .select("id", { count: "exact", head: true })
      .eq("model_id", modelId);
    if (usageError) {
      console.error("Stone model usage lookup failed.", usageError.message);
      return jsonResponse({ error: "無法確認模型是否已被作品使用，模型已暫時下架，請稍後重試。" }, 502, cors.headers);
    }
    if ((count || 0) > 0) {
      return jsonResponse({ archived: true, referencedCount: count }, 200, cors.headers);
    }

    const { error: deleteError } = await admin
      .from("stone_models")
      .delete()
      .eq("id", modelId);
    if (deleteError) {
      console.error("Unused stone model deletion failed.", deleteError.message);
      return jsonResponse({
        error: "模型已下架，但永久刪除失敗；檔案仍保留，請稍後再試。",
      }, 409, cors.headers);
    }

    if (model.asset_kind === "storage") {
      const { error: storageError } = await admin.storage
        .from("stone-models")
        .remove([model.asset_path]);
      if (storageError) {
        console.error("Unused GLB cleanup failed.", storageError.message);
        return jsonResponse({
          error: "模型資料已移除，但 GLB 檔案清理失敗，請聯絡管理者檢查儲存空間。",
        }, 502, cors.headers);
      }
    }
    return jsonResponse({ archived: false, deleted: true }, 200, cors.headers);
  }

  return jsonResponse({ error: "模型管理操作無效。" }, 400, cors.headers);
});
