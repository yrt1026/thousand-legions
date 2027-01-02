import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { eventText, identity, layout, scene, type Event, type Model, type Unit } from './m2Field';
import { heroName } from './armoryInfo';
import { templateId } from './heroIdentity';
import { type Art, enemyUrl, loadArt, paintTerrain, substitutes } from './m2Terrain';
import { drawUnits, type Hit } from './m2Units';
import { playBattleSounds } from './m2Sound';
import type { Roster } from './roster';
import type { GridPos } from '../types/combat';
import { MiniFace } from './panelsShared';
import { ArtGlyph } from './ArtGlyph';
import { actionName, actionSummary, eliteInfo, follow, hold, IMPACT, indexUnits, schedule, strength,
  type Bookmark, type CameraMode, type Lens, type Turn } from './battleView';
import './m2Battle.css';

export function battleName(u:Pick<Unit,'side'|'generalId'|'templateId'|'name'>, heroes?:Roster) {
  const id = u.generalId ?? u.templateId;
  return u.side==='attacker' && id && heroes?.[templateId(id)] ? heroName(heroes,id) : u.name;
}

export function battleIdentity(u:Unit, heroes?:Roster) {
  return identity({...u, name:battleName(u,heroes)});
}

function context(canvas:HTMLCanvasElement,w:number,h:number) {
  const dpr=Math.min(2,Math.max(1.5,window.devicePixelRatio));
  const x=Math.round(w*dpr),y=Math.round(h*dpr);
  if(canvas.width!==x || canvas.height!==y) { canvas.width=x; canvas.height=y; }
  const c=canvas.getContext('2d')!;
  c.setTransform(dpr,0,0,dpr,0,0);
  return c;
}

type Memory=Lens & Bookmark;
export type BattleFrame = ReturnType<typeof useBattleFrame>;
type Props={
  model:Model; title:string; inspect:(uid:string)=>void; focus?:Event; heroes?:Roster;
  owners?:string[]; memory?:Memory; rules?:Record<string,number>; locate?:(e:Event)=>void;
  save?:()=>void; onDone?:()=>void; frame?:BattleFrame;
};

function Strip({turns,byId,heroes,inspect}:{turns:Turn[];byId:Map<string,Unit>; heroes?:Roster; inspect:(id:string)=>void}) {
  return <div className="mv-turns" role="group" aria-label="当前与后续五项">
    <b>行动序</b>
    {turns.slice(0,6).map((t,i)=>{
      const u=byId.get(t.uid), hero=u?.side==='attacker' && u.generalId && heroes?.[templateId(u.generalId)];
      const name=u?battleName(u,heroes):'离场';
      return <button key={`${t.uid}:${i}`} disabled={!u} onClick={()=>inspect(t.uid)} aria-current={i===0} data-turn={t.uid}>
        {hero?<MiniFace hero={hero} name={name}/>:u?.side==='defender' && <img src={enemyUrl(u.category)} alt="" style={{objectFit:'contain'}}/>}
        <span><strong className={hero?'mp-good':'mp-bad'}>{t.ordinary?`敌军 ×${t.teams}`:name}</strong>
          <small>{t.round}轮 {t.tag} {u?.elite && `精英·${u.elite}`}</small></span>
      </button>;
    })}
    {!turns.length && <small>本轮行动结束</small>}
  </div>;
}

function useMotion(m:Model,memory:Memory,onDone?:()=>void) {
  const {field,rate,round,events}=m,last=events.at(-1);
  const speed=rate||memory.rate||1;
  const plan=useMemo(()=>schedule(events,[...m.units,...(m.previous??[])],speed),[field,round,last,speed]);
  const finish=useRef(onDone); finish.current=onDone;
  const [progress,seek]=useState(memory.round===round?memory.progress??(rate?0:1):rate?0:1);
  const prior=useRef(last);
  useLayoutEffect(()=>{
    const appended=memory.round===round && prior.current!==last && prior.current;
    const start=appended?events.indexOf(appended)+1:0;
    const offset=plan.slots.find(s=>s.index>=start)?.start??0;
    const p=memory.round!==round || appended ? (rate?offset/plan.ms:1) : memory.progress??(rate?0:1);
    prior.current=last;
    memory.round=round;
    memory.progress=p;
    seek(p);
    if(!rate) return;
    memory.rate=rate as Memory['rate'];
    const began=performance.now()-p*plan.ms;
    const live='roundAccumulatorDays' in field && typeof field.roundAccumulatorDays==='number';
    const budget=live?Math.max(0,(('m3Rules' in field?(field as import('../types/combat').CityBattleSession).m3Rules?.['combat.roundDays']:undefined)??.25)-Number(field.roundAccumulatorDays))*3000:0;
    const release=hold(field,live && rate===1 && events.length?(1-p)*plan.ms-budget+75:0);
    let ticket=0;
    const tick=()=>{
      const q=Math.min(1,(performance.now()-began)/plan.ms);
      memory.progress=q;
      seek(q);
      if(q<1) ticket=requestAnimationFrame(tick);
      else finish.current?.();
    };
    if(events.length || finish.current) ticket=requestAnimationFrame(tick);
    return ()=>{release();cancelAnimationFrame(ticket);};
  },[plan,rate,memory]);
  const elapsed=progress*plan.ms;
  let i=0;
  while(i+1<plan.slots.length && plan.slots[i+1].start<=elapsed) i++;
  const slot=plan.slots[i];
  const t=!slot?1:Math.min(1,(elapsed-slot.start)/Math.max(1,slot.ms));
  return {slot,t,plan,finished:progress>=1};
}

