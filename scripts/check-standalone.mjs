// Optional offline smoke test. Requires playwright-core outside this project.
// Example: NODE_PATH=/path/to/node_modules CHROME_PATH=/usr/bin/google-chrome node scripts/check-standalone.mjs
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const file = new URL('../dist/Thousand-Legions.html', import.meta.url);
assert.ok(existsSync(file), 'Missing dist/Thousand-Legions.html; run npm run build:standalone first');
const { chromium } = createRequire(import.meta.url)('playwright-core');
const context = await chromium.launchPersistentContext('', {
  executablePath: process.env.CHROME_PATH || '/usr/bin/google-chrome',
  args: ['--no-sandbox', '--disable-background-networking'],
  offline: true,
  viewport: { width: 1600, height: 960 },
});
const page = context.pages()[0];
page.setDefaultTimeout(15000);
const fileUrl = file.href;
const errors = [];
page.on('console', message => { if (['warning', 'error'].includes(message.type())) errors.push(`console:${message.type()}:${message.text()}`); });
page.on('pageerror', error => errors.push(`page:${error.message}`));
page.on('requestfailed', request => errors.push(`failed:${request.url()}`));
page.on('request', request => {
  if (request.url() !== fileUrl && !request.url().startsWith('data:') && !request.url().startsWith('blob:')) errors.push(`external:${request.url()}`);
});
try {
  await page.goto(fileUrl, { waitUntil: 'load' });
  await page.getByRole('button', { name: '开始新局 · 前往酒馆', exact: true }).click();
  await page.waitForTimeout(500);
  const speed = page.locator('button').filter({ hasText: '8×' }).first();
  assert.ok(await speed.count(), 'missing 8× world clock control');
  await speed.click({ force: true });
  await page.waitForTimeout(500);
  await page.locator('button').filter({ hasText: '暂停' }).first().click({ force: true });
  const embedded = JSON.parse(await page.locator('#standalone-assets').textContent());
  const source = JSON.parse(readFileSync(new URL('../public/assets/manifest.json', import.meta.url), 'utf8'));
  assert.deepEqual(Object.keys(embedded.files).sort(), Object.keys(source.files).sort());
  assert.equal(await page.locator('script[src], link[rel="stylesheet"]').count(), 0);
  assert.deepEqual(errors, []);
  console.log('PASS standalone offline smoke: menu → new campaign → speed → pause; no external requests or console errors');
} finally {
  await context.close();
}
