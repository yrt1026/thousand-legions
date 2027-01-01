import { SKILLS } from '../../data';
export { campaignBoard } from './campaignBoard';
import type { BattleUnitState, CityBattleSession, GridPos } from '../../types/combat';
import { chebyshevDist, findOptimalCombatMove, getAreaTiles, posKey } from './battleGrid';
import { computeUnitEffectiveAttack } from './damageMath';
import { getUnitEffectiveMove, getUnitEffectiveRange, getUnitSkillRange } from './skillResolver';

function compareUid(a: BattleUnitState, b: BattleUnitState): number {
  return a.uid < b.uid ? -1 : a.uid > b.uid ? 1 : 0;
}

function compareDistanceAndId(
  origin: GridPos,
  a: BattleUnitState,
  b: BattleUnitState,
): number {
  const ca = chebyshevDist(origin, a.pos);
  const cb = chebyshevDist(origin, b.pos);
  if (ca !== cb) return ca - cb;
  return compareUid(a, b);
}

/**
 * 全兵种统一的确定性目标锁定 AI（支持 4 种战前目标偏好）：
 * - nearest（默认）：最近切比雪夫距离 → 确定性 ID
 * - highest_troops：最高生命（兵力）→ 最近距离 → 确定性 ID
 * - lowest_troops：最低生命（兵力）→ 最近距离 → 确定性 ID
 * - highest_attack：最高单兵有效攻击 → 最近距离 → 确定性 ID
 */
export function selectTarget(
  session: CityBattleSession,
  unit: BattleUnitState
): BattleUnitState | null {
  if (!unit.alive || unit.retreated || unit.waitingToEnter || unit.count <= 0) return null;
  const enemies = session.units.filter(
    (u) => u.alive && !u.retreated && !u.waitingToEnter && u.count > 0 && u.side !== unit.side
  );
  if (enemies.length === 0) return null;

  enemies.sort((a, b) => {
    if (unit.targetPreference === 'lowest_troops') {
      if (a.count !== b.count) return a.count - b.count;
      return compareDistanceAndId(unit.pos, a, b);
    }

    if (unit.targetPreference === 'highest_troops') {
      if (a.count !== b.count) return b.count - a.count;
      return compareDistanceAndId(unit.pos, a, b);
    }

    if (unit.targetPreference === 'highest_attack') {
      const atkA = computeUnitEffectiveAttack(a, session.m3Rules);
      const atkB = computeUnitEffectiveAttack(b, session.m3Rules);
      if (Math.abs(atkA - atkB) > 1e-6) return atkB - atkA;
      return compareDistanceAndId(unit.pos, a, b);
    }

    return compareDistanceAndId(unit.pos, a, b);
  });

  return enemies[0];
}

/**
 * 全兵种统一的最优射程走位规划（纯由实时 effectiveMove 与 effectiveRange 驱动，零兵种硬编码分支）：
 * - 在 effectiveMove 步内存在可攻击目标格时，按「最大攻击距离 → 全局安全度 → 最少步数」择优落位再开火；
 * - 走满 effectiveMove 仍不可攻击时，沿可达最短路径向目标推进最多 effectiveMove 格。
 */
export function planUnitMove(
  session: CityBattleSession,
  unit: BattleUnitState,
  target: BattleUnitState,
  path?: GridPos[],
): GridPos {
  const effectiveMove = getUnitEffectiveMove(unit);
  if (!unit.alive || unit.retreated || unit.waitingToEnter || unit.starved || effectiveMove <= 0) {
    return { col: unit.pos.col, row: unit.pos.row };
  }

  const effectiveRange = getUnitEffectiveRange(unit);
  const blocked = new Set<string>();
  const enemyPositions: GridPos[] = [];

  for (const other of session.units) {
    if (!other.alive || other.retreated || other.waitingToEnter || other.count <= 0) continue;
    if (other.uid !== unit.uid) {
      blocked.add(posKey(other.pos));
    }
    if (other.side !== unit.side) {
      enemyPositions.push(other.pos);
    }
  }

  return findOptimalCombatMove({
    from: unit.pos,
    targetPos: target.pos,
    path,
    effectiveMove,
    effectiveRange,
    blocked,
    enemyPositions,
    cols: session.cols,
    rows: session.rows,
  });
}

/** 为治疗 / 友军增益技能挑选覆盖最多受益友军的中心锚点 */
export function selectBestAllySkillAnchor(
  session: CityBattleSession,
  unit: BattleUnitState
): GridPos {
  if (!unit.stats.skillId) return { ...unit.pos };
  const skill = SKILLS[unit.stats.skillId];
  if (!skill || skill.kind !== 'active') return { ...unit.pos };
  const tier = skill.tiers[unit.stats.promotionTier];
  if (tier.damageKind === 'buff') return { ...unit.pos };

  const allies = session.units.filter(
    (u) => u.alive && !u.retreated && !u.waitingToEnter && u.count > 0 && u.side === unit.side
  );
  if (allies.length === 0) return { ...unit.pos };

  const effectiveRange = getUnitSkillRange(unit);
  let bestPos: GridPos = { ...unit.pos };
  let bestScore = -1;

  for (const anchor of allies) {
    if (chebyshevDist(unit.pos, anchor.pos) > effectiveRange) continue;
    const area = getAreaTiles(tier.pattern, unit.pos, anchor.pos, session.cols, session.rows,
      session.m3Rules?.[`skill.${unit.stats.m4Hero?.skill.id ?? skill.id}.radius`]);
    const tileSet = new Set(area.map((t) => posKey(t)));
    let score = 0;
    for (const a of allies) {
      if (!tileSet.has(posKey(a.pos))) continue;
      score += tier.damageKind === 'heal' ? Math.max(0, a.initialCount - a.count) + (session.m3Rules?.['combat.healAnchor'] ?? 1) : 100;
    }
    if (score > bestScore) {
      bestScore = score;
      bestPos = { ...anchor.pos };
    }
  }

  return bestPos;
}
