import type { BattleUnitState, CityBattleSession, SkillGrowth } from '../types/combat';
import type { Values } from './params';
import type { Campaign } from './types';
import { isM78 } from './roster';

export function growthAxis(template: string) {
  switch (template) {
    case 'G09': return 'leadership';
    case 'G02': return 'bravery';
    case 'G06': return 'agility';
  }
}

/** 战斗按随队技能组合判定，名册外的候选也能单独关闭永久成长。 */
export function combatGrowthAxis(u: BattleUnitState) {
  const skill=u.stats.m4Hero?.skill;
  if(!skill || skill.parts?.growth===false || (skill.troop!=='all' && skill.troop!==u.category)) return;
  switch(skill.effect) {
    case 'convert': return 'leadership';
    case 'peerless': return 'bravery';
    case 'seize': return 'agility';
  }
}

export function finalStat(flat: number, percent: number, points = 0) {
  return Math.floor((flat + points) * (100 + percent) / 100);
}

export function bareCapacity(leadership: number, v: Values, capacity: number) {
  return Math.max(v['growth.minCap'], v['growth.baseCap'] + v['growth.perLeadership'] * leadership) + capacity;
}

/** 治疗和离场用本次实际入场数加实补，不改原始出兵账。 */
export function recoverable(u: BattleUnitState): number {
  return u.initialCount + (u.recruits ?? 0);
}

export function returnable(u: BattleUnitState): number {
  return Math.min(recoverable(u), u.count);
}

/** 只接受仍归本场管理的队伍，包含伤退和本次刚撤、尚未归队的武将。 */
export function syncGrowth(s: Campaign, b: CityBattleSession): void {
  const released = new Set(b.released);
  for (const u of b.units) {
    if (u.side !== 'attacker' || u.waitingToEnter || !u.stats.skillGrowth || released.has(u.uid)) continue;
    if (b.m1?.units[u.uid]?.growthLoss) s.heroes[u.generalId].skillGrowth = { ...u.stats.skillGrowth };
  }
}

// 新成本可能一次消化大量旧余数。按等差数列的整档成本扣除，不对档数设限。
function accrue(previous: SkillGrowth, loss: number, base: number, step: number): SkillGrowth {
  // 仅累余数的常见段不必进入大整数求档；跨档和超出安全整数的中间量仍走精确路径。
  const total = previous.remainder + loss, threshold = base + previous.points * step;
  if (Number.isSafeInteger(total) && Number.isSafeInteger(threshold) && total < threshold) {
    return {points:previous.points,remainder:total};
  }
  const available = BigInt(previous.remainder) + BigInt(loss);
  const first = BigInt(base) + BigInt(previous.points) * BigInt(step);
  const cost = (n: bigint) => n * first + n * (n - 1n) / 2n * BigInt(step);
  let lo = 0n, hi = available / first + 1n;
  while (hi - lo > 1n) {
    const mid = (hi + lo) / 2n;
    if (cost(mid) <= available) lo = mid;
    else hi = mid;
  }
  const points = previous.points + Number(lo), remainder = Number(available - cost(lo));
  if (!Number.isSafeInteger(points) || !Number.isSafeInteger(remainder)) throw new Error('技能成长超出精确计数范围');
  return {points,remainder};
}

const labels = { leadership:'统帅', bravery:'勇武', agility:'敏捷' };

/** 由战斗层在同一段所有目标扣损后调用一次；伤退不取消归属。 */
export function creditGrowth(b: CityBattleSession, u: BattleUnitState, loss: number): void {
  const v = b.m3Rules, s = u.stats;
  if (!(loss > 0) || !v || !isM78(v) || u.side !== 'attacker') return;
  const key = combatGrowthAxis(u);
  if (!key) return;
  const line = b.m1!.units[u.uid], prefix = `skill.${s.templateId}.`;
  const previous = s.skillGrowth ?? {points:0,remainder:0};
  const values=s.m4Hero!.skill.values;
  const base=v[prefix+'growthBase']??values.growthBase, step=v[prefix+'growthStep']??values.growthStep;
  if(!(base>0 && step>0)) return;
  const next = accrue(previous,loss,base,step);
  s.skillGrowth = next;
  line.growthLoss = (line.growthLoss ?? 0) + loss;
  const earned = next.points - previous.points;
  if (!earned) return;
  line.growthPoints = (line.growthPoints ?? 0) + earned;
  const before = s[key], locked = s.growthInput;
  s[key] = locked ? finalStat(locked.flat,locked.percent,next.points) : before + earned;
  let recruits = 0;
  if (key === 'leadership') {
    // 保底区间内可能只增加部分甚至不增；装备与局外平加在差额中抵消。
    const delta = bareCapacity(s[key],v,0) - bareCapacity(before,v,0);
    s.capacity = (s.capacity ?? u.maxCount) + delta;
    if (delta > 0 && u.alive && u.count > 0 && !u.retreated) {
      recruits = delta;
      u.count += recruits;
      u.recruits = (u.recruits ?? 0) + recruits;
      line.recruits = u.recruits;
    }
  }
  line.effects.push(`第${b.round}轮 ${u.name}·永久${labels[key]} +${earned}（最终 ${before}→${s[key]}，余 ${next.remainder}）` +
    (recruits ? `，新兵 +${recruits}` : ''));
}
