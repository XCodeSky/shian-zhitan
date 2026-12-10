// 实际应用分状态测帧：首页、展开档案、档案静止、连续切档、详情（连续按 4 秒分段）、返回档案。
// 用法（先 npm run build，或用 build-performance.mjs 生成的目录）：
//   node scripts/check-runtime-frames.mjs --gpu intel  --root dist --out verification/runtime-frames/intel.json
//   node scripts/check-runtime-frames.mjs --gpu nvidia --root dist --out verification/runtime-frames/nvidia.json
// --gpu 选择启动参数，实际使用的显卡以报告中的 WebGL renderer 为准。
// 默认视口 1707×960、DPR 1.5，可用 --width/--height/--dpr 改。无头测量用于相对比较。
import { spawn, spawnSync } from "node:child_process";
import { createServer } from "node:http";
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

const args = Object.fromEntries(
  process.argv.slice(2).flatMap((value, index, all) => value.startsWith("--") ? [[value.slice(2), all[index + 1]]] : []),
);
const requestedGpu = args.gpu || "intel";
const root = await realpath(path.resolve(args.root || "dist"));
const out = args.out || "runtime-frames-" + requestedGpu + ".json";
const width = Number(args.width || 1707);
const height = Number(args.height || 960);
const dpr = Number(args.dpr || 1.5);
const seconds = Number(args.seconds || 6);
if (!["intel", "nvidia"].includes(requestedGpu)) throw new Error("--gpu must be intel or nvidia");
if (![width, height, dpr, seconds].every(value => Number.isFinite(value) && value > 0))
  throw new Error("Viewport and duration must be positive numbers");

const EDGE = process.env.EDGE_PATH || "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe";
const wait = (ms) => new Promise(resolve => setTimeout(resolve, ms));
const pct = (values, p) => {
  const sorted = values.filter(Number.isFinite).sort((a, b) => a - b);
  return sorted.length ? Number(sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))].toFixed(2)) : null;
};

const types = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css",
  ".json": "application/json", ".svg": "image/svg+xml", ".png": "image/png", ".webp": "image/webp",
  ".jpg": "image/jpeg", ".woff2": "font/woff2", ".wasm": "application/wasm",
  ".glb": "model/gltf-binary", ".txt": "text/plain; charset=utf-8", ".webmanifest": "application/manifest+json",
};
const server = createServer(async (req, res) => {
  try {
    let filePath = decodeURIComponent(new URL(req.url, "http://127.0.0.1").pathname);
    if (filePath.endsWith("/")) filePath += "index.html";
    // 避免离线预缓存下载与测量争抢资源。
    if (filePath === "/sw.js") throw new Error("Service Worker disabled for benchmark");
    const file = await realpath(path.resolve(root, "." + filePath));
    const relative = path.relative(root, file);
    if (!relative || relative === ".." || relative.startsWith(".." + path.sep) || path.isAbsolute(relative))
      throw new Error("File outside build root");
    const bytes = await readFile(file);
    res.setHeader("Content-Type", types[path.extname(file)] || "application/octet-stream");
    res.end(bytes);
  } catch {
    res.writeHead(404).end();
  }
});

const profileRoot = path.resolve(tmpdir());
const profilePrefix = "shian-runtime-frames-";
const profile = await mkdtemp(path.join(profileRoot, profilePrefix));
let browserProcess;
let browserUrl;
let endpoint;
let pageSocket;

function connect(url) {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(url);
    const timer = setTimeout(() => {
      socket.close();
      reject(new Error("Timed out connecting to Edge DevTools"));
    }, 3000);
    socket.addEventListener("open", () => {
      clearTimeout(timer);
      resolve(socket);
    }, { once: true });
    socket.addEventListener("error", () => {
      clearTimeout(timer);
      reject(new Error("Could not connect to Edge DevTools"));
    }, { once: true });
  });
}

