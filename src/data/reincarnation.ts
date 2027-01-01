import type { AscensionLevelConfig, MetaTalentConfig, MetaTalentId } from '../types/config';

/** 6 大局外霸业永久天赋树（与文档 04 第 4.3 节完全一致） */
export const META_TALENTS: Record<MetaTalentId, MetaTalentConfig> = {
  hero_shrine: {
    id: 'hero_shrine',
    name: '英灵祠堂',
    maxLevel: 4,
    costs: [350, 700, 1200, 2000],
    description: '每级增加 1 个轮回名将带入/提取槽位（默认 2 → 满级 6 名）。',
    effectPerLevel: 1,
    unitLabel: '名',
  },
  armory_vault: {
    id: 'armory_vault',
    name: '神兵宝库',
    maxLevel: 4,
    costs: [300, 600, 1000, 1600],
    description: '每级增加 2 件轮回装备槽位（默认 4 → 满级 12 件）。',
    effectPerLevel: 2,
    unitLabel: '件',
  },
  treasury_legacy: {
    id: 'treasury_legacy',
    name: '国库传承',
    maxLevel: 5,
    costs: [250, 500, 850, 1300, 2000],
    description: '提升轮回黄金继承比例：50% → 60% → 70% → 85% → 100%。',
    effectPerLevel: 10,
    unitLabel: '%',
  },
  ancestor_reclaim: {
    id: 'ancestor_reclaim',
    name: '先祖拓荒',
    maxLevel: 3,
    costs: [400, 900, 1600],
    description: '每局初始国都封地自动免费开垦 1 / 2 / 3 格荒地。',
    effectPerLevel: 1,
    unitLabel: '格',
  },
  destiny_unseal: {
    id: 'destiny_unseal',
    name: '天命解封',
    maxLevel: 3,
    costs: [600, 1200, 2200],
    description: '解锁高周目限定神将觉醒形态池，并提升极品 4 孔神兽套装掉落率。',
    effectPerLevel: 1,
    unitLabel: '阶',
  },
  military_haste: {
    id: 'military_haste',
    name: '军略加速',
    maxLevel: 5,
    costs: [200, 400, 700, 1100, 1700],
    description: '全建筑施工与书院科技研发速度永久提升 +5% ~ +25%。',
    effectPerLevel: 5,
    unitLabel: '%',
  },
};

export const META_TALENT_LIST: MetaTalentConfig[] = [
  META_TALENTS.hero_shrine,
  META_TALENTS.armory_vault,
  META_TALENTS.treasury_legacy,
  META_TALENTS.ancestor_reclaim,
  META_TALENTS.destiny_unseal,
  META_TALENTS.military_haste,
];

/** 国库传承对应具体继承比例（Lv.0~5） */
export const TREASURY_LEGACY_RATES: readonly number[] = [0.5, 0.6, 0.7, 0.85, 1.0, 1.0];

