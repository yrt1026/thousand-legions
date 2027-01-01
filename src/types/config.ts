// 方案一（Proposal v1）权威配置表类型契约 — 总控冻结，子 Agent 只读消费

export type ResourceType = 'food' | 'wood' | 'iron' | 'copper';

export interface ResourceBundle {
  food: number;
  wood: number;
  iron: number;
  copper: number;
}

export type DestinyId =
  | 'liang'
  | 'yang'
  | 'yi'
  | 'yu'
  | 'yong'
  | 'qing'
  | 'xu'
  | 'you'
  | 'ning';

export type MapSizeId = 'small' | 'medium' | 'large';

export type BiomeId =
  | 'longyou'
  | 'jiangdong'
  | 'nanzhong'
  | 'zhongyuan'
  | 'sizhou';

export type CityNodeKind =
  | 'capital'
  | 'inner'
  | 'pass'
  | 'outer'
  | 'famous'
  | 'luoyang';

export type BuildingId =
  | 'mansion'
  | 'builder'
  | 'farm'
  | 'lumber'
  | 'mine'
  | 'house'
  | 'barracks'
  | 'rally_ground'
  | 'academy'
  | 'warehouse'
  | 'market';

export type TechId =
  | 'fief_expansion'
  | 'command'
  | 'infantry_tech'
  | 'cavalry_tech'
  | 'archer_tech'
  | 'forced_march'
  | 'medicine'
  | 'farming'
  | 'logging'
  | 'mining'
  | 'taxation';

/** M1.5：仅保留步/骑/弓三大兵科（无攻城器械、无运输兵） */
export type TroopCategory = 'infantry' | 'cavalry' | 'archer';

/** M1.5：1~4 级（共 3×4 = 12 类兵） */
export type TroopTier = 1 | 2 | 3 | 4;

export type TroopTypeId =
  | 'infantry_1' | 'infantry_2' | 'infantry_3' | 'infantry_4'
  | 'cavalry_1' | 'cavalry_2' | 'cavalry_3' | 'cavalry_4'
  | 'archer_1' | 'archer_2' | 'archer_3' | 'archer_4';

export type GeneralQuality = 'white' | 'green' | 'blue' | 'purple' | 'orange';

export type GeneralClass = 'infantry' | 'cavalry' | 'archer' | 'all';

export type BeastAffinity = 'azure_dragon' | 'white_tiger' | 'vermilion_bird' | 'black_tortoise';

/** 战前索敌偏好：最近距离[默认] / 最高生命（兵力） / 最低生命（兵力） / 最高攻击 */
export type TargetPreference = 'nearest' | 'highest_troops' | 'lowest_troops' | 'highest_attack';

/** 大本营军府四大营（M2 完整 UI；M1.5 预留引擎钩子） */
export type HeadquartersCampId = 'earth' | 'fire' | 'wind' | 'water';

/** 技法所 9 项技法（M2 完整 UI；M1.5 预留引擎钩子） */
export type HeadquartersTechId =
  | 'strong_atk'
  | 'strategy_dmg'
  | 'armor_pierce'
  | 'iron_wall'
  | 'resist_strategy'
  | 'hold_fast'
  | 'store_grain'
  | 'logistics'
  | 'elite_troops';

export type GovernorPolicyId = 'patrol' | 'road' | 'irrigation' | 'commerce' | 'fortify';

export type CourtOfficeId =
  | 'chancellor'
  | 'grand_marshal'
  | 'situ'
  | 'sikong'
  | 'taichang'
  | 'censor'
  | 'sinong'
  | 'weiwei'
  | 'honglu'
  | 'tingwei'
  | 'shaofu'
  | 'vanguard_general'
  | 'campaign_general';

export type EquipSlot = 'weapon' | 'armor' | 'boots' | 'mount';

export type EquipQuality = 'white' | 'green' | 'blue' | 'purple' | 'set_purple' | 'set_orange';

export type GemType =
  | 'bravery'
  | 'intellect'
  | 'toughness'
  | 'agility'
  | 'attack'
  | 'damage'
  | 'defense'
  | 'hp'
  | 'crit'
  | 'pierce';

