import { useEffect, useRef, useState } from 'react';
import { useAssetUrl } from '../ui/assets/AssetImage';
import { ArtGlyph } from './ArtGlyph';
import { HeroVitals } from './HeroVitals';
import { faceCrop } from './portraitArt';
import { heroName, templateName } from './armoryInfo';
import { bareCapacity, exchange, grownFive, quote, rates, recruit } from './economy';
import type { PanelProps } from './panelsShared';
import { coreName, describeSkill, recommend, skillAt } from './roster';
import { hirePrice, reserveIssue, spendIssue } from './opening';
import { priceFor, quoteTavern, recheckTavern, refreshBlock, refreshTavern, tavernOdds, tavernPool, tavernReadOnly, toggleLock } from './tavern';
import { troop } from './troops';
import type { Wallet } from './types';
import './tavern.css';

type Resource = keyof Wallet;
const labels = { gold: '黄金', troops: '预备兵', grain: '粮草' };
const resources = Object.keys(labels) as Resource[];

export function Exchange({ s, run }: PanelProps) {
  const { wallet, alert } = s;
  const values = rates(s.rules);
  const batch = (from: Resource, to: Resource) => Math.max(1, values[to] / values[from]);
  const gap = Math.max(0, (alert?.need ?? 0) - wallet.grain);
  const [from, pay] = useState<Resource>(wallet.gold ? 'gold' : 'troops');
  const [to, receive] = useState<Resource>(alert || !wallet.gold ? 'grain' : 'troops');
  const step = batch(from, to);
  // 按整批找最高可成交量，复用交易层的预留和精度检查，不另算首战门槛。
  function preview(amount: number) {
    const result = quote(wallet,from,to,amount,s.rules);
    const issue = reserveIssue(s,result);
    if (issue) throw new Error(issue);
    return result;
  }
  let low = 0, high = Math.floor(wallet[from] / step);
  while (low < high) {
    const batches = low + Math.ceil((high - low) / 2);
    try { preview(batches * step); low = batches; }
    catch { high = batches - 1; }
  }
  const max = low * step;
  const [input, edit] = useState(() => String(gap ? Math.ceil(gap / values[from]) : step));
  const [receipt, setReceipt] = useState('');
  const amount = Number(input);
  let next: Wallet | null = null;
  let error = '';
  try { if (input) next = preview(amount); }
  catch (e) { error = e instanceof Error ? e.message : '无法兑换'; }
  function select(a: Resource, b: Resource) {
    pay(a); receive(b); setReceipt('');
    edit(String(b === 'grain' && gap ? Math.ceil(gap / values[a]) : batch(a, b)));
  }
  function submit() {
    if (!next) return;
    const gain = next[to] - wallet[to];
    if (run(draft => exchange(draft, from, to, amount))) {
      setReceipt(`已支付 ${amount} ${labels[from]}，获得 ${gain} ${labels[to]}。`);
      edit('');
    }
  }
  const options = resources.map(k => <option key={k} value={k}>{labels[k]}</option>);
  return <div className="m1-panel-body tv-exchange">
    {alert && <p className={gap ? 'mp-bad' : 'mp-good'}>{s.cities[alert.city].name} · 本次行动需粮 {alert.need}，{gap ? `缺口 ${gap}` : '已足额，返回战场后继续'}</p>}
    <section className="tv-stocks" aria-label="兑换预览">
      {resources.map(k => {
        const delta = next ? next[k] - wallet[k] : 0;
        return <div key={k}>
          <ArtGlyph name={`resource_${k}`} size={48}/>
          <span>{labels[k]} · 现有</span><strong>{wallet[k]}</strong>
          <span className={delta > 0 ? 'mp-good' : delta < 0 ? 'mp-bad' : ''}>
            {delta ? `${delta > 0 ? '+' : ''}${delta}　余 ${next?.[k]}` : next ? '不变' : '—'}
          </span>
        </div>;
      })}
    </section>
    <div className="mp-row mp-apart"><h3>1 金 = {values.gold / values.troops} 兵 = {values.gold} 粮</h3><small>双向等价 · 仅限空闲预备兵</small></div>
    <div className="mp-trade">
      <label>支出<select value={from} onChange={e => select(e.target.value as Resource, e.target.value === to ? from : to)}>{options}</select></label>
      <button aria-label="对调兑换方向" onClick={() => select(to, from)}><ArtGlyph name="action_swap" size={24}/></button>
      <label>换入<select value={to} onChange={e => select(e.target.value === from ? to : from, e.target.value as Resource)}>{options}</select></label>
      <label>支出数量<input type="number" step={step} min={step} max={max} value={input} onChange={e => { edit(e.target.value); setReceipt(''); }} /></label>
      <button disabled={!max} onClick={() => { edit(String(max)); setReceipt(''); }}>最大</button>
      <div className="tv-gain"><span>预计换入</span><strong>{next ? `+${next[to] - wallet[to]} ${labels[to]}` : '—'}</strong></div>
    </div>
    <small>每批支付 {step} {labels[from]}，换入 {step * values[from] / values[to]} {labels[to]}。余数保留。</small>
    <footer><span role="status" className={receipt ? 'mp-good' : 'mp-bad'}>
      {receipt || (s.outcome ? '本局已结束' : s.cyclePending ? '请先完成周目选择' : error)}
    </span><button className="primary" disabled={!next || !!s.outcome || s.cyclePending} onClick={submit}>确认兑换</button></footer>
  </div>;
}

