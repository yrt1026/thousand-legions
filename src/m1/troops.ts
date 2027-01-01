import type { TroopCategory, TroopConfig, TroopTypeId } from '../types/config';
import type { Values } from './params';
import type { BattleUnitState } from '../types/combat';
import { bases } from './troop.params';

export const troopIds: TroopTypeId[] = ['infantry_1', 'cavalry_1', 'archer_1'];

/** _1 仅作共享引擎的类型桥接；M3 无解锁、训练及造价。 */
export function troop(id: TroopTypeId, rules?: Values): TroopConfig {
  if (!troopIds.includes(id)) throw new Error('无效兵种');
  const category = id.split('_')[0] as TroopCategory;
  const base = bases[category];
  const read = (key: Exclude<keyof typeof base, 'name'>) => rules?.[`troop.${category}.${key}`] ?? base[key];
  return {
    id, category, name: base.name,
    atk: read('atk'), def: read('def'), hp: 1, gridMove: read('gridMove'),
    gridRange: read('gridRange'), marchSpeed: 0, battleGrainPerTroop: read('grain') / 100,
    tier: 1, requiredBarracksLevel: 0, requiredTechId: `${category}_tech`, requiredTechLevel: 0,
    cost: { food: 0, wood: 0, iron: 0, copper: 0 }, recruitPointCost: 0,
  };
}

/** M4 只替换己方普攻的主属性，绝不覆写原始面板或主动技的主属性。 */
export function basicStat(unit: BattleUnitState, v?: Values) {
  const { bravery, agility, intellect, m4Hero } = unit.stats;
  if (unit.side !== 'attacker' || (!m4Hero && !v)) return bravery;
  if (unit.category === 'cavalry') return (bravery * (v?.['combat.cavalry.bravery'] ?? 50)
    + agility * (v?.['combat.cavalry.agility'] ?? 50)) / 100;
  if (unit.category === 'archer') return Math.max(bravery * (v?.['combat.archer.bravery'] ?? 100),
    intellect * (v?.['combat.archer.intellect'] ?? 100)) / 100;
  return bravery * (v?.['combat.infantry.bravery'] ?? 100) / 100;
}

export function defenseStat(unit: BattleUnitState, v?: Values) {
  if (unit.side !== 'attacker' || (!unit.stats.m4Hero && !v)) return unit.stats.toughness;
  return unit.stats.toughness * (v?.[`combat.${unit.category}.toughness`] ?? (unit.category === 'infantry' ? 120 : 100)) / 100;
}
