import { ADDITIVES, NUTRITION_REFERENCES } from "./data.js";
import { parseNutrientMeasurement, scaleMeasurement } from "./nutrition-math.js";
import { nutritionTables, shortCategory } from "./report.js";

// 纯前端确定性规则：关注点结论、份量换算、营养一句话影响、糖源/甜味剂分离提炼与缺项核对提示。
// 零第三方依赖，所有结论严格基于标签原文与 GB 2760 / GB 7718 / GB 28050 / WHO 公开口径。

export const FOCUS_GOALS = [
  { id: "overall", label: "综合看" },
  { id: "low-sugar", label: "想少糖" },
  { id: "low-sodium", label: "想少盐" },
  { id: "protein", label: "关注蛋白质" },
  { id: "allergen", label: "查过敏原" },
];

export const REFERENCE_LINKS = NUTRITION_REFERENCES;

// 明确甜味剂（代糖）完整词表与别名映射：绝不归入「配料糖源」
const SWEETENER_ALIAS_MAP = new Map([
  ["三氯蔗糖", "三氯蔗糖"],
  ["蔗糖素", "三氯蔗糖"],
  ["阿斯巴甜", "阿斯巴甜"],
  ["安赛蜜", "安赛蜜"],
  ["乙酰磺胺酸钾", "安赛蜜"],
  ["赤藓糖醇", "赤藓糖醇"],
  ["甜菊糖苷", "甜菊糖苷"],
  ["甜菊糖", "甜菊糖苷"],
  ["木糖醇", "木糖醇"],
  ["山梨糖醇", "山梨糖醇"],
  ["山梨糖醇液", "山梨糖醇"],
  ["麦芽糖醇", "麦芽糖醇"],
  ["麦芽糖醇液", "麦芽糖醇"],
  ["甘露糖醇", "甘露糖醇"],
  ["异麦芽酮糖醇", "异麦芽酮糖醇"],
  ["罗汉果甜苷", "罗汉果甜苷"],
  ["纽甜", "纽甜"],
  ["甜蜜素", "甜蜜素"],
  ["环己基氨基磺酸钠", "甜蜜素"],
  ["糖精钠", "糖精钠"],
  ["阿力甜", "阿力甜"],
]);

// 明确配料糖源完整词表与别名映射：按完整配料项匹配，禁止子串误命中
const SUGAR_SOURCE_ALIAS_MAP = new Map([
  ["白砂糖", "白砂糖"],
  ["精制白砂糖", "白砂糖"],
  ["一级白砂糖", "白砂糖"],
  ["优级白砂糖", "白砂糖"],
  ["绵白糖", "绵白糖"],
  ["赤砂糖", "赤砂糖"],
  ["红糖", "红糖"],
  ["古法红糖", "红糖"],
  ["黑糖", "黑糖"],
  ["冰糖", "冰糖"],
  ["单晶体冰糖", "冰糖"],
  ["单晶冰糖", "冰糖"],
  ["多晶冰糖", "冰糖"],
  ["老冰糖", "冰糖"],
  ["黄冰糖", "冰糖"],
  ["蔗糖", "蔗糖"],
  ["精制蔗糖", "蔗糖"],
  ["白糖", "白糖"],
  ["砂糖", "砂糖"],
  ["果葡糖浆", "果葡糖浆"],
  ["高果糖玉米糖浆", "高果糖玉米糖浆"],
  ["玉米糖浆", "玉米糖浆"],
  ["葡萄糖浆", "葡萄糖浆"],
  ["麦芽糖浆", "麦芽糖浆"],
  ["转化糖浆", "转化糖浆"],
  ["淀粉糖浆", "淀粉糖浆"],
  ["枫糖浆", "枫糖浆"],
  ["红糖浆", "红糖浆"],
  ["焦糖糖浆", "焦糖糖浆"],
  ["糖浆", "糖浆"],
  ["食用糖浆", "糖浆"],
  ["葡萄糖", "葡萄糖"],
  ["食用葡萄糖", "葡萄糖"],
  ["无水葡萄糖", "葡萄糖"],
  ["一水葡萄糖", "葡萄糖"],
  ["果糖", "果糖"],
  ["结晶果糖", "结晶果糖"],
  ["麦芽糖", "麦芽糖"],
  ["海藻糖", "海藻糖"],
  ["蜂蜜", "蜂蜜"],
  ["炼乳", "炼乳"],
  ["甜炼乳", "炼乳"],
  ["调制炼乳", "炼乳"],
  ["加糖炼乳", "炼乳"],
  ["浓缩果汁", "浓缩果汁"],
  ["浓缩苹果汁", "浓缩苹果汁"],
  ["浓缩水蜜桃汁", "浓缩水蜜桃汁"],
  ["浓缩橙汁", "浓缩橙汁"],
  ["浓缩葡萄汁", "浓缩葡萄汁"],
  ["浓缩梨汁", "浓缩梨汁"],
]);

