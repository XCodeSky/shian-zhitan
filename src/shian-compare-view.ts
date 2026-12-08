// 食安智探「两款食品同基准对比」工作台（含精简版莱茵轨道扫描转场）
//
// A、B 两个位置各放一条食品记录（见 src/shian/food-session.js），照片、草稿、已确认版本、
// 手填净含量和识别任务都跟着食品走：交换时整条记录一起移动，清空或替换时旧任务作废、
// 旧图片地址释放。识别出的文字先进草稿，用户确认后才参与对比；报告与导出只用已确认版本。

import "./shian-compare-view.css";
import { analyzeLabel } from "./shian/engine.js";
import {
  applyRecognizedText,
  confirmDraft,
  createBoard,
  createFood,
  extractFoodName,
  foodStage,
  hasContent,
  issueTicket,
  packSource,
  releasePhoto,
  replaceSlot,
  setUserNet,
  settleTicket,
  slotOf,
  swapBoard,
  ticketIsCurrent,
  type Board,
  type Food,
  type PackSource,
  type Ticket,
} from "./shian/food-session.js";
import { detectNetContent } from "./shian/insights.js";
import {
  compareMeasurements,
  formatMeasurement,
  parseNutrientMeasurement,
  scaleMeasurement,
} from "./shian/nutrition-math.js";
import { decodeOcrImage, pendingOcrJobs, runBrowserOcr } from "./shian/ocr.js";
import { escapeHtml } from "./shian/render.js";
import { describeAllergen } from "./shian/report.js";
import { downloadText, makeThumbnail, safeFileName, SAMPLES, type FoodSnapshot } from "./shian-workspace";
import { SurfaceTransition } from "./ui-transitions";

type CompareMode = "per100" | "perPack";
type SlotKey = "a" | "b";

type MetricVal = {
  per100: any | null;
  perPack: any | null;
  rawValue: string | null;
  unit: string;
  conflicted: boolean;
};

type CompareProfile = {
  title: string;
  benchmark: string;
  netLabel: string;
  confirmedNet: number | null;
  netSource: "label" | "user" | "none";
  netUnitMismatch: boolean;
  netUnitMismatchNote: string;
  canNormalizePer100: boolean;
  unitKind: "g" | "ml" | "serving";
  consistencyWarnings: string[];
  conflictedItems: Set<string>;
  metrics: {
    energy: MetricVal;
    sugar: MetricVal;
    sodium: MetricVal;
    protein: MetricVal;
    fat: MetricVal;
  };
  confirmedAllergens: string[];
  possibleAllergens: string[];
  uncertainAllergens: string[];
  otherDeclaredAllergens: string[];
  unmentionedAllergens: string[];
  ledgerAdditives: Array<{ name: string; fn: string; uncertain: boolean }>;
  otherAdditives: string[];
};

type CompareCallbacks = {
  onOpenWorkbench: () => void;
  onEnterArchive: () => void;
  onOpenPackCheck: (trigger: HTMLElement | null, slot?: SlotKey) => void;
  onOpenRefModal: (trigger: HTMLElement | null) => void;
};

const GOAL_LIST = [
  { id: "overall", label: "综合看" },
  { id: "low-sugar", label: "想少糖" },
  { id: "low-sodium", label: "想少盐" },
  { id: "protein", label: "关注蛋白质" },
  { id: "allergen", label: "查过敏原" },
];

const SAMPLE_BUTTONS: Array<[string, string]> = [
  ["biscuit", "原味小麦饼干"],
  ["drink", "零糖气泡饮品"],
  ["coffee", "三合一速溶咖啡"],
  ["cola", "无糖可乐饮料"],
  ["yogurt", "风味低温酸奶"],
  ["noodles", "川香麻辣方便面"],
  ["chicken", "卤香即食鸡胸肉"],
  ["nut_snack", "夹心海苔坚果脆"],
];

function emptyMetric(unit: string): MetricVal {
  return { per100: null, perPack: null, rawValue: null, unit, conflicted: false };
}

