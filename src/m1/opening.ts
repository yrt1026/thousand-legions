import type { Values } from './params';
import { troop, troopIds } from './troops';
import type { Campaign, Wallet } from './types';

export const priceTiers = [200,400,800,1600,3200,6400,12800,25600];

/** 每档比上一档多一人；显式表末尾继续按同一规律增长。 */
export function hirePrice(v: Values, held: number) {
  const tier = Math.ceil((Math.sqrt(8 * (held + 1) + 1) - 1) / 2);
  const base = Math.min(tier, priceTiers.length);
  return v[`tavern.price.${base}`] * 2 ** (tier - base);
}

/** 还没有装备或军略，任选一种兵的一兵首动即可。不能把预留金再折作兵粮。 */
export function openingIssue(v: Values, w: Wallet): string {
  const gold = hirePrice(v, 0);
  const grain = Math.min(...troopIds.map(id => Math.ceil(troop(id, v).battleGrainPerTroop)));
  const valid = [w.gold,w.troops,w.grain].every(n => Number.isSafeInteger(n) && n >= 0);
  return valid && w.gold >= gold && w.troops >= 1 && w.grain >= grain ? ''
    : `首购前须保留 ${gold} 金、至少 1 预备兵和 ${grain} 粮用于首战`;
}

export function reserveIssue(s: Campaign, after: Wallet): string {
  return s.hired.length === 0 ? openingIssue(s.rules, after) : '';
}

export function spendIssue(s: Campaign, gold: number): string {
  return reserveIssue(s, { ...s.wallet, gold:s.wallet.gold - gold });
}
