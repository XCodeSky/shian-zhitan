import * as KB from "./data.js";
import { parseNutrientMeasurement, validateNutritionConsistency } from "./nutrition-math.js";

// 食品标签规则引擎：与 DOM、网络无关，只依赖 data.js 中的知识数据。
// 主入口 analyzeLabel()，另导出若干子步骤供测试与调试。

const { ADDITIVES, BATCHES } = KB;

// ---------------------------------------------------------------------------
// 输入上限。无论文字来自输入框、照片识别还是分享链接，单次解析都在可控范围内结束。
// ---------------------------------------------------------------------------
export const MAX_INPUT_CHARS = 10000;
const MAX_BRACKET_DEPTH = 12;
const MAX_TOKEN_DEPTH = 16;

// ---------------------------------------------------------------------------
// 共用词汇。下文所有涉及“同一生产线”“否定”“功能类别”的正则都由这里拼出，
// 新增一种写法只需改一处。
// ---------------------------------------------------------------------------
const FACILITY_WORDS =
  "同一生产线|共用生产线|生产设备|共用设备|同设备|同一设备|共用车间|同车间|同一车间|" +
  "(?:由|在|经|使用)[^。；;\\n]{0,28}?(?:设备|生产线|车间|工厂)[^。；;\\n]{0,12}?(?:生产|加工|制造|包装)";
// 以场所开头的句子：“此生产线也生产……”“生产车间还加工……”“本工厂同时生产……”。
const SHARED_SITE_LEAD =
  "(?:(?:本|此|该)(?:产品|品)?的?)?(?:生产线|生产车间|车间|工厂|厂房|厂区|设备)(?:上|内|中)?" +
  "(?:也|还|同时|亦|均|一并|同样)(?:会|可能)?(?:生产|加工|处理|使用|包装)";
// 另含常出现在句中的“同一工厂”“同厂”。
const SHARED_SITE = `${SHARED_SITE_LEAD}|同一(?:工厂|厂房|厂区)`;
const FACILITY = `${FACILITY_WORDS}|${SHARED_SITE}`;
const FACILITY_CUES = `(?:共线|同线|共用|${FACILITY})`;
const NEGATION = "不含(?:有)?|未含(?:有)?|未添加|不添加|零添加|无添加";

const FUNCTION_CLASS_ALT = KB.ADDITIVE_FUNCTION_CLASSES.join("|");
const COMPOUND_CLASS_ALT = [...new Set([...KB.COMPOUND_ADDITIVE_CLASSES, ...KB.ADDITIVE_FUNCTION_CLASSES])].join("|");

const ADDITIVE_PATTERN = new RegExp(
  `(复配(?:食品)?添加剂|复配[^\\s，、,;；（）()[\\]【】]{0,12}(?:${COMPOUND_CLASS_ALT})|${FUNCTION_CLASS_ALT}|INS\\s*\\d+[a-zA-Z]?|E\\d{3}[a-zA-Z]?)`,
  "i"
);
const FUNCTION_CLASS_ONLY_RE = new RegExp(`^(?:${COMPOUND_CLASS_ALT})$`);

