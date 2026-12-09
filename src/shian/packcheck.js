// 食安智探 · 面向普通消费者的包装核验工具
// 1. 查到期（优先「包装写了到期日」，次选「生产日期+保质期」推算，不从普通批号猜日期）
// 2. SC 食品生产许可证编号本地解读（严格按 GB/T 17710 MOD 11,10 计算末位校验码）
// 3. 官方抽检自查（生产日期与批号分离，保留受托生产企业预填，仅本地生成检索词）

export const SHELF_LIFE_BASIS_REF_URL =
  "https://scjg.fuzhou.gov.cn/hdjl/cjwt/201908/t20190829_3026580.htm";
export const SC_RULE_REF_URL =
  "https://www.samr.gov.cn/cms_files/filemanager/samr/www/samrnew/samrgkml/nsjg/spscs/202106/W020210624565505456828.pdf#page=24";
export const SC_OFFICIAL_QUERY_URL = "https://spaqjg.e-cqs.cn/spscxk/";
export const SC_PORTAL_FALLBACK_URL = "https://zwfw.samr.gov.cn/scjg/wyc/";
export const SAMR_INSPECTION_URL = "https://spcjsac.gsxt.gov.cn/";

// 国家市场监管总局《食品生产许可分类目录》大类代码（SC 后第 1-3 位）
export const SC_CATEGORIES = {
  "101": "粮食加工品",
  "102": "食用油、油脂及其制品",
  "103": "调味品",
  "104": "肉制品",
  "105": "乳制品",
  "106": "饮料",
  "107": "方便食品",
  "108": "饼干",
  "109": "罐头",
  "110": "冷冻饮品",
  "111": "速冻食品",
  "112": "薯类和膨化食品",
  "113": "糖果制品",
  "114": "茶叶及相关制品",
  "115": "酒类",
  "116": "蔬菜制品",
  "117": "水果制品",
  "118": "炒货食品及坚果制品",
  "119": "蛋制品",
  "120": "可可及焙烤咖啡产品",
  "121": "食糖",
  "122": "水产制品",
  "123": "淀粉及淀粉制品",
  "124": "糕点",
  "125": "豆制品",
  "126": "蜂产品",
  "127": "保健食品",
  "128": "特殊医学用途配方食品",
  "129": "婴幼儿配方食品",
  "130": "特殊膳食食品",
  "131": "其他食品",
  "201": "食品添加剂",
  "202": "食品用香精",
  "203": "复配食品添加剂",
};

// 省级行政区划代码（SC 后第 4-5 位，GB/T 2260）
export const PROVINCE_CODES = {
  "11": "北京市",
  "12": "天津市",
  "13": "河北省",
  "14": "山西省",
  "15": "内蒙古自治区",
  "21": "辽宁省",
  "22": "吉林省",
  "23": "黑龙江省",
  "31": "上海市",
  "32": "江苏省",
  "33": "浙江省",
  "34": "安徽省",
  "35": "福建省",
  "36": "江西省",
  "37": "山东省",
  "41": "河南省",
  "42": "湖北省",
  "43": "湖南省",
  "44": "广东省",
  "45": "广西壮族自治区",
  "46": "海南省",
  "50": "重庆市",
  "51": "四川省",
  "52": "贵州省",
  "53": "云南省",
  "54": "西藏自治区",
  "61": "陕西省",
  "62": "甘肃省",
  "63": "青海省",
  "64": "宁夏回族自治区",
  "65": "新疆维吾尔自治区",
};

// 常见地市级行政区划代码（SC 后第 4-7 位，未收录时明确显示代码不猜测）
const COMMON_CITY_CODES = {
  "1101": "北京市市辖区",
  "1201": "天津市市辖区",
  "1301": "石家庄市",
  "2101": "沈阳市",
  "2102": "大连市",
  "2301": "哈尔滨市",
  "3101": "上海市市辖区",
  "3201": "南京市",
  "3202": "无锡市",
  "3205": "苏州市",
  "3301": "杭州市",
  "3302": "宁波市",
  "3303": "温州市",
  "3304": "嘉兴市",
  "3306": "绍兴市",
  "3307": "金华市",
  "3401": "合肥市",
  "3501": "福州市",
  "3502": "厦门市",
  "3505": "泉州市",
  "3601": "南昌市",
  "3701": "济南市",
  "3702": "青岛市",
  "3706": "烟台市",
  "4101": "郑州市",
  "4201": "武汉市",
  "4301": "长沙市",
  "4401": "广州市",
  "4403": "深圳市",
  "4406": "佛山市",
  "4419": "东莞市",
  "5001": "重庆市市辖区",
  "5101": "成都市",
  "5301": "昆明市",
  "6101": "西安市",
};

