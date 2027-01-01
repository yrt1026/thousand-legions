import { expect } from 'vitest';
import { getCityNeighbors } from '../src/engine/map/pathfinding';
import { staffed } from './m79-fixture';
import { defaults } from '../src/m1/rules';
import type { Order } from '../src/m1/types';
import { advance, dispatch, roundDays } from '../src/m1/world';
import { buildWorld, frontierOrigins } from '../src/m1/worldMap';

// 十关改变了旧种子的层序。仅按原路拓扑选出可从同一前沿出兵的同层先后两城，
// 不改城序、道路或归属，也不根据战果重选地图。
function fork(values:ReturnType<typeof defaults>) {
  for (let i=0;i<64;i++) {
    const seed=`关外同刻-${12+i}`;
    const {cities,roads}=buildWorld(seed,undefined,values);
    const ids=Object.keys(cities), layer=cities.LY.layer;
    const later=new Set(ids.slice(ids.indexOf('LY')+1).filter(id=>cities[id].layer===layer));
    for (const from of getCityNeighbors(roads,'LY')) {
      if (cities[from].layer!==layer-1) continue;
      const after=getCityNeighbors(roads,from).find(id=>later.has(id));
      if (after) return {seed,from,after};
    }
  }
  throw new Error('未找到与 BOSS 城同层、同来路的后序城');
}

// §29.2、30.5 沿原路逐级实战开关，保留全部首破战报。
export function bossFrontier() {
  const values = defaults();
  Object.assign(values, {'map.cities.max':500, 'troop.archer.gridRange':30, 'combat.roundDays':2, 'reward.grainPerGold':0});
  for (let t=1;t<=7;t++) {
    for (const key of ['teams.min','teams.max','bravery','toughness','agility','base']) values[`guard.${t}.${key}`]=1;
    values[`guard.${t}.elite`]=0;
  }
  const {seed,from,after}=fork(values);
  const s = staffed(seed,['G31','G29'],{name:'洛阳同刻',values});
  const order:Order = {hero:'G31',troop:'archer_1',count:200};
  const path = [s.cities[from],s.cities.LY];
  while (path[0].layer) {
    const prev = getCityNeighbors(s.roads,path[0].id).map(id=>s.cities[id]).find(c=>c.layer===path[0].layer-1)!;
    path.unshift(prev);
  }
  for (let i=1;i<path.length-1;i++) {
    dispatch(s,path[i].id,[{...order,from:path[i-1].id}]);
    advance(s,roundDays(s.rules));
    expect(s.reports[0]).toMatchObject({city:path[i].id,result:'win'});
  }
  // 同层互换才只触发结算次序校验，而不是提前被地图层序拒绝。
  const ids = Object.keys(s.cities);
  expect(ids.indexOf(after)).toBeGreaterThan(ids.indexOf('LY'));
  expect(s.cities[after].layer).toBe(s.cities.LY.layer);
  expect(frontierOrigins(s,after)).toEqual([from]);
  const prior = s.reports.map(r=>r.city);
  dispatch(s,'LY',[order]);
  dispatch(s,after,[{...order,hero:'G29'}]);
  s.wallet.grain=60;
  return {s,after,prior};
}
