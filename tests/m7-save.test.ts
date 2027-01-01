import { afterEach, expect, test, vi } from 'vitest';
import { buildCityEntrances } from '../src/engine/combat/battleGrid';
import { getNeighborCities } from '../src/engine/map/pathfinding';
import { SeededRNG } from '../src/engine/rng';
import { exportScheme, nextScheme, parseScheme, savedSchemes, saveScheme, setNextScheme, trialFrom } from '../src/m1/debugSchemes';
import { makeGear } from '../src/m1/gear';
import { mark } from '../src/m1/goals';
import { hire } from './m79-fixture';
import { defaults, PARAMETERS, timing } from '../src/m1/rules';
import { beginCampaign, beginTrial, decode, encode, readSave, rewardPreview, writeSave } from '../src/m1/saves';
import type { Campaign } from '../src/m1/types';
import { finish, startCampaign } from '../src/m1/world';
import { nextCycle } from '../src/m1/world';

function storage() {
  const rows = new Map([['wcbyM6:0', '旧正式档'], ['wcbyM6:trial:0', '旧试调档']]);
  const reads: string[] = [];
  vi.stubGlobal('indexedDB', undefined);
  vi.stubGlobal('CompressionStream',undefined); // 直接检查新槽 JSON；读档仍可解压预置 gzip。
  vi.stubGlobal('localStorage', {
    getItem(key: string) { reads.push(key); return rows.get(key) ?? null; },
    setItem(key: string, value: string) { rows.set(key, value); },
  });
  return { rows, reads };
}
afterEach(() => vi.unstubAllGlobals());
const fresh = () => startCampaign('M7-档案');

test('同源的当前档案、方案和下局配置仅读写 M7.10，拒绝旧备份与额外槽位', async () => {
  const { rows, reads } = storage();
  const old = [...rows];
  const run = await beginCampaign(fresh());
  await writeSave(0,run);
  expect((await readSave(0))?.runId).toBe(run.runId);
  expect(await readSave(0,true)).toBeNull();
  await expect(readSave(1)).rejects.toThrow(/当前/);
  await expect(writeSave(1,run)).rejects.toThrow(/当前/);
  const plan = { name:'同源', values:defaults() };
  saveScheme(plan);
  setNextScheme(plan);
  expect(savedSchemes()).toEqual([plan]);
  expect(nextScheme()).toEqual(plan);
  const scheme = exportScheme(plan);
  const exported = JSON.parse(scheme);
  // §33.1 旧槽连读取也不允许。
  const suffixes = ['0', `schemes:${exported.roster}`, `next:${exported.roster}`];
  const allowed = new Set([...suffixes,'trial:0'].map(suffix => `wcbyM7:7.10:${suffix}`));
  expect(new Set(reads)).toEqual(allowed);
  expect([...rows].filter(([k]) => !allowed.has(k))).toEqual(old);
  expect(new Set([...rows.keys()].filter(k => allowed.has(k)))).toEqual(new Set(suffixes.map(k => `wcbyM7:7.10:${k}`)));
  const file = JSON.parse(encode(run));
  expect(file).toMatchObject({ projectId:'wangchao-bayu-v2-m7.10', formatVersion:1, release:'7.10' });
  for (const release of [undefined,'7.5','7.6','7.7','7.8','7.9']) {
    expect(() => decode(JSON.stringify({...file,release}))).toThrow(/M7\.10/);
    expect(() => parseScheme(JSON.stringify({...exported,release}))).toThrow(/M7\.10/);
  }
  expect(() => decode(JSON.stringify({...file, projectId:'wangchao-bayu-v2-m6', formatVersion:6}))).toThrow(/M7/);
  expect(exported).toMatchObject({projectId:'wangchao-bayu-v2-m7-scheme',formatVersion:1,release:'7.10'});
  expect(() => parseScheme(JSON.stringify({...exported,projectId:'wangchao-bayu-v2-m6-scheme'}))).toThrow(/M7/);
});

test('同源 M7.3～7.9 正式和试调档原样保留，M7.10 两槽可独立开局、写回和重读', async () => {
  const { rows, reads } = storage();
  for (const trial of [false, true]) {
    const runId = trial ? '旧试调' : '旧正式';
    const current = { runId, trial:trial ? '旧方案' : undefined, preparation:{heroes:['G18']}, rules:{'map.offset':25} };
    for (const prefix of ['wcbyM7:', 'wcbyM7:7.5:', 'wcbyM7:7.6:', 'wcbyM7:7.7:', 'wcbyM7:7.8:', 'wcbyM7:7.9:']) {
      rows.set(prefix + (trial ? 'trial:0' : '0'), JSON.stringify({
        trial, growth: { points: 9 }, ids: [runId], current,
      }));
    }
  }
  const old = [...rows];
  for (const trial of [false, true]) {
    expect(await readSave(0,trial)).toBeNull();
  }
  const formal = await beginCampaign(fresh());
  const trial = await beginCampaign(startCampaign('新试调', {name:'新方案', values:defaults()}));
  formal.day = 2;
  trial.day = 3;
  await writeSave(0,formal);
  await writeSave(0,trial);
  expect(await readSave(0)).toMatchObject({runId:formal.runId, day:2});
  expect(await readSave(0,true)).toMatchObject({runId:trial.runId, day:3, trial:'新方案'});
  const slots = ['wcbyM7:7.10:0', 'wcbyM7:7.10:trial:0'];
  expect(new Set(reads)).toEqual(new Set(slots));
  expect(new Set(rows.keys())).toEqual(new Set([...old.map(([key]) => key), ...slots]));
  for (const key of slots) expect(JSON.parse(rows.get(key)!)).not.toHaveProperty('growth');
  for (const [key, value] of old) expect(rows.get(key)).toBe(value);
});

