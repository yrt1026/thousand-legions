import { describeSkill, skillAt, templates, type HeroDef } from './roster';
import { GrowthProgress, reach } from './HeroSkill';
import { troop } from './troops';
import type { ClockSpeed } from '../types/state';
import { AssetImage } from '../ui/assets/AssetImage';
import { TROOP_CATEGORY_META } from '../ui/assets/AssetRegistry';
import { cost } from './combat';
import { activeTargets, canHeal, innateCounter, params } from './strategy.params';
import { equipped } from './gear';
import { flags, finalFive, gearBlock } from './economy';
import { strategyLevels, strategyRules } from './strategy';
import { effectList, gearTitle } from './armoryInfo';
import type { Campaign, CampaignHero, Order } from './types';
import type { MusterRow } from './dispatchDraft';
import type { SkillContributions } from '../types/combat';
import { growthAxis } from './skillGrowth';
import { modNames } from './gear.params';

// 结算实录没有整套参数；只按该战版本解释名称、触发条件，不拿当前方案回算旧战。
export function recordedSkill(d:HeroDef, _line?:SkillContributions) {
  const {skill}=d;
  if (skill.effect === 'fire') return {name:skill.name,caption:'不支持的技能效果'};
  const t=templates[skill.effect];
  return {name:skill.name,caption:`${t.timing} · ${t.condition} → ${t.target}`};
}

export function skillLedger(id:string, line:SkillContributions) {
  if (line.growthPoints === undefined) return '';
  const axis=growthAxis(id);
  return [axis && `成长实损 ${line.growthLoss??0} · 永久${modNames[axis]} +${line.growthPoints}`,
    id==='G09' && `新兵 +${line.recruits??0}`,
    (id==='G06' || !!line.segments) && `连击 ${line.segments??0} 段`,
    (id==='G06' || !!line.pursuits) && `追击 ${line.pursuits??0} 次`].filter(Boolean).join('　');
}

export interface PanelProps {
  s: Campaign;
  panel: string;
  target: string;
  open: (panel: string, target?: string) => void;
  close: () => void;
  run: (fn: (draft: Campaign) => void) => boolean;
  speed: (n: ClockSpeed) => void;
  rate: ClockSpeed;
}

export function Portrait({ hero, large }: { hero: HeroDef; large?: boolean }) {
  return <AssetImage assetKey={hero.portrait} thumbnail={!large} className={large ? 'm1-panel-portrait' : 'm1-panel-face'}
    style={large ? {objectFit:'contain'} : undefined} fallback={<em>{hero.name}</em>}/>;
}

export function MiniFace({hero, name}: {hero:HeroDef; name:string}) {
  return <span className="sh-mini" title={`${name} · ${hero.id}`}>
    <AssetImage thumbnail assetKey={hero.portrait} fallback={hero.name}/>
  </span>;
}
export function status(s: Campaign, g: CampaignHero) {
  if (g.status === 'injured') return `伤退 · 余 ${Math.ceil(g.injuryDaysRemaining * 10) / 10} 日`;
  if (g.status === 'battling') {
    const waiting = Object.values(s.battles).some(b => b.units.some(u => u.generalId === g.id && !u.retreated && u.waitingToEnter));
    return waiting ? '待入场' : '会战中';
  }
  return `${s.cities[g.currentCityId].name} · 待命`;
}
export const mayChange = (s: Campaign, g: CampaignHero) => !gearBlock(s, g);

const strategyParams = new Map(params.map(p => [p.key, p]));

// 同一战场的军略等级、数值与说明一致；各队只补充生效条件和轻装粮耗。
export function strategyLines(s: Campaign, values?: Campaign['rules']) {
  const { chosen } = s.strategy;
  if (!chosen.length) return [];
  const v = values ?? strategyRules(chosen,s.rules);
  return Array.from(strategyLevels(chosen), ([id,level]) => {
    const p = strategyParams.get(`strategy.${id}`);
    if (!p) return null;
    return {id, text:`${id} · ${level}级 ${p.label.replace(id+'·','').replace('首级','')} ${+v[p.key].toFixed(3)}${p.unit}`};
  });
}

