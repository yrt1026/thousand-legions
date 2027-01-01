import {
  BOW_MELEE_PENALTY,
  COUNTER_MATRIX,
  SKILL_PROC_LEVEL_FACTOR,
  SKILL_PROC_MAX,
  SKILL_PROC_MIN,
  SKILL_PROC_STAT_FACTOR,
  TIER_SUPPRESS_MAX,
  TIER_SUPPRESS_MIN,
  TIER_SUPPRESS_PER_TIER,
  TROOPS,
} from '../../data';
import type { Values } from '../../m1/params';
import { basicStat } from '../../m1/troops';
import type { BattleUnitState } from '../../types/combat';
import type { TroopCategory, TroopTypeId } from '../../types/config';
import type { SeededRNG } from '../rng';

export {
  TIER_SUPPRESS_PER_TIER,
  TIER_SUPPRESS_MIN,
  TIER_SUPPRESS_MAX,
  SKILL_PROC_MIN,
  SKILL_PROC_MAX,
  SKILL_PROC_STAT_FACTOR,
  SKILL_PROC_LEVEL_FACTOR,
};

export const PIERCE_DEF_FACTOR = 0.55;
export const CRIT_DAMAGE_MULT = 1.65;
export const MITIGATION_DEF_WEIGHT = 0.85;
export const COUNT_DMG_EXPONENT = 0.88;
export const GEM_BONUS_EXPONENT = 0.6;
export const MAX_DODGE_CHANCE = 0.78;

export function clamp(value: number, min: number, max: number): number {
  if (value < min) return min;
  if (value > max) return max;
  return value;
}

/**
 * 兵种阶位压制系数：clamp(1 + 0.20 * (atkTier - defTier), 0.50, 1.60)
 */
export function calculateTierSuppress(atkTier: number, defTier: number): number {
  if (atkTier <= 0 || defTier <= 0) return 1.0;
  return clamp(1 + TIER_SUPPRESS_PER_TIER * (atkTier - defTier), TIER_SUPPRESS_MIN, TIER_SUPPRESS_MAX);
}

/**
 * 主动技能触发概率（小数制 0..1）：
 * clamp(baseProb + primaryStatValue * 0.0022 + skillLevel * 0.012 + bonusPct, 0.12, 0.75)
 */
export function calculateSkillProcChance(
  baseProb: number,
  primaryStatValue: number,
  skillLevel: number,
  bonusPct = 0, v?: Values,
): number {
  return clamp(
    baseProb + primaryStatValue * ((v?.['combat.procStat'] ?? 0.22) / 100) +
      skillLevel * ((v?.['combat.procLevel'] ?? 1.2) / 100) + bonusPct,
    (v?.['combat.procMin'] ?? 12) / 100,
    (v?.['combat.procMax'] ?? 75) / 100
  );
}

/** 步克骑 1.25 / 骑克弓 1.25 / 弓克步 1.25，逆向 0.85 */
export function getCounterMultiplier(atkCat: TroopCategory, defCat: TroopCategory): number {
  return COUNTER_MATRIX[atkCat]?.[defCat] ?? 1.0;
}

export function rollDamageVariance(rng: SeededRNG, v?: Values): number {
  return rng.nextFloat((v?.['combat.varianceMin'] ?? 95) / 100, (v?.['combat.varianceMax'] ?? 105) / 100);
}

/** 汇总单位当前全部 Buff / Debuff 的百分比修正 */
export function getBuffStatMods(unit: BattleUnitState): {
  atkModPct: number;
  damageModPct: number;
  defModPct: number;
  dodgeModPct: number;
  critModPct: number;
  skillProcModPct: number;
} {
  let atkModPct = 0;
  let damageModPct = 0;
  let defModPct = 0;
  let dodgeModPct = 0;
  let critModPct = 0;
  let skillProcModPct = 0;
  for (const buff of unit.buffs) {
    if (buff.atkModPct) atkModPct += buff.atkModPct;
    if (buff.damageModPct) damageModPct += buff.damageModPct;
    if (buff.defModPct) defModPct += buff.defModPct;
    if (buff.dodgeModPct) dodgeModPct += buff.dodgeModPct;
    if (buff.critModPct) critModPct += buff.critModPct;
    if (buff.skillProcModPct) skillProcModPct += buff.skillProcModPct;
  }
  return { atkModPct, damageModPct, defModPct, dodgeModPct, critModPct, skillProcModPct };
}

export function getUnitEffectiveSingleHp(unit: BattleUnitState): number {
  return Math.max(1, unit.singleHp * (1 + unit.stats.hpBonusPct) + unit.stats.flatHp);
}

/** 实时单兵有效攻击力（与 §6.1 UnitAtk 公式一致，供最高攻击目标偏好统一调用） */
export function computeUnitEffectiveAttack(unit: BattleUnitState, v?: Values): number {
  const mods = getBuffStatMods(unit);
  return Math.max(
    0,
    unit.baseAtk * (1 + basicStat(unit, v) / (v?.['combat.atkStat'] ?? 100) + unit.stats.atkBonusPct + mods.atkModPct) +
      unit.stats.flatAtk,
  );
}

export interface DamageCalcParams {
  rules?: Values;
  damageModPct?: number;
  attackerCategory: TroopCategory;
  attackerTier: number;
  attackerCount: number;
  baseAtk: number;
  /** 攻方主依赖属性：普攻/物伤为勇武，谋伤为智谋 */
  bravery: number;
  atkBonusPct: number;
  flatAtk?: number;

  defenderCategory: TroopCategory;
  defenderTier: number;
  defenderCount: number;
  baseDef: number;
  toughness: number;
  defBonusPct: number;
  flatDef?: number;
  defenderSingleHp: number;
  defenderDmgReducePct?: number;

