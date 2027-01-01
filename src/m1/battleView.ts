import type { Event, Unit } from './m2Field';
import type { ClockSpeed } from '../types/state';
import type { GridPos } from '../types/combat';

export type CameraMode = 'auto' | 'free' | 'watch';
export type Lens = {mode:CameraMode; ids:string[]; center?:GridPos; zoom?:number};
export type Bookmark = {selected?:string; round?:number; focus?:number; progress?:number; index?:number; rate?:ClockSpeed};
export type ViewPrefs = Lens & Bookmark & {
  battle?:string;
  scene?:string;
  fields?:Record<string,Bookmark & Pick<Lens,'center'|'zoom'>>;
  /** 仅供旧数据类型检查；实况不创建或读取。 */
  replays?:Record<string,Lens & Bookmark>;
};

const actions={enter:'入场',move:'移动',attack:'普攻',skill:'技能',counter:'反击',dodge:'闪避',dot:'持续伤害',heal:'治疗',buff:'增益',
  stun:'眩晕',starve:'断粮',destroy:'击灭',retreat:'撤离'};
export function actionTag(e:Event){return e.pursuit?'追击':e.extra?`额外${e.extra}`:'';}
export function actionName(e:Event){
  const kind=e.reflected?'反伤':actions[e.action];
  return e.skillName && e.skillName!==kind ? `${kind}·${e.skillName}` : kind;
}

export function follow(lens:Lens,u:Unit|undefined,rate:number):GridPos|undefined {
  if(!rate || u?.side!=='attacker' || lens.mode==='free' ||
    (lens.mode==='watch' && !lens.ids.includes(u.generalId??''))) return lens.center;
  return {col:u.col,row:u.row};
}
export function strength(u:Pick<Unit,'capacity'|'count'|'maxCount'>) {
  const cap=u.capacity??u.maxCount;
  return `兵力 ${u.count} / ${cap}${u.count>cap?`　超额 +${u.count-cap}`:''}`;
}

export type Turn = {uid:string; teams:number; tag:string; round:number; start:number; end:number; ordinary:boolean};
// 使用当轮事件索引。不把移动后同次普攻当成又一队；反应单独归属。
export function timeline(events:Event[],units:Unit[]):Turn[] {
  const elite=new Set(units.filter(u=>u.elite).map(u=>u.uid));
  const turns:Turn[]=[];
  for(const [i,e] of events.entries()) {
    const uid=e.actorUid??'', last=turns.at(-1);
    const tag=e.reflected?'反伤':e.action==='counter'?'反击':actionTag(e);
    const previous=events[i-1];
    const afterMove=previous?.action==='move' && previous.actorUid===uid && actionTag(previous)===tag && !['move','destroy','retreat','enter','counter'].includes(e.action);
    const ordinary=e.side==='defender' && !elite.has(uid) && !['enter','retreat','destroy','counter'].includes(e.action);
    if(last && last.round===e.round && (afterMove || (ordinary && last.ordinary && last.tag===tag))) {
      last.end=i;
      if(!afterMove) last.teams++;
    } else turns.push({uid,teams:1,tag,round:e.round??0,start:i,end:i,ordinary});
  }
  return turns;
}

// 预告只读已知敏捷顺序；只构建可见六项，不预掷技能、追击或闪避。
export function forecast(order:string[],units:Map<string,Unit>,round:number,cursor=0):Turn[] {
  const turns:Turn[]=[], seen=new Map<string,number>();
  for(const [i,uid] of order.entries()) {
    const count=seen.get(uid)??0;
    seen.set(uid,count+1);
    if(i<cursor) continue;
    const u=units.get(uid);
    if(!u || u.count<=0) continue;
    const ordinary=u.side==='defender' && !u.elite;
    const tag=[count?`额外${count}`:'',u.stunned?'受控':''].filter(Boolean).join(' ');
    const last=turns.at(-1);
    if(ordinary && last?.ordinary && tag===last.tag) last.teams++;
    else if(turns.length===6) break;
    else turns.push({uid,teams:1,tag,round,start:-1,end:-1,ordinary});
  }
  return turns;
}

