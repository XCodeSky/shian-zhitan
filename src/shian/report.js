import { ADDITIVES } from "./data.js";
import { ALLERGEN_RULES } from "./engine.js";

// 由结构化的解读结果生成摘要与文字报告。只读数据，不碰页面，可在 Node 中测试。

const SHORT_NAMES = new Map(ALLERGEN_RULES.map((rule) => [rule.category, rule.short || rule.category]));
const SUMMARY_NUTRIENTS = ["能量", "糖", "添加糖", "钠", "脂肪", "蛋白质", "碳水化合物"];

export function shortCategory(category) {
  return SHORT_NAMES.get(category) || category;
}

export function describeAllergen(entry) {
  const name = entry.short || shortCategory(entry.category);
  const trig = entry.triggers?.length ? entry.triggers.join("、") : "";
  const ev = entry.evidence && entry.evidence !== trig ? `；原文：“${entry.evidence}”` : "";
  return trig ? `${name}（${trig}${ev}）` : name;
}

export function formatNutrient(row) {
  return row.nrv && row.nrv !== "—" ? `${row.item} ${row.value}（NRV ${row.nrv}）` : `${row.item} ${row.value}`;
}

export function nutritionTables(nutrition) {
  if (!nutrition) return [];
  if (Array.isArray(nutrition.tables) && nutrition.tables.length > 0) return nutrition.tables;
  return nutrition.rows?.length ? [{ benchmark: nutrition.benchmark, basis: nutrition.basis, rows: nutrition.rows }] : [];
}

export function isAdditiveIngredient(item, analysis) {
  return !analysis.base_ingredients.includes(item);
}

