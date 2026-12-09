// 自托管 PP-OCRv6 Small（ONNX Runtime Web）浏览器端本地识图引擎
// 包含：DBNet 文本检测、LightSVTR CTC 文本识别、Y 坐标同行合并（还原营养成分表多列排版）

const PPOCR_ROOT = new URL(`${import.meta.env.BASE_URL}vendor/ppocr/v6-small/`, window.location.href);
const DET_MEAN = [0.485, 0.456, 0.406];
const DET_STD = [0.229, 0.224, 0.225];
const DET_THRESH = 0.2;
const DET_BOX_THRESH = 0.45;
const DET_UNCLIP_RATIO = 1.4;
const REC_HEIGHT = 48;

// 脚本加载与模型下载的时限：脚本 30 秒没有载入、下载 30 秒没有收到新数据，就中止并报错，
// 不会让一个卡住的请求堵住后面所有识图（任务总时限与取消见 ocr-queue.js）。
const SCRIPT_TIMEOUT_MS = 30000;
const DOWNLOAD_STALL_MS = 30000;
// 推理阶段（检测加逐行识别）的时限，在每一行之间检查。
const INFERENCE_TIMEOUT_MS = 90000;

let ortPromise;
let enginePromise;

/** 识图任务超时或卡住后由 ocr.js 调用：丢弃当前引擎，下一次识图重新创建。 */
export function resetPpocrEngine() {
  enginePromise = null;
  if (!globalThis.ort?.InferenceSession) ortPromise = null;
}

function throwIfAborted(signal) {
  if (signal?.aborted) throw signal.reason instanceof Error ? signal.reason : new Error("识别已取消。");
}

function loadOrt() {
  ortPromise ??= new Promise((resolve, reject) => {
    if (globalThis.ort?.InferenceSession) {
      resolve(globalThis.ort);
      return;
    }
    const script = document.createElement("script");
    const timer = setTimeout(() => {
      script.remove();
      reject(new Error("PP-OCRv6 推理引擎载入超时。"));
    }, SCRIPT_TIMEOUT_MS);
    script.src = new URL("ort.wasm.min.js", PPOCR_ROOT).href;
    script.onload = () => {
      clearTimeout(timer);
      if (globalThis.ort?.InferenceSession) {
        globalThis.ort.env.wasm.wasmPaths = PPOCR_ROOT.href;
        globalThis.ort.env.wasm.numThreads = 1;
        resolve(globalThis.ort);
      } else {
        script.remove();
        reject(new Error("无法初始化 ONNX Runtime Web。"));
      }
    };
    script.onerror = () => {
      clearTimeout(timer);
      script.remove();
      reject(new Error("无法加载 PP-OCRv6 推理引擎。"));
    };
    document.head.appendChild(script);
  }).catch((err) => {
    ortPromise = null;
    throw err;
  });
  return ortPromise;
}

/** 下载模型：可随任务一起取消；30 秒没有收到新数据视为下载中断。 */
async function fetchArrayBuffer(url, signal) {
  const controller = new AbortController();
  const onAbort = () => controller.abort(signal.reason);
  signal?.addEventListener("abort", onAbort, { once: true });
  let stall;
  const arm = () => {
    clearTimeout(stall);
    stall = setTimeout(() => controller.abort(new Error("识图组件下载中断，已停止。请检查网络后重试，或直接粘贴文字。")), DOWNLOAD_STALL_MS);
  };
  try {
    arm();
    const resp = await fetch(url, { signal: controller.signal });
    if (!resp.ok) throw new Error(`模型文件加载失败（HTTP ${resp.status}）`);
    if (!resp.body?.getReader) return await resp.arrayBuffer();
    const reader = resp.body.getReader();
    const chunks = [];
    let size = 0;
    for (;;) {
      arm();
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      size += value.byteLength;
    }
    const bytes = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return bytes.buffer;
  } catch (error) {
    throw controller.signal.aborted && controller.signal.reason instanceof Error ? controller.signal.reason : error;
  } finally {
    clearTimeout(stall);
    signal?.removeEventListener("abort", onAbort);
  }
}

