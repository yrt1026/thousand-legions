import { expect, it } from 'vitest';
import { campaignBoard } from '../src/engine/combat/campaignBoard';
import { SeededRNG } from '../src/engine/rng';
import { Combat } from '../src/m1/combatDamage';
import { blaze, clearDeparted, debuff, poison, shield, takeSource, validateCombatStatus } from '../src/m1/combatStatus';
import { ROSTER, type HeroDef } from '../src/m1/roster';
import { defaults } from '../src/m1/rules';
import { setup, wallet } from './m4-combat-fixture';

const rules = defaults();
function context(b: ReturnType<typeof setup>['b']) {
  return new Combat(b,campaignBoard(b),b.m3Rules!,new SeededRNG(22),wallet());
}
function fixture(id:string|HeroDef, n=1, v:Record<string,number>={}) {
  const hero=typeof id==='string'?ROSTER[id]:id;
  const f=setup(hero,hero.skill.troop==='archer'?'archer_1':'infantry_1',{...rules,...v},[],n);
  f.b.round=1; f.b.roundPhase='acting';
  f.u.stats.baseline=100;
  f.enemies.forEach((t,i)=>{
    t.pos={row:6,col:6+i}; t.stats.toughness=0;
    t.count=t.maxCount=t.initialCount=t.stats.baseline=1000;
  });
  return f;
}

it('逐格直击独立结算，层盾耗尽即清；全盾不产生实损、经验、永久成长或反应',()=>{
  const {u,b,enemies:[a,t]}=fixture('G09',2,{'combat.defender.riposte':100});
  a.buffs.push({name:'阵盾',id:'s',kind:'buff',shieldHp:10,turnsRemaining:1});
  const c=context(b);
  const hit=c.direct(u,[a,t],'attack',{},10,undefined,{attackFor:x=>x===a?10:35,noFollow:true,noReaction:true});
  expect(a.buffs).toEqual([]);
  expect(hit.targetResults).toMatchObject([{absorbed:10,killed:0},{killed:35}]);
  expect(u.xpKills).toBe(35);
  expect(c.line(u).growthLoss).toBe(35);
  expect(c.events.filter(e=>e.action==='counter')).toEqual([]);
});

it('毒火同轮按施放顺序过盾，结算前后均可续档，来源退场不撤销效果',()=>{
  const {b,u,enemy,send}=fixture('G15',1,{'combat.defender.riposte':100});
  const fire=send(ROSTER.G19,'archer_1');
  fire.stats.baseline=fire.count;
  enemy.stats.toughness=1e6;
  enemy.buffs.push({id:'s',kind:'buff',name:'轮末盾',turnsRemaining:1,shieldHp:25});
  const cast=context(b);
  poison(cast,u,enemy,10,3);
  blaze(cast,fire,enemy.pos,3,15,2);
  blaze(cast,fire,enemy.pos,3,20,2);
  u.count=40;
  poison(cast,u,enemy,60,3);
  const amount=cast.integer(60*cast.factor(u));
  u.count=1;
  u.retreated=true;
  fire.alive=false; fire.count=0; clearDeparted(b);
  const c=context(b); c.endRound();
  expect(c.events.map(e=>[e.action,e.actorUid])).toEqual([['dot',fire.uid],['dot',u.uid]]);
  expect(c.events[1].targetResults).toMatchObject([{absorbed:5,killed:amount-5}]);
  expect(u.xpKills).toBe(amount-5);
  enemy.pos={row:1,col:1}; b.round++;
  const resumed=context(JSON.parse(JSON.stringify(b))); resumed.endRound();
  expect(resumed.events.map(e=>e.killed)).toEqual([amount]);
  expect(resumed.b.m1?.fires79).toBeUndefined();
  resumed.b.round++; resumed.endRound();
  expect(resumed.board.byId.get(enemy.uid)?.buffs).toEqual([]);
});