/** 霸业难度 1~10 阶完整递增表（与文档 04 第 4.4 节完全一致） */
export const ASCENSION_LEVELS: AscensionLevelConfig[] = [
  {
    level: 1,
    name: '霸业 1 阶',
    troopMult: 1.0,
    cityStatMult: 1.0,
    dynastyPointMult: 1.0,
    maxGeneralLevel: 40,
    luoyangTeams: 45,
    zoneAffixCount: 0,
    featureSummary: '标准新手周目，熟悉封地征兵点、多城囤粮、全局敏捷战场与四大营节奏。',
  },
  {
    level: 2,
    name: '霸业 2 阶',
    troopMult: 1.15,
    cityStatMult: 1.1,
    dynastyPointMult: 1.25,
    maxGeneralLevel: 40,
    luoyangTeams: 45,
    zoneAffixCount: 0,
    featureSummary: '解锁橙色神将「神·周瑜」获取池；关隘起野怪额外获得 +10% 暴击/破击纯面板。',
  },
  {
    level: 3,
    name: '霸业 3 阶',
    troopMult: 1.3,
    cityStatMult: 1.2,
    dynastyPointMult: 1.5,
    maxGeneralLevel: 40,
    luoyangTeams: 45,
    zoneAffixCount: 1,
    featureSummary: '战区随机获得 1 条全局战区词缀（如野怪弓兵射程+1、野怪骑兵敏捷+15）。',
  },
  {
    level: 4,
    name: '霸业 4 阶',
    troopMult: 1.5,
    cityStatMult: 1.32,
    dynastyPointMult: 1.8,
    maxGeneralLevel: 50,
    luoyangTeams: 45,
    zoneAffixCount: 1,
    featureSummary: '武将等级上限开放至 Lv.50；历史名城野怪基础三围额外 +15%。',
  },
  {
    level: 5,
    name: '霸业 5 阶',
    troopMult: 1.75,
    cityStatMult: 1.45,
    dynastyPointMult: 2.2,
    maxGeneralLevel: 50,
    luoyangTeams: 60,
    zoneAffixCount: 1,
    featureSummary: '洛阳终极战增至 60 队 Lv.50 纯数值皇家重甲禁军。',
  },
  {
    level: 6,
    name: '霸业 6 阶',
    troopMult: 2.0,
    cityStatMult: 1.6,
    dynastyPointMult: 2.6,
    maxGeneralLevel: 50,
    luoyangTeams: 60,
    zoneAffixCount: 2,
    featureSummary: '每片战区叠加 2 条战区词缀；演义秘境掉落双倍轮回丹与高阶宝石。',
  },
  {
    level: 7,
    name: '霸业 7 阶',
    troopMult: 2.3,
    cityStatMult: 1.8,
    dynastyPointMult: 3.05,
    maxGeneralLevel: 50,
    luoyangTeams: 60,
    zoneAffixCount: 2,
    featureSummary: '战区双词缀强化；关外深区与秘境高阶宝石产出大幅提升。',
  },
  {
    level: 8,
    name: '霸业 8 阶',
    troopMult: 2.6,
    cityStatMult: 2.0,
    dynastyPointMult: 3.5,
    maxGeneralLevel: 50,
    luoyangTeams: 60,
    zoneAffixCount: 2,
    featureSummary: '名城纯数值野怪战力大幅强化，演义秘境稳定产出 5~6 级宝石。',
  },
  {
    level: 9,
    name: '霸业 9 阶',
    troopMult: 3.0,
    cityStatMult: 2.3,
    dynastyPointMult: 4.2,
    maxGeneralLevel: 60,
    luoyangTeams: 60,
    zoneAffixCount: 2,
    featureSummary: '终极天命试炼：武将上限开放至 Lv.60，全图名城由 Lv.55~60 极限纯数值精锐野怪军团驻守。',
  },
  {
    level: 10,
    name: '霸业 10 阶',
    troopMult: 3.6,
    cityStatMult: 2.7,
    dynastyPointMult: 5.0,
    maxGeneralLevel: 60,
    luoyangTeams: 60,
    zoneAffixCount: 2,
    featureSummary: '无上天命终极难度，考验极限轮回星、大本营满级四大营、10 级宝石与四大套装构筑。',
  },
];

export interface UnsealRule {
  id: 'blue_general' | 'purple_general' | 'orange_general' | 'purple_set_equip' | 'gem_4_6' | 'gem_7_10';
  label: string;
  conditionSummary: string;
  requiresInnerCleared?: number;
  requiresPassCleared?: number;
  requiresFamousCleared?: number;
  requiresMansionLevel?: number;
}

/** 轮回资产分阶段解封规则（防开局崩坏割草） */
export const UNSEAL_RULES: UnsealRule[] = [
  {
    id: 'blue_general',
    label: '轮回蓝将',
    conditionSummary: '攻克首座关内城（或官邸 Lv.5）解封',
    requiresInnerCleared: 1,
    requiresMansionLevel: 5,
  },
  {
    id: 'purple_general',
    label: '轮回紫将',
    conditionSummary: '攻克首座关隘（Ring 1）解封',
    requiresPassCleared: 1,
  },
  {
    id: 'orange_general',
    label: '轮回橙将',
    conditionSummary: '攻克首座历史名城（Ring 2）解封',
    requiresFamousCleared: 1,
  },
  {
    id: 'purple_set_equip',
    label: '紫装与神兽套装',
    conditionSummary: '绿/蓝装开局可用；紫装与神兽套装于破首座关隘后解封',
    requiresPassCleared: 1,
  },
  {
    id: 'gem_4_6',
    label: '4~6 级宝石',
    conditionSummary: '官邸达到 Lv.8 时解封',
    requiresMansionLevel: 8,
  },
  {
    id: 'gem_7_10',
    label: '7~10 级宝石',
    conditionSummary: '官邸达到 Lv.14 时解封',
    requiresMansionLevel: 14,
  },
];

export const REINCARNATION_CONSTANTS = {
  baseGeneralSlots: 2,
  baseEquipSlots: 4,
  maxReincarnationStars: 5,
  bonusPointsPerStar: 12,
  baseGoldInheritRate: 0.5,
  speedrunDeadlineDays: 150,
  speedrunBonusPerDay: 4,
  speedrunBonusCap: 300,
  baseDynastyPoints: 300,
  pointsPerCity: 8,
  pointsPerFamousCity: 35,
  fullClearBonus: 200,
} as const;
