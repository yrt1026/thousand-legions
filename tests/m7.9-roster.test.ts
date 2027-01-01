import { expect, it } from 'vitest';
import { statSync } from 'node:fs';
import manifest from '../public/assets/manifest.json';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { BattleGeneralSnapshot } from '../src/types/combat';
import { HeroSkill } from '../src/m1/HeroSkill';
import { coreName, describeSkill, five, heroParams, isM78, readRoster, ROSTER, skillAt } from '../src/m1/roster';
import { growthDefaults, validateDomain } from '../src/m1/growth.params';
import { params as combat } from '../src/m1/combat.params';

const defaults = { ...growthDefaults, ...Object.fromEntries([...heroParams(ROSTER),...combat].map(p => [p.key,p.value])) };
const expected = `01诸葛亮弓15234智谋 02吕布骑51342勇武＋敏捷 03关羽骑51324勇武 04曹操步23514坚韧 05司马懿弓15234智谋
06赵云骑41352敏捷 07张飞步41523勇武＋坚韧 08周瑜全15243智谋 09刘备步23415统帅 10马超骑51342勇武＋敏捷 11张辽骑41352敏捷
12姜维骑14352敏捷 13郭嘉弓15243智谋 14庞统弓15324智谋 15贾诩弓15243智谋 16典韦步41523勇武＋坚韧 17孙权步23415统帅
19陆逊弓15234智谋 20貂蝉弓15243智谋 21黄忠弓52314勇武 22太史慈弓42252勇武＋敏捷 23许褚步51513勇武＋坚韧 24夏侯惇步51423勇武＋坚韧
25甘宁骑41352勇武＋敏捷 26吕蒙步24315统帅 27华佗全15342智谋 28张角弓15324智谋 29颜良骑51342勇武 31文丑步31524坚韧`;

it('§33.1/4 仅保留指定29将及兵种、五维、配装核心与对应实存头像', () => {
  const roster=Object.values(ROSTER);
  const names={archer:'弓',cavalry:'骑',infantry:'步',all:'全'};
  expect(roster.map(d=>`${d.id.slice(1)}${d.name}${names[d.skill.troop]}${d.weights.join('')}${coreName(d)}`).sort()).toEqual(expected.split(/\s+/));
  expect(ROSTER.G08).toMatchObject({name:'周瑜',portrait:'gen_g08_zhouyu',skill:{id:'inferno',name:'业炎'}});
  expect(Object.entries(manifest.files).filter(([k,v])=>/zhouyu/.test(k+v))).toEqual([
    ['gen_g08_zhouyu','/assets/generals/gen_g08_zhouyu.webp'],
  ]);
  for(const d of roster) {
    expect(d).not.toHaveProperty('grade'); expect(d).not.toHaveProperty('prep');
    expect(d.portrait.startsWith(`gen_${d.id.toLowerCase()}_`)).toBe(true);
    const file = manifest.files[d.portrait as keyof typeof manifest.files];
    expect(statSync(`public${file}`).size).toBeGreaterThan(0);
    for(const level of [1,2,15,40,101]) expect(Object.values(five(d,level,defaults)).reduce((a,b)=>a+b,0)).toBe(330+(level-1)*9);
  }
  expect(isM78(defaults)).toBe(true);
  expect(readRoster(roster)).toEqual(ROSTER);
});

const stats={bravery:38400,intellect:38400,agility:38400,toughness:38400,leadership:38400};
it('§33.3/4 突破在第三档后继续；试调独立改变等级门槛、属性档和实值',()=>{
  for(const [id,values] of Object.entries({
    G01:{side:13,stun:35}, G02:{side:11}, G03:{reach:5}, G05:{side:11}, G06:{segments:6},
    G07:{side:11,damage:140}, G08:{side:11,damage:150}, G09:{targets:6}, G10:{reach:6},
    G11:{targets:6}, G12:{segments:6,side:11}, G13:{targets:2}, G14:{targets:9}, G15:{side:11},
    G16:{side:11}, G17:{targets:6}, G19:{side:11}, G20:{targets:5,side:3}, G21:{targets:6,rangeBonus:4},
    G22:{rangeBonus:4,damage:95}, G23:{side:11}, G24:{threshold:5,maxSide:9}, G25:{segments:8,movedSegments:2},
    G26:{targets:6,battleLimit:3}, G27:{side:11}, G28:{targets:6,side:3}, G29:{budget:7,damage:130,movedDamage:180}, G31:{side:11}
  })) expect(skillAt(ROSTER[id],40,defaults,stats).values,id).toMatchObject(values);
  const tuned={...defaults,'skill.inferno.stage2.level':10,'skill.inferno.stage2.side.first':400,'skill.inferno.stage2.side.factor':2,
    'skill.inferno.stage2.side.step':4,'skill.inferno.stage2.damage':111};
  const s=skillAt(ROSTER.G08,10,tuned,{...stats,intellect:3200});
  expect(s).toMatchObject({stage:2,values:{side:19,damage:111},breakthroughs:{side:{count:4,next:{gate:6400,value:23}}}});
  expect(describeSkill(ROSTER.G08,tuned,10,{...stats,intellect:3200})).toMatch(/19×19.*111%.*400.*800.*1600.*6400/);
  expect(describeSkill(ROSTER.G13,defaults)).toMatch(/固定.*2 队|2 队.*固定/);
});

it('§33.5 拒绝冲突尺寸与已删除机制，不再生成随机治疗和旧品质项',()=>{
  expect(validateDomain({...defaults,'skill.arrow_pull.maxSide':4},ROSTER).join()).toMatch(/奇数/);
  expect(validateDomain({...defaults,'skill.arrow_pull.maxSide':1,'skill.arrow_pull.side':3},ROSTER).join()).toMatch(/边长/);
  expect(Object.keys(defaults).filter(k=>/^(growth\.[蓝紫橙红]|combat\.healAnchor|combat\.target\.(?!hundred_paces)|skill\.(fire\.|seize\.grain|convert\.troops|wall\.reflect))/.test(k))).toEqual([]);
  for (const bad of [{prep:true},{grade:'蓝'},{id:'G18'},{id:'G30'},{portrait:'missing'},{weights:[1,5,2,3,0]}]) {
    expect(()=>readRoster([{...ROSTER.G05,...bad}])).toThrow();
  }
});

it('§33.6 逐将渲染与名册共用最终数值、前三档、当前档与下一门槛；固定技能有提示',()=>{
  for(const d of Object.values(ROSTER)) {
    const skill=skillAt(d,40,defaults,stats);
    const snapshot={...stats,templateId:d.id,level:40,m4Hero:d} as BattleGeneralSnapshot;
    const view=renderToStaticMarkup(createElement(HeroSkill,{skill,stats:snapshot,v:defaults,troopAttack:100,disabled:''})).replace(/<[^>]*>/g,'');
    expect(view,d.id).toContain(d.skill.name);
    expect(view+describeSkill(d,defaults,40,stats),d.id).not.toMatch(/NaN|undefined|截粮|收编|筹备|品质/);
    if(!skill.scaling) expect(view,d.id).toContain('固定');
    for(const [key,b] of Object.entries(skill.breakthroughs)) {
      expect(view,d.id).toContain(`${b.count} 档`);
      expect(view,d.id).toContain(String(b.next!.gate));
      expect(view,d.id).toContain(key==='side' || d.id==='G03' ? '600/2400/9600' : '250/1000/4000');
    }
  }
});
