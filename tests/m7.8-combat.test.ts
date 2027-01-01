import { expect, it } from 'vitest';
import { campaignBoard } from '../src/engine/combat/campaignBoard';
import { SeededRNG } from '../src/engine/rng';
import { fightRound, stats } from '../src/m1/combat';
import { Combat } from '../src/m1/combatDamage';
import { activeSkill } from '../src/m1/combatSkills';
import { ROSTER } from '../src/m1/roster';
import { defaults } from '../src/m1/rules';
import { setup, wallet } from './m4-combat-fixture';

const rules = defaults();
function fixture(...args: Parameters<typeof setup>) {
  const f = setup(...args);
  f.u.pos = {row:3,col:2}; f.enemy.pos = {row:3,col:3};
  return f;
}
function combat({b}: ReturnType<typeof setup>) {
  return new Combat(b,campaignBoard(b),b.m3Rules!,new SeededRNG(22),wallet());
}

const forced = {...rules,'combat.procMin':100,'combat.procMax':100};
it('刘备仅主动普攻加统帅，本段实补单列，先于吸血和受击反应，不补原缺口', () => {
  const f = fixture(ROSTER.G09,'infantry_1',{...rules,'combat.defender.reflect':100,'combat.attacker.drain':50});
  const {u,enemy} = f, c = combat(f);
  u.stats.leadership = 100; u.stats.capacity = 1050;
  u.count = u.stats.baseline = 60;
  enemy.stats.toughness = 0; enemy.count = enemy.stats.baseline = 1000;
  const e = c.direct(u,[enemy],'attack');
  expect(e).toMatchObject({killed:134,recruits:10,drained:67});
  expect(e.healed).toBeUndefined();
  expect(e.message).toMatch(/新兵 \+10.*吸血 \+67/);
  expect(c.line(u)).toMatchObject({growthPoints:1,growthLoss:134,recruits:10,converted:0,healed:0,drained:67});
  expect(u.count).toBe(60+10+67-c.events.find(e=>e.reflected)!.killed!);
  expect(u.alive).toBe(true);
  expect(u.stats.capacity).toBe(1060);
  expect(u.initialCount).toBe(100);
});

it('同段按敌方净实损合计一次，反击、派生也成长，反击无统帅加攻且不收编', () => {
  const f = fixture(ROSTER.G09,'infantry_1',rules,[],3);
  const {u,enemies,enemy} = f, c = combat(f);
  u.stats.leadership = 100; u.stats.baseline = u.count;
  enemy.stats.toughness = 0; enemy.count = 1000;
  enemies[1].count = 16;
  enemies[2].buffs.push({id:'shield',name:'盾',kind:'buff',turnsRemaining:1,shieldHp:1000});
  expect(c.direct(u,[enemy],'counter').killed).toBe(c.attack(u));
  const e = c.derived(u,[[enemies[1],200],[enemies[2],200]],'横斩');
  expect(e).toMatchObject({killed:16,recruits:10});
  expect(e?.drained).toBeUndefined();
  expect(c.line(u)).toMatchObject({growthPoints:1,growthLoss:100,recruits:10,converted:0});
  expect(c.direct(u,[enemy],'shot',{derived:true},204).recruits).toBe(10);
  expect(u.recruits).toBe(20);
});

it('刘备致死反伤只记成长不补兵；错兵种仍可普通反伤但不记进度', () => {
  for (const type of ['infantry_1','cavalry_1'] as const) {
    const f = fixture(ROSTER.G09,type,{...rules,'combat.attacker.reflect':100});
    const {u,enemy} = f, c = combat(f);
    u.stats.leadership = 100; u.stats.baseline = u.count;
    c.direct(enemy,[u],'attack',{},10000);
    expect(c.line(u)).toMatchObject({reflected:100,growthPoints:type==='infantry_1'?1:0,recruits:0});
    expect(c.events.find(e=>e.reflected)?.recruits).toBeUndefined();
    expect(u).toMatchObject({alive:false,count:0});
  }
});