export function useBattleFrame(m:Model,memory:Memory,focus?:Event,onDone?:()=>void) {
  const {field,rate,events}=m;
  const {slot,t,plan,finished}=useMotion(m,memory,onDone);
  const index=focus?events.indexOf(focus):slot?.index??-1;
  const current=events[index], phase=focus?.65:t;
  const animate=!!current && (!!focus || !finished);
  const moment=current?.action==='move'?phase:phase<IMPACT?0:phase>.75?.8:.5;
  const cache=useMemo(()=>({}),[field,m.round,events,events.length,events.at(-1),m.previous,m.units,m.roster]);
  const snapshot=useMemo(()=>animate?scene({...m,rate:focus?0:rate},[current],.01,moment,cache):m,
    [m,current,animate,moment,focus,rate,cache]);
  return {slot,t,plan,finished,index,current,phase,animate,moment,snapshot};
}

function BattlefieldStandalone(props:Props) {
  const fallback=useRef<Memory>({mode:'auto',ids:[]});
  const memory=props.memory??fallback.current;
  const frame=useBattleFrame(props.model,memory,props.focus,props.onDone);
  return <BattlefieldView {...props} memory={memory} frame={frame}/>;
}

export function Battlefield(props:Props) {
  if(props.frame) return <BattlefieldView {...props} frame={props.frame}/>;
  return <BattlefieldStandalone {...props}/>;
}

