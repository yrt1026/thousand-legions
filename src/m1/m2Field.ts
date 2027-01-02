import type { BattleDisplayEvent as Event, BattleUnitToken as Unit, BattleUnitState, CityBattleSession, GridPos } from '../types/combat';
import { getUnitEffectiveMove, getUnitEffectiveRange } from '../engine/combat/skillResolver';
import { previewGlobalTurnQueue } from '../engine/combat/battleSession';
import { TROOP_CATEGORY_META } from '../ui/assets/AssetRegistry';
import { actionName, actionTag, decayIndex, forecast, indexUnits, strength, type Lens, type Turn } from './battleView';

export type { Event, Unit };
export type Field = Pick<CityBattleSession,'cols'|'rows'|'cityDefenseBonusPct'|'entrances'> & {isLuoyang?:boolean};
export type Model = {
  field: Field; round: number; units: Unit[]; events: Event[]; selected?: string;
  roster?: Array<Pick<Unit,'uid'|'name'|'side'|'category'|'tier'|'generalId'|'capacity'> & {initialCount:number;stats?:{capacity?:number}}>;
  // 观战入口已定位此动作时，绘制函数不再重复计算。
  shot?: {event:Event;t:number};
  preview?: Turn[]; waiting?:Unit[]; numbers?:Map<string,number>;
  previous?: Unit[]; order?: string[]; locked?: string | null; pending?: string; rate: number;
};
export const kind = (u: Unit) => TROOP_CATEGORY_META[u.category].label;
export const identity = (u: Unit) => `${u.name}·${kind(u)} ${u.elite?'精英·'+u.elite+' ':''}${u.capacity ? strength(u) : u.count}${u.wall ? ' 坚壁' : ''}${u.starved ? ' 断粮' : ''}${u.stunned ? ' 眩晕' : ''}`;
export function liveModel(b: CityBattleSession, selected: string | undefined, rate: number): Model {
  const units:Unit[]=[], waiting:Unit[]=[];
  const tokenBase = (u:BattleUnitState) => ({
    uid:u.uid, name:u.name, generalId:u.generalId, side:u.side, category:u.category, tier:u.tier,
    elite:u.elite, maxCount:u.maxCount, wall:b.m1?.units[u.uid]?.wall,
  });
  for(const u of b.units) if(u.alive && !u.retreated && u.count>0) {
    const shield=u.buffs.reduce((n,f)=>n+(f.shieldHp??0),0);
    (u.waitingToEnter?waiting:units).push({
      ...tokenBase(u), ...u.pos, capacity:u.stats.capacity, count:u.count, ...(shield>0&&{shield}), starved:u.starved,
      stunned:u.buffs.some(f => f.stunned), range:getUnitEffectiveRange(u), effectiveMove:getUnitEffectiveMove(u),
    });
  }
  const previous=b.liveStart?.map(({index,...start})=>({...tokenBase(b.units[index]), ...start}));
  const order=b.status==='ongoing'?previewGlobalTurnQueue(b):[], acting=b.roundPhase==='acting';
  const preview=forecast(order,indexUnits(units,[],waiting),acting?b.round:b.round+1,acting?b.turnCursor:0);
  return { field:b, round:b.round, units, selected, rate, waiting,preview,pending:b.m1?.pending?.uid,
    previous, order, roster:b.units, events:b.events,
    locked:b.units.find(u => u.uid === selected)?.lockedTargetUid };
}

export function eventText(e: Event) {
  const base = e.action === 'move' && e.to ? `${e.actorName} 移至 (${e.to.col + 1}, ${e.to.row + 1})` : e.message;
  const details=e.targetPositions?.map((p,i)=>{
    const value=hitText(e,i,true);
    return value?`(${p.col+1},${p.row+1}) ${value}`:'';
  }).filter(Boolean).join('　');
  return [actionTag(e),!base.includes(e.actorName) && e.actorName,!base.includes(actionName(e)) && actionName(e),base,
    e.seized && `截粮 +${e.seized}`,e.converted && `待收编 +${e.converted}`,e.drained && !base.includes('吸血') && `吸血 +${e.drained}`,
    e.recruits && !base.includes(`新兵 +${e.recruits}`) && `新兵 +${e.recruits}`,
    e.decay && !base.includes('超额衰减') && `超额衰减 −${e.decay}`,details].filter(Boolean).join(' · ');
}

