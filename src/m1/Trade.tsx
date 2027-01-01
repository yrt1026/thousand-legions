import { useEffect, useRef, useState } from 'react';
import { ShieldCheck } from 'lucide-react';
import { ArtGlyph } from './ArtGlyph';
import { hirePrice, spendIssue } from './opening';
import type { PanelProps } from './panelsShared';
import type { Campaign, Gear, Gem } from './types';
import { gemKeys, gemBonus, modNames } from './gear';
import { attributes, colors, normal, special, slots, slotNames } from './gear.params';
import { grades } from './forge.params';
import { gearTitle, GearIcon, GemIcon, ItemInfo, sequence, source } from './armoryInfo';
import {
  confirmTrade, gearValue, gemValue, matches, parseGem, productName, protection, quoteTrade,
  regularPrice, saleDecision, setLock, setPolicy, tradeBlock, validateRule,
  type Offer, type Policy, type Product, type SaleRule, type TradeBill, type TradeOrder,
} from './market';
import './trade.css';

type Preview = (order:TradeOrder)=>void;
type StoreProps = {s:Campaign; preview:Preview};
function effect(s:Campaign,{key,level}:Gem) {
  const amount=gemBonus(key,level,s.rules).value;
  return `${modNames[key]} +${amount}${attributes.some(k=>k===key)?' 点':' 个百分点'}`;
}
function ProductIcon({product,size=60}:{product:Product|Offer;size?:number}) {
  if(product.kind==='gear')return <GearIcon slot={product.item.slot} quality={product.item.quality} size={size}/>;
  if(product.kind==='ticket')return <ShieldCheck size={size} strokeWidth={1.5} aria-hidden/>;
  return <GemIcon stat={product.key} size={size}/>;
}
function Regular({s,preview}:StoreProps) {
  const [key,select]=useState(gemKeys[0]);
  const [level,rank]=useState(1),[quantity,edit]=useState('1');
  const m=s.market!, count=Number(quantity);
  const product:Product=key==='ticket'?{kind:'ticket'}:{kind:'gem',key,level};
  const unit=regularPrice(s.rules,product), total=unit*count;
  const n=product.kind==='gem'?m.gems[`${key}:${level}`]??0:m.tickets;
  const valid=Number.isSafeInteger(total)&&Number.isSafeInteger(count)&&count>0;
  const poor=total>s.wallet.gold;
  const reserve=valid&&!poor?spendIssue(s,total):'';
  const max=Math.floor((s.wallet.gold-(s.hired.length?0:hirePrice(s.rules,0)))/unit);
  return <div className="tr-store">
    <div>
      <h3>常驻商店 · 无限供应</h3>
      <div className="tr-tiles">
        {gemKeys.map(k=><button key={k} aria-pressed={key===k} onClick={()=>select(k)}><GemIcon stat={k} size={56}/>{modNames[k]}</button>)}
        <button aria-pressed={key==='ticket'} onClick={()=>select('ticket')}><ProductIcon product={{kind:'ticket'}} size={56}/>强化保护券</button>
      </div>
    </div>
    <div className="tr-card tr-offer">
      <div className="tr-hero"><ProductIcon product={product} size={94}/>
        <div><h3>{productName(product)}</h3><small>闲置 {n} · 无限供应</small></div>
      </div>
      {product.kind==='gem'?<>
        <p>{effect(s,product)} · 同种可重复镶嵌</p>
        <div className="tr-levels">{Array.from({length:s.rules['forge.shopMax']},(_,i)=><button key={i} aria-pressed={i+1===level}
          onClick={()=>rank(i+1)}>{i+1} 级</button>)}</div>
      </>:<p>勾选保护后，仅在强化失败将要降级时消耗。不可售回。</p>}
      <div className="tr-unit">单价 <b><ArtGlyph name="resource_gold"/> {unit} 金</b></div>
      <div className="mp-row"><label>购买数量 <input type="number" min={1} step={1} value={quantity} onChange={e=>edit(e.target.value)}/></label>
        <button disabled={max<1} onClick={()=>edit(String(max))}>最大</button></div>
      <p className={!valid||poor?'mp-bad':''}>{!valid?'请填写有效正整数':poor?`总价 ${total} 金，还差 ${total-s.wallet.gold} 金`:`总价 ${total} 金 · 余 ${s.wallet.gold-total} 金`}</p>
      {reserve&&<p className="mp-bad">{reserve}</p>}
      <button className="primary" disabled={!valid||poor||!!reserve||!!tradeBlock(s)} onClick={()=>preview({kind:'regular',product,count})}>购买</button>
    </div>
  </div>;
}

