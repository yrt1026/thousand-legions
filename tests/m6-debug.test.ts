import { afterEach, expect, test, vi } from 'vitest';
import { assertCatalog, conditionalOdds, defaults, legalRange, PARAMETERS, parameterSearch, timing, validateRules } from '../src/m1/rules';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { DebugPanel } from '../src/m1/DebugPanel';
import { ROSTER } from '../src/m1/roster';
import { currentCatalog, exportScheme, nextScheme, parseScheme, projectTrial, savedSchemes, saveScheme, setNextScheme, trialFrom } from '../src/m1/debugSchemes';
import { confirmTrade, initMarket, quoteTrade } from '../src/m1/market';
import { makeGear } from '../src/m1/gear';
import { SeededRNG } from '../src/engine/rng';
import type { Campaign } from '../src/m1/types';

import { beginCampaign, beginTrial, readSave, writeSave } from '../src/m1/saves';
import { startCampaign } from '../src/m1/world';

afterEach(() => vi.unstubAllGlobals());

test('§24 数值方案独立命名空间；不兼容、缺项和错误保存不替换下局或预存', () => {
  const disk = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => disk.get(k) ?? null,
    setItem: (k: string, v: string) => disk.set(k, v),
  });
  const plan = { name: '打造', values: defaults() };
  plan.values['forge.price.0'] = 35;
  const json = exportScheme(plan);
  expect(JSON.parse(json).projectId).toBe('wangchao-bayu-v2-m7-scheme');
  for (const old of ['m5-scheme','m6-scheme']) expect(() => parseScheme(json.replace('m7-scheme', old))).toThrow(/M7/);
  const duplicate = json.replace('"forge.price.0":', '"forge.price.\\u0030": 38, "forge.price.0":');
  expect(() => parseScheme(duplicate)).toThrow(/重复.*forge.price.0/);
  saveScheme(parseScheme(json));
  expect(nextScheme()).toBeUndefined();
  setNextScheme(plan);
  const before = [...disk];
  expect(before).toHaveLength(2);
  expect(before.every(([key]) => key.startsWith('wcbyM7:7.10:'))).toBe(true);
  expect(savedSchemes()).toEqual([plan]);
  delete plan.values['forge.price.0'];
  expect(() => setNextScheme(plan)).toThrow(/forge.price.0/);
  expect([...disk]).toEqual(before);
  expect(nextScheme()?.values['forge.price.0']).toBe(35);
});

test('§16、24 名册配置相同可往返；相同键但技能定义不同不能偷换原方案', () => {
  const plan = { name: '技能配置', values: defaults() };
  const json = exportScheme(plan);
  const roster = structuredClone(ROSTER);
  expect(parseScheme(json, roster)).toEqual(plan);
  const skill = roster.G21.skill;
  skill.troop = skill.troop === 'archer' ? 'all' : 'archer';
  expect(currentCatalog(roster)).toBe(false);
  expect(() => parseScheme(json, roster)).toThrow(/名册|不兼容/);
});

test('§33.2 新局与当前试调分别核对首购金和一兵首动，不能把可兑换资源当成实有兵粮', () => {
  const v = { ...defaults(), 'start.gold': 200, 'start.troops': 1, 'start.grain': 1 };
  expect(validateRules(v)).toEqual([]);
  expect(validateRules({ ...v, 'start.troops': 0, 'start.grain': 11 }).join()).toMatch(/首购.*首战/);
  expect(validateRules({ ...v, 'start.gold': 201, 'start.grain': 0 }).join()).toMatch(/首购.*首战/);
  const s = startCampaign('首战预留', { name: '恰够首购', values: v }), before = JSON.stringify(s);
  for (const values of [
    { ...defaults(), 'tavern.price.1': 201 },
    { ...defaults(), 'troop.archer.grain': 101, 'troop.infantry.grain': 101, 'troop.cavalry.grain': 101 },
  ]) {
    expect(validateRules(values)).toEqual([]);
    expect(projectTrial(s, values).errors.join()).toMatch(/首购.*首战/);
    expect(() => trialFrom(s, { name: '仅新局可用', values })).toThrow(/首购.*首战/);
  }
  expect(JSON.stringify(s)).toBe(before);
});