async function ensurePpocrEngine(progress, signal) {
  if (enginePromise) return enginePromise;
  enginePromise = (async () => {
    progress("正在加载本地 PP-OCRv6 推理引擎…", 18);
    const ort = await loadOrt();
    throwIfAborted(signal);

    progress("正在载入 PP-OCRv6 检测模型（9.4 MB）…", 28);
    const [detBuf, dictBuf] = await Promise.all([
      fetchArrayBuffer(new URL("det.onnx", PPOCR_ROOT).href, signal),
      fetchArrayBuffer(new URL("dict.txt", PPOCR_ROOT).href, signal),
    ]);

    progress("正在载入 PP-OCRv6 识别模型（20.2 MB，缓存后可离线秒开）…", 44);
    const recBuf = await fetchArrayBuffer(new URL("rec.onnx", PPOCR_ROOT).href, signal);
    throwIfAborted(signal);

    progress("正在初始化 PP-OCRv6 Small 模型…", 60);
    const sessionOpts = { executionProviders: ["wasm"], graphOptimizationLevel: "all" };
    const [detSession, recSession] = await Promise.all([
      ort.InferenceSession.create(detBuf, sessionOpts),
      ort.InferenceSession.create(recBuf, sessionOpts),
    ]);

    const dict = new TextDecoder().decode(dictBuf).replace(/\r\n?/g, "\n").split("\n");
    return { ort, detSession, recSession, dict };
  })().catch((err) => {
    enginePromise = null;
    throw err;
  });
  return enginePromise;
}

function buildDetInput(sourceCanvas, maxSide = 960) {
  const srcW = sourceCanvas.width;
  const srcH = sourceCanvas.height;
  const ratio = Math.min(1, maxSide / Math.max(srcW, srcH));
  const resizedW = Math.max(32, Math.round((srcW * ratio) / 32) * 32);
  const resizedH = Math.max(32, Math.round((srcH * ratio) / 32) * 32);

  const tmp = document.createElement("canvas");
  tmp.width = resizedW;
  tmp.height = resizedH;
  const ctx = tmp.getContext("2d", { willReadFrequently: true });
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, resizedW, resizedH);
  ctx.drawImage(sourceCanvas, 0, 0, srcW, srcH, 0, 0, resizedW, resizedH);

  const { data } = ctx.getImageData(0, 0, resizedW, resizedH);
  const plane = resizedW * resizedH;
  const floatData = new Float32Array(3 * plane);

  // BGR order + ImageNet normalization
  for (let i = 0; i < plane; i += 1) {
    const off = i * 4;
    const r = data[off] / 255;
    const g = data[off + 1] / 255;
    const b = data[off + 2] / 255;
    floatData[i] = (b - DET_MEAN[0]) / DET_STD[0];
    floatData[plane + i] = (g - DET_MEAN[1]) / DET_STD[1];
    floatData[2 * plane + i] = (r - DET_MEAN[2]) / DET_STD[2];
  }

  return {
    floatData,
    width: resizedW,
    height: resizedH,
    scaleX: srcW / resizedW,
    scaleY: srcH / resizedH,
  };
}

