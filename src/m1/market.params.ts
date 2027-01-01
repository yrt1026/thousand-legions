import type { Param, Values } from './params';
import { integerPools, integerWeights, oddsText } from './worldRoads';

export const params: Param[] = [];
const next = '新交易', batch = '新抽选或刷新';
function add(key:string, label:string, unit:string, value:number, min=1, max=1_000_000, when=next, extra:Partial<Param>={}) {
  const p = {key:`market.${key}`,group:'军需与招募',when,label,unit,value,min,max,...extra};
  params.push(p);
  return p;
}
add('ticket','常驻商店 · 强化保护券','金',100);
add('refresh','神秘商店 · 整批刷新费用','金',100);
add('slots','神秘商店 · 每批库存','格',6,1,100,batch);
add('percent','神秘商店 · 宝石锁价占常驻价（向上取整）','%',80,1,1000,batch);
add('secretTicket','神秘商店 · 保护券锁价','金',75,1,1_000_000,batch);
add('ceiling','装备售回上限占普通随机打造价（向下取整）','%',50,0,99);
add('material','装备售回 · 名称加值每点','金',1);
add('quality','装备售回 · 品质序号每点','金',2);
add('gemBase','宝石售回 · 一级价格','金',1);
add('gemRatio','宝石售回 · 每级倍率','倍',3,1,10);
const pair = 'market.level';
const range = add('level.min','神秘商店 · 宝石等级下限','级',4,1,24,batch,{pair});
add('level.max','神秘商店 · 宝石等级上限','级',8,1,24,batch,{pair});
params.push(...integerWeights(range));
const qualities = ['绿','蓝','紫','橙','红'];
const tiers = [[50,199],[200,799],[800,3199],[3200,12799],[12800,51199]] as const;
const labels = ['50～199','200～799','800～3199','3200～12799','12800～51199'];
const weights = [[55,30,10,4,1],[35,35,20,8,2],[20,30,30,15,5],[10,20,30,30,10],[5,10,20,35,30]];
export const quoteRanges = tiers;
for (let quality=1; quality<=5; quality++) for(let tier=0;tier<5;tier++) {
  add(`quote.${quality}.${tier+1}`,`神秘商店 · ${qualities[quality-1]}品装备 · ${labels[tier]} 金报价权重`,'份',weights[quality-1][tier],0,10000,batch,{integer:false,weightGroup:`market.quote.${quality}`});
}
export function quoteWeights(v:Values, quality:number) {
  return tiers.map((_,tier)=>v[`market.quote.${quality}.${tier+1}`]);
}
const pools = {
  goods: {gear:'装备',gem:'宝石',ticket:'保护券'},
  gem: {bravery:'勇武',intellect:'智谋',toughness:'坚韧',agility:'敏捷',leadership:'统帅',
    crit:'暴击率',dodge:'闪避',hit:'额外命中',drain:'吸血',riposte:'反击率',critDamage:'额外暴伤'},
  row: ['普通','精良','高级','大师'],
};
const titles = {goods:'商品',gem:'宝石种类',row:'装备打造行'};
const kinds = Object.keys(pools) as (keyof typeof pools)[];
for (const kind of kinds) Object.entries(pools[kind]).forEach(([key,name],i) => {
  add(`${kind}.${key}`,`神秘商店 · ${titles[kind]} · ${name}权重`,'份',kind==='goods'?[5,3,2][i]:1,0,10000,batch,
    {weightGroup:`神秘商店 · ${titles[kind]}`,integer:false});
});
export function conditionalOdds(v:Values) {
  return [
    ...kinds.map(kind=>`神秘商店 · ${titles[kind]}（每格独立，抽中对应商品后）：${oddsText(Object.values(pools[kind]),Object.keys(pools[kind]).map(k=>v[`market.${kind}.${k}`]))}`),
    ...integerPools(v,[range]).odds,
    ...qualities.map((q,i)=>`神秘商店 · ${q}品装备报价档：${oddsText(labels,quoteWeights(v,i+1))}`),
  ];
}

export function validateDomain(v:Values) {
  const {errors} = integerPools(v,[range]);
  for(let q=1;q<=5;q++) if(!quoteWeights(v,q).some(n=>n>0)) errors.push(`神秘商店 · ${qualities[q-1]}品装备至少需要一个报价档权重`);
  const cheapest = Math.min(...pools.row.map((_,i)=>v[`forge.price.${i}`]));
  if (Math.floor(v['forge.price.0'] * v['market.ceiling'] / 100) >= cheapest) {
    errors.push('装备售回上限须低于最低随机打造价和神秘商店装备锁价');
  }
  if (v['market.gemRatio'] > v['forge.gemRatio'] || v['market.gemBase'] >= v['forge.gemPrice']) {
    errors.push('宝石售回须低于同级常驻买价：一级售价应更低，售价成长不可快于买价');
  }
  const lo = v['market.level.min'], hi = v['market.level.max'];
  if (lo >= 1 && lo <= hi && hi <= range.max) {
    for (let g=lo;g<=hi;g++) {
      const buy = Math.ceil(v['forge.gemPrice'] * v['forge.gemRatio'] ** (g-1) * v['market.percent'] / 100);
      const sell = v['market.gemBase'] * v['market.gemRatio'] ** (g-1);
      if (!Number.isSafeInteger(buy) || buy<=sell) {
        errors.push(`神秘商店 · ${g} 级宝石锁价须能精确计金，且至少比售回价高 1 金`);
        break;
      }
    }
  }
  return errors;
}
