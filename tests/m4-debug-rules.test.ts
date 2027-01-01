import { expect, it } from 'vitest';
import type { Param, Values } from '../src/m1/params';
import * as rules from '../src/m1/rules';
import { ROSTER, five, type Roster } from '../src/m1/roster';
import { SeededRNG } from '../src/engine/rng';
import { oddsText, weightedIndex } from '../src/m1/worldRoads';

// 从 m4-fix-weight 分离的通用权重回归，独立于地图规模和掉落表。
it('正权 1:3 缩到次正规数仍逐抽等价，不命中首、中、尾零权，不多耗随机数', () => {
  const tiny = Number.MIN_VALUE;
  const weights = [0, tiny, 0, 3 * tiny, 0];
  expect(oddsText([1, 2, 3, 4, 5], weights)).toBe('1 0%、2 25%、3 0%、4 75%、5 0%');
  const rng = new SeededRNG('audit'), control = new SeededRNG('audit');
  const picks = Array.from({ length: 1024 }, () => weightedIndex(rng, weights, true));
  expect(picks).toEqual(Array.from({ length: picks.length }, () => control.next() < .25 ? 1 : 3));
  expect(rng.getState()).toBe(control.getState());
});

it('相对权重、百分比、等权的交替抽选序列及游标稳定', () => {
  const rng = new SeededRNG('audit');
  const pools = [[1,1,1,1], [80,20,0,0], [25,38,25,9,2,1], [100/3,100/3,100/3], [20,60,20]];
  expect(Array.from({ length: 20 }, (_, i) => weightedIndex(rng, pools[i % pools.length])))
    .toEqual([2,0,0,0,1, 1,0,1,2,1, 0,0,1,0,1, 0,0,4,2,0]);
  expect(rng.getState()).toBe(2093408716);
});

const choice = (key: string, weightGroup: string): Param => ({ key, label: `项目${key}`, group: '军略', unit: '权重',
  when: '新抽选或刷新', weightGroup, min: 0, max: 1000, value: 1, integer: false });

it('10 相对权重和百分行分别校验：组内可有零，拒绝整组归零、负值、畸形及部分方案', () => {
  const table = [choice('a','选甲'), choice('b','选甲'), choice('c','选乙'), choice('d','选乙'),
    { ...choice('e','选乙'), weightGroup: undefined, sum: '互斥' }];
  const v: Values = { a: 0, b: .125, c: 10, d: 12, e: 100 };
  expect(rules.checkValues(table,v)).toEqual([]);
  const bad = rules.checkValues(table, { ...v, b: 0, e: 99 }).join();
  expect(bad).toMatch(/选甲.*正/);
  expect(bad).not.toContain('选乙');
  expect(bad).toMatch(/互斥.*100/);
  for (const a of [-1, NaN, Infinity, '1', null, undefined]) expect(rules.checkValues(table, { ...v, a }).join()).toContain('项目a');
});

it('10 权重折算基于完整组而非可见页，零项不缺失，大于100项不会截断；无效组不伪报概率', () => {
  const table = Array.from({ length: 150 }, (_, i) => choice('x' + i, '大表'));
  const v = Object.fromEntries(table.map(p => [p.key, 0]));
  expect(rules.weightOdds).toBeTypeOf('function');
  expect(rules.weightOdds(table, v).has('x0')).toBe(false);
  v.x149 = 3; v.x0 = 1;
  const odds = rules.weightOdds(table, v);
  expect([odds.get('x0'), odds.get('x100'), odds.get('x149')]).toEqual([25, 0, 75]);
  expect(rules.weightOdds(table, { ...v, x80: -1 }).size).toBe(0);
  expect(rules.weightOdds(table, { ...v, x80: 1001 }).size).toBe(0);
});

it('§33.2 部分方案同时指出缺项与招募档位倒挂；非数值对象拒绝而不在比较权重时抛异常', () => {
  const v = rules.defaults();
  delete v['tavern.fee']; v['tavern.price.3'] = v['tavern.price.2'] - 1;
  const bad = { ...v, 'tavern.weight.G04': { toString: 3 } };
  const errors = rules.validateRules(bad).join();
  expect(errors).toContain('tavern.weight.G04');
  expect(errors).toContain('tavern.fee');
  expect(errors).toMatch(/招募价格.*前一档/);
});

it('10 新录入将的五维、技能及酒馆项使用指定名册；恢复默认不会串表', () => {
  expect(rules.parametersFor).toBeTypeOf('function');
  const r: Roster = structuredClone(ROSTER);
  r.G93 = { ...r.G08, id: 'G93', name: '校验将', skill: { ...r.G08.skill, id: 'test_fire', name: '校验火' } };
  const table = rules.parametersFor(r), v = rules.defaults(r);
  expect(rules.validateRules(v, r)).toEqual([]);
  expect(Object.keys(v)).toEqual(table.map(p => p.key));
  expect(rules.validateRules(v).join()).toContain('skill.test_fire.damage');
  expect(rules.validateRules(rules.defaults(), r).join()).toContain('hero.G93.weight.intellect');
  const before = five(r.G93, 1, v);
  v['hero.G93.weight.intellect']++;
  expect(rules.validateRules(v, r)).toEqual([]);
  const after = five(r.G93, 1, v);
  expect(after.intellect).toBeGreaterThan(before.intellect);
  expect(rules.defaults(r)['hero.G93.weight.intellect']).toBe(r.G93.weights[1]);
  expect(rules.defaults()['hero.G93.weight.intellect']).toBeUndefined();
  const row = table.find(p => p.group === '军需与招募' && p.label.includes('校验将') && p.weightGroup)!;
  expect(row.when).toBe('新抽选或刷新');
  const pool = table.filter(p => p.weightGroup === row.weightGroup);
  for (const p of pool) v[p.key] = 0;
  expect(rules.validateRules(v, r).join()).toContain(row.weightGroup);
  v[row.key] = 1;
  expect(rules.weightOdds(table, v).get(row.key)).toBe(100);
  console.info(JSON.stringify({ source: 'G93/1级', before, after, pool: pool.map(p => p.key), only: row.key }));
});
