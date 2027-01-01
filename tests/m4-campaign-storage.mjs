// NODE_PATH=<playwright-core 所在 node_modules> node tests/m4-campaign-storage.mjs
// 独立浏览器上下文，直接执行游戏模块。只验同源存储，不作玩家界面/自然局证据。
import { strict as assert } from 'node:assert';
import { createRequire } from 'node:module';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'vite';

const { chromium } = createRequire(import.meta.url)('playwright-core');
const cacheDir = await mkdtemp(join(tmpdir(), 'm4-campaign-'));
let browser, server;
try {
  server = await createServer({ configFile: false, cacheDir, optimizeDeps: { entries: ['src/m1/saves.ts'] }, server: {
    host: '127.0.0.1', port: 0, watch: null, hmr: false,
  } });
  await server.listen();
  browser = await chromium.launch({ executablePath: process.env.CHROME ?? '/usr/bin/google-chrome', headless: true });
  const page = await browser.newPage();
  page.on('pageerror', e => { throw e; });
  await page.route('**/m4-campaign-probe', route => route.fulfill({ contentType: 'text/html', body: '<!doctype html>' }));
  await page.goto(`${server.resolvedUrls.local[0]}m4-campaign-probe`);
  await page.evaluate(async () => {
    localStorage.setItem('wcbyM3:0', '旧档');
    await new Promise((resolve, reject) => {
      const req = indexedDB.open('wangchao_bayu_v2_m3_db', 1);
      req.onerror = () => reject(req.error);
      req.onupgradeneeded = () => req.result.createObjectStore('saves').put('旧档', 'wcbyM3:0');
      req.onsuccess = () => { req.result.close(); resolve(); };
    });
  });
  for (const backend of ['indexedDB', 'localStorage']) {
    const run = async writing => page.evaluate(async ({ writing, backend }) => {
      const log = [];
      if (backend === 'localStorage') Object.defineProperty(window, 'indexedDB', { value: undefined });
      else {
        const open = indexedDB.open.bind(indexedDB);
        indexedDB.open = (name, ...args) => { log.push(name); return open(name, ...args); };
      }
      for (const method of ['getItem','setItem','removeItem']) {
        const original = Storage.prototype[method];
        Storage.prototype[method] = function (key, ...args) {
          log.push(key); return original.call(this, key, ...args);
        };
      }
      const { createCampaign, advance, dispatch } = await import('/src/m1/world.ts');
      const { writeSave, readSave, encode, decode } = await import('/src/m1/saves.ts');
      const { toggleLock, refreshTavern } = await import('/src/m1/tavern.ts');
      const { trialFrom } = await import('/src/m1/debugSchemes.ts');
      if (writing) {
        if (await readSave(0)) throw Error('误读他版或其他后端');
        const g = createCampaign('m4-storage-' + backend, 'G01', 'G04');
        toggleLock(g, 2);
        dispatch(g, 'A', [{ hero: 'G01', count: 930, troop: 'archer_1' }]);
        advance(g, 100);
        if (g.reports[0].result !== 'win') throw Error('首破失败');
        const t = trialFrom(g, { name: '费率', values: { ...g.rules, 'tavern.fee': 17 } });
        await Promise.all([writeSave(0, g), writeSave(0, t)]);
      }
      const a = await readSave(0), b = await readSave(0, true);
      const backup = decode(encode(a));
      for (const s of [a, b, backup]) refreshTavern(s);
      if (encode(a) !== encode(backup)) throw Error('续抽与备份不一致');
      if (JSON.stringify(a.tavern) !== JSON.stringify(b.tavern)) throw Error('同种续抽不一致');
      return { log, seed: a.seed, slots: a.tavern.slots, clears: a.tavern.clears,
        day: a.day, report: a.reports[0].id, rng: a.tavern.rng, gold: [a.wallet.gold, b.wallet.gold] };
    }, { writing, backend });
    await page.reload();
    const { log: writes, ...saved } = await run(true);
    await page.reload();
    const { log: reads, ...loaded } = await run(false);
    assert.deepEqual(loaded, saved);
    assert.equal(loaded.seed, 'm4-storage-' + backend);
    assert.equal(loaded.clears, 1);
    assert.equal(loaded.slots[2].locked, true);
    assert.deepEqual(loaded.gold, [610, 643]);
    const access = [...new Set([...writes, ...reads])].sort();
    assert.deepEqual(access, backend === 'indexedDB' ? ['wangchao_bayu_v2_m4_db'] : ['wcbyM4:0', 'wcbyM4:trial:0']);
    console.log(JSON.stringify({ backend, access, ...loaded }));
  }
  await page.reload();
  const old = await page.evaluate(async () => {
    const value = await new Promise((resolve, reject) => {
      const req = indexedDB.open('wangchao_bayu_v2_m3_db');
      req.onerror = () => reject(req.error);
      req.onsuccess = () => {
        const db = req.result, get = db.transaction('saves').objectStore('saves').get('wcbyM3:0');
        get.onsuccess = () => { db.close(); resolve(get.result); };
        get.onerror = () => reject(get.error);
      };
    });
    return [value, localStorage.getItem('wcbyM3:0')];
  });
  assert.deepEqual(old, ['旧档', '旧档']);
  console.log('M3 sentinels unchanged');
} finally {
  await browser?.close();
  await server?.close();
  await rm(cacheDir, { recursive: true, force: true });
}
