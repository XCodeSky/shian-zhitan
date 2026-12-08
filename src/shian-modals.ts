// 食安智探弹窗内容：「包装核验与溯源」与「GB 2760 核对库」。
// 包装核验的预填来源由打开入口显式传入（PackContext），不再默认读单品工作台：
// 首页进入是空白查询；单品工作台进入用当前食品；双品对比进入由用户选 A 或 B；
// 三维档案带着演示批次号进入时直接定位到模拟批次页。

import { ADDITIVES, BATCHES } from "./shian/data.js";
import { queryBatch } from "./shian/engine.js";
import type { PackSource } from "./shian/food-session.js";
import {
  buildInspectionGuide,
  decodeScCode,
  DEMO_SC_SAMPLES,
  evaluateDirectExpiry,
  evaluateShelfLife,
  extractPackMetaFromText,
  SAMR_INSPECTION_URL,
  SC_OFFICIAL_QUERY_URL,
  SC_PORTAL_FALLBACK_URL,
  SC_RULE_REF_URL,
} from "./shian/packcheck.js";
import { escapeHtml, renderBatchResult, renderReferenceTables } from "./shian/render.js";

export type PackEntry = "home" | "workbench" | "compare" | "archive" | "ref";
export type PackTab = "shelf" | "sc" | "inspect" | "demo";

export type PackContext = {
  entry: PackEntry;
  sources: PackSource[];
  selected: string | null;
  batchCode?: string;
  initialTab?: PackTab;
};

function sourceText(context: PackContext, key: string | null) {
  return context.sources.find((source) => source.key === key)?.text ?? "";
}

function sourcePickerMarkup(context: PackContext) {
  if (!context.sources.length) return "";
  const buttons = context.sources
    .map(
      (source) =>
        `<button class="pc-source-btn" type="button" data-pc-source="${escapeHtml(source.key)}" aria-pressed="false">${escapeHtml(source.label)}<small>${escapeHtml(source.note)}</small></button>`,
    )
    .join("");
  return `
      <div class="pc-source" role="group" aria-label="自动填入">
        <span class="pc-source-label">自动填入</span>
        <div class="pc-source-options">
          ${buttons}
          <button class="pc-source-btn" type="button" data-pc-source="" aria-pressed="false">手动输入</button>
        </div>
        <p class="pc-source-status" id="pc-source-status" role="status"></p>
      </div>`;
}

