import { SeededRNG } from '../engine/rng';
import type { CityBattleSession } from '../types/combat';
import type { CityState } from '../types/state';
import { economyDefaults, levelPool } from './economy.params';
import { dropsFor, gemKeys, makeGear } from './gear';
import { addGem, receiveGear } from './market';
import type { Values } from './params';
import type { Campaign, Gear, Gem, Wallet } from './types';
import { draw } from './worldRoads';
import { cycleRules, dropId, worldSeed } from './cycle';

/** 首破军需只按实际抽到的 G，取资不再派生兵粮。无抽值的情报调用取区间下端。 */
export function reward(city: CityState, rules = economyDefaults, gold = rules[`reward.${city.tier}.goldMin`]): Wallet {
  if (city.tier === 0) return { gold: 0, troops: 0, grain: 0 };
  if (!Number.isSafeInteger(gold)) throw new Error('未知城池威胁档');
  return { gold, troops: gold * rules['reward.troopsPerGold'], grain: gold * rules['reward.grainPerGold'] };
}

/** 只在封场后生成。按原队号派生子流，拆成多战、改看战顺序和其他随机操作都不洗掉落。 */
export function rollLoot(s: Campaign, battle: CityBattleSession, first: boolean, rules: Values, log: string[]) {
  const city = s.cities[battle.cityId], chosen = s.strategy.chosen;
  const seed = worldSeed(s.seed,s.cycle);
  const v = cycleRules(rules,s.cycle);
  const root = new SeededRNG(JSON.stringify(['loot', seed, city.id]));
  const drops: Gear[] = [];
  const stones = new Map<string, Gem & {count: number}>();
  const levels = { normal: levelPool(v, 'loot.normal'), elite: levelPool(v, 'loot.elite') };
  let killGold = 0, firstGold = 0, tickets = 0, destroyed = 0, remainingTeams = 0;
  let firstReward: Wallet | null = null;

  function gems(rng: SeededRNG, prefix: string, count: number, pool?: number[]) {
    for (let i = 0; i < count; i++) {
      const level = pool ? draw(rng, v, prefix+'.level', pool) : v[prefix+'.gemLevel'];
      const key = draw(rng, v, prefix+'.gem', gemKeys);
      const id = `${key}:${level}`, stack = stones.get(id);
      if (stack) stack.count++;
      else stones.set(id, {key, level, count:1});
    }
  }
  for (const u of battle.units) {
    if (u.side !== 'defender' || !u.initialCount) continue;
    if (u.count > 0) { remainingTeams++; continue; }
    destroyed++;
    const team = u.garrisonTeamId ?? u.uid;
    const kind = u.elite ? 'elite' : 'normal', prefix = `loot.${kind}`;
    const rng = root.fork(`team:${team}`);
    const read = (field: string) => v[`${prefix}.${field}`];
    killGold += rng.fork('gold').nextInt(read('goldMin'), read('goldMax'));
    if (rng.fork('gear').chance(read('gearChance') / 100)) {
      for (let i = 0; i < read('gearCount'); i++) {
        const id = dropId(s.cycle,`kill_${city.id}_${team}_${i+1}`);
        const source = `${city.name} · 击灭${u.elite ? '精英' : '普通'}队`;
        const item = makeGear(rng.fork(id), v, u.elite ? 1 : 0, id, source);
        item.city = city.id;
        drops.push(item);
      }
    }
    if (rng.fork('gem').chance(read('gemChance') / 100)) gems(rng.fork('stones'), prefix, read('gemCount'), levels[kind]);
    if (rng.fork('ticket').chance(read('ticketChance') / 100)) tickets += read('ticketCount');
  }
  if (first) {
    const prefix = `reward.${city.tier}`;
    firstGold = root.fork('first').nextInt(v[prefix+'.goldMin'], v[prefix+'.goldMax']);
    firstReward = reward(city, v, firstGold);
    drops.push(...dropsFor(seed, city, v, chosen, log, s.cycle));
    gems(root.fork('first:stones'), prefix, v[prefix+'.gems']);
    if (city.strong && chosen.includes('取资')) {
      const amount = Math.floor(v['strategy.取资']);
      firstReward.gold += amount;
      if (amount) log.push(`取资 · ${city.name} 首破黄金 +${amount}`);
    }
    if (chosen.includes('破关')) {
      const highest = Object.values(s.cities).reduce((n,c) => c.firstCleared && c.id !== 'home' ? Math.max(n,c.tier) : n, 0);
      if (city.tier > highest) {
        const amount = Math.floor(v['strategy.破关']);
        firstReward.troops += amount;
        if (amount) log.push(`破关 · ${city.name} 威胁 ${highest}→${city.tier}，预备兵 +${amount}`);
      }
    }
  }
  return { reward:firstReward, firstGold, killGold, drops, gems:[...stones.values()], tickets, destroyed, remainingTeams };
}

/** 销售与入包由交易域二选一；报告保留当时的物品和售价，不再发放。 */
export function creditLoot(s: Campaign, loot: ReturnType<typeof rollLoot>, troops: number) {
  const { reward, killGold, tickets, gems, drops } = loot;
  const wallet = {
    gold: s.wallet.gold + killGold + (reward?.gold ?? 0),
    troops: s.wallet.troops + troops + (reward?.troops ?? 0),
    grain: s.wallet.grain + (reward?.grain ?? 0),
  };
  if (!Object.values(wallet).every(Number.isSafeInteger)) throw new Error('军需超出精确计数范围');
  if (!Number.isSafeInteger(s.market!.tickets + tickets)) throw new Error('保护券超出精确计数范围');
  const known = new Set(s.gear.map(e => e.id));
  for (const item of drops) {
    if (known.has(item.id)) throw new Error('装备已结算');
    known.add(item.id);
  }
  Object.assign(s.wallet, wallet);
  s.market!.tickets += tickets;
  for (const stone of gems) addGem(s, stone.key, stone.level, stone.count);
  const before = s.wallet.gold;
  for (const item of drops) receiveGear(s, item, 'battle');
  return s.wallet.gold - before;
}
