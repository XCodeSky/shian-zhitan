import assert from "node:assert/strict";
import test from "node:test";
import { ADDITIVES } from "../src/shian/data.js";
import { analyzeLabel } from "../src/shian/engine.js";
import { buildGoalInsights, detectNetContent, getPortionConfig } from "../src/shian/insights.js";
import {
  compareMeasurements,
  parseNutrientMeasurement,
  scaleMeasurement,
  validateNutritionConsistency,
} from "../src/shian/nutrition-math.js";
import {
  buildInspectionGuide,
  computeMod1110CheckDigit,
  decodeScCode,
  DEMO_SC_SAMPLES,
  evaluateDirectExpiry,
  evaluateShelfLife,
  extractPackMetaFromText,
  SC_OFFICIAL_QUERY_URL,
  SC_PORTAL_FALLBACK_URL,
} from "../src/shian/packcheck.js";
import { renderInsights } from "../src/shian/render.js";
import { summarize } from "../src/shian/report.js";

test("1. 三氯蔗糖不误判为蔗糖，甜味剂与糖分准确分离，且无净含量不猜整瓶", () => {
  const text = "配料表：水、三氯蔗糖。营养成分表（每100毫升）：能量 0千焦，糖 0克，钠 25毫克。";
  const analysis = analyzeLabel(text, "text");
  assert.equal(analysis.ok, true);

  const insights = buildGoalInsights(analysis, { goal: "low-sugar", rawText: text });
  assert.deepEqual(insights.highlights.sugarSources, []);
  assert.deepEqual(insights.highlights.sweeteners, ["三氯蔗糖"]);
  assert.ok(insights.sugarBreakdown.nutritionSugar.startsWith("0克"));
  assert.equal(insights.sugarBreakdown.sugarSources.length, 0);
  assert.equal(insights.sugarBreakdown.sweeteners[0], "三氯蔗糖");

  // 无净含量：不猜 500mL，不出现整瓶预设，钠按原表每100mL显示 25 mg
  assert.equal(insights.portionConfig.confirmedNet, null);
  assert.equal(insights.portionConfig.netSource, "unknown");
  assert.equal(insights.portionConfig.presets.some((p) => p.label.includes("整瓶")), false);
  const sodiumMetric = insights.metrics.find((m) => m.label === "钠");
  assert.equal(sodiumMetric?.intake, "25 mg");
});

test("2. 别名「蔗糖素」命中甜味剂三氯蔗糖而非糖源蔗糖；普通蔗糖正确命中糖源", () => {
  const aliasText = "配料表：水、蔗糖素。营养成分表（每100毫升）：能量 0千焦，糖 0克，钠 10毫克。";
  const aliasAnalysis = analyzeLabel(aliasText, "text");
  const aliasInsights = buildGoalInsights(aliasAnalysis, { goal: "low-sugar", rawText: aliasText });
  assert.deepEqual(aliasInsights.highlights.sugarSources, []);
  assert.deepEqual(aliasInsights.highlights.sweeteners, ["三氯蔗糖"]);
  assert.ok(aliasInsights.sugarBreakdown.sweeteners[0].includes("蔗糖素"));

  const realSucroseText = "配料表：水、蔗糖、红茶。营养成分表（每100毫升）：能量 120千焦，糖 7克，钠 15毫克。";
  const realAnalysis = analyzeLabel(realSucroseText, "text");
  const realInsights = buildGoalInsights(realAnalysis, { goal: "low-sugar", rawText: realSucroseText });
  assert.deepEqual(realInsights.highlights.sugarSources, ["蔗糖"]);
  assert.deepEqual(realInsights.highlights.sweeteners, []);
});

test("3. 葡萄糖浆不重复拆成糖浆/葡萄糖，复合配料中的真实糖源被保留", () => {
  const text =
    "配料表：植脂末（葡萄糖浆、氢化植物油、酪蛋白酸钠）、白砂糖、速溶咖啡。营养成分表（每100克）：能量 1825千焦，糖 46.5克，钠 210毫克。";
  const analysis = analyzeLabel(text, "text");
  const insights = buildGoalInsights(analysis, { goal: "low-sugar", rawText: text });
  assert.deepEqual(insights.highlights.sugarSources, ["葡萄糖浆", "白砂糖"]);
  assert.equal(insights.highlights.sugarSources.includes("葡萄糖"), false);
  assert.equal(insights.highlights.sugarSources.includes("糖浆"), false);
  assert.ok(insights.sugarBreakdown.sugarSources.some((s) => s.includes("葡萄糖浆") && s.includes("植脂末")));
});

