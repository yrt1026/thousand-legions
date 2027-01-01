import { expect, it } from 'vitest';
import { defaults } from '../src/m1/rules';
import type { Campaign, Gear } from '../src/m1/types';
import { initMarket, receiveGear, addGem, liquidationGold, setPolicy, saleDecision, setLock } from '../src/m1/market';

function game(rules=defaults()) {
  return { rules, wallet:{gold:500,troops:100,grain:500}, heroes:{}, gear:[], battles:{},
    outcome:null, market:initMarket('trade',rules) } as unknown as Campaign;
}
function item(id:string,extra:Partial<Gear>={}):Gear {
  return {id,name:'长戟',slot:'weapon',city:'',material:1,quality:1,base:{key:'bravery',value:5},
    normal:[{key:'crit',value:4}],special:[],sockets:[null],h:0,...extra};
}
it('开局独立六格、自动出售全关；战利品与打造入包，回收价值可拆石、解锁、互换强化且不动库存',()=>{
  const s=game();
  expect(s.market).toEqual(initMarket('trade',s.rules));
  expect(s.market!.slots).toHaveLength(6);
  receiveGear(s,item('A',{locked:true,h:1,material:100,sockets:[{key:'crit',level:3}]}),'battle');
  receiveGear(s,item('B'),'forge');
  addGem(s,'drain',2,2);
  expect(s.market!.gems).toEqual({'drain:2':2});
  const before=structuredClone(s);
  expect(liquidationGold(s)).toBe(15+9+6);
  expect(s).toEqual(before);
  s.gear[1].h=2;
  expect(liquidationGold(s)).toBe(9+6);
  expect(s.wallet.gold).toBe(500);
});

it('自动出售：组内或，行内且，多选任一，端点、重复属性、保留和保护优先；打造独立',()=>{
  const s=game();
  const policy={battle:true,forge:false,sell:[{quality:[1,2],min:1,max:2,normal:['drain','crit'],repeats:2,fewest:1,most:2},{min:3}],
    keep:[{special:['thorns','cleave']}]};
  const x=item('first',{material:2,normal:[{key:'crit',value:3},{key:'crit',value:5}],special:[{key:'blood',value:1}]});
  receiveGear(s,item('prior',{material:8}),'battle');
  setPolicy(s,policy);
  policy.keep.length=0;
  expect(saleDecision(s,{...x,normal:[x.normal[0]]})).toBe('不匹配');
  expect(saleDecision(s,{...x,quality:3})).toBe('不匹配');
  expect(saleDecision(s,{...x,special:[]})).toBe('不匹配');
  const y=item('keep',{material:6,special:[{key:'cleave',value:1}]});
  expect(saleDecision(s,y)).toBe('保留');
  expect(saleDecision(s,{...y,locked:true})).toBe('保护');
  expect(saleDecision(s,x)).toBe('出售');
  receiveGear(s,x,'battle');
  expect(x.soldGold).toBe(4);
  receiveGear(s,y,'battle');
  receiveGear(s,item('craft',{material:7}),'forge');
  setLock(s,'craft',true);
  expect(s.gear.map(g=>g.id)).toEqual(['prior','keep','craft']);
  expect(s.gear.at(-1)?.locked).toBe(true);
  setPolicy(s,{...policy,battle:false,forge:true});
  receiveGear(s,item('craft2',{material:7}),'forge');
  expect(s.wallet.gold).toBe(513);
  expect(s.gear).toHaveLength(3);
});
it('拒绝空规则、非法端点、无属性重复数，配置不部分应用，交战不得改规则、解锁',()=>{
  const s=game(); s.gear.push(item('A',{locked:true}));
  const copy=structuredClone(s.market);
  for(const r of [{},{normal:[]},{min:0},{min:3,max:1},{repeats:3},{special:['bad']},{fewest:2,most:0}]) {
    expect(()=>setPolicy(s,{battle:true,forge:false,sell:[{quality:[1]}],keep:[r]})).toThrow();
  }
  s.battles={B:{} as never};
  expect(()=>setPolicy(s,{battle:true,forge:false,sell:[],keep:[]})).toThrow(/战斗/);
  expect(()=>setLock(s,'A',false)).toThrow(/战斗/);
  expect(s.gear[0].locked).toBe(true);
  expect(s.market).toEqual(copy);
});
