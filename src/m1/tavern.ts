import { SeededRNG } from '../engine/rng';
import { templateId } from './heroIdentity';
import { hirePrice, spendIssue } from './opening';
import { fixedRoll, oddsText } from './worldRoads';
import { clearedCount } from './strategy';
import type { Values } from './params';
import type { Grade, HeroDef, Roster } from './roster';
import type { Campaign } from './types';

export type TavernState = {
  slots: { id: string | null; locked: boolean }[];
  clears: number;
  rng: number;
};
export const grades: Grade[] = ['蓝','紫','橙','红'];
const weight = (v: Values, d: HeroDef) => v[`tavern.weight.${d.id}`];

export function tavernPool(r: Roster, _owned?: string[]) {
  return Object.values(r).filter(d => d.tavern !== false);
}

/** 同一次刷新共用一张表。锁位、已招和其他格的结果都不消耗模板。 */
function roll(t: TavernState, r: Roster, v: Values): TavernState {
  const rng = SeededRNG.fromState(t.rng);
  const pool = tavernPool(r);
  const pick = fixedRoll(pool.map(d => weight(v,d)));
  const slots = t.slots.map(slot => slot.locked ? { ...slot } : { id:pool[pick(rng)].id, locked:false });
  return { slots, clears:t.clears, rng:rng.getState() };
}

export function initTavern(seed: string, r: Roster, _owned: string[], v: Values, _legacy = 0): TavernState {
  const slots = Array.from({ length: v['tavern.slots'] }, () => ({ id: null, locked: false }));
  return roll({ slots, clears: 0, rng: new SeededRNG(`tavern:${seed}`).getState() },r,v);
}

export function tavernOdds(s: Campaign): string[] {
  const pool = tavernPool(s.roster);
  const detail = oddsText(pool.map(d => `${d.name} ${d.id}`), pool.map(d => weight(s.rules,d)));
  return [
    `酒馆 · ${pool.length} 名候选模板。未锁格（含空位）独立有放回，已拥有、已锁定和同屏模板均可重复。`,
    `单格概率：${detail}`,
    ...s.tavern.slots.flatMap(({locked},i) => locked ? [`第 ${i + 1} 格 · 已锁定，不参与抽取`] : []),
  ];
}

export function tavernReadOnly(s: Campaign) {
  if (s.outcome) return '本局已结束，酒馆只读';
  if (s.cyclePending) return '请先选择结束本局或继续下一周目';
  return Object.keys(s.battles).length ? '战斗中，酒馆只读' : '';
}

export function toggleLock(s: Campaign, i: number): void {
  const reason = tavernReadOnly(s);
  if (reason) throw new Error(reason);
  const slot = s.tavern.slots[i];
  if (!Number.isInteger(i) || !slot?.id) throw new Error('该格没有可锁定的候选');
  slot.locked = !slot.locked;
}

export const priceFor = (s: Campaign, _id?: string) => hirePrice(s.rules,Object.keys(s.heroes).length);

/** 只有旧调用未给格号时才按模板查找，且必须唯一。 */
function candidate(s: Campaign, id: string, index?: number) {
  const reason = tavernReadOnly(s);
  if (reason) throw new Error(reason);
  const { slots } = s.tavern;
  if (index === undefined) {
    index = slots.findIndex(slot => slot.id === id);
    if (slots.some((slot,i) => i !== index && slot.id === id)) throw new Error('同名候选有多格，请指定格号');
  }
  if (!Number.isInteger(index) || slots[index]?.id !== id || !Object.hasOwn(s.roster,id) || s.roster[id].tavern === false) {
    throw new Error('该格没有对应的酒馆候选');
  }
  const price = priceFor(s,id);
  if (s.wallet.gold < price) throw new Error('黄金不足，不能招募');
  // 首购本身可以用掉预留金，兵粮仍须满足首战条件。
  const issue = spendIssue(s,0);
  if (issue) throw new Error(issue);
  return { id, index, price };
}

