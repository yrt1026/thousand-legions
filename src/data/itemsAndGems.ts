import type {
  BeastAffinity,
  BeastSetConfig,
  EnhancementLevelConfig,
  EquipQuality,
  EquipSlot,
  GemConfig,
  GemType,
} from '../types/config';

export const FORGE_COST = 20;
export const FORGE_QUALITIES: readonly EquipQuality[] = ['white', 'green', 'blue', 'purple', 'set_purple', 'set_orange'];
export const FORGE_LEVELS = [
  { base: 1, condition: '开局', chances: [45, 35, 16, 4, 0, 0] },
  { base: 10, condition: '攻破首关', chances: [25, 40, 25, 9, 1, 0] },
  { base: 20, condition: '占领 1 座名城', chances: [10, 35, 35, 16, 4, 0] },
  { base: 30, condition: '占领 3 座名城', chances: [5, 20, 38, 27, 9, 1] },
  { base: 40, condition: '占领 6 座名城或皇城', chances: [0, 10, 35, 35, 17, 3] },
] as const;

/** 仅供旧版数据测试引用；新局强化无上限，不读取此表。 */
export const ENHANCEMENT_LEVELS: EnhancementLevelConfig[] = [
  { level: 1, emeryCost: 10, crystalCost: 2, copperCost: 2000, totalStatBonusPct: 10 },
  { level: 2, emeryCost: 20, crystalCost: 3, copperCost: 4000, totalStatBonusPct: 22 },
  { level: 3, emeryCost: 30, crystalCost: 4, copperCost: 7000, totalStatBonusPct: 36 },
  { level: 4, emeryCost: 40, crystalCost: 6, copperCost: 12000, totalStatBonusPct: 52 },
  { level: 5, emeryCost: 50, crystalCost: 8, copperCost: 18000, totalStatBonusPct: 70 },
  { level: 6, emeryCost: 70, crystalCost: 12, copperCost: 28000, totalStatBonusPct: 92 },
  { level: 7, emeryCost: 100, crystalCost: 16, copperCost: 42000, totalStatBonusPct: 118 },
  { level: 8, emeryCost: 150, crystalCost: 22, copperCost: 65000, totalStatBonusPct: 148 },
  { level: 9, emeryCost: 220, crystalCost: 30, copperCost: 95000, totalStatBonusPct: 182 },
  { level: 10, emeryCost: 300, crystalCost: 40, copperCost: 140000, totalStatBonusPct: 220 },
];

/** 10 大宝石 Lv.1~Lv.10 精确数值表（Lv.10 = Lv.1 × 2.5，与文档 04 第二节完全一致） */
export const GEMS: Record<GemType, GemConfig> = {
  bravery: {
    type: 'bravery',
    name: '勇武宝石',
    isPercent: false,
    roleHint: '物理猛将输出',
    values: [6, 7, 8, 9, 10, 11, 12, 13, 14, 15],
  },
  intellect: {
    type: 'intellect',
    name: '智谋宝石',
    isPercent: false,
    roleHint: '谋士触发率与法伤',
    values: [6, 7, 8, 9, 10, 11, 12, 13, 14, 15],
  },
  toughness: {
    type: 'toughness',
    name: '坚韧宝石',
    isPercent: false,
    roleHint: '前排肉盾防御',
    values: [6, 7, 8, 9, 10, 11, 12, 13, 14, 15],
  },
  agility: {
    type: 'agility',
    name: '敏捷宝石',
    isPercent: false,
    roleHint: '先手 / 貂蝉闪避 / 吕布触发',
    values: [6, 7, 8, 9, 10, 11, 12, 13, 14, 15],
  },
  attack: {
    type: 'attack',
    name: '攻击宝石',
    isPercent: false,
    roleHint: '单兵基础攻击面板',
    values: [12, 14, 16, 18, 20, 22, 24, 26, 28, 30],
  },
  damage: {
    type: 'damage',
    name: '伤害宝石',
    isPercent: false,
    roleHint: '推图 / 扫野额外直伤',
    values: [24, 28, 32, 36, 40, 44, 48, 52, 56, 60],
  },
  defense: {
    type: 'defense',
    name: '防御宝石',
    isPercent: false,
    roleHint: '降低单兵物理受击',
    values: [14, 16, 18, 21, 23, 26, 28, 30, 33, 35],
  },
  hp: {
    type: 'hp',
    name: '生命宝石',
    isPercent: false,
    roleHint: '提升单兵气血上限',
    values: [40, 47, 53, 60, 67, 73, 80, 87, 93, 100],
  },
  crit: {
    type: 'crit',
    name: '暴击宝石',
    isPercent: true,
    roleHint: '爆发秒杀核心',
    values: [2.0, 2.3, 2.7, 3.0, 3.3, 3.7, 4.0, 4.3, 4.7, 5.0],
  },
  pierce: {
    type: 'pierce',
    name: '破击宝石',
    isPercent: true,
    roleHint: '克制南蛮 / 皇城高防步兵',
    values: [2.4, 2.8, 3.2, 3.6, 4.0, 4.4, 4.8, 5.2, 5.6, 6.0],
  },
};