test("4. 加净含量 330 毫升或手动填 330 后，整瓶钠为 82.5 mg", () => {
  const baseText = "配料表：水、三氯蔗糖。营养成分表（每100毫升）：能量 0千焦，糖 0克，钠 25毫克。";
  const textWithNet = `净含量：330毫升\n${baseText}`;
  const analysisWithNet = analyzeLabel(textWithNet, "text");
  const insightsWithNet = buildGoalInsights(analysisWithNet, { goal: "low-sodium", rawText: textWithNet });
  assert.equal(insightsWithNet.portionConfig.confirmedNet, 330);
  assert.equal(insightsWithNet.portionConfig.netSource, "label");
  assert.equal(insightsWithNet.portionConfig.presets.some((p) => p.label.includes("整瓶（330 mL）")), true);
  assert.equal(insightsWithNet.metrics.find((m) => m.label === "钠")?.intake, "82.5 mg");

  // 手动输入 userNetContent=330
  const baseAnalysis = analyzeLabel(baseText, "text");
  const manualInsights = buildGoalInsights(baseAnalysis, {
    goal: "low-sodium",
    rawText: baseText,
    userNetContent: 330,
  });
  assert.equal(manualInsights.portionConfig.confirmedNet, 330);
  assert.equal(manualInsights.portionConfig.netSource, "user");
  assert.equal(manualInsights.metrics.find((m) => m.label === "钠")?.intake, "82.5 mg");
});

test("5. 不把「每份(2克)」当成净含量", () => {
  const text = "配料表：速溶咖啡、植脂末。营养成分表（每份 2克）：能量 30千焦，糖 0.5克，钠 5毫克。";
  const net = detectNetContent(text, "g");
  assert.equal(net.detected, false);
  assert.equal(net.amount, null);
  const analysis = analyzeLabel(text, "text");
  const cfg = getPortionConfig(analysis, text);
  assert.equal(cfg.confirmedNet, null);
  assert.equal(cfg.presets.some((p) => p.label.includes("整包")), false);
});

test("6. 摘要显示实际核对库条目数", () => {
  const text = "配料表：水、三氯蔗糖。营养成分表（每100毫升）：能量 0千焦，糖 0克，钠 25毫克。";
  const analysis = analyzeLabel(text, "text");
  const rows = summarize(analysis);
  const addRow = rows.find((r) => r.key === "additive");
  assert.ok(addRow?.parts[0]?.text.includes(`${ADDITIVES.length}`));
});

test("7. 糖与甜味剂卡片渲染回归：0g 与缺失糖两种情况均准确展示", () => {
  // 7a. 明细含 糖 0克 + 三氯蔗糖
  const zeroText = "配料表：水、三氯蔗糖。营养成分表（每100毫升）：能量 0千焦，糖 0克，钠 25毫克。";
  const zeroAnalysis = analyzeLabel(zeroText, "text");
  const boxZero = { innerHTML: "" };
  renderInsights(boxZero, zeroAnalysis, { goal: "overall", rawText: zeroText });
  assert.ok(boxZero.innerHTML.includes("0克（按 100 mL 计 标示 0 g）"));
  assert.equal(boxZero.innerHTML.includes("营养表未单列"), false);
  assert.ok(boxZero.innerHTML.includes("三氯蔗糖"));

  // 7b. 缺失糖行 + 三氯蔗糖
  const missingSugarText = "配料表：水、三氯蔗糖。营养成分表（每100毫升）：能量 0千焦，碳水化合物 1.2克，钠 25毫克。";
  const missingAnalysis = analyzeLabel(missingSugarText, "text");
  const boxMissing = { innerHTML: "" };
  renderInsights(boxMissing, missingAnalysis, { goal: "low-sugar", rawText: missingSugarText });
  assert.ok(boxMissing.innerHTML.includes("营养表未单列“糖”"));
  assert.ok(boxMissing.innerHTML.includes("三氯蔗糖"));
});

test("8. OCR 漏冒号「净含量330毫升」准确识别为 330mL，整瓶钠 82.5 mg", () => {
  const text = "净含量330毫升\n配料表：水、三氯蔗糖。营养成分表（每100毫升）：能量 0千焦，糖 0克，钠 25毫克。";
  const net = detectNetContent(text, "mL");
  assert.equal(net.detected, true);
  assert.equal(net.amount, 330);
  assert.equal(net.unit, "mL");
  const analysis = analyzeLabel(text, "text");
  const insights = buildGoalInsights(analysis, { goal: "low-sodium", rawText: text });
  assert.equal(insights.portionConfig.confirmedNet, 330);
  assert.equal(insights.metrics.find((m) => m.label === "钠")?.intake, "82.5 mg");
});