/** 报价绑定格号和整批随机进度；即使免费且刷新出原样也须重新确认。 */
export function quoteTavern(s: Campaign, id: string | null, index?: number) {
  if (id === null) {
    if (index !== undefined) throw new Error('刷新不指定候选格号');
    const reason = refreshBlock(s);
    if (reason) throw new Error(reason);
  }
  const held = Object.keys(s.heroes).length;
  const order = id === null ? { id, index: undefined, price: s.rules['tavern.fee'] } : candidate(s,id,index);
  const nextPrice = hirePrice(s.rules, held + (id === null ? 0 : 1));
  const state = JSON.stringify([s.runId,s.cycle,held,order.id,order.index,s.tavern]);
  return { ...order, gold: s.wallet.gold, state, nextPrice };
}
export function recheckTavern(s: Campaign, bill: ReturnType<typeof quoteTavern>) {
  const now = quoteTavern(s,bill.id,bill.index);
  if (now.index !== bill.index || now.gold !== bill.gold || now.price !== bill.price || now.nextPrice !== bill.nextPrice || now.state !== bill.state) {
    throw new Error('酒馆、价格或余额已变化，请重新确认');
  }
}

/** 由经济层先构建武将，资格与余额复核通过才扣款、腾位，再由调用方入列。 */
export function takeCandidate(s: Campaign, id: string, index?: number): void {
  const order = candidate(s,id,index);
  const slot = s.tavern.slots[order.index];
  s.wallet.gold -= order.price;
  slot.id = null;
  slot.locked = false;
}

export function refreshBlock(s: Campaign): string {
  const reason = tavernReadOnly(s);
  if (reason) return reason;
  const seats = s.tavern.slots.filter(x => !x.locked);
  if (!seats.length) return '全部锁定，请先解锁';
  // 只判断可能结果，不预抽；随机抽回原样仍须付费。
  const possible = tavernPool(s.roster).filter(d => weight(s.rules,d) > 0);
  if (!possible.length) return '没有具备酒馆资格的模板';
  if (possible.length === 1 && seats.every(slot => slot.id === possible[0].id)) return '仅一种抽取结果，刷新不会改变候选';
  const fee = s.rules['tavern.fee'];
  return s.wallet.gold < fee ? '黄金不足，不能刷新' : spendIssue(s,fee);
}

export function refreshTavern(s: Campaign): void {
  const reason = refreshBlock(s);
  if (reason) throw new Error(reason);
  s.tavern = roll(s.tavern,s.roster,s.rules);
  s.wallet.gold -= s.rules['tavern.fee'];
}

/** 仅由非国都、非洛阳的首次胜利结算调用；多战并行时不是玩家操作。 */
export function onTavernClear(s: Campaign): void {
  if (s.outcome || s.cyclePending) return;
  const t = s.tavern;
  t.clears++;
  if (t.clears % s.rules['tavern.interval'] === 0) s.tavern = roll(t,s.roster,s.rules);
}

export function validateTavern(s: Campaign): void {
  const t = s.tavern;
  const clears = clearedCount(s);
  if (!t || !Array.isArray(t.slots) || t.slots.length !== s.rules['tavern.slots'] || t.clears !== clears ||
    !Number.isInteger(t.rng) || t.rng < 0 || t.rng > 0xffffffff) throw new Error('酒馆存档无效：格数、首破或随机进度异常');
  const eligible = new Set(tavernPool(s.roster).map(d => d.id));
  if (new Set(s.hired).size !== s.hired.length || s.hired.some(id => {
    const template = templateId(id), owned = Object.hasOwn(s.heroes,id);
    return !eligible.has(template) || owned === Object.hasOwn(s.dismissed,id) || (owned && s.heroes[id].templateId !== template);
  })) {
    throw new Error('酒馆存档无效：已招武将资格异常');
  }
  for (const slot of t.slots) {
    if (!slot || typeof slot.locked !== 'boolean' || (slot.id === null ? slot.locked :
      !eligible.has(slot.id))) {
      throw new Error('酒馆存档无效：候选未知、资格或锁定异常');
    }
  }
  // 有合资格模板时，只有购买能留下空位。
  if (eligible.size && t.slots.filter(slot => slot.id === null).length > s.hired.length) {
    throw new Error('酒馆存档无效：缺少候选');
  }
}
