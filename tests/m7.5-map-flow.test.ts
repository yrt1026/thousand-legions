import { expect, it } from 'vitest';
import { getCityNeighbors } from '../src/engine/map/pathfinding';
import { mapRoads } from '../src/m1/CampaignMap';
import { trialFrom } from '../src/m1/debugSchemes';
import { hire, staffed } from './m79-fixture';
import { defaults } from '../src/m1/rules';
import { decode, encode } from '../src/m1/saves';
import { advance, dispatch, nextCycle, startCampaign } from '../src/m1/world';
import { ensureGuards, frontierOrigins } from '../src/m1/worldMap';
import type { Campaign, Order } from '../src/m1/types';

const order:Order = {hero:'G31',troop:'archer_1',count:200};
function fixture() {
  const values = defaults();
  Object.assign(values,{'map.cities.max':500,'troop.archer.gridRange':30,'map.outer.5':0,'map.outer.6':0,
    'guard.major.cavalry':0,'guard.major.archer':0,'guard.infantry.cavalry':0,'guard.infantry.archer':0});
  for (let t=1;t<=4;t++) for (const key of ['teams.min','teams.max','base','bravery','toughness','agility']) values[`guard.${t}.${key}`]=1;
  return staffed('单关预置',['G31','G29'],{name:'关隘首破',values});
}
const neighbors = (s:Campaign,id:string)=>getCityNeighbors(s.roads,id).map(i=>s.cities[i]);
function win(s:Campaign,id:string,from:string) {
  dispatch(s,id,[{...order,from}]);
  advance(s,2);
  expect(s.reports[0]).toMatchObject({city:id,result:'win'});
  expect(s.cities[id].owner).toBe('player');
}

it('29 §3.3 预置逐级实结算：第四级同条件同消耗、同奖励，只开一关，保留原入口且不能跳城',()=>{
  const s=fixture();
  const gates=Object.values(s.cities).filter(c=>c.gate), g=gates.find(gate=>neighbors(s,gate.id).some(c=>c.tier===4))!;
  const path=[g];
  while (path[0].layer) path.unshift(neighbors(s,path[0].id).find(c=>c.layer===path[0].layer-1)!);
  const out=neighbors(s,g.id).find(c=>c.tier===4)!;
  for (let i=1;i<=3;i++) {
    expect(()=>dispatch(s,out.id,[order])).toThrow('相邻');
    expect(()=>dispatch(s,path[i+1].id,[order])).toThrow('相邻');
    win(s,path[i].id,path[i-1].id);
  }
  expect(frontierOrigins(s,g.id)).toEqual([path[3].id]);
  expect(frontierOrigins(s,out.id)).toEqual([]);
  const saved=decode(encode(s));
  const control=structuredClone(saved);
  // 同 ID、守军、种子、入口与随机流，仅去掉展示标记，比较普通四级城的实结算。
  delete control.cities[g.id].gate;
  control.cities[g.id].name='4级城';
  for (const game of [saved,control]) win(game,g.id,path[3].id);
  expect(saved.reports[0].summary.title).toBe('4级关隘会战胜利');
  expect(saved.reports[0].reward).not.toBeNull();
  for (const field of ['reward','firstGold','killGold','supply','lines','strategyGrantCount','gems','tickets'] as const)
    expect(saved.reports[0][field]).toEqual(control.reports[0][field]);
  expect(saved.wallet).toEqual(control.wallet);
  expect(saved.strategy).toEqual(control.strategy);
  const resumed=decode(encode(saved));
  expect(resumed.cities[g.id]).toMatchObject({gate:true,tier:4,strong:true,firstCleared:true});
  expect(gates.filter(c=>c!==g).every(c=>!resumed.cities[c.id].firstCleared)).toBe(true);
  expect(mapRoads(resumed).frontier.get(out.id)?.map(r=>r.from)).toEqual([g.id]);
  expect(()=>dispatch(resumed,'LY',[order])).toThrow('相邻');
  expect(()=>dispatch(resumed,out.id,[{...order,from:'home'}])).toThrow('入口');
  dispatch(resumed,out.id,[order]);
  expect(resumed.battles[out.id].entrances.some(e=>e.fromCityId===g.id)).toBe(true);
  expect(resumed.cities[out.id].guards).toEqual(resumed.cities[g.id].guards);
  expect(decode(encode(resumed)).roads).toEqual(s.roads);
});