test("9. 多瓶装「净含量：330毫升×6」默认单瓶 330mL，1980mL 标为整箱/6瓶合计且绝不标整瓶", () => {
  const text = "净含量：330毫升×6\n配料表：水、三氯蔗糖。营养成分表（每100毫升）：能量 0千焦，糖 0克，钠 25毫克。";
  const net = detectNetContent(text, "mL");
  assert.equal(net.detected, true);
  assert.equal(net.amount, 330);
  assert.equal(net.unitAmount, 330);
  assert.equal(net.totalAmount, 1980);
  assert.equal(net.count, 6);
  assert.equal(net.isMultiPack, true);

  const analysis = analyzeLabel(text, "text");
  const insights = buildGoalInsights(analysis, { goal: "low-sodium", rawText: text });
  assert.equal(insights.portionConfig.defaultAmount, 330);
  assert.equal(insights.actualAmount, 330);
  assert.equal(insights.metrics.find((m) => m.label === "钠")?.intake, "82.5 mg");

  const labels = insights.portionConfig.presets.map((p) => p.label);
  assert.ok(labels.some((l) => l.includes("单瓶（330 mL）")));
  assert.ok(labels.some((l) => l.includes("整箱/6瓶合计（1980 mL）")));
  assert.equal(labels.some((l) => l.includes("整瓶（1980")), false);
});

test("10. 查到期：包装写了到期日优先、不从批号猜日期、起算口径与储存条件", () => {
  const today = new Date(2026, 11, 8); // 2026-12-08

  // 10a. 原样粘贴「保质期至：2026-12-20」
  const direct = evaluateDirectExpiry({
    expiryInput: "保质期至：2026-12-20",
    today,
    storageCondition: "置于阴凉干燥处避光保存",
  });
  assert.equal(direct.ok, true);
  assert.equal(direct.sourceBadge, "包装标注");
  assert.equal(direct.expiryDateText, "2026-12-20");
  assert.equal(direct.daysLeft, 12);
  assert.ok(direct.storageNote.includes("阴凉干燥处避光保存"));
  assert.equal(direct.storageNote.includes("确认色泽、气味正常后再食用"), false);

  // 10b. 普通批号绝不猜日期
  const fromBatch = evaluateDirectExpiry({ expiryInput: "生产批号：LOT-A260701", today });
  assert.equal(fromBatch.ok, false);
  assert.equal(fromBatch.rawInput, "生产批号：LOT-A260701");

  // 10c. 推算模式（起算口径 + 边界提示 + 删掉确认色泽气味文案）
  const boundary = evaluateShelfLife({ prodDate: "2026-11-09", durationValue: 30, durationUnit: "day", today });
  assert.equal(boundary.ok, true);
  assert.equal(boundary.sourceBadge, "推算");
  assert.equal(boundary.expiryDateText, "2026-12-09");
  assert.equal(boundary.inclusiveExpiryDateText, "2026-12-08");
  assert.ok(boundary.calcBasisText.includes("含生产当日"));
  assert.ok(boundary.boundaryNote.length > 0);
  assert.ok(boundary.storageNote.includes("未提取到储存条件"));
  assert.equal(boundary.storageNote.includes("确认色泽、气味正常后再食用"), false);

  const expired = evaluateShelfLife({ prodDate: "2026-01-01", durationValue: 180, durationUnit: "day", today });
  assert.equal(expired.ok, true);
  assert.equal(expired.status, "danger");
});

test("11. SC 编号 GB/T 17710 MOD 11,10 校验：演示号通过，任意改错一位必报校验码不匹配", () => {
  // 所有内置演示号均须通过 MOD 11,10 校验
  for (const sample of DEMO_SC_SAMPLES) {
    const res = decodeScCode(sample.code);
    assert.equal(res.ok, true, `演示号 ${sample.code} 应通过校验`);
    assert.equal(res.status, "valid");
    assert.ok(res.localScopeNotice.includes("仅在本地"));
  }

  // 针对第一个演示号，任意改错 14 位中的任意一位，都必须返回 checksum_error（绝不展示正常结果）
  const validCode = DEMO_SC_SAMPLES[0].code; // SC + 14 digits
  const digits = validCode.slice(2);
  for (let i = 0; i < 14; i += 1) {
    const wrongDigit = String((Number(digits[i]) + 1) % 10);
    const mutated = `SC${digits.slice(0, i)}${wrongDigit}${digits.slice(i + 1)}`;
    const badRes = decodeScCode(mutated);
    assert.equal(badRes.ok, false, `改错第 ${i + 1} 位 (${mutated}) 不应通过`);
    assert.equal(badRes.status, "checksum_error");
  }

  // 格式错误区分
  const fmtErr = decodeScCode("SC12345");
  assert.equal(fmtErr.ok, false);
  assert.equal(fmtErr.status, "format_error");
});

