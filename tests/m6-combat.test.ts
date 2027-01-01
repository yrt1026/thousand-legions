import { test, expect } from 'vitest';
import { SeededRNG } from '../src/engine/rng';
import { buildCityBattleReport, createCityBattleSession, deployArmyToBattle, previewGlobalTurnQueue, retreatAllAttackers, retreatBattleUnit } from '../src/engine/combat/battleSession';
import { liveModel, scene } from '../src/m1/m2Field';
import { finalFrame } from '../src/m1/useCampaign';
import type { BattleGeneralSnapshot, BattleUnitState as Unit } from '../src/types/combat';
import type { CityState } from '../src/types/state';
import { prepare, fightRound, stats } from '../src/m1/combat';
import { ROSTER } from '../src/m1/roster';
import type { GearMods, Report } from '../src/m1/types';
import { conditionalOdds } from '../src/m1/combat.params';
import { defaults } from '../src/m1/rules';

const values = defaults();
const guaranteedThunder = {'combat.procMin':100,'combat.procMax':100,
  'skill.heaven_thunder.stun':100,'skill.heaven_thunder.stun.cap':100};
const wallet = () => ({grain:1e10,gold:0,troops:0});
function battle(n=1, chosen:string[]=[], changes:Record<string,number>={}) {
  const city={id:'LY',kind:'luoyang',name:'洛阳',x:10,y:10,cityDefenseBonusPct:0,biome:'plain',
    garrisonUnits:Array.from({length:n},(_,i)=>({id:`t${i}`,monsterName:`步兵${i}`,monsterLevel:7,count:1000,maxCount:1000,
      troopTypeId:'infantry_1',stats:{bravery:100,toughness:0,agility:10}}))} as unknown as CityState;
  return createCityBattleSession({id:'b',day:0,rngState:22,m3Rules:{...values,...changes},m3Chosen:chosen,city,
    neighbors:[{id:'home',name:'国都',x:2,y:10}]});
}
function hero(b:ReturnType<typeof battle>, mods:Partial<GearMods>={},id='', stats:Partial<BattleGeneralSnapshot>={}, troop:Unit['troopTypeId']='infantry_1',wall=false) {
  const general={id,name:id||'试将',level:1,templateId:id,bravery:76,toughness:0,intellect:100,leadership:50,agility:20,
    skillId:null,m4Hero:ROSTER[id],hpBonusPct:0,flatHp:0,baseline:1000,capacity:1000,...stats} as BattleGeneralSnapshot;
  const u=deployArmyToBattle(b,{general,troopTypeId:troop,count:1000,grainRemaining:0},'home');
  prepare(b,u,{mods: {grain:0,ration:0,...mods} as GearMods,wall});
  return u;
}
function duel(mods:Partial<GearMods>={},changes:Record<string,number>={}) {
  const b=battle(1,[],changes), t=b.units[0], u=hero(b,mods);
  u.pos={row:t.pos.row,col:t.pos.col-1};
  return {b,t,u};
}

