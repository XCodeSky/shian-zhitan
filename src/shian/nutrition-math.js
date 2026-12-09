// 食安智探 · 营养成分共用单位换算、比较符（< / ≤）、区间比较与自洽校验模块
// 依据：GB 28050-2011 附录 C（“0”界限值与声称阈值）及 WHO 健康饮食指南

export function formatNum(n) {
  if (!Number.isFinite(n)) return "";
  if (n === 0) return "0";
  const abs = Math.abs(n);
  if (abs >= 100) return String(Number(n.toFixed(1)));
  if (abs >= 0.01) return String(Number(n.toFixed(2)));
  if (abs >= 0.0001) return String(Number(n.toPrecision(2)));
  return n.toExponential(1);
}

function cleanFloat(n) {
  if (!Number.isFinite(n) || n === 0) return 0;
  return Number(n.toPrecision(12));
}

export function normalizeNutrientName(item) {
  return String(item || "")
    .replace(/^[—\-–·•\s]+/, "")
    .replace(/^其中\s*[：:]?\s*/, "")
    .trim();
}

export function normalizeComparator(raw) {
  const s = String(raw || "").trim();
  if (!s) return null;
  if (s === "<" || s === "＜") return "<";
  if (s === "≤" || s === "<=") return "≤";
  return null;
}

export function normalizeUnitToken(raw) {
  const s = String(raw || "").trim();
  if (!s) return "";
  if (/^(?:千焦|kj)$/i.test(s)) return "kJ";
  if (/^(?:千卡|大卡|kcal)$/i.test(s)) return "kcal";
  if (/^(?:毫克|mg)$/i.test(s)) return "mg";
  if (/^(?:微克|μg|ug)$/i.test(s)) return "μg";
  if (/^(?:克|g)$/i.test(s)) return "g";
  if (/^(?:毫升|ml)$/i.test(s)) return "mL";
  if (/^(?:千克|kg)$/i.test(s)) return "kg";
  if (/^(?:升|l)$/i.test(s)) return "L";
  return s;
}

// 各核心营养项目的统一比较单位
export function canonicalUnitFor(itemName) {
  const name = normalizeNutrientName(itemName);
  if (name === "能量") return "kJ";
  if (name === "钠" || name === "钙" || name === "钾" || name === "胆固醇") return "mg";
  if (
    name === "糖" ||
    name === "添加糖" ||
    name === "蛋白质" ||
    name === "脂肪" ||
    name === "碳水化合物" ||
    name === "膳食纤维" ||
    /^饱和脂肪/.test(name) ||
    /^反式脂肪/.test(name)
  ) {
    return "g";
  }
  return "";
}

// 将单次测量转换为目标项目的统一量纲，保留比较符与原表写法
export function parseNutrientMeasurement(item, rawValue) {
  const rawStr = String(rawValue || "").trim();
  const name = normalizeNutrientName(item);
  const targetUnit = canonicalUnitFor(name);

  // 支持例如 "100千卡" / "0.2g" / "＜0.5克" / "≤ 0.5 g" / "418kJ(100kcal)"
  const m = rawStr.match(/^(<=|[<＜≤])?\s*(\d+(?:\.\d+)?)\s*(千焦|kJ|KJ|千卡|大卡|kcal|毫克|mg|微克|μg|ug|克|g)?/i);
  if (!m) {
    return {
      item: name,
      rawValue: rawStr,
      rawAmount: null,
      rawUnit: "",
      comparator: null,
      canonicalAmount: null,
      canonicalUnit: targetUnit || "",
      converted: false,
      unitMismatch: false,
      isLabeledZero: false,
      min: null,
      max: null,
      exclusiveUpper: false,
    };
  }

  const comparator = normalizeComparator(m[1]);
  const rawAmount = Number(m[2]);
  const rawUnit = normalizeUnitToken(m[3]);
  if (!Number.isFinite(rawAmount)) {
    return {
      item: name,
      rawValue: rawStr,
      rawAmount: null,
      rawUnit,
      comparator,
      canonicalAmount: null,
      canonicalUnit: targetUnit || rawUnit,
      converted: false,
      unitMismatch: false,
      isLabeledZero: false,
      min: null,
      max: null,
      exclusiveUpper: false,
    };
  }

  let canonicalAmount = rawAmount;
  let canonicalUnit = targetUnit || rawUnit;
  let converted = false;
  let unitMismatch = false;

  if (targetUnit === "kJ") {
    if (rawUnit === "kJ" || !rawUnit) {
      canonicalAmount = rawAmount;
    } else if (rawUnit === "kcal") {
      canonicalAmount = cleanFloat(rawAmount * 4.184);
      converted = true;
    } else {
      canonicalAmount = null;
      unitMismatch = true;
    }
  } else if (targetUnit === "mg") {
    if (rawUnit === "mg" || !rawUnit) {
      canonicalAmount = rawAmount;
    } else if (rawUnit === "g") {
      canonicalAmount = cleanFloat(rawAmount * 1000);
      converted = true;
    } else if (rawUnit === "μg") {
      canonicalAmount = cleanFloat(rawAmount / 1000);
      converted = true;
    } else {
      canonicalAmount = null;
      unitMismatch = true;
    }
  } else if (targetUnit === "g") {
    if (rawUnit === "g" || !rawUnit) {
      canonicalAmount = rawAmount;
    } else if (rawUnit === "mg") {
      canonicalAmount = cleanFloat(rawAmount / 1000);
      converted = true;
    } else if (rawUnit === "μg") {
      canonicalAmount = cleanFloat(rawAmount / 1000000);
      converted = true;
    } else {
      canonicalAmount = null;
      unitMismatch = true;
    }
  } else {
    canonicalUnit = rawUnit;
  }

  const isLabeledZero = canonicalAmount === 0 && !comparator;
  let min = null;
  let max = null;
  let exclusiveUpper = false;
  if (canonicalAmount !== null) {
    if (comparator === "<") {
      min = 0;
      max = canonicalAmount;
      exclusiveUpper = true;
    } else if (comparator === "≤") {
      min = 0;
      max = canonicalAmount;
      exclusiveUpper = false;
    } else {
      min = canonicalAmount;
      max = canonicalAmount;
      exclusiveUpper = false;
    }
  }

  return {
    item: name,
    rawValue: rawStr,
    rawAmount,
    rawUnit,
    comparator,
    canonicalAmount,
    canonicalUnit,
    converted,
    unitMismatch,
    isLabeledZero,
    min,
    max,
    exclusiveUpper,
  };
}

