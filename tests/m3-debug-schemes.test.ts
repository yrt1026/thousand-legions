import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { defaults, PARAMETERS } from '../src/m1/rules';
import { giveGear, staffed } from './m79-fixture';
import type { Campaign } from '../src/m1/types';

const lib = import.meta.glob<typeof import('../src/m1/debugSchemes')>('../src/m1/debugSchemes.ts', { eager: true })['../src/m1/debugSchemes.ts'];
const local = new Map<string, string>();
beforeEach(() => {
  local.clear();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => local.get(key) ?? null,
    setItem: (key: string, value: string) => local.set(key, value),
    removeItem: (key: string) => local.delete(key),
  });
});
afterEach(() => vi.unstubAllGlobals());

it('命名方案另存、复制和导出不影响下局；应用后也独立于原方案，恢复默认不删方案', () => {
  expect(lib?.nextScheme).toBeTypeOf('function');
  const a = { name: '北伐', values: defaults() };
  lib.saveScheme(a);
  const copy = lib.parseScheme(lib.exportScheme(a));
  copy.name = '副本';
  lib.saveScheme(copy);
  expect(lib.savedSchemes()).toEqual([a, copy]);
  expect(lib.nextScheme()).toBeUndefined();
  lib.setNextScheme(copy);
  expect([...local.keys()].every(k => k.startsWith('wcbyM7:'))).toBe(true);
  copy.values.bogus = 1;
  expect(lib.nextScheme()).toEqual({ name: '副本', values: defaults() });
  lib.removeScheme('副本');
  expect(lib.nextScheme()?.name).toBe('副本');
  lib.setNextScheme(undefined);
  expect(lib.nextScheme()).toBeUndefined();
  expect(lib.savedSchemes()).toEqual([a]);
  expect([...local.keys()].every(k => k.startsWith('wcbyM7:'))).toBe(true);
});

it('拒绝覆盖、默认名、空名、未知版、额外字段和非法值，不写原方案或下局', () => {
  expect(lib?.saveScheme).toBeTypeOf('function');
  const a = { name: '实测', values: defaults() };
  lib.saveScheme(a);
  lib.setNextScheme(a);
  const before = [...local];
  const file = JSON.parse(lib.exportScheme(a));
  expect(file).toMatchObject({ projectId: 'wangchao-bayu-v2-m7-scheme', formatVersion: 1, release: '7.10' });
  for (const name of ['默认方案', '   ', '实测']) expect(() => lib.saveScheme({ ...a, name })).toThrow();
  for (const bad of [null, [], {}, a, { ...file, formatVersion: '1' }, { ...file, projectId: 'wangchao-bayu-v2-m2' },
    { ...file, projectId: 'wangchao-bayu-v2-m3-scheme' }, { ...file, projectId: 'wangchao-bayu-v2-m6-scheme' },
    { ...file, release: '7.8' }, { ...file, release: '7.9' }, { ...file, values: { ...a.values, 'supply.price': 250 } },
    { ...file, wallet: {} }, { ...file, values: { ...a.values, bogus: 1 } }, { ...file, name: 5 }]) {
    expect(() => lib.parseScheme(JSON.stringify(bad))).toThrow();
  }
  expect(() => lib.parseScheme('{')).toThrow(/JSON/);
  expect(() => lib.setNextScheme({ ...a, values: { ...a.values, bogus: 1 } })).toThrow(/bogus/);
  expect([...local]).toEqual(before);
});

it('预置：从暂停进度试调严格深拷贝，不重抽、不回写，续调保持试调隔离', () => {
  expect(lib?.trialFrom).toBeTypeOf('function');
  const s = { ...staffed('试调',['G02','G06']), day: 7.125, strategy: { pending: 3, seen: ['披坚'] },
    battles: { A: { m3Rules: defaults() } } } as unknown as Campaign;
  giveGear(s, 'weapon');
  const a = { name: '北伐', values: defaults() };
  const copy = lib.trialFrom(s, a);
  expect(copy).toEqual({ ...s, trial: '北伐', trialPlan: a });
  for (const key of ['strategy', 'battles', 'gear', 'rules', 'roster', 'tavern', 'hired'] as const) expect(copy[key]).not.toBe(s[key]);
  expect(copy.tavern.slots[0]).not.toBe(s.tavern.slots[0]);
  expect(Object.isFrozen(copy.roster.G02.skill.values)).toBe(true);
  expect(copy.rules).not.toBe(a.values);
  const again = lib.trialFrom(copy, { ...a, name: '续调' });
  expect(again).toEqual({ ...s, trial: '续调', trialPlan: { ...a, name: '续调' } });
  for (const [source, cloned] of [[s, copy], [copy, again]]) {
    const original = source.gear[0], weapon = cloned.gear[0];
    expect(weapon).not.toBe(original);
    expect(weapon.base).not.toBe(original.base);
    expect(weapon.normal[0]).not.toBe(original.normal[0]);
    expect(weapon.sockets).not.toBe(original.sockets);
  }
  expect(() => lib.trialFrom(s, { ...a, values: { ...a.values, bogus: 0 } })).toThrow();
  expect(() => lib.trialFrom({ ...s, outcome: 'defeat' }, a)).toThrow();
  expect(s.trial).toBeUndefined();
  expect(PARAMETERS.every(p => copy.rules[p.key] === p.value)).toBe(true);
});
