import type {
  HeadquartersCampConfig,
  HeadquartersCampId,
  HeadquartersTechConfig,
  HeadquartersTechId,
  ResourceBundle,
} from '../types/config';

/**
 * 大本营军府：四大强化营（厚土/烈火/疾风/流水 Lv.1~20，精确对齐文档 02 §3.1）
 */
export const HEADQUARTERS_CAMPS: Record<HeadquartersCampId, HeadquartersCampConfig> = {
  earth: {
    id: 'earth',
    name: '厚土营',
    description: '消化基建冗余木材与铁矿；每级全军防御 +2%、步兵生命 +2.5%（满级 +40% / +50%）。',
    maxLevel: 20,
    costResources: ['wood', 'iron', 'copper'],
    perLevel: {
      defPct: 2,
      infantryHpPct: 2.5,
    },
    costAnchors: [
      { level: 1, primary: 2000, secondary: 2000, copper: 1500 },
      { level: 10, primary: 45000, secondary: 45000, copper: 30000 },
      { level: 20, primary: 350000, secondary: 350000, copper: 200000 },
    ],
  },
  fire: {
    id: 'fire',
    name: '烈火营',
    description: '消化中后期铁矿与铜钱；每级全军攻击 +2%、暴击/破击率 +0.5%（满级 +40% / +10%）。',
    maxLevel: 20,
    costResources: ['iron', 'copper'],
    perLevel: {
      atkPct: 2,
      critPierceFlatPct: 0.5,
    },
    costAnchors: [
      { level: 1, primary: 2500, secondary: 0, copper: 2500 },
      { level: 10, primary: 55000, secondary: 0, copper: 55000 },
      { level: 20, primary: 420000, secondary: 0, copper: 420000 },
    ],
  },
  wind: {
    id: 'wind',
    name: '疾风营',
    description: '消化粮草与铜税；每级大地图行军速 +1.5%、全军敏捷 +1.5（满级 +30% / +30）。',
    maxLevel: 20,
    costResources: ['food', 'copper'],
    perLevel: {
      marchSpeedPct: 1.5,
      agilityFlat: 1.5,
    },
    costAnchors: [
      { level: 1, primary: 2500, secondary: 0, copper: 2500 },
      { level: 10, primary: 50000, secondary: 0, copper: 50000 },
      { level: 20, primary: 380000, secondary: 0, copper: 380000 },
    ],
  },
  water: {
    id: 'water',
    name: '流水营',
    description: '保障持久战后勤；每级伤兵转化 +1%、战场耗粮 -1.5%、全封地征兵点 +2%（满级 +20% / -30% / +40%）。',
    maxLevel: 20,
    costResources: ['food', 'wood'],
    perLevel: {
      woundedRatePct: 1,
      battleGrainReducePct: 1.5,
      recruitPointProdPct: 2,
    },
    costAnchors: [
      { level: 1, primary: 2000, secondary: 2000, copper: 0 },
      { level: 10, primary: 45000, secondary: 45000, copper: 0 },
      { level: 20, primary: 340000, secondary: 340000, copper: 0 },
    ],
  },
};

export const HEADQUARTERS_CAMP_LIST: HeadquartersCampConfig[] = [
  HEADQUARTERS_CAMPS.earth,
  HEADQUARTERS_CAMPS.fire,
  HEADQUARTERS_CAMPS.wind,
  HEADQUARTERS_CAMPS.water,
];

/**
 * 大本营军府：技法所 9 项高级军团技法（Lv.1~10，精确对齐文档 02 §3.2）
 */
