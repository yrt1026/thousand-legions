import type { BattleUnitState as Unit, CityBattleSession as Battle, BattleTurnEvent as Event, BattleTargetResult as Result } from '../types/combat';
import type { SeededRNG } from '../engine/rng';
import { onField, type CampaignBoard } from '../engine/combat/campaignBoard';
import { getBuffStatMods } from '../engine/combat/damageMath';
import { basicStat, defenseStat } from './troops';
import type { Wallet } from './types';
import type { Values } from './params';
import { adjust, afterBasic, benefit, record } from './combatEffects';
import { basicBonus, controls, fire, own, passive, spoils } from './combatSkills';
import { isM78, type skillAt } from './roster';
import { creditGrowth, combatGrowthAxis } from './skillGrowth';
import { clearUnit, endStatus, shield } from './combatStatus';

export function force(n:number, base:number, v:Values) {
  if(n<=0) return 0;
  if(n>base) return 1+v['combat.forceLog']*Math.log(n/base);
  if(base===1) return 1;
  return v['combat.forceFloor']+v['combat.forceGain']*((n-1)/(base-1))**v['combat.exponent'];
}
export const memory=(u:Unit): NonNullable<Unit['tactics']> => u.tactics??={};
export type Kind='attack'|'skill'|'counter'|'shot'|'fire';
export type Hit={target:Unit; result:Result; before:number};
export type DirectOptions={
  attackFor?:(t:Unit)=>number;noReaction?:boolean;noCounter?:boolean;noFollow?:boolean;force?:number;onHit?:(hits:Hit[],event:Event)=>void;
  /** 不传按整段实损吸血，指定队伍只算该队，null 禁止整段吸血（含嗜血）。 */
  drainTarget?:Unit|null;
};

const attributes=['crit','pierce','dodge','hit','riposte','drain','reflect'] as const;
const categories=['infantry','cavalry','archer'] as const;

