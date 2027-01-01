import { expect, it } from 'vitest';
import { advance, dispatch, retreat, roundDays } from '../src/m1/world';
import { staffed } from './m79-fixture';
import { defaults } from '../src/m1/rules';

function redPair(extra:Record<string,number> = {}) {
  const values = {...defaults(), 'start.gold':600, ...extra};
  return staffed('审阅',['G09','G04'],{name:'收编与衰减',values});
}

it.each([8, 9])('旧战同场单撤再入：刘备累计普攻实杀，至第 %i 轮全撤只入账一次收编', round => {
  // 以远距步兵锁定首轮普攻，消除兵种克制，保留每次五杀的跨队号边界。
  const s = redPair({'guard.1.teams.max':1,'guard.1.bravery':16,'guard.1.toughness':20,'troop.infantry.gridRange':30,
    'combat.vs.infantry.cavalry':100,'combat.vs.infantry.archer':100});
  const initial = s.wallet.troops;
  const liu = { hero: 'G09', troop: 'infantry_1', count: 11 } as const;
  // §32.4 在独立旧名册中还原收编；局内规则升级后，撤出再入也只能读本场快照。
  s.roster = { ...s.roster, G09: { ...s.roster.G09, skill: {
    id:'convert', name:'收编', effect:'convert', troop:'infantry', values:{proc:100,step:10,troops:1},
  } } };
  const current = s.rules;
  s.rules = Object.fromEntries(Object.entries(current).filter(([key]) => key !== 'growth.base' && !/^skill\.G\d\d\./.test(key)));
  dispatch(s, 'A', [liu, { hero: 'G04', troop: 'infantry_1', count: 500, wall: true }]);
  s.rules = current;
  const step = roundDays(s.rules);
  advance(s, step);
  const b = s.battles.A;
  const first = b.units.find(u => u.generalId === liu.hero)!;
  expect(b.m1!.units[first.uid]).toMatchObject({ directKills: 5, converted: 0 });
  retreat(s, 'A', first.uid);
  // §26.3 第七轮结束时下令，保留第八轮再入场的收编边界。
  advance(s, 6 * step);
  expect(b.round).toBe(7);
  dispatch(s, 'A', [liu]);
  expect(b.units.at(-1)).toMatchObject({ generalId: liu.hero, waitingToEnter: false });
  const before = s.wallet.troops;
  // 事件只保留当前轮，逐轮核对同一名武将的新队号和实收时点。
  const second = b.units.at(-1)!;
  expect(second.uid).not.toBe(first.uid);
  for (let i = 8; i <= round; i++) {
    advance(s, step);
    expect(s.battles.A).toBe(b);
    expect(b.events.filter(e => e.converted).map(e => [e.actorUid, e.actorName, e.round, e.converted]))
      .toEqual(i === 8 ? [[second.uid, '刘备 #1', 8, 1]] : []);
    expect(s.wallet.troops).toBe(before);
  }
  retreat(s, 'A');

  const report = s.reports[0];
  const lines = report.lines.filter(l => l.hero === liu.hero);
  expect(lines.map(l => l.growthPoints)).toEqual([undefined, undefined]);
  expect(lines.map(l => l.kills)).toEqual([5, round === 8 ? 5 : 10]);
  expect(lines.map(l => l.converted)).toEqual([0, 1]);
  const lost = report.lines.reduce((sum, l) => sum + l.lost, 0);
  expect(s.wallet.troops).toBe(initial - lost + report.supply! + 1);
});

it.each([
  [510, 630, 28],
  [510, 631, 29],
  // E=199999，N=7E²−1，衰减精确为 20000 + 1/(10N)，有余数仍进位。
  [279_997_000_007, 279_997_200_006, 20_001],
])('仅移动时按精确比例衰减：C=%i，N=%i，扣 %i 兵', (capacity, count, loss) => {
  const s = redPair();
  dispatch(s, 'A', [{ hero: 'G04', troop: 'infantry_1', count: 500 }]);
  expect(s.battles.A.round).toBe(0);
  const b = s.battles.A;
  const u = b.units.find(unit => unit.side === 'attacker')!;
  b.units.find(unit => unit.side === 'defender')!.gridMove = 0;
  u.stats.capacity = capacity;
  u.count = count;
  s.wallet.grain = count;
  advance(s, roundDays(s.rules));

  const events = b.events.filter(e => e.actorUid === u.uid && e.action !== 'enter');
  expect(events.map(e => e.action)).toEqual(['move']);
  expect(events[0].decay).toBe(loss);
  expect(b.m1!.units[u.uid].decay).toBe(loss);
  expect(u.count).toBe(count - loss);
});
