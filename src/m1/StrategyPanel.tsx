import { useEffect, useState } from 'react';
import { ArtGlyph } from './ArtGlyph';
import type { PanelProps } from './panelsShared';
import type { Values } from './params';
import { canRefresh, exhausted, nextStrategy, openStrategy, pickStrategy, refreshStrategy, strategyLevels,
  strategyLocked, strategyProgress, strategyRules } from './strategy';
import { canHeal, capped, growing, innateSkill, params, refreshLeft } from './strategy.params';
import { heroName, templateName } from './armoryInfo';
import { templateId } from './heroIdentity';
import './strategy.css';

const emblems = { 突进: 'ui_strategy_advance', 坚守: 'ui_strategy_hold', 协同: 'ui_strategy_support', 征战: 'ui_strategy_campaign' } as const;
type Direction = keyof typeof emblems | '五维';
// 暂无通用五维徽记，按实际受益属性配图，始终保留方向文字。
const stats = { 勇冠三军: 'stat_bravery', 运筹帷幄: 'stat_intellect', 铁壁铜墙: 'stat_toughness',
  兵贵神速: 'stat_agility', 韩信点兵: 'stat_leadership' } as const;
const parameters = new Map(params.map(p => [p.key, p]));

// 仅展示时缩写小数。兵、金对应每次实际入账量，增量用两次入账量之差。
const compact = (n: number) => n > 0 && n < 0.005 ? Number(n.toPrecision(2)) : Number(n.toFixed(2));
const amount = (id: string, n: number) => id === '取资' || id === '破关' ? Math.floor(n) : n;