function Mystery({s,preview}:StoreProps) {
  const m=s.market!, price=s.rules['market.refresh'];
  const [picked,choose]=useState<number>();
  const active=picked!==undefined&&m.slots[picked]?picked:m.slots.findIndex(Boolean);
  const offer=m.slots[active];
  const issue=offer&&(offer.price>s.wallet.gold?`还差 ${offer.price-s.wallet.gold} 金`:spendIssue(s,offer.price));
  return <div className="tr-store">
    <div>
      <div className="mp-row mp-apart"><h3>神秘商店 · 第 {m.batch} 批</h3>
        <button disabled={!!tradeBlock(s)||price>s.wallet.gold} onClick={()=>preview({kind:'refresh'})}><ArtGlyph name="action_refresh"/>整批刷新 · {price} 金</button></div>
      <p>每格一件，售罄不补。刷新将失去全部未购商品。购买的装备不会自动出售。</p>
      <div className="tr-stock">{m.slots.map((p,index)=>p?<button key={index} aria-pressed={active===index} onClick={()=>choose(index)}>
        <ProductIcon product={p} size={82}/><span>{index+1} · {productName(p)}</span>
        <b><ArtGlyph name="resource_gold"/> {p.price} 金</b>
      </button>:<div key={index} className="tr-empty"><ArtGlyph name="gear_empty" size={82}/>{index+1} · 已售罄</div>)}</div>
    </div>
    {offer?<section className="tr-card tr-offer">
      <h3>第 {active+1} 格 · 锁价 {offer.price} 金</h3>
      {offer.kind==='gear'?<><small>{grades[offer.row]}打造行</small><ItemInfo s={s} item={offer.item}/></>:<>
        <div className="tr-hero"><ProductIcon product={offer} size={96}/><h3>{productName(offer)}</h3></div>
        <p>{offer.kind==='gem'?`${effect(s,offer)} · 闲置 ${m.gems[`${offer.key}:${offer.level}`]??0}`:`强化失败时免一次降级 · 库存 ${m.tickets}`}</p>
      </>}
      {issue?<p className="mp-bad">{issue}</p>:<p>黄金 {s.wallet.gold} → {s.wallet.gold-offer.price}</p>}
      <button className="primary" disabled={!!tradeBlock(s)||!!issue} onClick={()=>preview({kind:'secret',index:active})}>购买 · {offer.price} 金</button>
    </section>:<div className="arm-empty">本批已售罄</div>}
  </div>;
}

const fields={quality:colors.map((name,i)=>[i+1,name] as const),slot:slots.map(k=>[k,slotNames[k]] as const),
  normal:normal.map(k=>[k,modNames[k]] as const),special:special.map(k=>[k,modNames[k]] as const)};