const OIL_SOURCE_TERMS = [
  "氢化植物油", "部分氢化植物油", "精炼植物油", "植物油", "食用植物油",
  "起酥油", "人造奶油", "植脂末", "代可可脂",
  "棕榈油", "棕榈仁油", "椰子油", "大豆油", "精炼大豆油", "菜籽油", "玉米油",
  "葵花籽油", "花生油", "橄榄油", "芝麻油",
  "无水奶油", "稀奶油", "淡奶油", "黄油", "猪油", "牛油", "乳脂",
];

// 营养成分一句话影响说明（基于 GB 28050 / WHO 公开科普口径，不作医疗诊断）
export const NUTRIENT_IMPACTS = {
  糖: "包装营养表中的“糖”通常为总糖（含天然乳糖/果糖等），不等同于游离糖；WHO 健康饮食指南建议将游离糖控制在总能量的 10% 以下（约 2000 千卡膳食示例中为 50 克）。",
  添加糖: "添加糖会直接增加游离糖摄入，不含额外维生素或膳食纤维，控糖时建议优先关注。",
  钠: "钠是比较咸味食品、调味品和零食时最值得看的数字，长期摄入过多会增加高血压风险；WHO 建议成人每日钠摄入低于 2000 毫克（约 5 克食盐）。",
  能量: "能量反映这份食品提供的总热量（1000 千焦 ≈ 239 千卡），结合实际吃掉的份量更易判断是否容易热量偏高。",
  蛋白质: "蛋白质是构成肌肉与维持日常饱腹感的重要营养素；奶制品、豆制品和肉蛋零食可重点比较每 100 克/毫升的蛋白质含量。",
  脂肪: "脂肪提供较高热量（约 37 千焦/克），高油零食和烘焙食品可结合饱和脂肪一起比较。",
  反式脂肪酸: "反式脂肪酸会增加心血管疾病风险，WHO 建议尽量避免或选择标示为 0 的产品。",
  反式脂肪: "反式脂肪会增加心血管疾病风险，WHO 建议尽量避免或选择标示为 0 的产品。",
  碳水化合物: "碳水化合物包含淀粉、膳食纤维和糖等，不等同于“糖”；想控糖时仍需核对单独的“糖”项和配料表里的糖源。",
};

function normalizeUnit(unit) {
  const raw = String(unit || "").trim();
  if (/^(ml|mL|ML|毫升)$/.test(raw)) return "mL";
  if (/^(g|G|克)$/.test(raw)) return "g";
  if (/^(mg|MG|毫克)$/.test(raw)) return "mg";
  if (/^(kj|kJ|KJ|千焦)$/.test(raw)) return "kJ";
  if (/^(kcal|KCAL|千卡|大卡)$/.test(raw)) return "kcal";
  return raw;
}

export function formatNumber(num) {
  if (!Number.isFinite(num)) return "—";
  if (Math.abs(num) < 0.005) return "0";
  const rounded = num >= 100 ? Math.round(num) : Math.round(num * 10) / 10;
  return String(rounded).replace(/\.0$/, "");
}

// 将复合配料拆分为原子配料项（保留原始片段以便展示出处）
function splitBracketAware(text) {
  const result = [];
  let current = "";
  let depth = 0;
  for (const ch of String(text || "")) {
    if (ch === "(" || ch === "（" || ch === "[" || ch === "【") {
      depth += 1;
      current += ch;
    } else if (ch === ")" || ch === "）" || ch === "]" || ch === "】") {
      depth = Math.max(0, depth - 1);
      current += ch;
    } else if (depth === 0 && /[、，,；;]/.test(ch)) {
      if (current.trim()) result.push(current.trim());
      current = "";
    } else {
      current += ch;
    }
  }
  if (current.trim()) result.push(current.trim());
  return result;
}

function expandAtomicIngredients(items) {
  const tokens = [];
  const visit = (item, parentContext = "") => {
    const raw = String(item || "").trim();
    if (!raw) return;
    const m = raw.match(/^([^（(\[【]+?)\s*[（(\[【](.+)[）)\]】]\s*$/);
    if (m) {
      const outer = m[1].trim();
      const inner = m[2].trim();
      // 保留外层名称本身（除非只是「食品添加剂」「甜味剂」等归类标签）
      if (outer && !/^(?:食品添加剂|复配食品添加剂|甜味剂|防腐剂|着色剂|增稠剂|乳化剂|酸度调节剂|抗氧化剂)$/.test(outer)) {
        tokens.push({ raw, head: outer, parent: parentContext });
      }
      // 如果括号内是复合配料列表（或非纯占比/工艺备注），递归展开
      if (!/^(?:[≥≤<>]?\d+(?:\.\d+)?%|含苯丙氨酸|普通法|氨法|巴氏杀菌乳|非转基因|INS\s*\d+\w*)$/i.test(inner)) {
        const subItems = splitBracketAware(inner);
        const ctx = outer || parentContext;
        for (const sub of subItems) {
          visit(sub, ctx);
        }
      }
    } else {
      tokens.push({ raw, head: raw, parent: parentContext });
    }
  };
  for (const item of items || []) visit(item, "");
  return tokens;
}

function normalizeIngredientHead(token) {
  return String(token || "")
    .normalize("NFKC")
    .replace(/\s+/g, "")
    .replace(/^(?:食品添加剂|甜味剂|防腐剂|着色剂|增稠剂|乳化剂|酸度调节剂|抗氧化剂)[：:]/, "")
    .replace(/[（(\[【][^）)\]】]*[）)\]】]/g, "")
    .replace(/[≥≤<>]?\d+(?:\.\d+)?%$/g, "")
    .trim();
}

