import { supabase } from "./supabaseClient.js";
import { countCharacters } from "./supabase/functions/_shared/comment-rules.ts";
import { inspectGlb } from "./supabase/functions/_shared/glb-validation.ts";
import { SHAPE_LABELS, isStoneShape } from "./supabase/functions/_shared/stone-shapes.ts";

const loginPanel = document.getElementById("admin-login-panel");
const loginForm = document.getElementById("admin-login-form");
const loginButton = document.getElementById("admin-login-button");
const loginStatus = document.getElementById("admin-login-status");
const forgotPasswordButton = document.getElementById("admin-forgot-password");
const passwordRecoveryForm = document.getElementById("admin-password-recovery-form");
const passwordRecoveryButton = document.getElementById("admin-recovery-button");
const passwordRecoveryStatus = document.getElementById("admin-recovery-status");
const backToLoginButton = document.getElementById("admin-back-to-login");
const passwordUpdateForm = document.getElementById("admin-password-update-form");
const passwordUpdateButton = document.getElementById("admin-password-update-button");
const passwordUpdateStatus = document.getElementById("admin-password-update-status");
const signOutStatus = document.getElementById("admin-signout-status");
const dashboard = document.getElementById("admin-dashboard");
const list = document.getElementById("admin-stone-list");
const listStatus = document.getElementById("stone-list-status");
const count = document.getElementById("stone-count");
const searchInput = document.getElementById("admin-search");
const visibilityFilter = document.getElementById("admin-visibility-filter");
const shapeFilter = document.getElementById("admin-shape-filter");
const colorFilter = document.getElementById("admin-color-filter");
const selectVisibleCheckbox = document.getElementById("admin-select-visible");
const selectedCount = document.getElementById("admin-selected-count");
const bulkDeleteButton = document.getElementById("admin-bulk-delete-button");
const bulkDeleteStatus = document.getElementById("admin-bulk-delete-status");
const editorEmpty = document.getElementById("admin-editor-empty");
const editorForm = document.getElementById("admin-editor-form");
const preview = document.getElementById("admin-stone-preview");
const previewImage = document.getElementById("admin-preview-image");
const saveButton = document.getElementById("admin-save-button");
const saveStatus = document.getElementById("admin-save-status");
const deleteButton = document.getElementById("admin-delete-button");
const openCommentsButton = document.getElementById("admin-open-comments");
const backToStoneButton = document.getElementById("admin-back-to-stone");
const stoneCommentsPanel = document.getElementById("admin-stone-comments");
const commentsStoneTitle = document.getElementById("admin-comments-stone-title");
const commentSettingsForm = document.getElementById("comment-settings-form");
const commentSettingsSaveButton = document.getElementById("comment-settings-save");
const commentSettingsStatus = document.getElementById("comment-settings-status");
const commentTermAddForm = document.getElementById("comment-term-add-form");
const commentTermsList = document.getElementById("comment-terms-list");
const commentTermsStatus = document.getElementById("comment-terms-status");
const commentAliasAddForm = document.getElementById("comment-alias-add-form");
const commentAliasesList = document.getElementById("comment-aliases-list");
const commentAliasesStatus = document.getElementById("comment-aliases-status");
const commentAdminStatusFilter = document.getElementById("comment-admin-status-filter");
const adminCommentsList = document.getElementById("admin-comments-list");
const adminCommentsStatus = document.getElementById("admin-comments-status");
const modelUploadForm = document.getElementById("admin-model-upload-form");
const modelUploadButton = document.getElementById("admin-model-upload-button");
const modelStatus = document.getElementById("admin-model-status");
const modelList = document.getElementById("admin-model-list");

const MATERIAL_LABELS = { river: "溪石・霧灰", sand: "砂岩・暖米", slate: "頁岩・深墨" };

let stones = [];
let selectedStoneId = null;
let selectedStoneIds = new Set();
let imageObserver;
let signedUrls = new Map();
let passwordRecoveryInProgress = false;
let deletionInProgress = false;
let commentFilterTerms = [];
let commentAliases = [];
let adminComments = [];
let commentsRequestId = 0;
let stoneModels = [];

function setLoginMessage(message) {
  loginStatus.textContent = message;
}

function showLogin(message = "請使用已授權的創作者帳號登入。") {
  dashboard.hidden = true;
  loginPanel.hidden = false;
  loginForm.hidden = false;
  forgotPasswordButton.hidden = false;
  passwordRecoveryForm.hidden = true;
  passwordUpdateForm.hidden = true;
  setLoginMessage(message);
}

function showPasswordRecovery() {
  loginForm.hidden = true;
  forgotPasswordButton.hidden = true;
  passwordRecoveryForm.hidden = false;
  passwordUpdateForm.hidden = true;
  setLoginMessage("");
}

function showPasswordUpdate() {
  loginPanel.hidden = false;
  dashboard.hidden = true;
  loginForm.hidden = true;
  forgotPasswordButton.hidden = true;
  passwordRecoveryForm.hidden = true;
  passwordUpdateForm.hidden = false;
  setLoginMessage("");
}

async function loadCreator(session) {
  dashboard.hidden = true;
  loginPanel.hidden = false;
  setLoginMessage("正在驗證創作者權限……");

  const { data: profile, error } = await supabase
    .from("users")
    .select("role_key, is_active")
    .eq("id", session.user.id)
    .maybeSingle();

  if (error) {
    console.error("Could not verify creator authorization.", error);
    setLoginMessage("目前無法驗證帳號權限，請稍後再試。");
    return;
  }
  if (!profile?.is_active || profile.role_key !== "creator") {
    setLoginMessage("此帳號沒有創作者管理權限。請使用已授權的創作者帳號登入。");
    return;
  }

  loginPanel.hidden = true;
  dashboard.hidden = false;
  document.getElementById("creator-identity").textContent = "已以創作者身分登入";
  await Promise.all([
    loadStones().catch((error) => {
      console.error("Could not initialize creator stones.", error);
      listStatus.textContent = "無法讀取石頭資料，請稍後重新整理。";
    }),
    loadCommentTools().catch((error) => {
      console.error("Could not initialize creator comment tools.", error);
      commentSettingsStatus.textContent = "無法讀取留言設定，請稍後重新整理。";
      commentTermsStatus.textContent = "無法讀取敏感詞清單。";
      commentAliasesStatus.textContent = "無法讀取隨機署名詞庫。";
    }),
    loadStoneModels().catch((error) => {
      console.error("Could not initialize creator stone models.", error);
      modelStatus.textContent = "無法讀取模型庫，請稍後重新整理。";
    }),
  ]);
}