export const GEM_LIST: GemConfig[] = Object.values(GEMS);

/** 四大神兽套装与武将相性共鸣表（与文档 04 第三节完全一致） */
export const BEAST_SETS: Record<BeastAffinity, BeastSetConfig> = {
  azure_dragon: {
    affinity: 'azure_dragon',
    name: '青龙套装',
    twoPieceSummary: '勇武 +12，物理伤害 +10%',
    fourPieceSummary: '释放物理主动技能后，下回合暴击率 +25%，击杀目标恢复该营 10% 兵力',
    resonanceSummary: '全属性额外 +15%，破击 +8%',
    twoPieceBonus: {
      statKey: 'bravery',
      statVal: 12,
      physDmgPct: 10,
    },
    fourPieceBonus: {
      postSkillCritPct: 25,
      killHealPct: 10,
    },
    resonanceBonus: {
      allStatsPct: 15,
      piercePct: 8,
    },
  },
  white_tiger: {
    affinity: 'white_tiger',
    name: '白虎套装',
    twoPieceSummary: '敏捷 +12，行军与先手 +15%',
    fourPieceSummary: '战斗首回合全营伤害 +25%，闪避率 +10%',
    resonanceSummary: '全属性额外 +15%，敏捷再 +10',
    twoPieceBonus: {
      statKey: 'agility',
      statVal: 12,
      marchAndInitPct: 15,
    },
    fourPieceBonus: {
      firstTurnDmgPct: 25,
      dodgePct: 10,
    },
    resonanceBonus: {
      allStatsPct: 15,
      agilityFlat: 10,
    },
  },
  vermilion_bird: {
    affinity: 'vermilion_bird',
    name: '朱雀套装',
    twoPieceSummary: '智谋 +12，技能发动概率 +8%',
    fourPieceSummary: '谋略技能无视敌方 20% 防御，主动技能触发概率再 +8%',
    resonanceSummary: '全属性额外 +15%，技能伤害 +12%',
    twoPieceBonus: {
      statKey: 'intellect',
      statVal: 12,
      skillProcPct: 8,
    },
    fourPieceBonus: {
      strategyIgnoreDefPct: 20,
      skillProcPct: 8,
    },
    resonanceBonus: {
      allStatsPct: 15,
      skillDmgPct: 12,
    },
  },
  black_tortoise: {
    affinity: 'black_tortoise',
    name: '玄武套装',
    twoPieceSummary: '坚韧 +12，部队气血 +15%',
    fourPieceSummary: '受到伤害降低 15%，处于城防/前排时每回合自动回复 5% 伤兵',
    resonanceSummary: '全属性额外 +15%，反击伤害 +20%',
    twoPieceBonus: {
      statKey: 'toughness',
      statVal: 12,
      troopHpPct: 15,
    },
    fourPieceBonus: {
      dmgReducePct: 15,
      frontlineRegenPct: 5,
    },
    resonanceBonus: {
      allStatsPct: 15,
      counterDmgPct: 20,
    },
  },
};

export const BEAST_SET_LIST: BeastSetConfig[] = [
  BEAST_SETS.azure_dragon,
  BEAST_SETS.white_tiger,
  BEAST_SETS.vermilion_bird,
  BEAST_SETS.black_tortoise,
];