const cards: Record<string, [Direction, (n: number, v: Values) => string]> = {
  神行: ['突进', n => `每队在战场首次主动移动可多走 ${n} 格。`],
  势如破竹: ['突进', (n,v) => `本次行动每移动一格，首次直接攻击伤害 +${n}%，最高 +${compact(v['strategy.势如破竹.cap'])}%。范围技各目标均享受。`],
  乘胜追击: ['突进', n => `主动行动歼灭整队后，若存活且仍有敌人，立即追加行动。每队每战最多 ${n} 次，不另扣粮、不重置轮状态、不连锁。`],
  先声夺人: ['突进', n => `首次造成直接伤害的主动技能伤害 +${n}%，同次全部目标生效。`],
  破釜沉舟: ['突进', (n,v) => `当前兵力每比开场少完整 ${v['strategy.破釜沉舟.step']}%，主动攻击伤害 +${n}%，最高 +${compact(v['strategy.破釜沉舟.cap'])}%。`],
  斩将: ['突进', (n,v) => `敌队受击前兵力低于开场的 ${v['strategy.斩将.threshold']}% 时，对其直接攻击伤害 +${n}%。`],
  横扫: ['突进', n => `近战普攻另对目标原格旁首支存活敌队造成原目标实际损兵的 ${n}% 伤害。按战斗顺序取队，不连锁。`],
  破阵: ['突进', n => `移动后普攻使目标本轮下次直接攻击伤害 −${n}%，重复只刷新。`],
  以逸待劳: ['坚守', n => `本次行动未移动，普攻与主动技能直接伤害 +${n}%。`],
  固守: ['坚守', n => `本轮未移动，轮末获得开场兵力 ${n}% 的临时护盾。`],
  整军: ['坚守', n => `本轮损兵且仍存活，轮末恢复本轮实际损兵的 ${n}%，不超过入场兵力加技能实补新兵。`],
  披坚: ['坚守', n => `每队首次受到远程普攻时，所受伤害 −${n}%。`],
  背水一战: ['坚守', (n,v) => `首次受击后存活且兵力降至开场的 ${v['strategy.背水一战.threshold']}% 以下时，获得开场兵力 ${n}% 的临时护盾。`],
  借力: ['坚守', n => `反击或反弹实际伤害 +${n}%，不额外授予能力。步兵坚壁与实损反伤合并后只加成一次。`],
  避其锋芒: ['坚守', n => `同轮连续受到直接攻击，从第二次起所受伤害 −${n}%。`],
  护阵: ['坚守', n => `身旁一格有友队时，受到的敌方范围技能直接伤害 −${n}%。本版守军无范围技能，护阵无法触发。`],
  围攻: ['协同', n => `同轮另一友队已直接命中目标时，对该目标的直接攻击伤害 +${n}%。`],
  强弓: ['协同', n => `远程普攻射程 +${n} 格，不扩大主动技能范围。`],
  妙手回春: ['协同', n => `主动治疗超过已损兵力时，溢出量的 ${n}% 转为受治疗者的临时护盾。`],
  连射: ['协同', (n,v) => `远程普攻有 ${n}% 概率对仍存活且在射程内的原目标追加弱射，按普攻 ${v['strategy.连射.damage']}% 基础伤害计算，不连锁。`],
  夹击: ['协同', (n,v) => `敌队同时邻接至少 ${v['strategy.夹击.min']} 支己方部队时，对其近战普攻伤害 +${n}%。`],
  援护: ['协同', n => `每队每战首次主动治疗友队时，施术者按对其他友军实际治疗总量的 ${n}% 自疗。`],
  振奋: ['协同', n => `受到武将主动有效治疗后，本战下次普攻伤害 +${n}%。重复不累积。`],
  策应: ['协同', (n,v) => `主动技能同时直接命中至少 ${v['strategy.策应.min']} 队，各目标本轮后续首次受到另一友队普攻时伤害 +${n}%。标记不叠加。`],
  战利搜集: ['征战', (n,v) => `每城首破独立有 ${n}% 概率按本城表额外抽 ${v['strategy.战利搜集.count']} 件装备，含BOSS城。不影响击杀掉落。`],
  慧眼识珠: ['征战', (n,v) => `首破装备（含战利搜集额外件）每件独立有 ${n}% 概率提高 ${v['strategy.慧眼识珠.steps']} 档品质，红色封顶。按新档生成词条、特效和孔位。不影响击杀掉落。`],
  身经百战: ['征战', n => `个人本战合计战绩经验 +${n}% 后向下取整，单纯到场无经验。`],
  轻装: ['征战', (n,v) => `每队实际入场首轮粮耗 −${n}%，合计减耗上限 ${v['combat.savingCap']}%，原本零耗仍为零。`],
  休整: ['征战', n => `新伤退恢复时长 ×${n / 100}，不改已有倒计时，不返还战损。`],
  取资: ['征战', (n,v) => `每次首破 ${v['map.strongTier'] ?? 4} 级及以上普通城（BOSS城除外），全军共得额外 ${n} 金。`],
  破关: ['征战', n => `首破超过本周目此前最高已攻克威胁档的城，全军共得额外 ${n} 兵。未破城按 0 档，计入选取前记录，BOSS城最高。`],
  勇冠三军: ['五维', n => `全军勇武 +${n}%，与装备同类百分比相加。`],
  运筹帷幄: ['五维', n => `全军智谋 +${n}%，与装备同类百分比相加。`],
  铁壁铜墙: ['五维', n => `全军坚韧 +${n}%，与装备同类百分比相加。`],
  兵贵神速: ['五维', n => `全军敏捷 +${n}%，与装备同类百分比相加。`],
  韩信点兵: ['五维', n => `全军统帅 +${n}%，与装备同类百分比相加。影响新出征带兵上限，不改变基准兵力。`],
};

function healingNote(s: PanelProps['s']) {
  // 首人沿用模板编号；未招的模板仍按首档提示，已招的逐人读取技能档。
  const owned = new Set(Object.values(s.heroes).map(g => g.templateId ?? templateId(g.id)));
  const ids = [...Object.keys(s.heroes), ...Object.keys(s.roster).filter(id => !owned.has(id))];
  const heals = ids.filter(id => ['convert','green_sac'].includes(s.roster[templateId(id)].skill.effect))
    .map(id => {
      const skill = innateSkill(s,id);
      const label = s.heroes[id] ? heroName(s.roster,id) : templateName(s.roster,id);
      const stage = s.heroes[id] ? `第 ${skill.stage} 档` : '未招·首档';
      const { heal, healRate } = skill.values;
      const formula = skill.effect === 'convert' ? `缺失兵力的 ${heal}% 与统帅 × ${healRate}% 取低` : `缺失兵力的 ${heal}% + 智谋 × ${healRate}%`;
      return `${label} · ${skill.name}（${stage}）：${formula}。${canHeal(skill,skill.stats,true) ? '' : '当前无法溢出。'}`;
    });
  if (!heals.length) return '本局名册中没有主动治疗技能，无法触发。';
  return heals.join('');
}

