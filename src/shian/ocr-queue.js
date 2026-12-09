// 本机识图的串行队列：模型和引擎是单实例，一次只跑一个任务。
//
// 每个任务有总时限；调用方作废任务后（isCancelled 返回 true），队列在下一次检查时中止它。
// 中止时先通过 AbortSignal 通知任务停下，最多等 graceMs；任务停不下来或已经超时，
// 就调用 onReset 重置引擎，然后立即让出队列：后面的任务用新引擎开始，不必等卡住的任务结束。
// 不依赖页面环境，可以在 Node 里测试（scripts/test-shian-interaction.mjs）。

export class OcrCancelledError extends Error {
  constructor(message = "识别已取消。") {
    super(message);
    this.name = "OcrCancelledError";
  }
}

export class OcrTimeoutError extends Error {
  constructor(message = "识图超过时限，已停止。可以重试，或直接粘贴文字。") {
    super(message);
    this.name = "OcrTimeoutError";
  }
}

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export function createOcrQueue({ pollMs = 200, graceMs = 2000, defaultTimeoutMs = 240000, onReset } = {}) {
  let tail = Promise.resolve();
  let pending = 0;

  async function runTask(task, isCancelled, timeoutMs) {
    const controller = new AbortController();
    const taskPromise = Promise.resolve().then(() => task(controller.signal));
    let timer;
    let poll;
    const watchdog = new Promise((_, reject) => {
      timer = setTimeout(() => reject(new OcrTimeoutError()), timeoutMs);
      poll = setInterval(() => {
        if (isCancelled?.()) reject(new OcrCancelledError());
      }, pollMs);
    });
    try {
      return await Promise.race([taskPromise, watchdog]);
    } catch (error) {
      if (error instanceof OcrCancelledError || error instanceof OcrTimeoutError) {
        controller.abort(error);
        const stopped = await Promise.race([
          taskPromise.then(
            () => true,
            () => true,
          ),
          delay(graceMs).then(() => false),
        ]);
        // 超时说明引擎可能卡住；作废后宽限期内仍没停下也一样。两种情况都换新引擎。
        if (!stopped || error instanceof OcrTimeoutError) onReset?.(error);
      }
      throw error;
    } finally {
      clearTimeout(timer);
      clearInterval(poll);
    }
  }

  /** 排队执行 task(signal)。返回任务结果；作废时拒绝为 OcrCancelledError，超时为 OcrTimeoutError。 */
  function run(task, { isCancelled, timeoutMs = defaultTimeoutMs } = {}) {
    pending += 1;
    const previous = tail;
    let release;
    tail = new Promise((resolve) => {
      release = resolve;
    });
    return (async () => {
      try {
        await previous;
        // 轮到时调用方已经不需要结果（换了图、清空或交换后作废），直接跳过。
        if (isCancelled?.()) throw new OcrCancelledError();
        return await runTask(task, isCancelled, timeoutMs);
      } finally {
        pending -= 1;
        release();
      }
    })();
  }

  return { run, pending: () => pending };
}
