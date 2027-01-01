import type { BattleTurnEvent as Event, BattleUnitState as Unit, GridPos } from '../types/combat';
import { chebyshevDist, manhattanDist } from '../engine/combat/battleGrid';
import { getUnitEffectiveRange, getUnitSkillRange } from '../engine/combat/skillResolver';
import { onField } from '../engine/combat/campaignBoard';
import type { Combat, Hit, DirectOptions } from './combatDamage';
import { consume, heal, rollSkill } from './combatSkills';
import { shield, debuff, poison, blaze, takeSource } from './combatStatus';
import { areaInfo, enemiesAt } from './combatTargets';
import { recoverable } from './skillGrowth';
import type { skillAt } from './roster';

type Skill=ReturnType<typeof skillAt>;
const memo=(u:Unit):Record<string,number>=>u.action79??={};
function first(c:Combat,u:Unit,key:string) {
  const state=memo(u);
  if(state[key]===c.b.round) return false;
  state[key]=c.b.round;
  return true;
}
const sameCell=(a:Unit,b:Unit)=>a.pos.row===b.pos.row && a.pos.col===b.pos.col;
const nearest=(u:Unit)=>(a:Unit,b:Unit)=>chebyshevDist(u.pos,a.pos)-chebyshevDist(u.pos,b.pos);
const strongest=(a:Unit,b:Unit)=>b.count-a.count;
const ratio=(a:Unit,b:Unit)=>a.count/a.initialCount-b.count/b.initialCount;
// area 已按队序返回，每格一队。锁定的主目标优先于同格其他人。
function around(c:Combat,u:Unit,t:Unit,side:number) {
  return enemiesAt(c,u,t.pos,side).map(x=>sameCell(x,t)?t:x);
}
function inRange(c:Combat,u:Unit) {
  return enemiesAt(c,u,u.pos,2*getUnitEffectiveRange(u)+1);
}
function line(c:Combat,u:Unit,t:Unit,reach:number,flanks:boolean) {
  const dx=t.pos.col-u.pos.col,dy=t.pos.row-u.pos.row,horizontal=Math.abs(dx)>=Math.abs(dy);
  const sign=Math.sign(horizontal?dx:dy)||1, hits=[t];
  for(let n=1;n<=reach;n++) for(const d of flanks?[-n,n]:[sign*n]) {
    const p:GridPos=horizontal===flanks?{...t.pos,row:t.pos.row+d}:{...t.pos,col:t.pos.col+d};
    hits.push(...enemiesAt(c,u,p,1));
  }
  return hits;
}
function down(c:Combat,u:Unit,s:Skill,hits:Hit[],stat:'attack'|'defense',primary?:Unit) {
  if(s.parts?.status===false) return;
  for(const {target,result} of hits) {
    if(result.dodged || !onField(target) || (primary && target!==primary)) continue;
    debuff(c,u,target,s.name,stat,s.values.shred,s.values.turns);
    result[stat==='attack'?'atkModPct':'defModPct']=-s.values.shred/100;
  }
}

/** 遗计占用本次行动前的单独窗口，结清反应后再为普通行动索敌。 */
export function beforeAction79(c:Combat,u:Unit,s:Skill,t:Unit) {
  if(s.effect==='retaliation' && u.action79?.retaliation!==c.b.round && s.parts?.target!==false &&
     s.parts?.attack!==false && !u.buffs.some(x=>x.silenced)) {
    const dist=nearest(u);
    return [...c.board.enemies(u)].sort((a,b)=>strongest(a,b)||dist(a,b)||c.board.order.get(a)!-c.board.order.get(b)!)[0];
  }
  if(s.effect!=='legacy') return t;
  const source=takeSource(c,u);
  if(!source || s.parts?.attack===false) return t;
  const pool=inRange(c,u), select=s.parts?.target!==false;
  const primary=!select?pool.find(x=>x===t):onField(source)?source:pool.slice().sort(nearest(u))[0];
  if(!primary) return t;
  const extra=select?pool.filter(x=>!sameCell(x,primary)).sort(strongest).slice(0,s.values.targets-1):[];
  c.direct(u,[primary,...extra],'skill',{skillName:s.name},u.stats.intellect*s.values.damage/100,undefined,{noFollow:true});
  return onField(u)?c.board.target(u):undefined;
}