function extractBoxesFromProbMap(probData, width, height, scaleX, scaleY, maxW, maxH) {
  const total = width * height;
  const visited = new Uint8Array(total);
  const queue = new Int32Array(total);
  const boxes = [];

  for (let start = 0; start < total; start += 1) {
    if (visited[start] || probData[start] <= DET_THRESH) continue;

    let head = 0;
    let tail = 0;
    queue[tail++] = start;
    visited[start] = 1;

    let minX = width;
    let maxX = 0;
    let minY = height;
    let maxY = 0;
    let sumProb = 0;
    let count = 0;

    while (head < tail) {
      const idx = queue[head++];
      const y = (idx / width) | 0;
      const x = idx - y * width;
      sumProb += probData[idx];
      count += 1;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;

      // 4-connected neighbors
      if (x > 0) {
        const n = idx - 1;
        if (!visited[n] && probData[n] > DET_THRESH) {
          visited[n] = 1;
          queue[tail++] = n;
        }
      }
      if (x + 1 < width) {
        const n = idx + 1;
        if (!visited[n] && probData[n] > DET_THRESH) {
          visited[n] = 1;
          queue[tail++] = n;
        }
      }
      if (y > 0) {
        const n = idx - width;
        if (!visited[n] && probData[n] > DET_THRESH) {
          visited[n] = 1;
          queue[tail++] = n;
        }
      }
      if (y + 1 < height) {
        const n = idx + width;
        if (!visited[n] && probData[n] > DET_THRESH) {
          visited[n] = 1;
          queue[tail++] = n;
        }
      }
    }

    if (count < 10) continue;
    const meanProb = sumProb / count;
    if (meanProb < DET_BOX_THRESH) continue;

    const bw = maxX - minX + 1;
    const bh = maxY - minY + 1;
    if (bw < 3 || bh < 3) continue;

    // DBNet unclip expansion
    const area = bw * bh;
    const perimeter = 2 * (bw + bh);
    const expand = Math.max(1, (area * DET_UNCLIP_RATIO) / perimeter);
    const padX = Math.min(expand * 0.85, bh * 0.8 + 4);
    const padY = Math.min(expand * 0.65, bh * 0.45 + 3);

    const x0 = Math.max(0, Math.floor((minX - padX) * scaleX));
    const y0 = Math.max(0, Math.floor((minY - padY) * scaleY));
    const x1 = Math.min(maxW, Math.ceil((maxX + 1 + padX) * scaleX));
    const y1 = Math.min(maxH, Math.ceil((maxY + 1 + padY) * scaleY));

    if (x1 - x0 >= 4 && y1 - y0 >= 4) {
      boxes.push({ x0, y0, x1, y1, w: x1 - x0, h: y1 - y0, cy: (y0 + y1) / 2 });
    }
  }

  return boxes;
}

function buildRecInput(sourceCanvas, box) {
  const aspect = box.w / Math.max(1, box.h);
  const targetW = Math.max(16, Math.min(1600, Math.ceil(REC_HEIGHT * aspect)));

  const crop = document.createElement("canvas");
  crop.width = targetW;
  crop.height = REC_HEIGHT;
  const ctx = crop.getContext("2d", { willReadFrequently: true });
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, targetW, REC_HEIGHT);
  ctx.drawImage(sourceCanvas, box.x0, box.y0, box.w, box.h, 0, 0, targetW, REC_HEIGHT);

  const { data } = ctx.getImageData(0, 0, targetW, REC_HEIGHT);
  const plane = targetW * REC_HEIGHT;
  const floatData = new Float32Array(3 * plane);

  // BGR order, normalized to [-1, 1]
  for (let i = 0; i < plane; i += 1) {
    const off = i * 4;
    floatData[i] = data[off + 2] / 127.5 - 1;
    floatData[plane + i] = data[off + 1] / 127.5 - 1;
    floatData[2 * plane + i] = data[off] / 127.5 - 1;
  }

  return { floatData, width: targetW, height: REC_HEIGHT };
}

function decodeCtc(logits, steps, classes, dict) {
  const chars = [];
  let prevIdx = 0;
  let scoreSum = 0;
  let scoreCount = 0;

  for (let t = 0; t < steps; t += 1) {
    const base = t * classes;
    let bestIdx = 0;
    let bestVal = logits[base];
    for (let c = 1; c < classes; c += 1) {
      const v = logits[base + c];
      if (v > bestVal) {
        bestVal = v;
        bestIdx = c;
      }
    }
    if (bestIdx !== 0 && bestIdx !== prevIdx) {
      if (bestIdx <= dict.length) {
        chars.push(dict[bestIdx - 1]);
      } else if (bestIdx === dict.length + 1) {
        chars.push(" ");
      }
      scoreSum += bestVal;
      scoreCount += 1;
    }
    prevIdx = bestIdx;
  }

  return {
    text: chars.join("").trim(),
    confidence: scoreCount > 0 ? Math.max(0, Math.min(1, scoreSum / scoreCount)) : 0,
  };
}

