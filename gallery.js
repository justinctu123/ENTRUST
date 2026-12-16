import { supabase } from "./supabaseClient.js";
import { countCharacters, findBlockedTerm } from "./supabase/functions/_shared/comment-rules.ts";

// Development only: /gallery.html?test-stones shows local sample stones and comments instead of
// real ones. Vite removes this branch, including the samples, from production builds.
const pageParams = new URLSearchParams(window.location.search);
const testStones = import.meta.env.DEV && (
  pageParams.has("test-stones") || pageParams.get("stone")?.startsWith("00000000-0000-4000-8000-")
)
  ? import("./tests/fixtures/test-stones.js")
  : null;
const PAGE_SIZE = 24;
const STONE_COLUMNS = "id, shape_key, material_key, title, public_text, tags, completed_at";
const SHAPE_LABELS = { smooth: "圓潤", angular: "稜角", flat: "扁平" };
const MATERIAL_LABELS = { river: "溪石・霧灰", sand: "砂岩・暖米", slate: "頁岩・深墨" };
const COLOR_LABELS = { river: "霧灰", sand: "暖米", slate: "深墨" };

const filters = document.getElementById("gallery-filters");
const searchInput = filters.elements.search;
const shapeFilter = filters.elements.shape;
const colorFilter = filters.elements.color;
const status = document.getElementById("gallery-status");
const count = document.getElementById("gallery-count");
const grid = document.getElementById("gallery-grid");
const pagination = document.getElementById("gallery-pagination");
const previousButton = document.getElementById("page-previous");
const nextButton = document.getElementById("page-next");
const pageLabel = document.getElementById("page-label");
const dialog = document.getElementById("stone-dialog");
const dialogImage = document.getElementById("stone-detail-image");
const dialogVisual = document.getElementById("stone-detail-visual");
const commentsStatus = document.getElementById("comments-status");
const commentsList = document.getElementById("comments-list");
const commentForm = document.getElementById("comment-form");
const commentBodyInput = document.getElementById("comment-body");
const commentBodyError = document.getElementById("comment-body-error");
const commentCharacterCount = document.getElementById("comment-character-count");
const commentFormStatus = document.getElementById("comment-form-status");
const commentSubmitButton = document.getElementById("comment-open-name");
const commentNameDialog = document.getElementById("comment-name-dialog");
const commentNameForm = document.getElementById("comment-name-form");
const commentNameInput = document.getElementById("comment-author-name");
const commentNameError = document.getElementById("comment-name-error");
const commentNameCharacterCount = document.getElementById("comment-name-character-count");
const commentNameSubmitButton = document.getElementById("comment-submit-name");
const commentCaptcha = document.getElementById("comment-captcha");

let stones = [];
let signedUrls = new Map();
let currentPage = 0;
let imageObserver;
let currentStoneId = null;
let commentSettings = null;
let blockedTerms = [];
let captchaToken = "";
let captchaWidgetId = null;
let captchaLoadPromise = null;
let pendingCommentBody = "";
let discardPendingComment = false;
let commentSubmissionInProgress = false;
// Without a key the comment form stays disabled, so samples can never be sent to the service.
const turnstileSiteKey = testStones ? "" : import.meta.env.VITE_TURNSTILE_SITE_KEY?.trim() || "";

function textElement(tag, className, text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  element.textContent = text;
  return element;
}

function showEmptyState(title, message) {
  const empty = document.createElement("section");
  empty.className = "gallery-empty";
  empty.append(
    textElement("h2", "", title),
    textElement("p", "", message),
  );
  grid.replaceChildren(empty);
}

function currentResults() {
  const query = searchInput.value.trim().toLocaleLowerCase();
  const shape = shapeFilter.value;
  const color = colorFilter.value;

  return stones.filter((stone) => {
    if (shape && stone.shape_key !== shape) return false;
    if (color && stone.material_key !== color) return false;
    if (!query) return true;

    const searchable = [
      stone.title,
      stone.public_text,
      ...(Array.isArray(stone.tags) ? stone.tags : []),
      SHAPE_LABELS[stone.shape_key],
      MATERIAL_LABELS[stone.material_key],
      COLOR_LABELS[stone.material_key],
    ].filter(Boolean).join(" ").toLocaleLowerCase();
    return searchable.includes(query);
  });
}

