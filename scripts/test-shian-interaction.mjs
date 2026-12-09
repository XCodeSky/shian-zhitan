// 交互状态回归：食品记录、识别任务归属、A/B 交换与清空、报告过期、包装核验来源、导出口径。
// 运行：node --test scripts/test-shian-interaction.mjs
import assert from "node:assert/strict";
import test from "node:test";
import { analyzeLabel } from "../src/shian/engine.js";
import {
  applyRecognizedText,
  confirmDraft,
  createBoard,
  createFood,
  defaultPackSource,
  extractFoodName,
  foodStage,
  issueTicket,
  mergeRecognizedText,
  packSource,
  releasePhoto,
  replaceSlot,
  setUserNet,
  slotOf,
  swapBoard,
  ticketIsCurrent,
} from "../src/shian/food-session.js";
import { buildGoalInsights, getPortionConfig, resolveNetContent } from "../src/shian/insights.js";
import { compareMeasurements, parseNutrientMeasurement } from "../src/shian/nutrition-math.js";
import { decodeScCode, evaluateShelfLife, extractPackMetaFromText } from "../src/shian/packcheck.js";
import { createOcrQueue, OcrCancelledError, OcrTimeoutError } from "../src/shian/ocr-queue.js";
import { buildPortionReportSection, buildReportText } from "../src/shian/report.js";

const COLA =
  "产品名称：无糖碳酸可乐饮料（净含量：500毫升）\n配料表：水、二氧化碳。\n营养成分表（每100毫升）：能量 0千焦，糖 0克，钠 12毫克。";
const YOGURT =
  "产品名称：风味低温酸奶（净含量：180克）\n配料表：生牛乳、白砂糖。\n致敏提示：含有乳及乳制品。\n营养成分表（每100克）：能量 395千焦，糖 9.2克，钠 62毫克。";

function confirm(food) {
  const mode = food.ocrUsed ? "ocr" : "text";
  const analysis = analyzeLabel(food.draft, mode);
  assert.equal(analysis.ok, true, analysis.error);
  return confirmDraft(food, { analysis, mode, name: extractFoodName(food.draft, analysis, "未命名食品") });
}

// 模拟对比页的结果回写：按食品 id 找到它现在所在的位置，再核对令牌。
function deliver(board, ticket, text) {
  const slot = slotOf(board, ticket.foodId);
  if (!slot || !ticketIsCurrent(board[slot], ticket)) return null;
  applyRecognizedText(board[slot], ticket, text);
  return slot;
}

test("I1. 单品：换新食品后旧照片的识别结果不写入；同一食品开始新识别后旧结果作废", () => {
  let current = createFood({ origin: "photo" });
  const first = issueTicket(current, "ocr", { mode: "new" });
  current = createFood({ origin: "photo" }); // 用户在识别结束前换了另一张照片
  assert.equal(applyRecognizedText(current, first, "配料表：旧照片的文字"), false);
  assert.equal(current.draft, "");

  const food = createFood({ origin: "photo" });
  const stale = issueTicket(food, "ocr", { mode: "new" });
  const fresh = issueTicket(food, "ocr", { mode: "append" });
  assert.equal(applyRecognizedText(food, stale, "旧结果"), false);
  assert.equal(applyRecognizedText(food, fresh, "新结果"), true);
  assert.equal(food.draft, "新结果");
});

test("I2. 补拍同一食品：文字追加在原文后，报告标为待核对，确认后名称与原文同源", () => {
  const food = createFood({ origin: "text", draft: COLA });
  confirm(food);
  assert.equal(foodStage(food), "confirmed");

  const ticket = issueTicket(food, "ocr", { mode: "append" });
  assert.equal(applyRecognizedText(food, ticket, "生产日期：2026-11-20"), true);
  assert.ok(food.draft.startsWith(COLA));
  assert.ok(food.draft.endsWith("生产日期：2026-11-20"));
  assert.equal(foodStage(food), "review", "报告仍是追加前的版本，必须标明待核对");
  assert.equal(food.confirmed.text, COLA);

  confirm(food);
  assert.equal(foodStage(food), "confirmed");
  assert.ok(food.confirmed.text.includes("生产日期：2026-11-20"));
  assert.equal(food.confirmed.name, "无糖碳酸可乐饮料");
  assert.equal(food.confirmed.photoUsed, true);
});

