import { SeededRNG } from '../engine/rng';
import type { Campaign, Gear, Gem } from './types';
import type { Values } from './params';
import { makeGear, gemKeys } from './gear';
import { slots } from './gear.params';
import { gearSafetyIssue } from './gearSafety';
import { craftPrice } from './forge';
import { grades, jumps } from './forge.params';
import { weightedIndex } from './worldRoads';
import { receiveGear, addGem } from './market';
import { mark } from './goals';
import { spendIssue } from './opening';

declare module './types' {
  interface Campaign { forgeSerial?: number }
}
export function positive(n:number){return Number.isSafeInteger(n) && n>0;}
export function forgeBlock(s:Campaign,item?:Gear){
  if(s.outcome) return '本局已结束，仅可查看';
  if(s.cyclePending) return '请先完成周目选择';
  if(Object.keys(s.battles).length) return '战斗中铁匠铺只读';
  if(item && Object.values(s.heroes).some(g=>g.equipmentIds[item.slot]===item.id && g.status!=='idle')) return '持有人须待命';
  return '';
}
export function checkForge(s:Campaign){
  const issue=forgeBlock(s);
  if(issue) throw new Error(issue);
  if(!s.market) throw new Error('库存未就绪');
}
function target(s:Campaign,id:string){
  checkForge(s);
  const item=s.gear.find(g=>g.id===id);
  if(!item || item.soldGold!==undefined) throw new Error('装备已不在背包');
  const issue=forgeBlock(s,item);
  if(issue) throw new Error(issue);
  return item;
}

// 合成与强化没有等级上限，且背包可能来自旧参数。校验替换后的组合，再提交本次交易。
function checkChanges(s:Campaign,...changes:Gear[]){
  const issue=gearSafetyIssue(s.rules,s.gear.map(item=>changes.find(c=>c.id===item.id)??item));
  if(issue) throw new Error(issue);
}
/** 一个结算单位占一个序号，独立于商店、世界与战斗。失败也会推进，校验不过不推进。 */
export function forgeRoll(s:Campaign,kind:string,offset=1) {
  const serial=(s.forgeSerial??0)+offset;
  if(!positive(serial)) throw new Error('铁匠铺序号超出精确范围');
  return {serial,rng:new SeededRNG(JSON.stringify(['forge',s.seed,kind,serial]))};
}
export function craft(s:Campaign,row:number,count:number,slot?:Gear['slot']) {
  checkForge(s);
  if(!Number.isInteger(row)||!grades[row]||!positive(count)||(slot!==undefined&&!slots.includes(slot))) throw new Error('请选择档位、部位和正整数件数');
  const cost=count*craftPrice(s.rules,row)*(slot?s.rules['forge.target']:1);
  if(!positive(cost)||cost>s.wallet.gold) throw new Error('黄金不足，整单未成交');
  const reserve=spendIssue(s,cost);
  if(reserve) throw new Error(reserve);
  // 先在临时账本完成整单，任何单件异常都不留下部分扣款、出售或序号。
  const ledger={...s,wallet:{...s.wallet,gold:s.wallet.gold-cost},gear:[] as Gear[]};
  const results:Gear[]=[];
  for(let i=1;i<=count;i++){
    const {serial,rng}=forgeRoll(s,'craft',i);
    const item=makeGear(rng,s.rules,row,`forge_${serial}`,`${grades[row]}打造`,slot);
    receiveGear(ledger,item,'forge');
    results.push(item);
  }
  s.forgeSerial=(s.forgeSerial??0)+count;
  s.wallet.gold=ledger.wallet.gold;
  for(const item of ledger.gear)s.gear.push(item);
  mark(s,'craft');
  return results;
}
export function enhancement(v:Values,h:number){
  const risk=h>=v['forge.dropAt'];
  const chance=risk?v['forge.late']+v['forge.bonus']*v['forge.dropAt']/h:h<v['forge.safe']?100:v['forge.mid'];
  return {price:v['forge.fee']*(h+1),chance,risk:risk&&chance<100,down:risk?v['forge.down']:0};
}
export function enhance(s:Campaign,id:string,protect:boolean,budget:number){
  const item=target(s,id),v=s.rules,before=item.h??0;
  const {price,chance,risk,down}=enhancement(v,before);
  if(!positive(budget)||price>budget) throw new Error('剩余预算不足');
  if(price>s.wallet.gold) throw new Error('黄金不足');
  const reserve=spendIssue(s,price);
  if(reserve) throw new Error(reserve);
  if(protect && risk && !s.market!.tickets) throw new Error('缺少保护券，掷骰前停止');
  const {serial,rng}=forgeRoll(s,'enhance');
  const success=rng.chance(chance/100),used=!success&&risk&&protect;
  const jump=success?weightedIndex(rng,jumps.map(i=>v[`forge.jump.${i}.weight`])):0;
  const after=before+(success?v[`forge.jump.${jump}.levels`]:used?0:-down);
  if(!Number.isSafeInteger(after)||after<0) throw new Error('强化等级超出精确范围');
  if(after>before) checkChanges(s,{...item,h:after});
  s.forgeSerial=serial;
  s.wallet.gold-=price;
  if(used) s.market!.tickets--;
  item.h=after;
  if(success) mark(s,'enhance');
  return {before,after,price,success,used};
}
export function swapH(s:Campaign,a:string,b:string){
  if(a===b)throw new Error('请选择不同装备');
  const left=target(s,a),right=target(s,b);
  checkChanges(s,{...left,h:right.h},{...right,h:left.h});
  [left.h,right.h]=[right.h??0,left.h??0];
}
export function stock(s:Campaign,key:string,level:number){return s.market!.gems[`${key}:${level}`]??0;}
export function setStock(s:Campaign,key:string,level:number,n:number){
  const id=`${key}:${level}`;
  if(n) s.market!.gems[id]=n;
  else delete s.market!.gems[id];
}
export function socket(s:Campaign,id:string,index:number,gem:Gem|null){
  const item=target(s,id);
  if(!item.sockets||!Number.isInteger(index)||index<0||index>=item.sockets.length) throw new Error('孔位无效');
  const previous=item.sockets[index];
  if(!gem&&!previous)throw new Error('该孔已空');
  if(gem && (!gemKeys.includes(gem.key)||!positive(gem.level)||!stock(s,gem.key,gem.level))) throw new Error('缺少该宝石');
  if(gem) checkChanges(s,{...item,sockets:item.sockets.map((x,i)=>i===index?gem:x)});
  if(previous) addGem(s,previous.key,previous.level,1);
  if(gem){
    setStock(s,gem.key,gem.level,stock(s,gem.key,gem.level)-1);
    mark(s,'socket');
  }
  item.sockets[index]=gem?{...gem}:null;
}
