import { afterEach, expect, test, vi } from 'vitest';
import { beginCampaign, beginTrial, decode, encode, readSave, writeSave } from '../src/m1/saves';
import { saveInBackground } from '../src/m1/saveBridge';
import { startCampaign, finish } from '../src/m1/world';
import { trialFrom } from '../src/m1/debugSchemes';
import { recruit } from '../src/m1/economy';
import { dismissHero, previewDismiss } from '../src/m1/dismiss';
import { refreshTavern, toggleLock } from '../src/m1/tavern';
import { storageKey } from '../src/m1/profileStore';
import { nextCycle } from '../src/m1/world';
import { rewardPreview } from '../src/m1/saves';

function storage() {
  const originals = ['7.6','7.7','7.8','7.9'].flatMap(v => ['0','trial:0'].map(k => [`wcbyM7:${v}:${k}`, '旧存档'] as const));
  const rows = new Map<string,string>(originals);
  const reads: string[] = [];
  vi.stubGlobal('indexedDB',undefined);
  vi.stubGlobal('localStorage',{
    getItem(key:string) { reads.push(key); return rows.get(key) ?? null; },
    setItem(key:string,value:string) { rows.set(key,value); },
  });
  return { originals,rows,reads };
}
afterEach(() => vi.unstubAllGlobals());

test('正式与试调槽缺失时不探测同源旧键', async () => {
  const { originals,reads,rows } = storage();
  expect(await readSave(0)).toBeNull();
  expect(await readSave(0,true)).toBeNull();
  expect(reads).toEqual([storageKey('0'),storageKey('trial:0')]);
  expect([...rows]).toEqual(originals);
});

test('IndexedDB 独立建库，失败不切旧库也不回退覆盖本地槽', async () => {
  const { reads } = storage();
  const open = vi.fn(() => { throw new Error('禁止建库'); });
  vi.stubGlobal('indexedDB',{open});
  await expect(readSave(0)).rejects.toThrow('禁止建库');
  expect(open).toHaveBeenCalledExactlyOnceWith('wangchao_bayu_v2_m7_10_db',1);
  expect(reads).toEqual([]);
});

test('空局登记与首购保护；新信封不接受旧版本、成长快照或品质', async () => {
  const {rows,reads,originals} = storage();
  const initial = startCampaign('首购存档');
  await expect(beginCampaign({...initial,wallet:{...initial.wallet,gold:601}})).rejects.toThrow();
  const s = await beginCampaign(initial);
  expect(await readSave(0)).toEqual(s);
  await expect(beginCampaign(startCampaign('在途'))).rejects.toThrow(/在途/);
  toggleLock(s,0);
  for (let i=0;i<8;i++) refreshTavern(s);
  await writeSave(0,s);
  expect((await readSave(0))?.wallet.gold).toBe(200);
  const backup = JSON.parse(encode(s));
  expect(backup.release).toBe('7.10');
  expect(backup.projectId).toBe('wangchao-bayu-v2-m7.10');
  for (const change of [{release:'7.8'},{release:'7.9'},{projectId:'wangchao-bayu-v2-m7.9'},
    {projectId:'wangchao-bayu-v2-m7'},{trial:true}]) {
    expect(() => decode(JSON.stringify({...backup,...change}))).toThrow();
  }
  for (const key of ['levels','bonus','preparation','growth']) {
    expect(backup.payload).not.toHaveProperty(key);
    expect(() => encode({...s,[key]:{}})).toThrow();
  }
  for (const bad of [{gold:199},{troops:0},{grain:0}]) {
    await expect(writeSave(0,{...s,wallet:{...s.wallet,...bad}})).rejects.toThrow(/首购/);
  }
  expect(() => encode({...s,outcome:'defeat'})).toThrow();
  const copy = (await readSave(0))!;
  expect(copy.tavern).toEqual(s.tavern);
  recruit(copy,copy.tavern.slots[0].id!,0);
  await writeSave(0,copy);
  expect((await readSave(0))?.wallet.gold).toBe(0);
  const hero = copy.heroes[copy.hired[0]];
  expect(hero).not.toHaveProperty('quality');
  Object.assign(hero,{quality:'红'});
  expect(() => encode(copy)).toThrow();
  expect(new Set(reads)).toEqual(new Set([storageKey('0'),storageKey('trial:0')]));
  for (const [k,v] of originals) expect(rows.get(k)).toBe(v);
  expect(rows.get(storageKey('0'))).not.toContain('growth');
});

