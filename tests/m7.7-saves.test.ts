import { gzipSync } from 'node:zlib';
import { afterEach, expect, it, vi } from 'vitest';
import { SeededRNG } from '../src/engine/rng';
import { trialFrom } from '../src/m1/debugSchemes';
import { dismissHero, previewDismiss } from '../src/m1/dismiss';
import { equip } from '../src/m1/economy';
import { makeGear } from '../src/m1/gear';
import { moveHero, orderedHeroIds, setSlotLock, slotLocked } from '../src/m1/heroOrder';
import { hire } from './m79-fixture';
import { defaults } from '../src/m1/rules';
import { beginCampaign, beginTrial, decode, encode, readSave, writeSave } from '../src/m1/saves';
import { finish, startCampaign } from '../src/m1/world';

const old = 'wcbyM7:7.6:0', oldTrial = 'wcbyM7:7.6:trial:0';
const current = 'wcbyM7:7.10:0', currentTrial = 'wcbyM7:7.10:trial:0';
const plan = { name:'副本', values:defaults() };
const fresh = () => startCampaign('排名存读');

// §33.1 手工哨兵，不能用当前编码器生成所谓的旧档。
const oldRaw = JSON.stringify({trial:false,ids:['旧正式'],growth:{points:3},current:{runId:'旧正式',day:9}});
const oldTrialRaw = JSON.stringify({trial:true,ids:['旧试调'],growth:{points:6},current:{runId:'旧试调',day:11,trial:'旧方案'}});

function equipped(s: ReturnType<typeof fresh>) {
  hire(s,'G31','G29');
  const item = makeGear(new SeededRNG('装备'),s.rules,2,'gear_drop_1','首破','weapon');
  item.h = 4;
  item.locked = true;
  item.sockets![0] = {key:'hit',level:3};
  s.gear.push(item);
  equip(s,'G29',item.id);
  s.day = 9;
  return s;
}

function local(rows: Map<string,string>) {
  const reads: string[] = [];
  vi.stubGlobal('indexedDB',undefined);
  vi.stubGlobal('CompressionStream',undefined); // 直接检查新槽 JSON；读档仍可解压预置 gzip。
  vi.stubGlobal('localStorage',{
    getItem(key:string) { reads.push(key); return rows.get(key) ?? null; },
    setItem(key:string,value:string) { rows.set(key,value); },
  });
  return reads;
}
afterEach(() => vi.unstubAllGlobals());

it('§33.1 不回退旧压缩正式档和普通试调档；7.10 压缩读档不落盘，双锁与排序独立续存', async () => {
  const zipped = 'wcbyM7-gzip:' + gzipSync(oldRaw).toString('base64');
  const previous = 'wcbyM7:7.9:gzip:' + gzipSync(oldRaw).toString('base64');
  const legacy = new Map([[old,zipped],[oldTrial,oldTrialRaw],['wcbyM7:7.9:0',previous],['wcbyM7:7.9:trial:0',oldTrialRaw]]);
  const rows = new Map(legacy), reads = local(rows);
  expect(await readSave(0)).toBeNull();
  expect(await readSave(0,true)).toBeNull();
  expect(reads).toEqual([current,currentTrial]);
  expect(rows).toEqual(legacy);
  const original = equipped(await beginCampaign(fresh()));
  await writeSave(0,original);
  const compressed = 'wcbyM7:7.10:gzip:' + gzipSync(rows.get(current)!).toString('base64');
  rows.set(current,compressed);
  const s = (await readSave(0))!;
  expect(s).toEqual(decode(encode(original)));
  expect(rows.get(current)).toBe(compressed);
  expect(s).toMatchObject({day:9, gear:original.gear, wallet:original.wallet});
  expect(orderedHeroIds(s)).toEqual(['G31','G29']);
  expect(slotLocked(s,'G29','weapon')).toBe(false);
  await expect(beginCampaign(fresh())).rejects.toThrow(/在途/);
  moveHero(s,'G29',1);
  setSlotLock(s,'G29','weapon',true);
  await writeSave(0,s);
  expect(rows.has(currentTrial)).toBe(false);
  reads.length = 0;
  const loaded = (await readSave(0))!;
  expect(reads).toEqual([current]);
  expect(orderedHeroIds(loaded)).toEqual(['G29','G31']);
  expect(Object.keys(loaded.heroes)).toEqual(['G31','G29']);
  expect(slotLocked(loaded,'G29','weapon')).toBe(true);
  expect(loaded.gear).toEqual(original.gear);
  expect(loaded.gear[0].locked).toBe(true);
  expect(JSON.parse(encode(loaded)).release).toBe('7.10');
  expect(decode(encode(loaded))).toEqual(loaded);
  const branch = await beginTrial(trialFrom(loaded,plan),loaded);
  await expect(beginTrial(trialFrom(loaded,plan),loaded)).rejects.toThrow(/在途/);
  reads.length = 0;
  const t = (await readSave(0,true))!;
  expect(reads).toEqual([currentTrial]);
  expect(t).toEqual(decode(encode(branch)));
  expect(t.heroOrder).toEqual(loaded.heroOrder);
  expect(slotLocked(t,'G29','weapon')).toBe(true);
  expect(t.gear).toEqual(loaded.gear);
  const continued = await beginTrial(trialFrom(t,{...plan,name:'续调'}),t);
  expect(await readSave(0,true)).toEqual(continued);
  expect(continued.runId).toBe(t.runId);
  expect(await readSave(0)).toEqual(loaded);
  for (const [key,raw] of legacy) expect(rows.get(key)).toBe(raw);
});

