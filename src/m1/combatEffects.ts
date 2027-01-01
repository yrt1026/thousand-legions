import { addBattleShield, getUnitSkillRange, getUnitEffectiveRange } from '../engine/combat/skillResolver';
import { chebyshevDist } from '../engine/combat/battleGrid';
import { onField } from '../engine/combat/campaignBoard';
import type { BattleTurnEvent as Event, BattleUnitState as Unit } from '../types/combat';
import type { Combat, Hit, Kind } from './combatDamage';
import type { own } from './combatSkills';
import { recoverable } from './skillGrowth';

const memo=(u:Unit):NonNullable<Unit['tactics']>=>u.tactics??={};
export function benefit(c:Combat,u:Unit,t:Unit,name:string,base:number,shield:boolean) {
  const n=Math.floor(base*c.value(name)/100);
  if(n<=0 || !onField(t)) return;
  const amount=shield?addBattleShield(t,name,c.b.round,n,c.v,name==='固守'):Math.min(n,recoverable(t)-t.count);
  if(amount<=0) return;
  if(!shield) t.count+=amount;
  const e=c.emit(u,shield?'buff':'heal',`${u.name}【${name}】→${t.name} ${shield?'护盾':'兵力'} +${amount}`,{
    targetUids:[t.uid],targetPositions:[t.pos],skillName:name,...(shield?{}:{healed:amount}),
    targetResults:[{uid:t.uid,...(shield?{shieldHp:amount}:{healed:amount})}],
  });
  c.note(u,e.message);
}

