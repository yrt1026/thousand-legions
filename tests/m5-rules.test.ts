import { expect, it } from 'vitest';
import { defaults, parametersFor, validateRules, weightOdds, assertCatalog } from '../src/m1/rules';
import { ROSTER } from '../src/m1/roster';
import { startCampaign } from '../src/m1/world';

it('§33 当前参数表覆盖开局、技能与每名酒馆候选，不再给出筹备、局外成长或分品求贤参数', () => {
  assertCatalog();
  const v = defaults();
  expect(v).toMatchObject({ 'start.gold':600, 'start.troops':2000, 'start.grain':30000,
    'tavern.slots':5, 'tavern.price.1':200, 'tavern.price.2':400, 'tavern.fee':50 });
  const table = parametersFor();
  expect(table.filter(p => /^(meta|prep|talent|tavern\.odds)\./.test(p.key))).toEqual([]);
  for (const id of ['G22', 'G23', 'G25']) {
    const d = ROSTER[id];
    expect(table.filter(p => p.key.startsWith(`hero.${id}.weight.`))).toHaveLength(5);
    for (const key of Object.keys(d.skill.values)) expect(v[`skill.${d.skill.id}.${key}`]).toBe(d.skill.values[key]);
  }
  expect(Object.keys(v)).toEqual(table.map(p => p.key));
  const odds = weightOdds(table, v);
  const candidates = Object.keys(ROSTER).map(id => `tavern.weight.${id}`);
  expect(Object.keys(v).filter(k => k.startsWith('tavern.weight.'))).toEqual(candidates);
  for (const key of candidates) {
    expect(v[key]).toBe(1);
    expect(odds.get(key)).toBeCloseTo(100 / candidates.length);
  }
});

it('§33 单格抽取允许小数和单一正权；缺项、负数、全零及未知模板不通过校验', () => {
  const v = defaults();
  for (const id of Object.keys(ROSTER)) v[`tavern.weight.${id}`] = 0;
  const table = parametersFor();
  expect(validateRules(v).join()).toMatch(/酒馆.*权重至少一项须为正/);
  expect(weightOdds(table,v).has('tavern.weight.G08')).toBe(false);
  v['tavern.weight.G08'] = 0.125;
  expect(validateRules(v)).toEqual([]);
  const s = startCampaign('单格权重',{name:'仅周瑜',values:v});
  expect(s.tavern.slots.map(slot => slot.id)).toEqual(Array(5).fill('G08'));
  v['tavern.weight.G02'] = 0.375;
  expect(validateRules(v)).toEqual([]);
  const odds = weightOdds(table,v);
  expect(odds.get('tavern.weight.G08')).toBe(25);
  expect(odds.get('tavern.weight.G02')).toBe(75);
  expect(odds.get('tavern.weight.G01')).toBe(0);
  delete v['tavern.weight.G02'];
  v['tavern.weight.G08'] = -1;
  v['tavern.weight.G18'] = 1;
  const errors = validateRules(v).join();
  expect(errors).toContain('tavern.weight.G02）缺项');
  expect(errors).toContain('tavern.weight.G08）越界');
  expect(errors).toContain('未知参数：tavern.weight.G18');
});

it('§33 开局须付得起首购且留有首战兵粮；刷新可免费，招募价格须为正整数且不降档', () => {
  const v = { ...defaults(), 'start.gold':250, 'start.troops':1, 'start.grain':1,
    'tavern.price.1':250, 'tavern.fee':0 };
  expect(validateRules(v)).toEqual([]);
  for (const change of [{'start.gold':249},{'start.troops':0},{'start.grain':0},{'tavern.price.1':251}]) {
    expect(validateRules({...v,...change}).join()).toMatch(/首购前须保留/);
  }
  expect(validateRules({...v,'tavern.price.2':249}).join()).toMatch(/不得低于前一档/);
  const bad = { ...v, 'tavern.price.1':0, 'tavern.price.2':400.5, 'start.gold':1_000_001,
    'tavern.fee':NaN, 'prep.budget':2, 'meta.city':-1 };
  const errors = validateRules(bad).join();
  for (const text of ['tavern.price.1）越界','tavern.price.2）须为整数','start.gold）越界',
    'tavern.fee）须为有限数字','未知参数：prep.budget','未知参数：meta.city']) expect(errors).toContain(text);
});