// 按倍数缩放测量值：内部保留正的原精度不提前截断，isLabeledZero 仅继承自原始标签
export function scaleMeasurement(measurement, factor) {
  if (!measurement || measurement.canonicalAmount === null || !Number.isFinite(factor) || factor <= 0) {
    return null;
  }
  const scaled = cleanFloat(measurement.canonicalAmount * factor);
  const comp = measurement.comparator;
  const isLabeledZero = Boolean(measurement.isLabeledZero);
  const min = comp ? 0 : scaled;
  const max = scaled;
  const exclusiveUpper = comp === "<";

  let formatted;
  if (comp === "<") {
    formatted = `< ${formatNum(scaled)} ${measurement.canonicalUnit}`;
  } else if (comp === "≤") {
    formatted = `≤ ${formatNum(scaled)} ${measurement.canonicalUnit}`;
  } else if (isLabeledZero) {
    formatted = `标示 0 ${measurement.canonicalUnit}`;
  } else {
    formatted = `${formatNum(scaled)} ${measurement.canonicalUnit}`;
  }

  return {
    ...measurement,
    canonicalAmount: scaled,
    min,
    max,
    exclusiveUpper,
    isLabeledZero,
    formatted,
  };
}

// 格式化测量值（用于单品/双品统一展示）
export function formatMeasurement(measurement, fallback = "未标示") {
  if (!measurement || measurement.canonicalAmount === null) return fallback;
  if (measurement.comparator === "<") return `< ${formatNum(measurement.canonicalAmount)} ${measurement.canonicalUnit}`;
  if (measurement.comparator === "≤") return `≤ ${formatNum(measurement.canonicalAmount)} ${measurement.canonicalUnit}`;
  if (measurement.isLabeledZero) return `标示 0 ${measurement.canonicalUnit}`;
  return `${formatNum(measurement.canonicalAmount)} ${measurement.canonicalUnit}`;
}

// 严格区间比较：
// 1. 「原表标示 0」属于 GB 28050 界限值修约，不能当作实际含量精确为 0 来排行或算差；
// 2. 含 < / ≤ 且区间重叠时不强排高低；仅当两精确/区间值严格分离时才给出更优方。
export function compareMeasurements(a, b, prefer = "lower") {
  if (!a || !b || a.canonicalAmount === null || b.canonicalAmount === null) {
    return { status: "missing", comparable: false, winner: null, diff: null, diffText: "未标示 / 不可比" };
  }

  if (a.isLabeledZero || b.isLabeledZero) {
    if (a.isLabeledZero && b.isLabeledZero) {
      return {
        status: "labeled_zero",
        comparable: false,
        winner: null,
        diff: null,
        diffText: "均标示 0",
      };
    }
    return {
      status: "labeled_zero",
      comparable: false,
      winner: null,
      diff: null,
      diffText: "含“标示 0”，按标签值列出",
    };
  }

  const aStrictlyLess = a.max < b.min || (a.max === b.min && a.exclusiveUpper && !b.exclusiveUpper);
  const bStrictlyLess = b.max < a.min || (b.max === a.min && b.exclusiveUpper && !a.exclusiveUpper);

  if (aStrictlyLess) {
    const winner = prefer === "lower" ? "a" : "b";
    const diff = !a.comparator && !b.comparator ? Math.abs(b.canonicalAmount - a.canonicalAmount) : null;
    const diffText =
      diff !== null
        ? diff < 0.05
          ? "基本持平"
          : `差 ${formatNum(diff)} ${a.canonicalUnit}`
        : `A < B`;
    return { status: "separated", comparable: true, winner, diff, diffText };
  }

  if (bStrictlyLess) {
    const winner = prefer === "lower" ? "b" : "a";
    const diff = !a.comparator && !b.comparator ? Math.abs(a.canonicalAmount - b.canonicalAmount) : null;
    const diffText =
      diff !== null
        ? diff < 0.05
          ? "基本持平"
          : `差 ${formatNum(diff)} ${a.canonicalUnit}`
        : `B < A`;
    return { status: "separated", comparable: true, winner, diff, diffText };
  }

  // 两者均为精确值且几乎相等
  if (!a.comparator && !b.comparator && Math.abs(a.canonicalAmount - b.canonicalAmount) < 0.05) {
    return { status: "equal", comparable: true, winner: null, diff: 0, diffText: "基本持平" };
  }

  // 含 < / ≤ 且区间重叠（如 < 2.5 g 与 1.0 g，或 < 2.5 g 与 < 3.0 g）
  return {
    status: "overlap",
    comparable: false,
    winner: null,
    diff: null,
    diffText: "区间重叠，视为相近",
  };
}

