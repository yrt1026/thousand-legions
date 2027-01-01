import type { ResourceBundle, TechConfig, TechId, TechLevelRow } from '../types/config';

function lerpRound(start: number, end: number, t: number, power = 1.65): number {
  return Math.round(start + (end - start) * Math.pow(t, power));
}

function buildTechLevels(
  maxLevel: number,
  minDays: number,
  maxDays: number,
  copperStart: number,
  copperEnd: number,
  bonusFn: (lv: number) => number,
  extraCostFn?: (lv: number, copper: number) => Partial<ResourceBundle>
): TechLevelRow[] {
  const rows: TechLevelRow[] = [];
  for (let lv = 1; lv <= maxLevel; lv++) {
    const t = maxLevel === 1 ? 1 : (lv - 1) / (maxLevel - 1);
    const copper = lerpRound(copperStart, copperEnd, t, 2.0);
    const days = Number((minDays + (maxDays - minDays) * Math.pow(t, 1.35)).toFixed(1));
    const extra = extraCostFn ? extraCostFn(lv, copper) : {};
    rows.push({
      level: lv,
      days,
      cost: {
        food: extra.food ?? 0,
        wood: extra.wood ?? 0,
        iron: extra.iron ?? 0,
        copper,
      },
      totalBonus: Number(bonusFn(lv).toFixed(2)),
    });
  }
  return rows;
}

export const TECHS: Record<TechId, TechConfig> = {
  fief_expansion: {
    id: 'fief_expansion',
    name: '列土封疆',
    description: '每 2 级封地上限 +1，满级 10 级额外解锁 +5 座封地。',
    maxLevel: 10,
    perLevelBonus: 0.5,
    unitLabel: '座',
    levels: buildTechLevels(10, 1.0, 8.0, 4000, 180000, (lv) => Math.floor(lv / 2)),
  },
  command: {
    id: 'command',
    name: '统兵术',
    description: '每级提升全体武将带兵上限 +2%，满级 +40%。',
    maxLevel: 20,
    perLevelBonus: 2,
    unitLabel: '%',
    levels: buildTechLevels(20, 0.5, 6.0, 1500, 160000, (lv) => lv * 2),
  },
  infantry_tech: {
    id: 'infantry_tech',
    name: '步兵科技',
    description: '每级提升步兵攻防血 +3%（满级 +60%），Lv.5/10/15 解锁 2/3/4 级步兵。',
    maxLevel: 20,
    perLevelBonus: 3,
    unitLabel: '%',
    levels: buildTechLevels(
      20,
      0.5,
      6.0,
      1200,
      140000,
      (lv) => lv * 3,
      (_lv, copper) => ({
        wood: Math.round(copper * 0.25),
        iron: Math.round(copper * 0.35),
      })
    ),
  },
  cavalry_tech: {
    id: 'cavalry_tech',
    name: '骑兵科技',
    description: '每级提升骑兵攻防血 +3%（满级 +60%），Lv.5/10/15 解锁 2/3/4 级骑兵。',
    maxLevel: 20,
    perLevelBonus: 3,
    unitLabel: '%',
    levels: buildTechLevels(
      20,
      0.5,
      6.0,
      1200,
      140000,
      (lv) => lv * 3,
      (_lv, copper) => ({
        food: Math.round(copper * 0.3),
        iron: Math.round(copper * 0.35),
      })
    ),
  },
  archer_tech: {
    id: 'archer_tech',
    name: '弓兵科技',
    description: '每级提升弓兵攻防血 +3%（满级 +60%），Lv.5/10/15 解锁 2/3/4 级弓兵。',
    maxLevel: 20,
    perLevelBonus: 3,
    unitLabel: '%',
    levels: buildTechLevels(
      20,
      0.5,
      6.0,
      1200,
      140000,
      (lv) => lv * 3,
      (_lv, copper) => ({
        wood: Math.round(copper * 0.35),
        iron: Math.round(copper * 0.2),
      })
    ),
  },
  forced_march: {
    id: 'forced_march',
    name: '急行军',
    description: '每级提升大地图行军速度 +2%，满级 +40%。',
    maxLevel: 20,
    perLevelBonus: 2,
    unitLabel: '%',
    levels: buildTechLevels(20, 0.4, 5.0, 1000, 100000, (lv) => lv * 2),
  },
  medicine: {
    id: 'medicine',
    name: '军医术',
    description: '每级提升战后伤兵转化率 +1.5%（叠加基础 30% 与流水营，封顶 75%）。',
    maxLevel: 20,
    perLevelBonus: 1.5,
    unitLabel: '%',
    levels: buildTechLevels(20, 0.4, 5.0, 1000, 100000, (lv) => lv * 1.5),
  },
  farming: {
    id: 'farming',
    name: '农耕',
    description: '每级提升全封地农田日产粮食 +3%，满级 +60%。',
    maxLevel: 20,
    perLevelBonus: 3,
    unitLabel: '%',
    levels: buildTechLevels(20, 0.4, 5.0, 800, 90000, (lv) => lv * 3),
  },
  logging: {
    id: 'logging',
    name: '伐木',
    description: '每级提升全封地伐木场日产木材 +3%，满级 +60%。',
    maxLevel: 20,
    perLevelBonus: 3,
    unitLabel: '%',
    levels: buildTechLevels(20, 0.4, 5.0, 800, 90000, (lv) => lv * 3),
  },
  mining: {
    id: 'mining',
    name: '采矿',
    description: '每级提升全封地矿场日产铁矿 +3%，满级 +60%。',
    maxLevel: 20,
    perLevelBonus: 3,
    unitLabel: '%',
    levels: buildTechLevels(20, 0.4, 5.0, 800, 90000, (lv) => lv * 3),
  },
  taxation: {
    id: 'taxation',
    name: '税赋',
    description: '每级提升全封地民居日产铜钱 +3%，满级 +60%。',
    maxLevel: 20,
    perLevelBonus: 3,
    unitLabel: '%',
    levels: buildTechLevels(20, 0.4, 5.0, 800, 90000, (lv) => lv * 3),
  },
};

export const TECH_LIST: TechConfig[] = [
  TECHS.fief_expansion,
  TECHS.command,
  TECHS.infantry_tech,
  TECHS.cavalry_tech,
  TECHS.archer_tech,
  TECHS.forced_march,
  TECHS.medicine,
  TECHS.farming,
  TECHS.logging,
  TECHS.mining,
  TECHS.taxation,
];
