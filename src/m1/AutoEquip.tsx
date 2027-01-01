import { useMemo, useRef, useState } from 'react';
import { templateId } from './heroIdentity';
import { ArtGlyph } from './ArtGlyph';
import { affix, GearIcon, SocketIcon, gemText, gearTitle, heroName, labels, qualities, slotNames } from './armoryInfo';
import { confirmAutoEquip, type AutoEquipPlan } from './autoEquip';
import { enhancedBase } from './gear';
import { attributes, slots } from './gear.params';
import { display } from './HeroSkill';
import { Portrait, type PanelProps } from './panelsShared';
import type { Campaign, Gear } from './types';
import './autoEquip.css';

type Row = AutoEquipPlan['changes'][number];
type Props = Pick<PanelProps,'s'|'run'> & {plan:AutoEquipPlan; finish:(notice:string) => void};

function sockets(item:Gear) {
  return item.sockets?.length ? item.sockets.map((g,i)=><span className="ae-hole" key={i}>
    <SocketIcon gem={g} size={24}/>{i+1} 孔：{g?`${labels[g.key]}宝石 ${g.level} 级`:'空孔'}
  </span>) : '无孔';
}

function Piece({s,item,index,after}:{s:Campaign;item:Gear;index?:number;after?:Gear}) {
  function bonuses(e:Gear) {
    return [affix(enhancedBase(e,s.rules)),...(e.sockets ?? []).flatMap(g => g ? [gemText(g,s.rules)] : [])].join('、');
  }
  return <div className="ae-piece">
    <GearIcon slot={item.slot} quality={item.quality} size={56}/>
    <div>
      <details data-quality={item.quality} data-auto-item={item.id}>
        <summary><strong>{gearTitle(item)} · {qualities[item.quality-1]}品</strong> · 第 {index} 件
          <small><ArtGlyph name={item.locked?'action_lock':'action_unlock'} size={16}/> {item.locked ? '装备已锁售' : '装备未锁售'}</small></summary>
        <small>{item.id}</small>
        <small>天生基础：{affix(item.base)}</small>
        {!!item.normal.length && <small>普通词条：{item.normal.map(affix).join('、')}</small>}
        {!!item.special.length && <small>特效：{item.special.map(affix).join('、')}</small>}
        <small>强化与宝石{after && '（本步前）'}：{bonuses(item)}</small>
        {after && <small>强化与宝石（本步后）：{bonuses(after)}</small>}
      </details>
      <div>强化 +{item.h ?? 0}{after && ` → +${after.h ?? 0}`}</div>
      <small>{after && '本步前 · '}{sockets(item)}</small>
      {after && <small>本步后 · {sockets(after)}</small>}
    </div>
  </div>;
}

type Slot = Row['slots'][number];
function SlotChange({s,entry,source}:{s:Campaign;entry:Slot;source?:string}) {
  const {slot,original,proposed,from,to,locked,incoming,outgoing,finalOwner} = entry;
  const changed = proposed && proposed.id !== original?.id;
  return <div className="ae-slot" data-auto-slot={slot}>
    <b>{slotNames[slot]}{changed && <small className="mp-good">{original ? '替换' : '补空'}</small>}</b>
    <div>
      {original ? <Piece s={s} item={original} index={from} after={outgoing}/> : <span className="ae-empty"><ArtGlyph name="gear_empty" size={44}/>空位</span>}
      {changed && original && <b>旧件最终去向：{finalOwner ? heroName(s.roster,finalOwner) : '背包'}</b>}
    </div>
    {changed ? <div>
      <Piece s={s} item={incoming ?? proposed} index={to} after={original ? proposed : undefined}/>
      {source ? <b>来自{heroName(s.roster,source)}的换下件</b> : <small>来自背包</small>}
      {!original && <small>补空 · 培养原样保留</small>}
    </div> : <div>{locked ? <b><ArtGlyph name="action_lock"/>部位锁定 · 跳过</b> : original ? '保留原件' : '仍为空位'}
      {entry.reason && !locked && <small>{entry.reason}</small>}
    </div>}
  </div>;
}

