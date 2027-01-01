import type { BattleGeneralSnapshot, BattleUnitState, SkillGrowth } from '../types/combat';
import { getUnitEffectiveRange, getUnitSkillRange } from '../engine/combat/skillResolver';
import { calculateSkillProcChance } from '../engine/combat/damageMath';
import { attributes, modNames } from './gear.params';
import type { Values } from './params';
import { describeEffect, field, isM78, levelNote, primary, progression, skillAt } from './roster';
import { growthAxis } from './skillGrowth';
import { troop } from './troops';

type Axis = typeof attributes[number];
type Skill = ReturnType<typeof skillAt>;
export const display = (n: number) => Number.isSafeInteger(n) ? n : Number(n.toPrecision(14));
const square = (n: number) => `${n}×${n}`;

export function GrowthProgress({id,v,stats,progress,disabled}: {
  id:string; v:Values; stats:Parameters<typeof skillAt>[3]; progress?:SkillGrowth; disabled?:boolean;
}) {
  const axis=growthAxis(id);
  if(!axis || !isM78(v) || !v[`skill.${id}.growthBase`]) return null;
  const {points,remainder}=progress ?? {points:0,remainder:0};
  const cost=BigInt(v[`skill.${id}.growthBase`])+BigInt(v[`skill.${id}.growthStep`])*BigInt(points);
  const left=cost-BigInt(remainder), label=modNames[axis];
  return <span className="hero-growth" data-axis={axis}>
    <b>永久{label} +{points} · 最终{label} {stats[axis]}</b>　实损进度 {remainder} / {String(cost)} · {left>0n
      ? `下一点还需 ${left} 兵实损` : '已达新门槛，下次有效实损时结算'}
    {disabled && ' · 兵种不符，保留点数，暂停累计'}
    <span className="hd-meter" aria-hidden="true"><i style={{width:`${Math.min(100,remainder / Number(cost) * 100)}%`}}/></span>
  </span>;
}

export function reach(t:ReturnType<typeof troop>, skill:Skill, bow:number, unit?:BattleUnitState) {
  if(unit) return {basic:getUnitEffectiveRange(unit),cast:getUnitSkillRange(unit)};
  const cast=t.gridRange+(skill.troop===t.category ? skill.values.rangeBonus??0 : 0);
  return {basic:cast+(t.gridRange>=2 ? bow : 0),cast};
}

export function skillNotes(skill: Skill, axis: Axis, v: Values) {
  const { effect, scaling, values:n } = skill;
  const notes: string[] = [];
  if (primary[effect] === axis && v['combat.procStat']) notes.push('发动率');
  if (axis === 'agility' && n.agilityRate) notes.push('骑兵主动普攻攻击值');
  if (axis === 'leadership' && n.leadershipRate) notes.push('步兵主动普攻攻击值');
  if (axis === 'leadership' && ['convert','balance'].includes(effect)) notes.push(effect === 'convert' ? '治疗上限和护盾' : '护盾');
  if (axis === 'toughness' && n.toughnessRate) notes.push(effect === 'wall' ? '反伤基数' : ['arrow_pull','evil_guard'].includes(effect) ? '反击攻击值' : '攻击值加成');
  if (axis === 'intellect') {
    if (['poison','blaze'].includes(effect)) notes.push('持续伤害');
    if (effect === 'green_sac') notes.push('治疗和护盾');
    if (['heaven_thunder','retaliation','inferno','legacy','chain_lightning','thunder_centers','alternate','discord'].includes(effect)) notes.push('攻击值');
  }
  if (['peerless','crescent','roar','hundred_paces','cavalry_charge','raid','alternate','discord','evil_guard','arrow_pull','hold','charge','long_shot'].includes(effect)
      && v[`combat.${skill.troop}.${axis}`] && axis !== 'toughness') {
    notes.push(skill.troop === 'archer' ? '攻击值（弓兵取高时）' : '攻击值');
  }
  for (const [key,scale] of Object.entries(scaling ?? {})) {
    if (scale.stat !== axis || ('perPoint' in scale && !scale.perPoint)) continue;
    notes.push(field(effect,key as Parameters<typeof field>[1])[0]);
  }
  return notes.length ? <span data-axis={axis}> {skill.name}：{notes.join('、')}。</span> : null;
}

function probability(skill:Skill, stats:BattleGeneralSnapshot, v:Values) {
  const axis=primary[skill.effect], base=skill.values.proc;
  if(axis===undefined) return <>被动发动率 <strong>{base}%</strong></>;
  const level=stats.skillLevel??1;
  const chance=calculateSkillProcChance(base/100,stats[axis],level,0,v);
  return <>主动发动率 <strong>{display(chance*100)}%</strong>（基础 {base}% + <span data-axis={axis}>
    {modNames[axis]} {stats[axis]} × {v['combat.procStat']} 个百分点</span> + 技能等级 {level} × {v['combat.procLevel']} 个百分点，限 {v['combat.procMin']}%～{v['combat.procMax']}%）</>;
}

type Props = { skill: Skill; stats: BattleGeneralSnapshot; v: Values; troopAttack?: number; unit?: BattleUnitState; disabled: string };
export function HeroSkill({ skill, stats, v, troopAttack, unit, disabled }: Props) {
  const { effect, values:n } = skill;
  const required = skill.troop === 'all' ? null : troop(`${skill.troop}_1`,v);
  const cast = required ? reach(required,skill,0,unit).cast : undefined;
  const rows = progression(skill,stats);
  const lost = unit && unit.initialCount > 0 ? Math.max(0,unit.initialCount-unit.count)*100/unit.initialCount : 0;
  return <div className="hero-skill">
    <b className="hd-skill-title">武将技 · {skill.name}</b>　等级第 {skill.stage} 档 · {required ? `仅限${required.name}` : '全兵种'}
    {!!n.roundLimit && <> · 每轮至多 {n.roundLimit} 次</>}
    {!!n.battleLimit && effect !== 'crossing' && <> · 每战至多 {n.battleLimit} 次</>}
    {n.growthBase!==undefined && <div><GrowthProgress id={stats.templateId} v={v} stats={stats} progress={stats.skillGrowth} disabled={!!disabled}/>
      <small>本人造成的敌军实损跨战累计，含反击、反伤和派生，不计护盾与过杀。首点需 {n.growthBase} 兵，此后每点多 {n.growthStep} 兵；永久点先加再乘百分比，下一伤害段生效。解雇不返还或转移。</small></div>}
    {disabled ? <div className="mp-bad">{disabled}</div> : <>
      <div className="hd-effect">{describeEffect(skill,stats,troopAttack,cast)}</div>
      {effect === 'arrow_pull' && unit && <div>按当前兵力：{square(Math.min(n.maxSide,n.side+2*Math.floor(lost/n.threshold)))}</div>}
      {n.proc!==undefined && <div>{probability(skill,stats,v)}</div>}
      {skill.stages?.[skill.stage-1] && <div>{levelNote(stats.m4Hero!,skill,stats,stats.level,v)}</div>}
      {rows.length ? rows.map(({axis,key,text}) => <div key={key} data-axis={axis}>{text}</div>) : <div>固定技能，无属性突破。</div>}
    </>}
  </div>;
}
