import type { ActiveBuff, BattleUnitState as Unit, CityBattleSession as Battle, GridPos } from '../types/combat';
import { onField } from '../engine/combat/campaignBoard';
import type { Combat } from './combatDamage';

const label=(t:Unit)=>`${t.name}（${t.uid}）`;
function log(b:Battle,uid:string,text:string) {
  b.m1?.units[uid]?.effects.push(`第${b.round}轮 ${uid}·${text}`);
}
function release(b:Battle,t:Unit,buff:ActiveBuff,reason:string) {
  log(b,buff.sourceUid??t.uid,`${buff.name}→${label(t)} ${reason}清除`);
}

/** 同技能即使换了施放者也保留原层位置。军略盾另走原有上限和时序。 */
export function shield(c:Combat,u:Unit,t:Unit,source:string|{id:string;name:string},hp:number,untilEnd=false):void {
  hp=Math.floor(hp);
  if(hp<=0 || !onField(u) || !onField(t)) return;
  const name=typeof source==='string'?source:source.name;
  const skill=u.stats.m4Hero?.skill;
  const key=skill?.name===name?skill.id:name;
  const old=t.buffs.find(x=>x.shieldSkill===key);
  const layer=old??{id:`shield:${key}`,name,kind:'buff',turnsRemaining:1,shieldSkill:key} as ActiveBuff;
  if(!old) t.buffs.push(layer);
  if(!layer.shieldHp || hp>=layer.shieldHp) {
    layer.shieldHp=hp;
    layer.sourceUid=u.uid;
  }
  if(untilEnd) layer.untilEnd=true;
  layer.turnsRemaining=1;
  const message=`${u.name}【${name}】→${label(t)} ${old?'刷新':'施加'}护盾 ${layer.shieldHp} 至${layer.untilEnd?'战终':'轮末'}`;
  c.note(u,message);
  const e=c.emit(u,'buff',message,{skillName:name,targetUids:[t.uid],targetPositions:[t.pos],targetResults:[{uid:t.uid,shieldHp:layer.shieldHp}]});
  if(typeof source!=='string') e.skillId=c.skillId(source);
}

export function debuff(c:Combat,u:Unit,t:Unit,name:string,stat:'attack'|'defense',percent:number,turns:number):void {
  if(!onField(t) || percent<=0 || turns<=0) return;
  const key=stat==='attack'?'atkModPct':'defModPct';
  const old=t.buffs.find(x=>(x[key]??0)<0);
  const buff=old??{id:`down:${stat}`,name,kind:'debuff',turnsRemaining:turns} as ActiveBuff;
  if(!old) t.buffs.push(buff);
  const amount=-percent/100;
  if(amount<=(buff[key]??0)) {
    buff[key]=amount; buff.name=name; buff.sourceUid=u.uid;
  }
  buff.turnsRemaining=turns;
  c.note(u,`${name}→${label(t)} ${old?'刷新':'施加'}${stat==='attack'?'降攻':'降防'} ${-buff[key]!*100}% ${turns}轮（来源 ${buff.sourceUid}）`);
}

function nextOrder(c:Combat) {
  const m=c.b.m1!;
  return m.dotOrder79=(m.dotOrder79??0)+1;
}
export function poison(c:Combat,u:Unit,t:Unit,raw:number,turns:number):boolean {
  if(!onField(t) || raw<=0 || turns<=0) return false;
  const name=u.stats.m4Hero!.skill.name;
  const id=`poison:${u.uid}`;
  const old=t.buffs.find(x=>x.id===id);
  const buff:ActiveBuff={id,name,kind:'debuff',sourceUid:u.uid,sourceForce:c.factor(u),sourceAtk:raw,
    poisonOrder:nextOrder(c),turnsRemaining:turns};
  if(old) Object.assign(old,buff); else t.buffs.push(buff);
  c.note(u,`${name}→${label(t)} ${old?'刷新':'施加'}毒 ${turns}轮，快照 ${raw}×${buff.sourceForce}`);
  return true;
}