const labels={quality:'品质',slot:'部位',normal:'普通属性',special:'特效'};
const limits={min:'阶级下限',max:'阶级上限',repeats:'同属性最少重复',fewest:'特效最少',most:'特效最多'};
function RuleFields({rule,edit}:{rule:SaleRule;edit:(r:SaleRule)=>void}) {
  return <div className="tr-fields">
    {(Object.keys(fields) as (keyof typeof fields)[]).map(k=><div key={k} className="tr-options">
      <b>{labels[k]}</b>{fields[k].map(([id,name])=>{
        const set=new Set<string|number>(rule[k]);
        return <button key={id} aria-pressed={set.has(id)} onClick={()=>{
          if(set.has(id)) set.delete(id); else set.add(id);
          edit({...rule,[k]:set.size?[...set]:undefined,...(k==='normal'&&!set.size?{repeats:undefined}:{})});
        }}>{name}</button>;
      })}
    </div>)}
    <div className="tr-options">{(Object.keys(limits) as (keyof typeof limits)[]).map(k=><label key={k}>{limits[k]}
      <input type="number" placeholder="不限" disabled={k==='repeats'&&!rule.normal} min={k==='fewest'||k==='most'?0:1}
        value={rule[k]??''} onChange={e=>edit({...rule,[k]:e.target.value===''?undefined:Number(e.target.value)})}/></label>)}</div>
  </div>;
}
function describeRule(r:SaleRule) {
  return [...(Object.keys(fields) as (keyof typeof fields)[]).map(k=>{
    const set=new Set<string|number>(r[k]);
    return fields[k].filter(([id])=>set.has(id)).map(([,name])=>name).join(' / ');
  }),...(Object.keys(limits) as (keyof typeof limits)[]).map(k=>r[k]!==undefined?`${limits[k]} ${r[k]}`:'')].filter(Boolean).join(' · ')||'尚未选择条件';
}
function ruleError(r:SaleRule) {
  try {validateRule(r);return '';}
  catch(e) {return (e as Error).message;}
}
function itemTitle(g:Gear) {return `${colors[g.quality-1]}品 ${gearTitle(g)} · ${slotNames[g.slot]}`;}
function Auto({s,run}:PanelProps) {
  const [draft,update]=useState<Policy>(()=>structuredClone(s.market!.policy));
  const [report,show]=useState(false);
  const error=[...draft.keep,...draft.sell].map(ruleError).find(Boolean);
  const changed=JSON.stringify(draft)!==JSON.stringify(s.market!.policy);
  const results=report&&!error?s.gear.map(g=>({g,status:saleDecision(s,g,draft)})):[];
  return <>
    <h3>自动出售 · 仅限确认后新获得的装备</h3>
    <p>已有库存、购买物与宝石不参与。保护优先于保留，保留优先于出售。自动售出不可撤销。</p>
    <div className="mp-row">{(['battle','forge'] as const).map(k=><label key={k}>
      <input type="checkbox" checked={draft[k]} onChange={e=>update({...draft,[k]:e.target.checked})}/>{k==='battle'?'战斗结算':'打造产物'}</label>)}</div>
    <p>组内任一条符合即可；单条内各字段须同时符合，同字段多选取其一。区间含端点，留空不限。</p>
    {(['keep','sell'] as const).map(group=>{
      const name=group==='keep'?'保留':'出售';
      return <section className="tr-card" key={group}>
        <div className="mp-row mp-apart"><h3>{name}条件 · {draft[group].length} 条</h3>
          <button onClick={()=>update({...draft,[group]:[...draft[group],{}]})}><ArtGlyph name="action_add"/>添加{name}规则</button></div>
        {draft[group].map((r,i)=><details key={i} open>
          <summary>{name} {i+1} · {describeRule(r)}</summary>
          <RuleFields rule={r} edit={next=>update({...draft,[group]:draft[group].map((old,j)=>j===i?next:old)})}/>
          <button onClick={()=>update({...draft,[group]:draft[group].filter((_,j)=>j!==i)})}><ArtGlyph name="action_delete"/>删除此条</button>
        </details>)}
      </section>;
    })}
    <div className="mp-row tr-dock"><button disabled={!!error} onClick={()=>show(!report)}>{report?'收起预览':'背包预览'}</button>
      <button disabled={!changed} onClick={()=>update(structuredClone(s.market!.policy))}>取消改动</button>
      <button className="primary" disabled={!!error||!changed||!!tradeBlock(s)} onClick={()=>run(t=>setPolicy(t,draft))}>确认配置</button>
      <span className={error?'mp-bad':''}>{error|| (changed?'草稿尚未生效':'配置已生效')}</span></div>
    {report&&!error&&<><p>只预览匹配，不出售库存。匹配出售 {results.filter(x=>x.status==='出售').length} / {results.length} 件。</p>
      <div className="mp-effects">{results.map(({g,status})=><div key={g.id}><b>{status}</b>　{itemTitle(g)}　{protection(s,g)}</div>)}</div></>}
  </>;
}

