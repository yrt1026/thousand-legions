import type { GameState, MysteryItem, MysteryShop } from '../../types/state';
import type { ActionResult } from '../../types/events';
import { SeededRNG } from '../rng';

export const REGULAR_GOODS = {
  marrowPill: { currency: '铜', price: 3000 },
  classBook1: { currency: '铜', price: 8000 },
  socketLow: { currency: '铜', price: 3000 },
  socketMid: { currency: '铜', price: 12000 },
  classBook2: { currency: '金', price: 15 },
  socketHigh: { currency: '金', price: 20 },
  awakenScroll: { currency: '金', price: 40 },
} as const;
export type RegularItem = keyof typeof REGULAR_GOODS;
export const REFRESH_PRICE = 5;

export const MYSTERY_PACKS = {
  protectionTickets: { quantity: 1, price: 6 },
  emery: { quantity: 30, price: 5 },
  socketHigh: { quantity: 1, price: 15 },
  classBook2: { quantity: 1, price: 12 },
  awakenScroll: { quantity: 1, price: 32 },
  recruitToken: { quantity: 5, price: 2 },
} satisfies Record<MysteryItem, { quantity: number; price: number }>;

/** 独立抽样，不改在玩档的世界随机游标。每批只保存商品键和售出状态。 */
export function drawMysteryShop(game: Pick<GameState, 'seed' | 'ascensionLevel'>, batch = 1): MysteryShop {
  const rng = new SeededRNG(game.seed).fork(`shop_${game.ascensionLevel}_${batch}`);
  const keys = rng.shuffle(Object.keys(MYSTERY_PACKS) as MysteryItem[]);
  return { batch, offers: keys.slice(0, 4).map(item => ({ item, sold: false })) };
}

export function validMysteryShop(shop: MysteryShop): boolean {
  return !!shop && Number.isSafeInteger(shop.batch) && shop.batch > 0 &&
    Array.isArray(shop.offers) && shop.offers.length === 4 &&
    shop.offers.every(o => o && typeof o.item === 'string' && Object.hasOwn(MYSTERY_PACKS, o.item) && typeof o.sold === 'boolean') &&
    new Set(shop.offers.map(o => o.item)).size === 4;
}

export function tradeBlocker(game: GameState): string | undefined {
  if (game.choosingVault || game.phase === 'reincarnating') return '请先完成开局';
  if (game.watchingBattleCityId || Object.values(game.activeBattles).some(b => b.secretRealmId)) {
    return '观战或试炼中不可交易';
  }
}

export function regularQuote(game: GameState, item: RegularItem, quantity: number) {
  const { price, currency } = REGULAR_GOODS[item];
  const total = quantity * price;
  const balance = currency === '金' ? game.gold : game.resources.copper;
  const valid = Number.isSafeInteger(quantity) && quantity > 0 && Number.isSafeInteger(total) &&
    Number.isSafeInteger(game.items[item] + quantity);
  const error = tradeBlocker(game) ?? (!valid ? '请输入有效正整数' :
    !(balance >= total) ? `余额不足，需 ${total} ${currency}` : undefined);
  return { price, currency, total: valid ? total : null, balance, error };
}

export function buyRegular(game: GameState, key: string, quantity: number): ActionResult {
  if (typeof key !== 'string' || !Object.hasOwn(REGULAR_GOODS, key)) return { ok: false, error: '常备商店不售此物' };
  const item = key as RegularItem;
  const { total, currency, error } = regularQuote(game, item, quantity);
  if (error || total === null) return { ok: false, error };
  if (currency === '金') game.gold -= total;
  else game.resources.copper -= total;
  game.items[item] += quantity;
  return { ok: true };
}

function batchBlocker(game: GameState, batch: number) {
  return tradeBlocker(game) ?? (!validMysteryShop(game.mysteryShop) || game.mysteryShop.batch !== batch
    ? '货架已变化，请重新确认' : undefined);
}

export function buyMystery(game: GameState, key: string, batch: number): ActionResult {
  const error = batchBlocker(game, batch);
  if (error) return { ok: false, error };
  const offer = game.mysteryShop.offers.find(o => o.item === key);
  if (!offer || offer.sold) return { ok: false, error: offer ? '本批已售罄' : '本批无此商品' };
  const { price, quantity } = MYSTERY_PACKS[offer.item];
  if (!(game.gold >= price)) return { ok: false, error: `黄金不足，需 ${price} 金` };
  if (!Number.isSafeInteger(game.items[offer.item] + quantity)) return { ok: false, error: '库存数量无效' };
  game.gold -= price;
  game.items[offer.item] += quantity;
  offer.sold = true;
  return { ok: true };
}

export function refreshMystery(game: GameState, batch: number): ActionResult {
  const error = batchBlocker(game, batch);
  if (error) return { ok: false, error };
  if (!(game.gold >= REFRESH_PRICE)) return { ok: false, error: `刷新需 ${REFRESH_PRICE} 金` };
  game.mysteryShop = drawMysteryShop(game, batch + 1);
  game.gold -= REFRESH_PRICE;
  return { ok: true };
}