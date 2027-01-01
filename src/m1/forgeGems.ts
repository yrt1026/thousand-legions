import type { Campaign } from './types';
import type { Values } from './params';
import { gemKeys } from './gear';
import { gemPrice } from './forge';
import { checkForge, forgeRoll, positive, setStock, stock } from './forgeActions';
import { addGem } from './market';
import { mark } from './goals';
import { spendIssue } from './opening';

export function fusionOdds(v:Values,level:number){
  const steps=level-v['forge.certain'];
  return steps<0?100:Math.max(v['forge.minimum'],v['forge.chance']-v['forge.step']*steps);
}
function available(s:Campaign,key:string){
  const gems=s.market!.gems,prefix=`${key}:`,levels:number[]=[];
  for(const id of Object.keys(gems)){
    if(id.startsWith(prefix)&&gems[id]>0)levels.push(Number(id.slice(prefix.length)));
  }
  return levels;
}
export function idleLevels(s:Campaign,key:string){
  return available(s,key).sort((a,b)=>b-a);
}
/** 仅计划紧接着的一笔。高于商店档的缺口只向下找，不按目标数量囤货。 */
export function planStep(s:Campaign,key:string,target?:number,previewLevels?:readonly number[]){
  const v=s.rules,need=v['forge.merge'],ceiling=v['forge.shopMax'];
  const base=target===undefined?ceiling:Math.min(ceiling,target-1);
  let level=base;
  // 只有界面预览复用本次渲染的等级表；成交始终看实时库存，只求最大值、不排序。
  if(target===undefined || base<target-1){
    let full=0,loose=0;
    for(const g of previewLevels??available(s,key)){
      if(target!==undefined && (g>=target || g<base))continue;
      if(g>full && stock(s,key,g)>=need)full=g;
      if(g<=ceiling && g>loose)loose=g;
    }
    level=full||loose||base;
  }
  if(target!==undefined && stock(s,key,level)<need){
    // 低档须能一路无损补出缺料，补得齐时才取途中最高的完整组。
    let missing=1,highest=0;
    for(let g=base-1;g>=1 && fusionOdds(v,g)===100;g--){
      const held=stock(s,key,g);
      if(!highest && held>=need)highest=g;
      missing=missing*need-held;
      if(missing<=0){level=highest;break;}
    }
  }
  const buy=Math.max(0,need-stock(s,key,level));
  const cost=buy?buy*gemPrice(v,level):0;
  return {level,buy,cost,chance:fusionOdds(v,level)};
}
function merge(s:Campaign,key:string,level:number,buy:number,cost:number){
  if(!gemKeys.includes(key)||!positive(level)||!positive(level+1)) throw new Error('宝石无效');
  const v=s.rules,need=v['forge.merge'],before=stock(s,key,level);
  if(before+buy<need) throw new Error('同级同种闲置宝石库存不足');
  if(buy && (level>v['forge.shopMax']||cost!==buy*gemPrice(v,level)||cost>s.wallet.gold)) throw new Error('无法补齐宝石');
  const {serial,rng}=forgeRoll(s,'merge');
  const success=rng.chance(fusionOdds(v,level)/100);
  const delta=buy-(success?need:v['forge.loss']);
  if(success) addGem(s,key,level+1,1);
  setStock(s,key,level,before+delta);
  s.wallet.gold-=cost;
  if(buy) mark(s,'shop');
  s.forgeSerial=serial;
  return {level,buy,cost,success,delta};
}
export function manualMerge(s:Campaign,key:string,level:number){
  checkForge(s);
  return merge(s,key,level,0,0);
}

/** 自动任务只在当前面板存活。存档只记录每次已完成的交易，读档不会续扣。 */
export function autoMerge(s:Campaign,key:string,budget:number,target?:number,count?:number){
  checkForge(s);
  if(!gemKeys.includes(key))throw new Error('请选择宝石种类');
  if(!positive(budget)||budget>s.wallet.gold)throw new Error('预算须为不超过余额的正整数');
  if(target!==undefined&&(!positive(target)||target<2)) throw new Error('目标等级至少为 2 级');
  if(count!==undefined&&(target===undefined||!positive(count))) throw new Error('先填目标等级，再填正整数数量');
  return {key,budget,target,count,spent:0,success:0,failed:0,done:0,delta:{} as Record<number,number>,reason:'',
    rules:s.rules,runId:s.runId,last:undefined as ReturnType<typeof merge>|undefined};
}
export type MergeBatch=ReturnType<typeof autoMerge>;
export function stopMerge(b:MergeBatch,reason='已手停'){if(!b.reason)b.reason=reason;}
export function stepMerge(s:Campaign,b:MergeBatch){
  if(b.reason)return;
  if(s.rules!==b.rules||s.runId!==b.runId)return stopMerge(b,'规则或存档已改变');
  checkForge(s);
  const {key,target,count}=b;
  const {level,buy,cost}=planStep(s,key,target);
  if(cost>b.budget-b.spent || cost>s.wallet.gold)return stopMerge(b,'预算或余额不足以补齐下一组');
  const issue=spendIssue(s,cost);
  if(issue)return stopMerge(b,issue);
  const last=merge(s,key,level,buy,cost);
  b.last=last;
  b.spent+=cost;
  b.delta[level]=(b.delta[level]??0)+last.delta;
  if(last.success){
    b.success++;
    b.delta[level+1]=(b.delta[level+1]??0)+1;
    if(level+1===target)b.done++;
    if(count!==undefined && b.done>=count)stopMerge(b,'目标已达成');
  }else b.failed++;
}
