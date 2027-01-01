import { SeededRNG } from '../engine/rng';
import { mark } from './goals';
import { capped, drawStrategy, growing, refreshLeft, rollOffers, strategyIds, strategyPool, suitable, unseen } from './strategy.params';
import type { Values } from './params';
import type { Campaign } from './types';
import type { CampaignCity } from './worldMap';

export { suitable };

export function strategyLevels(chosen: string[]) {
  const levels = new Map<string, number>();
  for (const id of chosen) levels.set(id, (levels.get(id) ?? 0) + 1);
  return levels;
}

/** 输入原始参数，输出同键的本级总效果；是否拥有及触发条件仍由实际作用处判断。 */
export function strategyRules(chosen: string[], v: Values): Values {
  const result = { ...v };
  for (const [id, level] of strategyLevels(chosen)) {
    if (level === 1 || !growing.has(id)) continue;
    const key = `strategy.${id}`;
    const scale = level ** (v[`${key}.exponent`] ?? 0.5);
    result[key] = v[key] * scale;
    if (capped.has(id)) result[`${key}.cap`] = v[`${key}.cap`] * scale;
  }
  return result;
}

export interface StrategyState {
  pending: number;
  chosen: string[];
  drawRng: number;
  refreshRng: number;
  options: string[];
  seen: string[];
  refreshed: boolean[];
  /** 开轮锁定实发数和刷新权；order 与 seen 中追加的卡逐一对应。 */
  round?: { offered: number; limit: number; order: number[] };
}

export function initStrategy(seed: string): StrategyState {
  return {
    pending: 0, chosen: [], options: [], seen: [], refreshed: [],
    drawRng: new SeededRNG(`strategy:draw:${seed}`).getState(),
    refreshRng: new SeededRNG(`strategy:refresh:${seed}`).getState(),
  };
}

export function clearedCount(s: Campaign) {
  return s.clearedBefore + Object.values(s.cities).filter(c => c.id !== 'home' && c.id !== 'LY' && c.firstCleared).length;
}

/** 按已越过的发放门槛计算，不用已选数量，也不因积攒待选而重置。 */
export function strategyProgress(s: Campaign) {
  const cleared = clearedCount(s);
  const first = s.rules['strategy.first'] ?? 1, step = s.rules['strategy.interval'] ?? 1;
  let grants = 0, previous = 0, required = first;
  while (previous + required <= cleared) {
    previous += required;
    grants++;
    required += step;
  }
  return { cleared, grants, current: cleared - previous, required, remaining: previous + required - cleared };
}

export function nextStrategy(s: Campaign): number {
  if (s.outcome || s.strategy.pending >= capacity(s)) return 0;
  return strategyProgress(s).remaining;
}

/** 在首破标记写入前调用；同刻各城依次结算。 */
export function grantStrategy(s: Campaign, city: CampaignCity): boolean {
  if (city.firstCleared || city.id === 'home' || city.id === 'LY' || s.outcome || s.cyclePending) return false;
  const left = capacity(s, city);
  if (!left) s.strategy.pending = 0;
  if (s.strategy.pending >= left || strategyProgress(s).remaining !== 1) return false;
  s.strategy.pending = Math.min(left, s.strategy.pending + (s.rules['strategy.grant'] ?? 1));
  return true;
}

function capacity(s: Campaign, clearing?: CampaignCity) {
  const pool = strategyPool(s, clearing);
  return pool.some(id => growing.has(id)) ? Infinity : new Set([...pool, ...s.strategy.options]).size;
}

export function exhausted(s: Campaign) {
  return capacity(s) === 0;
}

export function strategyLocked(s: Campaign) {
  return !!s.outcome || s.cyclePending || Object.keys(s.battles).length > 0;
}

export function openStrategy(s: Campaign) {
  const r = s.strategy;
  if (strategyLocked(s) || !r.pending || r.options.length) return;
  const rng = SeededRNG.fromState(r.drawRng);
  const cards = rollOffers(s,rng);
  if (!cards.length) return;
  r.options = cards;
  r.round = { offered: cards.length, limit: s.rules['strategy.refreshes'] ?? 1, order: [] };
  r.seen = [...r.options];
  r.refreshed = cards.map(() => false);
  r.drawRng = rng.getState();
}

export function canRefresh(s: Campaign, i: number): boolean {
  return !strategyLocked(s) && s.strategy.pending > 0 && Number.isInteger(i)
    && i >= 0 && i < s.strategy.options.length && refreshLeft(s,i) > 0 && !!unseen(s).length;
}

export function refreshStrategy(s: Campaign, i: number) {
  const r = s.strategy;
  if (!r.round || !canRefresh(s, i)) throw new Error('此位置当前不可刷新');
  const rng = SeededRNG.fromState(r.refreshRng);
  const card = drawStrategy(s.rules, unseen(s), rng);
  r.options[i] = card;
  r.seen.push(card);
  r.round.order.push(i);
  r.refreshed[i] = true;
  r.refreshRng = rng.getState();
}

export function pickStrategy(s: Campaign, id: string) {
  const r = s.strategy;
  if (strategyLocked(s) || !r.pending || !r.options.includes(id) || !strategyIds.includes(id)
    || (!growing.has(id) && r.chosen.includes(id))) {
    throw new Error('当前不可选此军略');
  }
  r.chosen.push(id);
  r.pending--;
  r.options = [];
  delete r.round;
  r.refreshed = [];
  r.seen = [];
  if (exhausted(s)) r.pending = 0;
  mark(s, 'strategy');
}

export function validateStrategy(s: Campaign): void {
  const r = s.strategy;
  const ids = (v: string[], history = false) => {
    if (!Array.isArray(v) || !v.every(id => strategyIds.includes(id))) return false;
    const unique = history ? v.filter(id => !growing.has(id)) : v;
    return new Set(unique).size === unique.length;
  };
  const rng = (v: number) => Number.isInteger(v) && v >= 0 && v <= 0xffffffff;
  if (!r || !ids(r.chosen,true) || !ids(r.options) || !ids(r.seen) || !rng(r.drawRng) || !rng(r.refreshRng)
    || !Number.isSafeInteger(r.pending) || r.pending < 0
    || r.pending + r.chosen.length > strategyProgress(s).grants * (s.rules['strategy.grant'] ?? 1)
    || r.seen.some(id => !growing.has(id) && r.chosen.includes(id)) || (!r.pending && r.options.length)
    || !Array.isArray(r.refreshed) || r.refreshed.length !== r.options.length
    || !r.refreshed.every(b => typeof b === 'boolean')) {
    throw new Error('军略存档无效：请核对已选、待选、刷新及随机进度');
  }
  const round = r.round;
  if (!r.options.length && !r.seen.length && round === undefined) return;
  if (!round || !r.options.length || round.offered !== r.options.length
    || !Number.isInteger(round.limit) || round.limit < 0 || round.limit >= strategyIds.length
    || !Array.isArray(round.order) || r.seen.length !== round.offered + round.order.length
    || !round.order.every(i => Number.isInteger(i) && i >= 0 && i < round.offered)
    || !r.options.every((id,i) => {
      const last = round.order.lastIndexOf(i);
      return r.refreshed[i] === (last >= 0) && refreshLeft(s,i) >= 0
        && r.seen[last < 0 ? i : round.offered + last] === id;
    })) {
    throw new Error('军略存档无效：候选缺失或刷新异常');
  }
}
