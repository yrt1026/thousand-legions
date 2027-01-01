import { expect, it } from 'vitest';
import { campaignBoard } from '../src/engine/combat/campaignBoard';
import { SeededRNG } from '../src/engine/rng';
import { fightRound, stats } from '../src/m1/combat';
import { Combat } from '../src/m1/combatDamage';
import { settle } from '../src/m1/economy';
import { describeSkill, ROSTER } from '../src/m1/roster';
import { defaults } from '../src/m1/rules';
import { setup, wallet } from './m4-combat-fixture';
import { staffed } from './m79-fixture';

// 同阵型：第一次出手者排在旁队之后，另两队分居 9×9 边界内外。只结算指定直击段。
function field(id:'G16'|'G24', dodge=0, troop:'infantry_1'|'archer_1'='infantry_1') {
  const {u,b,v,enemies}=setup(ROSTER[id],troop,{
    ...defaults(),'combat.attacker.drain':10,'combat.defender.dodge':dodge,
  },[],4,1,{drain:15,blood:1,riposte:100},false,1000);
  b.round=1;
  u.pos={row:4,col:3};
  u.stats.baseline=u.initialCount;
  const [flank,source,edge,out]=enemies;
  enemies.forEach((t,i)=>{
    t.name=['旁队','来源','边界','圈外'][i];
    t.pos={row:i===0?3:4,col:[4,4,8,9][i]};
    expect(t.pos.col).toBeLessThan(b.cols);
    t.count=t.initialCount=t.maxCount=t.stats.baseline=1000;
    t.stats.toughness=0; t.elite='破防';
  });
  const c=new Combat(b,campaignBoard(b),v,new SeededRNG(1),wallet());
  return {u,b,c,flank,source,edge,out};
}

it.each(['G16','G24'] as const)('§34 %s 同轮换来源受击，反击只合并一次；主动吸血与结算战报按实恢复',id=>{
  const {u,b,c,flank,source,edge,out}=field(id);
  const guard=id==='G16';
  source.buffs.push({id:'s',name:'薄盾',kind:'buff',turnsRemaining:1,shieldHp:2});
  expect(c.direct(source,[u],'attack',{},200).killed).toBe(200);
  const [first]=c.events.filter(e=>e.action==='counter');
  // 受击后恰为 80%。典韦主队 125 扣盾后 123，(10+15+25)% 合并取整得 61，而非 60。
  expect(first).toMatchObject({areaCenter:source.pos,areaSide:guard?3:9,targetResults:[
    {uid:flank.uid,killed:guard?87:112},{uid:source.uid,absorbed:2,killed:guard?123:110},
    ...(guard?[]:[{uid:edge.uid,killed:112}]),
  ]});
  expect(out.count).toBe(1000);
  const restored=guard?61:0;
  expect.soft(first.drained??0).toBe(restored);
  expect.soft(u.count).toBe(800+restored);
  expect.soft(stats(b,u.uid).drained).toBe(restored);
  if(guard) expect.soft(stats(b,u.uid).effects.join(' ')).toContain('嗜血·反击直击 来源');
  const before=flank.count;
  c.direct(flank,[u],'skill',{},10);
  const counters=c.events.filter(e=>e.action==='counter');
  expect(counters).toHaveLength(2);
  expect.soft(counters.map(e=>e.skillId)).toEqual([ROSTER[id].skill.id,ROSTER[id].skill.id]);
  expect(counters[1].areaCenter).toEqual(flank.pos);
  expect(before-flank.count).toBeGreaterThan(0);
  const second=guard?Math.floor((before-flank.count)/2):0;
  expect.soft(counters[1].drained??0).toBe(second);
  const wounded=u.count;
  const active=c.direct(u,[source],'attack');
  const healed=Math.floor(active.killed!/2);
  expect(healed).toBeGreaterThan(0);
  expect(active.drained).toBe(healed);
  expect(u.count).toBe(wounded+healed);

  const s=staffed('反击吸血结算',[id]);
  b.cityId=Object.keys(s.cities).find(key=>key!=='home')!;
  b.status='defender_win';
  const total=[flank,source,edge,out].reduce((sum,t)=>sum+t.initialCount-t.count,0);
  expect(settle(s,b,'retreat').lines[0]).toMatchObject({drained:restored+second+healed,kills:total,damage:total});
});

