import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { trialFrom } from '../src/m1/debugSchemes';
import { checkDefeat, recruit } from '../src/m1/economy';
import { confirmTrade, quoteTrade } from '../src/m1/market';
import { defaults } from '../src/m1/rules';
import { beginCampaign, beginTrial, decode, encode, readSave, writeSave } from '../src/m1/saves';
import { quoteTavern, recheckTavern, refreshTavern, toggleLock } from '../src/m1/tavern';
import { dispatch, finish, retreat, startCampaign } from '../src/m1/world';
import { giveGear, hire, staffed } from './m79-fixture';

// 只替代存储介质；登记、验档、序列化与读写均走公开入口。
beforeEach(() => {
  const rows = new Map<string, string>();
  vi.stubGlobal('indexedDB', undefined);
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => rows.get(key) ?? null,
    setItem: (key: string, value: string) => rows.set(key, value),
  });
});
afterEach(() => vi.unstubAllGlobals());

test('零将锁位刷至 200 金，重读后两处刷新仍保留首购，拒绝不推进随机流', async () => {
  const s = await beginCampaign(startCampaign('m79-reserve'));
  expect(s.wallet).toEqual({ gold:600, troops:2000, grain:30000 });
  expect(s.heroes).toEqual({});
  expect(s.gear).toEqual([]);
  expect(s.tavern.slots).toHaveLength(5);
  const id = s.tavern.slots[0].id!;
  toggleLock(s, 0);
  const firstRefresh = quoteTavern(s, null);
  recheckTavern(s, firstRefresh);
  refreshTavern(s);
  expect(() => recheckTavern(s, firstRefresh)).toThrow();
  expect(s.wallet.gold).toBe(550);
  for (let i = 0; i < 7; i++) refreshTavern(s);
  checkDefeat(s);
  expect(s.outcome).toBeNull();
  expect(s.wallet.gold).toBe(200);
  await writeSave(0, s);
  const loaded = (await readSave(0))!;
  expect(() => refreshTavern(loaded)).toThrow();
  expect(() => quoteTavern(loaded, null)).toThrow();
  expect(() => confirmTrade(loaded, quoteTrade(loaded, {kind:'refresh'}))).toThrow();
  expect(loaded.wallet).toEqual(s.wallet);
  expect(loaded.market).toEqual(s.market);
  expect(loaded.tavern).toEqual(s.tavern);
  expect(loaded.tavern.slots[0]).toEqual({ id, locked:true });
  recruit(loaded, id, 0);
  expect(loaded.wallet.gold).toBe(0);
  expect(loaded.hired).toEqual([id]);
  expect(loaded.tavern.slots[0]).toEqual({ id:null, locked:false });
});

test('600 金直购同名两将：锁位跨档需重新确认，存读保留两个独立实体', async () => {
  // 固定种子前两格自然同名，不改候选。
  const s = await beginCampaign(startCampaign('m79-tavern-40'));
  const id = s.tavern.slots[0].id!;
  expect(s.tavern.slots[1].id).toBe(id);
  toggleLock(s, 1);
  const old = quoteTavern(s, id, 1);
  expect(old).toMatchObject({ price:200, nextPrice:400 });
  recruit(s, id, 0);
  expect(() => recheckTavern(s, old)).toThrow();
  expect(s.wallet.gold).toBe(400);
  expect(s.tavern.slots[1]).toEqual({ id, locked:true });
  const current = quoteTavern(s, id, 1);
  expect(current.price).toBe(400);
  recheckTavern(s, current);
  recruit(s, id, 1);
  await writeSave(0, s);
  const loaded = (await readSave(0))!;
  expect(loaded.wallet.gold).toBe(0);
  expect(loaded.hired).toEqual([id, `${id}#2`]);
  expect(loaded.hired.map(key => loaded.heroes[key].templateId)).toEqual([id, id]);
});