it('青囊和整军可恢复实补新兵，固守等入场基数不变', () => {
  const f = fixture(ROSTER.G09,'infantry_1',{...forced,'skill.green_sac.heal':100,'strategy.整军':100,'strategy.固守':10},['整军','固守']);
  const {u,send,b,enemy} = f, medic = send(ROSTER.G27,'infantry_1');
  medic.pos = {row:2,col:2};
  medic.stats.agility = 150;
  enemy.count = 10000; enemy.stats.bravery = 0;
  u.recruits = 20;
  u.stats.capacity = 120;
  u.buffs.push({id:'stun',kind:'debuff',name:'眩晕',stunned:true,turnsRemaining:1});
  fightRound(b,wallet());
  const actions = b.events.filter(e=>e.actorUid===medic.uid);
  expect(actions[0].action).toBe('attack');
  expect(actions.find(e=>e.action==='heal')).toMatchObject({healed:20,targetResults:[{uid:u.uid,healed:20}]});
  expect(stats(b,medic.uid).healed).toBe(20);
  expect(u.count).toBe(120);
  expect(u.buffs.find(x=>x.name==='固守')?.shieldHp).toBe(10);
  u.count -= 10; u.tactics = {losses:10};
  combat(f).endRound();
  expect(u.count).toBe(120);
});

it('七进七出首击锁段，成长在下一击加攻但不追补本轮行动；不截粮、不按段衰减', () => {
  const f = fixture(ROSTER.G06,'cavalry_1',{...rules,'combat.agilityFirst':250,'combat.vs.cavalry.infantry':100});
  const {u,b,enemy} = f, w = wallet();
  u.stats.agility = 249; u.stats.growthInput = {flat:249,percent:0};
  u.stats.baseline = u.count; u.stats.capacity = 90;
  enemy.stats.toughness = enemy.stats.bravery = 0; enemy.count = enemy.stats.capacity = 10000;
  const first = Math.floor(combat(f).attack(u,u.stats.agility/2));
  fightRound(b,w);
  const attacks = b.events.filter(e=>e.actorUid===u.uid && e.action==='attack');
  expect(attacks.map(e=>e.killed)).toEqual([first,first+3]);
  expect(attacks[1].message).toMatch(/七进七出.*2\/2/);
  expect(stats(b,u.uid)).toMatchObject({actions:1,segments:2,growthLoss:first*2+3,seized:0,grain:30,decay:2});
  expect(w.grain).toBe(wallet().grain-30);
  expect(u.stats.agility).toBeGreaterThan(250);
  fightRound(b,w);
  expect(stats(b,u.uid)).toMatchObject({actions:3,segments:8});
});

it('七进七出每段独立受击反应，反伤致死即停', () => {
  const {u,b,enemy} = fixture(ROSTER.G06,'cavalry_1',{...rules,'combat.defender.reflect':1000},['乘胜追击']);
  enemy.count = 10000;
  fightRound(b,wallet());
  expect(u.alive).toBe(false);
  expect(stats(b,u.uid)).toMatchObject({actions:1,segments:1,pursuits:0});
  expect(b.events.filter(e=>e.reflected)).toHaveLength(1);
});

it('多段歼灭只追一次，军略、装备、七进七出按序争用；追击仍连击但不递归', () => {
  for (const [source,chosen,gear] of [['乘胜追击',['乘胜追击'],1],['装备追击',[],1],['七进七出',[],0]] as const) {
    const {u,b,enemies} = fixture(ROSTER.G06,'cavalry_1',{...rules,'skill.G06.pursuit':100,'combat.pursuit':100},[...chosen],5,42,{pursuit:gear});
    for (const t of enemies) { t.pos = {row:3,col:3}; t.count = 30; t.stats.bravery = 0; }
    fightRound(b,wallet());
    const attacks = b.events.filter(e=>e.actorUid===u.uid && e.action==='attack');
    expect(attacks.map(e=>e.targetUids?.[0])).toEqual(enemies.slice(0,4).map(t=>t.uid));
    expect(attacks.filter(e=>e.pursuit)).toHaveLength(2);
    expect(stats(b,u.uid)).toMatchObject({actions:2,segments:4,pursuits:1,grain:30,growthLoss:120});
    expect(u.tactics?.pursued??0).toBe(source==='乘胜追击'?1:0);
    expect(u.tactics?.gearPursuit?.uses??0).toBe(source==='装备追击'?1:0);
    expect(stats(b,u.uid).effects.filter(text=>text.includes('追加行动'))).toEqual([expect.stringContaining(source)]);
    expect(attacks[1].message).toContain('追击');
  }
});