function BattlefieldView({model:m,title,inspect,focus,heroes,owners,memory:given,locate,save,rules,frame}:Props & {frame:BattleFrame}) {
  const fallback=useRef<Memory>({mode:'auto',ids:[]});
  const memory=given??fallback.current;
  const terrain=useRef<HTMLCanvasElement>(null),board=useRef<HTMLCanvasElement>(null);
  const hits=useRef<Hit[]>([]), drag=useRef<{x:number;y:number;center:GridPos;moved:boolean}|undefined>(undefined);
  const [art,update]=useState<Art>({}), [[w,h],resize]=useState([0,0]);
  const [,redraw]=useState(0);
  const {field,rate,events}=m;
  const {slot,plan,finished,index,current,phase,animate,snapshot}=frame;
  const byId=useMemo(()=>{
    const lookup=indexUnits(m.units,m.previous,m.waiting);
    for(const line of m.roster??[]) if(!lookup.has(line.uid)) lookup.set(line.uid,{...line,count:line.initialCount,maxCount:line.initialCount,col:-1,row:-1});
    return lookup;
  },[m.units,m.previous,m.waiting,m.roster]);
  const turn=focus?plan.turns.findIndex(t=>index>=t.start && index<=t.end):slot?.turn??0;
  const turns=useMemo(()=>(finished && !focus && m.preview?.length?[]:plan.turns.slice(turn,turn+6)).concat(m.preview??[]),[finished,focus,m.preview,plan,turn]);
  const actor=animate?snapshot.units.find(u=>u.uid===current.actorUid):undefined;
  const chosen=snapshot.units.find(u=>u.uid===m.selected);
  const ally=snapshot.units.find(u=>u.side==='attacker');
  const known=useMemo(()=>owners??Array.from(new Set((m.roster??m.units)
    .flatMap(u=>u.side==='attacker' && u.generalId?[u.generalId]:[]))),[owners,m.roster,m.units]);
  // 关注名单包含留守武将；只为本场真实参战、候入和增援模板取图。
  const participants=useMemo(()=>{
    const ids=new Set<string>();
    for(const u of m.roster??m.units) if(u.side==='attacker' && u.generalId) ids.add(templateId(u.generalId));
    return [...ids].sort().join(',');
  },[m.roster,m.roster?.length,m.units]);
  const watching=memory.mode==='watch';
  const absent=watching && !snapshot.units.some(u=>u.side==='attacker' && memory.ids.includes(u.generalId??''));
  const fit=layout(field,w,h);
  const zoom=Math.max(1,Math.min(90/fit.ch,memory.zoom??54/fit.ch));
  const initial=memory.mode==='auto'?ally:undefined;
  const center=follow(memory,actor,rate)??initial??{col:(field.cols-1)/2,row:(field.rows-1)/2};
  const v=layout(field,w,h,{center,zoom});
  function adjust(values:Partial<Lens>,commit=true){
    Object.assign(memory,values);redraw(n=>n+1);if(commit) save?.();
  }
  const changeZoom=(factor:number)=>adjust({zoom:Math.max(1,Math.min(90/fit.ch,zoom*factor))});
  const pin=(uid:string)=>{
    const u=byId.get(uid);
    if(u && u.col>=0) adjust({mode:'free',center:{col:u.col,row:u.row}},false);
    inspect(uid);
  };
  useEffect(()=>{
    let alive=true;
    void loadArt(!!field.isLuoyang,heroes,participants.split(',').filter(Boolean)).then(a=>{if(alive) update(a);});
    return ()=>{alive=false;};
  },[field.isLuoyang,heroes,participants]);
  useEffect(()=>{
    const observer=new ResizeObserver(([entry])=>{
      const {width,height}=entry.contentRect;
      if(width && height) resize([width,height]);
    });
    observer.observe(board.current!);
    return ()=>observer.disconnect();
  },[]);
  useLayoutEffect(()=>{
    if(w<100 || h<100) return;
    paintTerrain(context(terrain.current!,w,h),v,field,art);
  },[field,w,h,art,v.left,v.top,v.cw,v.ch]);
  const numbers=useMemo(()=>{
    const nums=new Map<string,number>();
    m.order?.forEach((id,i)=>{if(!nums.has(id))nums.set(id,i+1);}); return nums;
  },[m.order]);
  const heard=useMemo(()=>new Set<Event>(),[field,m.round]);
  useLayoutEffect(()=>{
    if(w<100 || h<100) return;
    memory.center={col:center.col,row:center.row};
    const c=context(board.current!,w,h);
    const reduce=window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const shot=animate?{event:current,t:reduce?.65:phase}:undefined;
    if(animate && rate && !document.hidden && phase>=IMPACT && !heard.has(current)) playBattleSounds([current],heard,rate,.1,true);
    hits.current=drawUnits(c,v,{...snapshot,shot,numbers},art,[],1,u=>battleName(u,heroes),heroes);
  },[snapshot,art,w,h,v.left,v.top,zoom,phase,heroes,animate,current,numbers]);
  const note=substitutes(art);
  const boardLabel=useMemo(()=>{
    const names=field.entrances.map(e=>`${e.label}·${e.fromCityName}`);
    const accessible=snapshot.units.length>80?[...snapshot.units.filter(u=>u.side==='attacker').slice(0,20),...(chosen?[chosen]:[])]:snapshot.units;
    return [title,...names,`场上${snapshot.units.length}队`,...accessible.map(u=>battleIdentity(u,heroes))].join('；');
  },[title,field,snapshot.units,chosen,heroes]);
  const summary=current && (phase>=IMPACT || finished) ? actionSummary(events,index) : current && `${current.actorName} · ${actionName(current)} · 蓄势`;
  const highlight=actor??chosen??ally;
  const activeElite=highlight?.elite;
  return <div className="mv-stage">
    <Strip turns={turns} heroes={heroes} inspect={pin} byId={byId}/>
    <div className="mv-camera">
      {([['auto','自动跟随'],['free','自由'],['watch','重点关注']] as [CameraMode,string][]).map(([mode,label])=>
        <button key={mode} aria-pressed={memory.mode===mode} onClick={()=>adjust({mode})}>{label}</button>)}
      <details><summary>名单 · {memory.ids.length}</summary><div>
        {known.map(id=>heroes?.[templateId(id)] && <label key={id}><input type="checkbox" value={id} checked={memory.ids.includes(id)} onChange={e=>adjust({ids:e.target.checked?[...memory.ids,id]:memory.ids.filter(x=>x!==id)})}/>{heroName(heroes,id)}</label>)}
      </div></details>
      <button aria-label="缩小战场" onClick={()=>changeZoom(.75)}><ArtGlyph name="action_minus" size={17}/></button>
      <button aria-label="放大战场" onClick={()=>changeZoom(4/3)}><ArtGlyph name="action_plus" size={17}/></button>
      <button onClick={()=>adjust({zoom:1,mode:'free'})}><ArtGlyph name="action_fit" size={17}/>全览</button>
      <small>{absent?`${memory.ids.length?'关注者未参战':'未选关注者'} · 自由视野`:highlight?`${battleName(highlight,heroes)}　${strength(highlight)}`:'拖动切换自由视野'}</small>
    </div>
    <div className="m2-field">
      <canvas aria-hidden="true" ref={terrain}/>
      <canvas ref={board} aria-label={boardLabel}
        onWheel={e=>changeZoom(e.deltaY>0?.85:1/.85)}
        onPointerDown={e=>{
          e.currentTarget.setPointerCapture(e.pointerId);
          drag.current={x:e.clientX,y:e.clientY,moved:false,center:{col:(w/2-v.left)/v.cw-.5,row:(h/2-v.top)/v.ch-.5}};
        }} onPointerMove={e=>{
          const d=drag.current;if(!d)return;
          const x=e.clientX-d.x,y=e.clientY-d.y;
          if(!d.moved && Math.hypot(x,y)<4)return;
          d.moved=true;
          adjust({mode:'free',center:{col:Math.max(0,Math.min(field.cols-1,d.center.col-x/v.cw)),row:Math.max(0,Math.min(field.rows-1,d.center.row-y/v.ch))}},false);
        }} onPointerCancel={()=>{drag.current=undefined;}}
        onPointerUp={e=>{
          const moved=drag.current?.moved; drag.current=undefined;
          if(moved) {save?.();return;}
          const {left,top}=e.currentTarget.getBoundingClientRect();
          const hit=hits.current.find(b=>Math.abs(b.x-e.clientX+left)<b.w/2 && Math.abs(b.y-e.clientY+top)<b.h/2);
          if(hit) inspect(hit.uid);
        }}/>
      {activeElite && <span className="mv-elite">{eliteInfo(activeElite,rules)}</span>}
      {note && <span className="m2-substitute">占位 · {note}</span>}
    </div>
    <button className="mv-recap" data-recap={current?.actorUid} disabled={!current||!locate} title="暂停并定位此项" onClick={()=>locate?.(current)}>
      {current && <ArtGlyph name={current.side==='attacker'?'hud_flag_ally':'hud_flag_defender'} size={29}/>}
      <b>{focus?'检视':current?'行动小结':'列阵'}</b><span>{summary||'拖动平移 · 滚轮缩放 · 点选部队检视'}</span>
    </button>
  </div>;
}