async function signOut() {
  const { error } = await supabase.auth.signOut();
  if (error) {
    console.error("Creator sign-out failed.", error);
    signOutStatus.textContent = "登出失敗，請重新整理頁面後再試。";
    return;
  }

  stones = [];
  stoneModels = [];
  selectedStoneId = null;
  commentsRequestId += 1;
  selectedStoneIds.clear();
  signOutStatus.textContent = "";
  showLogin();
}

async function getPreviewUrl(stoneId) {
  const cached = signedUrls.get(stoneId);
  if (cached && cached.expiresAt > Date.now()) return cached.url;
  signedUrls.delete(stoneId);

  const { data, error } = await supabase.functions.invoke("get-stone-asset", {
    body: { stoneId, assetType: "preview" },
  });
  if (error) throw error;
  if (typeof data?.url !== "string" || !data.url) {
    throw new Error("圖片服務未回傳有效的預覽網址。");
  }

  const expiresIn = Number.isFinite(data.expiresIn) ? data.expiresIn : 120;
  signedUrls.set(stoneId, {
    url: data.url,
    expiresAt: Date.now() + Math.max(0, expiresIn - 5) * 1000,
  });
  return data.url;
}

async function loadPreview(stoneId, image) {
  try {
    const url = await getPreviewUrl(stoneId);
    if (image.isConnected) image.src = url;
  } catch (error) {
    console.error("Could not load creator stone preview.", error);
    image.hidden = true;
  }
}

function filteredStones() {
  const query = searchInput.value.trim().toLocaleLowerCase();
  const visibility = visibilityFilter.value;
  const shape = shapeFilter.value;
  const color = colorFilter.value;

  return stones.filter((stone) => {
    if (visibility && stone.gallery_visibility !== visibility) return false;
    if (shape && stone.shape_key !== shape) return false;
    if (color && stone.material_key !== color) return false;
    if (!query) return true;
    return [stone.title, stone.public_text, stone.description, ...(stone.tags || [])]
      .filter(Boolean)
      .join(" ")
      .toLocaleLowerCase()
      .includes(query);
  });
}

function updateSelectionControls(visibleStones = filteredStones()) {
  const selectedVisibleCount = visibleStones
    .filter((stone) => selectedStoneIds.has(stone.id))
    .length;

  selectedCount.textContent = `已選 ${selectedStoneIds.size} 顆`;
  selectVisibleCheckbox.checked =
    visibleStones.length > 0 && selectedVisibleCount === visibleStones.length;
  selectVisibleCheckbox.indeterminate =
    selectedVisibleCount > 0 && selectedVisibleCount < visibleStones.length;
  selectVisibleCheckbox.disabled = deletionInProgress || visibleStones.length === 0;
  bulkDeleteButton.disabled = deletionInProgress || selectedStoneIds.size === 0;
  deleteButton.disabled = deletionInProgress || !selectedStoneId;

  list.querySelectorAll(".admin-stone-item > input").forEach((checkbox) => {
    checkbox.disabled = deletionInProgress;
  });
}

function renderList() {
  imageObserver?.disconnect();
  const visibleStones = filteredStones();
  count.textContent = `${visibleStones.length} / ${stones.length}`;
  updateSelectionControls(visibleStones);

  if (!visibleStones.length) {
    list.replaceChildren();
    listStatus.textContent = stones.length ? "沒有符合條件的石頭。" : "目前沒有已完成寄託的石頭。";
    return;
  }

  listStatus.textContent = "";
  imageObserver = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      imageObserver.unobserve(entry.target);
      loadPreview(entry.target.dataset.stoneId, entry.target);
    }
  }, { rootMargin: "120px" });

  const rows = visibleStones.map((stone) => {
    const row = document.createElement("article");
    row.className = "admin-stone-item";
    row.dataset.selected = String(selectedStoneIds.has(stone.id));

    const checkbox = document.createElement("input");
    checkbox.type = "checkbox";
    checkbox.checked = selectedStoneIds.has(stone.id);
    checkbox.disabled = deletionInProgress;
    checkbox.setAttribute("aria-label", `選取「${stone.title}」供批量刪除`);
    checkbox.addEventListener("change", () => {
      if (checkbox.checked) selectedStoneIds.add(stone.id);
      else selectedStoneIds.delete(stone.id);
      row.dataset.selected = String(checkbox.checked);
      bulkDeleteStatus.textContent = "";
      updateSelectionControls(visibleStones);
    });

    const button = document.createElement("button");
    button.type = "button";
    button.className = "admin-stone-open";
    button.setAttribute("aria-pressed", String(stone.id === selectedStoneId));

    const thumb = document.createElement("span");
    thumb.className = "admin-stone-thumb";
    thumb.dataset.material = stone.material_key;
    const image = document.createElement("img");
    image.alt = "";
    image.loading = "lazy";
    image.dataset.stoneId = stone.id;
    thumb.append(image);

    const copy = document.createElement("span");
    copy.className = "admin-stone-item-copy";
    const title = document.createElement("strong");
    title.textContent = stone.title;
    const meta = document.createElement("span");
    meta.textContent = `${SHAPE_LABELS[stone.shape_key] || "石頭"} ・ ${MATERIAL_LABELS[stone.material_key] || "未知質地"}`;
    copy.append(title, meta);

    const visibility = document.createElement("span");
    visibility.className = "admin-visibility-badge";
    visibility.dataset.visibility = stone.gallery_visibility;
    visibility.textContent = stone.gallery_visibility === "public" ? "公開" : "隱藏";

    button.append(thumb, copy, visibility);
    button.addEventListener("click", () => selectStone(stone.id));
    imageObserver.observe(image);
    row.append(checkbox, button);
    return row;
  });
  list.replaceChildren(...rows);
}

