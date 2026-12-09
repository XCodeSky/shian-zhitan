// 食品记录与异步任务归属，单品工作台与双品对比共用。
//
// 每款食品有自己的 id，照片、草稿（文本框里的文字）、已确认版本、手填净含量都挂在这条记录上。
// 识别等异步任务领取“票据”（食品 id + 令牌）。结果回来时核对票据：
//   - 食品已被清空或替换（id 变了），结果丢弃；
//   - 同一款食品又开始了新的任务（令牌变了），旧结果丢弃；
//   - 食品在 A/B 之间交换时 id 不变，结果仍写回这款食品。
// 报告和导出只读已确认版本；草稿与已确认版本不同时，界面要标明报告已过期。

let foodSeq = 0;
let tokenSeq = 0;

/**
 * 手填净含量连同单位和来源一起保存：{ value, unit: "g" | "mL", source: "user" }。
 * 换算时只有与营养表基准同单位才使用（见 insights.js 的 resolveNetContent），
 * 重新确认标签、营养表单位变了，旧数值也不会被换成新单位来理解。
 */
function netOrNull(value, unit) {
  const raw = typeof value === "string" ? value.trim() : value;
  const num = Number(raw);
  if (raw === null || raw === undefined || raw === "" || !Number.isFinite(num) || num <= 0) return null;
  return unit === "g" || unit === "mL" ? { value: num, unit, source: "user" } : null;
}

function copyNet(net) {
  return net && typeof net === "object" ? netOrNull(net.value, net.unit) : null;
}

export function createFood({ origin = "empty", name = "", draft = "", userNet = null, photo = null } = {}) {
  foodSeq += 1;
  return {
    id: `food-${foodSeq}`,
    origin,
    name,
    draft,
    confirmed: null,
    userNet: copyNet(userNet),
    photo,
    photoCount: photo ? 1 : 0,
    photoState: photo ? "ready" : "none",
    photoMode: "new",
    ocrUsed: false,
    // 补拍：载入补拍照片时的文字（识别结果追加在它后面）、已用上的照片张数、当前照片是否已用上、它上次识别出的文字。
    appendBase: "",
    photosUsed: 0,
    currentPhotoUsed: false,
    lastRecognized: "",
    reviewPending: false,
    progress: { message: "", percent: 0 },
    error: "",
    task: null,
  };
}

export function issueTicket(food, kind, extra = {}) {
  tokenSeq += 1;
  food.task = { token: tokenSeq, kind, ...extra };
  return { foodId: food.id, token: tokenSeq, kind, ...extra };
}

export function ticketIsCurrent(food, ticket) {
  return Boolean(food && ticket && food.id === ticket.foodId && food.task && food.task.token === ticket.token);
}

export function settleTicket(food, ticket) {
  if (ticketIsCurrent(food, ticket)) food.task = null;
}

export function setUserNet(food, value, unit) {
  food.userNet = netOrNull(value, unit);
  return food.userNet;
}

/** 识别出的文字：新食品替换草稿，补拍同一食品追加在原文字之后。 */
export function mergeRecognizedText(draft, text, mode) {
  const clean = String(text || "").trim();
  const base = String(draft || "").trim();
  if (mode === "append" && base) return clean ? `${base}\n${clean}` : base;
  return clean;
}

/**
 * 把识别结果写回食品；票据过期时什么也不改，返回 false。
 * 新照片替换草稿；补拍追加在原文字之后。同一张补拍照片重新识别时，替换它上次追加的那段，不重复追加。
 */
export function applyRecognizedText(food, ticket, text) {
  if (!ticketIsCurrent(food, ticket)) return false;
  food.task = null;
  const clean = String(text || "").trim();
  if (ticket.mode === "append") {
    let base = food.draft.trim();
    if (food.currentPhotoUsed && food.lastRecognized) {
      if (base.endsWith(food.lastRecognized)) {
        base = base.slice(0, base.length - food.lastRecognized.length).trimEnd();
      } else if (base.startsWith(food.appendBase)) {
        // 用户改过补拍那段文字：以载入补拍时的文字为准，整段换成新的识别结果。
        base = food.appendBase;
      }
    }
    food.draft = mergeRecognizedText(base, clean, "append");
  } else {
    food.draft = clean;
  }
  if (!food.currentPhotoUsed) {
    food.photosUsed = ticket.mode === "append" ? food.photosUsed + 1 : 1;
    food.currentPhotoUsed = true;
  }
  food.lastRecognized = clean;
  food.photoState = "recognized";
  food.ocrUsed = true;
  food.reviewPending = true;
  food.error = "";
  return true;
}

