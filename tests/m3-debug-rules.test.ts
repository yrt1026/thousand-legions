import { expect, it } from 'vitest';
import type { Param } from '../src/m1/params';

const rules = import.meta.glob<typeof import('../src/m1/rules')>('../src/m1/rules.ts', { eager: true })['../src/m1/rules.ts'];

it('08§5 汇总纯参数表，不共享默认值，拒绝未知字段', () => {
  expect(rules?.defaults).toBeTypeOf('function');
  const values = rules.defaults();
  expect(values).not.toBe(rules.defaults());
  expect(Object.keys(values)).toEqual(rules.PARAMETERS.map(p => p.key));
  expect(rules.validateRules(values)).toEqual([]);
  expect(rules.validateRules({ ...values, bogus: 0 }).join()).toContain('bogus');
  expect(values).not.toHaveProperty(['supply.price']);
  expect(rules.validateRules({ ...values, 'supply.price': 250 }).join()).toContain('supply.price');
});

it('逐项列出缺项、非数字、小数、越界；分布合计和同名上下界联查', () => {
  const p: Param = { group: '军略', unit: '%', key: 'a', label: '甲', min: 0, max: 100, value: 50, when: '新战斗' };
  const table = [{ ...p, sum: '概率' }, { ...p, key: 'b', label: '乙', sum: '概率' },
    { ...p, key: 'c', label: '下限', pair: '范围' }, { ...p, key: 'd', label: '上限', pair: '范围' }];
  expect(rules?.checkValues).toBeTypeOf('function');
  const check = (data: unknown) => rules.checkValues(table, data).join();
  expect(check({ a: 50, b: 50, c: 0, d: 0 })).toBe('');
  expect(check({ a: 42, b: 50, c: 1, d: 0 })).toMatch(/合计.*100.*下限.*上限/);
  const errors = check({ a: '50', b: 1.5, d: 101 });
  for (const item of ['甲', '乙', '下限', '上限', '缺', '整数']) expect(errors).toContain(item);
  for (const bad of [[], null, NaN, { a: Infinity }]) expect(check(bad)).not.toBe('');
});

it('一次列出跨组违规，缺项不能掩盖独立的地图组合错误', () => {
  const v = rules.defaults();
  expect(v['map.gates']).toBe(10);
  expect(rules.validateRules({ ...v, 'map.gates': v['map.inner.3'] + 1 })).toEqual([]);
  delete v['tavern.price.2'];
  // §30.5 两座三级城各引五关，仍须留一条路通往二级城。
  v['map.inner.3'] = 2;
  v['map.roads.max'] = 5;
  v['troop.archer.grain'] = 0;
  v['gear.1.continue'] = 101;
  v['strategy.interval'] = 1.5;
  const errors = rules.validateRules(v).join();
  for (const key of ['tavern.price.2','troop.archer.grain','gear.1.continue','strategy.interval','三级城','关隘']) expect(errors).toContain(key);
});
