import { supabase } from "./supabaseClient.js";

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

const SHAPE_LABELS = { smooth: "圓潤", angular: "稜角", flat: "扁平" };
const MATERIAL_LABELS = { river: "溪石・霧灰", sand: "砂岩・暖米", slate: "頁岩・深墨" };

let stones = [];
let selectedStoneId = null;
let selectedStoneIds = new Set();
let imageObserver;
let signedUrls = new Map();
let passwordRecoveryInProgress = false;
let deletionInProgress = false;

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
  await loadStones();
}

async function signOut() {
  const { error } = await supabase.auth.signOut();
  if (error) {
    console.error("Creator sign-out failed.", error);
    signOutStatus.textContent = "登出失敗，請重新整理頁面後再試。";
    return;
  }

  stones = [];
  selectedStoneId = null;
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

  selectedStoneId = stone.id;
  editorEmpty.hidden = true;
  editorForm.hidden = false;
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
  editorEmpty.hidden = false;
  renderList();
}

function clearEditor() {
  selectedStoneId = null;
  editorForm.reset();
  editorForm.hidden = true;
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
