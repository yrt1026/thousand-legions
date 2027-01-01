import { SeededRNG } from '../engine/rng';
import { fixedRoll } from './worldRoads';
import { quoteRanges, quoteWeights } from './market.params';
import { reserveIssue } from './opening';
import type { Campaign, EquipSlot, Gear, Gem } from './types';
import type { Values } from './params';
import { craftPrice, gemPrice } from './forge';
import { gemKeys, makeGear, modNames } from './gear';
import { gearName } from './gearName';
import { mark } from './goals';
import { slots, normal, special, colors } from './gear.params';
import { draw, integerRoll } from './worldRoads';

export type SaleRule = {
  quality?: number[]; slot?: EquipSlot[]; min?: number; max?: number;
  normal?: string[]; repeats?: number; special?: string[]; fewest?: number; most?: number;
};
export type Policy = { battle: boolean; forge: boolean; keep: SaleRule[]; sell: SaleRule[] };
export type Product = { kind: 'ticket' } | ({ kind: 'gem' } & Gem);
export type Offer = (Product | { kind: 'gear'; row: number; item: Gear }) & { price: number };
export type Market = {
  gems: Record<string,number>; tickets: number; slots: (Offer | null)[];
  batch: number; rng: number; policy: Policy;
};

export function gearValue(v: Values, item: Gear) {
  return Math.min(Math.floor(craftPrice(v,0) * v['market.ceiling'] / 100),
    item.material * v['market.material'] + item.quality * v['market.quality']);
}
export const gemValue = (v: Values, level: number) => Math.floor(v['market.gemBase'] * v['market.gemRatio'] ** (level - 1));

function stock(rng: SeededRNG, batch: number, v: Values) {
  const levelRoll = integerRoll(k => v[k],'market.level');
  const quoteRoll = colors.map((_,i)=>fixedRoll(quoteWeights(v,i+1)));
  const slots = Array.from({length:v['market.slots']}, (_,i):Offer => {
    const kind = draw(rng,v,'market.goods',['gear','gem','ticket'] as const);
    if (kind === 'gear') {
      const row = draw(rng,v,'market.row',[0,1,2,3]);
      const item = makeGear(rng,v,row,`market_${batch}_${i}`,'神秘商店');
      const tier = quoteRoll[item.quality-1](rng);
      const [lo,hi] = quoteRanges[tier];
      const quote = rng.nextInt(lo,hi);
      return {kind,row,item,price:Math.max(quote,gearValue(v,item)+1)};
    }
    if (kind === 'ticket') return {kind,price:v['market.secretTicket']};
    const key = draw(rng,v,'market.gem',gemKeys), level = levelRoll(rng);
    return {kind,key,level,price:Math.ceil(gemPrice(v,level) * v['market.percent'] / 100)};
  });
  return {slots,batch,rng:rng.getState()};
}

export function initMarket(seed:string,v:Values): Market {
  return {gems:{},tickets:0,policy:{battle:false,forge:false,keep:[],sell:[]},
    ...stock(new SeededRNG(`market:${seed}`),1,v)};
}

export function addGem(s:Campaign, key:string, level:number, count:number) {
  if (!gemKeys.includes(key) || !Number.isSafeInteger(level) || level < 1 || !Number.isSafeInteger(count) || count < 1) {
    throw new Error('宝石种类、等级或数量无效');
  }
  const id = `${key}:${level}`, bag = s.market!.gems, next = (bag[id] ?? 0) + count;
  if (!Number.isSafeInteger(next)) throw new Error('宝石库存超出精确计数范围');
  bag[id] = next;
}

export function tradeBlock(s:Campaign) {
  if (s.outcome) return '本局已结束，交易只读';
  if (s.cyclePending) return '请先完成周目选择';
  return Object.keys(s.battles).length ? '战斗中仅能查看，不能交易' : '';
}
function requireTrade(s:Campaign) {
  const message=tradeBlock(s);
  if(message) throw new Error(message);
}

