import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { defaults } from '../src/m1/rules';
import { exportScheme, nextScheme, parseScheme, removeScheme, savedSchemes, saveScheme, setNextScheme, trialFrom } from '../src/m1/debugSchemes';
import { ROSTER } from '../src/m1/roster';
import type { Campaign } from '../src/m1/types';

const local = new Map<string, string>();
const reads: string[] = [];
beforeEach(() => {
  local.clear(); reads.length = 0;
  local.set('wcbyM3:schemes', 'M3'); local.set('wcbyM3:next', 'M3');
  local.set('wcbyM6:schemes', 'M6'); local.set('wcbyM6:next', 'M6');
  vi.stubGlobal('localStorage', {
    getItem(key: string) { reads.push(key); return local.get(key) ?? null; },
    setItem: (k: string, v: string) => local.set(k, v), removeItem: (k: string) => local.delete(k),
  });
});
afterEach(() => vi.unstubAllGlobals());

it('跨名册保留同名方案，本版其他名册可读回、另存、导出与续调，不得污染当前名册的下局', () => {
  const r = structuredClone(ROSTER);
  r.G08.skill.id = 'old_fire';
  r.G08.skill.values.damage = 18;
  r.G08.weights[0] = 9;
  const a = { name: '校验', values: defaults() };
  const b = { name: '校验', values: { ...defaults(r), 'hero.G08.weight.bravery': 3, 'skill.old_fire.damage': 13 } };
  saveScheme(a); setNextScheme(a);
  saveScheme(b, r);
  expect(savedSchemes()).toEqual([a]);
  expect(savedSchemes(structuredClone(r))).toEqual([b]);
  const file = exportScheme(b, r);
  expect(parseScheme(file, r)).toEqual(b);
  expect(() => parseScheme(file)).toThrow(/名册.*不兼容/);
  expect(() => setNextScheme(b)).toThrow(/skill.old_fire.damage/);
  const original = { roster: r, rules: defaults(r), hired: [], wallet: { gold: 600, troops: 2000, grain: 30000 },
    tavern: { slots: [{ id: 'G02', locked: true }], clears: 1, rng: 123 },
    battles: { A: { m3Rules: defaults(r) } } } as unknown as Campaign;
  const before = JSON.stringify(original);
  const trial = trialFrom(original, b);
  expect(trial.rules['hero.G08.weight.bravery']).toBe(9);
  expect(trial.rules['skill.old_fire.damage']).toBe(13);
  expect(trial.battles.A.m3Rules!['skill.old_fire.damage']).toBe(18);
  expect(trial.tavern).toEqual(original.tavern);
  expect(trial.tavern).not.toBe(original.tavern);
  expect(trial.roster).not.toBe(original.roster);
  expect(trialFrom(trial, { ...b, values: defaults(r) }).rules['skill.old_fire.damage']).toBe(18);
  removeScheme(b.name, r);
  expect(savedSchemes(r)).toEqual([]);
  expect(nextScheme()).toEqual(a);
  expect(savedSchemes()).toEqual([a]);
  expect(JSON.stringify(original)).toBe(before);
});

it('10 方案库、下局快照、导入导出独立于 M3；拒绝跨版本与坏参数，不部分写入', () => {
  const a = { name: '新军', values: { ...defaults(), 'start.gold': 333 } };
  expect(savedSchemes()).toEqual([]);
  expect(nextScheme()).toBeUndefined();
  saveScheme(a); setNextScheme(parseScheme(exportScheme(a)));
  expect(savedSchemes()).toEqual([a]);
  expect(nextScheme()).toEqual(a);
  const file = JSON.parse(exportScheme(a));
  expect(file.projectId).toBe('wangchao-bayu-v2-m7-scheme');
  const before = [...local];
  for (const projectId of ['wangchao-bayu-v2-m3-scheme', 'wangchao-bayu-v2-m6-scheme']) {
    expect(() => parseScheme(JSON.stringify({ ...file, projectId }))).toThrow(/M7/);
  }
  a.values['start.gold'] = -1;
  expect(() => setNextScheme(a)).toThrow(/start.gold/);
  expect(() => saveScheme({ ...a, name: '坏方案' })).toThrow(/start.gold/);
  expect([...local]).toEqual(before);
  removeScheme(a.name);
  expect(savedSchemes()).toEqual([]);
  expect(nextScheme()?.values['start.gold']).toBe(333);
  setNextScheme(undefined);
  expect(nextScheme()).toBeUndefined();
  expect(reads.every(k => k.startsWith('wcbyM7:7.10:'))).toBe(true);
  expect([...local].filter(([k]) => k.startsWith('wcbyM3:'))).toEqual([['wcbyM3:schemes','M3'],['wcbyM3:next','M3']]);
  expect([...local].filter(([k]) => k.startsWith('wcbyM6:'))).toEqual([['wcbyM6:schemes','M6'],['wcbyM6:next','M6']]);
});