// 按 Y 轴中心合并同行文本框，再按 X 轴从左到右拼接（解决营养成分表多列被拆成多行的问题）
export function mergeBoxesIntoLines(items) {
  if (!Array.isArray(items) || !items.length) return "";
  const sorted = [...items].sort((a, b) => a.cy - b.cy || a.x0 - b.x0);
  const rows = [];

  for (const item of sorted) {
    let matchedRow = null;
    for (const row of rows) {
      const tolerance = Math.max(8, Math.min(row.avgH, item.h) * 0.55);
      if (Math.abs(item.cy - row.avgCy) <= tolerance) {
        matchedRow = row;
        break;
      }
    }
    if (matchedRow) {
      matchedRow.items.push(item);
      const n = matchedRow.items.length;
      matchedRow.avgCy = (matchedRow.avgCy * (n - 1) + item.cy) / n;
      matchedRow.avgH = (matchedRow.avgH * (n - 1) + item.h) / n;
    } else {
      rows.push({ avgCy: item.cy, avgH: item.h, items: [item] });
    }
  }

  rows.sort((a, b) => a.avgCy - b.avgCy);
  return rows
    .map((row) =>
      row.items
        .sort((a, b) => a.x0 - b.x0)
        .map((x) => x.text)
        .filter(Boolean)
        .join(" ")
    )
    .filter(Boolean)
    .join("\n");
}

export async function runPpocrOnCanvas(sourceCanvas, progress, signal) {
  const { ort, detSession, recSession, dict } = await ensurePpocrEngine(progress, signal);
  throwIfAborted(signal);
  const startedAt = Date.now();
  // 每一行识别之间检查：任务被取消就停下，推理超过时限就报超时。
  const checkpoint = () => {
    throwIfAborted(signal);
    if (Date.now() - startedAt > INFERENCE_TIMEOUT_MS) throw new Error("识图超过时限，已停止。可以重试，或直接粘贴文字。");
  };

  progress("正在定位包装上的文字区域…", 68);
  const detInput = buildDetInput(sourceCanvas, 960);
  const detTensor = new ort.Tensor("float32", detInput.floatData, [1, 3, detInput.height, detInput.width]);
  const detOutMap = await detSession.run({ [detSession.inputNames[0]]: detTensor });
  checkpoint();
  const detOut = detOutMap[detSession.outputNames[0]];

  const boxes = extractBoxesFromProbMap(
    detOut.data,
    detOut.dims[3],
    detOut.dims[2],
    detInput.scaleX,
    detInput.scaleY,
    sourceCanvas.width,
    sourceCanvas.height
  );

  if (!boxes.length) {
    return { text: "", confidence: null, engine: "PP-OCRv6 Small（本地 ONNX）", mode: "local" };
  }

  const recognized = [];
  let confSum = 0;
  let confCount = 0;
  const recInputName = recSession.inputNames[0];
  const recOutputName = recSession.outputNames[0];

  for (let i = 0; i < boxes.length; i += 1) {
    checkpoint();
    const pct = 72 + Math.round(((i + 1) / boxes.length) * 26);
    progress(`正在识别文字（${i + 1}/${boxes.length}）…`, pct);
    const box = boxes[i];
    const recInput = buildRecInput(sourceCanvas, box);
    const recTensor = new ort.Tensor("float32", recInput.floatData, [1, 3, recInput.height, recInput.width]);
    const recOutMap = await recSession.run({ [recInputName]: recTensor });
    const recOut = recOutMap[recOutputName];
    const steps = recOut.dims[1];
    const classes = recOut.dims[2];
    const decoded = decodeCtc(recOut.data, steps, classes, dict);
    if (decoded.text) {
      recognized.push({ ...box, text: decoded.text });
      confSum += decoded.confidence;
      confCount += 1;
    }
  }

  const mergedText = mergeBoxesIntoLines(recognized);
  progress("识别完成，请核对文字。", 100);
  return {
    text: mergedText,
    confidence: confCount > 0 ? Math.round((confSum / confCount) * 100) : null,
    engine: "PP-OCRv6 Small（本地 ONNX）",
    mode: "local",
  };
}
