import { chebyshevDist, manhattanDist } from '../engine/combat/battleGrid';
import { getUnitEffectiveSingleHp } from '../engine/combat/damageMath';
import type { SeededRNG } from '../engine/rng';
import { addBattleShield, applyDamageToUnit, basicDamage, checkPassiveDodge, getUnitEffectiveMove, getUnitEffectiveRange, getUnitSkillRange } from '../engine/combat/skillResolver';
import type { BattleUnitState as Unit, BattleTurnEvent as Event, CityBattleSession as Battle } from '../types/combat';

const active = (u: Unit) => u.alive && !u.retreated && !u.waitingToEnter && u.count > 0;
const adjacent = (u: Unit, v: Unit) => u !== v && active(v) && chebyshevDist(u.pos, v.pos) === 1;
const memory = (u: Unit): NonNullable<Unit['tactics']> => u.tactics ??= {};
const shieldHp = (u: Unit) => u.buffs.reduce((n, a) => n + (a.shieldHp ?? 0), 0);

export function nativeSkill(unit: Unit) {
  const skill = unit.stats.m4Hero?.skill;
  return skill && (skill.troop === 'all' || skill.troop === unit.category) ? skill : undefined;
}

export function skillValue(b: Battle, unit: Unit, key: string) {
  const skill = unit.stats.m4Hero!.skill;
  return b.m3Rules?.[`skill.${skill.id}.${key}`] ?? skill.values[key];
}

export function strategyValue(b: Battle, name: string) {
  return b.m3Chosen?.includes(name) ? b.m3Rules?.[`strategy.${name}`] ?? 0 : 0;
}

