import { expect, it } from 'vitest';
import { ROSTER } from '../src/m1/roster';
import { defaults } from '../src/m1/rules';
import { recruit } from '../src/m1/economy';
import { startCampaign } from '../src/m1/world';
import { hire } from './m79-fixture';
import type { Campaign } from '../src/m1/types';

import * as game from '../src/m1/tavern';
import * as catalog from '../src/m1/tavern.params';
const owned = ['G02','G01'];
function start(overrides = {}, seed = 'm4-tavern') {
  return startCampaign(seed,{name:'酒馆',values:{...defaults(),...overrides}});
}
const shown = (s: Campaign) => s.tavern.slots.map(x => x.id);

it('§33.2 开局按格独立有放回，已招仍入池；同种同操作可重放，未锁格共用单格分布', () => {
  expect(game?.initTavern).toBeTypeOf('function');
  const s = start();
  expect(s.tavern).toEqual(start().tavern);
  expect(shown(s)).toHaveLength(5);
  expect(s.tavern).toEqual(game.initTavern(s.seed,ROSTER,owned,s.rules));
  expect(shown(s)).not.toContain(null);
  const single = start({'tavern.slots':1});
  expect(shown(single)).toEqual(shown(s).slice(0,1));
  const initial = structuredClone(s.tavern);
  const odds = catalog.conditionalOdds(s.rules,s);
  expect(odds).toEqual(game.tavernOdds(s));
  expect(odds[0]).toContain('独立有放回');
  expect(odds[1]).toContain('吕布 G02');
  expect(odds[1]).toContain('周瑜 G08');
  expect(odds.join('')).not.toMatch(/神周瑜|G18|求贤|品质/);
  expect(s.tavern).toEqual(initial);
});

it('免费反复锁解；连续首破中插入付费刷新，保持锁定位与进度；战斗中也照常结算首破', () => {
  const s = start({'start.gold':800});
  hire(s,shown(s)[0]!); // 首购后，仍可将余额刷至零。
  const last = shown(s)[4]!;
  const initial = structuredClone(s.tavern);
  for (let i=0;i<11;i++) game.toggleLock(s,4);
  expect(s.tavern.slots[4]).toEqual({ id:last, locked:true });
  for (let i=0;i<2;i++) game.onTavernClear(s);
  expect(s.tavern.rng).toBe(initial.rng);
  expect(s.wallet.gold).toBe(600);
  s.wallet.gold = 49;
  const before = structuredClone(s);
  expect(() => game.refreshTavern(s)).toThrow(/黄金不足/);
  expect(s).toEqual(before);
  s.wallet.gold++;
  game.refreshTavern(s);
  expect(s.tavern.clears).toBe(2);
  const paid = structuredClone(s.tavern);
  expect(paid.rng).not.toBe(initial.rng);
  expect(paid.slots[4]).toEqual({ id:last, locked:true });
  s.battles.other = {} as Campaign['battles'][string];
  game.onTavernClear(s);
  expect(s.tavern.rng).not.toBe(paid.rng);
  expect(s.tavern.slots[4]).toEqual({ id:last, locked:true });
  expect(shown(s).every(id => id && Object.hasOwn(s.roster,id))).toBe(true);
  expect(s.wallet).toEqual({ gold:0, troops:2000, grain:30000 });
  expect(s.tavern.clears).toBe(3);
});

it('锁定仍可招募，仅扣对应价格，留空且解锁；未展示、空格、同格重复、无钱均不可买', () => {
  const s = start({'start.gold':800});
  recruit(s,shown(s)[1]!,1);
  const id = shown(s)[0]!;
  const price = 400;
  const absent = Object.keys(ROSTER).find(x => !(x in s.heroes) && !shown(s).includes(x))!;
  game.toggleLock(s,0);
  s.wallet.gold = price-1;
  const before = structuredClone(s);
  for (const bad of [absent,'missing']) expect(() => game.takeCandidate(s,bad,0)).toThrow(/候选/);
  expect(() => game.takeCandidate(s,id,0)).toThrow(/黄金不足/);
  expect(s).toEqual(before);
  s.wallet.gold++;
  game.takeCandidate(s,id,0);
  expect(s.wallet).toEqual({ gold:0, troops:2000, grain:30000 });
  expect(s.tavern.slots[0]).toEqual({ id:null, locked:false });
  expect(s.tavern.slots.slice(1)).toEqual(before.tavern.slots.slice(1));
  expect(() => game.takeCandidate(s,id,0)).toThrow(/候选/);
  for (const i of [0,-1,1.5,5]) expect(() => game.toggleLock(s,i)).toThrow(/候选/);
});

