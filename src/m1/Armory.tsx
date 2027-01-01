import { useEffect, useRef, useState } from 'react';
import { ArtGlyph } from './ArtGlyph';
import { ShieldCheck } from 'lucide-react';
import { GearIcon, GemIcon, ItemInfo, heroName, inactiveEffect, labels, gearTitle, source, qualities, sequence, slotNames, slots, superseded, wearer } from './armoryInfo';
import { bareCapacity, equip, unequip, finalFive, gearBlock } from './economy';
import { attributes, normal, special } from './gear.params';
import { equipped, mods } from './gear';
import { Portrait, status, type PanelProps } from './panelsShared';
import type { Campaign, CampaignHero, Gear } from './types';

function totals(s:Campaign,g:CampaignHero,items:Gear[]) {
  const m=mods(items,0,s.rules), stats=finalFive(s,g,s.rules,m);
  const capacity=bareCapacity(stats.leadership,s.rules,0)+m.capacity;
  return {...m,...stats,capacity};
}

function Changes({ s, g, item, remove }: { s: Campaign; g: CampaignHero; item: Gear; remove: boolean }) {
  const worn = equipped(s, g.id);
  const next = s.gear.filter(e => e.slot === item.slot ? !remove && item.id === e.id : g.equipmentIds[e.slot] === e.id);
  const before=totals(s,g,worn),after=totals(s,g,next);
  const keys=[...attributes,'capacity' as const,...normal,...special].filter(k=>before[k]!==after[k]);
  return <div className="arm-changes" data-changes={g.id}>
    <b>{heroName(s.roster,g.id)} · {remove ? '卸下后' : '穿戴后'}</b>
    {keys.length === 0 && <span>数值不变</span>}
    {keys.map(k => {
      const unit = attributes.some(a=>a===k)||k==='capacity'||special.includes(k)?'':'%';
      const diff = after[k] - before[k];
      return <span key={k}>{k === 'grain' ? '粮耗减免' : labels[k]} {before[k]}{unit} → <strong className={diff>0?'mp-good':'mp-bad'}>
        {after[k]}{unit}（{diff>0?'+':''}{diff}{unit?' 个百分点':''}）
      </strong></span>;
    })}
    {next.flatMap(e => e.special.map(({ key }) => {
      const reason = inactiveEffect(s, g.id, key);
      return reason && <span className="mp-bad" key={`${e.id}-${key}-inactive`}>{gearTitle(e)}（{sequence(s, e)}）{labels[key]}：{reason}，不生效</span>;
    }))}
    {next.flatMap(e => e.special.filter(effect => superseded(next, e, effect)).map(({ key }) =>
      <span className="mp-bad" key={`${e.id}-${key}`}>{gearTitle(e)}（{sequence(s, e)}）{labels[key]}未叠加</span>))}
  </div>;
}

