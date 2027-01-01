import { describe, expect, it } from 'vitest';
import {
  NEUTRAL_TIERS,
  SECRET_REALM_LIST,
  STARTER_CAPITAL_GRAIN,
  TROOPS,
} from '../src/data';
import {
  findMarchPath,
  generateWorldMapFromData,
  getCityNeighbors,
  recoverDamagedNeutralCities,
} from '../src/engine/map';
import type { DestinyId, MapSizeId } from '../src/types/config';

const SIZES: MapSizeId[] = ['small', 'medium', 'large'];
const SEEDS_PER_SIZE = 22; // 3 * 22 = 66 张随机地图

function buildSeeds(prefix: string, count: number): string[] {
  return Array.from({ length: count }, (_, i) => `${prefix}_SEED_${String(i + 1).padStart(2, '0')}`);
}

describe('World Map Generator, Garrisons, Pathfinding & Neutral Recovery (M1.5)', () => {
  it('generates 66 valid, connected, unique-named, min-spacing>=58 maps with Ring 0 >=120% and valid 12-troop garrisons', () => {
    for (const size of SIZES) {
      const seeds = buildSeeds(size.toUpperCase(), SEEDS_PER_SIZE);

      for (const seed of seeds) {
        const destinyId: DestinyId = 'yu';
        const map = generateWorldMapFromData(seed, size, destinyId, 1);
        const cities = Object.values(map.cities);

        // 1. M5 旧档位不再决定城数，固定类型外的余量全为普通城
        expect(cities.length).toBeGreaterThanOrEqual(32);
        expect(cities.length).toBeLessThanOrEqual(64);
        expect(cities.filter((c) => c.kind === 'capital')).toHaveLength(1);
        expect(cities.filter((c) => c.kind === 'inner')).toHaveLength(5);
        expect(cities.filter((c) => c.kind === 'pass')).toHaveLength(3);
        expect(cities.filter((c) => c.kind === 'outer')).toHaveLength(cities.length - 19);
        expect(cities.filter((c) => c.kind === 'famous')).toHaveLength(9);
        expect(cities.filter((c) => c.kind === 'luoyang')).toHaveLength(1);

        // 2. 全图城池名全部不重名
        const cityNames = new Set(cities.map((c) => c.name));
        expect(cityNames.size).toBe(cities.length);

        // 3. 全图 BFS 100% 连通
        const visited = new Set<string>([map.capitalCityId]);
        const queue = [map.capitalCityId];
        while (queue.length > 0) {
          const cur = queue.shift()!;
          for (const n of getCityNeighbors(map.roads, cur)) {
            if (!visited.has(n)) {
              visited.add(n);
              queue.push(n);
            }
          }
        }
        expect(visited.size).toBe(cities.length);

        // 4. Ring 0 龙兴之地林/肥/矿硬保底 >= 120%，且国都初始囤粮 === 15000
        const ring0 = cities.filter((c) => c.ring === 0);
        expect(Math.max(...ring0.map((c) => c.production.forestPct))).toBeGreaterThanOrEqual(120);
        expect(Math.max(...ring0.map((c) => c.production.fertilityPct))).toBeGreaterThanOrEqual(120);
        expect(Math.max(...ring0.map((c) => c.production.orePct))).toBeGreaterThanOrEqual(120);
        expect(map.cities[map.capitalCityId].grainStock).toBe(STARTER_CAPITAL_GRAIN);
        expect(map.cities[map.capitalCityId].grainStock).toBe(15000);

        // 5. 城池两两欧氏最小间距 >= 58
        for (let i = 0; i < cities.length; i++) {
          for (let j = i + 1; j < cities.length; j++) {
            const d = Math.hypot(cities[i].x - cities[j].x, cities[i].y - cities[j].y);
            expect(
              d,
              `Cities ${cities[i].name} & ${cities[j].name} too close (${d.toFixed(2)}) on ${size}/${seed}`,
            ).toBeGreaterThanOrEqual(58 - 1e-9);
          }
        }

        // 6. 所有野城守军均为纯数值野怪（skillId === null）且仅使用 12 类有效兵种
        for (const city of cities) {
          expect(city.lastBattleSnapshot).toBeNull();
          if (city.owner === 'neutral') {
            expect(city.garrisonUnits.length).toBeGreaterThan(0);
            for (const team of city.garrisonUnits) {
              expect(team.skillId).toBeNull();
              expect(team.monsterLevel).toBeGreaterThanOrEqual(5);
              expect(TROOPS[team.troopTypeId]).toBeDefined();
              expect(team.count).toBe(team.maxCount);
              expect(team.maxCount).toBeGreaterThan(0);
            }
          }
        }

        // 7. 6 大演义秘境全部生成且无重名
        const realms = Object.values(map.secretRealms);
        expect(realms).toHaveLength(6);
        expect(new Set(realms.map((r) => r.id)).size).toBe(6);
        expect(new Set(realms.map((r) => r.name)).size).toBe(6);
        for (const expected of SECRET_REALM_LIST) {
          expect(map.secretRealms[expected.id]).toBeDefined();
          expect(map.cities[map.secretRealms[expected.id].adjacentCityId]).toBeDefined();
        }
      }
    }
  });

  it('validates Tier 1/4/10 team counts, imperial troop scaling and fixed cityDefenseBonusPct', () => {
    const mapAsc1 = generateWorldMapFromData('GARRISON_ASC1', 'large', 'yu', 1);
    const citiesAsc1 = Object.values(mapAsc1.cities);

    // Tier 1：3 队，固定 5%，不叠战区增益
    const tier1Cities = citiesAsc1.filter((c) => c.owner === 'neutral' && c.tier === 1);
    expect(tier1Cities.length).toBeGreaterThan(0);
    for (const c of tier1Cities) {
      expect(c.garrisonUnits).toHaveLength(NEUTRAL_TIERS[0].teamCount);
      expect(c.cityDefenseBonusPct).toBe(NEUTRAL_TIERS[0].cityDefenseBonusPct);
    }

    // Tier 4（关隘）：10 队，cityDefenseBonusPct >= 18
    const tier4Cities = citiesAsc1.filter((c) => c.owner === 'neutral' && c.tier === 4);
    expect(tier4Cities.length).toBeGreaterThan(0);
    for (const c of tier4Cities) {
      expect(c.garrisonUnits.length).toBeGreaterThanOrEqual(NEUTRAL_TIERS[3].teamCount);
      expect(c.cityDefenseBonusPct).toBeGreaterThanOrEqual(NEUTRAL_TIERS[3].cityDefenseBonusPct);
      if (c.biome !== 'zhongyuan') {
        expect(c.garrisonUnits).toHaveLength(10);
      }
      if (c.biome !== 'nanzhong' && c.biome !== 'sizhou') {
        expect(c.cityDefenseBonusPct).toBe(18);
      }
    }

    // Tier 10 皇城：周目不改 45 队与城防，仅放大单队兵力和攻防
    const luoyangAsc1 = mapAsc1.cities[mapAsc1.luoyangCityId];
    expect(luoyangAsc1.tier).toBe(10);
    expect(luoyangAsc1.garrisonUnits).toHaveLength(45);
    expect(luoyangAsc1.cityDefenseBonusPct).toBe(45);

    const mapAsc5 = generateWorldMapFromData('GARRISON_ASC5', 'medium', 'yu', 5);
    const luoyangAsc5 = mapAsc5.cities[mapAsc5.luoyangCityId];
    expect(luoyangAsc5.tier).toBe(10);
    expect(luoyangAsc5.garrisonUnits).toHaveLength(45);
    expect(luoyangAsc5.cityDefenseBonusPct).toBe(45);
    expect(luoyangAsc5.garrisonUnits[0].maxCount).toBe(7200);
    expect(luoyangAsc5.garrisonUnits[0].powerMultiplier).toBeCloseTo(1.2);
  });

  it('is 100% deterministic for identical seed, size, destiny, and ascension level', () => {
    for (const size of SIZES) {
      const a = generateWorldMapFromData(`DET_${size}`, size, 'yu', 1);
      const b = generateWorldMapFromData(`DET_${size}`, size, 'yu', 1);
      expect(a).toEqual(b);
    }
  });

  it('enforces Liang (>=140% ore) and Yi (>=145% fertility) starter Ring 0 guarantees', () => {
    for (let i = 0; i < 10; i++) {
      const liangMap = generateWorldMapFromData(`LIANG_${i}`, 'medium', 'liang', 1);
      const liangRing0 = Object.values(liangMap.cities).filter((c) => c.ring === 0);
      expect(Math.max(...liangRing0.map((c) => c.production.orePct))).toBeGreaterThanOrEqual(140);

      const yiMap = generateWorldMapFromData(`YI_${i}`, 'medium', 'yi', 1);
      const yiRing0 = Object.values(yiMap.cities).filter((c) => c.ring === 0);
      expect(Math.max(...yiRing0.map((c) => c.production.fertilityPct))).toBeGreaterThanOrEqual(145);
    }
  });

  it('findMarchPath strictly forbids piercing through uncaptured neutral cities', () => {
    const map = generateWorldMapFromData('PATH_TEST_01', 'medium', 'yu', 1);
    const capitalId = map.capitalCityId;

    const capitalNeighbors = getCityNeighbors(map.roads, capitalId);
    expect(capitalNeighbors.length).toBeGreaterThan(0);
    const adjNeutralId = capitalNeighbors.find((id) => map.cities[id].owner === 'neutral')!;
    const adjPath = findMarchPath(map.cities, map.roads, capitalId, adjNeutralId);
    expect(adjPath).not.toBeNull();
    expect(adjPath!.path).toEqual([capitalId, adjNeutralId]);

    // 严禁穿透未占野城直插洛阳或远端野城
    expect(findMarchPath(map.cities, map.roads, capitalId, map.luoyangCityId)).toBeNull();
    const farNeutral = Object.values(map.cities).find(
      (c) => c.owner === 'neutral' && !capitalNeighbors.includes(c.id),
    )!;
    expect(findMarchPath(map.cities, map.roads, capitalId, farNeutral.id)).toBeNull();

    // 占领相邻关内城后，允许沿己方城池抵达其下一跳相邻野城
    map.cities[adjNeutralId].owner = 'player';
    const nextHopNeutral = getCityNeighbors(map.roads, adjNeutralId).find(
      (id) => map.cities[id].owner === 'neutral' && !capitalNeighbors.includes(id),
    );
    if (nextHopNeutral) {
      const twoHop = findMarchPath(map.cities, map.roads, capitalId, nextHopNeutral);
      expect(twoHop).not.toBeNull();
      expect(twoHop!.path[0]).toBe(capitalId);
      expect(twoHop!.path[twoHop!.path.length - 1]).toBe(nextHopNeutral);
      for (let i = 1; i < twoHop!.path.length - 1; i++) {
        expect(map.cities[twoHop!.path[i]].owner).toBe('player');
      }
    }
  });

  it('recoverDamagedNeutralCities recovers 6% garrison daily without exceeding maxCount', () => {
    const map = generateWorldMapFromData('RECOVER_TEST_01', 'medium', 'yu', 1);
    const targetCity = Object.values(map.cities).find(
      (c) => c.owner === 'neutral' && c.kind === 'pass' && c.garrisonUnits.length > 0,
    )!;

    const team = targetCity.garrisonUnits[0];
    const maxCount = team.maxCount;
    const expectedGain = Math.ceil(maxCount * 0.06);
    team.count = Math.floor(maxCount * 0.5);
    const startCount = team.count;

    const recovered = recoverDamagedNeutralCities(map.cities);
    expect(recovered).toBe(1);
    expect(team.count).toBe(startCount + expectedGain);

    // 接近上限时不得溢出
    team.count = maxCount - 1;
    recoverDamagedNeutralCities(map.cities);
    expect(team.count).toBe(maxCount);

    // 满编野城不再产生恢复
    expect(recoverDamagedNeutralCities(map.cities)).toBe(0);
  });
});