function selectStone(stoneId) {
  const stone = stones.find((item) => item.id === stoneId);
  if (!stone) return;

  if (selectedStoneId === stone.id) {
    stoneCommentsPanel.hidden = true;
    editorForm.hidden = false;
    return;
  }
  commentsRequestId += 1;
  selectedStoneId = stone.id;
  editorEmpty.hidden = true;
  editorForm.hidden = false;
  stoneCommentsPanel.hidden = true;
  editorForm.elements.title.value = stone.title;
  editorForm.elements.description.value = stone.description || "";
  editorForm.elements.public_text.value = stone.public_text || "";
  editorForm.elements.tags.value = (stone.tags || []).join(", ");
  editorForm.elements.gallery_visibility.value = stone.gallery_visibility;
  editorForm.elements.display_enabled.checked = stone.display_enabled;

  document.getElementById("stone-editor-heading-active").textContent = stone.title;
  document.getElementById("admin-stone-meta").textContent =
    `${SHAPE_LABELS[stone.shape_key] || "石頭"} ・ ${MATERIAL_LABELS[stone.material_key] || "未知質地"} ・ ${new Date(stone.completed_at).toLocaleDateString("zh-Hant")}`;
  document.getElementById("admin-stone-id").textContent = stone.id;
  preview.dataset.material = stone.material_key;
  previewImage.hidden = false;
  previewImage.removeAttribute("src");
  saveStatus.textContent = "";
  renderList();
  updateSelectionControls();

  loadPreview(stone.id, previewImage);
}

async function loadStones() {
  listStatus.textContent = "正在讀取石頭資料……";
  const { data, error } = await supabase
    .from("stones")
    .select("id, shape_key, material_key, title, description, public_text, tags, preview_path, drawing_path, gallery_visibility, display_enabled, completed_at")
    .order("completed_at", { ascending: false })
    .limit(200);

  if (error) {
    console.error("Could not load creator stones.", error);
    listStatus.textContent = "無法讀取石頭資料，請確認帳號權限後重新整理。";
    return;
  }

  stones = data || [];
  selectedStoneId = null;
  selectedStoneIds.clear();
  bulkDeleteStatus.textContent = "";
  editorForm.hidden = true;
  stoneCommentsPanel.hidden = true;
  commentsRequestId += 1;
  editorEmpty.hidden = false;
  renderList();
}

function adminTextElement(tag, className, text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  element.textContent = text;
  return element;
}

async function invokeModelManager(body) {
  const { data, error } = await supabase.functions.invoke("manage-stone-model", { body });
  if (error) {
    let message = error.message;
    if (error.context instanceof Response) {
      try {
        const responseBody = await error.context.clone().json();
        if (typeof responseBody?.error === "string") message = responseBody.error;
      } catch (parseError) {
        console.error("Could not read the model management error response.", parseError);
      }
    }
    throw new Error(message);
  }
  if (typeof data?.error === "string") throw new Error(data.error);
  return data;
}

async function loadStoneModels() {
  modelStatus.textContent = "正在讀取共用模型庫……";
  const { data, error } = await supabase
    .from("stone_models")
    .select("id, model_name, shape_key, asset_kind, asset_path, is_active, is_builtin, created_at")
    .order("sort_order", { ascending: true })
    .order("created_at", { ascending: true });

  if (error) {
    console.error("Could not load creator stone models.", error);
    modelStatus.textContent = "無法讀取模型庫，請確認模型庫 migration 已套用。";
    return;
  }
  stoneModels = data || [];
  renderStoneModels();
  modelStatus.textContent = stoneModels.length
    ? `共 ${stoneModels.length} 個模型；上傳模型會立即提供所有訪客使用。`
    : "目前沒有石頭模型。";
}

function renderStoneModels() {
  const rows = stoneModels.map((model) => {
    const row = document.createElement("article");
    row.className = "admin-model-item";
    row.dataset.active = String(model.is_active);

    const nameLabel = document.createElement("label");
    nameLabel.className = "admin-model-name";
    const nameCaption = adminTextElement("span", "", "模型名稱");
    const nameInput = document.createElement("input");
    nameInput.type = "text";
    nameInput.maxLength = 80;
    nameInput.value = model.model_name;
    nameInput.setAttribute("aria-label", `${model.model_name} 模型名稱`);
    nameLabel.append(nameCaption, nameInput);

    const shapeLabel = document.createElement("label");
    shapeLabel.className = "admin-model-shape";
    const shapeCaption = adminTextElement("span", "", "形狀分類");
    const shapeSelect = document.createElement("select");
    shapeSelect.setAttribute("aria-label", `${model.model_name} 形狀分類`);
    for (const [value, label] of Object.entries(SHAPE_LABELS)) {
      shapeSelect.add(new Option(label, value));
    }
    shapeSelect.value = model.shape_key;
    shapeLabel.append(shapeCaption, shapeSelect);

    const details = adminTextElement(
      "p",
      "admin-model-meta",
      `${model.asset_kind === "static" ? "內建模型" : "上傳模型"}・${model.is_active ? "使用中" : "已下架"}`,
    );
    const actions = document.createElement("div");
    actions.className = "admin-model-actions";
    const renameButton = adminTextElement("button", "text-button", "儲存模型資料");
    renameButton.type = "button";
    renameButton.addEventListener("click", async () => {
      renameButton.disabled = true;
      modelStatus.textContent = "正在更新模型資料……";
      try {
        await invokeModelManager({
          operation: "update",
          modelId: model.id,
          modelName: nameInput.value,
          shapeKey: shapeSelect.value,
        });
        await loadStoneModels();
        modelStatus.textContent = "模型資料已更新；新作品會使用更新後的分類。";
      } catch (error) {
        console.error("Stone model update request failed.", error);
        modelStatus.textContent = error instanceof Error ? error.message : "模型資料更新失敗。";
      } finally {
        renameButton.disabled = false;
      }
    });

    if (!model.is_active) {
      const restoreButton = adminTextElement("button", "text-button", "重新上架");
      restoreButton.type = "button";
      restoreButton.addEventListener("click", async () => {
        restoreButton.disabled = true;
        modelStatus.textContent = "正在重新上架模型……";
        try {
          await invokeModelManager({ operation: "activate", modelId: model.id });
          modelStatus.textContent = "模型已重新上架。";
          await loadStoneModels();
        } catch (error) {
          console.error("Stone model restore request failed.", error);
          modelStatus.textContent = error instanceof Error ? error.message : "模型重新上架失敗。";
        } finally {
          restoreButton.disabled = false;
        }
      });
      actions.append(restoreButton);
    }

    const removeButton = adminTextElement("button", "admin-delete-button", "刪除／下架");
    removeButton.type = "button";
    removeButton.addEventListener("click", async () => {
      const confirmed = window.confirm(
        `確定移除「${model.model_name}」嗎？若已有作品使用，模型會下架並保留；未被使用才會永久刪除。`,
      );
      if (!confirmed) return;
      removeButton.disabled = true;
      modelStatus.textContent = "正在檢查模型使用狀態……";
      try {
        const result = await invokeModelManager({ operation: "remove", modelId: model.id });
        modelStatus.textContent = result.archived
          ? `模型已下架，因已有 ${result.referencedCount} 件作品使用而保留檔案。`
          : "未使用的模型與檔案已永久刪除。";
        await loadStoneModels();
      } catch (error) {
        console.error("Stone model removal request failed.", error);
        modelStatus.textContent = error instanceof Error ? error.message : "模型刪除失敗。";
      } finally {
        removeButton.disabled = false;
      }
    });

    actions.append(renameButton, removeButton);
    row.append(nameLabel, shapeLabel, details, actions);
    return row;
  });
  modelList.replaceChildren(...rows);
}

modelUploadForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const file = modelUploadForm.elements.model_file.files?.[0];
  const modelName = modelUploadForm.elements.model_name.value.trim();
  const shapeKey = modelUploadForm.elements.shape_key.value;
  if (!file) {
    modelStatus.textContent = "請選擇一個 GLB 檔案。";
    return;
  }
  if (!isStoneShape(shapeKey)) {
    modelStatus.textContent = "請選擇有效的石頭形狀分類。";
    return;
  }

  let inspection;
  try {
    if (file.size > 5 * 1024 * 1024) throw new Error("GLB 檔案不得超過 5 MB。");
    inspection = inspectGlb(await file.arrayBuffer());
  } catch (error) {
    modelStatus.textContent = error instanceof Error ? error.message : "GLB 驗證失敗。";
    return;
  }

  modelUploadButton.disabled = true;
  modelStatus.textContent = `GLB 驗證通過（${inspection.triangleCount.toLocaleString("zh-Hant")} 個三角面），正在上傳……`;
  const assetPath = `uploads/${crypto.randomUUID()}.glb`;
  const { error: uploadError } = await supabase.storage
    .from("stone-models")
    .upload(assetPath, file, {
      contentType: "model/gltf-binary",
      upsert: false,
    });
  if (uploadError) {
    console.error("Stone model upload failed.", uploadError);
    modelStatus.textContent = "GLB 上傳失敗，請確認創作者權限及檔案大小後重試。";
    modelUploadButton.disabled = false;
    return;
  }

  try {
    await invokeModelManager({ operation: "register", modelName, assetPath, shapeKey });
    modelUploadForm.reset();
    modelStatus.textContent = "模型已加入共用模型庫，訪客重新載入選石頁後即可使用。";
    await loadStoneModels();
  } catch (error) {
    console.error("Stone model registration failed.", error);
    const { error: cleanupError } = await supabase.storage.from("stone-models").remove([assetPath]);
    if (cleanupError) console.error("Rejected GLB cleanup failed.", cleanupError);
    modelStatus.textContent = error instanceof Error ? error.message : "模型資料儲存失敗。";
  } finally {
    modelUploadButton.disabled = false;
  }
});

async function loadCommentSettings() {
  commentSettingsStatus.textContent = "正在讀取留言設定……";
  let data;
  let error;
  try {
    ({ data, error } = await supabase
      .from("comment_settings")
      .select("comment_max_length, author_name_max_length, blocked_prompt, rate_limit_max_attempts, rate_limit_window_minutes")
      .eq("singleton_id", true)
      .maybeSingle());
  } catch (requestError) {
    console.error("Could not request creator comment settings.", requestError);
    commentSettingsStatus.textContent = "無法連線讀取留言設定，請稍後再試。";
    return;
  }

  if (error || !data) {
    console.error("Could not load creator comment settings.", error);
    commentSettingsStatus.textContent = "無法讀取留言設定，請確認資料庫 migration 已套用。";
    return;
  }

  commentSettingsForm.elements.comment_max_length.value = data.comment_max_length;
  commentSettingsForm.elements.author_name_max_length.value = data.author_name_max_length;
  commentSettingsForm.elements.blocked_prompt.value = data.blocked_prompt;
  commentSettingsForm.elements.rate_limit_max_attempts.value = data.rate_limit_max_attempts;
  commentSettingsForm.elements.rate_limit_window_minutes.value = data.rate_limit_window_minutes;
  commentSettingsStatus.textContent = "";
}

async function loadCommentDictionaries() {
  let termsResult;
  let aliasesResult;
  try {
    [termsResult, aliasesResult] = await Promise.all([
      supabase.from("comment_filter_terms").select("term").order("term"),
      supabase.from("comment_aliases").select("alias").order("alias"),
    ]);
  } catch (requestError) {
    console.error("Could not request creator comment dictionaries.", requestError);
    commentTermsStatus.textContent = "無法連線讀取敏感詞清單。";
    commentAliasesStatus.textContent = "無法連線讀取隨機署名詞庫。";
    return false;
  }

  if (termsResult.error || aliasesResult.error) {
    console.error("Could not load creator comment dictionaries.", termsResult.error, aliasesResult.error);
    commentTermsStatus.textContent = "無法讀取敏感詞清單。";
    commentAliasesStatus.textContent = "無法讀取隨機署名詞庫。";
    return false;
  }

  commentFilterTerms = (termsResult.data || []).map((item) => item.term);
  commentAliases = (aliasesResult.data || []).map((item) => item.alias);
  commentTermsStatus.textContent = "";
  commentAliasesStatus.textContent = "";
  renderDictionaryList({
    container: commentTermsList,
    entries: commentFilterTerms,
    column: "term",
    table: "comment_filter_terms",
    maximumLength: 80,
    statusElement: commentTermsStatus,
  });
  renderDictionaryList({
    container: commentAliasesList,
    entries: commentAliases,
    column: "alias",
    table: "comment_aliases",
    maximumLength: 40,
    statusElement: commentAliasesStatus,
  });
  return true;
}