test('多重暴击、破甲、洞察与零损反击；反击不能递归',()=>{
  const {b,u,t}=duel({crit:200,critDamage:50,insight:1,pierce:100,dodge:100,riposte:100},{'combat.defender.dodge':80,'combat.eliteCounter':100});
  t.stats.toughness=2000; t.elite='反击';
  fightRound(b,wallet());
  const hits=b.events.filter(e=>e.targetResults);
  expect(hits[0].targetResults![0]).toMatchObject({killed:300,critLayers:2});
  expect(hits[1].targetResults![0].dodged).toBe(true);
  expect(hits.filter(e=>e.action==='counter').map(e=>e.actorUid)).toEqual([t.uid,u.uid]);
  expect(u.totalKills).toBe(600);
});
test('破防与必中分开；防御恰达20A未破防也可反击，吸盾不反伤不吸血',()=>{
  const {b,t,u}=duel({drain:200,reflect:75},{'combat.defender.riposte':100});
  t.stats.toughness=2000; t.elite='破防';
  u.buffs.push({id:'x',kind:'buff',shieldHp:250,turnsRemaining:2,name:'测试盾'});
  fightRound(b,wallet());
  const hits=b.events.filter(e=>e.targetResults);
  expect(hits[0].targetResults![0].blocked).toBe(true);
  expect(hits[1].targetResults![0]).toMatchObject({absorbed:100,killed:0});
  expect(hits).toHaveLength(3); expect(u.totalKills).toBe(0); expect(u.count).toBe(1000);
});
test('§33 坚壁不再免粮停动；曹操受伤后仍然出手，致死一击也能反伤',()=>{
  const b=battle(),t=b.units[0],u=hero(b,{},'G04',{toughness:100},'infantry_1',true);
  u.pos={row:t.pos.row,col:t.pos.col-1}; t.stats.agility=30; t.stats.bravery=300;
  fightRound(b,wallet());
  // 守军先打掉 195 兵，按剩余 805 兵收粮，坚韧反伤也按受击后的兵力系数结算。
  expect(b.status).toBe('ongoing'); expect(u.count).toBe(805);
  expect(stats(b,u.uid)).toMatchObject({wall:false,grain:242,actions:1,reflected:89});
  expect(b.events.filter(e=>e.action==='attack').map(e=>e.actorUid)).toEqual([t.uid,u.uid]);
  expect(b.events.find(e=>e.reflected)).toMatchObject({actorUid:u.uid,skillId:'wall',targetUids:[t.uid]});

  const lethal=battle(),enemy=lethal.units[0],cao=hero(lethal,{thorns:1},'G04',{toughness:100},'infantry_1',true);
  cao.pos={row:enemy.pos.row,col:enemy.pos.col-1}; enemy.stats.bravery=5000;
  fightRound(lethal,wallet());
  expect(lethal.status).toBe('defender_win'); expect(cao.count).toBe(0);
  expect(stats(lethal,cao.uid)).toMatchObject({wall:false,grain:300,actions:1,reflected:850});
  // 致死时按受击前满兵结算：坚韧 100 + 荆棘 1000 × 75%。
  expect(lethal.events.find(e=>e.reflected)).toMatchObject({actorUid:cao.uid,skillId:'wall',targetUids:[enemy.uid],killed:850});
});
test('高敏、断粮、补给读档恢复不重复扣粮或额外攻击',()=>{
  const {b,u}=duel(); u.stats.agility=10000;
  const w={...wallet(),grain:0};
  expect(fightRound(b,w)?.uid).toBe(u.uid);
  const copy=structuredClone(b);
  fightRound(b,w,true); expect(u.starved).toBe(true); expect(stats(b,u.uid).actions).toBe(0);
  fightRound(copy,wallet(),true);
  expect(stats(copy,u.uid)).toMatchObject({actions:3,grain:300});
  expect(copy.events.filter(e=>e.actorUid===u.uid && e.action==='attack').map(e=>e.extra)).toEqual([undefined,1,2]);
});
test('狂战破军、嗜血，横斩只在直接目标吸血，军略追击优先且无链',()=>{
  const b=battle(4,['乘胜追击'],{'combat.pursuit':100});
  const u=hero(b,{blood:1,cleave:1,pursuit:1,frenzy:1,breaker:1},'a',{bravery:2000});
  const [t]=b.units; u.pos={row:t.pos.row+1,col:t.pos.col};u.count=399;
  fightRound(b,wallet());
  const events=b.events.filter(e=>e.actorUid===u.uid);
  expect(events.find(e=>e.skillName==='横斩')?.targetResults).toHaveLength(3);
  expect(events.find(e=>e.action==='attack')?.drained).toBe(250);
  expect(stats(b,u.uid).actions).toBe(2);
  expect(u.tactics?.pursued).toBe(1); expect(u.tactics?.gearPursuit).toBeUndefined();
  expect(events.some(e=>e.pursuit)).toBe(true);
});
test('§33 G08 业炎保留原格增伤、等级档和每轮限次，G18 已不在名册',()=>{
  const b=battle(9),u=hero(b,{},'G08',{agility:10000,level:15});
  const t=b.units[0]; u.pos={row:t.pos.row,col:t.pos.col-1};
  b.units[4].pos={row:t.pos.row,col:t.pos.col-2};
  fightRound(b,wallet());
  const fires=b.events.filter(e=>e.skillName==='业炎');
  expect(fires).toHaveLength(1);
  expect(fires[0].targetResults?.map(r=>r.uid)).toEqual(b.units.slice(0,9).filter(x=>x!==b.units[4]).map(x=>x.uid));
  expect(fires[0].targetResults?.map(r=>r.killed)).toEqual([143,110,110,110,110,110,110,110]);
  expect(fires[0].areaSide).toBe(3); expect(fires[0].targetPositions).toContainEqual(t.pos);
  expect(stats(b,u.uid).skillStage).toBe(2);
  expect(ROSTER.G18).toBeUndefined();
});
test('业炎原目标增伤；天雷每目标独立控制、连环不重判',()=>{
  for(const id of ['G08','G01']) {
    const b=battle(3,[],{...guaranteedThunder,'combat.chain':100,'combat.defender.riposte':100});
    const u=hero(b,{chain:1},id,{},id==='G08'?'infantry_1':'archer_1');
    const t=b.units[0]; u.gridMove=0; u.pos={row:t.pos.row,col:t.pos.col-1};
    fightRound(b,wallet());
    const s=b.events.find(e=>e.action==='skill')!;
    if(id==='G08') {
      expect(s.targetUids).toHaveLength(3);
      expect(s.targetResults![0].killed!).toBeGreaterThan(s.targetResults![1].killed!);
      const counter=b.events.findIndex(e=>e.action==='counter');
      expect(counter).toBeGreaterThanOrEqual(0); expect(counter).toBeLessThan(b.events.indexOf(s));
    } else {
      const defenders=b.units.slice(0,3);
      expect(s.targetResults).toMatchObject(defenders.map(x=>({uid:x.uid,killed:135,stunned:true})));
      const chain=b.events.filter(e=>e.skillName==='连环');
      expect(chain).toHaveLength(1);
      expect(chain[0].targetUids).toEqual(s.targetUids);
      expect(chain[0].targetResults?.some(r=>r.stunned)).toBe(false);
      expect(b.events.filter(e=>e.action==='stun').map(e=>e.actorUid)).toEqual(defenders.map(x=>x.uid));
      expect(b.events.some(e=>e.side==='defender' && e.action==='attack')).toBe(false);
      expect(defenders.some(x=>x.buffs.some(buff=>buff.stunned))).toBe(false);
    }
  }
});
test.each([true,false])('§33 青囊普攻后才治疗，按最终智谋补缺口，不复活、不削超额，无伤自盾（有伤员 %s）',hurt=>{
  const b=battle(1,['援护','妙手回春','振奋']),t=b.units[0];
  const u=hero(b,{},'G27',{agility:99,intellect:120}),v=hero(b,{},'b'),z=hero(b,{},'c');
  const light=hero(b,{},'d'),dead=hero(b,{},'e');
  const row=t.pos.row,col=t.pos.col-1;
  u.pos={row,col}; v.pos={row:row-1,col}; z.pos={row:row+1,col};
  light.pos={row,col:col-1}; dead.pos={row:row-1,col:col-1};
  dead.alive=false; dead.count=0; z.count=1200;
  if(hurt) { v.count=800; light.count=990; }
  // 在下一队补给前查看治疗，避免超额队自身行动衰减或轮末清盾。
  expect(fightRound(b,{...wallet(),grain:300})?.uid).toBe(v.uid);
  const events=b.events.filter(e=>e.actorUid===u.uid);
  expect(events[0]).toMatchObject({action:'attack',targetUids:[t.uid]});
  expect(dead.count).toBe(0); expect(z.count).toBe(1200);
  if(hurt) {
    expect(events.map(e=>e.action)).toEqual(['attack','heal','buff']);
    expect(events[1].targetResults).toEqual([{uid:v.uid,healed:66},{uid:light.uid,healed:10}]);
    expect(stats(b,u.uid).healed).toBe(76);
    expect([v.count,light.count]).toEqual([866,1000]);
    expect(events[2]).toMatchObject({skillName:'妙手回春',targetResults:[{uid:light.uid,shieldHp:10}]});
    expect(u.buffs.some(buff=>buff.shieldHp)).toBe(false);
  } else {
    expect(events.map(e=>e.action)).toEqual(['attack','buff']);
    expect(events[1]).toMatchObject({skillId:'green_sac',targetResults:[{uid:u.uid,shieldHp:72}]});
    expect(stats(b,u.uid).healed).toBe(0);
  }
});