it('首次试调复制本局战绩，不写正式、不携带局外成长；连续结算不丢登记历史、不重复结算', async () => {
  const rows = new Map([[old,oldRaw]]);
  local(rows);
  const first = await beginCampaign(fresh());
  hire(first,'G31');
  finish(first);
  await writeSave(0,first);
  const s = equipped(await beginCampaign(fresh()));
  await writeSave(0,s);
  const formal = rows.get(current);
  expect(await readSave(0,true)).toBeNull();
  const t = await beginTrial(trialFrom(s,plan),s);
  expect(t.runId).not.toBe(s.runId);
  expect(rows.get(current)).toBe(formal);
  expect(JSON.parse(rows.get(currentTrial)!)).not.toHaveProperty('growth');
  expect(t.goals).toEqual(['recruit','equip']);
  expect(t.goals).not.toBe(s.goals);
  expect(t).not.toHaveProperty('growth');
  expect((await readSave(0,true))?.goals).toEqual(['recruit','equip']);
  expect(await readSave(0)).toEqual(s);
  finish(s);
  await writeSave(0,s);
  const settled = rows.get(current)!;
  await writeSave(0,s);
  expect(rows.get(current)).toBe(settled);
  expect(JSON.parse(settled)).not.toHaveProperty('growth');
  expect(s.receipt).toEqual({cities:0});
  expect((await readSave(0))?.goals).toEqual(['recruit','equip']);
  const next = startCampaign('下一局');
  for (const runId of [first.runId,s.runId]) await expect(beginCampaign({...next,runId})).rejects.toThrow(/登记/);
  await beginCampaign(next);
  expect((await readSave(0))?.runId).toBe(next.runId);
  expect(rows.get(old)).toBe(oldRaw);
});

it('终局战绩重复写入保留凭据；损坏的新槽不能以旧进度顶替', async () => {
  const rows = new Map([[old,oldRaw]]), reads = local(rows);
  const s = equipped(await beginCampaign(fresh()));
  finish(s);
  await writeSave(0,s);
  const settled = (await readSave(0))!;
  expect(settled.receipt).toEqual({cities:0});
  await writeSave(0,settled);
  expect(await readSave(0)).toEqual(settled);
  await expect(writeSave(0,{...settled,view:{mode:'watch',ids:['G29']}})).rejects.toThrow(/结算/);
  await expect(writeSave(0,{...settled,heroOrder:['G29','G31']})).rejects.toThrow(/结算/);
  rows.set(current,'');
  reads.length = 0;
  await expect(readSave(0)).rejects.toThrow();
  expect(reads).toEqual([current]);
  expect(rows.get(old)).toBe(oldRaw);
});

