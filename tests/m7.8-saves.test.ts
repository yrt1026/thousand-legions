import { afterEach, expect, it, vi } from 'vitest';
import { liveModel } from '../src/m1/m2Field';
import { getCityNeighbors } from '../src/engine/map/pathfinding';
import { exportScheme, nextScheme, parseScheme, removeScheme, savedSchemes, saveScheme, setNextScheme, trialFrom } from '../src/m1/debugSchemes';
import { equip } from '../src/m1/economy';
import { moveHero, setSlotLock } from '../src/m1/heroOrder';
import { giveGear, hire } from './m79-fixture';
import { defaults } from '../src/m1/rules';
import { beginCampaign, beginTrial, decode, encode, readSave, writeSave } from '../src/m1/saves';
import { creditGrowth } from '../src/m1/skillGrowth';
import { dispatch, retreat, startCampaign } from '../src/m1/world';

function storage(rows = new Map<string,string>()) {
  const reads: string[] = [];
  vi.stubGlobal('indexedDB',undefined);
  vi.stubGlobal('localStorage',{
    getItem(key:string) { reads.push(key); return rows.get(key) ?? null; },
    setItem(key:string,value:string) { rows.set(key,value); },
    removeItem(key:string) { rows.delete(key); },
  });
  return {rows,reads};
}
afterEach(() => vi.unstubAllGlobals());

const base = 'skill.G09.growthBase';
const plan = {name:'调试',values:{...defaults(),'skill.seize.agilityRate':37}};
const fresh = () => startCampaign('永久进度',plan);
function fixture(s = fresh()) {
  s.wallet.gold = 10000;
  hire(s,'G29','G09','G04');
  giveGear(s,'weapon');
  equip(s,'G09',s.gear[0].id);
  s.gear[0].locked = true;
  setSlotLock(s,'G09','weapon',true);
  moveHero(s,'G09',1);
  return s;
}

it('§33.1 试调缺档或损坏均不降级；续调保留排序、双锁、方案和实际生效参数', async () => {
  const current = 'wcbyM7:7.10:trial:0';
  const legacy = new Map(['7.6','7.7','7.8','7.9'].map(v => [`wcbyM7:${v}:trial:0`,JSON.stringify({trial:true,ids:[v],growth:{points:3},current:{runId:v}})]));
  const {rows,reads} = storage(new Map(legacy));
  expect(await readSave(0,true)).toBeNull();
  expect(reads).toEqual([current]);
  expect(rows.has(current)).toBe(false);
  const registered = fixture(await beginCampaign(fresh()));
  const proposed = {name:'续调',values:{...plan.values,'growth.gain':10,'skill.seize.agilityRate':43}};
  const s = await beginTrial(trialFrom(registered,proposed),registered);
  expect(s.trialPlan).toEqual(proposed);
  expect(s.rules).toMatchObject({'growth.gain':9,'skill.seize.agilityRate':43});
  expect(s.heroOrder).toEqual(['G09','G29','G04']);
  expect(s.heroes.G09.slotLocks).toEqual({weapon:true});
  expect(s.gear[0].locked).toBe(true);
  const file = JSON.parse(encode(s));
  expect(decode(JSON.stringify(file))).toEqual(s);
  await writeSave(0,s);
  expect(await readSave(0,true)).toEqual(s);
  expect(new Set(reads)).toEqual(new Set([current,'wcbyM7:7.10:0']));
  rows.set(current,'');
  reads.length = 0;
  await expect(readSave(0,true)).rejects.toThrow();
  expect(reads).toEqual([current]);
  for (const [key,raw] of legacy) expect(rows.get(key)).toBe(raw);
  delete file.payload.rules['skill.seize.agilityRate'];
  expect(() => decode(JSON.stringify(file))).toThrow(/skill.seize.agilityRate/);
});

