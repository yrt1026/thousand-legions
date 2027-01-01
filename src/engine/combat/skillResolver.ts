import { SKILLS } from '../../data';
import type {
  ActiveBuff,
  BattleRules,
  BattleTargetResult,
  BattleTurnEvent,
  BattleUnitState,
  CityBattleSession,
  GridPos,
} from '../../types/combat';
import type { Values } from '../../m1/params';
import type { FourStats, SkillTierEffect } from '../../types/config';
import type { SeededRNG } from '../rng';
import { basicStat, defenseStat } from '../../m1/troops';
import { chebyshevDist, getAreaTiles, getPatternAreaMeta, posKey } from './battleGrid';
import {
  calculateAttackDamage,
  clamp,
  getBuffStatMods,
  getUnitEffectiveSingleHp,
  MAX_DODGE_CHANCE,
  rollDamageVariance,
} from './damageMath';

export function getStatValue(unit: BattleUnitState, statKey: keyof FourStats | 'leadership'): number {
  switch (statKey) {
    case 'bravery':
      return unit.stats.bravery;
    case 'toughness':
      return unit.stats.toughness;
    case 'intellect':
      return unit.stats.intellect;
    case 'agility':
      return unit.stats.agility;
    case 'leadership':
      return unit.stats.leadership;
  }
}

export function isSkillUsableByUnit(unit: BattleUnitState): boolean {
  if (!unit.stats.skillId) return false;
  const own = unit.stats.m4Hero?.skill;
  if (own) return own.effect === unit.stats.skillId && (own.troop === 'all' || own.troop === unit.category);
  const skill = SKILLS[unit.stats.skillId];
  if (!skill) return false;
  if (skill.troopLimit === 'all') return true;
  if (skill.troopLimit === 'inf_cav') {
    return unit.category === 'infantry' || unit.category === 'cavalry';
  }
  return unit.category === skill.troopLimit;
}

/**
 * 读取部队叠加基础属性、装备/坐骑/词缀快照与实时 Buff 后的当前有效移动格数（effectiveMove）
 */
export function getUnitEffectiveMove(unit: BattleUnitState): number {
  let buffMove = 0;
  for (const b of unit.buffs) {
    if (b.moveMod) buffMove += b.moveMod;
  }
  return Math.max(0, Math.floor(unit.gridMove + (unit.stats.moveBonus ?? 0) + buffMove + (unit.firstMoveBonus ?? 0)));
}

/**
 * 读取部队叠加基础属性、武将技能（如二转黄忠射程+1）、装备/坐骑/词缀快照与实时 Buff 后的当前最大射程（effectiveRange）
 */
export function getUnitEffectiveRange(unit: BattleUnitState): number {
  return getUnitSkillRange(unit) + (unit.basicRangeBonus ?? 0);
}

export function getUnitSkillRange(unit: BattleUnitState): number {
  let skillRangeBonus = 0;
  if (unit.stats.skillId && isSkillUsableByUnit(unit)) {
    const tier = SKILLS[unit.stats.skillId]?.tiers[unit.stats.promotionTier];
    if (tier?.rangeBonus) {
      skillRangeBonus += tier.rangeBonus;
    }
  }
  let buffRange = 0;
  for (const b of unit.buffs) {
    if (b.rangeMod) buffRange += b.rangeMod;
  }
  return Math.max(
    1,
    Math.floor(unit.gridRange + (unit.stats.rangeBonus ?? 0) + skillRangeBonus + buffRange),
  );
}

/** 被动闪避判定（含貂蝉【媚术】，全局总闪避封顶 0.78） */
export function checkPassiveDodge(defender: BattleUnitState, rng: SeededRNG, v?: Values): boolean {
  if (!defender.alive || defender.retreated || defender.waitingToEnter || defender.count <= 0) return false;
  const mods = getBuffStatMods(defender);
  let dodgeChance = defender.stats.dodgeChancePct + mods.dodgeModPct;

  if (defender.stats.skillId === 'charm') {
    const tier = SKILLS.charm?.tiers[defender.stats.promotionTier];
    const base = tier?.dodgeProcBase ?? 0.28;
    dodgeChance += base + defender.stats.agility * 0.0022 + defender.stats.intellect * 0.0008;
  }

  const cap = defender.stats.skillId === 'charm' && defender.stats.promotionTier === 1 ? 0.65 : (v?.['combat.dodgeCap'] ?? 78) / 100;
  const finalChance = clamp(dodgeChance, 0, cap);
  if (finalChance <= 0) return false;
  return rng.chance(finalChance);
}

/** 混合型沿用物理与谋略平均值。 */
function byDamageKind(kind: SkillTierEffect['damageKind'], physical: number, strategy = physical): number {
  if (kind === 'mixed') return (physical + strategy) * 0.5;
  return kind === 'strategy' ? strategy : physical;
}

export function getPassiveDamageReducePct(defender: BattleUnitState, kind: SkillTierEffect['damageKind'] = 'physical'): number {
  let reduce = byDamageKind(kind, defender.stats.dmgReducePct, defender.stats.strategyReducePct);
  if (defender.stats.skillId === 'ancient_evil' && isSkillUsableByUnit(defender)) {
    const tier = SKILLS.ancient_evil?.tiers[defender.stats.promotionTier];
    reduce += (tier?.passiveDamageReducePct ?? 18) / 100;
  }
  return clamp(reduce, 0, 0.85);
}

/** 原普攻与弱射共用攻防、暴击、破击和波动；不在此处派生被动。 */
export function basicDamage(session: CityBattleSession, unit: BattleUnitState, target: BattleUnitState, rng: SeededRNG) {
  const actorMods = getBuffStatMods(unit);
  const dist = chebyshevDist(unit.pos, target.pos);
  const effectiveRange = getUnitEffectiveRange(unit);
  const targetMods = getBuffStatMods(target);
  const archerCrit = unit.category === 'archer' ? unit.stats.archerCritBonusPct : 0;
  const critChance = clamp(unit.stats.critChancePct + actorMods.critModPct + archerCrit, 0, (session.m3Rules?.['combat.critCap'] ?? 95) / 100);
  const isCrit = rng.chance(critChance);
  const isPierce = rng.chance(clamp(unit.stats.pierceChancePct, 0, (session.m3Rules?.['combat.pierceCap'] ?? 95) / 100));
  const firstRoundMult = session.round === 1 ? 1 + unit.stats.firstTurnDmgPct : 1;

  const dmgResult = calculateAttackDamage({
    attackerCategory: unit.category,
    attackerTier: unit.tier,
    attackerCount: unit.count,
    baseAtk: unit.baseAtk,
    bravery: basicStat(unit, session.m3Rules),
    atkBonusPct: unit.stats.atkBonusPct + actorMods.atkModPct,
    damageModPct: actorMods.damageModPct,
    flatAtk: unit.stats.flatAtk,
    defenderCategory: target.category,
    defenderTier: target.tier,
    defenderCount: target.count,
    baseDef: target.baseDef,
    toughness: defenseStat(target, session.m3Rules),
    defBonusPct: target.stats.defBonusPct + targetMods.defModPct,
    flatDef: target.stats.flatDef,
    defenderSingleHp: getUnitEffectiveSingleHp(target),
    defenderDmgReducePct: getPassiveDamageReducePct(target),
    ignoreDefPct: unit.stats.ignoreDefPct,
    critDmgBonusPct: unit.stats.critDmgBonusPct,
    skillMult: (session.m3Rules?.['combat.basic'] ?? 100) / 100,
    isPierce,
    isCrit,
    gemBonusDmg: unit.stats.bonusDmgPerTroopPower,
    distance: dist,
    attackerEffectiveRange: effectiveRange,
    isBasicAttack: true,
    extraMultiplier: firstRoundMult,
    rules: session.m3Rules,
    randRoll: rollDamageVariance(rng, session.m3Rules),
  });

  return { isCrit, isPierce, damage: dmgResult.finalDamage };
}