test("12. 抽检自查：受托生产企业与生产批号 LOT-A260701 独立提取与清单生成", () => {
  const sampleText = [
    "产品名称：低糖燕麦脆",
    "净含量：150克",
    "受托生产企业：浙江示例谷物食品有限公司",
    "生产日期：2026-07-01",
    "生产批号：LOT-A260701",
    "保质期至：2027-01-01",
    "储存条件：密封置于阴凉干燥处",
    `食品生产许可证编号：${DEMO_SC_SAMPLES[0].code}`,
  ].join("\n");

  const meta = extractPackMetaFromText(sampleText);
  assert.equal(meta.brandOrProduct, "低糖燕麦脆");
  assert.equal(meta.spec, "150克");
  assert.equal(meta.producer, "浙江示例谷物食品有限公司");
  assert.equal(meta.prodDate, "2026-07-01");
  assert.equal(meta.batchNo, "LOT-A260701");
  assert.equal(meta.expiryDate, "2027-01-01");
  assert.equal(meta.storageCondition, "密封置于阴凉干燥处");
  assert.equal(meta.scCode, DEMO_SC_SAMPLES[0].code);

  const guide = buildInspectionGuide({
    brandOrProduct: meta.brandOrProduct,
    spec: meta.spec,
    producer: meta.producer,
    prodDate: meta.prodDate,
    batchNo: meta.batchNo,
    scCode: meta.scCode,
  });
  assert.equal(guide.producer, "浙江示例谷物食品有限公司");
  assert.equal(guide.fields.find((f) => f.key === "batchNo")?.value, "LOT-A260701");
  assert.equal(guide.fields.find((f) => f.key === "prodDate")?.value, "2026-07-01");
  assert.equal(guide.fields.find((f) => f.key === "spec")?.value, "150克");
  assert.ok(guide.queries.some((q) => q.value.includes("浙江示例谷物食品有限公司")));
});

test("13. 原文多个不同到期日冲突阻断、同一日期重复放行、许可证直达子页", () => {
  const today = new Date(2026, 11, 8);

  // 13a. 两个不同明确到期日 -> 必须阻断，不输出 daysLeft，保留原文与候选
  const conflictText = "保质期至：2026-12-20；到期日：2026-12-01";
  const conflictRes = evaluateDirectExpiry({ expiryInput: conflictText, today });
  assert.equal(conflictRes.ok, false);
  assert.equal(conflictRes.status, "conflict");
  assert.equal(conflictRes.conflict, true);
  assert.equal(conflictRes.daysLeft, undefined);
  assert.equal(conflictRes.rawInput, conflictText);
  assert.deepEqual(
    conflictRes.candidates.map((c) => c.iso),
    ["2026-12-20", "2026-12-01"]
  );

  // OCR/标签预填也须保留冲突原文，不静默只取第一个
  const conflictMeta = extractPackMetaFromText(`产品名称：测试食品\n${conflictText}`);
  assert.equal(conflictMeta.expiryConflict, true);
  assert.equal(conflictMeta.expiryDate, "");
  assert.ok(conflictMeta.expiryRaw.includes("2026-12-20") && conflictMeta.expiryRaw.includes("2026-12-01"));

  // 13b. 同一日期重复出现 -> 视为一致，正常可用
  const dupSameRes = evaluateDirectExpiry({
    expiryInput: "保质期至：2026-12-20；有效期至：2026/12/20",
    today,
  });
  assert.equal(dupSameRes.ok, true);
  assert.equal(dupSameRes.sourceBadge, "包装标注");
  assert.equal(dupSameRes.expiryDateText, "2026-12-20");
  assert.equal(dupSameRes.daysLeft, 12);

  // 13c. 许可证官方直达子页与后备门户
  assert.equal(SC_OFFICIAL_QUERY_URL, "https://spaqjg.e-cqs.cn/spscxk/");
  assert.equal(SC_PORTAL_FALLBACK_URL, "https://zwfw.samr.gov.cn/scjg/wyc/");
});

