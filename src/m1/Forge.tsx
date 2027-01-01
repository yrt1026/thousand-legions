import { useEffect, useRef, useState } from 'react';
import { ShieldCheck } from 'lucide-react';
import type { PanelProps } from './panelsShared';
import type { Campaign, Gear, Gem } from './types';
import { affix, gearTitle, GearIcon, GemIcon, SocketIcon, gemText, heroName, ItemInfo, sequence } from './armoryInfo';
import { enhancedBase, gemBonus, gemKeys, modNames } from './gear';
import { gearTier } from './gearName';
import { colors, rowOdds, slotNames, slots } from './gear.params';
import { craftPrice, gemPrice } from './forge';
import { grades, jumps } from './forge.params';
import { craft, enhance, enhancement, forgeBlock, positive, socket, stock, swapH } from './forgeActions';
import { autoMerge, fusionOdds, idleLevels, manualMerge, planStep, stepMerge, stopMerge, type MergeBatch } from './forgeGems';
import { ArtGlyph } from './ArtGlyph';
import { spendIssue } from './opening';
import { autoForgeCommit, pendingActionSave, unchangedCampaign } from './useCampaign';
import './forge.css';

type Props=Pick<PanelProps,'s'|'open'|'run'>;
type ItemProps=Props & {item:Gear};
const tabs=['打造','强化','强化转移','宝石镶嵌','宝石合成'];
const pct=(x:number)=>`${Number(x.toPrecision(7))}%`;
const ticket=(n:number)=><span className="forge-ticket"><ShieldCheck size={18} aria-hidden/> 保护券 {n} 张</span>;
function Review({label,text,confirm,disabled=false}:{label:string;text:string;confirm:()=>void;disabled?:boolean}){
  const [quote,set]=useState('');
  return quote && quote===text && !disabled ? <div role="alert" className="forge-confirm">
    {quote}<div className="mp-row"><button className="primary" onClick={()=>{set('');confirm();}}><ArtGlyph name="action_confirm"/>确认{label}</button><button onClick={()=>set('')}>取消</button></div>
  </div> : <button className="primary" disabled={disabled} onClick={()=>set(text)}>{label}</button>;
}

