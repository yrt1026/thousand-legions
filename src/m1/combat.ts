import { combatStrategy, nativeSkill, skillValue, strategyValue } from './combatStrategy';
import { isM78, skillAt } from './roster';
import { troop } from './troops';
import { campaignRound } from './combatRound';
import type { Values } from './params';
import { beginBattleRound, restoreBattleRng, retreatAllAttackers, stepCityBattleUnit } from '../engine/combat/battleSession';
import { applyDamageToUnit } from '../engine/combat/skillResolver';
import type { BattleContributions, BattleRules, BattleUnitState, CityBattleSession } from '../types/combat';
import type { TroopTypeId } from '../types/config';
import type { Alert, GearMods, Wallet } from './types';

export function savings(mods?: GearMods, rules?: Values, light = 0): number {
  return Math.min(rules?.['combat.savingCap'] ?? 60, (mods?.grain ?? 0) + (mods?.ration ?? 0) + light);
}

function note(line: BattleContributions, text: string) {
  if (!line.effects.includes(text)) line.effects.push(text);
}

/** 战备与实际行动共用。整数算完减免，最后才按队进位。 */
export function cost(count: number, troop: TroopTypeId, mods: GearMods | undefined, wall: boolean,
  rules?: Values, chosen?: string[], first = true): number {
  if (count <= 0 || (wall && !isM78(rules))) return 0;
  if (!/^(infantry|archer|cavalry)_1$/.test(troop)) throw new Error('兵类无效');
  const rate = rules?.[`troop.${troop.split('_')[0]}.grain`] ?? 30;
  const light = first && chosen?.includes('轻装') ? rules?.['strategy.轻装'] ?? 30 : 0;
  return Math.ceil(count * rate * (100 - savings(mods, rules, light)) / 10000);
}

type Loadout = { mods: GearMods; wall: boolean };

export function prepare(b: CityBattleSession, unit: BattleUnitState, flags: Loadout): void {
  const state = b.m1 ??= { units: {}, warned: false, pending: null };
  const own=unit.stats.m4Hero && b.m3Rules && skillAt(unit.stats.m4Hero,unit.stats.level,b.m3Rules,unit.stats);
  const wall = flags.wall && !isM78(b.m3Rules) && (own ? own.effect==='wall' && own.troop===unit.category : unit.stats.m4Hero ? nativeSkill(unit)?.effect === 'wall'
    : unit.generalId === 'G04' && unit.category === 'infantry');
  if (wall) {
    unit.stats.skillId = null;
    unit.gridMove = 0;
  }
  if (b.m3Rules) {
    unit.tactics = {};
    if (!wall) unit.firstMoveBonus = strategyValue(b, '神行');
    // 强弓资格只看原射程；黄忠突破走普攻和技能共用的格数，不能再叠到普攻加成。
    const archer = own?.troop === unit.category && own.parts?.target !== false && own.values.rangeBonus !== undefined;
    const native = archer ? troop(unit.troopTypeId,b.m3Rules).gridRange : unit.gridRange;
    if (!wall && native >= 2) unit.basicRangeBonus = strategyValue(b, '强弓');
    if (archer) unit.gridRange = native + own.values.rangeBonus;
  }
  state.units[unit.uid] = {
    mods: { ...flags.mods }, wall, effects: [],
    ...(isM78(b.m3Rules) && { growthPoints:0, growthLoss:0, recruits:0, segments:0, pursuits:0 }),
    ...(b.m3Rules && {healed:0,actions:0,decay:0,drained:0,skillStage:own?.stage}),
    grain: 0, seized: 0, reflected: 0, converted: 0, directKills: 0,
  };
}

export function stats(b: CityBattleSession, uid: string): BattleContributions {
  const line = b.m1?.units[uid];
  if (!line) return { grain: 0, seized: 0, reflected: 0, converted: 0, wall: false, effects: [] };
  const { grain, seized, reflected, converted, wall, mods } = line;
  const effects = [...line.effects];
  // 五维与上限由经济层在出征时计入。只列实际入场队的面板修正，不重复加属性。
  if (b.units.some(unit => unit.uid === uid && !unit.waitingToEnter)) {
    const attributes = [['bravery', '勇武'], ['intellect', '智谋'], ['toughness', '坚韧'],
      ['agility', '敏捷'], ['leadership', '统帅'], ['capacity', '带兵上限']] as const;
    const flat = attributes.filter(([key]) => mods[key]).map(([key, label]) => `${label} +${mods[key]}`);
    if (flat.length) effects.unshift(`战备：${flat.join('、')}`);
  }
  const {healed,actions,decay,drained,skillStage}=line;
  const {growthPoints,growthLoss,recruits,segments,pursuits}=line;
  return { grain, seized, reflected, converted, wall, effects,
    ...(growthPoints !== undefined && {growthPoints,growthLoss,recruits,segments,pursuits}),
    ...(b.m3Rules && {healed,actions,decay,drained,skillStage}) };
}