type ContributionProps = { s: Campaign; order: Order; row?: MusterRow; lines?: ReturnType<typeof strategyLines> };

function StrategyPreview({ s, order, matches, row, skill, stats, lines = strategyLines(s) }: ContributionProps & {
  matches: boolean; skill: ReturnType<typeof skillAt>; stats: ReturnType<typeof finalFive>;
}) {
  if (!lines.length) return null;
  const { count, hero, troop: kind } = order;
  function lightCost() {
    const bonus = row?.bonus ?? flags(s,hero,false).mods;
    const normal = cost(count,kind,bonus,false,s.rules);
    const first = cost(count,kind,bonus,false,s.rules,s.strategy.chosen);
    return `（粮耗 ${normal} → ${first}${normal === first ? '，未额外节粮' : ''}）`;
  }
  const ranged = troop(kind, s.rules).gridRange > 1;
  function inactive(id: string) {
    if (id === '借力') {
      if (matches && innateCounter(skill)) return '';
      const m = row?.bonus ?? flags(s,hero,false).mods;
      return m.riposte || m.reflect || (m.thorns && s.rules['combat.thorns']) || s.rules['combat.attacker.riposte'] || s.rules['combat.attacker.reflect'] ? '' : '无反击或反伤';
    }
    if (id === '强弓' || id === '连射') return ranged ? '' : '非远程';
    if (id === '横扫' || id === '夹击') return ranged ? '非近战' : '';
    if (id === '先声夺人' && (!matches || !activeTargets(s.rules,skill))) return '无主动直伤';
    if (id === '乘胜追击' && matches && skill.effect === 'hold') return '破军不引发追击';
    if (id === '援护' || id === '妙手回春') {
      if (!matches || !canHeal(skill,stats)) return '无主动治疗';
      if (id === '妙手回春' && !canHeal(skill,stats,true)) return '治疗无法溢出';
    }
    return '';
  }
  return <span className="mp-gear-line" data-ready-strategy={hero}>
    <b>全军军略 · 按条件生效</b>　{lines.map(line => {
      if (!line) return null;
      const {id,text} = line;
      const reason = inactive(id);
      return <span key={id} data-ready-effect={id}>{text}
        {id === '轻装' && lightCost()}
        {reason && <span className="mp-bad">（{reason}，本队不生效）</span>}　</span>;
    })}
  </span>;
}

export function skillRangeText(skill: ReturnType<typeof skillAt>, range: number) {
  if (skill.effect === 'peerless' || skill.effect === 'retaliation') return '全场索敌';
  return skill.timing === '主动' ? `技能射程 ${range} 格` : '';
}

export function Contributions({ s, order, row, lines }: ContributionProps) {
  const { hero } = order;
  const g = s.heroes[hero], d = s.roster[g.templateId], stats=row?.stats ?? finalFive(s,g);
  const skill = skillAt(d,g.level,s.rules,stats), t=troop(order.troop,s.rules);
  const range=reach(t,skill,s.strategy.chosen.includes('强弓') ? s.rules['strategy.强弓'] : 0);
  const limit = skill.troop;
  const matches = limit === 'all' || limit === t.category;
  const cast = matches && skillRangeText(skill,range.cast);
  const worn = row?.worn ?? equipped(s, hero);
  const base = describeSkill(d,s.rules,g.level,stats);
  const details = matches ? base : `兵种不符，需${TROOP_CATEGORY_META[limit].label} · 本将技能不生效，仍可正常行动`;
  return <span className="m1-panel-contrib" title={base}>
    <span className="mp-gear-line">普攻射程 {range.basic} 格{cast && ` · ${cast}`}</span>
    <b>武将技 · {skill.name}</b> · {details}
    <GrowthProgress id={d.id} v={s.rules} stats={stats} progress={g.skillGrowth} disabled={!matches}/>
    <StrategyPreview s={s} order={order} matches={matches} row={row} skill={skill} stats={stats} lines={lines}/>
    {worn.map(item => <span className="mp-gear-line" key={item.id}><b>{gearTitle(item)}</b> · {effectList(s, hero, worn, item, matches)}</span>)}
  </span>;
}