test('IndexedDB 只打开 M7.10，不向旧库或本地回退', async () => {
  const { reads } = storage();
  const open = vi.fn(() => { throw new Error('禁止建库'); });
  vi.stubGlobal('indexedDB',{open});
  await expect(readSave(0)).rejects.toThrow('禁止建库');
  expect(open).toHaveBeenCalledExactlyOnceWith('wangchao_bayu_v2_m7_10_db',1);
  expect(reads).toEqual([]);
});

test('拒绝坏周目、无首破的待选、残余行军和驻扎；推荐参数按出征显示', () => {
  const s = fresh();
  hire(s,'G31');
  expect(decode(encode(s))).toEqual(s);
  for (const [key, value] of Object.entries({cycle:0, cycleFraction:1.5, cycleMissing:undefined,
    clearedTooEarly:1, clearedNegative:-1, pendingMissing:undefined, pendingWithoutBoss:true,
    liveMarches:[{}], serialNull:null})) {
    const field = key.startsWith('cycle') ? 'cycle' : key.startsWith('cleared') ? 'clearedBefore' :
      key.startsWith('pending') ? 'cyclePending' : key === 'liveMarches' ? 'marches' : 'marchSerial';
    expect(() => encode({...s,[field]:value} as Campaign), key).toThrow();
  }
  s.heroes.G31.currentCityId = 'LY';
  expect(() => encode(s)).toThrow(/武将/);
  expect(timing(PARAMETERS.find(p => p.key === 'recommend.infantry.toughness')!)).toBe('下次出征');
});

// 预置已结算的存档边界，不跑战斗。只写当前地图的末轮快照与战报。
function settled(s: Campaign) {
  const ordinary = Object.values(s.cities).find(c => c.id !== 'home' && c.id !== 'LY' && c.tier === 1)!;
  for (const city of [ordinary,s.cities.LY]) {
    const isLuoyang = city.id === 'LY', day = ++s.day, id = isLuoyang ? 'boss' : 'ordinary';
    const neighbors = getNeighborCities(s.cities,s.roads,city.id);
    const board = { cols:24, rows:24, cityDefenseBonusPct:city.cityDefenseBonusPct,
      entrances:buildCityEntrances(city,neighbors,24,24,3,true) };
    city.owner = 'player';
    city.firstCleared = true;
    city.lastBattleSnapshot = { ...board, cityId:city.id, cityName:city.name, biome:city.biome,
      totalRounds:1, outcome:'attacker_win', survivingDefenders:[], totalRemainingTroops:0, recordedDay:day };
    s.reports.unshift({ id, day, city:city.id, result:'win', rounds:1, drops:[], lines:[], exchanges:[],
      reward:{gold:30,grain:0,troops:0}, summary:{ id, day, title:city.name, cityId:city.id, rounds:1,
        victory:true, attackerTeams:1, defenderTeams:1, attackerInitial:1, attackerLost:0, attackerWounded:0,
        defenderInitial:1, defenderLost:1, starvedCount:0, retreatedCount:0, highlights:[], unitStats:[] } });
  }
  s.marchSerial = 2;
  s.tavern.clears = 1;
  s.cyclePending = true;
  mark(s,'capture');
}

test('待选重读与结束不重复结算；试调续周目保持身份、原始规则、武将与独立战绩', async () => {
  storage();
  const s = await beginCampaign(fresh());
  hire(s,'G31');
  settled(s);
  const pending = decode(encode(s));
  expect(pending).toEqual(s);
  await writeSave(0,pending);
  await writeSave(0,pending);
  expect(await readSave(0)).toEqual(pending);
  expect(pending.goals).toEqual(['recruit','capture']);
  expect(pending.receipt).toBeUndefined();
  expect(() => encode({...pending,cyclePending:false})).toThrow();
  expect(() => encode({...pending,outcome:'victory'})).toThrow();
  const trial = await beginTrial(trialFrom(pending,{name:'独立周目',values:defaults()}),pending);
  expect(trial.runId).not.toBe(s.runId);
  const previous = encode(trial);
  const id = trial.runId;
  nextCycle(trial);
  const item = makeGear(new SeededRNG('跨图'),trial.rules,2,'gear_previous_1','5级城首破');
  item.city = 'previous'; // 不属于当前地图
  trial.gear.push(item);
  mark(trial,'craft');
  await writeSave(0,decode(encode(trial)));
  const current = (await readSave(0,true))!;
  expect(current).toEqual(trial);
  expect(current).toMatchObject({seed:s.seed,cycle:2,cyclePending:false,runId:id,reports:[],wallet:s.wallet});
  expect(current.rules).toEqual(s.rules);
  expect(current.heroes).toEqual(s.heroes);
  expect(current.hired).toEqual(['G31']);
  expect(current.clearedBefore).toBe(1);
  expect(rewardPreview(current).cities).toBe(2);
  await expect(writeSave(0,decode(previous))).rejects.toThrow(/周目/);
  expect((await readSave(0,true))?.cycle).toBe(2);
  const guards = Object.values(current.cities).find(c => c.tier === 1)!.guards!;
  guards.teams = 1;
  guards.byType = [1,0,0];
  expect(() => encode(current)).toThrow(/守军/);
  expect((await readSave(0,true))?.goals).toEqual(['recruit','capture','craft']);
  expect(await readSave(0)).toEqual(pending);
  finish(pending);
  await writeSave(0,pending);
  await writeSave(0,pending);
  expect((await readSave(0))?.receipt).toEqual({cities:2});
  await expect(writeSave(0,s)).rejects.toThrow(/已结算/);
  expect(await readSave(0)).toEqual(pending);
});