export function setLock(s:Campaign,id:string,locked:boolean) {
  requireTrade(s);
  const item=s.gear.find(g=>g.id===id);
  if (!item || typeof locked!=='boolean') throw new Error('未找到可锁定的装备');
  item.locked=locked;
}
const positive = (n:number) => Number.isSafeInteger(n) && n>0;
export function validateRule(r:SaleRule) {
  const choices:Record<string,readonly unknown[]> = {slot:slots,quality:colors.map((_,i)=>i+1),normal,special};
  if (!r || !Object.values(r).some(x=>x!==undefined)) throw new Error('不接受空规则，请选择条件');
  for(const [k,x] of Object.entries(r)) {
    if(x===undefined) continue;
    if(Object.hasOwn(choices,k)) {
      if(!Array.isArray(x)||!x.length||!x.every(v=>choices[k].includes(v))) throw new Error('规则选项无效');
    } else if (!['min','max','fewest','most','repeats'].includes(k) || typeof x!=='number' || !Number.isSafeInteger(x) || x<(['most','fewest'].includes(k)?0:1)) {
      throw new Error('阶级、重复数须为正整数，特效数须为非负整数');
    }
  }
  if ((r.min ?? 1)>(r.max ?? Infinity) || (r.fewest ?? 0)>(r.most ?? Infinity)) throw new Error('下限不能大于上限');
  if (r.repeats!==undefined && !r.normal) throw new Error('填写重复数时请选择普通属性');
}
function validatePolicy(policy:Policy) {
  if(!policy || typeof policy.battle!=='boolean' || typeof policy.forge!=='boolean' || !Array.isArray(policy.keep) || !Array.isArray(policy.sell)) {
    throw new Error('出售规则配置无效');
  }
  for(const r of [...policy.keep,...policy.sell]) validateRule(r);
}
export function setPolicy(s:Campaign,policy:Policy) {
  requireTrade(s);
  validatePolicy(policy);
  s.market!.policy=structuredClone(policy);
}
export function matches(item:Gear,r:SaleRule):boolean {
  return (!r.slot || r.slot.includes(item.slot)) && (!r.quality || r.quality.includes(item.quality)) &&
    item.material >= (r.min ?? 1) && item.material <= (r.max ?? Infinity) &&
    item.special.length >= (r.fewest ?? 0) && item.special.length <= (r.most ?? Infinity) &&
    (!r.normal || r.normal.some(k=>item.normal.filter(a=>a.key===k).length >= (r.repeats ?? 1))) &&
    (!r.special || item.special.some(a=>r.special!.includes(a.key)));
}

export function protection(s:Campaign,item:Gear) {
  const owner=Object.values(s.heroes).find(g=>g.equipmentIds[item.slot]===item.id);
  return [item.locked && '已锁定',owner && `${owner.name}穿戴中`,item.h && `强化 +${item.h}`,item.sockets?.some(Boolean) && '已镶嵌'].filter(Boolean).join('、');
}
export function saleDecision(s:Campaign,item:Gear,p=s.market!.policy) {
  if (protection(s,item)) return '保护';
  if (p.keep.some(r=>matches(item,r))) return '保留';
  return p.sell.some(r=>matches(item,r)) ? '出售' : '不匹配';
}

export function receiveGear(s:Campaign,item:Gear,kind:'battle'|'forge'):void {
  if (item.soldGold!==undefined) throw new Error('此件已售出');
  if (s.market!.policy[kind] && saleDecision(s,item)==='出售') {
    const price=gearValue(s.rules,item);
    if (!Number.isSafeInteger(s.wallet.gold+price)) throw new Error('黄金超出精确计数范围');
    item.soldGold=price;
    s.wallet.gold+=price;
  } else {
    // 背包后续锁定、穿戴与培养不得改写战报原件。
    s.gear.push(kind==='battle'?structuredClone(item):item);
  }
}