function getCachedUrl(stoneId) {
  const cached = signedUrls.get(stoneId);
  if (cached && cached.expiresAt > Date.now()) return cached.url;
  signedUrls.delete(stoneId);
  return null;
}

async function getPreviewUrl(stoneId) {
  if (testStones) return (await testStones).previewUrl(stoneId);
  const cachedUrl = getCachedUrl(stoneId);
  if (cachedUrl) return cachedUrl;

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
    console.error("Could not load a public stone preview.", error);
    image.hidden = true;
  }
}

function createStoneCard(stone) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "gallery-card";
  button.setAttribute("aria-label", `查看石頭：${stone.title}`);

  const visual = document.createElement("div");
  visual.className = "gallery-stone-visual";
  visual.dataset.shape = stone.shape_key;
  visual.dataset.material = stone.material_key;

  const image = document.createElement("img");
  image.alt = "";
  image.loading = "lazy";
  image.dataset.stoneId = stone.id;
  visual.append(image);

  const copy = document.createElement("div");
  copy.className = "gallery-card-copy";
  copy.append(
    textElement("h2", "", stone.title),
    textElement("p", "", stone.public_text || "這顆石頭暫時沒有公開文字。"),
    textElement(
      "span",
      "gallery-card-meta",
      `${SHAPE_LABELS[stone.shape_key] || "石頭"} ・ ${MATERIAL_LABELS[stone.material_key] || "未知質地"}`,
    ),
  );
  button.append(visual, copy);
  button.addEventListener("click", () => openStoneDetails(stone));
  return { button, image };
}

function renderGallery() {
  imageObserver?.disconnect();
  const results = currentResults();
  const pageCount = Math.ceil(results.length / PAGE_SIZE);
  currentPage = Math.min(currentPage, Math.max(0, pageCount - 1));
  const pageStones = results.slice(currentPage * PAGE_SIZE, (currentPage + 1) * PAGE_SIZE);

  count.textContent = results.length ? `${results.length} 顆公開石頭` : "";
  pagination.hidden = pageCount <= 1;
  previousButton.disabled = currentPage === 0;
  nextButton.disabled = currentPage >= pageCount - 1;
  pageLabel.textContent = pageCount ? `${currentPage + 1} / ${pageCount}` : "";

  if (!results.length) {
    showEmptyState(
      stones.length ? "沒有找到符合條件的石頭" : "水面仍然安靜",
      stones.length
        ? "試試其他搜尋文字或篩選條件。"
        : "將會慢慢浮現...",
    );
    return;
  }

  imageObserver = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      imageObserver.unobserve(entry.target);
      loadPreview(entry.target.dataset.stoneId, entry.target);
    }
  }, { rootMargin: "160px" });

  const cards = pageStones.map(createStoneCard);
  grid.replaceChildren(...cards.map(({ button }) => button));
  for (const { image } of cards) imageObserver.observe(image);
}

async function loadGallery() {
  status.textContent = "正在讀取收藏館……";
  try {
    const stoneResult = testStones
      ? { data: [...(await testStones).stones].reverse() }
      : await supabase
        .from("stones")
        .select(STONE_COLUMNS)
        .eq("gallery_visibility", "public")
        .order("completed_at", { ascending: false })
        .limit(200);

    if (stoneResult.error) throw stoneResult.error;
    stones = stoneResult.data || [];

    status.textContent = "只呈現已完成寄託並公開的石頭。";
    renderGallery();
  } catch (error) {
    console.error("Could not load the public stone gallery.", error);
    status.textContent = "收藏館目前無法載入，請確認網路連線後重新整理。";
    count.textContent = "";
    showEmptyState("暫時無法讀取", "請稍後再試。");
  }
}

