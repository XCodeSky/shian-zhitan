import { readdir, readFile, stat, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { resolve } from "node:path";

// 三组资源分开定义：
// - release：发布到网站的全部文件（dist 下的所有文件，加上这里生成的 sw.js 与 pwa-build.json）；
// - files：基础离线资源，Service Worker 安装时整组预先缓存（页面、脚本、样式、字体、档案、示例照片等）；
// - ocr：本机识图引擎与模型（约 50 MB），不在安装时下载，第一次联网识图时缓存，之后可以离线识图。
const root = resolve("dist");
const all = (await readdir(root, { recursive: true }))
  .map((path) => path.replaceAll("\\", "/"))
  .filter((path) => path !== "sw.js" && path !== "pwa-build.json");
const isFile = async (path) => (await stat(resolve(root, path))).isFile();
const existing = [];
for (const path of all) if (await isFile(path)) existing.push(path);

const files = existing
  .filter(
    (path) =>
      path === "index.html" ||
      path === "manifest.webmanifest" ||
      path === "favicon.svg" ||
      /^(assets|icons|archives|licenses|images)\/[^/]+\.[^/]+$/.test(path) ||
      /^fonts\/.*\.(woff2|pdf|txt|json|md)$/.test(path) ||
      /^audio\/(atmosphere|motif|pulse)\.ogg$/.test(path),
  )
  .filter((path) => !/^assets\/archive-(cassette|assembly)\.glb$/.test(path))
  .sort();
const ocr = existing.filter((path) => /^vendor\/(ppocr|tesseract)\//.test(path) && !/\.map$/.test(path)).sort();
const release = [...new Set([...existing, "sw.js", "pwa-build.json"])].sort();

if (!files.some((path) => /^assets\/index-.*\.js$/.test(path))) throw Error("Build the application before generating the offline cache.");
if (!files.includes("images/sample-package.png")) throw Error("Sample package photo missing from the offline cache.");
if (!ocr.some((path) => path.endsWith("rec.onnx")) || !ocr.some((path) => path.endsWith("tesseract.min.js")))
  throw Error("OCR engines missing from the build output.");

const worker = await readFile("scripts/pwa-worker.js", "utf8");
const hash = createHash("sha256").update(worker);
let bytes = 0;
for (const file of files) {
  const content = await readFile(resolve(root, file));
  hash.update(file).update(content);
  bytes += content.length;
}
const ocrHash = createHash("sha256");
let ocrBytes = 0;
for (const file of ocr) {
  const content = await readFile(resolve(root, file));
  ocrHash.update(file).update(content);
  ocrBytes += content.length;
}
const ocrDigest = ocrHash.digest("hex");
const ocrVersion = ocrDigest.slice(0, 16);
// OCR 资源改变时也生成新的基础离线缓存，安装失败只清理新版本。
const version = hash.update(ocrDigest).digest("hex").slice(0, 16);

await writeFile(
  resolve(root, "sw.js"),
  worker
    .replace("__CACHE_VERSION__", JSON.stringify(version))
    .replace("__PRECACHE_FILES__", JSON.stringify(files))
    .replace("__OCR_VERSION__", JSON.stringify(ocrVersion))
    .replace("__OCR_FILES__", JSON.stringify(ocr)),
);
await writeFile(resolve(root, "pwa-build.json"), JSON.stringify({ version, bytes, files, ocrVersion, ocrBytes, ocr, release }, null, 2));
console.log(
  `Offline release ${version}: ${files.length} files, ${(bytes / 1024 / 1024).toFixed(1)} MiB; ` +
    `OCR on first use: ${ocr.length} files, ${(ocrBytes / 1024 / 1024).toFixed(1)} MiB; release: ${release.length} files.`,
);
