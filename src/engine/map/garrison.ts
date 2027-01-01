import type { BiomeConfig, NeutralTierConfig, TroopCategory } from '../../types/config';
import type { GarrisonTeamState } from '../../types/state';
import type { SeededRNG } from '../rng';

/** 将百分比转为整数再比较余数，避免 0.35 等浮点误差改变并列顺序。 */
function splitTeams(count: number, weights: BiomeConfig['troopWeights']): TroopCategory[] {
  const categories = Object.keys(weights) as TroopCategory[];
  const shares = categories.map(category => {
    const exact = count * Math.round(100 * (weights[category] ?? 0));
    return { category, teams: Math.floor(exact / 100), remainder: exact % 100 };
  });
  const left = count - shares.reduce((sum, s) => sum + s.teams, 0);
  shares.sort((a, b) => b.remainder - a.remainder);
  return shares.flatMap((s, i) => Array<TroopCategory>(s.teams + Number(i < left)).fill(s.category));
}

export function buildGarrison(
  rng: SeededRNG,
  cityId: string,
  row: NeutralTierConfig,
  biome: BiomeConfig,
  ascensionLevel: number,
): GarrisonTeamState[] {
  const bonus = row.tier === 1 || row.tier === 10 ? undefined : biome;
  const teams = Math.round(row.teamCount * (bonus?.extraTroopCountMult ?? 1));
  const base = Math.round(row.troopsPerTeam * (bonus?.troopsPerTeamMult ?? 1));
  const h = ascensionLevel - 1;
  const steps = h * Math.max(0, row.tier - 3);
  // 0.15hd = 3h(T−3)/140；只在最后向上取整，避免整值浮点进位。
  const count = Math.ceil(base * (140 + 3 * steps) / 140);
  const stats = {
    bravery: Math.round(row.monsterStats.bravery * (bonus?.monsterBraveryMult ?? 1)),
    toughness: Math.round(row.monsterStats.toughness * (bonus?.monsterToughnessMult ?? 1)),
    agility: Math.round(row.monsterStats.agility * (bonus?.monsterAgilityMult ?? 1)),
  };
  return rng.shuffle(splitTeams(teams, biome.troopWeights)).map((category, i) => ({
    id: `${cityId}_g_${i + 1}`,
    monsterName: row.monsterName,
    monsterLevel: row.monsterLevel,
    troopTypeId: `${category}_${row.troopTiers[i % row.troopTiers.length]}`,
    count,
    maxCount: count,
    stats: { ...stats },
    powerMultiplier: 1 + steps / 140,
    skillId: null,
  }));
}