it('段间射程外停手；追击可移动重选；仅派生灭队或战斗结束都不追击', () => {
  for (const mode of ['远敌','溅射','终局']) {
    const {u,b,enemy,enemies} = fixture(ROSTER.G06,'cavalry_1',{...rules,'skill.G06.pursuit':100},[],mode==='终局'?1:2,42,{cleave:mode==='溅射'?1:0});
    enemy.count = mode==='溅射'?1000:1;
    if(mode!=='终局') {
      enemies[1].pos = {row:3,col:mode==='远敌'?5:4};
      enemies[1].count = mode==='远敌'?1000:1;
    }
    fightRound(b,wallet());
    expect(stats(b,u.uid)).toMatchObject({segments:mode==='远敌'?3:mode==='终局'?1:2,pursuits:mode==='远敌'?1:0});
    expect(b.events.filter(e=>e.actorUid===u.uid && e.action==='move').map(e=>e.pursuit)).toEqual(mode==='远敌'?[true]:[]);
    if(mode==='溅射') expect(b.events.find(e=>e.skillName==='横斩')?.destroyed).toBe(1);
  }
});

it('段间按偏好从射程内重选，首段已歼灭而末段未歼灭也只判一次追击', () => {
  const {u,b,enemies} = fixture(ROSTER.G06,'cavalry_1',{...rules,'skill.G06.pursuit':100},[],4);
  u.targetPreference = 'lowest_troops';
  enemies.forEach((t,i)=>{
    t.count = [1,2,800,700][i];
    t.pos = {row:[3,3,2,4][i],col:i===1?5:3};
  });
  fightRound(b,wallet());
  const attacks = b.events.filter(e=>e.actorUid===u.uid && e.action==='attack' && !e.pursuit);
  expect(attacks.map(e=>e.targetUids?.[0])).toEqual([enemies[0].uid,enemies[3].uid]);
  expect(stats(b,u.uid).pursuits).toBe(1);
});

it('§33 无双突进落点按施放前勇武扩边，逐格一次，成长仅影响下一次施放', () => {
  for (const bravery of [599,600]) {
    const {b,u,enemies} = fixture(ROSTER.G02,'cavalry_1',forced,[],9);
    u.stats.bravery = bravery; u.stats.agility = 1000;
    u.pos = {row:4,col:0};
    const cells = [[4,3],[3,3],[3,4],[3,5],[4,5],[5,3],[5,4],[5,4],[4,6]];
    enemies.forEach((t,i)=>{
      t.pos={row:cells[i][0],col:cells[i][1]}; t.count=10000;
      t.stats.bravery=t.gridMove=0;
    });
    fightRound(b,wallet());
    const casts = b.events.filter(e=>e.actorUid===u.uid && e.action==='skill');
    expect(casts.map(e=>e.areaSide)).toEqual([bravery===599?3:5,5]);
    expect(casts[0]).toMatchObject({areaCenter:{row:4,col:4},skillName:'无双'});
    expect(casts[0].targetDraw).toBeUndefined();
    expect(casts[0].targetPositions).toEqual(cells.filter((_,i)=>i!==7 && (i!==8 || bravery>=600)).map(([row,col])=>({row,col})));
    expect(new Set(casts[0].targetResults?.map(r=>r.killed)).size).toBe(1);
    expect(stats(b,u.uid)).toMatchObject({actions:2,grain:30,growthLoss:casts[0].killed!+casts[1].killed!});
    expect(u.stats.bravery).toBeGreaterThanOrEqual(600);
  }
});

it('咆哮、天雷按最终属性扩边，越过旧目标上限且每格只取一队', () => {
  for (const [id,type,axis,initial] of [['G07','infantry_1','toughness',3],
    ['G01','archer_1','intellect',5]] as const) {
    for (const value of [599,600]) {
      const f = fixture(ROSTER[id],type,forced,[],9);
      const { u,enemy,enemies } = f;
      u.stats[axis] = value;
      const center = id==='G01' ? enemy.pos : u.pos;
      const cells = [[3,3],[2,2],[2,3],[4,2],[4,3],[3,1],[4,1],[4,1],[3,center.col+(initial+1)/2]];
      enemies.forEach((t,i)=>{ t.pos={row:cells[i][0],col:cells[i][1]}; t.count=10000; });
      const c = combat(f), event = activeSkill(c,u,enemy,1,{});
      expect(event).toMatchObject({areaCenter:center,areaSide:initial+(value>=600?2:0)});
      expect(event?.targetDraw).toBeUndefined();
      expect(event?.targetPositions).toEqual(cells.filter((_,i)=>i!==7 && (i!==8 || value>=600)).map(([row,col])=>({row,col})));
    }
  }
});

