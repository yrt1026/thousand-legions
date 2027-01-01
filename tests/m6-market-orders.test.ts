import { it, expect } from 'vitest';
import { defaults, validateRules } from '../src/m1/rules';
import type { Campaign } from '../src/m1/types';
import { initMarket, quoteTrade, confirmTrade, setPolicy, validateMarket, addGem, setLock, gearValue } from '../src/m1/market';
import { startCampaign } from '../src/m1/world';
import { decode, encode } from '../src/m1/saves';
import { makeGear } from '../src/m1/gear';
import { SeededRNG } from '../src/engine/rng';

function game(goods='gem') {
  const rules=defaults();
  for(const k of ['gear','gem','ticket']) rules[`market.goods.${k}`]=Number(goods===k);
  return {rules,market:initMarket('shop',rules),wallet:{gold:100000,troops:20,grain:1},heroes:{},hired:[],gear:[],battles:{},outcome:null,rng:22} as unknown as Campaign;
}
const regular={kind:'regular',product:{kind:'gem',key:'hit',level:6},count:2} as const;
const secret={kind:'secret',index:0} as const;
const refresh={kind:'refresh'} as const;

it('常驻批买与保护券堆叠，非正整数、超等级、缺金不成交；不变卖军需或占神秘库存',()=>{
  const s=game(), stock=structuredClone(s.market!.slots);
  const bill=quoteTrade(s,regular);
  expect(bill.delta).toBe(-972);
  confirmTrade(s,bill);
  expect(s.market!.gems['hit:6']).toBe(2);
  confirmTrade(s,quoteTrade(s,{kind:'regular',product:{kind:'ticket'},count:3}));
  expect(s.market!.tickets).toBe(3);
  expect(s.wallet).toEqual({gold:98728,troops:20,grain:1});
  expect(s.goals).toEqual(['shop']);
  expect(s.market!.slots).toEqual(stock);
  const copy=structuredClone(s);
  for (const count of [1.5,-1,0,NaN,Infinity,10000]) expect(()=>confirmTrade(s,quoteTrade(s,{...regular,count}))).toThrow();
  expect(()=>quoteTrade(s,{...regular,product:{...regular.product,level:7}})).toThrow();
  expect(()=>confirmTrade(s,bill)).toThrow();
  expect(s).toEqual(copy);
});
it('神秘锁价、售罄不补；试调只改下批，读档保持随机进度、退款原子性和目标',()=>{
  const s=game('ticket');
  s.rules['market.secretTicket']=80;
  s.rules['market.slots']=3;
  for(let i=0;i<6;i++) confirmTrade(s,quoteTrade(s,{kind:'secret',index:i}));
  expect(s.market!.slots).toEqual(Array(6).fill(null));
  expect(s.market!.tickets).toBe(6);
  expect(s.wallet.gold).toBe(99550);
  expect(s.goals).toBeUndefined();
  expect(()=>quoteTrade(s,secret)).toThrow();
  const loaded:Campaign=JSON.parse(JSON.stringify(s));
  validateMarket(loaded);
  for(const t of [loaded,s]) confirmTrade(t,quoteTrade(t,refresh));
  expect(s).toEqual(loaded);
  expect(s.rng).toBe(22);
  expect(s.goals).toEqual(['refresh']);
  expect(s.wallet.gold).toBe(99450);
  expect(s.market!.slots).toEqual(Array(3).fill({kind:'ticket',price:80}));
  const q=quoteTrade(s,refresh);
  s.wallet.gold=0;
  const before=structuredClone(s);
  expect(()=>confirmTrade(s,q)).toThrow();
  expect(s).toEqual(before);
});
it('§33.2 神秘宝石按八折向上取整；装备按实际品质分档，买别格、读档不改锁价，不进自动出售',()=>{
  const s=game();
  s.rules['market.level.min']=8;
  confirmTrade(s,quoteTrade(s,refresh));
  expect(s.market!.slots[0]).toMatchObject({level:8,price:3500});
  confirmTrade(s,quoteTrade(s,secret));
  expect(Object.values(s.market!.gems)).toEqual([1]);
  const values=defaults();
  Object.assign(values,{'start.gold':200000,'market.goods.gear':1,'market.goods.gem':0,'market.goods.ticket':0});
  // 将各品质锁定在不同报价档，避免只检验全局价格上下界。
  const ranges=[[12800,51199],[3200,12799],[800,3199],[200,799],[50,199]];
  for(let q=1;q<=5;q++) for(let tier=1;tier<=5;tier++) values[`market.quote.${q}.${tier}`]=Number(tier===6-q);
  const original=startCampaign('shop',{name:'按品质报价',values});
  const stock=structuredClone(original.market!);
  for(const p of stock.slots) {
    if(p?.kind!=='gear') throw new Error('未抽中装备');
    const [lo,hi]=ranges[p.item.quality-1];
    expect(Number.isSafeInteger(p.price)).toBe(true);
    expect(p.price).toBeGreaterThanOrEqual(lo);
    expect(p.price).toBeLessThanOrEqual(hi);
  }
  const offer=stock.slots[0];
  if(offer?.kind!=='gear') throw new Error('未抽中装备');
  confirmTrade(original,quoteTrade(original,{kind:'secret',index:1}));
  const g=decode(encode(original));
  stock.slots[1]=null;
  expect(g.market).toEqual(stock);
  expect(quoteTrade(g,secret).delta).toBe(-offer.price);
  setPolicy(g,{battle:true,forge:true,keep:[],sell:[{min:1}]});
  const before=g.wallet.gold;
  confirmTrade(g,quoteTrade(g,secret));
  expect(g.wallet.gold).toBe(before-offer.price);
  expect(g.gear).toEqual([...original.gear,offer.item]);
  expect(g.market!.slots[0]).toBeNull();
});
it('出售二次确认排除全部保护状态，变动须复核，闲置石按数量结算，券不可卖',()=>{
  const s=game(),rng=new SeededRNG('sale');
  s.gear=['a','b','c','d','e'].map(id=>({...makeGear(rng,s.rules,0,id,'战斗'),material:1,quality:1}));
  s.gear[1].h=1; s.gear[2].locked=true; s.gear[3].sockets=[{key:'hit',level:2}];
  s.heroes={A:{name:'甲',equipmentIds:{[s.gear[4].slot]:'e'}} as never};
  addGem(s,'hit',2,3);
  const order={kind:'sell',ids:s.gear.map(g=>g.id),gems:{'hit:2':2}} as const;
  const q=quoteTrade(s,order);
  expect(q.delta).toBe(9);
  expect(q.count).toBe(3);
  expect(q.excluded).toHaveLength(4);
  setLock(s,'a',true);
  const before=structuredClone(s);
  expect(()=>confirmTrade(s,q)).toThrow();
  expect(()=>quoteTrade(s,{...order,gems:{tickets:1}})).toThrow();
  expect(()=>quoteTrade(s,{...order,gems:{'hit:2':4}})).toThrow();
  expect(s).toEqual(before);
  setLock(s,'a',false);
  confirmTrade(s,quoteTrade(s,order));
  expect(s.market!.gems).toEqual({'hit:2':1});
  expect(s.wallet.gold).toBe(100009);
  expect(s.gear.map(g=>g.id)).toEqual(['b','c','d','e']);
});
it('战中、结局拒绝所有交易，即便已预览，余额和货品都不动',()=>{
  const s=game(); addGem(s,'hit',1,1);
  const bills=[regular,secret,refresh,{kind:'sell',ids:[],gems:{'hit:1':1}} as const].map(o=>quoteTrade(s,o));
  for(const end of [false,true]) {
    s.battles=end?{}:{a:{} as never}; s.outcome=end?'abandon':null;
    const before=structuredClone(s);
    for(const bill of bills) expect(()=>confirmTrade(s,bill)).toThrow(/战斗|结束/);
    expect(s).toEqual(before);
  }
});
it('修改器拒绝空池、装备或宝石倒挂、合成套利',()=>{
  const v=defaults();
  for(const values of [{'market.percent':50},{'forge.price.1':10},{'market.gemRatio':4,'forge.gemRatio':4},
    {'market.level.max':4,'market.level.weight.4':0}]) {
    expect(validateRules({...v,...values}).join()).toMatch(/宝石|装备售回|神秘商店/);
  }
});