export function extractIngredientHighlights(analysis) {
  const items = analysis?.all_ingredients || [];
  const atomic = expandAtomicIngredients(items);

  const sugarMap = new Map();
  const sweetenerMap = new Map();
  const oilSet = new Set();

  // 先把核对库中功能含「甜味剂」的条目加入甜味剂集合（按完整名与标签原文记录）
  for (const item of analysis?.ledger_additives || []) {
    if (String(item.function || "").includes("甜味剂")) {
      const canonical = item.name || item.token;
      const raw = item.token || canonical;
      if (!sweetenerMap.has(canonical)) {
        sweetenerMap.set(canonical, { name: canonical, raw, parent: "" });
      }
    }
  }

  for (const tok of atomic) {
    const clean = normalizeIngredientHead(tok.head);
    if (!clean) continue;

    // 1. 优先匹配甜味剂（完整匹配或明确别名）— 命中则绝不归入配料糖源
    const sweetenerCanon = SWEETENER_ALIAS_MAP.get(clean);
    if (sweetenerCanon) {
      if (!sweetenerMap.has(sweetenerCanon)) {
        sweetenerMap.set(sweetenerCanon, { name: sweetenerCanon, raw: tok.head, parent: tok.parent });
      }
      continue;
    }

    // 2. 精确匹配真实配料糖源（完整配料项/明确别名，绝不做子串匹配）
    const sugarCanon = SUGAR_SOURCE_ALIAS_MAP.get(clean);
    if (sugarCanon) {
      if (!sugarMap.has(sugarCanon)) {
        sugarMap.set(sugarCanon, { name: sugarCanon, raw: tok.head, parent: tok.parent });
      }
      continue;
    }

    // 3. 精确匹配油脂来源（完整项匹配）
    if (OIL_SOURCE_TERMS.includes(clean)) {
      oilSet.add(clean);
    }
  }

  const sugarSourceDetails = [...sugarMap.values()];
  const sweetenerDetails = [...sweetenerMap.values()];

  return {
    top3: (analysis?.top_ingredients || []).slice(0, 3),
    sugarSources: sugarSourceDetails.map((d) => d.name),
    sugarSourceDetails,
    sweeteners: sweetenerDetails.map((d) => d.name),
    sweetenerDetails,
    oilSources: [...oilSet],
  };
}

// 从标签原文尝试提取明确标示的净含量（不猜测 500mL/100g，也不把「每份」当成净含量）
export function detectNetContent(rawText, basis) {
  const text = String(rawText || "");
  const m = text.match(
    /(?:净含量|规格|单瓶|整瓶|整袋|整盒)(?:[^：:\n\d]{0,12})?[：:约为]?\s*(\d+(?:\.\d+)?)\s*(毫升|mL|ml|克|g|升|L)(?:\s*[×xX*]\s*(\d+)\s*(?:瓶|罐|盒|袋|包|支|条)?)?/i
  );
  if (m) {
    let base = Number(m[1]);
    let unit = normalizeUnit(m[2]);
    const mult = m[3] ? Number(m[3]) : 1;
    if (/^(升|L)$/i.test(m[2])) {
      base *= 1000;
      unit = "mL";
    }
    const count = Number.isFinite(mult) && mult > 1 ? mult : 1;
    const isMultiPack = count > 1;
    const totalAmount = Math.round(base * count * 10) / 10;
    if (Number.isFinite(base) && base > 0) {
      // 多瓶/多包装（如 330毫升×6）默认采用单瓶/单包 330mL，同时保留整箱合计 1980mL，绝不把 1980mL 标为「整瓶」
      return {
        amount: base,
        unitAmount: base,
        totalAmount,
        count,
        isMultiPack,
        unit,
        detected: true,
        multiPack: isMultiPack ? `${formatNumber(base)}${unit}×${count}` : "",
      };
    }
  }
  const basisUnit = normalizeUnit(typeof basis === "string" ? basis : basis?.unit);
  return {
    amount: null,
    unitAmount: null,
    totalAmount: null,
    count: 1,
    isMultiPack: false,
    unit: basisUnit || "",
    detected: false,
    multiPack: "",
  };
}

/** 营养表换算整包时净含量应采用的单位：每 100 g/mL 或每份标明克、毫升时为 g/mL，其余为空。 */
export function netUnitFor(analysis) {
  const [table] = nutritionTables(analysis?.nutrition);
  const unit = normalizeUnit(table?.basis?.unit);
  return unit === "g" || unit === "mL" ? unit : "";
}

