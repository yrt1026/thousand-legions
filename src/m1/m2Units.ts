import { actionName, IMPACT } from './battleView';
import { templateId } from './heroIdentity';
import { type Art, type Ctx, disk, line, serif } from './m2Terrain';
import { activity, hitText, onBoard, origin, place, scene, type Box, type Event, type Model, type Point, type Unit, type View } from './m2Field';

import { faceCrop } from './portraitArt';
import type { Roster } from './roster';
export { faceCrop };
const jade='#86e5ce', cinnabar='#ff9680', gold='#ffe398';
const compact = (u:Unit) => u.side==='attacker' ? jade : cinnabar;

const troopLabel={infantry:'步',cavalry:'骑',archer:'弓'};
const eliteIcon={必中:'hit',破防:'pierce',铁壁:'iron',反击:'counter'};

// 远景保留单枚兵牌；正常镜头 2×2，近景 3×3。按原图比例排队并从后排向前排画。
function formation(c:Ctx,u:Unit,w:number,h:number,art:Art,action?:Event['action']) {
  const ally=u.side==='attacker', key=`troop_${u.category}_`;
  const pose=action==='move'?'move':action==='attack'||action==='counter'||action==='skill'?'attack':ally?'single':'enemy';
  const image=art[key+pose]??art[key+(ally?'single':'enemy')]??art[key+'single'];
  c.save(); c.scale(ally?1:-1,1);
  if(image) {
    const n=h>=54?3:h>=18?2:1;
    const ratio=image.width/image.height;
    const height=Math.min(h/(1+.55*(n-1)),w/(n*ratio)), width=height*ratio;
    const stepX=Math.min((w-width)/(n-.8),width*1.22), stepY=height*.55;
    for(let row=0;row<n;row++) for(let col=0;col<n;col++) {
      const x=(col-(n-1)/2+(n===1?0:row%2?.1:-.1))*stepX;
      c.drawImage(image,x-width/2,h/2-height-(n-1-row)*stepY,width,height);
    }
    c.restore(); return;
  }
  const span=Math.min(w,h);
  c.scale(span/24,span/24);
  const ivory='#fff1cd';
  c.fillStyle=ivory;
  if(u.category==='archer') {
    disk(c,-7,-5,3,ivory); line(c,ivory,4,-9,9,-7,0,5,0);
    c.strokeStyle=ivory; c.lineWidth=2.5; c.beginPath(); c.moveTo(1,-10); c.quadraticCurveTo(15,0,1,10); c.stroke();
    line(c,ivory,1.1,1,-10,-3,0,1,10); line(c,ivory,1.8,-3,0,12,0,9,-2,12,0,9,2);
  } else if(u.category==='infantry') {
    disk(c,-2,-6,4,ivory); line(c,ivory,2.5,-10,-6,-4,6);
    c.beginPath(); c.moveTo(1,-5); c.lineTo(10,-2); c.quadraticCurveTo(10,6,1,11); c.quadraticCurveTo(-7,7,-7,-2); c.fill();
    line(c,'#714129',1.8,1,-2,1,7);
  } else {
    disk(c,-5,-6,3.5,ivory);
    c.beginPath(); c.moveTo(-12,9); c.lineTo(-9,-1); c.lineTo(-3,-2); c.lineTo(3,-6); c.lineTo(6,-10); c.lineTo(6,-5); c.lineTo(12,0); c.lineTo(10,4); c.lineTo(5,2); c.lineTo(6,9); c.fill();
    disk(c,5,-2,1.2,'#3f1912'); line(c,'#714129',1.5,-6,6,1,-3);
  }
  c.restore();
}