// 摘要里把很长的复合配料缩写为“名称（…）”，完整内容仍在配料清单中。
function abbreviate(item) {
  const bracket = item.search(/[（(【[]/);
  return item.length > 14 && bracket > 0 ? `${item.slice(0, bracket)}（…）` : item;
}

// 结果首屏的四行摘要：过敏原、添加剂、营养、配料。只陈述标签上的事实。
export function summarize(analysis) {
  const { confirmed, possible, uncertain = [], other_declared = [] } = analysis.allergens;
  const allergenParts = [];
  if (confirmed.length) {
    allergenParts.push({ tone: "danger", text: `明确含有 ${confirmed.map(describeAllergen).join("、")}` });
  }
  if (possible.length) {
    allergenParts.push({ tone: "warn", text: `可能含有 ${possible.map(describeAllergen).join("、")}` });
  }
  if (uncertain.length) {
    allergenParts.push({ tone: "warn", text: `来源待核对 ${uncertain.map(describeAllergen).join("、")}` });
  }
  if (other_declared.length) {
    allergenParts.push({
      tone: "warn",
      text: `八类外提示 ${other_declared.map((x) => `${x.name}（${x.level === "confirmed" ? "明确" : "可能"}）`).join("、")}`,
    });
  }
  if (!allergenParts.length) {
    allergenParts.push({ tone: "muted", text: "未识别到过敏原提示，不能据此判断不含" });
  }

  const ledgerCount = analysis.ledger_additives.length;
  const additiveCount = ledgerCount + analysis.out_of_ledger_additives.length;
  const coverageNote = `（核对库覆盖 ${ADDITIVES.length} 种常见添加剂）`;
  const additiveText = additiveCount
    ? `识别到 ${additiveCount} 种${ledgerCount ? `，其中 ${ledgerCount} 种附国标条款` : ""}${coverageNote}`
    : `未识别到添加剂${coverageNote}`;

  const [table] = nutritionTables(analysis.nutrition);
  let nutritionText;
  if (table) {
    const picked = SUMMARY_NUTRIENTS.map((name) => table.rows.find((row) => row.item === name))
      .filter(Boolean)
      .slice(0, 4)
      .map((row) => `${row.item} ${row.value}`);
    const shown = picked.length ? picked : table.rows.slice(0, 4).map((row) => `${row.item} ${row.value}`);
    nutritionText = `${table.benchmark}：${shown.join("，")}`;
  } else if (analysis.nutrition?.status === "partial") {
    nutritionText = "有营养成分表，但没能读出数值";
  } else {
    nutritionText = "文字里没有营养成分表";
  }

  const ingredients = analysis.all_ingredients;
  const ingredientText = ingredients.length
    ? `共 ${ingredients.length} 种，前三位：${analysis.top_ingredients.map(abbreviate).join("、")}`
    : "没有识别出配料表";

  return [
    { key: "allergen", label: "过敏原", parts: allergenParts },
    { key: "additive", label: "添加剂", parts: [{ tone: "", text: additiveText }] },
    { key: "nutrition", label: "营养", parts: [{ tone: "", text: nutritionText }] },
    { key: "ingredient", label: "配料", parts: [{ tone: "", text: ingredientText }] },
  ];
}

export function sourceDescription(sourceMode) {
  return sourceMode === "ocr" ? "照片识别的文字（已核对）" : "粘贴或输入的文字";
}

/**
 * 把页面份量面板的同一组数值整理成 TXT 段落。info 是 buildGoalInsights 的结果，
 * 与页面 renderInsights 使用同一组参数（关注点、份量、手填净含量、原文）。
 */
export function buildPortionReportSection(info, goalLabel = "") {
  const lines = [];
  const cfg = info?.portionConfig;
  if (cfg) {
    lines.push(`原表基准：${cfg.basisLabel}`);
    if (cfg.netSource === "user" && cfg.confirmedNet !== null) {
      lines.push(`净含量：${cfg.confirmedNet} ${cfg.netUnit}（手动填写）`);
    } else if (cfg.netSource === "label" && cfg.confirmedNet !== null) {
      const pack = cfg.isMultiPack && cfg.totalNet ? `；${cfg.multiPackLabel} ${cfg.totalNet} ${cfg.netUnit}` : "";
      lines.push(`净含量：${cfg.confirmedNet} ${cfg.netUnit}（标签读出${pack}）`);
    } else {
      lines.push("净含量：没有读出，按原表基准显示");
    }
    if (cfg.netUnitMismatchNote) lines.push(cfg.netUnitMismatchNote);
    lines.push(`当前换算份量：${info.portionText}`);
    for (const metric of info.metrics ?? []) lines.push(`${metric.label}：${metric.intake}（标签${cfg.basisLabel}标示 ${metric.rawValue}）`);
  } else {
    lines.push(info?.hasNutrition ? "营养表的基准无法换算，按原表数值显示。" : "没有读到营养成分表。");
  }
  for (const warning of info?.consistencyWarnings ?? []) lines.push(`待核对：${warning}`);
  return { title: `按当前份量换算${goalLabel ? `（关注点：${goalLabel}）` : ""}`, lines };
}

// foodName、sections、notes 为可选项：页面按当前份量口径换算时，用 sections 把同一组数值写进 TXT，
// 让下载内容与页面当前报告一致。
export function buildReportText(
  analysis,
  { inputText = "", sourceMode = analysis.source_mode, generatedAt = new Date(), foodName = "", sections = [], notes = [] } = {}
) {
  const lines = ["食安智探 标签解读报告", `生成时间：${generatedAt.toLocaleString("zh-CN", { hour12: false })}`];
  if (foodName) lines.push(`食品：${foodName}`);
  lines.push(`文字来源：${sourceDescription(sourceMode)}`);
  for (const note of notes) lines.push(`注意：${note}`);
  lines.push("");
  for (const section of sections) {
    lines.push(section.title, ...section.lines.map((line) => `  ${line}`), "");
  }

  const { confirmed, possible, uncertain = [], unmentioned, other_declared = [] } = analysis.allergens;
  lines.push("过敏原");
  lines.push(`  明确含有：${confirmed.length ? confirmed.map(describeAllergen).join("、") : "未识别到"}`);
  lines.push(`  可能含有：${possible.length ? possible.map(describeAllergen).join("、") : "未识别到"}`);
  lines.push(`  来源待核对：${uncertain.length ? uncertain.map(describeAllergen).join("、") : "无"}`);
  if (other_declared.length) {
    lines.push(
      `  八类外明确/可能提示：${other_declared
        .map((x) => `${x.name}（${x.level === "confirmed" ? "明确" : "可能"}；原文：“${x.evidence}”）`)
        .join("、")}`
    );
  }
  if (unmentioned.length) {
    lines.push(`  未识别到：${unmentioned.map(shortCategory).join("、")}（不能据此判断不含）`);
  }
  for (const entry of [...confirmed, ...possible, ...uncertain]) {
    if (entry.note) lines.push(`  说明：${entry.note}`);
  }
  lines.push("");

  lines.push("配料（按标签顺序）");
  if (analysis.all_ingredients.length) {
    analysis.all_ingredients.forEach((item, index) => lines.push(`  ${index + 1}. ${item}`));
  } else {
    lines.push("  没有识别出配料表");
  }
  lines.push("");

  lines.push("添加剂");
  for (const item of analysis.ledger_additives) {
    const name = item.processUncertain ? `${item.token}（工艺未标明）` : item.name;
    lines.push(`  ${name}：${item.function}；${item.standard} ${item.clause}`);
    if (item.note) lines.push(`    ${item.note}`);
  }
  if (analysis.out_of_ledger_additives.length) {
    lines.push(`  核对库未收录：${analysis.out_of_ledger_additives.join("、")}`);
  }
  if (!analysis.ledger_additives.length && !analysis.out_of_ledger_additives.length) {
    lines.push("  未识别到添加剂");
  }
  lines.push("");

  const tables = nutritionTables(analysis.nutrition);
  if (tables.length) {
    for (const table of tables) {
      lines.push(`营养成分（${table.benchmark}）`);
      for (const row of table.rows) lines.push(`  ${formatNutrient(row)}`);
      lines.push("");
    }
  } else {
    lines.push("营养成分", `  ${analysis.nutrition?.message || "文字里没有营养成分表"}`, "");
  }

  if (inputText) {
    lines.push("标签原文", ...inputText.split(/\r?\n/).map((line) => `  ${line}`), "");
  }
  lines.push("说明", `  ${analysis.disclaimer}`);
  return lines.join("\n");
}
