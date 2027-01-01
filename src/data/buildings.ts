import type {
  BuildingConfig,
  BuildingId,
  BuildingLevelRow,
  FiefUnlockRow,
  TroopTier,
} from '../types/config';

/** 02 §2.3：资源田按相邻锚点分段指数插值，资源取整，工期保留精度。 */
interface BaseResourceRow {
  level: number;
  buildDays: number;
  costWood: number;
  costIron: number;
  costCopper: number;
  outputBasic: number;
  outputCopper: number;
}

const RESOURCE_ANCHORS: readonly BaseResourceRow[] = [
  { level: 1, buildDays: 0.5, costWood: 200, costIron: 80, costCopper: 150, outputBasic: 180, outputCopper: 260 },
  { level: 4, buildDays: 1.0, costWood: 860, costIron: 360, costCopper: 660, outputBasic: 490, outputCopper: 700 },
  { level: 8, buildDays: 2.2, costWood: 4100, costIron: 1800, costCopper: 3200, outputBasic: 1400, outputCopper: 2020 },
  { level: 10, buildDays: 3.0, costWood: 8100, costIron: 3700, costCopper: 6500, outputBasic: 2200, outputCopper: 3200 },
  { level: 12, buildDays: 4.0, costWood: 15400, costIron: 7200, costCopper: 12500, outputBasic: 3340, outputCopper: 4860 },
  { level: 16, buildDays: 6.8, costWood: 52000, costIron: 24500, costCopper: 42000, outputBasic: 7020, outputCopper: 10200 },
  { level: 20, buildDays: 11.0, costWood: 170000, costIron: 82000, costCopper: 135000, outputBasic: 13600, outputCopper: 19800 },
];

const BASE_RESOURCE_ROWS = Array.from({ length: 20 }, (_, i): BaseResourceRow => {
  const level = i + 1;
  const hi = RESOURCE_ANCHORS.findIndex(row => row.level >= level);
  const b = RESOURCE_ANCHORS[hi];
  if (b.level === level) return b;
  const a = RESOURCE_ANCHORS[hi - 1];
  const t = (level - a.level) / (b.level - a.level);
  const interpolate = (key: keyof BaseResourceRow) => a[key] * (b[key] / a[key]) ** t;
  return {
    level,
    buildDays: interpolate('buildDays'),
    costWood: Math.round(interpolate('costWood')),
    costIron: Math.round(interpolate('costIron')),
    costCopper: Math.round(interpolate('costCopper')),
    outputBasic: Math.round(interpolate('outputBasic')),
    outputCopper: Math.round(interpolate('outputCopper')),
  };
});

function makeResourceLevels(isHouse: boolean): BuildingLevelRow[] {
  return BASE_RESOURCE_ROWS.map((row) => {
    const out = isHouse ? row.outputCopper : row.outputBasic;
    return {
      level: row.level,
      buildDays: row.buildDays,
      costWood: row.costWood,
      costIron: row.costIron,
      costCopper: row.costCopper,
      dailyOutput: out,
      effectValue: out,
    };
  });
}

function makeFunctionalLevels(
  costMult: number,
  effectValues: readonly number[],
  secondaryValues?: readonly number[],
  unlockedTierFn?: (level: number) => TroopTier
): BuildingLevelRow[] {
  return BASE_RESOURCE_ROWS.map((row, idx) => ({
    level: row.level,
    buildDays: Number((row.buildDays * (1 + (costMult - 1) * 0.4)).toFixed(2)),
    costWood: Math.round(row.costWood * costMult),
    costIron: Math.round(row.costIron * costMult),
    costCopper: Math.round(row.costCopper * costMult),
    effectValue: effectValues[idx],
    ...(secondaryValues ? { secondaryValue: secondaryValues[idx] } : {}),
    ...(unlockedTierFn ? { unlockedTier: unlockedTierFn(row.level) } : {}),
  }));
}

const MANSION_CAP = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20];
const MANSION_OUTPUT_BONUS_PCT = [0, 1, 2, 3, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 17, 19, 21, 23, 25];

const BUILDER_SPEED_PCT = [10, 20, 30, 40, 50, 60, 70, 80, 90, 100, 110, 120, 130, 140, 150, 160, 170, 180, 190, 200];