export const OFFICIAL_CHECK_LINKS = [
  {
    name: "国家市场监管总局食品安全抽检公布结果查询系统",
    url: SAMR_INSPECTION_URL,
    desc: "按食品名称、标称生产企业或抽检时间查询国家级与省级抽检通告。",
  },
  {
    name: "食品生产许可获证企业信息查询平台（直达）",
    url: SC_OFFICIAL_QUERY_URL,
    desc: "直接按省份与企业名称/许可证编号核对获证企业、生产地址与有效期（后备门户：政务服务「我要查」）。",
  },
  {
    name: "国家企业信用信息公示系统",
    url: "https://www.gsxt.gov.cn/",
    desc: "输入实际生产企业全称，核验营业执照、生产地址及行政处罚记录。",
  },
];

// GB/T 17710 (ISO 7064, MOD 11,10) 校验码计算（国家市场监管总局数据规范附录 A.2.4）
export function computeMod1110CheckDigit(digits13) {
  const s13 = String(digits13 || "");
  if (!/^\d{13}$/.test(s13)) return null;
  let p = 10;
  for (let i = 0; i < 13; i += 1) {
    let s = (p + Number(s13[i])) % 10;
    if (s === 0) s = 10;
    p = (s * 2) % 11;
  }
  return (11 - p) % 10;
}

// 通过 GB/T 17710 MOD 11,10 校验的明确演示号码（仅用于示例演示，不代表真实企业许可证）
export const DEMO_SC_SAMPLES = [
  {
    code: `SC1063301060012${computeMod1110CheckDigit("1063301060012")}`,
    label: "杭州饮料，演示号",
  },
  {
    code: `SC1083101150045${computeMod1110CheckDigit("1083101150045")}`,
    label: "上海饼干，演示号",
  },
  {
    code: `SC1051501050078${computeMod1110CheckDigit("1051501050078")}`,
    label: "内蒙古乳制品，演示号",
  },
];

function pad2(n) {
  return String(n).padStart(2, "0");
}