export function hitText(e: Event,index:number,detail=false) {
  if(e.action==='dodge') return '闪避';
  if(e.action==='stun') return '眩晕';
  const data = e.targetResults?.[index] ?? (Math.max(e.targetUids?.length??0,e.targetPositions?.length??0)<=1 ? e : undefined);
  const amount = data?.healed ? `治疗 +${data.healed}` : data?.killed ? `−${data.killed}` : '';
  const r=e.targetResults?.[index];
  if(r?.dodged || (!r && e.isDodge)) return '闪避';
  if(r?.blocked) return '未破防';
  const mod=(name:string,pct?:number)=>!pct?'':name+(detail?`${pct>0?'+':''}${Math.round(pct*100)}%`:pct>0?'↑':'↓');
  return [r?.critLayers?`暴击×${r.critLayers}`:'',r?.absorbed?`吸盾${r.absorbed}`:'',amount,r?.stunned?'晕':'',mod('攻',r?.atkModPct),mod('防',r?.defModPct),
    r?.shieldHp?`盾${detail?r.shieldHp:''}`:''].filter(Boolean).join(' ');
}

export function walk(e:Event,t:number,rate:number) {
  if(!rate || rate>=4 || e.action!=='move' || !e.path || e.path.length<2) return;
  const k=Math.max(0,Math.min(1,t))*(e.path.length-1), i=Math.min(e.path.length-2,Math.floor(k));
  const a=e.path[i],b=e.path[i+1];
  return {col:a.col+(b.col-a.col)*(k-i), row:a.row+(b.row-a.row)*(k-i)};
}

// 反击者可能尚未移动，也可能已在轮末阵亡。不把轮末坐标当作它行动时的位置。
export function origin(e:Event,units:Unit[],events:Event[]) {
  if(e.from) return e.from;
  if(!e.actorUid) return;
  const following=events.slice(events.indexOf(e)+1).find(a=>a.actorUid===e.actorUid &&
    (a.action==='move'||a.action==='destroy'||a.action==='retreat'));
  if(following) return following.action==='destroy'?following.targetPositions?.[0]:following.from;
  return units.find(u=>u.uid===e.actorUid);
}

// 同一时标驱动落位、表现和音效。最后一击留出收尾时间，不跨轮排队。
function beat(n:number) { return Math.min(.24,.76/n); }

export function activity(events:Event[],rate:number,phase:number) {
  if(!rate || rate>=4) {
    const actions=events.filter(e=>e.action!=='move' && e.action!=='starve');
    const important=actions.filter(e=>e.action!=='attack'||e.seized||e.converted);
    return (important.length?important:actions).slice(-3).map(event=>({event,t:.65}));
  }
  const step=beat(events.length), span=Math.min(.68,Math.max(.32,step*2));
  // 命中对齐本动作的 24% 处；延长的只是余辉，不能延迟到下一队行动后才报数。
  return events.map((event,i)=>{
    const age=phase-.02-i*step;
    const t=age<step*.24?age/step:.24+.76*(age-step*.24)/(span-step*.24);
    return {event,t};
  })
    .filter(({event,t})=>event.action!=='move' && event.action!=='starve' && t>=0 && t<1);
}

// 每个棋盘只保留一个游标。只提交当前事件之前的完整动作，插值和命中预览不写回。
export type SceneCache={prefix?:ReturnType<typeof startPrefix>};
function startPrefix(m:Model,previous:Unit[]) {
  const slots=new Map<string,number>(), units:(Unit|undefined)[]=[];
  for(const u of previous) {
    const i=slots.get(u.uid)??units.length;
    slots.set(u.uid,i); units[i]=u;
  }
  // 退场留空位，增援总是排在末尾；延后的衰减仍指向原兵牌。
  const decay=new Map<number,{slot:number;loss:number}>();
  return {field:m.field,round:m.round,previous,events:m.events,length:m.events.length,last:m.events.at(-1),
    final:m.units,roster:m.roster,slots,units,decay,next:0,reinforcements:undefined as Map<string,number>|undefined,
    changed:new Array<number>(units.length),version:0};
}