const fireKey=(uid:string,cell:number)=>`${uid}:${cell}`;
export function blaze(c:Combat,u:Unit,pos:GridPos,side:number,raw:number,turns:number):boolean {
  if(raw<=0 || turns<=0) return false;
  const {rows,cols,m1}=c.b,r=(side-1)/2,fields=m1!.fires79??={};
  const name=u.stats.m4Hero!.skill.name, order=nextOrder(c), sourceForce=c.factor(u);
  let added=0,refreshed=0;
  for(let y=Math.max(0,pos.row-r);y<=Math.min(rows-1,pos.row+r);y++) {
    for(let x=Math.max(0,pos.col-r);x<=Math.min(cols-1,pos.col+r);x++) {
      const cell=y*cols+x, key=fireKey(u.uid,cell);
      if(fields[key]) refreshed++; else added++;
      fields[key]={sourceUid:u.uid,cell,name,order,sourceAtk:raw,sourceForce,turnsRemaining:turns};
    }
  }
  const message=`${name}·火场 (${pos.col},${pos.row}) 施加 ${added} 格，刷新 ${refreshed} 格，${turns}轮，快照 ${raw}×${sourceForce}`;
  c.note(u,message);
  c.emit(u,'buff',message,{skillId:c.skillId(u.stats.m4Hero!.skill),skillName:name,areaCenter:{...pos},areaSide:side,areaRadius:r});
  return true;
}

export function takeSource(c:Combat,u:Unit):Unit|undefined {
  const uid=u.tactics?.legacySource;
  if(uid==null || !onField(u)) return;
  u.tactics!.legacySource=null;
  c.note(u,`${u.stats.m4Hero!.skill.name}·消费首次受损记录 ${uid}`);
  return c.board.byId.get(uid);
}

/** 队伍清理不触碰他队身上或地图上的已施放效果。 */
export function clearUnit(b:Battle,u:Unit):void {
  const reason=b.status!=='ongoing'?'战终':u.retreated?'撤退':'阵亡';
  for(const buff of u.buffs) release(b,u,buff,reason);
  if(u.buffs.length) u.buffs=[];
  if(u.tactics?.legacySource!=null) log(b,u.uid,`受损记录 ${u.tactics.legacySource} ${reason}清除`);
  if(u.action79) { log(b,u.uid,`行动次数与标记 ${reason}清除`); delete u.action79; }
  if(u.tactics?.legacySource!==undefined) delete u.tactics.legacySource;
  if(u.tactics?.halfShield) delete u.tactics.halfShield;
  if(u.tactics) u.tactics={};
}
export function clearDeparted(b:Battle):void {
  const ended=b.status!=='ongoing';
  for(const u of b.units) if(ended || !u.alive || u.retreated) clearUnit(b,u);
  if(!ended || !b.m1) return;
  if(b.m1.fires79) {
    const seen=new Set<string>();
    for(const f of Object.values(b.m1.fires79)) if(!seen.has(f.sourceUid)) {
      seen.add(f.sourceUid); log(b,f.sourceUid,`${f.name}·火场战终清除`);
    }
    delete b.m1.fires79;
  }
  delete b.m1.dotOrder79;
}

type Tick={order:number;source:Unit;target:Unit;name:string;raw:number;force:number};
/** 在轮末行动完成后的棋盘上取一次目标。先统一结算所有伤害，再扣轮末时长。 */
export function endStatus(c:Combat):void {
  const {b,board}=c,m=b.m1!,fields=m.fires79;
  if(m.dotOrder79 || fields) {
    const ticks:Tick[]=[];
    for(const t of b.units) if(onField(t)) for(const p of t.buffs) if(p.poisonOrder) {
      ticks.push({order:p.poisonOrder,source:board.byId.get(p.sourceUid!)!,target:t,name:p.name,raw:p.sourceAtk!,force:p.sourceForce!});
    }
    if(fields) for(const f of Object.values(fields)) {
      const source=board.byId.get(f.sourceUid)!;
      const pos={row:Math.floor(f.cell/b.cols),col:f.cell%b.cols};
      const team=source.side==='attacker'?'defender':'attacker';
      const target=board.area(pos,1,team,source.targetPreference,source)[0];
      if(target) ticks.push({order:f.order,source,target,name:f.name,raw:f.sourceAtk,force:f.sourceForce});
    }
    ticks.sort((a,d)=>a.order-d.order || board.order.get(a.target)!-board.order.get(d.target)!);
    for(const tick of ticks) if(onField(tick.target)) {
      c.derived(tick.source,[[tick.target,tick.raw]],tick.name,tick.force,'dot');
    }
    if(fields) {
      const expired=new Map<string,number>();
      for(const key in fields) {
        const f=fields[key];
        if(--f.turnsRemaining) continue;
        expired.set(f.sourceUid,(expired.get(f.sourceUid)??0)+1);
        delete fields[key];
      }
      for(const [uid,n] of expired) log(b,uid,`火场 ${n} 格到期清除`);
      if(!Object.keys(fields).length) delete m.fires79;
    }
  }
  let hasPoison=false;
  for(const u of b.units) {
    if(!onField(u)) continue;
    if(u.tactics?.legacySource!==undefined) {
      if(u.tactics.legacySource!==null) c.note(u,`受损记录 ${u.tactics.legacySource} 轮末到期清除`);
      delete u.tactics.legacySource;
    }
    if(!u.buffs.length) continue;
    u.buffs=u.buffs.filter(buff=>{
      if(buff.stunned || buff.untilEnd) return true;
      if(--buff.turnsRemaining<=0) { release(b,u,buff,'到期'); return false; }
      if(buff.poisonOrder) hasPoison=true;
      return true;
    });
  }
  if(!hasPoison && !m.fires79) delete m.dotOrder79;
}

