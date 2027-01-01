import type { BattleGeneralSnapshot } from '../../types/combat';
import type { TroopCategory } from '../../types/config';
import type { GameState, GeneralState, MetaProfile } from '../../types/state';
import {
  CAREER_MASTERY_BONUS_PCT,
  PILL_DEFENSE_DEF_PCT,
  PILL_POWER_ATK_PCT,
  BEAST_SETS,
  TECHS,
  TROOPS,
} from '../../data';
import { computeEmpireModifiers, type EmpireModifiers } from './domesticAndCourt';
import { getEquipmentBonusSummary } from './equipAndGemEngine';

function getTroopCategoryTechBonusPct(state: GameState, category?: TroopCategory): number {
  if (!category) return 0;
  const techId =
    category === 'infantry'
      ? 'infantry_tech'
      : category === 'cavalry'
        ? 'cavalry_tech'
        : 'archer_tech';
  const lv = state.techs[techId] ?? 0;
  if (lv <= 0) return 0;
  const cfg = TECHS[techId];
  if (!cfg) return 0;
  const row = cfg.levels.find((r) => r.level === lv);
  return row ? row.totalBonus : lv * cfg.perLevelBonus;
}

function getCareerMasteryPct(general: GeneralState, category?: TroopCategory): number {
  if (!category) return 0;
  const matched = general.generalClass === 'all' || general.generalClass === category;
  if (!matched) return 0;
  return CAREER_MASTERY_BONUS_PCT[general.promotionTier] ?? 0;
}

/**
 * 构建大网格全自动战斗所需的武将属性快照（全部 `*Pct` 字段均为小数制，如 0.22 = +22%）。
 * 汇总维度：
 * - 兵科科技（步/骑/弓攻防血 +3%/级）
 * - 职业精通（0/1/2 转 = +10%/+22%/+38%）
 * - 开局天命与已占历史名城词缀
 * - 朝堂 13 席与爵位（已在 mods.allAtkPct / allDefPct / critPct / piercePct / battleGrainReducePct 中去重聚合）
 * - 大本营四大营（厚土/烈火/疾风/流水）与技法所 9 项（强攻/谋略/破甲/铁壁/抗谋/固守）
 * - 装备 / 宝石 / 四大神兽套装与相性共鸣
 * - 战前丹药（巨力丸 / 强固丸；补体丸已在带兵上限中计入）
 */