test("I3. A/B 并发识别：换图、交换、清空时，识别结果只回到原来那款食品", () => {
  const board = createBoard();

  // A 正在识别，用户给 A 换了一张图：旧结果作废
  board.a = createFood({ origin: "photo" });
  const oldA = issueTicket(board.a, "ocr", { mode: "new" });
  releasePhoto(replaceSlot(board, "a", createFood({ origin: "photo" })), () => {});
  assert.equal(deliver(board, oldA, "旧图文字"), null);
  assert.equal(board.a.draft, "");

  // A 正在识别时交换 A/B：结果跟着食品去了 B，A 位置的新食品不受影响
  const ticketA = issueTicket(board.a, "ocr", { mode: "new" });
  board.b = createFood({ origin: "text", draft: YOGURT });
  swapBoard(board);
  assert.equal(deliver(board, ticketA, COLA), "b");
  assert.equal(board.b.draft, COLA);
  assert.equal(board.a.draft, YOGURT);

  // B 正在识别时清空 B：结果作废
  const ticketB = issueTicket(board.b, "ocr", { mode: "new" });
  replaceSlot(board, "b", createFood());
  assert.equal(deliver(board, ticketB, "清空前的文字"), null);
  assert.equal(board.b.draft, "");
  assert.equal(board.a.draft, YOGURT, "另一列数据保留");
});

test("I4. 交换移动整款食品；替换或清空只释放自己创建的图片地址", () => {
  const board = createBoard();
  board.a = createFood({ origin: "photo", draft: COLA, userNet: { value: 330, unit: "mL" }, photo: { url: "blob:a", label: "a.jpg", owned: true } });
  confirm(board.a);
  board.b = createFood({ origin: "workbench", draft: YOGURT, photo: { url: "data:image/jpeg;base64,x", label: "b", owned: false } });
  const a = board.a;
  const b = board.b;
  swapBoard(board);
  assert.equal(board.a, b);
  assert.equal(board.b, a);
  assert.deepEqual(board.b.userNet, { value: 330, unit: "mL", source: "user" });
  assert.equal(board.b.photo.url, "blob:a");
  assert.equal(board.b.confirmed.name, "无糖碳酸可乐饮料");

  const revoked = [];
  releasePhoto(replaceSlot(board, "b", createFood()), (url) => revoked.push(url));
  releasePhoto(replaceSlot(board, "a", createFood()), (url) => revoked.push(url));
  assert.deepEqual(revoked, ["blob:a"], "带入的 data URL 不属于本页，不能被释放");
});

test("I5. 草稿与已确认版本不同时报告标为过期，撤销修改后恢复", () => {
  const food = createFood();
  assert.equal(foodStage(food), "empty");
  food.draft = COLA;
  assert.equal(foodStage(food), "draft");
  confirm(food);
  assert.equal(foodStage(food), "confirmed");
  food.draft = COLA.replace("钠 12毫克", "钠 120毫克");
  assert.equal(foodStage(food), "stale");
  food.draft = food.confirmed.text;
  assert.equal(foodStage(food), "confirmed");

  const photo = createFood({ origin: "photo", photo: { url: "", label: "p.jpg", owned: false } });
  assert.equal(foodStage(photo), "photo-ready");
  photo.draft = "配料表：水。";
  assert.equal(foodStage(photo), "draft", "新照片没识别、改用文字输入时按文字流程走");
  photo.photoState = "recognizing";
  assert.equal(foodStage(photo), "recognizing");
});

