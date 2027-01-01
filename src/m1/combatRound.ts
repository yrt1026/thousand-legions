import type { BattleUnitState as Unit, CityBattleSession as Battle, BattleTurnEvent as Event, BattleRules } from '../types/combat';
import { appendEvents, beginBattleRound, recomputeSessionTotals, restoreBattleRng, retreatAllAttackers } from '../engine/combat/battleSession';
import { campaignBoard, onField } from '../engine/combat/campaignBoard';
import { getUnitEffectiveMove, getUnitEffectiveRange } from '../engine/combat/skillResolver';
import { chebyshevDist } from '../engine/combat/battleGrid';
import { strategyRules } from './strategy';
import { Combat } from './combatDamage';
import { activeSkill, own, rush } from './combatSkills';
import { isM78 } from './roster';
import { pursuit as triggerPursuit } from './combatEffects';
import { clearDeparted } from './combatStatus';
import { actionSegments79, activeAction79, beforeAction79, basicAction79, supportAfter79 } from './combatActions';
import type { Wallet } from './types';

/** 连击段间不能移动。先限定当前射程，再沿用战场的偏好、距离、队号顺序。 */
function nextSegmentTarget(c:Combat,u:Unit) {
  const options=c.board.area(u.pos,2*getUnitEffectiveRange(u)+1,u.side==='attacker'?'defender':'attacker',u.targetPreference,u);
  const score=(t:Unit)=>{
    switch(u.targetPreference) {
      case 'highest_troops': return -t.count;
      case 'lowest_troops': return t.count;
      case 'highest_attack': return -c.attack(t);
      default: return 0;
    }
  };
  return options.sort((a,b)=>score(a)-score(b) || chebyshevDist(u.pos,a.pos)-chebyshevDist(u.pos,b.pos) ||
    (a.uid<b.uid?-1:a.uid>b.uid?1:0))[0];
}