it('29 §3.2 正式新图可存读；跨周目预置重建分区，驻军用下一周目四级行；伪造关隘拒绝',()=>{
  const s=startCampaign('跨图预置');
  const backup=encode(s);
  const restored=decode(backup);
  expect(restored.cities).toEqual(s.cities);
  const tampered=JSON.parse(backup), gate=Object.values(s.cities).find(c=>c.gate)!;
  delete tampered.payload.cities[gate.id].gate;
  tampered.payload.cities[gate.id].name='4级城';
  expect(()=>decode(JSON.stringify(tampered))).toThrow(/关隘|分区/);
  hire(restored,'G31','G29');
  const taken=Object.values(restored.cities).filter(c=>c.id!=='home');
  for (const c of taken) {
    c.firstCleared=true;
    c.owner='player';
    c.garrisonUnits=[];
  }
  restored.cyclePending=true;
  restored.marchSerial=taken.length;
  restored.tavern.clears=taken.length-1; // 洛阳不推进酒馆。
  nextCycle(restored);
  const next=decode(encode(restored));
  expect(next.cycle).toBe(2);
  expect(next.clearedBefore).toBe(taken.length-1);
  expect(next.tavern.clears).toBe(taken.length-1);
  expect(next.hired).toEqual(['G31','G29']);
  expect(next.wallet.gold).toBe(0);
  expect(next.roads).not.toEqual(s.roads);
  const gates=Object.values(next.cities).filter(c=>c.gate);
  expect(gates).toHaveLength(10);
  const info=gates[0].guards;
  expect(info!.teams).toBeGreaterThan(next.rules['guard.4.teams.max']);
  ensureGuards(next,gates[0].id);
  expect(gates[0].guards).toEqual(info);
});

it('29 §2 预置关外反攻与双侧合攻：每条原路都有独立入口，同批入场',()=>{
  const s=fixture();
  const [taken,target]=Object.values(s.cities).filter(c=>c.gate);
  const links=neighbors(s,target.id);
  const outer=links.find(c=>c.tier>=4)!, inner=links.find(c=>c.tier===3)!;
  taken.owner=outer.owner='player';
  expect(frontierOrigins(s,target.id)).toEqual([outer.id]);
  inner.owner='player';
  expect(new Set(frontierOrigins(s,target.id))).toEqual(new Set([inner.id,outer.id]));
  dispatch(s,target.id,[{...order,from:outer.id},{...order,hero:'G29',from:inner.id}]);
  const b=s.battles[target.id];
  expect(new Set(b.entrances.map(e=>e.fromCityId))).toEqual(new Set(links.map(c=>c.id)));
  const tiles=b.entrances.flatMap(e=>e.tiles.map(p=>`${p.row}:${p.col}`));
  expect(new Set(tiles).size).toBe(tiles.length);
  expect(b.units.filter(u=>u.side==='attacker' && !u.waitingToEnter)).toHaveLength(2);
});

it('29 §2 试调沿用新局时点，续调不改地图；不可能的组合整套拒绝',()=>{
  const s=fixture(), snapshot=encode(s);
  const values={...s.rules,'map.inner.1':5,'map.inner.2':3,'map.gates':2};
  const trial=decode(encode(trialFrom(s,{name:'新局地图',values})));
  expect(trial.cities).toEqual(s.cities);
  expect(trial.roads).toEqual(s.roads);
  expect(trial.rules['map.inner.1']).toBe(4);
  expect(trial.trialPlan?.values['map.inner.1']).toBe(5);
  expect(trial.rules['map.gates']).toBe(10);
  expect(trial.trialPlan?.values['map.gates']).toBe(2);
  const moreGates = trialFrom(s,{name:'三级城可分多关',values:{...values,'map.gates':5}});
  expect(moreGates.trialPlan?.values['map.gates']).toBe(5);
  const invalid:Campaign['rules'][]=[{'map.inner.1':6,'map.roads.max':5},
    {'map.inner.3':2,'map.gates':10,'map.roads.max':5},{'map.outer.4':0},
    {'map.roads.min':4,'map.inner.2':2,'map.inner.3':2,'map.gates':1},
    {'map.roads.max':5,'map.inner.2':2,'map.inner.3':6}];
  for (const bad of invalid) {
    expect(()=>trialFrom(s,{name:'非法地图',values:{...values,...bad}})).toThrow(/权重|道路/);
  }
  expect(encode(s)).toBe(snapshot);
});