export type SkillId =
  | 'heaven_thunder'
  | 'spirit_fire'
  | 'peerless'
  | 'sweeping_slash'
  | 'counter_strike'
  | 'heaven_rain'
  | 'dragon_might'
  | 'roar'
  | 'benevolence'
  | 'balance_art'
  | 'chibi_fire'
  | 'linked_burn'
  | 'charm'
  | 'charge_cavalry'
  | 'fierce_assault'
  | 'sword_array'
  | 'hundred_paces'
  | 'divine_shot'
  | 'ancient_evil'
  | 'tiger_smash'
  | 'legacy_thunder'
  | 'chain_fire'
  | 'chaos_poison'
  | 'staunch_charge'
  | 'brocade_raid'
  | 'white_crossing'
  | 'green_sac'
  | 'yellow_sorcery'
  | 'twin_heroes'
  | 'basic_slash'
  | 'rumor'
  | 'joint_defense';

export type SecretRealmId =
  | 'julu'
  | 'hulao'
  | 'guandu'
  | 'changban'
  | 'chibi'
  | 'bazhentu';

export type FamousAffixId =
  | 'tiger_pass'
  | 'chengdu'
  | 'jianye'
  | 'xuchang'
  | 'wuwei'
  | 'jiangling'
  | 'xiangyang'
  | 'xiapi'
  | 'yecheng';

export type MetaTalentId =
  | 'hero_shrine'
  | 'armory_vault'
  | 'treasury_legacy'
  | 'ancestor_reclaim'
  | 'destiny_unseal'
  | 'military_haste';

export interface FourStats {
  bravery: number;
  toughness: number;
  intellect: number;
  agility: number;
}

export interface DestinyConfig {
  id: DestinyId;
  name: string;
  title: string;
  description: string;
  starterSummary: string;
  buildAdvice: string;
  modifiers: {
    cavalryAtkPct?: number;
    cavalryMarchSpeedPct?: number;
    archerAtkPct?: number;
    copperProdPct?: number;
    foodProdPct?: number;
    freeWastelandPlots?: number;
    techSpeedPct?: number;
    courtEffectPct?: number;
    extraCourtSlots?: number;
    infantryDefPct?: number;
    /** 全封地兵营征兵点产出加成（雍 +20%） */
    recruitPointProdPct?: number;
    /** 大本营疾风营升级成本减免（幽 -20%） */
    windCampCostReducePct?: number;
    marketZeroFee?: boolean;
    goldRewardPct?: number;
    tavernHighQualityMult?: number;
    captureRecruitBonus?: number;
    allAgilityFlat?: number;
    firstBattleCritPct?: number;
    infCavRecruitSpeedPct?: number;
    activeSkillProcBonus?: number;
    woundedRateBonus?: number;
  };
  starterGrant: {
    copper?: number;
    gold?: number;
    recruitTokens?: number;
    marrowPills?: number;
    marketInitialLevel?: number;
    bonusBlueInfantryGeneral?: boolean;
    /** 起家额外征兵点（幽 +1000） */
    initialRecruitPoints?: number;
    guaranteedMinMinePct?: number;
    guaranteedMinFertilityPct?: number;
  };
}

export interface BuildingLevelRow {
  level: number;
  buildDays: number;
  costWood: number;
  costIron: number;
  costCopper: number;
  /** 资源建筑每游戏日产出（100%城池属性下） */
  dailyOutput?: number;
  /** 功能建筑关键数值效果（随类型语义解释） */
  effectValue: number;
  /** 兵营/校场/书院等副效果（如日募上限、带兵加成%、研发提速%） */
  secondaryValue?: number;
  /** 兵营等解锁兵种阶位 */
  unlockedTier?: TroopTier;
}

export interface BuildingConfig {
  id: BuildingId;
  name: string;
  shortName: string;
  category: 'core' | 'resource' | 'functional';
  description: string;
  costMultiplier: number;
  fixedPlotIndex?: number;
  maxLevel: number;
  levels: BuildingLevelRow[];
}

export interface FiefUnlockRow {
  fiefIndex: number;
  requiredTechLevel: number;
  createCopper: number;
  createFood: number;
  relocateCopper: number;
  relocateFood: number;
}

export interface TechLevelRow {
  level: number;
  days: number;
  cost: ResourceBundle;
  totalBonus: number;
}

export interface TechConfig {
  id: TechId;
  name: string;
  description: string;
  maxLevel: number;
  perLevelBonus: number;
  unitLabel: string;
  levels: TechLevelRow[];
}