it('旧槽和旧备份不迁移；新档仅接受在册全排列和个体已穿槽真值', async () => {
  const file = JSON.parse(encode(equipped(fresh())));
  const hero = file.payload.heroes.G29;
  const rows = new Map([[old,oldRaw]]), reads = local(rows);
  expect(await readSave(0)).toBeNull();
  expect(reads).toEqual([current]);
  expect(rows.has(current)).toBe(false);
  for (const release of ['7.6','7.7','7.8','7.9']) {
    expect(() => decode(JSON.stringify({...file,release}))).toThrow(/M7\.10/);
  }
  for (const bad of [null,{},['G29'],['G29','G29'],['G29','G29#2'],['G29','constructor'],['G29',['G31']]]) {
    file.payload.heroOrder = bad;
    expect(() => decode(JSON.stringify(file))).toThrow(/排名/);
  }
  file.payload.heroOrder = ['G29','G31'];
  for (const bad of [null,[],true,{weapon:false},{weapon:1},{armor:true},{ring:true},{weapon:true,extra:true}]) {
    hero.slotLocks = bad;
    expect(() => decode(JSON.stringify(file))).toThrow(/部位锁/);
    expect(() => encode({...file.payload,rules:defaults()})).toThrow(/部位锁/);
  }
  hero.slotLocks = {weapon:true};
  const retired = decode(JSON.stringify(file));
  dismissHero(retired,previewDismiss(retired,'G29'));
  const backup = JSON.parse(encode(retired));
  backup.payload.dismissed.G29.slotLocks = {weapon:true};
  expect(() => decode(JSON.stringify(backup))).toThrow(/部位锁/);
});

it('异步读取当前档时若另一页先写了新键，不覆盖任何一份进度', async () => {
  const rows = new Map([[old,oldRaw]]);
  local(rows);
  const s = await beginCampaign(fresh());
  vi.stubGlobal('localStorage',{
    getItem(key:string) {
      if (key === current) queueMicrotask(() => rows.set(current,'其他页面写入'));
      return rows.get(key) ?? null;
    },
    setItem(key:string,value:string) { rows.set(key,value); },
  });
  await expect(writeSave(0,s)).rejects.toThrow(/其他页面/);
  expect(rows.get(current)).toBe('其他页面写入');
  expect(rows.get(old)).toBe(oldRaw);
});

it('IndexedDB 首次结算在同一读写事务内只读写新槽，重复提交只读不写', async () => {
  const rows = new Map([[old,oldRaw]]);
  const transactions: string[][] = [];
  vi.stubGlobal('indexedDB',{open() {
    const db = {
      close() {},
      transaction(_store:string, mode:string) {
        const log = [mode];
        transactions.push(log);
        let pending = 0;
        const tx = {
          oncomplete:() => {}, onabort:() => {}, abort:() => tx.onabort(),
          objectStore:() => ({
            get(key:string) {
              log.push(`读:${key}`);
              const req = {result:rows.get(key),onsuccess:() => {}};
              pending++;
              queueMicrotask(() => { req.onsuccess(); if (!--pending) tx.oncomplete(); });
              return req;
            },
            put(value:string,key:string) { log.push(`写:${key}`); rows.set(key,value); },
          }),
        };
        return tx;
      },
    };
    const req = {result:db,onsuccess:() => {}};
    queueMicrotask(() => req.onsuccess());
    return req;
  }});
  const s = await beginCampaign(fresh());
  expect(transactions.shift()).toEqual(['readwrite',`读:${current}`,`读:${currentTrial}`,`写:${current}`]);
  hire(s,'G31');
  finish(s);
  await writeSave(0,s);
  expect(transactions).toEqual([['readwrite',`读:${current}`,`写:${current}`]]);
  expect(s.receipt).toEqual({cities:0});
  expect(await readSave(0)).toEqual(s);
  expect(transactions[1]).toEqual(['readonly',`读:${current}`]);
  await writeSave(0,s);
  expect(transactions[2]).toEqual(['readwrite',`读:${current}`]);
  expect(rows.get(old)).toBe(oldRaw);
});
