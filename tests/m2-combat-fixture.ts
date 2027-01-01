import { createCityBattleSession, deployArmyToBattle } from '../src/engine/combat/battleSession';
import type { TroopTypeId } from '../src/types/config';
import type { CityState } from '../src/types/state';
import { GENERAL_TEMPLATE_MAP } from '../src/data/generals';
import { prepare } from '../src/m1/combat';
import { defaults } from '../src/m1/rules';
import { mods } from '../src/m1/gear';
import type { GearMods } from '../src/m1/types';

export const loadout = (gear: Partial<GearMods> = {}, wall = false) =>
  ({ wall, mods: { ...mods([]), ...gear } });
export const bare = loadout();
export const wallet = (grain: number) => ({ grain, gold: 0, troops: 0 });

// 预置边界场景；使用真实 M0 部署、索敌、技能、判定与回放。
export function duel(hero = 'G02', troop: TroopTypeId = 'cavalry_1', flags = bare, count = 100, chosen: string[] = [], overrides: Record<string, number> = {}) {
  const city = {
    id: 'A', name: '陈留', x: 0, y: 0, cityDefenseBonusPct: 20,
    garrisonUnits: [{ id: 'd', monsterName: '守军', monsterLevel: 1, troopTypeId: 'infantry_1',
      count: 100, maxCount: 100, stats: { bravery: 18, toughness: 18, agility: 10 }, skillId: null }],
  } as CityState;
  const b = createCityBattleSession({ id: 'duel', city, day: 1, rngState: 42,
    m3Rules: { ...defaults(), ...overrides }, m3Chosen: chosen,
    neighbors: [{ id: 'home', name: '国都', x: -1, y: 0 }] });
  const enemy = b.units[0];
  function send(id: string, type: TroopTypeId, n: number, loadout = bare) {
    const g = GENERAL_TEMPLATE_MAP[id];
    const u = deployArmyToBattle(b, {
      general: { ...enemy.stats, id, templateId: id, name: g.name, ...g.baseStatsLv1,
        leadership: g.leadership, skillId: g.skillId, skillLevel: 1, defBonusPct: 0 },
      troopTypeId: type, count: n, grainRemaining: 0,
    }, 'home');
    prepare(b, u, loadout);
    return u;
  }
  const u = send(hero, troop, count, flags);
  u.pos = { col: enemy.pos.col - 1, row: enemy.pos.row };
  return { b, u, enemy, send };
}
