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
import { buildGoalInsights } from "../src/shian/insights.js";
import { compareMeasurements, parseNutrientMeasurement } from "../src/shian/nutrition-math.js";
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
  board.a = createFood({ origin: "photo", draft: COLA, userNet: 330, photo: { url: "blob:a", label: "a.jpg", owned: true } });
  confirm(board.a);
  board.b = createFood({ origin: "workbench", draft: YOGURT, photo: { url: "data:image/jpeg;base64,x", label: "b", owned: false } });
  const a = board.a;
  const b = board.b;
  swapBoard(board);
  assert.equal(board.a, b);
  assert.equal(board.b, a);
  assert.equal(board.b.userNet, 330);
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
  assert.equal(setUserNet(food, "330"), 330);
  assert.equal(setUserNet(food, ""), null);
  assert.equal(setUserNet(food, "-1"), null);
  assert.equal(setUserNet(food, "abc"), null);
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
