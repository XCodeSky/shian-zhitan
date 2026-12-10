// 实际应用分状态测帧：首页、三维档案静止、连续切档、详情（按 4 秒分段）、返回档案。
// 记录帧间隔、每帧主线程耗时、三维画布每帧 GPU 耗时（EXT_disjoint_timer_query_webgl2）、
// 长动画帧（Long Animation Frames）以及场景实际渲染/复用帧数。
//
// 用法（先 npm run build，或用 build-performance.mjs 生成的目录）：
//   node scripts/check-runtime-frames.mjs --gpu intel  --root dist --out verification/runtime-frames/intel.json
//   node scripts/check-runtime-frames.mjs --gpu nvidia --root dist --out verification/runtime-frames/nvidia.json
// --gpu nvidia 给 Edge 加 --force_high_performance_gpu；混合显卡笔记本上 Edge 默认用核显。
// 视口默认 1707×960、DPR 1.5（2560×1600、150% 缩放屏幕上最大化窗口的近似值），可用 --width/--height/--dpr 改。
// 无头 Edge 的帧调度与有界面窗口不同：数值用于同一台机器上改动前后的比较，不代表真实窗口的绝对帧率。
import { spawn, spawnSync } from "node:child_process";
import { createServer } from "node:http";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";

const args = Object.fromEntries(
  process.argv.slice(2).reduce((pairs, value, index, all) => {
    if (value.startsWith("--")) pairs.push([value.slice(2), all[index + 1]]);
    return pairs;
  }, []),
);
const gpu = args.gpu || "intel";
const root = path.resolve(args.root || "dist");
const out = args.out || `runtime-frames-${gpu}.json`;
const width = Number(args.width || 1707), height = Number(args.height || 960), dpr = Number(args.dpr || 1.5);
const SECONDS = Number(args.seconds || 6);
const EDGE = process.env.EDGE_PATH || "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe";
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const pct = (values, p) => {
  const v = values.filter((x) => x !== null && Number.isFinite(x)).sort((a, b) => a - b);
  return v.length ? Math.round(v[Math.min(v.length - 1, Math.floor(v.length * p))] * 100) / 100 : null;
};