test('§24、33.5 旧成长和品质参数不再接受；非法商店锁价、掉落、军略等组合逐项拒绝', () => {
  const v = defaults();
  const obsolete = { 'meta.goal': 4, 'meta.talent.1.cost': 1, 'talent.1.1.蓝': 110, 'tavern.price.紫': 250 };
  const retired = validateRules({ ...v, ...obsolete }).join();
  for (const key of Object.keys(obsolete)) expect(retired).toContain(`未知参数：${key}`);
  const errors = validateRules({ ...v, 'market.percent': 40, 'gear.1.continue': 100,
    'strategy.勇冠三军.exponent': 1, 'loot.normal.gemMin': 5, 'loot.normal.gemMax': 4,
    'market.goods.gear': 0, 'market.goods.gem': 0, 'market.goods.ticket': 0 }).join();
  for (const word of ['锁价', '续掷', '递减', '宝石等级', '权重']) expect(errors).toContain(word);
});

function paused() {
  const rules = defaults();
  Object.assign(rules, { 'market.goods.gear': 0, 'market.goods.ticket': 0 });
  return { roster: ROSTER, rules, market: initMarket('锁价',rules), goals: ['dispatch'],
    battles: { test: { m3Rules: rules } }, wallet: { gold: 600, troops: 2000, grain: 30000 }, hired: [],
    gear: [], strategy: { chosen: [] } } as unknown as Campaign;
}

test('§24、33.5 新局项不进本局；新酒馆权重保留，战中增援快照与已见货不动', () => {
  const s = paused(), before = JSON.stringify(s);
  const values = { ...s.rules, 'growth.base': 350, 'growth.gain': 8, 'tavern.slots': 4,
    'tavern.weight.G08': 110, 'market.slots': 2, 'combat.roundLimit': 37, 'xp.shared': 7,
    'start.gold': 211, 'strategy.勇冠三军.exponent': 0.8 };
  const trial = trialFrom(s, { name: '试调', values });
  expect(trial.trialPlan?.values).toEqual(values);
  expect(trial.rules).toEqual({ ...s.rules, 'tavern.weight.G08': 110, 'market.slots': 2, 'combat.roundLimit': 37, 'xp.shared': 7 });
  expect(trial.battles.test.m3Rules?.['combat.roundLimit']).toBe(100);
  expect(trial.market).toEqual(s.market);
  expect(trial.market).not.toBe(s.market);
  expect(trial.wallet.gold).toBe(600);
  expect(JSON.stringify(s)).toBe(before);
});

test('§19、24 不能通过修改售回价倒卖已锁价商品；不改原价，售罄后可用', () => {
  const s = paused(), before = JSON.stringify(s);
  const plan = { name: '涨价', values: { ...s.rules, 'forge.gemPrice': 3, 'market.gemBase': 2 } };
  expect(validateRules(plan.values)).toEqual([]);
  expect(() => trialFrom(s, plan)).toThrow(/神秘商店.*锁价/);
  expect(JSON.stringify(s)).toBe(before);
  s.market!.slots.fill(null);
  expect(trialFrom(s, plan).rules).toEqual(plan.values);
});

test('§25 定向试调：只改普通行阶级起点，在同随机流中生成的新装备实际改变，旧件不变', () => {
  const s = paused();
  const nextItem = (game: Campaign) => makeGear(new SeededRNG('同件'), game.rules, 0, '实例', '普通');
  const original = nextItem(s);
  s.gear.push(original);
  const trial = trialFrom(s, { name: '起点', values: { ...s.rules, 'gear.0.start': 15 } });
  expect(nextItem(trial).material).toBe(original.material + 14);
  expect(trial.gear).toEqual([original]);
  expect(nextItem(s)).toEqual(original);
});

