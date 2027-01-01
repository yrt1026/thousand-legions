import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { campaignBoard } from '../src/engine/combat/campaignBoard';
import { SeededRNG } from '../src/engine/rng';
import { Combat } from '../src/m1/combatDamage';
import { creditGrowth } from '../src/m1/skillGrowth';
import { activeSkill } from '../src/m1/combatSkills';
import { exportScheme, parseScheme, restoreGroup } from '../src/m1/debugSchemes';
import { HeroDetails } from '../src/m1/HeroDetails';
import { coreAxes, describeSkill, five, readRoster, ROSTER, skillAt } from '../src/m1/roster';
import { defaults, validateRules } from '../src/m1/rules';
import { tavernPool } from '../src/m1/tavern';
import { setup, wallet } from './m4-combat-fixture';

const points = (n: number) => ({bravery:n,intellect:n,toughness:n,agility:n,leadership:n});
const at = (id:string,n:number,v = {}) => skillAt(ROSTER[id],1,v,points(n));

it('§33 七种固定偏好、统一成长与酒馆；开发录入不得省略或自造偏好', () => {
  const pool = tavernPool(ROSTER);
  const byCore:Record<string,string[]> = {
    bravery:['关羽','黄忠','颜良'], intellect:['诸葛亮','司马懿','周瑜','郭嘉','庞统','贾诩','陆逊','貂蝉','华佗','张角'],
    toughness:['曹操','文丑'], agility:['赵云','张辽','姜维'], leadership:['刘备','孙权','吕蒙'],
    'bravery+agility':['吕布','马超','太史慈','甘宁'], 'bravery+toughness':['张飞','典韦','许褚','夏侯惇'],
  };
  expect(pool).toHaveLength(29);
  for (const [key,names] of Object.entries(byCore)) {
    expect(pool.filter(d=>coreAxes(d).join('+')===key).map(d=>d.name).sort()).toEqual(names.sort());
  }
  const v = defaults();
  for (const d of pool) {
    expect(d).not.toHaveProperty('prep');
    expect(d).not.toHaveProperty('grade');
    expect(Object.values(five(d,2,v)).reduce((x,y)=>x+y)).toBe(339);
    expect(v[`tavern.weight.${d.id}`]).toBe(1);
  }
  for (const core of [undefined,'intellect+bravery',['agility']]) {
    expect(()=>readRoster([{...ROSTER.G29,core}])).toThrow(/核心属性/);
  }
  const thunder = ROSTER.G01;
  for (const stun of [{stat:'intellect',perPoint:1},{stat:'intellect',first:1,factor:2,step:5,cap:14}]) {
    expect(()=>readRoster([ROSTER.G29,{...thunder,skill:{...thunder.skill,scaling:{stun}}}])).toThrow(/眩晕概率/);
  }
});

it('§30.2 按最终五维分别突破，天雷眩晕率封顶不再提示，不改变主动发动率', () => {
  for (const [n,tier] of [[249,0],[250,1],[999,1],[1000,2],[4000,3],[63999,4],[64000,5],[256000,6]]) {
    expect(at('G21',n).values).toMatchObject({damage:165,targets:2+tier});
    expect(at('G09',n).values).toMatchObject({targets:2+tier,heal:20,healRate:500});
    expect(at('G01',n).values).toMatchObject({proc:22,stun:Math.min(40,15+tier*5),stunTurns:1});
  }
  expect(at('G01',63999).next).toMatch(/智谋达 64000.*还差 1/);
  expect(at('G01',64000).breakthroughs.stun.next).toBeUndefined();
  expect(describeSkill(ROSTER.G01,{},1,points(64000))).toMatch(/下次突破：智谋达 153600.*边长/);
  // 旧 §30/32 测试按每点坚韧增加咆哮伤害，M7.9 试玩实装为固定倍率；差异待设计另决。
  // G07 仅验证第 34 章未改变该基线，不代表旧增长要求已满足。
  expect(at('G07',111).values).toMatchObject({damage:140,side:3,shred:15,turns:2});
});

