import { createOcrQueue } from "./ocr-queue.js";
import { resetPpocrEngine, runPpocrOnCanvas } from "./ppocr.js";

const OCR_ROOT = new URL(`${import.meta.env.BASE_URL}vendor/tesseract/v5.1.1/`, window.location.href);
const ENGINE = "Tesseract.js";
const IMAGE_ERROR = "无法读取图片。请选择一张 JPG、PNG、WebP 或 HEIC 格式的包装照片。";
const SCRIPT_TIMEOUT_MS = 30000;
let scriptPromise;
let ocrWorker;

function discardOcrWorker(entry) {
  if (!entry) return;
  if (ocrWorker === entry) ocrWorker = null;
  entry.reportProgress = null;
  const worker = entry.worker;
  entry.worker = null;
  void worker?.terminate().catch(() => {});
}

/** 任务超时或取消后停不下来时，丢弃两个引擎，下一次识图重新创建。 */
function resetEngines() {
  resetPpocrEngine();
  discardOcrWorker(ocrWorker);
}

// 单品和双品 A/B 共用一条串行队列：任务有总时限，作废后立即中止并让出队列（见 ocr-queue.js）。
const queue = createOcrQueue({ onReset: resetEngines });

export function cleanOcrText(raw) {
  return String(raw ?? "")
    .replace(/\r\n?/g, "\n")
    .replace(/(\p{Script=Han})[^\S\n]+(?=\p{Script=Han})/gu, "$1")
    .replace(/[^\S\n]*([，、。：；！？（）【】《》])[^\S\n]*/g, "$1")
    .replace(/^[^\S\n]+|[^\S\n]+$/gm, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function computeOtsuThreshold(histogram, total) {
  if (!total) return 127;

  let sum = 0;
  for (let value = 0; value < 256; value += 1) {
    sum += value * histogram[value];
  }

  let darkCount = 0;
  let darkSum = 0;
  let bestVariance = 0;
  let threshold = Math.max(0, Math.min(255, Math.round(sum / total)));
  for (let value = 0; value < 255; value += 1) {
    darkCount += histogram[value];
    darkSum += value * histogram[value];
    const lightCount = total - darkCount;
    if (!darkCount || !lightCount) continue;
    const meanDifference = darkSum / darkCount - (sum - darkSum) / lightCount;
    const variance = darkCount * lightCount * meanDifference ** 2;
    if (variance > bestVariance) {
      bestVariance = variance;
      threshold = value;
    }
  }
  return threshold;
}

export function rgbaToGrayscale(rgba) {
  const pixels = new Uint8ClampedArray(rgba.length / 4);
  for (let pixel = 0, channel = 0; pixel < pixels.length; pixel += 1, channel += 4) {
    const alpha = rgba[channel + 3] / 255;
    const luminance = 0.299 * rgba[channel] + 0.587 * rgba[channel + 1] + 0.114 * rgba[channel + 2];
    pixels[pixel] = luminance * alpha + 255 * (1 - alpha);
  }
  return pixels;
}

export function binarizeGrayscale(pixels) {
  const histogram = new Uint32Array(256);
  for (const value of pixels) histogram[value] += 1;
  const threshold = computeOtsuThreshold(histogram, pixels.length);
  return pixels.map((value) => value <= threshold ? 0 : 255);
}

function loadTesseract() {
  scriptPromise ??= new Promise((resolve, reject) => {
    const script = document.createElement("script");
    const timer = setTimeout(() => {
      script.remove();
      reject(new Error("识图组件载入超时，请检查网络后重试，或直接粘贴配料表文字。"));
    }, SCRIPT_TIMEOUT_MS);
    script.src = new URL("tesseract.min.js", OCR_ROOT);
    script.onload = () => {
      clearTimeout(timer);
      if (typeof globalThis.Tesseract?.createWorker === "function") {
        resolve(globalThis.Tesseract);
      } else {
        script.remove();
        reject(new Error("无法启动识图组件，请重新加载页面后再试。"));
      }
    };
    script.onerror = () => {
      clearTimeout(timer);
      script.remove();
      reject(new Error("识图组件尚未载入，请联网后重试，或直接粘贴配料表文字。"));
    };
    document.head.appendChild(script);
  }).catch((error) => {
    scriptPromise = null;
    throw error;
  });
  return scriptPromise;
}

async function createOcrWorker(entry, progress, signal) {
  progress("正在加载本地识图组件…", 15);
  const tesseract = await loadTesseract();
  if (signal?.aborted) throw signal.reason;

  let rejectStartup;
  const startupError = new Promise((_, reject) => { rejectStartup = reject; });
  const workerReady = tesseract.createWorker("chi_sim+eng", 1, {
    workerPath: new URL("worker.min.js", OCR_ROOT).href,
    corePath: OCR_ROOT.href,
    langPath: new URL("lang/", OCR_ROOT).href,
    workerBlobURL: false,
    cacheMethod: "none",
    errorHandler: rejectStartup,
    logger: (event) => entry.reportProgress?.(event),
  });
  try {
    return await Promise.race([workerReady, startupError]);
  } catch {
    // 初始化报错后，库仍可能稍后返回 Worker。
    void workerReady.then((worker) => worker.terminate()).catch(() => {});
    throw new Error("无法载入识图库。请联网后重试，或直接粘贴配料表文字。");
  }
}

function isHeicFile(file) {
  const name = typeof file?.name === "string" ? file.name : "";
  const type = typeof file?.type === "string" ? file.type.toLowerCase() : "";
  return /\.heic$|\.heif$/i.test(name) || type === "image/heic" || type === "image/heif";
}

function loadImageFromBlob(blob) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    const url = URL.createObjectURL(blob);
    image.onload = () => {
      URL.revokeObjectURL(url);
      resolve(image);
    };
    image.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error(IMAGE_ERROR));
    };
    image.src = url;
  });
}

