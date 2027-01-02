import { useState } from 'react';
import { Gem as Stone, ShieldCheck } from 'lucide-react';
import type { Roster } from './roster';
import { instanceName, templateId } from './heroIdentity';
import { activeTargets, innateSkill } from './strategy.params';
import type { Affix, Campaign, EquipSlot, Gear, GearMods, Gem } from './types';
import { enhancedBase, equipped, gemBonus, modNames } from './gear';
import { gearName as gearTitle } from './gearName';
import { attributes as five, colors, slotNames, slots, special } from './gear.params';
import type { Values } from './params';
export { gearTitle, slotNames, slots };
export const qualities=colors;
export const sequence=(s:Campaign,item:Gear)=>{
  const i=s.gear.findIndex(e=>e.id===item.id);
  return i>=0?`第 ${i+1} 件`:item.soldGold!==undefined?`已自动售出 +${item.soldGold} 金`:'未在背包';
};
export const source=(s:Campaign,item:Gear)=>item.source ?? s.cities[item.city]?.name ?? item.city;
export const wearer = (s: Campaign, item: Gear) => Object.values(s.heroes).find(g => g.equipmentIds[item.slot] === item.id);
// 战场逐帧、战报逐行都要读名；冻结的本局名册只索引一次，开发草稿仍实时查重。
const duplicateNames = new WeakMap<Roster, Set<string>>();
function nameSuffix(roster:Roster, id:string) {
  let duplicates = duplicateNames.get(roster);
  if (!duplicates) {
    const seen = new Set<string>();
    duplicates = new Set<string>();
    let fixed = Object.isFrozen(roster);
    for (const d of Object.values(roster)) {
      if (seen.has(d.name)) duplicates.add(d.name);
      seen.add(d.name);
      fixed &&= Object.isFrozen(d);
    }
    if (fixed) duplicateNames.set(roster,duplicates);
  }
  return duplicates.has(roster[id].name) ? `〔${id}〕` : '';
}
export function templateName(roster:Roster, id:string) {
  return roster[id].name + nameSuffix(roster,id);
}
export function heroName(roster:Roster, id:string) {
  return instanceName(roster,id) + nameSuffix(roster,templateId(id));
}
export const attributes = ['bravery', 'intellect', 'toughness', 'agility'] as const;
export const labels=modNames;
export function affix({key,value}:Affix){
  if(special.includes(key)) return labels[key];
  const unit=five.some(k=>k===key)||key==='capacity'?'':key.endsWith('Pct')?'%':' 个百分点';
  return `${labels[key]} +${value}${unit}`;
}
export function gemText(gem:Gem,v:Values){
  return `${labels[gem.key]}宝石 ${gem.level} 级 · ${affix(gemBonus(gem.key,gem.level,v))}`;
}

// V2 槽名与共享素材名不同，不能直接拿 boots 查旧游戏的装备表。
const slotIcons: Record<EquipSlot,string> = {
  weapon:'equip_weapon', armor:'equip_armor', boots:'equip_accessory', mount:'equip_mount', shoes:'equip_boots',
};
export function GearIcon({ slot, size = 46, quality }: { slot: EquipSlot; size?: number; quality?: Gear['quality'] }) {
  const [failed,setFailed] = useState<EquipSlot>();
  const caption = quality ? `${qualities[quality-1]}品${slotNames[slot]}` : slotNames[slot];
  return <span className="arm-icon" style={{width:size,height:size}} role="img" aria-label={caption} data-quality={quality}>
    {failed === slot ? slotNames[slot] : <img src={`/assets/items/${slotIcons[slot]}.webp`} alt=""
      width={size} height={size} draggable={false} onError={()=>setFailed(slot)}/>}
  </span>;
}

// 全部 11 种宝石均有专属图标；critDamage 对应蛇形命名的 gem_crit_damage.webp。
const gemIcons: Record<string, string> = {
  bravery: 'gem_bravery',
  intellect: 'gem_intellect',
  toughness: 'gem_toughness',
  agility: 'gem_agility',
  leadership: 'gem_leadership',
  crit: 'gem_crit',
  dodge: 'gem_dodge',
  hit: 'gem_hit',
  drain: 'gem_drain',
  riposte: 'gem_riposte',
  critDamage: 'gem_crit_damage',
};
export function GemIcon({ stat, size = 20 }: { stat: string; size?: number }) {
  const [failed,setFailed] = useState<string>();
  const file = gemIcons[stat];
  if (!file || failed === stat) return <Stone className="arm-gem" data-stat={stat} strokeWidth={1.5} size={size} aria-hidden/>;
  return <img className="arm-gem" src={`/assets/items/${file}.webp`} alt="" width={size} height={size}
    draggable={false} onError={()=>setFailed(stat)}/>;
}

export function TicketIcon({ size = 20 }: { size?: number }) {
  const [failed, setFailed] = useState(false);
  if (failed) return <ShieldCheck className="arm-ticket" size={size} strokeWidth={1.5} aria-hidden/>;
  return <img className="arm-ticket" src="/assets/items/item_enhance_ticket.webp" alt="" width={size} height={size}
    draggable={false} onError={()=>setFailed(true)}/>;
}