function extractProfile(
  rawText: string,
  analysis: any,
  fallbackTitle: string,
  userNetAmount: number | null = null,
): CompareProfile {
  const titleMatch = rawText.match(/(?:产品名称|商品名称|商品名|品名)(?:[^：:\n]{0,24})?[：:]\s*([^\n（(●•·|｜]+)/);
  const top2 = (analysis?.all_ingredients ?? []).slice(0, 2).join(" / ");
  const cleanTitle = titleMatch
    ? titleMatch[1].replace(/\s+[A-Z][A-Z0-9\s]{4,}$/, "").trim()
    : "";
  const title = cleanTitle || top2 || fallbackTitle;

  const table = analysis?.nutrition?.tables?.[0];
  const benchmark = String(table?.benchmark || "");
  const basisUnitRaw = String(table?.basis?.unit || "");
  const isLiquidFromTable = /毫升|ml/i.test(benchmark) || /ml/i.test(basisUnitRaw);
  const isSolidFromTable = /克|g\b/i.test(benchmark) || /^g$/i.test(basisUnitRaw);

  const basisMatch = benchmark.match(/每\s*(?:份|包|袋|瓶|条)?\s*[（(]?\s*(\d+(?:\.\d+)?)\s*(克|g|毫升|ml)\s*[)）]?/i);
  const basisAmount =
    (table?.basis?.amount && table.basis.amount > 0 && /g|ml|克|毫升/i.test(basisUnitRaw || benchmark)
      ? Number(table.basis.amount)
      : null) ?? (basisMatch ? Number(basisMatch[1]) : null);

  const canNormalizePer100 = Boolean(table && basisAmount !== null && basisAmount > 0 && (isLiquidFromTable || isSolidFromTable || basisMatch));
  const unitKind: "g" | "ml" | "serving" = canNormalizePer100 ? (isLiquidFromTable ? "ml" : "g") : "serving";
  const expectedNetUnit = unitKind === "ml" ? "mL" : unitKind === "g" ? "g" : "";

  const net = detectNetContent(rawText, expectedNetUnit || "g");
  const netUnitMismatch = Boolean(
    !(userNetAmount !== null && Number.isFinite(userNetAmount) && userNetAmount > 0) &&
      net.detected &&
      net.amount &&
      expectedNetUnit &&
      net.unit &&
      net.unit !== expectedNetUnit
  );
  const netUnitMismatchNote = netUnitMismatch
    ? `净含量为 ${net.amount} ${net.unit}，与营养表基准（${expectedNetUnit}）单位不同，无法直接换算整包；可填入同单位（${expectedNetUnit}）净含量后再算。`
    : "";

  const hasLabelNet = Boolean(net.detected && net.amount && net.amount > 0 && !netUnitMismatch);
  const hasUserNet = userNetAmount !== null && Number.isFinite(userNetAmount) && userNetAmount > 0;
  const confirmedNet = hasUserNet ? userNetAmount : hasLabelNet ? net.amount : null;
  const netSource: "label" | "user" | "none" = hasUserNet ? "user" : hasLabelNet ? "label" : "none";

  const toPer100 = canNormalizePer100 && basisAmount ? 100 / basisAmount : null;

  const displayUnit = unitKind === "ml" ? "mL" : unitKind === "g" ? "g" : "份";
  const singleNoun = unitKind === "ml" ? "单瓶" : "单包";
  const netLabel =
    confirmedNet !== null
      ? netSource === "user"
        ? `净含量 ${confirmedNet} ${displayUnit}（手动确认）`
        : net.isMultiPack && net.totalAmount
          ? `${singleNoun} ${confirmedNet} ${displayUnit}（整箱/${net.count}${unitKind === "ml" ? "瓶" : "包"}合计 ${net.totalAmount} ${displayUnit}）`
          : `净含量 ${confirmedNet} ${displayUnit}`
      : netUnitMismatch
        ? `净含量 ${net.amount} ${net.unit} 与原表（${displayUnit}）单位不一致`
        : `净含量未知（原表：${benchmark || "未标示"}）`;

  const consistencyWarnings: string[] = table?.consistencyWarnings ?? [];
  const conflictedItems = new Set<string>(table?.conflictedItems ?? []);

  const metrics = {
    energy: emptyMetric("kJ"),
    sugar: emptyMetric("g"),
    sodium: emptyMetric("mg"),
    protein: emptyMetric("g"),
    fat: emptyMetric("g"),
  };

  for (const row of table?.rows ?? []) {
    const name = String(row.item || "").replace(/^[—\-–\s]+/, "").trim();
    const meas = parseNutrientMeasurement(name, row.value);
    if (meas.canonicalAmount === null) continue;
    const per100 = toPer100 !== null ? scaleMeasurement(meas, toPer100) : null;
    const perPack = per100 !== null && confirmedNet !== null ? scaleMeasurement(per100, confirmedNet / 100) : null;
    const m = (unit: string): MetricVal => ({
      per100,
      perPack,
      rawValue: String(row.value || ""),
      unit,
      conflicted: conflictedItems.has(name),
    });
    if (name === "能量" && metrics.energy.rawValue === null) metrics.energy = m("kJ");
    else if (name === "糖" && metrics.sugar.rawValue === null) metrics.sugar = m("g");
    else if (name === "钠" && metrics.sodium.rawValue === null) metrics.sodium = m("mg");
    else if (name === "蛋白质" && metrics.protein.rawValue === null) metrics.protein = m("g");
    else if (name === "脂肪" && metrics.fat.rawValue === null) metrics.fat = m("g");
  }

  return {
    title,
    benchmark: benchmark || "未标示",
    netLabel,
    confirmedNet,
    netSource,
    netUnitMismatch,
    netUnitMismatchNote,
    canNormalizePer100,
    unitKind,
    consistencyWarnings,
    conflictedItems,
    metrics,
    confirmedAllergens: (analysis?.allergens?.confirmed ?? []).map(describeAllergen),
    possibleAllergens: (analysis?.allergens?.possible ?? []).map(describeAllergen),
    uncertainAllergens: (analysis?.allergens?.uncertain ?? []).map(describeAllergen),
    otherDeclaredAllergens: (analysis?.allergens?.other_declared ?? []).map(
      (x: any) => `${x.name}（${x.level === "confirmed" ? "明确" : "可能"}；原文：“${x.evidence}”）`,
    ),
    unmentionedAllergens: analysis?.allergens?.unmentioned ?? [],
    ledgerAdditives: (analysis?.ledger_additives ?? []).map((a: any) => ({
      name: String(a.processUncertain ? a.token : a.name || a.token),
      fn: String(a.function || ""),
      uncertain: Boolean(a.processUncertain),
    })),
    otherAdditives: analysis?.out_of_ledger_additives ?? [],
  };
}

function fmtMeas(m: any | null, fallback = "未标示"): string {
  return formatMeasurement(m, fallback);
}

function metricRiskTone(
  key: keyof CompareProfile["metrics"],
  per100: number | null,
  isBetter: boolean,
): { barCls: string; valCls: string } {
  if (per100 === null) return { barCls: "tone-neutral", valCls: "" };
  if (key === "protein") {
    if (per100 >= 12) return { barCls: "tone-good", valCls: isBetter ? "is-better" : "" };
    return { barCls: isBetter ? "tone-better" : "tone-neutral", valCls: isBetter ? "is-better" : "" };
  }
  if (key === "sugar") {
    if (per100 >= 22.5) return { barCls: "tone-danger", valCls: "is-risk" };
    if (per100 >= 15) return { barCls: "tone-high", valCls: "is-risk" };
    if (per100 >= 10) return { barCls: "tone-mild", valCls: "" };
    return { barCls: isBetter ? "tone-better" : "tone-neutral", valCls: isBetter ? "is-better" : "" };
  }
  if (key === "sodium") {
    if (per100 >= 800) return { barCls: "tone-danger", valCls: "is-risk" };
    if (per100 >= 500) return { barCls: "tone-high", valCls: "is-risk" };
    if (per100 >= 350) return { barCls: "tone-mild", valCls: "" };
    return { barCls: isBetter ? "tone-better" : "tone-neutral", valCls: isBetter ? "is-better" : "" };
  }
  if (key === "fat") {
    if (per100 >= 20) return { barCls: "tone-danger", valCls: "is-risk" };
    if (per100 >= 15) return { barCls: "tone-high", valCls: "is-risk" };
    return { barCls: isBetter ? "tone-better" : "tone-neutral", valCls: isBetter ? "is-better" : "" };
  }
  if (key === "energy") {
    if (per100 >= 2000) return { barCls: "tone-danger", valCls: "is-risk" };
    if (per100 >= 1700) return { barCls: "tone-high", valCls: "is-risk" };
    return { barCls: isBetter ? "tone-better" : "tone-neutral", valCls: isBetter ? "is-better" : "" };
  }
  return { barCls: "tone-neutral", valCls: "" };
}

function buildVerdict(a: CompareProfile, b: CompareProfile, goal: string, mode: CompareMode) {
  const canCompareNumbers =
    mode === "per100"
      ? a.canNormalizePer100 && b.canNormalizePer100 && a.unitKind === b.unitKind
      : a.confirmedNet !== null && b.confirmedNet !== null && a.canNormalizePer100 && b.canNormalizePer100;

  if (!canCompareNumbers && goal !== "allergen") {
    if (mode === "perPack") {
      const missing: string[] = [];
      if (a.confirmedNet === null) missing.push(`「${a.title}」`);
      if (b.confirmedNet === null) missing.push(`「${b.title}」`);
      return {
        tone: "warn",
        title: "整包/整瓶对比需先确认净含量",
        detail: missing.length
          ? `${missing.join("、")}未标出净含量，系统不猜测一包/一瓶重量。请在对应食品栏填入净含量，或切换为「按每 100g/mL 同基准」对比。`
          : "原表基准未包含克/毫升重量，无法可靠换算整包用量，请核对原表基准。",
      };
    }
    if (!a.canNormalizePer100 || !b.canNormalizePer100) {
      return {
        tone: "warn",
        title: "当前基准无法直接换算到每 100g/mL",
        detail: `食品 A 原表为「${a.benchmark}」，食品 B 原表为「${b.benchmark}」，缺少克/毫升换算基准，以下仅列出各原表或可核对项。`,
      };
    }
    if (a.unitKind !== b.unitKind) {
      return {
        tone: "warn",
        title: "两款单位不同（每 100g vs 每 100mL），无法直接同基准比高低",
        detail: `「${a.title}」按${a.unitKind === "g" ? "每 100g" : "每 100mL"}计量，「${b.title}」按${b.unitKind === "g" ? "每 100g" : "每 100mL"}计量，不同物理单位不可直接画等号；如均已确认净含量，可切换「按整包/整瓶实际摄入」对比。`,
      };
    }
  }

  const pick = (m: MetricVal) => (mode === "per100" ? m.per100 : m.perPack);
  const scope =
    mode === "per100"
      ? `每 100${a.unitKind === "ml" ? "mL" : "g"} 同基准下`
      : "按已确认整包/整瓶实际摄入对比";

  if (goal === "low-sugar") {
    if (!a.metrics.sugar.conflicted && !b.metrics.sugar.conflicted) {
      const cmp = compareMeasurements(pick(a.metrics.sugar), pick(b.metrics.sugar), "lower");
      if (cmp.status === "separated" && cmp.winner) {
        const better = cmp.winner === "a" ? a : b;
        return {
          tone: "ok",
          title: `想少糖参考：「${better.title}」糖含量更低`,
          detail: `${scope}，${fmtMeas(pick(a.metrics.sugar))} vs ${fmtMeas(pick(b.metrics.sugar))}（${cmp.diffText}）。`,
        };
      }
      if (cmp.status === "overlap") {
        return {
          tone: "warn",
          title: "想少糖对比：两款糖区间重叠，不强排高低",
          detail: `${scope}，${fmtMeas(pick(a.metrics.sugar))} vs ${fmtMeas(pick(b.metrics.sugar))}，含 < / ≤ 上限区间，无法严格区分高低。`,
        };
      }
    }
  }
  if (goal === "low-sodium") {
    if (!a.metrics.sodium.conflicted && !b.metrics.sodium.conflicted) {
      const cmp = compareMeasurements(pick(a.metrics.sodium), pick(b.metrics.sodium), "lower");
      if (cmp.status === "separated" && cmp.winner) {
        const better = cmp.winner === "a" ? a : b;
        return {
          tone: "ok",
          title: `想少盐参考：「${better.title}」钠含量更低`,
          detail: `${scope}，${fmtMeas(pick(a.metrics.sodium))} vs ${fmtMeas(pick(b.metrics.sodium))}（${cmp.diffText}）。`,
        };
      }
      if (cmp.status === "overlap") {
        return {
          tone: "warn",
          title: "想少盐对比：两款钠区间重叠，不强排高低",
          detail: `${scope}，${fmtMeas(pick(a.metrics.sodium))} vs ${fmtMeas(pick(b.metrics.sodium))}。`,
        };
      }
    }
  }
  if (goal === "protein") {
    if (!a.metrics.protein.conflicted && !b.metrics.protein.conflicted) {
      const cmp = compareMeasurements(pick(a.metrics.protein), pick(b.metrics.protein), "higher");
      if (cmp.status === "separated" && cmp.winner) {
        const better = cmp.winner === "a" ? a : b;
        return {
          tone: "info",
          title: `关注蛋白质参考：「${better.title}」蛋白质更高`,
          detail: `${scope}，${fmtMeas(pick(a.metrics.protein))} vs ${fmtMeas(pick(b.metrics.protein))}（${cmp.diffText}）。`,
        };
      }
    }
  }
  if (goal === "allergen") {
    // 绝不按过敏原“总数更少”挑推荐，也不弱化“可能含有”提示，直接并排核对具体致敏原类别
    return {
      tone:
        a.confirmedAllergens.length ||
        b.confirmedAllergens.length ||
        a.possibleAllergens.length ||
        b.possibleAllergens.length
          ? "warn"
          : "info",
      title: "查过敏原并排核对（不按数量评优，请按自身过敏类别逐项核对）",
      detail:
        "不同人对不同过敏原敏感度不同，任何“明确含有”或“可能含有 / 共用设备”均不可被另一款数量多寡抵消；未识别到不能据此判断不含。",
    };
  }

  const notes: string[] = [];
  if (!a.metrics.sugar.conflicted && !b.metrics.sugar.conflicted) {
    const sc = compareMeasurements(pick(a.metrics.sugar), pick(b.metrics.sugar), "lower");
    if (sc.status === "separated" && sc.winner) {
      notes.push(`糖：${sc.winner === "a" ? a.title : b.title}更低（${sc.diffText}）`);
    }
  }
  if (!a.metrics.sodium.conflicted && !b.metrics.sodium.conflicted) {
    const nc = compareMeasurements(pick(a.metrics.sodium), pick(b.metrics.sodium), "lower");
    if (nc.status === "separated" && nc.winner) {
      notes.push(`钠：${nc.winner === "a" ? a.title : b.title}更低（${nc.diffText}）`);
    }
  }
  if (!a.metrics.protein.conflicted && !b.metrics.protein.conflicted) {
    const pc = compareMeasurements(pick(a.metrics.protein), pick(b.metrics.protein), "higher");
    if (pc.status === "separated" && pc.winner) {
      notes.push(`蛋白质：${pc.winner === "a" ? a.title : b.title}更高（${pc.diffText}）`);
    }
  }
  return {
    tone: a.consistencyWarnings.length || b.consistencyWarnings.length ? "warn" : "info",
    title: `综合对比概览（${scope}）`,
    detail: notes.length ? `${notes.join("；")}。可切换上方关注点并结合下方过敏原与添加剂差异核对。` : "两款核心营养数值相近或存在区间重叠/缺项，请结合下方明细与过敏原核对。",
  };
}

/** 原味精简版莱茵圆轨扫描转场动画（~1.4s，复用原版白色曲线底纹 + 双橙点轨道扫描 + PERMISSION AUTHORIZED） */
export function playRhineCompareScan(viewport: HTMLElement, reduced = false): Promise<void> {
  if (reduced || matchMedia("(prefers-reduced-motion: reduce)").matches) {
    return Promise.resolve();
  }
  viewport.querySelector("#sc-rhine-scan")?.remove();

  const overlay = document.createElement("div");
  overlay.id = "sc-rhine-scan";
  overlay.className = "sc-scan-overlay";
  overlay.setAttribute("role", "status");
  overlay.setAttribute("aria-label", "正在启动双品对比扫描");
  overlay.innerHTML = `
    <svg class="sc-scan-bg" viewBox="0 0 1920 1080" preserveAspectRatio="none" aria-hidden="true">
      <g fill="none" stroke="#fff" stroke-width="3">
        <path d="M-210 705C-45 705 182 704 247 567C337 377 99 306 4 435S27 680 169 631C309 584 227 314 279 111S568-113 568-113"/>
        <path d="M1560-80C1374 114 1671 168 1601 323S1371 367 1431 480S1692 666 1559 787S1329 886 1498 1130"/>
        <circle cx="1450" cy="648" r="346"/>
        <circle cx="1450" cy="648" r="348"/>
      </g>
    </svg>
    <div class="sc-scan-center">
      <svg class="sc-scan-svg" viewBox="0 0 360 360" aria-hidden="true">
        <g fill="none" stroke-linecap="round">
          <circle class="sc-orbit-ring-a" cx="180" cy="180" r="142" stroke="#fff" stroke-width="2.5" stroke-dasharray="180 80"/>
          <circle class="sc-orbit-ring-b" cx="180" cy="180" r="112" stroke="#080a08" stroke-width="2" stroke-dasharray="210 95"/>
          <circle class="sc-orbit-ring-a" cx="180" cy="180" r="76" stroke="#080a08" stroke-width="1.5" stroke-dasharray="115 65" opacity="0.65"/>
          <g class="sc-orbit-dot-a"><circle cx="180" cy="68" r="7.5" fill="#ed821b"/></g>
          <g class="sc-orbit-dot-b"><circle cx="180" cy="256" r="7.5" fill="#ed821b"/></g>
          <circle cx="180" cy="180" r="5" fill="#080a08"/>
        </g>
      </svg>
      <div class="sc-scan-label" id="sc-scan-label">CALIBRATING COMPARISON MATRIX</div>
      <div class="sc-scan-sub">SHIAN ZHITAN // 轻触跳过</div>
    </div>
  `;

  viewport.append(overlay);
  return new Promise<void>((resolve) => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      overlay.classList.add("is-leaving");
      setTimeout(() => {
        overlay.remove();
        resolve();
      }, 260);
    };

    overlay.addEventListener("click", finish, { once: true });

    const labelEl = overlay.querySelector<HTMLElement>("#sc-scan-label");
    setTimeout(() => {
      if (!done && labelEl) {
        labelEl.textContent = "PERMISSION AUTHORIZED";
        labelEl.classList.add("is-auth");
      }
    }, 760);

    setTimeout(finish, 1280);
  });
}