/** 扣除护盾并结算实际兵力折损与击杀统计 */
export function applyDamageToUnit(
  defender: BattleUnitState,
  rawFinalDamage: number,
  attacker?: BattleUnitState,
  mode: 'normal' | 'reflection' | 'derived' = 'normal',
): { lostTroops: number; absorbedByShield: number; destroyed: boolean; damage: number } {
  if (attacker?.waitingToEnter || !defender.alive || defender.retreated || defender.waitingToEnter || defender.count <= 0) {
    return { lostTroops: 0, absorbedByShield: 0, destroyed: false, damage: 0 };
  }
  const singleHp = getUnitEffectiveSingleHp(defender);
  let remainingDmg = Math.max(0, rawFinalDamage);
  let absorbedByShield = 0;

  if (mode !== 'reflection' && remainingDmg > 0) {
    for (const buff of defender.buffs) {
      if (buff.shieldHp && buff.shieldHp > 0) {
        const take = Math.min(buff.shieldHp, remainingDmg);
        buff.shieldHp -= take;
        remainingDmg -= take;
        absorbedByShield += take;
        if (remainingDmg <= 0) break;
      }
    }
    defender.buffs = defender.buffs.filter(
      (b) => b.shieldHp === undefined || b.shieldHp > 0 || b.defModPct || b.atkModPct
    );
  }

  const lostTroops =
    remainingDmg <= 0 || defender.count <= 0
      ? 0
      : Math.min(defender.count, Math.ceil(remainingDmg / singleHp));

  const damage = Math.round(Math.min(remainingDmg, defender.count * singleHp));
  const destroyed = recordTroopLoss(defender, lostTroops, damage, attacker, mode === 'normal');
  return { lostTroops, absorbedByShield, destroyed, damage };
}

/** 毒和反弹绕盾；统一在实际减员处记账。 */
function recordTroopLoss(
  defender: BattleUnitState, lostTroops: number, damage: number, attacker?: BattleUnitState,
  allowKillHeal = true,
): boolean {
  defender.count -= lostTroops;
  if (defender.tactics && lostTroops) defender.tactics.losses = (defender.tactics.losses ?? 0) + lostTroops;
  defender.totalDamageTaken += damage;
  if (attacker && attacker.side !== defender.side) {
    attacker.totalDamageDealt += damage;
    attacker.totalKills += lostTroops;
  }

  const destroyed = defender.count <= 0;
  if (destroyed) {
    defender.count = 0;
    defender.alive = false;
    defender.lockedTargetUid = null;
  }

  // 青龙 4 件套：仅在敌队首次归零时触发
  if (allowKillHeal && destroyed && attacker && attacker.side !== defender.side && attacker.alive && !attacker.retreated && attacker.stats.killHealPct > 0) {
    const missing = Math.max(0, attacker.initialCount - attacker.count);
    const heal = Math.min(missing, Math.floor(attacker.initialCount * attacker.stats.killHealPct));
    if (heal > 0) {
      attacker.count = Math.min(attacker.initialCount, attacker.count + heal);
    }
  }

  return destroyed;
}

/**
 * 被动反击校验（曹操【反击】、典韦【古之恶来】）：
 * - 断粮瘫痪、已撤退或眩晕时不可反击
 * - 曹操触发时减免本次受击伤害（25% / 32% / 40%）
 * - 典韦二转反击回复自身已损兵力 8%
 * - 反击必中（无视闪避）
 */
