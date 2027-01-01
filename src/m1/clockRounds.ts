import type { Campaign, Wallet } from './types';
import { dueRounds, type ConsumeRound } from './world';

type Field = Campaign['battles'][string];
type PreparedRound = { field: Field; apply: () => Campaign['alert'] };

export interface Background {
  requestRound: (field: Field, wallet: Wallet) => Promise<PreparedRound['apply']>;
  resetRoundWorker: () => void;
}

// 只预取新轮的计算状态；若在续接暂停中的行动，仍需同轮已有动作。
function fork(field: Field): Field {
  if (!field.m3Rules || field.roundPhase !== 'idle' || !field.m1) return structuredClone(field);
  const {liveStart, ...rest} = field;
  const {idleTrials, ...m1} = field.m1;
  return structuredClone({...rest, m1, events:[], recentEvents:[]});
}

async function prepareMany(background: Background, s: Campaign, fields: Iterable<Field>, valid: () => boolean) {
  const results: PreparedRound[] = [];
  const staged = new Map<Field, Field>();
  let funds = s.wallet;
  for (const field of fields) {
    const copy = fork(staged.get(field) ?? field), wallet: Wallet = {...funds};
    const apply = await background.requestRound(copy, wallet);
    if (!valid()) return;
    const alert = apply();
    results.push({field, apply() {
      Object.assign(field, copy, {roundAccumulatorDays:field.roundAccumulatorDays});
      Object.assign(s.wallet, wallet);
      return alert;
    }});
    // 获胜/战败后的同刻其余城需读取结算后的实际余额，交回原同步流程。
    if (alert || copy.status !== 'ongoing') break;
    staged.set(field, copy);
    funds = wallet;
  }
  return results;
}

export function clockRounds(background: Background, current: () => Campaign | undefined,
  commit: (days: number, consume?: ConsumeRound) => void) {
  // 队首保留至发布完成。换队列即换代，旧回包不得清空新一代镜像或队列。
  let queue: {days:number; at:number}[] = [];

  async function drain(batch: typeof queue) {
    while (batch === queue && batch.length) {
      const s = current();
      if (!s) return reset();
      const {days} = batch[0], due = dueRounds(s, days), field = due.next().value;
      if (field) {
        let prepared: PreparedRound[] | undefined;
        try {
          if (due.next().done) {
            prepared = [{field, apply:await background.requestRound(field, s.wallet)}];
          } else {
            prepared = await prepareMany(background, s, dueRounds(s, days), () => batch === queue && current() === s);
          }
        } catch {
          if (batch !== queue) return;
          // 任务失败时主局尚未改变，按同一个原始 tick 同步重算。
          background.resetRoundWorker();
        }
        if (batch !== queue) return;
        if (current() !== s) return reset();
        // 预判与实际顺序一旦不同，后续钱包也已不可信；整段余量退回同步。
        let index = 0, discarded = false;
        commit(days, b => {
          if (discarded || prepared?.[index]?.field !== b) {
            discarded = true;
            return;
          }
          return prepared[index++].apply();
        });
        if (batch === queue && prepared && index < prepared.length) background.resetRoundWorker();
      } else commit(days);
      batch.shift();
    }
  }

  function reset() {
    queue = [];
    background.resetRoundWorker();
  }

  return {
    reset,
    tick(days: number) {
      if (!current()) {
        if (queue.length) reset();
        return;
      }
      if (!Number.isFinite(days) || days <= 0) return;
      // 沿用主时钟的 100ms 挂起界线，只暂停接收新步，不裁掉已排队的模拟时间。
      const at = performance.now();
      if (queue.length && at - queue[0].at > 100) return;
      if (queue.push({days, at}) === 1) void drain(queue);
    },
  };
}