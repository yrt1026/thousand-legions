import { expect, it } from 'vitest';
import { createNewCampaign } from '../src/engine/gameController';
import { deserializeGameState, serializeGameState } from '../src/storage/serializer';
import { advanceWorldDays } from '../src/engine/economy';
import { buyRegular, buyMystery, refreshMystery, MYSTERY_PACKS, REGULAR_GOODS } from '../src/engine/economy/shopEngine';
import { createCityBattleSession } from '../src/engine/combat';

const fresh = (seed = 'E-SHOP') => createNewCampaign({ seed, destinyId: 'yu' });
const deals = {
  protectionTickets: [1,6], emery: [30,5], socketHigh: [1,15], classBook2: [1,12],
  awakenScroll: [1,32], recruitToken: [5,2],
};

it('02 §7.2 首批四种、免费、独立随机流、快进/读档不重抽，V2 缺货架字段时保留资产', () => {
  const game = fresh();
  const initial = structuredClone(game.mysteryShop);
  expect(initial?.offers).toHaveLength(4);
  expect(initial.offers.every(o => !o.sold && Object.hasOwn(deals, o.item))).toBe(true);
  expect(new Set(initial.offers.map(o => o.item)).size).toBe(4);
  expect(game.gold).toBe(60);
  expect(fresh().mysteryShop).toEqual(initial);
  const legacy = JSON.parse(serializeGameState(game));
  delete legacy.payload.mysteryShop;
  legacy.payload.items.awakenScroll = 8;
  const upgraded = deserializeGameState(JSON.stringify(legacy));
  expect(upgraded).toMatchObject(legacy.payload);
  expect(upgraded.mysteryShop).toEqual(initial);
  advanceWorldDays(upgraded, 32, {}, true);
  expect(upgraded.day).toBeGreaterThan(30);
  expect(deserializeGameState(serializeGameState(upgraded)).mysteryShop).toEqual(initial);
});

const regular = {
  marrowPill: 3000, classBook1: 8000, socketLow: 3000, socketMid: 12000,
  classBook2: 15, socketHigh: 20, awakenScroll: 40,
};

it('两页只允许指定消耗品，不允许越架买、非正整数、溢出、伪键或开局未确认', () => {
  expect(Object.keys(REGULAR_GOODS).sort()).toEqual(Object.keys(regular).sort());
  expect(Object.keys(MYSTERY_PACKS).sort()).toEqual(Object.keys(deals).sort());
  const g = fresh();
  const before = structuredClone(g);
  for (const n of [-5, 0, 1.5, NaN, Infinity, Number.MAX_SAFE_INTEGER]) expect(buyRegular(g, 'socketLow', n).ok).toBe(false);
  for (const item of ['expBooks','souls','G17','mount','gem','chest','__proto__','constructor']) {
    expect(buyRegular(g, item, 1).ok).toBe(false);
    expect(buyMystery(g, item, 1).ok).toBe(false);
  }
  expect(buyRegular(g, 'protectionTickets', 1).ok).toBe(false);
  expect(buyMystery(g, 'socketLow', 1).ok).toBe(false);
  g.choosingVault = true;
  expect(buyRegular(g, 'awakenScroll', 1).ok).toBe(false);
  g.choosingVault = false;
  expect(g).toEqual(before);
});

it.each(Object.keys(regular) as Array<keyof typeof regular>)('常备 %s：差一拒绝，精确余额成功，可重复，整单支付', item => {
  const g = fresh();
  const price = regular[item];
  const gold = price < 100;
  const stock = g.items[item];
  for (const count of [1,3]) {
    const total = price * count;
    if (gold) g.gold = total - 1; else g.resources.copper = total - 1;
    const before = structuredClone(g);
    expect(buyRegular(g, item, count).ok).toBe(false);
    expect(g).toEqual(before);
    if (gold) g.gold++; else g.resources.copper++;
    expect(buyRegular(g, item, count).ok).toBe(true);
    expect(g.gold).toBe(gold ? 0 : before.gold);
    expect(g.resources.copper).toBe(gold ? before.resources.copper : 0);
    expect(g.items).toEqual({ ...before.items, [item]: before.items[item] + count });
  }
  expect(g.items[item]).toBe(stock + 4);
});

it('神秘六种包全价格边界，售罄与余额跨季存读；5 金换批，禁止旧批次误购', () => {
  const g = fresh();
  const seen = new Set<string>();
  for (let i = 1; i <= 5; i++) {
    const { offers, batch } = g.mysteryShop;
    expect(batch).toBe(i);
    expect(new Set(offers.map(o => o.item)).size).toBe(4);
    expect(offers.every(o => !o.sold)).toBe(true);
    const missing = Object.keys(deals).find(k => !offers.some(o => o.item === k))!;
    expect(buyMystery(g, missing, batch).ok).toBe(false);
    for (const { item } of offers) {
      const [qty, price] = deals[item];
      seen.add(item);
      const items = { ...g.items };
      g.gold = price - 1;
      const before = structuredClone(g);
      expect(buyMystery(g, item, batch).ok).toBe(false);
      expect(g).toEqual(before);
      g.gold++;
      expect(buyMystery(g, item, batch - 1).ok).toBe(false);
      expect(buyMystery(g, item, batch).ok).toBe(true);
      expect(g.gold).toBe(0);
      expect(g.items).toEqual({ ...items, [item]: items[item] + qty });
      g.gold = 60;
      expect(buyMystery(g, item, batch).ok).toBe(false);
      expect(g.gold).toBe(60);
    }
    advanceWorldDays(g, 31, {}, true);
    const loaded = deserializeGameState(serializeGameState(g));
    expect(loaded.mysteryShop.offers.every(o => o.sold)).toBe(true);
    expect(buyMystery(loaded, offers[0].item, batch).ok).toBe(false);
    g.gold = 4;
    const before = structuredClone(g);
    expect(refreshMystery(g, batch).ok).toBe(false);
    expect(g).toEqual(before);
    g.gold++;
    expect(refreshMystery(g, batch).ok).toBe(true);
    expect(g.items).toEqual(before.items);
    expect(g.rngState).toBe(before.rngState);
    expect(g.gold).toBe(0);
    g.gold = 60;
    expect(refreshMystery(g, batch).ok).toBe(false);
  }
  expect(seen).toEqual(new Set(Object.keys(deals)));
});

it('重复货架拒绝读档及扣金，不重抽', () => {
  const g = fresh();
  const [a, b] = g.mysteryShop.offers;
  a.item = b.item;
  const original = structuredClone(g);
  expect(() => deserializeGameState(serializeGameState(g))).toThrow(/货架/);
  expect(buyMystery(g, b.item, 1).ok).toBe(false);
  expect(refreshMystery(g, 1).ok).toBe(false);
  expect(g).toEqual(original);
});

it('观战与试炼拒绝交易，正常暂停可购，后台会战不禁用', () => {
  const g = fresh();
  const city = g.cities.city_inner_1;
  const b = createCityBattleSession({ id: 'shop', city, neighbors: [], day: 1, rngState: 42 });
  g.activeBattles[city.id] = b;
  expect(buyRegular(g, 'classBook1', 1).ok).toBe(true);
  for (const trial of [false,true]) {
    g.watchingBattleCityId = trial ? null : city.id;
    if (trial) b.secretRealmId = 'julu';
    const before = structuredClone(g);
    expect(buyRegular(g, 'classBook1', 1).ok).toBe(false);
    expect(buyMystery(g, g.mysteryShop.offers[0].item, 1).ok).toBe(false);
    expect(refreshMystery(g, 1).ok).toBe(false);
    expect(g).toEqual(before);
  }
});