it('§30.6 方案往返、分类重置、越界拒绝与末档不足整步的真实提示', () => {
  const initial = defaults();
  const values = {...initial,'skill.heaven_thunder.stun.cap':23,'skill.heaven_thunder.stun.step':6,
    'skill.hundred_paces.targets.first':50,'skill.hundred_paces.targets.factor':2,
    'skill.convert.targets.step':3,'skill.roar.damage':165,'skill.seize.agilityRate':20};
  const json = exportScheme({name:'技能',values});
  const copy = parseScheme(json).values;
  expect(at('G21',100,copy).values.targets).toBe(4);
  expect(at('G09',250,copy).values.targets).toBe(5);
  expect(validateRules({...copy,'skill.convert.troops.step':3}).join()).toContain('skill.convert.troops.step');
  expect(at('G09',250,copy).values.troops).toBeUndefined();
  expect(at('G07',100,copy).values.damage).toBe(165);
  expect(at('G07',600,copy).values).toMatchObject({damage:165,side:5});
  const legacy = JSON.parse(json);
  legacy.values['skill.roar.damage.perPoint'] = 0.25;
  expect(()=>parseScheme(JSON.stringify(legacy))).toThrow('未知参数：skill.roar.damage.perPoint');
  expect(at('G06',100,copy).values.attackBonus).toBe(20);
  expect(at('G01',250,copy).next).toContain('+2 个百分点');
  expect(at('G01',1000,copy).values.stun).toBe(23);
  expect(at('G01',1000,copy).breakthroughs.stun.next).toBeUndefined();
  expect(at('G01',1000,copy).next).toContain('2400');
  expect(restoreGroup(ROSTER,copy,'武将与技能')).toEqual(initial);
  for (const [k,n] of [['heaven_thunder.stun.cap',14],['heaven_thunder.stun.cap',101],['heaven_thunder.stun',-1],
    ['heaven_thunder.stun.step',0],['hundred_paces.targets.first',0],['convert.targets.factor',1],
    ['roar.damage',-1],['roar.damage',1001]] as const) {
    expect(validateRules({...initial,[`skill.${k}`]:n}),k).not.toEqual([]);
  }
});

function combat({b}: ReturnType<typeof setup>) {
  return new Combat(b,campaignBoard(b),b.m3Rules!,new SeededRNG(22),wallet());
}

it('赵云仅本人骑兵主动普攻加敏捷，不截粮，反击与连射沿用各段当前攻击值', () => {
  for (const [id,type,rate,expected] of [['G06','cavalry_1',50,154],['G06','cavalry_1',20,127],
    ['G06','infantry_1',50,84],['G02','cavalry_1',50,109]] as const) {
    const f = setup(ROSTER[id],type,{...defaults(),'combat.vs.cavalry.infantry':100,'strategy.连射.damage':100,'skill.seize.agilityRate':rate});
    const { u,enemy } = f;
    u.pos = {row:3,col:2}; enemy.pos = {row:3,col:3};
    u.stats.baseline = u.count;
    enemy.stats.toughness = 0;
    enemy.count = 10000;
    const c = combat(f), grain = c.w.grain;
    expect(c.direct(u,[enemy],'attack').killed).toBe(expected);
    const counter = Math.floor(c.attack(u));
    expect(c.direct(u,[enemy],'counter').killed).toBe(counter);
    const shot = Math.floor(c.attack(u));
    expect(c.direct(u,[enemy],'shot',{derived:true}).killed).toBe(shot);
    expect(c.line(u)).toMatchObject({seized:0,growthLoss:type==='cavalry_1'?expected+counter+shot:0});
    expect(c.w.grain).toBe(grain);
  }
});