const SLOT_LABEL: Record<SlotKey, string> = { a: "食品 A", b: "食品 B" };
const SLOTS: SlotKey[] = ["a", "b"];

const METRIC_DEFS: Array<{ key: keyof CompareProfile["metrics"]; label: string; prefer: "lower" | "higher" }> = [
  { key: "energy", label: "能量", prefer: "lower" },
  { key: "sugar", label: "糖", prefer: "lower" },
  { key: "sodium", label: "钠", prefer: "lower" },
  { key: "protein", label: "蛋白质", prefer: "higher" },
  { key: "fat", label: "脂肪", prefer: "lower" },
];

type MetricRow = {
  key: keyof CompareProfile["metrics"];
  label: string;
  prefer: "lower" | "higher";
  dispA: string;
  dispB: string;
  diffText: string;
  aBetter: boolean;
  bBetter: boolean;
  pctA: number;
  pctB: number;
  toneA: { barCls: string; valCls: string };
  toneB: { barCls: string; valCls: string };
  limitA: string;
  limitB: string;
};

type BasisTip = { text: string; tone: "danger" | "info"; switchTo?: CompareMode };

function isBasisAligned(a: CompareProfile, b: CompareProfile, mode: CompareMode) {
  return mode === "per100"
    ? a.canNormalizePer100 && b.canNormalizePer100 && a.unitKind === b.unitKind
    : a.confirmedNet !== null && b.confirmedNet !== null && a.canNormalizePer100 && b.canNormalizePer100;
}

function pickMetric(m: MetricVal, mode: CompareMode) {
  return mode === "per100" ? m.per100 : m.perPack;
}

function missingValueLabel(p: CompareProfile, m: MetricVal, mode: CompareMode) {
  if (m.rawValue === null) return "未标示";
  if (!p.canNormalizePer100) return `原表 ${m.rawValue}（无法换算）`;
  if (mode === "perPack" && p.confirmedNet === null) return "需填净含量";
  return "未标示";
}

function dailyLimitText(key: keyof CompareProfile["metrics"], meas: any | null) {
  if (!meas || meas.canonicalAmount === null || meas.canonicalAmount <= 0 || meas.comparator) return "";
  if (key === "sodium") {
    const pct = Math.round((meas.canonicalAmount / 2000) * 100);
    return pct > 0 ? `约占 WHO 日上限 ${pct}%` : "";
  }
  // 包装总糖不等同于游离糖，不套用 50 g 上限。
  return "";
}

