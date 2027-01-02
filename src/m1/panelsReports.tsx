import { useState } from 'react';
import { ArtGlyph } from './ArtGlyph';
import { modNames } from './gear';
import { troop } from './troops';
import { GearIcon, GemIcon, TicketIcon, ItemInfo, gearTitle, heroName, qualities, sequence, wearer } from './armoryInfo';
import type { Roster } from './roster';
import { instanceName, templateId } from './heroIdentity';
import { TROOP_CATEGORY_META } from '../ui/assets/AssetRegistry';
import type { Line, Wallet } from './types';
import { MiniFace, recordedSkill, skillLedger, type PanelProps } from './panelsShared';

const signed = (n: number) => `${n > 0 ? '+' : ''}${n}`;
const amounts = (w: Wallet) => `黄金 ${signed(w.gold)}　预备兵 ${signed(w.troops)}　粮草 ${signed(w.grain)}`;
const results = { win: '攻克', loss: '失利', retreat: '撤退', timeout: '超时撤退' };

function Attrition({own=false,loss,total}:{own?:boolean;loss:number;total:number}) {
  return <div className="mv-attrition">
    <ArtGlyph name={own?'hud_flag_ally':'hud_flag_defender'} size={42}/>
    <span>{own?'投入':'守军'} {total} 兵</span>
    <strong className={own?'mp-bad':'mp-good'}>{own?'损兵':'歼敌'} {loss}</strong>
    <div role="img" aria-label={`${own?'我军损兵':'歼敌'} ${loss} / ${total}`} className={`mv-line ${own?'mp-bad':'mp-good'}`}>
      <i style={{width:`${total?Math.min(100,100*loss/total):0}%`}}/>
    </div>
  </div>;
}

// 历史战报只用本局定义解释条件，数值、目标及实际收益一律展示结算实录。
function Effects({roster,line}: {roster:Roster; line:Line}) {
  const d = roster[templateId(line.hero)], {skill} = d, {name,caption} = recordedSkill(d,line);
  const ledger=skillLedger(d.id,line);
  const matches = skill.troop === 'all' || skill.troop === troop(line.troop).category;
  const limit = skill.troop === 'all' ? '全兵种' : TROOP_CATEGORY_META[skill.troop].label;
  return <div data-effects={line.hero}>
    <b>{instanceName(roster,line.hero)}〔{line.hero}〕</b>　<strong data-skill={skill.id}>武将技 · {name}{line.skillStage!==undefined && ` · ${line.skillStage}档`}</strong>
    <small>　{limit} · {caption}</small>
    {!matches && <span className="mp-bad">　兵种不符，武将技未触发</span>}
    {ledger && <div>{ledger}</div>}
    {!ledger && !line.effects?.length && <div>本战无生效记录</div>}
    {line.effects?.map((effect, j) => <div key={j} data-effect={j}>{effect}</div>)}
  </div>;
}