/** 首动、额外、追击都走这里。只有首动消耗粮草，断粮不再尝试额外行动。 */
export function campaignRound(b: Battle, wallet: Wallet, supply: BattleRules['supply']) {
  beginBattleRound(b);
  const state=b.m1!, rng=restoreBattleRng(b), board=campaignBoard(b);
  const v=strategyRules(b.m3Chosen??[], b.m3Rules!);
  const c=new Combat(b,board,v,rng,wallet), modern=isM78(v);
  const visits=new Map<string,number>();
  // 游标之前可能有已行动、已死、已撤的队伍；不从事件反推首动（堵路也占一次机会）。
  for(let i=0;i<b.turnCursor;i++) {
    const id=b.turnQueue[i]; visits.set(id,(visits.get(id)??0)+1);
  }
  function act(u:Unit, extra:number, pursuit=false) {
    let target=board.target(u);
    if(!target) return false;
    const line=state.units[u.uid];
    const first=c.events.length;
    c.steps=0;
    const trial: Partial<Event>={};
    const skill=modern?own(c,u):undefined;
    if(!pursuit && skill) target=beforeAction79(c,u,skill,target);
    if(target) u.lockedTargetUid=target.uid;
    let root=!pursuit && skill?.effect==='peerless'?rush(c,u,trial):undefined;
    const path=root || !target?[]:board.move(u,target);
    c.steps=Math.max(0,path.length-1);
    let movement: Event|undefined;
    if(c.steps && target) {
      movement=c.emit(u,'move',`${u.name} 移至 (${u.pos.col},${u.pos.row})`,{from:path[0],to:u.pos,path,targetUids:[target.uid]});
      if(line){
        (u.tactics??={}).moveRound=b.round;
        const bonus=u.firstMoveBonus??0;
        if(bonus && c.steps>getUnitEffectiveMove(u)-bonus) c.note(u,`神行·首次移动 ${c.steps} 格`);
        u.firstMoveBonus=0;
      }
    }
    if(!root && c.steps && !(skill?.effect==='retaliation' && !pursuit && u.action79?.retaliation!==b.round)) {
      target=board.target(u)!;
      u.lockedTargetUid=target.uid;
    }
    const dist=target?chebyshevDist(u.pos,target.pos):Infinity;
    if(!pursuit && !root && target) {
      root=activeSkill(c,u,target,dist,trial);
      if(!root && skill) root=activeAction79(c,u,target,skill,dist,trial);
    }
    let decisive=root?.destroyed ? root : undefined;
    if(!root && target && dist<=getUnitEffectiveRange(u)) {
      // 只锁定本次行动的总段数；每段结清反应后再索敌、重读攻击快照。
      const segments=actionSegments79(c,u,skill,pursuit);
      for(let i=1;i<=segments && onField(u);i++) {
        if(i>1) {
          target=nextSegmentTarget(c,u);
          if(!target) break;
          u.lockedTargetUid=target.uid;
        }
        root=basicAction79(c,u,target,skill,pursuit,trial);
        if(root.destroyed) decisive=root;
        if(segments>1 && skill?.values.segments) {
          line.segments=(line.segments??0)+1;
          root.message+=`，${skill.name} 第 ${i}/${segments} 段`;
        }
        if(u.basicRangeBonus && chebyshevDist(u.pos,target.pos)>getUnitEffectiveRange(u)-u.basicRangeBonus) c.note(u,`强弓·普攻射程 +${u.basicRangeBonus} 格`);
      }
    }
    if(!pursuit && skill) supportAfter79(c,u,own(c,u),root?.action==='attack');
    if(!root && trial.attemptedSkill) {
      if(movement) Object.assign(movement,trial);
      else (state.idleTrials??=[]).push({round:b.round,actorUid:u.uid,actorName:u.name,attemptedSkill:trial.attemptedSkill,procChance:trial.procChance});
    }
    const last=root??movement;
    if(line) {
      line.actions=(line.actions??0)+1;
      if(pursuit && modern) line.pursuits=(line.pursuits??0)+1;
    }
    const excess=u.count-(u.stats.capacity??u.maxCount);
    if(excess>0 && onField(u)) {
      // 两项比例均为整数百分点。通分后用整数向上取整，避免大兵量的乘积或极小余数失真。
      const count=BigInt(u.count), over=BigInt(excess);
      const numerator=over*(BigInt(v['combat.decayBase'])*count+BigInt(v['combat.decayScale'])*over);
      const denominator=100n*count;
      const loss=Math.min(excess,Number((numerator+denominator-1n)/denominator));
      u.count-=loss;
      if(line) line.decay=(line.decay??0)+loss;
      // 反应和追加之后才衰减，实况不能把该笔前移到反击之前。
      const event=last && last===c.events.at(-1)?last:c.emit(u,'buff',`${u.name} 行动结束`);
      event.decay=loss; event.message+=`，超额衰减 ${loss}`;
    }
    if(extra || pursuit) for(let i=first;i<c.events.length;i++) {
      const e=c.events[i];
      if(e.actorUid!==u.uid) continue;
      if(extra) e.extra=extra;
      if(pursuit) e.pursuit=true;
    }
    if(pursuit || !decisive || (skill?.effect==='hold' && skill.parts?.attack!==false) || u.buffs.some(x=>x.stunned)) return false;
    return triggerPursuit(c,u,decisive,skill?own(c,u):undefined);
  }
  while (b.turnCursor<b.turnQueue.length && board.sides.defender.size && (board.sides.attacker.size || board.waiting)) {
    const id=b.turnQueue[b.turnCursor],u=board.byId.get(id)!;
    if(!onField(u)) { b.turnCursor++; continue; }
    b.activeUnitUid=id;
    const extra=visits.get(id)??0;
    const charge=u.side==='attacker' && !extra ? supply(u) : 'act';
    if(charge==='pause') break;
    b.turnCursor++; visits.set(id,extra+1);
    if(!extra) {
      if(typeof charge==='object') {
        if(!u.starved) b.starvedCount++;
        u.starved=true;
        c.emit(u,'starve',`${u.name} 断粮停动（需 ${charge.need}，余 ${charge.available}）`,{targetUids:[id],targetPositions:[u.pos]});
      } else u.starved=false;
    }
    if(u.buffs.some(x=>x.stunned)) {
      u.buffs=u.buffs.filter(x=>!x.stunned || --x.turnsRemaining>0);
      c.emit(u,'stun',`${u.name} 眩晕，本次停动`,{extra:extra||undefined,targetUids:[id],targetPositions:[u.pos]});
      continue;
    }
    if(u.starved || state.units[id]?.wall) continue;
    if(act(u,extra)) act(u,0,true);
  }
  if(!state.pending && board.sides.defender.size && (board.sides.attacker.size || board.waiting)) c.endRound();
  appendEvents(b,c.events);
  b.rngState=rng.getState();
  recomputeSessionTotals(b);
  if(state.pending) return state.pending;
  b.roundPhase='idle'; b.activeUnitUid=null;
  if(!board.sides.defender.size) b.status='attacker_win';
  else if(!board.sides.attacker.size && !board.waiting) b.status='defender_win';
  for(const u of b.units) {
    u.justEntered=false;
    if(b.status!=='ongoing') {
      u.count=Math.min(u.count,u.stats.capacity??u.maxCount);
    }
  }
  if(b.status==='ongoing' && b.round>=v['combat.roundLimit']) {
    state.timeout=true; retreatAllAttackers(b);
  }
  clearDeparted(b);
  return null;
}