test('一兵一生命、最终攻防；实损反击吸血超额，在本人下次动后衰减',()=>{
  const {b,t,u}=duel({drain:100,riposte:100});
  expect(t.singleHp).toBe(1);
  fightRound(b,wallet());
  const hits=b.events.filter(e=>['attack','counter'].includes(e.action));
  expect(hits.map(e=>e.killed)).toEqual([100,67,100]); // 守军以受击后 900/1000 兵力计算 F
  expect(hits.map(e=>e.drained??0)).toEqual([100,0,100]);
  expect(hits[0].decay).toBe(17);
  expect(stats(b,u.uid)).toMatchObject({actions:1,grain:300,decay:17,drained:200});
  expect(u.count).toBe(1116);
  expect(u.totalKills).toBe(200);
});

test('首轮敏捷按档轮转，额外动作不重复计费，下一轮增援只有基础行动',()=>{
  const b=battle(),u=hero(b,{},'a',{agility:10000}),v=hero(b,{},'b',{agility:1000});
  const queue=previewGlobalTurnQueue(b);
  expect(queue).toEqual([u.uid,v.uid,b.units[0].uid,u.uid,v.uid,u.uid]);
  fightRound(b,wallet());
  expect(stats(b,u.uid)).toMatchObject({actions:3,grain:300});
  const z=hero(b,{},'c',{agility:10000});
  fightRound(b,wallet());
  expect(stats(b,z.uid).actions).toBe(1);
});