/** 页面营养条与导出 TXT 共用的数值和差值。 */
function metricRows(a: CompareProfile, b: CompareProfile, mode: CompareMode): MetricRow[] {
  const aligned = isBasisAligned(a, b, mode);
  return METRIC_DEFS.map(({ key, label, prefer }) => {
    const ma = a.metrics[key];
    const mb = b.metrics[key];
    const va = pickMetric(ma, mode);
    const vb = pickMetric(mb, mode);
    const numA = va?.canonicalAmount ?? null;
    const numB = vb?.canonicalAmount ?? null;
    const maxVal = Math.max(numA ?? 0, numB ?? 0, 1);
    const conflict = ma.conflicted || mb.conflicted;
    const cmp = aligned && !conflict ? compareMeasurements(va, vb, prefer) : { status: "missing", winner: null, diffText: "" };
    const aBetter = cmp.status === "separated" && cmp.winner === "a";
    const bBetter = cmp.status === "separated" && cmp.winner === "b";
    const rawHintA = va?.converted && ma.rawValue ? `（原：${ma.rawValue}）` : "";
    const rawHintB = vb?.converted && mb.rawValue ? `（原：${mb.rawValue}）` : "";
    return {
      key,
      label,
      prefer,
      dispA: formatMeasurement(va, missingValueLabel(a, ma, mode)) + rawHintA,
      dispB: formatMeasurement(vb, missingValueLabel(b, mb, mode)) + rawHintB,
      diffText: conflict ? "数值矛盾待核对" : !aligned ? (mode === "perPack" ? "缺同单位净含量" : "基准未对齐") : cmp.diffText || "未标示 / 不可比",
      aBetter,
      bBetter,
      pctA: numA === null ? 0 : Math.max(numA > 0 ? 6 : 0, Math.round((numA / maxVal) * 100)),
      pctB: numB === null ? 0 : Math.max(numB > 0 ? 6 : 0, Math.round((numB / maxVal) * 100)),
      toneA: ma.conflicted ? { barCls: "tone-danger", valCls: "is-risk" } : metricRiskTone(key, ma.per100?.canonicalAmount ?? null, aBetter),
      toneB: mb.conflicted ? { barCls: "tone-danger", valCls: "is-risk" } : metricRiskTone(key, mb.per100?.canonicalAmount ?? null, bBetter),
      limitA: dailyLimitText(key, va),
      limitB: dailyLimitText(key, vb),
    };
  });
}

/** 数值矛盾、净含量单位不一致、基准无法对齐等提示，页面与导出共用。 */
function basisTips(a: CompareProfile, b: CompareProfile, mode: CompareMode): BasisTip[] {
  const tips: BasisTip[] = [];
  for (const warning of [...a.consistencyWarnings, ...b.consistencyWarnings]) tips.push({ text: warning, tone: "danger" });
  if (a.netUnitMismatchNote) tips.push({ text: `食品 A：${a.netUnitMismatchNote}`, tone: "info" });
  if (b.netUnitMismatchNote) tips.push({ text: `食品 B：${b.netUnitMismatchNote}`, tone: "info" });
  if (mode === "per100" && (!a.canNormalizePer100 || !b.canNormalizePer100)) {
    tips.push({
      text: `至少一款食品的原表没有标出克或毫升基准（A：${a.benchmark}；B：${b.benchmark}），无法可靠换算为每 100 g/mL。`,
      tone: "info",
    });
  } else if (mode === "per100" && a.unitKind !== b.unitKind) {
    const both = a.confirmedNet !== null && b.confirmedNet !== null;
    const kind = (p: CompareProfile) => (p.unitKind === "g" ? "每 100 g（固体）" : "每 100 mL（饮品）");
    tips.push({
      text: `食品 A 按${kind(a)}标示，食品 B 按${kind(b)}标示，不同物理单位不能直接同基准比高低。${both ? "两款都已确认净含量，可以改按整包/整瓶实际摄入对比。" : "分别填入同单位的净含量后，可以按整包/整瓶对比。"}`,
      tone: "info",
      switchTo: both ? "perPack" : undefined,
    });
  } else if (mode === "perPack" && (a.confirmedNet === null || b.confirmedNet === null)) {
    tips.push({
      text: "整包/整瓶对比只在读到或由你填入与营养表同单位的净含量时换算，不猜一瓶或一袋的重量。请在上方填入同单位净含量，或改回每 100 g/mL 同基准。",
      tone: "info",
      switchTo: "per100",
    });
  }
  return tips;
}

type AddMeta = { fn: string; uncertain: boolean };

function additiveSets(a: CompareProfile, b: CompareProfile) {
  const collect = (p: CompareProfile) => {
    const names = new Map<string, AddMeta>();
    for (const item of p.ledgerAdditives) names.set(item.name, { fn: item.fn, uncertain: item.uncertain });
    for (const other of p.otherAdditives) if (!names.has(other)) names.set(other, { fn: "", uncertain: false });
    return names;
  };
  const namesA = collect(a);
  const namesB = collect(b);
  const onlyA: Array<[string, AddMeta]> = [];
  const onlyB: Array<[string, AddMeta]> = [];
  const shared: Array<[string, AddMeta]> = [];
  for (const [name, meta] of namesA) {
    const other = namesB.get(name);
    if (other) shared.push([name, { fn: meta.fn || other.fn, uncertain: meta.uncertain || other.uncertain }]);
    else onlyA.push([name, meta]);
  }
  for (const [name, meta] of namesB) if (!namesA.has(name)) onlyB.push([name, meta]);
  return { namesA, namesB, onlyA, onlyB, shared };
}

function allergenLine(p: CompareProfile) {
  return `明确含 ${p.confirmedAllergens.join("、") || "未识别"}；可能含 ${p.possibleAllergens.join("、") || "未识别"}；来源待核对 ${p.uncertainAllergens.join("、") || "无"}${p.otherDeclaredAllergens.length ? `；八类外提示 ${p.otherDeclaredAllergens.join("、")}` : ""}`;
}

const prefersReducedMotion = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

export class ShianCompareView {
  readonly root: HTMLElement;
  private viewport: HTMLElement;
  private transition: SurfaceTransition;
  private visible = false;
  private goal = "overall";
  private mode: CompareMode = "per100";
  private board: Board = createBoard();
  private notices: Record<SlotKey, string> = { a: "", b: "" };
  private savedScroll = 0;
  private returnFocus: HTMLElement | null = null;
  private openRequest = 0;
  private rendered: { a: unknown; b: unknown; netA: number | null; netB: number | null; goal: string; mode: CompareMode } | null = null;

  constructor(viewport: HTMLElement, private callbacks: CompareCallbacks) {
    this.viewport = viewport;
    this.root = document.createElement("section");
    this.root.id = "shian-compare-view";
    this.root.setAttribute("aria-label", "两款食品同基准对比工作台");
    this.root.hidden = true;
    this.root.innerHTML = `
      <div class="sc-shell">
        <header class="sc-topbar">
          <div class="sw-brand-row">
            <span class="sw-brand-cn">食安智探</span>
            <span class="sw-brand-en">SHIAN · ZHITAN // COMPARISON TERMINAL</span>
          </div>
          <nav class="sw-top-actions" aria-label="对比页导航">
            <button class="sw-btn" type="button" data-sc-nav="workbench">← 返回拍照解读</button>
            <button class="sw-btn" type="button" data-sc-nav="batch">包装核验 / 溯源</button>
            <button class="sw-btn" type="button" data-sc-nav="ref">GB 2760 核对库</button>
            <button class="sw-btn sw-btn-accent" type="button" data-sc-nav="archive">进入三维档案阵列 →</button>
          </nav>
        </header>

        <div class="sc-intro">
          <div class="sw-eyebrow">SIDE-BY-SIDE INSPECTION / COMPARE</div>
          <h1 id="sc-title" tabindex="-1">两款食品同基准对比</h1>
          <p class="sw-lead">两款都确认后，统一按每 100 g/mL 或各自整包，对比糖、钠、蛋白质、脂肪、过敏原和食品添加剂。</p>
        </div>

        <div class="sc-collapsed-bar" id="sc-collapsedBar" hidden>
          <div class="sc-collapsed-info">
            <span class="sc-slot-pill">A</span>
            <strong id="sc-col-name-a">食品 A</strong>
            <span class="sc-muted">⇄</span>
            <span class="sc-slot-pill is-b">B</span>
            <strong id="sc-col-name-b">食品 B</strong>
          </div>
          <div class="sw-row" style="margin:0;">
            <button class="sw-btn" id="sc-expandInputsBtn" type="button">展开 / 更换食品</button>
            <button class="sw-btn" id="sc-swapBtnMini" type="button">交换 A / B ⇄</button>
          </div>
        </div>

        <div id="sc-inputsWrap">
          <div class="sc-inputs">
            ${this.slotCardMarkup("a")}
            ${this.slotCardMarkup("b")}
          </div>
          <div class="sc-action-strip">
            <div class="sw-row" style="margin:0;">
              <button class="sw-btn sw-btn-solid" id="sc-runBtn" type="button">确认两款并生成对比</button>
              <button class="sw-btn" id="sc-swapBtn" type="button">交换 A / B ⇄</button>
              <button class="sw-btn" id="sc-collapseInputsBtn" type="button" hidden>收起录入区 ↑</button>
              <button class="sw-text-btn" id="sc-clearAllBtn" type="button">全部清空</button>
            </div>
            <span class="sw-box-meta" id="sc-statusHint" aria-live="polite"></span>
          </div>
        </div>

        <div class="sc-empty" id="sc-emptyState">
          <strong id="sc-emptyTitle"></strong>
          <span id="sc-emptyText"></span>
        </div>

        <section class="sc-result" id="sc-resultSection" aria-label="双品对比结果" hidden>
          <div class="sw-result-head">
            <h2>双品对比报告 · COMPARISON REPORT</h2>
            <div class="sw-top-actions">
              <button class="sw-btn" id="sc-exportBtn" type="button">导出对比报告 ↓</button>
            </div>
          </div>
          <p class="sc-stale-banner" id="sc-staleBanner" role="status" hidden></p>
          <div class="sc-controls-row">
            <div class="goal-bar" id="sc-goalBar" role="group" aria-label="你的关注点">
              <span class="goal-label">你最关心：</span>
              ${GOAL_LIST.map((g) => `<button class="goal-chip${g.id === "overall" ? " is-active" : ""}" type="button" data-sc-goal="${g.id}" aria-pressed="${g.id === "overall"}">${g.label}</button>`).join("")}
            </div>
            <div class="goal-bar" id="sc-modeBar" role="group" aria-label="对比基准">
              <span class="goal-label">对比基准：</span>
              <button class="portion-chip is-active" type="button" data-sc-mode="per100" aria-pressed="true">按每 100g/mL 同基准</button>
              <button class="portion-chip" type="button" data-sc-mode="perPack" aria-pressed="false">按整份 / 整瓶实际摄入</button>
            </div>
          </div>
          <div id="sc-reportBody"></div>
        </section>
      </div>
    `;

    viewport.append(this.root);
    this.transition = new SurfaceTransition(this.root, this.root.querySelector<HTMLElement>(".sc-shell")!);
    this.bindEvents();
    for (const slot of SLOTS) this.renderSlot(slot);
    this.renderReportArea();
  }