export const HEADQUARTERS_TECHS: Record<HeadquartersTechId, HeadquartersTechConfig> = {
  // 攻击系
  strong_atk: {
    id: 'strong_atk',
    name: '强攻技法',
    group: 'attack',
    description: '每级全军物理攻击 +2%，满级 +20%。',
    maxLevel: 10,
    perLevel: { physAtkPct: 2 },
    meritCostBase: 400,
    copperCostBase: 5000,
    costGrowth: 1.55,
  },
  strategy_dmg: {
    id: 'strategy_dmg',
    name: '谋略技法',
    group: 'attack',
    description: '每级全军谋略技伤 +2%，满级 +20%。',
    maxLevel: 10,
    perLevel: { strategyDmgPct: 2 },
    meritCostBase: 400,
    copperCostBase: 5000,
    costGrowth: 1.55,
  },
  armor_pierce: {
    id: 'armor_pierce',
    name: '破甲技法',
    group: 'attack',
    description: '每级攻击无视敌方防御 +1.5%，满级 +15%。',
    maxLevel: 10,
    perLevel: { ignoreDefPct: 1.5 },
    meritCostBase: 450,
    copperCostBase: 5500,
    costGrowth: 1.55,
  },

  // 防御系
  iron_wall: {
    id: 'iron_wall',
    name: '铁壁技法',
    group: 'defense',
    description: '每级全军受物理伤害 -1.5%，满级 -15%。',
    maxLevel: 10,
    perLevel: { physReducePct: 1.5 },
    meritCostBase: 400,
    copperCostBase: 5000,
    costGrowth: 1.55,
  },
  resist_strategy: {
    id: 'resist_strategy',
    name: '抗谋技法',
    group: 'defense',
    description: '每级全军受谋略伤害 -1.5%，满级 -15%。',
    maxLevel: 10,
    perLevel: { strategyReducePct: 1.5 },
    meritCostBase: 400,
    copperCostBase: 5000,
    costGrowth: 1.55,
  },
  hold_fast: {
    id: 'hold_fast',
    name: '固守技法',
    group: 'defense',
    description: '每级闪避/反击触发率 +0.8%，满级 +8%。',
    maxLevel: 10,
    perLevel: { dodgeCounterPct: 0.8 },
    meritCostBase: 450,
    copperCostBase: 5500,
    costGrowth: 1.55,
  },

  // 通用系
  store_grain: {
    id: 'store_grain',
    name: '屯粮技法',
    group: 'general',
    description: '每级部队最大携粮回合上限 +1 回合（默认 25 → 满级 35 回合）。',
    maxLevel: 10,
    perLevel: { maxGrainTurnsFlat: 1 },
    meritCostBase: 350,
    copperCostBase: 4500,
    costGrowth: 1.5,
  },
  logistics: {
    id: 'logistics',
    name: '运筹技法',
    group: 'general',
    description: '每级城池间运粮效率 +5%，满级 +50%。',
    maxLevel: 10,
    perLevel: { convoyEfficiencyPct: 5 },
    meritCostBase: 350,
    copperCostBase: 4500,
    costGrowth: 1.5,
  },
  elite_troops: {
    id: 'elite_troops',
    name: '精锐技法',
    group: 'general',
    description: '每级全体武将带兵上限 +1.5%，满级 +15%。',
    maxLevel: 10,
    perLevel: { maxTroopsPct: 1.5 },
    meritCostBase: 450,
    copperCostBase: 6000,
    costGrowth: 1.55,
  },
};

export const HEADQUARTERS_TECH_LIST: HeadquartersTechConfig[] = [
  HEADQUARTERS_TECHS.strong_atk,
  HEADQUARTERS_TECHS.strategy_dmg,
  HEADQUARTERS_TECHS.armor_pierce,
  HEADQUARTERS_TECHS.iron_wall,
  HEADQUARTERS_TECHS.resist_strategy,
  HEADQUARTERS_TECHS.hold_fast,
  HEADQUARTERS_TECHS.store_grain,
  HEADQUARTERS_TECHS.logistics,
  HEADQUARTERS_TECHS.elite_troops,
];

function interpAnchorValue(
  anchors: Array<{ level: number; primary: number; secondary: number; copper: number }>,
  targetLevel: number,
  field: 'primary' | 'secondary' | 'copper'
): number {
  const exact = anchors.find((a) => a.level === targetLevel);
  if (exact) return exact[field];

  let lower = anchors[0];
  let upper = anchors[anchors.length - 1];
  for (let i = 0; i < anchors.length - 1; i++) {
    if (targetLevel >= anchors[i].level && targetLevel <= anchors[i + 1].level) {
      lower = anchors[i];
      upper = anchors[i + 1];
      break;
    }
  }

  const a = lower[field];
  const b = upper[field];
  if (a <= 0 || b <= 0) return 0;
  const span = upper.level - lower.level;
  const t = span === 0 ? 0 : (targetLevel - lower.level) / span;
  return Math.round(a * Math.pow(b / a, t));
}

/** 计算指定四大营升至目标等级（1~20）的单级资源消耗 */
export function getHeadquartersCampUpgradeCost(
  campId: HeadquartersCampId,
  targetLevel: number
): ResourceBundle {
  const camp = HEADQUARTERS_CAMPS[campId];
  const lv = Math.max(1, Math.min(camp.maxLevel, Math.floor(targetLevel)));
  const primary = interpAnchorValue(camp.costAnchors, lv, 'primary');
  const secondary = interpAnchorValue(camp.costAnchors, lv, 'secondary');
  const copper = interpAnchorValue(camp.costAnchors, lv, 'copper');

  switch (campId) {
    case 'earth':
      return { food: 0, wood: primary, iron: secondary, copper };
    case 'fire':
      return { food: 0, wood: 0, iron: primary, copper };
    case 'wind':
      return { food: primary, wood: 0, iron: 0, copper };
    case 'water':
      return { food: primary, wood: secondary, iron: 0, copper };
  }
}

/** 指定技法升至目标等级（1~10）的累计军功门槛和铜钱消耗。军功不扣除。 */
export function getHeadquartersTechUpgradeCost(
  techId: HeadquartersTechId,
  targetLevel: number
): { merit: number; copper: number } {
  const tech = HEADQUARTERS_TECHS[techId];
  const lv = Math.max(1, Math.min(tech.maxLevel, Math.floor(targetLevel)));
  const scale = Math.pow(lv, tech.costGrowth);
  return {
    merit: Math.round(tech.meritCostBase * scale),
    copper: Math.round(tech.copperCostBase * scale),
  };
}
