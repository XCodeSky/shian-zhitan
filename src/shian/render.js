import { ADDITIVES, BATCHES } from "./data.js";
import { buildGoalInsights, FOCUS_GOALS, REFERENCE_LINKS } from "./insights.js";
import { parseNutrientMeasurement } from "./nutrition-math.js";
import { isAdditiveIngredient, nutritionTables, shortCategory, sourceDescription, summarize } from "./report.js";

// 把结构化结果写进页面。所有来自输入的文字都先转义。

export function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

const BATCH_FOOTNOTE = "模拟数据，用于教学演示。";

/** 结果摘要（dt/dd），用于“上一个食品”的折叠摘要。 */
export function renderSummaryList(analysis) {
  return summarize(analysis)
    .map(
      ({ label, parts }) =>
        `<dt>${label}</dt><dd>${parts
          .map((part) => `<span class="part${part.tone ? ` tone-${part.tone}` : ""}">${escapeHtml(part.text)}</span>`)
          .join("")}</dd>`
    )
    .join("");
}

// 多类过敏原常出自同一句配料原文：先列出类别和触发词，原文只附一次。导出 TXT 仍逐条写明原文。
function describeAllergenGroups(entries) {
  const groups = new Map();
  for (const entry of entries) {
    const triggers = entry.triggers?.length ? entry.triggers.join("、") : "";
    const evidence = entry.evidence && entry.evidence !== triggers ? entry.evidence : "";
    if (!groups.has(evidence)) groups.set(evidence, []);
    groups.get(evidence).push(entry);
  }
  return [...groups]
    .map(([evidence, list]) => {
      const names = list
        .map((entry) => {
          const name = entry.short || shortCategory(entry.category);
          const triggers = entry.triggers?.length ? entry.triggers.join("、") : "";
          return triggers && triggers !== name ? `${name}（${triggers}）` : name;
        })
        .join("、");
      return `<span class="allergen-group"><span class="allergen-names">${escapeHtml(names)}</span>${
        evidence ? `<span class="allergen-quote">原文：“${escapeHtml(evidence)}”</span>` : ""
      }</span>`;
    })
    .join("");
}

function renderAllergens({ confirmed, possible, uncertain = [], unmentioned, other_declared = [] }) {
  const describe = (entries) => {
    if (!entries.length) return "";
    const notes = new Set(
      entries.flatMap((entry) => (entry.special_notes?.length ? entry.special_notes : entry.note ? [entry.note] : [])),
    );
    return describeAllergenGroups(entries) + [...notes].map((note) => `<p class="allergen-note">${escapeHtml(note)}</p>`).join("");
  };
  const row = (className, label, html, emptyText = "当前文字中未识别到") =>
    html
      ? `<dt class="${className}">${label}</dt><dd>${html}</dd>`
      : `<dt class="${className} is-empty">${label}</dt><dd class="is-empty">${emptyText}</dd>`;

  let html = row("is-confirmed", "明确含有", describe(confirmed));
  html += row("is-possible", "可能含有", describe(possible));
  html += row("is-possible", "来源待核对", describe(uncertain), "无");
  if (other_declared.length) {
    const otherHtml = other_declared
      .map(
        (x) =>
          `${escapeHtml(x.name)}（${x.level === "confirmed" ? "明确" : "可能"}；原文：“${escapeHtml(x.evidence)}”）`
      )
      .join("、");
    html += row("is-possible", "八类外提示", otherHtml);
  }
  if (unmentioned.length) {
    html += row("is-none", "未提到", escapeHtml(unmentioned.map(shortCategory).join("、")));
  }
  return `<dl class="allergen-list">${html}</dl>`;
}

function renderIngredients(analysis) {
  const items = analysis.all_ingredients;
  if (!items.length) {
    return '<p class="empty-text">没有识别出配料表。如果文字里有配料，可以在开头补上“配料表：”后再解读。</p>';
  }
  const list = items
    .map(
      (item, index) =>
        `<li${index < 3 ? ' class="is-top"' : ""}><span>${escapeHtml(item)}</span>${
          isAdditiveIngredient(item, analysis) ? '<span class="ingredient-tag">添加剂</span>' : ""
        }</li>`
    )
    .join("");
  return `<ol class="ingredient-list">${list}</ol>`;
}

