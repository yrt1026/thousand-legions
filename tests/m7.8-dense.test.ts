import { expect, it } from 'vitest';
import { campaignBoard } from '../src/engine/combat/campaignBoard';
import { SeededRNG } from '../src/engine/rng';
import { Combat } from '../src/m1/combatDamage';
import { own } from '../src/m1/combatSkills';
import { ROSTER } from '../src/m1/roster';
import { defaults } from '../src/m1/rules';
import { setup, wallet } from './m4-combat-fixture';

const rules = defaults();
function fixture(...args: Parameters<typeof setup>) {
  const {b,u,enemy} = setup(...args);
  u.pos = {row:3,col:2}; enemy.pos = {row:3,col:3};
  const c = new Combat(b,campaignBoard(b),b.m3Rules!,new SeededRNG(22),wallet());
  return {c,u,enemy};
}

it('密集反伤仍逐击判定，曹操不因造成实损而重建技能快照', () => {
  const {c,u,enemy} = fixture(ROSTER.G04,'infantry_1',rules);
  u.stats.baseline = u.count;
  enemy.count = enemy.stats.baseline = 1000;
  const skill = own(c,u);
  for (let i=0;i<4;i++) c.direct(enemy,[u],'attack',{},1);
  expect(c.events.filter(e=>e.reflected).map(e=>e.killed)).toEqual(Array(4).fill(u.stats.toughness));
  expect(u.tactics?.casts?.uses).toBe(4);
  expect(own(c,u)).toBe(skill);
});

it('赵云只累余数时复用快照，跨档后下一段立即读新敏捷、段数', () => {
  const {c,u,enemy} = fixture(ROSTER.G06,'cavalry_1',rules);
  u.stats.agility = 249;
  const skill = own(c,u);
  c.derived(u,[[enemy,99]],'横斩',1);
  expect(u.stats.skillGrowth).toEqual({points:0,remainder:99});
  expect(own(c,u)).toBe(skill);
  c.derived(u,[[enemy,1]],'横斩',1);
  expect(u.stats.skillGrowth).toEqual({points:1,remainder:0});
  expect(skill?.values.segments).toBe(2);
  expect(own(c,u)?.values).toMatchObject({segments:3,attackBonus:125});
});

it('反击只读取一次锁定的阵营、克制与军略数值，仍逐击读装备和盾', () => {
  const {b,u,enemy} = setup(ROSTER.G04,'infantry_1',rules,['借力']);
  u.pos = {row:3,col:2}; enemy.pos = {row:3,col:3};
  u.stats.baseline = u.count; enemy.stats.toughness = 0;
  const reads: Record<string,number> = {};
  for (const [key,value] of Object.entries({'combat.attacker.crit':0,'combat.vs.infantry.infantry':120,'strategy.借力':50})) {
    reads[key] = 0;
    Object.defineProperty(b.m3Rules!,key,{get(){ reads[key]++; return value; }});
  }
  const c = new Combat(b,campaignBoard(b),b.m3Rules!,new SeededRNG(22),wallet());
  expect(c.direct(u,[enemy],'counter',{},10).killed).toBe(18);
  c.line(u).mods.crit = 100;
  enemy.buffs.push({id:'s',name:'盾',kind:'buff',turnsRemaining:1,shieldHp:5});
  expect(c.direct(u,[enemy],'counter',{},10).targetResults).toMatchObject([{critLayers:1,absorbed:5,killed:22}]);
  expect(reads).toEqual({'combat.attacker.crit':1,'combat.vs.infantry.infantry':1,'strategy.借力':1});
});