test('§33 百骑劫营首轮四段、后续移动主动普攻两段；保留每段独立结算',()=>{
  const b=battle(1,['以逸待劳','以逸待劳','以逸待劳','以逸待劳']);
  const t=b.units[0],u=hero(b,{},'G25',{agility:100},'cavalry_1');
  u.pos={row:t.pos.row,col:t.pos.col-1};
  fightRound(b,wallet());
  const attacks=b.events.filter(e=>e.actorUid===u.uid && e.action==='attack');
  expect(attacks).toHaveLength(4);
  expect(attacks.every(e=>!e.pursuit && e.skillId===ROSTER.G25.skill.id && e.killed!>0)).toBe(true);
  expect(stats(b,u.uid)).toMatchObject({actions:1,segments:4});
  u.pos={row:t.pos.row,col:t.pos.col-2};
  fightRound(b,wallet());
  expect(b.events.filter(e=>e.actorUid===u.uid).map(e=>e.action)).toEqual(['move','attack','attack']);
  expect(stats(b,u.uid)).toMatchObject({actions:2,segments:6});
});
test('装备触发与判定依据可查；中途撤退/反击不重放衰减',()=>{
  const {b,u}=duel({insight:1,blood:1,thorns:1,drain:120},{'combat.defender.dodge':80,'combat.defender.riposte':100});
  fightRound(b,wallet());
  const log=stats(b,u.uid).effects.join('；');
  for(const effect of ['洞察','嗜血','荆棘']) expect(log).toContain(effect);
  const events=liveModel(b,u.uid,0).events;
  expect(events.findIndex(e=>e.decay)).toBeGreaterThan(events.findIndex(e=>e.action==='counter'));
  expect(events.reduce((sum,e)=>sum+(e.decay??0),0)).toBe(stats(b,u.uid).decay);
});
test('§33 业炎是主动普攻后的独立直击：按原格范围、限次施放且不递归连环',()=>{
  const b=battle(1,['先声夺人'],{'combat.chain':100});
  const t=b.units[0],u=hero(b,{chain:1},'G08');
  u.pos={row:t.pos.row,col:t.pos.col-1};
  fightRound(b,wallet());
  expect(b.events.find(e=>e.skillName==='业炎')?.targetResults?.length).toBeGreaterThan(0);
  expect(b.events.some(e=>e.skillName==='连环')).toBe(false);
  expect(b.events.filter(e=>e.skillName==='业炎')).toHaveLength(1);
  expect(conditionalOdds(values,{battles:{LY:b}} as never).join('')).toMatch(/业炎.*已施放/);
});
test('战中断粮前的千次逐队直击可检视；补给读档后无遗漏和重掷',()=>{
  const b=battle(1000,[],{'troop.infantry.gridRange':30,'combat.defender.crit':50});
  const u=hero(b,{},'千军',{agility:1}); u.count=u.initialCount=u.stats.capacity=u.stats.baseline=1e6;
  const t=b.units[0];
  [u.pos,t.pos]=[t.pos,u.pos];
  expect(fightRound(b,{...wallet(),grain:0})?.uid).toBe(u.uid);
  const shots=b.recentEvents.filter(e=>e.action==='attack');
  expect(new Set(shots.map(e=>e.actorUid)).size).toBe(1000);
  expect(new Set(shots.map(e=>e.targetResults![0].critLayers))).toEqual(new Set([0,1]));
  const restored=JSON.parse(JSON.stringify(b));
  fightRound(restored,wallet(),true); fightRound(b,wallet(),true);
  expect(restored.rngState).toBe(b.rngState);
  const events=liveModel(b,u.uid,0).events;
  expect(liveModel(restored,u.uid,0).events).toEqual(events);
  expect(events.filter(e=>e.side==='defender' && e.action==='attack')).toHaveLength(1000);
});

