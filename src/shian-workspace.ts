// 食安智探「拍照识图 / 配料表解读」单品工作台
//
// 工作台一次只处理“当前食品”这一条记录（见 src/shian/food-session.js）：照片、文本框草稿、
// 已确认版本和手填净含量都挂在这条记录上，报告、导出和带入对比只读已确认版本。
// 换新图、粘贴文字、点示例或从三维档案带入样本都会换一条新记录，旧食品的识别结果因此写不进来；
// 补拍同一食品沿用原记录，识别出的文字追加在原文字后面。
// 包装核验与 GB 2760 弹窗的界面在 src/shian-modals.ts。

import "./shian-workspace.css";
import { analyzeLabel } from "./shian/engine.js";
import {
  applyRecognizedText,
  confirmDraft,
  createFood,
  extractFoodName,
  foodStage,
  issueTicket,
  packSource,
  setUserNet,
  settleTicket,
  ticketIsCurrent,
  type ConfirmedFood,
  type Food,
  type FoodStage,
  type PackSource,
} from "./shian/food-session.js";
import { buildGoalInsights } from "./shian/insights.js";
import { parseNutrientMeasurement } from "./shian/nutrition-math.js";
import { decodeOcrImage, pendingOcrJobs, runBrowserOcr } from "./shian/ocr.js";
import { createPhotoPreview } from "./shian/photo.js";
import { escapeHtml, renderAnalysis, renderGoalBar, renderInsights } from "./shian/render.js";
import { buildPortionReportSection, buildReportText, sourceDescription } from "./shian/report.js";
import { SurfaceTransition } from "./ui-transitions";

export const SAMPLES: Record<string, string> = {
  biscuit:
    "产品名称：原味小麦饼干（工作台完整教学版 · 模拟示例，净含量：120克）\n配料表：小麦粉、白砂糖、食用植物油、全脂乳粉、碳酸氢钠、碳酸氢铵、食用盐、山梨酸钾、大豆磷脂、食用香精。\n致敏提示：含有麸质谷物、乳及乳制品、大豆制品；此生产线也加工含花生、坚果的食品，可能含有花生、坚果。\n营养成分表（每100克）：能量 1980千焦 24%，蛋白质 7.8克 13%，脂肪 16.5克 28%，碳水化合物 72.4克 24%，—糖 18.2克，钠 385毫克 19%。",
  drink:
    "产品名称：零糖维C气泡饮品（净含量：500毫升）\n配料表：水、赤藓糖醇、二氧化碳、柠檬酸、三氯蔗糖、抗坏血酸、柠檬酸钠、食用香精。\n致敏提示：本产品未添加八类常见致敏物质。\n营养成分表（每100毫升）：能量 0千焦 0%，蛋白质 0克 0%，脂肪 0克 0%，碳水化合物 1.2克 0%，—糖 0克，钠 25毫克 1%，维生素C 7.5毫克 8%。",
  coffee:
    "产品名称：三合一速溶咖啡（净含量：15克/条）\n配料表：植脂末（葡萄糖浆、氢化植物油、酪蛋白酸钠、磷酸氢二钾、碳酸钙、单，双甘油脂肪酸酯）、白砂糖、速溶咖啡、食用盐、二氧化硅、食用香精。\n致敏提示：含有乳制品（酪蛋白酸钠）；可能含有大豆制品。\n营养成分表（每100克）：能量 1825千焦 22%，蛋白质 3.2克 5%，脂肪 13.8克 23%，碳水化合物 74.0克 25%，—糖 46.5克，钠 210毫克 11%。",
  cola:
    "产品名称：无糖碳酸可乐饮料（净含量：500毫升）\n配料表：水、食品添加剂（二氧化碳、焦糖色、磷酸、苯甲酸钠、阿斯巴甜（含苯丙氨酸）、安赛蜜、柠檬酸钠、咖啡因、三氯蔗糖）、食用香精。\n致敏提示：未标示八类致敏物质；含阿斯巴甜（苯丙酮尿症患者注意）。\n营养成分表（每100毫升）：能量 0千焦 0%，蛋白质 0克 0%，脂肪 0克 0%，碳水化合物 0克 0%，—糖 0克，钠 12毫克 1%。",
  yogurt:
    "产品名称：风味低温酸奶（净含量：180克）\n配料表：生牛乳、白砂糖、稀奶油、乳清蛋白粉、羟丙基二淀粉磷酸酯、果胶、黄原胶、保加利亚乳杆菌、嗜热链球菌、乳酸链球菌素。\n致敏提示：含有乳及乳制品。\n营养成分表（每100克）：能量 395千焦 5%，蛋白质 3.4克 6%，脂肪 3.6克 6%，碳水化合物 12.1克 4%，—糖 9.2克，钠 62毫克 3%，钙 105毫克 13%。",
  noodles:
    "产品名称：川香麻辣方便面（净含量：110克）\n配料表：小麦粉、精炼棕榈油、醋酸酯淀粉、食用盐、谷氨酸钠、5'-呈味核苷酸二钠、碳酸钠、六偏磷酸钠、黄原胶、特丁基对苯二酚、焦糖色（普通法）、酿造酱油粉（含大豆、小麦）、脱氢乙酸钠、食用香精。\n致敏提示：含有含麸质谷物、大豆及其制品；可能含有蛋类、芝麻。\n营养成分表（每100克）：能量 1965千焦 23%，蛋白质 8.6克 14%，脂肪 20.4克 34%，碳水化合物 62.5克 21%，—糖 3.1克，钠 1820毫克 91%。",
  chicken:
    "产品名称：卤香即食鸡胸肉（净含量：100克）\n配料表：鸡胸肉、饮用水、酿造酱油（水、非转基因大豆、小麦、食用盐）、白砂糖、食用盐、三聚磷酸钠、D-异抗坏血酸钠、卡拉胶、乳酸钠、香辛料。\n致敏提示：含有大豆及其制品、含麸质谷物。\n营养成分表（每100克）：能量 515千焦 6%，蛋白质 24.5克 41%，脂肪 2.1克 4%，碳水化合物 1.4克 0%，—糖 0.8克，钠 540毫克 27%。",
  nut_snack:
    "产品名称：夹心海苔坚果脆（净含量：60克）\n配料表：扁桃仁、核桃仁、腰果、干紫菜（海苔）、白砂糖、麦芽糖浆、精炼大豆油、食用盐、β-胡萝卜素、维生素E。\n致敏提示：含有坚果及其果仁类制品、大豆及其制品；生产线亦加工小麦、芝麻及鱼类制品，可能含有含麸质谷物、鱼类。\n营养成分表（每100克）：能量 2210千焦 26%，蛋白质 15.8克 26%，脂肪 31.2克 52%，碳水化合物 44.6克 15%，—糖 19.5克，钠 420毫克 21%。",
};