function token(c:Ctx,v:View,u:Unit,at:Point,art:Art,number:number,action?:Event['action']) {
  const ally=u.side==='attacker', tone=compact(u);
  const w=v.cw*.88,h=v.ch*.91;
  const color=ally?'#06433e':'#761f18';
  if(v.ch<17) {
    c.fillStyle=ally?'#027d74':u.elite?'#591948':'#962e1e';
    c.fillRect(at.x-w*.41,at.y-h*.41,w*.82,h*.82);
    if(u.elite || ally){c.fillStyle=ally?jade:gold;c.fillRect(at.x-w*.4,at.y-h*.4,w*.8,h*.27);}
    return;
  }
  const labelH=Math.min(h*.45,Math.max(14,Math.min(19,h*.32)));
  const badge=u.elite?Math.min(h*.27,16):0;
  c.save(); c.translate(at.x,at.y);
  if(u.count<=0) c.globalAlpha*=.45;
  const plate=ally?art.hud_ally:art.hud_defender;
  if(plate) c.drawImage(plate,-h*.48,-h*.49,h*.96,h*.96);
  else {
    c.fillStyle=color; c.strokeStyle=tone; c.lineWidth=1.4;
    c.fillRect(-w*.45,-h*.46,w*.9,h*.9); c.strokeRect(-w*.45,-h*.46,w*.9,h*.9);
  }
  const numbered=!ally && number>0 && !u.elite && number<1000;
  c.save(); c.translate(0,(badge-labelH)*.5);
  formation(c,u,w*.77,Math.max(2,h-labelH-badge),art,action);
  c.restore();
  if(numbered) {
    const size=Math.min(14,w*.38,h*.46);
    const x=-w*.39,y=(-h+size)/2;
    disk(c,x,y,size*.49,'#ffe5a7');
    c.fillStyle='#53170e'; c.font=`bold ${size*.87}px Arial,sans-serif`;
    c.fillText(String(number),x,y+.3,size*.86);
  }
  if(u.elite) {
    const img=art[`status_elite_${eliteIcon[u.elite]}`]??art.hud_elite;
    const size=img && w>34?badge:0;
    c.fillStyle=gold;c.fillRect(-w*.48,-h*.5,w*.96,badge);
    if(img && size) c.drawImage(img,-w*.43,-h*.5,size,size);
    c.fillStyle='#511441';c.font=`bold ${Math.max(8,badge*.92)}px ${serif}`;
    c.fillText(u.elite,size/2,(-h+badge)/2,w*.9-size);
  }
  if(w>32) {
    const r=Math.min(w*.15,8),x=w*.39,y=-h*.5+badge+r;
    disk(c,x,y,r,color);
    c.fillStyle='#fffbea';c.font=`bold ${r*1.6}px ${serif}`;
    c.fillText(troopLabel[u.category],x,y,r*1.8);
  }
  c.fillStyle=color; c.fillRect(-w*.47,h*.5-labelH,w*.94,labelH);
  if(art.hud_unit_label && w>40) c.drawImage(art.hud_unit_label,-w*.47,h*.5-labelH,w*.94,labelH);
  c.fillStyle='#fffbea'; c.font=`bold ${Math.min(15,Math.max(11,labelH-2))}px Arial,sans-serif`;
  const cap=u.capacity??u.maxCount;
  const amount=`${u.count}/${cap}`;
  const showCap=u.capacity && (ally || u.count!==cap) && w>50 && amount.length*7<w;
  c.fillText(u.count<=0?'溃散':showCap?amount:String(u.count),0,h*.5-labelH/2-(u.count>cap||u.shield?2:1),w*.89);
  c.fillStyle='#27160f'; c.fillRect(-w*.47,h*.5-1,w*.94,2);
  c.fillStyle=tone; c.fillRect(-w*.47,h*.5-1,w*.94*Math.min(1,Math.max(0,u.count)/Math.max(1,cap)),2);
  if(u.count>cap) {
    c.fillStyle=gold; c.fillRect(-w*.47,h*.5-4,w*.94*Math.min(1,(u.count-cap)/Math.max(1,cap)),2.5);
  }
  if(u.shield && u.shield>0) {
    c.fillStyle='#6ee7ff'; c.fillRect(-w*.47,h*.5-(u.count>cap?6.5:4),w*.94*Math.min(1,u.shield/Math.max(1,cap)),2.5);
  }
  c.restore();
}

