import { isM78, skillAt } from './roster';
import { chebyshevDist, manhattanDist } from '../engine/combat/battleGrid';
import { calculateSkillProcChance } from '../engine/combat/damageMath';
import { getUnitSkillRange } from '../engine/combat/skillResolver';
import { onField } from '../engine/combat/campaignBoard';
import type { BattleTurnEvent as Event, BattleUnitState as Unit, ActiveBuff } from '../types/combat';
import type { Combat, Hit } from './combatDamage';
import { benefit } from './combatEffects';
import { debuff } from './combatStatus';
import { recoverable } from './skillGrowth';
import { areaInfo, enemiesAt, landing } from './combatTargets';

type Skill=ReturnType<typeof skillAt>;
export function own(c:Combat,u:Unit) {
  const d=u.stats.m4Hero;
  if(!d) return;
  let s=c.skills.get(u);
  if(!s){ s=skillAt(d,u.stats.level,c.v,u.stats); c.skills.set(u,s); }
  if(s.troop==='all' || s.troop===u.category) return s;
}
function available(c:Combat,u:Unit,s:Skill) {
  const {roundLimit,battleLimit}=s.values, m=u.tactics?.casts;
  return !m || ((!roundLimit || m.round!==c.b.round || m.uses<roundLimit) && (!battleLimit || m.total<battleLimit));
}
export function rollSkill(c:Combat,u:Unit,s:Skill,stat:number,trial:Partial<Event>) {
  if(!available(c,u,s) || u.buffs.some(x=>x.silenced)) return false;
  trial.attemptedSkill=s.name;
  trial.procChance=calculateSkillProcChance(s.values.proc/100,stat,u.stats.skillLevel??1,0,c.v);
  return c.rng.chance(trial.procChance);
}
export function consume(c:Combat,u:Unit) {
  const m=u.tactics??={}, old=m.casts;
  m.casts={round:c.b.round,uses:old?.round===c.b.round?old.uses+1:1,total:(old?.total??0)+1};
}
export function passive(c:Combat,u:Unit,s:Skill) {
  if(!available(c,u,s) || !c.rng.chance((s.values.proc??(s.effect==='wall'?100:0))/100)) return false;
  consume(c,u); return true;
}
export function basicBonus(c:Combat,u:Unit,t:Unit,miss?:string) {
  const s=own(c,u);
  if(!s) return;
  const v=s.values;
  let condition:string, met:boolean;
  switch(s.effect) {
    case 'charge': condition='移动后'; met=!!c.steps; break;
    case 'hold': condition='未移动'; met=!c.steps; break;
    case 'ambush': condition=`仅入场首轮（第${u.enteredOnRound}轮）`; met=u.enteredOnRound===c.b.round; break;
    case 'last_stand': condition=`击前 ${u.count} / 入场 ${u.initialCount} 兵，不高于 ${v.threshold}%`; met=u.count*100<=u.initialCount*v.threshold; break;
    case 'long_shot': {
      const d=manhattanDist(u.pos,t.pos); condition=`曼哈顿距离 ${d} 格，至少 ${v.distance} 格`; met=d>=v.distance; break;
    }
    default: return;
  }
  if(miss) {
    c.note(u,`武将技·${s.name}（${condition}；${miss}，未触发，伤害 +0）`);
    return;
  }
  const ok=met && passive(c,u,s);
  const result=ok?`触发，普攻直伤 +${v.damage}%`:!met?'条件不符，未触发':!available(c,u,s)?'次数用尽，未触发':`未触发，发动率 ${v.proc}%`;
  return {name:`武将技·${s.name}（${condition}；${result}）`,amount:ok?v.damage:0};
}
export function spoils(c:Combat,u:Unit,e:Event) {
  const s=own(c,u);
  if(!e.killed || !s || !['seize','convert'].includes(s.effect) || !passive(c,u,s)) return;
  const line=c.line(u), v=s.values;
  line.directKills+=e.killed;
  if(s.effect==='seize') {
    e.seized=Math.floor(line.directKills*v.grain)-line.seized;
    line.seized+=e.seized; c.w.grain+=e.seized;
    e.message+=`，${s.name} 即时粮草 +${e.seized}`;
  } else {
    // 单撤再入会换队伍 uid；同场同将只结转未满一批的实杀，已记的收编留在原行。
    let carry=0;
    for(const uid in c.b.m1!.units) {
      const prior=c.board.byId.get(uid);
      if(prior?.retreated && prior.generalId===u.generalId) carry=(carry+c.line(prior).directKills)%v.step;
    }
    const batches=Math.floor((carry+line.directKills)/v.step);
    e.converted=Math.floor(batches*v.troops)-line.converted;
    line.converted+=e.converted;
    e.message+=`，${s.name} 战后预备兵 +${e.converted}`;
  }
  c.note(u,e.message);
}
export function fire(c:Combat,u:Unit,t:Unit) {
  const s=own(c,u);
  if(!s || s.parts?.attack===false || !['fire','inferno'].includes(s.effect)) return;
  const v=s.values;
  if(v.roundLimit===1) {
    if(u.tactics?.firstBasicRound===c.b.round) return;
    (u.tactics??={}).firstBasicRound=c.b.round;
  }
  const targets=s.parts?.target===false?(onField(t)?[t]:[]):enemiesAt(c,u,t.pos,v.side);
  if(!targets.length || !passive(c,u,s)) return;
  c.direct(u,targets,'skill',{skillName:s.name,areaCenter:t.pos,areaRadius:Math.floor(v.side/2),areaSide:v.side,
    procChance:v.proc/100,attemptedSkill:s.name},u.stats.intellect*v.damage/100,t);
}