const X001_BASIC_BISCUIT_SAMPLE =
  "产品名称：原味小麦饼干（X-001 基础三料教学版 · 模拟示例）\n配料表：小麦粉、白砂糖、食用盐。\n致敏提示：此生产线也加工含花生的食品，可能含有花生。";

const ARCHIVE_TITLE_SAMPLES: Record<string, string> = {
  "原味小麦饼干（基础三料教学版）": X001_BASIC_BISCUIT_SAMPLE,
  原味小麦饼干: X001_BASIC_BISCUIT_SAMPLE,
  零糖气泡饮品: SAMPLES.drink,
  三合一速溶咖啡: SAMPLES.coffee,
  无糖可乐饮料: SAMPLES.cola,
  风味低温酸奶: SAMPLES.yogurt,
  川香麻辣方便面: SAMPLES.noodles,
  卤香即食鸡胸肉: SAMPLES.chicken,
  夹心海苔坚果脆: SAMPLES.nut_snack,
  全麦吐司面包:
    "产品名称：全麦吐司面包（净含量：400克）\n配料表：全麦粉、饮用水、小麦粉、白砂糖、食用植物油、酵母、食用盐、单，双甘油脂肪酸酯、丙酸钙、抗坏血酸。\n致敏提示：含有含麸质谷物；生产线也加工含蛋类、乳制品的食品，可能含有蛋类、乳及乳制品。\n营养成分表（每100克）：能量 1120千焦 13%，蛋白质 9.8克 16%，脂肪 4.2克 7%，碳水化合物 46.5克 16%，—糖 6.8克，钠 360毫克 18%。",
  风味发酵乳: SAMPLES.yogurt,
  即食纯燕麦片:
    "产品名称：即食纯燕麦片（净含量：500克）\n配料表：燕麦片（100%）。\n致敏提示：含有含麸质谷物（燕麦）；可能含有小麦、大豆。\n营养成分表（每100克）：能量 1580千焦 19%，蛋白质 13.5克 23%，脂肪 6.8克 11%，碳水化合物 61.2克 20%，—糖 1.1克，钠 5毫克 0%。",
  减盐生抽酱油:
    "产品名称：减盐生抽酱油（净含量：500毫升）\n配料表：水、非转基因大豆、小麦、食用盐、白砂糖、谷氨酸钠、5'-呈味核苷酸二钠、酵母抽提物。\n致敏提示：含有大豆及其制品、含麸质谷物。\n营养成分表（每15毫升）：能量 48千焦 1%，蛋白质 1.4克 2%，脂肪 0克 0%，碳水化合物 1.4克 0%，—糖 0.9克，钠 760毫克 38%。",
};

export function getSampleTextByTitle(title: string): string | null {
  return ARCHIVE_TITLE_SAMPLES[title] ?? null;
}

function buildQuickBadgesHtml(analysis: any): string {
  const badges: Array<{ tone: "danger" | "warn" | "ok" | "info" | "neutral"; text: string }> = [];

  // 1. 过敏原结论（不把「未识别到」渲染为绿色安全通过）
  const confirmed = analysis?.allergens?.confirmed ?? [];
  const possible = analysis?.allergens?.possible ?? [];
  const uncertain = analysis?.allergens?.uncertain ?? [];
  const otherDeclared = analysis?.allergens?.other_declared ?? [];
  const shortName = (entry: any) => String(entry?.short || entry?.category || "").replace(/及其制品$/, "");
  if (confirmed.length > 0) {
    badges.push({
      tone: "danger",
      text: `⚠ 明确含过敏原：${confirmed.map(shortName).join("、")}`,
    });
  }
  if (possible.length > 0) {
    badges.push({
      tone: "warn",
      text: `⚡ 可能含过敏原：${possible.map(shortName).join("、")}`,
    });
  }
  if (uncertain.length > 0) {
    badges.push({
      tone: "warn",
      text: `？来源待核对：${uncertain.map(shortName).join("、")}`,
    });
  }
  if (otherDeclared.length > 0) {
    badges.push({
      tone: "warn",
      text: `⚡ 八类外提示：${otherDeclared.map((x: any) => x.name).join("、")}`,
    });
  }
  if (!confirmed.length && !possible.length && !uncertain.length && !otherDeclared.length) {
    badges.push({ tone: "neutral", text: "未识别到过敏原提示（不能据此判断不含）" });
  }

  // 2. 糖 / 钠 / 蛋白 3 秒营养亮点与警示（先统一量纲，跳过无克重每份与数值矛盾项）
  const table = analysis?.nutrition?.tables?.[0];
  const rows: any[] = table?.rows ?? [];
  const benchmark = String(table?.benchmark || "");
  const basisMatch = benchmark.match(/每\s*(?:份)?\s*[（(]?\s*(\d+(?:\.\d+)?)\s*(?:克|g|毫升|ml)\s*[)）]?/i);
  const unweighedServing = !basisMatch && /每\s*份/.test(benchmark);
  const scaleTo100 = basisMatch && Number(basisMatch[1]) > 0 ? 100 / Number(basisMatch[1]) : 1;
  const conflicted = new Set<string>(table?.conflictedItems ?? []);

  if (!unweighedServing) {
    for (const row of rows) {
      const item = String(row.item || "").replace(/^[—\-–\s]+/, "");
      if (conflicted.has(item)) continue;
      const meas = parseNutrientMeasurement(item, row.value);
      if (meas.canonicalAmount === null) continue;
      const val = meas.canonicalAmount * scaleTo100;
      if (item === "糖") {
        if (meas.isLabeledZero) badges.push({ tone: "ok", text: "标示 0 糖" });
        else if (val <= 5) badges.push({ tone: "ok", text: `低糖 (${row.value})` });
        else if (!meas.comparator && val >= 15) badges.push({ tone: "danger", text: `⚠ 含糖偏高 (${row.value})` });
      } else if (item === "钠") {
        if (!meas.comparator && val >= 800) badges.push({ tone: "danger", text: `⚠ 高钠 (${row.value})` });
        else if (!meas.comparator && val >= 400) badges.push({ tone: "warn", text: `⚡ 钠偏高 (${row.value})` });
        else if (val <= 120) badges.push({ tone: "ok", text: `低钠 (${row.value})` });
      } else if (item === "蛋白质") {
        if (!meas.comparator && val >= 12) badges.push({ tone: "info", text: `★ 高蛋白 (${row.value})` });
      }
    }
  }
  if (table?.consistencyWarnings?.length) {
    badges.push({ tone: "danger", text: "⚠ 营养表数值矛盾待核对" });
  }

  // 3. 添加剂结论
  const ledger: any[] = analysis?.ledger_additives ?? [];
  const others: string[] = analysis?.out_of_ledger_additives ?? [];
  if (ledger.some((a) => a.processUncertain)) {
    badges.push({ tone: "warn", text: "⚡ 含工艺待核对添加剂" });
  }
  if (ledger.length > 0) {
    badges.push({ tone: "neutral", text: `已核对 ${ledger.length} 种国标添加剂` });
  } else if (others.length === 0) {
    badges.push({ tone: "ok", text: "✓ 未识别到食品添加剂" });
  }

  return badges
    .map((b) => `<span class="sw-qbadge is-${b.tone}">${b.text}</span>`)
    .join("");
}