export function checkPassiveCounter(
  defender: BattleUnitState,
  attacker: BattleUnitState,
  incomingDamage: number,
  rng: SeededRNG,
  round = 1,
  counterWhenStarved = false,
  counterDamage?: BattleRules['counterDamage'], v?: Values,
): { triggered: boolean; reducedDamage: number; counterEvent?: BattleTurnEvent; attackerDestroyed?: boolean } {
  if (
    !defender.alive ||
    defender.retreated ||
    (defender.starved && !counterWhenStarved) ||
    defender.waitingToEnter ||
    attacker.waitingToEnter ||
    !isSkillUsableByUnit(defender) ||
    !attacker.alive ||
    attacker.retreated ||
    defender.uid === attacker.uid
  ) {
    return { triggered: false, reducedDamage: incomingDamage };
  }

  const skillId = defender.stats.skillId;
  if (skillId !== 'counter_strike' && skillId !== 'ancient_evil') {
    return { triggered: false, reducedDamage: incomingDamage };
  }

  if (defender.buffs.some((b) => b.stunned)) {
    return { triggered: false, reducedDamage: incomingDamage };
  }

  const skill = SKILLS[skillId];
  const tier = skill?.tiers[defender.stats.promotionTier];
  if (!tier || !tier.counterProcBase || !tier.counterDmgMult) {
    return { triggered: false, reducedDamage: incomingDamage };
  }

  const rate = v?.['skill.counter_strike.proc'];
  const procChance = clamp((rate == null ? tier.counterProcBase : rate / 100) + (defender.stats.counterChanceBonusPct ?? 0),
    (v?.['skill.counter_strike.min'] ?? 12) / 100, (v?.['skill.counter_strike.max'] ?? 78) / 100);
  if (!rng.chance(procChance)) {
    return { triggered: false, reducedDamage: incomingDamage };
  }

  const reducedDamage =
    skillId === 'counter_strike' && tier.passiveDamageReducePct
      ? Math.max(0, incomingDamage * (1 - (v?.['skill.counter_strike.guard'] ?? tier.passiveDamageReducePct) / 100))
      : incomingDamage;

  const defMods = getBuffStatMods(defender);
  const atkMods = getBuffStatMods(attacker);
  const mult = v?.['skill.counter_strike.damage'];
  const counterMult = (mult == null ? tier.counterDmgMult : mult / 100) * (1 + (defender.stats.counterDmgBonusPct ?? 0));
  const dmgResult = calculateAttackDamage({
    attackerCategory: defender.category,
    attackerTier: defender.tier,
    attackerCount: defender.count,
    baseAtk: defender.baseAtk,
    bravery: getStatValue(defender, skill.damageStat),
    damageModPct: defMods.damageModPct,
    atkBonusPct: defender.stats.atkBonusPct + defMods.atkModPct + (defender.stats.skillAtkBonusPct ?? 0),
    ignoreDefPct: defender.stats.ignoreDefPct,
    extraMultiplier: round === 1 ? 1 + defender.stats.firstTurnDmgPct : 1,
    flatAtk: defender.stats.flatAtk,
    defenderCategory: attacker.category,
    defenderTier: attacker.tier,
    defenderCount: attacker.count,
    baseDef: attacker.baseDef,
    toughness: defenseStat(attacker, v),
    defBonusPct: attacker.stats.defBonusPct + atkMods.defModPct,
    flatDef: attacker.stats.flatDef,
    defenderSingleHp: getUnitEffectiveSingleHp(attacker),
    defenderDmgReducePct: getPassiveDamageReducePct(attacker),
    skillMult: counterMult,
    gemBonusDmg: defender.stats.bonusDmgPerTroopPower,
    isBasicAttack: false,
    rules: v, randRoll: rollDamageVariance(rng, v),
  });

  const raw = counterDamage?.(defender, dmgResult.finalDamage, attacker) ?? dmgResult.finalDamage;
  const { lostTroops, destroyed, damage } = applyDamageToUnit(attacker, raw, defender);

  let healed = 0;
  if (tier.selfHealPct && tier.selfHealPct > 0 && defender.alive) {
    const missing = Math.max(0, defender.initialCount - defender.count);
    healed = Math.floor(missing * (tier.selfHealPct / 100));
    if (healed > 0) {
      defender.count = Math.min(defender.initialCount, defender.count + healed);
    }
  }

  const counterEvent: BattleTurnEvent = {
    round,
    actorUid: defender.uid,
    actorName: defender.name,
    side: defender.side,
    action: 'counter',
    targetUids: [attacker.uid],
    targetPositions: [{ ...attacker.pos }],
    areaCenter: { ...attacker.pos },
    areaRadius: 0,
    skillId,
    skillName: skill.name,
    damage,
    killed: lostTroops,
    healed: healed > 0 ? healed : undefined,
    message: `${defender.name} 触发【${skill.name}】必中反击 ${attacker.name}，造成 ${damage} 伤害（斩杀 ${lostTroops}）${healed > 0 ? `并回复 ${healed} 兵力` : ''}${destroyed ? '，击溃敌队！' : ''}`,
  };

  return { triggered: true, reducedDamage, counterEvent, attackerDestroyed: destroyed };
}

/** 普攻与主动直伤走同一条浮点结算路径。反击、反弹和持续伤害不回到此处。 */
export function resolveDirectDamage(
  source: BattleUnitState, target: BattleUnitState, raw: number,
  rng: SeededRNG, round: number, rules: BattleRules | undefined,
  kind: 'attack' | 'skill', moved: boolean, hits: number,
) {
  const counter = checkPassiveCounter(target, source, raw, rng, round, rules?.counterWhenStarved, rules?.counterDamage, rules?.values);
  const damage = rules?.directDamage?.(source, target, counter.reducedDamage, kind, moved, hits);
  return { counter, applied: applyDamageToUnit(target, damage ?? counter.reducedDamage, source) };
}

/** M3 各笔盾按兵力取整，再折算为生命；到期独立于同名增防。 */
export function addBattleShield(target: BattleUnitState, name: string, round: number, amount: number, v: Values, atEnd = false) {
  const cap = v['strategy.shieldCap'] ?? 25;
  // 行动中生成的盾还要经历本轮末的递减；固守在本轮过期结算之后才生成。
  const turnsRemaining = (v['strategy.shieldTurns'] ?? 1) + (atEnd ? 0 : 1);
  const hp = getUnitEffectiveSingleHp(target);
  const held = target.buffs.reduce((n, buff) => n + (buff.shieldHp ?? 0), 0);
  const room = Math.floor((Math.floor(target.initialCount * cap / 100) * hp - held) / hp);
  const actual = Math.max(0, Math.min(room, Math.floor(amount)));
  if (actual > 0) target.buffs.push({
    id: `${name}_${round}_${target.uid}_${target.buffs.length}`, name, kind: 'buff',
    shieldHp: actual * hp, turnsRemaining,
  });
  return actual;
}

function addOrReplaceBuff(unit: BattleUnitState, buff: ActiveBuff): void {
  const existingIdx = unit.buffs.findIndex((b) => b.name === buff.name && b.kind === buff.kind);
  if (existingIdx >= 0) {
    unit.buffs[existingIdx] = buff;
  } else {
    unit.buffs.push(buff);
  }
}

function dispelPositiveBuffs(unit: BattleUnitState): number {
  const before = unit.buffs.length;
  unit.buffs = unit.buffs.filter((b) => b.kind !== 'buff');
  return before - unit.buffs.length;
}

function stripShields(unit: BattleUnitState): number {
  let stripped = 0;
  for (const buff of unit.buffs) {
    if (buff.shieldHp && buff.shieldHp > 0) {
      stripped += buff.shieldHp;
      buff.shieldHp = 0;
    }
  }
  unit.buffs = unit.buffs.filter(
    (b) => b.shieldHp === undefined || b.shieldHp > 0 || b.defModPct || b.atkModPct
  );
  return stripped;
}

function cleanseDebuffs(unit: BattleUnitState, count: number): number {
  let removed = 0;
  unit.buffs = unit.buffs.filter((b) => {
    if (b.kind === 'debuff' && removed < count) {
      removed += 1;
      return false;
    }
    return true;
  });
  return removed;
}

function compareUid(a: BattleUnitState, b: BattleUnitState): number {
  return a.uid < b.uid ? -1 : a.uid > b.uid ? 1 : 0;
}