function Sell({s,target,run,preview}:PanelProps & {preview:Preview}) {
  const [selected,choose]=useState(()=>new Set(target&&s.gear.some(g=>g.id===target)?[target]:[]));
  const [quantities,edit]=useState<Record<string,string>>({});
  const [filter,setFilter]=useState<SaleRule>({}), [page,jump]=useState(0);
  const error=Object.values(filter).some(x=>x!==undefined)?ruleError(filter):'';
  const filtered=s.gear.filter(g=>matches(g,filter)).reverse();
  const i=filtered.findIndex(g=>g.id===target);
  if(i>0) filtered.unshift(...filtered.splice(i,1));
  const size=25, index=Math.min(page,Math.max(0,Math.ceil(filtered.length/size)-1));
  const list=filtered.slice(index*size,(index+1)*size);
  const bag=s.market!.gems;
  const gems=Object.fromEntries(Object.entries(quantities).filter(([,v])=>v!=='').map(([k,v])=>[k,Number(v)]));
  const blocked=!!tradeBlock(s);
  const order:TradeOrder={kind:'sell',ids:[...selected],gems};
  let quote:TradeBill|undefined, problem='';
  if(!blocked&&(selected.size||Object.keys(gems).length)) {
    try {quote=quoteTrade(s,order);}
    catch(e){problem=(e as Error).message;}
  }
  return <div className="tr-sale">
    <div className="tr-wares">
      <div className="mp-row"><h3>装备 · {filtered.length} / {s.gear.length}</h3>
        <button onClick={()=>choose(new Set([...selected,...filtered.map(g=>g.id)]))} disabled={!filtered.length||!!error}>勾选筛选结果</button>
        <button onClick={()=>{choose(new Set());edit({});}}>清空勾选</button></div>
      <details><summary><ArtGlyph name="action_filter"/> 筛选 · {describeRule(filter)}</summary><RuleFields rule={filter} edit={r=>{setFilter(r);jump(0);}}/>
        <button onClick={()=>{setFilter({});jump(0);}}>清除筛选</button> <span className="mp-bad">{error}</span></details>
      <p>锁定、穿戴、强化或镶嵌中的装备会排除。需先解锁、卸下、互换强化或拆石。</p>
      {list.map(g=>{
        const why=protection(s,g);
        return <article key={g.id} className="tr-item" data-trade-item={g.id}>
          <div className="mp-row"><label><input type="checkbox" checked={selected.has(g.id)} onChange={e=>{
            const next=new Set(selected); if(e.target.checked) next.add(g.id); else next.delete(g.id); choose(next);
          }}/><GearIcon slot={g.slot} quality={g.quality} size={56}/>
            <span data-quality={g.quality}><strong>{itemTitle(g)}</strong>
              <small>{sequence(s,g)} · {source(s,g)} · {why||'闲置'}</small>
            </span></label>
            <b>{gearValue(s.rules,g)} 金</b>
            <button disabled={blocked} onClick={()=>run(t=>setLock(t,g.id,!g.locked))}>{g.locked?<><ArtGlyph name="action_unlock"/>解锁</>:<><ArtGlyph name="action_lock"/>锁定</>}</button>
            <button disabled={blocked||!!why} onClick={()=>preview({kind:'sell',ids:[g.id],gems:{}})}>单卖</button>
          </div><details><summary>装备详情</summary><ItemInfo s={s} item={g}/></details>
        </article>;
      })}
      {!list.length&&<p>没有符合条件的装备</p>}
      {filtered.length>size&&<div className="mp-row"><button disabled={!index} onClick={()=>jump(index-1)}>上一页</button>
        {index+1} / {Math.ceil(filtered.length/size)}<button disabled={(index+1)*size>=filtered.length} onClick={()=>jump(index+1)}>下一页</button></div>}
    </div>
    <div className="tr-stones"><h3>闲置宝石</h3>
      {!Object.keys(bag).length&&<p>没有闲置宝石。保护券不可出售。</p>}
      {Object.entries(bag).map(([id,n])=>{
        const gem=parseGem(id), name=productName({kind:'gem',...gem});
        return <div className="mp-row tr-item" key={id}><GemIcon stat={gem.key} size={38}/>{name} ×{n} <b>每颗 {gemValue(s.rules,gem.level)} 金</b>
          <label>卖出 <input aria-label={`出售${name}数量`} type="number" min={1} max={n} placeholder="未选" value={quantities[id]??''}
            onChange={e=>edit({...quantities,[id]:e.target.value})}/></label>
          <button onClick={()=>edit({...quantities,[id]:String(n)})}>全选</button>
          <button disabled={blocked} onClick={()=>preview({kind:'sell',ids:[],gems:{[id]:1}})}>单卖</button></div>;
      })}
    </div>
    <div className="mp-row mp-apart tr-dock">
      <span>已选装备 {selected.size} 件 · 宝石 {Object.keys(gems).length} 组</span>
      <span role="status" className={problem?'mp-bad':''}>{problem||quote&&`可售 ${quote.count} 件 · 排除 ${quote.excluded.length} 件 · 共 +${quote.delta} 金`}</span>
      <button className="primary" disabled={blocked||!quote} onClick={()=>preview(order)}>复核出售</button>
    </div>
  </div>;
}