const fields:Record<string,[string,string]> = {
  targets:['目标上限',' 队'], stun:['眩晕率','%'], troops:['每批收编',' 兵'], side:['范围',''],
  damage:['攻击值倍率','%'], reflect:['反伤率','%'], radius:['半径',' 格'], heal:['恢复比例','%'],
  attackBonus:['本人主动骑兵普攻额外攻击值',''], reflectBase:['反伤基数',''],
  segments:['连击',' 段'], rangeBonus:['普攻与技能射程加成',' 格'],
  grain:['截粮',' 粮'], shred:['降攻','%'], turns:['持续',' 轮'], stunTurns:['眩晕持续',' 次行动'], center:['原目标增伤','%'],
};
function losses(row:Row) {
  const {axes,before,after,skillChanges,actionsBefore,actionsAfter,lost} = row;
  const down = attributes.filter(k => after[k] < before[k]);
  const notes:string[] = [];
  if (axes.reduce((n,k) => n + after[k] - before[k],0) < 0) notes.push('核心值下降');
  if (down.length) notes.push(`属性下降：${down.map(k => labels[k]).join('、')}`);
  if (actionsAfter < actionsBefore || skillChanges.some(c => c.threshold && c.after < c.before)) notes.push('失去突破');
  if (skillChanges.some(c => !c.threshold && c.after < c.before)) notes.push('技能加成下降');
  if (lost.length) notes.push('失去生效特效');
  return notes.join(' · ');
}

function HeroChange({s,row,rank,sources}:{s:Campaign;row:Row;rank?:number;sources:Map<string,string>}) {
  const {axes,before,after,skillChanges,added,lost} = row;
  const core = (stats:Row['before']) => axes.reduce((sum,k) => sum+stats[k],0);
  const warning = losses(row);
  return <article data-auto-hero={row.id}>
    <div className="mp-row ae-heading">
      <Portrait hero={s.roster[templateId(row.id)]}/>
      <h3>{rank && `第 ${rank} 名 · `}{heroName(s.roster,row.id)}　Lv.{row.level}</h3>
      <b className={core(after)<core(before) ? 'mp-bad' : ''}>核心 · {axes.map(k => labels[k]).join('＋')}　{core(before)} → {core(after)}</b>
    </div>
    {warning && <div className="ae-loss mp-bad">{warning}</div>}
    <div className="ae-five">{attributes.map(k => <span key={k}>{labels[k]} {before[k]} → <strong
      className={after[k] > before[k] ? 'mp-good' : after[k] < before[k] ? 'mp-bad' : ''}>{after[k]}</strong></span>)}</div>
    <div className="ae-change">突破 · {!skillChanges.some(c => c.threshold) && row.actionsBefore === row.actionsAfter && '无变化'}
      {row.actionsBefore !== row.actionsAfter && <span className={row.actionsAfter > row.actionsBefore ? 'mp-good' : 'mp-bad'}>常规每轮行动 {row.actionsBefore} → {row.actionsAfter} 次</span>}
      {skillChanges.map(({key,axis,threshold,before:a,after:b}) => {
        const [label,unit] = key==='attackBonus' && axis==='leadership' ? ['本人主动步兵普攻额外攻击值',''] : fields[key] ?? [key,''];
        const value = (n:number) => key === 'side' ? `${n}×${n}` : `${display(n)}${unit}`;
        return <span key={key} className={b > a ? 'mp-good' : 'mp-bad'}>{threshold ? '' : '属性加成 · '}{row.skill}（{labels[axis]}）{label} {value(a)} → {value(b)}</span>;
      })}
    </div>
    {row.nextGate && <small>换装后 · {row.skill}下一突破：{row.nextGate}</small>}
    <div>生效特效　<span className={added.length ? 'mp-good' : ''}>新增：{added.map(k => labels[k]).join('、') || '无'}</span>
      <span className={lost.length ? 'mp-bad' : ''}>　失去：{lost.map(k => labels[k]).join('、') || '无'}</span></div>
    <div className="ae-slot ae-columns"><b>部位</b><b>原件</b><b>建议件</b></div>
    {row.slots.map(entry => <SlotChange key={entry.slot} s={s} entry={entry} source={entry.proposed && sources.get(entry.proposed.id)}/>)}
  </article>;
}

function overview(plan:AutoEquipPlan) {
  const rows = new Map(plan.changes.map(row => [row.id,row]));
  const skipped = new Map(plan.skipped.map(x => [x.id,x.reason]));
  const reasons = new Map<string,number>();
  for (const reason of skipped.values()) reasons.set(reason,(reasons.get(reason) ?? 0)+1);
  const sources = new Map<string,string>();
  let warnings = 0;
  for (const row of plan.changes) {
    if (losses(row)) warnings++;
    for (const {outgoing} of row.slots) if (outgoing) sources.set(outgoing.id,row.id);
  }
  // 全员按预览冻结的名次穿插跳过者；补装仍按原分配结果展示。
  const order = plan.mode === 'all' ? plan.order : [...rows.keys(),...skipped.keys()];
  return {order,rows,skipped,reasons,sources,warnings};
}

