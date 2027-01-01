import { afterEach, expect, it, vi } from 'vitest';
import { hire } from './m79-fixture';
import { mark } from '../src/m1/goals';
import { beginCampaign, encode, readSave } from '../src/m1/saves';
import { captureSnapshot, receiveSnapshot } from '../src/m1/saveProtocol';
import { dispatch, retreat, startCampaign } from '../src/m1/world';
import { getCityNeighbors } from '../src/engine/map/pathfinding';

const fresh = () => startCampaign('Worker 存档');
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

it('端口缺少结束消息时超时失败，不能让启动回退永远占用档案队列', async () => {
  vi.useFakeTimers();
  const {port1,port2} = new MessageChannel();
  port1.close();
  const result = receiveSnapshot({commit:1,port:port2,count:1});
  expect(vi.getTimerCount()).toBeGreaterThan(0);
  const failed = expect(result).rejects.toThrow(/快照/);
  await vi.runAllTimersAsync();
  await failed;
});

it('分片保持原始字段、属性顺序及非法值；不完整历史不得当作空战报落盘', async () => {
  const s = fresh(), city = getCityNeighbors(s.roads,'home')[0];
  hire(s,'G31');
  dispatch(s,city,[{hero:'G31',troop:'infantry_1',count:10}]);
  retreat(s,city);
  const [r] = s.reports;
  s.reports = Array.from({length:97},(_,i) => {
    const id = `${r.id}-${i}`;
    return {...r,id,killGold:undefined,summary:{...r.summary,id}};
  });
  s.marchSerial = s.reports.length;
  function copy(missing = false) {
    const {port1,port2} = new MessageChannel();
    const count = captureSnapshot(port1,s);
    port1.close();
    return receiveSnapshot({commit:1,port:port2,count:missing ? count+1 : count});
  }
  const reference = encode(s), saved = copy(), bad = s.reports.at(-1)!;
  bad.reward = NaN as unknown as typeof bad.reward; // JSON 会把 NaN 偷换成合法的 null
  const received = await saved;
  expect(Object.keys(received.reports[0])).toEqual(Object.keys(s.reports[0]));
  expect(Object.hasOwn(received.reports[0],'killGold')).toBe(true);
  expect(encode(received)).toBe(reference);
  const invalid = await copy();
  expect(invalid.reports.at(-1)!.reward).toBeNaN();
  expect(() => encode(invalid)).toThrow(/战报/);
  await expect(copy(true)).rejects.toThrow(/快照/);
});

it('无 IndexedDB 时不启用 Worker；调用时取快照，后发的读取不越过存档，终局只写一次', async () => {
  const rows = new Map([['wcbyM7:7.8:0','旧正式档'],['wcbyM7:7.9:0','上版正式档']]);
  const writes = vi.fn((k:string,v:string) => rows.set(k,v));
  const worker = vi.fn();
  vi.stubGlobal('indexedDB', undefined);
  vi.stubGlobal('CompressionStream',undefined); // 直接检查新槽 JSON；读档仍可解压预置 gzip。
  vi.stubGlobal('Worker', worker);
  vi.stubGlobal('localStorage', {
    getItem: (k:string) => rows.get(k) ?? null,
    setItem: writes,
  });
  const s = await beginCampaign(fresh());
  hire(s,'G31');
  const {saveInBackground} = await import('../src/m1/saveBridge');
  mark(s,'shop');
  s.day = 5;
  const first = saveInBackground(s,true), copy = readSave(0);
  s.day = 9;
  mark(s,'craft');
  await first;
  expect(await copy).toMatchObject({day:5, goals:['recruit','shop']});
  expect(s.goals).toEqual(['recruit','shop','craft']);
  s.outcome = 'abandon';
  writes.mockClear();
  await Promise.all([saveInBackground(s),saveInBackground(s)]);
  expect(writes).toHaveBeenCalledExactlyOnceWith('wcbyM7:7.10:0',expect.any(String));
  expect(s.receipt).toEqual({cities:0});
  expect(await readSave(0)).toEqual(s);
  expect(rows.get('wcbyM7:7.8:0')).toBe('旧正式档');
  expect(rows.get('wcbyM7:7.9:0')).toBe('上版正式档');
  expect(JSON.parse(rows.get('wcbyM7:7.10:0')!)).not.toHaveProperty('growth');
  expect(worker).not.toHaveBeenCalled();
});