// 同轮续播仅对新增段计时，但新兵上限与衰减落点可能受追加事件影响，实录变化须重建。
export function scene(m:Model,events:Event[],phase:number,exact?:number,cache?:SceneCache):Model {
  if(!events.length || !m.previous || (m.rate>=4 && exact===undefined) || phase>=1) return m;
  const cursor=m.rate?Math.max(0,(phase-.02)/beat(events.length)):0;
  const i=Math.min(Math.floor(cursor),events.length-1), current=events[i];
  const end=m.events.indexOf(current);
  if(end<0) return m;
  const progress=exact??(m.rate?Math.min(1,cursor-i):1);
  let state=cache?.prefix;
  if(!state || end<state.next || state.field!==m.field || state.round!==m.round || state.previous!==m.previous ||
    state.events!==m.events || state.length!==m.events.length || state.last!==m.events.at(-1) ||
    state.final!==m.units || state.roster!==m.roster) {
    state=startPrefix(m,m.previous);
    if(cache) cache.prefix=state;
  }
  const {slots,decay,changed}=state;
  let units=state.units;
  // 每段写时复制；后续帧修改同一兵牌也不回写已交给绘制层的快照。
  let version=++state.version;
  const writable=(i:number|undefined)=>{
    if(i===undefined) return;
    const u=units[i];
    if(!u || changed[i]===version) return u;
    changed[i]=version; return units[i]={...u};
  };
  for(let index=state.next;index<=end;index++) {
    const e=m.events[index], preview=index===end;
    if(preview && cache) { units=units.slice(); version=++state.version; }
    let slot=e.actorUid?slots.get(e.actorUid):undefined;
    const actor=writable(slot);
    if(e.action==='enter' && e.to && !actor) {
      const entrant=m.units.find(u=>u.uid===e.actorUid);
      const line=m.roster?.find(u=>u.uid===e.actorUid);
      let joined:Unit|undefined;
      if(entrant) joined={...entrant,...e.to,count:line?.initialCount??entrant.maxCount,starved:false,stunned:false};
      else if(line) {
        // 刚入场即溃散，轮初轮末都没有其兵牌。只用名册身份和实际入场格。
        const {uid,side,name,category,tier,generalId,initialCount}=line;
        joined={uid,side,name,category,tier,generalId,...e.to,count:initialCount,maxCount:initialCount,capacity:line.capacity??line.stats?.capacity};
      }
      if(joined) {
        slot=units.length;
        units.push(joined);
        if(!preview) slots.set(joined.uid,slot);
      }
      // 增援没有轮初兵牌。轮末兵牌（同轮离场则用名册）已含本轮净增，先还原入场上限。
      if(joined && joined.capacity!==undefined) {
        if(!state.reinforcements) {
          state.reinforcements=new Map();
          for(const a of m.events) if(a.actorUid && a.recruits)
            state.reinforcements.set(a.actorUid,(state.reinforcements.get(a.actorUid)??0)+a.recruits);
        }
        const gained=state.reinforcements.get(joined.uid);
        if(gained) joined.capacity-=gained;
      }
    }
    if(actor && e.action==='move' && e.to) {
      const step=preview && walk(e,progress,exact!==undefined?1:m.rate);
      Object.assign(actor,step||e.to);
    }
    if(actor && (!preview || (exact!==undefined && progress>.75)) && (e.action==='destroy'||e.action==='retreat')) {
      units[slot!]=undefined;
      if(!preview) slots.delete(actor.uid);
    }
    if(preview && progress<.24) continue;
    if(actor && e.action==='starve') actor.starved=true;
    if(actor && e.action==='stun') actor.stunned=false;
    if(actor && e.recruits) {
      actor.count+=e.recruits;
      actor.capacity=(actor.capacity??actor.maxCount)+e.recruits;
    }
    if(actor && e.drained) actor.count+=e.drained;
    let charge=decay.get(index);
    if(actor && e.decay) {
      const due=decayIndex(m.events,index), pending={slot:slot!,loss:e.decay};
      if(due===index) charge=pending;
      else if(!preview) decay.set(due,pending);
    }
    for(const [j,uid] of (e.targetUids??[]).entries()) {
      const target=writable(uid===e.actorUid?slot:slots.get(uid));
      if(!target) continue;
      const result=e.targetResults?.[j];
      if(result?.stunned) target.stunned=true;
      if(result?.shieldHp) target.shield=Math.max(target.shield??0,result.shieldHp);
      if(result?.absorbed && target.shield) {
        const left=Math.max(0,target.shield-result.absorbed);
        if(left) target.shield=left; else delete target.shield;
      }
      if(result) target.count=Math.max(0,target.count+(result.healed??0)-(result.killed??0));
      else if(e.targetUids?.length===1) target.count=Math.max(0,target.count+(e.action==='heal'?e.healed??0:0)-(e.killed??0));
    }
    if(charge) {
      const owner=writable(charge.slot);
      if(owner) owner.count-=charge.loss;
      if(!preview) decay.delete(index);
    }
  }
  state.next=end;
  const visible=units.includes(undefined)?units.filter((u):u is Unit=>!!u):units as Unit[];
  return {...m,units:visible,events:m.events.slice(0,end+1),locked:undefined,selected:m.rate?m.selected:current.actorUid};
}

