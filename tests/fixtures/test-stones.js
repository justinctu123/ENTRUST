// Local sample stones for previews and screenshots:
//   /exhibition.html?test-stones   /gallery.html?test-stones
//   /index.html?test-stones        the whole deposit flow, with a pretend save at the end
// Nothing here touches the database, and production builds leave these files out.
export const TEST_STORAGE_KEY = "entrust.test.deposit.v1"; // Also used in app.js.
const ID_PREFIX = "00000000-0000-4000-8000-";
const SAMPLES = [
  ["smooth", "river", "海浪的節奏", "把今天的忙碌，交給一陣一陣的浪。", ["日常", "放鬆"],
    [["阿海", "看著看著，呼吸也慢下來了。"], ["小滿", "今天也辛苦了。"]]],
  ["angular", "sand", "給明天的太陽", "面試前一晚睡不著，希望醒來的時候，天氣很好。", ["願望", "勇氣"],
    [["路過的人", "天氣一定會很好的！"]]],
  ["flat", "slate", "慢慢繞一圈", "不急，繞遠一點也會抵達。", ["給自己"], []],
  ["smooth", "river", "想說的謝謝", "謝謝你那天陪我走了很長的路，一句話都沒有問。", ["感謝", "朋友"],
    [["林", "被這樣陪過的人，真的很幸運。"], ["小滿", "我也想起了一個人。"], ["石頭", "謝謝你寫下來。"]]],
  ["angular", "sand", "空白的一天", "", [], []],
  ["flat", "slate", "月亮與兩顆星", "奶奶，晚安。希望你在的地方，也看得見今晚的月亮。", ["思念", "家人"],
    [["夜貓", "今晚的月亮很亮。"], ["阿海", "她一定看得見。"]]],
  ["smooth", "river", "窗邊的花", "養了半年終於開了，想第一個告訴你。", ["日常", "喜悅"], [["禾", "恭喜開花！"]]],
  ["angular", "sand", "漣漪", "小小的心意，也會傳得很遠。", ["祝福"], []],
  ["flat", "slate", "並肩", "吵架之後還是一起走回家。一前一後，同一個方向。", ["陪伴"],
    [["林", "這樣就很好了。"]]],
  ["smooth", "river", "今天也要笑一下", "就算只有一下下。", ["給自己", "日常"],
    [
      ["路過的人", "笑了。"],
      ["小滿", "本來很累，看到這顆石頭就笑出來了。"],
      ["阿海", "一下下也算數！"],
      ["禾", "今天被主管唸了一頓，謝謝你提醒我。"],
      ["夜貓", "凌晨三點，對著螢幕偷偷笑了一下。"],
      ["林", "把這句話傳給我媽了，她回我一個笑臉。"],
      ["豆花", "畫得好可愛，歪歪的也很好看。"],
      ["石頭", "明天也要記得喔。"],
      ["小滿", "我又回來看了，今天笑了兩下。"],
    ]],
  ["angular", "slate", "小小的山", "爬不上去的時候，先坐下來看風景。", ["勇氣", "放鬆"], []],
  ["flat", "sand", "下過雨之後", "原來擔心了那麼久的事，也會有過去的一天。", ["放下"],
    [["小滿", "雨停了，真好。"], ["禾", "留著這句話給自己。"]]],
];

const sampleStones = SAMPLES.map(([shape_key, material_key, title, public_text, tags], index) => ({
  id: `${ID_PREFIX}${String(index + 1).padStart(12, "0")}`,
  shape_key,
  material_key,
  title,
  public_text,
  tags,
  completed_at: new Date(Date.UTC(2026, 10, 3 + index * 3, 4)).toISOString(),
}));

// The stone "deposited" during this browser tab's test flow, if any.
const DEPOSIT_KEY = "entrust.test.saved-stone";
const DEPOSIT_ID = `${ID_PREFIX}${String(SAMPLES.length + 1).padStart(12, "0")}`;
const deposit = JSON.parse(sessionStorage.getItem(DEPOSIT_KEY) || "null");
export const stones = deposit ? [...sampleStones, deposit.stone] : sampleStones;

// Stands in for completeDeposit() without contacting the server.
export async function completeTestDeposit({ shape, material, previewDataUrl, title, publicText }) {
  const stone = {
    id: DEPOSIT_ID,
    shape_key: shape,
    material_key: material,
    title: title || String(SAMPLES.length + 1).padStart(3, "0"),
    public_text: publicText,
    tags: [],
    completed_at: new Date().toISOString(),
  };
  sessionStorage.setItem(DEPOSIT_KEY, JSON.stringify({ stone, previewDataUrl }));
  return stone;
}

// Prepares a finished sample stone so a later step can be opened directly.
export async function seedTestDeposit({ finished }) {
  const image = new Image();
  image.src = new URL("./test-stones/stone-13.webp", import.meta.url).href;
  await image.decode();
  const canvas = document.createElement("canvas");
  canvas.width = image.naturalWidth;
  canvas.height = image.naturalHeight;
  canvas.getContext("2d").drawImage(image, 0, 0);
  const sample = {
    shape: "smooth",
    material: "river",
    title: "給未來的自己",
    publicText: "慢慢來，我會在下一個岸邊等你。",
    previewDataUrl: canvas.toDataURL("image/png"),
  };
  if (finished) await completeTestDeposit(sample);
  else sessionStorage.removeItem(DEPOSIT_KEY);
  sessionStorage.setItem(TEST_STORAGE_KEY, JSON.stringify({
    ...sample,
    version: 1,
    started: true,
    confirmed: true,
    finished,
    brushColor: "#27383a",
    brushSize: 8,
    strokes: [],
    artworkStrokes: [],
  }));
  return DEPOSIT_ID;
}

// Keeps test mode on while moving between pages through the site's own links.
document.addEventListener("click", (event) => {
  const link = event.target instanceof Element && event.target.closest("a[href]");
  if (!link) return;
  const url = new URL(link.href);
  if (url.origin !== window.location.origin || !/^\/(index|gallery|exhibition)\.html$/.test(url.pathname)) return;
  url.searchParams.set("test-stones", "");
  link.href = url.href;
}, true);

if (window.location.hash === "#complete") {
  // The site sets this sentence right after a real save; show it when jumping here directly too.
  const note = document.querySelector(".local-note");
  if (note) note.textContent = "石頭已保存至 pondus 雲端，並公開於收藏館。";
}

export function previewUrl(stoneId) {
  if (stoneId === DEPOSIT_ID) return deposit.previewDataUrl;
  return new URL(`./test-stones/stone-${stoneId.slice(-2)}.webp`, import.meta.url).href;
}

export function commentsFor(stoneId) {
  const stone = stones.find((item) => item.id === stoneId);
  const comments = SAMPLES[sampleStones.indexOf(stone)]?.[5] || [];
  return comments.map(([author_name, body], index) => ({
    author_name,
    body,
    created_at: new Date(Date.parse(stone.completed_at) + (index + 1) * 26 * 3_600_000).toISOString(),
  }));
}