async function closeBrowser() {
  pageSocket?.close();
  if (browserUrl) {
    try {
      const socket = await connect(browserUrl);
      socket.send(JSON.stringify({ id: 1, method: "Browser.close" }));
      for (let i = 0; i < 10; i++) {
        await wait(150);
        if (!(await fetch(endpoint + "/json/version", { signal: AbortSignal.timeout(350) }).then(() => true, () => false))) break;
      }
      socket.close();
    } catch {}
  }

  browserProcess?.kill();
  if (path.dirname(profile) !== profileRoot || !path.basename(profile).startsWith(profilePrefix))
    throw new Error("Unexpected temporary browser profile: " + profile);
  if (process.platform === "win32") {
    // Windows 的 msedge.exe 常是引导进程，只清理使用本次专用配置目录的 Edge 进程。
    const stopOwnedEdge = [
      "$owned = [regex]::Escape($env:SHIAN_RUNTIME_FRAME_PROFILE) + '(?=[\"\\s]|$)'",
      "Get-CimInstance Win32_Process -Filter \"Name='msedge.exe'\"",
      "Where-Object { $_.CommandLine -match $owned }",
      "ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }",
    ];
    spawnSync("powershell.exe", ["-NoProfile", "-Command", stopOwnedEdge[0] + "\n" + stopOwnedEdge.slice(1).join(" | ")], {
      env: { ...process.env, SHIAN_RUNTIME_FRAME_PROFILE: profile },
      stdio: "ignore", windowsHide: true, timeout: 4000,
    });
  }
  await rm(profile, { recursive: true, force: true, maxRetries: 3, retryDelay: 150 }).catch(() => {});
}

// 在同一浏览器任务内记录起止时间与场景计数。GPU 查询异步返回，按对应帧归入采样区间。
function installProbe() {
  const contexts = [];
  const getContext = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = function (type, attrs) {
    const gl = getContext.call(this, type, attrs);
    if (gl && type === "webgl2" && !contexts.some(context => context.gl === gl))
      contexts.push({ gl, ext: gl.getExtension("EXT_disjoint_timer_query_webgl2"), canvas: this, pending: [] });
    return gl;
  };

  const record = window.__frames = { active: false, frames: [], gpu: [], loaf: [], windows: [] };
  const raf = requestAnimationFrame.bind(window);
  let current;
  let lastTimestamp;
  const sceneContext = () => contexts.find(context =>
    context.ext && context.canvas.isConnected && context.canvas.closest("#three-scene") && !context.gl.isContextLost(),
  );
  function pollGpu() {
    for (const { gl, ext, pending } of contexts) {
      if (!ext || gl.isContextLost()) {
        pending.length = 0;
        continue;
      }
      const disjoint = gl.getParameter(ext.GPU_DISJOINT_EXT);
      while (pending.length && gl.getQueryParameter(pending[0].query, gl.QUERY_RESULT_AVAILABLE)) {
        const { query, timestamp } = pending.shift();
        if (!disjoint) record.gpu.push({ timestamp, ms: gl.getQueryParameter(query, gl.QUERY_RESULT) / 1e6 });
        gl.deleteQuery(query);
      }
    }
  }
  window.requestAnimationFrame = callback => raf(timestamp => {
    if (timestamp !== lastTimestamp) {
      if (current) record.frames.push(current);
      current = record.active ? { timestamp, time: performance.now(), cpu: 0 } : undefined;
      lastTimestamp = timestamp;
      pollGpu();
    }
    const context = current ? sceneContext() : undefined;
    const query = context?.gl.createQuery();
    if (query) context.gl.beginQuery(context.ext.TIME_ELAPSED_EXT, query);
    const start = performance.now();
    try {
      callback(timestamp);
    } finally {
      if (current) current.cpu += performance.now() - start;
      if (query) {
        context.gl.endQuery(context.ext.TIME_ELAPSED_EXT);
        context.pending.push({ query, timestamp });
      }
    }
  });
  try {
    new PerformanceObserver(list => {
      for (const entry of list.getEntries()) record.loaf.push({
        start: entry.startTime, duration: entry.duration,
        scripts: (entry.scripts || []).slice(0, 3).map(script => ({
          invoker: script.invoker, url: (script.sourceURL || "").split("/").pop(), duration: Math.round(script.duration),
        })),
      });
    }).observe({ type: "long-animation-frame", buffered: true });
  } catch {}

  const snapshot = () => {
    const { renderedFrames, reusedFrames, drawCalls, triangles } = rhine.stats();
    return { time: performance.now(), renderedFrames, reusedFrames, drawCalls, triangles };
  };
  record.begin = (duration, count, selector) => {
    if (record.active) throw new Error("A recording is already in progress");
    record.frames = [];
    record.gpu = [];
    record.windows = [];
    record.active = true;
    let before = snapshot();
    const origin = before.time;
    let completed = 0;
    function next() {
      const after = snapshot();
      record.windows.push({ before, after });
      before = after;
      completed++;
      if (completed === count) {
        record.active = false;
        return;
      }
      schedule();
    }
    function schedule() {
      setTimeout(next, Math.max(0, origin + duration * (completed + 1) - performance.now()));
    }
    if (selector) document.querySelector(selector).click();
    schedule();
  };
}