/** 兵营单栋每日产出征兵点（Lv.1=120 / Lv.5=350 / Lv.10=850 / Lv.15=1800 / Lv.20=3600，中间等级平滑插值取整） */
const BARRACKS_DAILY_RECRUIT_POINTS = [
  120, 165, 218, 279, 350,
  432, 524, 625, 734, 850,
  998, 1168, 1358, 1568, 1800,
  2096, 2424, 2784, 3176, 3600,
];

/** 兵营征兵点存储上限（10 日产出量） */
const BARRACKS_RECRUIT_POINT_CAP = BARRACKS_DAILY_RECRUIT_POINTS.map((daily) => daily * 10);

function barracksTierForLevel(level: number): TroopTier {
  if (level >= 12) return 4;
  if (level >= 8) return 3;
  if (level >= 4) return 2;
  return 1;
}

/** 校场训练速度提升%（Lv.1~20：1%→15%） */
const RALLY_TRAIN_SPEED_PCT = [
  1, 2, 2, 3, 4,
  5, 5, 6, 7, 8,
  8, 9, 10, 11, 11,
  12, 13, 14, 14, 15,
];

/** 校场全军驻防带兵上限加成%（Lv.1~20：1%→15%） */
const RALLY_TROOP_BONUS_PCT = [
  1, 2, 2, 3, 4,
  5, 5, 6, 7, 8,
  8, 9, 10, 11, 11,
  12, 13, 14, 14, 15,
];

const ACADEMY_MAX_TECH = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20];
const ACADEMY_SPEED_PCT = [
  0, 3, 7, 11, 15,
  18, 21, 24, 27, 30,
  34, 38, 42, 46, 50,
  56, 62, 68, 74, 80,
];

const WAREHOUSE_CAPACITY = [
  25000, 36000, 50000, 68000, 90000,
  118000, 150000, 188000, 232000, 280000,
  345000, 425000, 520000, 628000, 750000,
  920000, 1130000, 1380000, 1670000, 2000000,
];

const MARKET_LOSS_PCT = [
  25, 23, 21, 19, 18,
  17, 16, 15, 13, 12,
  11, 10, 9, 7, 6,
  5, 4, 3, 1, 0,
];

export const BUILDINGS: Record<BuildingId, BuildingConfig> = {
  mansion: {
    id: 'mansion',
    name: '官邸',
    shortName: '邸',
    category: 'core',
    description: '封地核心，限制其他建筑等级上限并提升本封地全部资源产量。',
    costMultiplier: 2.0,
    fixedPlotIndex: 0,
    maxLevel: 20,
    levels: makeFunctionalLevels(2.0, MANSION_CAP, MANSION_OUTPUT_BONUS_PCT),
  },
  builder: {
    id: 'builder',
    name: '建造司',
    shortName: '建',
    category: 'core',
    description: '提升本封地全部建筑施工速度（每级 +10%，满级 +200%）。',
    costMultiplier: 1.5,
    fixedPlotIndex: 1,
    maxLevel: 20,
    levels: makeFunctionalLevels(1.5, BUILDER_SPEED_PCT),
  },
  farm: {
    id: 'farm',
    name: '农田',
    shortName: '农',
    category: 'resource',
    description: '产出粮食，受所在城池肥沃度、临时水利与农耕科技加成。',
    costMultiplier: 1.0,
    maxLevel: 20,
    levels: makeResourceLevels(false),
  },
  lumber: {
    id: 'lumber',
    name: '伐木场',
    shortName: '木',
    category: 'resource',
    description: '产出木材，受所在城池森林度与伐木科技加成。',
    costMultiplier: 1.0,
    maxLevel: 20,
    levels: makeResourceLevels(false),
  },
  mine: {
    id: 'mine',
    name: '矿场',
    shortName: '矿',
    category: 'resource',
    description: '产出铁矿，受所在城池矿藏度与采矿科技加成。',
    costMultiplier: 1.0,
    maxLevel: 20,
    levels: makeResourceLevels(false),
  },
  house: {
    id: 'house',
    name: '民居',
    shortName: '民',
    category: 'resource',
    description: '产出铜钱，受所在城池安定度与税赋科技加成。',
    costMultiplier: 1.0,
    maxLevel: 20,
    levels: makeResourceLevels(true),
  },
  barracks: {
    id: 'barracks',
    name: '兵营',
    shortName: '兵',
    category: 'functional',
    description: 'Lv.4/8/12 分别解锁 2/3/4 级兵种，每日自动产出征兵点（120→3,600/日，上限 10 日产出）。',
    costMultiplier: 1.6,
    maxLevel: 20,
    levels: makeFunctionalLevels(
      1.6,
      BARRACKS_DAILY_RECRUIT_POINTS,
      BARRACKS_RECRUIT_POINT_CAP,
      barracksTierForLevel
    ),
  },
  rally_ground: {
    id: 'rally_ground',
    name: '校场',
    shortName: '校',
    category: 'functional',
    description: '提升本封地新兵训练速度（+1%→+15%）与全军驻防带兵上限加成（+1%→+15%）。',
    costMultiplier: 1.6,
    maxLevel: 20,
    levels: makeFunctionalLevels(1.6, RALLY_TRAIN_SPEED_PCT, RALLY_TROOP_BONUS_PCT),
  },
  academy: {
    id: 'academy',
    name: '书院',
    shortName: '书',
    category: 'functional',
    description: '决定可研发科技等级上限，并加速全部科技研发（+0%→+80%）。',
    costMultiplier: 1.8,
    maxLevel: 20,
    levels: makeFunctionalLevels(1.8, ACADEMY_MAX_TECH, ACADEMY_SPEED_PCT),
  },
  warehouse: {
    id: 'warehouse',
    name: '仓库',
    shortName: '仓',
    category: 'functional',
    description: '提升单类资源储藏上限（全封地汇总共用，单栋 25,000→2,000,000）。',
    costMultiplier: 1.2,
    maxLevel: 20,
    levels: makeFunctionalLevels(1.2, WAREHOUSE_CAPACITY),
  },
  market: {
    id: 'market',
    name: '市场',
    shortName: '市',
    category: 'functional',
    description: '降低粮/木/铁/铜资源自由互换损耗率（25%→0%，满级 1:1 互通）。',
    costMultiplier: 1.3,
    maxLevel: 20,
    levels: makeFunctionalLevels(1.3, MARKET_LOSS_PCT),
  },
};

