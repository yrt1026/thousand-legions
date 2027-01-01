import type {
  AscensionLevelConfig, BiomeConfig, BiomeId, DestinyConfig, DestinyId, FamousAffixId,
  FamousCityAffixConfig, GeneralTemplate, MapSizeConfig, MapSizeId, NeutralTierConfig,
  SecretRealmConfig, SecretRealmId,
} from '../../types/config';
import type { CityState, RoadEdge, SecretRealmNodeState } from '../../types/state';
import {
  BIOMES, CITY_NAME_POOL, DESTINIES, FAMOUS_AFFIXES, IMPERIAL_CITY_NAMES, NEUTRAL_TIERS,
  STARTER_CAPITAL_GRAIN, TRIAL_SLOTS,
} from '../../data';
import { SeededRNG } from '../rng';
import { buildGarrison } from './garrison';
import { buildRoads, parentIndex, rollLayerWidths } from './layeredRoads';

export type CityNamePoolInput = readonly string[] | {
  capital?: readonly string[];
  inner?: readonly string[];
  pass?: readonly string[];
  outer?: readonly string[];
  famous?: readonly string[];
  luoyang?: string;
  biomeNames?: Partial<Record<BiomeId, readonly string[]>>;
  [key: string]: unknown;
};

export interface GenerateWorldMapInput {
  seed: string;
  destinyId: DestinyId;
  ascensionLevel: number;
  biomes: Record<BiomeId, BiomeConfig> | readonly BiomeConfig[];
  neutralTiers: Record<number, NeutralTierConfig> | readonly NeutralTierConfig[];
  famousAffixes: Record<FamousAffixId, FamousCityAffixConfig> | readonly FamousCityAffixConfig[];
  destinies: Record<DestinyId, DestinyConfig>;
  cityNamePool: CityNamePoolInput;
  starterCapitalGrain?: number;
  // M4 调用方可继续传入，M5 不再按旧图档、霸业表、静态秘境或名将池生成。
  mapSize: MapSizeId;
  mapSizes?: Record<MapSizeId, MapSizeConfig>;
  secretRealms?: Record<SecretRealmId, SecretRealmConfig> | readonly SecretRealmConfig[];
  ascensionLevels?: Record<number, AscensionLevelConfig> | readonly AscensionLevelConfig[];
  generalTemplates?: readonly GeneralTemplate[] | Record<string, GeneralTemplate>;
}

const DEPTHS = { 紧凑: [9, 10], 均衡: [10, 11, 12], 纵深: [12, 13] } as const;

export interface GeneratedWorldMap {
  mapTendency: keyof typeof DEPTHS;
  mapDepth: number;
  cities: Record<string, CityState>;
  roads: RoadEdge[];
  secretRealms: Record<SecretRealmId, SecretRealmNodeState>;
  capitalCityId: string;
  luoyangCityId: string;
  zoneBiomes: BiomeId[];
  rngState: number;
}

function namePicker(rng: SeededRNG, pool: CityNamePoolInput, reserved: Set<string>) {
  const groups = (Array.isArray(pool) ? { outer: pool } : pool) as Exclude<CityNamePoolInput, readonly string[]>;
  const inner = rng.shuffle(groups.inner ?? []);
  const capital = rng.shuffle(groups.capital ?? []);
  const passes = rng.shuffle(groups.pass ?? []);
  const outer = rng.shuffle(groups.outer ?? []);
  const all = rng.shuffle([...inner, ...capital, ...passes, ...outer, ...(groups.famous ?? [])]);
  let next = 1;
  return (kind: CityState['kind'], biome: BiomeConfig) => {
    const preferred = kind === 'capital' ? [capital, inner] : kind === 'pass' ? [passes]
      : kind === 'inner' ? [inner] : [rng.shuffle(groups.biomeNames?.[biome.id] ?? []), outer];
    for (const list of [...preferred, all]) {
      while (list.length) {
        const name = list.pop()!;
        if (reserved.has(name)) continue;
        reserved.add(name);
        return name;
      }
    }
    let name: string;
    do name = `${biome.name}·第${next++}郡`; while (reserved.has(name));
    reserved.add(name);
    return name;
  };
}