test('§23 增援同轮入场即阵亡：实时决胜轮和战报按 UID 保留身份与锁定上限',()=>{
  const b=battle(1,[],{'troop.infantry.gridRange':30});
  const first=hero(b,{},'先锋',{toughness:1e6}); // 高防但不反伤，保留守军供增援入场。
  b.units[0].stats.bravery=5000;
  fightRound(b,wallet());
  expect(b.status).toBe('ongoing');
  const reinforcement=hero(b,{},'G29',{name:'援军',agility:1,capacity:1732,arrivedDay:1});
  expect(reinforcement.waitingToEnter).toBe(false);
  expect(liveModel(b,reinforcement.uid,0).units.find(u=>u.uid===reinforcement.uid)).toMatchObject({generalId:'G29',capacity:1732});
  retreatBattleUnit(b,first.uid);
  fightRound(b,wallet());
  expect(b.status).toBe('defender_win');
  const summary=JSON.parse(JSON.stringify(buildCityBattleReport(b,2,0))) as Report['summary'];
  const report:Report={summary,id:summary.id,city:b.cityId,day:2,rounds:b.round,result:'loss',lines:[],reward:null,drops:[],exchanges:[]};
  const uid=reinforcement.uid, live=liveModel(b,uid,0);
  expect(summary).not.toHaveProperty('replay');
  expect(finalFrame(report,1)).toBeUndefined();
  const finale=finalFrame(report,1,b)!.model;
  expect(finale.roster).toBe(summary.unitStats);
  expect(finale.events).toEqual(live.events);
  expect(live.events.filter(e=>e.actorUid===uid).map(e=>e.action)).toEqual(['destroy']);
  const focus=live.events.findIndex(e=>e.actorUid===uid && e.action==='destroy');
  const expected={uid,generalId:'G29',capacity:1732};
  expect.soft(summary.unitStats.find(u=>u.uid===uid)).toMatchObject({...expected,initialCount:1000,remainingCount:0});
  for(const model of [live,finale]) {
    const atEntry=scene(model,[model.events[focus]],.01,.5);
    expect.soft(atEntry.units.find(u=>u.uid===uid)).toMatchObject({...expected,...live.events[focus].to,count:0});
  }
  expect(finale.units.some(u=>u.uid===uid)).toBe(false);
});
test('同刻到场首轮有额外行动；开战后首轮中途才到者只动一次',()=>{
  const b=battle();
  const one=hero(b,{},'a',{agility:1000,arrivedDay:b.startedDay});
  const two=hero(b,{},'b',{agility:1000,arrivedDay:b.startedDay+0.1});
  expect(previewGlobalTurnQueue(b)).toEqual([one.uid,two.uid,b.units[0].uid,one.uid]);
  fightRound(b,wallet());
  expect(stats(b,two.uid).actions).toBe(1);
  fightRound(b,wallet());
  expect(stats(b,two.uid).actions).toBe(3);
});
test('试调守军吸血可溢出，按敌队初始数限计经验，不截断实损；全撤清空超额',()=>{
  const {b,t,u}=duel({drain:120},{'combat.defender.drain':1000});
  u.stats.bravery=160;
  for(let i=0;i<6;i++) fightRound(b,wallet());
  expect(t.count).toBeGreaterThan(t.initialCount);
  expect(u.totalKills).toBeGreaterThan(t.initialCount);
  expect(u.xpKills).toBe(t.initialCount);
  retreatAllAttackers(b);
  expect(t.count).toBe(t.stats.capacity);
  expect(liveModel(b,undefined,0).units.find(v=>v.uid===t.uid)?.count).toBe(t.stats.capacity);
});
test('§33 天雷按合法方格取敌；逐目标状态、受击反应与来源退场边界可见',()=>{
  const b=battle(3,[],{...guaranteedThunder,'combat.defender.reflect':1000,'combat.defender.riposte':100,'combat.chain':100});
  const u=hero(b,{chain:1,drain:10},'G01',{},'archer_1');
  u.gridMove=0;u.pos={row:b.units[0].pos.row,col:b.units[0].pos.col-1};
  fightRound(b,wallet());
  const hit=b.events.find(e=>e.action==='skill')!;
  const defenders=b.units.slice(0,3);
  expect(hit).toMatchObject({areaSide:5,areaCenter:defenders[0].pos,targetUids:defenders.map(t=>t.uid)});
  expect(hit.targetResults).toMatchObject(defenders.map(t=>({uid:t.uid,killed:135,stunned:true})));
  expect(b.events.filter(e=>e.reflected)).toMatchObject([{actorUid:defenders[0].uid,targetUids:[u.uid],killed:1040}]);
  expect(u.alive).toBe(false);
  expect(b.events.some(e=>e.skillName==='连环')).toBe(false);
  expect(b.status).toBe('defender_win');
});
test.each([1000,10000])('预置·同场 %i 守军每队均真实入序索敌，实况不裁剪队伍或事件',n=>{
  const b=battle(n),u=hero(b,{},'大军',{toughness:1e6,agility:1});
  const before=performance.now();
  fightRound(b,wallet());
  const elapsed=performance.now()-before;
  expect(b.status).toBe('ongoing'); expect(b.round).toBe(1);
  expect(new Set(b.turnQueue).size).toBe(n+1);
  expect(b.units.filter(t=>t.lockedTargetUid===u.uid)).toHaveLength(n);
  expect(b.units.every(t=>t.pos.col>=0 && t.pos.col<b.cols && t.pos.row>=0 && t.pos.row<b.rows)).toBe(true);
  const report=buildCityBattleReport(b,1,0);
  const live=liveModel(b,u.uid,1);
  expect(live.units).toHaveLength(n+1);
  expect(live.events).toEqual(b.events.filter(e=>e.action!=='enter'));
  expect(report.unitStats).toHaveLength(n+1);
  expect(report).not.toHaveProperty('replay');
  console.info('定向预置：守军',n,'首轮 ms',elapsed,'实际事件数',b.events.length);
},20000);

