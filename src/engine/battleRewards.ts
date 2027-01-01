import { EQUIP_QUALITY_META, FORGE_LEVELS, GEM_LIST } from '../data';
import type { CityBattleSession } from '../types/combat';
import type { EquipQuality } from '../types/config';
import type { BattleRewards, DropLinks, TeamSpoils } from '../types/rewards';
import type { GameState } from '../types/state';
import { addResourcesClamped, type EmpireModifiers } from './economy/domesticAndCourt';
import { addEquipmentToInventory, addGemToInventory, generateRandomEquipment, rollForgeQuality } from './economy/equipAndGemEngine';
import { getSharedWarehouseCap } from './economy/fiefEngine';
import { applyCombatExp } from './economy/generalEngine';
import { SeededRNG } from './rng';

// 01 第三节：粮木铁各一份、铜、黄金。皇城无资源包。
const FIRST_CLEAR = [
  [3000, 5000, 10], [6000, 10000, 15], [12000, 18000, 25], [25000, 35000, 50],
  [40000, 55000, 60], [65000, 85000, 80], [100000, 140000, 150], [140000, 200000, 180],
  [220000, 320000, 300], [0, 0, 1000],
] as const;
const ITEM_NAMES = {
  expBooks: '经验书', emery: '金刚砂', protectionTickets: '强化保护券', marrowPill: '洗髓丹',
  socketLow: '初级开孔符', socketMid: '中级开孔符', socketHigh: '高级开孔符',
  classBook1: '初级转职书', classBook2: '高级转职书', recruitToken: '招贤令',
};

/** 只由真实会战结算调用。战斗随机流永不覆盖酒馆、打造及掉落共用的世界游标。 */
export function settleBattleRewards(state: GameState, session: CityBattleSession, mods: EmpireModifiers): BattleRewards {
  const city = state.cities[session.cityId];
  const tier = city.tier;
  const level = Math.ceil(tier / 2);
  // 只有 M5.0 原图（无倾向）保留本局生成时的十周目上限。
  const h = state.ascensionLevel - 1;
  const percent = 100 + 15 * (state.mapTendency === undefined ? Math.min(9, h) : h);
  const rng = SeededRNG.fromState(state.rngState);
  const rewards: BattleRewards = { tier, generals: [], teams: [] };

  type Ledger = { list: string[]; links: DropLinks };
  function item({ list, links }: Ledger, key: keyof typeof ITEM_NAMES, amount = 1) {
    const count = key === 'emery' ? Math.round(amount * percent / 100) : amount;
    state.items[key] += count;
    links[list.length] = { kind: 'items', item: key };
    list.push(`${ITEM_NAMES[key]}×${count}`);
  }
  function gold({ list }: Ledger, amount: number, bonusPct = 0) {
    const count = Math.round(amount * percent * (100 + bonusPct) / 10000);
    state.gold += count;
    list.push(`黄金×${count}`);
  }
  function equipment({ list, links }: Ledger, quality: EquipQuality) {
    const eq = generateRandomEquipment(quality, FORGE_LEVELS[level - 1].base, rng);
    const stored = addEquipmentToInventory(state, eq);
    links[list.length] = { kind: 'equipment', equipId: stored.id };
    list.push(`${eq.name}（${EQUIP_QUALITY_META[quality].label}·底材${eq.levelReq}）`);
  }
  function gem({ list, links }: Ledger, rank: number) {
    const cfg = rng.pick(GEM_LIST);
    addGemToInventory(state, cfg.type, rank);
    links[list.length] = { kind: 'gems', gemType: cfg.type, gemLevel: rank };
    list.push(`${rank}级${cfg.name}`);
  }

  for (const unit of session.units) {
    if (unit.side === 'attacker') {
      // 与战报参战名单一致：场外待命不归算，入场未出手仍列零战绩。
      if (unit.waitingToEnter) continue;
      const general = state.generals[unit.generalId];
      if (!general) continue;
      const { totalKills: kills, totalDamageDealt: damage } = unit;
      // 用千分制战绩与百分制倍率连乘，最后再除，避免 57.5 浮点下偏误舍为 57。
      const merit = 1400 * kills + 4 * damage;
      const exp = Math.round(merit * (100 + 15 * tier) * (100 + mods.expGainPct) / 10_000_000);
      const overflow = applyCombatExp(state, general, exp);
      rewards.generals.push({ generalId: general.id, name: general.name, kills, damage, exp, overflow });
      continue;
    }
    const { uid, name, initialCount, maxCount } = unit;
    const q = maxCount > 0 ? initialCount / maxCount : 0;
    const team: TeamSpoils = { uid, name, initialCount, maxCount, q, defeated: initialCount > 0 && unit.count === 0, drops: [] };
    rewards.teams.push(team);
    if (!team.defeated) continue;
    team.dropLinks = {};
    const drops = { list: team.drops, links: team.dropLinks };
    // 每行独立掷一次；装备生成消耗的随机数不参与本队其他行的判定。
    const [coins, book, sand, gear, stone, ticket, socket, promotion, pill] =
      [25, 20, 75, 30, 20, 5, 8, 8, 5].map(p => rng.chance(p * q / 100));
    if (coins) gold(drops, tier);
    if (book) item(drops, 'expBooks');
    if (sand) item(drops, 'emery', 5 * tier);
    if (gear) equipment(drops, rollForgeQuality(level, rng));
    if (stone) gem(drops, level);
    if (ticket) item(drops, 'protectionTickets');
    if (socket) item(drops, tier <= 3 ? 'socketLow' : tier <= 6 ? 'socketMid' : 'socketHigh');
    if (promotion && tier >= 3) item(drops, tier <= 6 ? 'classBook1' : 'classBook2');
    if (pill) item(drops, 'marrowPill');
  }

  if (session.status === 'attacker_win' && !city.firstCleared) {
    const first: Ledger = { list: [], links: {} };
    rewards.firstClear = first.list;
    rewards.firstClearLinks = first.links;
    const [each, copper, coins] = FIRST_CLEAR[tier - 1];
    if (each > 0) {
      const before = { ...state.resources };
      addResourcesClamped(state, { food: each, wood: each, iron: each, copper }, getSharedWarehouseCap(state));
      const { food, wood, iron, copper: balance } = state.resources;
      first.list.push(`入库：粮${food - before.food} 木${wood - before.wood} 铁${iron - before.iron} 铜${balance - before.copper}`);
    }
    gold(first, coins, mods.goldRewardPct);
    switch (tier) {
      case 1: equipment(first, 'green'); break;
      case 2: gem(first, 1); break;
      case 3: item(first, 'classBook1'); break;
      case 4: item(first, 'marrowPill', 3); equipment(first, 'blue'); break;
      case 5: item(first, 'emery', 20); break;
      case 6: item(first, 'socketMid'); break;
      case 7: item(first, 'classBook2'); item(first, 'recruitToken'); break;
      case 8: equipment(first, 'purple'); gem(first, 3); break;
      case 9: item(first, 'protectionTickets', 2); equipment(first, 'set_purple'); item(first, 'recruitToken', 2); break;
      case 10: item(first, 'protectionTickets', 5); first.list.push('解锁手动轮回'); break;
    }
  }
  state.rngState = rng.getState();
  return rewards;
}
