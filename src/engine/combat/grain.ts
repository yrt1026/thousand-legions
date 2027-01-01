import { TROOPS } from '../../data';
import type { TroopTypeId } from '../../types/config';
import { clamp } from './damageMath';

/**
 * 单回合随军耗粮计算：
 * max(1, ceil(count * TROOPS[troopTypeId].battleGrainPerTroop * (1 - clamp(reducePct, 0, 0.9))))
 * （count <= 0 时返回 0）
 */
export function grainPerRound(
  count: number,
  troopTypeId: TroopTypeId,
  reducePct = 0
): number {
  if (count <= 0) return 0;
  const troop = TROOPS[troopTypeId];
  const factor = 1 - clamp(reducePct, 0, 0.9);
  return Math.max(1, Math.ceil(count * troop.battleGrainPerTroop * factor));
}

/**
 * 出征前需携带的随军总军粮：
 * turns <= 0 时返回 0，否则 grainPerRound(...) * turns
 */
export function requiredCarriedGrain(
  count: number,
  troopTypeId: TroopTypeId,
  turns: number,
  reducePct = 0
): number {
  if (turns <= 0 || count <= 0) return 0;
  return grainPerRound(count, troopTypeId, reducePct) * turns;
}