/** 权重按原始战斗序号读取，等权仍走原洗牌，保留 M3 的随机进度。 */
function drawTargets(session: CityBattleSession, caster: BattleUnitState, candidates: BattleUnitState[],
  count: number, rng: SeededRNG, trace: Pick<BattleTurnEvent, 'targetDraw'>, allies?: BattleUnitState[]) {
  const skill = caster.stats.m4Hero?.skill;
  if (!skill || !session.m3Rules) return rng.shuffle(candidates).slice(0, count);
  const order = allies ?? session.units.filter(t=>t.side !== caster.side);
  const pool = candidates.map(t => {
    const slot = order.indexOf(t) + 1;
    return { slot, uid:t.uid, weight:session.m3Rules![`combat.target.${skill.effect}.${slot}`] ?? 1 };
  });
  const available = pool.filter(x=>x.weight > 0);
  const picks: number[] = [];
  if (available.length && available.every(x=>x.weight === available[0].weight)) {
    picks.push(...rng.shuffle(available).slice(0,count).map(x=>x.slot));
  } else {
    while (picks.length < count && available.length) {
      // 在 [0,1) 比较，不把随机值乘回可能小到次正规的总权重。
      const total = available.reduce((sum, x) => sum + x.weight, 0);
      const roll = rng.next();
      let cumulative = 0;
      const index = available.findIndex(x => roll < (cumulative += x.weight) / total);
      if (index < 0) throw new Error('战斗目标权重无效');
      picks.push(available.splice(index,1)[0].slot);
    }
  }
  trace.targetDraw = { pool, picks };
  return picks.map(slot=>order[slot-1]);
}

function selectSkillTargets(
  session: CityBattleSession,
  caster: BattleUnitState,
  targetPos: GridPos,
  tier: SkillTierEffect,
  forAllies: boolean,
  rng: SeededRNG,
  trace: Pick<BattleTurnEvent, 'targetDraw'>,
): BattleUnitState[] {
  const pool = session.units.filter((u) => {
    if (!u.alive || u.retreated || u.waitingToEnter || u.count <= 0) return false;
    return forAllies ? u.side === caster.side : u.side !== caster.side;
  });

  if (pool.length === 0) return [];

  if (tier.pattern === 'single') {
    const exact = pool.find((u) => u.pos.col === targetPos.col && u.pos.row === targetPos.row);
    return exact ? [exact] : [];
  }

  if (tier.pattern === 'multi_random') {
    const range = getUnitSkillRange(caster);
    const inRange = pool.filter((u) => chebyshevDist(caster.pos, u.pos) <= range);
    if (inRange.length === 0) return [];
    const ordered = inRange.slice().sort(compareUid);
    return drawTargets(session, caster, ordered, tier.maxTargets, rng, trace);
  }

  if (tier.pattern === 'lowest_def_backline') {
    const range = getUnitSkillRange(caster);
    const defense = (u: BattleUnitState) => Math.max(0, u.baseDef *
      (1 + u.stats.toughness / 100 + u.stats.defBonusPct + getBuffStatMods(u).defModPct) + u.stats.flatDef);
    return pool.filter(u => chebyshevDist(caster.pos, u.pos) <= range)
      .sort((a, b) => defense(a) - defense(b) || compareUid(a, b)).slice(0, tier.maxTargets);
  }

  const areaTiles = getAreaTiles(tier.pattern, caster.pos, targetPos, session.cols, session.rows,
    session.m3Rules?.[`skill.${caster.stats.m4Hero?.skill.id ?? caster.stats.skillId}.radius`]);
  const tileSet = new Set(areaTiles.map((t) => posKey(t)));
  // 强袭二转保留穿透直线，同时扫荡目标周边，重叠格只命中一次。
  if (caster.stats.skillId === 'fierce_assault' && tier.tier === 2) {
    for (const p of getAreaTiles('line_4', caster.pos, targetPos, session.cols, session.rows)) tileSet.add(posKey(p));
  }
  const inArea = pool.filter((u) => tileSet.has(posKey(u.pos)));

  if (inArea.length === 0) return [];

  inArea.sort((a, b) => {
    const aExact = a.pos.col === targetPos.col && a.pos.row === targetPos.row ? 0 : 1;
    const bExact = b.pos.col === targetPos.col && b.pos.row === targetPos.row ? 0 : 1;
    if (aExact !== bExact) return aExact - bExact;
    const da = chebyshevDist(a.pos, targetPos);
    const db = chebyshevDist(b.pos, targetPos);
    return da !== db ? da - db : compareUid(a, b);
  });

  if (inArea.length > tier.maxTargets) {
    const first = inArea[0];
    const rest = drawTargets(session, caster, inArea.slice(1), Math.max(0, tier.maxTargets - 1), rng, trace,
      forAllies ? pool.filter(t => tileSet.has(posKey(t.pos))) : undefined);
    return [first, ...rest];
  }

  return inArea;
}

/**
 * 完整结算全部 32 项技能 0/1/2 转效果（直接按 24×16 / 32×22 大网格区域筛选目标）。
 */
