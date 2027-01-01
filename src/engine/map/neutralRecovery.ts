import { NEUTRAL_RECOVERY_PCT_PER_DAY } from '../../data';
import type { CityState, GameState } from '../../types/state';

/**
 * 每日野城战后休整恢复逻辑。
 * 对所有 `owner === 'neutral'` 且守军兵力受损的城池：
 * - 每支守军队伍恢复 `Math.ceil(unit.maxCount * NEUTRAL_RECOVERY_PCT_PER_DAY)`（6%），封顶 `unit.maxCount`
 *
 * @returns 本日实际产生恢复的野城数量
 */
export function recoverDamagedNeutralCities(
  cities: Record<string, CityState>,
  activeBattles: GameState['activeBattles'] = {},
): number {
  let recoveredCityCount = 0;

  for (const city of Object.values(cities)) {
    if (city.owner !== 'neutral' || activeBattles[city.id]) {
      continue;
    }

    let cityRecovered = false;

    for (const unit of city.garrisonUnits) {
      if (unit.maxCount > 0 && unit.count < unit.maxCount) {
        const troopGain = Math.ceil(unit.maxCount * NEUTRAL_RECOVERY_PCT_PER_DAY);
        unit.count = Math.min(unit.maxCount, unit.count + troopGain);
        cityRecovered = true;
      }
    }

    if (cityRecovered) {
      recoveredCityCount += 1;
    }
  }

  return recoveredCityCount;
}