function renderAdditive(item) {
  const uncertain = item.processUncertain;
  const title = uncertain ? item.token : item.name;
  const writtenAs =
    !uncertain && item.token && !item.token.startsWith(item.name)
      ? `<p class="additive-detail">标签原文：“${escapeHtml(item.token)}”</p>`
      : "";
  return `<li class="additive">
    <div class="additive-line">
      <span class="additive-name">${escapeHtml(title)}</span>
      <span class="additive-fn">${escapeHtml(item.function)}</span>
      ${uncertain ? '<span class="additive-flag">工艺未标明</span>' : ""}
    </div>
    ${writtenAs}
    ${item.note ? `<p class="additive-warn">${escapeHtml(item.note)}</p>` : ""}
    <details class="basis">
      <summary>国标出处</summary>
      <dl class="basis-body">
        <dt>条款</dt><dd>${escapeHtml(item.standard)} ${escapeHtml(item.clause)}</dd>
        <dt>适用范围</dt><dd>${escapeHtml(item.scope)}</dd>
        <dt>标准文本</dt><dd><a href="${escapeHtml(item.source)}" target="_blank" rel="noopener">GB 2760-2024（PDF）</a></dd>
      </dl>
    </details>
  </li>`;
}

function renderAdditives(analysis) {
  const ledger = analysis.ledger_additives;
  const others = analysis.out_of_ledger_additives;
  const coverage = `核对库收录 ${ADDITIVES.length} 种常见食品添加剂（GB 2760-2024）。`;
  if (!ledger.length && !others.length) return `<p class="empty-text">未识别到添加剂。</p>`;
  let html = ledger.length ? `<ul class="additive-list">${ledger.map(renderAdditive).join("")}</ul>` : "";
  if (others.length) {
    html += `<p class="others"><span class="others-label">核对库未收录：</span>${escapeHtml(others.join("、"))}。<span class="others-note">${coverage}</span></p>`;
  }
  return html;
}

function evaluateNutritionTag(itemName, rawValue, benchmark = "", conflictedSet = null) {
  const name = String(itemName || "").replace(/^[—\-–\s]+/, "").trim();
  if (conflictedSet?.has(name)) return { label: "数值矛盾", cls: "is-high-1" };

  const meas = parseNutrientMeasurement(name, rawValue);
  if (meas.canonicalAmount === null) return null;

  // 若原表基准是“每份”且未标明克/毫升质量体积，绝不套用每 100g/mL 阈值
  const basisMatch = String(benchmark || "").match(/每\s*(?:份)?\s*[（(]?\s*(\d+(?:\.\d+)?)\s*(?:克|g|毫升|ml)\s*[)）]?/i);
  if (!basisMatch && /每\s*份/.test(String(benchmark || ""))) {
    return null;
  }

  let val = meas.canonicalAmount;
  const isLiquid = /毫升|ml/i.test(benchmark);
  if (basisMatch) {
    const basis = Number(basisMatch[1]);
    if (basis > 0 && Math.abs(basis - 100) > 0.1) {
      val = (val * 100) / basis;
    }
  }

  // 区间上限（< / ≤）且大于低阈值时不强定级
  if (meas.comparator && val > 5 && name === "糖") return null;

  if (name === "糖") {
    if (meas.isLabeledZero) return { label: "标示 0 糖", cls: "is-low-2" };
    if (val <= 5) return { label: "低糖", cls: "is-low-1" };
    if (val >= 22.5) return { label: "过高", cls: "is-high-2" };
    if (val >= 15) return { label: "偏高", cls: "is-high-1" };
    if (val >= 10) return { label: "稍高", cls: "is-mild" };
    return null;
  }
  if (name === "钠") {
    if (val <= 120) return { label: "低钠", cls: "is-low-1" };
    if (val >= 800) return { label: "高钠", cls: "is-high-2" };
    if (val >= 500) return { label: "偏高", cls: "is-high-1" };
    if (val >= 350) return { label: "稍高", cls: "is-mild" };
    return null;
  }
  if (name === "脂肪") {
    const lowLimit = isLiquid ? 1.5 : 3;
    if (meas.isLabeledZero) return { label: "标示 0 脂", cls: "is-low-2" };
    if (val <= lowLimit) return { label: "低脂", cls: "is-low-1" };
    if (val >= 20) return { label: "高脂", cls: "is-high-2" };
    if (val >= 15) return { label: "偏高", cls: "is-high-1" };
    return null;
  }
  if (name === "能量") {
    const lowLimit = isLiquid ? 80 : 170;
    if (meas.isLabeledZero) return { label: "标示 0 能量", cls: "is-low-2" };
    if (val <= lowLimit) return { label: "低能量", cls: "is-low-1" };
    if (val >= 2000) return { label: "高能量", cls: "is-high-2" };
    if (val >= 1700) return { label: "偏高", cls: "is-high-1" };
    return null;
  }
  if (name === "蛋白质") {
    const highLimit = isLiquid ? 6 : 12;
    if (val >= highLimit) return { label: "高蛋白", cls: "is-good" };
    return null;
  }
  return null;
}