test('旧战截粮即时入账供下一队；收编累计整批，均排除反应和溅射',()=>{
  const b=battle(2);
  // 旧战用独立的规则与随队技能快照，不能让七进七出或仁德承担退役技能的断言。
  b.m3Rules=Object.fromEntries(Object.entries(values).filter(([key])=>key!=='growth.base' && !/^skill\.G\d\d\./.test(key)));
  const z=hero(b,{cleave:1,riposte:100},'G06',{agility:50,bravery:32,m4Hero:{...ROSTER.G06,skill:{
    id:'seize',name:'截粮',effect:'seize',troop:'cavalry',values:{proc:100,agilityRate:50,grain:3},
  }}},'cavalry_1');
  const l=hero(b,{cleave:1,riposte:100},'G09',{agility:40,m4Hero:{...ROSTER.G09,skill:{
    id:'convert',name:'收编',effect:'convert',troop:'infantry',values:{proc:100,step:10,troops:1},
  }}});
  const [a,t]=b.units;
  z.pos={row:a.pos.row,col:a.pos.col+1};l.pos={row:t.pos.row,col:t.pos.col-1};
  l.gridMove=z.gridMove=0;
  // 赵云普攻 A=34+(32+50)/2+50/2=100，骑对步实杀 85，截粮 255 正好补足下一队。
  const w={...wallet(),grain:345};
  expect(fightRound(b,w)).toBeNull();
  for(const [u,key] of [[z,'seized'],[l,'converted']] as const) {
    const attack=b.events.find(e=>e.actorUid===u.uid && e.action==='attack' && !e.derived)!;
    expect(attack[key]).toBe(key==='seized'?attack.killed!*3:Math.floor(attack.killed!/10));
    expect(stats(b,u.uid)[key]).toBe(attack[key]);
    expect(u.totalKills).toBeGreaterThan(attack.killed!);
  }
  expect(w.grain).toBe(0);
  expect(w.troops).toBe(0);
});
test('无双、咆哮、百步各自用普攻 A；射程内按档位权重无放回，控制仅逐目标施加',()=>{
  for(const [id,troop] of [['G02','cavalry_1'],['G07','infantry_1'],['G21','archer_1']] as const) {
    const b=battle(3,[],{'combat.procMin':100,'combat.procMax':100,'combat.target.hundred_paces.2':0});
    const u=hero(b,{},id,{bravery:100,agility:100},troop);
    const t=b.units[0]; u.pos={row:t.pos.row,col:t.pos.col-1};u.gridMove=0;
    fightRound(b,wallet());
    const e=b.events.find(e=>e.action==='skill')!;
    expect(e.skillName).toBe(ROSTER[id].skill.name);
    const basic=u.baseAtk+100;
    expect(e.targetResults!.every(r=>r.killed===Math.floor(basic*ROSTER[id].skill.values.damage/100))).toBe(true);
    if(id==='G21') expect(e.targetUids).toEqual(['def_t0','def_t2']);
    if(id==='G07') expect(e.targetResults?.every(r=>r.atkModPct===-.15)).toBe(true);
  }
});
test.each(['G29','G31','G22','G23'])('%s 技能触发/兵种边界由第33章技能路径判断',id=>{
  const b=battle(2),[t,other]=b.units;
  const u=hero(b,{},id,{},id==='G29'?'cavalry_1':id==='G22'?'archer_1':'infantry_1');
  const wrongTroop=hero(b,{},id,{},id==='G22'?'infantry_1':'archer_1');
  other.pos={row:t.pos.row,col:t.pos.col+1};
  const targetPositions=[{...t.pos},{...other.pos}]; // 守军随后会移动。
  wrongTroop.pos={row:t.pos.row+1,col:t.pos.col+1};
  u.pos={row:t.pos.row,col:t.pos.col-(id==='G29'?2:1)};
  if(id==='G29') t.count=1;
  if(id==='G22') u.pos.row--;
  if(id==='G23') u.count=500;
  fightRound(b,wallet());
  const attacks=b.events.filter(e=>e.actorUid===u.uid && e.action==='attack');
  const plain=b.events.filter(e=>e.actorUid===wrongTroop.uid && e.action==='attack');
  expect(plain).toHaveLength(1);
  expect(plain[0].skillId).toBeUndefined();
  expect(wrongTroop.stats.skillGrowth).toBeUndefined();
  if(id==='G29') {
    expect(attacks).toMatchObject([{skillId:'charge',targetUids:[t.uid],destroyed:1},
      {skillId:'charge',targetUids:[other.uid],pursuit:true}]);
    expect(u.action79?.charge).toBe(1);
    expect(stats(b,u.uid).pursuits).toBe(1);
  } else if(id==='G31') {
    expect(attacks).toMatchObject([{skillId:'hold',areaCenter:targetPositions[0],areaSide:3,targetPositions,
      targetResults:[{uid:t.uid,killed:220,defModPct:-.2},{uid:other.uid,killed:130,defModPct:-.2}]}]);
  } else if(id==='G22') {
    expect(attacks.map(e=>e.skillId)).toEqual(['long_shot','long_shot']);
  } else expect(attacks).toMatchObject([{skillId:'last_stand',areaSide:3,areaCenter:u.pos}]);
});
test('轮末先整军再固守；最后一轮先判胜，超时撤退保留当轮撤退事件',()=>{
  const b=battle(1,['固守','整军'],{'combat.roundLimit':2});
  const u=hero(b,{drain:0},'a'),t=b.units[0];
  u.pos={row:t.pos.row,col:t.pos.col-1};
  fightRound(b,wallet());
  expect(b.events.slice(-2).map(e=>e.skillName)).toEqual(['整军','固守']);
  const saved=structuredClone(b);
  u.stats.bravery=1e5;
  fightRound(b,wallet());fightRound(saved,wallet());
  expect(b.status).toBe('attacker_win'); expect(saved.status).toBe('defender_win');
  const finalEvents=liveModel(saved,undefined,1).events;
  expect(finalEvents.at(-1)?.action).toBe('retreat');
  expect(finalEvents).toEqual(saved.events.filter(e=>e.round===saved.round));
});