function Comparison({ s, item, hero, run, open, pin, back }: Pick<PanelProps, 's' | 'run' | 'open'> & {
  item: Gear; hero: CampaignHero; pin: () => void; back?: () => void;
}) {
  const owner = wearer(s, item);
  const current = s.gear.find(e => e.id === hero.equipmentIds[item.slot]);
  const removing = owner === hero;
  const transfer = owner && !removing;
  const [preview, setPreview] = useState<{ from: string; prior?: string }>();
  const confirm = !!preview && preview.from === owner?.id && preview.prior === current?.id;
  const [receipt, setReceipt] = useState('');
  const blocked = gearBlock(s, hero, owner);
  const name = heroName(s.roster,hero.id), ownerName = owner && heroName(s.roster,owner.id);
  const action = removing ? `卸下${gearTitle(item)}` : `${transfer ? '移交' : '装备'}给${name}`;
  const prior = current?.id;
  const from = owner?.id;
  function submit() {
    if (blocked || s.outcome) return;
    if (transfer && !confirm) { setPreview({from:owner.id, prior}); setReceipt(''); return; }
    const ok = run(draft => {
      if (draft.heroes[hero.id].equipmentIds[item.slot] !== (prior ?? null) || wearer(draft, item)?.id !== from)
        throw new Error('当前穿戴已改变，请重新比较');
      if (removing) unequip(draft, hero.id, item.slot);
      else equip(draft, hero.id, item.id, from);
    });
    setPreview(undefined);
    if (ok) {
      if (back) { back(); return; }
      pin();
      setReceipt(`${name}已${removing ? '卸下' : '穿戴'}${gearTitle(item)} · ${sequence(s, item)}${!removing && current ? `，${gearTitle(current)}已回包` : ''}`);
    }
  }
  return <>
    <div className="arm-readout">
      <div className="arm-pair">
        <section><div className="arm-caption">{removing ? '当前穿戴' : '所选装备'}</div><ItemInfo s={s} item={item}/></section>
        <section data-current={current?.id ?? ''}><div className="arm-caption">{name} · {slotNames[item.slot]}{removing ? '卸下后' : '原装备'}</div>
          {current && !removing ? <ItemInfo s={s} item={current}/> : <div className="arm-empty">{slotNames[item.slot]}槽空闲</div>}
        </section>
      </div>
      <Changes s={s} g={hero} item={item} remove={removing}/>
      {transfer && <Changes s={s} g={owner} item={item} remove/>}
      <small>五维含装备、宝石与军略。同名特效不叠加（1 有 / 0 无）。{transfer&&'移交不交换、不搬移培养。'}</small>
    </div>
    <div className="arm-actions">
      {confirm && <div role="alert">确认从{ownerName}移交{gearTitle(item)}（{sequence(s, item)}）给{name}？{ownerName}的{slotNames[item.slot]}槽将空出。{current && `${gearTitle(current)}（${sequence(s, current)}）将回包。`}</div>}
      <div className="mp-row">
        <span role="status" className={blocked ? 'mp-bad' : 'mp-good'}>{blocked || receipt}</span>
        {!confirm && <button onClick={()=>{pin(); open('forge',item.id);}}><ArtGlyph name="nav_forge"/>铁匠铺</button>}
        {!confirm && current && !removing && <button onClick={()=>{pin(); open('forge',current.id);}}>培养原件</button>}
        {!confirm && !back && <button onClick={() => { pin(); setReceipt(''); open('heroes', hero.id); }}>查看{name}</button>}
        <button disabled={!!blocked} data-action={confirm ? 'confirm' : removing ? 'unequip' : transfer ? 'transfer' : 'equip'}
          className={removing ? '' : 'primary'} onClick={submit}>{confirm ? '确认移交' : action}</button>
        {(confirm || back) && <button data-action="cancel" onClick={back ?? (() => setPreview(undefined))}>{confirm ? '取消移交' : '取消'}</button>}
      </div>
    </div>
  </>;
}

function Items({ s, visible, item, select }: {
  s: Campaign; visible: Gear[]; item?: Gear; select: (id: string) => void;
}) {
  const row = useRef<HTMLButtonElement>(null);
  useEffect(() => { row.current?.scrollIntoView({ block: 'nearest' }); }, [item?.id]);
  const size=50;
  const offset=Math.max(0,Math.floor((item?visible.indexOf(item):0)/size)*size);
  return <>
    <nav aria-label="装备列表">
      {visible.slice(offset,offset+size).map(e => {
        const owner = wearer(s,e);
        const state = owner ? heroName(s.roster,owner.id) : '闲置';
        const description = `${sequence(s,e)} · ${source(s,e)} · ${state} · ${e.locked?'已锁定':'未锁定'}`;
        return <button key={e.id} data-item={e.id} data-quality={e.quality} data-owner={owner?.id ?? ''}
          ref={e===item?row:undefined} aria-pressed={e===item} title={description} onClick={()=>select(e.id)}>
          <GearIcon slot={e.slot} quality={e.quality} size={76}/>
          {e.locked&&<span className="arm-padlock" role="img" aria-label="已锁定"/>}
          <strong>{gearTitle(e)}</strong>
          <small>{qualities[e.quality-1]}品 · 强化 +{e.h??0}</small>
          <small>{state}</small>
        </button>;
      })}
    </nav>
    {visible.length>size && <div className="arm-pages">
      <button disabled={!offset} onClick={()=>select(visible[offset-size].id)}><ArtGlyph name="action_page_prev"/>上一页</button>
      <span>{offset/size+1} / {Math.ceil(visible.length/size)}</span>
      <button disabled={offset+size>=visible.length} onClick={()=>select(visible[offset+size].id)}>下一页<ArtGlyph name="action_page_next"/></button>
    </div>}
  </>;
}

