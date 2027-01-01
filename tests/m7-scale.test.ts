import { expect, it } from 'vitest';
import { buildWorld, ensureGuards, frontierOrigins, intel } from '../src/m1/worldMap';
import { worldSeed } from '../src/m1/cycle';
import type { Campaign } from '../src/m1/types';
import { params } from '../src/m1/world.params';
import type { Values } from '../src/m1/params';

function smallRules(): Values {
  const v: Values = Object.fromEntries(params.map(p => [p.key, p.value]));
  for (let t = 1; t <= 7; t++) v[`guard.${t}.teams.min`] = v[`guard.${t}.teams.max`] = t;
  return v;
}

it('同一显示键只映射一次：第二世界一级城和 BOSS 分别用五级与独立延伸行', () => {
  const rules = smallRules();
  rules['guard.5.defense'] = 4;
  rules['guard.6.defense'] = 7;
  const before = {...rules};
  const w = buildWorld('二周目', undefined, rules, 2);
  expect(w.cities.A).toMatchObject({tier:1, strong:false, cityDefenseBonusPct:4, guards:{teams:5}});
  expect(w.cities.LY).toMatchObject({tier:7, strong:false, cityDefenseBonusPct:12, guards:{teams:11}});
  expect(rules).toEqual(before);
});

it('按初始种子和周目复原情报中的同一支守军，残兵不重掷', () => {
  const rules = smallRules(), seed = '原始', cycle = 3;
  expect(worldSeed(seed, 1)).toBe(seed);
  const derived = worldSeed(seed, cycle);
  expect(derived).not.toBe(worldSeed(seed, 2));
  const s = {...buildWorld(derived, undefined, rules, cycle), seed, cycle, rules};
  const c = s.cities.A, summary = c.guards;
  ensureGuards(s, 'A');
  expect(c.guards).toEqual(summary);
  expect(c.garrisonUnits).toHaveLength(9);
  expect(c.garrisonUnits.reduce((n,g) => n + g.count, 0)).toBe(summary!.total);
  c.garrisonUnits[0].count--;
  const copy = structuredClone(c.garrisonUnits);
  ensureGuards(s, 'A');
  expect(c.garrisonUnits).toEqual(copy);
});

it('§29.2 按城级显示并标出四级关隘，旧交通、行军、城名不参与参数表', () => {
  const w = buildWorld('显示', undefined, smallRules());
  expect(new Set(Object.values(w.cities).map(c => c.name))).toEqual(new Set([
    '家','1级城','2级城','3级城','4级城','4级关隘','5级城','6级城','BOSS城',
  ]));
  const gates = Object.values(w.cities).filter(c => c.gate);
  expect(gates).toHaveLength(10);
  for (const gate of gates) expect(gate).toMatchObject({name:'4级关隘',tier:4,kind:'inner'});
  expect(Object.values(w.cities).some(c => c.kind === 'pass')).toBe(false);
  expect(params.some(p => /^(march\.|map\.(name|homeTraffic|traffic|distance|offset))/.test(p.key))).toBe(false);
});

it('领取新前沿时保留双向原路和入口，未相邻、已占和无效目标返回空', () => {
  const w = buildWorld('前沿', undefined, smallRules());
  const s = {...w, battles:{}, roads:[['home','A'],['A','B'],['C','B'],['home','C'],['B','LY']]
    .map(([from,to]) => ({from,to,id:from+to,baseDistance:2}))} as Campaign;
  expect(frontierOrigins(s,'A')).toEqual(['home']);
  expect(frontierOrigins(s,'B')).toEqual([]);
  expect(intel(s,'B')).toBe(false);
  s.cities.A.owner = s.cities.C.owner = 'player';
  expect(frontierOrigins(s,'B')).toEqual(['A','C']);
  expect(intel(s,'B')).toBe(true);
  expect(frontierOrigins(s,'LY')).toEqual([]);
  s.cities.B.owner = 'player';
  expect(frontierOrigins(s,'LY')).toEqual(['B']);
  expect(frontierOrigins(s,'B')).toEqual([]);
  expect(frontierOrigins(s,'?')).toEqual([]);
});