/** 手填净含量统一成 { value, unit, source }。旧调用直接传数字时，按营养表的单位理解。 */
export function normalizeUserNet(userNet, basisUnit) {
  if (userNet && typeof userNet === "object") {
    const value = Number(userNet.value);
    const unit = normalizeUnit(userNet.unit);
    return Number.isFinite(value) && value > 0 && (unit === "g" || unit === "mL") ? { value, unit, source: "user" } : null;
  }
  const value = Number(userNet);
  return Number.isFinite(value) && value > 0 && basisUnit ? { value, unit: basisUnit, source: "user" } : null;
}

/**
 * 净含量的统一规则，单品、对比和导出共用：
 * 1. 手填的净含量带单位，只有与营养表基准同单位时才用于换算；
 * 2. 没有可用的手填值时，用标签上读出的同单位净含量；
 * 3. 单位不同的净含量写明原因，不参与换算。
 */
export function resolveNetContent(rawText, basisUnit, userNet) {
  const unit = normalizeUnit(basisUnit);
  const user = normalizeUserNet(userNet, unit);
  const net = detectNetContent(rawText, unit || "g");
  const userUsable = Boolean(user && unit && user.unit === unit);
  const labelUsable = net.detected && Boolean(unit) && net.unit === unit;
  const userNote =
    user && !userUsable
      ? `你填的净含量是 ${formatNumber(user.value)} ${user.unit}，营养表${unit ? `按 ${unit} ` : "按每份"}标示，这次按原表基准显示。`
      : "";
  const labelNote =
    !userUsable && net.detected && net.unit && unit && net.unit !== unit
      ? `标签净含量是 ${formatNumber(net.amount)} ${net.unit}，营养表按 ${unit} 标示。在下方填入以 ${unit} 计的净含量后，可以按整包换算。`
      : "";
  const confirmedNet = userUsable ? user.value : labelUsable ? net.amount : null;
  return {
    net,
    user,
    unit,
    confirmedNet,
    netSource: userUsable ? "user" : labelUsable ? "label" : "unknown",
    userMismatch: Boolean(user && !userUsable),
    labelMismatch: Boolean(labelNote),
    mismatchNote: userNote || labelNote,
    isMultiPack: !userUsable && labelUsable && net.isMultiPack,
  };
}

export function getPortionConfig(analysis, rawText, { userNetContent = null } = {}) {
  const [table] = nutritionTables(analysis?.nutrition);
  if (!table) return null;
  const basis = table.basis || { kind: "unknown", amount: null, unit: "" };
  const basisUnit = normalizeUnit(basis.unit);
  const resolved = resolveNetContent(rawText, basisUnit === "g" || basisUnit === "mL" ? basisUnit : "", userNetContent);
  const net = resolved.net;
  const hasUserNet = resolved.netSource === "user";

  if (basis.kind === "serving") {
    const servingSizeText = basis.amount && basisUnit ? `（每份 ${formatNumber(basis.amount)} ${basisUnit}）` : "";
    const confirmedNet = resolved.confirmedNet;
    const netSource = resolved.netSource;
    const presets = [
      { label: "半份", amount: 0.5 },
      { label: `1 份${servingSizeText}`, amount: 1 },
      { label: "2 份", amount: 2 },
    ];
    // 只有明确读到/填入净含量且每份克重已知时，才额外提供整包预设
    if (confirmedNet !== null && Number(basis.amount) > 0) {
      const servingsPerPack = Math.round((confirmedNet / Number(basis.amount)) * 10) / 10;
      if (servingsPerPack > 0 && Math.abs(servingsPerPack - 1) > 0.05) {
        presets.push({
          label: `${net.isMultiPack && !hasUserNet ? "单包" : "整包"}（约 ${formatNumber(servingsPerPack)} 份 / ${formatNumber(confirmedNet)} ${basisUnit}）`,
          amount: servingsPerPack,
        });
      }
    }
    return {
      mode: "serving",
      basisLabel: table.benchmark || "每份",
      unit: "份",
      netUnit: basisUnit || "g",
      baseAmount: 1,
      defaultAmount: 1,
      detectedNet: net.detected,
      confirmedNet,
      isMultiPack: !hasUserNet && net.isMultiPack,
      packCount: !hasUserNet ? net.count : 1,
      totalNet: !hasUserNet && net.isMultiPack ? net.totalAmount : null,
      multiPackLabel: !hasUserNet && net.isMultiPack ? `整箱/${net.count}包合计` : "",
      netSource,
      netUnitMismatch: resolved.labelMismatch || resolved.userMismatch,
      netUnitMismatchNote: resolved.mismatchNote,
      presets,
    };
  }

  if ((basis.kind === "per100" || basis.kind === "per") && Number(basis.amount) > 0 && (basisUnit === "g" || basisUnit === "mL")) {
    const isLiquid = basisUnit === "mL";
    const baseAmt = Number(basis.amount);
    const labelMatchesUnit = resolved.netSource === "label";
    const netUnitMismatch = resolved.labelMismatch || resolved.userMismatch;
    const netUnitMismatchNote = resolved.mismatchNote;
    const isMultiPack = resolved.isMultiPack;
    const confirmedNet = resolved.confirmedNet;
    const netSource = resolved.netSource;
    const multiPackLabel = isMultiPack ? `整箱/${net.count}${isLiquid ? "瓶" : "包"}合计` : "";

    const presets = [];
    if (confirmedNet !== null) {
      const half = Math.round((confirmedNet / 2) * 10) / 10;
      const wholeNoun = isMultiPack ? (isLiquid ? "单瓶" : "单包") : isLiquid ? "整瓶" : "整包";
      const halfNoun = isLiquid ? "半瓶" : "半包";
      presets.push({ label: `${halfNoun}（${formatNumber(half)} ${basisUnit}）`, amount: half });
      presets.push({ label: `${wholeNoun}（${formatNumber(confirmedNet)} ${basisUnit}）`, amount: confirmedNet });
      if (isMultiPack && net.totalAmount && net.totalAmount > confirmedNet) {
        presets.push({
          label: `${multiPackLabel}（${formatNumber(net.totalAmount)} ${basisUnit}）`,
          amount: net.totalAmount,
        });
      }
      if (Math.abs(confirmedNet - baseAmt) > 0.1) {
        presets.push({ label: `原表基准（${formatNumber(baseAmt)} ${basisUnit}）`, amount: baseAmt });
      }
    } else {
      // 净含量未知：默认严格按原表基准，不猜测 500mL / 100g 为整瓶/整包
      presets.push({ label: `原表基准（${formatNumber(baseAmt)} ${basisUnit}）`, amount: baseAmt });
    }

    const uniquePresets = [];
    const seen = new Set();
    for (const p of presets) {
      if (!seen.has(p.amount) && p.amount > 0) {
        seen.add(p.amount);
        uniquePresets.push(p);
      }
    }

    return {
      mode: "scaled",
      basisLabel: table.benchmark || `每${baseAmt}${basisUnit}`,
      unit: basisUnit,
      netUnit: basisUnit,
      baseAmount: baseAmt,
      defaultAmount: confirmedNet !== null ? confirmedNet : baseAmt,
      detectedNet: labelMatchesUnit,
      confirmedNet,
      isMultiPack,
      packCount: isMultiPack ? net.count : 1,
      totalNet: isMultiPack ? net.totalAmount : null,
      multiPackLabel,
      netSource,
      netUnitMismatch,
      netUnitMismatchNote,
      presets: uniquePresets,
    };
  }

  return null;
}

