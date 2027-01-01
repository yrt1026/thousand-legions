import { expect, test } from 'vitest';
import { strategyIds, strategyPool } from '../src/m1/strategy.params';
import { openStrategy, pickStrategy, strategyProgress, validateStrategy } from '../src/m1/strategy';
import { toggleLock, validateTavern } from '../src/m1/tavern';
import { staffed } from './m79-fixture';

const fixture = (seed:string) => staffed(seed,['G29','G31']);

test('不再生成疾行或暴露其参数，神行仍可选取', () => {
  const s = fixture('军略池');
  expect(strategyIds).not.toContain('疾行');
  expect(Object.keys(s.rules).filter(k => /疾行|marchSpeed/.test(k))).toEqual([]);
  s.rules['strategy.slots'] = strategyIds.length;
  s.strategy.pending = 1;
  openStrategy(s);
  expect(s.strategy.options).not.toContain('疾行');
  expect(s.strategy.options).toContain('神行');
  pickStrategy(s, '神行');
  expect(strategyPool(s)).not.toContain('神行');
});

test('跨世界累计首破校验军略与酒馆，周目待选时不可操作', () => {
  const s = fixture('累计');
  s.cycle = 2;
  s.tavern.clears = s.clearedBefore = 4;
  s.strategy.pending = 2;
  expect(strategyProgress(s)).toEqual({ cleared:4, grants:2, current:1, required:3, remaining:2 });
  validateStrategy(s);
  validateTavern(s);
  openStrategy(s);
  s.cyclePending = true;
  expect(() => pickStrategy(s, s.strategy.options[0])).toThrow();
  const slot = s.tavern.slots.findIndex(x => x.id !== null);
  expect(slot).toBeGreaterThanOrEqual(0);
  expect(() => toggleLock(s, slot)).toThrow(/周目/);
  s.clearedBefore = 1;
  expect(() => validateStrategy(s)).toThrow();
  expect(() => validateTavern(s)).toThrow();
});