function renderNutritionTag(tag) {
  return tag ? `<span class="nutri-tag ${tag.cls}">${escapeHtml(tag.label)}</span>` : "";
}

function renderNutritionRow(row, benchmark = "", conflictedSet = null) {
  const nrv =
    row.nrv_percent === null || row.nrv_percent === undefined
      ? escapeHtml(row.nrv || "—")
      : `<span class="nrv"><span class="nrv-bar" style="--nrv:${Math.min(100, row.nrv_percent) / 100}" aria-hidden="true"></span><span>${escapeHtml(row.nrv)}</span></span>`;
  const tagHtml = renderNutritionTag(evaluateNutritionTag(row.item, row.value, benchmark, conflictedSet));
  return `<tr><th scope="row">${escapeHtml(row.item)}</th><td class="num">${escapeHtml(row.value)}</td><td class="num">${nrv}</td><td class="nutri-judge">${tagHtml}</td></tr>`;
}

function renderNutrition(nutrition) {
  const tables = nutritionTables(nutrition);
  if (!tables.length) {
    return `<p class="empty-text">${escapeHtml(nutrition?.message || "文字里没有营养成分表。")}</p>`;
  }
  const blocks = tables
    .map((table) => {
      const conflictedSet = new Set(table.conflictedItems || []);
      const warnHtml = (table.consistencyWarnings || [])
        .map((w) => `<p class="additive-warn">${escapeHtml(w)}</p>`)
        .join("");
      return `<div class="nutrition-block">
        ${warnHtml}
        <p class="basis-line">${escapeHtml(table.benchmark)}</p>
        <table class="nutrition-table">
          <thead><tr><th scope="col">项目</th><th scope="col" class="num">含量</th><th scope="col" class="num">NRV%</th><th scope="col" class="nutri-judge"><span class="sr-only">参考</span></th></tr></thead>
          <tbody>${table.rows.map((row) => renderNutritionRow(row, table.benchmark, conflictedSet)).join("")}</tbody>
        </table>
      </div>`;
    })
    .join("");
  return (nutrition.message ? `<p class="section-note">${escapeHtml(nutrition.message)}</p>` : "") + blocks;
}

export function renderGoalBar(container, activeGoal = "overall") {
  if (!container) return;
  container.innerHTML =
    '<span class="goal-label">你最关心</span>' +
    FOCUS_GOALS.map(
      (g) =>
        `<button class="goal-chip${g.id === activeGoal ? " is-active" : ""}" type="button" data-goal="${g.id}" aria-pressed="${g.id === activeGoal}">${escapeHtml(g.label)}</button>`
    ).join("");
}

/** 关注点按钮就地更新选中状态，不重建节点，键盘焦点留在按钮上；还没有按钮时完整渲染。 */
export function syncGoalBar(container, activeGoal = "overall") {
  if (!container) return;
  const chips = container.querySelectorAll("[data-goal]");
  if (!chips.length) {
    renderGoalBar(container, activeGoal);
    return;
  }
  for (const chip of chips) {
    const active = chip.dataset.goal === activeGoal;
    chip.classList.toggle("is-active", active);
    chip.setAttribute("aria-pressed", String(active));
  }
}

