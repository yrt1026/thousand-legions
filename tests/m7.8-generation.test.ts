import { createHash } from 'node:crypto';
import { expect, it } from 'vitest';
import { beginBattleRound, retreatBattleUnit } from '../src/engine/combat/battleSession';
import { fieldLayout } from '../src/engine/combat/battleGrid';
import { getNeighborCities } from '../src/engine/map/pathfinding';
import { defaults } from '../src/m1/rules';
import { createCampaign, dispatch } from '../src/m1/world';
import { buildWorld, ensureGuards } from '../src/m1/worldMap';

// 对照来自未优化的 94f4121，按原 JSON 顺序覆盖全部字段，不只比较总兵数。
const hash = (x: unknown) => createHash('sha256').update(JSON.stringify(x)).digest('hex');

it('四路补边与守军共用本图分布，零权、次正规权重和精英分支不改变随机流', () => {
  const values = defaults();
  Object.assign(values, {
    'guard.scale.low':Number.MIN_VALUE, 'guard.scale.mid':0, 'guard.scale.high':Number.MIN_VALUE*3,
    'guard.7.elite':42.5, 'guard.skill.必中':0, 'map.roads.min':4, 'map.roads.max':5,
  });
  let reads = 0;
  const rules = new Proxy(values, {get(target,key:string) {
    if (key === 'guard.scale.low') reads++;
    return target[key];
  }});
  const world = buildWorld('M7.8-洛阳', {n:500}, rules);
  const city = world.cities.LY, summary = city.guards;
  expect(reads).toBe(1);
  expect(hash(world)).toBe('797ac60c066bcbb655050bf42cf6673e692fc7a69e2413cb850b1ea776504fdf');
  ensureGuards({...world,rules}, 'LY');
  expect(city.guards).toEqual(summary);
  expect(hash(city.garrisonUnits)).toBe('929d157cf3fbeff35a9b9929c164eb6fb39e29b1d81d264430912bc94a72231d');
});

it('万队洛阳：原逐队快照和阵位不变，同口友军、守军和入口各自独立', () => {
  const s = createCampaign('M7.8-洛阳-10000','G31','G29');
  const city = s.cities.LY, neighbors = getNeighborCities(s.cities,s.roads,'LY');
  const from = neighbors[0].id;
  s.cities[from].owner = 'player';
  const plan = fieldLayout(city, neighbors, s.rules);
  dispatch(s,'LY',['G31','G29'].map(hero=>({hero,troop:'infantry_1',count:1,from})));
  const b = s.battles.LY, defenders = b.units.filter(u=>u.side==='defender');
  expect(defenders).toHaveLength(11398);
  expect(hash(defenders)).toBe('34af7f2d1be5e24796ad2766f141212655e96a2ee2e624ed52019d6ce858a840');
  for (const key of ['stats','buffs','pos','uid'] as const) {
    expect(new Set(defenders.map(u=>u[key])).size).toBe(defenders.length);
  }
  expect(new Set(city.garrisonUnits.map(g=>g.stats)).size).toBe(defenders.length);
  expect(plan.entrances).toEqual(b.entrances);
  const positions = plan.positions;
  expect(positions).toEqual(defenders.map(u=>u.pos));
  expect(plan.positions).toBe(positions);
  const gate = b.entrances.find(e=>e.fromCityId===from)!.tiles[0];
  const [first,second] = b.units.slice(-2);
  expect(first.pos).toEqual(gate);
  expect(second.pos).toEqual(gate);
  expect(new Set([gate,first.pos,second.pos]).size).toBe(3);
  expect(b.events).toMatchObject([first,second].map(u=>({round:0,action:'enter',actorUid:u.uid,to:gate})));
  beginBattleRound(b);
  expect(b).not.toHaveProperty('replayFrames');
  expect(b.liveStart).toHaveLength(b.units.length);
  expect(b.liveStart!.map(u=>u.index)).toEqual(b.units.map((_,i)=>i));
  expect(b.events).toEqual([]);
  retreatBattleUnit(b,first.uid);
  expect(b.events).toMatchObject([{round:1,action:'retreat',actorUid:first.uid,from:gate}]);
  expect(b.recentEvents).toEqual(b.events);
  expect(b).not.toHaveProperty('replayFrames');
});