function SlotPicker({ s, hero, slot, close, run, open }: PanelProps & {hero: CampaignHero; slot: Gear['slot']}) {
  const [idle, onlyIdle] = useState(false);
  const [selected, select] = useState('');
  const current = s.gear.find(e => e.id === hero.equipmentIds[slot]);
  const others = s.gear.filter(e => e.slot === slot && e !== current).reverse();
  const free = others.filter(e => !wearer(s, e));
  const visible = idle ? free : free.concat(others.filter(e => wearer(s, e)));
  const item = selected ? visible.find(e => e.id === selected) : visible[0];
  return <div className="arm-layout" data-slot-hero={hero.id} data-slot-type={slot}>
    <div className="arm-index">
      <div className="arm-slot-header">
        <h3>{heroName(s.roster,hero.id)} · {slotNames[slot]}</h3><small>{status(s, hero)}</small>
        <div className="mp-row" role="group" aria-label="穿戴状态">
          {[false, true].map(value => <button key={String(value)} data-slot-filter={value ? 'free' : 'all'}
            aria-pressed={idle === value} onClick={() => { onlyIdle(value); if (value && item && wearer(s, item)) select(''); }}>
            {value ? `仅闲置 ${free.length}` : `全部 ${others.length}`}</button>)}
        </div><small>闲置在前 · 组内新获优先</small>
      </div>
      <Items {...{s, visible, item, select}}/>
    </div>
    <div className="m1-panel-body arm-inspector" data-gear={item?.id} key={item?.id}>
      {item && !s.outcome ? <Comparison key={`${wearer(s, item)?.id}:${current?.id}`} {...{s, hero, item, run, open}} pin={() => select(item.id)} back={close}/>
      : <>
        {item ? <ItemInfo s={s} item={item}/> : <p role="status">{others.length
          ? `暂无闲置${slotNames[slot]}，切换到「全部」可查看其他武将的穿戴。`
          : current ? `只有当前穿戴的${slotNames[slot]}，暂无替换件。` : `尚未获得${slotNames[slot]}，首破敌城可获得装备。`}</p>}
        <div data-current={current?.id ?? ''}><div className="arm-caption">当前穿戴 · {heroName(s.roster,hero.id)}</div>
          {current ? <ItemInfo s={s} item={current}/> : <div className="arm-empty">{slotNames[slot]}槽空闲</div>}
        </div>
        {current&&!s.outcome&&<button onClick={()=>open('forge',current.id)}>铁匠铺</button>}
        {s.outcome ? <p>本局已结束，仅可查看。</p> : <button data-action="cancel" onClick={close}>取消</button>}
      </>}
    </div>
  </div>;
}

export function GearBag(props: PanelProps) {
  if (!props.target.startsWith('slot:')) return <Inventory {...props}/>;
  const [, id, key] = props.target.split(':');
  const slot = slots.find(k => k === key), hero = props.s.heroes[id];
  if (!hero || !slot) return <p className="m1-panel-body">武将或部位已失效，请返回重选。</p>;
  return <SlotPicker {...props} hero={hero} slot={slot}/>;
}

