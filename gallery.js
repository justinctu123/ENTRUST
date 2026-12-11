import { supabase } from "./supabaseClient.js";

const PAGE_SIZE = 24;
const SHAPE_LABELS = { smooth: "圓潤", angular: "稜角", flat: "扁平" };
const MATERIAL_LABELS = { river: "溪石・霧灰", sand: "砂岩・暖米", slate: "頁岩・深墨" };

const filters = document.getElementById("gallery-filters");
const searchInput = filters.elements.search;
const shapeFilter = filters.elements.shape;
const materialFilter = filters.elements.material;
const categoryFilter = document.getElementById("category-filter");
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

let stones = [];
let categoriesByStone = new Map();
let signedUrls = new Map();
let currentPage = 0;
let imageObserver;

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
  const material = materialFilter.value;
  const category = categoryFilter.value;

  return stones.filter((stone) => {
    if (shape && stone.shape_key !== shape) return false;
    if (material && stone.material_key !== material) return false;
    if (category && !(categoriesByStone.get(stone.id) || []).includes(category)) return false;
    if (!query) return true;

    const searchable = [
      stone.title,
      stone.public_text,
      ...(Array.isArray(stone.tags) ? stone.tags : []),
      SHAPE_LABELS[stone.shape_key],
      MATERIAL_LABELS[stone.material_key],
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
        : "目前還沒有公開收藏。新的寄託經創作者公開後，會在這裡慢慢浮現。",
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

function addCategoryOptions(categories) {
  for (const category of categories) {
    const option = document.createElement("option");
    option.value = category.id;
    option.textContent = category.name;
    categoryFilter.append(option);
  }
}

async function loadGallery() {
  status.textContent = "正在讀取收藏館……";
  try {
    const [stoneResult, categoryResult] = await Promise.all([
      supabase
        .from("stones")
        .select("id, shape_key, material_key, title, public_text, tags, completed_at")
        .eq("gallery_visibility", "public")
        .order("completed_at", { ascending: false })
        .limit(200),
      supabase
        .from("categories")
        .select("id, name")
        .eq("is_active", true)
        .order("sort_order", { ascending: true }),
    ]);

    if (stoneResult.error) throw stoneResult.error;
    if (categoryResult.error) throw categoryResult.error;
    stones = stoneResult.data || [];
    addCategoryOptions(categoryResult.data || []);

    if (stones.length) {
      const { data, error } = await supabase
        .from("stone_categories")
        .select("stone_id, category_id")
        .in("stone_id", stones.map((stone) => stone.id));
      if (error) throw error;
      categoriesByStone = new Map();
      for (const relation of data || []) {
        const categoryIds = categoriesByStone.get(relation.stone_id) || [];
        categoryIds.push(relation.category_id);
        categoriesByStone.set(relation.stone_id, categoryIds);
      }
    }

    status.textContent = "只呈現已完成寄託並公開的石頭。";
    renderGallery();
  } catch (error) {
    console.error("Could not load the public stone gallery.", error);
    status.textContent = "收藏館目前無法載入，請確認網路連線後重新整理。";
    count.textContent = "";
    showEmptyState("暫時無法讀取", "請稍後再試。");
  }
}

async function loadComments(stoneId) {
  commentsStatus.textContent = "正在讀取留言……";
  commentsList.replaceChildren();

  const { data, error } = await supabase
    .from("comments")
    .select("author_name, body, created_at")
    .eq("stone_id", stoneId)
    .eq("moderation_status", "approved")
    .order("created_at", { ascending: true })
    .limit(100);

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
    header.append(
      textElement("span", "", comment.author_name),
      textElement("time", "", new Date(comment.created_at).toLocaleDateString("zh-Hant")),
    );
    article.append(header, textElement("p", "", comment.body));
    commentsList.append(article);
  }
}

function openStoneDetails(stone) {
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

  dialog.showModal();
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

filters.addEventListener("input", () => {
  currentPage = 0;
  renderGallery();
});
filters.addEventListener("change", () => {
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

loadGallery();
