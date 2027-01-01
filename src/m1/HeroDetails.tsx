import type { BattleGeneralSnapshot, BattleUnitState } from '../types/combat';
import type { TroopTypeId } from '../types/config';
import { bareCapacity } from './economy';
import { attributes, modNames } from './gear.params';
import type { Values } from './params';
import { coreAxes, five, skillAt } from './roster';
import { display, HeroSkill, reach, skillNotes } from './HeroSkill';
import { growthAxis } from './skillGrowth';
import { basicStat, defenseStat, troop, troopIds } from './troops';
import './heroDetails.css';

type Axis = typeof attributes[number];

function actions(agility: number, v: Values) {
  let count = 1, gate = v['combat.agilityFirst'];
  // 与 turnOrder 一样逐次乘倍率；只对最后提示的整数门槛向上取整。
  while (gate <= agility) {
    count++;
    gate *= v['combat.agilityFactor'];
  }
  return `骑兵普攻；敏捷越高越先行动。常规每轮 ${count} 次行动，下一门槛 ${Math.ceil(gate)}。增援入场首轮无高敏额外行动，行动不一定攻击。`;
}

function troopLine(id: TroopTypeId, stats: BattleGeneralSnapshot, v: Values, skill: ReturnType<typeof skillAt>, strongBow:number, unit?: BattleUnitState) {
  const t = troop(id, v), kind = t.category;
  // 攻防读取函数只使用这三项，不创建战场或部署预览队伍。
  const source: Pick<BattleUnitState, 'side'|'category'|'stats'> = { side:'attacker', category:kind, stats };
  const atk = unit?.baseAtk ?? t.atk, def = unit?.baseDef ?? t.def;
  const attack = atk + basicStat(source as BattleUnitState, v);
  const seize = kind === 'cavalry' && skill.effect === 'seize';
  const leader = kind === 'infantry' && skill.values.leadershipRate!==undefined;
  const tiger = kind === 'infantry' && skill.effect === 'last_stand';
  const range=reach(t,skill,strongBow,unit);
  const defense = def + defenseStat(source as BattleUnitState, v);
  const rate = (axis: Axis) => v[`combat.${kind}.${axis}`];
  const term = (axis: Axis) => <span data-axis={axis}>{modNames[axis]} {stats[axis]} × {rate(axis)}%</span>;
  const bow = kind === 'archer' ? stats.bravery * rate('bravery') - stats.intellect * rate('intellect') : 0;
  const line = <div className="hero-troop" key={id}>
    <b>{t.name}</b> <div>普攻攻击值 <strong>{display(attack + (seize || leader ? skill.values.attackBonus : tiger ? stats.toughness*skill.values.toughnessRate/100 : 0))}</strong>（基础 {atk} + {term('bravery')}
      {kind === 'cavalry' && <> + {term('agility')}</>}
      {seize && <> + <span data-axis="agility">{skill.name}·敏捷 {stats.agility} × {skill.values.agilityRate}%</span></>}
      {tiger && <> + <span data-axis="toughness">{skill.name}·坚韧 {stats.toughness} × {skill.values.toughnessRate}%</span></>}
      {leader && <> + <span data-axis="leadership">{skill.name}·统帅 {stats.leadership} × {skill.values.leadershipRate}%</span></>}
      {kind === 'archer' && <> 与 {term('intellect')} 取高，{bow === 0 ? '持平' : <>当前取<span data-axis={bow > 0 ? 'bravery' : 'intellect'}>{bow > 0 ? '勇武' : '智谋'}</span></>}</>}）
      <div>通常防御 <strong>{display(defense)}</strong>（基础 {def} + {term('toughness')}）</div>
      {skill.values.rangeBonus!==undefined && kind===skill.troop && <div>普攻射程 {range.basic} 格 · 技能射程 {range.cast} 格{range.basic>range.cast && `（强弓仅普攻 +${range.basic-range.cast} 格）`}</div>}
    </div>
  </div>;
  return { kind, attack, line };
}

function leadership(stats: BattleGeneralSnapshot, raw: number, v: Values) {
  const base = v['growth.baseCap'], rate = v['growth.perLeadership'], min = v['growth.minCap'];
  const baseline = stats.baseline!, capacity = stats.capacity!;
  const afterFloor = bareCapacity(stats.leadership, v, 0), extra = capacity - afterFloor;
  const formula = (label: string, n: number) => <>基础 {base} + <span data-axis="leadership">{label}统帅 {n} × {rate} 兵/点</span>，保底 {min}{base + rate*n < min && ' 生效'}</>;
  return <>
    <div>基准兵力 <strong>{baseline}</strong>（{formula('裸',raw)}）</div>
    <div>出征上限 <strong>{capacity}</strong>（{formula('最终',stats.leadership)}，再加 {extra} 兵）</div>
    较基准实际 +{capacity-baseline} 兵：<span data-axis="leadership">统帅提升 +{afterFloor-baseline} 兵</span>，固定加成 +{extra} 兵。
  </>;
}

type Props = { page?: 'skill'|'field'|'gear'|'growth'; stats: BattleGeneralSnapshot; v: Values; power?: number; unit?: BattleUnitState; wall?: boolean; strongBow?:number };
export function HeroDetails({ page, stats, v, unit, strongBow=0 }: Props) {
  const d = stats.m4Hero!, raw = five(d, stats.level, v);
  const permanent = growthAxis(d.id);
  const gain = (axis: Axis) => stats[axis] - raw[axis] - (axis===permanent ? stats.skillGrowth?.points??0 : 0);
  const skill = skillAt(d,stats.level,v,stats);
  const disabled = unit && skill.troop !== 'all' && skill.troop !== unit.category ? '兵种不符，本战不发动' : '';
  const rows = unit ? [troopLine(unit.troopTypeId,stats,v,skill,strongBow,unit)] : troopIds.map(id => troopLine(id,stats,v,skill,strongBow));
  const troopAttack = rows.find(row => row.kind === skill.troop)?.attack;
  const uses = {
    bravery:'步兵、骑兵普攻；弓兵与智谋按比例取高。',
    intellect:'弓兵普攻与勇武按比例取高，不相加。',
    toughness:'决定三兵种的通常防御。',
    agility:actions(stats.agility, v),
    leadership:leadership(stats, raw.leadership, v),
  };
  return <section className="hero-details">
    <div><b>配装核心属性</b> · {coreAxes(d).map((axis,i) => <span key={axis} data-axis={axis}>{i > 0 && '＋'}{modNames[axis]}</span>)}</div>
    <div hidden={page === 'skill'}>
      <small>五维已含加成，括号内为装备与军略的增量。</small>
      <dl>{attributes.map(k => <div key={k}>
        <dt data-axis={k}>{modNames[k]} {stats[k]}{gain(k) > 0 && <>（+{gain(k)}）</>}</dt>
        <dd>{uses[k]}{!disabled && skillNotes(skill,k,v)}</dd>
      </div>)}</dl>
      <div className="hero-field">
        <b>按所带兵种生效</b> · 攻击值不等于最终损兵，不计临时状态
        {rows.map(row => row.line)}
      </div>
    </div>
    <div hidden={page === 'field'}><HeroSkill {...{skill,stats,v,troopAttack,unit,disabled}}/></div>
  </section>;
}