function Inventory({ s, target, run, open }: PanelProps) {
  const [slot, setSlot] = useState('');
  const [quality, setQuality] = useState('');
  const [state, setState] = useState('');
  const [selected, select] = useState(target);
  const [recipient, choose] = useState('');
  const [lo,setLo]=useState(''),[hi,setHi]=useState('');
  const [attr,setAttr]=useState(''),[effect,setEffect]=useState('');
  const [query,setQuery]=useState('');
  function reset(){ setSlot('');setState('');setQuality('');setLo('');setHi('');setAttr('');setEffect('');setQuery('');select(''); }
  const visible=s.gear.filter(e=>(!slot||slot===e.slot)&&(!quality||Number(quality)===e.quality)
    &&(!state || !!wearer(s,e)===(state==='worn'))&&(!lo||e.material>=Number(lo))&&(!hi||e.material<=Number(hi))
    &&(!attr||e.normal.some(a=>a.key===attr))&&(!effect||e.special.some(a=>a.key===effect))
    &&(!query||[gearTitle(e),source(s,e),slotNames[e.slot],...e.normal.map(a=>labels[a.key]),...e.special.map(a=>labels[a.key])].join(' ').includes(query.trim()))).reverse();
  // 离开面板再返回时，已售物只能明确提示失效，不能自动选中另一件同名物。
  const item=selected?s.gear.find(e=>e.id===selected):visible[0];
  const roster=Object.values(s.heroes);
  const hero=s.heroes[recipient]??(item&&wearer(s,item))??roster[0];
  const gems=Object.entries(s.market?.gems??{}).filter(([,count])=>count>0);
  const links=<div className="arm-links">
    {!s.outcome&&<>
      <button onClick={()=>{if(item)select(item.id);open('trade',item?.id);}}><ArtGlyph name="nav_trade"/>商店 · 锁定与出售</button>
      <button onClick={()=>{if(item)select(item.id);open('forge');}}><ArtGlyph name="nav_forge"/>打造装备</button>
    </>}
    <details><summary>闲置宝石 {gems.reduce((sum,[,count])=>sum+count,0)} 颗 · <ShieldCheck size={15} aria-hidden/>保护券 {s.market?.tickets??0} 张</summary>
      {gems.map(([id,count])=>{
        const [key,level]=id.split(':');
        return <small key={id}><GemIcon stat={key}/>{labels[key]}宝石 {level} 级 × {count}</small>;
      })}
    </details>
  </div>;
  if(!s.gear.length)return <div className="m1-panel-body arm-vacant"><div className="arm-empty">{selected?'此件已不在背包。':''}背包暂无装备。击灭敌队、首破、打造或购买均可获得。</div>{links}</div>;
  return <div className="arm-layout">
    <div className="arm-index">
      <div className="arm-filters">
        <label className="arm-query"><input aria-label="搜索装备" placeholder="搜索名称、来源、词条" value={query} onChange={e=>{setQuery(e.target.value);select('');}}/></label>
        <button className="arm-reset" onClick={reset}><ArtGlyph name="action_reset"/>重置</button>
        <select aria-label="部位" value={slot} onChange={e => { setSlot(e.target.value); select(''); }}>
          <option value="">全部部位</option>{slots.map(k => <option key={k} value={k}>{slotNames[k]}</option>)}
        </select>
        <select aria-label="品质" value={quality} onChange={e => { setQuality(e.target.value); select(''); }}>
          <option value="">全部品质</option>{qualities.map((name, i) => <option key={name} value={i + 1}>{name}品</option>)}
        </select>
        <select aria-label="穿戴状态" value={state} onChange={e => { setState(e.target.value); select(''); }}>
          <option value="">全部状态</option><option value="free">未穿戴</option><option value="worn">已穿戴</option>
        </select>
        <details>
          <summary>更多筛选{(lo||hi||attr||effect)?' · 已启用':''}</summary>
          <div>
            <input aria-label="阶级下限" type="number" min={1} placeholder="最低阶" value={lo} onChange={e=>{setLo(e.target.value);select('');}}/>
            <input aria-label="阶级上限" type="number" min={1} placeholder="最高阶" value={hi} onChange={e=>{setHi(e.target.value);select('');}}/>
            <select aria-label="普通属性" value={attr} onChange={e=>{setAttr(e.target.value);select('');}}>
              <option value="">普通属性</option>{normal.map(k=><option key={k} value={k}>{labels[k]}</option>)}
            </select>
            <select aria-label="特殊效果" value={effect} onChange={e=>{setEffect(e.target.value);select('');}}>
              <option value="">特殊效果</option>{special.map(k=><option key={k} value={k}>{labels[k]}</option>)}
            </select>
          </div>
        </details>
        <small>新获优先 · {visible.length} / {s.gear.length} 件</small>
      </div>
      <Items {...{s, visible, item, select}}/>
      {links}
    </div>
    {item ? <div className="m1-panel-body arm-inspector" data-gear={item.id} key={item.id}>
      {!visible.includes(item) && <small>穿戴状态已变，此件不在当前筛选中。</small>}
      {s.outcome ? <><ItemInfo s={s} item={item}/><p>本局已结束，仅可查看。</p></> : !hero ? <>
        <ItemInfo s={s} item={item}/>
        <p>招募武将后可穿戴装备。 <button onClick={() => open('tavern')}>前往酒馆</button></p>
      </> : <>
        <div className="mp-row mp-apart"><h3>选择武将</h3><small>{heroName(s.roster,hero.id)} · {status(s, hero)}</small></div>
        <div className="arm-heroes">{roster.map(g => <button key={g.id} data-recipient={g.id} title={status(s, g)}
          aria-pressed={g === hero} onClick={() => choose(g.id)}><Portrait hero={s.roster[g.templateId]}/>{heroName(s.roster,g.id)}</button>)}</div>
        <Comparison key={hero.id} s={s} hero={hero} item={item} run={run} open={open} pin={() => { select(item.id); choose(hero.id); }}/>
      </>}
    </div> : <p className="m1-panel-body">{selected?'此件已不在背包，请重新选择。':'暂无符合条件的装备，请调整筛选。'}</p>}
  </div>;
}