function Review({s,bill,cancel,commit}:{s:Campaign;bill:TradeBill;cancel:()=>void;commit:()=>void}) {
  const ref=useRef<HTMLDialogElement>(null);
  useEffect(()=>{const d=ref.current!;d.showModal();return ()=>d.close();},[]);
  const {order,gold,delta,count,lines,excluded}=bill;
  const sale=order.kind==='sell',label=sale?'出售':order.kind==='refresh'?'刷新':'购买';
  const product=order.kind==='regular'?order.product:order.kind==='secret'?s.market!.slots[order.index]:null;
  // 复核按报价顺序列出背包序号，同名件不靠名称猜测归属。
  const indices=new Map(sale?s.gear.map((g,i)=>[g.id,i+1] as const):[]);
  const selling=new Set(bill.sold);
  const held=order.kind==='sell'?order.ids.filter(id=>!selling.has(id)):[];
  const prefix=(id:string)=>indices.has(id)?`第 ${indices.get(id)} 件 · `:'';
  return <dialog ref={ref} className="tr-review" aria-label="交易确认" onCancel={cancel}>
    <h3>{label}复核 {sale&&`· 可售 ${count} 件`}</h3>
    {product&&<ProductIcon product={product} size={72}/>}
    <div className="mp-effects">{lines.map((text,i)=><p key={i}>{prefix(bill.sold[i])}{text}</p>)}</div>
    {!!excluded.length&&<details open><summary>排除 {excluded.length} 件</summary><div className="mp-effects">
      {excluded.map((text,i)=><div key={i}>{prefix(held[i])}{text}</div>)}</div></details>}
    <p className="tr-total"><ArtGlyph name="resource_gold"/> 总计 <b>{delta>0?'+':''}{delta} 金</b>　黄金 {gold} → {gold+delta}</p>
    {sale&&<p className="mp-bad">已售物品无法撤销。</p>}
    <div className="mp-row"><button onClick={cancel}>取消</button>
      <button className={sale?'danger':'primary'} disabled={gold+delta<0||(sale&&!count)} onClick={commit}><ArtGlyph name="action_confirm"/>确认{label}</button></div>
  </dialog>;
}

const tabs=['常驻商店','神秘商店','出售','自动出售'];
export function Trade(props:PanelProps) {
  const {s,target,run,open}=props;
  const [tab,select]=useState(target?2:0), [bill,review]=useState<TradeBill>();
  const [note,notify]=useState(''), [serial,reset]=useState(0);
  const preview:Preview=order=>{
    try {review(quoteTrade(s,order));notify('');}
    catch(e) {notify((e as Error).message);}
  };
  function commit() {
    if (!bill) return;
    if (run(d=>confirmTrade(d,bill))) {
      if(bill.order.kind==='sell') reset(n=>n+1);
      notify(`${bill.order.kind==='refresh'?'已刷新':bill.order.kind==='sell'?`已售出 ${bill.count} 件`:`已购买 ${bill.count} 件`} · 黄金 ${bill.delta>0?'+':''}${bill.delta}`);
    } else notify('交易失败，请复核库存及余额');
    review(undefined);
  }
  return <div className="m1-panel-body tr-body">
    <div className="tr-head"><div className="mp-row mp-apart">
      <div className="mp-row"><h3><ArtGlyph name="resource_gold" size={24}/> 黄金 {s.wallet.gold}</h3><span><ShieldCheck size={16}/> 保护券 {s.market!.tickets}</span></div>
      <div className="mp-row"><button onClick={()=>open('exchange')} disabled={!!s.outcome}><ArtGlyph name="nav_exchange"/>军需调配</button><button onClick={()=>open('forge')}><ArtGlyph name="nav_forge"/>铁匠铺</button></div>
    </div><nav>{tabs.map((name,i)=><button key={name} aria-pressed={tab===i} onClick={()=>{select(i);notify('');}}>{name}</button>)}</nav>
      <div role="status" className={tradeBlock(s)||!note.startsWith('已')?'mp-bad':'mp-good'}>{tradeBlock(s)||note}</div>
    </div>
    <div className="tr-content" key={tab}>{tab===0?<Regular s={s} preview={preview}/>:tab===1?<Mystery s={s} key={s.market!.batch} preview={preview}/>:tab===2?
      <Sell {...props} key={serial} preview={preview}/>:<Auto {...props}/>}</div>
    {bill&&<Review s={s} bill={bill} cancel={()=>review(undefined)} commit={commit}/>}
  </div>;
}