export interface CourtOfficeConfig {
  id: CourtOfficeId;
  slotIndex: number;
  name: string;
  unlockCityCount: number;
  primaryStat: keyof FourStats | 'leadership';
  effectSummary: string;
  ratePerStat: number;
  secondaryRatePerStat?: number;
  secondaryStatLabel?: string;
}

export interface GovernorPolicyConfig {
  id: GovernorPolicyId;
  name: string;
  targetAttr: 'stability' | 'traffic' | 'tempFertility' | 'tax' | 'defense';
  dailyCopperCost: number;
  maxAttrValue: number;
  description: string;
  fullEffectSummary: string;
}

export interface NobilityRankConfig {
  rank: number;
  name: string;
  requiredMerit: number;
  atkDefBonusPct: number;
  maxTroopsBonusPct: number;
  quarterlyReward: {
    copper: number;
    food: number;
    wood: number;
    iron: number;
    gold: number;
    emery?: number;
    marrowPills?: number;
    gemLevel?: number;
    notes?: string;
  };
}

export interface GeneralTemplate {
  id: string;
  name: string;
  quality: GeneralQuality;
  canPromotePurple?: boolean;
  generalClass: GeneralClass;
  leadership: number;
  affinity: BeastAffinity;
  baseStatsLv1: FourStats;
  statsLv40: FourStats;
  skillId: SkillId;
  obtainHint: string;
  isPoolOfficer?: boolean;
}

export type SkillTargetPattern =
  | 'self_3x3'
  | 'self_5x5'
  | 'target_3x3'
  | 'target_5x5'
  | 'front_3x3'
  | 'front_5x5'
  | 'line_3'
  | 'line_4'
  | 'line_5'
  | 'line_and_flank'
  | 'single'
  | 'multi_random'
  | 'lowest_def_backline'
  | 'adjacent_multi'
  | 'ally_3x3'
  | 'ally_5x5'
  | 'passive_self';

export interface SkillTierEffect {
  tier: 0 | 1 | 2;
  pattern: SkillTargetPattern;
  maxTargets: number;
  damageMultiplier: number;
  damageKind: 'physical' | 'strategy' | 'mixed' | 'heal' | 'buff' | 'passive';
  /** 特殊词条数值（全部配置化） */
  stunChance?: number;
  burnTurns?: number;
  burnRatio?: number;
  ignoreDefPct?: number;
  pierceBonus?: number;
  critBonus?: number;
  executeLowHpPct?: number;
  executeBonusDmgPct?: number;
  defShredPct?: number;
  defShredTurns?: number;
  atkShredPct?: number;
  atkShredTurns?: number;
  selfDodgeBonus?: number;
  allyDefBonusPct?: number;
  allyShieldPct?: number;
  allyBuffTurns?: number;
  dispelEnemyBuffs?: boolean;
  dispelBonusDmgPerBuff?: number;
  selfDefBonusPct?: number;
  selfHealPct?: number;
  rangeBonus?: number;
  passiveDamageReducePct?: number;
  counterProcBase?: number;
  counterDmgMult?: number;
  dodgeProcBase?: number;
  silenceChance?: number;
  skillProcShredPct?: number;
  chainSharePct?: number;
  poisonTurns?: number;
  poisonPct?: number;
  chaosChance?: number;
  lowHpBonusPer10Pct?: number;
  stealDefPct?: number;
  cleanseDebuffs?: number;
  guaranteedCritCount?: number;
  description: string;
}

export interface SkillConfig {
  id: SkillId;
  name: string;
  generalNames: string;
  troopLimit: TroopCategory | 'all' | 'inf_cav';
  kind: 'active' | 'passive';
  primaryStat: keyof FourStats | 'leadership';
  damageStat: keyof FourStats;
  baseProcChance: number;
  tiers: [SkillTierEffect, SkillTierEffect, SkillTierEffect];
}