test('试调改招募价和新批库存：已上架商品与锁定报价不变，存读和重置不污染正式档', async () => {
  // 首格为券、次格为装备。改下批只出券，避免把重新抽出的同价商品当作锁价。
  const s = await beginCampaign(startCampaign('m79-market-38'));
  const stock = structuredClone(s.market!);
  expect(stock.slots[0]).toMatchObject({ kind:'ticket', price:75 });
  expect(stock.slots[1]?.kind).toBe('gear');
  const values = { ...s.rules, 'market.goods.gear':0, 'market.goods.gem':0,
    'market.secretTicket':90, 'tavern.price.1':250 };
  const trial = await beginTrial(trialFrom(s, { name:'试价', values }), s);
  expect(trial.runId).not.toBe(s.runId);
  expect(trial.rules['tavern.price.1']).toBe(250);
  expect(trial.rules['market.secretTicket']).toBe(90);
  recruit(trial, trial.tavern.slots[0].id!, 0);
  expect(trial.wallet.gold).toBe(350);
  await writeSave(0, trial);
  const loaded = (await readSave(0, true))!;
  expect(loaded.wallet.gold).toBe(350);
  expect(loaded.market).toEqual(stock);
  confirmTrade(loaded, quoteTrade(loaded, { kind:'secret', index:0 }));
  expect(loaded.wallet.gold).toBe(275);
  expect(loaded.market).toEqual({ ...stock, tickets:1, slots:[null, ...stock.slots.slice(1)] });
  confirmTrade(loaded, quoteTrade(loaded, {kind:'refresh'}));
  expect(loaded.market!.slots).toEqual(Array(6).fill({ kind:'ticket', price:90 }));
  const reset = await beginTrial(trialFrom(loaded, {name:'恢复初值', values:defaults()}), loaded);
  expect(reset.rules).toEqual(s.rules);
  expect(reset.market).toEqual(loaded.market);
  confirmTrade(reset, quoteTrade(reset, {kind:'refresh'}));
  expect(reset.market!.batch).toBe(3);
  expect(reset.market!.slots).not.toEqual(Array(6).fill({ kind:'ticket', price:90 }));
  expect(await readSave(0)).toEqual(s);
  const saved = (await readSave(0, true))!;
  expect(saved.market).toEqual(loaded.market);
  expect(saved.rules).toEqual(s.rules);
});

test('首购出征、战中重读、封场：只入账一次，读档可再出征，终局重复写回不重发', async () => {
  const values = { ...defaults(), 'loot.normal.gearChance':100, 'loot.elite.gearChance':100 };
  const s = await beginCampaign(startCampaign('m79-settle', {name:'单队必掉', values}));
  const hero = s.tavern.slots[0].id!;
  recruit(s, hero, 0);
  const order = { hero, troop:'infantry_1' as const, count:100 };
  dispatch(s, 'A', [order]);
  expect(s.wallet.troops).toBe(1900);
  await writeSave(0, s);
  const live = (await readSave(0, true))!;
  const field = live.battles.A;
  // 仅预置一支守军已灭的封场边界，不推轮、不生成物品；由撤退触发真实结算。
  const enemy = field.units.find(u => u.side === 'defender')!;
  enemy.count = 0;
  enemy.alive = false;
  retreat(live, 'A');
  const [report] = live.reports;
  expect(report).toMatchObject({ city:field.cityId, result:'retreat', destroyed:1 });
  expect(report.drops).toHaveLength(1);
  expect(live.gear).toEqual(report.drops);
  expect(live.wallet).toEqual({ gold:400 + report.killGold!, troops:2000, grain:30000 });
  await writeSave(0, live);
  const next = (await readSave(0, true))!;
  expect(next.reports).toEqual([report]);
  expect(next.gear).toEqual(report.drops);
  expect(next.wallet).toEqual(live.wallet);
  dispatch(next, 'A', [order]);
  expect(next.battles.A.id).not.toBe(field.id);
  retreat(next, 'A');
  expect(next.reports[0].drops).toEqual([]);
  finish(next);
  await writeSave(0, next);
  await writeSave(0, next);
  const ended = (await readSave(0, true))!;
  expect(ended.receipt).toEqual({ cities:0 });
  expect(ended.reports).toHaveLength(2);
  expect(ended.gear).toEqual(report.drops);
  expect(ended.wallet).toEqual(live.wallet);
});

test('定向夹具：只扣真实招募价，拒绝无效模板和欠款，显式预置装备可往返备份', () => {
  const s = staffed('m79-fixture', ['G08', 'G31']);
  expect(s.wallet.gold).toBe(0);
  expect(s.gear).toEqual([]);
  const before = structuredClone(s.tavern);
  expect(() => hire(s, 'G18')).toThrow(/模板/);
  expect(() => hire(s, 'G08')).toThrow(/黄金不足/);
  expect(s.tavern).toEqual(before);
  giveGear(s, 'weapon');
  giveGear(s, 'weapon', 'mount');
  const copy = decode(encode(s));
  expect(copy.hired).toEqual(['G08', 'G31']);
  expect(copy.gear.map(item => item.slot)).toEqual(['weapon', 'weapon', 'mount']);
  const again = staffed(s.seed, ['G08', 'G31']);
  giveGear(again, 'weapon', 'weapon', 'mount');
  expect(copy.gear).toEqual(again.gear);
});