test("14. 营养量纲换算、区间比较、500g/100mL冲突与行间矛盾校验", () => {
  // 0.2 g 钠 = 200 mg，与 150 mg 比较应为 150 mg 更低
  const naA = parseNutrientMeasurement("钠", "0.2克");
  const naB = parseNutrientMeasurement("钠", "150毫克");
  assert.equal(naA.canonicalAmount, 200);
  assert.equal(naA.canonicalUnit, "mg");
  const naCmp = compareMeasurements(naA, naB, "lower");
  assert.equal(naCmp.status, "separated");
  assert.equal(naCmp.winner, "b");
  assert.equal(naCmp.diff, 50);

  // 100 kcal = 418.4 kJ（不能换名为 100 kJ）
  const en = parseNutrientMeasurement("能量", "100千卡");
  assert.equal(en.canonicalUnit, "kJ");
  assert.equal(en.canonicalAmount, 418.4);

  // 糖 ＜0.5g/100mL × 500mL 保留为 < 2.5 g，区间重叠时不强排高低
  const ltSugar = parseNutrientMeasurement("糖", "＜0.5克");
  const scaledLt = scaleMeasurement(ltSugar, 5);
  assert.equal(scaledLt.formatted, "< 2.5 g");
  const exact1g = parseNutrientMeasurement("糖", "1.0克");
  const overlapCmp = compareMeasurements(scaledLt, exact1g, "lower");
  assert.equal(overlapCmp.status, "overlap");
  assert.equal(overlapCmp.comparable, false);

  // 净含量 500g 与营养表每 100mL 不可直接换算整包
  const mismatchText = "净含量：500克\n配料表：水。\n营养成分表（每100毫升）：能量 0千焦，糖 0克，钠 25毫克。";
  const mismatchAnalysis = analyzeLabel(mismatchText, "text");
  const cfg = getPortionConfig(mismatchAnalysis, mismatchText);
  assert.equal(cfg.confirmedNet, null);
  assert.equal(cfg.netUnitMismatch, true);

  // 糖 50g 但总碳水化合物 2g -> 矛盾校验触发
  const conflictNutr = validateNutritionConsistency([
    { item: "碳水化合物", value: "2克" },
    { item: "糖", value: "50克" },
  ]);
  assert.equal(conflictNutr.hasConflict, true);
  assert.ok(conflictNutr.conflictedItems.has("糖"));
});

test("15. 过敏原四级分类：植物奶油/蛋白粉/虾味香精入待核对、共用设备归可能含有、芝麻单列", () => {
  const text =
    "配料表：小麦粉、植物奶油、蛋白粉、虾味食用香精。\n致敏提示：本品由含有花生的设备生产；可能含有芝麻。";
  const res = analyzeLabel(text, "text");
  assert.equal(res.ok, true);
  // 明确含有只有含麸质谷物，不含乳/蛋/甲壳/花生
  assert.deepEqual(
    res.allergens.confirmed.map((x) => x.short),
    ["含麸质谷物"]
  );
  // 共用设备 -> 花生归入可能含有
  assert.ok(res.allergens.possible.some((x) => x.short === "花生"));
  // 植物奶油 / 蛋白粉 / 虾味食用香精 -> 来源待核对
  assert.equal(res.allergens.uncertain.length, 3);
  // 八类外芝麻单列
  assert.ok(res.allergens.other_declared.some((x) => x.name === "芝麻"));

  // 植物奶油（含酪蛋白酸钠）仍明确提示乳
  const dairyRes = analyzeLabel("配料表：植物奶油（含酪蛋白酸钠）。", "text");
  assert.ok(dairyRes.allergens.confirmed.some((x) => x.short === "乳"));
});