const report = { requestedGpu, viewport: { width, height, dpr }, states: [] };
try {
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const origin = "http://127.0.0.1:" + server.address().port;
  let launchError;
  browserProcess = spawn(EDGE, [
    "--headless=new", "--remote-debugging-port=0", "--user-data-dir=" + profile,
    "--no-first-run", "--no-default-browser-check", "--hide-scrollbars", "--disable-extensions",
    "--window-size=" + width + "," + height, "--force-device-scale-factor=" + dpr,
    ...(requestedGpu === "nvidia" ? ["--force_high_performance_gpu"] : []), "about:blank",
  ], { stdio: "ignore", windowsHide: true });
  browserProcess.once("error", error => { launchError = error; });
  browserProcess.unref();

  for (let i = 0; i < 100 && !browserUrl; i++) {
    if (launchError) throw launchError;
    try {
      const [port, resource] = (await readFile(path.join(profile, "DevToolsActivePort"), "utf8")).trim().split(/\r?\n/);
      if (/^\d+$/.test(port) && resource?.startsWith("/devtools/browser/")) {
        endpoint = "http://127.0.0.1:" + port;
        browserUrl = "ws://127.0.0.1:" + port + resource;
      }
    } catch {}
    if (!browserUrl) await wait(200);
  }
  if (!browserUrl) throw new Error("Edge did not start with its dedicated DevTools profile");

  const targetResponse = await fetch(endpoint + "/json/new?about:blank", { method: "PUT", signal: AbortSignal.timeout(5000) });
  if (!targetResponse.ok) throw new Error("Unable to open the benchmark page: HTTP " + targetResponse.status);
  const { webSocketDebuggerUrl } = await targetResponse.json();
  pageSocket = await connect(webSocketDebuggerUrl);

  let seq = 0;
  const pending = new Map();
  let pageError;
  pageSocket.addEventListener("message", event => {
    const message = JSON.parse(event.data);
    if (message.method === "Runtime.exceptionThrown") {
      const detail = message.params.exceptionDetails;
      pageError ??= detail.exception?.description || detail.text;
    }
    const request = pending.get(message.id);
    if (!request) return;
    pending.delete(message.id);
    clearTimeout(request.timer);
    if (message.error) request.reject(new Error(JSON.stringify(message.error)));
    else request.resolve(message.result);
  });
  pageSocket.addEventListener("close", () => {
    for (const { reject, timer } of pending.values()) {
      clearTimeout(timer);
      reject(new Error("Edge closed the benchmark page"));
    }
    pending.clear();
  });
  function send(method, params = {}) {
    return new Promise((resolve, reject) => {
      const id = ++seq;
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error("DevTools command timed out: " + method));
      }, 10000);
      pending.set(id, { resolve, reject, timer });
      pageSocket.send(JSON.stringify({ id, method, params }));
    });
  }
  async function evaluate(expression) {
    if (pageError) throw new Error("Application error: " + pageError);
    const result = await send("Runtime.evaluate", {
      expression: "(async () => { " + expression + " })()", awaitPromise: true, returnByValue: true,
    });
    if (result.exceptionDetails)
      throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
    return result.result?.value;
  }
  async function key(value, virtualCode) {
    for (const type of ["keyDown", "keyUp"])
      await send("Input.dispatchKeyEvent", { type, key: value, code: value, windowsVirtualKeyCode: virtualCode, nativeVirtualKeyCode: virtualCode });
  }

  async function waitFor(description, condition, timeout = 12000) {
    const deadline = performance.now() + timeout;
    while (performance.now() < deadline) {
      if (await evaluate("return Boolean(" + condition + ");")) return;
      await wait(100);
    }
    const status = await evaluate(
      'return { mode: document.querySelector("#stage")?.dataset.mode, homeVisible: !document.querySelector("#shian-sphere-entry")?.hidden, ' +
      'archiveError: document.querySelector("#se-archive-status")?.textContent, loading: document.querySelector("#loading .error-state")?.textContent };',
    );
    throw new Error("Timed out waiting for " + description + ": " + JSON.stringify(status));
  }
  const home = 'document.querySelector("#shian-sphere-entry")';
  const archiveVisible = home + '?.hidden && document.querySelector("#stage")?.dataset.mode === "archive" && !document.querySelector("#stage").inert';
  const detailVisible = home + '?.hidden && document.querySelector("#stage")?.dataset.mode === "detail"';
  await send("Runtime.enable");
  await send("Page.enable");
  await send("Page.addScriptToEvaluateOnNewDocument", { source: "(" + installProbe.toString() + ")();" });
  const navigationStarted = performance.now();
  await send("Page.navigate", { url: origin + "/index.html" });
  await waitFor("loaded archive scene", "window.rhine?.stats().loaded && document.querySelector('#three-scene canvas')", 60000);
  report.sceneReadyMs = Math.round(performance.now() - navigationStarted);
  await waitFor("homepage", home + " && !" + home + ".hidden");
  await wait(2500);
  report.env = await evaluate(
    'const gl = document.querySelector("#three-scene canvas").getContext("webgl2");' +
    'const debug = gl.getExtension("WEBGL_debug_renderer_info");' +
    'return { renderer: gl.getParameter(debug ? debug.UNMASKED_RENDERER_WEBGL : gl.RENDERER),' +
    'inner: [innerWidth, innerHeight], dpr: devicePixelRatio, buffer: [gl.drawingBufferWidth, gl.drawingBufferHeight],' +
    'quality: document.querySelector("#three-scene").dataset.renderQuality,' +
    'startupLongFrames: __frames.loaf.slice().sort((a, b) => b.duration - a.duration).slice(0, 5) };',
  );
  report.gpu = /NVIDIA/i.test(report.env.renderer) ? "nvidia"
    : /Intel/i.test(report.env.renderer) ? "intel"
    : /AMD|Radeon/i.test(report.env.renderer) ? "amd"
    : /SwiftShader|WARP|Microsoft Basic/i.test(report.env.renderer) ? "software"
    : "unknown";
  if (requestedGpu !== report.gpu)
    console.warn("Requested GPU " + requestedGpu + ", but Edge reports " + report.gpu);
  console.log(report.env.renderer + "; buffer " + report.env.buffer + "; scene ready " + report.sceneReadyMs + " ms");

  async function measure(names, duration, { click, route, during } = {}) {
    await evaluate("__frames.begin(" + duration * 1000 + ", " + names.length + ", " + JSON.stringify(click ?? null) + ");");
    if (route) await waitFor(names[0] + " route", route);
    if (during) await during(duration);
    await waitFor(names.at(-1) + " recording", "__frames.windows.length === " + names.length, duration * names.length * 1000 + 5000);
    // Let outstanding GPU queries and the last RAF/LoAF arrive without extending the scene-counter window.
    await wait(400);
    const data = await evaluate("const { frames, gpu, loaf, windows } = __frames; return { frames, gpu, loaf, windows };");
    const gpuByFrame = new Map();
    for (const query of data.gpu)
      gpuByFrame.set(query.timestamp, (gpuByFrame.get(query.timestamp) || 0) + query.ms);
    for (const [index, { before, after }] of data.windows.entries()) {
      const name = names[index];
      const inside = time => time >= before.time && time < after.time;
      const frames = data.frames.filter(frame => inside(frame.time));
      if (!frames.length) throw new Error("No RAF callbacks sampled for " + name);
      const intervals = frames.slice(1).map((frame, i) => frame.timestamp - frames[i].timestamp);
      const elapsedSeconds = (after.time - before.time) / 1000;
      const sceneRendered = after.renderedFrames - before.renderedFrames;
      const sceneReused = after.reusedFrames - before.reusedFrames;
      // Occluded and static scenes contain idle GPU queries rather than meaningful draw durations.
      const gpuMs = sceneRendered >= frames.length * 0.5
        ? frames.map(frame => gpuByFrame.get(frame.timestamp)).filter(value => value > 0.05)
        : [];
      const longFrames = data.loaf.filter(frame => inside(frame.start));
      const row = {
        name, seconds: Number(elapsedSeconds.toFixed(3)), rafFrames: frames.length,
        fps: Number((frames.length / elapsedSeconds).toFixed(1)),
        intervalP50: pct(intervals, 0.5), intervalP95: pct(intervals, 0.95), intervalP99: pct(intervals, 0.99), intervalMax: pct(intervals, 1),
        cpuP50: pct(frames.map(frame => frame.cpu), 0.5), cpuP95: pct(frames.map(frame => frame.cpu), 0.95),
        gpuP50: pct(gpuMs, 0.5), gpuP95: pct(gpuMs, 0.95), sceneRendered, sceneReused,
        drawCalls: after.drawCalls, triangles: after.triangles,
        longFrames: longFrames.length, longestFrameMs: Math.round(Math.max(0, ...longFrames.map(frame => frame.duration))),
      };
      report.states.push(row);
      console.log(name.padEnd(15) + " fps " + row.fps + "  interval P50/P95/P99/max " +
        [row.intervalP50, row.intervalP95, row.intervalP99, row.intervalMax].join("/") + "  GPU P50/P95 " +
        [row.gpuP50, row.gpuP95].join("/") + "  scene rendered " + sceneRendered + " reused " + sceneReused +
        "  longest " + row.longestFrameMs + " ms");
    }
  }

  await measure(["home"], seconds);
  await measure(["home-to-archive"], 1, { click: '[data-se-enter="archive"]', route: archiveVisible });
  await wait(2000);
  await measure(["archive-idle"], seconds);
  await measure(["archive-nav"], seconds, {
    during: async duration => {
      const startingFile = await evaluate("return rhine.stats().selected;");
      const end = performance.now() + duration * 1000;
      let index = 0;
      while (performance.now() < end) {
        await (index++ % 2 ? key("ArrowDown", 40) : key("ArrowRight", 39));
        if (index === 1) await waitFor("archive selection change", "rhine.stats().selected !== " + JSON.stringify(startingFile));
        await wait(Math.max(0, Math.min(400, end - performance.now())));
      }
    },
  });
  await wait(1500);
  await measure(["detail-0-4s", "detail-4-8s", "detail-8-12s", "detail-12-16s", "detail-16-20s"], 4, {
    click: ".read-file", route: detailVisible,
  });
  await key("Escape", 27);
  await waitFor("return to archive", archiveVisible);
  await wait(2500);
  await measure(["archive-back"], seconds);
  await mkdir(path.dirname(path.resolve(out)), { recursive: true });
  await writeFile(out, JSON.stringify(report, null, 2) + "\n");
  console.log("written", out);
} finally {
  server.close();
  server.closeAllConnections();
  await closeBrowser();
}