async function openLinkedStone() {
  const stoneId = new URLSearchParams(window.location.search).get("stone");
  if (stoneId === null || currentStoneId) return;
  if (!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(stoneId)) {
    status.textContent = "石頭連結無效，請回到水面重新選擇。";
    return;
  }

  const galleryStatus = status.textContent;
  status.textContent = "正在尋找這顆石頭……";
  try {
    const { data, error } = testStones
      ? { data: stones.find((stone) => stone.id === stoneId) }
      : await supabase
        .from("stones")
        .select(STONE_COLUMNS)
        .eq("gallery_visibility", "public")
        .eq("id", stoneId)
        .maybeSingle();
    if (error) throw error;
    if (currentStoneId) {
      status.textContent = galleryStatus;
      return;
    }
    if (!data) {
      status.textContent = "這顆石頭目前不存在或已不再公開。";
      return;
    }
    status.textContent = galleryStatus;
    openStoneDetails(data);
    commentBodyInput.focus();
  } catch (error) {
    console.error("Could not load the linked public stone.", error);
    status.textContent = "這顆石頭目前無法載入，請確認網路連線後重新整理。";
  }
}

async function loadComments(stoneId) {
  commentsStatus.textContent = "正在讀取留言……";
  commentsList.replaceChildren();

  let data;
  let error;
  try {
    ({ data, error } = testStones
      ? { data: (await testStones).commentsFor(stoneId) }
      : await supabase
        .from("comments")
        .select("author_name, body, created_at")
        .eq("stone_id", stoneId)
        .eq("moderation_status", "approved")
        .order("created_at", { ascending: true })
        .limit(100));
  } catch (requestError) {
    console.error("Could not request approved stone comments.", requestError);
    commentsStatus.textContent = "留言目前無法載入。";
    return;
  }

  if (error) {
    console.error("Could not load approved stone comments.", error);
    commentsStatus.textContent = "留言目前無法載入。";
    return;
  }

  if (!data?.length) {
    commentsStatus.textContent = "還沒有留下的回聲。";
    return;
  }

  commentsStatus.textContent = "";
  for (const comment of data) {
    const article = document.createElement("article");
    article.className = "comment-item";
    const header = document.createElement("header");
    const timeControl = document.createElement("div");
    timeControl.className = "comment-time-control";
    const timeButton = textElement("button", "comment-time-button", "查看時間");
    timeButton.type = "button";
    timeButton.setAttribute("aria-expanded", "false");
    const time = textElement("time", "comment-time-value", "");
    time.dateTime = comment.created_at;
    time.textContent = new Intl.DateTimeFormat("zh-Hant", {
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    }).format(new Date(comment.created_at));
    time.hidden = true;
    timeButton.addEventListener("click", () => {
      time.hidden = !time.hidden;
      timeButton.textContent = time.hidden ? "查看時間" : "收起時間";
      timeButton.setAttribute("aria-expanded", String(!time.hidden));
    });
    timeControl.append(timeButton, time);
    header.append(textElement("span", "", comment.author_name), timeControl);
    article.append(header, textElement("p", "", comment.body));
    commentsList.append(article);
  }
}

async function loadCommentSettings() {
  try {
    const [settingsResult, termsResult] = await Promise.all([
      supabase
        .from("comment_settings")
        .select("comment_max_length, author_name_max_length, blocked_prompt")
        .eq("singleton_id", true)
        .maybeSingle(),
      supabase.from("comment_filter_terms").select("term"),
    ]);

    if (settingsResult.error) throw settingsResult.error;
    if (termsResult.error) throw termsResult.error;
    if (!settingsResult.data) throw new Error("留言設定尚未建立。");

    commentSettings = settingsResult.data;
    blockedTerms = (termsResult.data || []).map((item) => item.term);
    updateCommentInput();
    updateCommentNameInput();
    if (!turnstileSiteKey) {
      commentFormStatus.textContent = "留言安全驗證尚未設定，暫時無法送出。";
    }
  } catch (error) {
    console.error("Could not load comment settings.", error);
    commentFormStatus.textContent = "留言設定目前無法載入，請稍後再試。";
  }
}

function updateCommentInput() {
  const body = commentBodyInput.value.trim();
  const length = countCharacters(body);
  const blocked = findBlockedTerm(body, blockedTerms);
  const maximum = commentSettings?.comment_max_length;
  const error = blocked
    ? commentSettings?.blocked_prompt
    : maximum && length > maximum
      ? `留言不得超過 ${maximum} 個字元。`
      : "";

  commentCharacterCount.textContent =
    `${length} / ${commentSettings?.comment_max_length ?? "—"}`;
  commentBodyError.textContent = error;
  commentBodyError.hidden = !error;
  commentSubmitButton.disabled =
    !commentSettings || !turnstileSiteKey || !body || Boolean(error) || commentSubmissionInProgress;
}

