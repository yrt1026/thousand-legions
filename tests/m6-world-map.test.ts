import { expect, it } from 'vitest';
import { buildWorld, ensureGuards } from '../src/m1/worldMap';
import { params, validateWorldRules } from '../src/m1/world.params';
import { layout } from '../src/m1/worldRoads';
import { SeededRNG } from '../src/engine/rng';

const rules = Object.fromEntries(params.map(p => [p.key, p.value]));

it('24、29 试调城数、路数与分区；非法组合拒绝', () => {
  const v = {...rules,'map.cities.min':1000,'map.roads.min':4,'map.roads.max':5,'map.inner.1':5,'map.gates':4};
  const {cities,roads} = buildWorld('四通',undefined,v);
  const all = Object.values(cities);
  expect(all).toHaveLength(1000);
  expect(all.filter(c => c.tier === 1)).toHaveLength(5);
  expect(all.filter(c => c.gate)).toHaveLength(4);
  expect(all.every(c => c.layer <= 4 ? c.tier === c.layer : c.tier >= 4)).toBe(true);
  const degrees = new Map<string,number>();
  for (const {from,to} of roads) for (const id of [from,to]) degrees.set(id,(degrees.get(id) ?? 0)+1);
  expect(new Set(degrees.values())).toEqual(new Set([4,5]));
  expect(['A','B','C'].every(id => cities[id].layer === 1 && cities[id].tier === 1)).toBe(true);
  expect(validateWorldRules({...v,'map.inner.1':3}).join()).toContain('一级城');
  expect(params.some(p => p.key === 'recovery.guard')).toBe(false);
});

it('29 全部合法规模均不直连 BOSS，边缘无孤城', () => {
  for (let n = 500; n <= 1000; n++) {
    const {layers,roads} = layout(new SeededRNG(`国都-${n}`),n,0,rules);
    expect(layers.flat().length).toBe(n);
    expect(layers[1]).toHaveLength(4);
    expect(layers[1]).not.toContain('LY');
    const degrees = new Map<string,number>();
    for (const {from,to} of roads) for (const id of [from,to]) degrees.set(id,(degrees.get(id) ?? 0)+1);
    expect(degrees.size === n && [...degrees.values()].every(x => x>=3 && x<=6)).toBe(true);
  }
},15000);

it('未交战只入档汇总，铁壁倍数与精英率实改，重载、按不同顺序物化不变', () => {
  const v = {...rules,'guard.1.elite':100,'guard.1.teams.min':3,'guard.scale.low':0,'guard.scale.high':0,
    'guard.skill.必中':0,'guard.skill.反击':0,'guard.skill.破防':0};
  const s = {...buildWorld('铁壁',undefined,v),rules:v,cycle:1};
  expect(Object.values(s.cities).every(c => !c.garrisonUnits.length)).toBe(true);
  expect(s.cities.A.guards).toMatchObject({teams:3,total:540});
  const copy = JSON.parse(JSON.stringify(s));
  ensureGuards(s,'LY'); ensureGuards(s,'A'); ensureGuards(copy,'A'); ensureGuards(copy,'LY');
  expect(s.cities.A.garrisonUnits.every(g => g.elite === '铁壁' && g.stats.toughness === 96 && g.stats.bravery === 48 && g.stats.agility === 18 && g.maxCount === 180)).toBe(true);
  expect(copy.cities.A.garrisonUnits).toEqual(s.cities.A.garrisonUnits);
  expect(copy.cities.LY.garrisonUnits).toEqual(s.cities.LY.garrisonUnits);
  s.cities.A.garrisonUnits[0].count = 0;
  ensureGuards(s,'A');
  expect(s.cities.A.garrisonUnits[0].count).toBe(0);
});

it('14 巨图：图连通、无自环重边、按最少边数定层，首城不同且各有低级出口', () => {
  for (const seed of ['并州','西凉','北海']) {
    const { cities, roads } = buildWorld(seed);
    const all = Object.values(cities);
    expect(all.length).toBeGreaterThanOrEqual(500);
    expect(all.length).toBeLessThanOrEqual(1000);
    // §26.2 同级同名，仅节点和原路标识保持唯一。
    expect(new Set(all.map(c => c.id)).size).toBe(all.length);
    expect(new Set(roads.map(r => r.id)).size).toBe(roads.length);
    expect(all.every(c => c.name === (c.id === 'home' ? '家' : c.id === 'LY' ? 'BOSS城' : c.gate ? '4级关隘' : `${c.tier}级城`))).toBe(true);
    expect(new Set(all.map(c => `${c.x}:${c.y}`)).size).toBe(all.length);
    const adj: Record<string, Set<string>> = Object.fromEntries(all.map(c => [c.id, new Set<string>()]));
    for (const r of roads) { adj[r.to].add(r.from); adj[r.from].add(r.to); }
    expect(all.every(c => !adj[c.id].has(c.id) && adj[c.id].size >= 3 && adj[c.id].size <= 6)).toBe(true);
    expect(all.reduce((n,c) => n + adj[c.id].size, 0)).toBe(roads.length*2);
    const walk = (first:string, skip?:string) => {
      const levels = new Map([[first, 0]]);
      for (const [id, d] of levels) for (const n of adj[id]) if (n !== skip && !levels.has(n)) levels.set(n,d+1);
      return levels;
    };
    const d = walk('home');
    expect(all.every(c => c.layer === d.get(c.id))).toBe(true);
    expect([...adj.home].filter(id => walk(id,'home').has('LY')).length).toBeGreaterThanOrEqual(2);
    expect(all.filter(c => [...adj[c.id]].filter(i => cities[i].layer < c.layer).length >= 2).length).toBeGreaterThanOrEqual(2);
    expect(cities.LY.tier).toBe(7);
    expect(new Set(all.map(c => c.tier))).toEqual(new Set([0,1,2,3,4,5,6,7]));
    expect(all.every(c => c.strong === (c.tier >= 4 && c.tier < 7))).toBe(true);
    const exits = ['A','B'].map(id => {
      expect(adj.home.has(id) && cities[id].tier === 1).toBe(true);
      return [...adj[id]].filter(i => i !== 'home' && cities[i].tier <= 2);
    });
    expect(exits[0].some(a => exits[1].some(b => a !== b))).toBe(true);
  }
});