it('宝石售前列库存变化；同余额下闲置石变更后不能沿用先前单据',()=>{
  const s=game();
  addGem(s,'drain',4,5);
  const bill=quoteTrade(s,{kind:'sell',ids:[],gems:{'drain:4':3}});
  expect(bill.lines[0]).toContain('5 → 2');
  addGem(s,'drain',4,1);
  const before=structuredClone(s);
  expect(()=>confirmTrade(s,bill)).toThrow();
  expect(s).toEqual(before);
});

it('读档拒绝倒挂锁价、非数值等级、重复装备与损坏规则',()=>{
  const s=game();
  s.market!.slots[0]={kind:'gem',key:'hit',level:3,price:9};
  expect(()=>validateMarket(s)).toThrow();
  s.market!.slots[0]={kind:'gem',key:'hit',level:'3' as never,price:100};
  expect(()=>validateMarket(s)).toThrow();
  const g=game('gear'), offer=g.market!.slots[0];
  if (offer?.kind!=='gear') throw new Error('未抽中装备');
  offer.price=gearValue(g.rules,offer.item);
  expect(()=>validateMarket(g)).toThrow(/锁价/);
  offer.price++;
  validateMarket(g);
  g.gear.push(offer.item);
  expect(()=>validateMarket(g)).toThrow();
  g.gear=[]; g.market!.policy.keep=[{}];
  expect(()=>validateMarket(g)).toThrow();
});