/** 「包装核验与溯源」弹窗：查到期、SC 编号解读、抽检自查、模拟批次演示。 */
export function packCheckMarkup(context: PackContext) {
  const scSamplesHtml = DEMO_SC_SAMPLES.map(
    (s) =>
      `<button class="sw-text-btn" type="button" data-pc-sc-sample="${escapeHtml(s.code)}">${escapeHtml(s.code)}（${escapeHtml(s.label)}）</button>`
  ).join("");

  return `
    <h2 class="pc-modal-heading"><span class="pc-heading-en">PACKAGE CHECK</span><small class="pc-heading-cn">包装核验</small></h2>
    <div class="shian-tool-panel pc-panel-root">
      ${sourcePickerMarkup(context)}
      <div class="pc-tabs" role="tablist" aria-label="包装核验功能切换">
        <button class="pc-tab is-active" type="button" role="tab" aria-selected="true" data-pc-tab="shelf">查到期</button>
        <button class="pc-tab" type="button" role="tab" aria-selected="false" data-pc-tab="sc">SC 编号</button>
        <button class="pc-tab" type="button" role="tab" aria-selected="false" data-pc-tab="inspect">抽检自查</button>
        <button class="pc-tab" type="button" role="tab" aria-selected="false" data-pc-tab="demo">模拟批次（教学）</button>
      </div>

      <!-- Tab 1: 查到期（优先「包装写了到期日」，次选「只有生产日期和保质期」） -->
      <div class="pc-pane" data-pc-pane="shelf">
        <div class="pc-mode-switch" role="group" aria-label="到期日核验方式">
          <button class="pc-mode-btn is-active" type="button" data-pc-expiry-mode="direct" aria-pressed="true">包装写了到期日（优先）</button>
          <button class="pc-mode-btn" type="button" data-pc-expiry-mode="calc" aria-pressed="false">只有生产日期和保质期</button>
        </div>

        <!-- 1A. 包装写了到期日 -->
        <div class="pc-subpane" data-pc-expiry-pane="direct">
          <p class="pc-intro">直接输入或原样粘贴包装上的到期日（如<strong>保质期至：2026-12-20</strong>、<strong>有效期至：2026年12月20日</strong>）；不从普通批号猜日期。</p>
          <div class="shian-tool-search">
            <input id="pc-expiry-input" type="text" autocomplete="off" placeholder="如 保质期至：2026-12-20 或 20261220" />
            <button class="sw-btn sw-btn-solid" id="pc-expiry-btn" type="button">查到期</button>
          </div>
          <div class="sw-samples" style="margin:0;">
            <span>快速填入：</span>
            <button class="sw-text-btn" type="button" data-pc-direct-sample="保质期至：2026-12-20">保质期至：2026-12-20</button>
            <button class="sw-text-btn" type="button" data-pc-direct-sample="有效期至：2026-12-08">今日到期示例</button>
            <button class="sw-text-btn" type="button" data-pc-direct-sample="保质期到期日：2026-10-01">已过期示例</button>
          </div>
        </div>

        <!-- 1B. 只有生产日期和保质期 -->
        <div class="pc-subpane" data-pc-expiry-pane="calc" hidden>
          <p class="pc-intro">包装未写到期日时，输入<strong>生产日期</strong>与<strong>保质期</strong>推算到期日（结果显示起算口径，靠近边界请核实包装实物）。</p>
          <div class="pc-form-grid">
            <label class="pc-field">
              <span>生产日期（如 20260601）</span>
              <input id="pc-prod-date" type="text" autocomplete="off" placeholder="如 2026-06-01 或 20260601" />
            </label>
            <label class="pc-field">
              <span>保质期数值</span>
              <input id="pc-shelf-val" type="number" min="1" max="3650" step="1" placeholder="如 180 或 9" />
            </label>
            <label class="pc-field">
              <span>单位</span>
              <select id="pc-shelf-unit">
                <option value="day">天</option>
                <option value="month">个月</option>
                <option value="year">年</option>
              </select>
            </label>
            <div class="pc-field pc-field-btn">
              <button class="sw-btn sw-btn-solid" id="pc-shelf-btn" type="button">推算到期日</button>
            </div>
          </div>
          <div class="sw-samples" style="margin:0;">
            <span>快速试算：</span>
            <button class="sw-text-btn" type="button" data-pc-shelf-preset="boundary">起算边界示例（剩1天）</button>
            <button class="sw-text-btn" type="button" data-pc-shelf-preset="near">临期示例（9个月快到期）</button>
            <button class="sw-text-btn" type="button" data-pc-shelf-preset="fresh">新鲜示例（180天）</button>
            <button class="sw-text-btn" type="button" data-pc-shelf-preset="expired">已过期示例</button>
          </div>
        </div>

        <div id="pc-shelf-output"></div>
      </div>

      <!-- Tab 2: SC 食品生产许可证编号本地解读（GB/T 17710 MOD 11,10） -->
      <div class="pc-pane" data-pc-pane="sc" hidden>
        <p class="pc-intro">输入包装上的 14 位 <strong>SC 编号</strong>，按国家市场监管总局数据规范（GB/T 17710 MOD 11,10）在本地校验末位并解读品类与工厂所在地。</p>
        <div class="shian-tool-search">
          <input id="pc-sc-input" type="text" autocomplete="off" placeholder="输入 SC 编号，例如 ${escapeHtml(DEMO_SC_SAMPLES[0].code)}" />
          <button class="sw-btn sw-btn-solid" id="pc-sc-btn" type="button">编号解读</button>
        </div>
        <div class="sw-samples" style="margin:0;">
          <span>演示号码（已通过 MOD 11,10 校验）：</span>
          ${scSamplesHtml}
        </div>
        <div id="pc-sc-output"></div>
      </div>

      <!-- Tab 3: 官方抽检自查与直达指引 -->
      <div class="pc-pane" data-pc-pane="inspect" hidden>
        <p class="pc-intro">自动从当前标签/OCR 提取核对字段（生产日期与批号分开可编辑）。本工具仅在本地生成检索词，实际抽检结果需前往官方抽检页面核对。</p>
        <div class="pc-form-grid pc-form-grid-2">
          <label class="pc-field">
            <span>食品名称或品牌</span>
            <input id="pc-ins-name" type="text" autocomplete="off" placeholder="如 原味小麦饼干" />
          </label>
          <label class="pc-field">
            <span>规格 / 净含量</span>
            <input id="pc-ins-spec" type="text" autocomplete="off" placeholder="如 120克 或 330毫升" />
          </label>
          <label class="pc-field">
            <span>实际生产企业（含受托生产企业）</span>
            <input id="pc-ins-producer" type="text" autocomplete="off" placeholder="见包装“受托生产企业/生产者”" />
          </label>
          <label class="pc-field">
            <span>生产日期（独立可编辑）</span>
            <input id="pc-ins-date" type="text" autocomplete="off" placeholder="如 2026-06-01" />
          </label>
          <label class="pc-field">
            <span>生产批号（独立可编辑）</span>
            <input id="pc-ins-batch" type="text" autocomplete="off" placeholder="如 LOT-A260701" />
          </label>
          <label class="pc-field">
            <span>SC 编号（可选）</span>
            <input id="pc-ins-sc" type="text" autocomplete="off" placeholder="如 ${escapeHtml(DEMO_SC_SAMPLES[0].code)}" />
          </label>
        </div>
        <div class="sw-row pc-ins-primary-actions">
          <button class="sw-btn sw-btn-solid" id="pc-copy-producer-btn" type="button">复制生产企业名</button>
          <a class="sw-btn sw-btn-compare" href="${escapeHtml(SAMR_INSPECTION_URL)}" target="_blank" rel="noopener noreferrer">打开官方抽检系统 ↗</a>
          <button class="sw-btn" id="pc-ins-btn" type="button">更新核对清单</button>
        </div>
        <div id="pc-ins-output"></div>
      </div>

      <!-- Tab 4: 保留原 12 条模拟批次教学演示 -->
      <div class="pc-pane" data-pc-pane="demo" hidden>
        <div class="shian-demo-banner">
          <strong>教学演示专用：</strong>仅支持下方 ${BATCHES.length} 条虚构演示批次号（SP-20261101-01 至 12），用于演示食品流通批次检验与冷链预警流程，不代表真实市售商品。
        </div>
        <div class="shian-tool-search">
          <input id="modal-batch-input" type="text" autocomplete="off" placeholder="输入演示批次号，例如 SP-20261104-04" />
          <button class="sw-btn sw-btn-solid" id="modal-batch-btn" type="button">查询</button>
        </div>
        <div class="sw-samples" style="margin:0;">
          <span>示例：</span>
          <button class="sw-text-btn" type="button" data-batch-code="SP-20261104-04">SP-20261104-04（待复检）</button>
          <button class="sw-text-btn" type="button" data-batch-code="SP-20261109-09">SP-20261109-09（冷链预警）</button>
          <button class="sw-text-btn" type="button" data-batch-code="SP-20261101-01">SP-20261101-01（检验合格）</button>
          <button class="sw-text-btn" type="button" data-batch-code="SP-20261107-07">SP-20261107-07（即食鸡胸肉）</button>
          <button class="sw-text-btn" type="button" data-batch-code="SP-20261199-99">SP-20261199-99（不存在）</button>
        </div>
        <div id="modal-batch-output"></div>
      </div>
    </div>
    <div class="modal-bottom"><span>PACK CHECK · GB/T 17710 SC · SAMR TRACE</span><span>LOCAL VERIFY <i>●</i> READY</span></div>
  `;
}