it('§33.5 同场增援按锁定规则结清，7.10 仅在战前与战后落盘，下场启用新参数', async () => {
  const key = 'wcbyM7:7.8:trial:0', raw = '旧试调档';
  const {rows} = storage(new Map([[key,raw]]));
  const s = fixture(await beginCampaign(fresh())), city = getCityNeighbors(s.roads,'home')[0];
  const order = {hero:'G09',troop:'infantry_1',count:10} as const;
  dispatch(s,city,[order]);
  const first = s.battles[city].units.find(u => u.generalId === 'G09')!;
  creditGrowth(s.battles[city],first,306);
  first.totalKills = 306;
  retreat(s,city);
  await writeSave(0,s);
  const checkpoint = (await readSave(0,true))!;
  dispatch(s,city,[order]);
  const proposed = {name:'新战门槛',values:{...s.rules,[base]:109}};
  const trial = trialFrom(s,proposed);
  const loaded = decode(encode(trial));
  expect(loaded).toEqual(trial);
  expect(loaded.reports).toEqual(s.reports);
  expect(loaded.rules[base]).toBe(109);
  expect(loaded.battles[city].m3Rules![base]).toBe(100);
  expect(loaded.heroes.G09.skillGrowth).toEqual({points:3,remainder:0});
  dispatch(loaded,city,[{...order,hero:'G04',wall:true}]);
  expect(await readSave(0,true)).toEqual(checkpoint);
  expect(rows.get(key)).toBe(raw);
  const copy = decode(encode(loaded)), b = copy.battles[city];
  expect(b.m3Rules).toEqual(s.rules);
  const cao = b.units.find(u => u.generalId === 'G04')!;
  expect(b.m1!.units[cao.uid].wall).toBe(false);
  expect(cao.gridMove).toBeGreaterThan(0);
  expect(Object.values(b.m1!.units).every(l => l.growthPoints === 0)).toBe(true);
  const bad = JSON.parse(encode(copy));
  const locked = bad.payload.battles[city].m3Rules;
  locked['skill.G09.growthStep'] = 0;
  expect(() => decode(JSON.stringify(bad))).toThrow(/战场参数/);
  locked['skill.G09.growthStep'] = 2;
  delete locked[base];
  expect(() => decode(JSON.stringify(bad))).toThrow(/skill.G09.growthBase/);
  retreat(copy,city);
  expect(copy.reports[0].lines.map(l => l.growthPoints)).toEqual([0,0]);
  expect(copy.reports[1].lines[0]).toMatchObject({growthPoints:3,growthLoss:306});
  await writeSave(0,copy);
  expect(await readSave(0,true)).toEqual(copy);
  dispatch(copy,city,[order]);
  const next = decode(encode(copy)).battles[city];
  expect(next.m3Rules![base]).toBe(109);
  expect(next.units.find(u => u.generalId === 'G09')!.stats.skillGrowth).toEqual({points:3,remainder:0});
});

it('§33.1 新局不可携带武将或永久进度，旧备份拒绝；续调余数超新门槛也不在读档时扣档', async () => {
  const {rows} = storage();
  const start = startCampaign('存读边界');
  hire(start,'G09'); // 仅作反例：已经招募的进度不得重新登记为新局。
  for (const skillGrowth of [{points:1,remainder:0},{points:0,remainder:1}]) {
    start.heroes.G09.skillGrowth = skillGrowth;
    await expect(beginCampaign(start)).rejects.toThrow(/已有进度/);
  }
  expect(rows.size).toBe(0);
  const original = fixture();
  const progress = {points:2,remainder:99};
  original.heroes.G09.skillGrowth = progress;
  const s = trialFrom(original,{name:'低门槛',values:{...original.rules,[base]:1}});
  expect(s.rules[base]).toBe(1);
  expect(decode(encode(s)).heroes.G09.skillGrowth).toEqual(progress);
  const file = JSON.parse(encode(s));
  for (const release of ['7.8','7.9']) expect(() => decode(JSON.stringify({...file,release}))).toThrow(/M7\.10/);
  for (const bad of [null,{}, {points:1}, {points:-1,remainder:3}, {points:0,remainder:0.5}, {points:0,remainder:2**53}]) {
    file.payload.heroes.G09.skillGrowth = bad;
    expect(() => decode(JSON.stringify(file))).toThrow(/技能成长/);
  }
  s.heroes.G29.skillGrowth = progress;
  expect(() => encode(s)).toThrow(/技能成长/);
});