function updateCommentNameInput() {
  const name = commentNameInput.value.trim();
  const length = countCharacters(name);
  const blocked = findBlockedTerm(name, blockedTerms);
  const maximum = commentSettings?.author_name_max_length;
  const error = blocked
    ? commentSettings?.blocked_prompt
    : maximum && length > maximum
      ? `署名不得超過 ${maximum} 個字元。`
      : "";

  commentNameCharacterCount.textContent =
    `${length} / ${commentSettings?.author_name_max_length ?? "—"}`;
  commentNameError.textContent = error;
  commentNameError.hidden = !error;
  commentNameSubmitButton.disabled =
    !commentSettings || Boolean(error) || commentSubmissionInProgress;
}

function loadTurnstileApi() {
  if (window.turnstile) return Promise.resolve(window.turnstile);
  if (captchaLoadPromise) return captchaLoadPromise;

  captchaLoadPromise = new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
    script.async = true;
    script.defer = true;
    script.onload = () => {
      if (window.turnstile) resolve(window.turnstile);
      else {
        captchaLoadPromise = null;
        reject(new Error("Turnstile script loaded without its API."));
      }
    };
    script.onerror = () => {
      captchaLoadPromise = null;
      reject(new Error("Turnstile script could not be loaded."));
    };
    document.head.append(script);
  });
  return captchaLoadPromise;
}

async function initializeTurnstile() {
  if (!turnstileSiteKey) return;
  try {
    const turnstile = await loadTurnstileApi();
    if (captchaWidgetId !== null) return;
    captchaWidgetId = turnstile.render(commentCaptcha, {
      sitekey: turnstileSiteKey,
      size: window.matchMedia("(max-width: 420px)").matches ? "compact" : "normal",
      callback: (token) => {
        captchaToken = token;
        commentFormStatus.textContent = "";
        commentFormStatus.dataset.error = "false";
      },
      "expired-callback": () => {
        captchaToken = "";
        commentFormStatus.textContent = "驗證已逾期，請重新完成驗證。";
      },
      "error-callback": () => {
        captchaToken = "";
        commentFormStatus.textContent = "防濫用驗證無法使用，請稍後再試。";
      },
    });
  } catch (error) {
    console.error("Could not initialize Turnstile.", error);
    commentFormStatus.textContent = "防濫用驗證目前無法載入，請稍後再試。";
  }
}

function resetTurnstile() {
  captchaToken = "";
  if (captchaWidgetId !== null && window.turnstile) {
    window.turnstile.reset(captchaWidgetId);
  }
}

async function getSubmissionErrorMessage(error) {
  const response = error?.context;
  if (response instanceof Response) {
    try {
      const payload = await response.clone().json();
      if (typeof payload?.error === "string") return payload.error;
    } catch (parseError) {
      console.error("Could not read the comment error response.", parseError);
    }
  }
  return error instanceof Error ? error.message : "留言未能送出，請稍後再試。";
}

async function submitComment(authorName) {
  commentSubmissionInProgress = true;
  commentFormStatus.textContent = "正在送出留言……";
  updateCommentInput();
  updateCommentNameInput();

  try {
    const { data, error } = await supabase.functions.invoke("submit-comment", {
      body: {
        stoneId: currentStoneId,
        authorName,
        body: pendingCommentBody,
        captchaToken,
      },
    });
    if (error) throw new Error(await getSubmissionErrorMessage(error));
    if (!data?.comment?.id || data.comment.moderation_status !== "approved") {
      throw new Error("留言服務未回傳有效的公開留言。");
    }

    discardPendingComment = false;
    pendingCommentBody = "";
    commentNameDialog.close();
    commentForm.reset();
    commentNameForm.reset();
    commentFormStatus.textContent = "留言已公開，謝謝你留下回聲。";
    commentNameError.textContent = "";
    commentNameError.hidden = true;
    await loadComments(currentStoneId);
  } catch (error) {
    const message = error instanceof Error ? error.message : "留言未能送出，請稍後再試。";
    commentNameError.textContent = "";
    commentNameError.hidden = true;
    commentFormStatus.textContent = message;
    commentFormStatus.dataset.error = String(message === commentSettings?.blocked_prompt);
    discardPendingComment = false;
    commentNameDialog.close();
  } finally {
    commentSubmissionInProgress = false;
    resetTurnstile();
    updateCommentInput();
    updateCommentNameInput();
  }
}