test('百骑劫营四段普攻均被闪避，不计主动技能施放次数',()=>{
  const b=battle(1,[],{'combat.defender.dodge':100});
  const u=hero(b,{},'G25',{},'cavalry_1'),t=b.units[0];u.pos={row:t.pos.row,col:t.pos.col-1};
  u.count=1200;
  fightRound(b,wallet());
  expect(b.events.filter(e=>e.actorUid===u.uid && e.action==='attack').map(e=>e.isDodge)).toEqual([true,true,true,true]);
  expect(u.tactics?.casts).toBeUndefined();
  expect(buildCityBattleReport(b,1,0).highlights.join('')).not.toContain('绝技');
});
test('新战斗参数快照与次数限制：额外行动、读档与下一轮之间不重置每战次数',()=>{
  const b=battle(1,['固守'],{'combat.procMin':100,'combat.procMax':100,'skill.roar.roundLimit':1,'skill.roar.battleLimit':1});
  const u=hero(b,{},'G07',{agility:1000}),t=b.units[0];
  u.pos={row:t.pos.row,col:t.pos.col-1};
  fightRound(b,wallet());
  const copy=structuredClone(b); fightRound(copy,wallet());
  const events=[...b.events,...copy.events];
  expect(events.filter(e=>e.action==='skill')).toHaveLength(1);
  expect(events.filter(e=>e.actorUid===u.uid && e.action==='attack')).toHaveLength(3);
  expect(events.filter(e=>e.skillName==='固守')).toHaveLength(2);
  expect(buildCityBattleReport(copy,1,0).highlights.join('')).toContain('累计施放绝技 1 次');
});
test('整军、固守及额外衰减不是主动技能，不计入战报绝技数',()=>{
  const b=battle(1,['固守','整军']);
  const u=hero(b),t=b.units[0];u.pos={row:t.pos.row,col:t.pos.col-1};
  fightRound(b,wallet());
  expect(buildCityBattleReport(b,1,0).highlights.join('')).not.toContain('绝技');
});
test('定向高密接战：一万支守军一万次独立直击，逐次验证闪避与暴击掷骰',()=>{
  const b=battle(10000,[],{'combat.entranceWidth':4,'troop.infantry.gridRange':30,'combat.defender.crit':150});
  const guards=[...b.units], middle=Math.floor(b.cols/2);
  for(const x of [-25,25]) for(const y of [-25,25]) {
    const u=hero(b,{dodge:25},`${x},${y}`,{agility:1,toughness:0,capacity:1e7,baseline:1e7});
    u.count=u.initialCount=u.maxCount=1e7;
    const t=guards.find(t=>t.pos.col===middle+x && t.pos.row===middle+y)!;
    // 入场格归位至同象限空格，仍然一队一格；四路中心配置仅为压力测试。
    t.pos={col:middle+Math.sign(x)*51,row:middle+Math.sign(y)*51};
    u.pos={col:middle+x,row:middle+y};
  }
  const rng=SeededRNG.fromState(b.rngState),start=performance.now();
  fightRound(b,wallet());
  const elapsed=performance.now()-start;
  const shots=liveModel(b,undefined,0).events.filter(e=>e.action==='attack' && e.side==='defender');
  expect(shots.map(e=>e.actorUid)).toEqual(guards.map(t=>t.uid));
  const observed=shots.map(e=>{const r=e.targetResults![0];return r.dodged?0:r.critLayers;});
  expect(observed).toEqual(guards.map(()=>rng.chance(.25)?0:1+Number(rng.chance(.5))));
  expect(b.rngState).toBe(rng.getState());
  expect(b.units.every(t=>t.pos.col>=0 && t.pos.col<b.cols && t.pos.row>=0 && t.pos.row<b.rows)).toBe(true);
  expect(b.status).toBe('ongoing');
  console.info('定向接战：同场',b.units.length,'首轮 ms',elapsed,'守军独立直击',shots.length,'实录事件',b.events.length);
},20000);