export interface TroopConfig {
  id: TroopTypeId;
  name: string;
  category: TroopCategory;
  tier: TroopTier;
  requiredBarracksLevel: number;
  requiredTechId: TechId;
  requiredTechLevel: number;
  atk: number;
  def: number;
  hp: number;
  /** 战场每回合移动格数（步2/骑4/弓2） */
  gridMove: number;
  /** 攻击射程（步1/骑1/弓3=隔2格） */
  gridRange: number;
  /** 大地图行军速度系数 */
  marchSpeed: number;
  /** 单兵造价（粮/木/铁/铜） */
  cost: ResourceBundle;
  /** 招募 1 名该兵消耗的征兵点（1 / 1.5 / 2.2 / 3.2） */
  recruitPointCost: number;
  /** 战场每回合单兵耗粮（0.15 ~ 0.65） */
  battleGrainPerTroop: number;
}

/** 大本营军府·四大营配置（厚土 / 烈火 / 疾风 / 流水） */
export interface HeadquartersCampConfig {
  id: HeadquartersCampId;
  name: string;
  description: string;
  maxLevel: number;
  /** 主消耗资源倾向（用于 UI 展示） */
  costResources: Array<keyof ResourceBundle>;
  /** 每级全军增益（键名语义由 engine/economy/domesticAndCourt 聚合） */
  perLevel: {
    defPct?: number;
    infantryHpPct?: number;
    atkPct?: number;
    critPierceFlatPct?: number;
    marchSpeedPct?: number;
    agilityFlat?: number;
    woundedRatePct?: number;
    battleGrainReducePct?: number;
    recruitPointProdPct?: number;
  };
  /** Lv.1 / Lv.10 / Lv.20 单级升级资源消耗基准（中间等级平滑插值） */
  costAnchors: Array<{ level: number; primary: number; secondary: number; copper: number }>;
}

/** 大本营军府·技法所技法配置 */
export interface HeadquartersTechConfig {
  id: HeadquartersTechId;
  name: string;
  group: 'attack' | 'defense' | 'general';
  description: string;
  maxLevel: number;
  perLevel: {
    physAtkPct?: number;
    strategyDmgPct?: number;
    ignoreDefPct?: number;
    physReducePct?: number;
    strategyReducePct?: number;
    dodgeCounterPct?: number;
    maxGrainTurnsFlat?: number;
    convoyEfficiencyPct?: number;
    maxTroopsPct?: number;
  };
  /** 每级消耗：军功分 + 铜钱基准（第 N 级 = base × N^growth） */
  meritCostBase: number;
  copperCostBase: number;
  costGrowth: number;
}

export interface MapSizeConfig {
  id: MapSizeId;
  name: string;
  totalCities: number;
  innerCities: number;
  passCount: number;
  outerCities: number;
  famousCities: number;
  dynastyPointMult: number;
  recommendedHours: string;
}

export interface BiomeConfig {
  id: BiomeId;
  name: string;
  factionLabel: string;
  description: string;
  counterHint: string;
  colorHex: string;
  forestRange: [number, number];
  fertilityRange: [number, number];
  oreRange: [number, number];
  stabilityBase: number;
  trafficBase: number;
  troopWeights: Partial<Record<TroopCategory, number>>;
  extraDefensePct?: number;
  extraTroopCountMult?: number;
  troopsPerTeamMult?: number;
  monsterBraveryMult?: number;
  monsterToughnessMult?: number;
  monsterAgilityMult?: number;
}

export interface NeutralTierConfig {
  tier: number;
  name: string;
  /** 城防防御加成（%），直接转化为守军整体防御加成（+5% ~ +45%） */
  cityDefenseBonusPct: number;
  /** 纯数值野怪名称（如：乡野流寇、皇家重甲禁军） */
  monsterName: string;
  /** 纯数值野怪等级（Lv.5 ~ Lv.45） */
  monsterLevel: number;
  /** 纯数值野怪基础三围（勇武 / 坚韧 / 敏捷，无武将技能） */
  monsterStats: {
    bravery: number;
    toughness: number;
    agility: number;
  };
  /** 战场守军总队数（每支部队占 1 格） */
  teamCount: number;
  /** 单队平均兵力 */
  troopsPerTeam: number;
  troopTiers: TroopTier[];
  firstClearReward: ResourceBundle & {
    gold: number;
    emery?: number;
    marrowPills?: number;
    classBook1?: number;
    classBook2?: number;
    socketMid?: number;
    reincarnatePill?: number;
    reincarnateTalisman?: number;
    gemLevel?: number;
    equipQuality?: EquipQuality;
    setPiece?: boolean;
  };
}