export const BUILDING_LIST: BuildingConfig[] = [
  BUILDINGS.mansion,
  BUILDINGS.builder,
  BUILDINGS.farm,
  BUILDINGS.lumber,
  BUILDINGS.mine,
  BUILDINGS.house,
  BUILDINGS.barracks,
  BUILDINGS.rally_ground,
  BUILDINGS.academy,
  BUILDINGS.warehouse,
  BUILDINGS.market,
];

/** 封地 6 格荒地开垦黄金消耗（单封地全开累计 620 黄金） */
export const WASTELAND_GOLD_COSTS: readonly number[] = [20, 40, 70, 110, 160, 220];

/** 第 1~6 座封地解锁与迁城消耗表 */
export const FIEF_UNLOCK_ROWS: FiefUnlockRow[] = [
  {
    fiefIndex: 1,
    requiredTechLevel: 0,
    createCopper: 0,
    createFood: 0,
    relocateCopper: 5000,
    relocateFood: 5000,
  },
  {
    fiefIndex: 2,
    requiredTechLevel: 2,
    createCopper: 15000,
    createFood: 8000,
    relocateCopper: 8000,
    relocateFood: 8000,
  },
  {
    fiefIndex: 3,
    requiredTechLevel: 4,
    createCopper: 40000,
    createFood: 20000,
    relocateCopper: 12000,
    relocateFood: 12000,
  },
  {
    fiefIndex: 4,
    requiredTechLevel: 6,
    createCopper: 90000,
    createFood: 45000,
    relocateCopper: 18000,
    relocateFood: 18000,
  },
  {
    fiefIndex: 5,
    requiredTechLevel: 8,
    createCopper: 180000,
    createFood: 90000,
    relocateCopper: 25000,
    relocateFood: 25000,
  },
  {
    fiefIndex: 6,
    requiredTechLevel: 10,
    createCopper: 320000,
    createFood: 160000,
    relocateCopper: 35000,
    relocateFood: 35000,
  },
];

/** 封地布局常量 */
export const FIEF_PLOT_COUNT = 24;
export const FIEF_INITIAL_OPEN_PLOTS = 16;
export const FIEF_DEFAULT_BUILD_QUEUE = 2;
