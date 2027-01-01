import { expect,it } from 'vitest';
import type { Campaign } from '../src/m1/types';
import { validateRules } from '../src/m1/rules';
import { addGem } from '../src/m1/market';
import { startCampaign } from '../src/m1/world';
import { giveGear, hire, staffed } from './m79-fixture';
import { craft,enhance,swapH,socket,enhancement } from '../src/m1/forgeActions';

function start():Campaign {
  const s=startCampaign('锻造');
  s.wallet.gold=99999;
  giveGear(s,'armor','weapon');
  return s;
}
it('整单拒绝、指定部位付双倍、存读后同一新物且不复用实例编号',()=>{
  const s=start(), before=structuredClone(s);
  expect(()=>craft(s,3,2,'weapon')).toThrow();expect(s).toEqual(before);
  expect(()=>craft(s,0,1.5)).toThrow();
  const items=craft(s,1,3,'weapon');
  expect(items.map(g=>g.slot)).toEqual(['weapon','weapon','weapon']);
  expect(s.wallet.gold).toBe(98199);expect(s.goals).toEqual(['craft']);
  s.gear=[];const copy=structuredClone(s);
  const next=craft(s,0,1);expect(next).toEqual(craft(copy,0,1));
  expect(next[0].id).not.toBe(items[0].id);
  expect(s.market).toEqual(before.market);
});

it('强化按当前等级结算，安全档不耗券，危险档缺券不掷，失败才耗券',()=>{
  const s=start(), item=s.gear[0];
  const v=s.rules;
  expect([0,4,5,9,10,20].map(h=>enhancement(v,h).chance)).toEqual([100,100,75,75,60,50]);
  for(let i=0;i<4;i++)v[`forge.jump.${i}.weight`]=Number(i===3);
  const first=enhance(s,item.id,true,5);
  expect(first).toMatchObject({success:true,price:5,after:10});expect(s.goals).toEqual(['enhance']);
  v['forge.late']=v['forge.bonus']=0;
  const before=structuredClone(s);
  expect(()=>enhance(s,item.id,true,100)).toThrow(/保护券/);
  expect(()=>enhance(s,item.id,false,54)).toThrow(/预算/);expect(s).toEqual(before);
  s.market!.tickets=1;
  expect(enhance(s,item.id,true,55)).toMatchObject({success:false,after:10,used:true});
  expect(s.market!.tickets).toBe(0);
  expect(enhance(s,item.id,false,55)).toMatchObject({after:9,used:false});
  expect(s.wallet.gold).toBe(99884);
});

it('强化互换不动归属、词条、宝石；可替换、拆卸并回包，持有人非待命或战中拒绝',()=>{
  const s=start(),[a,b]=s.gear;
  a.h=28;b.h=0;
  addGem(s,'hit',3,1);addGem(s,'drain',2,1);
  socket(s,a.id,0,{key:'hit',level:3});
  expect(s.goals).toEqual(['socket']);
  const old=structuredClone(s.gear);
  swapH(s,a.id,b.id);expect(s.gear).toEqual([{...old[0],h:0},{...old[1],h:28}]);
  socket(s,a.id,0,{key:'drain',level:2});expect(s.market!.gems['hit:3']).toBe(1);
  socket(s,a.id,0,null);expect(s.market!.gems['drain:2']).toBe(1);
  hire(s,'G31');equip(s,'G31',a.id);
  s.heroes.G31.status='injured';
  expect(()=>swapH(s,a.id,b.id)).toThrow(/待命/);
  expect(()=>socket(s,a.id,0,{key:'hit',level:3})).toThrow(/待命/);
  s.battles={A:{}} as unknown as Campaign['battles'];
  expect(()=>craft(s,0,1)).toThrow(/战/);expect(()=>enhance(s,b.id,false,1e5)).toThrow(/战/);
});