function renderSugarBreakdown(sugarBreakdown, goal = "overall") {
  if (!sugarBreakdown) return "";
  const { nutritionSugar, sugarSources, sweeteners } = sugarBreakdown;
  const tableSugarText = typeof nutritionSugar === "string" ? nutritionSugar : nutritionSugar?.rawValue || "营养表未单列“糖”";
  const hasAny =
    goal === "low-sugar" ||
    (tableSugarText && !tableSugarText.includes("未单列")) ||
    (Array.isArray(sugarSources) && sugarSources.length > 0) ||
    (Array.isArray(sweeteners) && sweeteners.length > 0);
  if (!hasAny) return "";

  const sourceText = Array.isArray(sugarSources) && sugarSources.length ? sugarSources.join("、") : "未识别到";
  const sweetenerText = Array.isArray(sweeteners) && sweeteners.length ? sweeteners.join("、") : "未识别到";

  return `<div class="sugar-breakdown" aria-label="糖与甜味剂拆分">
    <div class="sugar-cell">
      <span class="sugar-cell-label">营养表标示糖</span>
      <strong class="sugar-cell-val">${escapeHtml(tableSugarText)}</strong>
    </div>
    <div class="sugar-cell">
      <span class="sugar-cell-label">配料中的糖源</span>
      <strong class="sugar-cell-val${sugarSources?.length ? "" : " is-empty"}">${escapeHtml(sourceText)}</strong>
    </div>
    <div class="sugar-cell">
      <span class="sugar-cell-label">甜味剂（代糖）</span>
      <strong class="sugar-cell-val${sweeteners?.length ? " is-sweetener" : " is-empty"}">${escapeHtml(sweetenerText)}</strong>
    </div>
  </div>`;
}

function renderAllergenSpotlight(allergens) {
  const { confirmed, possible, uncertain = [], unmentioned, other_declared = [] } = allergens || {
    confirmed: [],
    possible: [],
    uncertain: [],
    unmentioned: [],
    other_declared: [],
  };
  const confirmedHtml = confirmed.length
    ? `<span class="tone-danger">${describeAllergenGroups(confirmed)}</span>`
    : '<span class="is-empty">未识别到</span>';
  const possibleHtml = possible.length
    ? `<span class="tone-warn">${describeAllergenGroups(possible)}</span>`
    : '<span class="is-empty">未识别到</span>';
  const uncertainHtml = uncertain.length
    ? `<span class="tone-warn">${describeAllergenGroups(uncertain)}</span>`
    : '<span class="is-empty">无</span>';
  const otherRowHtml = other_declared.length
    ? `<div class="as-row"><span class="as-label is-possible">八类外提示</span><div class="as-val"><span class="tone-warn">${escapeHtml(
        other_declared
          .map((x) => `${x.name}（${x.level === "confirmed" ? "明确" : "可能"}；原文：“${x.evidence}”）`)
          .join("、")
      )}</span></div></div>`
    : "";
  const unmentionedHtml = unmentioned.length
    ? escapeHtml(unmentioned.map(shortCategory).join("、"))
    : "—";

  return `<div class="allergen-spotlight" aria-label="过敏原首屏核对">
    <div class="as-row"><span class="as-label is-confirmed">明确含有</span><div class="as-val">${confirmedHtml}</div></div>
    <div class="as-row"><span class="as-label is-possible">可能含有</span><div class="as-val">${possibleHtml}</div></div>
    <div class="as-row"><span class="as-label is-possible">来源待核对</span><div class="as-val">${uncertainHtml}</div></div>
    ${otherRowHtml}
    <div class="as-row"><span class="as-label is-none">未提到</span><div class="as-val">${unmentionedHtml}</div></div>
  </div>`;
}