test("I6. 包装核验来源：单品默认当前食品；双品两款都有内容时不替用户选", () => {
  const ws = createFood({ draft: COLA });
  confirm(ws);
  const wsSource = packSource("workbench", "单品工作台", ws);
  assert.equal(wsSource.label, "单品工作台：无糖碳酸可乐饮料");
  assert.equal(wsSource.note, "已确认");
  assert.equal(defaultPackSource("workbench", [wsSource]), "workbench");

  ws.draft = `${COLA}\n保质期至：2026-12-20`;
  const edited = packSource("workbench", "单品工作台", ws);
  assert.equal(edited.note, "文字未确认");
  assert.ok(edited.text.includes("保质期至"), "预填用文本框里最新的文字");

  const a = packSource("a", "食品 A", createFood({ draft: COLA }));
  const b = packSource("b", "食品 B", createFood({ draft: YOGURT }));
  assert.equal(defaultPackSource("compare", [a, b]), null);
  assert.equal(defaultPackSource("compare", [a, b], "b"), "b");
  assert.equal(defaultPackSource("compare", [a]), "a");
  assert.equal(defaultPackSource("compare", [a], "b"), null, "B 栏为空时点 B 栏的查保质期，不拿 A 顶替");
  assert.equal(defaultPackSource("home", []), null);
  assert.equal(packSource("a", "食品 A", createFood()), null, "空白食品不作为来源");
});

test("I7. 食品名称统一提取：优先品名，其次前两项配料", () => {
  assert.equal(extractFoodName("产品名称：原味小麦饼干（工作台完整教学版，净含量：120克）\n配料表：小麦粉"), "原味小麦饼干");
  const text = "配料表：小麦粉、白砂糖、食用盐。";
  assert.equal(extractFoodName(text, analyzeLabel(text, "text")), "含小麦粉、白砂糖的食品");
  assert.equal(extractFoodName("", null, "食品 A"), "食品 A");
});

test("I8. 识别文字合并与手填净含量", () => {
  assert.equal(mergeRecognizedText("配料表：水。", "钠 12毫克", "append"), "配料表：水。\n钠 12毫克");
  assert.equal(mergeRecognizedText("", "钠 12毫克", "append"), "钠 12毫克");
  assert.equal(mergeRecognizedText("旧文字", "新文字", "new"), "新文字");
  const food = createFood();
  assert.deepEqual(setUserNet(food, "330", "mL"), { value: 330, unit: "mL", source: "user" });
  assert.equal(setUserNet(food, "330", ""), null, "没有单位不保存");
  assert.equal(setUserNet(food, "", "mL"), null);
  assert.equal(setUserNet(food, "-1", "mL"), null);
  assert.equal(setUserNet(food, "abc", "g"), null);
});

test("I9. 导出 TXT 写入食品名、页面当前口径与未确认提示；旧调用格式不变", () => {
  const text = "产品名称：零糖气泡饮品\n配料表：水。\n营养成分表（每100毫升）：能量 0千焦，糖 0克，钠 25毫克。\n净含量330毫升";
  const analysis = analyzeLabel(text, "text");
  const info = buildGoalInsights(analysis, { goal: "overall", portionAmount: null, userNetContent: null, rawText: text });
  const section = buildPortionReportSection(info, "综合看");
  assert.equal(section.title, "按当前份量换算（关注点：综合看）");
  assert.ok(section.lines.some((line) => /^钠：82\.5 ?mg（标签每100毫升标示 25毫克）$/.test(line)), section.lines.join(" | "));
  assert.ok(section.lines.some((line) => line.startsWith("净含量：330 mL")));
  assert.ok(section.lines.some((line) => line.startsWith("钠：82.5")), section.lines.join(" | "));

  const report = buildReportText(analysis, {
    inputText: text,
    sourceMode: "text",
    foodName: "零糖气泡饮品",
    sections: [section],
    notes: ["导出时文本框里还有未确认的修改"],
  });
  assert.ok(report.includes("食品：零糖气泡饮品"));
  assert.ok(report.includes("注意：导出时文本框里还有未确认的修改"));
  assert.ok(report.includes("按当前份量换算"));

  const plain = buildReportText(analysis, { inputText: text }).split("\n");
  assert.equal(plain[0], "食安智探 标签解读报告");
  assert.ok(plain[1].startsWith("生成时间："));
  assert.ok(plain[2].startsWith("文字来源："));
});

test("I10. 同口径比较钠 0.2 g 与 150 mg 相差 50 mg", () => {
  const a = parseNutrientMeasurement("钠", "0.2克");
  const b = parseNutrientMeasurement("钠", "150毫克");
  const result = compareMeasurements(a, b, "lower");
  assert.equal(result.status, "separated");
  assert.equal(result.winner, "b");
  assert.match(result.diffText, /50\s*mg/);
});