// 营养表的冲突检查，单品、对比和导出共用这一份判定：
// 1. 同一营养项出现两个及以上不同的数值（如钠 20mg 与 200mg）：整项标为冲突，下游不取其中任何一个来换算或定级；
// 2. 行间逻辑矛盾（糖高于总碳水化合物；饱和脂肪、反式脂肪高于总脂肪）。
function sameMeasurement(a, b) {
  return a.canonicalUnit === b.canonicalUnit && a.canonicalAmount === b.canonicalAmount && (a.comparator || "") === (b.comparator || "");
}

export function validateNutritionConsistency(rows) {
  const valuesByName = new Map();
  for (const row of rows || []) {
    const m = parseNutrientMeasurement(row.item, row.value);
    if (m.canonicalAmount === null) continue;
    if (!valuesByName.has(m.item)) valuesByName.set(m.item, []);
    const list = valuesByName.get(m.item);
    if (!list.some((other) => sameMeasurement(other, m))) list.push(m);
  }

  const warnings = [];
  const conflictedItems = new Set();
  for (const [item, list] of valuesByName) {
    if (list.length < 2) continue;
    warnings.push(`营养表里「${item}」有 ${list.length} 个不同的数值：${list.map((m) => m.rawValue).join("、")}。请对照包装保留正确的一个，再重新解读。`);
    conflictedItems.add(item);
  }

  // 行间矛盾按每项的第一个数值比较；已经因多个数值标为冲突的项不再重复提示。
  const byName = new Map([...valuesByName].map(([item, list]) => [item, list[0]]));
  const conflictingValues = new Set(conflictedItems);

  const sugar = byName.get("糖") || byName.get("添加糖");
  const carb = byName.get("碳水化合物");
  if (sugar && carb && !conflictingValues.has(sugar.item) && !conflictingValues.has("碳水化合物") && !sugar.comparator && sugar.canonicalAmount > carb.max + 0.5) {
    warnings.push(
      `营养表数值矛盾：${sugar.item}（${sugar.rawValue}）高于总碳水化合物（${carb.rawValue}）。请对照包装核对后重新解读。`
    );
    conflictedItems.add("糖");
    conflictedItems.add("添加糖");
    conflictedItems.add("碳水化合物");
  }

  const fat = byName.get("脂肪");
  const satFat = byName.get("饱和脂肪") || byName.get("饱和脂肪酸") || byName.get("饱和脂肪（酸）") || byName.get("饱和脂肪(酸)");
  if (satFat && fat && !conflictingValues.has("脂肪") && !conflictingValues.has(satFat.item) && !satFat.comparator && satFat.canonicalAmount > fat.max + 0.5) {
    warnings.push(
      `营养表数值矛盾：饱和脂肪（${satFat.rawValue}）高于总脂肪（${fat.rawValue}）。请对照包装核对后重新解读。`
    );
    conflictedItems.add("脂肪");
    conflictedItems.add(satFat.item);
  }

  const transFat = byName.get("反式脂肪") || byName.get("反式脂肪酸") || byName.get("反式脂肪（酸）") || byName.get("反式脂肪(酸)");
  if (transFat && fat && !conflictingValues.has("脂肪") && !conflictingValues.has(transFat.item) && !transFat.comparator && transFat.canonicalAmount > fat.max + 0.5) {
    warnings.push(
      `营养表数值矛盾：反式脂肪（${transFat.rawValue}）高于总脂肪（${fat.rawValue}）。请对照包装核对后重新解读。`
    );
    conflictedItems.add("脂肪");
    conflictedItems.add(transFat.item);
  }

  return {
    hasConflict: warnings.length > 0,
    warnings,
    conflictedItems,
  };
}