function openStoneDetails(stone) {
  currentStoneId = stone.id;
  document.getElementById("stone-detail-title").textContent = stone.title;
  document.getElementById("stone-detail-meta").textContent =
    `${SHAPE_LABELS[stone.shape_key] || "石頭"} ・ ${MATERIAL_LABELS[stone.material_key] || "未知質地"} ・ ${new Date(stone.completed_at).toLocaleDateString("zh-Hant")}`;
  document.getElementById("stone-public-text").textContent =
    stone.public_text || "這顆石頭沒有公開文字。";

  dialogVisual.dataset.shape = stone.shape_key;
  dialogVisual.dataset.material = stone.material_key;
  dialogImage.hidden = false;
  dialogImage.removeAttribute("src");

  const tags = document.getElementById("stone-detail-tags");
  tags.replaceChildren();
  for (const tag of Array.isArray(stone.tags) ? stone.tags : []) {
    tags.append(textElement("span", "stone-tag", tag));
  }

  commentForm.reset();
  commentNameForm.reset();
  commentFormStatus.textContent = !turnstileSiteKey
    ? "留言安全驗證尚未設定，暫時無法送出。"
    : !commentSettings
      ? "留言設定目前無法載入，請稍後再試。"
      : "";
  commentFormStatus.dataset.error = "false";
  commentBodyError.hidden = true;
  commentNameError.hidden = true;
  updateCommentInput();
  updateCommentNameInput();
  dialog.showModal();
  initializeTurnstile();
  getPreviewUrl(stone.id)
    .then((url) => {
      if (dialog.open) dialogImage.src = url;
    })
    .catch((error) => {
      console.error("Could not load stone detail preview.", error);
      dialogImage.hidden = true;
    });
  loadComments(stone.id);
}

commentForm.addEventListener("submit", (event) => {
  event.preventDefault();
  updateCommentInput();
  if (!commentSettings || !turnstileSiteKey) {
    commentFormStatus.textContent = "留言服務目前尚未完成設定，請稍後再試。";
    return;
  }
  if (!captchaToken) {
    commentFormStatus.textContent = "請先完成防濫用驗證。";
    return;
  }
  if (commentBodyError.textContent || !commentBodyInput.value.trim()) return;

  pendingCommentBody = commentBodyInput.value.trim();
  discardPendingComment = true;
  commentNameError.textContent = "";
  commentNameError.hidden = true;
  updateCommentNameInput();
  commentFormStatus.textContent = "";
  commentNameDialog.showModal();
});

commentNameForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  updateCommentNameInput();
  if (commentNameError.textContent) return;

  discardPendingComment = false;
  await submitComment(commentNameInput.value.trim());
});

document.getElementById("comment-cancel-name").addEventListener("click", () => {
  discardPendingComment = true;
  commentNameDialog.close();
});

commentNameDialog.addEventListener("cancel", () => {
  discardPendingComment = true;
});
commentNameDialog.addEventListener("close", () => {
  if (!discardPendingComment) return;
  pendingCommentBody = "";
  commentForm.reset();
  resetTurnstile();
  updateCommentInput();
});
commentBodyInput.addEventListener("input", () => {
  commentFormStatus.dataset.error = "false";
  updateCommentInput();
});
commentNameInput.addEventListener("input", updateCommentNameInput);

filters.addEventListener("input", () => {
  currentPage = 0;
  renderGallery();
});
previousButton.addEventListener("click", () => {
  currentPage -= 1;
  renderGallery();
});
nextButton.addEventListener("click", () => {
  currentPage += 1;
  renderGallery();
});
document.getElementById("dialog-close").addEventListener("click", () => dialog.close());
dialog.addEventListener("click", (event) => {
  if (event.target === dialog) dialog.close();
});

loadGallery().then(openLinkedStone);
loadCommentSettings();