export function formatIsoDate(date) {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

export function parseDateInput(raw) {
  const s = String(raw || "").trim();
  if (!s) return null;

  let m = s.match(/^(\d{4})[-/.年]\s*(\d{1,2})[-/.月]\s*(\d{1,2})\s*日?$/);
  if (!m) {
    m = s.match(/^(\d{4})(\d{2})(\d{2})$/);
  }
  if (!m) return null;

  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  if (year < 1990 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) {
    return null;
  }
  const d = new Date(year, month - 1, day);
  if (d.getFullYear() !== year || d.getMonth() !== month - 1 || d.getDate() !== day) {
    return null;
  }
  return d;
}

// 计算表单只接受完整字段。预填把提取到的多个值用明确的分隔符连接。
const DATE_TOKEN = "\\d{4}[-/.年]\\s*\\d{1,2}[-/.月]\\s*\\d{1,2}\\s*日?|\\d{8}";
const DURATION_TOKEN = "(\\d+(?:\\.\\d+)?)\\s*(天|日|个月|月|年)";
const SHELF_FIELD = new RegExp("^(?:保质期[：:\\s]*)?" + DURATION_TOKEN + "$");

function uniqueBy(items, key) {
  const seen = new Set();
  return items.filter((item) => {
    const k = key(item);
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

function parseCandidateList(text, parse, key) {
  const parts = String(text || "").split(/[；;、，,\r\n]+/).map((part) => part.trim()).filter(Boolean);
  const candidates = parts.map(parse);
  return candidates.every(Boolean) ? uniqueBy(candidates, key) : [];
}

/** 生产日期字段中的完整日期（按 ISO 去重，保持出现顺序）。 */
export function findDateCandidates(text) {
  return parseCandidateList(text, (part) => {
    const matchedText = part.replace(/^生产日期[：:\s]*/, "");
    const date = parseDateInput(matchedText);
    return date ? { iso: formatIsoDate(date), matchedText } : null;
  }, (c) => c.iso);
}

function shelfUnit(word) {
  return /年/.test(word) ? "year" : /月/.test(word) ? "month" : "day";
}

/** 保质期字段中的完整时长（按数值和单位去重）。 */
export function findShelfCandidates(text) {
  return parseCandidateList(text, (part) => {
    const m = part.match(SHELF_FIELD);
    return m ? { value: Number(m[1]), unit: shelfUnit(m[2]), matchedText: m[1] + m[2] } : null;
  }, (c) => c.value + "|" + c.unit);
}

/** 在标签正文提取 SC 编号原串，保留分组数字、超长数字和紧贴的后缀。 */
export function findScCandidates(text) {
  const found = [];
  const codePattern = /(?<![A-Za-z0-9])SC[\s\-_:]*(\d[A-Za-z0-9]*(?:(?:[ \t\-_:]+\d|[-_:][A-Za-z]|[./+][A-Za-z0-9])[A-Za-z0-9]*)*)/gi;
  for (const m of String(text || "").normalize("NFKC").matchAll(codePattern)) {
    found.push("SC" + m[1].toUpperCase().replace(/[ \t\-_:]/g, ""));
  }
  return uniqueBy(found, (code) => code);
}

function parseScField(part) {
  const cleaned = part
    .normalize("NFKC")
    .toUpperCase()
    .replace(/^(?:食品)?生产许可证(?:编号|号)[：:\s]*/, "")
    .replace(/[\s\-_:]/g, "");
  const digits = cleaned.match(/^(?:SC)?(\d+)$/)?.[1];
  // 非纯数字的 SC 候选保留整串，用户点选后仍会收到格式错误。
  if (digits) return "SC" + digits;
  return /^SC\d/.test(cleaned) ? cleaned : null;
}

const EXPLICIT_EXPIRY_LABEL_RE =
  /(?:保质期至|保质期到期日|保质期截止日期|保质期止|有效期至|此日期前最佳|食用截止日期|到期日期|到期日)[：:\s]*(\d{4}[-/.年]\s*\d{1,2}[-/.月]\s*\d{1,2}\s*日?|\d{8})(?!\d)/;

function extractAllExplicitExpiries(text) {
  const globalRe = new RegExp(EXPLICIT_EXPIRY_LABEL_RE.source, "g");
  const byIso = new Map();
  const allMatched = [];
  for (const m of String(text || "").matchAll(globalRe)) {
    const parsed = parseDateInput(m[1]);
    if (!parsed) continue;
    const iso = formatIsoDate(parsed);
    const matchedText = m[0].trim();
    allMatched.push({ iso, date: parsed, matchedText });
    if (!byIso.has(iso)) {
      byIso.set(iso, { iso, date: parsed, matchedText });
    }
  }
  return {
    unique: [...byIso.values()],
    allMatched,
  };
}

// 解析「包装写了到期日」输入：支持原样粘贴「保质期至：2026-12-20」或纯日期；
// 同一日期重复出现视为一致；发现两个及以上不同明确到期日时阻断输出并请用户确认；绝不从批号猜日期。
export function parseDirectExpiryInput(raw) {
  const text = String(raw || "").trim();
  if (!text) return { date: null, matchedText: "", rawInput: text, ambiguous: false, conflict: false, candidates: [] };

  // 1. 全局匹配所有明确到期标签
  const { unique, allMatched } = extractAllExplicitExpiries(text);
  if (unique.length >= 2) {
    return {
      date: null,
      matchedText: allMatched.map((x) => x.matchedText).join("；"),
      rawInput: text,
      ambiguous: true,
      conflict: true,
      candidates: unique.map((u) => ({ iso: u.iso, matchedText: u.matchedText })),
      reason: `包装上有 ${unique.length} 个不同的到期日：${unique.map((u) => u.iso).join("、")}。点选正确的一个后再计算。`,
    };
  }
  if (unique.length === 1) {
    return {
      date: unique[0].date,
      matchedText: unique[0].matchedText,
      rawInput: text,
      ambiguous: false,
      conflict: false,
      candidates: [{ iso: unique[0].iso, matchedText: unique[0].matchedText }],
    };
  }

  // 2. 若输入明显是批号/生产日期而非到期日，拒绝猜测
  if (/(?:批号|批次|LOT|生产日期)/i.test(text) && !EXPLICIT_EXPIRY_LABEL_RE.test(text)) {
    return {
      date: null,
      matchedText: "",
      rawInput: text,
      ambiguous: true,
      conflict: false,
      candidates: [],
      reason: "这是批号或生产日期，不是到期日。只有生产日期时，切到「按生产日期推算」。",
    };
  }

  // 3. 纯日期输入（如 2026-12-20 或 20261220）
  const direct = parseDateInput(text);
  if (direct) {
    const iso = formatIsoDate(direct);
    return {
      date: direct,
      matchedText: text,
      rawInput: text,
      ambiguous: false,
      conflict: false,
      candidates: [{ iso, matchedText: text }],
    };
  }

  return {
    date: null,
    matchedText: "",
    rawInput: text,
    ambiguous: true,
    conflict: false,
    candidates: [],
    reason: "没有读到完整的到期日。请输入如「保质期至：2026-12-20」或「2026-12-20」。",
  };
}

function addShelfDuration(startDate, value, unit) {
  const d = new Date(startDate.getFullYear(), startDate.getMonth(), startDate.getDate());
  if (unit === "day") {
    d.setDate(d.getDate() + value);
    return d;
  }
  if (unit === "month") {
    const targetMonth = d.getMonth() + value;
    const origDay = d.getDate();
    d.setDate(1);
    d.setMonth(targetMonth);
    const maxDay = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
    d.setDate(Math.min(origDay, maxDay));
    return d;
  }
  if (unit === "year") {
    const targetYear = d.getFullYear() + value;
    const origDay = d.getDate();
    const origMonth = d.getMonth();
    d.setDate(1);
    d.setFullYear(targetYear, origMonth, 1);
    const maxDay = new Date(targetYear, origMonth + 1, 0).getDate();
    d.setDate(Math.min(origDay, maxDay));
    return d;
  }
  return d;
}

// 参考各地市场监管部门常见临近保质期分级标准
function getNearExpiryThresholdDays(totalDays) {
  if (totalDays >= 365) return 45;
  if (totalDays >= 180) return 20;
  if (totalDays >= 90) return 15;
  if (totalDays >= 30) return 10;
  if (totalDays >= 10) return 2;
  return 1;
}

function buildStorageAdvice(storageCondition) {
  const clean = String(storageCondition || "").trim();
  if (clean) {
    return {
      hasStorage: true,
      storageText: clean,
      note: `储存条件（包装提取）：${clean}；开封后请按标签说明尽快食用。`,
    };
  }
  return {
    hasStorage: false,
    storageText: "",
    note: "未提取到储存条件，请查看包装背面的贮存说明；开封后请按标签要求尽快食用。",
  };
}

// 模式 1（优先）：包装写了到期日
export function evaluateDirectExpiry({
  expiryInput,
  today = new Date(),
  storageCondition = "",
  calcReference = null,
} = {}) {
  const parsed = parseDirectExpiryInput(expiryInput);
  if (!parsed.date) {
    return {
      ok: false,
      status: parsed.conflict ? "conflict" : "invalid",
      conflict: Boolean(parsed.conflict),
      candidates: parsed.candidates || [],
      source: "direct",
      sourceBadge: "包装标注",
      rawInput: parsed.rawInput,
      error: parsed.reason || "请输入包装上标注的到期日，例如「保质期至：2026-12-20」或「2026-12-20」。",
    };
  }

  const expiry = parsed.date;
  const nowDay = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  const msPerDay = 86400000;
  const daysLeft = Math.round((expiry.getTime() - nowDay.getTime()) / msPerDay);
  const storage = buildStorageAdvice(storageCondition);

  let status = "ok";
  let badge = "在保质期内";
  let headline = `距离包装标注到期日还有 ${daysLeft} 天`;
  let boundaryNote = "";

  if (daysLeft < 0) {
    status = "danger";
    badge = "已过保质期";
    headline = `已超过包装标注到期日 ${Math.abs(daysLeft)} 天，请勿食用`;
  } else if (daysLeft === 0) {
    status = "warn";
    badge = "今日到期";
    headline = "今天是包装标注的到期日，请核实包装实物与贮存条件";
    boundaryNote = "已到保质期截止日当天，请核对包装原标注并按标签贮存要求处理。";
  } else if (daysLeft <= 15) {
    status = "warn";
    badge = "临近到期";
    headline = `距离包装标注到期日仅剩 ${daysLeft} 天`;
    if (daysLeft <= 2) {
      boundaryNote = "非常靠近到期边界，请核实包装原喷码数字是否清晰无误。";
    }
  }

  // 若同时有推算结果且相差超过 2 天，保留原文提示核对，同时坚持以包装标注优先
  let conflictNote = "";
  if (calcReference?.ok && calcReference.expiryDateText) {
    const calcDate = parseDateInput(calcReference.expiryDateText);
    if (calcDate) {
      const diffDays = Math.abs(Math.round((expiry.getTime() - calcDate.getTime()) / msPerDay));
      if (diffDays > 2) {
        conflictNote = `包装标注的到期日（${formatIsoDate(expiry)}）与按生产日期推算的结果（${calcReference.expiryDateText}）相差 ${diffDays} 天，这里按包装标注计算。`;
      }
    }
  }

  return {
    ok: true,
    source: "direct",
    sourceBadge: "包装标注",
    status,
    badge,
    headline,
    expiryDateText: formatIsoDate(expiry),
    daysLeft,
    rawInput: parsed.rawInput,
    matchedText: parsed.matchedText,
    storageText: storage.storageText,
    storageNote: storage.note,
    boundaryNote,
    conflictNote,
  };
}

// 模式 2（次选）：只有生产日期和保质期，进行推算
export function evaluateShelfLife({
  prodDate,
  durationValue,
  durationUnit = "day",
  today = new Date(),
  storageCondition = "",
} = {}) {
  const rawProd = String(prodDate || "").trim();
  const prodCandidates = findDateCandidates(rawProd);
  if (prodCandidates.length >= 2) {
    return {
      ok: false,
      source: "calc",
      sourceBadge: "推算",
      conflict: true,
      conflictField: "prod",
      candidates: prodCandidates.map((c) => ({ value: c.iso, label: c.iso })),
      rawInput: rawProd,
      error: `有 ${prodCandidates.length} 个不同的生产日期：${prodCandidates.map((c) => c.iso).join("、")}。点选正确的一个后再推算。`,
    };
  }
  const start = prodCandidates.length === 1 ? parseDateInput(prodCandidates[0].iso) : null;
  if (!start) {
    return {
      ok: false,
      source: "calc",
      sourceBadge: "推算",
      rawInput: rawProd,
      error: "生产日期格式无法识别，请输入如 2026-06-01 或 20260601。",
    };
  }
  // 保质期可以是纯数字（单位看下拉框），也可以带单位（如“9个月”）；有多个不同的值时列出候选。
  const durationText = String(durationValue ?? "").trim();
  const hasPlainNumber = /^\d+(?:\.\d+)?$/.test(durationText);
  let num = hasPlainNumber ? Number(durationText) : NaN;
  let unitInput = durationUnit;
  if (!hasPlainNumber) {
    const shelfCandidates = findShelfCandidates(durationText);
    if (shelfCandidates.length >= 2) {
      return {
        ok: false,
        source: "calc",
        sourceBadge: "推算",
        conflict: true,
        conflictField: "shelf",
        candidates: shelfCandidates.map((c) => ({ value: `${c.value}|${c.unit}`, label: c.matchedText })),
        rawInput: durationText,
        error: `有 ${shelfCandidates.length} 个不同的保质期：${shelfCandidates.map((c) => c.matchedText).join("、")}。点选正确的一个后再推算。`,
      };
    }
    if (shelfCandidates.length === 1) {
      num = shelfCandidates[0].value;
      unitInput = shelfCandidates[0].unit;
    }
  }
  if (!Number.isFinite(num) || num <= 0 || num > 3650) {
    return {
      ok: false,
      source: "calc",
      sourceBadge: "推算",
      rawInput: rawProd,
      error: "请输入有效的保质期数值（需大于 0）。",
    };
  }
  const unit = ["day", "month", "year"].includes(unitInput) ? unitInput : "day";
  const expiry = addShelfDuration(start, Math.round(num), unit);
  const inclusiveExpiry = new Date(expiry.getFullYear(), expiry.getMonth(), expiry.getDate() - 1);

  const nowDay = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  const msPerDay = 86400000;
  const totalDays = Math.max(1, Math.round((expiry.getTime() - start.getTime()) / msPerDay));
  const daysLeft = Math.round((expiry.getTime() - nowDay.getTime()) / msPerDay);
  const elapsedDays = Math.round((nowDay.getTime() - start.getTime()) / msPerDay);
  const nearThreshold = getNearExpiryThresholdDays(totalDays);
  const usedPercent = Math.max(0, Math.min(100, Math.round((elapsedDays / totalDays) * 100)));
  const storage = buildStorageAdvice(storageCondition);

  let status = "ok";
  let badge = "在保质期内";
  let headline = `按推算距离到期约还有 ${daysLeft} 天`;
  let boundaryNote = "";

  if (elapsedDays < 0) {
    status = "warn";
    badge = "生产日期晚于今天";
    headline = `填写的生产日期比今天晚 ${Math.abs(elapsedDays)} 天，请核对喷码`;
    boundaryNote = "请核对包装原喷码，确认未把到期日或批号误填成生产日期。";
  } else if (daysLeft < 0) {
    status = "danger";
    badge = "已过保质期";
    headline = `按推算已过期 ${Math.abs(daysLeft)} 天，请勿食用`;
  } else if (daysLeft === 0) {
    status = "warn";
    badge = "今日到期（推算边界）";
    headline = "今天处于推算到期日边界，请核实包装实物标注";
    boundaryNote = "从生产当日起算与从次日起算相差 1 天。";
  } else if (daysLeft <= nearThreshold) {
    status = "warn";
    badge = "临近保质期";
    headline = `按推算仅剩 ${daysLeft} 天到期（临期参考线：${nearThreshold} 天内）`;
    if (daysLeft <= 2) {
      boundaryNote = "临近起算边界：从生产当日起算与从次日起算相差 1 天。";
    }
  }

  const unitLabel = unit === "year" ? "年" : unit === "month" ? "个月" : "天";
  const calcBasisText = `按次日起算至对应日推算为 ${formatIsoDate(expiry)}；若按含生产当日计算则提前 1 天至 ${formatIsoDate(inclusiveExpiry)}。`;

  return {
    ok: true,
    source: "calc",
    sourceBadge: "推算",
    status,
    badge,
    headline,
    prodDateText: formatIsoDate(start),
    expiryDateText: formatIsoDate(expiry),
    inclusiveExpiryDateText: formatIsoDate(inclusiveExpiry),
    durationText: `${Math.round(num)} ${unitLabel}`,
    totalDays,
    daysLeft,
    nearThreshold,
    usedPercent,
    calcBasisText,
    calcBasisRefUrl: SHELF_LIFE_BASIS_REF_URL,
    storageText: storage.storageText,
    storageNote: storage.note,
    boundaryNote,
    rawInput: rawProd,
  };
}

// SC 编号本地解读（严格按 GB/T 17710 MOD 11,10 校验末位）
export function decodeScCode(rawCode) {
  const rawInput = String(rawCode || "").trim();
  const scCandidates = parseCandidateList(rawInput, parseScField, (code) => code);
  if (scCandidates.length >= 2) {
    return {
      ok: false,
      status: "conflict",
      conflict: true,
      candidates: scCandidates,
      error: `有 ${scCandidates.length} 个不同的 SC 编号：${scCandidates.join("、")}。点选正确的一个后再解读。`,
      rawInput,
    };
  }
  if (!rawInput) {
    return {
      ok: false,
      status: "format_error",
      error: "请输入包装上的 SC 食品生产许可证编号（如 SC10633010600126）。",
      rawInput,
    };
  }

  const digits = scCandidates[0]?.slice(2) ?? "";
  if (!/^\d{14}$/.test(digits)) {
    return {
      ok: false,
      status: "format_error",
      error: "格式错误：请对照包装核对，填写 SC 加 14 位数字。",
      rawInput,
    };
  }

  const first13 = digits.slice(0, 13);
  const actualCheckDigit = Number(digits.slice(13, 14));
  const expectedCheckDigit = computeMod1110CheckDigit(first13);

  if (actualCheckDigit !== expectedCheckDigit) {
    return {
      ok: false,
      status: "checksum_error",
      formatted: `SC${digits}`,
      actualCheckDigit: String(actualCheckDigit),
      expectedCheckDigit: String(expectedCheckDigit),
      error: `校验码不匹配：按国家市场监管总局数据规范（GB/T 17710 MOD 11,10）对前 13 位计算的校验位应为 ${expectedCheckDigit}，而当前末位是 ${actualCheckDigit}。号码可能录错或非有效编码，请对照包装重新核对。`,
      rawInput,
      ruleRefUrl: SC_RULE_REF_URL,
      officialQueryUrl: SC_OFFICIAL_QUERY_URL,
    };
  }

  const categoryCode = digits.slice(0, 3);
  const provinceCode = digits.slice(3, 5);
  const cityCode = digits.slice(5, 7);
  const countyCode = digits.slice(7, 9);
  const seqCode = digits.slice(9, 13);
  const checkDigit = digits.slice(13, 14);

  const categoryName = SC_CATEGORIES[categoryCode] || null;
  const provinceName = PROVINCE_CODES[provinceCode] || null;
  const cityKey = `${provinceCode}${cityCode}`;
  const cityName = COMMON_CITY_CODES[cityKey] || null;

  const warnings = [];
  if (!categoryName) {
    warnings.push(`前 3 位类别码 ${categoryCode} 未在常见 32 类食品生产许可目录中匹配，请核对数字。`);
  }
  if (!provinceName) {
    warnings.push(`第 4–5 位省级代码 ${provinceCode} 不是有效的省级行政区划代码，请核对数字。`);
  }

  const originText = provinceName
    ? cityName
      ? `${provinceName}${cityName}（县区代码 ${countyCode}）`
      : `${provinceName}（地市代码 ${cityCode} / 县区代码 ${countyCode}）`
    : `未识别省级代码（${provinceCode}${cityCode}${countyCode}）`;

  return {
    ok: true,
    status: warnings.length ? "valid_with_warning" : "valid",
    formatted: `SC${digits}`,
    categoryCode,
    categoryName: categoryName || `未知类别（${categoryCode}）`,
    provinceCode,
    provinceName: provinceName || "未知省份",
    cityCode,
    countyCode,
    originText,
    seqCode,
    checkDigit,
    hasWarning: warnings.length > 0,
    warnings,
    localScopeNotice:
      "仅在本地完成编号结构与校验码检查（GB/T 17710 MOD 11,10）。获证企业、生产地址与有效期到「官方查许可证」核对。",
    ruleRefUrl: SC_RULE_REF_URL,
    officialQueryUrl: SC_OFFICIAL_QUERY_URL,
  };
}

export function buildInspectionGuide({
  brandOrProduct = "",
  spec = "",
  producer = "",
  prodDate = "",
  batchNo = "",
  scCode = "",
} = {}) {
  const cleanName = String(brandOrProduct || "").trim();
  const cleanSpec = String(spec || "").trim();
  const cleanProducer = String(producer || "").trim();
  const cleanDate = String(prodDate || "").trim();
  const cleanBatch = String(batchNo || "").trim();
  const scDecoded = scCode && String(scCode).trim() ? decodeScCode(scCode) : null;

  const queries = [];
  if (cleanProducer && cleanName) {
    queries.push({ label: "生产企业 + 品名（推荐）", value: `${cleanProducer} ${cleanName}` });
  }
  if (cleanProducer) {
    queries.push({ label: "按生产企业查", value: cleanProducer });
  }
  if (cleanName) {
    queries.push({ label: "按品名 / 品牌查", value: cleanName });
  }
  if (scDecoded?.ok) {
    queries.push({ label: "按 SC 编号查", value: scDecoded.formatted });
  }

  const fields = [
    { key: "name", label: "品名", value: cleanName, missing: !cleanName },
    { key: "spec", label: "规格", value: cleanSpec, missing: !cleanSpec },
    { key: "prodDate", label: "生产日期", value: cleanDate, missing: !cleanDate },
    { key: "batchNo", label: "批号", value: cleanBatch, missing: !cleanBatch },
  ];

  const checklist = [
    "这里在本机整理核对字段、生成检索词；抽检结果到官方抽检页面查询。",
    "委托代工食品通常同时印有“委托方”与“受托生产企业”，查抽检与许可证均以实际生产企业（受托方）为准。",
    "在官方抽检结果页中，将通报的「品名、规格、生产日期、生产批号」与上方清单逐项比对，确认是否命中同一批次。",
  ];

  return {
    hasInput: queries.length > 0,
    producer: cleanProducer,
    queries,
    fields,
    scSummary: scDecoded?.ok
      ? `${scDecoded.formatted}（${scDecoded.categoryName}，${scDecoded.originText}）`
      : scDecoded?.status === "checksum_error"
        ? `${scDecoded.formatted}（校验码不匹配，请先核对编号）`
        : "",
    checklist,
    primaryOfficialUrl: SAMR_INSPECTION_URL,
    links: OFFICIAL_CHECK_LINKS,
  };
}

// 从当前标签/已核对 OCR 文本提取包装核验字段（不从普通批号猜日期）
export function extractPackMetaFromText(rawText) {
  const text = String(rawText || "");
  const scCandidates = findScCandidates(text);

  // 明确到期日（全局扫描，保留多个不同到期日冲突原文，绝不静默丢弃后者）
  const { unique: expiryUnique, allMatched: expiryAll } = extractAllExplicitExpiries(text);
  const expiryConflict = expiryUnique.length >= 2;
  const expiryRaw = expiryConflict
    ? expiryAll.map((x) => x.matchedText).join("；")
    : expiryUnique[0]?.matchedText || "";
  const expiryDate = expiryConflict ? "" : expiryUnique[0]?.iso || "";
  const expiryCandidates = expiryUnique.map((u) => ({ iso: u.iso, matchedText: u.matchedText }));

  // 生产日期：每处“生产日期”后的完整日期都保留（不从批号取，不截断超长数字）
  const prodCandidates = uniqueBy(
    [...text.matchAll(new RegExp(`生产日期[：:\\s]*(${DATE_TOKEN})(?![A-Za-z0-9日]|[-/.]\\d)`, "g"))]
      .map((m) => ({ date: parseDateInput(m[1]), matchedText: m[1].trim() }))
      .filter((c) => c.date)
      .map((c) => ({ iso: formatIsoDate(c.date), matchedText: c.matchedText })),
    (c) => c.iso,
  );
  const prodDate = prodCandidates.map((c) => c.matchedText).join("；");

  // 保质期：每处“保质期”后的时长都保留
  const shelfCandidates = uniqueBy(
    [...text.matchAll(new RegExp(`保质期[：:\\s]*${DURATION_TOKEN}`, "g"))].map((m) => ({
      value: Number(m[1]),
      unit: shelfUnit(m[2]),
      matchedText: `${m[1]}${m[2]}`,
    })),
    (c) => `${c.value}|${c.unit}`,
  );
  const durationValue =
    shelfCandidates.length === 1 ? String(shelfCandidates[0].value) : shelfCandidates.map((c) => c.matchedText).join("；");
  const durationUnit = shelfCandidates.length === 1 ? shelfCandidates[0].unit : "day";

  // 生产批号（独立于生产日期，支持 LOT-A260701 等）
  const batchMatch = text.match(/(?:生产批号|产品批号|批号|批次号)[：:\s]*([A-Za-z0-9._\-/]+)/i);
  const batchNo = batchMatch ? batchMatch[1].trim() : "";

  // 规格 / 净含量
  const specMatch = text.match(/(?:净含量|规格)[：:\s]*([^\n）)]+)/);
  const spec = specMatch ? specMatch[1].replace(/[。；;]+$/, "").trim() : "";

  // 品名
  const nameMatch = text.match(/(?:产品名称|商品名称|品名|食品名称)[：:\s]*([^\n（(]+)/);
  const brandOrProduct = nameMatch ? nameMatch[1].trim() : "";

  // 生产企业（优先受托生产企业 / 实际生产企业）
  const producerMatch =
    text.match(/(?:受托生产企业|受托生产商|实际生产企业|被委托方|受托方)[：:\s]*([^\n；;。]+)/) ||
    text.match(/(?:生产企业|生产商|生产者|制造商)[：:\s]*([^\n；;。]+)/);
  const producer = producerMatch ? producerMatch[1].trim() : "";

  // 储存条件
  const storageMatch = text.match(/(?:贮存条件|储存条件|贮藏条件|贮藏方法|保存条件|存放条件)[：:\s]*([^\n。；;]+)/);
  const storageCondition = storageMatch ? storageMatch[1].trim() : "";

  return {
    scCode: scCandidates.join("；"),
    scCandidates,
    scConflict: scCandidates.length >= 2,
    expiryDate,
    expiryRaw,
    expiryConflict,
    expiryCandidates,
    prodDate,
    prodCandidates,
    prodConflict: prodCandidates.length >= 2,
    durationValue,
    durationUnit,
    shelfCandidates,
    shelfConflict: shelfCandidates.length >= 2,
    batchNo,
    spec,
    brandOrProduct,
    producer,
    storageCondition,
  };
}
