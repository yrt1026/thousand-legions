import { expect, it } from 'vitest';
import { defaults, validateRules } from '../src/m1/rules';
import { trialFrom } from '../src/m1/debugSchemes';
import { decode, encode } from '../src/m1/saves';
import { params } from '../src/m1/world.params';
import { advance, continueSupply, dispatch, retreat, roundDays } from '../src/m1/world';
import { staffed } from './m79-fixture';

const key = 'combat.roundDays';
const ticks = 108_000_000;
// 吕布的无双可全场索敌、首轮清场，不能拿来测第二轮时钟。
const rider = { hero: 'G04', troop: 'cavalry_1', count: 300 } as const;
const foot = { hero: 'G31', troop: 'infantry_1', count: 200 } as const;

// §14–15：隔开双方两轮，时钟与粮耗对照不混入提前接敌的伤亡或首破奖励。
function clockRules(days: number) {
  const rules = defaults();
  rules[key] = days;
  rules['combat.entryGap'] = 6;
  for (const kind of ['infantry','archer','cavalry']) {
    rules[`troop.${kind}.gridMove`] = 1;
    rules[`troop.${kind}.gridRange`] = 1;
  }
  return rules;
}

it('08 §5 每轮时长默认四分之一日，拒绝非正值和越界值，允许小数', () => {
  expect(params.find(p => p.key === key)).toMatchObject({ group: '兵种与战斗', when: '新战斗',
    unit: '日', min: .05, max: 3, value: .25, integer: false });
  expect(roundDays()).toBe(.25);
  for (const n of [0, -.1, .049, 3.01]) expect(validateRules({ ...defaults(), [key]: n }).join()).toContain(key);
  for (const n of [.05, .123456789, 3]) expect(validateRules({ ...defaults(), [key]: n })).toEqual([]);
});

it.each([.05, .123456789, 3])('新战每轮 %f 日落到整数刻，差一刻不开轮，跨日推进不漂移', n => {
  const s = staffed('战斗时钟', ['G04'], { name: '时钟对照', values: clockRules(n) });
  dispatch(s, 'A', [rider]);
  expect(s.day).toBe(1);
  expect(s.battles.A).toMatchObject({ round: 0, roundAccumulatorDays: 0 });
  const interval = Math.round(n * ticks) / ticks;
  const b = s.battles.A;
  advance(s, interval - 1 / ticks);
  expect(b.round).toBe(0);
  advance(s, 1 / ticks);
  expect(b).toMatchObject({ round: 1, roundAccumulatorDays: 0 });
  expect(roundDays(b.m3Rules)).toBe(interval);
  advance(s, interval);
  expect(b).toMatchObject({ round: 2, roundAccumulatorDays: 0 });
});

it('§20/26 同城首轮后即刻增援沿用开战间隔，下轮入场；重开同城才取新间隔', () => {
  const base = staffed('战斗时钟', ['G04', 'G31'], { name: '时钟对照', values: clockRules(.25) });
  dispatch(base, 'A', [rider]);
  advance(base, .1);
  const s = trialFrom(base, { name: '快轮', values: { ...base.rules, [key]: .05 } });
  const b = s.battles.A;
  advance(s, .149);
  expect(b.round).toBe(0);
  advance(s, .001);
  expect(b.round).toBe(1);
  dispatch(s, 'A', [foot]);
  expect(s.battles.A).toBe(b);
  expect(s.day).toBe(1.25);
  expect(b.units.find(u => u.generalId === 'G31')).toMatchObject({ waitingToEnter: false, enteredOnRound: 2 });
  expect(s.wallet.grain).toBe(30000 - 90);
  advance(s, .25);
  expect(b.round).toBe(2);
  expect(b.units.filter(u => u.side === 'attacker').map(u => [u.generalId, u.enteredOnRound]))
    .toEqual([['G04', 1], ['G31', 2]]);
  expect(s.wallet.grain).toBe(30000 - 90 - 90 - 60);
  retreat(s, 'A');
  dispatch(s, 'A', [foot]);
  advance(s, .05);
  expect(s.battles.A.round).toBe(1);
  expect(roundDays(s.battles.A.m3Rules)).toBe(.05);
  expect(base.battles.A.roundAccumulatorDays).toBe(.1);
});

it('不同间隔混合：快战先扣第一轮，次轮与慢战同刻争粮；暂停、补给和继续不改日历', () => {
  const base = staffed('混合时钟', ['G31', 'G29'], { name: '慢轮', values: clockRules(.6) });
  advance(base, .1);
  dispatch(base, 'A', [{ ...rider, hero: 'G31' }]);
  advance(base, .2);
  let s = trialFrom(base, { name: '快轮', values: { ...base.rules, [key]: .2 } });
  dispatch(s, 'B', [{ ...foot, hero: 'G29' }]);
  expect(s.battles.B.startedDay).toBe(1.3);
  s.wallet.grain = 60;
  advance(s, .2);
  expect(s.battles.A).toMatchObject({ round: 0, roundAccumulatorDays: .4 });
  expect(s.battles.B).toMatchObject({ round: 1, roundAccumulatorDays: 0 });
  expect(s.wallet.grain).toBe(0);
  advance(s, 1);
  expect(s.day).toBe(1.7);
  expect(s.alert).toMatchObject({ city: 'A', need: 90 });
  expect(s.battles.A.roundAccumulatorDays).toBe(.6);
  expect(s.battles.B.roundAccumulatorDays).toBe(.2);
  const paused = structuredClone(s);
  advance(s, 5);
  expect(s).toEqual(paused);
  s = decode(encode(s));
  expect(s).toEqual(paused);
  s.wallet.grain = 90;
  continueSupply(s);
  expect(s.alert).toMatchObject({ city: 'B', need: 60 });
  expect(s.wallet.grain).toBe(0);
  continueSupply(s);
  expect(s.day).toBe(1.7);
  expect(s.alert).toBeNull();
  expect(s.battles.A).toMatchObject({ round: 1, roundAccumulatorDays: 0 });
  expect(s.battles.B).toMatchObject({ round: 2, roundAccumulatorDays: 0 });
});
