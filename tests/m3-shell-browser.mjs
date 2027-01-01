// 预置边界之外的界面冒烟：NODE_PATH=<含 playwright-core 的目录> node tests/m3-shell-browser.mjs
// 只用临时 Chrome 会话和随机本地端口，不接入正在服务的版本或个人档案。
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFile } from 'node:fs/promises';
import { createServer } from 'vite';
const { chromium } = createRequire(import.meta.url)('playwright-core');
const server = await createServer({server:{host:'127.0.0.1',port:0,strictPort:true,watch:null,hmr:false}});
let browser;
try {
  await server.listen();
  browser = await chromium.launch({executablePath:process.env.CHROME_PATH || '/usr/bin/google-chrome'});
  const page = await browser.newPage({viewport:{width:1366,height:768}});
  page.setDefaultTimeout(7000);
  const errors = [];
  page.on('pageerror',e => errors.push(e.message));
  const id = t => page.getByTestId(t);
  const click = t => id(t).click();
  const button = name => page.getByRole('button',{name,exact:true}).click();
  const goDebug = async () => { await click('settings'); await click('open-debug'); await id('debug-panel').waitFor(); };
  async function edit(key,n) {
    await id('debug-search').fill(key);
    await id('param-'+key).fill(String(n));
  }
  async function checkRoundDays(expected) {
    await id('debug-search').fill('combat.roundDays');
    const input = id('param-combat.roundDays');
    assert.equal(await input.inputValue(),String(expected));
    const row = input.locator('..');
    assert.deepEqual(await row.locator(':scope > span').evaluateAll(nodes => nodes.slice(0,2).map(n=>n.textContent)),['0.25',String(expected)]);
    assert.match(await row.innerText(),/新战斗/);
  }
  async function savePage() {
    await button('菜单'); await button('存读档');
    await page.locator('.sh-slot').first().waitFor();
  }
  async function backup() {
    const [download] = await Promise.all([page.waitForEvent('download'), button('导出 JSON')]);
    return JSON.parse(await readFile(await download.path(),'utf8'));
  }
  await page.goto(server.resolvedUrls.local[0]);
  await goDebug();
  await checkRoundDays(.25);
  assert.equal(await id('debug-apply-current').count(),0);
  await click('debug-close'); await button('返回');
  await click('new-game'); await click('hero-G06'); await click('hero-G04'); await click('start-game');
  await click('neighbor-B'); await click('open-dispatch');
  assert.doesNotMatch(await page.locator('.sh-plan').innerText(),/点军略|军略点|兵阶|[一二三四1-4]阶/);
  await click('select-all'); await click('wall-G04');
  await id('count-G06').fill('143');
  await id('troop-G06').selectOption('archer_1');
  await id('preference-G06').selectOption('highest_attack');
  page.once('dialog',d => d.dismiss()); await click('select-all');
  assert.equal(await id('count-G06').inputValue(),'143');
  await button('调配'); await page.getByLabel('对调兑换方向').click();
  await page.locator('.mp-trade input').fill('1900'); await button('确认兑换'); await button('返回');
  assert.equal(await id('count-G06').inputValue(),'143');
  assert(await id('confirm-dispatch').isDisabled());
  page.once('dialog',d => d.accept()); await click('select-all');
  assert.equal(await id('count-G04').inputValue(),'100');
  assert(await id('wall-G04').isChecked());
  assert(!(await id('dispatch-G06').isChecked()));
  await button('调配'); await page.locator('.mp-trade input').fill('90'); await button('确认兑换'); await button('返回');
  assert(!(await id('dispatch-G06').isChecked()));
  page.once('dialog',d => d.accept()); await click('select-all'); await click('select-all');
  assert.equal(await id('preference-G06').inputValue(),'highest_attack');
  assert.equal(await id('troop-G06').inputValue(),'archer_1');
  assert(await id('wall-G04').isChecked());
  assert.match(await id('dispatch-totals').innerText(),/投入 1000 兵.*150 粮.*2 将/);
  await click('together'); await click('confirm-dispatch'); await click('speed-0');
  await savePage();
  const official = await backup();
  assert.equal(official.trial,false);
  assert.equal(official.payload.rules['combat.roundDays'],.25);
  assert.equal(official.payload.wallet.troops,0);
  const [a,b] = official.payload.marches;
  assert.equal(a.total,b.total);
  assert.equal(a.to,'B'); assert.equal(b.to,'B');
  await page.locator('.sh-slot').nth(1).getByText('保存').click();
  await page.locator('.sh-slot').nth(1).getByText(/第 .* 日/).waitFor();
  await button('返回'); await goDebug();
  await checkRoundDays(.25); await edit('combat.roundDays',.05);
  await id('debug-name').fill('对照试调'); await edit('supply.price',91);
  await click('debug-apply-current'); await click('debug-confirm');
  assert.match(await id('trial-badge').innerText(),/试调 · 对照试调/);
  await savePage();
  const trial = await backup();
  assert.equal(trial.payload.rules['combat.roundDays'],.05);
  assert.equal(trial.payload.rules['supply.price'],91);
  assert.deepEqual(trial.payload.marches,official.payload.marches);
  assert.deepEqual(trial.payload.strategy,official.payload.strategy);
  await click('saves-official');
  assert.deepEqual(await backup(),official);
  assert.equal(await page.locator('.sh-slot').getByText('保存',{exact:true}).count(),0);
  await page.locator('[data-layer=saves] input[type=file]').setInputFiles({name:'trial.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(trial))});
  await page.locator('.sh-toast').filter({hasText:/试调档备份/}).waitFor();
  assert.deepEqual(await backup(),official);
  await button('返回'); await button('保存退出'); await click('continue-trial');
  await button('菜单'); await goDebug(); await checkRoundDays(.05);
  assert.match(await id('param-combat.roundDays').locator('..').innerText(),/下局配置：0.25 日/);
  await click('debug-close'); await button('返回'); await button('返回');
  await savePage(); assert.deepEqual(await backup(),trial);
  await click('saves-official');
  page.once('dialog',d => d.accept()); await page.locator('.sh-slot').nth(1).getByText('读取').click();
  await page.locator('[data-layer=saves]').waitFor({state:'detached'});
  assert.equal(await id('trial-badge').count(),0);
  await savePage(); assert.deepEqual(await backup(),official);
  await click('saves-trial'); assert.deepEqual(await backup(),trial);
  await button('返回'); await button('保存退出'); await goDebug();
  await checkRoundDays(.25); await edit('combat.roundDays',3);
  await id('debug-name').fill('下局试调'); await edit('start.troops',711);
  await click('debug-apply-next'); await click('debug-confirm'); await click('debug-close'); await button('返回');
  await click('new-game'); await click('hero-G01'); await click('hero-G02');
  assert.match(await page.locator('.sh-choose footer').innerText(),/预备兵 711/);
  page.once('dialog',d => d.accept()); await click('start-game');
  assert.match(await id('trial-badge').innerText(),/下局试调/);
  await click('open-dispatch'); await click('select-all');
  assert.equal(await id('count-G02').inputValue(),'211');
  assert.equal(await id('immediate').getAttribute('aria-pressed'),'true');
  assert.match(await id('dispatch-totals').innerText(),/首轮预计入场 2 将/);
  await click('confirm-dispatch'); await click('speed-0'); await savePage();
  const fresh = await backup();
  assert.equal(fresh.payload.trial,'下局试调');
  assert.equal(fresh.payload.rules['combat.roundDays'],3);
  assert.deepEqual(fresh.payload.marches.map(m=>m.order.count),[500,211]);
  assert.notEqual(fresh.payload.marches[0].total,fresh.payload.marches[1].total);
  assert.equal(fresh.payload.wallet.troops,0);
  await click('saves-official'); assert.deepEqual(await backup(),official);
  assert.deepEqual(errors,[]);
  console.log('M3 浏览器回归通过', {seed:official.payload.seed,day:official.payload.day,orders:official.payload.marches.map(m=>m.order),trial:trial.payload.trial});
} finally {
  await browser?.close();
  await server.close();
}