function escapeRegExp(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

// 兼容旧接口：库外添加剂词表与八类致敏物质规则。
export const EXTRA_ADDITIVE_TERMS = KB.ADDITIVE_TERMS.map(({ term }) => term);

export const ALLERGEN_RULES = KB.ALLERGEN_CATEGORIES.map((entry) => ({
  category: entry.category,
  short: entry.short,
  keywords: entry.keywords,
  matchers: Object.fromEntries(
    Object.entries(entry.patterns ?? {}).map(([keyword, source]) => [keyword, new RegExp(source)])
  ),
  specialNoteTriggers: entry.notes ?? {},
}));

// ---------------------------------------------------------------------------
// 括号处理
// ---------------------------------------------------------------------------
const OPEN_BRACKETS = "（([【";
const CLOSE_BRACKETS = "）)]】";

function protectCompoundSeparators(text) {
  return String(text || "")
    .replace(
      /(单)\s*([，,、])\s*(双(?:甘油脂肪酸酯|硬脂酸甘油酯|脂肪酸甘油酯|甘油酯))/g,
      (_, a, sep, b) => {
        const mark = sep === "，" ? "" : sep === "," ? "" : "";
        return `${a}${mark}${b}`;
      }
    )
    .replace(/(\d{1,4}(?:\s*[，,]\s*\d{1,4}){1,8}-)/g, (m) =>
      m.replace(/\s*，\s*/g, "").replace(/\s*,\s*/g, "")
    )
    .replace(/(^|[（(、，,;；:：。\s\[【])([DL])\s*([，,、])\s*([DL]-)/gi, (_, pre, c1, sep, c2) => {
      const mark = sep === "，" ? "" : sep === "," ? "" : "";
      return `${pre}${c1}${mark}${c2}`;
    });
}

function restoreCompoundSeparators(text) {
  return String(text || "")
    .replace(//g, "，")
    .replace(//g, ",")
    .replace(//g, "、");
}

function bracketFamily(ch) {
  if (ch === "（" || ch === "(" || ch === "）" || ch === ")") return "PAREN";
  if (ch === "【" || ch === "[" || ch === "】" || ch === "]") return "BRACKET";
  return "";
}

// 对字符串（按 UTF-16 下标）或字符数组（按码点下标）计算括号配对与层级。
function bracketInfo(seq) {
  const n = seq.length;
  const isMatched = new Array(n).fill(false);
  const matchPair = new Int32Array(n).fill(-1);
  const depthAt = new Int32Array(n);
  const openStack = [];
  for (let i = 0; i < n; i += 1) {
    const ch = seq[i];
    if (OPEN_BRACKETS.includes(ch)) {
      openStack.push({ idx: i, family: bracketFamily(ch) });
    } else if (CLOSE_BRACKETS.includes(ch)) {
      const fam = bracketFamily(ch);
      for (let k = openStack.length - 1; k >= 0; k -= 1) {
        if (openStack[k].family === fam) {
          const openEntry = openStack[k];
          openStack.length = k;
          isMatched[openEntry.idx] = true;
          isMatched[i] = true;
          matchPair[openEntry.idx] = i;
          matchPair[i] = openEntry.idx;
          break;
        }
      }
    }
  }
  let depth = 0;
  let maxDepth = 0;
  for (let i = 0; i < n; i += 1) {
    const ch = seq[i];
    if (OPEN_BRACKETS.includes(ch) && isMatched[i]) {
      depthAt[i] = depth;
      depth += 1;
      maxDepth = Math.max(maxDepth, depth);
    } else if (CLOSE_BRACKETS.includes(ch) && isMatched[i]) {
      depth = Math.max(0, depth - 1);
      depthAt[i] = depth;
    } else {
      depthAt[i] = depth;
    }
  }
  return { isMatched, matchPair, depthAt, maxDepth };
}

function extractBracketStructure(token) {
  const s = String(token || "").trim();
  const chars = [...s];
  const { isMatched } = bracketInfo(chars);
  let outer = "";
  const groups = [];
  let depth = 0;
  let buf = "";
  for (let i = 0; i < chars.length; i += 1) {
    const ch = chars[i];
    if (OPEN_BRACKETS.includes(ch)) {
      if (isMatched[i]) {
        if (depth === 0) {
          buf = "";
        } else {
          buf += ch;
        }
        depth += 1;
      } else if (depth === 0) {
        // 仅在顶层且后续无匹配闭合括号时，将未闭合左括号视为尾部组起始（如 焦糖色(普通法、浓缩橙汁(0.5g/L）
        buf = "";
        depth = 1;
      } else {
        buf += ch;
      }
    } else if (CLOSE_BRACKETS.includes(ch)) {
      if (isMatched[i] && depth > 0) {
        depth -= 1;
        if (depth === 0) {
          groups.push(buf.trim());
          buf = "";
        } else {
          buf += ch;
        }
      }
      // depth === 0 时忽略多余的右括号，防止破坏外层名称匹配（如 焦糖色（普通法）））
    } else if (depth === 0) {
      outer += ch;
    } else {
      buf += ch;
    }
  }
  if (depth > 0 && buf.trim()) {
    groups.push(buf.trim());
  }
  return {
    outerName: outer.replace(/\s+/g, " ").trim(),
    groups: groups.filter(Boolean),
  };
}

export function splitTopLevel(text) {
  const protectedText = protectCompoundSeparators(text);
  const chars = [...protectedText];
  const { isMatched } = bracketInfo(chars);

  const parts = [];
  let buf = "";
  let depth = 0;
  for (let i = 0; i < chars.length; i += 1) {
    const ch = chars[i];
    if (OPEN_BRACKETS.includes(ch)) {
      if (isMatched[i]) depth += 1;
      buf += ch;
    } else if (CLOSE_BRACKETS.includes(ch)) {
      if (isMatched[i]) depth = Math.max(0, depth - 1);
      buf += ch;
    } else if (depth === 0 && "、，,；;。".includes(ch)) {
      const token = restoreCompoundSeparators(buf).trim();
      if (token) parts.push(token);
      buf = "";
    } else {
      buf += ch;
    }
  }
  const tail = restoreCompoundSeparators(buf).trim();
  if (tail) parts.push(tail);
  return parts;
}

// ---------------------------------------------------------------------------
// 分段：配料段、明确声明、可能含有声明
// ---------------------------------------------------------------------------
const PACK_LINE_START_RE =
  /^(?:面饼|主料|辅料|糕体|饼底|馅料|(?:[一-龥A-Za-z0-9]{0,12})包)(?:\s*[（(][^（）()\n]{1,15}[）)])?\s*[：:]|^食\s*品\s*添\s*加\s*剂\s*[（([【:：]/;

function joinIngredientLines(raw) {
  return String(raw || "")
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n")
    .split("\n")
    .map((ln) => ln.trim())
    .filter(Boolean)
    .reduce((acc, line) => {
      if (!acc) return line;
      if (PACK_LINE_START_RE.test(line) && !/[、，,;；。]$/.test(acc)) {
        return `${acc}；${line}`;
      }
      return `${acc}${line}`;
    }, "");
}

const NOTICE_ING_LINE_RE =
  /^(?:[【\[]?\s*(?:配\s*料\s*表|配\s*料|原\s*料)\s*[】\]]?(?:\s*[（(][^（）()\n]{1,30}[）)])?\s*[：:]?)/;

const NOTICE_CUE_RE = new RegExp(
  `(?:致敏|过敏|(?:本产品|本品)\\s*(?:可能|明确|还?含有|不含|未含|未添加|不添加|零添加|无添加|生产设备|与)|可能含有|可能带入|可能与|${FACILITY}|共线|同线)`
);
const NOTICE_TRAILING_CUE_RE = new RegExp(
  `(?:可能含有|可能带入|可能与|明确含有|还?含有|${NEGATION}|${FACILITY}|[：:、，,])$`
);
const NOTICE_TRAILING_TARGET_RE = /(?:^|[\s，,、：:])(?:本产品|本品|可能)?与[^。；;\n]*$/;
const NOTICE_HAS_FACILITY_RE = new RegExp(`(?:共线|同线|共用|生产线|车间|工厂|厂房|厂区|${FACILITY_WORDS})`);
const NOTICE_CONTINUATION_RE = new RegExp(
  `^(?:(?:也|还|均|同时)?(?:加工|使用|生产)|(?:${FACILITY_WORDS}|同一(?:工厂|厂房|厂区)|共线|同线|共用|可能(?:共线|同线)))`
);
const NOTICE_NEXT_SECTION_RE =
  /^(?:[【\[]?\s*(?:配\s*料\s*表|配\s*料|原\s*料)|营养成分|每\s*(?:100|份)|(?:能量|蛋白质|脂肪|碳水化合物)\s*[：:]?\s*(?:[<＜≤]\s*)?\d|(?:贮存条件|储存条件|保质期|生产日期|净含量|产品标准|执行标准|食品生产许可证|产地|生产商|委托商|食用方法)\s*[：:]|(?:致敏|过敏))/;

function joinWrappedNoticeLines(rawText) {
  const lines = String(rawText || "").replace(/\r\n/g, "\n").replace(/\r/g, "\n").split("\n");
  const merged = [];
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;
    if (merged.length > 0) {
      const prev = merged[merged.length - 1];
      const prevIsNotice = NOTICE_CUE_RE.test(prev) && (!NOTICE_ING_LINE_RE.test(prev) || /[。；;]/.test(prev));
      const prevIncomplete =
        !/[。；;]$/.test(prev) &&
        (NOTICE_TRAILING_CUE_RE.test(prev) ||
          (NOTICE_TRAILING_TARGET_RE.test(prev) &&
            !NOTICE_HAS_FACILITY_RE.test(prev) &&
            NOTICE_CONTINUATION_RE.test(line)));
      if (prevIsNotice && prevIncomplete && !NOTICE_NEXT_SECTION_RE.test(line)) {
        merged[merged.length - 1] = `${prev}${line}`;
        continue;
      }
    }
    merged.push(line);
  }
  return merged.join("\n");
}

const META_STOP_WORDS =
  "(?:贮存条件|储存条件|保质期|生产日期|净含量|产品标准|执行标准|食品生产许可证|产地|生产商|委托商|食用方法)";
const UNANCHORED_STOP =
  "(?:致敏原信息|致敏原提示|致敏物质提示|致敏物质|致敏原|致敏提示|" +
  "过敏原信息|过敏原提示|过敏原|过敏提示|温馨提示|" +
  `(?:本产品|本品)\\s*(?:可能含有|明确含有|还?含有|${NEGATION}|可能与|${FACILITY})|` +
  `可能含有|可能带入|${FACILITY_WORDS}|${SHARED_SITE_LEAD}|` +
  `(?:(?:可能|本产品|本品|此产品|该产品)与[^。；;\\n（）()[\\]【】]{0,40}?${FACILITY_CUES}|(?<=^|\\n|[。；;，,（(\\[【])与[^。；;，,\\n（）()[\\]【】]{0,40}?${FACILITY_CUES})|共线生产|共线加工|同线生产|同线加工|` +
  "营养成分表|营养成分(?=\\s*[：:（(\\[【\\n每]|\\s+(?:每|能量|项目)|$)|" +
  `${META_STOP_WORDS}(?=\\s*[：:]))`;
const SENTENCE_STOP =
  "(?:营养成分|" +
  `${META_STOP_WORDS}|` +
  `(?:${NEGATION})|` +
  "每\\s*(?:100|份)[^\\n（）()[\\]【】]{0,40}?(?:能量|蛋白质|脂肪|碳水化合物)|" +
  "(?:能量|蛋白质|脂肪|碳水化合物)\\s*[：:]?\\s*(?:[<＜≤]\\s*)?\\d+(?:\\.\\d+)?\\s*(?:千焦|kJ|KJ|千卡|kcal|克|g))";
const NUTR_BOUNDARY_STOP =
  "(?:^|\\n|[。；;，,])\\s*(?:每\\s*(?:100|份)[^\\n（）()[\\]【】]{0,40}?(?:能量|蛋白质|脂肪|碳水化合物)|(?:能量|蛋白质|脂肪|碳水化合物)\\s*[：:]?\\s*(?:[<＜≤]\\s*)?\\d+(?:\\.\\d+)?\\s*(?:千焦|kJ|KJ|千卡|kcal|克|g))";
const STOP_BOUNDARY_RE = new RegExp(
  `(?:(?:\\n|[。；;，,])?\\s*[（(\\[【]\\s*(?:提示\\s*[：:]\\s*)?${UNANCHORED_STOP}|(?:\\n|[。；;，,])?\\s*${UNANCHORED_STOP}|(?:\\n|[。；;])\\s*[（(\\[【]?\\s*${SENTENCE_STOP}|${NUTR_BOUNDARY_STOP})`,
  "g"
);

const ING_PREFIX =
  "(?:[\\[【]\\s*(?:配\\s*料\\s*表|配\\s*料|原\\s*料)\\s*[\\]】](?:\\s*[（(][^（）()\\n]{1,30}[）)])?\\s*[：:]?|(?:配\\s*料\\s*表|配\\s*料|原\\s*料)(?:\\s*[（(][^（）()\\n]{1,30}[）)])?\\s*[：:])";
const ING_PREFIX_RE = new RegExp(ING_PREFIX);
const ING_PREFIX_AT_START_RE = new RegExp(`^${ING_PREFIX}\\s*`);

const MAY_RE = new RegExp(`(可能含有|可能与|${FACILITY}|同线|共线|共用|可能带入)`);
const NEG_RE = new RegExp(`(?:${NEGATION})`);
const EXP_RE = /(?:(?:本产品|本品)\s*还?含有|明确含有|但含有|却含有|不过含有|(?<!可能|可能还|未|不|无)含有)/;
const STRONG_EXP_RE = /(?:(?:本产品|本品)\s*还?含有|明确含有|但含有|却含有|不过含有)/;
// “无××”“零××”式否定的词表：全部致敏关键词，加上常见的类别说法。
const NEG_ALLERGEN_TERMS = [
  ...new Set([
    "麸质", "麦麸", "面筋", "乳糖", "牛奶", "牛乳", "乳制品", "奶制品", "鸡蛋", "蛋类", "蛋制品",
    "花生", "大豆", "黄豆", "坚果", "果仁", "核桃", "杏仁", "虾", "蟹", "鱼类", "甲壳",
    ...ALLERGEN_RULES.flatMap((rule) => rule.keywords),
  ]),
].sort((a, b) => b.length - a.length);
const BARE_NEG_ALLERGEN_RE = new RegExp(
  `^(?:无|零)\\s*(?:${NEG_ALLERGEN_TERMS.map(escapeRegExp).join("|")})(?:及其制品)?$`
);
// 不带标题、独立成句的明确声明，如“含有牛奶。”“本品含大豆。”
const STANDALONE_EXPLICIT_RE = /^(?:(?:本产品|本品)\s*)?(?:还|也|另|明确)?含有|^(?:本产品|本品)\s*含(?!量)/;
const NOTICE_HEADER_RE =
  /^(?:致敏物质提示|致敏原信息|致敏原提示|致敏提示|致敏原|过敏原提示|过敏原信息|过敏原|过敏提示|温馨提示)\s*[：:]\s*/;

const NOTICE_CHUNK_SPLIT_RE = new RegExp(
  "[\\n。；;]" +
    `|(?=(?:致敏物质|致敏原|致敏提示|过敏原|过敏提示|(?:本品|本产品)\\s*(?:可能含有|可能带入|可能与|明确含有|还?含有|${FACILITY})|可能含有|可能带入|可能与|明确含有|${SHARED_SITE_LEAD}))` +
    `|(?=[（(\\[【]\\s*(?:提示\\s*[：:]\\s*)?(?:可能含有|可能带入|可能与|${FACILITY}|共线|同线|(?:本品|本产品)\\s*(?:可能|明确|还?含有|不含|未含|未添加|不添加|零添加|无添加|${FACILITY}|与)|与[^（）()[\\]【】\\n]{0,40}?${FACILITY_CUES}))` +
    "|(?<=[）)\\]】])(?=\\s*[、，,])" +
    `|(?<=[，,])\\s*(?=(?:且|并|另)?\\s*(?:${FACILITY}|(?:本品|本产品)?\\s*与[^，,。；;\\n（）()[\\]【】]{0,40}?${FACILITY_CUES}|共线生产|共线加工|同线生产|同线加工|同线|共线))`
);

const CLAUSE_SPLIT_RE = new RegExp(
  `(?=(?:且|并|另|但|不过|却)?\\s*(?:本产品|本品)\\s*(?:可能含有|可能带入|可能与|明确含有|还?含有|${NEGATION}|${FACILITY}|与[^，,。；;\\n（）()[\\]【】]{0,40}?${FACILITY_CUES})|(?:但|不过|却)\\s*(?:可能|明确)?含有|但可能|明确含有|可能含有|可能带入|可能与|${NEGATION})` +
    `|(?<=[（(\\[【，,、\\s])\\s*(?=(?:且|并|另|但|不过|却)?\\s*(?:${FACILITY}|共线生产|共线加工|同线生产|同线加工|同线|共线))` +
    `|(?<=[（(\\[【，,、])\\s*(?=(?:且|并|另)?\\s*与[^。；;\\n（）()[\\]【】]{0,40}?${FACILITY_CUES})` +
    `|(?=[（(\\[【]\\s*(?:提示\\s*[：:]\\s*)?(?:可能|与[^。；;\\n（）()[\\]【】]{0,40}?${FACILITY_CUES}|(?:本产品|本品)?\\s*(?:${FACILITY}|共用|同线|共线)))` +
    "|(?<=[，,、\\s])\\s*(?=(?:且|并|另)?\\s*(?:明确)?(?<!可能|可能还|未|不|无)含有)"
);

function trimClause(text) {
  return text.replace(/^[\s，,、：:但且并另]+|[\s，,、：:]+$/g, "").trim();
}

function sliceBeforeStop(slice) {
  const { depthAt, matchPair } = bracketInfo(slice);
  STOP_BOUNDARY_RE.lastIndex = 0;
  let m;
  while ((m = STOP_BOUNDARY_RE.exec(slice)) !== null) {
    if (m[0].length === 0) {
      STOP_BOUNDARY_RE.lastIndex += 1;
      continue;
    }
    const leadLen = m[0].match(/^(?:\n|[。；;，,])?\s*/)?.[0].length || 0;
    const firstNonSep = m.index + leadLen;
    if (firstNonSep < slice.length && depthAt[firstNonSep] > 0) {
      continue;
    }
    if (firstNonSep < slice.length && OPEN_BRACKETS.includes(slice[firstNonSep])) {
      const closeIdx = matchPair[firstNonSep];
      if (closeIdx !== -1) {
        const afterClose = slice.slice(closeIdx + 1).trimStart();
        if (/^[、，,：:]/.test(afterClose)) {
          STOP_BOUNDARY_RE.lastIndex = Math.max(STOP_BOUNDARY_RE.lastIndex, closeIdx + 1);
          continue;
        }
      }
    }
    return slice.slice(0, m.index);
  }
  return slice;
}

function parseSectionsInternal(rawText) {
  const text = String(rawText || "").replace(/\r\n/g, "\n").replace(/\r/g, "\n").trim();

  let ingText = "";
  const mPrefix = text.match(ING_PREFIX_RE);
  if (mPrefix) {
    const afterPrefix = text.slice(mPrefix.index + mPrefix[0].length).replace(/^\s+/, "");
    if (afterPrefix) {
      ingText = joinIngredientLines(sliceBeforeStop(afterPrefix))
        .replace(/[。；;，,、\s（([【]+$/, "")
        .trim();
    }
  } else {
    const firstChunk = sliceBeforeStop(text).trim();
    if (/[、，,]/.test(firstChunk) && !/(能量|蛋白质|脂肪|碳水化合物)/.test(firstChunk)) {
      ingText = joinIngredientLines(firstChunk.replace(ING_PREFIX_AT_START_RE, ""))
        .replace(/[。；;，,、\s（([【]+$/, "")
        .trim();
    }
  }

  const explicitNoticeLines = [];
  const mayContainLines = [];
  const noticeRawLines = [];

  const normalizedNoticeText = joinWrappedNoticeLines(text);
  const rawChunks = normalizedNoticeText.split(NOTICE_CHUNK_SPLIT_RE);

  for (const chunk of rawChunks) {
    const s = (chunk || "").trim();
    if (!s) continue;

    const isIngLine = NOTICE_ING_LINE_RE.test(s);
    const hasNoticeCue =
      /(致敏|过敏|(?:本产品|本品)\s*还?含有)/.test(s) ||
      MAY_RE.test(s) ||
      (!isIngLine && (NEG_RE.test(s) || STANDALONE_EXPLICIT_RE.test(s)));
    if (!hasNoticeCue) continue;
    if (isIngLine && !/(致敏|过敏|(?:本产品|本品)\s*还?含有)/.test(s) && !MAY_RE.test(s)) continue;

    noticeRawLines.push(s);
    const body = s.replace(NOTICE_HEADER_RE, "").trim();
    if (!body) continue;

    const clauses = body.split(CLAUSE_SPLIT_RE).map((c) => (c || "").trim()).filter(Boolean);
    let mode = "explicit";
    if (!EXP_RE.test(body) && MAY_RE.test(body)) mode = "possible";
    else if (!EXP_RE.test(body) && NEG_RE.test(body)) mode = "negative";

    for (const rawClause of clauses) {
      const cl = trimClause(rawClause);
      if (!cl) continue;

      if (MAY_RE.test(cl) && !STRONG_EXP_RE.test(cl)) {
        mode = "possible";
        // 逐项保存，丢掉同一句里的否定项（如“可能含有花生、无牛奶”中的“无牛奶”）。
        for (const part of cl.split(/[，,、]/)) {
          const sub = trimClause(part);
          if (!sub || BARE_NEG_ALLERGEN_RE.test(sub) || (NEG_RE.test(sub) && !MAY_RE.test(sub))) continue;
          mayContainLines.push(sub);
        }
      } else if (NEG_RE.test(cl) && !EXP_RE.test(cl)) {
        mode = "negative";
      } else if (EXP_RE.test(cl)) {
        mode = "explicit";
        for (const p of cl.split(/[，,、]/)) {
          const sub = trimClause(p);
          if (!sub || NEG_RE.test(sub) || BARE_NEG_ALLERGEN_RE.test(sub)) continue;
          explicitNoticeLines.push(sub);
        }
      } else {
        for (const p of cl.split(/[，,、]/)) {
          const sub = trimClause(p);
          if (!sub) continue;
          if (BARE_NEG_ALLERGEN_RE.test(sub)) {
            mode = "negative";
          } else if (mode === "possible") {
            mayContainLines.push(sub);
          } else if (mode === "explicit") {
            explicitNoticeLines.push(sub);
          }
        }
      }
    }
  }

  return {
    ingredient_raw: ingText,
    explicit_notice: explicitNoticeLines.join("；"),
    may_contain_notice: mayContainLines.join("；"),
    notice_raw_lines: noticeRawLines,
    normalized_notice_text: normalizedNoticeText,
  };
}

export function extractSections(rawText) {
  const { ingredient_raw, explicit_notice, may_contain_notice } = parseSectionsInternal(rawText);
  return {
    ingredient_raw,
    explicit_notice,
    may_contain_notice,
  };
}

// ---------------------------------------------------------------------------
// 添加剂匹配
// ---------------------------------------------------------------------------
function normalizeLedgerKey(s) {
  return String(s || "")
    .trim()
    .replace(/\s+/g, "")
    .replace(/^(?:L-|l-)+/, "");
}

function ledgerCandidates(row) {
  const names = [row["名称"] || ""];
  for (const alias of String(row["别名"] || "").split(/[、，,/；;]/)) {
    if (alias.trim()) names.push(alias.trim());
  }
  return names.filter(Boolean);
}

const PROCESS_RULES = KB.PROCESS_SPECIFIC_ADDITIVES.map((rule) => ({
  ...rule,
  row: ADDITIVES.find((row) => row["名称"] === rule.ledgerName) ?? null,
  confirmRe: new RegExp(rule.confirmPattern, "i"),
  otherRe: new RegExp(rule.otherProcessPattern, "i"),
}));
const PROCESS_LEDGER_NAMES = new Set(PROCESS_RULES.map((rule) => rule.ledgerName));

// 名称与别名索引（键为规范化后的小写形式，先出现的条目优先）。
const LEDGER_INDEX = new Map();
for (const row of ADDITIVES) {
  if (PROCESS_LEDGER_NAMES.has(row["名称"])) continue;
  for (const candidate of ledgerCandidates(row)) {
    const key = normalizeLedgerKey(candidate).toLowerCase();
    if (key && !LEDGER_INDEX.has(key)) LEDGER_INDEX.set(key, row);
  }
}

export function matchLedgerAdditive(token) {
  const clean = String(token || "").trim();
  if (!clean) return { row: null, note: "", processUncertain: false };

  const { outerName, groups } = extractBracketStructure(clean);
  const normOuter = normalizeLedgerKey(outerName);

  for (const rule of PROCESS_RULES) {
    if (!rule.row || !rule.labelNames.includes(normOuter)) continue;
    if (groups.length > 0 && groups.every((g) => rule.confirmRe.test(g.trim()))) {
      return { row: rule.row, note: "", processUncertain: false };
    }
    if (groups.length > 0 && rule.otherRe.test(groups.join(" "))) {
      return { row: null, note: "", processUncertain: false };
    }
    return { row: rule.row, note: rule.uncertainNote.replace("{label}", clean), processUncertain: true };
  }

  const row = LEDGER_INDEX.get(normOuter.toLowerCase());
  return { row: row ?? null, note: "", processUncertain: false };
}

function compileAdditiveTerm({ term, match, pattern, exclude }) {
  const lower = term.replace(/\s+/g, "").toLowerCase();
  switch (match) {
    case "suffix":
      return ({ raw }) => raw.endsWith(term);
    case "prefix":
      return ({ raw }) => raw.startsWith(term);
    case "exact":
      return ({ raw, norm }) => raw === term || norm === term;
    case "exactOrSuffix":
      return ({ raw }) => raw === term || raw.endsWith(term);
    case "contains": {
      const excludeRe = exclude ? new RegExp(exclude) : null;
      return ({ raw, norm }) => norm === term || (raw.includes(term) && !(excludeRe && excludeRe.test(raw)));
    }
    case "pattern": {
      const re = new RegExp(pattern, "i");
      return ({ raw }) => re.test(raw);
    }
    default:
      return ({ rawLower, normLower }) =>
        rawLower === lower || normLower === lower || (lower.length >= 3 && rawLower.includes(lower));
  }
}

const ADDITIVE_TERM_MATCHERS = KB.ADDITIVE_TERMS.map(compileAdditiveTerm);

export function isExtraAdditive(token) {
  const clean = String(token || "").trim();
  if (!clean) return false;
  const { outerName } = extractBracketStructure(clean);
  const raw = outerName.replace(/\s+/g, "");
  const norm = raw.replace(/^(?:(?:[DLdl](?:\s*[，,、]?\s*[DLdl])?)-)+/, "");
  const subject = { raw, norm, rawLower: raw.toLowerCase(), normLower: norm.toLowerCase() };
  if (ADDITIVE_TERM_MATCHERS.some((matches) => matches(subject))) return true;
  return ADDITIVE_PATTERN.test(raw) || ADDITIVE_PATTERN.test(clean.replace(/\s+/g, ""));
}

// ---------------------------------------------------------------------------
// 清理：营养段、否定声明、预防性声明
// ---------------------------------------------------------------------------
function stripNutritionSection(text) {
  let out = String(text || "");
  const mHead = out.match(/(?:营养成分表|营养成分(?=\s*[：:（(\[\n每]|\s+(?:每|能量|项目)|$))/);
  if (mHead) out = out.slice(0, mHead.index);
  const mUnheaded = out.match(
    /(?:^|[。；;，,\n])\s*每\s*(?:100|份)[^\n]*?(?:能量|蛋白质|脂肪|碳水化合物)[\s\S]*$/
  );
  if (mUnheaded) out = out.slice(0, mUnheaded.index);
  const mDirectNutr = out.match(
    /(?:^|[。；;，,\n])\s*(?:能量|蛋白质|脂肪|碳水化合物)\s*[：:]?\s*(?:[<＜≤]\s*)?\d+(?:\.\d+)?\s*(?:千焦|kJ|KJ|千卡|kcal|克|g)[\s\S]*$/i
  );
  if (mDirectNutr) out = out.slice(0, mDirectNutr.index);
  return out;
}

const PACK_PREFIX_RE =
  /^(?:面饼|主料|辅料|糕体|饼底|馅料|(?:[一-龥A-Za-z0-9]{0,12})包)(?:\s*[（(][^（）()\n]{1,15}[）)])?\s*[：:]\s*(.+)$/;
function stripPackPrefix(token) {
  const t = String(token || "").trim();
  if (/^(?:食\s*品\s*)?添\s*加\s*剂/.test(t)) return t;
  const m = t.match(PACK_PREFIX_RE);
  return m ? m[1].trim() : t;
}

const NEG_ALLERGEN_EXTRA_TERMS = [
  "麦麸", "奶制品", "蛋制品", "全蛋", "蛋清", "蛋黄", "致敏", "过敏", "豆制品", "含麸质谷物",
];
const NEG_ALLERGEN_ITEM_RE = new RegExp(
  `(?:${[...new Set([...ALLERGEN_RULES.flatMap((r) => r.keywords), ...NEG_ALLERGEN_EXTRA_TERMS])]
    .sort((a, b) => b.length - a.length)
    .map(escapeRegExp)
    .join("|")})`
);

const PREVENTIVE_PAREN_RE = new RegExp(
  `[（(\\[【][^（）()[\\]【】\\n]{0,80}?(?:可能含有|可能带入|可能与|同线|共线|${FACILITY})[^（）()[\\]【】\\n]{0,80}[）)\\]】]`,
  "g"
);
const PREVENTIVE_GROUP_RE = new RegExp(`(?:可能含有|可能带入|可能与|同线|共线|${FACILITY})`);

function stripPreventiveParentheticals(text) {
  return String(text || "").replace(PREVENTIVE_PAREN_RE, "");
}

function stripMatchedBracketNegatives(text) {
  const str = String(text || "");
  const { isMatched, matchPair, depthAt } = bracketInfo(str);
  let res = "";
  for (let i = 0; i < str.length; i += 1) {
    if (depthAt[i] === 0 && OPEN_BRACKETS.includes(str[i]) && isMatched[i]) {
      const closeIdx = matchPair[i];
      const cleanedInner = stripInnerNegativeAdditiveClauses(str.slice(i + 1, closeIdx));
      if (cleanedInner) {
        res += `${str[i]}${cleanedInner}${str[closeIdx]}`;
      }
      i = closeIdx;
    } else {
      res += str[i];
    }
  }
  return res;
}

const INNER_NEG_CLAUSE_RE = new RegExp(
  `(?:(?:本产品|本品)\\s*)?(?:${NEGATION})(?:\\s*[：:]\\s*|\\s+)?(?:(?!(?:但|不过|却|而|明确含有|(?:本产品|本品)\\s*还?含有|(?:且|并|另)\\s*(?:还)?(?<!可能|可能还|未|不|无)含有))[^;；。\\n])*`,
  "g"
);

function stripInnerNegativeAdditiveClauses(inner) {
  let s = stripMatchedBracketNegatives(String(inner || ""));
  s = s.replace(INNER_NEG_CLAUSE_RE, "");
  return s.replace(/^[\s，,、：:；;]+|[\s，,、：:；;]+$/g, "").trim();
}

const LEDGER_NAME_ALT = [
  ...new Set(ADDITIVES.filter((row) => !PROCESS_LEDGER_NAMES.has(row["名称"])).flatMap(ledgerCandidates)),
]
  .sort((a, b) => b.length - a.length)
  .map(escapeRegExp)
  .join("|");
const DIRECT_NEG_ADDITIVE_RE = new RegExp(
  `(?:${NEGATION})(?:(?:[Ll]-)?(?:${LEDGER_NAME_ALT}))(?:\\s*[、，,]\\s*(?:[Ll]-)?(?:${LEDGER_NAME_ALT}))*`,
  "gi"
);
const OUTER_NEG_CLAUSE_RE = new RegExp(
  `(?:(?:本产品|本品)\\s*)?(?:${NEGATION})(?:\\s*[：:]\\s*|\\s+)[^，,;；。\\n（）()[\\]【】]*`,
  "g"
);

function stripNegativeAdditiveClauses(text, isInnerGroup = false) {
  if (isInnerGroup) {
    return stripInnerNegativeAdditiveClauses(text);
  }
  let out = stripMatchedBracketNegatives(text);
  out = out.replace(OUTER_NEG_CLAUSE_RE, "");
  return out.replace(DIRECT_NEG_ADDITIVE_RE, "");
}

const NEG_IN_BRACKET_RE = new RegExp(
  `(?<=[（(\\[【]\\s*)(?:(?:本产品|本品)\\s*)?(?:${NEGATION})(?:(?!(?:但|不过|却|而|明确含有|(?:本产品|本品)\\s*还?含有|(?:且|并|另)?\\s*(?:还)?(?<!可能|可能还|未|不|无)含有))[^）)\\]】])*`,
  "g"
);
const NEG_IN_INGREDIENTS_RE = new RegExp(
  `(?:${NEGATION})([^、，,；;。.\\n（）()[\\]【】]*(?:[、，,](?![^、，,；;。.\\n]*(?:但|含有|${NEGATION}))[^、，,；;。.\\n（）()[\\]【】]*)*)`,
  "g"
);
const NEG_IN_PROSE_RE = new RegExp(
  `(?:${NEGATION})(?:(?!(?:但|不过|却|而|(?:本产品|本品)\\s*还?含有|明确含有|(?:且|并|另)?\\s*(?:还)?(?<!可能|可能还|未|不|无)含有|可能含有|${FACILITY}|同线|共线|共用|可能带入|可能与))[^。；;\\n（）()[\\]【】])*`,
  "g"
);
// “无麸质燕麦”保留原文，以便按燕麦提示并附说明。
const BARE_NEG_ALLERGEN_INLINE_RE = new RegExp(
  `(?:^|(?<=[\\s，,、：:；;（([【]))(?:无|零)\\s*(?:麸质(?!\\s*燕麦)|${NEG_ALLERGEN_TERMS.filter((term) => term !== "麸质")
    .map(escapeRegExp)
    .join("|")})(?:及其制品)?`,
  "g"
);

function stripNegativeAllergens(text, isIngredientList = false) {
  let out = String(text || "");
  out = out.replace(NEG_IN_BRACKET_RE, "");
  if (isIngredientList) {
    out = out.replace(NEG_IN_INGREDIENTS_RE, (full, body) => {
      const parts = body.split(/[、，,]/);
      const deMatch = parts[0].match(/^(.+?)的(.+)$/);
      if (deMatch) {
        const restAfterFirst = full.slice(full.length - body.length + parts[0].length);
        return `${deMatch[2]}${restAfterFirst}`;
      }
      if (parts.length <= 1) return "";
      if (!NEG_ALLERGEN_ITEM_RE.test(parts[0])) {
        const remainder = full.slice(full.length - body.length + parts[0].length);
        return stripNegativeAllergens(remainder, true);
      }
      let consumed = full.length - body.length + parts[0].length;
      for (let i = 1; i < parts.length; i += 1) {
        const partDeMatch = parts[i].match(/^(.+?)的(.+)$/);
        if (partDeMatch) {
          consumed += 1 + parts[i].length - partDeMatch[2].length;
          break;
        }
        if (NEG_ALLERGEN_ITEM_RE.test(parts[i]) && !/(?:但|含有)/.test(parts[i])) {
          consumed += 1 + parts[i].length;
        } else {
          break;
        }
      }
      return stripNegativeAllergens(full.slice(consumed), true);
    });
  } else {
    out = out.replace(NEG_IN_PROSE_RE, "");
  }
  return out.replace(BARE_NEG_ALLERGEN_INLINE_RE, "");
}

function matchAllergenKeyword(text, rule, kw) {
  if (rule.matchers && rule.matchers[kw]) {
    return rule.matchers[kw].test(text);
  }
  return text.includes(kw);
}

// 只保留最具体的触发词，例如命中“全蛋粉”时不再重复列出“全蛋”“蛋粉”。
function mostSpecificTriggers(triggers) {
  const unique = [...new Set(triggers)];
  return unique.filter((kw) => !unique.some((other) => other !== kw && other.includes(kw)));
}

// ---------------------------------------------------------------------------
// 营养成分表
// ---------------------------------------------------------------------------
const NUTRITION_HEADER_RE = /营养成分表|营养成分(?=\s*[：:（(\[\n每]|\s+(?:每|能量|项目)|$)/g;
const NUTRITION_FALLBACK_START_RES = [
  /(?:^|\n)\s*项目(?:\s+(?:每|NRV|含量|能量|蛋白质)|[（(]\s*每)/i,
  /(?:^|[\n。；;，,])\s*(?:每\s*(?:100|份)[^\n]{0,40}?(?:能量|蛋白质|脂肪|碳水化合物)|能量\s*[：:]?\s*(?:[<＜≤]\s*)?\d)/i,
];
// 营养表之后出现的配料、致敏提示或包装信息不再计入营养数据。
const NUTRITION_END_RE =
  /(?:\n|[。；;])\s*(?:致敏|过敏|温馨提示)|(?:\n|[。；;，,])\s*(?:[【\[]?\s*(?:配\s*料\s*表|配\s*料|原\s*料)\s*[】\]]?\s*[：:]|(?:贮存条件|储存条件|保质期|生产日期|净含量|产品标准|执行标准|食品生产许可证|产地|生产商|委托商|食用方法|使用方法|冲调方法|注意事项)\s*[：:])/;
const HEADER_BENCH_RE = /^(?:营养成分表|营养成分)\s*[（(]((?:[^（）()]|[（(][^（）()]*[）)])+)[）)]/;
const BENCH_RE =
  /(每\s*(?:份(?:\s*\d+(?:\.\d+)?\s*(?:克|g|毫升|ml|mL))?|\d+(?:\.\d+)?\s*(?:克|g|毫升|ml|mL|千克|kg|升|L))(?:\s*[（(](?:[^（）()]|[（(][^（）()]*[）)])+[）)])?(?:\s*[，,]\s*(?:\d+\s*[包袋瓶盒片粒听罐]|按[^。\n；;：:]+))?)/i;
const UNKNOWN_BENCHMARK = "未识别到计量基准，请以包装表头为准";

const NUTRIENT_NAMES = [
  "能量", "蛋白质", "脂肪",
  "饱和脂肪酸", "饱和脂肪(酸)", "饱和脂肪（酸）", "饱和脂肪",
  "反式脂肪酸", "反式脂肪(酸)", "反式脂肪（酸）", "反式脂肪",
  "单不饱和脂肪酸", "单不饱和脂肪", "多不饱和脂肪酸", "多不饱和脂肪",
  "胆固醇", "碳水化合物", "添加糖", "糖", "膳食纤维", "钠", "盐",
  "维生素A", "维生素B1", "维生素B2", "维生素B6", "维生素B12", "维生素C", "维生素D", "维生素E",
  "钙", "铁", "锌", "钾", "镁", "烟酸", "叶酸",
];
const NUTRIENT_NAME_ALT = [...NUTRIENT_NAMES]
  .sort((a, b) => b.length - a.length)
  .map(escapeRegExp)
  .join("|");
// 长单位排在短单位前，并要求单位后不再紧跟字母，避免把 μgRE 截成 μg。
const NUTRIENT_UNIT =
  "(?:千焦|kJ|KJ|千卡|大卡|kcal|毫克|mgα-TE|mg|微克|μgRAE|μgRE|μg|ugRAE|ugRE|ug|克|g)(?![A-Za-z])" +
  "(?:\\s*[（(]\\s*(?:kJ|KJ|kcal|千焦|千卡|大卡|g|克|mg|毫克|μgRE|μg|ugRE|ug)\\s*[）)])?";
const NUTRIENT_VALUE =
  `((?:<=|[<＜≤]\\s*)?\\d+(?:\\.\\d+)?\\s*${NUTRIENT_UNIT}` +
  "(?:\\s*[/／]\\s*(?:<=|[<＜≤]\\s*)?\\d+(?:\\.\\d+)?\\s*(?:千焦|kJ|KJ|千卡|大卡|kcal)(?:\\s*[（(]\\s*(?:kJ|KJ|kcal|千焦|千卡|大卡)\\s*[）)])?" +
  "|\\s*[（(]\\s*(?:<=|[<＜≤]\\s*)?\\d+(?:\\.\\d+)?\\s*(?:千焦|kJ|KJ|千卡|大卡|kcal)\\s*[）)])?)";
const NUTRIENT_ROW_RE = new RegExp(
  "(?:^|(?<=[\\s\\n，,、；;：:（(【\\[|—\\-–·•]|其中|\\d\\s*(?:mL|ml|L|g|克)|每\\s*份))" +
    `(?:(?:[—\\-–·•]|其中)\\s*[：:]?\\s*)?(${NUTRIENT_NAME_ALT})\\s*[：:]?\\s*` +
    `${NUTRIENT_VALUE}\\s*` +
    "(?:(?:[（(]?\\s*|[，,]\\s*)(?:NRV\\s*%?\\s*[：:]?\\s*)?((?:[<＜≤]\\s*)?\\d+(?:\\.\\d+)?\\s*%)\\s*[）)]?)?",
  "gi"
);

function normalizeBasisUnit(unit) {
  if (/^(?:克|g)$/i.test(unit)) return "g";
  if (/^(?:毫升|ml)$/i.test(unit)) return "mL";
  if (/^(?:千克|kg)$/i.test(unit)) return "kg";
  if (/^(?:升|l)$/i.test(unit)) return "L";
  return unit;
}

function parseBasis(benchmark) {
  const s = String(benchmark || "").replace(/\s+/g, "");
  let m = s.match(/^每(100)(克|g|毫升|ml)(?![a-z])/i);
  if (m) return { kind: "per100", amount: 100, unit: normalizeBasisUnit(m[2]) };
  m = s.match(/^每份(?:[（(]?(\d+(?:\.\d+)?)(克|g|毫升|ml)[）)]?)?/i);
  if (m) {
    return m[1]
      ? { kind: "serving", amount: Number(m[1]), unit: normalizeBasisUnit(m[2]) }
      : { kind: "serving", amount: null, unit: null };
  }
  m = s.match(/^每(\d+(?:\.\d+)?)(千克|kg|克|g|毫升|ml|升|l)/i);
  if (m) return { kind: "per", amount: Number(m[1]), unit: normalizeBasisUnit(m[2]) };
  return { kind: "unknown", amount: null, unit: null };
}

function structureNutrientRow(item, value, nrv) {
  const meas = parseNutrientMeasurement(item, value);
  const nrvNumber = nrv.match(/(\d+(?:\.\d+)?)%/);
  return {
    item,
    value,
    nrv,
    amount: meas.rawAmount,
    unit: meas.rawUnit,
    canonicalAmount: meas.canonicalAmount,
    canonicalUnit: meas.canonicalUnit,
    converted: meas.converted,
    isLabeledZero: meas.isLabeledZero,
    comparator: meas.comparator,
    nrv_percent: nrvNumber ? Number(nrvNumber[1]) : null,
  };
}

function findNutritionStarts(text) {
  const headers = [...text.matchAll(NUTRITION_HEADER_RE)].map((m) => m.index);
  if (headers.length > 0) return headers;
  for (const re of NUTRITION_FALLBACK_START_RES) {
    const m = text.match(re);
    if (m) return [m.index];
  }
  return [0];
}

function parseNutritionTable(segment) {
  const area = segment.replace(/^[\n。；;，,\s]+/, "");
  const headerBench = area.match(HEADER_BENCH_RE);
  const benchMatch = area.match(BENCH_RE);
  const benchmark =
    headerBench && /每/.test(headerBench[1])
      ? headerBench[1].replace(/\s+/g, "")
      : benchMatch
        ? benchMatch[1].replace(/\s+/g, "")
        : UNKNOWN_BENCHMARK;

  const joined = area
    .replace(/一(?=(?:糖|饱和脂肪|反式脂肪))/g, "—")
    .replace(
      /(?<=[\u4e00-\u9fa5A-Za-z0-9])((?:—\s*糖|—\s*饱和脂肪(?:酸)?|—\s*反式脂肪(?:酸)?|蛋白质|碳水化合物|膳食纤维|胆固醇|饱和脂肪(?:酸)?|反式脂肪(?:酸)?|(?<![和式])脂肪|能量|钠|钙)(?=\s*(?:[<＜≤]\s*)?\d))/g,
      " $1"
    )
    .split(/\r?\n/)
    .map((ln) => ln.trim())
    .filter(Boolean)
    .join(" \n ");

  const rows = [];
  const seen = new Set();
  for (const m of joined.matchAll(NUTRIENT_ROW_RE)) {
    const item = m[1];
    const value = m[2].replace(/\s+/g, "");
    const nrv = m[3] ? m[3].replace(/\s+/g, "") : "—";
    const key = `${item}__${value}`;
    if (!seen.has(key)) {
      seen.add(key);
      rows.push(structureNutrientRow(item, value, nrv));
    }
  }
  const consistency = validateNutritionConsistency(rows);
  return {
    benchmark,
    basis: parseBasis(benchmark),
    rows,
    consistencyWarnings: consistency.warnings,
    conflictedItems: [...consistency.conflictedItems],
  };
}

export function parseNutrition(rawText) {
  const text = String(rawText || "");
  const explicitMissingNutr =
    (/(?:无|暂无|未提供|未标注|缺失)\s*营养成分表?/.test(text) ||
      /营养成分表?(?:\s*[（(\[][^）)\]\n]{1,40}[）)\]])?\s*[：:]?\s*(?:未拍全|未提供|未标注|无|暂无|缺失)/.test(
        text
      )) &&
    !/(NRV|能量\s*(?:[<＜≤]\s*)?\d|蛋白质\s*(?:[<＜≤]\s*)?\d|碳水化合物\s*(?:[<＜≤]\s*)?\d|钠\s*(?:[<＜≤]\s*)?\d)/i.test(
      text
    );
  const hasNutr =
    /(营养成分表|营养成分|NRV|能量\s*(?:[<＜≤]\s*)?\d|蛋白质\s*(?:[<＜≤]\s*)?\d|碳水化合物\s*(?:[<＜≤]\s*)?\d|钠\s*(?:[<＜≤]\s*)?\d)/i.test(
      text
    );
  if (!hasNutr || explicitMissingNutr) {
    return {
      status: "insufficient",
      benchmark: "",
      basis: { kind: "unknown", amount: null, unit: null },
      rows: [],
      tables: [],
      message: "信息不足：文字里没有营养成分表。",
    };
  }

  const starts = findNutritionStarts(text);
  const parsed = starts.map((start, i) => {
    const segment = text.slice(start, starts[i + 1] ?? text.length);
    const end = segment.slice(1).search(NUTRITION_END_RE);
    const tail = end >= 0 ? segment.slice(end + 1) : "";
    const interleavedTwoCol =
      end >= 0 &&
      /(?:蛋白质|脂肪|碳水化合物|饱和脂肪|[—\-–一]\s*糖|钠)\s*(?:[<＜≤]\s*)?\d+(?:\.\d+)?\s*(?:克|g|毫克|mg|千焦|kJ)/i.test(
        tail
      );
    return parseNutritionTable(end >= 0 && !interleavedTwoCol ? segment.slice(0, end + 1) : segment);
  });
  const tables = parsed.filter((table) => table.rows.length > 0);

  if (tables.length === 0) {
    return {
      status: "partial",
      benchmark: parsed[0].benchmark,
      basis: parsed[0].basis,
      rows: [],
      tables: [],
      message: "看到了营养成分表，但没能读出完整的数值。请对照包装核对文字后再试。",
    };
  }

  const [primary] = tables;
  return {
    status: "ok",
    benchmark: primary.benchmark,
    basis: primary.basis,
    rows: primary.rows,
    tables,
    message: tables.length > 1 ? `包装上有 ${tables.length} 张营养成分表，已分别列出。` : "",
  };
}

// ---------------------------------------------------------------------------
// 主入口
// ---------------------------------------------------------------------------
function allergenNotes(rule, text) {
  return Object.entries(rule.specialNoteTriggers ?? {})
    .filter(([trigger]) => {
      const terms = trigger === "酪蛋白" ? text.replaceAll("酪蛋白酸钠", "") : text;
      return terms.includes(trigger);
    })
    .map(([, note]) => note);
}

const DISCLAIMER =
  "以上内容是食品标签科普，依据你提供的文字或照片识别结果整理，不构成合规判定、官方检测结论或医疗与饮食建议。配料与限量请以包装实物和 GB 2760-2024、GB 7718 原文为准。";

const SINGLE_INS_CODE = "(?:(?:INS\\s*)?\\d+[a-zA-Z]?|E\\d{3}[a-zA-Z]?)";
const INS_CODE_RE = new RegExp(`^${SINGLE_INS_CODE}(?:\\s*[/／]\\s*${SINGLE_INS_CODE})*$`, "i");
// 配料表里的“未添加××”“不含××”是声明，不是配料。
const NEG_CLAIM_RE = new RegExp(`^(?:本品|本产品)?\\s*(?:${NEGATION}|未使用|不使用)`);
// 生产商、地址等包装信息不能作为致敏证据。
const META_LINE_RE =
  /^(?:生产商|生产企业|生产者|制造商|委托(?:方|商|单位|企业)?|受委托(?:方|单位|企业)?|经销商|分装商|进口商|代理商|地址|产地|原产地|电话|联系电话|服务热线|网址|食品生产许可证(?:编号)?|生产许可证(?:编号)?|执行标准|产品标准(?:代号|号)?|商标|贮存条件|储存条件|保质期|生产日期|净含量|规格)\s*[：:]/;

const LEDGER_SCAN = ADDITIVES.map((row) =>
  ledgerCandidates(row)
    .filter((candidate) => !PROCESS_LEDGER_NAMES.has(candidate))
    .map((candidate) => ({
      candidate,
      re: new RegExp(
        `(?<![\\u4e00-\\u9fa5A-Za-z0-9-])(?:[Ll]-)?${escapeRegExp(candidate)}(?![\\u4e00-\\u9fa5A-Za-z0-9-])`,
        "i"
      ),
    }))
);

export function analyzeLabel(rawText, sourceMode = "text") {
  if (typeof rawText !== "string") {
    return { ok: false, error: "请输入配料表文字。" };
  }
  // 折叠超长的空白，避免边界正则在同一段空白上反复扫描。
  const text = rawText
    .trim()
    .replace(/[^\S\n]{4,}/g, " ")
    .replace(/\n(?:[^\S\n]*\n){2,}/g, "\n\n");
  if (!text) {
    return { ok: false, error: "请先拍照，或输入、粘贴一段配料表文字。" };
  }
  if (text.length > MAX_INPUT_CHARS) {
    return {
      ok: false,
      error: `文字太长了（超过 ${MAX_INPUT_CHARS} 字）。请只保留配料表、致敏提示和营养成分表后再试。`,
    };
  }
  if (bracketInfo(text).maxDepth > MAX_BRACKET_DEPTH) {
    return { ok: false, error: "括号嵌套层数太多，可能是识别出错了。请检查文字后再试。" };
  }

  const sections = parseSectionsInternal(text);
  const ingRaw = sections.ingredient_raw;
  const rawTopItems = ingRaw ? splitTopLevel(ingRaw) : [];
  const topItems = rawTopItems.map(stripPackPrefix).filter((item) => item && !NEG_CLAIM_RE.test(item));

  const baseIngredients = [];
  const ledgerHits = [];
  const ledgerSeen = new Set();
  const outOfLedger = [];
  const outSeen = new Set();

  function recordLedgerHit(tok, { row, note, processUncertain }) {
    const key = `${row["名称"]}__${Boolean(processUncertain)}`;
    if (!ledgerSeen.has(key)) {
      ledgerSeen.add(key);
      ledgerHits.push({
        matched_text: tok,
        token: tok,
        name: row["名称"],
        alias: row["别名"],
        function: row["功能"],
        standard: row["标准版本"],
        clause: row["条款/附表"],
        scope: row["适用食品分类"],
        source: row["出处"],
        note,
        processUncertain: Boolean(processUncertain),
        row,
      });
    }
  }

  function addOutOfLedger(tok) {
    const clean = String(tok || "").trim();
    if (clean && !outSeen.has(clean)) {
      outSeen.add(clean);
      outOfLedger.push(clean);
    }
  }

  function inspectTokenForAdditives(tok) {
    const res = matchLedgerAdditive(tok);
    if (res.row) {
      recordLedgerHit(tok, res);
      return true;
    }
    if (isExtraAdditive(tok)) {
      addOutOfLedger(tok);
      return true;
    }
    return false;
  }

  // 核对库条目括号里点名的其他添加剂（如“柠檬酸（含山梨酸钾）”）也要记录。
  function inspectNamedChildren(tok) {
    for (const group of extractBracketStructure(tok).groups) {
      for (const sub of splitTopLevel(group)) {
        const inner = sub.replace(/^含\s*/, "").trim();
        if (!inner || INS_CODE_RE.test(inner) || FUNCTION_CLASS_ONLY_RE.test(inner)) continue;
        inspectTokenForAdditives(inner);
      }
    }
  }

  function processToken(rawTok, { isTopLevel = false, inAdditiveContext = false, level = 0 } = {}) {
    let tok = String(rawTok || "").trim();
    if (!tok || NEG_CLAIM_RE.test(tok)) return;

    // 括号层数异常（多为识别错误）时不再向内展开，避免递归失控。
    if (level > MAX_TOKEN_DEPTH) {
      if (isTopLevel) baseIngredients.push(tok);
      else if (inAdditiveContext) addOutOfLedger(tok);
      return;
    }
    const child = (sub, additive) =>
      processToken(sub, { isTopLevel: false, inAdditiveContext: additive, level: level + 1 });

    // Step A: 食品添加剂(...) / [...] / 【...】 / ：... 块递归展开
    const mAddPrefix = tok.match(/^食\s*品\s*添\s*加\s*剂\s*([（([【:：])([\s\S]*)$/);
    if (mAddPrefix) {
      const delim = mAddPrefix[1];
      if ("（([【".includes(delim)) {
        const { groups } = extractBracketStructure(tok);
        if (groups.length > 0) {
          for (const g of groups) {
            for (const sub of splitTopLevel(g)) child(sub, true);
          }
          return;
        }
      } else {
        const rest = mAddPrefix[2].trim();
        if (rest) {
          for (const sub of splitTopLevel(rest)) child(sub, true);
          return;
        }
      }
    }

    // Step B: 复合括号内剥离 "含X" 前缀（不剥离 top_ingredients）
    if (!isTopLevel) {
      const mHan = tok.match(/^含\s*(.+)$/);
      if (mHan) {
        const cand = mHan[1].trim();
        if (matchLedgerAdditive(cand).row || isExtraAdditive(cand)) {
          tok = cand;
        }
      }
    }

    // Step C: 整词核对库精确匹配（先于去括号，保留焦糖色（普通法）与阿斯巴甜(含苯丙氨酸)）
    const ledgerRes = matchLedgerAdditive(tok);
    if (ledgerRes.row) {
      recordLedgerHit(tok, ledgerRes);
      inspectNamedChildren(tok);
      return;
    }

    // Step D: INS 编码保留、非普通法焦糖色及复配/类别添加剂递归拆分（顶层独立营养强化剂如“碳酸钙”保留在基础配料）
    const { outerName, groups } = extractBracketStructure(tok);
    const isTopLevelFortifier =
      isTopLevel && !inAdditiveContext && outerName.replace(/\s+/g, "") === "碳酸钙";
    if (
      outerName &&
      !isTopLevelFortifier &&
      (ADDITIVE_PATTERN.test(outerName) || isExtraAdditive(outerName))
    ) {
      if (groups.length === 0) {
        addOutOfLedger(tok);
        return;
      }
      const innerSubs = groups.flatMap((g) => splitTopLevel(g));
      if (innerSubs.length > 0 && innerSubs.every((s) => INS_CODE_RE.test(s.trim()))) {
        addOutOfLedger(tok);
        return;
      }
      if (PROCESS_RULES.some((rule) => rule.labelNames.includes(outerName))) {
        addOutOfLedger(tok);
        return;
      }
      if (ADDITIVE_PATTERN.test(outerName)) {
        for (const sub of innerSubs) child(sub, true);
        return;
      }
      const hasKnownInner = innerSubs.some((s) => {
        const unwrapped = s.replace(/^含\s*/, "").trim();
        return matchLedgerAdditive(unwrapped).row || isExtraAdditive(unwrapped);
      });
      if (hasKnownInner) {
        for (const sub of innerSubs) child(sub, true);
      } else {
        addOutOfLedger(tok);
      }
      return;
    }

    // Step E: 基础配料归位与复合配料括号递归扫描
    if (isTopLevel) {
      baseIngredients.push(tok);
    }
    if (groups.length > 0) {
      for (const g of groups) {
        if (PREVENTIVE_GROUP_RE.test(g)) continue;
        const cleanedGroup = stripNegativeAdditiveClauses(g, true);
        if (!cleanedGroup) continue;
        for (const sub of splitTopLevel(cleanedGroup)) child(sub, inAdditiveContext);
      }
    } else if (inAdditiveContext) {
      addOutOfLedger(tok);
    }
  }

  for (const item of topItems) {
    processToken(item, { isTopLevel: true, inAdditiveContext: false });
  }

  // 补充扫描配料文本中的核对库添加剂（边界安全，避免衍生盐与营养表维生素C误命中）
  let fallbackText = ingRaw;
  if (!fallbackText) {
    const stripped = stripNutritionSection(text);
    if (!/(?:能量|蛋白质|脂肪|碳水化合物)\s*[：:]?\s*(?:[<＜≤]\s*)?\d|NRV/i.test(stripped)) {
      fallbackText = stripped;
    }
  }
  fallbackText = stripNegativeAdditiveClauses(stripPreventiveParentheticals(fallbackText), false);
  for (const candidates of LEDGER_SCAN) {
    const hit = candidates.find(({ re }) => re.test(fallbackText));
    if (hit) inspectTokenForAdditives(hit.candidate);
  }

  // 致敏三态。“明确含有”只采信配料段和明确声明；没有识别出配料段时，才退回扫描其余正文，
  // 并排除营养表和生产商、地址等包装信息。
  const confirmedSources = [
    stripNegativeAllergens(stripPreventiveParentheticals(ingRaw), true),
    stripNegativeAllergens(sections.explicit_notice, false),
  ];
  if (!ingRaw) {
    let rest = stripNutritionSection(sections.normalized_notice_text || text);
    for (const line of sections.notice_raw_lines) {
      if (line) rest = rest.replace(line, "");
    }
    confirmedSources.push(
      rest
        .split(/\n|(?<=。)/)
        .filter((seg) => !META_LINE_RE.test(seg.trim()))
        .map((seg) => stripNegativeAllergens(seg, /^(?:[【\[]?\s*(?:配\s*料\s*表|配\s*料|原\s*料))/.test(seg.trim())))
        .join(" ")
    );
  }
  const scanConfirmedText = confirmedSources.filter(Boolean).join(" ").trim();
  const scanPossibleText = sections.may_contain_notice.trim();

  const extractEvidence = (sourceText, triggers) => {
    const clauses = String(sourceText || "")
      .split(/[。\n；;]/)
      .map((s) => s.trim())
      .filter(Boolean);
    for (const trig of triggers) {
      const hitClause = clauses.find((c) => c.includes(trig));
      if (hitClause) return hitClause.length > 64 ? `${hitClause.slice(0, 64)}…` : hitClause;
    }
    return triggers.join("、");
  };

  const confirmedAllergens = [];
  const possibleAllergens = [];
  const uncertainAllergens = [];
  const unmentionedAllergens = [];
  const confirmedCategories = new Set();

  for (const rule of ALLERGEN_RULES) {
    const hitConfirmed = rule.keywords.filter((kw) => matchAllergenKeyword(scanConfirmedText, rule, kw));
    const hitPossible = rule.keywords.filter((kw) => matchAllergenKeyword(scanPossibleText, rule, kw));

    if (hitConfirmed.length > 0) {
      const triggers = mostSpecificTriggers(hitConfirmed);
      const specialNotes = allergenNotes(rule, scanConfirmedText);
      confirmedCategories.add(rule.category);
      confirmedAllergens.push({
        category: rule.category,
        short: rule.short,
        triggers,
        evidence: extractEvidence(scanConfirmedText, triggers),
        note: specialNotes.join(" "),
        special_notes: specialNotes,
      });
    } else if (hitPossible.length > 0) {
      const triggers = mostSpecificTriggers(hitPossible);
      const specialNotes = allergenNotes(rule, scanPossibleText);
      possibleAllergens.push({
        category: rule.category,
        short: rule.short,
        triggers,
        evidence: extractEvidence(scanPossibleText, triggers),
        note: ["标签提示可能含有或共用设备/生产线。", ...specialNotes].join(" "),
        special_notes: specialNotes,
      });
    } else {
      unmentionedAllergens.push(rule.category);
    }
  }

  // 来源待核对（仅当该大类未在「明确含有」中命中时列入，避免如「植物奶油（含酪蛋白酸钠）」重复提示）
  for (const uRule of KB.UNCERTAIN_ALLERGEN_RULES || []) {
    if (confirmedCategories.has(uRule.category)) continue;
    const re = new RegExp(uRule.pattern);
    const m = scanConfirmedText.match(re);
    if (m) {
      const rawHit = (uRule.group ? m[uRule.group] : m[0]).trim();
      uncertainAllergens.push({
        category: uRule.category,
        short: uRule.short,
        triggers: [rawHit],
        evidence: extractEvidence(scanConfirmedText, [rawHit]),
        note: uRule.note.replace("{raw}", rawHit),
      });
    }
  }

  // 包装致敏提示中明确点名的八类外致敏物质（如芝麻、亚硫酸盐等）单列保留
  const otherDeclaredAllergens = [];
  const seenOther = new Set();
  for (const term of KB.OTHER_DECLARED_ALLERGENS || []) {
    const inExplicit = sections.explicit_notice && sections.explicit_notice.includes(term);
    const inPossible = scanPossibleText && scanPossibleText.includes(term);
    if ((inExplicit || inPossible) && !seenOther.has(term)) {
      seenOther.add(term);
      otherDeclaredAllergens.push({
        name: term,
        level: inExplicit ? "confirmed" : "possible",
        evidence: extractEvidence(inExplicit ? sections.explicit_notice : scanPossibleText, [term]),
      });
    }
  }

  return {
    ok: true,
    source_mode: sourceMode,
    knowledge_version: KB.KNOWLEDGE_VERSION,
    ingredient_raw: ingRaw,
    top_ingredients: topItems.slice(0, 3),
    all_ingredients: topItems,
    base_ingredients: baseIngredients,
    ledger_additives: ledgerHits,
    out_of_ledger_additives: outOfLedger,
    allergens: {
      confirmed: confirmedAllergens,
      possible: possibleAllergens,
      uncertain: uncertainAllergens,
      unmentioned: unmentionedAllergens,
      other_declared: otherDeclaredAllergens,
    },
    nutrition: parseNutrition(text),
    disclaimer: DISCLAIMER,
  };
}

// ---------------------------------------------------------------------------
// 模拟批次查询：去除首尾空格后按批次号区分大小写精确匹配。
// ---------------------------------------------------------------------------
const WARNING_WORDS = ["待复检", "偏高", "预警", "异常"];

export function queryBatch(batchNo) {
  if (typeof batchNo !== "string") {
    return { ok: false, found: false, message: "请输入批次号，例如 SP-20261104-04。" };
  }
  const code = batchNo.trim();
  if (!code) {
    return { ok: false, found: false, message: "请输入要查询的批次号。" };
  }
  for (const row of BATCHES) {
    if ((row["批次号"] || "").trim() === code) {
      const statusText = row["模拟出厂检验状态"] || "";
      const tempText = row["流通温控状态"] || "";
      return {
        ok: true,
        found: true,
        is_warning: WARNING_WORDS.some((k) => (statusText + tempText).includes(k)),
        record: row,
      };
    }
  }

  const hasOddDash = /[—－–−]/.test(code);
  const normalized = code.replace(/[—－–−]/g, "-").toUpperCase();
  const near = BATCHES.find((row) => row["批次号"] === normalized);
  const hint = hasOddDash
    ? "批次号里的横线要用半角“-”。"
    : /^sp-/i.test(code) && !/^SP-/.test(code)
      ? "批次号区分大小写，开头应为大写“SP-”。"
      : "模拟台账里只有 5 条记录，没有这个批次号，所以这里不显示任何批次信息。";
  const result = {
    ok: true,
    found: false,
    batch_no: code,
    message: `未查到批次号“${code}”。${hint}`,
  };
  if (near) result.suggestion = near["批次号"];
  return result;
}
