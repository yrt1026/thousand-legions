import {it,expect} from 'vitest';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {Trade} from '../src/m1/Trade';
import {Tavern} from '../src/m1/panelsSupply';
import {startCampaign} from '../src/m1/world';
import {recruit} from '../src/m1/economy';
import {quoteTavern, recheckTavern, takeCandidate, toggleLock} from '../src/m1/tavern';
import {quoteTrade} from '../src/m1/market';
import {makeGear} from '../src/m1/gear';
import {SeededRNG} from '../src/engine/rng';

function data() {
  const s=startCampaign('market-ui');
  s.gear.push(makeGear(new SeededRNG('m6T'),s.rules,0,'sample','普通打造'));
  function stop():never {throw new Error('界面初次渲染不可操作');}
  return {s,target:'',run:stop,open:stop,close:stop,panel:'trade',rate:0 as const,speed:stop};
}
it('商店常驻、神秘、出售、自动规则入口，背包带入直接定位装备，初次展示不消耗',()=>{
  const p=data(), initial=structuredClone(p.s.market);
  const view=renderToStaticMarkup(createElement(Trade,p));
  for(const name of ['常驻商店','神秘商店','出售','自动出售','强化保护券','600','勇武','额外暴伤']) expect(view).toContain(name);
  const sale=renderToStaticMarkup(createElement(Trade,{...p,target:'sample'}));
  expect(sale).toContain(p.s.gear[0].name);
  expect(sale).toContain('锁定');
  expect(p.s.market).toEqual(initial);
});
it('常驻最高等级随试调改变',()=>{
  const {s}=data(); s.rules['forge.shopMax']=3;
  expect(()=>quoteTrade(s,{kind:'regular',product:{kind:'gem',key:'hit',level:4},count:1})).toThrow(/范围/);
});
it('§33.2 酒馆招将、刷新分别预览余额和下次价，确认前锁态或价格变化失效',()=>{
  const p=data(), {s}=p;
  const id=s.tavern.slots[0].id!;
  const bill=quoteTavern(s,id,0),refresh=quoteTavern(s,null);
  expect(bill).toMatchObject({id,index:0,price:200,nextPrice:400,gold:600});
  expect(refresh).toMatchObject({id:null,price:50,nextPrice:200,gold:600});
  recheckTavern(s,bill);
  toggleLock(s,0);
  expect(()=>recheckTavern(s,refresh)).toThrow();
  expect(()=>recheckTavern(s,bill)).toThrow();
  toggleLock(s,0);
  s.wallet.gold++;
  expect(()=>recheckTavern(s,bill)).toThrow();
  s.wallet.gold--;
  s.rules['tavern.price.2']=450;
  expect(()=>recheckTavern(s,bill)).toThrow(/重新确认/);
  s.rules['tavern.price.2']=400;
  s.rules['tavern.price.1']=99;
  expect(()=>recheckTavern(s,bill)).toThrow();
  expect(renderToStaticMarkup(createElement(Tavern,p))).toContain('99 金');
  expect(s.wallet.gold).toBe(600);
});
it('同名必须明确格号；刚好买两名时旧报价也不能改格或重复扣取',()=>{
  const {s}=data();
  s.tavern.slots.forEach((slot,i)=>{slot.id=i<2?'G08':null;});
  const bill=quoteTavern(s,'G08',1);
  expect(bill.index).toBe(1);
  expect(()=>recheckTavern({...s,runId:'another'},bill)).toThrow();
  expect(()=>quoteTavern(s,'G08')).toThrow(/候选/);
  expect(()=>takeCandidate(s,'G08')).toThrow(/候选/);
  expect(()=>recheckTavern(s,{...bill,id:'G08',index:0})).toThrow();
  s.tavern.slots[1].id='G01';
  expect(()=>recheckTavern(s,bill)).toThrow();
  expect(()=>takeCandidate(s,'G08',1)).toThrow();
  expect(s.tavern.slots[0].id).toBe('G08');
  s.tavern.slots[1].id='G08';
  for(const i of [-1,1.5,2,5]) expect(()=>takeCandidate(s,'G08',i)).toThrow(/候选/);
  recheckTavern(s,bill);
  recruit(s,'G08',1);
  expect(()=>recheckTavern(s,bill)).toThrow();
  expect(()=>takeCandidate(s,'G08',1)).toThrow();
  expect(s.tavern.slots.map(slot=>slot.id)).toEqual(['G08',null,null,null,null]);
  expect(quoteTavern(s,'G08')).toMatchObject({index:0,price:400,gold:400});
  recruit(s,'G08');
  expect(s.hired).toEqual(['G08','G08#2']);
  expect(s.wallet.gold).toBe(0);
});