test('同名解雇续号只认获得史；试调不重报价，不改正式档；终局重写幂等', async () => {
  storage();
  const s = await beginCampaign(startCampaign('同名归档'));
  const plan = {name:'调价',values:{...s.rules,'tavern.price.1':100,'tavern.price.2':150}};
  const trial = await beginTrial(trialFrom(s,plan),s);
  expect(trial.runId).not.toBe(s.runId);
  for (let i=0;i<2;i++) {
    trial.tavern.slots[i].id='G09';
    recruit(trial,'G09',i);
  }
  dismissHero(trial,previewDismiss(trial,'G09'));
  await writeSave(0,trial);
  const loaded = (await readSave(0,true))!;
  expect(loaded.market).toEqual(s.market);
  expect(loaded.wallet.gold).toBe(350);
  loaded.tavern.slots[2].id='G09';
  recruit(loaded,'G09',2);
  expect(loaded.hired).toEqual(['G09','G09#2','G09#3']);
  expect(() => encode({...loaded,hired:['G09','G09#3','G09#2']})).toThrow();
  expect(() => encode({...loaded,trialPlan:{...plan,values:s.rules}})).toThrow();
  finish(loaded);
  await Promise.all([saveInBackground(loaded),saveInBackground(loaded)]);
  expect(loaded.receipt).toEqual({cities:0});
  expect((await readSave(0,true))?.goals).toEqual(['recruit']);
  expect(await readSave(0)).toEqual(s);
  await expect(writeSave(0,trial)).rejects.toThrow(/已结算/);
  await expect(writeSave(0,{...loaded,day:2})).rejects.toThrow(/已结算/);
  expect(() => encode({...loaded,receipt:{cities:0,before:0} as typeof loaded.receipt})).toThrow();
  const restart = await beginCampaign(startCampaign('重新开局',plan));
  expect(restart.hired).toEqual([]);
  expect(restart.wallet.gold).toBe(600);
  await expect(writeSave(0,loaded)).rejects.toThrow(/已登记/);
});

test('零将首购前主动结束可写回并重新开局，不接受伪造战绩', async () => {
  storage();
  const s = await beginCampaign(startCampaign('首购前结束'));
  finish(s);
  expect(s.outcome).toBe('abandon');
  await writeSave(0,s);
  expect(s.receipt).toEqual({cities:0});
  expect(await readSave(0)).toEqual(s);
  for (const outcome of ['victory','defeat'] as const) {
    expect(() => encode({...s,outcome})).toThrow(/首购前战绩/);
  }
  expect(() => encode({...s,abandoned:['LY']})).toThrow(/首购前战绩/);
  const fresh = await beginCampaign(startCampaign('首购前重开'));
  expect(fresh.runId).not.toBe(s.runId);
  expect(await readSave(0)).toEqual(fresh);
});

test('下一周目保留战绩与武将，累计 receipt 不重计当前图', async () => {
  storage();
  const s = await beginCampaign(startCampaign('续周目存档'));
  const ordinary = Object.values(s.cities).filter(c => c.id !== 'home' && c.id !== 'LY');
  for (const city of ordinary) {
    city.firstCleared = true;
    city.owner = 'player';
    city.garrisonUnits = [];
  }
  const held = s.tavern.slots[0].id!;
  recruit(s,held,0);
  s.cyclePending = true;
  s.cities.LY.firstCleared = true;
  s.cities.LY.owner = 'player';
  s.cities.LY.garrisonUnits = [];
  // 每城一次出征，洛阳计入战绩但不推进酒馆刷新。
  s.marchSerial = ordinary.length + 1;
  s.tavern.clears = ordinary.length;
  const total = rewardPreview(s).cities;
  nextCycle(s);
  expect(s.cycle).toBe(2);
  expect(s.clearedBefore).toBe(total-1);
  expect(s.cyclePending).toBe(false);
  expect(s.heroes[held]).toBeDefined();
  expect(s.hired).toEqual([held]);
  expect(s.wallet.gold).toBe(400);
  expect(rewardPreview(s)).toEqual({cities:total});
  expect(() => encode({...s,marchSerial:total-1})).toThrow(/周目与累计首破/);
  expect(() => encode({...s,tavern:{...s.tavern,clears:total}})).toThrow(/酒馆/);
  expect(() => encode(s)).not.toThrow();
  await writeSave(0,s);
  expect(await readSave(0)).toEqual(s);
});