export function scheduleForgeStep(s:Campaign,step:()=>void){
  // 首笔仍立即执行，后续从上笔存档结束起计时，不追赶积压的墙钟时间。
  let cancelled=false,timer:ReturnType<typeof setTimeout>|undefined;
  function schedule(){if(!cancelled)timer=setTimeout(step,220);}
  const saving=pendingActionSave(s);
  if(saving)void saving.then(schedule);else schedule();
  return ()=>{cancelled=true;clearTimeout(timer);};
}
/** 每次只排下一笔，切页、后台或被其他面板盖住就停止。清理时不修改存档。 */
function useSteps(s:Campaign,active:boolean,step:()=>void,stop:()=>void){
  const anchor=useRef<HTMLDivElement>(null);
  const clear=useRef<(()=>void)|undefined>(undefined);
  function cancel(){clear.current?.();stop();}
  useEffect(()=>{
    if(!active)return;
    // 慢写期间被另一面板盖住也要停，不能等写完后再判断是否已返回。
    if(document.hidden||anchor.current?.closest('[hidden]')){cancel();return;}
    const hidden=()=>{if(document.hidden)cancel();};
    clear.current=scheduleForgeStep(s,()=>{
      if(!anchor.current||anchor.current.closest('[hidden]')||document.hidden) cancel();
      else step();
    });
    document.addEventListener('visibilitychange',hidden);
    return ()=>{clear.current?.();document.removeEventListener('visibilitychange',hidden);};
  });
  return <div ref={anchor}>{active&&<button className="forge-stop" onClick={cancel}>立即停止</button>}</div>;
}
function PickItem({s,id,choose,skip}:{s:Campaign;id:string;choose:(id:string)=>void;skip?:string}){
  // 武将槽位会原地修改。只在本次渲染建索引，避免每件装备都遍历全体武将。
  const owners=new Map(slots.map(slot=>[slot,new Map<string,string>()]));
  for(const hero of Object.values(s.heroes))for(const slot of slots){
    const item=hero.equipmentIds[slot], byId=owners.get(slot)!;
    if(item&&!byId.has(item))byId.set(item,hero.id);
  }
  return <label>{skip?'互换对象':'培养装备'} <select value={id} onChange={e=>choose(e.target.value)}>
    <option value="" disabled>请选择装备</option>
    {s.gear.map((g,i)=>{
      if(g.id===skip)return null;
      const owner=owners.get(g.slot)!.get(g.id);
      const label=`#${i+1} ${slotNames[g.slot]} · ${gearTitle(g)} · ${colors[g.quality-1]}品 · 强化 +${g.h??0} · ${owner?heroName(s.roster,owner):'闲置'}`;
      return <option key={g.id} value={g.id}>{label}</option>;
    }).reverse()}
  </select></label>;
}
export function Forge({s,open,target,run}:PanelProps){
  const [tab,setTab]=useState(target?1:0);
  const [id,choose]=useState(target||s.gear.at(-1)?.id||'');
  const item=tab===0||tab===4?undefined:s.gear.find(g=>g.id===id), props={s,open,run},issue=forgeBlock(s);
  const blocked=issue||(item?forgeBlock(s,item):'');
  return <div className="m1-panel-body forge-body">
    <div className="forge-head"><nav aria-label="铁匠铺工序">{tabs.map((name,i)=><button key={name} aria-pressed={i===tab} onClick={()=>setTab(i)}>{name}</button>)}</nav>
      <b><ArtGlyph name="resource_gold" size={26}/> 黄金 {s.wallet.gold}　{ticket(s.market!.tickets)}</b>
    </div>
    {issue&&<p className="mp-bad">{issue}</p>}
    {tab===0?<Craft {...props} choose={choose}/>:tab===4?<Gems {...props}/>:<>
      <div className="mp-row forge-pick"><PickItem s={s} id={id} choose={choose}/>
        {item&&<button onClick={()=>open('gear',item.id)}><ArtGlyph name="action_locate"/>定位背包</button>}
      </div>
      {!item?<div className="arm-empty">{id?'此件已不在背包，请重新选择。':'暂无装备，可先打造。'}<button onClick={()=>setTab(0)}>前往打造</button></div>:
        <div key={id} className="forge-split"><ItemInfo s={s} item={item}/><section>
          {!issue&&blocked&&<p className="mp-bad">{blocked}</p>}
          {tab===1?<Enhance {...props} item={item} blocked={blocked}/>:tab===2?<Transfer {...props} item={item}/>:<Sockets {...props} item={item}/>}
        </section></div>}
    </>}
  </div>;
}
function Craft({s,run,open,choose}:Props & {choose:(id:string)=>void}){
  const v=s.rules;
  const [qty,quantity]=useState('1'),[slot,setSlot]=useState<Gear['slot']|''>('');
  const [row,select]=useState<number>();
  const [items,reveal]=useState<Gear[]>([]),[page,show]=useState(0);
  const price=(i:number)=>craftPrice(v,i)*(slot?v['forge.target']:1);
  const count=Number(qty),total=row===undefined?0:price(row)*count;
  const error=!positive(count)?'请填正整数件数':!positive(total)||total>s.wallet.gold?'余额不足，整单未成交':spendIssue(s,total);
  function pay(){
    if(row===undefined)return;
    const expected=s.wallet.gold;
    let results:Gear[]=[];
    if(run(d=>{
      if(d.rules!==v||d.wallet.gold!==expected)throw new Error('价格或余额已变化，请重选');
      results=craft(d,row,count,slot||undefined);
    })) {
      reveal(results);show(0);select(undefined);
      const kept=results.find(g=>g.soldGold===undefined);
      if(kept)choose(kept.id);
    }
  }
  const item=items[page];
  return <div className="forge-split forge-craft">
    <section>
      <h3>选择打造档位</h3>
      <div className="forge-grades">{grades.map((title,i)=><button key={i} aria-pressed={row===i} onClick={()=>select(i)}>
        <span><strong>{title}打造</strong><b><ArtGlyph name="resource_gold"/> {price(i)} 金 / 件</b></span>
        <small>{rowOdds(v,i).replace(/起点 \+(\d+)/, (_,n) => `起点 ${gearTier(Number(n))}`).replace('再升一级','再升一阶')}</small>
      </button>)}</div>
    </section>
    <section>
      <div className="mp-row mp-apart"><h3>指定部位 ×{v['forge.target']}</h3>
        <label>件数 <input type="number" min={1} value={qty} onChange={e=>quantity(e.target.value)}/></label>
      </div>
      <div className="forge-slots">
        <button aria-pressed={!slot} onClick={()=>setSlot('')}><ArtGlyph name="nav_forge" size={50}/>随机部位</button>
        {slots.map(k=><button key={k} aria-label={slotNames[k]} aria-pressed={slot===k} onClick={()=>setSlot(k)}><GearIcon slot={k} size={50}/>{slotNames[k]}</button>)}
      </div>
      <div className="mp-row mp-apart"><span>打造自动出售：{s.market!.policy.forge?'已开':'关闭'}</span>
        <button onClick={()=>open('trade')}>查看出售规则</button>
      </div>
      {row!==undefined?<div className="forge-box" role="status">
        <h3>{grades[row]} · {slot?slotNames[slot]:'随机部位'} × {qty} · 共 {positive(total)?total:'—'} 金</h3>
        {error?<p className="mp-bad">{error}</p>:<p>黄金 {s.wallet.gold} → {s.wallet.gold-total}（未计自动售出）；付款后不可撤销。</p>}
        <div className="mp-row"><button onClick={()=>select(undefined)}>取消</button>
          <button className="primary" disabled={!!(error||forgeBlock(s))} onClick={pay}><ArtGlyph name="action_confirm"/>确认打造</button>
        </div>
      </div>:item?<div className="forge-box" role="status">
        <b>已打造 {items.length} 件 · {colors.map((c,i)=>`${c} ${items.filter(g=>g.quality===i+1).length}`).join(' / ')} · 自动售出 +{items.reduce((n,g)=>n+(g.soldGold??0),0)} 金</b>
        <div className="mp-row"><button disabled={!page} onClick={()=>show(page-1)}>上一件</button>
          <select aria-label="打造结果" value={page} onChange={e=>show(Number(e.target.value))}>
            {items.map((g,i)=><option key={g.id} value={i}>第 {i+1} 件 · {gearTitle(g)} · {colors[g.quality-1]}品{g.soldGold!==undefined?' · 已售':''}</option>)}
          </select><button disabled={page===items.length-1} onClick={()=>show(page+1)}>揭晓下一件</button>
          {s.gear.some(g=>g.id===item.id)&&<button onClick={()=>open('gear',item.id)}>定位背包</button>}
        </div><ItemInfo s={s} item={item}/>
      </div>:<div className="forge-quality">
        <h3>品质与孔位</h3>
        <div>{colors.map((c,i)=><span key={c}><GearIcon slot={slot||'weapon'} quality={i+1} size={60}/>
          {c}品<small>{v[`gear.sockets.${i+1}`]} 孔</small></span>)}</div>
      </div>}
    </section>
  </div>;
}
export function submitEnhance(run:Props['run'],id:string,protect:boolean,budget:number,auto:boolean){
  let result:ReturnType<typeof enhance>|undefined;
  if(run(d=>{
    result=enhance(d,id,protect,budget);
    // 战利品入包时已复制，强化不修改战报中的原件。
    if(auto)return autoForgeCommit;
  }))return result;
}
function Enhance({s,item,run,blocked}:ItemProps & {blocked:string}){
  const v=s.rules,h=item.h??0,{price,chance,risk,down}=enhancement(v,h);
  const [protect,setProtect]=useState(false),[budget,fill]=useState('');
  const [job,set]=useState({budget:0,spent:0,success:0,failed:0,used:0,result:'',reason:'',running:false,rules:v});
  const issue=blocked||(risk&&protect&&!s.market!.tickets?'缺少保护券':price>s.wallet.gold?'黄金不足':spendIssue(s,price));
  const weights=jumps.map(i=>v[`forge.jump.${i}.weight`]);
  const sum=weights.reduce((a,b)=>a+b,0);
  const outcome=(level:number)=>`强化 +${level} · ${affix(enhancedBase(item,v,level))}`;
  const failure=!risk?'原级':protect?'消耗一张保护券免降':`降 ${down} 级`;
  function tick(batch:typeof job){
    const stop=(reason:string)=>set({...batch,running:false,reason});
    if(batch.rules!==v)return stop('规则已变更');
    if(issue)return stop(issue);
    if(batch.spent+price>batch.budget)return stop('剩余预算不足');
    const r=submitEnhance(run,item.id,protect,batch.budget-batch.spent,batch.running);
    if(!r)return stop('本次未成交');
    const next={...batch};
    next.spent+=r.price;
    if(r.used)next.used++;
    if(r.success)next.success++;else next.failed++;
    next.result=`${r.success?'成功':'失败'}：+${r.before} → +${r.after}${r.used?'（保护券免降）':''}`;
    set(next);
  }
  const control=useSteps(s,job.running,()=>tick(job),()=>set({...job,running:false,reason:'已手停'}));
  function start(auto:boolean){
    tick({budget:auto?Number(budget):price,spent:0,success:0,failed:0,used:0,result:'',reason:'',running:auto,rules:v});
  }
  return <>
    <div className="forge-odds"><h3>成功率 {pct(chance)}</h3><b><ArtGlyph name="resource_gold"/> 下次 {price} 金</b></div>
    <small>每次均付费，按新等级重算。仅基础值每级 +{v['forge.gain']}%。</small>
    {chance>0 && <div className="forge-outcomes">
      <b>成功后</b><small>跃升分布</small>
      {jumps.filter(i=>weights[i]>0).map(i=><div key={i}>
        <span>{outcome(h+v[`forge.jump.${i}.levels`])}</span><strong>{pct(weights[i]/sum*100)}</strong>
      </div>)}
    </div>}
    <div className={risk&&!protect?'forge-failure mp-bad':'forge-failure'}>
      {chance===100?'本次必成':`失败：${failure} · ${outcome(risk&&!protect?h-down:h)}`}
    </div>
    <label className="forge-protect"><input type="checkbox" checked={protect} disabled={job.running} onChange={e=>setProtect(e.target.checked)}/> 使用保护券 · 仅实际降级时消耗，危险档缺券先停</label>
    {issue&&!blocked&&<p className="mp-bad">{issue}</p>}
    {!job.running&&<div className="forge-enhance">
      <Review disabled={!!issue} label="单次强化" text={`${gearTitle(item)} · 强化 +${h} · 黄金 ${s.wallet.gold} → ${s.wallet.gold-price}，成功率 ${pct(chance)}${chance<100?'，失败'+failure:''}。`} confirm={()=>start(false)}/>
      <label>金预算 <input type="number" min={1} placeholder="连续强化" value={budget} onChange={e=>fill(e.target.value)}/></label>
      <Review label="连续强化" disabled={!!issue||!positive(Number(budget))||Number(budget)<price}
        text={`${gearTitle(item)} · 强化 +${h} · 余额 ${s.wallet.gold} 金，预算 ${budget} 金，不预扣；${protect?'保护开启':'不使用保护券，可能降级'}。`} confirm={()=>start(true)}/>
    </div>}
    {control}
    {(job.result||job.reason)&&<div role="status" className="forge-box"><b>{job.reason||'本次强化'} · {job.result}</b><br/>已花 {job.spent} 金 · 余预算 {job.budget-job.spent} · 成功 {job.success} / 失败 {job.failed} · 用券 {job.used} 张 · 当前强化 +{h}</div>}
  </>;
}
function Transfer({s,item,run}:ItemProps){
  const [id,choose]=useState(''),[receipt,set]=useState('');
  const other=s.gear.find(e=>e.id===id&&id!==item.id);
  const change=(a:Gear,b:Gear)=>`${gearTitle(a)}（${sequence(s,a)}）：强化 +${a.h??0} → +${b.h??0}，${affix(enhancedBase(a,s.rules))} → ${affix(enhancedBase(a,s.rules,b.h??0))}`;
  return <><h3><ArtGlyph name="action_swap" size={24}/> 免费互换强化</h3><p>不限部位和品质，零级也可。宝石、天生属性及穿戴归属不变。</p>
    <PickItem s={s} id={id} skip={item.id} choose={k=>{choose(k);set('');}}/>
    {s.gear.length<2&&<p>还需另一件装备。</p>}
    {other&&<>
      <div className="forge-swap">{[[item,other],[other,item]].map(([a,b])=><div key={a.id}>
        <GearIcon slot={a.slot} quality={a.quality} size={52}/><span>{change(a,b)}</span>
      </div>)}</div>
      {forgeBlock(s,other)&&<p className="mp-bad">{forgeBlock(s,other)}</p>}
      <button className="primary" disabled={!!(forgeBlock(s,item)||forgeBlock(s,other))} onClick={()=>{
        const text=`已互换 · ${change(item,other)}；${change(other,item)}`;
        if(run(d=>swapH(d,item.id,other.id)))set(text);
      }}><ArtGlyph name="action_confirm"/>确认互换</button>
      <details><summary>互换对象详情</summary><ItemInfo s={s} item={other}/></details></>}
    {receipt&&<p role="status" className="mp-good">{receipt}</p>}
  </>;
}
function Sockets({s,item,run,open}:ItemProps){
  const [receipt,set]=useState('');
  const [pending,stage]=useState<{index:number;gem:Gem|null;previous:Gem|null}>();
  const idle=gemKeys.flatMap(key=>idleLevels(s,key).map(level=>({key,level})));
  const disabled=!!forgeBlock(s,item);
  const id=(g:Gem|null)=>g?`${g.key}:${g.level}`:'';
  function change({index,gem,previous}:NonNullable<typeof pending>){
    if(run(d=>{
      const slot=d.gear.find(g=>g.id===item.id)?.sockets?.[index];
      if(slot===undefined||id(slot)!==id(previous))throw new Error('孔位已变化，请重新选择');
      socket(d,item.id,index,gem);
    }))set(`第 ${index+1} 孔 · ${gem?'已镶嵌'+gemText(gem,s.rules):'已拆回背包'}`);
    stage(undefined);
  }
  return <><h3>宝石镶嵌</h3><p>同类可重复，替换自动返还原石。拆装免费。</p>
    {item.sockets?.map((gem,i)=>{
      const draft=pending?.index===i?pending:undefined;
      const pick=(next:Gem|null)=>{stage({index:i,gem:next,previous:gem});set('');};
      return <div key={i} className="forge-hole">
        <SocketIcon gem={gem} size={48}/>
        <div><b>第 {i+1} 孔 · {gem?gemText(gem,s.rules):'空孔'}</b>
          <div className="mp-row"><select aria-label={`第 ${i+1} 孔镶嵌`} disabled={!idle.length||disabled}
            value={draft?id(draft.gem):''} onChange={e=>pick(idle.find(g=>id(g)===e.target.value)!)}>
            <option value="" disabled>{gem?'替换':'镶嵌'}闲置宝石</option>
            {idle.map(g=><option key={id(g)} value={id(g)}>{gemText(g,s.rules)} ×{stock(s,g.key,g.level)}</option>)}
          </select>
          {gem&&<button disabled={disabled} onClick={()=>pick(null)}>拆下</button>}</div>
          {draft&&<div className="forge-confirm" role="alert">
            <SocketIcon gem={draft.gem}/> {draft.gem?`镶入 ${gemText(draft.gem,s.rules)}`:'拆下后为空孔'}
            {gem&&<small>返还 {gemText(gem,s.rules)}</small>}
            <div className="mp-row"><button onClick={()=>stage(undefined)}>取消</button>
              <button className="primary" disabled={disabled} onClick={()=>change(draft)}>确认{draft.gem?gem?'替换':'镶嵌':'拆下'}</button>
            </div>
          </div>}
        </div>
      </div>;
    })}
    {!item.sockets?.length&&<p>此件无孔。</p>}
    {receipt&&<p className="mp-good" role="status">{receipt}</p>}
    {!idle.length&&<p>暂无闲置宝石。</p>}<button onClick={()=>open('trade')}>商店购买</button>
  </>;
}
export function submitMerge(run:Props['run'],b:MergeBatch){
  if(!run(d=>{
    const serial=d.forgeSerial;
    stepMerge(d,b);
    // 零金、失败和达标末笔也会推进序号。仅停单提示不重复发布整局。
    return serial===d.forgeSerial ? unchangedCampaign : autoForgeCommit;
  }))stopMerge(b,'合成已中断');
}
function Gems({s,run,open}:Props){
  const [key,select]=useState(gemKeys[0]),[amount,budget]=useState(''),[goal,level]=useState(''),[quantity,count]=useState('');
  const [batch,set]=useState<MergeBatch>();
  const [receipt,notify]=useState('');
  const v=s.rules,need=v['forge.merge'],loss=v['forge.loss'],max=v['forge.shopMax'];
  const target=goal?Number(goal):undefined,n=quantity?Number(quantity):undefined,limit=Number(amount);
  const active=!!batch&&!batch.reason,disabled=!!forgeBlock(s);
  const validTarget=target!==undefined&&positive(target)&&target>=2;
  const valid=positive(limit)&&limit<=s.wallet.gold&&(target===undefined||validTarget)&&(n===undefined||(positive(n)&&validTarget));
  const levels=idleLevels(s,key),plan=planStep(s,key,validTarget?target:undefined,levels);
  function execute(b:MergeBatch){
    submitMerge(run,b);
    set({...b});
  }
  const control=useSteps(s,active,()=>execute(batch!),()=>{if(batch){stopMerge(batch);set({...batch});}});
  const price=(g:number)=>`${g} 级 ${gemPrice(v,g)} 金`;
  return <>
    <div className="mp-row forge-pick">
      <label><GemIcon stat={key} size={40}/> 宝石种类 <select disabled={active} value={key} onChange={e=>{select(e.target.value);set(undefined);notify('');}}>
        {gemKeys.map(k=><option key={k} value={k}>{modNames[k]}宝石</option>)}
      </select></label>
      <span>同级同种 {need} 合 1 · 失败损失 {loss} 颗 · 无手续费，不用保护券</span>
      <button disabled={active} onClick={()=>open('trade')}>常驻商店</button>
    </div>
    <div className="forge-split"><section>
      <h3>闲置库存 · 手动合成</h3><p>只取背包，不拆镶嵌，不自动购买。</p>
      {!levels.length&&<p>暂无闲置{modNames[key]}宝石</p>}
      {levels.map(g=>{
        const label=gemText({key,level:g},v),chance=pct(fusionOdds(v,g)),held=stock(s,key,g);
        return <div className="forge-box" key={g}><b><GemIcon stat={key} size={36}/> {label} × {held}</b>
          <p>合至 {g+1} 级 · {affix(gemBonus(key,g+1,v))} · 成功率 {chance}</p>
          <Review disabled={disabled||active||held<need} label={`合成一颗 ${g+1} 级`} text={`消耗 ${label} × ${need}；成功率 ${chance}，失败损失 ${loss} 颗。`}
            confirm={()=>{let msg='';if(run(d=>{const r=manualMerge(d,key,g);msg=r.success?`成功 · ${gemText({key,level:g+1},v)}`:`失败 · 损失 ${g} 级 ${loss} 颗`;}))notify(msg);}}/>
        </div>;
      })}
      {receipt&&<p role="status">{receipt}</p>}
    </section><section>
      <h3>自动合成</h3>
      <p>合至 {v['forge.certain']} 级必成，之后成功率从 {v['forge.chance']}% 每级降 {v['forge.step']} 个百分点，最低 {v['forge.minimum']}%。</p>
      <div className="mp-row">
        <label>黄金预算（必填）<input aria-label="黄金预算" type="number" min={1} max={s.wallet.gold} disabled={active} value={amount} onChange={e=>budget(e.target.value)}/></label>
        <label>目标等级<input type="number" min={2} placeholder="不限" disabled={active} value={goal} onChange={e=>{level(e.target.value);if(Number(e.target.value)<2)count('');}}/></label>
        <label>新合成数量<input type="number" min={1} placeholder="不限" disabled={active||!validTarget} value={quantity} onChange={e=>count(e.target.value)}/></label>
      </div>
      {validTarget?<p>将使用 1～{target!-1} 级闲置{modNames[key]}宝石，合到目标等级后不再往上合。</p>:
        <p className="mp-bad">未指定目标：可能耗用所有等级的闲置{modNames[key]}宝石，包含高阶散石。</p>}
      <details><summary>按需补齐 · 常驻单价</summary>{Array.from({length:max},(_,i)=>price(i+1)).join(' / ')}</details>
      <p>下一组 {plan.level} 级 · 补买 {plan.buy} 颗 / {plan.cost} 金 · 成功率 {pct(plan.chance)}</p>
      {!active&&<Review disabled={disabled||!valid} label="自动合成" text={`余额 ${s.wallet.gold} 金，最多花 ${limit} 金。${modNames[key]}宝石，${target?`合至 ${target} 级，新增 ${n??'不限'} 颗`:'不限等级，可能消耗高阶石'}。切页即停，不自动续扣。`}
        confirm={()=>{notify('');execute(autoMerge(s,key,limit,target,n));}}/>}
      {!valid&&!active&&<small> 请填不超过余额的正整数预算。指定等级至少 2 级，数量须为正整数。</small>}
      {control}
      {batch&&<div className="forge-box" role="status"><b>{batch.reason||'合成中'} · 已花 {batch.spent} 金 · 余预算 {batch.budget-batch.spent}</b>
        <p>成功 {batch.success} / 失败 {batch.failed}　{batch.target&&`目标 ${batch.target} 级：${batch.done} / ${batch.count??'不限'}`}</p>
        <p>库存净变：{Object.entries(batch.delta).map(([g,x])=>`${g} 级 ${x>0?'+':''}${x}`).join(' / ')||'无'}</p>
      </div>}
    </section></div>
  </>;
}