function renderDictionaryList({ container, entries, column, table, maximumLength, statusElement }) {
  const rows = entries.map((entry) => {
    const row = document.createElement("div");
    row.className = "admin-dictionary-entry";

    const label = document.createElement("label");
    const input = document.createElement("input");
    input.type = "text";
    input.value = entry;
    input.maxLength = maximumLength;
    input.setAttribute("aria-label", column === "term" ? "敏感詞" : "隨機署名");
    label.append(input);

    const saveButton = adminTextElement("button", "", "儲存");
    saveButton.type = "button";
    saveButton.addEventListener("click", () => {
      updateDictionaryEntry({
        table,
        column,
        originalValue: entry,
        newValue: input.value,
        maximumLength,
        statusElement,
      });
    });

    const deleteButtonElement = adminTextElement("button", "", "刪除");
    deleteButtonElement.type = "button";
    deleteButtonElement.addEventListener("click", () => {
      deleteDictionaryEntry({ table, column, value: entry, statusElement });
    });

    row.append(label, saveButton, deleteButtonElement);
    return row;
  });
  container.replaceChildren(...rows);
}

async function updateDictionaryEntry({ table, column, originalValue, newValue, maximumLength, statusElement }) {
  const normalizedValue = String(newValue).trim().normalize(column === "term" ? "NFKC" : "NFC");
  if (!normalizedValue || countCharacters(normalizedValue) > maximumLength) {
    statusElement.textContent = `內容不可空白，且不得超過 ${maximumLength} 個字元。`;
    return;
  }
  if (normalizedValue === originalValue) {
    statusElement.textContent = "內容沒有變更。";
    return;
  }

  let error;
  try {
    ({ error } = await supabase
      .from(table)
      .update({ [column]: normalizedValue })
      .eq(column, originalValue));
  } catch (requestError) {
    console.error("Could not request a comment dictionary update.", requestError);
    statusElement.textContent = "無法連線儲存，請稍後再試。";
    return;
  }
  if (error) {
    console.error("Could not update a comment dictionary entry.", error);
    statusElement.textContent = "儲存失敗，請確認內容未重複並重試。";
    return;
  }

  if (await loadCommentDictionaries()) statusElement.textContent = "已儲存。";
}

async function deleteDictionaryEntry({ table, column, value, statusElement }) {
  if (column === "alias" && commentAliases.length <= 1) {
    statusElement.textContent = "請至少保留一個隨機署名。";
    return;
  }
  let error;
  try {
    ({ error } = await supabase.from(table).delete().eq(column, value));
  } catch (requestError) {
    console.error("Could not request deletion of a comment dictionary entry.", requestError);
    statusElement.textContent = "無法連線刪除，請稍後再試。";
    return;
  }
  if (error) {
    console.error("Could not delete a comment dictionary entry.", error);
    statusElement.textContent = "刪除失敗，請確認權限與網路後重試。";
    return;
  }

  if (await loadCommentDictionaries()) statusElement.textContent = "已刪除。";
}

async function addDictionaryEntry({ form, table, column, maximumLength, statusElement }) {
  const value = String(new FormData(form).get(column) || "")
    .trim()
    .normalize(column === "term" ? "NFKC" : "NFC");
  if (!value || countCharacters(value) > maximumLength) {
    statusElement.textContent = `內容不可空白，且不得超過 ${maximumLength} 個字元。`;
    return;
  }

  let error;
  try {
    ({ error } = await supabase.from(table).insert({ [column]: value }));
  } catch (requestError) {
    console.error("Could not request a comment dictionary insert.", requestError);
    statusElement.textContent = "無法連線新增，請稍後再試。";
    return;
  }
  if (error) {
    console.error("Could not add a comment dictionary entry.", error);
    statusElement.textContent = "新增失敗，請確認內容未重複並重試。";
    return;
  }

  form.reset();
  if (await loadCommentDictionaries()) statusElement.textContent = "已新增。";
}

async function loadAdminComments() {
  const stoneId = selectedStoneId;
  if (!stoneId) return;
  const requestId = ++commentsRequestId;
  adminComments = [];
  adminCommentsStatus.textContent = "正在讀取留言……";
  adminCommentsList.replaceChildren();

  let data;
  let error;
  try {
    ({ data, error } = await supabase
      .from("comments")
      .select("id, stone_id, author_name, body, moderation_status, created_at")
      .eq("stone_id", stoneId)
      .order("created_at", { ascending: false })
      .limit(200));
  } catch (requestError) {
    if (requestId !== commentsRequestId) return;
    console.error("Could not request creator comments.", requestError);
    adminCommentsStatus.textContent = "無法連線讀取留言，請稍後再試。";
    return;
  }
  if (requestId !== commentsRequestId) return;
  if (error) {
    console.error("Could not load creator comments.", error);
    adminCommentsStatus.textContent = "無法讀取留言，請確認帳號權限與資料庫設定。";
    return;
  }

  adminComments = data || [];
  renderAdminComments();
}

