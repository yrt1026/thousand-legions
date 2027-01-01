import { useEffect, useRef, useState } from 'react';
import { ArtGlyph } from './ArtGlyph';
import { HeroVitals } from './HeroVitals';
import { troop } from './troops';
import { levelCost, recommended, recoveryHint, snapshot, unequip } from './economy';
import { equipped } from './gear';
import { GearIcon, effectList, gearTitle, heroName, qualities, sequence, slotNames, slots } from './armoryInfo';
import { HeroDetails } from './HeroDetails';
import { AutoEquip } from './AutoEquip';
import { previewAllEquip, previewAutoEquip, type AutoEquipPlan } from './autoEquip';
import { moveHero, orderedHeroIds, setSlotLock, slotLocked } from './heroOrder';
import { DismissHero } from './DismissHero';
import { SharedXP } from './SharedXP';
import { Portrait, status, mayChange, type PanelProps } from './panelsShared';

export { GearBag } from './Armory';

type RankProps = { name:string; rank:number; total:number; disabled?:boolean; move:(to:number) => boolean };

function RankControls({name,rank,total,disabled,move}:RankProps) {
  const [draft,setDraft] = useState<string>();
  const [invalid,setInvalid] = useState(false);
  const controls = useRef<HTMLDivElement>(null);
  function reset() { setDraft(undefined); setInvalid(false); }
  function insert(to:number) {
    reset();
    if (to !== rank && move(to)) {
      requestAnimationFrame(() => controls.current?.parentElement?.scrollIntoView({block:'nearest',inline:'nearest'}));
    }
  }
  return <div className="ae-rank" role="group" aria-label={`${name}排序`} ref={controls}>
    <button className="ae-up" disabled={disabled || rank === 1} onClick={() => insert(rank-1)}>上移</button>
    <input inputMode="numeric" enterKeyHint="done" aria-label={`${name}目标名次`} aria-invalid={invalid}
      disabled={disabled} value={draft ?? rank} onFocus={e => e.currentTarget.select()} onBlur={reset}
      onChange={e => {setDraft(e.currentTarget.value); setInvalid(false);}}
      onKeyDown={e => {
        if (e.key !== 'Enter' || e.nativeEvent.isComposing) return;
        e.preventDefault();
        const text = e.currentTarget.value, to = Number(text);
        if (!/^\d+$/.test(text) || to < 1 || to > total) { setInvalid(true); return; }
        insert(to);
      }}/>
    <button className="ae-down" disabled={disabled || rank === total} onClick={() => insert(rank+1)}>下移</button>
    {invalid && <small role="alert" className="mp-bad">请输入 1 至 {total} 的整数</small>}
  </div>;
}

