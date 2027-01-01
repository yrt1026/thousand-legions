import { expect, it } from 'vitest';
import { fightRound, stats } from '../src/m1/combat';
import { ROSTER, type HeroDef } from '../src/m1/roster';
import type { BattleUnitState as Unit } from '../src/types/combat';
import type { TroopTypeId } from '../src/types/config';
import { setup, wallet } from './m4-combat-fixture';

// 仅推进指定的行动窗口，不掷先手、不让守军移动；走正式扣粮、行动、反应与轮末。
function field(id:string, n=1, overrides:Record<string,number>={}, chosen:string[]=[], candidate:HeroDef=ROSTER[id]) {
  const type=candidate.skill.troop==='all'?'infantry':candidate.skill.troop;
  const f=setup(candidate,`${type}_1` as TroopTypeId,{
    'skill.G09.growthBase':100,'skill.G09.growthStep':2,'skill.G02.growthBase':100,'skill.G02.growthStep':2,
    'skill.G06.growthBase':100,'skill.G06.growthStep':2,'growth.baseCap':50,'growth.minCap':50,'growth.perLeadership':10,
    'combat.entryGap':12,'combat.procMin':100,'combat.procMax':100,'combat.vs.cavalry.infantry':100,'combat.vs.archer.infantry':100,...overrides,
  },chosen,n);
  const {u,b,enemies}=f;
  u.gridMove=0;
  u.stats.leadership=100;
  u.stats.baseline=u.initialCount;
  enemies.forEach((t,i)=>{
    t.pos={row:8,col:10+i};
    t.count=t.initialCount=t.maxCount=t.stats.capacity=t.stats.baseline=10000;
    t.stats.toughness=t.gridMove=0;
  });
  const w=wallet();
  function act(...units:Unit[]) {
    b.round++; b.roundPhase='acting'; b.turnCursor=0; b.turnQueue=(units.length?units:[u]).map(t=>t.uid);
    expect(fightRound(b,w)).toBeNull();
    return b.events.filter(e=>e.round===b.round && e.actorUid===u.uid);
  }
  return {...f,act,w};
}

it('无双先于普通移动，四邻按覆盖后行列，战斗只扣一次粮、不消耗首步',()=>{
  const {u,b,w,act,enemies}=field('G02',3);
  u.pos={row:1,col:1}; u.gridMove=1; u.firstMoveBonus=2;
  enemies[2].pos={row:8,col:11};
  const events=act();
  expect(u.pos).toEqual({row:7,col:10});
  expect(events.find(e=>e.action==='skill')).toMatchObject({areaCenter:u.pos,areaSide:3,targetUids:enemies.slice(0,2).map(t=>t.uid)});
  expect(stats(b,u.uid)).toMatchObject({actions:1,grain:30});
  expect(w.grain).toBe(29970); expect(u.firstMoveBonus).toBe(2);
  expect(u.tactics?.moveRound).toBeUndefined();
});

it('司马懿首动全场择强，同兵近者优先，仅主目标降攻；额外行动普攻',()=>{
  const {u,act,enemies}=field('G05',4);
  enemies[0].count=1;
  enemies[1].pos={row:2,col:1}; enemies[2].pos={row:8,col:16}; enemies[3].pos={row:8,col:15};
  const casts=act(u,u).filter(e=>e.action==='skill'||e.action==='attack');
  expect(casts.map(x=>[x.action,x.targetUids])).toEqual([['skill',[enemies[2].uid,enemies[3].uid]],['attack',[enemies[0].uid]]]);
  expect(enemies[3].buffs).toMatchObject([{atkModPct:-.3,turnsRemaining:1}]);
  expect(enemies[2].buffs).toEqual([]);
});
it('偃月斜向平局取横轴，侧翼不截射程；连环跨射程逐跳且不重格',()=>{
  const f=field('G03',4);
  f.enemies.forEach((t,i)=>{t.pos={row:[9,8,10,9][i],col:i===3?11:10};});
  expect(f.act().find(e=>e.action==='skill')?.targetResults?.map(r=>r.killed)).toEqual([239,163,163]);
  const g=field('G14',6);
  expect(g.act().find(e=>e.action==='skill')?.targetUids).toEqual(g.enemies.slice(0,5).map(t=>t.uid));
  for(const id of ['G03','G14']) {
    const h=field(id,1,{'combat.procMin':0,'combat.procMax':0});
    expect(h.act().find(e=>e.action==='attack')).toMatchObject({attemptedSkill:ROSTER[id].skill.name,procChance:0});
    h.u.pos={row:1,col:1};
    expect(h.act().filter(e=>e.action==='skill'||e.action==='attack')).toEqual([]);
  }
});
it('九伐首式逐段重选，空过不换式，跨轮次式以主目标为中心',()=>{
  const {u,enemies,act}=field('G12',3);
  enemies[0].count=1; enemies[1].pos={row:7,col:10};
  expect(act().filter(e=>e.action==='attack').map(e=>e.killed)).toEqual([1,130]);
  u.pos={row:1,col:1}; expect(act().filter(e=>e.action==='skill')).toHaveLength(0);
  u.pos={row:8,col:9};expect(act().find(e=>e.action==='skill')).toMatchObject({killed:187,areaCenter:enemies[1].pos});
});

it('支援在普攻对应窗口只触发一次，仁德不计友疗经验',()=>{
  for(const id of ['G09','G27','G17']) {
    const {u,b,send,act}=field(id);
    const ally=send(ROSTER.G04,'infantry_1'); ally.pos={row:7,col:9}; ally.count=50;
    const events=act(u,u).filter(e=>['heal','attack','buff'].includes(e.action));
    if(id==='G17') {
      expect.soft(events.map(e=>e.action)).toEqual(['buff','buff','attack','attack']);
      expect.soft(events[0].targetResults).toMatchObject([{shieldHp:65}]);
    } else {
      expect.soft(events.map(e=>e.action)).toEqual(['attack','heal','attack']);
      expect.soft(ally.count).toBe(id==='G09'?60:86);
      expect.soft(stats(b,u.uid).healed).toBe(id==='G09'?0:36);
    }
  }
});

it('直击灭队只派生一次：七进追击连击，破阵预算按档，破军禁派生',()=>{
  const f=field('G06',2,{'skill.G06.pursuit':100});
  f.enemy.count=1; f.enemies[1].pos={row:7,col:9};
  expect.soft(f.act().filter(e=>e.pursuit&&e.action==='attack')).toHaveLength(2);
  const g=field('G29',7,{'strategy.乘胜追击':1},['乘胜追击']);
  g.u.gridRange=8; g.u.stats.bravery=250;
  for(const t of g.enemies.slice(0,6)) {
    t.count=1; g.act();
  }
  expect.soft(stats(g.b,g.u.uid).pursuits).toBe(5);
  expect.soft(g.u.action79?.charge).toBe(4);
  const h=field('G31',3,{'strategy.乘胜追击':1,'combat.defender.riposte':100},['乘胜追击']);
  h.enemy.count=1; h.act();
  expect.soft(stats(h.b,h.u.uid).pursuits).toBe(0);
  expect.soft(h.b.events.filter(e=>e.pursuit||e.action==='counter')).toEqual([]);
});