// 长名单只按浏览位置加载原画。按眼位给远景立绘拉近镜头，不截掉脸部。
function CandidateArt({ portrait }: { portrait: string }) {
  const url = useAssetUrl(portrait);
  const [failed, setFailed] = useState(false);
  if (!url || failed) return null;
  const [x,y,size] = faceCrop(portrait);
  const zoom = Math.min(1.75,Math.max(1.03,76 / size));
  return <img src={url} alt="" decoding="async" loading="lazy" draggable={false}
    style={{ transformOrigin:`${x / 3}% ${y / 4}%`, transform:`scale(${zoom})` }}
    onError={() => setFailed(true)}/>;
}

export function Tavern({ s, open, run }: PanelProps) {
  const { slots, clears } = s.tavern;
  const interval = s.rules['tavern.interval'];
  const blocked = refreshBlock(s), readOnly = !!tavernReadOnly(s);
  const available = tavernPool(s.roster).length;
  const price = priceFor(s), next = hirePrice(s.rules,Object.keys(s.heroes).length+1);
  const poor = s.wallet.gold < price, cannotHire = poor || readOnly || !!spendIssue(s,0);
  const [showOdds, setShowOdds] = useState(false);
  const [bill,setBill] = useState<ReturnType<typeof quoteTavern>>();
  const [index, select] = useState(0);
  const gallery = useRef<HTMLDivElement>(null);
  // 招走候选后就近查看下一格，长卷末尾回退到最近的非空格。
  const ahead = slots.findIndex((slot,i) => i >= index && slot.id);
  const selected = ahead >= 0 ? ahead : slots.map(slot => !!slot.id).lastIndexOf(true);
  const id = slots[selected]?.id;
  const d = id && s.roster[id];
  const stats = d && grownFive(d,1,s.rules);
  const rec = d && stats && recommend(d,stats,s.rules);
  useEffect(() => {
    gallery.current?.children[selected]?.scrollIntoView({block:'nearest',inline:'nearest'});
  }, [selected]);
  function browse(step: number) {
    const el = gallery.current;
    if (el) el.scrollBy({left:step * el.clientWidth});
  }
  function review(id: string | null, i?: number) {
    if (i !== undefined) select(i);
    setShowOdds(false);
    setBill(quoteTavern(s,id,i));
  }
  function commit() {
    if (!bill) return;
    run(draft=>{
      recheckTavern(draft,bill);
      if (bill.id===null) refreshTavern(draft);
      else recruit(draft,bill.id,bill.index);
    });
    setBill(undefined);
  }
  return <div className="m1-panel-body tv-body">
    <div className="tv-head">
      <div className="tv-purse"><ArtGlyph name="resource_gold" size={34}/><h3>黄金 {s.wallet.gold}</h3>
        <button disabled={!!s.outcome || !!bill} onClick={() => open('exchange')}>军需调配</button>
      </div>
      <small>累计首破 {clears} 城 · {s.outcome ? '自动刷新已停止' : <><b>再首破 {interval - clears % interval} 城</b> 自动刷新</>}</small>
      <button data-tavern-odds aria-expanded={showOdds} disabled={!!bill} onClick={() => setShowOdds(!showOdds)}>
        {showOdds ? '返回武将详情' : '查看下次刷新概率'}</button>
      <button data-refresh-tavern disabled={!!blocked || !!bill} onClick={() => review(null)}>
        <ArtGlyph name="action_refresh"/>刷新 · {s.rules['tavern.fee']} 金</button>
      {blocked && <span className="mp-bad" role="status">{blocked}</span>}
    </div>
    <div className="tv-stage" data-many={slots.length > 5} data-size={slots.length}>
      <button disabled={!!bill} aria-label="上一组候选" onClick={() => browse(-1)}><ArtGlyph name="action_page_prev"/></button>
      <div className="tv-gallery" aria-label="酒馆候选" role="group" ref={gallery}>
        {slots.map(({id,locked},i) => {
          if (!id) return <div className="tv-empty" key={i} data-tavern-slot={i}>
            <ArtGlyph name="nav_tavern" size={52}/>第 {i + 1} 格 · 空位
            <small>{s.outcome ? '本局已结束' : available ? '下次刷新补入' : '没有具备酒馆资格的模板'}</small>
          </div>;
          const hero = s.roster[id], five = grownFive(hero,1,s.rules), skill = skillAt(hero,1,s.rules,five);
          const troopName = troop(recommend(hero,five,s.rules).troop,s.rules).name;
          const offer = `${poor ? '黄金不足' : '招募'} · ${price} 金`;
          return <article key={i} className="tv-slot" data-tavern-slot={i} data-locked={locked}>
            <button className="tv-look" aria-pressed={selected === i} aria-label={`查看第 ${i+1} 格 · ${hero.name}`}
              onClick={() => {select(i); setShowOdds(false);}} disabled={!!bill}>
              <CandidateArt key={hero.portrait} portrait={hero.portrait}/>
              <span className="tv-number">{selected === i ? '已选' : String(i+1).padStart(2,'0')}</span>
              <span className="tv-caption">
                <span><strong>{hero.name}</strong> {troopName}</span>
                <span><b>{skill.name}</b>　等级第 {skill.stage} 档</span>
              </span>
            </button>
            <button data-lock={id} aria-pressed={locked} aria-label={`${locked ? '解锁' : '锁定'}第 ${i + 1} 格 · ${hero.name}`}
              disabled={readOnly || !!bill} onClick={() => run(draft => toggleLock(draft,i))}>
              <ArtGlyph name={locked ? 'action_lock' : 'action_unlock'}/>{locked ? '已锁' : '锁定'}
            </button>
            <button data-recruit={id} className="primary" disabled={cannotHire || !!bill}
              title={`${offer} · 下次 ${next} 金`} aria-label={`招募第 ${i+1} 格 · ${hero.name} · ${price} 金`}
              onClick={() => review(id,i)}>{offer}</button>
          </article>;
        })}
      </div>
      <button disabled={!!bill} aria-label="下一组候选" onClick={() => browse(1)}><ArtGlyph name="action_page_next"/></button>
    </div>
    <div className="tv-inspector" key={`${selected}:${id}:${showOdds}:${!!bill}`}>
      {bill ? <div className="tv-review" role="group" aria-label="酒馆交易确认">
        <div><h3>{bill.id===null ? '刷新未锁候选' : `招募第 ${bill.index + 1} 格 · ${templateName(s.roster,bill.id)}`}</h3>
          <p>{bill.id===null ? '保留锁位和首破进度，抽回原样也扣费。' : '原格留空，新将在国都待命，不附兵。'}</p>
          <span>支付 <b>{bill.price} 金</b> · 黄金 <strong>{bill.gold} → {bill.gold-bill.price}</strong> · 下次招募 {bill.nextPrice} 金</span>
        </div>
        <button autoFocus onClick={() => setBill(undefined)}>取消</button>
        <button className="primary" disabled={readOnly} onClick={commit}>确认{bill.id===null ? '刷新' : '招募'}</button>
      </div> : showOdds ? <div>{tavernOdds(s).map((line,i) => <p key={i}>{line}</p>)}</div>
        : d && stats && rec ? <section className="tv-dossier" aria-label={`${d.name}详情`}>
          <div>
            <div className="tv-id"><h3>{d.name}</h3><small>第 {selected+1} 格 · {d.era} · {d.id}</small><b>带兵上限 {bareCapacity(stats.leadership,s.rules,0)}</b></div>
            <HeroVitals stats={stats}/>
          </div>
          <div className="tv-skill">
            <strong>推荐{troop(rec.troop,s.rules).name}</strong> · {rec.reason}　<small>配装核心 · {coreName(d)}</small>
            <p><b>{d.skill.name}</b> · {describeSkill(d,s.rules,1,stats)}</p>
          </div>
        </section> : <h3>暂无候选</h3>}
    </div>
    <div className="tv-foot">
      <small>未锁格独立有放回，可重复招募。锁定免费，保留该格。　<b>下次招募 {next} 金</b></small>
      {s.hired.length > 0 && <div className="tv-hired"><small>本局招募 · 累计 {s.hired.length} 人</small>
        {s.hired.map(id => Object.hasOwn(s.heroes,id)
          ? <button key={id} disabled={!!bill} onClick={() => open('heroes',id)}>{heroName(s.roster,id)} · 查看</button>
          : <small key={id}>{heroName(s.roster,id)} · 已解雇</small>)}
      </div>}
    </div>
  </div>;
}