// 拖尾、抽帧与快进均可能跨过一次换防。施受双方都要核对 UID 与实录位置，
// 溃散/撤退只可在原单位或空格上显示，不能借用后来者的兵牌。
export function onBoard(e:Event,units:Unit[]) {
  const map=(e.targetPositions?.length??0)>6?indexUnits(units):undefined;
  const matches=(uid:string|undefined,p:GridPos|undefined)=>{
    if(!uid || !p) return false;
    const u=map?map.get(uid):units.find(u=>u.uid===uid);
    return u && u.col===p.col && u.row===p.row;
  };
  if(e.action==='destroy'||e.action==='retreat') {
    const p=e.targetPositions?.[0]??e.from;
    return !!p && !units.some(u=>u.uid!==e.actorUid && Math.abs(u.col-p.col)<1 && Math.abs(u.row-p.row)<1);
  }
  if(e.action==='enter') return matches(e.actorUid,e.to);
  if(!matches(e.actorUid,e.from)) {
    // 反伤允许来自刚被击灭的守军；只能从其真实空格发出，不能借用换防者。
    if(!e.reflected || !e.from || units.some(u=>u.col===e.from!.col && u.row===e.from!.row)) return false;
  }
  return e.targetPositions?.every((p,j)=>matches(e.targetUids?.[j]??e.targetResults?.[j]?.uid,p))??true;
}

export function layout(field: Field, w: number, h: number, lens?:Partial<Lens>) {
  const { cols, rows } = field;
  const zoom=Math.max(1,lens?.zoom??1);
  const ch = zoom*Math.max(.01,Math.min((w - 76)/cols, (h - 60)/rows));
  // 略宽的台座留给兵力，平面坐标仍逐格一一对应。
  const cw = Math.min(ch * 1.23, zoom*Math.max(.01,(w - 76) / cols));
  function edge(aim:number|undefined,size:number,n:number,cell:number,pad:number){
    const rest=size-n*cell;
    return aim===undefined || rest>=2*pad ? rest/2 : Math.max(rest-pad,Math.min(pad,size/2-(aim+.5)*cell));
  }
  const left=edge(lens?.center?.col,w,cols,cw,38),top=edge(lens?.center?.row,h,rows,ch,30);
  const point = ({col,row}: GridPos) => ({ x:left+(col+.5)*cw, y:top+(row+.5)*ch });
  return { w,h,cw,ch,left,top,point,right:left+cols*cw,bottom:top+rows*ch };
}
export type View = ReturnType<typeof layout>;
export type Point = {x:number; y:number};
export type Box = Point & {w:number; h:number};

// 先以线段包围框筛选，再按垂直于引线的方向投影，排除穿过其它棋子的连线。
export function linkClear(taken:Box[],a:Point,b:Point) {
  const dx=b.x-a.x, dy=b.y-a.y;
  return !taken.some(r=>{
    if(r.x===a.x && r.y===a.y) return false;
    if(Math.abs(2*r.x-a.x-b.x)>=Math.abs(dx)+r.w || Math.abs(2*r.y-a.y-b.y)>=Math.abs(dy)+r.h) return false;
    return 2*Math.abs((r.x-a.x)*dy-(r.y-a.y)*dx) < r.w*Math.abs(dy)+r.h*Math.abs(dx);
  });
}

// 从近到远在棋子四周寻找空白。名签与浮字共用避让；不能挤掉部队、兵数或路口牌。
export function place(v:View, taken:Box[], origin:Point, w:number, h:number):Box|undefined {
  const marginX = Math.max(0,v.left)+2+w/2, marginY = Math.max(0,v.top)+2+h/2;
  let nearest:Box|undefined;
  let limit=12;
  for(let i=0;i<limit;i++) {
    const d=(v.ch+h)/2+3+i*10;
    for(const j of [0,-1,1,-2,2,-3,3,-4,4,-5,5,6]) {
      const a=Math.PI*j/6;
      const x=origin.x+Math.sin(a)*(d+(w-h)*.5), y=origin.y-Math.cos(a)*d;
      if(x<marginX || x>Math.min(v.w,v.right)-2-w/2 || y<marginY || y>Math.min(v.h,v.bottom)-2-h/2) continue;
      if(taken.some(b => Math.abs(b.x-x)*2 < w+b.w+3 && Math.abs(b.y-y)*2 < h+b.h+3)) continue;
      const box={x,y,w,h};
      if(linkClear(taken,origin,box)) return box;
      if(!nearest) { nearest=box; limit=Math.min(limit,i+3); }
    }
  }
  return nearest;
}