type EffectProps = { id:string; s:PanelProps['s']; level:number; values:Values; upgraded:Values };

function Growth({id,level,values,upgraded}: EffectProps) {
  const key = `strategy.${id}`;
  const keys = capped.has(id) ? [key, `${key}.cap`] : [key];
  return <div className="ms-growth">
    <div className="ms-columns"><span>当前 {level} 级</span><span>下级 {level+1} 级</span><span>本次增量</span></div>
    {keys.map(k => {
      const { unit, label } = parameters.get(k)!;
      const before = amount(id,values[k]), after = amount(id,upgraded[k]);
      const format = (n:number) => `+${compact(n)}${unit}`;
      const metric = label.replace(`${id}·首级`,'');
      const caption = keys.length > 1 ? `${id}·${metric}` : id;
      return <div key={k} role="img" aria-label={`${caption}：当前 ${format(before)}，下级 ${format(after)}，本次增量 ${format(after-before)}`}>
        {keys.length > 1 && <small>{metric}</small>}
        <div className="ms-columns ms-numbers">
          <span title={String(before)}>{format(before)}</span>
          <strong title={String(after)}>{format(after)}</strong>
          <strong title={String(after-before)}>{format(after-before)}</strong>
        </div>
        <div className="ms-bar"><span style={{width:`${100 * before / after}%`}}/></div>
      </div>;
    })}
  </div>;
}

function Effect(props: EffectProps & { owned?: boolean }) {
  const { id, s, level, values } = props;
  const [direction, describe] = cards[id];
  const glyph = direction === '五维' ? stats[id as keyof typeof stats] : emblems[direction];
  const { key, label, unit } = parameters.get(`strategy.${id}`)!;
  const n = compact(amount(id, values[key]));
  const upgrade = level > 0 && growing.has(id);
  const title = <span className="ms-title" data-direction={direction}>
    <ArtGlyph name={glyph} size={props.owned ? 40 : 72}/>
    <span><small>{direction} · {!growing.has(id) ? '【唯一】' : level ? `${level} 级` : '首级'}</small><strong>{id}</strong></span>
  </span>;
  const benefit = <span className="ms-benefit">{label.replace(`${id}·`,'').replace('首级','')}
    <b>{growing.has(id) && '+'}{n}{unit}</b></span>;
  const condition = <p>{upgrade && !props.owned && '当前：'}{describe(n, values)}</p>;
  const shield = ['固守','妙手回春','背水一战'].includes(id);
  const guard = ['披坚','避其锋芒','护阵'].includes(id);
  const notes = <>
    {shield && <p>临时护盾合计上限为开场兵力 {values['strategy.shieldCap']}%。每笔临时护盾在生成后第 {values['strategy.shieldTurns']} 轮末失效。</p>}
    {guard && <p>直接减伤合计上限 {values['combat.guardCap']}%。</p>}
    {id === '妙手回春' && <p>{healingNote(s)}</p>}
  </>;
  if (props.owned) return <details>
    <summary>{title}{benefit}<ArtGlyph name="chevron" size={16} className="ms-more"/></summary>
    {condition}{upgrade && <Growth {...props}/>}{notes}
  </details>;
  return <>
    {title}
    {upgrade ? <Growth {...props}/> : benefit}
    {condition}
    {(shield || guard) && <details className="ms-notes"><summary>{guard ? '减伤上限' : id === '妙手回春' ? '护盾与治疗条件' : '护盾上限与时效'}</summary>{notes}</details>}
  </>;
}