test("I11. 同一张补拍照片重新识别时替换它上次追加的文字，不重复追加", () => {
  const food = createFood({ origin: "text", draft: COLA });
  confirm(food);
  food.appendBase = food.draft.trim();
  food.currentPhotoUsed = false;
  const first = issueTicket(food, "ocr", { mode: "append" });
  applyRecognizedText(food, first, "生产日期：2026-11-2O");
  const second = issueTicket(food, "ocr", { mode: "append" });
  applyRecognizedText(food, second, "生产日期：2026-11-20");
  assert.equal(food.draft, `${COLA}\n生产日期：2026-11-20`);
  assert.equal(food.photosUsed, 1, "同一张照片只计一次");
});

test("I12. 补拍照片待识别时改动文字不会卡住，报告照常标过期，确认后回到已解读", () => {
  const food = createFood({ origin: "text", draft: COLA });
  confirm(food);
  // 载入补拍照片（未识别）
  food.photo = { url: "", label: "back.jpg", owned: false };
  food.photoState = "ready";
  food.photoMode = "append";
  food.appendBase = food.draft.trim();
  assert.equal(foodStage(food), "photo-ready");
  food.draft = `${COLA}\n保质期至：2026-12-20`;
  assert.equal(foodStage(food), "stale", "改了文字就按报告过期处理");
  confirm(food);
  assert.equal(foodStage(food), "confirmed");
  assert.equal(food.confirmed.photoUsed, false, "补拍照片没识别，不算用上");

  const typed = createFood({ origin: "photo", photo: { url: "", label: "p.jpg", owned: false } });
  typed.draft = COLA;
  confirm(typed);
  typed.draft = "";
  assert.equal(foodStage(typed), "stale", "清空文字时报告仍标过期，不退回待识别");
});

test("I13. 照片张数只计入识别后文字写进草稿的照片，缩略图随确认版本保存", () => {
  const food = createFood({ origin: "photo", photo: { url: "", label: "front.jpg", owned: false } });
  const first = issueTicket(food, "ocr", { mode: "new" });
  applyRecognizedText(food, first, COLA);
  const analysis = analyzeLabel(food.draft, "ocr");
  const thumb = { url: "data:image/jpeg;base64,AAA", label: "front.jpg" };
  confirmDraft(food, { analysis, mode: "ocr", name: "无糖碳酸可乐饮料", thumb });
  assert.equal(food.confirmed.photoCount, 1);
  assert.deepEqual(food.confirmed.thumb, thumb);
  // 第二张补拍载入但没识别就再次确认：仍然只算 1 张
  food.photoCount = 2;
  food.photoMode = "append";
  food.photoState = "ready";
  food.currentPhotoUsed = false;
  confirm(food);
  assert.equal(food.confirmed.photoCount, 1);
});

test("I14. 手动改过补拍那段文字后重新识别：整段换成新结果，不重复追加", () => {
  const food = createFood({ origin: "text", draft: COLA });
  confirm(food);
  food.appendBase = food.draft.trim();
  food.currentPhotoUsed = false;
  const first = issueTicket(food, "ocr", { mode: "append" });
  applyRecognizedText(food, first, "生产日期：2026-11-2O");
  food.draft = `${food.draft}（手动补充）`;
  const second = issueTicket(food, "ocr", { mode: "append" });
  applyRecognizedText(food, second, "生产日期：2026-11-20");
  assert.equal(food.draft, `${COLA}
生产日期：2026-11-20`);
});