/** Validate only M7.9 transient combat state; dead sources remain valid owners. */
export function validateCombatStatus(b:Battle):void {
  const fail=()=>{ throw new Error('M7.9 战场临时状态无效'); };
  const record=(x:unknown):x is Record<string,unknown>=>!!x && typeof x==='object' && !Array.isArray(x);
  const safeInt=(x:unknown,min=0,max=Number.MAX_SAFE_INTEGER):x is number=>
    typeof x==='number' && Number.isSafeInteger(x) && x>=min && x<=max;
  const positive=(x:unknown):x is number=>typeof x==='number' && Number.isFinite(x) && x>0;
  const units=new Map(b.units.map(u=>[u.uid,u]));
  const m=b.m1;
  if(!m) {
    if(b.units.some(u=>u.action79 || u.tactics?.legacySource!==undefined || u.tactics?.halfShield ||
      u.buffs.some(x=>x.poisonOrder!==undefined || x.shieldSkill!==undefined || x.untilEnd!==undefined))) fail();
    return;
  }
  let maxOrder=0;
  if(m.dotOrder79!==undefined && !safeInt(m.dotOrder79,1)) fail();
  for(const u of b.units) {
    if(u.action79!==undefined && (!record(u.action79) || Object.values(u.action79).some(x=>!safeInt(x)))) fail();
    const legacy=u.tactics?.legacySource;
    if(legacy!==undefined && legacy!==null) {
      const source=units.get(legacy);
      if(u.stats.m4Hero?.skill.effect!=='legacy' || !source || source.side===u.side) fail();
    }
    if(u.tactics?.halfShield!==undefined && (u.tactics.halfShield!==true || u.stats.m4Hero?.skill.effect!=='last_stand')) fail();
    for(const buff of u.buffs) {
      if(buff.untilEnd!==undefined && (typeof buff.untilEnd!=='boolean' || !buff.shieldSkill)) fail();
      if(buff.shieldSkill!==undefined) {
        const source=buff.sourceUid && units.get(buff.sourceUid);
        if(typeof buff.shieldSkill!=='string' || !buff.shieldSkill || !source || source.side!==u.side ||
          !safeInt(buff.shieldHp,1) || !safeInt(buff.turnsRemaining,1,100)) fail();
      }
      const poisonId=buff.id.startsWith('poison:');
      if(poisonId !== (buff.poisonOrder!==undefined)) fail();
      if(buff.poisonOrder!==undefined) {
        const source=buff.sourceUid && units.get(buff.sourceUid);
        if(!safeInt(buff.poisonOrder,1) || !source || source.side===u.side ||
          buff.id!==`poison:${source.uid}` || source.stats.m4Hero?.skill.effect!=='poison' ||
          !positive(buff.sourceAtk) || !positive(buff.sourceForce) || !safeInt(buff.turnsRemaining,1,100)) fail();
        maxOrder=Math.max(maxOrder,buff.poisonOrder);
      }
    }
  }
  if(m.fires79!==undefined) {
    if(!record(m.fires79)) fail();
    for(const [key,value] of Object.entries(m.fires79)) {
      if(!record(value)) fail();
      const f=value as {sourceUid?:unknown;name?:unknown;cell?:unknown;order?:unknown;sourceAtk?:unknown;sourceForce?:unknown;turnsRemaining?:unknown};
      const source=typeof f.sourceUid==='string'?units.get(f.sourceUid):undefined;
      if(!source || source.stats.m4Hero?.skill.effect!=='blaze' || typeof f.name!=='string' || !f.name ||
        !safeInt(f.cell,0,b.cols*b.rows-1) || key!==`${f.sourceUid}:${f.cell}` || !safeInt(f.order,1) ||
        !positive(f.sourceAtk) || !positive(f.sourceForce) || !safeInt(f.turnsRemaining,1,100)) fail();
      maxOrder=Math.max(maxOrder,f.order as number);
    }
  }
  if(maxOrder && (m.dotOrder79===undefined || m.dotOrder79<maxOrder)) fail();
}