export function resolveSkillCast(
  session: CityBattleSession,
  caster: BattleUnitState,
  targetPos: GridPos,
  rng: SeededRNG,
  rules?: BattleRules,
  moved = false,
  trace: Pick<BattleTurnEvent, 'targetDraw' | 'attemptedSkill' | 'procChance'> = {},
): BattleTurnEvent[] {
  const events: BattleTurnEvent[] = [];
  if (!caster.stats.skillId) return events;
  const own = caster.stats.m4Hero?.skill;
  const template = SKILLS[caster.stats.skillId];
  const skill = own ? { ...template, name: own.name } : template;
  if (!skill || skill.kind !== 'active' || !isSkillUsableByUnit(caster) || !caster.alive ||
      caster.retreated || caster.starved || caster.waitingToEnter || caster.count <= 0 ||
      chebyshevDist(caster.pos, targetPos) > getUnitSkillRange(caster)) {
    return events;
  }

  const v = session.m3Rules;
  const base = skill.tiers[caster.stats.promotionTier];
  const prefix = `skill.${own?.id ?? skill.id}.`;
  const tier: SkillTierEffect = v ? {
    ...base, maxTargets: v[prefix + 'targets'] ?? base.maxTargets,
    damageMultiplier: (v[prefix + 'damage'] ?? base.damageMultiplier * 100) / 100,
    atkShredPct: v[prefix + 'shred'] ?? base.atkShredPct,
    atkShredTurns: v[prefix + 'turns'] ?? base.atkShredTurns,
    stunChance: (v[prefix + 'stun'] ?? (base.stunChance ?? 0) * 100) / 100,
    selfHealPct: v[prefix + 'heal'] ?? base.selfHealPct,
    allyDefBonusPct: v[prefix + 'def'] ?? base.allyDefBonusPct,
    allyShieldPct: v[prefix + 'shield'] ?? base.allyShieldPct,
    allyBuffTurns: v[prefix + 'turns'] ?? base.allyBuffTurns,
  } : base;
  // 以施法者和当前回合定位本次施法，不共享可被预演或其它战场推进的计数器。
  let seq = 0;
  const nextBuffId = (prefix: string) => `${prefix}_${caster.uid}_${session.round}_${seq++}`;
  if (tier.damageKind === 'buff') targetPos = caster.pos;
  // 百步穿杨从射程内随机选队；长局展示实际箭靶，不能标成目标周围 5×5。
  const area = rules && tier.pattern === 'multi_random' ? {} : getPatternAreaMeta(
    tier.pattern,
    caster.pos,
    targetPos,
    session.cols,
    session.rows, v?.[prefix + 'radius'],
  );

  // 自身增益附加（龙威二转、剑阵一转、虎痴重击等）
  if (tier.selfDodgeBonus && tier.selfDodgeBonus > 0) {
    addOrReplaceBuff(caster, {
      id: nextBuffId('self_dodge'),
      name: `${skill.name}·身法`,
      kind: 'buff',
      turnsRemaining: 2,
      dodgeModPct: tier.selfDodgeBonus / 100,
    });
  }
  if (tier.selfDefBonusPct && tier.selfDefBonusPct > 0) {
    addOrReplaceBuff(caster, {
      id: nextBuffId('self_def'),
      name: `${skill.name}·固守`,
      kind: 'buff',
      turnsRemaining: 2,
      defModPct: tier.selfDefBonusPct / 100,
    });
  }

  // 治疗 / 友军增益技能（刘备 仁德、华佗 青囊济世、绿将 联防）
  if (tier.damageKind === 'heal' || tier.damageKind === 'buff') {
    const allies = selectSkillTargets(session, caster, targetPos, tier, true, rng, trace);
    if (allies.length === 0) return events;

    const touchedUids: string[] = [];
    const touchedPositions: GridPos[] = [];
    const results: BattleTargetResult[] = [];
    let totalHealed = 0;

    for (const ally of allies) {
      touchedUids.push(ally.uid);
      touchedPositions.push({ ...ally.pos });
      const result: BattleTargetResult = { uid: ally.uid };

      if (tier.selfHealPct && tier.selfHealPct > 0) {
        const missing = Math.max(0, ally.initialCount - ally.count);
        const heal = rules?.healing?.(caster, ally, missing, tier.selfHealPct)
          ?? Math.floor(missing * (tier.selfHealPct / 100));
        result.healed = heal;
        if (heal > 0) {
          ally.count = Math.min(ally.initialCount, ally.count + heal);
          totalHealed += heal;
        }
      }

      if (tier.cleanseDebuffs && tier.cleanseDebuffs > 0) {
        cleanseDebuffs(ally, tier.cleanseDebuffs);
      }

      if (tier.allyDefBonusPct || tier.allyShieldPct) {
        const singleHp = getUnitEffectiveSingleHp(ally);
        const shieldHp = !v && tier.allyShieldPct
          ? Math.round(ally.maxCount * singleHp * (tier.allyShieldPct / 100))
          : undefined;
        result.shieldHp = shieldHp;
        result.defModPct = tier.allyDefBonusPct ? tier.allyDefBonusPct / 100 : undefined;
        addOrReplaceBuff(ally, {
          id: nextBuffId('ally_buff'),
          name: skill.name,
          kind: 'buff',
          turnsRemaining: tier.allyBuffTurns ?? 2,
          defModPct: result.defModPct,
          shieldHp,
        });
        if (v && tier.allyShieldPct) {
          result.shieldHp = addBattleShield(ally, `${skill.name}·护盾`, session.round,
            ally.initialCount * tier.allyShieldPct / 100, v) * singleHp;
        }
      }
      if (rules) results.push(result);
    }

    events.push({
      round: session.round,
      actorUid: caster.uid,
      actorName: caster.name,
      side: caster.side,
      action: tier.damageKind === 'heal' ? 'heal' : 'buff',
      ...trace,
      targetUids: touchedUids,
      targetPositions: touchedPositions,
      ...(rules && { targetResults: results }),
      ...area,
      skillId: skill.id,
      skillName: skill.name,
      healed: totalHealed > 0 ? totalHealed : undefined,
      message: `${caster.name} 施放【${skill.name}】惠及 ${allies.length} 支友军${totalHealed > 0 ? `，救治伤兵 ${totalHealed}` : ''}`,
    });

    return events;
  }

  // 伤害 / 减益 / 驱散技能
  const targets = selectSkillTargets(session, caster, targetPos, tier, false, rng, trace);
  if (targets.length === 0) return events;

  const casterMods = getBuffStatMods(caster);
  const castCount = caster.count; // M3 已发动的范围技不能被首目标反应截断。
  let totalDamage = 0;
  let totalKilled = 0;
  let anyCrit = false;
  let anyPierce = false;
  const hitUids: string[] = [];
  const hitPositions: GridPos[] = [];
  const gains: Pick<BattleTurnEvent, 'seized' | 'converted'> = {};
  const targetResults: BattleTargetResult[] = [];
  const trailingEvents: BattleTurnEvent[] = [];
  let guaranteedCritsLeft = tier.guaranteedCritCount ?? 0;

  const dmgStatValue = tier.damageKind === 'mixed'
    ? (caster.stats.bravery + caster.stats.intellect) * 0.55
    : getStatValue(caster, skill.damageStat);

  const chainPool: Array<{ unit: BattleUnitState; dealt: number }> = [];
  const atkBonusPct = byDamageKind(tier.damageKind, caster.stats.atkBonusPct, caster.stats.strategyAtkBonusPct)
    + casterMods.atkModPct + (caster.stats.skillAtkBonusPct ?? 0);
  const isFirstRoundBonus = session.round === 1 ? caster.stats.firstTurnDmgPct : 0;

  // 长局主动多目标按实际命中而非选中数。野城守军无反击，先判闪避、全组共用命中数。
  // M0（含有反击的秘境）继续在逐目标循环里判闪避，保留原 RNG 顺序。
  const dodges = rules?.directDamage && caster.side === 'attacker' && targets.length > 1
    ? targets.map(target => checkPassiveDodge(target, rng, v)) : undefined;
  const ignoreDefPct =
    (tier.ignoreDefPct ? tier.ignoreDefPct / 100 : 0) +
    (tier.damageKind === 'strategy' ? caster.stats.strategyIgnoreDefPct : caster.stats.ignoreDefPct ?? 0);
  const rollDamage = (target: BattleUnitState, i: number, dispelledCount: number, upperBound = false) => {
    // 马超突骑主目标与溅射倍率区分
    let skillMult = tier.damageMultiplier;
    if (skill.id === 'charge_cavalry' && i > 0) {
      const splashMults = [1.1, 1.25, 1.45];
      skillMult = splashMults[caster.stats.promotionTier] ?? 1.1;
    }

    let extraMult = 1 + isFirstRoundBonus;
    if (tier.dispelBonusDmgPerBuff && dispelledCount > 0) {
      extraMult += (tier.dispelBonusDmgPerBuff / 100) * dispelledCount;
    }
    if (tier.executeLowHpPct && tier.executeBonusDmgPct && target.maxCount > 0) {
      if (target.count / target.maxCount <= tier.executeLowHpPct / 100) {
        extraMult += tier.executeBonusDmgPct / 100;
      }
    }
    if (tier.lowHpBonusPer10Pct && caster.maxCount > 0) {
      const lostRatio = 1 - caster.count / caster.maxCount;
      const stacks = Math.floor(lostRatio * 10);
      extraMult += stacks * (tier.lowHpBonusPer10Pct / 100);
    }

    const archerCrit = caster.category === 'archer' ? caster.stats.archerCritBonusPct : 0;
    const critChance = clamp(
      caster.stats.critChancePct +
        casterMods.critModPct +
        (tier.critBonus ? tier.critBonus / 100 : 0) +
        archerCrit,
      0,
      (v?.['combat.critCap'] ?? 95) / 100
    );
    const isCrit = skillMult > 0 && (upperBound ? critChance > 0 || guaranteedCritsLeft > 0 :
      guaranteedCritsLeft > 0 ? (guaranteedCritsLeft -= 1, true) : rng.chance(critChance));
    const pierceChance = clamp(
      caster.stats.pierceChancePct + (tier.pierceBonus ? tier.pierceBonus / 100 : 0),
      0,
      (v?.['combat.pierceCap'] ?? 95) / 100
    );
    const isPierce = skillMult > 0 && (upperBound ? pierceChance > 0 : rng.chance(pierceChance));

    if (!upperBound && isCrit) anyCrit = true;
    if (!upperBound && isPierce) anyPierce = true;

    const targetMods = getBuffStatMods(target);
    if (skillMult > 0) {
      return calculateAttackDamage({
        attackerCategory: caster.category,
        attackerTier: caster.tier,
        attackerCount: v ? castCount : caster.count,
        baseAtk: caster.baseAtk,
        bravery: dmgStatValue,
        atkBonusPct,
        critDmgBonusPct: caster.stats.critDmgBonusPct,
        damageModPct: casterMods.damageModPct,
        flatAtk: caster.stats.flatAtk,
        defenderCategory: target.category,
        defenderTier: target.tier,
        defenderCount: target.count,
        baseDef: target.baseDef,
        toughness: defenseStat(target, v),
        defBonusPct: target.stats.defBonusPct + targetMods.defModPct,
        flatDef: target.stats.flatDef,
        defenderSingleHp: getUnitEffectiveSingleHp(target),
        defenderDmgReducePct: getPassiveDamageReducePct(target, tier.damageKind),
        skillMult,
        ignoreDefPct,
        isPierce,
        isCrit,
        gemBonusDmg: caster.stats.bonusDmgPerTroopPower,
        isBasicAttack: false,
        extraMultiplier: extraMult * (1 + (caster.stats.skillDmgBonusPct ?? 0)),
        rules: v, randRoll: upperBound ? (v?.['combat.varianceMax'] ?? 105) / 100 : rollDamageVariance(rng, v),
      }).finalDamage;
    }
  };

  let hits = dodges ? dodges.filter(dodged => !dodged).length : targets.length;
  const preview = rules?.previewSkill;
  const rolls: { raw: number; stunned?: boolean }[] = [];
  const minimum = v?.['combat.multiTargets'] ?? 2;
  // 06、08：仅带多目标词条的己方直伤需要整组先判。未闪避不等于实伤，
  // 用同一笔浮点伤害、其他增幅及受击前护盾试算，不让该词条为自己凑命中。
  if (own && preview && dodges && tier.damageMultiplier > 0 && session.m1?.units[caster.uid]?.mods.multi &&
      hits >= minimum) {
    const shields = targets.map(t => t.buffs.reduce((n, buff) => n + (buff.shieldHp ?? 0), 0));
    const damaging = (i: number, raw: number) => Math.round(preview(caster, targets[i], raw, moved, false) - shields[i]) > 0;
    // 即使暴击、破击、最大波动也不可能扣血的队伍，不能改变前队的生死/眩晕骰序。
    // 上界仅排除必定零伤，完全不取随机值；实际命中仍按各目标独立判定。
    const possible = tier.stunChance ? targets.filter((t, i) =>
      !dodges[i] && damaging(i, rollDamage(t, i, 0, true)!)).length : hits;
    hits = 0;
    targets.forEach((target, i) => {
      if (dodges[i]) return;
      const raw = rollDamage(target, i, 0)!;
      if (damaging(i, raw)) hits++;
      rolls[i] = { raw };
      // 天雷原顺序是每队暴击、破击、波动、存活才判眩晕；保留穿插位置。
      // 即使带增伤也存活才在此掷骰；若未达门槛而转为存活，实际结算时才判。
      if (tier.stunChance && preview(caster, target, raw, moved, possible >= minimum) - shields[i] <=
          (target.count - 1) * getUnitEffectiveSingleHp(target)) {
        rolls[i].stunned = rng.chance(tier.stunChance);
      }
    });
  }
  for (let i = 0; i < targets.length; i++) {
    const target = targets[i];
    if (!target.alive || target.retreated || (!v && !caster.alive)) continue;

    if (dodges?.[i] ?? checkPassiveDodge(target, rng, v)) {
      trailingEvents.push({
        round: session.round,
        actorUid: caster.uid,
        actorName: caster.name,
        side: caster.side,
        action: 'dodge',
        targetUids: [target.uid],
        targetPositions: [{ ...target.pos }],
        ...area,
        skillId: skill.id,
        skillName: skill.name,
        isDodge: true,
        message: `${target.name} 闪避了 ${caster.name} 的【${skill.name}】！`,
      });
      continue;
    }

    let dispelledCount = 0;
    if (tier.dispelEnemyBuffs) {
      dispelledCount = dispelPositiveBuffs(target);
      if (skill.id === 'yellow_sorcery' && caster.stats.promotionTier >= 2) {
        stripShields(target);
      }
    }

    let finalDmg = 0;
    let lostTroops = 0;
    let destroyed = false;
    const raw = rolls[i]?.raw ?? rollDamage(target, i, dispelledCount);
    if (raw !== undefined) {
      const { counter, applied } = resolveDirectDamage(
        caster, target, raw, rng, session.round, rules, 'skill', moved, hits,
      );
      rules?.directHit(caster, target, applied, trailingEvents, gains, 'skill');
      finalDmg = applied.damage;
      lostTroops = applied.lostTroops;
      destroyed = applied.destroyed;
      totalDamage += finalDmg;
      totalKilled += lostTroops;

      if (counter.triggered && counter.counterEvent) {
        trailingEvents.push(counter.counterEvent);
        if (counter.attackerDestroyed) {
          trailingEvents.push({
            round: session.round,
            actorUid: caster.uid,
            actorName: caster.name,
            side: caster.side,
            action: 'destroy',
            targetPositions: [{ ...caster.pos }],
            message: `${caster.name} 在反击中被击溃！`,
          });
        }
      }

      if (skill.id === 'chain_fire' && tier.chainSharePct && tier.chainSharePct > 0) {
        chainPool.push({ unit: target, dealt: finalDmg });
      }
    }

    hitUids.push(target.uid);
    hitPositions.push({ ...target.pos });
    const result: BattleTargetResult = { uid: target.uid, damage: finalDmg, killed: lostTroops };
    if (rules) targetResults.push(result);

    if (target.alive && !target.retreated) {
      if (tier.defShredPct && tier.defShredPct > 0) {
        addOrReplaceBuff(target, {
          id: nextBuffId('def_shred'),
          name: `${skill.name}·破甲`,
          kind: 'debuff',
          turnsRemaining: tier.defShredTurns ?? 2,
          defModPct: -(tier.defShredPct / 100),
        });
      }
      if (tier.atkShredPct && tier.atkShredPct > 0) {
        if (skill.id !== 'yellow_sorcery') result.atkModPct = -tier.atkShredPct / 100;
        addOrReplaceBuff(target, {
          id: nextBuffId('atk_shred'),
          name: `${skill.name}·震慑`,
          kind: 'debuff',
          turnsRemaining: tier.atkShredTurns ?? 2,
          [skill.id === 'yellow_sorcery' ? 'damageModPct' : 'atkModPct']: -(tier.atkShredPct / 100),
        });
      }
      if (tier.skillProcShredPct && tier.skillProcShredPct > 0) {
        addOrReplaceBuff(target, {
          id: nextBuffId('proc_shred'),
          name: `${skill.name}·干扰`,
          kind: 'debuff',
          turnsRemaining: 2,
          skillProcModPct: -(tier.skillProcShredPct / 100),
        });
      }
      if (tier.burnTurns && tier.burnTurns > 0 && tier.burnRatio) {
        const sourceAtk =
          caster.baseAtk * (1 + dmgStatValue / 100 + atkBonusPct) * Math.pow(caster.count, 0.78);
        addOrReplaceBuff(target, {
          id: nextBuffId('burn'),
          name: `${skill.name}·灼烧`,
          kind: 'debuff',
          turnsRemaining: tier.burnTurns,
          burnRatio: tier.burnRatio,
          sourceUid: caster.uid,
          burnIgnoreDefPct: ignoreDefPct,
          sourceAtk,
        });
      }
      if (tier.poisonTurns && tier.poisonTurns > 0 && tier.poisonPct) {
        addOrReplaceBuff(target, {
          id: nextBuffId('poison'),
          name: `${skill.name}·剧毒`,
          kind: 'debuff',
          turnsRemaining: tier.poisonTurns,
          poisonPct: tier.poisonPct / 100,
          sourceUid: caster.uid,
        });
      }
      if (tier.stunChance && (rolls[i]?.stunned ?? rng.chance(tier.stunChance))) {
        result.stunned = true;
        addOrReplaceBuff(target, {
          id: nextBuffId('stun'),
          name: '眩晕',
          kind: 'debuff',
          turnsRemaining: v?.[prefix + 'stunTurns'] ?? 1,
          stunned: true,
        });
      }
      if (tier.silenceChance && rng.chance(tier.silenceChance)) {
        addOrReplaceBuff(target, {
          id: nextBuffId('silence'),
          name: '沉默',
          kind: 'debuff',
          turnsRemaining: 1,
          silenced: true,
        });
      }
      if (tier.chaosChance && rng.chance(tier.chaosChance)) {
        addOrReplaceBuff(target, {
          id: nextBuffId('chaos'),
          name: '混乱',
          kind: 'debuff',
          turnsRemaining: 1,
          confused: true,
        });
      }
      if (tier.stealDefPct && tier.stealDefPct > 0) {
        const stealFrac = tier.stealDefPct / 100;
        addOrReplaceBuff(target, {
          id: nextBuffId('steal_def_down'),
          name: `${skill.name}·窃防`,
          kind: 'debuff',
          turnsRemaining: 2,
          defModPct: -stealFrac,
        });
        addOrReplaceBuff(caster, {
          id: nextBuffId('steal_def_up'),
          name: `${skill.name}·窃防强化`,
          kind: 'buff',
          turnsRemaining: 2,
          defModPct: stealFrac,
        });
      }
    }

    if (destroyed) {
      trailingEvents.push({
        round: session.round,
        actorUid: target.uid,
        actorName: target.name,
        side: target.side,
        action: 'destroy',
        targetPositions: [{ ...target.pos }],
        message: `${target.name} 在【${skill.name}】攻势下被彻底击溃！`,
      });
    }
  }

  // 连环火策连锁传递真伤
  if (skill.id === 'chain_fire' && tier.chainSharePct && tier.chainSharePct > 0 && chainPool.length > 1) {
    const avgDmg = chainPool.reduce((sum, x) => sum + x.dealt, 0) / chainPool.length;
    const chainDmg = avgDmg * (tier.chainSharePct / 100);
    for (const item of chainPool) {
      if (!item.unit.alive || item.unit.retreated) continue;
      const applied = applyDamageToUnit(item.unit, chainDmg, caster);
      totalDamage += applied.damage;
      totalKilled += applied.lostTroops;
      if (applied.destroyed) {
        trailingEvents.push({
          round: session.round,
          actorUid: item.unit.uid,
          actorName: item.unit.name,
          side: item.unit.side,
          action: 'destroy',
          targetPositions: [{ ...item.unit.pos }],
          message: `${item.unit.name} 在【${skill.name}】连环真伤下覆灭！`,
        });
      }
    }
  }

  // 本次命中结算后才赋予；回合收尾减一次，下一回合结束时到期。
  if (tier.damageKind === 'physical' && caster.stats.postSkillCritPct > 0 && caster.alive) {
    addOrReplaceBuff(caster, {
      id: nextBuffId('azure_crit'), name: '青龙·破阵', kind: 'buff',
      turnsRemaining: 2, critModPct: caster.stats.postSkillCritPct,
    });
  }

  // 吕蒙【白衣渡江】自身回血
  let selfHealed = 0;
  if (tier.selfHealPct && tier.selfHealPct > 0 && caster.alive && !caster.retreated) {
    const missing = Math.max(0, caster.initialCount - caster.count);
    selfHealed = Math.floor(missing * (tier.selfHealPct / 100));
    if (selfHealed > 0) {
      caster.count = Math.min(caster.initialCount, caster.count + selfHealed);
    }
  }

  // M4 直伤与控制分开记；倍率为零不代表附带减益，控制由逐目标实录补充。
  const damagingHits = own && rules ? targetResults.filter(r => r.damage).length : hitUids.length;
  events.push({
    round: session.round,
    actorUid: caster.uid,
    actorName: caster.name,
    side: caster.side,
    action: 'skill',
    ...trace,
    targetUids: hitUids,
    targetPositions: hitPositions,
    ...(rules && { targetResults, ...gains }),
    ...area,
    skillId: skill.id,
    skillName: skill.name,
    damage: Math.round(totalDamage),
    killed: totalKilled,
    healed: selfHealed > 0 ? selfHealed : undefined,
    isCrit: anyCrit,
    isPierce: anyPierce,
    message:
      own || tier.damageMultiplier > 0
        ? `${caster.name} 释放【${skill.name}】命中 ${damagingHits} 支部队，共造成 ${Math.round(totalDamage)} 伤害（斩杀 ${totalKilled}）`
        : `${caster.name} 释放【${skill.name}】扰乱 ${hitUids.length} 支敌军，削弱敌方战力`,
  });

  events.push(...trailingEvents);
  return events;
}