const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".svg": "image/svg+xml", ".png": "image/png", ".webp": "image/webp", ".jpg": "image/jpeg", ".woff2": "font/woff2", ".wasm": "application/wasm", ".glb": "model/gltf-binary", ".txt": "text/plain; charset=utf-8", ".webmanifest": "application/manifest+json" };
const server = createServer(async (req, res) => {
  try {
    let p = decodeURIComponent(new URL(req.url, "http://x").pathname);
    if (p.endsWith("/")) p += "index.html";
    // 不注册 Service Worker：测量期间不让离线预缓存下载与渲染争抢资源。
    if (p === "/sw.js") throw new Error("no service worker during measurement");
    const file = path.resolve(root, "." + p);
    if (!file.startsWith(root)) throw new Error("outside root");
    const data = await readFile(file);
    res.setHeader("Content-Type", TYPES[path.extname(file)] || "application/octet-stream");
    res.end(data);
  } catch {
    res.statusCode = 404;
    res.end();
  }
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const origin = `http://127.0.0.1:${server.address().port}`;

const port = 9700 + Math.floor(Math.random() * 250);
const profile = path.join(process.env.TEMP || ".", `shian-runtime-frames-${port}`);
await mkdir(profile, { recursive: true });
spawn(EDGE, [
  "--headless=new", `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`,
  "--no-first-run", "--no-default-browser-check", "--hide-scrollbars", "--disable-extensions",
  `--window-size=${width},${height}`, `--force-device-scale-factor=${dpr}`,
  ...(gpu === "nvidia" ? ["--force_high_performance_gpu"] : []),
  "about:blank",
], { stdio: "ignore" });
let browserUrl;
for (let i = 0; i < 60 && !browserUrl; i++) {
  try { browserUrl = (await (await fetch(`http://127.0.0.1:${port}/json/version`)).json()).webSocketDebuggerUrl; } catch { await wait(200); }
}
if (!browserUrl) throw new Error("Edge did not start");

async function closeBrowser() {
  // 启动的 msedge.exe 只是引导进程：用 DevTools 协议关闭真正的浏览器，再按配置目录兜底结束残留进程。
  try {
    const ws = new WebSocket(browserUrl);
    await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
    ws.send(JSON.stringify({ id: 1, method: "Browser.close" }));
    for (let i = 0; i < 30; i++) {
      await wait(200);
      if (!(await fetch(`http://127.0.0.1:${port}/json/version`).then(() => true, () => false))) break;
    }
  } catch {}
  if (process.platform === "win32")
    spawnSync("powershell", ["-NoProfile", "-Command", `Get-CimInstance Win32_Process -Filter "Name='msedge.exe'" | Where-Object { $_.CommandLine -match 'shian-runtime-frames-${port}' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }`], { stdio: "ignore" });
  await wait(500);
  await rm(profile, { recursive: true, force: true }).catch(() => {});
}

// 页面脚本运行前注入：记录 WebGL 上下文，包住 requestAnimationFrame 统计每帧耗时，
// 在三维档案画布上用计时查询测每帧 GPU 时间，并收集长动画帧。
const PROBE = `(() => {
  const ctxs = [];
  const getContext = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = function (type, attrs) {
    const ctx = getContext.call(this, type, attrs);
    if (ctx && /webgl/.test(type) && !ctxs.some((c) => c.gl === ctx))
      ctxs.push({ gl: ctx, ext: ctx.getExtension("EXT_disjoint_timer_query_webgl2"), canvas: this, pending: [] });
    return ctx;
  };
  const rec = (window.__frames = { active: false, frames: [], gpu: [], loaf: [], startupLoaf: [] });
  const raf = window.requestAnimationFrame.bind(window);
  let mark = -1, cpu = 0;
  const sceneCtx = () => ctxs.find((c) => c.ext && c.canvas.isConnected && c.canvas.closest("#three-scene") && !c.gl.isContextLost());
  const poll = () => {
    for (const c of ctxs) {
      if (!c.ext || c.gl.isContextLost()) { c.pending.length = 0; continue; }
      const disjoint = c.gl.getParameter(c.ext.GPU_DISJOINT_EXT);
      while (c.pending.length) {
        const p = c.pending[0];
        if (!c.gl.getQueryParameter(p.q, c.gl.QUERY_RESULT_AVAILABLE)) break;
        c.pending.shift();
        if (!disjoint) rec.gpu.push({ t: p.t, ms: c.gl.getQueryParameter(p.q, c.gl.QUERY_RESULT) / 1e6 });
        c.gl.deleteQuery(p.q);
      }
    }
  };
  window.requestAnimationFrame = (cb) => raf((t) => {
    if (t !== mark) {
      if (mark >= 0 && rec.active) rec.frames.push({ t: mark, cpu });
      mark = t; cpu = 0;
      poll();
    }
    const c = rec.active ? sceneCtx() : null;
    let q = null;
    if (c) { q = c.gl.createQuery(); c.gl.beginQuery(c.ext.TIME_ELAPSED_EXT, q); }
    const s = performance.now();
    try { cb(t); } finally {
      cpu += performance.now() - s;
      if (q) { c.gl.endQuery(c.ext.TIME_ELAPSED_EXT); c.pending.push({ q, t }); }
    }
  });
  try {
    new PerformanceObserver((list) => {
      for (const e of list.getEntries())
        (rec.active ? rec.loaf : rec.startupLoaf).push({ start: Math.round(e.startTime), duration: Math.round(e.duration),
          scripts: (e.scripts || []).slice(0, 3).map((s) => ({ invoker: s.invoker, url: (s.sourceURL || "").split("/").pop(), duration: Math.round(s.duration) })) });
    }).observe({ type: "long-animation-frame", buffered: true });
  } catch {}
})();`;

const report = { gpu, root, viewport: { width, height, dpr }, states: [] };
try {
  const target = await (await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, { method: "PUT" })).json();
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
  let seq = 0;
  const pending = new Map();
  ws.onmessage = (event) => {
    const msg = JSON.parse(event.data);
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id);
      pending.delete(msg.id);
      msg.error ? reject(new Error(JSON.stringify(msg.error))) : resolve(msg.result);
    }
  };
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++seq;
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params }));
  });
  const evaluate = async (expression) => {
    const res = await send("Runtime.evaluate", { expression: `(async () => { ${expression} })()`, awaitPromise: true, returnByValue: true });
    if (res.exceptionDetails) throw new Error(res.exceptionDetails.exception?.description || res.exceptionDetails.text);
    return res.result?.value;
  };
  const key = async (k, vk) => {
    for (const type of ["keyDown", "keyUp"])
      await send("Input.dispatchKeyEvent", { type, key: k, code: k, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk });
  };
  await send("Runtime.enable");
  await send("Page.enable");
  await send("Page.addScriptToEvaluateOnNewDocument", { source: PROBE });
  const t0 = Date.now();
  await send("Page.navigate", { url: `${origin}/index.html` });
  for (let i = 0; i < 240; i++) {
    if (await evaluate("return Boolean(window.rhine?.stats().loaded)").catch(() => false)) break;
    await wait(250);
  }
  report.sceneReadyMs = Date.now() - t0;
  await wait(2500);
  report.env = await evaluate(`
    const c = document.querySelector('#three-scene canvas'); const gl = c && c.getContext('webgl2');
    const d = gl && gl.getExtension('WEBGL_debug_renderer_info');
    return { renderer: gl ? (d ? gl.getParameter(d.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER)) : null,
      inner: [innerWidth, innerHeight], dpr: devicePixelRatio, buffer: gl ? [gl.drawingBufferWidth, gl.drawingBufferHeight] : null,
      quality: document.querySelector('#three-scene')?.dataset.renderQuality,
      startupLongFrames: __frames.startupLoaf.sort((a, b) => b.duration - a.duration).slice(0, 5) };`);
  console.log(`${gpu}: ${report.env.renderer}; buffer ${report.env.buffer}; scene ready ${report.sceneReadyMs} ms; startup long frames ${report.env.startupLongFrames.map((e) => e.duration + "ms").join(", ")}`);

  async function measure(name, during, seconds = SECONDS) {
    const before = await evaluate("const s = rhine.stats(); return { rendered: s.renderedFrames, reused: s.reusedFrames };");
    await evaluate("__frames.frames = []; __frames.gpu = []; __frames.loaf = []; __frames.active = true;");
    const started = Date.now();
    if (during) await during();
    const left = seconds * 1000 - (Date.now() - started);
    if (left > 0) await wait(left);
    await evaluate("__frames.active = false;");
    await wait(400);
    const data = await evaluate("const s = rhine.stats(); return { frames: __frames.frames, gpu: __frames.gpu, loaf: __frames.loaf, rendered: s.renderedFrames, reused: s.reusedFrames, drawCalls: s.drawCalls, triangles: s.triangles };");
    const intervals = data.frames.slice(1).map((f, i) => f.t - data.frames[i].t);
    const byFrame = new Map();
    for (const g of data.gpu) byFrame.set(g.t, (byFrame.get(g.t) || 0) + g.ms);
    const gpuMs = [...byFrame.values()].filter((x) => x > 0.05);
    const sceneRendered = data.rendered - before.rendered;
    // 大多数帧复用（首页降频、详情静止）时，计时查询之间没有绘制命令，测到的是空闲间隔，不报告。
    const gpuValid = sceneRendered >= data.frames.length * 0.5;
    const row = {
      name, seconds, fps: Math.round((data.frames.length / seconds) * 10) / 10,
      intervalP50: pct(intervals, 0.5), intervalP95: pct(intervals, 0.95), intervalMax: pct(intervals, 1),
      cpuP50: pct(data.frames.map((f) => f.cpu), 0.5), cpuP95: pct(data.frames.map((f) => f.cpu), 0.95),
      gpuP50: gpuValid ? pct(gpuMs, 0.5) : null, gpuP95: gpuValid ? pct(gpuMs, 0.95) : null,
      sceneRendered, sceneReused: data.reused - before.reused,
      drawCalls: data.drawCalls, triangles: data.triangles,
      longFrames: data.loaf.length, longestFrameMs: Math.max(0, ...data.loaf.map((e) => e.duration)),
    };
    report.states.push(row);
    console.log(`${name.padEnd(14)} fps ${String(row.fps).padStart(5)}  interval P50/P95/max ${row.intervalP50}/${row.intervalP95}/${row.intervalMax}  cpu P50 ${row.cpuP50}  gpu P50/P95 ${row.gpuP50}/${row.gpuP95}  scene rendered ${row.sceneRendered} reused ${row.sceneReused}  longest ${row.longestFrameMs} ms`);
  }

  await measure("home");
  await evaluate(`document.querySelector('[data-se-enter="archive"]').click();`);
  await wait(3500);
  await measure("archive-idle");
  await measure("archive-nav", async () => {
    for (let i = 0; i < Math.floor((SECONDS * 1000) / 400); i++) {
      await (i % 2 ? key("ArrowDown", 40) : key("ArrowRight", 39));
      await wait(400);
    }
  });
  await wait(1500);
  await evaluate(`document.querySelector('.read-file').click();`);
  for (let start = 0; start < 20; start += 4) await measure(`detail-${start}-${start + 4}s`, null, 4);
  await key("Escape", 27);
  await wait(2500);
  await measure("archive-back");
  await mkdir(path.dirname(path.resolve(out)), { recursive: true });
  await writeFile(out, JSON.stringify(report, null, 2));
  console.log("written", out);
} finally {
  await closeBrowser();
  server.close();
}
process.exit(0);