export function SocketIcon({gem,size=32}:{gem:Gem|null;size?:number}) {
  return <span aria-hidden="true" className="arm-socket" data-filled={!!gem} style={{width:size,height:size}}>
    {gem && <GemIcon stat={gem.key} size={Math.round(size*.66)}/>}
  </span>;
}

/** 同名特效只标一份，不按件数叠加。 */
export function superseded(loadout:Gear[],item:Gear,effect:Affix){
  const first=loadout.find(e=>e.special.some(a=>a.key===effect.key));
  return first && first.id!==item.id;
}
// 参战者使用该战锁定值；空闲装备看新战。增援预览的 s.rules 已由派遣页切到目标战场。
function effectRules(s: Campaign, hero?: string) {
  if (!hero) return s.rules;
  const battle = Object.values(s.battles).find(b => b.units.some(u => u.generalId === hero && !u.retreated));
  return battle?.m3Rules ?? s.rules;
}

export function condition(v:Values,key:keyof GearMods){
  const n=(k:string)=>v[`combat.${k}`];
  switch(key){
    case 'pursuit':return `主动攻击击灭至少一队时，${n(key)}% 立即再行动，每轮至多 ${n('pursuitLimit')} 次，不递归`;
    case 'cleave':return `普攻或反击实损的 ${n(key)}% 溅射至原格周围 ${n('cleaveRadius')} 格其他存活敌队`;
    case 'blood':return `普攻或反击对直接目标吸血额外 +${n(key)} 个百分点；恶来只计攻击来源实损，拔矢反击不吸血`;
    case 'frenzy':return `低于入场兵力 ${n('frenzyThreshold')}% 时直接伤害 +${n(key)}%`;
    case 'breaker':return `出手前对方当前兵更多时直接伤害 +${n(key)}%`;
    case 'chain':return `主动伤害技能 ${n(key)}% 对原范围内仍存活的原目标追加首段实损的 ${n('chainDamage')}%，不再触发`;
    case 'insight':return `本队直接攻击额外命中 +${n(key)} 个百分点`;
    case 'thorns':return `自身实损反伤率 +${n(key)} 个百分点`;
    default:return '';
  }
}
export function inactiveEffect(s:Campaign,hero:string,key:keyof GearMods,matches=true,wall?:boolean){
  if(key==='chain') {
    const rules=effectRules(s,hero);
    if(!matches || !activeTargets(rules,innateSkill({...s,rules},hero))) return '无适用的主动伤害技能';
  }
  if(key==='pursuit' && matches && s.roster[templateId(hero)].skill.effect==='hold') return '破军不引发追击';
  if(wall && (key==='pursuit'||key==='chain'))return '坚壁无法主动攻击';
  return '';
}
export function effectList(s:Campaign,hero:string,worn:Gear[],item:Gear,matches=true,wall?:boolean){
  const v=effectRules(s,hero);
  return [`强化 +${item.h??0}`,affix(enhancedBase(item,v)),...item.normal.map(affix),
    ...item.special.map(e=>{
      const reason=inactiveEffect(s,hero,e.key,matches,wall);
      const note=[condition(v,e.key),superseded(worn,item,e)&&'未叠加',reason&&`${reason}，不生效`].filter(Boolean).join('；');
      return `${labels[e.key]}（${note}）`;
    }),...(item.sockets??[]).map(g=>g?gemText(g,v):'空孔')].join('、');
}
export function ItemInfo({s,item}:{s:Campaign;item:Gear}){
  const owner=wearer(s,item),worn=owner?equipped(s,owner.id):[],v=effectRules(s,owner?.id);
  return <article className="arm-info" data-quality={item.quality}>
    <div className="arm-identity">
      <GearIcon slot={item.slot} quality={item.quality} size={80}/>
      <div><small>{qualities[item.quality-1]}品 · {slotNames[item.slot]}　{sequence(s,item)}</small>
        <h3>{gearTitle(item)}</h3>
        <small>{source(s,item)} · {owner?`${heroName(s.roster,owner.id)}穿戴中`:'未穿戴'}</small>
      </div>
    </div>
    <div className="arm-lock" data-locked={!!item.locked}>{item.locked?'已锁定 · 不可出售':'未锁定'}</div>
    <div className="arm-attributes">
      <b>基础</b><span>{affix(item.base)}</span>
      <b>强化 +{item.h??0}</b><span>{affix(enhancedBase(item,v))}（强化后）</span>
      {!!item.normal.length && <><b>附加</b><span>{item.normal.map(affix).join('　')}</span></>}
      {item.special.map(e=>{
        const reason=owner&&inactiveEffect(s,owner.id,e.key);
        return <div className="arm-special" key={e.key}><b>特殊</b><span><strong>{labels[e.key]}</strong> · {condition(v,e.key)}
          {reason&&<em>{reason}，不生效</em>}{superseded(worn,item,e)&&<em>未叠加</em>}</span></div>;
      })}
      <b>宝石</b><span>{item.sockets?.length ? item.sockets.map((g,i)=>{
        const title=g?gemText(g,v):'空孔';
        return <span className="arm-hole" key={i}>
          <SocketIcon gem={g}/><span>第 {i+1} 孔：{title}</span>
        </span>;
      }) : '无孔'}</span>
    </div>
  </article>;
}
