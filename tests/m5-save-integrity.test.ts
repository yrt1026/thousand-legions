// §33 只保存本局战绩；并发与跨槽身份校验仍须成立。
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { trialFrom } from '../src/m1/debugSchemes';
import { exchange, recruit } from '../src/m1/economy';
import { defaults } from '../src/m1/rules';
import { beginCampaign, beginTrial, decode, deleteSave, encode, readSave, writeSave } from '../src/m1/saves';
import { finish, startCampaign } from '../src/m1/world';

let storage: Map<string, string>;
let fail: boolean;
beforeEach(() => {
  storage = new Map();
  fail = false;
  vi.stubGlobal('indexedDB', undefined);
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem(key: string, value: string) {
      if (fail) throw new Error('配额耗尽');
      storage.set(key, value);
    },
    removeItem: (key: string) => storage.delete(key),
  });
});
afterEach(() => vi.unstubAllGlobals());

const fresh = () => startCampaign('存档测试');

it('禁止删除正式和试调的自动档；读取试调副本不提前落盘或共享对象', async () => {
  for (const trial of [false, true]) {
    await expect(deleteSave(0, trial)).rejects.toThrow('自动');
    expect(await readSave(0, trial)).toBeNull();
    await expect(readSave(1, trial)).rejects.toThrow('自动');
    await expect(deleteSave(1, trial)).rejects.toThrow('自动');
  }
  expect(storage.size).toBe(0);
  const s = await beginCampaign(fresh());
  const draft = trialFrom(s,{name:'仅预览', values:defaults()});
  draft.wallet.gold--;
  expect(s.wallet.gold).toBe(600);
  expect(await readSave(0,true)).toBeNull();
  expect(storage.size).toBe(1);
});

it('只接受登记过的在途局；并发确认、已招募的副本不能覆盖当前局', async () => {
  const s = fresh(), other = fresh();
  await expect(writeSave(0, s)).rejects.toThrow(/登记|当前/);
  const progressed = fresh();
  recruit(progressed,progressed.tavern.slots[0].id!,0);
  await expect(beginCampaign(progressed)).rejects.toThrow(/进度|新局/);
  expect(await readSave(0)).toBeNull();
  const starts = await Promise.allSettled([beginCampaign(s), beginCampaign(other)]);
  expect(starts.map(x => x.status)).toEqual(['fulfilled', 'rejected']);
  await expect(writeSave(0, other)).rejects.toThrow();
  await expect(writeSave(1, s)).rejects.toThrow('自动');
  const backup = encode((await readSave(0))!);
  s.day++;
  await writeSave(0, s);
  expect((await readSave(0))?.day).toBe(2);
  await writeSave(0, decode(backup));
  expect(await readSave(0)).toEqual({...s, day: 1});
});

it('战绩与进度原子提交；失败可重试，旧快照、导入和重复确认不能复活或替换结局', async () => {
  const s = await beginCampaign(fresh());
  const past = encode(s);
  const snapshot = (await readSave(0))!;
  exchange(s, 'gold', 'troops', 1);
  fail = true;
  await expect(writeSave(0, s)).rejects.toThrow('配额耗尽');
  expect(encode((await readSave(0))!)).toBe(past);
  fail = false;
  await Promise.all([writeSave(0, s), writeSave(0, s)]);
  expect((await readSave(0))?.goals).toEqual(['exchange']);
  recruit(s,s.tavern.slots[0].id!,0);
  finish(s);
  fail = true;
  await expect(writeSave(0,s)).rejects.toThrow('配额耗尽');
  expect(s.receipt).toBeUndefined();
  expect((await readSave(0))?.outcome).toBeNull();
  fail = false;
  await Promise.all([writeSave(0,s),writeSave(0,s)]);
  expect(s.receipt).toEqual({cities:0});
  expect(await readSave(0)).toEqual(s);
  expect(s.goals).toEqual(['exchange','recruit']);
  await expect(writeSave(0, decode(past))).rejects.toThrow();
  await expect(writeSave(0, snapshot)).rejects.toThrow();
  await expect(beginCampaign(decode(past))).rejects.toThrow();
  const next = await beginCampaign(fresh());
  await expect(writeSave(0, s)).rejects.toThrow();
  expect((await readSave(0))?.runId).toBe(next.runId);
});

it('试调登记只接受未经改写的暂停位置；并发复制只有一份取得独立身份', async () => {
  const s = await beginCampaign(fresh());
  const copy = () => trialFrom(s,{name:'暂停副本',values:defaults()});
  const altered = copy();
  altered.wallet.gold--;
  await expect(beginTrial(altered,s)).rejects.toThrow(/进度/);
  expect(await readSave(0,true)).toBeNull();
  const starts = await Promise.allSettled([beginTrial(copy(),s),beginTrial(copy(),s)]);
  expect(starts.map(x=>x.status)).toEqual(['fulfilled','rejected']);
  const trial = (await readSave(0,true))!;
  expect(trial.runId).not.toBe(s.runId);
  expect(trial.wallet).toEqual(s.wallet);
  expect(await readSave(0)).toEqual(s);
});

it('局中副本不能伪装成新局登记原身份；结束后旧自动档、结算前副本均失效', async () => {
  const original = await beginCampaign(fresh());
  const plan = { name:'隔离', values:defaults() };
  const draft = trialFrom(original, plan);
  await expect(beginCampaign(draft)).rejects.toThrow('身份');
  const trial = await beginTrial(draft,original);
  const stripped = structuredClone(trial);
  delete stripped.trial;
  delete stripped.trialPlan;
  await expect(writeSave(0, stripped)).rejects.toThrow();
  recruit(original,original.tavern.slots[0].id!,0);
  await writeSave(0,original);
  const old = decode(encode(original));
  finish(original);
  await writeSave(0,original);
  await expect(beginTrial(trialFrom(old, plan), old)).rejects.toThrow();
  await expect(writeSave(0,old)).rejects.toThrow();
  expect(await readSave(0,true)).toEqual(trial);
});

it('正式档不能借用试调费率，同局备份不能篡改开局锁定值或凭据', async () => {
  const formal = await beginCampaign(fresh());
  const values = {...defaults(), 'tavern.price.1':150};
  await expect(writeSave(0,{...formal,rules:values})).rejects.toThrow(/正式档/);
  const trial = await beginCampaign(startCampaign('试调',{name:'降价',values}));
  recruit(trial,trial.tavern.slots[0].id!,0);
  await writeSave(0,trial);
  const tampered = decode(encode(trial));
  tampered.rules['start.gold']++;
  await expect(writeSave(0,tampered)).rejects.toThrow('开局');
  const forged = decode(encode(trial));
  finish(forged);
  forged.receipt = {cities:0};
  await expect(writeSave(0,forged)).rejects.toThrow('凭据');
  expect(await readSave(0,true)).toEqual(trial);
  expect(await readSave(0)).toEqual(formal);
});