/** 装备品质倍率（相对同级白装） */
export const EQUIP_QUALITY_MULT: Record<EquipQuality, number> = {
  white: 1.0,
  green: 1.3,
  blue: 1.75,
  purple: 2.4,
  set_purple: 2.8,
  set_orange: 2.8,
};

/** 装备品质默认词条数与初始/最大宝石孔 */
export const EQUIP_QUALITY_META: Record<
  EquipQuality,
  { label: string; affixCount: number; maxSockets: number; colorHex: string }
> = {
  white: { label: '白装', affixCount: 0, maxSockets: 1, colorHex: '#d9d6cf' },
  green: { label: '绿装', affixCount: 1, maxSockets: 2, colorHex: '#62b36e' },
  blue: { label: '蓝装', affixCount: 2, maxSockets: 3, colorHex: '#5ca4e6' },
  purple: { label: '紫装', affixCount: 3, maxSockets: 4, colorHex: '#b37ce6' },
  set_purple: { label: '神兽紫套', affixCount: 3, maxSockets: 4, colorHex: '#c88cff' },
  set_orange: { label: '神兽橙套', affixCount: 3, maxSockets: 4, colorHex: '#f5a623' },
};

export const DARK_IRON_YIELD: Record<EquipQuality, number> = {
  white: 1, green: 2, blue: 4, purple: 8, set_purple: 12, set_orange: 16,
};
export const GEM_MERGE_PERCENT = [100, 100, 95, 90, 85, 80, 75, 70, 65] as const;

/** 仅旧版测试引用；本局分解只产玄铁。 */
export const DECOMPOSE_CRYSTAL_YIELD: Record<EquipQuality, number> = {
  white: 1,
  green: 2,
  blue: 3,
  purple: 4,
  set_purple: 5,
  set_orange: 6,
};

export interface EquipAffixDef {
  id: string;
  label: string;
  isPercent: boolean;
  minVal: number;
  maxVal: number;
}

/** 四部位可洗练附加词条池（与文档 04 第 1.1 节完全一致） */
export const EQUIP_AFFIX_POOL: Record<EquipSlot, EquipAffixDef[]> = {
  weapon: [
    { id: 'phys_atk_pct', label: '物理攻击', isPercent: true, minVal: 3, maxVal: 12 },
    { id: 'strategy_dmg_pct', label: '谋略伤害', isPercent: true, minVal: 3, maxVal: 12 },
    { id: 'crit_pct', label: '暴击率', isPercent: true, minVal: 2, maxVal: 8 },
    { id: 'pierce_pct', label: '破击率', isPercent: true, minVal: 2, maxVal: 10 },
    { id: 'skill_proc_pct', label: '技能触发率', isPercent: true, minVal: 2, maxVal: 7 },
  ],
  armor: [
    { id: 'phys_reduce_pct', label: '物理减伤', isPercent: true, minVal: 3, maxVal: 10 },
    { id: 'strategy_reduce_pct', label: '谋略减伤', isPercent: true, minVal: 3, maxVal: 10 },
    { id: 'leadership_flat', label: '统率', isPercent: false, minVal: 1, maxVal: 5 },
    { id: 'wounded_rate_pct', label: '伤兵转化率', isPercent: true, minVal: 3, maxVal: 10 },
  ],
  boots: [
    { id: 'initiative_flat', label: '先手值', isPercent: false, minVal: 4, maxVal: 16 },
    { id: 'dodge_pct', label: '闪避率', isPercent: true, minVal: 2, maxVal: 8 },
    { id: 'march_speed_pct', label: '大地图行军速度', isPercent: true, minVal: 3, maxVal: 12 },
  ],
  mount: [
    { id: 'max_troops_flat', label: '带兵量', isPercent: false, minVal: 40, maxVal: 220 },
    { id: 'all_stats_flat', label: '全属性', isPercent: false, minVal: 2, maxVal: 8 },
    { id: 'battleGrainReducePct', label: '战场耗粮降低', isPercent: true, minVal: 3, maxVal: 12 },
    { id: 'crit_dmg_pct', label: '暴击伤害', isPercent: true, minVal: 6, maxVal: 22 },
  ],
};