export function Tech({ s, run }: PanelProps) {
  const { pending, options, chosen, round } = s.strategy;
  const limit = round?.limit ?? 1;
  const locked = strategyLocked(s), next = nextStrategy(s), empty = exhausted(s);
  const { cleared, current, required } = strategyProgress(s);
  const levels = strategyLevels(chosen);
  const values = strategyRules(chosen,s.rules), upgraded = strategyRules([...chosen,...levels.keys()],s.rules);
  const effect = (id:string, owned = false) => <Effect id={id} s={s} values={values} upgraded={upgraded} level={levels.get(id) ?? 0} owned={owned}/>;
  const [confirm, select] = useState('');
  useEffect(() => {
    if (!locked && !empty && pending && !s.strategy.options.length) run(openStrategy);
  }, [locked, empty, pending, s, run]);
  return <div className="m1-panel-body ms-body">
    <div className="ms-status">
      <h3>待选 <strong>{pending}</strong> 次</h3>
      <div className="ms-road">
        <div><span>累计首破 {cleared} 城</span>
          {!s.outcome && <b>{empty ? '军略池已空，停止发放' : next ? `首破进度 ${current}/${required} · 距下次还差 ${next} 城` : '待选次数已足以选完剩余军略'}</b>}
        </div>
        {!!next && <progress className="ms-progress" value={current} max={required} aria-label="累计首破进度"/>}
      </div>
      {locked && <b><ArtGlyph name="action_lock"/>{s.outcome ? '本局已结束' : s.cyclePending ? '周目待选' : '战斗中'} · 只读</b>}
    </div>
    <details className="ms-rules">
      <summary>选策规则{!locked && !!limit && options.length > 0 && <small>刷新后不再保底</small>}</summary>
      <p>累计首破不含家、BOSS城。首破获得的待选次数可以累积。每次选一项，唯一项选后移除，数值项再次选取可升级，增量递减。</p>
      {options.length > 0 && <p>{limit ? `每格可免费刷新 ${limit} 次。` : '本轮不可刷新。'}</p>}
    </details>
    {locked && !s.outcome && <p>战斗数值显示新战斗规则，进行中的战场及其增援沿用原规则。</p>}
    {options.length > 0 && <section aria-label="候选军略" key={chosen.length}>
      <div className="ms-offers">{options.map((id, i) => {
        const can = canRefresh(s, i), left = refreshLeft(s, i);
        const refreshText = !limit ? '不可刷新' : !left ? '已刷新' : !can ? '无新项' : limit === 1 ? '免费刷新' : `免费刷新 · 余 ${left}`;
        return <article key={id} data-strategy={id} className={confirm === id ? 'ms-selected' : ''}>
          <div className="ms-effect">{effect(id)}</div>
          {!locked && <div className="ms-buttons">{confirm === id ? <>
            <small>消耗 1 次待选{options.length > 1 && '，放弃其余候选'}</small>
            <button onClick={() => select('')}><ArtGlyph name="action_cancel"/>取消</button>
            <button className="primary" data-confirm-strategy={id} onClick={() => {
              if (run(d => pickStrategy(d, id))) select('');
            }}><ArtGlyph name="action_confirm"/>{levels.has(id) ? '确认升级' : '确认选取'}</button>
          </> : <>
            <button data-refresh={i} disabled={!can} onClick={() => {
              if (run(d => refreshStrategy(d, i))) select('');
            }}><ArtGlyph name="action_refresh" size={17}/>{refreshText}</button>
            <button data-pick={id} className="primary" onClick={() => select(id)}>{levels.has(id) ? '升级' : '选择'}</button>
          </>}</div>}
        </article>;
      })}</div>
    </section>}
    <div className="ms-history"><h3>已选军略 · {levels.size} 项 / {chosen.length} 次</h3><small>本局全军共享，含后招武将。按条件生效，不追溯。</small></div>
    {!chosen.length && <div className="ms-empty"><ArtGlyph name="nav_tech" size={64}/>尚未选取军略。</div>}
    <div className="ms-chosen">{Array.from(levels.keys(),id => <article key={id} data-strategy={id}>
      {effect(id, true)}
    </article>)}</div>
  </div>;
}
