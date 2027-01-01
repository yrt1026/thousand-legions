// 同源共存，不打开旧数据库，也不探测旧版 localStorage 主键。
export const saveRelease = '7.10';
export const releases = [saveRelease] as const;
export type Release = (typeof releases)[number];
export const storageKey = (suffix: string) => `wcbyM7:${saveRelease}:${suffix}`;
const dbName = `wangchao_bayu_v2_m${saveRelease.replace('.', '_')}_db`;
const store = 'saves';
const memory = new Map<string, string>();

function open(factory: IDBFactory): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = factory.open(dbName, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(store);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

// 同源 localStorage 的正式和试调槽共用小额配额。只压缩大档，保留全部战报；
// 不支持原生 gzip 的环境仍可写普通 JSON。不拆键，也不删除旧进度来腾空间。
const compressed = storageKey('gzip:');
async function pack(json: string): Promise<string> {
  if (json.length < 512 * 1024 || typeof CompressionStream === 'undefined' ||
    typeof DecompressionStream === 'undefined') return json;
  const stream = new Blob([json]).stream().pipeThrough(new CompressionStream('gzip'));
  const bytes = new Uint8Array(await new Response(stream).arrayBuffer());
  let binary = '';
  for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return compressed + btoa(binary);
}

async function unpack(value: string): Promise<string> {
  if (!value.startsWith(compressed)) return value;
  const bytes = Uint8Array.from(atob(value.slice(compressed.length)), c => c.charCodeAt(0));
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
  return new Response(stream).text();
}

type Slot = { suffix: string };
export type SaveRow = string | null;
// 身份、战绩和当前局同一笔提交。每次至多写一个槽，不提供删档操作。
type Change<T> = (...rows: SaveRow[]) => { result: T; write?: string };

async function indexed<T>(factory: IDBFactory, keys: Slot[], target: string | null, change: Change<T>): Promise<T> {
  const db = await open(factory);
  try {
    return await new Promise<T>((resolve, reject) => {
      // 确认出征依赖事务完成信号；支持 durability 的浏览器等持久化完成再回执。
      const tx = target ? db.transaction(store, 'readwrite', {durability:'strict'}) : db.transaction(store, 'readonly');
      const records = tx.objectStore(store);
      const rows: SaveRow[] = [];
      let result: T;
      function read() {
        const req = records.get(storageKey(keys[rows.length].suffix));
        req.onsuccess = () => {
          try {
            rows.push(req.result === undefined ? null : req.result);
            if (rows.length < keys.length) return read();
            const next = change(...rows);
            result = next.result;
            if (target && next.write !== undefined) records.put(next.write, target);
          } catch (error) {
            tx.abort();
            reject(error);
          }
        };
      }
      read();
      tx.oncomplete = () => resolve(result);
      tx.onabort = () => reject(tx.error ?? new Error('存档事务中断，请检查存储空间后重试'));
    });
  } finally {
    db.close();
  }
}

async function fallback<T>(keys: Slot[], target: string | null, change: Change<T>): Promise<T> {
  const names = keys.map(slot => storageKey(slot.suffix));
  const browser = typeof window !== 'undefined';
  const storage = browser || Object.getOwnPropertyDescriptor(globalThis, 'localStorage')?.value
    ? globalThis.localStorage : undefined;
  if (!storage) {
    if (browser) throw new Error('浏览器未允许本地存储');
    const { result, write } = change(...names.map(key => memory.get(key) ?? null));
    if (target && write !== undefined) memory.set(target, write);
    return result;
  }
  async function update() {
    const snapshot = names.map(key => storage!.getItem(key) ?? null);
    const { result, write } = change(...await Promise.all(snapshot.map(row => row === null ? null : unpack(row))));
    if (target && write !== undefined) {
      const next = await pack(write);
      // 无 Web Locks 的环境也不能在异步压缩期间静默覆盖已更新的档案。
      for (const [i, value] of snapshot.entries()) {
        if ((storage!.getItem(names[i]) ?? null) !== value) throw new Error('其他页面已更新档案，请重新读取');
      }
      storage!.setItem(target, next);
      if (storage!.getItem(target) !== next) throw new Error('未能确认本地存档，请检查存储权限和剩余空间');
    }
    return result;
  }
  const locks = browser && globalThis.navigator?.locks;
  return locks ? locks.request(dbName, update) : update();
}

export function database() {
  try { return globalThis.indexedDB; } catch { return undefined; }
}

async function transactNow<T>(keys: Slot[], target: Slot | null, change: Change<T>): Promise<T> {
  const factory = database();
  const writeKey = target ? storageKey(target.suffix) : null;
  return factory ? indexed(factory, keys, writeKey, change) : fallback(keys, writeKey, change);
}

// 同页按发起次序执行，失败不阻塞重试。Worker 从发起到确认占用同一队位。
// 尚未发送提交指令时才可在原队位回退，不能嵌套排队。
let pending = Promise.resolve();
export function queueProfile<T>(run: (local: typeof transactNow) => Promise<T>): Promise<T> {
  const task = pending.then(() => run(transactNow));
  pending = task.then(() => {}, () => {});
  return task;
}

export function transact<T>(keys: Slot[], target: Slot | null, change: Change<T>): Promise<T> {
  return queueProfile(local => local(keys, target, change));
}