export function confirmDraft(food, { analysis, mode, name, at = new Date(), thumb = null }) {
  // 只计入识别后文字确实写进草稿的照片；载入了但没识别的照片不算。
  food.confirmed = {
    text: food.draft.trim(),
    analysis,
    mode,
    name,
    at,
    photoUsed: food.photosUsed > 0,
    photoCount: food.photosUsed,
    thumb,
  };
  food.name = name;
  food.reviewPending = false;
  food.error = "";
  return food.confirmed;
}

/**
 * 这款食品在流程中的位置，界面据此决定提示语和下一步按钮：
 * empty / loading / photo-ready / recognizing / review / draft / confirmed / stale
 */
export function foodStage(food) {
  if (!food) return "empty";
  if (food.photoState === "loading") return "loading";
  if (food.photoState === "recognizing") return "recognizing";
  const draft = food.draft.trim();
  // 照片待识别：新照片要求文本框还是空的、也没有报告；补拍照片要求文字和载入补拍时一样。
  // 用户改在文本框里输入后，按文字流程走（未解读、待核对或报告过期），不会卡在待识别。
  if (food.photoState === "ready") {
    const waiting = food.photoMode === "append" ? draft === food.appendBase : !draft && !food.confirmed;
    if (waiting) return "photo-ready";
  }
  if (food.confirmed) {
    if (draft === food.confirmed.text) return "confirmed";
    return food.reviewPending ? "review" : "stale";
  }
  if (draft) return food.reviewPending ? "review" : "draft";
  return "empty";
}

export function hasContent(food) {
  return Boolean(food && (food.draft.trim() || food.confirmed || food.photo));
}

const NAME_PATTERN = /(?:产品名称|商品名称|食品名称|商品名|品名)(?:[^：:\n]{0,24})?[：:]\s*([^\n（(●•·|｜]+)/;

/** 统一的食品名称：优先标签上的品名，其次前两项配料。 */
export function extractFoodName(text, analysis = null, fallback = "") {
  const match = String(text || "").match(NAME_PATTERN);
  const clean = match ? match[1].replace(/\s+[A-Z][A-Z0-9\s]{4,}$/, "").trim() : "";
  if (clean) return clean.slice(0, 24);
  const top = (analysis?.all_ingredients ?? analysis?.top_ingredients ?? []).slice(0, 2);
  return top.length ? `含${top.join("、")}的食品` : fallback;
}

export function releasePhoto(food, revoke = (url) => URL.revokeObjectURL(url)) {
  if (food?.photo?.owned && food.photo.url) revoke(food.photo.url);
  if (food) food.photo = null;
}

// ---------------------------------------------------------------------------
// 双品对比的两个位置
// ---------------------------------------------------------------------------

export function createBoard() {
  return { a: createFood(), b: createFood() };
}

export function slotOf(board, foodId) {
  if (board.a.id === foodId) return "a";
  if (board.b.id === foodId) return "b";
  return null;
}

/** 交换整款食品（照片、草稿、确认版本、净含量、识别任务一起移动）。 */
export function swapBoard(board) {
  const a = board.a;
  board.a = board.b;
  board.b = a;
}

/** 放入新食品，返回被替换的旧食品（调用方负责释放它的图片）。 */
export function replaceSlot(board, slot, food = createFood()) {
  const previous = board[slot];
  board[slot] = food;
  return previous;
}

// ---------------------------------------------------------------------------
// 包装核验的预填来源
// ---------------------------------------------------------------------------

/** 一款食品作为包装核验预填来源；优先用文本框里最新的文字，并标明是否已确认。 */
export function packSource(key, slotLabel, food) {
  const draft = food?.draft?.trim() ?? "";
  const text = draft || food?.confirmed?.text || "";
  if (!text) return null;
  const confirmed = Boolean(food.confirmed && food.confirmed.text === text);
  const name = (confirmed && food.confirmed.name) || extractFoodName(text, null, "未命名食品");
  return { key, label: `${slotLabel}：${name}`, note: confirmed ? "已确认" : "文字未确认", text };
}

/**
 * 默认选哪一个来源：指定了就用指定的；从单品进入用当前食品；
 * 从双品进入且 A、B 都有内容时不替用户选，等用户明确点选。
 */
export function defaultPackSource(entry, sources, preferred = null) {
  // 指定了某一栏（如 B 栏的“查保质期”）就只用这一栏；它还是空的，就空白查询，不拿另一栏的食品顶替。
  if (preferred) return sources.some((source) => source.key === preferred) ? preferred : null;
  if (entry === "workbench") return sources[0]?.key ?? null;
  if (entry === "compare") return sources.length === 1 ? sources[0].key : null;
  return null;
}