function standard(c:Ctx,box:Box,u:Unit,name:string,art:Art,tint:string,warn:boolean) {
  const size=u.side==='attacker'?box.h:0;
  const x=box.x-(box.w-size)/2;
  const bg=warn?'#7b2118':u.wall?'#47341e':u.side==='defender'?'#661e14':'#083737';
  plaque(c,{...box,x:box.x+size*.38,w:box.w-size*.76,h:21},name,'#fff4d4',bg,tint);
  if(!size) return;
  const template=u.templateId??(u.generalId && templateId(u.generalId));
  const thumb=template && art[`face:${template}`];
  const head=template && art[`hero:${template}`];
  const r=size/2;
  c.save(); c.translate(x,box.y); disk(c,0,0,r,bg);
  c.strokeStyle='#ffdf92'; c.lineWidth=1.7; c.stroke(); c.clip();
  if(thumb) c.drawImage(thumb,-r,-r,size,size);
  else if(head) {
    const key=head.src.split('/').pop()!.split(/[.\-?]/)[0];
    const [cx,cy,span]=faceCrop(key), k=head.width/300;
    c.drawImage(head,(cx-span/2)*k,(cy-span*.45)*k,span*k,span*k,-r,-r,size,size);
  } else {c.fillStyle=gold; c.fillText(name.slice(0,1),0,0,size-3);}
  c.restore();
}

export type Hit = Box & {uid:string};
function plaque(c:Ctx,rect:Box,text:string,ink:string,bg:string,edge:string) {
  const {x,y,w,h}=rect;
  c.save(); c.translate(x,y); c.beginPath();
  c.moveTo(-w/2+4,-h/2); c.lineTo(w/2-4,-h/2); c.lineTo(w/2,0); c.lineTo(w/2-4,h/2); c.lineTo(-w/2+4,h/2); c.lineTo(-w/2,0); c.closePath();
  c.fillStyle=bg; c.fill(); c.strokeStyle=edge; c.lineWidth=1; c.stroke();
  c.fillStyle=ink; c.fillText(text,0,0,w-6); c.restore();
}

function inspect(c:Ctx,v:View,m:Model,unit:Unit) {
  const {x,y}=v.point(unit), {cw,ch}=v;
  const range=unit.wall?0:unit.range??unit.effectiveRange??0;
  c.save(); c.beginPath(); c.rect(v.left,v.top,v.right-v.left,v.bottom-v.top); c.clip();
  const w=cw*(range+.5),h=ch*(range+.5);
  c.fillStyle='#ffe48632'; c.fillRect(x-w,y-h,w*2,h*2);
  c.strokeStyle='#5e391cb0'; c.lineWidth=2.3; c.strokeRect(x-w,y-h,w*2,h*2);
  c.setLineDash([6,4]); c.strokeStyle='#ffe4a0'; c.lineWidth=1.5; c.strokeRect(x-w,y-h,w*2,h*2); c.setLineDash([]);
  const focus=[...m.events].reverse().find(e=>e.actorUid===unit.uid && e.targetUids?.length);
  const targets=new Set(focus?.targetUids);
  if(m.locked) targets.add(m.locked);
  for(const t of m.units) if(targets.has(t.uid) && t.uid!==unit.uid) {
    const p=v.point(t); c.strokeStyle=t.side===unit.side?jade:'#ff6138'; c.lineWidth=2; c.strokeRect(p.x-cw*.48,p.y-ch*.48,cw*.96,ch*.96);
  }
  c.restore();
}

function brackets(c:Ctx,at:Point,v:View) {
  c.save(); c.translate(at.x,at.y);
  for(const i of [-1,1]) for(const j of [-1,1]) {
    c.save(); c.scale(i,j); c.translate(-v.cw/2,-v.ch/2);
    line(c,'#43220c',4,0,8,0,0,8,0); line(c,'#fff7a1',2.4,0,8,0,0,8,0); c.restore();
  }
  c.restore();
}