function domestic(rng: SeededRNG, tier: number, biome: BiomeConfig): CityState['domestic'] {
  if (!tier) return { stability: 850, traffic: 680, defense: 500 };
  if (tier <= 3) return { stability: rng.nextInt(520, 680), traffic: rng.nextInt(420, 620), defense: 300 };
  if (tier === 10) return { stability: 950, traffic: 920, defense: 900 };
  const extra = biome.extraDefensePct ?? 0;
  if (tier === 4) return { stability: biome.stabilityBase, traffic: biome.trafficBase, defense: 560 + extra * 5 };
  return {
    stability: biome.stabilityBase + rng.nextInt(-60, 60),
    traffic: biome.trafficBase + rng.nextInt(-60, 60),
    defense: 320 + tier * 45 + extra * 4,
  };
}

type Position = Pick<CityState, 'x' | 'y'>;

/** 不改动抽签结果或路网。在前置城两侧选择离路段最远的标记位。 */
function trialPosition(anchor: CityState, placed: Position[], cities: GeneratedWorldMap['cities'], roads: RoadEdge[]) {
  let best = { x: anchor.x + 31, y: anchor.y - 25 };
  let maxGap = -1;
  for (const dy of [-25, -12, -34, 0, 18, 30]) {
    for (const dx of [31, -31]) {
      const x = anchor.x + dx, y = anchor.y + dy;
      if (placed.some(p => Math.hypot(x - p.x, y - p.y) < 30)) continue;
      let gap = Infinity;
      for (const road of roads) {
        const a = cities[road.from], b = cities[road.to];
        const vx = b.x - a.x, vy = b.y - a.y;
        const projection = ((x - a.x) * vx + (y - a.y) * vy) / (vx * vx + vy * vy);
        const t = Math.max(0, Math.min(1, projection));
        gap = Math.min(gap, (x - a.x - vx * t) ** 2 + (y - a.y - vy * t) ** 2);
        if (gap <= maxGap) break;
      }
      if (gap > maxGap) {
        maxGap = gap;
        best = { x, y };
      }
      if (gap >= 22 ** 2) return best;
    }
  }
  return best;
}

function placeTrials(rng: SeededRNG, cities: GeneratedWorldMap['cities'], roads: RoadEdge[]): GeneratedWorldMap['secretRealms'] {
  const nodes = {} as GeneratedWorldMap['secretRealms'];
  const used = new Set<string>();
  for (const { id, tier, candidates, rewardText } of TRIAL_SLOTS) {
    const [trialGeneralId, name] = rng.pick(candidates);
    const anchor = rng.pick(Object.values(cities).filter(c => c.tier === tier && !used.has(c.id)));
    used.add(anchor.id);
    nodes[id] = {
      id, tier, trialGeneralId, name, rewardText, adjacentCityId: anchor.id,
      ...trialPosition(anchor, Object.values(nodes), cities, roads),
      unlocked: false, remainingHighDrops: 0, clearedCount: 0, attempts: 0,
    };
  }
  return nodes;
}

