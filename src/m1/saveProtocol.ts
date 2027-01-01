import type { Campaign } from './types';
import type { SaveResult } from './saves';

// 时钟不会修改已结算战报、地图或路网。其余字段（包括可选字段的删除）全部替换。
export type History = Pick<Campaign,'cities' | 'roads' | 'reports'>;
export type Snapshot = Campaign | (Omit<Campaign,keyof History> & { [K in keyof History]?: undefined });
export type Request = {commit:number; port:MessagePort; base?:number; count:number};
export type Reply = {ready:boolean} | {id:number; result:SaveResult} | {id:number; error:string};

export function restoreSnapshot(snapshot:Snapshot, history?:History):Campaign {
  if (snapshot.reports) return snapshot;
  if (!history) throw new Error('后台存档缺少对应的完整快照，请重试');
  const {cities,roads,reports} = history;
  return {...snapshot,cities,roads,reports};
}

// 限制单次结构化克隆的对象表大小。所有分片均在调用栈内发送，原生保留
// undefined、非有限值和属性顺序；不提前 JSON 化，也不改动原战报。
const batch = 16;
export function captureSnapshot(port:MessagePort, snapshot:Snapshot):number {
  const {reports} = snapshot;
  if (!Array.isArray(reports) || reports.length <= batch) {
    port.postMessage(snapshot);
    return 0;
  }
  for (let i=0;i<reports.length;i+=batch) port.postMessage(reports.slice(i,i+batch));
  port.postMessage({...snapshot,reports:[]});
  return reports.length;
}

// 同一端口按序到达，末条战局收齐后才可验档。启动失败时由本页接收。
export function receiveSnapshot({port,base,count}:Request, history?:{id:number; state:History}):Promise<Campaign> {
  return new Promise((resolve,reject) => {
    const reports:Campaign['reports'] = [];
    const timer = setTimeout(fail,30000);
    function fail() {
      clearTimeout(timer);
      port.close();
      reject(new Error('后台存档快照无效，请重试'));
    }
    port.onmessageerror = fail;
    port.onmessage = ({data}:MessageEvent<Snapshot | Campaign['reports']>) => {
      if (Array.isArray(data)) {
        if (data.length > batch || reports.length + data.length > count) return fail();
        reports.push(...data);
        return;
      }
      clearTimeout(timer);
      port.close();
      try {
        if (count) {
          if (base !== undefined || !Array.isArray(data.reports) || data.reports.length || reports.length !== count) return fail();
          data.reports = reports;
        }
        resolve(restoreSnapshot(data,history?.id === base ? history?.state : undefined));
      } catch (error) { reject(error); }
    };
  });
}