test('§25、33.1 暂停位置复制、真实试调买券并存读：实扣 7 金，正式战绩、进度、原价和余额不动', async () => {
  const s = await beginCampaign(startCampaign('M6-试调验证'));
  const before = await readSave(0);
  const plan = { name: '保护券试调', values: { ...s.rules, 'market.ticket': 7 } };
  const trial = await beginTrial(trialFrom(s, plan), s);
  expect(trial.runId).not.toBe(s.runId);
  const order = { kind: 'regular', product: { kind: 'ticket' }, count: 1 } as const;
  expect(quoteTrade(s, order).delta).toBe(-100);
  confirmTrade(trial, quoteTrade(trial, order));
  await writeSave(0, trial);
  const loaded = (await readSave(0, true))!;
  expect(loaded.wallet.gold).toBe(s.wallet.gold - 7);
  expect(loaded.market!.tickets).toBe(1);
  expect(loaded.trialPlan).toEqual(plan);
  expect(quoteTrade(loaded, order).delta).toBe(-7);
  expect(loaded.goals).toEqual(['shop']);
  expect(before?.goals).toEqual([]);
  for (const key of ['points', 'levels', 'bonus', 'preparation']) expect(loaded).not.toHaveProperty(key);
  expect(await readSave(0)).toEqual(before);
  const edited = await beginTrial(trialFrom(loaded, { name: '续调', values: defaults() }), loaded);
  expect(edited.runId).toBe(loaded.runId);
  expect(quoteTrade(edited, order).delta).toBe(-100);
  expect(edited.market).toEqual(loaded.market);
});

test('§24 修改器入口列出各域时点，可按下一笔、后续装备、战斗或结算筛选', () => {
  assertCatalog();
  const times = Object.fromEntries(PARAMETERS.map(p => [p.key, timing(p)]));
  expect(times).toMatchObject({
    'start.gold': '仅新局', 'growth.base': '仅新局', 'market.slots': '神秘商店新批次',
    'gear.0.start': '下件装备生成', 'forge.fee': '下一笔交易', 'xp.shared': '下次未结算交战',
    'combat.roundLimit': '下一场战斗', 'tavern.weight.G08': '酒馆新候选', 'strategy.slots': '军略新选项',
    'market.quote.1.1': '神秘商店新批次', 'tavern.price.1': '下一笔交易',
  });
  expect(Object.keys(times)).toEqual(Object.keys(defaults()));
  expect(PARAMETERS).toHaveLength(Object.keys(times).length);
  expect(Object.keys(times).filter(k => /^(march|meta|talent)\.|\.marchSpeed$|^strategy\.疾行/.test(k))).toEqual([]);
  for (const id of ['growth.maxLevel','troop.archer.hp','meta.city','meta.victory','recovery.guard','xp.damage']) {
    expect(Object.hasOwn(times, id)).toBe(false);
  }
  const titles = conditionalOdds(defaults()).map(d => d.title);
  expect(titles).toEqual(expect.arrayContaining(['神秘商店','装备生成','战后掉落','军略','酒馆']));
  const html = renderToStaticMarkup(createElement(DebugPanel, { s: null, close() {}, apply() {} }));
  expect(html).not.toMatch(/新局筹备|debug-tracks|霸业点/);
  for (const text of ['debug-timing','下件装备生成','酒馆新候选','下一场战斗','神秘商店新批次','只看改动']) {
    expect(html.includes(text), text).toBe(true);
  }
});

test('§24 数值表明示开区间，中文搜索优先展示技能而非数千个目标序号', () => {
  expect(legalRange).toBeTypeOf('function');
  for (const [key, expected] of [['gear.3.continue','0 ≤ 值 < 100'], ['strategy.勇冠三军.exponent','0 < 值 < 1']]) {
    expect(legalRange(PARAMETERS.find(p => p.key === key)!)).toBe(expected);
  }
  const find = parameterSearch(PARAMETERS);
  const rows = find('百步穿杨', '', '下一场战斗');
  expect(rows[0].key).toMatch(/^skill\./);
  expect(rows.at(-1)?.key).toMatch(/^combat\.target\./);
  expect(find('神秘商店 保护券 锁价', '军需与招募', '').map(p => p.key)).toEqual(['market.secretTicket']);
});