export async function decodeOcrImage(file) {
  const heic = isHeicFile(file);
  if (!(file instanceof Blob) || (!heic && file.type && !file.type.startsWith("image/"))) {
    throw new Error(IMAGE_ERROR);
  }
  try {
    return await loadImageFromBlob(file);
  } catch (err) {
    if (!heic) throw err;
    try {
      const { heicTo } = await import("heic-to");
      const jpegBlob = await heicTo({ blob: file, type: "image/jpeg", quality: 0.9 });
      return await loadImageFromBlob(jpegBlob);
    } catch (heicErr) {
      console.warn("HEIC decode failed:", heicErr);
      throw new Error("HEIC 照片解码失败，请在相册中转为 JPG/PNG 或截图后再试。");
    }
  }
}

function renderCroppedCanvas(image, crop, maxEdge = 1800) {
  const region = crop ?? {
    x: 0, y: 0,
    width: image.naturalWidth ?? image.width,
    height: image.naturalHeight ?? image.height,
  };
  if (!Number.isFinite(region.width) || !Number.isFinite(region.height) ||
      region.width < 1 || region.height < 1) {
    throw new Error(IMAGE_ERROR);
  }

  const scale = Math.min(1, maxEdge / Math.max(region.width, region.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(region.width * scale));
  canvas.height = Math.max(1, Math.round(region.height * scale));
  const context = canvas.getContext("2d", { willReadFrequently: true });
  context.fillStyle = "#fff";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(image, region.x, region.y, region.width, region.height, 0, 0, canvas.width, canvas.height);
  return { canvas, context };
}

function preprocessImage(image, crop) {
  const { canvas, context } = renderCroppedCanvas(image, crop, 1800);
  const imageData = context.getImageData(0, 0, canvas.width, canvas.height);
  const gray = rgbaToGrayscale(imageData.data);
  // Retain grayscale to preserve faint or unevenly lit print. Tesseract applies its own threshold.
  for (let pixel = 0, channel = 0; pixel < gray.length; pixel += 1, channel += 4) {
    imageData.data[channel] = gray[pixel];
    imageData.data[channel + 1] = gray[pixel];
    imageData.data[channel + 2] = gray[pixel];
  }
  context.putImageData(imageData, 0, 0);
  return canvas;
}

async function recognizeImage(input, onProgress, crop, signal) {
  let percent = 0;
  const progress = (message, nextPercent) => {
    percent = Math.max(percent, Math.min(100, nextPercent));
    onProgress?.(message, percent);
  };

  progress("正在预处理照片（纯本地，不上传）…", 5);
  // 仅开发模式：设置 window.__shianOcrDelayMs 可放慢识别，用来在浏览器里复现换图、交换、清空时的竞态。
  // 生产构建中 import.meta.env.DEV 为 false，这段会被整体移除。
  if (import.meta.env.DEV && Number(globalThis.__shianOcrDelayMs) > 0) {
    await new Promise((resolve) => setTimeout(resolve, Number(globalThis.__shianOcrDelayMs)));
  }
  if (signal?.aborted) throw signal.reason;
  const image = input instanceof Blob ? await decodeOcrImage(input) : input;
  if (!(image instanceof HTMLCanvasElement || image instanceof HTMLImageElement)) {
    throw new Error(IMAGE_ERROR);
  }

  // Tier 1: 本地自托管 PP-OCRv6 Small（ONNX Runtime Web + 营养表同行合并；仅 GET 本地模型静态资源，不上传照片）
  try {
    progress("正在启动本地 PP-OCRv6 Small 识图…", 12);
    const { canvas: colorCanvas } = renderCroppedCanvas(image, crop, 1600);
    const ppResult = await runPpocrOnCanvas(colorCanvas, progress, signal);
    if (ppResult && ppResult.text) {
      return {
        ...ppResult,
        text: cleanOcrText(ppResult.text),
        mode: "local",
      };
    }
  } catch (error) {
    // 任务已取消或超时：直接结束，不再换引擎重试。
    if (signal?.aborted) throw error;
    // 若当前环境不支持 ONNX Runtime Web（如测试桩或老旧浏览器），回退到本地 Tesseract.js
  }

  if (signal?.aborted) throw signal.reason;
  // Tesseract 在独立 Worker 里运行，任务取消时直接终止 Worker，下次识图重新创建。
  const canvas = preprocessImage(image, crop);
  const entry = ocrWorker ?? { worker: null, reportProgress: null };
  const terminate = () => {
    discardOcrWorker(entry);
    resetPpocrEngine();
  };
  signal?.addEventListener("abort", terminate, { once: true });
  entry.reportProgress = ({ status, progress: fraction }) => {
    const amount = Number.isFinite(fraction) ? Math.max(0, Math.min(1, fraction)) : 0;
    if (status === "loading tesseract core") progress("正在加载识图引擎…", 18 + Math.round(amount * 7));
    if (status === "loading language traineddata") {
      progress("正在载入中英文字库（" + Math.round(amount * 100) + "%）…", 25 + Math.round(amount * 40));
    }
    if (status === "initializing api") progress("正在初始化识图引擎…", 67);
    if (status === "recognizing text") progress("正在识别包装文字…", 72 + Math.round(amount * 27));
  };

  try {
    if (!entry.worker) {
      entry.worker = await createOcrWorker(entry, progress, signal);
      // 已取消的初始化可能在下一项任务开始后才完成。
      if (signal?.aborted) throw signal.reason;
      ocrWorker = entry;
    }
    progress("正在识别包装文字…", 72);
    const { data } = await entry.worker.recognize(canvas);
    if (signal?.aborted) throw signal.reason;
    progress("识别完成，请核对文字。", 100);
    return {
      text: cleanOcrText(data?.text),
      confidence: Number.isFinite(data?.confidence) ? Math.round(data.confidence) : null,
      engine: ENGINE,
      mode: "local",
    };
  } catch (error) {
    discardOcrWorker(entry);
    if (signal?.aborted) throw signal.reason;
    throw error instanceof Error ? error : new Error("识图未完成，请重试或手动输入文字。");
  } finally {
    entry.reportProgress = null;
    signal?.removeEventListener("abort", terminate);
  }
}

/** 正在排队或运行的识别任务数。界面据此提示“排在前一次识别之后”。 */
export function pendingOcrJobs() {
  return queue.pending();
}

/**
 * 纯本地识图（不发送任何图片上传请求）。调用方作废结果后（isCancelled 返回 true），
 * 排队中的任务直接跳过，运行中的任务在下一步检查时停下；超过时限的任务也会停下并换新引擎。
 */
export function runBrowserOcr(input, onProgress, { crop, isCancelled, timeoutMs } = {}) {
  return queue.run((signal) => recognizeImage(input, onProgress, crop, signal), { isCancelled, timeoutMs });
}