it('刘备同场再入按本人快照续算永久统帅余数，同名独立，不收编也不扣预备兵', () => {
  const f = setup(ROSTER.G09,'infantry_1',defaults()), {u,enemy,send} = f;
  u.pos = {row:3,col:2}; enemy.pos = {row:3,col:3};
  const other = send({...ROSTER.G09,id:'G09#2'},'infantry_1');
  other.templateId = other.stats.templateId = u.templateId;
  other.stats.m4Hero = u.stats.m4Hero;
  const again = send(ROSTER.G09,'infantry_1');
  for (const actor of [u,other,again]) { actor.stats.baseline = actor.count; actor.stats.leadership = 250; }
  enemy.stats.toughness = 0;
  const c = combat(f);
  creditGrowth(f.b,u,99);
  u.retreated = true;
  again.stats.skillGrowth = {...u.stats.skillGrowth!};
  expect(c.direct(other,[enemy],'attack',{},1).recruits).toBeUndefined();
  expect(c.direct(again,[enemy],'attack',{},1).recruits).toBe(10);
  expect(c.direct(again,[enemy],'counter',{},10).converted).toBeUndefined();
  expect([u,other,again].map(x=>x.stats.skillGrowth)).toEqual([
    {points:0,remainder:99},{points:0,remainder:1},{points:1,remainder:10},
  ]);
  expect([u,other,again].map(x=>c.line(x).converted)).toEqual([0,0,0]);
  expect(c.w.troops).toBe(0);
});

it('咆哮倍率进攻击值，天雷命中控制按智谋突破，不改施放判定', () => {
  const forced = {'combat.procMin':100,'combat.procMax':100};
  for (const [id,type,n] of [['G07','infantry_1',111],['G01','archer_1',249],['G01','archer_1',250]] as const) {
    const f = setup(ROSTER[id],type,{...defaults(),...forced,'skill.heaven_thunder.stun':0,
      'skill.heaven_thunder.stun.step':100,'skill.heaven_thunder.stun.cap':100});
    f.u.pos = {row:3,col:2}; f.enemy.pos = {row:3,col:3};
    f.u.stats.toughness = f.u.stats.intellect = n;
    f.enemy.count = 10000; f.enemy.stats.toughness = 0;
    const result = activeSkill(combat(f),f.u,f.enemy,1,{});
    expect(result?.procChance).toBe(1);
    if (id === 'G07') {
      // 步兵攻击 24 + 勇武 60，零防御，按 M7.9 咆哮固定倍率向下取整。
      expect(result?.targetResults?.[0]).toMatchObject({killed:Math.floor((24+60)*140/100),atkModPct:-0.15});
    }
    else expect(!!result?.targetResults?.[0].stunned).toBe(n===250);
  }
});

it('百步跨档仍不重复同格；天雷面板区分已封顶眩晕与主动发动', () => {
  const f = setup(ROSTER.G21,'archer_1',{'combat.procMin':100,'combat.procMax':100},[],4);
  f.u.pos = {row:3,col:2};
  f.u.stats.bravery = 1000;
  f.enemies.forEach((t,i)=>{ t.pos = {row:f.u.pos.row,col:f.u.pos.col+Math.min(3,i+1)}; });
  const event = activeSkill(combat(f),f.u,f.enemy,1,{});
  expect(event?.targetUids).toHaveLength(3);
  const v = defaults(), stats = {...f.u.stats,m4Hero:ROSTER.G01,level:1,...five(ROSTER.G01,1,v),intellect:64000,baseline:930,capacity:930};
  const panel = renderToStaticMarkup(createElement(HeroDetails,{stats,v,power:0})).replace(/<[^>]+>/g,'');
  expect(panel).toMatch(/核心属性.*智谋/);
  expect(panel).toMatch(/40% 概率眩晕 1 次行动.*主动发动率 75%（基础 22%.*眩晕概率 40%.*已达上限 40%/);
  expect(panel).not.toContain('256000');
});