/** 增伤同区相加、减伤合并封顶。只对同一掷骰下改变了盾后实际结果的军略记贡献。 */
export function adjust(c:Combat,u:Unit,t:Unit,kind:Kind,raw:number,extra?:{name:string;amount:number}) {
  const mods=c.mods(u),v=c.v, round=c.b.round;
  const list:{name:string;amount:number;owner:Unit;guard:boolean}[]=[];
  let bonus=0,reduction=0;
  function add(name:string,amount=c.value(name),owner=u,guard=false) {
    if(!amount) return;
    if(guard) reduction+=amount; else bonus+=amount;
    list.push({name,amount,owner,guard});
  }
  if(extra) {
    bonus+=extra.amount;
    list.push({...extra,owner:u,guard:false});
  }
  if(mods?.frenzy && u.count*100<u.initialCount*v['combat.frenzyThreshold']) add(`狂战（低于入场${v['combat.frenzyThreshold']}%）`,v['combat.frenzy']);
  if(mods?.breaker && t.count>u.count) add('破军（对方兵更多）',v['combat.breaker']);
  if(u.side==='attacker') {
    if(kind==='counter') add('借力');
    if(kind==='attack' || kind==='skill') {
      if(!c.steps) add('以逸待劳');
      else add('势如破竹',Math.min(c.steps*c.value('势如破竹'),v['strategy.势如破竹.cap']));
      if(kind==='skill' && !u.tactics?.firstSkill) add('先声夺人');
      const stacks=Math.floor((u.initialCount-u.count)*100/(u.initialCount*v['strategy.破釜沉舟.step']));
      if(stacks>0) add('破釜沉舟',Math.min(stacks*c.value('破釜沉舟'),v['strategy.破釜沉舟.cap']));
      if(t.count*100<t.initialCount*v['strategy.斩将.threshold']) add('斩将');
      const {attackers,assist}=t.tactics??{};
      if(attackers?.round===round && attackers.ids.some(id=>id!==u.uid)) add('围攻');
      if(kind==='attack') {
        if(u.tactics?.inspired) add('振奋');
        if(c.value('夹击') && getUnitSkillRange(u)===1 && c.board.area(t.pos,3,u.side).length>=v['strategy.夹击.min']) add('夹击');
        if(assist?.round===round && assist.uid!==u.uid) add('策应');
      }
    }
  } else if(kind!=='counter') {
    const m=t.tactics??{};
    const guard=(name:string,owner=t)=>add(name,c.value(name),owner,true);
    if(kind==='attack' && getUnitSkillRange(u)>1 && !m.rangedHit) guard('披坚');
    if(m.hitRound===round) guard('避其锋芒');
    if(kind==='skill' && c.board.area(t.pos,3,t.side).length>1) guard('护阵');
    const broken=u.tactics?.broken;
    if(broken?.round===round) guard('破阵',c.board.byId.get(broken.uid));
  }
  const calc=(off:number,def:number)=>raw*(100+off)/100*(100-Math.min(v['combat.guardCap'],def))/100;
  if(!list.length) return raw;
  const shields=t.buffs.reduce((n,b)=>n+(b.shieldHp??0),0);
  const actual=(n:number)=>Math.min(t.count,Math.max(0,c.integer(n)-shields));
  const value=calc(bonus,reduction), after=actual(value);
  for(const {name,amount,owner,guard} of list) {
    const before=actual(guard?calc(bonus,reduction-amount):calc(bonus-amount,reduction));
    if(before!==after || name===extra?.name) c.note(owner,`${name} ${u.name}→${t.name} 伤害 ${before}→${after}（${after>=before?'+':'−'}${Math.abs(after-before)}）`);
  }
  return value;
}
export function record(c:Combat,u:Unit,hits:Hit[],kind:Kind) {
  if(kind==='shot' || kind==='counter' || kind==='fire') return;
  const round=c.b.round, marker={round,uid:u.uid};
  const real=hits.filter(h=>h.result.killed);
  if(u.side==='attacker') {
    if(kind==='attack') memo(u).inspired=false;
    if(kind==='skill' && real.length) memo(u).firstSkill=true;
    for(const {target:t} of real) {
      const m=memo(t);
      if(c.value('围攻')) {
        if(m.attackers?.round!==round) m.attackers={round,ids:[]};
        if(!m.attackers.ids.includes(u.uid)) m.attackers.ids.push(u.uid);
      }
      if(kind==='skill' && real.length>=c.v['strategy.策应.min'] && c.value('策应')) m.assist=marker;
      if(kind==='attack') {
        if(m.assist?.uid!==u.uid) delete m.assist;
        if(c.steps && c.value('破阵')) m.broken=marker;
      }
    }
  } else if(real.length) {
    if(u.tactics) delete u.tactics.broken;
    for(const {target:t} of real) {
      const m=memo(t); m.hitRound=round;
      if(kind==='attack' && getUnitSkillRange(u)>1) m.rangedHit=true;
      if(onField(t) && !m.emergency && c.value('背水一战') && t.count*100<t.initialCount*c.v['strategy.背水一战.threshold']) {
        m.emergency=true; benefit(c,t,t,'背水一战',t.initialCount,true);
      }
    }
  }
}
export function afterBasic(c:Combat,u:Unit,t:Unit,amount:number,counter:boolean) {
  if(c.mods(u)?.cleave) {
    const side=2*c.v['combat.cleaveRadius']+1;
    const others=c.board.area(t.pos,side,t.side,u.targetPreference,u).filter(x=>x.pos.col!==t.pos.col || x.pos.row!==t.pos.row);
    const event=c.derived(u,others.map(x=>[x,amount*c.v['combat.cleave']/100]),'横斩');
    if(event) {
      event.areaCenter=t.pos;event.areaSide=side;event.areaRadius=(side-1)/2;
      c.note(u,`横斩·${counter?'反击':'普攻'}实损 ${amount}，原格周围 ${event.areaRadius} 格溅射 ${c.v['combat.cleave']}%`);
    }
  }
  if(counter || u.side==='defender') return;
  if(getUnitSkillRange(u)>1) {
    if(onField(t) && chebyshevDist(t.pos,u.pos)<=getUnitEffectiveRange(u) && c.rng.chance(c.value('连射')/100)) {
      const next=c.board.target(u);
      if(!next || chebyshevDist(next.pos,u.pos)>getUnitEffectiveRange(u)) return;
      u.lockedTargetUid=next.uid;
      const e=c.direct(u,[next],'shot',{skillName:'连射',derived:true});
      c.note(u,e.message);
    }
  } else if(c.value('横扫')) {
    const other=c.board.area(t.pos,3,t.side,u.targetPreference,u).find(x=>x.pos.col!==t.pos.col || x.pos.row!==t.pos.row);
    if(other) c.derived(u,[[other,amount*c.value('横扫')/100]],'横扫');
  }
}
export function pursuit(c:Combat,u:Unit,e:Event,skill?:ReturnType<typeof own>) {
  if(!onField(u) || !e.destroyed || !c.board.enemies(u).size || u.side==='defender') return false;
  const m=memo(u), round=c.b.round;
  if((m.pursued??0)<c.value('乘胜追击')) {
    m.pursued=(m.pursued??0)+1;
    c.note(u,'乘胜追击·主动歼灭，追加行动 +1次'); e.message+='，乘胜追击'; return true;
  }
  const uses=m.gearPursuit?.round===round?m.gearPursuit.uses:0;
  if(c.mods(u)?.pursuit && uses<c.v['combat.pursuitLimit'] && c.rng.chance(c.v['combat.pursuit']/100)) {
    m.gearPursuit={round,uses:uses+1};
    c.note(u,'装备追击·主动击灭，追加行动 +1次'); e.message+='，装备追击'; return true;
  }
  if(!skill || skill.parts?.budget===false) return false;
  if(skill.effect==='charge') {
    const state=u.action79??={}, used=state.charge??0;
    // skillAt 已含勇武档；前两种来源成功时不扣个人预算。
    if(used>=skill.values.budget) return false;
    state.charge=used+1;
    c.note(u,`${skill.name}·主动击灭，追击 ${state.charge}/${skill.values.budget}`);
    e.message+=`，${skill.name}追击`; return true;
  }
  if(skill.values.pursuit && c.rng.chance(skill.values.pursuit/100)) {
    c.note(u,`${skill.name}·主动击灭，追加行动 +1次`);
    e.message+=`，${skill.name}追击`; return true;
  }
  return false;
}