export function Chronicle({events,focus,onFocus,round,lines,strategyLog}: {
  events:Event[]; focus?:Event; onFocus:(e:Event)=>void;
  round:number; lines:{effects?:string[]}[]; strategyLog?:string[];
}) {
  const [page,selectPage]=useState(0);
  const total=Math.max(1,Math.ceil(events.length/32));
  const current=Math.min(page,total-1), end=events.length-current*32;
  const visible=events.slice(Math.max(end-32,0),end).reverse();
  const messages=visible.map(eventText);
  useEffect(()=>{ selectPage(0); },[round]);
  // 轻装、仅移动时的神行等可能只有战绩。按真实轮号逐笔核销已展示的记录，
  // 补记不伪装成可定位的棋盘动作，也不把同名或相同数值的多次触发合并。
  let shown = (total===1?messages:events.filter(e=>e.side==='attacker').map(e=>e.message)).join('\n');
  const extra: string[] = [];
  for (const line of lines) for (const effect of line.effects ?? []) {
    if (!effect.startsWith(`第${round}轮 `)) continue;
    if (shown.includes(effect)) shown = shown.replace(effect, '\n');
    else extra.push(effect);
  }
  return <div className="mp-log m2-log" aria-label="战况记录">
    {extra.map((entry,i)=><div key={`effect-${i}`} data-round-effect={round} className="mp-good">{entry}</div>)}
    {total>1 && <nav className="mv-pages">
      <button disabled={!current} onClick={()=>selectPage(current-1)}>较新</button> {current+1} / {total}
      <button disabled={current===total-1} onClick={()=>selectPage(current+1)}>较早</button>
    </nav>}
    {visible.map((e,i)=><button key={end-i} aria-pressed={focus===e}
      title="暂停并标出此项记录" onClick={()=>onFocus(e)}>
      <span className={e.side==='attacker'?'mp-good':'mp-bad'}>{e.round??'·'} 轮<small>{e.side==='attacker'?'我军':'守军'}</small></span>
      <span>{messages[i]}</span>
    </button>)}
    {!!strategyLog?.length && <div data-campaign-effects>
      <b>征战军略 · 本战累计</b>
      {strategyLog.map((entry,i)=><div key={i}>{entry}</div>)}
    </div>}
  </div>;
}