  private slotCardMarkup(slot: SlotKey) {
    const title = SLOT_LABEL[slot];
    const samples = SAMPLE_BUTTONS.map(
      ([key, label]) => `<button class="sw-text-btn" type="button" data-sc-sample="${key}" data-slot="${slot}">${label}</button>`,
    ).join("");
    return `
      <div class="sc-card sc-card--${slot}" data-sc-slot="${slot}">
        <div class="sc-card-head">
          <span class="sc-slot-tag"><span class="sc-slot-pill">SLOT ${slot.toUpperCase()}</span><span id="sc-name-${slot}">${title}</span></span>
          <div class="sw-row" style="margin:0;gap:8px;">
            <button class="sw-btn" type="button" data-sc-upload="${slot}">拍照或选图识别</button>
            <button class="sw-text-btn" type="button" data-sc-pack="${slot}">查保质期 / SC 编号</button>
            <button class="sw-text-btn" type="button" data-sc-clear="${slot}">清空</button>
            <input type="file" id="sc-file-${slot}" accept="image/*,.heic,.heif" capture="environment" hidden />
          </div>
        </div>
        <div class="sc-photo-mini" id="sc-photo-${slot}" hidden>
          <img id="sc-thumb-${slot}" alt="${title}包装缩略图" />
          <div class="sc-photo-info">
            <div id="sc-ocr-status-${slot}"></div>
            <div class="sw-progress-track" id="sc-ocr-track-${slot}"><div class="sw-progress-fill" id="sc-ocr-bar-${slot}"></div></div>
          </div>
        </div>
        <div class="sc-sample-bar">
          <span>示例：</span>
          ${samples}
        </div>
        <label class="sc-sr-only" for="sc-input-${slot}">${title}的标签文字</label>
        <textarea class="sw-textarea" id="sc-input-${slot}" spellcheck="false" placeholder="粘贴${title}的配料表、致敏提示与营养成分表，或点上方拍照、示例"></textarea>
        <div class="sc-net-row">
          <label for="sc-net-${slot}">整包/整瓶净含量（可选）：</label>
          <input type="number" id="sc-net-${slot}" min="1" step="any" inputmode="decimal" placeholder="未标时手动填，如 330" />
          <span class="sc-muted">g / mL，留空则只用标签标示的净含量</span>
        </div>
        <div class="sc-slot-status" id="sc-status-${slot}" data-stage="empty">
          <p class="sc-slot-status-text" id="sc-status-text-${slot}"></p>
          <div class="sc-slot-status-actions">
            <button class="sw-btn sw-btn-solid" type="button" data-sc-confirm="${slot}" hidden>确认这款</button>
            <button class="sw-text-btn" type="button" data-sc-revert="${slot}" hidden>撤销修改</button>
          </div>
        </div>
        <p class="sw-error" id="sc-err-${slot}" role="alert"></p>
      </div>
    `;
  }

  get isOpen() {
    return this.visible;
  }

  /** 打开对比页；传入食品时把它放进 A（整条替换，旧照片和识别任务一起作废）。 */
  async open(food?: FoodSnapshot, reduced = false) {
    const request = ++this.openRequest;
    this.visible = true;
    if (food) this.bringIn(food);
    await playRhineCompareScan(this.viewport, reduced);
    if (request !== this.openRequest || !this.visible) return;
    this.transition.show(reduced);
    this.root.scrollTop = food ? 0 : this.savedScroll;
    const target = this.returnFocus?.isConnected ? this.returnFocus : null;
    this.returnFocus = null;
    requestAnimationFrame(() => {
      if (this.visible) (target ?? this.q("sc-title")).focus({ preventScroll: true });
    });
  }

  hide(reduced = false, onDone?: () => void) {
    this.openRequest += 1;
    if (!this.root.hidden) this.savedScroll = this.root.scrollTop;
    this.visible = false;
    this.transition.hide(reduced, onDone);
  }

  /** 包装核验的预填来源：A、B 各一款（优先文本框里最新的文字）。 */
  packSources(): PackSource[] {
    return SLOTS.map((slot) => packSource(slot, SLOT_LABEL[slot], this.board[slot])).filter(
      (source): source is PackSource => Boolean(source),
    );
  }

  private q<T extends HTMLElement = HTMLElement>(id: string) {
    return this.root.querySelector<T>(`#${id}`)!;
  }

  // ---------------------------------------------------------------------------
  // 食品的放入、识别、确认、交换与清空
  // ---------------------------------------------------------------------------

  private placeFood(slot: SlotKey, food: Food, notice = "") {
    releasePhoto(replaceSlot(this.board, slot, food));
    this.notices[slot] = notice;
    this.renderSlot(slot);
    this.renderReportArea();
  }

  private bringIn(snapshot: FoodSnapshot) {
    const food = createFood({
      origin: "workbench",
      draft: snapshot.text,
      userNet: snapshot.userNet,
      photo: snapshot.photo ? { url: snapshot.photo.url, label: snapshot.photo.label, owned: false } : null,
    });
    if (food.photo) food.photoState = "recognized";
    food.ocrUsed = snapshot.mode === "ocr";
    confirmDraft(food, { analysis: snapshot.analysis, mode: snapshot.mode, name: snapshot.name });
    const replaced = hasContent(this.board.a);
    this.placeFood("a", food, replaced ? "已换成单品工作台带入的食品。" : "已从单品工作台带入。");
  }

  private findSlot(ticket: Ticket): SlotKey | null {
    return slotOf(this.board, ticket.foodId);
  }

  private isCurrent(ticket: Ticket) {
    const slot = this.findSlot(ticket);
    return slot ? ticketIsCurrent(this.board[slot], ticket) : false;
  }

  private renderFood(food: Food) {
    const slot = slotOf(this.board, food.id);
    if (slot) this.renderSlot(slot);
  }