export function renderInsights(container, analysis, { goal = "overall", portionAmount = null, userNetContent = null, rawText = "" } = {}) {
  if (!container) return;
  const info = buildGoalInsights(analysis, { goal, portionAmount, userNetContent, rawText });

  let portionHtml = "";
  if (info.portionConfig) {
    const cfg = info.portionConfig;
    const presetButtons = cfg.presets
      .map(
        (p) =>
          `<button class="portion-chip${Math.abs(p.amount - info.actualAmount) < 0.01 ? " is-active" : ""}" type="button" data-portion="${p.amount}">${escapeHtml(p.label)}</button>`
      )
      .join("");
    const unitNoun = cfg.unit === "mL" ? "整瓶/半瓶" : "整包/半包";
    let basisNote = `原表按${cfg.basisLabel}标示`;
    if (cfg.netSource === "label") {
      if (cfg.isMultiPack && cfg.totalNet) {
        basisNote += `，默认按${cfg.unit === "mL" ? "单瓶" : "单包"} ${cfg.confirmedNet} ${cfg.unit}（${cfg.multiPackLabel} ${cfg.totalNet} ${cfg.unit}）`;
      } else {
        basisNote += `，净含量 ${cfg.confirmedNet} ${cfg.unit}`;
      }
    } else if (cfg.netSource === "user") {
      basisNote += `，净含量按你填的 ${cfg.confirmedNet} ${cfg.unit}`;
    } else {
      basisNote += `，标签没写净含量`;
    }

    const canInputNet = cfg.unit === "g" || cfg.unit === "mL";
    const netInputHtml = canInputNet
      ? `<label class="portion-custom portion-net-input">
          <span>净含量</span>
          <input type="number" id="netContentInput" min="1" step="any" placeholder="如 330" value="${cfg.confirmedNet !== null ? escapeHtml(cfg.confirmedNet) : ""}" aria-label="输入包装净含量" />
          <span>${escapeHtml(cfg.unit)}</span>
        </label>`
      : "";

    const netHintHtml = cfg.netUnitMismatchNote
      ? `<p class="portion-hint is-warn">${escapeHtml(cfg.netUnitMismatchNote)}</p>`
      : canInputNet && cfg.confirmedNet === null
        ? `<p class="portion-hint">填入净含量后，可以按${unitNoun}换算。</p>`
        : "";

    portionHtml = `<div class="portion-box">
      <div class="portion-head">
        <span class="portion-title">按食用量换算</span>
        <span class="portion-basis">${escapeHtml(basisNote)}</span>
      </div>
      <div class="portion-controls">
        ${presetButtons}
        ${netInputHtml}
        <label class="portion-custom">
          <span>食用量</span>
          <input type="number" id="portionInput" min="0.1" step="any" value="${escapeHtml(info.actualAmount)}" aria-label="自定义食用量" />
          <span>${escapeHtml(cfg.unit)}</span>
        </label>
      </div>
      ${netHintHtml}
    </div>`;
  }

  let metricsHtml = "";
  const conflictedSet = new Set(info.conflictedItems || []);
  if (info.metrics.length) {
    const basisLabel = info.portionConfig?.basisLabel || "";
    metricsHtml = `<div class="metric-grid">${info.metrics
      .map((m) => {
        const tagHtml = renderNutritionTag(evaluateNutritionTag(m.label, m.rawValue, basisLabel, conflictedSet));
        return `<div class="metric-item${m.highlight ? " is-highlight" : ""}${m.conflicted ? " is-conflicted" : ""}">
          <div class="metric-top">
            <span class="metric-name">${escapeHtml(m.label)}${tagHtml ? ` ${tagHtml}` : ""}</span>
            <strong class="metric-val">${escapeHtml(m.intake)}</strong>
          </div>
          <p class="metric-sub">原表 ${escapeHtml(m.rawValue)}${m.nrv && m.nrv !== "—" ? `，NRV ${escapeHtml(m.nrv)}` : ""}</p>
        </div>`;
      })
      .join("")}</div>`;
  }
  const impacts = info.metrics.filter((m) => m.impact);
  const refsHtml = REFERENCE_LINKS.map(
    (r) => `<li><a href="${escapeHtml(r.url)}" target="_blank" rel="noopener">${escapeHtml(r.label)}</a></li>`
  ).join("");
  const notesHtml = impacts.length
    ? `<details class="metric-notes">
        <summary>这些数值怎么看</summary>
        <dl>${impacts.map((m) => `<dt>${escapeHtml(m.label)}</dt><dd>${escapeHtml(m.impact)}</dd>`).join("")}</dl>
        <p class="metric-refs-title">参考资料</p>
        <ul class="metric-refs">${refsHtml}</ul>
      </details>`
    : "";

  const consistencyWarnHtml = (info.consistencyWarnings || [])
    .map((w) => `<p class="additive-warn is-strong">${escapeHtml(w)}</p>`)
    .join("");

  const allergenSpotlightHtml = goal === "allergen" ? renderAllergenSpotlight(analysis.allergens) : "";
  const sugarBreakdownHtml = renderSugarBreakdown(info.sugarBreakdown, goal);

  let missingHtml = "";
  const shownMissing = info.focusMissing ? [info.focusMissing] : info.missingChecks.filter((m) => m.key === "nutrition" || (goal === "low-sugar" && m.key === "sugar"));
  if (shownMissing.length) {
    missingHtml = shownMissing
      .map(
        (m) => `<div class="missing-box">
          <p class="missing-title">${escapeHtml(m.title)}</p>
          <p class="missing-detail">${escapeHtml(m.detail)}</p>
          <div class="missing-actions">
            <button class="sw-btn" type="button" data-action="retake-photo">补拍包装另一面</button>
            <button class="sw-text-btn" type="button" data-action="edit-text">手动补充文字</button>
          </div>
        </div>`
      )
      .join("");
  }

  container.innerHTML = `<div class="insight-card tone-${info.tone}">
    <p class="insight-headline">${escapeHtml(info.headline)}</p>
    ${consistencyWarnHtml}
    ${info.lead ? `<p class="insight-lead">${escapeHtml(info.lead)}</p>` : ""}
    ${allergenSpotlightHtml}
    <p class="insight-choose"><strong>怎么选</strong>${escapeHtml(info.howToChoose)}</p>
    ${sugarBreakdownHtml}
    ${portionHtml}
    ${metricsHtml}
    ${notesHtml}
    ${missingHtml}
  </div>`;
}