export function timedOut(b: CityBattleSession): boolean {
  return b.m1?.timeout === true;
}

/** 每个到期时间点只推进一轮；补给弹窗恢复的仍是同一轮。 */
export function fightRound(b: CityBattleSession, w: Wallet, resume = false): Alert | null {
  if (b.status !== 'ongoing') return null;
  const state = b.m1;
  if (!state || b.units.some(u => u.side === 'attacker' && !state.units[u.uid])) {
    throw new Error('出战队伍尚未完成战备');
  }
  if (resume !== Boolean(state.pending)) return state.pending;
  state.pending = null;
  const supply:BattleRules['supply'] = unit => {
      const line = state.units[unit.uid];
      if (line.wall) return 'hold';
      const first = unit.enteredOnRound === b.round;
      const need = cost(unit.count, unit.troopTypeId, line.mods, line.wall, b.m3Rules, b.m3Chosen, first);
      if (w.grain < need) {
        if (state.warned) return { need, available: w.grain };
        state.warned = true;
        state.pending = { city: b.cityId, uid: unit.uid, need };
        return 'pause';
      }
      w.grain -= need;
      line.grain += need;
      const normal = cost(unit.count, unit.troopTypeId, line.mods, line.wall, b.m3Rules);
      if (need < normal) line.effects.push(`第${b.round}轮 轻装 ${unit.name} 粮耗 ${normal}→${need}（−${normal - need}）`);
      const pct = savings(line.mods, b.m3Rules);
      if (pct) note(line, `粮耗 −${pct}%`);
      return 'act';
  };
  if (b.m3Rules) return campaignRound(b,w,supply);
  const rng = restoreBattleRng(b);
  const strategy = combatStrategy(b, rng);
  const rules: BattleRules = {
    startAction: strategy.startAction,
    onMove: strategy.onMove,
    finishAction: strategy.finishAction,
    endRound: strategy.endRound,
    values: b.m3Rules,
    counterWhenStarved: true,
    supply,
    previewSkill(source, target, raw, moved, multi) {
      const mods = state.units[source.uid].mods;
      const gear = (moved ? 0 : mods.still) + (multi ? mods.multi : 0);
      return strategy.offense(source, target, raw, true, gear, true);
    },
    directDamage(source, target, damage, kind, moved, hits) {
      if (source.side === target.side || damage <= 0) return damage;
      const defender = state.units[target.uid];
      if (defender) {
        // 传入的是原规则结算后的浮点伤害（含曹操反击时的技能减伤），尚未扣盾、取整。
        const first = defender.firstHitTaken ? 0 : defender.mods.first;
        const reduction = Math.min(b.m3Rules?.['combat.guardCap'] ?? 60, defender.mods.guard + first);
        if (reduction) note(defender, `${first ? '首次受击' : '直接'}减伤 ${reduction}%`);
        return strategy.defense(source, target, damage, kind === 'skill', reduction);
      }
      const line = state.units[source.uid];
      if (!line) return damage;
      const { basic, moved: charge, still, multi } = line.mods;
      let bonus = 0;
      if (!moved && still) {
        bonus += still;
        note(line, `未移动增伤 +${still}%`);
      }
      if (kind === 'attack') {
        bonus += basic;
        if (basic) note(line, `普攻 +${basic}%`);
        if (moved && charge) {
          bonus += charge;
          note(line, `移动后普攻 +${charge}%`);
        }
      } else {
        if (hits >= (b.m3Rules?.['combat.multiTargets'] ?? 2) && multi) {
          bonus += multi;
          note(line, `主动多目标 +${multi}%`);
        }
      }
      return strategy.offense(source, target, damage, kind === 'skill', bonus);
    },
    healing(caster, ally, missing, percent) {
      const from = state.units[caster.uid];
      const to = state.units[ally.uid];
      const given = from?.mods.heal ?? 0;
      const received = to?.mods.heal ?? 0;
      const pct = Math.max(given, received);
      const raw = Math.floor(missing * percent * (100 + pct) / 10000);
      const amount = Math.min(missing, raw);
      if (from && amount) strategy.onHeal(caster, ally, amount, raw - amount);
      if (amount && pct) {
        if (given >= received) note(from, `治疗 +${pct}%`);
        else note(to, `受疗 +${pct}%`);
      }
      return amount;
    },
    counterDamage(unit, damage, target) {
      const line = state.units[unit.uid];
      if (!line || damage <= 0) return damage;
      if (line.mods.counter) note(line, `反击 +${line.mods.counter}%`);
      return strategy.counter(unit, target, damage, line.mods.counter);
    },
    directHit(source, target, hit, events, gains, kind = 'attack') {
      if (source.side === target.side) return;
      if (source.side === 'attacker') {
        const line = state.units[source.uid];
        if (!hit.lostTroops) return;
        const own = nativeSkill(source);
        if (source.stats.m4Hero && (kind !== 'attack' || !own || !['seize','convert'].includes(own.effect)
            || !rng.chance(skillValue(b, source, 'proc') / 100))) return;
        line.directKills += hit.lostTroops;
        // 使用累计实杀重算总额，只把差额写入本次事件；范围技逐目标对账。
        const pct = line.mods.spoils;
        if (own ? own.effect === 'seize' : source.generalId === 'G06' && source.category === 'cavalry') {
          const base = line.directKills * (own ? skillValue(b, source, 'grain') : b.m3Rules?.['skill.seize.grain'] ?? 3);
          const total = Math.floor(base * (100 + pct) / 100);
          const delta = total - line.seized;
          w.grain += delta;
          gains.seized = (gains.seized ?? 0) + delta;
          line.seized = total;
          if (own) strategy.log(own.name, source, target, `普攻实杀 ${hit.lostTroops}，即时粮草 +${delta}`);
          if (total > base) note(line, `截粮 +${pct}%`);
        } else if (own ? own.effect === 'convert' : source.generalId === 'G09' && source.category === 'infantry') {
          const step = own ? skillValue(b, source, 'step') : b.m3Rules?.['skill.convert.step'] ?? 10;
          const amount = own ? skillValue(b, source, 'troops') : b.m3Rules?.['skill.convert.troops'] ?? 1;
          const base = Math.floor(line.directKills / step) * amount;
          const total = Math.floor(base * (100 + pct) / 100);
          if (own) strategy.log(own.name, source, target, `普攻实杀 ${hit.lostTroops}（累计 ${line.directKills}），战后预备兵 +${total - line.converted}`);
          if (total > line.converted) gains.converted = (gains.converted ?? 0) + total - line.converted;
          line.converted = total; // 战后才入预备池。
          if (total > base) note(line, `收编 +${pct}%`);
        }
        return;
      }
      const wall = state.units[target.uid];
      if (!wall?.wall || hit.damage <= 0) return;
      const own = nativeSkill(target), name = own?.name ?? '坚壁';
      if (own && !rng.chance(skillValue(b, target, 'proc') / 100)) return;
      const pct = own ? skillValue(b, target, 'reflect') : b.m3Rules?.['skill.wall.reflect'] ?? 60;
      const reflected = strategy.counter(target, source, hit.damage * pct / 100, wall.mods.counter, true);
      const back = applyDamageToUnit(source, reflected, target, 'reflection');
      if (wall.mods.counter && back.damage) note(wall, `反弹 +${wall.mods.counter}%`);
      wall.reflected += back.damage;
      if (own) strategy.log(name, target, source, `受直接伤害 ${hit.damage}，反弹 ${back.damage}，实杀 ${back.lostTroops}`);
      events.push({
        round: b.round, actorUid: target.uid, actorName: target.name, side: target.side,
        action: 'counter', skillName: name, targetUids: [source.uid], targetPositions: [{ ...source.pos }],
        damage: back.damage, killed: back.lostTroops,
        message: `${target.name}【${name}】向${source.name}反弹 ${back.damage} 伤害（斩杀 ${back.lostTroops}）`,
      });
      if (back.destroyed) events.push({
        round: b.round, actorUid: source.uid, actorName: source.name, side: source.side,
        action: 'destroy', targetPositions: [{ ...source.pos }], message: `${source.name} 在反弹中溃散！`,
      });
    },
  };
  beginBattleRound(b);
  while (b.roundPhase === 'acting' && !state.pending) stepCityBattleUnit(b, rng, rules);
  // 即时胜负会跳过 endRound；两条路径都在退出行动阶段后记一次，断粮暂停时不记。
  if (b.roundPhase === 'idle') strategy.recordMissedAmbush();
  if (b.roundPhase === 'idle' && b.round >= (b.m3Rules?.['combat.roundLimit'] ?? 100) && b.status === 'ongoing') {
    state.timeout = true;
    retreatAllAttackers(b);
  }
  return state.pending;
}