  private async upload(slot: SlotKey, file: File) {
    const label = file.name || "包装照片";
    const isHeic = /\.(heic|heif)$/i.test(file.name) || /image\/hei[cf]/i.test(file.type);
    const food = createFood({ origin: "photo", photo: { url: URL.createObjectURL(file), label, owned: true } });
    food.photoState = "loading";
    food.progress = { message: isHeic ? "正在本机转换照片格式…" : "正在准备图片…", percent: 10 };
    const ticket = issueTicket(food, "ocr", { mode: "new" });
    this.placeFood(slot, food);
    try {
      const image = await decodeOcrImage(file);
      if (!this.isCurrent(ticket)) return;
      if (isHeic) {
        // 浏览器一般不能直接显示 HEIC，缩略图改用解码后的小图，原地址随即释放。
        const thumb = makeThumbnail(image);
        if (thumb) {
          releasePhoto(food);
          food.photo = { url: thumb, label, owned: false };
        }
      }
      food.photoState = "recognizing";
      // 本机识别是全局串行队列，单品工作台和另一栏的任务都可能排在前面。
      food.progress = {
        message: pendingOcrJobs() > 0 ? "排在前一次识别之后，稍后开始…" : "正在启动本机文字识别…",
        percent: Math.max(food.progress.percent, 12),
      };
      this.renderFood(food);
      const result = await runBrowserOcr(
        image,
        (message: string, percent: number) => {
          if (!this.isCurrent(ticket)) return;
          food.progress = { message: message || "正在本机识别文字…", percent: Math.max(food.progress.percent, percent || 0) };
          const current = slotOf(this.board, food.id);
          if (current) this.renderProgress(current);
        },
        // 这款食品被替换、清空后，轮到它时直接跳过，不再空跑一轮识别。
        { isCancelled: () => !this.isCurrent(ticket) },
      );
      if (!this.isCurrent(ticket)) return;
      if (!result?.text?.trim()) throw new Error("没有识别出清晰的文字，建议靠近拍摄配料表和营养成分表后再试，或直接粘贴文字。");
      applyRecognizedText(food, ticket, result.text);
      food.progress = { message: "已在本机完成识别", percent: 100 };
    } catch (error: any) {
      if (!this.isCurrent(ticket)) return;
      settleTicket(food, ticket);
      food.photoState = "failed";
      food.progress = { message: "识图没有完成，可以手动粘贴文字", percent: 0 };
      food.error = error?.message || "识图失败，请重试或手动粘贴文字。";
    }
    this.renderFood(food);
    this.renderReportArea();
  }

  private loadSample(slot: SlotKey, key: string) {
    const text = SAMPLES[key];
    if (!text) return;
    this.placeFood(slot, createFood({ origin: "sample", draft: text }));
    this.confirmSlot(slot, true);
  }

  private confirmSlot(slot: SlotKey, reveal = false): boolean {
    const food = this.board[slot];
    if (food.photoState === "loading" || food.photoState === "recognizing") return false;
    const text = food.draft.trim();
    if (!text) {
      food.error = `请先为${SLOT_LABEL[slot]} 拍照或选图、粘贴标签文字，或点一个示例。`;
      this.renderSlot(slot);
      return false;
    }
    const mode = food.ocrUsed ? "ocr" : "text";
    const analysis = analyzeLabel(text, mode);
    if (!analysis.ok) {
      food.error = analysis.error || "没有识别到有效的标签内容，请检查输入。";
      this.renderSlot(slot);
      return false;
    }
    confirmDraft(food, { analysis, mode, name: extractFoodName(text, analysis, SLOT_LABEL[slot]) });
    this.notices[slot] = "";
    this.renderSlot(slot);
    this.renderReportArea(reveal);
    return true;
  }

  private confirmAll() {
    let ok = true;
    for (const slot of SLOTS) {
      if (foodStage(this.board[slot]) === "confirmed") continue;
      if (!this.confirmSlot(slot)) ok = false;
    }
    this.renderReportArea(ok);
  }

  private revertSlot(slot: SlotKey) {
    const food = this.board[slot];
    if (!food.confirmed) return;
    food.draft = food.confirmed.text;
    food.reviewPending = false;
    food.error = "";
    this.renderSlot(slot);
    this.renderReportArea();
  }

  private swap() {
    swapBoard(this.board);
    this.notices = { a: this.notices.b, b: this.notices.a };
    for (const slot of SLOTS) this.renderSlot(slot);
    this.renderReportArea();
  }

  private clearSlot(slot: SlotKey) {
    this.placeFood(slot, createFood());
  }

  private onDraftInput(slot: SlotKey) {
    const food = this.board[slot];
    food.draft = this.q<HTMLTextAreaElement>(`sc-input-${slot}`).value;
    if (food.origin === "empty") food.origin = "text";
    food.error = "";
    this.notices[slot] = "";
    this.renderSlotStatus(slot);
    this.renderReportArea();
  }

  // ---------------------------------------------------------------------------
  // 渲染
  // ---------------------------------------------------------------------------

  private renderSlot(slot: SlotKey) {
    const food = this.board[slot];
    const input = this.q<HTMLTextAreaElement>(`sc-input-${slot}`);
    if (input.value !== food.draft) input.value = food.draft;
    input.readOnly = food.photoState === "loading" || food.photoState === "recognizing";
    const net = this.q<HTMLInputElement>(`sc-net-${slot}`);
    const netText = food.userNet === null ? "" : String(food.userNet);
    // 用户正在输入净含量时不覆盖（例如识别回调触发重绘）。
    if (document.activeElement !== net && net.value !== netText) net.value = netText;
    this.q(`sc-name-${slot}`).textContent = food.confirmed ? `${SLOT_LABEL[slot]}：${food.confirmed.name}` : SLOT_LABEL[slot];
    this.q(`sc-photo-${slot}`).hidden = !food.photo;
    const thumb = this.q<HTMLImageElement>(`sc-thumb-${slot}`);
    if (food.photo) {
      if (thumb.getAttribute("src") !== food.photo.url) thumb.src = food.photo.url;
    } else {
      thumb.removeAttribute("src");
    }
    this.renderProgress(slot);
    this.renderSlotStatus(slot);
  }

  private renderProgress(slot: SlotKey) {
    const food = this.board[slot];
    const busy = food.photoState === "loading" || food.photoState === "recognizing";
    const label = food.photo?.label ?? "";
    this.q(`sc-ocr-status-${slot}`).textContent = busy
      ? food.progress.message
      : food.photoState === "failed"
        ? food.progress.message || "识图没有完成"
        : food.photoState === "recognized"
          ? `照片：${label}（${food.progress.message || "已识别"}）`
          : label
            ? `照片：${label}`
            : "";
    this.q(`sc-ocr-track-${slot}`).hidden = !busy;
    const fraction = Math.max(0.08, Math.min(1, (food.progress.percent || 10) / 100));
    this.q(`sc-ocr-bar-${slot}`).style.transform = `scaleX(${fraction})`;
  }

  private slotStatusText(stage: ReturnType<typeof foodStage>) {
    switch (stage) {
      case "loading":
        return "正在准备图片…";
      case "recognizing":
        return "正在本机识别，完成前文本框暂时不能编辑。";
      case "review":
        return "识别完成，待核对：检查过敏原、数字、单位和净含量，改好后确认。";
      case "draft":
        return "文字还没确认，确认后才参与对比。";
      case "confirmed":
        return "已确认，参与对比。";
      case "stale":
        return "文字改过了，对比报告仍按修改前的版本。";
      default:
        return "还没有食品。";
    }
  }

  private renderSlotStatus(slot: SlotKey) {
    const food = this.board[slot];
    const stage = foodStage(food);
    this.q(`sc-status-${slot}`).dataset.stage = stage;
    const notice = this.notices[slot];
    this.q(`sc-status-text-${slot}`).textContent = notice ? `${notice}${this.slotStatusText(stage)}` : this.slotStatusText(stage);
    const confirm = this.root.querySelector<HTMLButtonElement>(`[data-sc-confirm="${slot}"]`)!;
    confirm.hidden = !(stage === "draft" || stage === "review" || stage === "stale");
    confirm.textContent = stage === "stale" ? "按新文字更新这款" : "确认这款";
    this.root.querySelector<HTMLButtonElement>(`[data-sc-revert="${slot}"]`)!.hidden = stage !== "stale";
    const error = this.q(`sc-err-${slot}`);
    error.textContent = food.error;
    error.classList.toggle("is-visible", Boolean(food.error));
  }

  private setInputsCollapsed(collapsed: boolean) {
    this.q("sc-inputsWrap").hidden = collapsed;
    this.q("sc-collapsedBar").hidden = !collapsed;
  }

  private describeSlot(slot: SlotKey) {
    const stage = foodStage(this.board[slot]);
    if (stage === "empty") return `${SLOT_LABEL[slot]} 还没有内容`;
    if (stage === "loading" || stage === "recognizing") return `${SLOT_LABEL[slot]} 正在识别`;
    if (stage === "confirmed" || stage === "stale") return `${SLOT_LABEL[slot]} 已确认`;
    return `${SLOT_LABEL[slot]} 待确认`;
  }