export interface FamousCityAffixConfig {
  id: FamousAffixId;
  name: string;
  feature: string;
  globalEffectSummary: string;
  favoredGenerals: string[];
  bonuses: {
    cavInfAtkPct?: number;
    foodProdPct?: number;
    /** 战场每回合耗粮减免（成都 -20%） */
    battleGrainReducePct?: number;
    /** 全封地兵营征兵点产出加成（襄阳 +25%） */
    recruitPointProdPct?: number;
    /** 大本营四大营升级成本减免（邺城 -15%） */
    campsCostReducePct?: number;
    marchFoodCostPct?: number;
    copperProdPct?: number;
    archerCritPct?: number;
    techSpeedPct?: number;
    courtEffectPct?: number;
    ironProdPct?: number;
    cavalrySpeedPct?: number;
    globalMarchSpeedPct?: number;
    woundedRateBonus?: number;
    emeryCostReducePct?: number;
    recruitSpeedPct?: number;
    fiefCapBonus?: number;
    warehouseCapPct?: number;
    highTierCostReducePct?: number;
  };
}

export interface SecretRealmBossSpec {
  templateId: string;
  level: number;
  promotionTier: 0 | 1 | 2;
  troopTypeId: TroopTypeId;
  troopCount: number;
}

export interface SecretRealmGuardSpec {
  name: string;
  level: number;
  troopTypeId: TroopTypeId;
  teamCount: number;
  troopsPerTeam: number;
  stats: {
    bravery: number;
    toughness: number;
    agility: number;
  };
}

export interface SecretRealmConfig {
  id: SecretRealmId;
  name: string;
  tier: number;
  description: string;
  rewardSummary: string;
  maxArmies: number;
  weeklyHighDropCharges: number;
  biome: BiomeId;
  bosses: SecretRealmBossSpec[];
  guards: SecretRealmGuardSpec;
  firstClearHeroId?: string;
  requiresAsc2OrDestinyForHero?: boolean;
  bonusDrops?: {
    upgradeBlueprint?: number;
    recruitToken?: number;
    battlePills?: {
      power?: number;
      defense?: number;
      vitality?: number;
    };
  };
  drops: {
    emery: number;
    marrowPills: number;
    classBook1: number;
    classBook2: number;
    awakenScroll: number;
    reincarnatePill: number;
    reincarnateTalisman: number;
    gemLevel: number;
    equipQuality: EquipQuality;
    setPieceChance: number;
    crystalQuality: EquipQuality;
    crystalCount: number;
    socketLow: number;
    socketMid: number;
    socketHigh: number;
    expBookValue: number;
  };
}

export interface EnhancementLevelConfig {
  level: number;
  emeryCost: number;
  crystalCost: number;
  copperCost: number;
  totalStatBonusPct: number;
}

export interface GemConfig {
  type: GemType;
  name: string;
  isPercent: boolean;
  roleHint: string;
  values: [number, number, number, number, number, number, number, number, number, number];
}

export interface BeastSetConfig {
  affinity: BeastAffinity;
  name: string;
  twoPieceSummary: string;
  fourPieceSummary: string;
  resonanceSummary: string;
  twoPieceBonus: {
    statKey: keyof FourStats;
    statVal: number;
    physDmgPct?: number;
    marchAndInitPct?: number;
    skillProcPct?: number;
    troopHpPct?: number;
  };
  fourPieceBonus: {
    postSkillCritPct?: number;
    killHealPct?: number;
    firstTurnDmgPct?: number;
    dodgePct?: number;
    strategyIgnoreDefPct?: number;
    skillProcPct?: number;
    dmgReducePct?: number;
    frontlineRegenPct?: number;
  };
  resonanceBonus: {
    allStatsPct: number;
    piercePct?: number;
    agilityFlat?: number;
    skillDmgPct?: number;
    counterDmgPct?: number;
  };
}

export interface MetaTalentConfig {
  id: MetaTalentId;
  name: string;
  maxLevel: number;
  costs: number[];
  description: string;
  effectPerLevel: number;
  unitLabel: string;
}

export interface AscensionLevelConfig {
  level: number;
  name: string;
  troopMult: number;
  cityStatMult: number;
  dynastyPointMult: number;
  maxGeneralLevel: number;
  luoyangTeams: number;
  zoneAffixCount: number;
  featureSummary: string;
}