export function Reports({ s, target, open }: PanelProps) {
  const [quality,filter]=useState(0);
  const [page,changePage]=useState(0);
  const [id, select] = useState(target);
  const [inspected, inspect] = useState('');
  const [expanded, expand] = useState(false);
  const r = s.reports.find(item => item.id === id) ?? s.reports[0];
  if (!r) return <p className="m1-panel-body">尚无战报。会战结束后，可在此查看战损、收支与掉落。</p>;
  const { summary, lines } = r;
  const columns = ['伤害','反伤','吸血','超额衰减','成长实损','永久点','新兵','连击段数','追击次数'];
  const title = `${s.cities[r.city].name} · ${results[r.result]}`;
  const sum = (key: keyof Omit<Line, 'hero' | 'troop' | 'effects'>) => lines.reduce((v, l) => v + (l[key]??0), 0);
  const inventory = new Set(s.gear.map(item=>item.id));
  const filtered = r.drops.filter(item=>!quality || item.quality===quality);
  const visible = filtered.slice(page*32,page*32+32);
  const chosen = visible.find(item=>item.id===inspected)??visible[0];
  const remaining = r.remainingTeams??Math.max(0,(summary.defenderTeams??0)-(r.destroyed??0));
  const kills=sum('kills');
  const losses=sum('lost'), grain=sum('grain');
  return <div className="m1-panel-body mv-report" data-report={r.id}>
    <div className="mv-outcome" data-result={r.result}>
      <ArtGlyph name={r.result==='win'?'outcome_victory':r.result==='retreat'?'hud_flag_ally':'outcome_defeat'} size={74}/>
      <div><h3>{title}</h3><small>第 {+(r.startedDay??r.day).toFixed(4)} → {+r.day.toFixed(4)} 日 · {r.rounds} 轮</small></div>
        <select aria-label="历次战报" value={r.id} onChange={e => { select(e.target.value); inspect(''); filter(0); changePage(0); }}>
          {s.reports.map((item, i) => <option key={item.id} value={item.id}>第 {s.reports.length - i} 战 · {s.cities[item.city].name} · {results[item.result]}</option>)}
        </select>
    </div>
    <div key={r.id} className="mv-report-content">
      <div className="mv-compare">
        <div><Attrition own loss={losses} total={sum('sent')}/>
          <small>增援 {r.reinforcements??0} 队　断粮 {summary.starvedCount??0} 队次　粮耗 {grain}</small></div>
        <div><Attrition loss={summary.defenderLost??0} total={summary.defenderInitial??0}/>
          <small>击灭 {r.destroyed??0} 队　剩余守军 {remaining} 队 · {Math.max(0,(summary.defenderInitial??0)-(summary.defenderLost??0))} 兵</small></div>
      </div>
      <div className="mp-row mp-apart mv-records"><h3>诸将战绩</h3>
        <button aria-pressed={expanded} onClick={()=>expand(!expanded)}>{expanded?'收起详细指标':'伤害与成长明细'}</button>
      </div>
      <div className="mp-ledger" data-expanded={expanded}><table className="mp-table">
        <thead><tr>{['武将', '兵种', '投入', '损兵', '出手', '实损', '有效恢复', '经验', '等级', '粮耗', ...columns].map(col => <th key={col}>{col}</th>)}</tr></thead>
        <tbody>{lines.map((l, i) => <tr key={`${l.hero}:${i}`}>
          <th scope="row">
            <MiniFace hero={s.roster[templateId(l.hero)]} name={instanceName(s.roster,l.hero)}/>
            {heroName(s.roster,l.hero)}
          </th><td>{troop(l.troop).name}</td>
          <td>{l.sent}</td><td className="mp-bad">{l.lost}</td><td>{l.actions??0}</td>
          <td className="mv-kills"><span className="mv-line mp-good" title="占全军实际扣兵的比例"><i style={{width:`${kills?100*l.kills/kills:0}%`}}/></span>{l.kills}</td>
          <td>{l.healed??0}</td><td>+{l.xp}</td>
          <td>{l.before}{l.after > l.before && <strong className="mp-good"> → {l.after}</strong>}</td>
          <td>{l.grain}</td><td>{Math.round(l.damage)}</td><td>{Math.round(l.reflected)}</td><td>{l.drained??0}</td><td>{l.decay??0}</td>
          <td>{l.growthLoss??0}</td><td>{signed(l.growthPoints??0)}</td><td>{l.recruits??0}</td><td>{l.segments??0}</td><td>{l.pursuits??0}</td>
        </tr>)}</tbody>
      </table></div>
      <details className="mv-sources"><summary>武将技、装备与军略生效</summary>
        <div className="mp-effects">{lines.map((line,i) => <Effects key={`${line.hero}:${i}`} line={line} roster={s.roster}/>)}</div>
      </details>
      <dl className="mp-accounts">
        <dt>战斗收支</dt><dd><ArtGlyph name="resource_troops"/>损兵 {losses}　<ArtGlyph name="resource_grain"/>粮耗 {grain}　技能新兵 +{sum('recruits')}
          <small>　战内实补，不计投入、治疗或额外预备兵奖励。</small>
          <small>　实损计本人造成的实际扣兵；有效恢复只计友队治疗，超额衰减不计损兵。</small></dd>
        <dt>击杀与补给</dt><dd className="mp-good"><ArtGlyph name="resource_gold"/>击杀黄金 +{r.killGold??0}　<ArtGlyph name="resource_troops"/>预备兵补给 +{r.supply??0}　<ArtGlyph name="resource_shared_xp"/>共享经验 +{r.sharedXP??0}</dd>
        <dt>自动售出</dt><dd>{r.drops.filter(g=>g.soldGold!==undefined).length} 件 · 黄金 +{r.autoGold??0}</dd>
        <dt>宝石与券</dt><dd><span className="mv-stone"><TicketIcon size={20}/>强化保护券 +{r.tickets??0}</span>{r.gems?.map(g=><span className="mv-stone" key={`${g.key}:${g.level}`}><GemIcon stat={g.key}/>{modNames[g.key]}宝石 {g.level} 级 ×{g.count}</span>)}</dd>
        <dt>破城奖励</dt><dd className="mp-good">{r.reward ? amounts(r.reward) : '无'}{r.reward && r.firstGold!==undefined && <small>　含首破基础黄金 +{r.firstGold}</small>}
          {r.strategyGranted && <strong data-strategy-granted>　军略待选 +{r.strategyGrantCount ?? 1}</strong>}</dd>
        {!!r.strategyLog?.length && <><dt>征战军略</dt><dd data-strategy-log={r.id}>
          {r.strategyLog.map((entry, i) => <div key={i}>{entry}</div>)}
        </dd></>}
        <dt>主动兑换</dt><dd>{r.exchanges.length ? <><small>会战期间的全局流水，非战利品</small>{r.exchanges.map((w, i) => <div key={i}>{amounts(w)}</div>)}</> : '无'}</dd>
        <dt>装备掉落</dt><dd>
          <div className="mp-row mv-filters">
            <label>品质筛选 <select aria-label="品质筛选" value={quality} onChange={e=>{filter(+e.target.value);changePage(0);inspect('');}}>
              <option value={0}>全部品质</option>{qualities.map((q,i)=><option key={q} value={i+1}>{q}品</option>)}
            </select></label><small>{filtered.length} / {r.drops.length} 件 · 结算原件</small>
            {filtered.length>32 && <><button disabled={!page} onClick={()=>changePage(page-1)}>上一页</button>
              {page+1}/{Math.ceil(filtered.length/32)}<button disabled={(page+1)*32>=filtered.length} onClick={()=>changePage(page+1)}>下一页</button></>}
          </div>
          {chosen ? <div className="arm-spoils">
          <div>{visible.map(item => {
            const owned = inventory.has(item.id) && item.soldGold===undefined;
            const owner = owned && wearer(s, item);
            return <div key={item.id} data-quality={item.quality}>
              <button data-inspect={item.id} aria-pressed={chosen.id === item.id} onClick={() => inspect(item.id)}>
                <GearIcon slot={item.slot} quality={item.quality} size={36}/><span><strong>{gearTitle(item)} · {qualities[item.quality - 1]}品</strong>
                  <small>{sequence(s, item)} {owned && (owner ? `· ${heroName(s.roster,owner.id)}穿戴中` : '· 未穿戴')}</small></span>
              </button>
              {owned && <button data-gear={item.id} aria-label={`${gearTitle(item)} · ${sequence(s, item)} · 背包定位`}
                onClick={() => { inspect(item.id); open('gear', item.id); }}>背包定位</button>}
            </div>;
          })}</div>
          <ItemInfo s={s} item={chosen}/>
        </div> : '无'}</dd>
      </dl>
    </div>
    {!s.outcome && <div className="mp-row mv-next"><button onClick={() => open('heroes')}><ArtGlyph name="nav_heroes"/>查看武将</button><button data-open-strategy className={s.strategy.pending?'primary':''} onClick={() => open('tech')}><ArtGlyph name="nav_tech"/>军略 · 待选 {s.strategy.pending} 次</button><button onClick={() => open('exchange')}><ArtGlyph name="nav_exchange"/>调配军需</button></div>}
  </div>;
}
