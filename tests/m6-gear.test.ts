import { it, expect } from 'vitest';
import { SeededRNG } from '../src/engine/rng';
import { gemKeys, makeGear, mods } from '../src/m1/gear';
import { gearDefaults, normal } from '../src/m1/gear.params';
import { craftPrice, gemPrice } from '../src/m1/forge';
import { defaults, validateRules } from '../src/m1/rules';
import { startCampaign } from '../src/m1/world';
import { hire } from './m79-fixture';

it('共享四行定价、常驻宝石公式和十一种宝石', () => {
  const v = defaults();
  expect([0,1,2,3].map(i => craftPrice(v,i))).toEqual([30,300,3000,30000]);
  expect([1,6,8].map(g => gemPrice(v,g))).toEqual([2,486,4374]);
  expect(new Set(gemKeys).size).toBe(11);
});

it('先提升品质再给孔和词条，普通可重复，特效不重复，指定甲只给坚韧或统帅', () => {
  const v:Record<string,number> = {...gearDefaults, 'gear.0.continue':0};
  for (let i=1;i<=5;i++) v[`gear.0.quality.${i}`] = Number(i===4);
  for (const k of normal) v[`gear.${k}.weight`] = Number(k==='crit');
  const item=makeGear(new SeededRNG('甲'),v,0,'A','首破','armor',100);
  expect(item).toMatchObject({id:'A',slot:'armor',material:1,quality:5,source:'首破',h:0,sockets:Array(5).fill(null)});
  expect(['toughness','leadership']).toContain(item.base.key);
  expect(item.normal.map(a=>a.key)).toEqual(Array(5).fill('crit'));
  expect(new Set(item.special.map(a=>a.key)).size).toBe(item.special.length);
  expect([2,3]).toContain(item.special.length);
});

it('强化只改基础，五维宝石平加、概率宝石累加，同名特效不叠加',()=>{
  const v=defaults();
  const item=makeGear(new SeededRNG('甲'),v,0,'A','首破');
  item.h=9;item.base={key:'leadership',value:50};
  item.normal=[{key:'leadershipPct',value:7},{key:'crit',value:9}];
  item.sockets=[{key:'leadership',level:2},{key:'crit',level:4},{key:'critDamage',level:5}];
  item.special=[{key:'pursuit',value:1}];
  expect(mods([item,item],5,v)).toMatchObject({leadership:200,leadershipPct:14,crit:26,critDamage:30,pursuit:1,grain:5,reflect:0});
  expect(mods([item],0,{...v,'forge.gain':20}).leadership).toBe(145);
});

it('§33.1–2、§34.2 零将开局及首购均无筹备装备，五个部位都为空',()=>{
  const s=startCampaign('空装');
  expect(s.gear).toEqual([]);
  expect(Object.keys(s.rules).filter(k=>k.startsWith('prep.'))).toEqual([]);
  hire(s,'G31');
  expect(s.gear).toEqual([]);
  expect(s.heroes.G31.equipmentIds).toEqual({weapon:null,armor:null,boots:null,mount:null,shoes:null});
});

it('拒绝续掷100%、可用特效不足与无有效取值的区间',()=>{
  const v=defaults();v['gear.1.continue']=100;v['gear.crit.max']=3;v['gear.crit.weight.3']=0;
  for(const k of ['pursuit','chain','thorns','frenzy','blood','insight']) v[`gear.${k}.weight`]=0;
  const errors=validateRules(v).join();
  expect(errors).toContain('续掷');expect(errors).toContain('特效不足');expect(errors).toContain('暴击率');
});

import { dropsFor } from '../src/m1/gear';
import type { CampaignCity } from '../src/m1/worldMap';
it('首破七档来源映射；慧眼只升品质，不影响原件加值与基础，战利搜集同表追加并列明实际效果',()=>{
  const v=defaults();
  for(let row=0;row<4;row++){
    v[`gear.${row}.continue`]=0;
    for(let q=1;q<=5;q++)v[`gear.${row}.quality.${q}`]=Number(q===1);
  }
  v['strategy.慧眼识珠']=100;v['strategy.战利搜集']=100;
  for(let tier=1;tier<=7;tier++){
    const city={tier,id:`A${tier}`,name:'测试'} as CampaignCity;
    const normal=dropsFor('first',city,v),log:string[]=[];
    const extra=dropsFor('first',city,v,['慧眼识珠','战利搜集'],log);
    expect(extra).toHaveLength(normal.length+1);
    expect(extra.every(g=>g.material===[1,3,3,8,8,15,15][tier-1]&&g.quality===2&&g.sockets?.length===2)).toBe(true);
    expect(extra[0].base).toEqual(normal[0].base);
    expect(log.join()).toContain('慧眼识珠');expect(log.join()).toContain('战利搜集');
  }
});
