import { SeededRNG } from '../engine/rng';
import type { Affix, Campaign, EquipSlot, Gear, GearMods } from './types';
import type { CampaignCity } from './worldMap';
import type { Values } from './params';
import { forgeDefaults } from './forge.params';
import { attributes, bases, colors, directRollThreshold, gearDefaults, names, normal, slots, special, streak } from './gear.params';
import { draw, integerRoll, weightedIndex } from './worldRoads';
import { dropId, firstGearRow } from './cycle';
export { modNames } from './gear.params';
export const gemKeys:string[] = [...attributes,'crit','dodge','hit','drain','riposte','critDamage'];

export function makeGear(rng:SeededRNG,v:Values,row:number,id:string,source:string,slot?:EquipSlot,upgradeChance=0,
  promoted?:(before:number,after:number)=>void):Gear {
  slot ??= draw(rng,v,'gear.slot',slots);
  const name = names[slot][draw(rng,v,`gear.${slot}.name`,[0,1,2])];
  let quality:number=draw(rng,v,`gear.${row}.quality`,[1,2,3,4,5]);
  if(quality<colors.length && upgradeChance && rng.fork('慧眼识珠').chance(upgradeChance/100)) {
    const before=quality;
    quality=Math.min(colors.length,quality+(v['strategy.慧眼识珠.steps']??1));
    promoted?.(before,quality);
  }
  let material=v[`gear.${row}.start`];
  const p=v[`gear.${row}.continue`]/100;
  if(!(p>=0 && p<1)) throw new Error('续掷概率无效');
  // 极高试调概率下按连续成功次数的同一几何分布直接取样，避免阻塞，不截尾。
  if(p>directRollThreshold) material+=streak(p,rng.next());
  else while(rng.chance(p)) material++;
  const upper=material*v['gear.base.max'];
  if(!Number.isSafeInteger(material)||!Number.isSafeInteger(upper)) throw new Error('装备阶级或基础值超出存档安全整数范围');
  const key=draw(rng,v,`gear.${slot}.base`,bases[slot]);
  const base={key,value:rng.nextInt(material*v['gear.base.min'],upper)};
  const value=(k:string)=>integerRoll(k=>v[k],`gear.${k}`,true)(rng);
  const pick=(pool:readonly string[])=>weightedIndex(rng,pool.map(k=>v[`gear.${k}.weight`]));
  const affixes:Affix[]=Array.from({length:v[`gear.normal.${quality}`]},()=>{
    const k=normal[pick(normal)];
    return {key:k,value:value(k)};
  });
  const pool=[...special];
  const effects=Array.from({length:value(`special.${quality}`)},()=>({key:pool.splice(pick(pool),1)[0],value:1}));
  return {id,source,city:source,name,slot,material,quality,base,normal:affixes,special:effects,
    h:0,sockets:Array(v[`gear.sockets.${quality}`]).fill(null),locked:false};
}

/** 输入当周目种子与已映射的显示档参数。额外件独立，不挪动原件。 */
export function dropsFor(seed:string,city:CampaignCity,rules:Values=gearDefaults,chosen:string[]=[],log:string[]=[],cycle=1):Gear[] {
  if(city.id==='home') return [];
  const root=new SeededRNG(JSON.stringify(['gear',seed,city.id]));
  const tier=city.id==='LY'?7:city.tier, row=firstGearRow(tier,cycle);
  let count=rules[`reward.${tier}.draws`]??[1,2,3,5,8,12,20][tier-1];
  if(chosen.includes('战利搜集') && root.fork('战利搜集').chance(rules['strategy.战利搜集']/100)) {
    const extra=rules['strategy.战利搜集.count'];
    count+=extra;log.push(`战利搜集 · ${city.name} 首破装备 +${extra} 件`);
  }
  return Array.from({length:count},(_,i)=>{
    const id=dropId(cycle,`gear_${city.id}_${i+1}`);
    const item=makeGear(root.fork(id),rules,row,id,city.name+'首破',undefined,
      chosen.includes('慧眼识珠')?rules['strategy.慧眼识珠']:0,
      (a,b)=>log.push(`慧眼识珠 · ${city.name} 首破第 ${i+1} 件 ${colors[a-1]} → ${colors[b-1]}`));
    item.city=city.id;return item;
  });
}

/** 穿戴关系只存于武将槽位，背包和战报中的装备不因换将而改变。 */
export function equipped(s: Campaign, hero: string): Gear[] {
  const ids = s.heroes[hero].equipmentIds;
  return s.gear.filter(item => ids[item.slot] === item.id);
}

export function enhancedBase(item:Gear,v:Values=forgeDefaults,h=item.h??0):Affix {
  return {...item.base,value:Math.floor(item.base.value*(100+h*v['forge.gain'])/100)};
}
export function gemBonus(key:string,level:number,v:Values=forgeDefaults):Affix {
  const value=attributes.some(k=>k===key) ? Math.floor(v['forge.gemFlat']*v['forge.gemGrowth']**(level-1))
    : level*v[key==='critDamage'?'forge.gemCrit':'forge.gemPoint'];
  return {key:key as keyof GearMods,value};
}
/** 五维平加、比例和百分点分开；特效只记录有无，由战斗根据锁定规则结算。 */
export function mods(items:Gear[],saving=0,rules:Values=forgeDefaults):Required<GearMods> {
  const result:Required<GearMods>={
    bravery:0,intellect:0,toughness:0,agility:0,leadership:0,capacity:0,grain:saving,basic:0,guard:0,
    multi:0,moved:0,still:0,first:0,counter:0,spoils:0,heal:0,ration:0,
    braveryPct:0,intellectPct:0,toughnessPct:0,agilityPct:0,leadershipPct:0,
    crit:0,dodge:0,hit:0,drain:0,riposte:0,pierce:0,critDamage:0,reflect:0,
    pursuit:0,cleave:0,blood:0,frenzy:0,breaker:0,chain:0,insight:0,thorns:0,
  };
  const add=({key,value}:Affix)=>{ result[key]+=value; };
  for(const item of items){
    add(enhancedBase(item,rules));
    item.normal.forEach(add);
    for(const gem of item.sockets??[]) if(gem) add(gemBonus(gem.key,gem.level,rules));
    for(const {key} of item.special) result[key]=1;
  }
  return result;
}