  /** 报告区的显示、过期标记和提示。报告正文只在已确认版本、口径或净含量变化时重画。 */
  private renderReportArea(reveal = false) {
    const { a, b } = this.board;
    const ready = Boolean(a.confirmed && b.confirmed);
    const result = this.q("sc-resultSection");
    this.q("sc-emptyState").hidden = ready;
    result.hidden = !ready;
    this.q("sc-collapseInputsBtn").hidden = !ready;
    if (!ready) this.setInputsCollapsed(false);
    this.q("sc-col-name-a").textContent = a.confirmed?.name || "食品 A";
    this.q("sc-col-name-b").textContent = b.confirmed?.name || "食品 B";

    const pending = SLOTS.filter((slot) => this.board[slot].confirmed && foodStage(this.board[slot]) !== "confirmed");
    const stale = ready && pending.length > 0;
    result.classList.toggle("is-stale", stale);
    const banner = this.q("sc-staleBanner");
    banner.hidden = !stale;
    banner.textContent = stale
      ? `${pending.map((slot) => SLOT_LABEL[slot]).join("、")} 有未更新的修改，下面仍按修改前的文字对比。点「按新文字更新这款」，或撤销修改。`
      : "";

    const both = SLOTS.every((slot) => foodStage(this.board[slot]) === "empty");
    this.q("sc-emptyTitle").textContent = both
      ? "请先填入食品 A 与食品 B 的标签信息"
      : `${this.describeSlot("a")}，${this.describeSlot("b")}`;
    this.q("sc-emptyText").textContent = both
      ? "每栏都可以拍照或选图识别、粘贴标签文字，或点一个示例。两款都确认后自动生成对比。"
      : "识别或粘贴的文字要先核对，再点「确认这款」，也可以点「确认两款并生成对比」。";
    this.q("sc-statusHint").textContent = ready
      ? stale
        ? "有未确认的修改，报告还没更新"
        : "对比报告按两款已确认的文字生成"
      : `${this.describeSlot("a")}，${this.describeSlot("b")}`;

    if (!ready) {
      this.rendered = null;
      return;
    }
    const next = { a: a.confirmed, b: b.confirmed, netA: a.userNet, netB: b.userNet, goal: this.goal, mode: this.mode };
    const prev = this.rendered;
    if (
      !prev ||
      prev.a !== next.a ||
      prev.b !== next.b ||
      prev.netA !== next.netA ||
      prev.netB !== next.netB ||
      prev.goal !== next.goal ||
      prev.mode !== next.mode
    ) {
      this.renderReport();
      this.rendered = next;
    }
    if (reveal) result.scrollIntoView({ behavior: prefersReducedMotion() ? "auto" : "smooth", block: "start" });
  }

  private profiles() {
    const { a, b } = this.board;
    if (!a.confirmed || !b.confirmed) return null;
    return {
      // 报告里的名称与卡片上的确认名称保持一致。
      a: { ...extractProfile(a.confirmed.text, a.confirmed.analysis, "食品 A", a.userNet), title: a.confirmed.name || "食品 A" },
      b: { ...extractProfile(b.confirmed.text, b.confirmed.analysis, "食品 B", b.userNet), title: b.confirmed.name || "食品 B" },
    };
  }

  private renderReport() {
    const profiles = this.profiles();
    if (!profiles) return;
    const { a, b } = profiles;
    const verdict = buildVerdict(a, b, this.goal, this.mode);
    const rows = metricRows(a, b, this.mode);
    const tips = basisTips(a, b, this.mode);
    const sets = additiveSets(a, b);

    const barsHtml = rows
      .map((row) => {
        const tag = (better: boolean) =>
          better ? `<span class="nutri-tag ${row.prefer === "higher" ? "is-good" : "is-low-1"}">更优</span>` : "";
        const limit = (text: string) => (text ? `<span class="sc-limit-note">${escapeHtml(text)}</span>` : "");
        return `
          <div class="sc-bar-row">
            <div class="sc-bar-side sc-bar-side--a">
              <div class="sc-bar-meta">
                ${limit(row.limitA)}
                ${tag(row.aBetter)}
                <span class="sc-bar-val ${row.toneA.valCls}">${escapeHtml(row.dispA)}</span>
              </div>
              <div class="sc-bar-track"><div class="sc-bar-fill ${row.toneA.barCls}" style="width:${row.pctA}%"></div></div>
            </div>
            <div class="sc-bar-center">
              <span class="sc-bar-label">${row.label}</span>
              <span class="sc-bar-diff">${escapeHtml(row.diffText)}</span>
            </div>
            <div class="sc-bar-side sc-bar-side--b">
              <div class="sc-bar-meta">
                <span class="sc-bar-val ${row.toneB.valCls}">${escapeHtml(row.dispB)}</span>
                ${tag(row.bBetter)}
                ${limit(row.limitB)}
              </div>
              <div class="sc-bar-track"><div class="sc-bar-fill ${row.toneB.barCls}" style="width:${row.pctB}%"></div></div>
            </div>
          </div>
        `;
      })
      .join("");

    const tipsHtml = tips
      .map(
        (tip) => `<div class="sc-unit-tip${tip.tone === "danger" ? " is-danger" : ""}">
          <span>${escapeHtml(tip.text)}</span>
          ${tip.switchTo ? `<button class="sw-text-btn" type="button" data-sc-mode="${tip.switchTo}">${tip.switchTo === "perPack" ? "改按整包/整瓶对比 →" : "改回每 100g/mL →"}</button>` : ""}
        </div>`,
      )
      .join("");

    const allergenBox = (slotTag: string, p: CompareProfile) => `
      <div class="sc-diff-box">
        <h4>${slotTag}：${escapeHtml(p.title)}</h4>
        <p class="sc-allergen-row">
          <strong>明确含有：</strong>
          ${p.confirmedAllergens.length ? `<span class="sc-danger">${escapeHtml(p.confirmedAllergens.join("、"))}</span>` : `<span class="sc-muted">未识别到</span>`}
        </p>
        <p class="sc-allergen-row">
          <strong>可能含有 / 共用设备：</strong>
          ${p.possibleAllergens.length ? `<span class="sc-danger" style="font-weight:700;">⚠ ${escapeHtml(p.possibleAllergens.join("、"))}</span>` : `<span class="sc-muted">未识别到</span>`}
        </p>
        <p class="sc-allergen-row">
          <strong>来源待核对：</strong>
          ${p.uncertainAllergens.length ? `<span class="sc-warn">${escapeHtml(p.uncertainAllergens.join("、"))}</span>` : `<span class="sc-muted">无</span>`}
        </p>
        ${
          p.otherDeclaredAllergens.length
            ? `<p class="sc-allergen-row"><strong>八类外提示：</strong><span class="sc-warn">${escapeHtml(p.otherDeclaredAllergens.join("、"))}</span></p>`
            : ""
        }
        <p class="sc-allergen-row">
          <strong>未识别到：</strong>
          <span class="sc-muted">只表示这段标签文字里没有找到相关提示，不代表不含，请以包装实物为准</span>
        </p>
      </div>
    `;

    const renderChips = (items: Array<[string, AddMeta]>, extraCls: string) =>
      items.length
        ? items
            .map(
              ([name, meta]) =>
                `<span class="sc-chip ${meta.uncertain ? "is-warn" : extraCls}">${escapeHtml(name)}${meta.fn ? `<small class="sc-chip-fn"> · ${escapeHtml(meta.fn)}</small>` : ""}${meta.uncertain ? `<small class="sc-chip-fn">（工艺待核对）</small>` : ""}</span>`,
            )
            .join("")
        : `<span class="sc-muted">无</span>`;

    this.q("sc-reportBody").innerHTML = `
      <div class="sc-verdict is-${verdict.tone}">
        <div class="sc-verdict-title">${escapeHtml(verdict.title)}</div>
        <p class="sc-verdict-detail">${escapeHtml(verdict.detail)}</p>
      </div>
      ${tipsHtml}

      <section class="sc-section">
        <div class="sc-section-head">
          <h3>01 / 核心营养左右对称对比（${this.mode === "per100" ? "每 100g/mL 同基准" : "按整份实际摄入"}）</h3>
          <span class="sc-muted">绿色为相对更优，红色为偏高或警示；钠占比参考 WHO 成人每日 2000 mg（包装总糖不套用游离糖 50 g 上限）</span>
        </div>
        <div class="sc-bar-header">
          <div class="is-a">食品 A：${escapeHtml(a.title)}<small>${escapeHtml(a.netLabel)}</small></div>
          <div class="is-mid">对比项 / 差值</div>
          <div class="is-b">食品 B：${escapeHtml(b.title)}<small>${escapeHtml(b.netLabel)}</small></div>
        </div>
        <div class="sc-bar-list">${barsHtml}</div>
      </section>

      <section class="sc-section">
        <div class="sc-section-head">
          <h3>02 / 致敏物质并排对照（GB 7718）</h3>
          <span class="sc-muted">未识别到不能据此判断不含，请以包装实物为准</span>
        </div>
        <div class="sc-diff-grid">
          ${allergenBox("食品 A", a)}
          ${allergenBox("食品 B", b)}
        </div>
      </section>

      <section class="sc-section">
        <div class="sc-section-head">
          <h3>03 / 食品添加剂集合差异（仅 A 有 / 仅 B 有 / 共有）</h3>
          <span class="sc-muted">食品 A 共 ${sets.namesA.size} 种，食品 B 共 ${sets.namesB.size} 种</span>
        </div>
        <div class="sc-add-sets">
          <div class="sc-set-col">
            <div class="sc-set-title">仅食品 A 含有（${sets.onlyA.length}）</div>
            <div class="sc-tag-wrap">${renderChips(sets.onlyA, "is-only-a")}</div>
          </div>
          <div class="sc-set-col">
            <div class="sc-set-title">仅食品 B 含有（${sets.onlyB.length}）</div>
            <div class="sc-tag-wrap">${renderChips(sets.onlyB, "is-only-b")}</div>
          </div>
          <div class="sc-set-col">
            <div class="sc-set-title">A 与 B 共有（${sets.shared.length}）</div>
            <div class="sc-tag-wrap">${renderChips(sets.shared, "")}</div>
          </div>
        </div>
      </section>
    `;
  }