it.each(['G16','G24'] as const)('§34 %s 主队全盾或闪避、仅旁队损兵，嗜血也不恢复',id=>{
  for(const dodge of [0,50]) {
    // 固定种子下前两次闪避判定分别未闪、闪避。
    const {u,b,c,flank,source}=field(id,dodge);
    if(!dodge) source.buffs.push({id:'s',name:'厚盾',kind:'buff',turnsRemaining:1,shieldHp:1000});
    c.direct(source,[u],'attack',{},200);
    const counters=c.events.filter(e=>e.action==='counter');
    expect(counters).toHaveLength(1);
    const e=counters[0],main=e.targetResults!.find(r=>r.uid===source.uid)!;
    expect(main.killed).toBe(0);
    if(dodge) expect(main.dodged).toBe(true); else expect(main.absorbed).toBeGreaterThan(0);
    expect(flank.count).toBeLessThan(flank.initialCount);
    expect.soft(e.drained??0).toBe(0);
    expect.soft(u.count).toBe(800);
    expect.soft(stats(b,u.uid).effects.join(' ')).not.toMatch(/嗜血|吸血/);
  }
});

it('§34 兵种不符时装备通用反击正常吸血，不标武将技',()=>{
  const {u,c,source}=field('G24',0,'archer_1');
  c.direct(source,[u],'attack',{},200);
  const [e]=c.events.filter(e=>e.action==='counter');
  expect(e.skillId).toBeUndefined();
  expect(e.drained).toBeGreaterThan(0);
  expect(e.drained).toBe(Math.floor(e.killed!/2));
});

it('§34 武将技说明区分吸血基数与整次禁用，覆盖嗜血',()=>{
  const v=defaults();
  expect.soft(describeSkill(ROSTER.G16,v)).toMatch(/只按攻击者.*实损.*嗜血/);
  expect.soft(describeSkill(ROSTER.G24,v)).toMatch(/整次反击不吸血.*嗜血/);
});

// 固定本轮队列，检查交给实时画面的原始事件，不通过名称或消息反推技能。
function windowFor(id:string,turns=1,opts:{miss?:boolean;hurt?:boolean;gear?:boolean;fail?:boolean}={}) {
  const hero=ROSTER[id],troop=hero.skill.troop==='all'?'infantry':hero.skill.troop;
  const proc=opts.fail?0:100;
  const {u,b,enemies}=setup(hero,`${troop}_1`,{
    ...defaults(),'combat.procMin':proc,'combat.procMax':proc,'combat.defender.dodge':opts.miss?100:0,
    'combat.chain':100,'strategy.固守':10,
  },opts.gear?['固守']:[],2,1,opts.gear?{cleave:1,chain:1}:{});
  b.round=1; b.roundPhase='acting'; b.turnCursor=0; b.turnQueue=Array(turns).fill(u.uid);
  u.pos={row:4,col:4}; u.gridMove=0; u.stats.leadership=100; u.stats.baseline=u.initialCount;
  if(opts.hurt) u.count=50;
  if(id==='G13') u.tactics!.legacySource=enemies[0].uid;
  enemies.forEach((t,i)=>{
    t.pos={row:4+i,col:5}; t.stats.toughness=0;
    t.count=t.initialCount=t.maxCount=t.stats.baseline=10000;
  });
  expect(fightRound(b,wallet())).toBeNull();
  const events=b.events.filter(e=>e.actorUid===u.uid && e.action!=='enter');
  return {events,casts:b.m1!.skillCount??0,ids:events.map(e=>e.skillId),actions:events.map(e=>e.action)};
}