function renderAdminComments() {
  const filter = commentAdminStatusFilter.value;
  const visibleComments = adminComments.filter((comment) =>
    !filter || comment.moderation_status === filter
  );
  const statusLabels = { approved: "公開", hidden: "已隱藏", pending: "待處理" };

  if (!adminComments.length) {
    adminCommentsStatus.textContent = "這顆石頭目前沒有留言。";
    adminCommentsList.replaceChildren();
    return;
  }
  if (!visibleComments.length) {
    adminCommentsStatus.textContent = "沒有符合狀態的留言。";
    adminCommentsList.replaceChildren();
    return;
  }

  const countMessage = adminComments.length === 200
    ? "顯示最近 200 則留言。"
    : `共 ${adminComments.length} 則留言。`;
  adminCommentsStatus.textContent = countMessage;
  const rows = visibleComments.map((comment) => {
    const row = document.createElement("article");
    row.className = "admin-comment-item";

    const header = document.createElement("header");
    const metadata = `${statusLabels[comment.moderation_status] || comment.moderation_status} ・ ${new Date(comment.created_at).toLocaleString("zh-Hant")}`;
    header.append(
      adminTextElement("span", "", comment.author_name),
      adminTextElement("span", "", metadata),
    );

    const content = adminTextElement("p", "", comment.body);
    const actions = document.createElement("div");
    actions.className = "admin-comment-actions";

    const visibilityButton = adminTextElement(
      "button",
      "",
      comment.moderation_status === "approved"
        ? "隱藏"
        : comment.moderation_status === "hidden"
          ? "恢復公開"
          : "設為公開",
    );
    visibilityButton.type = "button";
    visibilityButton.addEventListener("click", () => {
      updateCommentVisibility(comment, comment.moderation_status === "approved" ? "hidden" : "approved");
    });

    const deleteCommentButton = adminTextElement("button", "admin-delete-button", "刪除");
    deleteCommentButton.type = "button";
    deleteCommentButton.addEventListener("click", () => deleteAdminComment(comment));
    actions.append(visibilityButton, deleteCommentButton);
    row.append(header, content, actions);
    return row;
  });
  adminCommentsList.replaceChildren(...rows);
}

async function updateCommentVisibility(comment, moderationStatus) {
  let data;
  let error;
  try {
    ({ data, error } = await supabase
      .from("comments")
      .update({ moderation_status: moderationStatus })
      .eq("id", comment.id)
      .select("id, moderation_status")
      .maybeSingle());
  } catch (requestError) {
    console.error("Could not request comment visibility update.", requestError);
    if (selectedStoneId !== comment.stone_id) return;
    adminCommentsStatus.textContent = "無法連線更新留言狀態，請稍後再試。";
    return;
  }
  if (error || !data) {
    console.error("Could not update comment visibility.", error);
    if (selectedStoneId !== comment.stone_id) return;
    adminCommentsStatus.textContent = "留言狀態更新失敗，請確認權限後重試。";
    return;
  }

  if (selectedStoneId !== comment.stone_id) return;
  if (!stoneCommentsPanel.hidden) await loadAdminComments();
}

async function deleteAdminComment(comment) {
  if (!window.confirm("確定永久刪除這則留言嗎？此操作無法復原。")) return;
  let data;
  let error;
  try {
    ({ data, error } = await supabase
      .from("comments")
      .delete()
      .eq("id", comment.id)
      .select("id")
      .maybeSingle());
  } catch (requestError) {
    console.error("Could not request comment deletion.", requestError);
    if (selectedStoneId !== comment.stone_id) return;
    adminCommentsStatus.textContent = "無法連線刪除留言，請稍後再試。";
    return;
  }
  if (error || !data) {
    console.error("Could not delete creator comment.", error);
    if (selectedStoneId !== comment.stone_id) return;
    adminCommentsStatus.textContent = "留言刪除失敗，請確認權限後重試。";
    return;
  }

  if (selectedStoneId !== comment.stone_id) return;
  if (!stoneCommentsPanel.hidden) await loadAdminComments();
}

async function loadCommentTools() {
  await Promise.all([loadCommentSettings(), loadCommentDictionaries()]);
}

openCommentsButton.addEventListener("click", () => {
  const stone = stones.find((item) => item.id === selectedStoneId);
  if (!stone) return;
  commentsStoneTitle.textContent = stone.title;
  commentAdminStatusFilter.value = "";
  editorForm.hidden = true;
  stoneCommentsPanel.hidden = false;
  loadAdminComments();
});

backToStoneButton.addEventListener("click", () => {
  stoneCommentsPanel.hidden = true;
  editorForm.hidden = false;
});

commentSettingsForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const commentMaximum = Number(commentSettingsForm.elements.comment_max_length.value);
  const authorMaximum = Number(commentSettingsForm.elements.author_name_max_length.value);
  const blockedPrompt = String(commentSettingsForm.elements.blocked_prompt.value || "").trim();
  const rateLimitMaxAttempts = Number(commentSettingsForm.elements.rate_limit_max_attempts.value);
  const rateLimitWindowMinutes = Number(commentSettingsForm.elements.rate_limit_window_minutes.value);

  if (
    !Number.isInteger(commentMaximum) || commentMaximum < 1 || commentMaximum > 500 ||
    !Number.isInteger(authorMaximum) || authorMaximum < 1 || authorMaximum > 40 ||
    !blockedPrompt || countCharacters(blockedPrompt) > 120 ||
    !Number.isInteger(rateLimitMaxAttempts) || rateLimitMaxAttempts < 1 || rateLimitMaxAttempts > 1000 ||
    !Number.isInteger(rateLimitWindowMinutes) || rateLimitWindowMinutes < 1 || rateLimitWindowMinutes > 1440
  ) {
    commentSettingsStatus.textContent = "請確認字數、投稿頻率範圍與提示文字內容。";
    return;
  }

  commentSettingsSaveButton.disabled = true;
  commentSettingsStatus.textContent = "正在儲存留言設定……";
  let data;
  let error;
  try {
    ({ data, error } = await supabase
      .from("comment_settings")
      .update({
        comment_max_length: commentMaximum,
        author_name_max_length: authorMaximum,
        blocked_prompt: blockedPrompt,
        rate_limit_max_attempts: rateLimitMaxAttempts,
        rate_limit_window_minutes: rateLimitWindowMinutes,
      })
      .eq("singleton_id", true)
      .select("singleton_id")
      .maybeSingle());
  } catch (requestError) {
    console.error("Could not request creator comment settings update.", requestError);
    commentSettingsStatus.textContent = "無法連線儲存留言設定，請稍後再試。";
    commentSettingsSaveButton.disabled = false;
    return;
  }
  commentSettingsSaveButton.disabled = false;

  if (error || !data) {
    console.error("Could not save creator comment settings.", error);
    commentSettingsStatus.textContent = "儲存失敗，請確認權限與資料庫設定後重試。";
    return;
  }
  commentSettingsStatus.textContent = "留言設定已儲存。";
});