it('§33 周瑜保留业炎原格增伤和每轮限次，修改其他技能不干扰逐事件结果', () => {
  function fire(v:Record<string,number>) {
    const f = fixture(ROSTER.G08,'archer_1',v,[],2);
    const {u,enemy,enemies} = f;
    enemies[1].pos = {row:2,col:3};
    for (const t of enemies) t.count = 10000;
    const c = combat(f);
    c.direct(u,[enemy],'attack'); c.direct(u,[enemy],'attack');
    const skills = c.events.filter(e=>e.action==='skill');
    expect(skills).toHaveLength(1);
    expect(skills[0].targetResults![0].killed).toBeGreaterThan(skills[0].targetResults![1].killed!);
    return c.events;
  }
  expect(fire(rules)).toEqual(fire({...rules,'skill.G01.side':7,'skill.blaze.damage':200}));
});

it('百步穿杨各目标独立算伤，过杀、盾吸收均不影响其他目标', () => {
  const f = fixture(ROSTER.G21,'archer_1',forced,[],3);
  const { u,enemy,enemies } = f;
  u.stats.bravery = 250; u.stats.baseline = u.count;
  enemies.forEach((t,i)=>{ t.pos={row:3,col:3+i}; t.count=i===0?1:1000; t.stats.toughness=0; });
  enemies[1].buffs.push({id:'shield',name:'盾',kind:'buff',turnsRemaining:1,shieldHp:1000});
  const c = combat(f), damage = Math.floor(c.attack(u)*1.65);
  const e = activeSkill(c,u,enemy,1,{});
  expect(e?.targetResults).toMatchObject([{killed:1},{killed:0,absorbed:damage},{killed:damage}]);
  expect(e?.killed).toBe(1+damage);
});

it('坚壁只认敌方主动直击命中，未破防、全吸盾照弹，闪避及派生不弹', () => {
  const f = fixture(ROSTER.G04,'infantry_1',rules);
  const { u, enemy } = f;
  const c = combat(f);
  u.stats.baseline = u.count;
  enemy.count = enemy.stats.baseline = 1000;
  expect(c.direct(enemy,[u],'attack',{},1).targetResults?.[0].blocked).toBe(true);
  expect(c.line(u).reflected).toBe(u.stats.toughness);
  u.buffs.push({id:'shield',name:'盾',kind:'buff',turnsRemaining:1,shieldHp:1000});
  expect(c.direct(enemy,[u],'skill',{},100).targetResults?.[0].absorbed).toBeGreaterThan(0);
  c.direct(enemy,[u],'counter');
  c.direct(enemy,[u],'shot',{derived:true});
  c.direct(enemy,[u],'attack',{derived:true});
  c.derived(enemy,[[u,100]],'燃烧',1,'dot');
  c.line(u).mods.dodge = 100;
  expect(c.direct(enemy,[u],'attack').isDodge).toBe(true);
  expect(c.line(u).reflected).toBe(2*u.stats.toughness);
  expect(u.totalDamageTaken).toBe(0);
});

it('坚壁与实损反伤、荆棘合并后只乘一次借力和兵力系数，致死取击前兵数', () => {
  for (const attack of [21,10000]) {
    const f = fixture(ROSTER.G04,'infantry_1',{...rules,'combat.attacker.reflect':25,'strategy.借力':50},['借力'],1,42,{thorns:1});
    const { u, enemy } = f;
    const c = combat(f);
    u.count = 57; u.stats.baseline = 100;
    enemy.count = enemy.stats.baseline = 1000;
    const hit = c.direct(enemy,[u],'attack',{},attack);
    expect(hit.killed).toBeGreaterThan(0);
    expect(u.alive).toBe(attack===21);
    const expected = Math.floor((u.stats.toughness+hit.killed!)*1.5*c.factor(u,u.count || 57));
    expect(c.events.filter(e=>e.reflected).map(e=>e.killed)).toEqual([expected]);
    expect(c.line(u).reflected).toBe(expected);
    expect(c.line(u).effects.join('')).toMatch(/坚韧.*实损/);
  }
});