it('全锁、唯一结果必然原样、无资格模板分别禁付费；有空位或旧候选可替换时放行', () => {
  const s = start();
  s.tavern.slots.forEach((_,i) => game.toggleLock(s,i));
  expect(() => game.refreshTavern(s)).toThrow(/锁/);
  expect(s.wallet.gold).toBe(600);
  const empty = start({},'empty');
  empty.tavern = game.initTavern(empty.seed,ROSTER,Object.keys(ROSTER),empty.rules);
  expect(game.refreshBlock(empty)).toBe('');
  empty.roster = {};
  const previous = structuredClone(empty.tavern);
  expect(() => game.initTavern(empty.seed,empty.roster,owned,empty.rules)).toThrow(/无可用抽取权重/);
  expect(() => game.refreshTavern(empty)).toThrow(/资格/);
  expect(empty.wallet.gold).toBe(600);
  expect(empty.tavern).toEqual(previous);
  const values = defaults();
  for (const d of game.tavernPool(ROSTER)) values[`tavern.weight.${d.id}`] = Number(d.id === 'G08');
  const only = startCampaign('only',{name:'单一候选',values});
  expect(shown(only)).toEqual(Array(5).fill('G08'));
  const initial = structuredClone(only.tavern);
  expect(() => game.refreshTavern(only)).toThrow(/不会改变/);
  expect(only.tavern).toEqual(initial);
  expect(only.wallet.gold).toBe(600);
  only.tavern.slots[0].id = null;
  game.refreshTavern(only);
  expect(shown(only)).toEqual(Array(5).fill('G08'));
  only.tavern.slots[2].id = 'G02';
  game.refreshTavern(only);
  expect(shown(only)).toEqual(Array(5).fill('G08'));
  expect(only.wallet.gold).toBe(500);
});

it('战斗及三类结局只读；结局不再累计首破', () => {
  for (const outcome of [null,'victory','defeat','abandon'] as const) {
    const s = start();
    s.outcome = outcome;
    if (!outcome) s.battles.battle = {} as Campaign['battles'][string];
    const original = structuredClone(s);
    expect(() => game.refreshTavern(s)).toThrow(/只读/);
    expect(() => game.toggleLock(s,0)).toThrow(/只读/);
    expect(() => game.takeCandidate(s,shown(s)[0]!)).toThrow(/只读/);
    if (outcome) game.onTavernClear(s);
    expect(s).toEqual(original);
  }
});

it('校验格数、候选、锁定、首破进度和随机状态，排除国都和洛阳', () => {
  const s = start();
  s.cities = Object.fromEntries(['home','C','LY'].map(id => [id,{id,firstCleared:true}])) as Campaign['cities'];
  game.onTavernClear(s);
  game.toggleLock(s,1);
  s.tavern.slots[0].id = s.tavern.slots[1].id = owned[0];
  game.validateTavern(s);
  const corrupt: ((t: Campaign['tavern']) => unknown)[] = [
    t => t.slots.pop(), t => t.slots[0].id = null, t => t.slots[0].id = 'bad',
    t => t.slots[0].id = 'G02#2', t => t.slots[1].id = null,
    t => Object.assign(t.slots[0],{locked:1}), t => t.clears++, t => t.rng = -1,
    t => t.rng = 2 ** 32, t => t.rng = 1.5,
  ];
  for (const mutation of corrupt) {
    const broken = structuredClone(s);
    mutation(broken.tavern);
    expect(() => game.validateTavern(broken)).toThrow(/酒馆/);
  }
});
