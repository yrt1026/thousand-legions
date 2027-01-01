import { expect, it } from 'vitest';
import { defaults, parametersFor, validateRules } from '../src/m1/rules';
import { ROSTER, skillAt } from '../src/m1/roster';

it('§33.3 统一五维、技能档位参数完整唯一，非法范围与档序被拒',()=>{
  const v=defaults(), params=parametersFor(ROSTER), keys=params.map(p=>p.key);
  expect(v).toMatchObject({'growth.base':330,'growth.gain':9,'growth.exp':100,'growth.power':1});
  expect(new Set(keys).size).toBe(keys.length);
  expect(keys.filter(k=>/^growth\.[蓝紫橙红]\./.test(k))).toEqual([]);
  expect(keys.some(k=>k.startsWith('skill.fire.'))).toBe(false);
  expect(validateRules(v)).toEqual([]);
  const bad={...v,'growth.base':0,'skill.inferno.stage2.level':1,'skill.inferno.stage2.side.first':1,
    'skill.inferno.stage2.side.factor':1,'skill.inferno.stage2.side.step':3,'skill.G18.damage':100};
  const errors=validateRules(bad,ROSTER).join('\n');
  expect(errors).toContain('growth.base');
  expect(errors).toMatch(/周瑜.*严格递增/);
  expect(errors).toContain('skill.inferno.stage2.side.factor');
  expect(errors).toContain('skill.G18.damage');
});

it('开发候选技能参数入表一次并按候选五维生效，不串正式技能或模板',()=>{
  const r=structuredClone(ROSTER), d=r.G05;
  d.skill.id='qa_retaliation';
  d.skill.stages=[{level:25,values:{damage:210,side:3,shred:20,turns:2},
    scaling:{damage:{stat:'leadership',perPoint:0.125}}}];
  const params=parametersFor(r), key='skill.qa_retaliation.stage2.damage.perPoint';
  const p=params.filter(x=>x.key===key);
  expect(p).toHaveLength(1);
  expect(p[0]).toMatchObject({value:0.125,when:'新战斗',integer:false});
  const v=defaults(r), stats={bravery:0,intellect:25,toughness:100,agility:0,leadership:40};
  expect(skillAt(d,25,v,stats).values.damage).toBe(215);
  expect(skillAt(d,25,{...v,[key]:0.25},stats).values.damage).toBe(220);
  expect(skillAt(d,24,v,stats).stage).toBe(1);
  expect(skillAt(ROSTER.G05,25,defaults(ROSTER),stats).values.damage).toBe(180);
});