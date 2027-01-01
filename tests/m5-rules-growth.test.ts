import { expect, it } from 'vitest';
import { exportScheme, trialFrom } from '../src/m1/debugSchemes';
import { metaParams, resizeTrack } from '../src/m1/meta';
import { defaults, parametersFor, validateRules } from '../src/m1/rules';
import { five } from '../src/m1/roster';
import { startCampaign } from '../src/m1/world';

it('§33 旧六条成长线、筹备和求贤表即使完整或追加末级，也不能进入现行方案与新局', () => {
  // 旧工具只用来构造反例，不能因传入旧表而动态恢复参数。
  const legacy = Object.fromEntries(metaParams().map(p => [p.key,p.value]));
  const extended = resizeTrack(legacy, 'budget', 1);
  expect(extended).toMatchObject({ 'meta.budget.3.cost': 4, 'meta.budget.3.value': 1 });
  const current = defaults();
  const values = { ...current, ...extended };
  expect(parametersFor(undefined, values).map(p => p.key)).toEqual(Object.keys(current));
  const errors = validateRules(values);
  for (const key of Object.keys(extended)) expect(errors).toContain(`未知参数：${key}`);
  const scheme = { name:'旧成长', values };
  expect(() => exportScheme(scheme)).toThrow(/未知参数：meta\.budget\.3\.value/);
  expect(() => startCampaign('旧表',scheme)).toThrow(/未知参数：meta\.goal/);
  const formal = startCampaign('旧表');
  const snapshot = structuredClone(formal);
  expect(() => trialFrom(formal,scheme)).toThrow(/未知参数：talent\.0\.1\.蓝/);
  expect(formal).toEqual(snapshot);
});

it('§33 五维总量仅按本局基础与逐级增量计算；改值只在新局生效，允许零成长', () => {
  const formal = startCampaign('五维');
  const scheme = { name:'零成长', values:{...defaults(),'growth.base':400,'growth.gain':0} };
  expect(validateRules(scheme.values)).toEqual([]);
  const copy = trialFrom(formal, scheme);
  const fresh = startCampaign('五维',scheme);
  const total = (s:typeof formal, level:number) => Object.values(five(s.roster.G04,level,s.rules)).reduce((a,b)=>a+b,0);
  expect([total(formal,1),total(formal,3)]).toEqual([330,348]);
  expect([total(copy,1),total(copy,3)]).toEqual([330,348]);
  expect([total(fresh,1),total(fresh,3)]).toEqual([400,400]);
  expect(fresh).not.toHaveProperty('levels');
  expect(fresh).not.toHaveProperty('bonus');
  const invalid = { ...scheme.values, 'growth.base':0, 'growth.gain':1.5 };
  const errors = validateRules(invalid).join();
  expect(errors).toContain('growth.base）越界');
  expect(errors).toContain('growth.gain）须为整数');
});