test("I15. 手填净含量带单位：只按同单位的营养表换算，单位不同写明原因", () => {
  const perMl = "产品名称：测试饮料\n营养成分表（每100毫升）：能量 10千焦，钠 20毫克。";
  const perG = "产品名称：测试饼干\n营养成分表（每100克）：能量 1800千焦，钠 400毫克。";
  const perServing = "产品名称：测试冲剂\n营养成分表（每份）：能量 300千焦，钠 80毫克。";

  // 先按克填 250，营养表改成每 100 毫升后，原值不会被当成 250 毫升。
  const grams = { value: 250, unit: "g", source: "user" };
  const mismatch = resolveNetContent(perMl, "mL", grams);
  assert.equal(mismatch.confirmedNet, null);
  assert.equal(mismatch.userMismatch, true);
  assert.match(mismatch.mismatchNote, /250 g/);
  const cfg = getPortionConfig(analyzeLabel(perMl, "text"), perMl, { userNetContent: grams });
  assert.equal(cfg.confirmedNet, null);
  assert.equal(cfg.netUnitMismatch, true);

  assert.equal(resolveNetContent(perG, "g", grams).confirmedNet, 250);
  assert.equal(resolveNetContent(perMl, "mL", { value: 330, unit: "mL" }).netSource, "user");
  // 按份标示且没有每份重量：手填的克数不参与换算。
  const serving = resolveNetContent(perServing, "", grams);
  assert.equal(serving.confirmedNet, null);
  assert.match(serving.mismatchNote, /每份/);
  // 旧调用直接传数字时按营养表单位理解。
  assert.equal(resolveNetContent(perMl, "mL", 330).confirmedNet, 330);
});

test("I16. 同一营养项出现两个不同数值：标为冲突，换算结果不随行序变化", () => {
  const rowsA = "产品名称：测试饮料\n营养成分表（每100毫升）：能量 10千焦，钠 20毫克，糖 1克，钠 200毫克";
  const rowsB = "产品名称：测试饮料\n营养成分表（每100毫升）：能量 10千焦，钠 200毫克，糖 1克，钠 20毫克";
  for (const text of [rowsA, rowsB]) {
    const analysis = analyzeLabel(text, "text");
    const table = analysis.nutrition.tables[0];
    const info = buildGoalInsights(analysis, { goal: "low-sodium", rawText: text, portionAmount: 250 });
    const sodium = info.metrics.find((m) => m.label === "钠");
    assert.ok(table.conflictedItems.includes("钠"));
    assert.ok(table.consistencyWarnings.some((w) => w.includes("钠") && w.includes("20毫克") && w.includes("200毫克")));
    assert.equal(sodium.intake, "待核对");
    assert.equal(sodium.conflicted, true);
    assert.match(info.headline, /待核对/);
  }
  // 同一个数值重复出现不算冲突。
  const dup = analyzeLabel("营养成分表（每100毫升）：钠 20毫克，钠 20毫克", "text");
  assert.equal(dup.nutrition.tables[0].conflictedItems.includes("钠"), false);

  const fats = analyzeLabel("营养成分表（每100克）：脂肪 1克，饱和脂肪 3克，反式脂肪 2克", "text");
  assert.deepEqual(fats.nutrition.tables[0].conflictedItems, ["脂肪", "饱和脂肪", "反式脂肪"]);
});