commentTermAddForm.addEventListener("submit", (event) => {
  event.preventDefault();
  addDictionaryEntry({
    form: commentTermAddForm,
    table: "comment_filter_terms",
    column: "term",
    maximumLength: 80,
    statusElement: commentTermsStatus,
  });
});

commentAliasAddForm.addEventListener("submit", (event) => {
  event.preventDefault();
  addDictionaryEntry({
    form: commentAliasAddForm,
    table: "comment_aliases",
    column: "alias",
    maximumLength: 40,
    statusElement: commentAliasesStatus,
  });
});

commentAdminStatusFilter.addEventListener("change", renderAdminComments);

function clearEditor() {
  selectedStoneId = null;
  commentsRequestId += 1;
  editorForm.reset();
  editorForm.hidden = true;
  stoneCommentsPanel.hidden = true;
  editorEmpty.hidden = false;
  document.getElementById("stone-editor-heading").textContent = "選擇一顆石頭";
  previewImage.removeAttribute("src");
}

async function deleteStones(stonesToDelete, statusElement) {
  const ids = [...new Set(stonesToDelete.map((stone) => stone.id))];
  if (!ids.length) return;

  deletionInProgress = true;
  statusElement.textContent = `正在刪除 ${ids.length} 顆石頭……`;
  updateSelectionControls();

  try {
    let data;
    let error;
    try {
      ({ data, error } = await supabase
        .from("stones")
        .delete()
        .in("id", ids)
        .select("id"));
    } catch (requestError) {
      console.error("Creator stone deletion request failed.", requestError);
      statusElement.textContent = "無法連線刪除石頭，請檢查網路後重試。";
      return;
    }

    if (error) {
      console.error("Creator stone deletion failed.", error);
      statusElement.textContent = "刪除失敗，請確認權限與網路後重試。";
      return;
    }

    const deletedIds = new Set((data || []).map((stone) => stone.id));
    if (!deletedIds.size) {
      statusElement.textContent = "沒有石頭被刪除，請重新整理後再試。";
      return;
    }

    const deletedStones = stonesToDelete.filter((stone) => deletedIds.has(stone.id));
    stones = stones.filter((stone) => !deletedIds.has(stone.id));
    for (const stoneId of deletedIds) {
      selectedStoneIds.delete(stoneId);
      signedUrls.delete(stoneId);
    }

    if (selectedStoneId && deletedIds.has(selectedStoneId)) clearEditor();
    renderList();

    const deletedSummary = deletedStones.length === ids.length
      ? `已刪除 ${deletedStones.length} 顆石頭、相關留言與收藏`
      : `已刪除 ${deletedStones.length} / ${ids.length} 顆石頭，請重新整理確認剩餘資料`;
    const assetPaths = [...new Set(
      deletedStones.flatMap((stone) => [stone.preview_path, stone.drawing_path].filter(Boolean)),
    )];

    if (assetPaths.length) {
      let storageError;
      try {
        ({ error: storageError } = await supabase.storage
          .from("stone-art")
          .remove(assetPaths));
      } catch (requestError) {
        console.error("Stones were deleted, but their storage cleanup request failed.", requestError);
        statusElement.textContent = `${deletedSummary}，但圖片清理失敗；請聯絡管理員清除儲存檔案。`;
        return;
      }

      if (storageError) {
        console.error("Stones were deleted, but their storage assets could not be removed.", storageError);
        statusElement.textContent = `${deletedSummary}，但圖片清理失敗；請聯絡管理員清除儲存檔案。`;
        return;
      }
    }

    statusElement.textContent = `${deletedSummary}，圖片也已清除。`;
  } finally {
    deletionInProgress = false;
    updateSelectionControls();
  }
}

loginForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  loginButton.disabled = true;
  setLoginMessage("正在登入……");

  const formData = new FormData(loginForm);
  const { data, error } = await supabase.auth.signInWithPassword({
    email: String(formData.get("email") || "").trim(),
    password: String(formData.get("password") || ""),
  });

  loginButton.disabled = false;
  if (error) {
    console.error("Creator sign-in failed.", error);
    setLoginMessage("登入失敗，請確認 Email 與密碼。");
    return;
  }
  if (!data.session) {
    setLoginMessage("登入服務沒有建立有效的工作階段，請重試。");
    return;
  }

  await loadCreator(data.session);
});

forgotPasswordButton.addEventListener("click", () => {
  passwordRecoveryForm.elements.email.value = loginForm.elements.email.value.trim();
  passwordRecoveryStatus.textContent = "";
  showPasswordRecovery();
});

backToLoginButton.addEventListener("click", () => {
  showLogin();
});

passwordRecoveryForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  passwordRecoveryButton.disabled = true;
  passwordRecoveryStatus.textContent = "正在寄送重設連結……";

  const email = String(new FormData(passwordRecoveryForm).get("email") || "").trim();
  const redirectTo = new URL("/admin.html?password-reset=1", window.location.origin).toString();
  let error;
  try {
    ({ error } = await supabase.auth.resetPasswordForEmail(email, { redirectTo }));
  } catch (requestError) {
    console.error("Password recovery request failed.", requestError);
    passwordRecoveryStatus.textContent = "無法連線寄送重設連結，請檢查網路後再試。";
    passwordRecoveryButton.disabled = false;
    return;
  }
  passwordRecoveryButton.disabled = false;

  if (error) {
    console.error("Password recovery email could not be sent.", error);
    passwordRecoveryStatus.textContent = error.message.toLowerCase().includes("rate limit")
      ? "寄信頻率已達上限，請稍後再試。"
      : `無法寄送重設連結：${error.message}`;
    return;
  }

  passwordRecoveryStatus.textContent = "重設連結已寄出，請查看收件匣及垃圾郵件。";
});

passwordUpdateForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const formData = new FormData(passwordUpdateForm);
  const password = String(formData.get("password") || "");
  const confirmation = String(formData.get("password_confirmation") || "");

  if (password.length < 8) {
    passwordUpdateStatus.textContent = "新密碼至少需要 8 個字元。";
    return;
  }
  if (password !== confirmation) {
    passwordUpdateStatus.textContent = "兩次輸入的密碼不一致。";
    return;
  }

  passwordUpdateButton.disabled = true;
  passwordUpdateStatus.textContent = "正在更新密碼……";
  let error;
  try {
    ({ error } = await supabase.auth.updateUser({ password }));
  } catch (requestError) {
    console.error("Password update request failed.", requestError);
    passwordUpdateStatus.textContent = "無法連線更新密碼，請檢查網路後再試。";
    passwordUpdateButton.disabled = false;
    return;
  }
  passwordUpdateButton.disabled = false;

  if (error) {
    console.error("Password update failed.", error);
    passwordUpdateStatus.textContent = `密碼更新失敗：${error.message}`;
    return;
  }

  window.history.replaceState(null, "", window.location.pathname);
  passwordUpdateForm.reset();
  let signOutError;
  try {
    ({ error: signOutError } = await supabase.auth.signOut());
  } catch (requestError) {
    console.error("Password was updated, but sign-out request failed.", requestError);
    showLogin("密碼已更新，但登出未完成；請重新整理後使用新密碼登入。");
    return;
  }
  if (signOutError) {
    console.error("Password was updated, but sign-out failed.", signOutError);
    showLogin("密碼已更新，但登出未完成；請重新整理後使用新密碼登入。");
    return;
  }

  showLogin("密碼已更新，請使用新密碼登入。");
});

editorForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const stone = stones.find((item) => item.id === selectedStoneId);
  if (!stone) return;

  const formData = new FormData(editorForm);
  const title = String(formData.get("title") || "").trim();
  const description = String(formData.get("description") || "").trim();
  const publicText = String(formData.get("public_text") || "").trim();
  const tags = String(formData.get("tags") || "")
    .split(/[,，\n]/)
    .map((tag) => tag.trim())
    .filter(Boolean);

  if (!title || title.length > 80 || description.length > 1200 || publicText.length > 500) {
    saveStatus.textContent = "請檢查欄位內容與長度限制。";
    return;
  }
  if (tags.length > 20) {
    saveStatus.textContent = "標籤最多只能設定 20 個。";
    return;
  }

  saveButton.disabled = true;
  saveStatus.textContent = "正在儲存……";
  const { data, error } = await supabase
    .from("stones")
    .update({
      title,
      description,
      public_text: publicText,
      tags,
      gallery_visibility: String(formData.get("gallery_visibility")),
      display_enabled: editorForm.elements.display_enabled.checked,
    })
    .eq("id", stone.id)
    .select("id, shape_key, material_key, title, description, public_text, tags, preview_path, drawing_path, gallery_visibility, display_enabled, completed_at")
    .single();
  saveButton.disabled = false;

  if (error) {
    console.error("Creator stone update failed.", error);
    saveStatus.textContent = "儲存失敗，請確認權限與網路後重試。";
    return;
  }

  stones = stones.map((item) => item.id === data.id ? data : item);
  document.getElementById("stone-editor-heading-active").textContent = data.title;
  saveStatus.textContent = "變更已儲存。";
  renderList();
});

deleteButton.addEventListener("click", async () => {
  const stone = stones.find((item) => item.id === selectedStoneId);
  if (!stone) return;

  const confirmed = window.confirm(
    `確定永久刪除「${stone.title}」嗎？相關留言與收藏也會一併移除，且無法復原。`,
  );
  if (!confirmed) return;

  await deleteStones([stone], listStatus);
});

document.getElementById("admin-signout").addEventListener("click", signOut);
searchInput.addEventListener("input", renderList);
visibilityFilter.addEventListener("change", renderList);
shapeFilter.addEventListener("change", renderList);
colorFilter.addEventListener("change", renderList);
selectVisibleCheckbox.addEventListener("change", () => {
  const visibleStones = filteredStones();
  for (const stone of visibleStones) {
    if (selectVisibleCheckbox.checked) selectedStoneIds.add(stone.id);
    else selectedStoneIds.delete(stone.id);
  }
  bulkDeleteStatus.textContent = "";
  renderList();
});
bulkDeleteButton.addEventListener("click", async () => {
  const selectedStones = stones.filter((stone) => selectedStoneIds.has(stone.id));
  if (!selectedStones.length) return;

  const names = selectedStones.slice(0, 5).map((stone) => `・${stone.title}`).join("\n");
  const remaining = selectedStones.length > 5 ? `\n・以及其他 ${selectedStones.length - 5} 顆` : "";
  const confirmed = window.confirm(
    `確定永久刪除選取的 ${selectedStones.length} 顆石頭嗎？\n${names}${remaining}\n\n相關留言、收藏與圖片也會一併移除，且無法復原。`,
  );
  if (!confirmed) return;

  await deleteStones(selectedStones, bulkDeleteStatus);
});

supabase.auth.onAuthStateChange((event) => {
  if (event === "PASSWORD_RECOVERY") {
    passwordRecoveryInProgress = true;
    showPasswordUpdate();
  }
});

async function initialize() {
  const { data, error } = await supabase.auth.getSession();
  if (error) {
    console.error("Could not restore the creator session.", error);
    showLogin("無法讀取登入狀態，請重新整理頁面。");
    return;
  }
  const isRecoveryRedirect = new URLSearchParams(window.location.search).get("password-reset") === "1";
  if (isRecoveryRedirect || passwordRecoveryInProgress) {
    if (!data.session) {
      showLogin("重設密碼連結無效或已過期，請重新寄送。");
      return;
    }
    showPasswordUpdate();
    return;
  }
  if (data.session) await loadCreator(data.session);
}

initialize();