// 超额衰减记在根动作上，但在反应、派生效果之后生效，不能把它计入受击。
export function decayIndex(events:Event[],index:number) {
  let end=index;
  for(let j=index+1;j<events.length;j++) {
    const e=events[j];
    if(e.pursuit && !events[index].pursuit) break;
    if(!e.derived && !['destroy','counter','buff'].includes(e.action)) break;
    end=j;
  }
  return end;
}
export function actionSummary(events:Event[],i:number) {
  const e=events[i];
  if(e.action==='move') return [e.actorName,actionTag(e),e.to?`移动至 (${e.to.col+1},${e.to.row+1})`:'移动',
    e.decay && `超额衰减 −${e.decay}`].filter(Boolean).join(' · ');
  if(['starve','stun','destroy','retreat','enter'].includes(e.action)) return `${e.actorName} · ${actionName(e)} · ${e.message}`;
  const targets=new Set(e.targetUids??e.targetResults?.map(r=>r.uid));
  const hits=e.targetResults?.filter(r=>!r.dodged && !r.blocked).length ?? (e.isDodge || e.action==='dodge'?0:targets.size);
  const sum=(k:'killed'|'healed')=>e.targetResults?.reduce((n,r)=>n+(r[k]??0),0) ?? e[k] ?? 0;
  const defeated=new Set<string>();
  const effects=new Set<string>();
  for(let j=i+1;j<events.length;j++) {
    const next=events[j];
    if(next.action==='destroy') {
      if(next.actorUid && targets.has(next.actorUid)) defeated.add(next.actorUid);
    } else if(next.pursuit && !e.pursuit && next.actorUid===e.actorUid) { effects.add('追击'); break; }
    else if(next.action==='counter' || next.reflected) {
      if(next.targetUids?.includes(e.actorUid??'')) effects.add(`${next.actorName}${next.reflected?'反伤':'反击'}`);
      targets.delete(next.actorUid??'');
    } else if(next.actorUid===e.actorUid && next.extra===e.extra && (next.derived || next.action==='buff' || next.action==='heal')) {
      if(next.skillName) effects.add(next.skillName);
      if(next.decay) effects.add(`超额衰减 −${next.decay}`);
    } else break;
  }
  const result=e.targetUids?.length || e.targetResults?.length || e.killed || e.healed;
  const outcomes=e.targetResults??[];
  const tags=[outcomes.some(r=>r.dodged)&&'闪避',outcomes.some(r=>r.blocked)&&'未破防',
    ...[...new Set(outcomes.filter(r=>r.critLayers).map(r=>`暴击×${r.critLayers}`))]];
  const absorbed=outcomes.reduce((n,r)=>n+(r.absorbed??0),0);
  return [e.actorName,actionTag(e),actionName(e),result && `命中${hits}队`,...tags,absorbed && `吸盾${absorbed}`,result && `实损${sum('killed')}`,
    result && `击灭${e.destroyed??defeated.size}队`,sum('healed') && `治疗 +${sum('healed')}`,e.drained && `吸血 +${e.drained}`,
    e.recruits && `新兵 +${e.recruits}`,e.decay && `超额衰减 −${e.decay}`,e.seized && `截粮 +${e.seized}`,e.converted && `收编 +${e.converted}`,...effects].filter(Boolean).join(' · ');
}

// 只约束墙钟上的展示窗口，不累计世界时间，不写入战斗事件。
export const IMPACT=.24;
export type Slot={index:number; turn:number; key:boolean; start:number; ms:number};
export function schedule(events:Event[],units:Unit[],rate:number){
  const turns=timeline(events,units);
  const slots:Slot[]=[];
  let ms=0;
  const add=(index:number,turn:number,key:boolean,span:number)=>{
    slots.push({index,turn,key,start:ms,ms:span}); ms+=span;
  };
  if(rate>=4) {
    // 快进没有历史动画队列，取本帧最近的我方动作；其余事件仍可逐条定位。
    let i=events.length-1;
    while(i>=0 && (events[i].side!=='attacker' || ['destroy','retreat','enter','starve','stun'].includes(events[i].action))) i--;
    if(i<0) i=events.length-1;
    if(i>=0) add(i,turns.findIndex(t=>t.end>=i),false,735/rate);
    else ms=735/rate;
  } else {
    const short=Math.min(130,400/Math.max(1,turns.length));
    for(const [n,t] of turns.entries()) {
      // 普通守军的重复走位折叠，最后一队保留真实移动与命中顺序。
      const i=t.end, e=events[i];
      const move=events[i-1];
      if(i>t.start && move.action==='move' && move.actorUid===e.actorUid && actionTag(move)===actionTag(e)) add(i-1,n,false,short);
      const key=e.side==='attacker' && !['starve','destroy','retreat','enter','stun'].includes(e.action);
      add(i,n,key,key?540:short);
    }
    ms=Math.max(720,ms);
    if(rate===2) {
      const scale=360/ms;
      for(const s of slots) { s.start*=scale; s.ms*=scale; }
      ms=360;
    }
  }
  return {turns,slots,ms};
}
const windows=new WeakMap<object,number>();
export function hold(field:object,ms:number){
  if(ms>0) windows.set(field,performance.now()+ms);
  return ()=>{ windows.delete(field); };
}
export function holdingView(s:import('./types').Campaign|null){
  return !!s && Object.values(s.battles).some(b=>(windows.get(b)??0)>performance.now());
}
export function indexUnits(units:Unit[],previous:Unit[]=[],waiting:Unit[]=[]) {
  const byId=new Map<string,Unit>();
  for(const group of [previous,units,waiting]) for(const u of group) byId.set(u.uid,u);
  return byId;
}
export function eliteInfo(elite:NonNullable<Unit['elite']>,v?:Record<string,number>){
  const text={必中:'无视闪避',破防:'本击视目标防御为零，仍可闪避',铁壁:`防御再乘 ${v?.['guard.ironMult']??3}`,
    反击:`受到直接攻击时有 ${v?.['combat.eliteCounter']??50}% 概率反击，无射程限制`};
  return `精英·${elite}｜城防守军，兵攻防 ×${v?.['guard.eliteMult']??2}；${text[elite]}`;
}
