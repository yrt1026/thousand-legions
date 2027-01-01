import type { Param } from './params';

export const bases = {
  infantry: { name: '步兵', atk: 24, def: 40, gridMove: 2, gridRange: 1, grain: 30 },
  cavalry: { name: '骑兵', atk: 34, def: 28, gridMove: 4, gridRange: 1, grain: 30 },
  archer: { name: '弓兵', atk: 42, def: 18, gridMove: 2, gridRange: 3, grain: 30 },
};

export const params: Param[] = Object.entries(bases).flatMap(([kind, base]) => {
  function field(key: Exclude<keyof typeof base, 'name'>, label: string, unit: string, min: number, max: number): Param {
    return { key: `troop.${kind}.${key}`, label: `${base.name}·${label}`, group: '兵种与战斗',
      unit, value: base[key], min, max, integer: true, when: '新战斗' };
  }
  return [field('atk', '攻击', '点', 1, 1000), field('def', '防御', '点', 0, 1000),
    field('gridMove', '战场移动', '格', 1, 30),
    field('gridRange', '普攻射程', '格', 1, 30),
    field('grain', '每轮每百兵耗粮', '粮', 1, 1000)];
});