/** 带入双品对比的食品，只含已确认的版本。 */
export type FoodSnapshot = {
  name: string;
  text: string;
  analysis: any;
  mode: "text" | "ocr";
  userNet: number | null;
  photo: { url: string; label: string } | null;
};

/** 把照片缩成小图（data URL），用于带入对比的缩略图和 HEIC 预览。 */
export function makeThumbnail(image: any, max = 160): string | null {
  const width = Number(image?.naturalWidth ?? image?.width);
  const height = Number(image?.naturalHeight ?? image?.height);
  if (!width || !height) return null;
  const scale = Math.min(1, max / Math.max(width, height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  try {
    canvas.getContext("2d")?.drawImage(image, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL("image/jpeg", 0.8);
  } catch {
    return null;
  }
}

export function downloadText(text: string, fileName: string) {
  const url = URL.createObjectURL(new Blob([text], { type: "text/plain;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function safeFileName(name: string) {
  return String(name || "食品").replace(/[\\/:*?"<>|\s]+/g, "_").slice(0, 40);
}

const GOAL_LABELS: Record<string, string> = {
  overall: "综合看",
  "low-sugar": "想少糖",
  "low-sodium": "想少盐",
  protein: "关注蛋白质",
  allergen: "查过敏原",
};

const prefersReducedMotion = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

/** 底层错误已经提示了可以粘贴文字时，不再重复追加。 */
const withTextHint = (message: string, hint: string) =>
  /粘贴/.test(message) ? message : `${message}${/[。！？.!?]$/.test(message) ? "" : "。"}${hint}`;

// 用 load 事件而不是 decode()：页面暂时不渲染（如切到后台）时 decode() 可能一直不返回。
function loadSampleImage() {
  return new Promise<HTMLImageElement>((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("示例照片没有载入。"));
    image.src = `${import.meta.env.BASE_URL}images/sample-package.png`;
  });
}

/** 补拍要求当前食品已有文字或报告；第一张照片还没识别时不能补拍。 */
const canAppend = (food: Food) => Boolean(food.draft.trim() || food.confirmed);

/** 补拍照片载入前的照片状态。补拍载入失败、放弃或撤销时据此恢复上一张照片。 */
type RestorePoint = {
  image: any;
  photo: Food["photo"];
  photoState: Food["photoState"];
  photoMode: Food["photoMode"];
  photoCount: number;
  photosUsed: number;
  currentPhotoUsed: boolean;
  lastRecognized: string;
  appendBase: string;
};

type WorkspaceCallbacks = {
  onEnterArchive: () => void;
  onOpenCompare: (food?: FoodSnapshot) => void;
  onOpenPackCheck: (trigger: HTMLElement | null) => void;
  onOpenRefModal: (trigger: HTMLElement | null) => void;
};

type FlowAction = { action: string; label: string; primary?: boolean };

const SAMPLE_BUTTONS: Array<[string, string]> = [
  ["biscuit", "原味小麦饼干（完整教学版）"],
  ["drink", "零糖气泡饮品"],
  ["coffee", "三合一速溶咖啡"],
  ["cola", "无糖可乐饮料"],
  ["yogurt", "风味低温酸奶"],
  ["noodles", "川香麻辣方便面"],
  ["chicken", "卤香即食鸡胸肉"],
  ["nut_snack", "夹心海苔坚果脆"],
];

function collectWorkspaceElements(root: HTMLElement) {
  const q = <T extends HTMLElement = HTMLElement>(id: string) => root.querySelector<T>(`#${id}`)!;
  return {
    grid: q("sw-grid"),
    fileInput: q<HTMLInputElement>("sw-fileInput"),
    appendPhotoBtn: q<HTMLButtonElement>("sw-appendPhotoBtn"),
    flow: q("sw-flow"),
    flowFood: q("sw-flowFood"),
    flowText: q("sw-flowText"),
    flowError: q("sw-flowError"),
    flowActions: q("sw-flowActions"),
    previewWrap: q("sw-previewWrap"),
    previewName: q("sw-previewName"),
    photoModeBadge: q("sw-photoModeBadge"),
    startOcrBtn: q<HTMLButtonElement>("sw-startOcrBtn"),
    appendSideBtn: q<HTMLButtonElement>("sw-appendSideBtn"),
    ocrProgressWrap: q("sw-ocrProgressWrap"),
    ocrProgressText: q("sw-ocrProgressText"),
    ocrProgressBar: q("sw-ocrProgressBar"),
    labelInput: q<HTMLTextAreaElement>("sw-labelInput"),
    analyzeBtn: q<HTMLButtonElement>("sw-analyzeBtn"),
    previous: q("sw-previous"),
    previousDetails: q<HTMLDetailsElement>("sw-previousDetails"),
    previousSummary: q("sw-previousSummary"),
    previousBody: q("sw-previousBody"),
    result: q("sw-labelResult"),
    resultFood: q("sw-resultFood"),
    staleBanner: q("sw-staleBanner"),
    quickBadges: q("sw-quickBadges"),
    resultSections: q("sw-resultSections"),
    resultElements: {
      source: q("sw-resultSource"),
      goalBar: q("sw-goalBar"),
      insightPanel: q("sw-insightPanel"),
      summary: q("sw-resultSummary"),
      allergens: q("sw-allergenContent"),
      ingredients: q("sw-ingredientContent"),
      additives: q("sw-additiveContent"),
      nutrition: q("sw-nutritionContent"),
      disclaimer: q("sw-disclaimerBox"),
    },
  };
}

type WorkspaceElements = ReturnType<typeof collectWorkspaceElements>;

export class ShianWorkspace {
  readonly root: HTMLElement;
  private transition: SurfaceTransition;
  private visible = false;
  private food: Food = createFood();
  private previous: { name: string } | null = null;
  private goal = "overall";
  private portionAmount: number | null = null;
  private notice = "";
  private pickMode: "new" | "append" = "new";
  private savedScroll = 0;
  private returnFocus: HTMLElement | null = null;
  private flowKey = "";
  // 自上次确认以来的补拍：每张补拍照片载入前压入一个恢复点，确认后清空。
  private appendStack: RestorePoint[] = [];
  private preview: ReturnType<typeof createPhotoPreview>;
  private els: WorkspaceElements;

  constructor(viewport: HTMLElement, private callbacks: WorkspaceCallbacks) {
    this.root = document.createElement("section");
    this.root.id = "shian-workspace";
    this.root.setAttribute("aria-label", "拍照识图与配料表解读工作台");
    this.root.hidden = true;
    this.root.innerHTML = this.markup();
    viewport.append(this.root);
    this.transition = new SurfaceTransition(this.root, this.root.querySelector<HTMLElement>(".sw-shell")!);
    this.els = collectWorkspaceElements(this.root);
    this.preview = createPhotoPreview({
      canvas: this.q<HTMLCanvasElement>("sw-previewCanvas"),
      status: this.q("sw-cropStatus"),
      toggle: this.q<HTMLButtonElement>("sw-cropToggleBtn"),
      reset: this.q<HTMLButtonElement>("sw-resetCropBtn"),
    });
    this.bindEvents();
    this.sync();
  }

  get isOpen() {
    return this.visible;
  }

  show(reduced = false) {
    this.visible = true;
    this.transition.show(reduced);
    this.root.scrollTop = this.savedScroll;
    const target = this.returnFocus?.isConnected ? this.returnFocus : null;
    this.returnFocus = null;
    requestAnimationFrame(() => {
      if (this.visible) (target ?? this.q("sw-title")).focus({ preventScroll: true });
    });
  }

  hide(reduced = false, onDone?: () => void) {
    if (this.visible) this.savedScroll = this.root.scrollTop;
    this.visible = false;
    this.transition.hide(reduced, onDone);
  }

  /** 三维档案「去工作台解读」带入的教学样本：作为新食品直接解读。 */
  loadArchiveSample(text: string) {
    this.loadSample(text, "archive");
  }

  /** 包装核验的预填来源：当前食品（优先文本框里最新的文字）。 */
  packSources(): PackSource[] {
    const source = packSource("workbench", "单品工作台", this.food);
    return source ? [source] : [];
  }

  /** 已确认的当前食品，带入双品对比用。 */
  snapshot(): FoodSnapshot | null {
    const confirmed = this.food.confirmed;
    if (!confirmed) return null;
    // 缩略图取确认时用上的那张照片，不取之后载入、还没识别的补拍照片。
    return {
      name: confirmed.name,
      text: confirmed.text,
      analysis: confirmed.analysis,
      mode: confirmed.mode,
      userNet: this.food.userNet,
      photo: confirmed.thumb,
    };
  }

  private q<T extends HTMLElement = HTMLElement>(id: string) {
    return this.root.querySelector<T>(`#${id}`)!;
  }

  private markup() {
    const samples = SAMPLE_BUTTONS.map(
      ([key, label]) => `<button class="sw-text-btn" type="button" data-sw-sample="${key}">${label}</button>`,
    ).join("");
    return `
      <div class="sw-shell">
        <header class="sw-topbar">
          <div class="sw-brand-row">
            <span class="sw-brand-cn">食安智探</span>
            <span class="sw-brand-en">SHIAN · ZHITAN // LABEL WORKBENCH</span>
          </div>
          <nav class="sw-top-actions" aria-label="工作台导航">
            <button class="sw-btn sw-btn-compare" type="button" data-sw-nav="compare">⇄ 双品对比</button>
            <button class="sw-btn" type="button" data-sw-nav="batch">包装核验 / 溯源</button>
            <button class="sw-btn" type="button" data-sw-nav="ref">GB 2760 核对库</button>
            <button class="sw-btn sw-btn-accent" type="button" data-sw-nav="archive">进入三维档案阵列 →</button>
          </nav>
        </header>

        <div class="sw-intro">
          <div class="sw-eyebrow">OPTICAL INSPECTION / STEP 01</div>
          <h1 id="sw-title" tabindex="-1">拍照识图与配料表解读</h1>
          <p class="sw-lead">拍下食品包装背面的配料表与营养成分表，或直接粘贴文字。照片只在本机浏览器里识别，不会上传。</p>
          <div class="sw-actions">
            <button class="sw-btn sw-btn-solid" id="sw-uploadZone" type="button">拍照或选图</button>
            <button class="sw-btn" id="sw-pasteBtn" type="button">粘贴文字</button>
            <button class="sw-btn" id="sw-appendPhotoBtn" type="button">补拍同一食品</button>
            <input type="file" id="sw-fileInput" accept="image/*,.heic,.heif" capture="environment" hidden />
          </div>
          <div class="sw-samples">
            <span>示例：</span>
            ${samples}
            <button class="sw-text-btn" type="button" id="sw-sampleImageBtn">示例包装照片</button>
          </div>
        </div>

        <section class="sw-flow" id="sw-flow" aria-label="当前食品与下一步">
          <div class="sw-flow-main">
            <p class="sw-flow-food" id="sw-flowFood"></p>
            <p class="sw-flow-text" id="sw-flowText" aria-live="polite"></p>
            <p class="sw-flow-error" id="sw-flowError" role="alert" hidden></p>
          </div>
          <div class="sw-flow-actions" id="sw-flowActions"></div>
        </section>

        <div class="sw-grid" id="sw-grid">
          <div class="sw-box" id="sw-previewWrap" hidden>
            <div class="sw-box-head">
              <span class="sw-box-title">PHOTO / 包装照片</span>
              <span class="sw-box-meta" id="sw-previewName"></span>
            </div>
            <div class="sw-photo-mode-bar" id="sw-photoModeBadge"></div>
            <div class="sw-canvas-frame">
              <canvas id="sw-previewCanvas" role="img" aria-label="包装照片预览"></canvas>
            </div>
            <p class="sw-status" id="sw-cropStatus" role="status">将识别整张照片。</p>
            <div class="sw-row">
              <button class="sw-btn sw-btn-solid" id="sw-startOcrBtn" type="button">识别文字</button>
              <button class="sw-btn" id="sw-cropToggleBtn" type="button" aria-pressed="false">框选区域</button>
              <button class="sw-btn" id="sw-appendSideBtn" type="button">补拍同一食品</button>
              <button class="sw-text-btn" id="sw-resetCropBtn" type="button" hidden>恢复整张照片</button>
            </div>
            <div class="sw-progress" id="sw-ocrProgressWrap" hidden>
              <p class="sw-status" id="sw-ocrProgressText">正在本机识别照片文字…</p>
              <div class="sw-progress-track"><div class="sw-progress-fill" id="sw-ocrProgressBar"></div></div>
            </div>
          </div>

          <div class="sw-box">
            <div class="sw-box-head">
              <label class="sw-box-title" for="sw-labelInput">LABEL TEXT / 标签文字</label>
              <span class="sw-box-meta">本地解析，Ctrl+Enter 解读</span>
            </div>
            <textarea class="sw-textarea" id="sw-labelInput" spellcheck="false" placeholder="粘贴或输入包装上的配料表、致敏提示和营养成分表"></textarea>
            <div class="sw-row">
              <button class="sw-btn sw-btn-solid" id="sw-analyzeBtn" type="button">开始解读</button>
              <button class="sw-text-btn" id="sw-clearBtn" type="button">清空当前食品</button>
            </div>
          </div>
        </div>

        <section class="sw-previous" id="sw-previous" hidden>
          <details class="sw-stale-report" id="sw-previousDetails">
            <summary id="sw-previousSummary"></summary>
            <div class="sw-stale-body" id="sw-previousBody"></div>
          </details>
        </section>

        <section class="sw-result" id="sw-labelResult" aria-label="解读结果">
          <div class="sw-result-head">
            <div>
              <h2>解读结果 · INSPECTION REPORT</h2>
              <p class="sw-result-food" id="sw-resultFood"></p>
              <span class="sw-box-meta" id="sw-resultSource"></span>
            </div>
            <button class="sw-btn sw-btn-compare" type="button" data-sw-flow="compare">用这款和另一款比</button>
          </div>
          <p class="sw-stale-banner" id="sw-staleBanner" role="status" hidden></p>
          <div class="sw-quick-badges" id="sw-quickBadges" aria-label="核心结论速览"></div>
          <div class="goal-bar" id="sw-goalBar" role="group" aria-label="你的关注点"></div>
          <div class="insight-panel" id="sw-insightPanel"></div>
          <dl class="summary" id="sw-resultSummary" aria-label="结果摘要"></dl>

          <div class="sw-result-sections" id="sw-resultSections">
            <section class="result-section" data-section="allergen"><h3>01 / 过敏原</h3><div id="sw-allergenContent"></div></section>
            <section class="result-section" data-section="ingredient"><h3>02 / 配料顺序</h3><div id="sw-ingredientContent"></div></section>
            <section class="result-section" data-section="additive"><h3>03 / GB 2760 添加剂核对</h3><div id="sw-additiveContent"></div></section>
            <section class="result-section" data-section="nutrition"><h3>04 / 营养成分</h3><div id="sw-nutritionContent"></div></section>
          </div>

          <div class="sw-row sw-result-foot">
            <button class="sw-btn sw-btn-compare" type="button" data-sw-flow="compare">用这款和另一款比</button>
            <button class="sw-btn" type="button" data-sw-flow="export">导出文字报告 ↓</button>
            <button class="sw-btn" type="button" data-sw-flow="packcheck">查保质期 / SC 编号</button>
            <button class="sw-btn sw-btn-accent" type="button" data-sw-nav="archive">进入三维档案阵列 →</button>
          </div>
          <p class="sw-status" id="sw-disclaimerBox"></p>
        </section>
      </div>
    `;
  }

  private bindEvents() {
    const { fileInput, labelInput, resultElements } = this.els;

    this.root.addEventListener("click", (event) => {
      const target = event.target as Element;
      const nav = target.closest<HTMLElement>("[data-sw-nav]");
      if (nav) {
        this.navigate(nav.dataset.swNav || "", nav);
        return;
      }
      const flow = target.closest<HTMLElement>("[data-sw-flow]");
      if (flow) {
        this.runFlowAction(flow.dataset.swFlow || "", flow);
        return;
      }
      const sample = target.closest<HTMLElement>("[data-sw-sample]");
      if (sample && SAMPLES[sample.dataset.swSample || ""]) this.loadSample(SAMPLES[sample.dataset.swSample!], "sample");
    });

    this.q("sw-uploadZone").addEventListener("click", () => this.pickPhoto("new"));
    this.els.appendPhotoBtn.addEventListener("click", () => this.pickPhoto("append"));
    this.els.appendSideBtn.addEventListener("click", () => this.pickPhoto("append"));
    this.q("sw-pasteBtn").addEventListener("click", () => this.startTextFood());
    this.q("sw-sampleImageBtn").addEventListener("click", () => {
      void this.loadPhoto(loadSampleImage, "教学示例包装图（合成测试图，非实物）", "new");
    });
    fileInput.addEventListener("change", () => {
      const file = fileInput.files?.[0];
      const mode = this.pickMode;
      fileInput.value = "";
      if (file) void this.loadPhoto(() => decodeOcrImage(file), file.name || "包装照片", mode);
    });
    this.els.startOcrBtn.addEventListener("click", () => void this.recognize());
    this.els.analyzeBtn.addEventListener("click", () => this.confirm());
    this.q("sw-clearBtn").addEventListener("click", () => this.clearFood());
    labelInput.addEventListener("input", () => this.onDraftInput());
    labelInput.addEventListener("keydown", (event) => {
      if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
        event.preventDefault();
        this.confirm();
      }
    });

    resultElements.goalBar.addEventListener("click", (event) => {
      const button = (event.target as Element).closest<HTMLElement>("[data-goal]");
      if (!button || !this.food.confirmed) return;
      this.goal = button.dataset.goal || "overall";
      this.refreshInsights();
    });
    resultElements.insightPanel.addEventListener("click", (event) => {
      const target = event.target as Element;
      const portion = target.closest<HTMLElement>("[data-portion]");
      if (portion && this.food.confirmed) {
        const value = Number(portion.dataset.portion);
        if (Number.isFinite(value) && value > 0) {
          this.portionAmount = value;
          this.refreshInsights();
        }
        return;
      }
      const action = target.closest<HTMLElement>("[data-action]")?.dataset.action;
      if (action === "retake-photo") this.pickPhoto("append");
      else if (action === "edit-text") this.focusText();
    });
    resultElements.insightPanel.addEventListener("change", (event) => {
      const input = event.target as HTMLInputElement;
      if (!this.food.confirmed) return;
      if (input?.id === "portionInput") {
        const value = Number(input.value);
        if (Number.isFinite(value) && value > 0) {
          this.portionAmount = value;
          this.refreshInsights();
        }
      } else if (input?.id === "netContentInput") {
        const raw = input.value.trim();
        const value = Number(raw);
        if (!raw || (Number.isFinite(value) && value > 0)) {
          this.portionAmount = setUserNet(this.food, raw);
          this.refreshInsights();
        } else {
          // 输入无效时保留原来的净含量，页面和导出保持一致。
          input.value = this.food.userNet === null ? "" : String(this.food.userNet);
        }
      }
    });
  }

  private navigate(target: string, trigger: HTMLElement) {
    if (target === "archive") {
      this.returnFocus = trigger;
      this.callbacks.onEnterArchive();
    } else if (target === "compare") {
      this.returnFocus = trigger;
      this.callbacks.onOpenCompare();
    } else if (target === "batch") {
      this.callbacks.onOpenPackCheck(trigger);
    } else if (target === "ref") {
      this.callbacks.onOpenRefModal(trigger);
    }
  }

  private runFlowAction(action: string, trigger: HTMLElement) {
    if (action === "photo") this.pickPhoto("new");
    else if (action === "paste") this.startTextFood();
    else if (action === "recognize") void this.recognize();
    else if (action === "text") this.useTextInstead();
    else if (action === "confirm") this.confirm();
    else if (action === "focus") this.focusText();
    else if (action === "revert") this.revertDraft();
    else if (action === "discard") this.discardAppend();
    else if (action === "compare") this.openCompare(trigger);
    else if (action === "export") this.exportReport();
    else if (action === "packcheck") this.callbacks.onOpenPackCheck(trigger);
  }

  // ---------------------------------------------------------------------------
  // 食品的开始、照片、识别与确认
  // ---------------------------------------------------------------------------

  /** 换一款新食品。当前食品已有报告时，把它收进“上一个食品”的摘要，和新食品隔开。 */
  private beginFood(init: Parameters<typeof createFood>[0]) {
    if (this.food.confirmed) this.stashPrevious(this.food.confirmed.name);
    this.food = createFood(init);
    this.appendStack = [];
    this.portionAmount = null;
    this.preview.clear();
    this.els.labelInput.value = this.food.draft;
    this.renderReport();
  }

  private stashPrevious(name: string) {
    this.previous = { name };
    this.els.previousSummary.textContent = `上一个食品：${name}（点开查看摘要）`;
    this.els.previousBody.innerHTML = `
      <p class="sw-stale-note">以下只对应上一个食品「${escapeHtml(name)}」。</p>
      <div class="sw-quick-badges">${this.els.quickBadges.innerHTML}</div>
      <dl class="summary">${this.els.resultElements.summary.innerHTML}</dl>
    `;
    this.els.previousDetails.open = false;
  }

  private pickPhoto(mode: "new" | "append") {
    this.pickMode = mode === "append" && canAppend(this.food) ? "append" : "new";
    this.els.fileInput.click();
  }

  private loadSample(text: string, origin: "sample" | "archive") {
    this.notice = "";
    this.beginFood({ origin, draft: text });
    this.confirm();
  }

  private startTextFood() {
    this.notice = "";
    // 只有文字草稿时不丢弃，继续编辑；当前食品有照片或报告时才换新食品。
    if (this.food.confirmed || this.food.photo) this.beginFood({ origin: "text" });
    this.sync();
    this.focusText();
  }

  private async loadPhoto(source: () => Promise<any>, label: string, requested: "new" | "append") {
    const mode = requested === "append" && canAppend(this.food) ? "append" : "new";
    this.notice = this.food.photoState === "recognizing" ? "上一张照片的识别结果不会写入。" : "";
    if (mode === "new") this.beginFood({ origin: "photo" });
    else this.appendStack.push(this.captureRestorePoint());
    const food = this.food;
    food.photo = { url: "", label, owned: false };
    food.photoCount += 1;
    food.photoMode = mode;
    if (mode === "append") {
      food.appendBase = food.draft.trim();
      food.currentPhotoUsed = false;
      food.lastRecognized = "";
    }
    food.photoState = "loading";
    food.progress = { message: "正在载入照片…", percent: 8 };
    food.error = "";
    const ticket = issueTicket(food, "decode", { mode });
    this.preview.clear();
    this.sync();
    try {
      const image = await source();
      if (!ticketIsCurrent(this.food, ticket)) return;
      settleTicket(food, ticket);
      this.preview.show(image);
      this.preview.setEnabled(true);
      food.photoState = "ready";
    } catch (error: any) {
      if (!ticketIsCurrent(this.food, ticket)) return;
      settleTicket(food, ticket);
      const point = mode === "append" ? this.appendStack.pop() : undefined;
      if (point) {
        this.restorePhoto(point);
      } else {
        food.photo = null;
        food.photoCount = Math.max(0, food.photoCount - 1);
        food.photoState = "failed";
      }
      food.error = withTextHint(error?.message || "无法读取图片。", "可以换一张照片，或直接粘贴文字。");
    }
    this.sync();
    if (food.photoState === "ready") this.els.previewWrap.scrollIntoView({ block: "nearest", behavior: prefersReducedMotion() ? "auto" : "smooth" });
  }

  private async recognize() {
    const food = this.food;
    const image = this.preview.image;
    if (!image || food.photoState === "loading" || food.photoState === "recognizing") return;
    const ticket = issueTicket(food, "ocr", { mode: food.photoMode });
    food.photoState = "recognizing";
    food.error = "";
    food.progress = {
      message: pendingOcrJobs() > 0 ? "排在前一次识别之后，稍后开始…" : "正在启动本机文字识别…",
      percent: 5,
    };
    this.notice = "";
    this.preview.setEnabled(false);
    this.sync();
    const job = runBrowserOcr(
      image,
      (message, percent) => {
        if (!ticketIsCurrent(this.food, ticket)) return;
        food.progress = { message, percent: Math.max(food.progress.percent, percent) };
        this.syncProgress();
      },
      // 结果已作废（换图、改用文字、清空）时，轮到它也直接跳过。
      { crop: this.preview.region(), isCancelled: () => !ticketIsCurrent(this.food, ticket) },
    );
    try {
      const result = await job;
      if (!ticketIsCurrent(this.food, ticket)) return;
      if (!result.text?.trim()) {
        settleTicket(food, ticket);
        food.photoState = "ready";
        food.error = "照片里没有识别到文字。可以重新框选标签文字区域再试，或直接粘贴文字。";
      } else {
        applyRecognizedText(food, ticket, result.text);
        // 不显示整体置信度：数字、单位、过敏原仍可能认错，提示语只引导用户核对。
        food.progress = { message: "已在本机完成识别，请对照照片核对文字。", percent: 100 };
        this.els.labelInput.value = food.draft;
      }
    } catch (error: any) {
      if (!ticketIsCurrent(this.food, ticket)) return;
      settleTicket(food, ticket);
      food.photoState = "ready";
      food.error = withTextHint(error?.message || "识图没有完成。", "可以重试，或直接粘贴文字。");
    }
    this.preview.setEnabled(true);
    this.sync();
  }

  private captureRestorePoint(): RestorePoint {
    const food = this.food;
    const image = this.preview.image;
    const busy = food.photoState === "loading" || food.photoState === "recognizing";
    return {
      image,
      photo: image ? food.photo : null,
      photoState: !image ? "none" : busy ? "ready" : food.photoState,
      photoMode: food.photoMode,
      photoCount: food.photoCount,
      photosUsed: food.photosUsed,
      currentPhotoUsed: food.currentPhotoUsed,
      lastRecognized: food.lastRecognized,
      appendBase: food.appendBase,
    };
  }

  private restorePhoto(point: RestorePoint) {
    const food = this.food;
    food.task = null;
    food.photo = point.photo;
    food.photoState = point.photoState;
    food.photoMode = point.photoMode;
    food.photoCount = point.photoCount;
    food.photosUsed = point.photosUsed;
    food.currentPhotoUsed = point.currentPhotoUsed;
    food.lastRecognized = point.lastRecognized;
    food.appendBase = point.appendBase;
    if (point.image) {
      this.preview.show(point.image);
      this.preview.setEnabled(true);
    } else {
      this.preview.clear();
    }
  }

  /** 放弃还没识别的补拍照片，恢复补拍前的照片。 */
  private discardAppend() {
    const point = this.appendStack.pop();
    if (point) this.restorePhoto(point);
    this.notice = "已放弃这张补拍照片。";
    this.sync();
  }

  /**
   * 不再等这张照片，改在文本框里输入。正在运行的识别无法中途停下，结果回来时会被忽略；还在排队的直接跳过。
   * 补拍照片直接放弃并恢复上一张；新食品的照片若已载入，保留作参照。
   */
  private useTextInstead() {
    const food = this.food;
    const wasRecognizing = food.photoState === "recognizing";
    if (food.photoMode === "append" && (food.photoState === "loading" || wasRecognizing)) {
      const point = this.appendStack.pop();
      if (point) this.restorePhoto(point);
      this.notice = wasRecognizing ? "这张补拍照片的识别结果不会写入。" : "";
    } else if (food.photoState === "loading") {
      food.task = null;
      food.photo = null;
      food.photoCount = Math.max(0, food.photoCount - 1);
      food.photoState = "none";
      this.preview.clear();
    } else if (wasRecognizing) {
      food.task = null;
      food.photoState = "ready";
      this.preview.setEnabled(true);
      this.notice = "这次识别的结果不会写入。";
    }
    this.sync();
    this.focusText();
  }

  private onDraftInput() {
    const food = this.food;
    food.draft = this.els.labelInput.value;
    if (food.origin === "empty") food.origin = "text";
    // 改回与已确认版本一致时，补拍或重新识别带来的待核对状态随之结束。
    if (food.confirmed && food.draft.trim() === food.confirmed.text) food.reviewPending = false;
    food.error = "";
    this.notice = "";
    this.sync();
  }

  private confirm() {
    const food = this.food;
    if (food.photoState === "loading" || food.photoState === "recognizing") return;
    const text = food.draft.trim();
    if (!text) {
      food.error = "请先选择照片、点一个示例，或在文本框里粘贴标签文字。";
      this.sync();
      this.focusText();
      return;
    }
    const mode = food.ocrUsed ? "ocr" : "text";
    const analysis = analyzeLabel(text, mode);
    if (!analysis.ok) {
      food.error = analysis.error || "解读失败，请检查输入的文字。";
      this.sync();
      return;
    }
    if (food.confirmed?.text !== text) this.portionAmount = null;
    // 缩略图记下确认时用上的照片，之后带入对比只用这一张。
    const thumbUrl = food.currentPhotoUsed && this.preview.image ? makeThumbnail(this.preview.image) : null;
    const thumb = thumbUrl ? { url: thumbUrl, label: food.photo?.label || "包装照片" } : (food.confirmed?.thumb ?? null);
    confirmDraft(food, {
      analysis,
      mode,
      name: extractFoodName(text, analysis, "未命名食品"),
      thumb: food.photosUsed > 0 ? thumb : null,
    });
    this.appendStack = [];
    this.notice = "";
    this.previous = null;
    this.renderReport();
    this.sync();
    this.els.result.scrollIntoView({ behavior: prefersReducedMotion() ? "auto" : "smooth", block: "start" });
  }

  private revertDraft() {
    const food = this.food;
    if (!food.confirmed) return;
    // 撤销到已确认的版本：自确认以来的补拍照片一起撤回，恢复确认时的照片。
    if (this.appendStack.length) this.restorePhoto(this.appendStack[0]);
    this.appendStack = [];
    food.draft = food.confirmed.text;
    food.reviewPending = false;
    food.ocrUsed = food.confirmed.mode === "ocr";
    food.photosUsed = food.confirmed.photoCount;
    food.error = "";
    this.els.labelInput.value = food.draft;
    this.sync();
  }

  private clearFood() {
    this.food = createFood();
    this.appendStack = [];
    this.previous = null;
    this.portionAmount = null;
    this.notice = "";
    this.preview.clear();
    this.els.labelInput.value = "";
    this.renderReport();
    this.sync();
    this.els.labelInput.focus();
  }

  private openCompare(trigger: HTMLElement) {
    const food = this.food;
    if (food.confirmed && food.draft.trim() === food.confirmed.text) {
      this.returnFocus = trigger;
      this.callbacks.onOpenCompare(this.snapshot() ?? undefined);
      return;
    }
    if (food.confirmed) {
      // 带过去的应该是页面上显示的那份报告，先让用户确认修改，避免两边不一致。
      const busy = food.photoState === "loading" || food.photoState === "recognizing";
      this.notice = busy
        ? "照片还在识别。识别完成并确认后，再带入对比。"
        : "文本框里的修改还没更新到报告，请先重新解读或撤销修改，再带入对比。";
      this.sync();
      if (!busy) this.els.analyzeBtn.focus({ preventScroll: true });
      this.els.flow.scrollIntoView({ block: "nearest" });
      return;
    }
    this.returnFocus = trigger;
    this.callbacks.onOpenCompare();
  }

  private exportReport() {
    const food = this.food;
    const confirmed = food.confirmed;
    if (!confirmed) return;
    const info = buildGoalInsights(confirmed.analysis, {
      goal: this.goal,
      portionAmount: this.portionAmount,
      userNetContent: food.userNet,
      rawText: confirmed.text,
    });
    const stale = food.draft.trim() !== confirmed.text;
    const report = buildReportText(confirmed.analysis, {
      inputText: confirmed.text,
      sourceMode: confirmed.mode,
      foodName: confirmed.name,
      sections: [buildPortionReportSection(info, GOAL_LABELS[this.goal] ?? this.goal)],
      notes: stale ? ["导出时文本框里还有未确认的修改，这份报告按已确认的文字生成，与页面上显示的报告一致。"] : [],
    });
    downloadText(report, `食安智探-${safeFileName(confirmed.name)}-标签解读.txt`);
  }

  private focusText() {
    const input = this.els.labelInput;
    input.focus({ preventScroll: true });
    input.scrollIntoView({ block: "center", behavior: prefersReducedMotion() ? "auto" : "smooth" });
  }

  // ---------------------------------------------------------------------------
  // 渲染
  // ---------------------------------------------------------------------------

  private sourceLine(confirmed: ConfirmedFood) {
    const base = `来自${sourceDescription(confirmed.mode)}`;
    if (confirmed.photoUsed && confirmed.photoCount > 1) return `${base}，含补拍的照片，共 ${confirmed.photoCount} 张`;
    if (!confirmed.photoUsed && this.food.photo) return `${base}；上方照片没有识别，未用于本次解读`;
    return base;
  }

  private updateSectionOrder() {
    const orderMap: Record<string, string[]> = {
      allergen: ["allergen", "ingredient", "additive", "nutrition"],
      "low-sugar": ["nutrition", "ingredient", "additive", "allergen"],
      "low-sodium": ["nutrition", "ingredient", "additive", "allergen"],
      protein: ["nutrition", "ingredient", "additive", "allergen"],
      overall: ["allergen", "nutrition", "ingredient", "additive"],
    };
    for (const key of orderMap[this.goal] || orderMap.overall) {
      const section = this.els.resultSections.querySelector<HTMLElement>(`[data-section="${key}"]`);
      if (section) this.els.resultSections.appendChild(section);
    }
  }

  private renderReport() {
    const confirmed = this.food.confirmed;
    const { result, resultElements } = this.els;
    if (!confirmed) {
      result.classList.remove("show");
      return;
    }
    this.els.quickBadges.innerHTML = buildQuickBadgesHtml(confirmed.analysis);
    renderAnalysis(resultElements, confirmed.analysis, {
      sourceMode: confirmed.mode,
      goal: this.goal,
      portionAmount: this.portionAmount,
      userNetContent: this.food.userNet,
      rawText: confirmed.text,
    });
    resultElements.source.textContent = this.sourceLine(confirmed);
    this.els.resultFood.textContent = `食品：${confirmed.name}`;
    this.updateSectionOrder();
    result.classList.add("show");
  }

  private refreshInsights() {
    const confirmed = this.food.confirmed;
    if (!confirmed) return;
    renderGoalBar(this.els.resultElements.goalBar, this.goal);
    renderInsights(this.els.resultElements.insightPanel, confirmed.analysis, {
      goal: this.goal,
      portionAmount: this.portionAmount,
      userNetContent: this.food.userNet,
      rawText: confirmed.text,
    });
    this.updateSectionOrder();
  }

  private flowContent(stage: FoodStage): { text: string; actions: FlowAction[] } {
    const food = this.food;
    switch (stage) {
      case "loading":
        return { text: "正在载入照片…", actions: [{ action: "text", label: "改用文字输入" }] };
      case "photo-ready":
        return food.photoMode === "append"
          ? {
              text: "补拍的照片已载入。识别后，文字会追加到当前食品的文字后面。",
              actions: [
                { action: "recognize", label: "识别补拍的照片", primary: true },
                { action: "discard", label: "放弃补拍" },
              ],
            }
          : {
              text: "照片已载入，还没识别。可以先框选配料表和营养成分表区域，再识别文字。",
              actions: [
                { action: "recognize", label: "识别文字", primary: true },
                { action: "text", label: "改用文字输入" },
              ],
            };
      case "recognizing":
        return {
          text: "正在本机识别照片文字，完成前文本框暂时不能编辑。",
          actions: [{ action: "text", label: "改用文字输入" }],
        };
      case "review":
        return {
          text: "已识别，待核对。请对照照片检查过敏原、数字、单位和净含量，改好后再确认。",
          actions: [
            { action: "confirm", label: "确认并解读", primary: true },
            { action: "focus", label: "去核对文字" },
            ...(food.confirmed ? [{ action: "revert", label: "撤销修改" }] : []),
          ],
        };
      case "draft":
        return { text: "文字还没解读。核对无误后开始解读。", actions: [{ action: "confirm", label: "开始解读", primary: true }] };
      case "confirmed":
        return {
          text: "已解读。可以导出文字报告，或带入另一款食品做同基准对比。",
          actions: [
            { action: "compare", label: "和另一款比", primary: true },
            { action: "export", label: "导出文字报告" },
            { action: "packcheck", label: "查保质期 / SC 编号" },
          ],
        };
      case "stale":
        return {
          text: "文字已修改，报告还没更新。",
          actions: [
            { action: "confirm", label: "按新文字重新解读", primary: true },
            { action: "revert", label: "撤销修改" },
          ],
        };
      default:
        return {
          text: "拍照或选一张包装背面的照片，也可以在文本框里粘贴标签文字，或点一个示例。",
          actions: [
            { action: "photo", label: "拍照或选图", primary: true },
            { action: "paste", label: "粘贴文字" },
          ],
        };
    }
  }

  private syncProgress() {
    const food = this.food;
    this.els.ocrProgressText.textContent = food.progress.message || "正在本机识别照片文字…";
    const fraction = Math.max(0.05, Math.min(1, (food.progress.percent || 5) / 100));
    this.els.ocrProgressBar.style.transform = `scaleX(${fraction})`;
  }

  /** 按当前食品刷新照片面板、文本框按钮、下一步提示和报告的过期标记。 */
  private sync() {
    const food = this.food;
    const stage = foodStage(food);
    const els = this.els;
    const hasImage = Boolean(this.preview.image);
    const busy = stage === "loading" || stage === "recognizing";

    els.previewWrap.hidden = !(food.photo && (hasImage || stage === "loading"));
    els.grid.classList.toggle("has-photo", !els.previewWrap.hidden);
    els.previewName.textContent = food.photo
      ? `${food.photo.label}${food.photoCount > 1 ? `（第 ${food.photoCount} 张）` : ""}`
      : "";
    els.photoModeBadge.textContent =
      food.photoMode === "append"
        ? "补拍同一食品：识别出的文字会追加到当前文字后面。"
        : "新食品：识别出的文字会替换文本框里的内容。";
    els.photoModeBadge.classList.toggle("is-append", food.photoMode === "append");
    els.startOcrBtn.disabled = !hasImage || busy;
    els.startOcrBtn.textContent = food.photoState === "recognized" ? "重新识别这张照片" : "识别文字";
    els.appendSideBtn.disabled = busy || !canAppend(food);
    els.appendPhotoBtn.disabled = busy || !canAppend(food);
    els.ocrProgressWrap.hidden = !busy;
    this.syncProgress();

    els.labelInput.readOnly = stage === "recognizing";
    els.analyzeBtn.disabled = busy;
    els.analyzeBtn.textContent =
      stage === "review" ? "确认并解读" : stage === "stale" ? "按新文字重新解读" : "开始解读";

    const reportStale = Boolean(food.confirmed) && (stage === "stale" || stage === "review");
    els.result.classList.toggle("is-stale", reportStale);
    els.staleBanner.hidden = !reportStale;
    els.staleBanner.textContent =
      stage === "review"
        ? food.photoMode === "append"
          ? "补拍的照片已识别并追加到文本框，下面仍是追加前的报告。核对后点「确认并解读」更新，或撤销修改。"
          : "照片已重新识别，文本框里的文字已更新，下面仍是之前的报告。核对后点「确认并解读」更新，或撤销修改。"
        : "文本框里的文字改过了，下面仍是修改前的报告。点「按新文字重新解读」更新，或撤销修改。";
    els.previous.hidden = !this.previous;

    const name =
      food.confirmed?.name || extractFoodName(food.draft, null, "") || (food.photo ? `照片「${food.photo.label}」` : "");
    els.flowFood.textContent = stage === "empty" && !name ? "还没有食品" : `当前食品：${name || "未命名"}`;
    const { text, actions } = this.flowContent(stage);
    els.flowText.textContent = this.notice ? `${this.notice}${text}` : text;
    els.flowError.textContent = food.error;
    els.flowError.hidden = !food.error;
    els.flow.dataset.stage = stage;
    const key = `${stage}|${actions.map((action) => action.label).join("|")}`;
    if (key !== this.flowKey) {
      this.flowKey = key;
      els.flowActions.innerHTML = actions
        .map(
          (action) =>
            `<button class="sw-btn${action.primary ? " sw-btn-solid" : ""}" type="button" data-sw-flow="${action.action}">${escapeHtml(action.label)}</button>`,
        )
        .join("");
    }
  }
}