export function bindPackCheck(root: HTMLElement, context: PackContext) {
  const tabs = [...root.querySelectorAll<HTMLButtonElement>("[data-pc-tab]")];
  const panes = [...root.querySelectorAll<HTMLElement>("[data-pc-pane]")];

  const activateTab = (tabId: string) => {
    for (const t of tabs) {
      const active = t.dataset.pcTab === tabId;
      t.classList.toggle("is-active", active);
      t.setAttribute("aria-selected", String(active));
    }
    for (const p of panes) {
      p.hidden = p.dataset.pcPane !== tabId;
    }
  };

  for (const t of tabs) {
    t.addEventListener("click", () => {
      if (t.dataset.pcTab) activateTab(t.dataset.pcTab);
    });
  }

  // 预填来源由打开入口决定（见 PackContext）；切换来源时整张表重新填写，不残留上一款的数据。
  let selectedKey: string | null = context.selected;
  // 双品对比里 A、B 都有内容时先不替用户选，两个按钮都不按下，等用户明确点选。
  let undecided = selectedKey === null && context.entry === "compare" && context.sources.length > 1;
  let meta = extractPackMetaFromText(sourceText(context, selectedKey));

  // 1. 查到期（优先「包装写了到期日」，次选「只有生产日期和保质期」）
  const expiryModeBtns = [...root.querySelectorAll<HTMLButtonElement>("[data-pc-expiry-mode]")];
  const expiryPanes = [...root.querySelectorAll<HTMLElement>("[data-pc-expiry-pane]")];
  const expiryInput = root.querySelector<HTMLInputElement>("#pc-expiry-input");
  const expiryBtn = root.querySelector<HTMLButtonElement>("#pc-expiry-btn");
  const prodInput = root.querySelector<HTMLInputElement>("#pc-prod-date");
  const shelfValInput = root.querySelector<HTMLInputElement>("#pc-shelf-val");
  const shelfUnitSelect = root.querySelector<HTMLSelectElement>("#pc-shelf-unit");
  const shelfBtn = root.querySelector<HTMLButtonElement>("#pc-shelf-btn");
  const shelfOutput = root.querySelector<HTMLElement>("#pc-shelf-output");

  const setExpiryMode = (mode: "direct" | "calc") => {
    for (const b of expiryModeBtns) {
      const active = b.dataset.pcExpiryMode === mode;
      b.classList.toggle("is-active", active);
      b.setAttribute("aria-pressed", String(active));
    }
    for (const p of expiryPanes) {
      p.hidden = p.dataset.pcExpiryPane !== mode;
    }
  };

  for (const b of expiryModeBtns) {
    b.addEventListener("click", () => {
      const m = b.dataset.pcExpiryMode === "calc" ? "calc" : "direct";
      setExpiryMode(m);
    });
  }

  const runDirectExpiry = (rawOverride?: string) => {
    if (!expiryInput || !shelfOutput) return;
    if (rawOverride !== undefined) expiryInput.value = rawOverride;
    const calcRef =
      prodInput?.value && shelfValInput?.value
        ? evaluateShelfLife({
            prodDate: prodInput.value,
            durationValue: shelfValInput.value,
            durationUnit: shelfUnitSelect?.value || "day",
            storageCondition: meta.storageCondition,
          })
        : null;
    const res = evaluateDirectExpiry({
      expiryInput: expiryInput.value,
      storageCondition: meta.storageCondition,
      calcReference: calcRef,
    });
    if (!res.ok) {
      const candidatesHtml =
        res.conflict && Array.isArray(res.candidates) && res.candidates.length
          ? `<div class="sw-row" style="margin-top:4px;">
              ${res.candidates
                .map(
                  (c: any) =>
                    `<button class="sw-btn sw-btn-solid" type="button" data-pc-direct-sample="${escapeHtml(c.matchedText)}">确认按 ${escapeHtml(c.iso)}（${escapeHtml(c.matchedText)}）</button>`
                )
                .join("")}
            </div>`
          : "";
      shelfOutput.innerHTML = `
        <div class="pc-card is-warn">
          <div class="pc-card-head">
            <span class="pc-badge is-warn">${res.conflict ? "日期冲突 · 待确认" : "待核对"}</span>
            <strong class="pc-card-title">${escapeHtml(res.error)}</strong>
          </div>
          ${res.rawInput ? `<p class="pc-raw-echo">相关原文：<code>${escapeHtml(res.rawInput)}</code></p>` : ""}
          ${candidatesHtml}
        </div>
      `;
      return;
    }
    shelfOutput.innerHTML = `
      <div class="pc-card is-${escapeHtml(res.status)}">
        <div class="pc-card-head">
          <span class="pc-source-tag is-direct">${escapeHtml(res.sourceBadge)}</span>
          <span class="pc-badge is-${escapeHtml(res.status)}">${escapeHtml(res.badge)}</span>
          <strong class="pc-card-title">${escapeHtml(res.headline)}</strong>
        </div>
        ${res.conflictNote ? `<p class="pc-warn-line">${escapeHtml(res.conflictNote)}</p>` : ""}
        ${res.boundaryNote ? `<p class="pc-boundary-note">${escapeHtml(res.boundaryNote)}</p>` : ""}
        <dl class="kv">
          <dt>结果来源</dt><dd><strong>${escapeHtml(res.sourceBadge)}</strong>（直接日期优先）</dd>
          <dt>到期日期</dt><dd><strong>${escapeHtml(res.expiryDateText)}</strong></dd>
          ${res.matchedText && res.matchedText !== res.expiryDateText ? `<dt>命中原文</dt><dd>${escapeHtml(res.matchedText)}</dd>` : ""}
          <dt>储存条件</dt><dd>${escapeHtml(res.storageNote)}</dd>
        </dl>
      </div>
    `;
  };

  const runShelfCalc = () => {
    if (!prodInput || !shelfValInput || !shelfUnitSelect || !shelfOutput) return;
    const res = evaluateShelfLife({
      prodDate: prodInput.value,
      durationValue: shelfValInput.value,
      durationUnit: shelfUnitSelect.value,
      storageCondition: meta.storageCondition,
    });
    if (!res.ok) {
      const candidatesHtml =
        res.conflict && Array.isArray(res.candidates) && res.candidates.length
          ? `<div class="sw-row" style="margin-top:4px;">
              ${res.candidates
                .map(
                  (c: any) =>
                    `<button class="sw-btn sw-btn-solid" type="button" data-pc-direct-sample="${escapeHtml(c.matchedText)}">确认按 ${escapeHtml(c.iso)}（${escapeHtml(c.matchedText)}）</button>`
                )
                .join("")}
            </div>`
          : "";
      shelfOutput.innerHTML = `
        <div class="pc-card is-warn">
          <div class="pc-card-head">
            <span class="pc-badge is-warn">${res.conflict ? "日期冲突 · 待确认" : "待核对"}</span>
            <strong class="pc-card-title">${escapeHtml(res.error)}</strong>
          </div>
          ${res.rawInput ? `<p class="pc-raw-echo">相关原文：<code>${escapeHtml(res.rawInput)}</code></p>` : ""}
          ${candidatesHtml}
        </div>
      `;
      return;
    }
    shelfOutput.innerHTML = `
      <div class="pc-card is-${escapeHtml(res.status)}">
        <div class="pc-card-head">
          <span class="pc-source-tag is-calc">${escapeHtml(res.sourceBadge)}</span>
          <span class="pc-badge is-${escapeHtml(res.status)}">${escapeHtml(res.badge)}</span>
          <strong class="pc-card-title">${escapeHtml(res.headline)}</strong>
        </div>
        ${res.boundaryNote ? `<p class="pc-boundary-note">${escapeHtml(res.boundaryNote)}</p>` : ""}
        <dl class="kv">
          <dt>结果来源</dt><dd><strong>${escapeHtml(res.sourceBadge)}</strong>（由生产日期与保质期计算）</dd>
          <dt>生产日期</dt><dd>${escapeHtml(res.prodDateText)}</dd>
          <dt>标注保质期</dt><dd>${escapeHtml(res.durationText)}（共 ${res.totalDays} 天）</dd>
          <dt>推算到期日</dt><dd><strong>${escapeHtml(res.expiryDateText)}</strong>（含当日口径：${escapeHtml(res.inclusiveExpiryDateText)}）</dd>
          <dt>起算口径</dt><dd>${escapeHtml(res.calcBasisText)} <a href="${escapeHtml(res.calcBasisRefUrl)}" target="_blank" rel="noopener noreferrer">起算说明参考 ↗</a></dd>
          <dt>储存条件</dt><dd>${escapeHtml(res.storageNote)}</dd>
        </dl>
      </div>
    `;
  };

  expiryBtn?.addEventListener("click", () => runDirectExpiry());
  expiryInput?.addEventListener("keydown", (e) => {
    if (e.key === "Enter") runDirectExpiry();
  });
  shelfBtn?.addEventListener("click", runShelfCalc);
  prodInput?.addEventListener("keydown", (e) => {
    if (e.key === "Enter") runShelfCalc();
  });
  shelfValInput?.addEventListener("keydown", (e) => {
    if (e.key === "Enter") runShelfCalc();
  });

  // 2. SC 编号本地解读（GB/T 17710 MOD 11,10）
  const scInput = root.querySelector<HTMLInputElement>("#pc-sc-input");
  const scBtn = root.querySelector<HTMLButtonElement>("#pc-sc-btn");
  const scOutput = root.querySelector<HTMLElement>("#pc-sc-output");

  const runSc = (code?: string) => {
    if (!scInput || !scOutput) return;
    if (code !== undefined) scInput.value = code;
    const res = decodeScCode(scInput.value);
    if (!res.ok) {
      const isChecksum = res.status === "checksum_error";
      scOutput.innerHTML = `
        <div class="pc-card is-danger">
          <div class="pc-card-head">
            <span class="pc-badge is-danger">${isChecksum ? "校验码不匹配" : "格式错误"}</span>
            <strong class="pc-card-title">${isChecksum ? `${escapeHtml(res.formatted)} 未通过 GB/T 17710 校验` : "编号格式不符合规范"}</strong>
          </div>
          <p class="pc-warn-line">${escapeHtml(res.error)}</p>
          ${res.rawInput ? `<p class="pc-raw-echo">输入原文：<code>${escapeHtml(res.rawInput)}</code></p>` : ""}
          <div class="sw-row" style="margin-top:4px;">
            <a class="sw-btn" href="${escapeHtml(SC_OFFICIAL_QUERY_URL)}" target="_blank" rel="noopener noreferrer">到官方查许可证 ↗</a>
            <a class="sw-text-btn" href="${escapeHtml(SC_PORTAL_FALLBACK_URL)}" target="_blank" rel="noopener noreferrer">政务门户（后备）↗</a>
            <a class="sw-text-btn" href="${escapeHtml(SC_RULE_REF_URL)}" target="_blank" rel="noopener noreferrer">查看 GB/T 17710 编码规则 ↗</a>
          </div>
        </div>
      `;
      return;
    }

    const warnHtml = res.warnings.length
      ? `<p class="pc-warn-line">${escapeHtml(res.warnings.join(" "))}</p>`
      : "";
    scOutput.innerHTML = `
      <div class="pc-card ${res.hasWarning ? "is-warn" : "is-ok"}">
        <div class="pc-local-notice">${escapeHtml(res.localScopeNotice)}</div>
        <div class="pc-card-head">
          <span class="pc-badge ${res.hasWarning ? "is-warn" : "is-ok"}">${res.hasWarning ? "本地校验通过（请核对码段）" : "本地编号解读"}</span>
          <strong class="pc-card-title">${escapeHtml(res.formatted)} · ${escapeHtml(res.categoryName)}</strong>
        </div>
        ${warnHtml}
        <dl class="kv">
          <dt>食品大类（1–3位）</dt><dd>${escapeHtml(res.categoryCode)} · ${escapeHtml(res.categoryName)}</dd>
          <dt>工厂所在地（4–9位）</dt><dd>${escapeHtml(res.originText)}</dd>
          <dt>顺序码（10–13位）</dt><dd>${escapeHtml(res.seqCode)}</dd>
          <dt>末位校验码（第14位）</dt><dd>${escapeHtml(res.checkDigit)}（通过 GB/T 17710 MOD 11,10 校验）</dd>
        </dl>
        <div class="sw-row" style="margin-top:4px;">
          <a class="sw-btn sw-btn-solid" href="${escapeHtml(SC_OFFICIAL_QUERY_URL)}" target="_blank" rel="noopener noreferrer">到官方查许可证 ↗</a>
          <a class="sw-text-btn" href="${escapeHtml(SC_PORTAL_FALLBACK_URL)}" target="_blank" rel="noopener noreferrer">政务门户（后备）↗</a>
          <a class="sw-text-btn" href="${escapeHtml(SC_RULE_REF_URL)}" target="_blank" rel="noopener noreferrer">编码规则（附录 A.2.4）↗</a>
        </div>
        <p class="pc-card-foot">直达「食品生产许可获证企业信息查询平台」按省份核对获证企业名称、生产地址与有效期（若直达页暂时不可访问，可走后备政务门户）。</p>
      </div>
    `;
  };

  scBtn?.addEventListener("click", () => runSc());
  scInput?.addEventListener("keydown", (e) => {
    if (e.key === "Enter") runSc();
  });

  // 3. 官方抽检自查与指引（生产日期与批号分开、受托生产企业预填、主操作置顶）
  const insName = root.querySelector<HTMLInputElement>("#pc-ins-name");
  const insSpec = root.querySelector<HTMLInputElement>("#pc-ins-spec");
  const insProducer = root.querySelector<HTMLInputElement>("#pc-ins-producer");
  const insDate = root.querySelector<HTMLInputElement>("#pc-ins-date");
  const insBatch = root.querySelector<HTMLInputElement>("#pc-ins-batch");
  const insSc = root.querySelector<HTMLInputElement>("#pc-ins-sc");
  const insBtn = root.querySelector<HTMLButtonElement>("#pc-ins-btn");
  const copyProducerBtn = root.querySelector<HTMLButtonElement>("#pc-copy-producer-btn");
  const insOutput = root.querySelector<HTMLElement>("#pc-ins-output");

  const runInspect = () => {
    if (!insOutput) return;
    const guide = buildInspectionGuide({
      brandOrProduct: insName?.value || "",
      spec: insSpec?.value || "",
      producer: insProducer?.value || "",
      prodDate: insDate?.value || "",
      batchNo: insBatch?.value || "",
      scCode: insSc?.value || "",
    });

    if (copyProducerBtn) {
      copyProducerBtn.disabled = !guide.producer;
      copyProducerBtn.textContent = guide.producer ? "复制生产企业名" : "复制生产企业名（待填写）";
    }

    const fieldsGridHtml = `<div class="pc-check-grid">
      ${guide.fields
        .map(
          (f: any) => `<div class="pc-check-cell${f.missing ? " is-missing" : ""}">
            <span class="pc-check-label">${escapeHtml(f.label)}</span>
            <strong class="pc-check-val">${f.missing ? "未提取到，请在上方补填" : escapeHtml(f.value)}</strong>
          </div>`
        )
        .join("")}
    </div>`;

    const queriesHtml = guide.queries.length
      ? `<div class="pc-query-list">
          ${guide.queries
            .map(
              (q: any) => `<div class="pc-query-row">
                <span class="pc-query-label">${escapeHtml(q.label)}</span>
                <code class="pc-query-val">${escapeHtml(q.value)}</code>
                <button class="sw-text-btn" type="button" data-pc-copy="${escapeHtml(q.value)}">复制</button>
              </div>`
            )
            .join("")}
        </div>`
      : `<p class="pc-card-foot">填入上方任意一项（如品名或生产企业名）后，这里会生成可直接复制粘贴到官方抽检系统的检索词。</p>`;

    const linksHtml = guide.links
      .map(
        (item: any) => `<a class="pc-link-card" href="${escapeHtml(item.url)}" target="_blank" rel="noopener noreferrer">
          <strong>${escapeHtml(item.name)} ↗</strong>
          <span>${escapeHtml(item.desc)}</span>
        </a>`
      )
      .join("");

    insOutput.innerHTML = `
      <div class="pc-card is-ok">
        <div class="pc-local-notice">说明：本工具仅在本地生成核对清单与检索词，抽检结果需前往官方抽检页面核对。</div>
        ${guide.scSummary ? `<p class="pc-sc-inline">已关联 SC 编号：<strong>${escapeHtml(guide.scSummary)}</strong></p>` : ""}
        ${fieldsGridHtml}
        ${queriesHtml}
        <ol class="pc-steps">
          ${guide.checklist.map((step: string) => `<li>${escapeHtml(step)}</li>`).join("")}
        </ol>
        <div class="pc-links">${linksHtml}</div>
      </div>
    `;
  };

  insBtn?.addEventListener("click", runInspect);
  for (const el of [insName, insSpec, insProducer, insDate, insBatch, insSc]) {
    el?.addEventListener("change", runInspect);
  }
  copyProducerBtn?.addEventListener("click", () => {
    const val = insProducer?.value.trim() || "";
    if (!val) return;
    void navigator.clipboard?.writeText(val).catch(() => {});
    copyProducerBtn.textContent = "已复制生产企业名";
    setTimeout(() => {
      copyProducerBtn.textContent = "复制生产企业名";
    }, 1400);
  });

  // 4. 原 12 条模拟批次教学演示
  const input = root.querySelector<HTMLInputElement>("#modal-batch-input");
  const btn = root.querySelector<HTMLButtonElement>("#modal-batch-btn");
  const output = root.querySelector<HTMLElement>("#modal-batch-output");

  const runBatch = (code?: string) => {
    if (!input || !output) return;
    const val = (code ?? input.value).trim();
    input.value = val;
    if (!val) {
      output.innerHTML = `<p class="sw-status">请输入演示批次号或点击上方示例。</p>`;
      return;
    }
    output.innerHTML = renderBatchResult(queryBatch(val));
  };

  btn?.addEventListener("click", () => runBatch());
  input?.addEventListener("keydown", (e) => {
    if (e.key === "Enter") runBatch();
  });

  // 统一事件委托：直接到期示例 / 推算试算 / SC示例 / 复制检索词 / 模拟批次示例
  root.addEventListener("click", (e) => {
    const target = e.target as Element;

    const directSample = target.closest<HTMLElement>("[data-pc-direct-sample]");
    if (directSample?.dataset.pcDirectSample) {
      setExpiryMode("direct");
      runDirectExpiry(directSample.dataset.pcDirectSample);
      return;
    }

    const shelfPreset = target.closest<HTMLElement>("[data-pc-shelf-preset]");
    if (shelfPreset && prodInput && shelfValInput && shelfUnitSelect) {
      const kind = shelfPreset.dataset.pcShelfPreset;
      const now = new Date();
      const fmt = (d: Date) =>
        `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
      if (kind === "boundary") {
        const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 29);
        prodInput.value = fmt(d);
        shelfValInput.value = "30";
        shelfUnitSelect.value = "day";
      } else if (kind === "near") {
        const d = new Date(now.getFullYear(), now.getMonth() - 9, now.getDate() + 10);
        prodInput.value = fmt(d);
        shelfValInput.value = "9";
        shelfUnitSelect.value = "month";
      } else if (kind === "fresh") {
        const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 30);
        prodInput.value = fmt(d);
        shelfValInput.value = "180";
        shelfUnitSelect.value = "day";
      } else if (kind === "expired") {
        const d = new Date(now.getFullYear(), now.getMonth() - 7, now.getDate());
        prodInput.value = fmt(d);
        shelfValInput.value = "180";
        shelfUnitSelect.value = "day";
      }
      setExpiryMode("calc");
      runShelfCalc();
      return;
    }

    const scSample = target.closest<HTMLElement>("[data-pc-sc-sample]");
    if (scSample?.dataset.pcScSample) {
      runSc(scSample.dataset.pcScSample);
      return;
    }

    const copyBtn = target.closest<HTMLButtonElement>("[data-pc-copy]");
    if (copyBtn?.dataset.pcCopy) {
      const val = copyBtn.dataset.pcCopy;
      void navigator.clipboard?.writeText(val).catch(() => {});
      const prev = copyBtn.textContent;
      copyBtn.textContent = "已复制";
      setTimeout(() => {
        copyBtn.textContent = prev || "复制";
      }, 1400);
      return;
    }

    const preset = target.closest<HTMLElement>("[data-batch-code]");
    if (preset) runBatch(preset.dataset.batchCode);
    const suggest = target.closest<HTMLElement>(".batch-suggest");
    if (suggest) runBatch(suggest.dataset.code);
  });

  // 按当前来源重新填写整张表：先全部清空，再写入从标签里提取到的字段。
  const sourceStatus = root.querySelector<HTMLElement>("#pc-source-status");
  const applyPrefill = () => {
    for (const field of [expiryInput, prodInput, shelfValInput, scInput, insName, insSpec, insProducer, insDate, insBatch, insSc]) {
      if (field) field.value = "";
    }
    if (shelfUnitSelect) shelfUnitSelect.value = "day";
    if (shelfOutput) shelfOutput.innerHTML = "";
    if (scOutput) scOutput.innerHTML = "";

    if (meta.prodDate && prodInput) prodInput.value = meta.prodDate;
    if (meta.durationValue && shelfValInput) shelfValInput.value = meta.durationValue;
    if (meta.durationUnit && shelfUnitSelect) shelfUnitSelect.value = meta.durationUnit;
    if ((meta.expiryRaw || meta.expiryDate) && expiryInput) {
      expiryInput.value = meta.expiryRaw || meta.expiryDate;
      setExpiryMode("direct");
      runDirectExpiry();
    } else if (meta.prodDate && meta.durationValue) {
      setExpiryMode("calc");
      runShelfCalc();
    } else {
      setExpiryMode("direct");
    }
    if (meta.scCode && scInput) runSc(meta.scCode);
    if (meta.brandOrProduct && insName) insName.value = meta.brandOrProduct;
    if (meta.spec && insSpec) insSpec.value = meta.spec;
    if (meta.producer && insProducer) insProducer.value = meta.producer;
    if (meta.prodDate && insDate) insDate.value = meta.prodDate;
    if (meta.batchNo && insBatch) insBatch.value = meta.batchNo;
    if (meta.scCode && insSc) insSc.value = meta.scCode;
    runInspect();
  };

  const syncSourcePicker = () => {
    for (const button of root.querySelectorAll<HTMLButtonElement>("[data-pc-source]")) {
      const key = button.dataset.pcSource || null;
      const pressed = !undecided && key === selectedKey;
      button.setAttribute("aria-pressed", String(pressed));
      button.classList.toggle("is-active", pressed);
    }
    if (!sourceStatus) return;
    const source = context.sources.find((item) => item.key === selectedKey);
    sourceStatus.textContent = undecided
      ? "可以选一款食品自动填入，或选择手动输入。"
      : source
        ? `已用「${source.label}」的标签自动填入，下面的内容都可以修改。${source.note === "已确认" ? "" : "这段文字还没核对，请留意日期和编号是否识别正确。"}`
        : "手动输入，没有带入任何食品的标签。";
  };

  root.addEventListener("click", (event) => {
    const button = (event.target as Element).closest<HTMLButtonElement>("[data-pc-source]");
    if (!button) return;
    selectedKey = button.dataset.pcSource || null;
    undecided = false;
    meta = extractPackMetaFromText(sourceText(context, selectedKey));
    applyPrefill();
    syncSourcePicker();
  });

  applyPrefill();
  syncSourcePicker();

  // 从三维档案或核对库带着演示批次号进入：切到教学演示页并直接查询。
  if (context.batchCode) {
    activateTab("demo");
    runBatch(context.batchCode);
  } else if (context.initialTab) {
    activateTab(context.initialTab);
  }
}

/** 渲染切换页面内的「GB 2760 核对库」弹窗内容 */
export function refModalMarkup() {
  const categories = ["全部", "防腐剂", "甜味剂", "抗氧化剂", "酸度调节剂", "增稠剂", "乳化剂", "着色剂", "增味剂", "膨松剂"];
  return `
    <h2>GB 2760 LEDGER<small>食品添加剂与模拟批次核对库</small></h2>
    <div class="shian-tool-panel">
      <div class="shian-tool-search">
        <input id="modal-ref-search" type="search" autocomplete="off" placeholder="搜索 ${ADDITIVES.length} 种添加剂名称、别名、功能或条款" />
      </div>
      <div class="shian-ref-filters" id="modal-ref-filters" role="group" aria-label="按功能分类筛选">
        ${categories.map((cat, idx) => `<button type="button" class="shian-ref-chip${idx === 0 ? " is-active" : ""}" data-ref-cat="${cat === "全部" ? "" : cat}">${cat}</button>`).join("")}
        <span class="shian-ref-count" id="modal-ref-count">共 ${ADDITIVES.length} 条</span>
      </div>
      <table class="shian-tool-table">
        <thead><tr><th>名称</th><th>功能</th><th>GB 2760-2024 条款与适用举例</th></tr></thead>
        <tbody id="modal-ref-additives"></tbody>
      </table>
      <h3 style="margin:12px 0 0;font-size:14px;letter-spacing:0.06em;">模拟批次台账（${BATCHES.length} 条 · 点击批次号直接查询）</h3>
      <table class="shian-tool-table">
        <thead><tr><th>批次号</th><th>食品名称</th><th>生产日期</th><th>检验状态</th></tr></thead>
        <tbody id="modal-ref-batches"></tbody>
      </table>
    </div>
    <div class="modal-bottom"><span>GB 2760-2024 · ${ADDITIVES.length} ADDITIVES / ${BATCHES.length} BATCHES</span><span>FOOD SAFETY DATABASE <i>●</i> READY</span></div>
  `;
}

export function bindRefModal(root: HTMLElement, onJumpBatch: (code: string) => void, initialQuery = "") {
  const addBody = root.querySelector<HTMLElement>("#modal-ref-additives");
  const batchBody = root.querySelector<HTMLElement>("#modal-ref-batches");
  const search = root.querySelector<HTMLInputElement>("#modal-ref-search");
  const filterWrap = root.querySelector<HTMLElement>("#modal-ref-filters");
  const countEl = root.querySelector<HTMLElement>("#modal-ref-count");
  if (!addBody || !batchBody) return;

  renderReferenceTables(addBody, batchBody);
  const rows = [...addBody.querySelectorAll("tr")];
  let activeCat = "";

  const applyFilter = () => {
    const q = (search?.value ?? "").normalize("NFKC").trim().toLowerCase();
    let visible = 0;
    for (const row of rows) {
      const text = (row.textContent ?? "").normalize("NFKC").toLowerCase();
      const fnCell = (row.children[1]?.textContent ?? "").normalize("NFKC").toLowerCase();
      const matchQuery = !q || text.includes(q);
      const matchCat = !activeCat || fnCell.includes(activeCat.toLowerCase());
      const show = matchQuery && matchCat;
      row.hidden = !show;
      if (show) visible += 1;
    }
    if (countEl) countEl.textContent = `显示 ${visible} / ${rows.length} 条`;
  };

  search?.addEventListener("input", applyFilter);
  if (initialQuery && search) {
    search.value = initialQuery;
    applyFilter();
  }

  filterWrap?.addEventListener("click", (e) => {
    const chip = (e.target as Element).closest<HTMLButtonElement>("[data-ref-cat]");
    if (!chip) return;
    activeCat = chip.dataset.refCat ?? "";
    for (const btn of filterWrap.querySelectorAll<HTMLButtonElement>("[data-ref-cat]")) {
      btn.classList.toggle("is-active", btn === chip);
    }
    applyFilter();
  });

  batchBody.addEventListener("click", (e) => {
    const jump = (e.target as Element).closest<HTMLElement>(".ref-batch-jump");
    if (jump?.dataset.code) onJumpBatch(jump.dataset.code);
  });
}