function findNutrient(rows, names) {
  for (const name of names) {
    const found = rows.find((r) => r.item === name);
    if (found) return found;
  }
  return null;
}

function scaleNutrient(row, factor) {
  if (!row || !Number.isFinite(factor) || factor <= 0) return null;
  const meas = parseNutrientMeasurement(row.item, row.value);
  const scaled = scaleMeasurement(meas, factor);
  if (!scaled) return null;
  return {
    item: row.item,
    rawAmount: meas.rawAmount,
    scaledAmount: scaled.canonicalAmount,
    unit: scaled.canonicalUnit,
    comparator: scaled.comparator,
    isLabeledZero: scaled.isLabeledZero,
    converted: meas.converted,
    formatted: scaled.formatted,
    rawValue: row.value,
    nrv: row.nrv,
    nrvPercent: row.nrv_percent,
    measurement: scaled,
  };
}

function formatDetailTerm(d) {
  return d.raw && d.raw !== d.name
    ? `${d.name}（标签写作“${d.raw}”${d.parent ? `，来自${d.parent}` : ""}）`
    : d.parent
      ? `${d.name}（来自${d.parent}）`
      : d.name;
}

export function buildGoalInsights(
  analysis,
  { goal = "overall", portionAmount = null, userNetContent = null, rawText = "" } = {}
) {
  const [table] = nutritionTables(analysis?.nutrition);
  const rows = table?.rows || [];
  const consistencyWarnings = table?.consistencyWarnings || [];
  const conflictedSet = new Set(table?.conflictedItems || []);
  const portionConfig = getPortionConfig(analysis, rawText, { userNetContent });

  const actualAmount =
    portionConfig && Number.isFinite(Number(portionAmount)) && Number(portionAmount) > 0
      ? Number(portionAmount)
      : portionConfig?.defaultAmount ?? null;

  const factor =
    portionConfig && actualAmount !== null && portionConfig.baseAmount > 0
      ? actualAmount / portionConfig.baseAmount
      : 1;

  const sugarRow = findNutrient(rows, ["糖", "添加糖"]);
  const carbRow = findNutrient(rows, ["碳水化合物"]);
  const sodiumRow = findNutrient(rows, ["钠"]);
  const energyRow = findNutrient(rows, ["能量"]);
  const proteinRow = findNutrient(rows, ["蛋白质"]);
  const fatRow = findNutrient(rows, ["脂肪"]);
  const transFatRow = findNutrient(rows, ["反式脂肪酸", "反式脂肪"]);

  // 标为冲突的营养项（同一项有多个不同数值，或与其他行矛盾）不参与换算和判断，
  // 否则结果会随行的先后顺序变化。页面和导出把它列为“数值待核对”，并写出全部原值。
  const conflicted = (row) => Boolean(row) && conflictedSet.has(row.item);
  const usable = (row) => (conflicted(row) ? null : row);
  const allValues = (row) => [...new Set(rows.filter((r) => r.item === row.item).map((r) => r.value))].join(" / ");
  const scaled = {
    sugar: scaleNutrient(usable(sugarRow), factor),
    carb: scaleNutrient(usable(carbRow), factor),
    sodium: scaleNutrient(usable(sodiumRow), factor),
    energy: scaleNutrient(usable(energyRow), factor),
    protein: scaleNutrient(usable(proteinRow), factor),
    fat: scaleNutrient(usable(fatRow), factor),
    transFat: scaleNutrient(usable(transFatRow), factor),
  };
  const rowsByKey = {
    sugar: sugarRow,
    carb: carbRow,
    sodium: sodiumRow,
    energy: energyRow,
    protein: proteinRow,
    fat: fatRow,
    transFat: transFatRow,
  };

  const highlights = extractIngredientHighlights(analysis);
  const confirmedAllergens = analysis?.allergens?.confirmed || [];
  const possibleAllergens = analysis?.allergens?.possible || [];

  const portionText =
    portionConfig && actualAmount !== null
      ? `${formatNumber(actualAmount)} ${portionConfig.unit}`
      : table?.benchmark || "包装标示基准";

  const halfAmount = portionConfig && actualAmount !== null ? actualAmount / 2 : null;
  const halfText = halfAmount !== null ? `${formatNumber(halfAmount)} ${portionConfig.unit}` : "";

  const sugarBreakdown = {
    nutritionSugar: sugarRow
      ? conflicted(sugarRow)
        ? `${allValues(sugarRow)}（数值待核对）`
        : `${sugarRow.value}（按 ${portionText} 计 ${scaled.sugar?.formatted || sugarRow.value}）`
      : "营养表未单列“糖”",
    sugarSources: highlights.sugarSourceDetails.map(formatDetailTerm),
    sweeteners: highlights.sweetenerDetails.map(formatDetailTerm),
  };

  // 缺项核对提醒
  const missingChecks = [];
  if (!table) {
    missingChecks.push({
      key: "nutrition",
      title: "营养成分表待核对",
      detail: "当前文字里没有营养成分表。包装另一面印有营养表时，补拍或补充粘贴后可以换算实际摄入量。",
    });
  } else {
    if (!sugarRow) {
      missingChecks.push({
        key: "sugar",
        title: "糖含量待核对",
        detail: carbRow
          ? `包装标示了碳水化合物（${carbRow.value}），但未单独列出“糖”这一行；碳水化合物不等同于糖，如包装另有标示建议补拍核对。`
          : "营养表未列出“糖”这一行，可结合配料表中的糖源判断，或补拍完整营养表。",
      });
    }
    if (!sodiumRow) {
      missingChecks.push({
        key: "sodium",
        title: "钠含量待核对",
        detail: "营养表未识别到“钠”这一行，建议对照原包装确认是否遗漏。",
      });
    }
    if (!proteinRow) {
      missingChecks.push({
        key: "protein",
        title: "蛋白质含量待核对",
        detail: "营养表未识别到“蛋白质”这一行，建议对照原包装确认。",
      });
    }
  }

  let headline = "";
  let lead = "";
  let howToChoose = "";
  let tone = "neutral";
  let focusMissing = null;

  if (goal === "low-sugar") {
    const sugarSrcPart = sugarBreakdown.sugarSources.length
      ? `配料糖源：${sugarBreakdown.sugarSources.join("、")}。`
      : "配料未检出常见糖源（如白砂糖、蔗糖、葡萄糖浆等）。";
    const sweetenerPart = sugarBreakdown.sweeteners.length
      ? `甜味剂（代糖）：${sugarBreakdown.sweeteners.join("、")}。`
      : "";
    if (conflicted(sugarRow)) {
      tone = "warn";
      headline = `营养表里「${sugarRow.item}」的数值待核对：${allValues(sugarRow)}。`;
      lead = `${sugarSrcPart}${sweetenerPart}`;
      howToChoose = "对照包装保留正确的数值后重新解读，再看换算结果。";
    } else if (scaled.sugar) {
      const sVal = scaled.sugar.scaledAmount;
      const halfScaled = scaleNutrient(sugarRow, factor / 2);
      if (scaled.sugar.isLabeledZero) {
        tone = "ok";
        headline = `营养表标示糖为 0（按 ${portionText} 计 ${scaled.sugar.formatted}）${sweetenerPart ? "，甜味来自代糖" : ""}。`;
      } else if (scaled.sugar.comparator) {
        headline = `按 ${portionText} 计，糖含量为 ${scaled.sugar.formatted}（区间上限）。`;
      } else if (sVal >= 25) {
        tone = "warn";
        headline = `最值得看的是糖量：按 ${portionText} 计约摄入 ${scaled.sugar.formatted}。`;
      } else {
        headline = `按 ${portionText} 计，约摄入 ${scaled.sugar.formatted} 糖。`;
      }
      const halfPart = halfScaled && sVal > 0 && !scaled.sugar.comparator && portionConfig?.confirmedNet ? `，吃/喝一半（${halfText}）约 ${halfScaled.formatted}` : "";
      const zeroNote = scaled.sugar.isLabeledZero ? "（“标示 0”表示低于 GB 28050 规定的界限值。）" : "";
      lead = `营养表（${table.benchmark}）标示糖 ${sugarRow.value}${halfPart}${zeroNote}。${sugarSrcPart}${sweetenerPart}`;
      howToChoose = `控糖时把“营养表糖含量”“配料糖源”和“甜味剂”分开看；若要算整瓶/整包摄入量，请先在下方确认同单位净含量。`;
    } else {
      tone = "warn";
      focusMissing = missingChecks.find((m) => m.key === "sugar" || m.key === "nutrition");
      headline = "糖含量待核对：包装未单独标出“糖”的数值。";
      lead = `${sugarSrcPart}${sweetenerPart}${carbRow ? `（标签另标有碳水化合物 ${carbRow.value}，碳水化合物不等同于糖。）` : ""}`;
      howToChoose = "选低糖食品时，若营养表未单列“糖”，可优先看配料表是否列出白砂糖、果葡糖浆等糖源，并区分代糖甜味剂。";
    }
  } else if (goal === "low-sodium") {
    if (conflicted(sodiumRow)) {
      tone = "warn";
      headline = `营养表里「钠」的数值待核对：${allValues(sodiumRow)}。`;
      lead = "";
      howToChoose = "对照包装保留正确的数值后重新解读，再看换算结果。";
    } else if (scaled.sodium) {
      const naVal = scaled.sodium.scaledAmount;
      const pctWho = Math.round((naVal / 2000) * 100);
      if (naVal >= 600) {
        tone = "warn";
        headline = `按 ${portionText} 计约摄入 ${scaled.sodium.formatted} 钠（约占成人每日 2000 mg 参考上限的 ${pctWho}%）。`;
      } else if (naVal <= 120) {
        tone = "ok";
        headline = `按 ${portionText} 计约摄入 ${scaled.sodium.formatted} 钠，属于偏低水平。`;
      } else {
        headline = `按 ${portionText} 计约摄入 ${scaled.sodium.formatted} 钠（约占每日参考上限 ${pctWho}%）。`;
      }
      lead = `原表 ${table.benchmark} 含钠 ${sodiumRow.value}${portionConfig?.confirmedNet ? "" : "（当前未读到净含量，按原表基准展示；填入净含量可算整瓶/整包）"}。`;
      howToChoose = `控盐时直接对比 ${table.benchmark} 的“钠（mg）”数值，并结合净含量或实际食用量评估整份摄入。`;
    } else {
      tone = "warn";
      focusMissing = missingChecks.find((m) => m.key === "sodium" || m.key === "nutrition");
      headline = "钠含量待核对：当前未读到营养表中的“钠”数值。";
      lead = "建议补拍包装另一面的营养成分表，或手动补入“钠”这一行后再换算。";
      howToChoose = "控盐时重点看营养成分表里的“钠（mg）”和 NRV%，不要只凭吃起来咸不咸判断。";
    }
  } else if (goal === "protein") {
    if (conflicted(proteinRow)) {
      tone = "warn";
      headline = `营养表里「蛋白质」的数值待核对：${allValues(proteinRow)}。`;
      lead = "";
      howToChoose = "对照包装保留正确的数值后重新解读，再看换算结果。";
    } else if (scaled.protein) {
      const pVal = scaled.protein.scaledAmount;
      if (pVal >= 10) tone = "ok";
      headline = `按 ${portionText} 计约提供 ${scaled.protein.formatted} 蛋白质。`;
      const energyPart = scaled.energy ? `，同时带入能量 ${scaled.energy.formatted}` : "";
      lead = `原表 ${table.benchmark} 含蛋白质 ${proteinRow.value}${energyPart}。配料表前三位：${highlights.top3.join("、") || "未识别"}。`;
      howToChoose = `关注蛋白质时，建议在同一基准（${table.benchmark}）下比较蛋白质高低，同时留意是否伴随较高的糖或钠。`;
    } else {
      tone = "warn";
      focusMissing = missingChecks.find((m) => m.key === "protein" || m.key === "nutrition");
      headline = "蛋白质含量待核对：当前未读到营养表中的“蛋白质”数值。";
      lead = "建议补拍完整营养成分表后查看换算结果。";
      howToChoose = "挑选高蛋白食品时，优先对比同一基准下的蛋白质数值和主要原料来源。";
    }
  } else if (goal === "allergen") {
    if (confirmedAllergens.length) {
      tone = "danger";
      headline = `明确含有：${confirmedAllergens.map((a) => a.short || shortCategory(a.category)).join("、")}。`;
      lead = `配料或标签明确提示含有上述致敏物质${possibleAllergens.length ? `；另提示可能含有：${possibleAllergens.map((a) => a.short || shortCategory(a.category)).join("、")}` : ""}。对相关成分过敏者请勿食用。`;
    } else if (possibleAllergens.length) {
      tone = "warn";
      headline = `标签提示可能含有：${possibleAllergens.map((a) => a.short || shortCategory(a.category)).join("、")}。`;
      lead = "配料中未直接列出八大类常见致敏原，但包装标有同生产线/可能含有提示，重度过敏者需谨慎。";
    } else {
      tone = "ok";
      headline = "当前输入未识别到八大类常见致敏物质提示。";
      lead = "";
    }
    howToChoose = "查过敏原时要同时看两处：配料表括号里的复配成分（如酪蛋白酸钠属于乳源），以及配料表下方的“可能含有/同一生产线”提示。";
  } else {
    if (confirmedAllergens.length) {
      tone = "danger";
      headline = `先看过敏原：明确含有 ${confirmedAllergens.map((a) => a.short || shortCategory(a.category)).join("、")}。`;
    } else if (scaled.sugar && scaled.sugar.scaledAmount >= 25) {
      tone = "warn";
      headline = `最值得留意的是糖量：按 ${portionText} 计约 ${scaled.sugar.formatted}。`;
    } else if (scaled.sodium && scaled.sodium.scaledAmount >= 600) {
      tone = "warn";
      headline = `最值得留意的是钠含量：按 ${portionText} 计约 ${scaled.sodium.formatted}。`;
    } else if (table) {
      headline = `已按 ${portionText} 展示营养参考${portionConfig?.confirmedNet ? "" : "（未读到净含量，默认按原表基准）"}。`;
    } else {
      headline = "已识别配料与致敏信息（缺少营养成分表，可补拍另一面查看摄入量）。";
    }

    const parts = [];
    if (highlights.top3.length) parts.push(`主要配料前三位：${highlights.top3.join("、")}`);
    if (sugarBreakdown.sugarSources.length) parts.push(`配料糖源：${sugarBreakdown.sugarSources.join("、")}`);
    if (sugarBreakdown.sweeteners.length) parts.push(`甜味剂：${sugarBreakdown.sweeteners.join("、")}`);
    if (highlights.oilSources.length) parts.push(`油脂：${highlights.oilSources.join("、")}`);
    if (possibleAllergens.length) parts.push(`可能含有：${possibleAllergens.map((a) => a.short || shortCategory(a.category)).join("、")}`);
    lead = parts.length ? `${parts.join("；")}。` : "点击上方关注点可把糖、钠、蛋白质或过敏原置顶查看。";
    howToChoose = table
      ? `比较同类产品时，先对齐 ${table.benchmark} 的糖、钠、蛋白质，再结合已确认的净含量看整份摄入。`
      : "如包装印有营养成分表，补拍另一面或粘贴后即可按原表基准与净含量换算。";
  }

  const metricOrder =
    goal === "low-sugar"
      ? ["sugar", "carb", "energy", "sodium", "protein"]
      : goal === "low-sodium"
      ? ["sodium", "energy", "protein", "sugar", "fat"]
      : goal === "protein"
      ? ["protein", "energy", "sugar", "sodium", "fat"]
      : ["energy", "sugar", "sodium", "protein", "fat", "transFat"];

  const metrics = [];
  for (const key of metricOrder) {
    const row = rowsByKey[key];
    if (conflicted(row)) {
      metrics.push({
        key,
        label: row.item,
        intake: "待核对",
        rawValue: allValues(row),
        nrv: "—",
        converted: false,
        isLabeledZero: false,
        conflicted: true,
        impact: NUTRIENT_IMPACTS[row.item] || "",
        highlight: false,
      });
      continue;
    }
    const item = scaled[key];
    if (!item) continue;
    metrics.push({
      key,
      label: item.item,
      intake: item.formatted,
      rawValue: item.rawValue,
      nrv: item.nrv,
      converted: item.converted,
      isLabeledZero: item.isLabeledZero,
      conflicted: false,
      impact: NUTRIENT_IMPACTS[item.item] || "",
      highlight:
        (goal === "low-sugar" && (key === "sugar" || key === "carb")) ||
        (goal === "low-sodium" && key === "sodium") ||
        (goal === "protein" && key === "protein"),
    });
  }

  return {
    goal,
    tone: consistencyWarnings.length && tone === "ok" ? "warn" : tone,
    headline,
    lead,
    howToChoose,
    portionConfig,
    actualAmount,
    portionText,
    metrics,
    highlights,
    sugarBreakdown,
    consistencyWarnings,
    conflictedItems: [...conflictedSet],
    missingChecks,
    focusMissing,
    hasNutrition: Boolean(table),
    benchmark: table?.benchmark || "",
    ledgerCoverageCount: ADDITIVES.length,
  };
}