  skillMult?: number;
  ignoreDefPct?: number;
  isPierce?: boolean;
  isCrit?: boolean;
  critDmgBonusPct?: number;
  gemBonusDmg?: number;
  distance?: number;
  /** 攻击方当前实时最大射程（未传时按基础数据表查表获取，严禁按兵种名写死分支） */
  attackerEffectiveRange?: number;
  isBasicAttack?: boolean;
  extraMultiplier?: number;
  /** 随机波动系数（默认 1.0；实战传 rollDamageVariance(rng)） */
  randRoll?: number;
}

export interface DamageCalcResult {
  unitAtk: number;
  unitDef: number;
  effectiveDef: number;
  mitigation: number;
  baseDamage: number;
  counterRate: number;
  tierSuppress: number;
  critMult: number;
  meleePenalty: number;
  gemBonusDamage: number;
  rawDamage: number;
  finalDamage: number;
  lostTroops: number;
}

/**
 * 严格实现校准版文档 03 §六伤害公式链：
 * - unitAtk = max(0, baseAtk * (1 + bravery/100 + atkBonusPct) + flatAtk)
 * - unitDef = max(0, baseDef * (1 + toughness/100 + defBonusPct) + flatDef)
 * - effectiveDef = max(0, (isPierce ? unitDef * 0.55 : unitDef) * (1 - clamp(ignoreDefPct, 0, 1)))
 * - mitigation = unitAtk / (unitAtk + 0.85 * effectiveDef)
 * - baseDamage = unitAtk * mitigation * attackerCount^0.88
 * - rawDamage = baseDamage * skillMult * counterRate * tierSuppress * critMult * meleePenalty * extraMultiplier + gemBonusDmg * attackerCount^0.6
 * - finalDamage = max(0, rawDamage * (1 - dmgReducePct) * randRoll)
 * - lostTroops = min(defenderCount, ceil(finalDamage / defenderSingleHp))
 */
export function calculateAttackDamage(params: DamageCalcParams): DamageCalcResult {
  const v = params.rules;
  const atkCount = Math.max(0, params.attackerCount);
  const defCount = Math.max(0, params.defenderCount);
  const flatAtk = params.flatAtk ?? 0;
  const flatDef = params.flatDef ?? 0;
  const skillMult = params.skillMult ?? 1.0;
  const ignoreDefPct = clamp(params.ignoreDefPct ?? 0, 0, 1);
  const gemBonusDmg = params.gemBonusDmg ?? 0;
  const extraMultiplier = params.extraMultiplier ?? 1.0;
  const dmgReducePct = clamp(params.defenderDmgReducePct ?? 0, 0, 0.85);
  const randRoll = params.randRoll ?? 1.0;

  const unitAtk = Math.max(0, params.baseAtk * (1 + params.bravery / (v?.['combat.atkStat'] ?? 100) + params.atkBonusPct) + flatAtk);
  const unitDef = Math.max(0, params.baseDef * (1 + params.toughness / (v?.['combat.defStat'] ?? 100) + params.defBonusPct) + flatDef);

  const pierceDef = params.isPierce ? unitDef * ((v?.['combat.pierceDef'] ?? 55) / 100) : unitDef;
  const effectiveDef = Math.max(0, pierceDef * (1 - ignoreDefPct));

  const denom = unitAtk + (v?.['combat.defWeight'] ?? MITIGATION_DEF_WEIGHT) * effectiveDef;
  const mitigation = denom > 0 ? unitAtk / denom : 0;

  const baseDamage = unitAtk * mitigation * Math.pow(atkCount, v?.['combat.exponent'] ?? COUNT_DMG_EXPONENT);

  const rate = v?.[`combat.vs.${params.attackerCategory}.${params.defenderCategory}`];
  const counterRate = rate === undefined ? getCounterMultiplier(params.attackerCategory, params.defenderCategory) : rate / 100;
  const tierSuppress = v ? 1 : calculateTierSuppress(params.attackerTier, params.defenderTier);
  const critMult = params.isCrit ? (v?.['combat.critDamage'] ?? 165) / 100 + (params.critDmgBonusPct ?? 0) : 1.0;

  const clampedTier = clamp(Math.round(params.attackerTier || 1), 1, 4);
  const fallbackTroopKey = `${params.attackerCategory}_${clampedTier}` as TroopTypeId;
  const effectiveRange =
    params.attackerEffectiveRange ?? (v ? v[`troop.${params.attackerCategory}.gridRange`] : TROOPS[fallbackTroopKey]?.gridRange) ?? 1;

  const meleePenalty =
    params.isBasicAttack !== false &&
    effectiveRange >= 2 &&
    params.distance !== undefined &&
    params.distance === 1
      ? (v?.['combat.melee'] ?? 80) / 100
      : 1.0;

  const gemBonusDamage = gemBonusDmg * Math.pow(atkCount, GEM_BONUS_EXPONENT);

  const rawDamage =
    baseDamage * skillMult * counterRate * tierSuppress * critMult * meleePenalty * extraMultiplier +
    gemBonusDamage;

  const finalDamage = Math.max(0, rawDamage * (1 + (params.damageModPct ?? 0)) * (1 - dmgReducePct) * randRoll);
  const effectiveSingleHp = Math.max(1, params.defenderSingleHp);
  const lostTroops =
    finalDamage <= 0 || defCount <= 0
      ? 0
      : Math.min(defCount, Math.ceil(finalDamage / effectiveSingleHp));

  return {
    unitAtk,
    unitDef,
    effectiveDef,
    mitigation,
    baseDamage,
    counterRate,
    tierSuppress,
    critMult,
    meleePenalty,
    gemBonusDamage,
    rawDamage,
    finalDamage,
    lostTroops,
  };
}
