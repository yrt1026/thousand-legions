import type {
  BuildingId,
  BuildingLevelRow,
  FourStats,
  GemType,
  GeneralTemplate,
  TechId,
  TechLevelRow,
} from '../types/config';
import { BUILDINGS } from './buildings';
import { GEMS } from './itemsAndGems';
import { TECHS } from './techs';
import { BLUE_TO_PURPLE_GROWTH_BONUS } from './generals';

export * from './destinies';
export * from './buildings';
export * from './techs';
export * from './courtAndNobility';
export * from './generals';
export * from './skills';
export * from './troops';
export * from './logistics';
export * from './headquarters';
export * from './mapConfigs';
export * from './itemsAndGems';
export * from './reincarnation';

/** 获取指定建筑某等级的配置行（level 自动夹逼至 1~maxLevel） */
export function getBuildingLevelRow(buildingId: BuildingId, level: number): BuildingLevelRow {
  const cfg = BUILDINGS[buildingId];
  const clamped = Math.max(1, Math.min(cfg.maxLevel, Math.floor(level)));
  return cfg.levels[clamped - 1];
}

/** 获取指定科技某等级的配置行（level 自动夹逼至 1~maxLevel） */
export function getTechLevelRow(techId: TechId, level: number): TechLevelRow {
  const cfg = TECHS[techId];
  const clamped = Math.max(1, Math.min(cfg.maxLevel, Math.floor(level)));
  return cfg.levels[clamped - 1];
}

/**
 * 武将单级升级所需经验公式（文档 03 第 1.2 节）
 * ExpToNext(L) = round(120 * L^2.05)
 */
export function getExpToNextLevel(level: number): number {
  const lv = Math.max(1, Math.floor(level));
  return Math.round(120 * Math.pow(lv, 2.05));
}

/**
 * 按线性/微超线性外推计算武将指定等级的四维裸面板值
 * - Lv.1 返回 baseStatsLv1
 * - Lv.40 返回 statsLv40
 * - Lv.40+ 按 Lv.1~40 平均每级成长外推
 * - promotedPurple 为 true 时（蓝将荣耀升紫）额外获得 +10% 成长加成
 */
export function getGeneralStatsAtLevel(
  template: GeneralTemplate,
  level: number,
  promotedPurple = false
): FourStats {
  const lv = Math.max(1, level);
  const progress = (lv - 1) / 39;
  const growthMult = promotedPurple ? 1 + BLUE_TO_PURPLE_GROWTH_BONUS : 1;

  const calc = (base: number, lv40: number): number => {
    const delta = (lv40 - base) * progress * growthMult;
    return Math.round(base + delta);
  };

  return {
    bravery: calc(template.baseStatsLv1.bravery, template.statsLv40.bravery),
    toughness: calc(template.baseStatsLv1.toughness, template.statsLv40.toughness),
    intellect: calc(template.baseStatsLv1.intellect, template.statsLv40.intellect),
    agility: calc(template.baseStatsLv1.agility, template.statsLv40.agility),
  };
}

/** 获取指定类型与等级（1~10）的宝石数值 */
export function getGemValue(gemType: GemType, level: number): number {
  const gem = GEMS[gemType];
  const clamped = Math.max(1, Math.min(10, Math.floor(level)));
  return gem.values[clamped - 1];
}