it('遗计仅记录其他友军首次直击实损；可消费离场来源，同轮消费后不重开',()=>{
  const {u,b,send,enemies:[a,d]}=fixture('G13',2);
  const ally=send(ROSTER.G09,'infantry_1');
  a.elite=d.elite='破防';
  const c=context(b);
  c.direct(a,[u],'attack',{},10);
  c.derived(a,[[ally,5]],'横斩');
  shield(c,u,ally,'临时',5);
  c.direct(a,[ally],'attack',{},5);
  expect(takeSource(c,u)).toBeUndefined();
  c.direct(a,[ally],'skill',{},10);
  c.direct(d,[ally],'attack',{},10);
  c.derived(u,[[a,10000]],'横斩');
  expect(takeSource(c,u)).toBe(a);
  c.direct(d,[ally],'attack',{},10);
  expect(takeSource(c,u)).toBeUndefined();
  c.endRound(); b.round++;
  c.direct(d,[ally],'attack',{},10);
  expect(takeSource(c,u)).toBe(d);
});

it('虎痴首次过半兵得战终盾，耗尽后再次跨线不重置',()=>{
  const {u,b,enemy}=fixture('G23');
  const c=context(b);
  c.derived(enemy,[[u,50]],'横斩');
  c.endRound();
  expect(u.buffs).toMatchObject([{shieldHp:25,untilEnd:true}]);
  u.count=70; c.derived(enemy,[[u,50]],'横斩');
  expect(u.count).toBe(45); expect(u.buffs).toEqual([]);
});

it('恶来合并反击率，攻击者锁定为主目标，零实损触发，致死不触发',()=>{
  const {u,b,enemies:[a,t]}=fixture('G16',2,{'combat.attacker.riposte':50,'combat.defender.riposte':100});
  const c=context(b),raw=c.attack(u)+u.stats.toughness*.8;
  c.direct(t,[u],'attack',{},1);
  const counters=c.events.filter(e=>e.action==='counter');
  expect(counters).toHaveLength(1);
  expect(counters[0]).toMatchObject({areaCenter:t.pos,areaSide:3,targetResults:[{uid:a.uid,killed:Math.floor(raw*.7)},{uid:t.uid,killed:Math.floor(raw)}]});
  c.direct(t,[u],'attack',{},1e6);
  expect(c.events.filter(e=>e.action==='counter')).toHaveLength(1);
});

it('拔矢受击后按完整档扩圈；致死仍按击前兵力反击一次，禁止吸血复活、连锁',()=>{
  for(const [before,hit,side] of [[100,5,3],[100,10,5],[100,15,7],[100,20,9],[100,31,9],[90,200,5]]) {
    const {u,b,enemies:[a,t]}=fixture('G24',2,{'combat.attacker.riposte':100,'combat.defender.reflect':100});
    u.count=before; a.elite='破防';
    const c=context(b); if(hit>before) c.line(u).mods.drain=100;
    const n=Math.floor((c.attack(u)+u.stats.toughness*.6)*c.factor(u,hit>before?before:before-hit));
    c.direct(a,[u],'attack',{},hit);
    expect(c.events.filter(e=>e.action==='counter')).toMatchObject([{areaSide:side,areaCenter:a.pos,targetResults:[{uid:a.uid,killed:n},{uid:t.uid,killed:n}]}]);
    expect(u.count).toBe(Math.max(0,before-hit));
  }
});

it('存档校验接受正常空状态与离场来源快照，拒绝失主和越界数值',()=>{
  const plain=fixture('G01');
  expect(()=>validateCombatStatus(plain.b)).not.toThrow();
  const {b,u,enemy,send}=fixture('G15');
  const source=send(ROSTER.G19,'archer_1');
  const c=context(b);
  poison(c,u,enemy,25,3);
  blaze(c,source,enemy.pos,3,40,2);
  source.alive=false; source.retreated=true; source.count=0;
  clearDeparted(b);
  expect(()=>validateCombatStatus(JSON.parse(JSON.stringify(b)))).not.toThrow();
  const missing=JSON.parse(JSON.stringify(b));
  missing.units.find((x:typeof enemy)=>x.uid===enemy.uid).buffs[0].sourceUid='missing';
  expect(()=>validateCombatStatus(missing)).toThrow();
  const invalid=JSON.parse(JSON.stringify(b));
  invalid.units.find((x:typeof enemy)=>x.uid===enemy.uid).buffs[0].sourceForce=Infinity;
  expect(()=>validateCombatStatus(invalid)).toThrow();
});
