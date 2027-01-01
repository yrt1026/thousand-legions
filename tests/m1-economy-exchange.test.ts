// 从 m1-economy 分离：不依赖十二选二、九档首破或旧装备表的军需回归。
import { expect, it } from 'vitest';
import { canFight, checkDefeat, exchange, quote } from '../src/m1/economy';
import { createCampaign, dispatch } from '../src/m1/world';

const start = (first = 'G02') => createCampaign('economy', first, 'G06');

it('整批直接兑换：预览不动账，双向和三角往返保留零头，流水为有符号差额', () => {
  const s = start();
  const initial = { gold: 1, troops: 7, grain: 9 };
  s.wallet = { ...initial };
  const preview = quote(s.wallet, 'gold', 'troops', 1);
  expect(preview).toEqual({ gold: 0, troops: 17, grain: 9 });
  expect(s.wallet).toEqual(initial);
  exchange(s, 'gold', 'troops', 1);
  expect(s.wallet).toEqual(preview);
  exchange(s, 'troops', 'grain', 10);
  exchange(s, 'grain', 'gold', 100);
  expect(s.wallet).toEqual(initial);
  expect(s.exchanges).toEqual([
    { gold: -1, troops: 10, grain: 0 }, { gold: 0, troops: -10, grain: 100 }, { gold: 1, troops: 0, grain: -100 },
  ]);
  exchange(s, 'gold', 'grain', 1);
  exchange(s, 'grain', 'troops', 10);
  exchange(s, 'troops', 'grain', 1);
  exchange(s, 'grain', 'troops', 100);
  exchange(s, 'troops', 'gold', 10);
  expect(s.wallet).toEqual(initial);
});

it('拒绝非整批、同项、非正数与超出空闲兵的提交；在途兵不含在库存中', () => {
  const s = start();
  dispatch(s, 'A', [{ hero: 'G02', troop: 'cavalry_1', count: 500 }]);
  s.wallet = { gold: 1, troops: 9, grain: 109 };
  const before = structuredClone(s);
  for (const amount of [0, -1, 0.5, NaN, Infinity, 10]) expect(() => exchange(s, 'troops', 'grain', amount)).toThrow();
  expect(() => exchange(s, 'troops', 'gold', 9)).toThrow();
  expect(() => exchange(s, 'grain', 'gold', 101)).toThrow();
  expect(() => exchange(s, 'grain', 'troops', 11)).toThrow();
  expect(() => exchange(s, 'gold', 'gold', 1)).toThrow();
  expect(s).toEqual(before);
  s.wallet = { gold: 0, troops: 0, grain: 0 };
  checkDefeat(s);
  expect(s.outcome).toBeNull();
  expect(s.battles.A).toMatchObject({ round: 0, startedDay: 1 });
  s.wallet.troops = 1;
  exchange(s, 'troops', 'grain', 1);
  checkDefeat(s);
  expect(s.wallet.grain).toBe(10);
  expect(s.outcome).toBeNull();
});

it('伤将可等复出：一兵及首轮粮可由合法整批兑换；曹操也需首轮粮，判定不动账', () => {
  const s = start();
  for (const g of Object.values(s.heroes)) {
    g.status = 'injured';
    g.injuryDaysRemaining = 10;
  }
  for (const [gold, troops, grain, feasible] of [
    [1, 0, 0, true], [0, 2, 0, true], [0, 1, 1, true], [0, 0, 11, true],
    [0, 1, 0, false], [0, 0, 10, false], [0, 0, 9, false],
  ] as const) {
    s.wallet = { gold, troops, grain };
    const before = structuredClone(s);
    expect(canFight(s)).toBe(feasible);
    expect(s).toEqual(before);
  }
  const wall = start('G04');
  wall.heroes.G04.status = 'injured';
  wall.wallet = { gold: 0, troops: 0, grain: 11 };
  expect(canFight(wall)).toBe(true);
  checkDefeat(wall);
  expect(wall.outcome).toBeNull();
  wall.wallet.grain = 10;
  expect(canFight(wall)).toBe(false);
  expect(wall.wallet).toEqual({gold:0,troops:0,grain:10});
  wall.wallet.grain = 9;
  expect(canFight(wall)).toBe(false);
  wall.outcome = 'victory';
  checkDefeat(wall);
  expect(wall.outcome).toBe('victory');
  const before = structuredClone(wall);
  expect(() => exchange(wall, 'grain', 'troops', 10)).toThrow();
  expect(wall).toEqual(before);
});