/** 不实际拆卸。强化互换保持零级件数不变，把零级转到售价最高的物品即可。 */
export function liquidationGold(s:Campaign):number {
  let total = 0, transferable = 0;
  for (const [id,n] of Object.entries(s.market!.gems)) {
    total += n * gemValue(s.rules,Number(id.split(':')[1]));
  }
  const prices = s.gear.map(item => {
    if (!item.h) transferable++;
    for (const gem of item.sockets ?? []) if (gem) total += gemValue(s.rules,gem.level);
    return gearValue(s.rules,item);
  });
  if (transferable && transferable < prices.length) prices.sort((a,b)=>b-a);
  for (let i=0;i<transferable;i++) total += prices[i];
  return total;
}

export type TradeOrder =
  | {kind:'regular';product:Product;count:number}
  | {kind:'secret';index:number}
  | {kind:'refresh'}
  | {kind:'sell';ids:readonly string[];gems:Record<string,number>};
export type TradeBill = {
  order:TradeOrder; gold:number; delta:number; count:number; batch:number;
  excluded:string[]; sold:string[]; lines:string[];
};
export function parseGem(id:string):Gem {
  const [key,g]=id.split(':'),level=Number(g);
  if (!gemKeys.includes(key)||!positive(level)||id!==`${key}:${level}`) throw new Error('宝石种类或等级无效');
  return {key,level};
}
export const productName=(p:Product|Offer) => p.kind==='ticket'?'强化保护券':p.kind==='gear'?
  `${colors[p.item.quality-1]}品 ${gearName(p.item)}`:`${modNames[p.key]}宝石 ${p.level} 级`;

export function regularPrice(v:Values,p:Product) {
  if(p.kind==='ticket') return v['market.ticket'];
  if(p.kind!=='gem'||!gemKeys.includes(p.key)||!positive(p.level)||p.level>v['forge.shopMax']) throw new Error('不在常驻商店的供应范围内');
  return gemPrice(v,p.level);
}

/** 仅报价，不预抽下一批。确认时从当前状态重新构造整张单据。 */
export function quoteTrade(s:Campaign,order:TradeOrder):TradeBill {
  requireTrade(s);
  const m=s.market!, v=s.rules, gold=s.wallet.gold;
  const lines:string[]=[], excluded:string[]=[], sold:string[]=[];
  let count=0, delta=0;
  if (order.kind==='sell') {
    const index=new Map(s.gear.map(g=>[g.id,g]));
    if (new Set(order.ids).size!==order.ids.length) throw new Error('不能重复出售同一件装备');
    for(const id of order.ids) {
      const item=index.get(id);
      if(!item) throw new Error('所选装备已不在背包');
      const name=`${colors[item.quality-1]}品 ${gearName(item)}`;
      const why=protection(s,item);
      if(why) { excluded.push(`${name}：${why}`); continue; }
      const price=gearValue(v,item);
      sold.push(id); lines.push(`${name} · ${price} 金`);
      delta+=price; count++;
    }
    for(const [id,n] of Object.entries(order.gems)) {
      const gem=parseGem(id);
      if(!positive(n)||n>(m.gems[id]??0)) throw new Error('请选择库存内的闲置宝石，数量须为正整数');
      const price=gemValue(v,gem.level)*n;
      lines.push(`${productName({kind:'gem',...gem})} ×${n} · ${price} 金 · 库存 ${m.gems[id]} → ${m.gems[id]-n}`);
      delta+=price; count+=n;
    }
  } else if (order.kind==='refresh') {
    delta=-v['market.refresh'];
    count=m.slots.filter(Boolean).length;
    lines.push(`整批刷新为 ${v['market.slots']} 格，未购买的 ${count} 件商品会失去。`);
  } else if (order.kind==='regular'||order.kind==='secret') {
    const p=order.kind==='regular'?order.product:m.slots[order.index];
    if (!p) throw new Error('该格已售罄或不存在');
    count=order.kind==='regular'?order.count:1;
    if (!positive(count)) throw new Error('购买数量须为正整数');
    const unit=order.kind==='regular'?regularPrice(v,order.product):m.slots[order.index]!.price;
    delta=-unit*count;
    const n=p.kind==='ticket'?m.tickets:p.kind==='gem'?m.gems[`${p.key}:${p.level}`]??0:s.gear.length;
    if(!Number.isSafeInteger(n+count)) throw new Error('库存数量超出精确计数范围');
    lines.push(`${productName(p)} ×${count} · 单价 ${unit} 金 · ${p.kind==='gear'?'装备总数':'库存'} ${n} → ${n+count}`);
  } else throw new Error('不支持的交易');
  if(!Number.isSafeInteger(delta)||!Number.isSafeInteger(gold+delta)||!Number.isSafeInteger(count)) throw new Error('交易额或数量超出精确计数范围');
  if (delta < 0) {
    const issue = reserveIssue(s,{...s.wallet,gold:gold+delta});
    if (issue) throw new Error(issue);
  }
  return {order:structuredClone(order),gold,delta,count,batch:m.batch,excluded,sold,lines};
}

