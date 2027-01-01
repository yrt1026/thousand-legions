import type { CityBattleSession } from '../types/combat';
import { beginLiveRound } from '../engine/combat/battleSession';
import { fightRound } from './combat';
import { onceOnly, packGuards, type RoundReply, type RoundRequest } from './roundKernel';
import type { Alert, Wallet } from './types';

type Apply = () => Alert | null;
type Battle = CityBattleSession;
let worker: Worker | undefined;
let seq = 0;
let cancel: (() => void) | undefined;
const committed = new Map<string, { battle: Battle; round: number }>();

function applyRound(b: Battle, w: Wallet, result: RoundReply) {
  beginLiveRound(b);
  Object.assign(b, result.battle);
  w.grain = result.grain;
  const state = b.m1!;
  for (const key of result.flags.removed) delete (state as Record<string, unknown>)[key];
  Object.assign(state, result.flags.values);
  for (const { index, fields, removed, growth } of result.units) {
    const unit = b.units[index];
    if (removed) for (const key of removed) delete unit[key];
    Object.assign(unit, fields);
    if (growth) Object.assign(unit.stats, growth);
  }
  for (const { uid, values, effects } of result.lines) {
    const line = state.units[uid];
    for (const key of Object.keys(line)) {
      if (key !== 'mods' && key !== 'effects' && !Object.hasOwn(values, key)) {
        delete (line as unknown as Record<string, unknown>)[key];
      }
    }
    Object.assign(line, values);
    for (const text of effects) line.effects.push(text);
  }
  // 累计施放数已随 flags 提交，不能再走 appendEvents 重记一次。
  b.events = b.recentEvents = result.events;
  if (result.trials) state.idleTrials = result.trials;
  return state.pending;
}

function discard() {
  worker?.terminate();
  worker = undefined;
  committed.clear();
}

export function resetRoundWorker(): void {
  seq++;
  cancel?.();
  discard();
}

function mirror(b: Battle): Battle {
  const {liveStart, ...field} = b;
  const {idleTrials, ...state} = b.m1!;
  const units = Object.fromEntries(Object.entries(state.units).map(([uid, line]) => [uid,
    { ...line, effects: line.effects.filter(onceOnly) }]));
  return { ...field, events: [], recentEvents: [], m1: { ...state, units } };
}

export function requestRound(b: CityBattleSession, w: Wallet): Promise<() => Alert | null> {
  if (cancel) resetRoundWorker();
  const id = b.id, ticket = ++seq;
  const once = (apply: Apply): Apply => () => {
    if (ticket !== seq) return null;
    seq++;
    return apply();
  };
  const fallback = once(() => fightRound(b, w));
  const cached = committed.get(id);
  // 发出即撤回复用资格；只有调用方实际提交的结果才能作为下一轮起点。
  committed.delete(id);
  if (typeof Worker === 'undefined' || !b.m3Rules || !b.m1 || b.status !== 'ongoing' || b.roundPhase !== 'idle' || b.m1.pending) {
    return Promise.resolve(fallback);
  }
  const request: RoundRequest = { id, seq: ticket, round: b.round, wallet: w };
  return new Promise(resolve => {
    function finish(apply: Apply) {
      clearTimeout(timeout);
      cancel = undefined;
      if (worker) worker.onmessage = worker.onerror = worker.onmessageerror = null;
      resolve(apply);
    }
    function fail() {
      if (cancel !== fail) return;
      finish(fallback);
      discard();
    }
    cancel = fail;
    const timeout = setTimeout(fail, 10_000);
    try {
      const channel = worker ??= new Worker(new URL('./round.worker.ts', import.meta.url), { type: 'module' });
      if (cached?.battle !== b || cached.round !== b.round) {
        request.battle = mirror(b);
        if (!b.round) request.guards = packGuards(request.battle);
      }
      channel.onerror = channel.onmessageerror = fail;
      channel.onmessage = ({ data }: MessageEvent<RoundReply>) => {
        if (cancel !== fail || data?.seq !== ticket) return;
        finish(once(() => {
          const alert = applyRound(b, w, data);
          if (!alert && b.status === 'ongoing') committed.set(id, { battle: b, round: b.round });
          return alert;
        }));
      };
      channel.postMessage(request, request.guards ? [request.guards.data.buffer] : []);
    } catch { fail(); }
  });
}
