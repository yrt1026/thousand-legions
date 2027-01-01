import { database } from './profileStore';
import { writeSnapshot } from './saves';
import { receiveSnapshot, type History, type Reply, type Request } from './saveProtocol';

const send = (reply:Reply) => self.postMessage(reply);
let base: {id:number; state:History} | undefined;

// 页面档案队列一次只放行一笔；端口中已是调用当刻的快照。
self.onmessage = async ({data}:MessageEvent<Request>) => {
  const id = data.commit;
  try {
    const state = await receiveSnapshot(data,base);
    if (!database()) throw new Error('后台存档不可用');
    const result = await writeSnapshot(state);
    if (data.base === undefined) {
      const {cities,reports,roads} = state;
      base = state.outcome || state.cyclePending || Object.keys(state.battles).length
        ? undefined : {id,state:{cities,reports,roads}};
    }
    send({id,result});
  } catch (error) {
    base = undefined;
    send({id,error:error instanceof Error ? error.message : '自动存档失败'});
  }
};
send({ready:!!database()});