/** 范围技保留首目标，百步全随机；日志保留掷前权重、抽中顺序，反应另按队序。 */
function select(c:Combat,pool:Unit[],anchor:Unit,s:Skill,trial:Partial<Event>) {
  const n=s.values.targets, random=s.effect==='hundred_paces';
  if(!random && pool.length<=n) return pool;
  const targets:Unit[]=[];
  if(!random && pool.length) {
    const primary=pool.slice().sort((a,b)=>chebyshevDist(a.pos,anchor.pos)-chebyshevDist(b.pos,anchor.pos) || (a.uid<b.uid?-1:1))[0];
    targets.push(primary);
  }
  const options=pool.map((u,i)=>({uid:u.uid,slot:i+1,weight:c.v[`combat.target.${s.effect}.${i+1}`]??1})).filter(x=>x.uid!==targets[0]?.uid);
  const picks:number[]=[];
  trial.targetDraw={pool:options,picks};
  const left=options.filter(x=>x.weight>0);
  while(targets.length<n && left.length) {
    const total=left.reduce((sum,x)=>sum+x.weight,0), roll=c.rng.next();
    let acc=0;
    const i=left.findIndex(x=>roll<(acc+=x.weight)/total);
    const [pick]=left.splice(i,1); picks.push(pick.slot); targets.push(pool[pick.slot-1]);
  }
  return targets.sort((a,b)=>c.board.order.get(a)!-c.board.order.get(b)!);
}
function allyAnchor(c:Combat,u:Unit,side:number) {
  let best=u,score=-1;
  for(const a of c.board.area(u.pos,2*getUnitSkillRange(u)+1,u.side)) {
    const value=c.board.area(a.pos,side,u.side).reduce((sum,t)=>sum+Math.max(0,recoverable(t)-t.count)+c.v['combat.healAnchor'],0);
    if(value>score){ best=a; score=value; }
  }
  return best;
}
export function heal(c:Combat,u:Unit,targets:Unit[],s:Skill,trial:Partial<Event>) {
  const benevolence=s.effect==='convert';
  const excess:[Unit,number][]=[];
  let all=0, others=0;
  const results=targets.map(t=>{
    const missing=Math.max(0,recoverable(t)-t.count), fraction=missing*s.values.heal/100;
    const raw=Math.floor(benevolence ? Math.min(fraction,u.stats.leadership*s.values.healRate/100)
      : fraction+u.stats.intellect*(s.values.healRate??0)/100);
    const healed=Math.min(missing,raw);
    t.count+=healed; all+=healed;
    if(u!==t) others+=healed;
    if(healed && c.value('振奋')) (t.tactics??={}).inspired=true;
    if(raw>healed) excess.push([t,raw-healed]);
    return {uid:t.uid,healed};
  });
  const line=c.line(u);
  if(!benevolence) line.healed=(line.healed??0)+others;
  const e=c.emit(u,'heal',`${u.name}【${s.name}】治疗 ${all} 兵（友军 ${others}）`,{...trial,skillId:c.skillId(s),healed:all,
    targetUids:targets.map(t=>t.uid),targetPositions:targets.map(t=>t.pos),targetResults:results});
  c.note(u,e.message);
  for(const [ally,amount] of excess) benefit(c,u,ally,'妙手回春',amount,true);
  if(others && c.value('援护') && !u.tactics?.aided) {
    (u.tactics??={}).aided=true; benefit(c,u,u,'援护',others,false);
  }
  return e;
}
export function rush(c:Combat,u:Unit,trial:Partial<Event>) {
  const s=own(c,u);
  if(s?.effect!=='peerless' || s.parts?.move===false || !rollSkill(c,u,s,u.stats.agility,trial)) return;
  const v=s.values;
  consume(c,u);
  const spot=landing(c,u,v.side,s.parts?.target===false);
  if(!spot) return c.emit(u,'buff',`${u.name}【${s.name}】四邻无空格，本次空过`,trial);
  const from=u.pos,{to,target}=spot;
  u.lockedTargetUid=target.uid;
  c.board.jump(u,to);
  const move=c.emit(u,'move',`${u.name}【${s.name}】突进至 (${to.col},${to.row})`,{skillId:c.skillId(s),from,to,targetUids:[target.uid]});
  const targets=s.parts?.target===false?[target]:enemiesAt(c,u,to,v.side);
  if(!targets.length) return move;
  if(s.parts?.attack===false) return c.direct(u,[target],'attack');
  return c.direct(u,targets,'skill',{...trial,skillId:'peerless',skillName:s.name,...areaInfo(to,v.side)},c.attack(u)*v.damage/100);
}
export function activeSkill(c:Combat,u:Unit,t:Unit,dist:number,trial:Partial<Event>) {
  const s=own(c,u);
  if(!s || !available(c,u,s) || u.buffs.some(x=>x.silenced)) return;
  const primary={heaven_thunder:'intellect',green_sac:'intellect',peerless:'agility',roar:'toughness',hundred_paces:'bravery'} as const;
  const effect=s.effect;
  if(s.parts?.attack===false || (isM78(c.v) && (effect==='green_sac' || (effect==='peerless' && s.parts?.move!==false)))) return;
  if(!(effect in primary)) return;
  const range=getUnitSkillRange(u), support=effect==='green_sac', random=effect==='hundred_paces';
  if(!support && dist>range) return;
  const v=s.values,stat=primary[effect as keyof typeof primary];
  const radius=random?range:v.radius, side=2*radius+1;
  const anchor=support?allyAnchor(c,u,side):effect==='heaven_thunder'?t:u;
  const pool=c.board.area(anchor.pos,side,support?u.side:t.side,support?undefined:u.targetPreference,u);
  if(!pool.length) return;
  if(!rollSkill(c,u,s,u.stats[stat],trial)) return;
  // 无双、咆哮、天雷的新版方阵由 area 按偏好逐格取一队，不再抽签截断。
  const fullSquare=isM78(c.v) && !support && !random && v.side!==undefined;
  const targets=s.parts?.target===false ? [t] : fullSquare ? pool : select(c,pool,support?anchor:t,s,trial);
  if(!targets.length) return;
  consume(c,u);
  trial.skillName=s.name; trial.skillId=effect as keyof typeof primary;
  if(!random) {trial.areaCenter=anchor.pos; trial.areaRadius=radius; trial.areaSide=side;}
  if(support) return heal(c,u,targets,s,trial);
  const a=effect==='heaven_thunder'?u.stats.intellect:c.attack(u);
  return c.direct(u,targets,'skill',trial,a*v.damage/100);
}
export function controls(c:Combat,u:Unit,hits:Hit[],e:Event) {
  const s=own(c,u);
  if(!s || s.parts?.status===false) return;
  for(const {target:t,result:r} of hits) {
    if(!onField(t) || r.dodged) continue;
    const v=s.values;
    const buff:ActiveBuff={id:`${s.id}_${u.uid}`,name:s.name,kind:'debuff',turnsRemaining:v.turns,sourceUid:u.uid};
    if(s.effect==='heaven_thunder' && c.rng.chance(v.stun/100)) {
      r.stunned=buff.stunned=true; buff.turnsRemaining=v.stunTurns;
      e.message+=`；${t.name}眩晕 ${v.stunTurns} 次行动`;
    } else if(s.effect==='roar' && v.shred) {
      r.atkModPct=-v.shred/100;
      debuff(c,u,t,s.name,'attack',v.shred,v.turns);
      e.message+=`；${t.name}降攻 ${v.shred}% ${v.turns}轮`;
      continue;
    } else continue;
    t.buffs=t.buffs.filter(x=>x.id!==buff.id); t.buffs.push(buff);
  }
  c.note(u,e.message);
}