export function generateWorldMap(input: GenerateWorldMapInput): GeneratedWorldMap {
  const rng = new SeededRNG(input.seed);
  const n = rng.nextInt(32, 64);
  const mapTendency = rng.fork('map_tendency').pick(['紧凑', '均衡', '纵深'] as const);
  const depth = rng.pick(DEPTHS[mapTendency]);
  const imperial = rng.pick(IMPERIAL_CITY_NAMES);
  const widths = rollLayerWidths(rng, n, depth);
  const biomes: BiomeConfig[] = Object.values(input.biomes);
  const zones = rng.shuffle(biomes).slice(0, 3);
  const sizhou = biomes.find(b => b.id === 'sizhou')!;
  const rows: NeutralTierConfig[] = Object.values(input.neutralTiers);
  const tiers = new Map(rows.map(row => [row.tier, row]));
  const affixes: FamousCityAffixConfig[] = Object.values(input.famousAffixes);
  const reserved = new Set<string>(IMPERIAL_CITY_NAMES);
  const famous = rng.shuffle(affixes).map(affix => {
    const choices = affix.name.split('（')[0].split(' / ');
    choices.forEach(name => reserved.add(name));
    return { name: rng.pick(choices), id: affix.id };
  });
  const takeName = namePicker(rng, input.cityNamePool, reserved);
  // 国都、五座关内、三关、九名城、皇城共 19 座，其余按层序等分。
  const ordinary = [5, 6, 8].flatMap((tier, i) => Array<number>(Math.ceil((n - 19 - i) / 3)).fill(tier));
  const starter = [[0], [1, 1, 2], [3, 3], [4, 4, 4]];
  const layers: CityState[][] = [];
  const cities: GeneratedWorldMap['cities'] = {};
  const serial = new Map<string, number>();
  for (const [hop, width] of widths.entries()) {
    const layer: CityState[] = [];
    const isFamousLayer = hop === depth - 2 || hop === depth - 3;
    const famousSlots = isFamousLayer ? rng.shuffle(Array.from({ length: width }, (_, i) => i)).slice(0, 3) : [];
    const spacing = Math.min(hop <= 2 ? 130 : 220, 900 / width);
    const offsetY = hop && hop < depth - 1 ? rng.nextInt(-14, 14) : 0;
    for (let j = 0; j < width; j++) {
      const tier = starter[hop]?.[j] ?? (hop === depth ? 10 : hop === depth - 1 ? 9
        : famousSlots.includes(j) ? 7 : ordinary.shift()!);
      const capital = tier === 0;
      const palace = tier === 10;
      const landmark = tier === 7 || tier === 9 ? famous.pop()! : undefined;
      const kind = capital ? 'capital' : palace ? 'luoyang' : tier <= 3 ? 'inner'
        : tier === 4 ? 'pass' : landmark ? 'famous' : 'outer';
      const k = (serial.get(kind) ?? 0) + 1;
      serial.set(kind, k);
      const id = capital || palace ? `city_${kind}` : `city_${kind}_${k}`;
      const zoneIndex = hop < 3 || palace ? -1 : hop === 3 ? j
        : layers[hop - 1][parentIndex(j, width, widths[hop - 1])].zoneIndex;
      const biome = palace ? sizhou : capital ? zones[0] : zones[zoneIndex] ?? rng.pick(biomes);
      const row = tiers.get(tier);
      const name = palace ? imperial : landmark?.name ?? takeName(kind, biome);
      const production = (range: [number, number]) => capital ? rng.nextInt(100, 118)
        : tier <= 3 ? rng.nextInt(92, 128) : rng.nextInt(...range);
      const city: CityState = {
        id, kind, name, tier, zoneIndex, biome: biome.id,
        ring: hop <= 2 ? 0 : hop === 3 ? 1 : palace ? 3 : 2,
        x: Math.round(55 + hop * 890 / depth),
        y: Math.round(500 + offsetY + (j - (width - 1) / 2) * spacing),
        owner: capital ? 'player' : 'neutral',
        production: {
          forestPct: production(biome.forestRange), fertilityPct: production(biome.fertilityRange),
          orePct: production(biome.oreRange), tempFertilityBonusPct: 0,
        },
        domestic: domestic(rng, tier, biome),
        governorGeneralId: null, governorPolicy: null,
        cityDefenseBonusPct: (row?.cityDefenseBonusPct ?? 10) + (tier > 1 && !palace ? biome.extraDefensePct ?? 0 : 0),
        garrisonUnits: row ? buildGarrison(rng, id, row, biome, input.ascensionLevel) : [],
        lastBattleSnapshot: null,
        grainStock: capital ? input.starterCapitalGrain ?? STARTER_CAPITAL_GRAIN : 0,
        revealed: true, firstCleared: capital, fiefId: null,
        ...(landmark ? { famousAffixId: landmark.id } : {}),
      };
      layer.push(city);
      cities[id] = city;
    }
    layers.push(layer);
  }
  const [wood, food, ore] = layers[1].map(c => c.production);
  const grant = input.destinies[input.destinyId].starterGrant;
  wood.forestPct = Math.max(wood.forestPct, rng.nextInt(122, 138));
  food.fertilityPct = Math.max(food.fertilityPct, rng.nextInt(122, 138), grant.guaranteedMinFertilityPct ?? 0);
  ore.orePct = Math.max(ore.orePct, rng.nextInt(122, 138), grant.guaranteedMinMinePct ?? 0);
  const roads = buildRoads(rng, layers);
  const secretRealms = placeTrials(rng, cities, roads);
  return {
    mapTendency, mapDepth: depth,
    cities, roads, secretRealms, capitalCityId: layers[0][0].id, luoyangCityId: layers[depth][0].id,
    zoneBiomes: zones.map(b => b.id), rngState: rng.getState(),
  };
}

export function generateWorldMapFromData(
  seed: string, mapSize: MapSizeId, destinyId: DestinyId, ascensionLevel: number,
): GeneratedWorldMap {
  return generateWorldMap({
    seed, mapSize, destinyId, ascensionLevel, biomes: BIOMES, neutralTiers: NEUTRAL_TIERS,
    famousAffixes: FAMOUS_AFFIXES, destinies: DESTINIES, cityNamePool: CITY_NAME_POOL,
  });
}