export function buildBattleGeneralSnapshot(
  state: GameState,
  general: GeneralState,
  mods: EmpireModifiers,
  meta?: MetaProfile,
): BattleGeneralSnapshot {
  const effectiveMods = mods ?? computeEmpireModifiers(state, meta);
  const eq = getEquipmentBonusSummary(state, general);
  const troop = general.troopTypeId ? TROOPS[general.troopTypeId] : undefined;
  const category = troop?.category;

  const techBonusPct = getTroopCategoryTechBonusPct(state, category);
  const masteryPct = getCareerMasteryPct(general, category);

  // 天命与名城兵种专项攻防加成
  let destinyAtkPct = 0;
  let destinyDefPct = 0;
  if (category === 'cavalry') {
    destinyAtkPct += effectiveMods.cavalryAtkPct + effectiveMods.cavInfAtkPct;
  } else if (category === 'infantry') {
    destinyAtkPct += effectiveMods.cavInfAtkPct;
    destinyDefPct += effectiveMods.infantryDefPct;
  } else if (category === 'archer') {
    destinyAtkPct += effectiveMods.archerAtkPct;
  }

  // 装备总览将物谋减伤平均，技能共鸣并入两种攻击；战斗须逐次分流。
  const gear = Object.values(general.equipmentIds).flatMap(id => id && state.equipment[id] ? [state.equipment[id]] : []);
  const affixes = gear.flatMap(item => item.affixes);
  const affix = (key: string) => affixes.reduce((n, af) => n + (af.key === key ? af.value : 0), 0);
  const initiative = gear.filter(item => item.setAffinity === 'white_tiger').length >= 2
    ? BEAST_SETS.white_tiger.twoPieceBonus.marchAndInitPct ?? 0 : 0;
  const skillBonus = eq.resonanceActive && eq.activeSet4Affinity
    ? BEAST_SETS[eq.activeSet4Affinity].resonanceBonus.skillDmgPct ?? 0 : 0;

  // 战前丹药（整场会战生效）
  const pillAtkPct = general.pills?.power ? PILL_POWER_ATK_PCT : 0;
  const pillDefPct = general.pills?.defense ? PILL_DEFENSE_DEF_PCT : 0;

  const isFirstBattle = general.battlesFought === 0;
  const firstBattleCrit = isFirstBattle ? effectiveMods.firstBattleCritPct : 0;

  const totalAtkPct =
    masteryPct +
    techBonusPct +
    effectiveMods.allAtkPct +
    destinyAtkPct +
    effectiveMods.campAtkPct - skillBonus;

  const totalDefPct =
    masteryPct +
    techBonusPct +
    effectiveMods.allDefPct +
    destinyDefPct +
    effectiveMods.campDefPct +
    pillDefPct;

  const totalHpPct =
    techBonusPct +
    (category === 'infantry' ? effectiveMods.campInfantryHpPct : 0) +
    eq.troopHpPct;

  const physical = affix('physReducePct'), strategy = affix('strategyReducePct');
  const commonReduction = eq.dmgReducePct - (physical + strategy) * 0.5;
  const reduction = (pct: number) => Math.min(65, Math.max(0, commonReduction + pct)) / 100;

  const totalGrainReducePct = Math.min(
    85,
    Math.max(0, effectiveMods.battleGrainReducePct + eq.battleGrainReducePct),
  );

  return {
    id: general.id,
    templateId: general.templateId,
    name: general.name,
    level: general.level,
    promotionTier: general.promotionTier,
    generalClass: general.generalClass,
    affinity: general.affinity,
    leadership: Math.min(100, general.leadership + eq.leadership),
    bravery: general.stats.bravery + eq.stats.bravery,
    toughness: general.stats.toughness + eq.stats.toughness,
    intellect: general.stats.intellect + eq.stats.intellect + effectiveMods.allIntellectFlat,
    agility: general.stats.agility + eq.stats.agility + effectiveMods.allAgilityFlat + effectiveMods.campAgilityFlat,
    initiativePct: initiative / 100,
    skillId: general.skillId,
    skillLevel: general.skillLevel,
    atkBonusPct: (totalAtkPct + effectiveMods.hqPhysAtkPct + eq.physDmgPct + pillAtkPct) / 100,
    strategyAtkBonusPct: (totalAtkPct + effectiveMods.hqStrategyDmgPct + eq.strategyDmgPct) / 100,
    skillAtkBonusPct: skillBonus / 100,
    critDmgBonusPct: affix('critDmgPct') / 100,
    defBonusPct: totalDefPct / 100,
    hpBonusPct: totalHpPct / 100,
    flatAtk: eq.flatAtk,
    flatDef: eq.flatDef,
    flatHp: eq.flatHp,
    bonusDmgPerTroopPower: eq.bonusDmg,
    critChancePct:
      (5 +
        effectiveMods.critPct +
        effectiveMods.campCritPierceFlatPct +
        eq.critPct +
        firstBattleCrit) /
      100,
    pierceChancePct:
      (5 + effectiveMods.piercePct + effectiveMods.campCritPierceFlatPct + eq.piercePct) / 100,
    dodgeChancePct: (eq.dodgePct + effectiveMods.hqDodgeCounterPct) / 100,
    skillProcBonusPct: (effectiveMods.activeSkillProcBonus + eq.skillProcPct) / 100,
    dmgReducePct: reduction(physical + effectiveMods.hqPhysReducePct),
    strategyReducePct: reduction(strategy + effectiveMods.hqStrategyReducePct),
    archerCritBonusPct: effectiveMods.archerCritPct / 100,
    strategyIgnoreDefPct: (eq.strategyIgnoreDefPct + effectiveMods.hqIgnoreDefPct) / 100,
    ignoreDefPct: effectiveMods.hqIgnoreDefPct / 100,
    firstTurnDmgPct: eq.firstTurnDmgPct / 100,
    postSkillCritPct: eq.postSkillCritPct / 100,
    killHealPct: eq.killHealPct / 100,
    frontlineRegenPct: eq.frontlineRegenPct / 100,
    counterDmgBonusPct: eq.counterDmgPct / 100,
    counterChanceBonusPct: effectiveMods.hqDodgeCounterPct / 100,
    battleGrainReducePct: totalGrainReducePct / 100,
    isFirstBattle,
    hasSet4Affinity: eq.activeSet4Affinity ?? undefined,
  };
}
