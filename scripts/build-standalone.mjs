// Build a single-file offline release: node scripts/build-standalone.mjs
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { build, normalizePath } from 'vite';

const root = fileURLToPath(new URL('../', import.meta.url));
const target = join(root, 'dist/Thousand-Legions.html');
const registry = normalizePath(join(root, 'src/ui/assets/AssetRegistry.ts'));
const roster = normalizePath(join(root, 'src/m1/roster.ts'));

// Replace only the manifest request for this build. Runtime fallback behavior stays intact.
const localManifest = {
  name: 'thousand-legions-standalone-assets',
  enforce: 'pre',
  transform(source, id) {
    const normalized = normalizePath(id);
    if (normalized === roster) {
      const original = "!(manifest.files as Record<string,string>)[d.portrait].startsWith('/assets/generals/')";
      const standalone = "!((manifest.files as Record<string,string>)[d.portrait].startsWith('/assets/generals/') || (manifest.files as Record<string,string>)[d.portrait].startsWith('data:image/'))";
      if (!source.includes(original)) this.error('Roster asset validation changed');
      return source.replace(original, standalone);
    }
    if (normalized !== registry) return;
    const request = "fetch('/assets/manifest.json', { cache: 'no-cache' })";
    if (!source.includes(request)) this.error('AssetRegistry manifest loader changed');
    return source.replace(request, "new Response(document.getElementById('standalone-assets').textContent)");
  },
};

const { output } = await build({
  root,
  configFile: false,
  plugins: [localManifest, react()],
  logLevel: 'error',
  build: {
    write: false,
    emptyOutDir: false,
    copyPublicDir: false,
    modulePreload: false,
    cssCodeSplit: false,
    assetsInlineLimit: Infinity,
    rollupOptions: { output: { inlineDynamicImports: true } },
  },
});

const entry = output.find(item => item.type === 'chunk' && item.isEntry);
const style = output.find(item => item.type === 'asset' && item.fileName.endsWith('.css'));
const page = output.find(item => item.type === 'asset' && item.fileName === 'index.html');
const workers = output.filter(item => item.type === 'chunk' && !item.isEntry);
if (!entry || !style || !page || entry.imports.length || entry.dynamicImports.length || workers.some(worker => worker.imports.length || worker.dynamicImports.length)) {
  throw new Error(`Unexpected standalone build output: ${output.map(item => item.fileName)}`);
}

const mime = new Map([
  ['.gif', 'image/gif'],
  ['.jpg', 'image/jpeg'],
  ['.jpeg', 'image/jpeg'],
  ['.mp3', 'audio/mpeg'],
  ['.png', 'image/png'],
  ['.svg', 'image/svg+xml'],
  ['.js', 'text/javascript'],
  ['.webp', 'image/webp'],
]);
const dataUrl = (bytes, fileName) => {
  const type = mime.get(extname(fileName).toLowerCase());
  if (!type) throw new Error(`Unsupported standalone asset type: ${fileName}`);
  return `data:${type};base64,${Buffer.from(bytes).toString('base64')}`;
};
const replaceReferences = (source, references) => {
  let result = source;
  for (const [path, url] of references) result = result.replaceAll(path, url);
  return result;
};

// Public assets are not copied by this build, so embed the manifest and every listed file.
const manifest = JSON.parse(readFileSync(join(root, 'public/assets/manifest.json'), 'utf8'));
const publicUrls = new Map();
for (const [key, path] of Object.entries(manifest.files)) {
  if (!/^\/assets\/[\w./-]+$/.test(path) || path.includes('..')) throw new Error(`Invalid asset path for ${key}: ${path}`);
  const url = dataUrl(readFileSync(join(root, 'public', path)), path);
  publicUrls.set(path, url);
  manifest.files[key] = url;
}

// Vite emits assets imported from src/ separately. Inline those references as well.
const emittedUrls = new Map(
  output
    .filter(item => item.type === 'asset' && item !== style && item !== page)
    .map(item => [`/${item.fileName}`, dataUrl(item.source, item.fileName)]),
);
const allAssetUrls = new Map([...publicUrls, ...emittedUrls]);

// Worker chunks are self-contained, but Worker(new URL(...)) would otherwise request a file.
const workerUrls = new Map(
  workers.map(worker => [
    `new URL("/${worker.fileName}",import.meta.url)`,
    `URL.createObjectURL(new Blob([${JSON.stringify(worker.code)}],{type:"text/javascript"}))`,
  ]),
);
let entryCode = replaceReferences(replaceReferences(entry.code, workerUrls), allAssetUrls);
const styleSource = replaceReferences(style.source, allAssetUrls);
const assets = JSON.stringify(manifest).replaceAll('<', '\\u003c');

const html = page.source
  .replace(/<link\b[^>]*href="([^"]+)"[^>]*>/g, (tag, href) => {
    if (href === `/${style.fileName}`) return `<style>${styleSource.replace(/<\/style/gi, '<\\/style')}</style>`;
    if (allAssetUrls.has(href)) return tag.replace(href, allAssetUrls.get(href));
    throw new Error(`Unresolved link: ${href}`);
  })
  .replace(/<script\b[^>]*src="([^"]+)"[^>]*><\/script>/g, (_, src) => {
    if (src !== `/${entry.fileName}`) throw new Error(`Unresolved script: ${src}`);
    return `<script id="standalone-assets" type="application/json">${assets}</script>\n` +
      `<script type="module">${entryCode.replace(/<\/script/gi, '<\\/script')}</script>`;
  });

if (!html.includes('<style>') || !html.includes('<script id="standalone-assets"')) {
  throw new Error('Could not inline Vite entry tags');
}

mkdirSync(join(root, 'dist'), { recursive: true });
writeFileSync(target, html);
console.log(`${target}: ${Buffer.byteLength(html)} bytes, ${allAssetUrls.size} embedded assets`);