export function renderAnalysis(elements, analysis, { sourceMode, goal = "overall", portionAmount = null, userNetContent = null, rawText = "" }) {
  elements.source.textContent = `来自${sourceDescription(sourceMode)}`;
  if (elements.goalBar) renderGoalBar(elements.goalBar, goal);
  if (elements.insightPanel) renderInsights(elements.insightPanel, analysis, { goal, portionAmount, userNetContent, rawText });
  if (elements.summary) elements.summary.innerHTML = renderSummaryList(analysis);
  elements.allergens.innerHTML = renderAllergens(analysis.allergens);
  elements.ingredients.innerHTML = renderIngredients(analysis);
  elements.additives.innerHTML = renderAdditives(analysis);
  elements.nutrition.innerHTML = renderNutrition(analysis.nutrition);
  elements.disclaimer.textContent = analysis.disclaimer || "";
}

export function renderBatchResult(data) {
  if (!data.found) {
    const suggestion = data.suggestion
      ? `<div class="batch-actions"><button class="sw-btn batch-suggest" type="button" data-code="${escapeHtml(data.suggestion)}">改查 ${escapeHtml(data.suggestion)}</button></div>`
      : "";
    return `<div class="batch-result is-notfound">
      <p class="batch-status">未查到这个批次</p>
      <p class="batch-message">${escapeHtml(data.message)}</p>
      ${suggestion}
      <p class="batch-foot">${BATCH_FOOTNOTE}</p>
    </div>`;
  }
  const record = data.record;
  const field = (label, key) => `<dt>${label}</dt><dd>${escapeHtml(record[key])}</dd>`;
  return `<div class="batch-result ${data.is_warning ? "is-warning" : "is-ok"}">
    <p class="batch-status">${data.is_warning ? "这个批次有预警" : "这个批次没有预警"}</p>
    <dl class="kv">
      ${field("批次号", "批次号")}
      ${field("食品名称", "食品名称")}
      ${field("生产日期", "生产日期")}
      ${field("出厂检验", "模拟出厂检验状态")}
      ${field("流通温控", "流通温控状态")}
    </dl>
    <p class="batch-foot">${BATCH_FOOTNOTE}</p>
  </div>`;
}

export function renderReferenceTables(additiveBody, batchBody) {
  additiveBody.innerHTML = ADDITIVES.map(
    (row) => `<tr>
      <td><strong>${escapeHtml(row["名称"])}</strong>${row["别名"] ? `<span class="alias">又名 ${escapeHtml(row["别名"])}</span>` : ""}</td>
      <td>${escapeHtml(row["功能"])}</td>
      <td><div>${escapeHtml(row["条款/附表"])}</div><div class="ref-scope">${escapeHtml(row["适用食品分类"])}</div></td>
    </tr>`
  ).join("");

  batchBody.innerHTML = BATCHES.map(
    (row) => `<tr>
      <td><button class="sw-text-btn ref-batch-jump" type="button" data-code="${escapeHtml(row["批次号"])}">${escapeHtml(row["批次号"])}</button></td>
      <td>${escapeHtml(row["食品名称"])}</td>
      <td>${escapeHtml(row["生产日期"])}</td>
      <td>${escapeHtml(row["模拟出厂检验状态"])}</td>
    </tr>`
  ).join("");
}