function flash(c:Ctx,v:View,p:Point,t:number,color:string) {
  c.save(); c.translate(p.x,p.y); c.strokeStyle=color; c.lineWidth=2;
  c.beginPath(); c.arc(0,0,(.35+t*.5)*v.ch,0,Math.PI*2); c.stroke();
  for(let i=0;i<6;i++) {
    c.rotate(Math.PI/3); line(c,color,1.5,0,v.ch*.45,0,v.ch*(.55+t*.23));
  }
  c.restore();
}

function bolt(c:Ctx,a:Point,b:Point,t:number,color:string) {
  const d=Math.hypot(a.x-b.x,a.y-b.y);
  if(d<2) return;
  c.save(); c.translate(a.x,a.y); c.rotate(Math.atan2(b.y-a.y,b.x-a.x));
  const x=d*Math.min(1,t*2.7);
  line(c,'#412016a8',3,0,0,x,0); line(c,color,1.6,0,0,x,0);
  line(c,'#fffad4',2,x-8,4,x,0,x-8,-4); c.restore();
}

// 兵种攻击是缺图时的后备；装备反击、军略派生即使同名也不借用武将技能。
function impactImage(e:Event, actor:Pick<Unit,'category'>|undefined, art:Art, id?:string) {
  if(!actor || e.action==='move' || e.action==='retreat') return;
  if(id && art[`skill:${id}`]) return art[`skill:${id}`];
  if(e.action!=='attack' && e.action!=='counter' && e.action!=='skill') return;
  if(actor.category==='infantry') return art.vfx_blade_crescent;
  if(actor.category==='cavalry') return art.vfx_pierce_shatter;
}

// 火场与毒可以在施放者离场后继续结算；阵亡时触发的技能反击也可来自空格。
// 仅在目标身份和坐标仍对应时显示，绝不把换防者当作发动单位。
function visibleAction(e:Event, units:Unit[]) {
  if(e.action==='move' || e.action==='dot') return true;
  if(e.action==='destroy' || e.action==='retreat') return onBoard(e,units);
  return onBoard({...e,targetPositions:undefined},units) || (e.action==='counter' && e.skillId && e.from &&
    !units.some(u=>u.uid===e.actorUid || (u.col===e.from!.col && u.row===e.from!.row)));
}

// 快进与密集群攻就地报数；优先保留实际扣兵或判定，完整内容仍在事件条目中。
function stamp(c:Ctx,v:View,p:Point,text:string,color:string,t:number) {
  if(v.ch<17) return;
  const h=Math.min(19,v.ch*.42), w=Math.min(v.cw*.98,text.length*h*.83+10);
  c.save(); c.globalAlpha=Math.min(1,(1-t)*5); c.font=`bold ${Math.max(9,h*.82)}px ${serif}`;
  plaque(c,{x:p.x,y:p.y-v.ch*.18,w,h},text,color,'#101d24f5',color);
  c.restore();
}

