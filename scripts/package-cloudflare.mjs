import { mkdir, readFile, writeFile, readdir, stat } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, resolve, sep } from 'node:path';

// Package the public application from the release list in pwa-build.json (every built file),
// not from the offline cache list: the OCR engines and models are served by the site even though
// browsers cache them only on first use. A fresh directory per release prevents stale files.
const source = resolve('dist');
const metadata = JSON.parse(await readFile(resolve(source, 'pwa-build.json'), 'utf8'));
if (!/^[a-f0-9]{16}$/.test(metadata.version)) throw Error('Invalid PWA release version.');
if (!Array.isArray(metadata.release) || !metadata.release.includes('index.html')) throw Error('Release list missing; run the build first.');
// Pages Git builds need a stable output path; each hosted build starts clean.
const output = resolve('release/cloudflare', process.env.CF_PAGES === '1' ? 'site' : metadata.version);

// The licensed Novecento webfonts are optional: verify them when present, otherwise the opening
// keeps its fixed fallback lettering and the package still builds.
const fontSourcesPath = 'verification/boot-lettering/webfont-sources.json';
let fontStatus = 'licensed fonts not present; fallback lettering is used';
if (existsSync(fontSourcesPath)) {
  const fonts = JSON.parse(await readFile(fontSourcesPath, 'utf8'));
  const paths = Object.keys(fonts).map(weight => `fonts/novecento/webFonts/NovecentoSansWide${weight}/font.woff2`);
  const present = paths.filter(path => metadata.release.includes(path));
  if (present.length && present.length !== paths.length) throw Error('Licensed font set is incomplete.');
  for (const [weight, font] of Object.entries(fonts)) {
    const path = `fonts/novecento/webFonts/NovecentoSansWide${weight}/font.woff2`;
    if (!present.includes(path)) continue;
    const bytes = await readFile(resolve(source, path));
    if (createHash('sha256').update(bytes).digest('hex') !== font.sha256) throw Error(`Licensed font checksum mismatch: ${weight}`);
  }
  if (present.length) fontStatus = 'licensed fonts verified';
}
if (fontStatus.startsWith('licensed fonts not')) console.warn(`Warning: ${fontStatus}.`);

const files = [...new Set(metadata.release)].sort();
const entries = [];
for (const path of files) {
  const from = resolve(source, path);
  if (!from.startsWith(source + sep)) throw Error(`Invalid release path: ${path}`);
  const bytes = await readFile(from);
  if (bytes.length > 25 * 1024 * 1024) throw Error(`Cloudflare file exceeds 25 MiB: ${path}`);
  entries.push({ path, bytes });
}
if (files.length + 2 > 20000) throw Error('Cloudflare free plan file count exceeded.');
await mkdir(output, { recursive: true });
const allowed = new Set([...files, '_headers', '404.html']);
for (const path of await readdir(output, { recursive: true })) {
  if ((await stat(resolve(output, path))).isFile() && !allowed.has(path.replaceAll('\\', '/')))
    throw Error(`Unexpected existing file in package: ${path}`);
}
for (const { path, bytes } of entries) {
  const target = resolve(output, path);
  await mkdir(dirname(target), { recursive: true });
  await writeFile(target, bytes);
}
const immutable = files.filter(path => /^assets\/archive-(cassette|assembly)\.[a-f0-9]{16}\.glb$/.test(path));
const headers = [
  '/fonts/misans-webfont-4.3.1/*\n  Cache-Control: public, max-age=31536000, immutable',
  // OCR engines live under versioned directories (v6-small, v5.1.1).
  '/vendor/ppocr/v6-small/*\n  Cache-Control: public, max-age=31536000, immutable',
  '/vendor/tesseract/v5.1.1/*\n  Cache-Control: public, max-age=31536000, immutable',
  ...immutable.map(path => `/${path}\n  Cache-Control: public, max-age=31536000, immutable`),
  ...['/', '/index.html', '/update*', '/sw.js'].map(path => `${path}\n  Cache-Control: no-cache, no-store, must-revalidate`),
  ...['/manifest.webmanifest', '/pwa-build.json'].map(path => `${path}\n  Cache-Control: no-cache, must-revalidate`),
];
await writeFile(resolve(output, '_headers'), headers.join('\n\n') + '\n');
// Missing assets must return 404 instead of being mistaken for successful HTML.
await writeFile(resolve(output, '404.html'), '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>页面不存在</title><h1>页面不存在</h1><p><a href="/">返回首页</a></p></html>');
await writeFile('release/cloudflare/latest.json', JSON.stringify({
  version: metadata.version, directory: output, files: files.length + 2,
  bytes: entries.reduce((total, entry) => total + entry.bytes.length, 0),
  largestFileBytes: Math.max(...entries.map(entry => entry.bytes.length)),
  fonts: fontStatus,
}, null, 2));
console.log(`Cloudflare package ready: ${output}\n${files.length + 2} files; ${fontStatus}.`);
