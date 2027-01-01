import { database, queueProfile } from './profileStore';
import { applySaveResult, writeSave, writeSnapshot, type SaveResult } from './saves';
import { captureSnapshot, receiveSnapshot, type History, type Reply, type Request, type Snapshot } from './saveProtocol';
import type { Campaign } from './types';

// 外层 Campaign 和 battles 每次发布都会浅复制；读档、换图则会换掉内部对象。
// 仅信任调用者明确保证不改地图、道路与已结算战报的无战斗操作。
function anchor(id:number, s:Campaign) {
  const {runId,seed,trial,cycle,marchSerial,cities,roads,reports,roster} = s;
  const history = reports.map(r => {
    const {id,city,rounds,summary} = r;
    return {r,id,city,rounds,summary};
  });
  return {id, matches(next:Campaign) {
    return next.runId === runId && next.seed === seed && next.trial === trial && next.cycle === cycle &&
      next.marchSerial === marchSerial && next.roster === roster && next.cities === cities && next.roads === roads &&
      next.reports === reports && reports.length === history.length && history.every((h,i) =>
        reports[i] === h.r && h.r.id === h.id && h.r.city === h.city && h.r.rounds === h.rounds &&
        h.r.summary === h.summary && h.summary.id === h.id && h.summary.rounds === h.rounds);
  }};
}

let client: ReturnType<typeof connect> | undefined;
let disabled = false;
function connect() {
  const worker = new Worker(new URL('./save.worker.ts',import.meta.url),{type:'module'});
  let serial = 0;
  let base: ReturnType<typeof anchor> | undefined;
  let fallback: {id:number; state:History} | undefined;
  let start!: () => void;
  const started = new Promise<void>(resolve => { start = resolve; });
  let pending: {id:number;resolve:(result:SaveResult)=>void; reject:(error:Error)=>void} | undefined;
  let timer = setTimeout(stop,15000);
  function stop() {
    clearTimeout(timer);
    disabled = true;
    client = undefined;
    worker.terminate();
    start();
    pending?.reject(new Error('后台存档中断，写入状态未知，请重试'));
    pending = undefined;
  }
  worker.onerror = event => { event.preventDefault(); stop(); };
  worker.onmessageerror = stop;
  worker.onmessage = ({data}:MessageEvent<Reply>) => {
    if ('ready' in data) {
      if (!data.ready) return stop();
      clearTimeout(timer);
      start();
      return;
    }
    if (!pending || data.id !== pending.id) return;
    clearTimeout(timer);
    if ('error' in data) pending.reject(new Error(data.error));
    else pending.resolve(data.result);
    pending = undefined;
  };
  function commit(request:Request) {
    // 同步抛出代表未转移所有权，可在原队位本地读取；返回后绝不重写。
    worker.postMessage(request,[request.port]);
    return new Promise<SaveResult>((resolve,reject) => {
      pending = {id:request.commit,resolve,reject};
      timer = setTimeout(stop,120000);
    });
  }
  return (s:Campaign, idle:boolean) => {
    const id = ++serial, runId = s.runId;
    const peaceful = !s.outcome && !s.cyclePending && !s.alert && !Object.keys(s.battles).length;
    const parent = idle && peaceful && base?.matches(s) ? base.id : undefined;
    const snapshot:Snapshot = parent ? {...s,reports:undefined,cities:undefined,roads:undefined} : s;
    let channel:MessageChannel | undefined;
    let request:Request;
    try {
      channel = new MessageChannel();
      if (!parent) base = peaceful ? anchor(id,s) : undefined;
      const count = captureSnapshot(channel.port1,snapshot);
      request = {commit:id,base:parent,port:channel.port2,count};
    } catch {
      // 尚未发出提交指令，只回退本笔，不打断上一笔正在进行的事务。
      channel?.port2.close();
      base = undefined;
      return writeSave(0,s);
    } finally { channel?.port1.close(); }
    return queueProfile(async local => {
      try {
        await started;
        let writing:Promise<SaveResult> | undefined;
        if (!disabled) {
          try { writing = commit(request); } catch { stop(); }
        }
        if (!writing) {
          const state = await receiveSnapshot(request,fallback);
          if (!parent) fallback = {id,state};
          writing = writeSnapshot(state,local);
        }
        const result = await writing;
        if (s.runId === runId) applySaveResult(s,result);
      } catch (error) {
        base = undefined;
        fallback = undefined;
        throw error;
      }
    });
  };
}

/** idle 表示确认地图、道路与已结算战报未变；一般指令、读档、切局请省略。 */
export async function saveInBackground(s: Campaign, idle = false): Promise<void> {
  if (s.alert || Object.keys(s.battles).length) throw Error('交战中不能保存进度');
  if (!disabled && typeof Worker !== 'undefined' && typeof MessageChannel !== 'undefined' && database()) {
    try { client ??= connect(); } catch { disabled = true; }
    if (client) return client(s,idle);
  }
  return writeSave(0,s);
}