test("16. 到期日拒截断超长数字、SC 202/203 新类别与 GB 2760 关键修订校验", () => {
  const today = new Date(2026, 11, 8);
  assert.equal(evaluateDirectExpiry({ expiryInput: "保质期至：202612201", today }).ok, false);
  assert.equal(evaluateDirectExpiry({ expiryInput: "保质期至：2026-12-201", today }).ok, false);
  assert.equal(extractPackMetaFromText("保质期至：202612201").expiryDate, "");

  // SC 202 食品用香精 & 203 复配食品添加剂（用 MOD 11,10 合法末位）
  const sc202 = `SC2023301060012${computeMod1110CheckDigit("2023301060012")}`;
  const sc203 = `SC2033101150045${computeMod1110CheckDigit("2033101150045")}`;
  assert.equal(decodeScCode(sc202).categoryName, "食品用香精");
  assert.equal(decodeScCode(sc203).categoryName, "复配食品添加剂");

  // GB 2760 修订：亚硝酸钠 08.02.02 / 08.03.02；乳酸链球菌素排除 01.02.01；阿斯巴甜国标全称
  const nitrite = ADDITIVES.find((a) => a["名称"] === "亚硝酸钠");
  assert.ok(nitrite?.["适用食品分类"].includes("08.02.02 腌腊肉制品类"));
  assert.ok(nitrite?.["适用食品分类"].includes("08.03.02 熏、烧、烤肉类"));
  const nisin = ADDITIVES.find((a) => a["名称"] === "乳酸链球菌素");
  assert.ok(nisin?.["适用食品分类"].includes("排除 01.02.01 普通发酵乳"));
  const aspartame = ADDITIVES.find((a) => a["名称"] === "阿斯巴甜");
  assert.ok(aspartame?.["别名"].includes("天门冬酰苯丙氨酸甲酯"));
});

test("17. 小正数不显示为0、标示0不强排算差、以及 GB 2760-2024 官方修订校验", () => {
  // 17a. 糖 ＜0.01g × 2 与 × 0.01 均保留正的原精度，绝不显示成 < 0 g，且 isLabeledZero 仅来自原标签
  const tinyLt = parseNutrientMeasurement("糖", "＜0.01克");
  const scaledTiny = scaleMeasurement(tinyLt, 2);
  assert.equal(scaledTiny.formatted, "< 0.02 g");
  assert.equal(scaledTiny.max, 0.02);

  const microScaled = scaleMeasurement(tinyLt, 0.01);
  assert.equal(microScaled.max, 0.0001);
  assert.equal(microScaled.formatted, "< 0.0001 g");
  assert.equal(microScaled.isLabeledZero, false);

  const nanoScaled = scaleMeasurement(tinyLt, 0.0001);
  assert.ok(nanoScaled.max > 0);
  assert.equal(nanoScaled.formatted.includes("< 0 g"), false);
  assert.equal(nanoScaled.isLabeledZero, false);

  const tinyText = "净含量：200毫升\n配料表：水。\n营养成分表（每100毫升）：能量 0千焦，糖 ＜0.01克，钠 5毫克。";
  const tinyAnalysis = analyzeLabel(tinyText, "text");
  const tinyInsights = buildGoalInsights(tinyAnalysis, { goal: "low-sugar", rawText: tinyText });
  assert.equal(tinyInsights.metrics.find((m) => m.label === "糖")?.intake, "< 0.02 g");

  // 17b. 原表标示 0 与 0.2 克对比：不把标示 0 当作精确 0 排行或算差
  const zeroSugar = parseNutrientMeasurement("糖", "0克");
  const lowSugar = parseNutrientMeasurement("糖", "0.2克");
  assert.equal(zeroSugar.isLabeledZero, true);
  const zeroCmp = compareMeasurements(zeroSugar, lowSugar, "lower");
  assert.equal(zeroCmp.status, "labeled_zero");
  assert.equal(zeroCmp.comparable, false);
  assert.equal(zeroCmp.winner, null);
  assert.equal(zeroCmp.diff, null);

  // 17c. GB 2760-2024 官方 PDF 核对修订
  const nisin = ADDITIVES.find((a) => a["名称"] === "乳酸链球菌素");
  assert.ok(nisin?.["适用食品分类"].includes("14.0 饮料类（14.01 包装饮用水、14.02.01 果蔬汁（浆）、14.02.02 浓缩果蔬汁（浆）除外），0.2 g/kg（按即饮计）"));
  const stevia = ADDITIVES.find((a) => a["名称"] === "甜菊糖苷");
  assert.ok(stevia?.["适用食品分类"].includes("14.0 饮料类（14.01 包装饮用水、14.02.01 果蔬汁（浆）、14.02.02 浓缩果蔬汁（浆）除外），0.2 g/kg（以甜菊醇当量计、按即饮计）"));
  const iso = ADDITIVES.find((a) => a["名称"] === "D-异抗坏血酸钠");
  assert.equal(iso?.["功能"], "抗氧化剂、护色剂");
  assert.ok(iso?.["适用食品分类"].includes("1–62、64–68"));
  assert.ok(iso?.["适用食品分类"].includes("15.03.01 葡萄酒最大使用量 0.15 g/kg（以抗坏血酸计）"));
});