/**
 * 回合初结算单位的再生、灼烧 / 中毒持续伤害与 Buff 倒计时，返回控制状态。
 */
export function processUnitStartOfTurn(
  session: CityBattleSession,
  unit: BattleUnitState
): {
  events: BattleTurnEvent[];
  stunned: boolean;
  silenced: boolean;
  confused: boolean;
} {
  const events: BattleTurnEvent[] = [];
  if (!unit.alive || unit.retreated || unit.waitingToEnter || unit.count <= 0) {
    return { events, stunned: false, silenced: false, confused: false };
  }

  const stunned = unit.buffs.some((b) => b.stunned);
  const silenced = unit.buffs.some((b) => b.silenced);
  const confused = unit.buffs.some((b) => b.confused);

  // 玄武 4 件套前排步兵再生
  if (unit.stats.frontlineRegenPct > 0 && unit.category === 'infantry' && unit.count < unit.initialCount) {
    const missing = unit.initialCount - unit.count;
    const regen = Math.floor(missing * unit.stats.frontlineRegenPct);
    if (regen > 0) {
      unit.count = Math.min(unit.initialCount, unit.count + regen);
      events.push({
        round: session.round,
        actorUid: unit.uid,
        actorName: unit.name,
        side: unit.side,
        action: 'heal',
        targetUids: [unit.uid],
        targetPositions: [{ ...unit.pos }],
        healed: regen,
        message: `${unit.name} 玄武护体再生 ${regen} 兵力`,
      });
    }
  }

  for (const buff of unit.buffs) {
    if (!unit.alive) break;
    const source = buff.sourceUid ? session.units.find(u => u.uid === buff.sourceUid) : undefined;
    const actor = source ?? unit;
    if (buff.burnRatio && buff.burnRatio > 0 && buff.sourceAtk) {
      const defFactor = 1 - clamp(buff.burnIgnoreDefPct ?? 0, 0, 1);
      const rawBurn = buff.sourceAtk * buff.burnRatio;
      const burnDamage = rawBurn / (1 + 0.004 * Math.max(0, unit.baseDef * defFactor));
      const { lostTroops, destroyed, damage } = applyDamageToUnit(unit, burnDamage, source);
      events.push({
        round: session.round,
        actorUid: actor.uid,
        actorName: actor.name,
        side: actor.side,
        action: 'dot',
        targetUids: [unit.uid],
        targetPositions: [{ ...unit.pos }],
        damage,
        killed: lostTroops,
        message: `${unit.name} 受到${source?.name ?? ''}【${buff.name}】${damage} 伤害（损失 ${lostTroops}）${destroyed ? '，部队覆灭！' : ''}`,
      });
      if (destroyed) {
        events.push({
          round: session.round,
          actorUid: unit.uid,
          actorName: unit.name,
          side: unit.side,
          action: 'destroy',
          targetPositions: [{ ...unit.pos }],
          message: `${unit.name} 被灼烧吞没而溃散！`,
        });
      }
    }
    if (unit.alive && buff.poisonPct && buff.poisonPct > 0) {
      const singleHp = getUnitEffectiveSingleHp(unit);
      const lost = Math.min(unit.count, Math.max(1, Math.ceil(unit.count * buff.poisonPct)));
      const dmg = Math.round(lost * singleHp);
      const destroyed = recordTroopLoss(unit, lost, dmg, source);
      events.push({
        round: session.round,
        actorUid: actor.uid,
        actorName: actor.name,
        side: actor.side,
        action: 'dot',
        targetUids: [unit.uid],
        targetPositions: [{ ...unit.pos }],
        damage: dmg,
        killed: lost,
        message: `${unit.name} 受到${source?.name ?? ''}【${buff.name}】${dmg} 伤害（损失 ${lost}）${destroyed ? '，部队覆灭！' : ''}`,
      });
      if (destroyed) {
        events.push({
          round: session.round,
          actorUid: unit.uid,
          actorName: unit.name,
          side: unit.side,
          action: 'destroy',
          targetPositions: [{ ...unit.pos }],
          message: `${unit.name} 毒发溃散！`,
        });
      }
    }
  }

  unit.buffs = unit.buffs
    .map((b) => (b.stunned ? b : { ...b, turnsRemaining: b.turnsRemaining - 1 }))
    .filter((b) => b.stunned || b.turnsRemaining > 0);

  if (stunned && unit.alive) {
    events.push({
      round: session.round,
      actorUid: unit.uid,
      actorName: unit.name,
      side: unit.side,
      action: 'stun',
      targetUids: [unit.uid],
      targetPositions: [{ ...unit.pos }],
      message: `${unit.name} 处于眩晕状态，本回合无法行动`,
    });
  }

  return { events, stunned, silenced, confused };
}

/**
 * 大回合收尾（Round End）：结算场上所有在场存活部队的灼烧、中毒、玄武前排再生及持续性 Buff/Debuff 回合衰减。
 * 注意：stunned（眩晕）由全局序列轮到该部队出手时检定消费，不在此提前清除。
 */
export function processRoundEndStatuses(session: CityBattleSession): BattleTurnEvent[] {
  const events: BattleTurnEvent[] = [];
  const activeUnits = session.units
    .filter((u) => u.alive && !u.retreated && !u.waitingToEnter && u.count > 0)
    .sort(compareUid);

  for (const unit of activeUnits) {
    events.push(...processUnitStartOfTurn(session, unit).events.filter(e => e.action !== 'stun'));
  }

  return events;
}