/** 仅行动内使用局部变量；可中断的轮次、首次和标记都持久化在单位上。 */
export function combatStrategy(b: Battle, rng: SeededRNG) {
  const v = b.m3Rules ?? {};
  const value = (name: string) => strategyValue(b, name);
  const lines = b.m1!.units;
  let steps = 0, startingCount = 0;
  let basicChecked = false;
  let messages: string[] = [];
  let healedOthers = 0;
  let overflow: [Unit, number][] = [];
  // 与回放首帧同序；溃散的守军仍在原始名册，不按存活队伍重新编号。
  const defenders = b.units.filter(u => u.side === 'defender');
  function log(name: string, owner: Unit, target: Unit, detail: string) {
    const label = target.side === 'defender' ? `${target.name}（守军${defenders.indexOf(target) + 1}号）` : target.name;
    const text = `第${b.round}轮 ${name} ${owner.name}→${label} ${detail}`;
    lines[owner.uid].effects.push(text);
    messages.push(text);
  }
  // 在同一次随机、同一受击前状态下，逐项撤去增减幅；对比扣盾、上限和最终取整后的实际差额。
  function layers(owner: Unit, target: Unit, raw: number, gear: number, changes: [string, number, Unit?][], guard = false, reflect = false, preview = false) {
    const max = v['combat.guardCap'] ?? 60;
    const calc = (pct: number) => raw * (100 + (guard ? -Math.min(max, pct) : pct)) / 100;
    const shields = reflect ? 0 : shieldHp(target);
    const actual = (pct: number) => Math.round(Math.max(0, Math.min(target.count * getUnitEffectiveSingleHp(target), calc(pct) - shields)));
    const total = changes.reduce((sum, [, amount]) => sum + amount, gear);
    if (preview) return total ? calc(total) : raw;
    for (const [name, amount, credit] of changes) {
      if (!amount && !name.startsWith('武将技·')) continue;
      const before = actual(total - amount), after = actual(total);
      if (before !== after || name.startsWith('武将技·')) log(name, credit ?? owner, target, `伤害 ${before}→${after}（${after >= before ? '+' : '−'}${Math.abs(after - before)}）`);
    }
    return total ? calc(total) : raw;
  }
  function startAction(unit: Unit) {
    steps = 0;
    basicChecked = false;
    startingCount = unit.count;
    messages = [];
    healedOthers = 0;
    overflow = [];
  }
  function onMove(unit: Unit, distance: number) {
    if (!lines[unit.uid]) return;
    steps = distance;
    const m = memory(unit);
    m.moveRound = b.round;
    const bonus = unit.firstMoveBonus ?? 0;
    const normal = getUnitEffectiveMove(unit) - bonus;
    if (bonus && steps > normal) log('神行', unit, unit, `移动 ${normal}→${steps}（+${steps-normal}格）`);
    unit.firstMoveBonus = 0;
  }
  // 看移动后的实际站位、入场时的实兵和轮次。只有原普攻进这里，追加段不再判定。
  function basicCondition(source: Unit, target: Unit) {
    const own = nativeSkill(source);
    if (!own) return;
    switch (own.effect) {
      case 'long_shot': {
        const distance = manhattanDist(source.pos,target.pos), min = skillValue(b,source,'distance');
        return { name: own.name, met: distance >= min, text: `曼哈顿距离 ${distance} 格，至少 ${min} 格` };
      }
      case 'last_stand': {
        const pct = skillValue(b,source,'threshold');
        return { name: own.name, met: source.count * 100 <= source.initialCount * pct,
          text: `击前 ${source.count} / 入场 ${source.initialCount} 兵，不高于 ${pct}%` };
      }
      case 'ambush': return { name: own.name, met: source.enteredOnRound === b.round,
        text: `仅入场首轮（第${source.enteredOnRound}轮）` };
    }
  }
  function offense(source: Unit, target: Unit, damage: number, skill: boolean, gear: number, preview = false) {
    const changes: [string, number, Unit?][] = [];
    const m = memory(source);
    if (!steps) changes.push(['以逸待劳', value('以逸待劳')]);
    else changes.push(['势如破竹', Math.min(steps * value('势如破竹'), v['strategy.势如破竹.cap'] ?? 20)]);
    if (skill && !m.firstSkill) changes.push(['先声夺人', value('先声夺人')]);
    const stacks = Math.floor((source.initialCount - startingCount) * 100 / (source.initialCount * v['strategy.破釜沉舟.step']));
    if (stacks > 0) changes.push(['破釜沉舟', Math.min(stacks * value('破釜沉舟'), v['strategy.破釜沉舟.cap'] ?? 18)]);
    if (target.count * 100 < target.initialCount * v['strategy.斩将.threshold']) changes.push(['斩将', value('斩将')]);
    const { attackers, assist } = memory(target);
    if (attackers?.round === b.round && attackers.ids.some(id => id !== source.uid)) changes.push(['围攻', value('围攻')]);
    if (!skill) {
      const own = nativeSkill(source);
      if (own && own.effect === (steps ? 'charge' : 'hold') && rng.chance(skillValue(b, source, 'proc') / 100)) {
        changes.push([`武将技·${own.name}（${steps ? '移动后' : '未移动'}普攻）`, skillValue(b, source, 'damage')]);
      }
      const check = basicCondition(source,target);
      if (check && !preview) {
        basicChecked = true;
        const proc = skillValue(b,source,'proc'), bonus = skillValue(b,source,'damage');
        const triggered = check.met && rng.chance(proc / 100);
        const result = triggered ? `触发，普攻直伤 +${bonus}%` : check.met ? `未触发，发动率 ${proc}%` : '条件不符，未触发';
        changes.push([`武将技·${check.name}（${check.text}；${result}）`, triggered ? bonus : 0]);
      }
      if (m.inspired) changes.push(['振奋', value('振奋')]);
      if (getUnitSkillRange(source) === 1 && b.units.filter(u => u.side === source.side && adjacent(target, u)).length >= (v['strategy.夹击.min'] ?? 2)) {
        changes.push(['夹击', value('夹击')]);
      }
      if (assist?.round === b.round && assist.uid !== source.uid) changes.push(['策应', value('策应')]);
    }
    return layers(source, target, damage, gear, changes, false, false, preview);
  }
  function defense(source: Unit, target: Unit, damage: number, skill: boolean, gear: number) {
    const changes: [string, number, Unit?][] = [];
    const m = memory(target);
    if (!skill && getUnitSkillRange(source) > 1 && !m.rangedHit) changes.push(['披坚', value('披坚')]);
    if (m.hitRound === b.round) changes.push(['避其锋芒', value('避其锋芒')]);
    if (skill && v[`skill.${source.stats.m4Hero?.skill.id ?? source.stats.skillId}.radius`] && b.units.some(u => u.side === target.side && adjacent(target, u))) {
      changes.push(['护阵', value('护阵')]);
    }
    const broken = memory(source).broken;
    if (broken?.round === b.round) changes.push(['破阵', value('破阵'), b.units.find(u => u.uid === broken.uid)]);
    return layers(target, target, damage, gear, changes, true);
  }
  function counter(unit: Unit, target: Unit, damage: number, gear: number, reflect = false) {
    return layers(unit, target, damage, gear, [['借力', value('借力')]], false, reflect);
  }
  // 一次主动以所有逐目标实伤为准；闪避、全盾、衍生、反击不进入直击集合。
  function recordHits(unit: Unit, action: Event) {
    const skill = action.action === 'skill';
    const ids = skill ? action.targetResults?.filter(r => r.damage).map(r => r.uid) : action.targetUids;
    if (!ids?.length || !action.damage) return;
    const targets = b.units.filter(u => u.side !== unit.side && ids.includes(u.uid));
    const marker = { round: b.round, uid: unit.uid };
    if (unit.side === 'attacker') {
      if (skill) memory(unit).firstSkill = true;
      for (const target of targets) {
        const m = memory(target);
        if (m.attackers?.round !== b.round) m.attackers = { round: b.round, ids: [] };
        if (!m.attackers.ids.includes(unit.uid)) m.attackers.ids.push(unit.uid);
        if (skill && targets.length >= (v['strategy.策应.min'] ?? 2) && value('策应')) m.assist = marker;
        if (!skill && m.assist?.uid !== unit.uid) delete m.assist;
        if (!skill && steps && value('破阵')) m.broken = marker;
      }
    } else {
      delete memory(unit).broken;
      for (const target of targets) {
        lines[target.uid].firstHitTaken = true;
        const m = memory(target);
        m.hitRound = b.round;
        if (!skill && getUnitSkillRange(unit) > 1) m.rangedHit = true;
      }
    }
  }
  function onHeal(unit: Unit, ally: Unit, amount: number, excess: number) {
    if (unit !== ally) healedOthers += amount;
    if (value('振奋')) memory(ally).inspired = true;
    if (excess && value('妙手回春')) overflow.push([ally, excess]);
  }
  function benefit(owner: Unit, target: Unit, name: string, count: number, events: Event[], shield = false) {
    if (!active(target) || count < 1) return;
    const hp = getUnitEffectiveSingleHp(target);
    const actual = shield
      ? addBattleShield(target, name, b.round, count, v, name === '固守')
      : Math.min(target.initialCount - target.count, Math.floor(count));
    if (actual <= 0) return;
    if (!shield) target.count += actual;
    log(name, owner, target, `${shield ? '护盾' : '兵力'} +${actual}兵`);
    events.push({
      round: b.round, actorUid: owner.uid, actorName: owner.name, side: owner.side,
      targetUids: [target.uid], targetPositions: [{ ...target.pos }], skillName: name,
      ...(shield ? { action: 'buff', targetResults: [{ uid: target.uid, shieldHp: actual * hp }] }
        : { action: 'heal', healed: actual, targetResults: [{ uid: target.uid, healed: actual }] }),
      message: messages.pop()!,
    });
  }
  function afterHeal(unit: Unit, events: Event[]) {
    for (const [ally, excess] of overflow) benefit(unit, ally, '妙手回春', excess * value('妙手回春') / 100, events, true);
    if (healedOthers > 0 && value('援护') && !memory(unit).aided) {
      memory(unit).aided = true;
      benefit(unit, unit, '援护', healedOthers * value('援护') / 100, events);
    }
  }
  function recordMissedAmbush() {
    for (const u of b.units) {
      const skill = nativeSkill(u);
      if (skill?.effect === 'ambush' && !u.waitingToEnter && u.enteredOnRound === b.round && lines[u.uid] &&
          !b.events.some(e => e.round === b.round && e.actorUid === u.uid && (e.action === 'attack' || e.action === 'dodge'))) {
        log(`武将技·${skill.name}`,u,u,'入场首轮未普攻，不顺延，未触发，伤害 +0');
      }
    }
  }
  function endRound(events: Event[]) {
    const allies = b.units.filter(u => lines[u.uid] && active(u));
    // 原引擎先衰减过期；其后分阶段生效，不按净兵差推算受疗前的损失。
    for (const ally of allies) {
      const m = memory(ally);
      benefit(ally, ally, '整军', (m.losses ?? 0) * value('整军') / 100, events);
      m.losses = 0;
    }
    for (const ally of allies) {
      if (memory(ally).moveRound !== b.round) benefit(ally, ally, '固守', ally.initialCount * value('固守') / 100, events, true);
    }
  }
  function derived(unit: Unit, action: Event, events: Event[]) {
    if (!action.damage || !active(unit)) return;
    const original = b.units.find(t => t.uid === action.targetUids?.[0]);
    if (!original || original.side === unit.side) return;
    let target = original, raw = 0;
    const shot = getUnitSkillRange(unit) > 1;
    const name = shot ? '连射' : '横扫';
    const factor = value(name);
    if (!factor) return;
    const event: Event = {
      round: b.round, actorUid: unit.uid, actorName: unit.name, side: unit.side,
      action: 'attack', skillName: name, message: '',
    };
    if (shot) {
      if (!active(original) || chebyshevDist(unit.pos, original.pos) > getUnitEffectiveRange(unit) || !rng.chance(factor / 100)) return;
      if (checkPassiveDodge(original, rng, v)) {
        events.push({ ...event, action: 'dodge', isDodge: true, targetUids: [original.uid], targetPositions: [{ ...original.pos }],
          message: `${original.name}闪避了${unit.name}的连射` });
        return;
      }
      const roll = basicDamage(b, unit, target, rng);
      event.isCrit = roll.isCrit;
      event.isPierce = roll.isPierce;
      raw = roll.damage * v['strategy.连射.damage'] / 100;
    } else {
      const troops = Math.floor((action.killed ?? 0) * factor / 100);
      // 固定部署顺序；阵亡目标依然保留原格，不从末帧倒推。
      const other = b.units.find(t => t.side === original.side && adjacent(original,t));
      if (!troops || !other) return;
      target = other;
      raw = troops * getUnitEffectiveSingleHp(target);
    }
    extraHit(unit, target, event, raw, events);
  }
  function extraHit(unit: Unit, target: Unit, event: Event, raw: number, events: Event[], condition = '') {
    if (!(raw > 0)) return;
    const name = event.skillName!;
    const hit = applyDamageToUnit(target, raw, unit, 'derived');
    const absorbed = Math.round(hit.absorbedByShield);
    const detail = `${condition}伤害 +${hit.damage}，实杀 +${hit.lostTroops}${absorbed ? `，耗盾 ${absorbed}` : ''}`;
    if (hit.damage || hit.lostTroops || absorbed) log(name, unit, target, detail);
    events.push({ ...event, targetUids: [target.uid], targetPositions: [{ ...target.pos }],
      damage: hit.damage, killed: hit.lostTroops, message: `${unit.name}【${name}】→${target.name} ${detail}` });
    if (hit.destroyed) events.push({ round: b.round, actorUid: target.uid, actorName: target.name, side: target.side,
      action: 'destroy', targetPositions: [{ ...target.pos }], message: `${target.name}在${name}中溃散！` });
  }
  function firstBasic(unit: Unit, action: Event, events: Event[]) {
    const skill = nativeSkill(unit), m = memory(unit);
    if (!action.damage || !skill || (skill.effect !== 'fire' && skill.effect !== 'inferno') || m.firstBasicRound === b.round) return;
    // 首击已消耗；主目标死亡、没有邻队、概率未中都不能在追击时补发。
    m.firstBasicRound = b.round;
    const center = action.targetPositions?.[0], original = action.targetUids?.[0];
    if (!active(unit) || !center || !original || b.status !== 'ongoing') return;
    const targets = b.units.filter(t => t.side !== unit.side && active(t) && (skill.effect === 'fire'
      ? t.uid === original : t.uid !== original && chebyshevDist(t.pos, center) <= skillValue(b, unit, 'radius')));
    if (!targets.length || !rng.chance(skillValue(b, unit, 'proc') / 100)) return;
    const pct = skillValue(b, unit, 'damage');
    const raw = Math.floor(action.damage * pct / 100);
    for (const target of targets) {
      extraHit(unit, target, { round: b.round, actorUid: unit.uid, actorName: unit.name, side: unit.side,
        action: 'attack', skillName: skill.name, message: '' }, raw, events, `本轮首次普攻实伤 ${action.damage}×${pct}% → `);
    }
  }
  function finishAction(unit: Unit, events: Event[], pursuit: boolean) {
    const action = events.find(e => e.actorUid === unit.uid && ['attack', 'skill', 'heal', 'buff', 'dodge'].includes(e.action));
    if (action && (action.action === 'attack' || action.action === 'skill')) recordHits(unit, action);
    let pursue = false;
    if (action && lines[unit.uid]) {
      // 闪避、零底伤跳过 directDamage；仍须给出判定，不追加随机抽选。
      if (!basicChecked && (action.action === 'attack' || action.action === 'dodge')) {
        const target = b.units.find(t => t.uid === action.targetUids?.[0]);
        const check = target && basicCondition(unit,target);
        if (target && check) log(`武将技·${check.name}`,unit,target,
          `${check.text}；${action.isDodge ? '目标闪避' : '无基础伤害'}，未触发，伤害 +0`);
      }
      if (unit.stats.m4Hero && action.skillId) {
        const control = action.targetResults?.flatMap(r => {
          const target = b.units.find(t => t.uid === r.uid)!;
          const label = target.side === 'defender' ? `守军${defenders.indexOf(target)+1}号` : target.name;
          if (r.stunned) return [`${label}眩晕 ${skillValue(b, unit, 'stunTurns')} 次行动`];
          if (r.atkModPct) return [`${label}降攻 ${skillValue(b, unit, 'shred')}% ${skillValue(b, unit, 'turns')}轮`];
          return [];
        }) ?? [];
        if (control.length) action.message += `；${control.join('、')}`;
        lines[unit.uid].effects.push(`第${b.round}轮 主动 ${action.message}`);
      }
      const m = memory(unit);
      const killed = action.damage && action.targetUids?.some(id => b.units.some(t => t.uid === id && t.side !== unit.side && !t.alive));
      if (action.action === 'attack') {
        firstBasic(unit, action, events);
        derived(unit, action, events);
      }
      // 仅原普攻或主动技淘汰目标才符合条件；先结算所有反应/衍生，再查双方存活。
      if (!pursuit && killed && active(unit) && (m.pursued ?? 0) < value('乘胜追击') &&
          b.units.some(t => t.side !== unit.side && active(t))) {
        m.pursued = (m.pursued ?? 0) + 1;
        log('乘胜追击', unit, unit, '追加行动 +1次');
        pursue = true;
      }
      if (action.action === 'heal') afterHeal(unit, events);
      if (action.action === 'attack') memory(unit).inspired = false;
      if (action.action === 'attack' && unit.basicRangeBonus) {
        const target = b.units.find(t => t.uid === action.targetUids?.[0])!;
        const range = getUnitSkillRange(unit);
        if (chebyshevDist(unit.pos, target.pos) > range) log('强弓',unit,target,`普攻射程 ${range}→${range + unit.basicRangeBonus}（+${unit.basicRangeBonus}格）`);
      }
    }
    if (action && unit.side === 'defender' && value('背水一战')) {
      for (const ally of b.units) {
        if (!lines[ally.uid] || !active(ally) || !action.targetUids?.includes(ally.uid)) continue;
        const m = memory(ally);
        const damage = action.targetResults?.find(r => r.uid === ally.uid)?.damage ?? action.damage;
        if (damage && !m.emergency && ally.count * 100 < ally.initialCount * v['strategy.背水一战.threshold']) {
          m.emergency = true;
          benefit(ally, ally, '背水一战', ally.initialCount * value('背水一战') / 100, events, true);
        }
      }
    }
    if (action && messages.length) action.message += `；${messages.join('；')}`;
    return pursue;
  }
  return { startAction, onMove, offense, defense, counter, finishAction, onHeal, endRound, recordMissedAmbush, log };
}