/** 只有替代普攻的招式在这里返回根事件；九伐物理式交给逐段普攻。 */
export function activeAction79(c:Combat,u:Unit,t:Unit,s:Skill,dist:number,trial:Partial<Event>) {
  if(s.parts?.attack===false || u.buffs.some(x=>x.silenced)) return;
  const v=s.values, select=s.parts?.target!==false, data={skillName:s.name,attemptedSkill:s.name};
  if(s.effect==='retaliation') {
    if(!first(c,u,'retaliation')) return;
    return c.direct(u,select?around(c,u,t,v.side):[t],'skill',{...data,...areaInfo(t.pos,v.side)},
      u.stats.intellect*v.damage/100,undefined,{onHit:h=>down(c,u,s,h,'attack',t)});
  }
  if(s.effect==='alternate') {
    if(dist>getUnitEffectiveRange(u)) return;
    const state=memo(u);
    state.alternate=(state.alternate??0)+1;
    if(state.alternate%2) return;
    return c.direct(u,select?around(c,u,t,v.side):[t],'skill',{...data,...areaInfo(t.pos,v.side)},u.stats.intellect*v.magic/100);
  }
  if(dist>getUnitSkillRange(u) || (s.effect!=='crescent' && s.effect!=='chain_lightning')) return;
  const stat=s.effect==='crescent'?u.stats.bravery:u.stats.intellect;
  if(!rollSkill(c,u,s,stat,trial)) return;
  consume(c,u);
  if(s.effect==='crescent') {
    const hits=select?line(c,u,t,v.reach,true):[t], attack=c.attack(u);
    return c.direct(u,hits,'skill',{...trial,...data,...areaInfo(t.pos,v.reach*2+1)},undefined,undefined,
      {attackFor:x=>attack*(x===t?v.damage:v.flankDamage)/100});
  }
  const hits=[t];
  while(select && hits.length<v.targets) {
    const last=hits[hits.length-1];
    const next=enemiesAt(c,u,last.pos,3).filter(x=>!hits.some(h=>sameCell(h,x))).sort(nearest(last))[0];
    if(!next) break;
    hits.push(next);
  }
  return c.direct(u,hits,'skill',{...trial,...data},u.stats.intellect*v.damage/100);
}

/** 只在有合法普攻目标时消费首攻。追击保留明确的普攻连击，不启动九伐或劫营。 */
export function actionSegments79(c:Combat,u:Unit,s:Skill|undefined,pursuit:boolean):number {
  c.basicSegments=segmentCount(c,u,s,pursuit);
  return c.basicSegments;
}
function segmentCount(c:Combat,u:Unit,s:Skill|undefined,pursuit:boolean):number {
  if(!s || s.parts?.attack===false) return 1;
  if(s.effect==='seize' || s.effect==='long_shot') return s.values.segments;
  if(pursuit) return s.effect==='ambush' && u.action79?.ambush && c.steps?s.values.movedSegments:1;
  if(s.effect==='alternate' && !u.buffs.some(x=>x.silenced)) return s.values.segments;
  if(s.effect==='ambush') {
    if(!u.action79?.ambush) { memo(u).ambush=1; return s.values.segments; }
    if(c.steps) return s.values.movedSegments;
  }
  return 1;
}

function balance(c:Combat,u:Unit,s:Skill) {
  const targets=s.parts?.target===false?[]:c.board.area(u.pos,2*getUnitEffectiveRange(u)+1,u.side)
    .filter(x=>x!==u).sort(ratio).slice(0,s.values.targets);
  for(const a of [u,...targets]) shield(c,u,a,s,u.stats.leadership*s.values.shield/100);
}