it('§32.4 战中成长、新兵、逐段事件与结算明细往返；拒绝坏计数、错误进度和损坏的锁定输入', () => {
  const s = fixture(), city = getCityNeighbors(s.roads,'home')[0];
  dispatch(s,city,[{hero:'G09',troop:'infantry_1',count:10}]);
  const b = s.battles[city], u = b.units.find(u => u.generalId === 'G09')!;
  creditGrowth(b,u,107);
  u.totalKills = 107;
  s.heroes.G09.skillGrowth = {...u.stats.skillGrowth!};
  expect(u.recruits).toBeGreaterThan(0);
  const event = {round:b.round,actorUid:u.uid,actorName:u.name,side:u.side,action:'attack' as const,message:'补兵',recruits:u.recruits};
  b.events.push(event);
  const restored = decode(encode(s)), locked = restored.battles[city];
  expect(locked.events.at(-1)).toEqual(event);
  expect(liveModel(locked,u.uid,0).events).toContainEqual(event);
  expect(locked).not.toHaveProperty('replayFrames');
  expect(restored.heroes.G09.skillGrowth).toEqual({points:1,remainder:7});
  const file = JSON.parse(encode(s)), battle = file.payload.battles[city];
  const unit = battle.units.find((v:{uid:string}) => v.uid === u.uid), line = battle.m1.units[u.uid];
  for (const [field,key,bad] of [[unit,'recruits',-1],[unit,'recruits',u.recruits!+1],
    [unit.stats.skillGrowth,'remainder',8],[unit.stats.growthInput,'flat',null],
    [line,'growthPoints',null],[line,'growthLoss',0.5],[line,'segments',-1],[line,'pursuits','1'],
    [battle.events.at(-1),'recruits',-1]] as const) {
    const previous = field[key];
    field[key] = bad;
    expect(() => decode(JSON.stringify(file)),key).toThrow();
    field[key] = previous;
  }
  retreat(restored,city);
  expect(decode(encode(restored)).reports[0].lines[0]).toMatchObject({growthPoints:1,growthLoss:107,recruits:u.recruits});
  restored.reports[0].lines[0].recruits = -1;
  expect(() => encode(restored)).toThrow(/战报明细/);
});

it('§33.5 方案库和下局选择不回退旧键，清除后不恢复旧项，缺失技能值不补齐', () => {
  const current = JSON.parse(exportScheme(plan));
  expect(current.release).toBe('7.10');
  const legacy = new Map<string,string>();
  for (const release of ['7.6','7.7','7.8','7.9']) {
    const file = {projectId:'wangchao-bayu-v2-m7-scheme',formatVersion:1,release,roster:current.roster,name:'旧参数',values:{'prep.budget':4}};
    legacy.set(`wcbyM7:${release}:schemes:${current.roster}`,JSON.stringify([file]));
    legacy.set(`wcbyM7:${release}:next:${current.roster}`,JSON.stringify(file));
    expect(() => parseScheme(JSON.stringify(file))).toThrow(/M7\.10/);
  }
  const {rows,reads} = storage(new Map(legacy));
  expect(savedSchemes()).toEqual([]);
  expect(nextScheme()).toBeUndefined();
  expect(rows).toEqual(legacy);
  const custom = {name:'新参数',values:{...plan.values,[base]:109}};
  saveScheme(plan);
  saveScheme(custom);
  expect(JSON.parse(exportScheme(custom)).release).toBe('7.10');
  expect(savedSchemes()).toEqual([plan,custom]);
  removeScheme(plan.name);
  removeScheme(custom.name);
  expect(savedSchemes()).toEqual([]);
  setNextScheme(custom);
  expect(nextScheme()).toEqual(custom);
  setNextScheme(undefined);
  expect(nextScheme()).toBeUndefined();
  expect(new Set(reads)).toEqual(new Set([`wcbyM7:7.10:schemes:${current.roster}`,`wcbyM7:7.10:next:${current.roster}`]));
  for (const [key,raw] of legacy) expect(rows.get(key)).toBe(raw);
  expect(parseScheme(JSON.stringify(current))).toEqual(plan);
  for (const key of [base,'skill.seize.agilityRate']) {
    const file = structuredClone(current);
    delete file.values[key];
    expect(() => parseScheme(JSON.stringify(file))).toThrow(key);
  }
});