  /** 导出与页面同一份已确认版本、同一口径的数值、差值、提示和添加剂差异。 */
  private exportCompareReport() {
    const profiles = this.profiles();
    if (!profiles) return;
    const { a, b } = profiles;
    const verdict = buildVerdict(a, b, this.goal, this.mode);
    const rows = metricRows(a, b, this.mode);
    const tips = basisTips(a, b, this.mode);
    const sets = additiveSets(a, b);
    const pending = SLOTS.filter((slot) => foodStage(this.board[slot]) !== "confirmed").map((slot) => SLOT_LABEL[slot]);
    const listNames = (items: Array<[string, AddMeta]>) =>
      items.length ? items.map(([name, meta]) => `${name}${meta.uncertain ? "（工艺待核对）" : ""}`).join("、") : "无";
    const goalLabel = GOAL_LIST.find((goal) => goal.id === this.goal)?.label ?? this.goal;
    const lines = [
      "食安智探 两款食品同基准对比报告",
      `生成时间：${new Date().toLocaleString("zh-CN", { hour12: false })}`,
      `对比基准：${this.mode === "per100" ? "每 100g/mL 同基准" : "按整份/整瓶实际摄入"}；关注点：${goalLabel}`,
      `食品 A：${a.title}（${a.netLabel}）`,
      `食品 B：${b.title}（${b.netLabel}）`,
      ...(pending.length ? [`注意：导出时${pending.join("、")} 还有未确认的修改，这份报告按已确认的文字生成，与页面上显示的报告一致。`] : []),
      "",
      `【核心结论】${verdict.title}`,
      verdict.detail,
      ...(tips.length ? ["", "【口径与核对提示】", ...tips.map((tip) => `- ${tip.text}`)] : []),
      "",
      "【核心营养对照】",
      ...rows.map((row) => {
        const better = row.aBetter ? "，A 更优" : row.bBetter ? "，B 更优" : "";
        return `- ${row.label}：A ${row.dispA} vs B ${row.dispB}（${row.diffText}${better}）`;
      }),
      "",
      "【致敏物质对照】",
      `- 食品 A：${allergenLine(a)}`,
      `- 食品 B：${allergenLine(b)}`,
      "- 未识别到只表示这段标签文字里没有找到相关提示，不代表不含。",
      "",
      "【食品添加剂差异】",
      `- 仅食品 A：${listNames(sets.onlyA)}`,
      `- 仅食品 B：${listNames(sets.onlyB)}`,
      `- 共有：${listNames(sets.shared)}`,
      "",
      "【标签原文：食品 A】",
      ...this.board.a.confirmed!.text.split(/\r?\n/).map((line) => `  ${line}`),
      "",
      "【标签原文：食品 B】",
      ...this.board.b.confirmed!.text.split(/\r?\n/).map((line) => `  ${line}`),
      "",
      "声明：本报告依据输入文字或本地 OCR 识别结果生成，仅作食品标签科普与教学演示参考，不构成合规判定或医疗饮食建议。",
    ];
    downloadText(lines.join("\n"), `食安智探-双品对比-${safeFileName(a.title)}-vs-${safeFileName(b.title)}.txt`);
  }

  private bindEvents() {
    this.root.addEventListener("click", (event) => {
      const target = event.target as Element;

      const nav = target.closest<HTMLElement>("[data-sc-nav]");
      if (nav) {
        const dest = nav.dataset.scNav;
        if (dest === "workbench") {
          this.returnFocus = nav;
          this.callbacks.onOpenWorkbench();
        } else if (dest === "archive") {
          this.returnFocus = nav;
          this.callbacks.onEnterArchive();
        } else if (dest === "batch") this.callbacks.onOpenPackCheck(nav);
        else if (dest === "ref") this.callbacks.onOpenRefModal(nav);
        return;
      }

      const upload = target.closest<HTMLElement>("[data-sc-upload]");
      if (upload) {
        this.q<HTMLInputElement>(`sc-file-${upload.dataset.scUpload}`).click();
        return;
      }
      const pack = target.closest<HTMLElement>("[data-sc-pack]");
      if (pack) {
        this.callbacks.onOpenPackCheck(pack, pack.dataset.scPack as SlotKey);
        return;
      }
      const clear = target.closest<HTMLElement>("[data-sc-clear]");
      if (clear) {
        this.clearSlot(clear.dataset.scClear as SlotKey);
        return;
      }
      const sample = target.closest<HTMLElement>("[data-sc-sample]");
      if (sample) {
        this.loadSample(sample.dataset.slot as SlotKey, sample.dataset.scSample || "");
        return;
      }
      const confirm = target.closest<HTMLElement>("[data-sc-confirm]");
      if (confirm) {
        this.confirmSlot(confirm.dataset.scConfirm as SlotKey, true);
        return;
      }
      const revert = target.closest<HTMLElement>("[data-sc-revert]");
      if (revert) {
        this.revertSlot(revert.dataset.scRevert as SlotKey);
        return;
      }

      const goalBtn = target.closest<HTMLButtonElement>("[data-sc-goal]");
      if (goalBtn) {
        this.goal = goalBtn.dataset.scGoal || "overall";
        for (const button of this.root.querySelectorAll<HTMLButtonElement>("[data-sc-goal]")) {
          button.classList.toggle("is-active", button === goalBtn);
          button.setAttribute("aria-pressed", String(button === goalBtn));
        }
        this.renderReportArea();
        return;
      }

      const modeBtn = target.closest<HTMLButtonElement>("[data-sc-mode]");
      if (modeBtn) {
        this.mode = modeBtn.dataset.scMode === "perPack" ? "perPack" : "per100";
        for (const button of this.root.querySelectorAll<HTMLButtonElement>("#sc-modeBar [data-sc-mode]")) {
          const active = button.dataset.scMode === this.mode;
          button.classList.toggle("is-active", active);
          button.setAttribute("aria-pressed", String(active));
        }
        this.renderReportArea();
      }
    });

    for (const slot of SLOTS) {
      const file = this.q<HTMLInputElement>(`sc-file-${slot}`);
      file.addEventListener("change", () => {
        const picked = file.files?.[0];
        file.value = "";
        if (picked) void this.upload(slot, picked);
      });
      const input = this.q<HTMLTextAreaElement>(`sc-input-${slot}`);
      input.addEventListener("input", () => this.onDraftInput(slot));
      input.addEventListener("keydown", (event) => {
        if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
          event.preventDefault();
          this.confirmSlot(slot, true);
        }
      });
      const net = this.q<HTMLInputElement>(`sc-net-${slot}`);
      // 输入时立即生效；离开输入框时把显示值规范成实际采用的数值（无效输入显示为空）。
      net.addEventListener("input", () => {
        setUserNet(this.board[slot], net.value.trim());
        this.renderReportArea();
      });
      net.addEventListener("change", () => {
        const value = this.board[slot].userNet;
        net.value = value === null ? "" : String(value);
      });
    }

    this.q("sc-runBtn").addEventListener("click", () => this.confirmAll());
    this.q("sc-swapBtn").addEventListener("click", () => this.swap());
    this.q("sc-swapBtnMini").addEventListener("click", () => this.swap());
    this.q("sc-collapseInputsBtn").addEventListener("click", () => this.setInputsCollapsed(true));
    this.q("sc-expandInputsBtn").addEventListener("click", () => this.setInputsCollapsed(false));
    this.q("sc-clearAllBtn").addEventListener("click", () => {
      for (const slot of SLOTS) this.placeFood(slot, createFood());
    });
    this.q("sc-exportBtn").addEventListener("click", () => this.exportCompareReport());
  }
}