import { fusionOdds,manualMerge,planStep,autoMerge,stepMerge,stopMerge } from '../src/m1/forgeGems';
it('合至六级必成；失败仅损一、不买、不扣券',()=>{
  const s=start();
  expect([1,5,6,7,12,20].map(g=>fusionOdds(s.rules,g))).toEqual([100,100,80,75,50,50]);
  addGem(s,'hit',6,3);s.market!.tickets=1;s.rules['forge.minimum']=s.rules['forge.chance']=0;
  expect(manualMerge(s,'hit',6).success).toBe(false);
  expect(s.market).toMatchObject({gems:{'hit:6':2},tickets:1});expect(s.wallet.gold).toBe(99999);
  expect(()=>manualMerge(s,'hit',6)).toThrow(/库存/);
});
it('目标只计本次产量，优先无损合库存，预算不足不拆单，手停不续扣',()=>{
  const s=start();addGem(s,'hit',3,4);addGem(s,'hit',2,1);addGem(s,'hit',1,3);
  const order=autoMerge(s,'hit',6,3,1);
  stepMerge(s,order);
  expect(order).toMatchObject({spent:0,success:1,done:0});expect(s.market!.gems['hit:2']).toBe(2);
  stopMerge(order);const before=structuredClone(s);
  stepMerge(s,order);expect(s).toEqual(before);
  const batch=autoMerge(s,'hit',6,3,1);stepMerge(s,batch);stepMerge(s,batch);
  expect(batch).toMatchObject({spent:6,success:1,done:1,delta:{2:-2,3:1}});
  expect(s.market!.gems).toEqual({'hit:3':5});
  const short=autoMerge(s,'hit',17,3);const saved=structuredClone(s);stepMerge(s,short);
  expect(short.reason).toContain('预算');expect(s).toEqual(saved);
});
it('无目标最高整组优先、散石补最高可售现有档，高档缺口只从商店上限逐级合成',()=>{
  const s=start();
  expect(planStep(s,'hit')).toMatchObject({level:6,buy:3,cost:1458});
  addGem(s,'hit',7,2);addGem(s,'hit',4,1);addGem(s,'hit',2,3);addGem(s,'hit',1,4);
  expect(planStep(s,'hit')).toMatchObject({level:2,buy:0});
  expect(planStep(s,'hit',2)).toMatchObject({level:1,buy:0});
  s.market!.gems={'hit:7':2,'hit:4':1};
  expect(planStep(s,'hit')).toMatchObject({level:4,buy:2});
  expect(planStep(s,'hit',8)).toMatchObject({level:6,buy:3});
  s.market!.gems={'hit:7':2};s.rules['forge.chance']=100;
  const batch=autoMerge(s,'hit',1458,8,1);stepMerge(s,batch);stepMerge(s,batch);
  expect(s.market!.gems).toEqual({'hit:8':1});expect(batch.done).toBe(1);
});
it('无效订单及费用不闭合方案拒绝，失败计净变与余款，合成不拆镶嵌',()=>{
  const s=start();
  expect(()=>autoMerge(s,'crit',0)).toThrow();expect(()=>autoMerge(s,'crit',100000)).toThrow();
  expect(()=>autoMerge(s,'crit',1,undefined,1)).toThrow();expect(()=>autoMerge(s,'crit',1,1)).toThrow();
  expect(validateRules({...s.rules,'forge.merge':2}).join()).toContain('售回');
  expect(validateRules({...s.rules,'forge.loss':0}).join()).toContain('损耗');
  s.rules['forge.minimum']=s.rules['forge.chance']=0;
  s.gear[0].sockets=[{key:'crit',level:6}];
  const batch=autoMerge(s,'crit',1458);stepMerge(s,batch);
  expect(batch).toMatchObject({failed:1,delta:{6:2},spent:1458});expect(s.gear[0].sockets[0]?.key).toBe('crit');
  stepMerge(s,batch);expect(batch.reason).toContain('预算');
});

it('指定目标不动无法凑成下一次材料的低级散组，不足整笔不消费',()=>{
  const s=start();addGem(s,'bravery',1,3);
  const batch=autoMerge(s,'bravery',1457,7);
  const before=structuredClone(s);
  stepMerge(s,batch);
  expect(batch.reason).toContain('预算');expect(s).toEqual(before);
  addGem(s,'bravery',2,2);addGem(s,'bravery',3,2);addGem(s,'bravery',4,2);addGem(s,'bravery',5,2);
  expect(planStep(s,'bravery',7)).toMatchObject({level:1,cost:0});
});

import { encode,decode } from '../src/m1/saves';
import { equip } from '../src/m1/economy';
it('真实局壳：两件培养、合成手停、跨将移交和互换存读保留，后续抽取不重置',()=>{
  const s=staffed('forge-flow',['G31','G29']);
  expect(s.wallet.gold).toBe(0);
  s.wallet.gold=200; // 两将招满后另备打造、培养与读档续抽费用
  const [first,second]=craft(s,0,2,'armor');
  const order=autoMerge(s,'agility',30,2);
  stepMerge(s,order);stopMerge(order);
  socket(s,first.id,0,{key:'agility',level:2});
  const result=enhance(s,first.id,false,5);
  equip(s,'G31',first.id);equip(s,'G29',first.id,'G31');
  swapH(s,first.id,second.id);
  const resumed=decode(encode(s));
  expect(resumed.gear[0]).toMatchObject({h:0});
  expect(resumed.gear[0].sockets?.[0]).toEqual({key:'agility',level:2});
  expect(resumed.gear[1].h).toBe(result.after);
  expect(resumed.heroes.G29.equipmentIds.armor).toBe(first.id);
  expect(resumed.heroes.G31.equipmentIds.armor).toBeNull();
  expect(resumed.wallet.gold).toBe(200-120-6-5);
  expect(resumed.goals).toEqual(['recruit','craft','shop','socket','enhance','equip']);
  expect(craft(resumed,0,1)).toEqual(craft(s,0,1));
});