const titles = {single:'一键配装',all:'全员配装',fill:'全军补装'};
export function AutoEquip({s,run,plan,finish}:Props) {
  const {mode,changes,count,target,filled,replaced} = plan;
  const {order,rows,skipped,reasons,sources,warnings} = useMemo(() => overview(plan),[plan]);
  const [page,setPage] = useState(0);
  const panel = useRef<HTMLElement>(null);
  const size = 8, pages = Math.ceil(order.length/size);
  const summary = mode === 'fill' ? `补装 ${changes.length} 人 · ${count} 件` :
    `${target ? heroName(s.roster,target) : `涉及 ${changes.length} 人`} · 补空 ${filled} 件 · 替换 ${replaced} 件`;
  function turn(to:number) {
    setPage(to);
    if (panel.current) panel.current.scrollTop = 0;
  }
  function confirm() {
    const ok = run(draft => confirmAutoEquip(draft,plan));
    finish(ok ? `已完成${titles[mode]} · ${summary}` : '整批未更改，请重新预览');
  }
  return <section ref={panel} className="m1-panel-body ae-plan" aria-label="配装预览">
    <div className="mp-row mp-apart"><h3>{titles[mode]}预览</h3><b>{summary}</b></div>
    <details className="ae-rules"><summary>分配顺序与培养规则</summary>
      {mode === 'fill' ? <p>只补空位，不替换已穿装备，不搬强化或宝石。逐部位优先分配实际核心增量为正的装备，再看五维总增量，不看手动名次。</p> : <>
        <p>{mode === 'all' ? '按预览开始时的名次逐将处理，不回头重排。换下件立即可供后人选取，若再次换入，最终培养请看接手人一栏。' : '仅处理当前武将，换下件回包。'}部位锁定直接跳过。</p>
        <small>只比较核心的天生基础与普通百分比词条：两者都有 ＞ 仅百分比 ＞ 仅基础 ＞ 皆无（仅补空）。同类依次看百分比之和、基础之和、品质、天生阶级。<b>不按面板收益推荐，核心值也可能下降。</b></small>
        <small>补空保留培养。替换时高强化给新件，低强化给旧件；原件有宝石时不降品质。按孔序先装原件宝石，再装新件自带宝石，余下嵌回旧件。</small>
      </>}
      <small>只取闲置件，锁售也可穿戴。按{slots.map(k => slotNames[k]).join('、')}依次推荐，不代表最优战力。展开装备名查看词条。</small>
      <small>按新战斗、适用兵种比较。同名特效不叠加，仍需满足触发条件。</small>
    </details>
    {!!skipped.size && <div className="ae-skips">跳过 {skipped.size} 人 · {[...reasons].map(([reason,n]) => `${reason} ${n} 人`).join(' / ')}</div>}
    {!!warnings && <div className="ae-loss mp-bad" role="status"><ArtGlyph name="warn"/> {warnings} 人有属性、突破或特效损失，请逐将核对后再确认。</div>}
    {!count && <p role="status">没有可提交的配装变化。</p>}
    {order.slice(page*size,(page+1)*size).map((id,i) => {
      const row = rows.get(id), rank = mode === 'all' ? page*size+i+1 : undefined;
      return row ? <HeroChange key={id} s={s} row={row} rank={rank} sources={sources}/> :
        <p key={id} data-auto-skip={id}>{rank && `第 ${rank} 名 · `}{heroName(s.roster,id)} · 跳过：{skipped.get(id)}</p>;
    })}
    <footer className="mp-row">
      {pages > 1 && <div className="mp-row ae-pages">
        <button disabled={!page} onClick={() => turn(page-1)}><ArtGlyph name="action_page_prev"/>上一页</button><span aria-live="polite">{page+1} / {pages}</span>
        <button disabled={page+1 === pages} onClick={() => turn(page+1)}>下一页<ArtGlyph name="action_page_next"/></button>
      </div>}
      <button onClick={() => finish('')}>{count ? '取消' : '返回武将'}</button>
      {!!count && !s.outcome && <button className="primary" disabled={s.cyclePending} onClick={confirm}><ArtGlyph name="action_confirm"/>{mode === 'single' ? '确认配装' : `一次确认${titles[mode]}`} · {count} 件</button>}
    </footer>
  </section>;
}
