import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import type { CityBattleSession } from '../src/types/combat';
import type { Campaign } from '../src/m1/types';
import { cycleRules } from '../src/m1/cycle';
import { economyDefaults } from '../src/m1/economy.params';
import { gearDefaults } from '../src/m1/gear.params';
import { creditLoot, rollLoot } from '../src/m1/loot';
import { params } from '../src/m1/world.params';
import { WorldIntel } from '../src/m1/WorldIntel';

const raw = {...Object.fromEntries(params.map(p => [p.key,p.value])), ...economyDefaults, ...gearDefaults};

// 周目、显示档、队上下界、兵攻防敏、精英率、金上下界、装备抽数、宝石数与等级。
it.each([
  [2,1,300,800,1800,320,230,150,1,20000,200000,8,5],
  [2,2,1500,4000,3600,640,460,250,2,120000,1200000,12,6],
  [2,3,2700,7200,5400,960,690,350,3,220000,2200000,16,7],
  [2,6,6300,16800,10800,1920,1380,650,6,520000,5200000,28,10],
  [2,7,12800,24800,14400,2480,1820,800,7,1200000,12000000,36,11],
  [3,1,5100,13600,9000,1600,1150,550,5,420000,4200000,24,9],
  [3,6,11100,29600,18000,3200,2300,1050,10,920000,9200000,44,14],
  [3,7,17600,37600,21600,3760,2740,1200,11,1600000,16000000,52,15],
])('周目 %i 显示档 %i 的驻军与首破全表', (cycle, tier, ...expected) => {
  const v = cycleRules(raw,cycle);
  expect([
    ...['teams.min','teams.max','base','bravery','toughness','agility','elite'].map(k=>v[`guard.${tier}.${k}`]),
    ...['goldMin','goldMax','draws','gems'].map(k=>v[`reward.${tier}.${k}`]),
  ]).toEqual(expected);
  expect(v[`reward.${tier}.gemLevel`]).toBe(expected.at(-1));
});

it('不设末周目，不放大全图击杀表；精英概率限幅，兵数最低 1', () => {
  const v = cycleRules({...raw, 'guard.5.base':4000}, 1001);
  expect(v['guard.1.elite']).toBe(100);
  expect(v['guard.1.base']).toBe(1);
  expect(v['reward.1.gems']).toBe(4001);
  for (const key of Object.keys(raw).filter(k => k.startsWith('loot.'))) expect(v[key]).toBe(raw[key]);
});

it('试调导致外推端点交叉时，情报和存档使用与整数抽样相同的闭区间', () => {
  const s = fixture(2);
  s.rules = {...s.rules,'guard.6.teams.max':1500,'reward.6.goldMax':120000};
  const v = cycleRules(s.rules,s.cycle);
  expect([v['guard.3.teams.min'],v['guard.3.teams.max']]).toEqual([2200,2700]);
  expect([v['reward.3.goldMin'],v['reward.3.goldMax']]).toEqual([40000,220000]);
  s.cities.A.tier = 3;
  const text = renderToStaticMarkup(createElement(WorldIntel,{s,city:s.cities.A})).replace(/<[^>]*>/g,'');
  expect(text).toContain('首破黄金 40000～220000');
});

function fixture(cycle: number) {
  const rules = {...raw,'gear.0.continue':0,'gear.1.continue':0,'gear.2.continue':0,'gear.3.continue':0,
    'loot.elite.gearChance':100,'loot.normal.gearChance':100,'loot.elite.gemChance':0,'loot.normal.gemChance':0};
  const A = {id:'A', tier:1, name:'1级城', owner:'neutral', cityDefenseBonusPct:0,
    guards:{teams:1,total:200,byType:[1,0,0], minAtk:1,maxAtk:1,minDef:1,maxDef:1}};
  return {seed:'首破', cycle, rules, cities:{A,home:{owner:'player'}},roads:[{from:'home',to:'A'}],
    battles:{}, strategy:{chosen:[]}, gear:[], market:{tickets:0,gems:{},policy:{battle:false}},
    wallet:{gold:0,troops:0,grain:0}} as unknown as Campaign;
}
const battle = {cityId:'A',units:[
  {side:'defender',initialCount:1,count:0,garrisonTeamId:'normal'},
  {side:'defender',initialCount:1,count:0,garrisonTeamId:'elite',elite:'必中'},
]} as CityBattleSession;

it('跨周目同城同队号的击杀与首破可共存；仅首破改用有效行、抽数、兵粮与宝石', () => {
  const s = fixture(1);
  for (const [cycle, draws, start, level, min, max] of [[1,1,1,1,30,100],[2,8,8,5,20000,200000],[3,24,15,9,420000,4200000]]) {
    s.cycle = cycle;
    const loot = rollLoot(s,battle,true,s.rules,[]);
    expect(loot.drops.map(g=>g.material)).toEqual([1,3,...Array(draws).fill(start)]);
    expect(loot.firstGold).toBeGreaterThanOrEqual(min);
    expect(loot.firstGold).toBeLessThanOrEqual(max);
    expect(loot.reward).toEqual({gold:loot.firstGold,troops:2*loot.firstGold,grain:20*loot.firstGold});
    expect(loot.gems.every(g=>g.level===level)).toBe(true);
    expect(loot.gems.reduce((n,g)=>n+g.count,0)).toBe(level);
    expect(rollLoot(s,battle,false,s.rules,[]).drops).toEqual(loot.drops.slice(0,2));
    creditLoot(s,loot,0);
  }
  expect(new Set(s.gear.map(g=>g.id)).size).toBe(s.gear.length);
});

it('情报按同一有效表公开首破区间和档次，不预抽装备', () => {
  const s = fixture(3);
  const text = renderToStaticMarkup(createElement(WorldIntel,{s,city:s.cities.A})).replace(/<[^>]*>/g,'');
  expect(text).toContain('首破黄金 420000～4200000');
  expect(text).toContain('预备兵 840000～8400000 · 粮 8400000～84000000');
  expect(text).toContain('装备 24 抽');
  expect(text).toContain('大师');
  expect(text).toContain('9 级宝石 9 颗');
  expect(s.rules['reward.1.gems']).toBe(1);
});