it('来源标记：普攻附技、首击与分段只标实际技能窗口，普通出手和未发动不标',()=>{
  for(const id of ['G06','G09','G10','G12','G17','G22','G23','G26','G29','G31']) {
    const {events,casts}=windowFor(id);
    const attacks=events.filter(e=>e.action==='attack');
    expect(attacks.length,id).toBeGreaterThan(0);
    expect.soft(attacks.map(e=>e.skillId),id).toEqual(attacks.map(()=>ROSTER[id].skill.id));
    expect.soft(casts,id).toBe(0);
  }
  expect.soft(windowFor('G11',2).ids).toEqual(['raid',undefined]);
  expect.soft(windowFor('G25',2).ids).toEqual(['ambush','ambush','ambush','ambush',undefined]);
  expect.soft(windowFor('G03',1,{fail:true}).ids).toEqual([undefined]);
  expect.soft(windowFor('G04').ids).toEqual([undefined]);
});

it('来源标记：主动、行动前后附技沿用原施放次数，不把装备连环、横斩或军略盾算作技能',()=>{
  for(const id of ['G01','G02','G03','G05','G07','G08','G13','G14','G20','G21','G28']) {
    const {events,casts}=windowFor(id);
    const skills=events.filter(e=>e.action==='skill');
    expect.soft(skills.map(e=>e.skillId),id).toEqual([ROSTER[id].skill.id]);
    expect.soft(casts,id).toBe(['G13','G20','G28'].includes(id)?0:1);
    expect.soft(events.filter(e=>e.action==='attack').some(e=>e.skillId),id).toBe(false);
  }
  const chain=windowFor('G03',1,{gear:true});
  expect(chain.actions).toEqual(['skill','attack','buff']);
  expect.soft(chain.ids).toEqual(['crescent',undefined,undefined]);
  const cleave=windowFor('G29',1,{gear:true});
  expect(cleave.actions).toEqual(['attack','attack','buff']);
  expect.soft(cleave.ids).toEqual(['charge',undefined,undefined]);
});

it('来源标记：仁德、青囊的治疗或无伤盾与制衡盾带技能来源，不增施放次数',()=>{
  for(const id of ['G09','G27','G17']) for(const hurt of id==='G17'?[false]:[true,false]) {
    const {events,casts}=windowFor(id,1,{hurt});
    const support=events.filter(e=>e.action!=='attack');
    expect.soft(support,id).toMatchObject([{action:hurt?'heal':'buff',skillId:ROSTER[id].skill.id}]);
    expect.soft(casts,id).toBe(0);
  }
});

it('来源标记：施毒和火场命中、轮末毒火均归施放者；闪避或本轮已布火不误标',()=>{
  for(const id of ['G15','G19']) {
    const {ids,actions,casts}=windowFor(id,id==='G19'?2:1);
    expect(actions).toEqual(id==='G19'?['attack','buff','attack','dot','dot']:['attack','dot','dot']);
    expect.soft(ids,id).toEqual(id==='G19'?['blaze','blaze',undefined,'blaze','blaze']:['poison','poison','poison']);
    expect.soft(casts,id).toBe(0);
    expect.soft(windowFor(id,1,{miss:true}).ids,id).toEqual([undefined]);
  }
});

it('来源标记：坚壁合并反伤和虎痴半血盾标记本人；纯荆棘、通用反击不标',()=>{
  for(const id of ['G04','G23']) {
    const {u,b,v,enemy}=setup(ROSTER[id],'infantry_1',defaults(),[],1,1,{reflect:25,thorns:1,riposte:100});
    enemy.elite='破防'; enemy.count=enemy.initialCount=enemy.maxCount=enemy.stats.baseline=1000;
    const c=new Combat(b,campaignBoard(b),v,new SeededRNG(1),wallet());
    c.direct(enemy,[u],'attack',{},50);
    const events=c.events.filter(e=>e.actorUid===u.uid);
    const counters=events.filter(e=>e.action==='counter');
    expect(counters).toHaveLength(2);
    expect(counters[0].reflected).toBe(true);
    expect.soft(counters.map(e=>e.skillId),id).toEqual([id==='G04'?'wall':undefined,undefined]);
    expect(stats(b,u.uid).reflected).toBe(counters[0].killed);
    if(id==='G23') expect.soft(events[0]).toMatchObject({action:'buff',skillId:'last_stand'});
  }
});