/** 一次调用只持有本轮临时索引和新增日志。所有跨轮/暂停状态放在 session 内。 */
export class Combat {
  readonly events: Event[]=[];
  readonly skills=new Map<Unit,ReturnType<typeof skillAt>>();
  private readonly attrs:Record<Unit['side'],Values>={attacker:{},defender:{}};
  private readonly vs:Record<Unit['category'],Values>={infantry:{},cavalry:{},archer:{}};
  private readonly strategies:Values=Object.create(null);
  private readonly m78:boolean;
  private readonly waitingLegacy=new Set<Unit>();
  steps=0;
  // 仅本次普攻的已锁定段数，用来区分连击与后续普通出手，不入战斗状态。
  basicSegments=1;
  constructor(readonly b:Battle,readonly board:CampaignBoard,readonly v:Values,readonly rng:SeededRNG,readonly w:Wallet) {
    // 只展开本轮锁定的规则，装备、兵数与状态仍在每次命中时读取。
    this.m78=isM78(v);
    for(const side of ['attacker','defender'] as const) for(const u of board.sides[side]) {
      if(u.stats.m4Hero?.skill.effect==='legacy' && u.tactics?.legacySource===undefined && own(this,u)?.parts?.status!==false && own(this,u)) this.waitingLegacy.add(u);
    }
    for(const side of ['attacker','defender'] as const) {
      for(const key of attributes) this.attrs[side][key]=v[`combat.${side}.${key}`]??0;
    }
    for(const a of categories) for(const t of categories) this.vs[a][t]=v[`combat.vs.${a}.${t}`];
    for(const name of b.m3Chosen??[]) this.strategies[name]??=v[`strategy.${name}`]??0;
  }
  line(u:Unit) { return this.b.m1!.units[u.uid]; }
  mods(u:Unit) { return this.line(u)?.mods; }
  value(name:string) { return this.strategies[name]??0; }
  attr(u:Unit,key:typeof attributes[number]) {
    return this.attrs[u.side][key]+(this.mods(u)?.[key]??0);
  }
  note(u:Unit,text:string) { this.line(u)?.effects.push(`第${this.b.round}轮 ${u.name}·${text}`); }
  // V2 名册 ID 不限于共享引擎的旧技能枚举。只标事件来源，不写入武将面板或施放判定。
  skillId(skill:{id:string}) { return skill.id as NonNullable<Event['skillId']>; }
  emit(u:Unit,action:Event['action'],message:string,data:Partial<Event>={}) {
    const e:Event={round:this.b.round,actorUid:u.uid,actorName:u.name,side:u.side,action,message,from:u.pos,...data};
    // 技能直击、毒火结算均来自武将。其他事件由触发分支显式指定，不能据技能名猜测。
    if((action==='skill' || action==='dot') && u.stats.m4Hero) e.skillId=this.skillId(u.stats.m4Hero.skill);
    this.events.push(e);
    return e;
  }
  factor(u:Unit,n=u.count) { return force(n,u.stats.baseline??u.maxCount,this.v); }
  attack(u:Unit,extra=0) {
    const a=u.side==='attacker' ? u.baseAtk+basicStat(u,this.v)+extra : u.stats.bravery;
    return Math.max(0,a*(1+getBuffStatMods(u).atkModPct));
  }
  defense(t:Unit) {
    const d=t.side==='attacker' ? t.baseDef+defenseStat(t,this.v) : t.stats.toughness*(1+this.b.cityDefenseBonusPct/100);
    return Math.max(0,d*(1+getBuffStatMods(t).defModPct));
  }
  integer(raw:number) {return raw>0 ? Math.max(this.v['combat.positiveMin'],Math.floor(raw)) : 0;}
  apply(u:Unit,t:Unit,raw:number,r:Result,trackSource=false) {
    let left=this.integer(raw);
    for(let i=0;i<t.buffs.length;i++) {
      if(!left) break;
      const buff=t.buffs[i];
      if(!buff.shieldHp) continue;
      const absorbed=Math.min(left,buff.shieldHp);
      r.absorbed=(r.absorbed??0)+absorbed;
      left-=absorbed; buff.shieldHp-=absorbed;
      const owner=buff.sourceUid ? this.board.byId.get(buff.sourceUid) : t;
      if(owner) this.note(owner,`${buff.name}·${t.name} 护盾消耗 ${absorbed}，${buff.shieldHp?`剩余 ${buff.shieldHp}`:'耗尽清除'}`);
      if(!buff.shieldHp) t.buffs.splice(i--,1);
    }
    const lost=Math.min(left,t.count);
    r.killed=r.damage=lost;
    if(!lost) return;
    if(u.side==='attacker' && t.side==='defender') {
      // 同一守军跨战共享生成兵数额度。没有历史字段时按入场前已损兵数折算。
      const spent=t.xpSpentBefore??(t.maxCount-t.initialCount);
      const eligible=Math.min(lost,Math.max(0,t.maxCount-spent-t.totalDamageTaken));
      u.xpKills=(u.xpKills??u.totalKills)+eligible;
    }
    t.count-=lost; t.totalDamageTaken+=lost;
    u.totalKills+=lost; u.totalDamageDealt+=lost;
    if(t.side==='attacker') memory(t).losses=(memory(t).losses??0)+lost;
    if(trackSource && this.waitingLegacy.size) for(const ally of this.waitingLegacy) {
      if(t===ally || t.side!==ally.side || !onField(ally)) continue;
      memory(ally).legacySource=u.uid;
      this.waitingLegacy.delete(ally);
      this.note(ally,`${ally.stats.m4Hero!.skill.name}·${t.name} 首次受损，记录来源 ${u.name}（${u.uid}）`);
    }
    if(t.count && t.stats.m4Hero?.skill.effect==='last_stand' && !t.tactics?.halfShield) {
      const guard=own(this,t);
      if(guard && guard.parts?.status!==false && t.count*100<=t.initialCount*guard.values.threshold) {
        memory(t).halfShield=true;
        shield(this,t,t,guard,t.initialCount*guard.values.shield/100,true);
      }
    }
    if(!t.count) {
      t.alive=false; t.lockedTargetUid=null;
      this.board.remove(t);
    }
  }
  finish(e:Event,u:Unit,hits:Hit[]) {
    e.targetUids=hits.map(h=>h.target.uid);
    e.targetPositions=hits.map(h=>h.target.pos);
    e.targetResults=hits.map(h=>h.result);
    e.damage=e.killed=hits.reduce((n,h)=>n+(h.result.killed??0),0);
    const destroyed=hits.filter(h=>!h.target.alive);
    e.destroyed=destroyed.length;
    let details='';
    if(hits.length===1) {
      const r=hits[0].result;
      details=r.dodged?'，闪避':r.blocked?'，未破防':`${r.critLayers?`，暴击 ${r.critLayers} 重`:''}${r.absorbed?`，吸盾 ${r.absorbed}`:''}`;
    }
    e.message=`${u.name}【${e.skillName??(e.action==='counter'?'反击':'普攻')}】→${hits.length===1?hits[0].target.name:`${hits.length} 队`}${details}，实损 ${e.killed}${destroyed.length?`，击灭 ${destroyed.length} 队`:''}`;
    // 直击、反击、派生共用一处归属；同段所有目标扣损后才更新下一段的属性。
    const axis=e.killed && u.side==='attacker' && this.m78 && combatGrowthAxis(u);
    if(axis) {
      const before=u.recruits??0, stat=u.stats[axis];
      const loss=hits.reduce((sum,h)=>sum+(h.target.side!==u.side ? h.result.killed??0 : 0),0);
      creditGrowth(this.b,u,loss);
      // skillAt 依赖最终五维，不依赖累计实损或余数。
      if(u.stats[axis]!==stat) this.skills.delete(u);
      const recruits=(u.recruits??0)-before;
      if(recruits>0) {
        e.recruits=recruits;
        e.message+=`，新兵 +${recruits}`;
      }
    }
    for(const {target:t} of destroyed) this.emit(t,'destroy',`${t.name} 兵力归零，溃散`,{targetPositions:[t.pos]});
  }
  /** 派生段由调用者指定比例和基数；只计算一次来源 F，不走任何受击反应。 */
  derived(u:Unit,parts:[Unit,number][],name:string,f=this.factor(u),action:Event['action']='attack') {
    const hits:Hit[]=[];
    for(const [target,base] of parts) {
      if(!onField(target) || !(base>0)) continue;
      const h={target,before:target.count,result:{uid:target.uid}};
      hits.push(h); this.apply(u,target,base*f,h.result);
    }
    if(!hits.length) return;
    const e=this.emit(u,action,'',{derived:true,skillName:name,reflected:action==='counter'||undefined});
    this.finish(e,u,hits);
    if(e.destroyed) for(const h of hits) if(!h.target.alive) clearUnit(this.b,h.target);
    this.note(u,e.message);
    return e;
  }
  strike(u:Unit,t:Unit,kind:Kind,a:number,f:number,original?:Unit,trackSource=false) {
    const r:Result={uid:t.uid,damage:0,killed:0};
    const mods=this.mods(u), v=this.v;
    const miss=this.attr(t,'dodge')-this.attr(u,'hit');
    const dodge=miss-(mods?.insight?v['combat.insight']:0);
    if(mods?.insight && miss>0 && dodge<miss && dodge<100) this.note(u,`洞察·直击 ${t.name}，闪避率 ${Math.min(miss,100)}%→${Math.max(0,dodge)}%`);
    if(u.elite!=='必中' && this.rng.chance(dodge/100)) { r.dodged=true; return r; }
    const d=u.elite==='破防' ? 0 : this.defense(t)*Math.max(0,100-this.attr(u,'pierce'))/100;
    if(d>0 && d>=v['combat.block']*a) {r.blocked=true; return r;}
    if(!(a>0)) return r;
    const crit=this.attr(u,'crit');
    r.critLayers=Math.floor(crit/100)+Number(this.rng.chance((crit%100)/100));
    const mul=1+r.critLayers*(v['combat.critDamage']+(mods?.critDamage??0))/100;
    const vs=kind==='skill'||kind==='fire'?100:this.vs[u.category][t.category];
    const raw=(a*a/(a+d))*vs/100*mul*f;
    const bonus=kind==='attack' && !this.m78?basicBonus(this,u,t):t===original?{name:'原格增伤',amount:own(this,u)!.values.center}:undefined;
    const n=kind==='shot'?raw*v['strategy.连射.damage']/100:adjust(this,u,t,kind,raw,bonus);
    this.apply(u,t,n,r,trackSource);
    return r;
  }
  direct(u:Unit,targets:Unit[],kind:Exclude<Kind,'fire'>,data:Partial<Event>={},a?:number,original?:Unit,options?:DirectOptions) {
    const f=options?.force??this.factor(u),hits:Hit[]=[];
    const start=this.line(u)?.effects.length??0;
    // 专属属性在攻防、临时降攻之前加入；不更改通用攻击、反击或连射的基数。
    const basic=kind==='attack' && !data.derived;
    const skill=basic ? own(this,u) : undefined;
    if(a===undefined && !options?.attackFor && skill && skill.parts?.attack!==false && (skill.effect==='seize' && u.category==='cavalry' || skill.effect==='convert' && skill.values.leadershipRate!==undefined)) {
      const extra=skill.values.attackBonus;
      a=this.attack(u,extra);
      const source=skill.effect==='seize' ? `敏捷 ${u.stats.agility} × ${skill.values.agilityRate}` : `统帅 ${u.stats.leadership} × ${skill.values.leadershipRate}`;
      if(extra) {
        data={...data,skillId:this.skillId(skill)};
        this.note(u,`武将技·${skill.name}（${source}%，普攻攻击值 +${extra}）`);
      }
    }
    a??=this.attack(u);
    const e=this.emit(u,kind==='shot'?'attack':kind,'',data);
    for(const target of targets) {
      if(!onField(target)) continue;
      const before=target.count;
      const attack=options?.attackFor?.(target)??a;
      const result=this.strike(u,target,original?'fire':kind,attack,f,original,
        !data.derived && !original && (kind==='attack'||kind==='skill') && u.side!==target.side);
      if(!this.m78 && kind==='attack' && u.stats.m4Hero && (result.dodged || result.blocked || !(attack>0))) {
        basicBonus(this,u,target,result.dodged?'目标闪避':result.blocked?'未破防':'无基础伤害');
      }
      hits.push({target,before,result});
    }
    e.isCrit=hits.some(h=>h.result.critLayers);
    e.isDodge=hits.every(h=>h.result.dodged);
    this.finish(e,u,hits);
    if(kind==='attack' && u.stats.m4Hero) {
      const log=this.line(u).effects.slice(start).find(x=>x.includes('武将技·'));
      if(log) e.message+=`；${log}`;
    }
    if(!options?.noFollow) {
      const effect=u.stats.m4Hero?.skill.effect;
      if(kind==='skill' && (effect==='heaven_thunder' || effect==='roar')) controls(this,u,hits,e);
      if(basic && !this.m78) spoils(this,u,e);
    }
    // 禁止二次派生不等于跳过军略记账（首技、围攻、策应等）。
    record(this,u,hits,original?'fire':kind);
    options?.onHit?.(hits,e);
    const mods=this.mods(u), line=this.line(u);
    const rate=this.attr(u,'drain')+(mods?.blood && kind!=='skill'?this.v['combat.blood']:0);
    const drainTarget=options?.drainTarget;
    const drainBase=drainTarget===undefined ? e.killed! : drainTarget ? hits.find(h=>h.target===drainTarget)?.result.killed??0 : 0;
    const drained=kind==='shot' || !onField(u)?0:Math.floor(drainBase*rate/100);
    if(drained) {
      u.count+=drained; e.drained=drained; e.message+=`，吸血 +${drained}`;
      if(line) line.drained=(line.drained??0)+drained;
      if(mods?.blood && kind!=='skill' && this.v['combat.blood']) this.note(u,`嗜血·${kind==='counter'?'反击':'普攻'}直击 ${(drainTarget??targets[0]).name}，吸血率 +${this.v['combat.blood']} 个百分点，合计恢复 ${drained}`);
    }
    if(kind==='counter') this.note(u,e.message);
    if(!options?.noReaction && kind!=='counter' && kind!=='shot') for(const h of hits) {
      if(!onField(u)) break;
      this.reaction(u,h,!original && !data.derived,options?.noCounter);
    }
    if(e.destroyed) for(const h of hits) if(!h.target.alive) clearUnit(this.b,h.target);
    if(!options?.noFollow && onField(u) && e.killed) {
      if(kind==='attack') fire(this,u,targets[0]);
      if(onField(u) && (kind==='attack' || kind==='counter')) afterBasic(this,u,targets[0],e.killed,kind==='counter');
      if(kind==='skill' && !original && mods?.chain && hits.some(h=>h.result.killed && onField(h.target)) && this.rng.chance(this.v['combat.chain']/100)) {
        const follow=this.derived(u,hits.map(h=>[h.target,(h.result.killed??0)*this.v['combat.chainDamage']/100]),'连环');
        if(follow) {
          follow.areaCenter=e.areaCenter; follow.areaSide=e.areaSide; follow.areaRadius=e.areaRadius;
          this.note(u,`连环·${e.skillName} 对原存活目标追加首段实损 ${this.v['combat.chainDamage']}%`);
        }
      }
    }
    return e;
  }
  reaction(u:Unit,{target:t,result:r,before}:Hit,active:boolean,noCounter=false) {
    const skill=t.stats.m4Hero && own(this,t);
    const direct=active && t.side!==u.side && !r.dodged;
    const current=this.m78 && skill?.effect==='wall' && skill.parts?.attack!==false;
    const eligible=current ? direct : this.line(t)?.wall && r.killed;
    const wallSkill=eligible ? skill??own(this,t) : undefined;
    const wall=wallSkill && passive(this,t,wallSkill) ? wallSkill : undefined;
    const toughness=current && wall ? t.stats.toughness*wall.values.toughnessRate/100 : 0;
    const reflect=this.attr(t,'reflect')+(this.mods(t)?.thorns?this.v['combat.thorns']:0)+(current?0:wall?.values.reflect??0);
    const ordinary=(r.killed??0)*reflect/100;
    if(toughness || ordinary) {
      const bonus=t.side==='attacker'?this.value('借力'):0;
      if(toughness) this.note(t,`${wall!.name}·坚韧反伤基数 ${toughness}，实损反伤基数 ${ordinary}`);
      const back=this.derived(t,[[u,(ordinary+toughness)*(100+bonus)/100]],wall?.name??'反伤',this.factor(t,t.alive?t.count:before),'counter');
      if(back && wall && toughness) back.skillId=this.skillId(wall);
      if(back && bonus) this.note(t,`借力·反伤增幅 ${bonus}%`);
      if(back && r.killed && this.mods(t)?.thorns && this.v['combat.thorns']) this.note(t,`荆棘·受击实损 ${r.killed}，反伤率 +${this.v['combat.thorns']} 个百分点`);
      if(back && this.line(t)) this.line(t).reflected+=back.killed!;
    }
    if(noCounter) return;
    const chance=this.attr(t,'riposte')+(t.elite==='反击'?this.v['combat.eliteCounter']:0);
    if(skill && skill.parts?.attack!==false && (skill.effect==='evil_guard' || skill.effect==='arrow_pull')) {
      const guard=skill.effect==='evil_guard', v=skill.values;
      if(!direct || !onField(u) || (guard && (!onField(t) || !this.rng.chance(Math.min(100,chance+v.riposte)/100)))) return;
      const count=t.alive?t.count:before;
      const steps=guard?0:Math.floor(Math.max(0,t.initialCount-count)*100/(t.initialCount*v.threshold));
      const side=skill.parts?.target===false?1:guard?v.side:Math.min(v.maxSide,v.side+2*steps);
      const attack=this.attack(t)+t.stats.toughness*v.toughnessRate/100;
      const targets=side===1?[u]:this.board.area(u.pos,side,u.side,t.targetPreference,t);
      // 叠位格始终还击真正的攻击者。
      if(!targets.includes(u)) {
        const index=targets.findIndex(x=>x.pos.row===u.pos.row && x.pos.col===u.pos.col);
        if(index>=0) targets[index]=u; else targets.push(u);
        targets.sort((a,b)=>this.board.order.get(a)!-this.board.order.get(b)!);
      }
      this.direct(t,targets,'counter',{
        skillId:this.skillId(skill),skillName:skill.name,areaCenter:u.pos,areaSide:side,areaRadius:(side-1)/2,
      },attack,undefined,{
        attackFor:x=>guard && x!==u?attack*v.flankDamage/100:attack,force:this.factor(t,count),noFollow:true,
        drainTarget:guard?u:null,
      });
      return;
    }
    if(onField(t) && onField(u) && this.rng.chance(chance/100)) this.direct(t,[u],'counter');
  }
  endRound() {
    endStatus(this);
    this.waitingLegacy.clear();
    for(const side of ['attacker','defender'] as const) for(const u of this.board.sides[side]) {
      if(u.stats.m4Hero?.skill.effect==='legacy' && own(this,u) && own(this,u)?.parts?.status!==false) this.waitingLegacy.add(u);
    }
    for(const u of this.board.sides.attacker) {
      benefit(this,u,u,'整军',u.tactics?.losses??0,false);
      memory(u).losses=0;
    }
    for(const u of this.board.sides.attacker) {
      if(u.tactics?.moveRound!==this.b.round) benefit(this,u,u,'固守',u.initialCount,true);
    }
  }
}
