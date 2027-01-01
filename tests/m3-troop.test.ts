import { expect, it } from 'vitest';
import { troop, troopIds } from '../src/m1/troops';
import { PARAMETERS, defaults } from '../src/m1/rules';

it('§15 两军只有步骑弓三类，一兵一生命，每百兵粮耗统一，拒绝旧键', () => {
  expect(troopIds).toEqual(['infantry_1', 'cavalry_1', 'archer_1']);
  expect(troopIds.map(id => {
    const t = troop(id);
    return [t.name, t.atk, t.def, t.hp, t.gridMove, t.gridRange, t.battleGrainPerTroop];
  })).toEqual([
    ['步兵', 24, 40, 1, 2, 1, 0.3], ['骑兵', 34, 28, 1, 4, 1, 0.3],
    ['弓兵', 42, 18, 1, 2, 3, 0.3],
  ]);
  expect(() => troop('infantry_2')).toThrow(/兵种/);
});

it('§26.3 移除行军参数，逐项修改三兵类战斗值，不改基表', () => {
  const params = PARAMETERS.filter(p => p.key.startsWith('troop.'));
  expect(params).toHaveLength(15);
  expect(PARAMETERS.some(p => p.key.startsWith('march.') || p.key.endsWith('.marchSpeed') || p.key === 'strategy.疾行')).toBe(false);
  expect(PARAMETERS.some(p => p.key === 'strategy.神行')).toBe(true);
  expect(params.some(p => p.key.endsWith('.hp'))).toBe(false);
  for (const id of troopIds) {
    const base = troop(id);
    for (const p of params.filter(p => p.key.startsWith(`troop.${base.category}.`))) {
      const key = p.key.split('.')[2];
      expect(p.when).toBe('新战斗');
      const value = p.value + 1;
      const changed = key === 'grain' ? { battleGrainPerTroop: value / 100 } : { [key]: value };
      expect(troop(id, { ...defaults(), [p.key]: value })).toEqual({ ...base, ...changed });
      expect(troop(id)).toEqual(base);
    }
  }
});