/** 普攻扩展仍进入原本的军略、装备和反应管线。额外打击另结算，不能替换根事件。 */
export function basicAction79(c:Combat,u:Unit,t:Unit,s:Skill|undefined,pursuit:boolean,trial:Partial<Event>):Event {
  if(!s) return c.direct(u,[t],'attack',trial);
  const {effect,values:v,parts}=s, select=parts?.target!==false, attack=parts?.attack!==false, status=parts?.status!==false;
  const opts:DirectOptions={}, data:Partial<Event>={...trial};
  let hits=[t], power:number|undefined;
  if(effect==='balance' && !pursuit && status && first(c,u,'balance')) balance(c,u,s);
  if(effect==='raid' && !pursuit && first(c,u,'raid')) {
    const dist=nearest(u);
    if(select) hits.push(...inRange(c,u).filter(x=>!sameCell(x,t)).sort((a,b)=>b.stats.agility-a.stats.agility||dist(a,b)).slice(0,v.targets));
    if(attack) opts.attackFor=x=>x===t?c.attack(u):c.attack(u)*v.damage/100;
    opts.onHit=h=>down(c,u,s,h,'attack');
  }
  if(effect==='crossing' && !pursuit && (u.action79?.crossing??0)<v.battleLimit) {
    memo(u).crossing=(u.action79?.crossing??0)+1;
    if(select) hits.push(...inRange(c,u).filter(x=>!sameCell(x,t)).sort(nearest(u)).slice(0,v.targets));
    opts.onHit=h=>down(c,u,s,h,'defense');
  }
  if(effect==='cavalry_charge' && select && !pursuit) hits=line(c,u,t,v.reach,false);
  if(effect==='hold') {
    if(select) { hits=around(c,u,t,v.side); Object.assign(data,areaInfo(t.pos,v.side)); }
    opts.onHit=h=>down(c,u,s,h,'defense');
  }
  if(attack) switch(effect) {
    case 'charge': power=c.attack(u)*(100+(c.steps?v.movedDamage:v.damage))/100; break;
    case 'long_shot': power=c.attack(u)*(100+(manhattanDist(u.pos,t.pos)>=v.distance?v.damage:0))/100; break;
    case 'balance': case 'crossing': power=c.attack(u)+v.attackBonus; break;
    case 'alternate': if(!pursuit && !u.buffs.some(x=>x.silenced)) power=c.attack(u)*v.damage/100; break;
    case 'cavalry_charge': {
      const boosted=c.attack(u)*(100+c.steps*v.moveRate)/100;
      opts.attackFor=x=>x===t?boosted:boosted*v.damage/100;
      break;
    }
    case 'last_stand':
      power=c.attack(u)+u.stats.toughness*v.toughnessRate/100;
      if(!pursuit && u.count*100<=u.initialCount*v.threshold) {
        power=power*v.damage/100;
        if(select) { hits=enemiesAt(c,u,u.pos,v.side); Object.assign(data,areaInfo(u.pos,v.side)); }
      }
      break;
    case 'hold':
      opts.attackFor=x=>(c.attack(u)*(x===t?v.damage:v.flankDamage)+u.stats.toughness*(x===t?v.toughnessRate:v.flankRate))/100;
      opts.noCounter=opts.noFollow=true;
      break;
  }
  // 普攻本身被技能改写才标记；另发的技能、治疗、护盾不把来源带回普通攻击。
  if(power!==undefined || opts.attackFor || hits.length>1 || c.basicSegments>1 || (opts.onHit && status)) data.skillId=c.skillId(s);
  if(!pursuit && status && effect==='poison') opts.onHit=([h],event)=>{
    if(!h || h.result.dodged) return;
    for(const victim of select?enemiesAt(c,u,t.pos,v.side):[t]) {
      if(poison(c,u,victim,u.stats.intellect*v.damage/100,v.turns)) event.skillId=c.skillId(s);
    }
  };
  if(!pursuit && status && effect==='blaze') opts.onHit=([h],event)=>{
    if(h?.result.killed && first(c,u,'blaze') && blaze(c,u,t.pos,select?v.side:1,u.stats.intellect*v.damage/100,v.turns)) event.skillId=c.skillId(s);
  };
  const root=c.direct(u,hits,'attack',data,power,undefined,opts);
  if(pursuit || !onField(u) || !attack) return root;
  if(effect==='discord' && !root.isDodge && first(c,u,'discord') && select) {
    const others=enemiesAt(c,u,t.pos,v.side).filter(x=>!sameCell(x,t)).sort(nearest(t)).slice(0,v.targets);
    if(others.length) c.direct(u,others,'skill',{skillName:s.name},(c.attack(u)*v.damage+u.stats.intellect*v.magic)/100,undefined,{noFollow:true});
  }
  if(effect==='thunder_centers' && first(c,u,'thunder')) {
    const dist=nearest(u);
    const centers=select?inRange(c,u).sort((a,b)=>strongest(a,b)||dist(a,b)).slice(0,v.targets):onField(t)?[t]:[];
    const victims=new Set(centers.flatMap(x=>select?enemiesAt(c,u,x.pos,v.side):[x]));
    if(victims.size) c.direct(u,[...victims].sort((a,b)=>c.board.order.get(a)!-c.board.order.get(b)!),
      'skill',{skillName:s.name,...areaInfo(centers[0].pos,v.side)},u.stats.intellect*v.damage/100,undefined,{noFollow:true});
  }
  return root;
}

export function supportAfter79(c:Combat,u:Unit,s:Skill|undefined,basic:boolean) {
  if(!s || s.parts?.status===false || !onField(u)) return;
  const {effect,values:v,name}=s, benevolence=effect==='convert';
  if(!benevolence && !(basic && effect==='green_sac')) return;
  if(!first(c,u,benevolence?'convert':'green')) return;
  const friends=s.parts?.target===false?[u]:benevolence?[...c.board.sides[u.side]].sort((a,b)=>ratio(a,b)||c.board.order.get(a)!-c.board.order.get(b)!)
    :c.board.area(u.pos,v.side,u.side);
  const hurt=friends.filter(x=>x.count<recoverable(x));
  if(hurt.length) return heal(c,u,benevolence?hurt.slice(0,v.targets):hurt,s,{skillName:name});
  const hp=(benevolence?u.stats.leadership:u.stats.intellect)*v.shield/100;
  shield(c,u,u,s,hp);
  const other=benevolence && friends.find(x=>x!==u);
  if(other) shield(c,u,other,s,hp);
}
