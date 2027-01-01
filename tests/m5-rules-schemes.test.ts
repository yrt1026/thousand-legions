import { afterEach, expect, it, vi } from 'vitest';
import { defaults } from '../src/m1/rules';
import { ROSTER } from '../src/m1/roster';
import { recruit } from '../src/m1/economy';
import { startCampaign } from '../src/m1/world';
import { decode, encode } from '../src/m1/saves';
import {
  compareTable, currentCatalog, exportScheme, nextScheme, parseScheme, removeScheme, restoreGroup,
  savedSchemes, saveScheme, setNextScheme, trialFrom,
} from '../src/m1/debugSchemes';

function storage() {
  const store = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => store.set(key, value),
    removeItem: (key: string) => store.delete(key),
  });
  return store;
}
afterEach(() => vi.unstubAllGlobals());

it.each(['wcbyM7:', 'wcbyM7:7.5:', 'wcbyM7:7.8:', 'wcbyM7:7.9:'])('§33.6 同一名册下的旧地图方案 %s 不进入新方案库或下局选择', prefix => {
  const store = storage(), a = {name:'新地图',values:defaults()};
  const old = JSON.parse(exportScheme(a));
  if (prefix === 'wcbyM7:') delete old.values['map.gates'];
  else old.values['map.gates'] = 3;
  const bank = `${prefix}schemes:${old.roster}`, next = `${prefix}next:${old.roster}`;
  store.set(bank,JSON.stringify([old]));
  store.set(next,JSON.stringify(old));
  expect(savedSchemes()).toEqual([]);
  expect(nextScheme()).toBeUndefined();
  saveScheme(a);
  setNextScheme(a);
  expect(savedSchemes()).toEqual([a]);
  expect(nextScheme()).toEqual(a);
  expect(new Set(store.keys())).toEqual(new Set([bank, next,
    `wcbyM7:7.10:schemes:${old.roster}`, `wcbyM7:7.10:next:${old.roster}`]));
  expect(store.get(bank)).toBe(JSON.stringify([old]));
  expect(store.get(next)).toBe(JSON.stringify(old));
});

it('§33.6 方案库、预存与下局配置隔离；旧格式或错误导入不会破坏方案', () => {
  const store = storage();
  const a = { name: '抽选', values: defaults() };
  const weight = 'tavern.weight.G31';
  a.values[weight] = 23.5;
  const json = exportScheme(a);
  const file = JSON.parse(json);
  expect(file).toMatchObject({ projectId: 'wangchao-bayu-v2-m7-scheme', release: '7.10' });
  for (const release of ['7.6', '7.8', '7.9']) {
    expect(() => parseScheme(JSON.stringify({ ...file, release }))).toThrow(/版本/);
  }
  for (const key of ['meta.goal', 'talent.3.2.红', 'prep.budget']) {
    const legacy = { ...file, values: { ...a.values, [key]: 1 } };
    expect(() => parseScheme(JSON.stringify(legacy))).toThrow(`未知参数：${key}`);
  }
  for (const old of ['m5-scheme','m6-scheme']) expect(() => parseScheme(json.replace('m7-scheme', old))).toThrow(/M7/);
  saveScheme(parseScheme(json));
  expect(nextScheme()).toBeUndefined();
  expect(savedSchemes()[0].values[weight]).toBe(23.5);
  setNextScheme(a);
  expect([...store.keys()].every(k => k.startsWith('wcbyM7:7.10:'))).toBe(true);
  removeScheme(a.name);
  expect(savedSchemes()).toEqual([]);
  delete a.values[weight];
  expect(() => setNextScheme(a)).toThrow(weight);
  expect(nextScheme()?.values[weight]).toBe(23.5);
  const old = structuredClone(ROSTER);
  old.G31.weights[0]++;
  expect(currentCatalog(old)).toBe(false);
});

it('§33.1 对比酒馆人数价与模板权重，分类恢复保留其他分类数值', () => {
  const v = defaults();
  const edited: typeof v = { ...v, 'start.gold': 302, 'tavern.weight.G31': 5, 'tavern.price.1': 210 };
  const keys = compareTable(ROSTER, v, edited).filter(p => v[p.key] !== edited[p.key]).map(p => p.key);
  expect(keys.sort()).toEqual(['start.gold', 'tavern.price.1', 'tavern.weight.G31']);
  const reset = restoreGroup(ROSTER, edited, '军需与招募');
  expect(reset).toEqual({ ...v, 'start.gold': 302 });
  expect(edited['tavern.weight.G31']).toBe(5);
});

it('§33.6 复制暂停局：保持初始物资和格数，试调价与权重供后续交易和抽选', () => {
  const store = storage();
  const s = startCampaign('M5-rules');
  const before = JSON.stringify(s);
  const values = defaults();
  Object.assign(values, { 'start.gold': 900, 'tavern.slots': 3, 'tavern.weight.G31': 777, 'tavern.price.1': 250 });
  const trial = trialFrom(s, { name: '局中', values });
  expect(trial.trialPlan?.values).toEqual(values);
  expect(trial.rules['start.gold']).toBe(600);
  expect(trial.rules['tavern.slots']).toBe(5);
  expect(trial.rules['tavern.price.1']).toBe(250);
  expect(trial.rules['tavern.weight.G31']).toBe(777);
  for (const key of ['wallet', 'tavern', 'heroes', 'gear'] as const) {
    expect(trial[key]).toEqual(s[key]);
    expect(trial[key]).not.toBe(s[key]);
  }
  for (const key of ['levels', 'bonus', 'preparation']) expect(trial).not.toHaveProperty(key);
  values['start.gold'] = 950;
  expect(trial.trialPlan?.values['start.gold']).toBe(900);
  expect(store.size).toBe(0);
  expect(JSON.stringify(s) === before).toBe(true);
  const resumed = decode(encode(trial));
  expect(resumed.rules).toEqual(trial.rules);
  expect(resumed.trialPlan).toEqual(trial.trialPlan);
  expect(resumed.tavern).toEqual(s.tavern);
  recruit(resumed, resumed.tavern.slots[0].id!, 0);
  expect(resumed.wallet.gold).toBe(350);
  expect(s.wallet.gold).toBe(600);
});

it('§33.2 同种子只改试调首购价，双方均空将开局且不影响正式招募', () => {
  storage();
  setNextScheme({ name: '首购试调', values: { ...defaults(), 'tavern.price.1': 300 } });
  const trial = startCampaign('M5-budget', nextScheme());
  const formal = startCampaign('M5-budget');
  expect(trial.trial).toBe('首购试调');
  expect(formal.trial).toBeUndefined();
  expect(trial.tavern).toEqual(formal.tavern);
  for (const s of [trial, formal]) {
    expect(s.heroes).toEqual({});
    expect(s.wallet.gold).toBe(600);
    const id = s.tavern.slots[0].id!;
    recruit(s, id, 0);
    expect(Object.keys(s.heroes)).toEqual([id]);
  }
  expect(trial.wallet.gold).toBe(300);
  expect(formal.wallet.gold).toBe(400);
});