export function Heroes({ s, target, run, open }: PanelProps) {
  const order = orderedHeroIds(s);
  const [id, select] = useState(() => s.heroes[target] ? target : order[0]);
  const [plan,setPlan] = useState<AutoEquipPlan>();
  const [notice,setNotice] = useState('');
  const g = s.heroes[id] ?? s.heroes[order[0]];
  const [page, setPage] = useState<'skill' | 'field' | 'gear' | 'growth'>('skill');
  const selected = useRef<HTMLDivElement>(null);
  useEffect(() => {
    selected.current?.scrollIntoView({block:'nearest',inline:'nearest'});
  }, [g?.id, plan]);
  function preview(mode:AutoEquipPlan['mode']) {
    try { setPlan(mode === 'all' ? previewAllEquip(s) : previewAutoEquip(s,mode === 'single' ? g.id : undefined)); }
    catch (e) { setNotice((e as Error).message); }
  }
  if (!g) return <div className="m1-panel-body hd-empty">
    <ArtGlyph name="nav_heroes" size={64}/><h3>麾下暂无武将。</h3>
    {!s.outcome && <button className="primary" onClick={() => open('tavern')}>前往酒馆招募</button>}
  </div>;
  if (plan) return <AutoEquip s={s} run={run} plan={plan} finish={message => {setPlan(undefined); setNotice(message);}}/>;
  const d = s.roster[g.templateId], suggestion = recommended(s,g.id);
  const active = (u: { generalId:string; retreated:boolean; side:string }) => u.side === 'attacker' && u.generalId === g.id && !u.retreated;
  const current = Object.values(s.battles).find(b => b.units.some(active));
  const unit = current?.units.find(active);
  const locked = unit?.stats.m4Hero && current?.m3Rules;
  const stats = snapshot(s, { hero:g.id, troop:suggestion.troop, count:1 });
  const worn = equipped(s, g.id), hint = recoveryHint(s);
  const cost = levelCost(s.rules,g.level);
  const tabs = [ ['skill','武将技'], ['field','兵种攻防'], ['gear',`装备 ${worn.length}/${slots.length}`], ['growth','成长与解雇'] ] as const;
  return <div className="mp-split hd-layout">
    <nav aria-label="武将名册">
      {!s.outcome && <div className="ae-entries">
        <button className="ae-all" disabled={s.cyclePending} onClick={() => preview('all')}>全员配装</button>
        <button className="ae-army" disabled={s.cyclePending} onClick={() => preview('fill')}>全军补装</button>
        <small>全员按名次配装，补装只填空。<br/>输入目标名次，回车插入。</small>
      </div>}
      {order.map((heroId,i) => {
        const hero = s.heroes[heroId], name = heroName(s.roster,heroId);
        return <div key={heroId} className="ae-person" ref={g.id === heroId ? selected : null}>
          <button data-hero={heroId} aria-pressed={g.id === heroId} onClick={() => {select(heroId); setNotice('');}}>
            <b aria-label={`第 ${i+1} 名`}>{i+1}</b><Portrait hero={s.roster[hero.templateId]}/>
            <span>{name}　Lv.{hero.level}<small>{status(s, hero)}</small></span>
          </button>
          {!s.outcome && <RankControls name={name} rank={i+1} total={order.length} disabled={s.cyclePending} move={to => {
            // 解雇后若当前详情来自首人回退，移动前也要记住这个个体。
            select(g.id);
            return run(draft => moveHero(draft,heroId,to));
          }}/>}
        </div>;
      })}
    </nav>
    <div className="m1-panel-body hd-record" key={g.id} data-hero-detail={g.id}>
      <div className="hd-identity">
        <div className="hd-art">
          <Portrait hero={d} large/>
          <div className="hd-signature">
            <h3>{heroName(s.roster,g.id)}　Lv.{g.level}</h3><span> · {d.era} · {d.id}</span>
            <div>{status(s,g)}　参战 {g.battlesFought} 次</div>
          </div>
        </div>
        <div className="hd-exp">
          <span><ArtGlyph name="resource_xp" size={24}/> 当前经验 {g.exp} / {cost}</span>
          <span className="hd-meter" role="progressbar" aria-label="当前经验" aria-valuenow={g.exp} aria-valuemax={cost}>
            <i style={{width:`${Math.min(100,g.exp / cost * 100)}%`}}/>
          </span>
          <button onClick={() => setPage('growth')}><ArtGlyph name="resource_shared_xp" size={24}/> 共享经验 {s.sharedXP ?? 0}<b>成长 ›</b></button>
        </div>
      </div>
      <div className="hd-command">
        <div className="hd-overview">
          <div className="mp-row mp-apart">
            {locked && unit ? <strong>本战当前带兵上限 {unit.stats.capacity}</strong> :
              <strong>带兵上限 <b data-cap={g.id}>{stats.capacity}</b>　基准兵力 {stats.baseline}</strong>}
            <span className="hd-skill-name">{d.skill.name}</span>
          </div>
          <HeroVitals stats={locked && unit ? unit.stats : stats}/>
        </div>
        <div className="hd-tabs" role="group" aria-label="武将详情">
          {tabs.map(([key,label]) => <button key={key} aria-pressed={page === key} onClick={() => setPage(key)}>{label}</button>)}
        </div>
        <div className="hd-pages" key={page}>
          {notice && <p role="status">{notice}</p>}
          {hint && <p role="status">{hint} <button onClick={() => open('trade')}>前往交易</button></p>}
          <div hidden={page === 'gear' || page === 'growth'}>
            {locked && unit && <>
              <h3>本战锁定 · {troop(unit.troopTypeId,locked).name} · Lv.{unit.stats.level}</h3>
              <HeroDetails page={page} stats={unit.stats} v={locked} power={0} unit={unit} wall={current?.m1?.units[unit.uid]?.wall}/>
              <h3>下次出征 · 带兵上限 <b data-cap={g.id}>{stats.capacity}</b></h3>
              <small>以下按新战斗计算；增援已开战的城池，沿用该场参数。</small>
              <HeroVitals stats={stats}/>
            </>}
            <p data-recommend={g.id}><b>推荐{troop(suggestion.troop,s.rules).name}</b>　{suggestion.reason} · 推荐分不计入攻防</p>
            <HeroDetails page={page} stats={stats} v={s.rules} power={0} strongBow={s.strategy.chosen.includes('强弓') ? s.rules['strategy.强弓'] : 0}/>
          </div>
          <section hidden={page !== 'gear'} aria-label="穿戴装备">
            <div className="mp-row mp-apart">
              <h3>装备{locked && ' · 本战锁定值'}</h3>
              {!s.outcome && <button className="primary" onClick={() => preview('single')} disabled={!mayChange(s,g)}>
                <ArtGlyph name="nav_gear" size={22}/>一键配装</button>}
            </div>
            {!s.outcome && !mayChange(s,g) && <small className="mp-bad">{s.cyclePending ? '请先完成周目选择' : '战斗占用，不可换装'}</small>}
            <small>五维已含装备与军略 · 点部位比较同槽装备</small>
            {slots.map(slot => {
              const current = worn.find(e => e.slot === slot);
              const fixed = slotLocked(s,g.id,slot);
              return <div className="arm-slot" key={slot} data-equipped={current?.id ?? ''} data-quality={current?.quality}>
                <button data-slot={slot} onClick={() => open('gear', `slot:${g.id}:${slot}`)}>
                  <GearIcon slot={slot} size={48} quality={current?.quality}/>
                  <span>{slotNames[slot]}　{current ? <strong>{gearTitle(current)} · {qualities[current.quality - 1]}品 · {sequence(s, current)}</strong> : '未穿戴'}
                    {current && <small>{current.locked ? '装备已锁售' : '装备未锁售'} · {fixed ? '部位已锁定' : '部位未锁定'}<br/>
                      {effectList(s, g.id, worn, current)}</small>}</span>
                  <b>{s.outcome ? '查看' : current ? '比较' : '选装备'}</b>
                </button>
                {current && !s.outcome && <button data-slot-lock={slot} aria-pressed={fixed} disabled={s.cyclePending}
                  aria-label={`${slotNames[slot]}部位锁定`} onClick={() => run(draft => setSlotLock(draft,g.id,slot,!fixed))}>
                  <ArtGlyph name={fixed ? 'action_lock' : 'action_unlock'}/>部位锁定 · {fixed ? '开' : '关'}
                </button>}
                {current && <button onClick={() => open('forge',current.id)}>培养</button>}
                {current && !s.outcome && <button data-unequip={slot} disabled={!mayChange(s, g)} onClick={() => run(draft => {
                  if (draft.heroes[g.id].equipmentIds[slot] !== current.id) throw new Error('穿戴已改变，请重新确认');
                  unequip(draft, g.id, slot);
                })}>卸下</button>}
              </div>;
            })}
            {!s.outcome && <details className="hd-rules"><summary>配装与锁定规则</summary>
              一键配装只为本将预览补空、替换与培养继承。部位锁定阻止一键与全员配装；手动换件保留锁，卸空解锁。装备锁售只防出售。
            </details>}
          </section>
          <div hidden={page !== 'growth'}>
            <SharedXP s={s} g={g} run={run}/>
            <DismissHero s={s} g={g} run={run}/>
          </div>
        </div>
      </div>
    </div>
  </div>;
}