export function confirmTrade(s:Campaign,preview:TradeBill):void {
  const bill=quoteTrade(s,preview.order);
  if(JSON.stringify(bill)!==JSON.stringify(preview)) throw new Error('余额、价格或库存已变动，请重新确认');
  const {order,gold,delta,count}=bill, m=s.market!;
  if (gold+delta<0) throw new Error('黄金不足，不会自动兑换兵粮');
  if (order.kind==='sell') {
    if (!count) throw new Error('没有可出售的物品');
    const ids=new Set(bill.sold);
    s.gear=s.gear.filter(g=>!ids.has(g.id));
    for(const [id,n] of Object.entries(order.gems)) {
      m.gems[id]-=n;
      if (!m.gems[id]) delete m.gems[id];
    }
  } else if(order.kind==='refresh') {
    const next=stock(SeededRNG.fromState(m.rng),m.batch+1,s.rules);
    Object.assign(m,next);
    mark(s,'refresh');
  } else {
    const p=order.kind==='regular'?order.product:m.slots[order.index]!;
    if (p.kind==='ticket') m.tickets+=count;
    else if (p.kind==='gem') addGem(s,p.key,p.level,count);
    else s.gear.push(p.item);
    if (order.kind==='secret') m.slots[order.index]=null;
    else mark(s,'shop');
  }
  s.wallet.gold=gold+delta;
}

/** 试调可换格数、分布和价格；已显示批次只验证存档结构，不按新规则重建。 */
export function validateMarket(s:Campaign) {
  const m=s.market;
  if (!m||!positive(m.batch)||!Number.isInteger(m.rng)||m.rng<0||m.rng>0xffffffff||
    !Array.isArray(m.slots)||!m.slots.length||!m.gems||Array.isArray(m.gems)||typeof m.gems!=='object'||
    !Number.isSafeInteger(m.tickets)||m.tickets<0) throw new Error('商店存档无效：库存或随机进度异常');
  validatePolicy(m.policy);
  for (const [id,n] of Object.entries(m.gems)) {
    parseGem(id);
    if(!Number.isSafeInteger(n)||n<0) throw new Error('宝石库存无效');
  }
  const owned=new Set(s.gear.map(g=>g.id));
  for(const [i,p] of m.slots.entries()) {
    if (p===null) continue;
    if (!p||!positive(p.price)||!['gear','gem','ticket'].includes(p.kind)) throw new Error('神秘商店商品或锁价无效');
    if (p.kind==='gem' && (!gemKeys.includes(p.key)||!positive(p.level)||p.price<=gemValue(s.rules,p.level))) {
      throw new Error('神秘商店宝石无效或锁价不高于售回价');
    }
    if (p.kind==='gear' && (![0,1,2,3].includes(p.row)||p.item?.id!==`market_${m.batch}_${i}`||owned.has(p.item.id)||
      !slots.includes(p.item.slot)||!positive(p.item.material)||!colors[p.item.quality-1]||!p.item.base||!Array.isArray(p.item.normal)||
      !Array.isArray(p.item.special)||p.item.soldGold!==undefined||p.price<=gearValue(s.rules,p.item))) {
      throw new Error('神秘商店装备重复、无效或锁价不高于售回价');
    }
  }
}