test("I17. 包装核验预填保留全部候选：冲突时不自动计算，SC 不截断", () => {
  const today = new Date(2026, 11, 9);
  const first = "生产日期：2026-06-01\n保质期：180天\n生产日期：2026-11-20\n保质期：9个月";
  const swapped = "生产日期：2026-11-20\n保质期：9个月\n生产日期：2026-06-01\n保质期：180天";
  for (const text of [first, swapped]) {
    const meta = extractPackMetaFromText(text);
    assert.equal(meta.prodConflict, true);
    assert.equal(meta.shelfConflict, true);
    const res = evaluateShelfLife({ prodDate: meta.prodDate, durationValue: meta.durationValue, durationUnit: meta.durationUnit, today });
    assert.equal(res.ok, false);
    assert.equal(res.conflict, true);
    assert.equal(res.daysLeft, undefined);
    assert.deepEqual(res.candidates.map((c) => c.value).sort(), ["2026-06-01", "2026-11-20"]);
  }
  // 选定生产日期后，保质期仍有两种时继续列出候选；带单位的保质期可以直接计算。
  const shelf = evaluateShelfLife({ prodDate: "2026-11-20", durationValue: "180天；9个月", today });
  assert.equal(shelf.conflictField, "shelf");
  const picked = evaluateShelfLife({ prodDate: "2026-11-20", durationValue: "9个月", today });
  assert.equal(picked.ok, true);
  assert.equal(picked.expiryDateText, "2027-08-20");

  for (const prodDate of ["LOT-20261209", "批号：2026-12-09", "2026-11-20；LOT-20261209"]) {
    assert.equal(evaluateShelfLife({ prodDate, durationValue: "30天", today }).ok, false);
  }
  for (const durationValue of ["-3天", "0x10", "180天；不详"]) {
    assert.equal(evaluateShelfLife({ prodDate: "2026-11-20", durationValue, today }).ok, false);
  }
  const decimal = evaluateShelfLife({ prodDate: "2026-11-20", durationValue: "1.5个月", today });
  assert.equal(decimal.expiryDateText, "2027-01-20");

  // 15 位数字不再截成能通过校验的 14 位编号。
  const long = extractPackMetaFromText("食品生产许可证编号：SC106330106001255");
  assert.equal(long.scCode, "SC106330106001255");
  assert.equal(decodeScCode(long.scCode).status, "format_error");
  const two = extractPackMetaFromText("SC10633010600125\nSC10831011500453");
  assert.equal(two.scConflict, true);
  assert.equal(decodeScCode(two.scCode).status, "conflict");
  assert.equal(decodeScCode("食品生产许可证编号：SC10633010600125").ok, true);
  assert.equal(decodeScCode("SC106330 10600125；SC10633010600125").ok, true);
  for (const code of ["SC10633010600125A", "SC10633010600125 9", "SC10633010600125-A"]) {
    assert.equal(decodeScCode(code).status, "format_error");
    const prefill = extractPackMetaFromText("食品生产许可证编号：" + code);
    assert.equal(decodeScCode(prefill.scCode).status, "format_error");
  }
});

test("I18. 识图队列：作废立即中止并让出队列，卡住或超时会重置引擎", async () => {
  const resets = [];
  const queue = createOcrQueue({ pollMs: 10, graceMs: 60, defaultTimeoutMs: 1000, onReset: (reason) => resets.push(reason.name) });
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  // 1. 按顺序执行。
  const order = [];
  await Promise.all([
    queue.run(async () => { await wait(20); order.push(1); }),
    queue.run(async () => { order.push(2); }),
  ]);
  assert.deepEqual(order, [1, 2]);

  // 2. 运行中作废：任务响应取消信号，很快停下，不重置引擎；后面的任务马上开始。
  let cancelled = false;
  const started = Date.now();
  const first = queue.run(
    (signal) => new Promise((_, reject) => signal.addEventListener("abort", () => reject(signal.reason))),
    { isCancelled: () => cancelled },
  );
  const second = queue.run(async () => "next");
  setTimeout(() => { cancelled = true; }, 30);
  await assert.rejects(first, (error) => error instanceof OcrCancelledError);
  assert.equal(await second, "next");
  assert.ok(Date.now() - started < 500);
  assert.deepEqual(resets, []);

  // 3. 任务不理会取消信号（例如下载卡住）：宽限期后重置引擎并让出队列。
  let cancel3 = false;
  const hung = queue.run(() => new Promise(() => {}), { isCancelled: () => cancel3 });
  const afterHung = queue.run(async () => "recovered");
  setTimeout(() => { cancel3 = true; }, 20);
  await assert.rejects(hung, (error) => error instanceof OcrCancelledError);
  assert.equal(await afterHung, "recovered");
  assert.deepEqual(resets, ["OcrCancelledError"]);

  // 4. 超时：报超时并重置引擎，后面的任务照常执行。
  const slow = queue.run(() => new Promise(() => {}), { timeoutMs: 40 });
  const afterSlow = queue.run(async () => "fine");
  await assert.rejects(slow, (error) => error instanceof OcrTimeoutError);
  assert.equal(await afterSlow, "fine");
  assert.deepEqual(resets, ["OcrCancelledError", "OcrTimeoutError"]);

  // 5. 排队时已经作废：不执行。
  let ran = false;
  await assert.rejects(queue.run(async () => { ran = true; }, { isCancelled: () => true }), OcrCancelledError);
  assert.equal(ran, false);
  assert.equal(queue.pending(), 0);
});