// 一个轮次一个时间窗。只对真实路径采样；活动轮和检视框分层，暂停立即显示结算格。
export function drawUnits(c:Ctx,v:View,m:Model,art:Art,events:Event[],phase:number,label:(u:Unit)=>string=u=>u.name,heroes?:Roster):Hit[] {
  if(!m.shot) m=scene(m,events,phase);
  const {cw,ch,point}=v;
  c.clearRect(0,0,v.w,v.h); c.save(); c.lineJoin='round'; c.textAlign='center'; c.textBaseline='middle';
  const numbers=m.numbers??new Map<string,number>();
  if(!m.numbers && ch>=17) m.order?.forEach((uid,i)=>{if(!numbers.has(uid)) numbers.set(uid,i+1);});
  const all=m.units;
  const minX=-v.left/cw-1,minY=-v.top/ch-1,maxX=(v.w-v.left)/cw,maxY=(v.h-v.top)/ch;
  m={...m,units:all.filter(u=>u.col>=minX && u.col<=maxX && u.row>=minY && u.row<=maxY)};
  const selected=m.units.find(u=>u.uid===m.selected);
  if(selected) inspect(c,v,m,selected);
  const slow=m.rate>0 && m.rate<4;
  const positions=new Map<string,Point>();
  const move=m.shot?.event??(events.length && (m.rate?m.previous && m.events.at(-1):events[0]));
  for(const u of m.units) {
    if(move && move.action==='move' && move.actorUid===u.uid && m.rate<4) {
      c.save();
      let prev:Point|undefined;
      for(const p of move.path??[]) {
        const q=point(p);
        if(prev) bolt(c,prev,q,1,compact(u));
        disk(c,q.x,q.y,3.1,'#2e1b12'); disk(c,q.x,q.y,2,compact(u)); prev=q;
      }
      c.restore();
    }
    positions.set(u.uid,point(u));
  }
  const hits:Hit[]=m.units.map(u=>({...positions.get(u.uid)!,uid:u.uid,w:cw,h:ch}));
  const taken:Box[]=[...hits];
  const labels: Array<()=>void>=[];
  for(const u of m.units) {
    if(u.side!=='attacker' && (!u.stunned || ch<17)) continue;
    const p=positions.get(u.uid)!;
    const warn=u.starved||u.uid===m.pending;
    const name=(u.side==='attacker'?label(u):'')+(warn?' 断粮':u.wall?' 坚壁':u.stunned?' 眩晕':'');
    c.font=`bold ${ch>30?14:13}px ${serif}`;
    const height=ch>30?32:27;
    const box=place(v,taken,p,Math.ceil(c.measureText(name).width)+height+12,height);
    if(!box) continue;
    const tint=warn?'#ff9472':u.wall||u===selected?gold:compact(u);
    hits.push({...box,uid:u.uid}); taken.push(box);
    line(c,'#192523',4,p.x,p.y,box.x,box.y);
    if(art.hud_face_line) {
      const dx=box.x-p.x,dy=box.y-p.y;
      c.save(); c.translate(p.x,p.y); c.rotate(Math.atan2(dy,dx));
      c.drawImage(art.hud_face_line,0,-1.5,Math.hypot(dx,dy),3); c.restore();
    } else line(c,tint,2,p.x,p.y,box.x,box.y);
    const font=c.font;
    labels.push(()=>{c.font=font; standard(c,box,u,name,art,tint,warn);});
  }
  const floats:Array<{p:Point; text:string; color:string; t:number; compact?:string}>=[];
  const flashes:Array<()=>void>=[];
  const impacts:Array<()=>void>=[];
  const impulse=new Map<string,Point>();
  const visible=(m.shot?[m.shot]:activity(events,m.rate,phase).slice(-2)).filter(a=>visibleAction(a.event,all));
  const latest=visible.at(-1)?.event;
  const busy=new Set([latest?.actorUid,...(latest?.targetUids??[])]);
  for(const {event:e,t} of visible) {
    if(e!==latest && (busy.has(e.actorUid)||e.targetUids?.some(uid=>busy.has(uid)))) continue;
    const source=e.action==='dot'?undefined:e.action==='move'?all.find(u=>u.uid===e.actorUid):origin(e,all,m.events);
    const at=source && point(source);
    const actor=all.find(u=>u.uid===e.actorUid)??m.roster?.find(u=>u.uid===e.actorUid);
    const id=e.side==='attacker' && actor?.side==='attacker' && actor.generalId ? templateId(actor.generalId) : undefined;
    const originSkill=id?heroes?.[id]?.skill:undefined;
    const skillOwner=e.skillId ? (!originSkill || originSkill.id===e.skillId?id:undefined)
      : e.action==='skill'||e.action==='dot'?id:undefined;
    const skill=skillOwner?originSkill:undefined;
    const image=impactImage(e,actor,art,skillOwner);
    const support=e.action==='heal'||e.action==='buff';
    const counter=e.action==='counter';
    const tint=support?jade:counter?gold:e.side==='attacker'?'#bcfff1':'#ff704d';
    const cast=counter || e.skillName || skill ? `${e.actorName} · ${actionName(!e.skillName && skill?{...e,skillName:skill.name}:e)}` : '';
    const text=t<IMPACT?cast:[cast,e.seized?`截粮 +${e.seized}`:'',e.converted?`待收编 +${e.converted}`:'',e.drained?`吸血 +${e.drained}`:'',e.decay?`衰减 −${e.decay}`:''].filter(Boolean).join(' ');
    if(at && text && e.action!=='dodge') floats.push({p:at,text,color:support?jade:gold,t});
    if(e.action==='enter' && e.to) {flash(c,v,point(e.to),t,jade);continue;}
    if(e.action==='retreat' && at) floats.push({p:at,text:'撤退',color:gold,t});
    c.save(); c.globalAlpha=Math.min(1,(1-t)*4);
    if(at && e.action!=='destroy') {
      disk(c,at.x,at.y,ch*.52,'#fff7c12e');
      c.lineWidth=2; c.strokeStyle=gold; c.stroke();
    }
    if(e.areaCenter && (e.areaSide || e.areaRadius) && e.action!=='dodge') {
      const q=point(e.areaCenter), side=e.areaSide??(2*e.areaRadius!+1);
      const offset=Math.floor((side-1)/2)+.5, left=q.x-offset*cw, top=q.y-offset*ch;
      c.save(); c.beginPath(); c.rect(v.left,v.top,v.right-v.left,v.bottom-v.top); c.clip();
      c.strokeStyle=tint; c.lineWidth=1.5; c.setLineDash([5,4]); c.strokeRect(left,top,cw*side,ch*side);
      c.restore();
    }
    for(const [j,target] of (e.targetPositions??[]).entries()) {
      const q=point(target), result=e.targetResults?.[j];
      const defeat=e.action==='destroy';
      // 只检查本格。撤离、换防或视窗外的目标不能抹掉其余目标，也不重排结果索引。
      if(!defeat && e.action!=='retreat') {
        const uid=e.targetUids?.[j]??result?.uid;
        const occupant=uid?positions.get(uid):undefined;
        if(!occupant || occupant.x!==q.x || occupant.y!==q.y || (result && result.uid!==uid)) continue;
      }
      c.strokeStyle=tint; c.lineWidth=2; c.strokeRect(q.x-cw*.48,q.y-ch*.48,cw*.96,ch*.96);
      if(at && !defeat && (j===0 || (e.targetPositions?.length??0)<=3)) {
        bolt(c,at,q,t,tint);
        const dx=q.x-at.x,dy=q.y-at.y,d=Math.hypot(dx,dy);
        if(slow && d>0 && !support && e.actorUid && j===0 && t<.56) {
          const push=ch*.16*Math.sin(t*Math.PI/.56)/d;
          impulse.set(e.actorUid,{x:dx*push,y:dy*push});
        }
      }
      if(t<IMPACT) continue;
      const loss=defeat?'溃散':hitText(e,j);
      const shieldOnly=!!result?.absorbed && !(result.killed??0);
      if(loss) {
        const color=support?jade:shieldOnly?'#8ce8ff':result?.dodged || result?.blocked?gold:'#ffb79b';
        const compact=result?.killed?`−${result.killed}`:result?.healed?`+${result.healed}`:loss.split(' ')[0];
        if(m.rate>=4 || (e.targetPositions?.length??0)>6) labels.push(()=>stamp(c,v,q,compact,color,t));
        else floats.push({p:q,text:loss,color,t,compact});
      }
      if(e.action==='move' || e.action==='retreat' || e.action==='dodge' || e.action==='stun' || result?.blocked || (result?.dodged??e.isDodge)) continue;
      if(shieldOnly) {
        flashes.push(()=>{
          c.save(); c.globalAlpha=Math.min(1,(1-t)*3.2); flash(c,v,q,t,'#74e0ff'); c.restore();
        });
      } else if(!defeat && image) {
        // 兵牌上方逐格贴图，不在静态层或范围框上留痕。
        impacts.push(()=>{
          const age=(t-IMPACT)/(1-IMPACT), size=ch*(.73+.19*Math.sin(Math.PI*age));
          c.save(); c.globalAlpha=.94*Math.min(1,(1-age)*2);
          c.drawImage(image,q.x-size/2,q.y-size/2-ch*.08,size,size);
          c.restore();
        });
      } else flashes.push(()=>{
        c.save(); c.globalAlpha=Math.min(1,(1-t)*3); flash(c,v,q,t,defeat?'#ff6138':support?jade:gold);
        if(!support && !defeat) {
          c.translate(q.x,q.y); c.rotate(-.8+t*1.4);
          c.strokeStyle='#fff8d2'; c.lineWidth=Math.max(1,4*(1-t)); c.beginPath(); c.arc(0,0,ch*.52,-2.3,.75); c.stroke();
        }
        c.restore();
      });
      const state=result?.shieldHp || result?.absorbed?art.status_shield:
        (result?.atkModPct??0)<0?art.status_atk_down:(result?.defModPct??0)<0?art.status_def_down:
        result?.stunned?art.status_stun:e.action==='dot' && skill?.effect==='poison'?art.status_poison:
        e.action==='dot' && skill?.effect==='blaze'?art.status_fire:undefined;
      if(state && ch>=24) impacts.push(()=>{
        const size=Math.min(22,ch*.45);
        c.save(); c.globalAlpha=Math.min(1,(1-t)*4);
        c.drawImage(state,q.x-cw*.47,q.y-ch*.46,size,size); c.restore();
      });
    }
    c.restore();
  }
  // 连线、冲击波先画在兵牌下面，不划穿姓名和兵数。
  for(const draw of flashes) draw();
  for(const {p,text,color,t,compact} of floats) {
    c.font=`bold ${ch>28?15:13}px ${serif}`;
    if(p.x<0||p.x>v.w||p.y<0||p.y>v.h) continue;
    const box=place(v,taken,p,Math.ceil(c.measureText(text).width)+12,20);
    if(!box) {
      if(compact) labels.push(()=>stamp(c,v,p,compact,color,t));
      continue;
    }
    taken.push(box);
    c.save(); c.globalAlpha=Math.min(1,(1-t)*5);
    const d=Math.hypot(p.x-box.x,p.y-box.y),a=Math.min(1,ch*.5/d);
    line(c,color,1.4,p.x+(box.x-p.x)*a,p.y+(box.y-p.y)*a,box.x,box.y);
    c.restore();
    const font=c.font;
    labels.push(()=>{
      c.save(); c.font=font; c.globalAlpha=Math.min(1,(1-t)*5);
      plaque(c,box,text,color,'#221814f5',color+'a0'); c.restore();
    });
  }
  for(const u of m.units) {
    const at=positions.get(u.uid)!, shift=impulse.get(u.uid);
    const inset=ch>30 && (at.x<.44*cw || at.x>v.w-.44*cw || at.y<.45*ch || at.y>v.h-.45*ch);
    if(latest?.actorUid===u.uid){
      c.save();c.strokeStyle='#fff183';c.lineWidth=3;c.beginPath();
      c.ellipse(at.x,at.y+.4*ch,Math.max(5,cw*.51),Math.max(3,ch*.14),0,0,Math.PI*2);c.stroke();c.restore();
    }
    if(inset) c.globalAlpha=.4;
    token(c,v,u,shift?{x:at.x+shift.x,y:at.y+shift.y}:at,art,numbers.get(u.uid)??0,
      latest?.actorUid===u.uid?latest.action:undefined);
    const state=u.starved||u.uid===m.pending?art.status_starved:u.stunned?art.status_stun:u.wall?art.status_stance:undefined;
    if(state && ch>=28) {
      const size=Math.min(20,ch*.42);
      c.drawImage(state,at.x-cw*.49,at.y-ch*.45,size,size);
    }
    if(inset) c.globalAlpha=1;
    if(u===selected) {
      if(art.hud_focus) c.drawImage(art.hud_focus,at.x-cw*.52,at.y-ch*.52,cw*1.04,ch*1.04);
      else brackets(c,at,v);
    }
  }
  for(const draw of impacts) draw();
  for(const draw of labels) draw();
  c.restore();
  return hits;
}