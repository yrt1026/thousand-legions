import { describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { BattleGridCanvas } from '../src/ui/canvas/BattleGridCanvas';
import { BattleReplayViewer } from '../src/ui/canvas/BattleReplayViewer';
import {
  applyDamageToUnit, buildCityBattleReport, checkPassiveCounter, createCityBattleSession,
  deployArmyToBattle, processRoundEndStatuses, resolveSkillCast, stepCityBattleUnit,
  beginBattleRound, computeUnitEffectiveAttack, previewGlobalTurnQueue, retreatBattleUnit,
  selectTarget, stepCityBattleRound,
  getPassiveDamageReducePct, getUnitEffectiveRange, getBuffStatMods, checkPassiveDodge, computeEffectiveAgility,
} from '../src/engine/combat';
import { buildBattleGeneralSnapshot } from '../src/engine/economy/battleSnapshot';
import { createGeneralFromTemplate } from '../src/engine/economy/generalEngine';
import { createEmptyModifiers } from '../src/engine/economy/domesticAndCourt';
import { generateRandomEquipment } from '../src/engine/economy/equipAndGemEngine';
import { GENERAL_TEMPLATE_MAP, SKILLS } from '../src/data';
import { SeededRNG } from '../src/engine/rng';
import type { CityBattleSession } from '../src/types/combat';
import type { CityState, GameState } from '../src/types/state';
import type { SkillId, TroopTypeId } from '../src/types/config';

function duel(skillId: SkillId | null = null, troopTypeId: TroopTypeId = 'archer_1', powerMultiplier = 1) {
  const city = {
    id: 'target', name: '目标', x: 0, y: 0, cityDefenseBonusPct: 20,
    garrisonUnits: [{
      id: 'd', monsterName: '守军', monsterLevel: 10, troopTypeId: 'infantry_1',
      count: 1000, maxCount: 1000, stats: { bravery: 18, toughness: 18, agility: 22 },
      powerMultiplier, skillId: null,
    }],
  } as CityState;
  const battle = createCityBattleSession({
    id: 'duel', city, day: 1, rngState: 42,
    neighbors: [{ id: 'west', name: '西', x: -1, y: 0 }, { id: 'east', name: '东', x: 1, y: 0 }],
  });
  const enemy = battle.units[0];
  const actor = deployArmyToBattle(battle, {
    general: { ...enemy.stats, id: 'a', name: '攻方', skillId, skillLevel: 1, agility: 100, intellect: 80, defBonusPct: 0 },
    troopTypeId, count: 100, grainRemaining: 1000,
  }, 'west');
  actor.pos = { col: enemy.pos.col - 1, row: enemy.pos.row };
  return { battle, actor, enemy, rng: new SeededRNG('m5-duel') };
}

describe('03 路口、选敌和行动时序', () => {
  it('M7.3 同口同批立即并列入场；不排队且战报计入所有参战队伍', () => {
    const { battle, actor } = duel();
    battle.m1={warned:false,pending:null,units:{}};
    const send = (uid: string) => deployArmyToBattle(battle, {
      uid, general: { ...actor.stats, id: uid }, troopTypeId: 'infantry_1', count: 10, grainRemaining: 10,
    }, 'east');
    const units = ['a','b','c','z','d'].map(send);
    expect(units.every(u => !u.waitingToEnter)).toBe(true);
    expect(new Set(units.map(u => u.enteredOnRound)).size).toBe(1);
    expect(units.every(u => !battle.units.some(enemy => enemy.side !== u.side && enemy.alive && !enemy.retreated && enemy.pos.col === u.pos.col && enemy.pos.row === u.pos.row))).toBe(true);
    expect(battle.events.filter(e => e.action === 'enter' && units.some(u => u.uid === e.actorUid))).toHaveLength(5);
    expect(battle.totalAttackerInitial).toBe(150);
  });

  it('同敏的两支老队按高兵阶而非入场先后排序；本轮新入仍靠后', () => {
    const { battle, actor, enemy } = duel(null, 'infantry_4');
    actor.stats.agility = enemy.stats.agility;
    expect(previewGlobalTurnQueue(battle)).toEqual([enemy.uid, actor.uid]);
    battle.round = 1;
    expect(previewGlobalTurnQueue(battle)).toEqual([actor.uid, enemy.uid]);
  });

  it.each(['nearest', 'highest_troops', 'lowest_troops', 'highest_attack'] as const)('%s 同值同切比雪夫距离直接比 ID', (preference) => {
    const { battle, actor, enemy } = duel();
    actor.targetPreference = preference;
    battle.units.push({ ...enemy, uid: 'aaa', pos: { ...enemy.pos, row: enemy.pos.row + 1 } });
    expect(selectTarget(battle, actor)?.uid).toBe('aaa');
  });

  it('04 野城单队周目攻防乘数只算一次，不放大生命、敏捷或城防百分比', () => {
    const normal = duel().enemy;
    const { enemy } = duel(null, 'archer_1', 1.45);
    expect(computeUnitEffectiveAttack(enemy)).toBeCloseTo(computeUnitEffectiveAttack(normal) * 1.45);
    expect(enemy.baseDef).toBeCloseTo(normal.baseDef * 1.45);
    expect(enemy.stats.defBonusPct).toBe(0.2);
    expect(enemy.singleHp).toBe(normal.singleHp);
    expect(enemy.stats.agility).toBe(normal.stats.agility);
    expect(enemy.stats.skillId).toBeNull();
  });

  it('试炼和真实断粮均原地受击不行动，真实城战继续', () => {
    for (const trial of [true, false]) {
      const { battle, actor, enemy, rng } = duel();
      if (trial) battle.secretRealmId = 'julu';
      actor.grainRemaining = 0;
      enemy.count = 1;
      const events = stepCityBattleRound(battle, rng);
      expect(actor.starved).toBe(true);
      expect(events.filter(e => e.actorUid === actor.uid).map(e => e.action)).toEqual(['starve']);
      if (!trial) expect(battle.status).toBe('ongoing');
    }
  });
});

describe('03 共享技能、触发和实时范围', () => {
  it.each(['G31', 'G32', 'G33', 'G34', 'G35'])('%s 按技能表触发，不借用原持有人身份，试炼敌我同效', id => {
    const gen = GENERAL_TEMPLATE_MAP[id];
    const { actor, enemy, battle, rng } = duel(gen.skillId, `${gen.generalClass as 'infantry' | 'archer' | 'cavalry'}_1`);
    actor.templateId = actor.stats.templateId = id;
    actor.name = actor.stats.name = gen.name;
    battle.secretRealmId = 'chibi';
    actor.side = 'defender';
    enemy.side = 'attacker';
    actor.stats.promotionTier = 1;
    actor.stats.skillProcBonusPct = 1;
    rng.next = () => 0.1;
    if (gen.skillId === 'ancient_evil') {
      expect(getPassiveDamageReducePct(actor)).toBe(0.25);
      expect(checkPassiveCounter(actor, enemy, 100, rng).counterEvent?.actorName).toBe(gen.name);
    } else {
      const event = stepCityBattleUnit(battle, rng).find(e => e.action === 'skill');
      expect(event).toMatchObject({ actorName: gen.name, side: 'defender', skillId: gen.skillId });
      expect(event!.damage).toBeGreaterThan(0);
    }
    expect(SKILLS[gen.skillId].generalNames).toContain(gen.name);
  });

  it.each(['heaven_rain', 'linked_burn'] as const)('%s 智谋决定发动，勇武决定伤害', skill => {
    const damage = (bravery: number, intellect: number) => {
      const { battle, actor, enemy, rng } = duel(skill);
      Object.assign(actor.stats, { bravery, intellect });
      return resolveSkillCast(battle, actor, enemy.pos, rng)[0].damage!;
    };
    expect(damage(20, 120)).toBe(damage(20, 20));
    expect(damage(120, 20)).toBeGreaterThan(damage(20, 20));
  });

  it('锦帆只从实时射程内按有效防御取最脆，不跨场点杀弓兵', () => {
    const { actor, enemy, battle, rng } = duel('brocade_raid', 'cavalry_1');
    actor.stats.rangeBonus = 2;
    actor.buffs.push({ id: 'r', name: 'r', kind: 'debuff', turnsRemaining: 1, rangeMod: -1 });
    expect(getUnitEffectiveRange(actor)).toBe(2);
    battle.units.push({ ...enemy, uid: 'far', category: 'archer', pos: { col: 14, row: 8 } },
      { ...enemy, uid: 'near', pos: { col: 13, row: 8 }, stats: { ...enemy.stats, toughness: 1 } });
    expect(resolveSkillCast(battle, actor, enemy.pos, rng)[0].targetUids).toEqual(['near', enemy.uid]);
  });

  it('虎痴只打相邻；不可越射程、跨兵种或在门外施技', () => {
    const { actor, enemy, battle, rng } = duel('tiger_smash', 'infantry_1');
    const outside = { ...enemy, uid: 'outside', pos: { col: 13, row: 8 } };
    battle.units.push(outside);
    expect(resolveSkillCast(battle, actor, enemy.pos, rng)[0].targetUids).toEqual([enemy.uid]);
    expect(resolveSkillCast(battle, actor, outside.pos, rng)).toEqual([]);
    actor.waitingToEnter = true;
    expect(resolveSkillCast(battle, actor, enemy.pos, rng)).toEqual([]);
    actor.waitingToEnter = false;
    actor.category = 'cavalry';
    expect(resolveSkillCast(battle, actor, enemy.pos, rng)).toEqual([]);
  });

  it('张角未转只驱散降伤，无额外谋伤；效果为降伤而非降攻', () => {
    const { actor, enemy, battle, rng } = duel('yellow_sorcery');
    enemy.buffs.push({ id: 'x', kind: 'buff', name: 'x', turnsRemaining: 2, shieldHp: 100 });
    expect(resolveSkillCast(battle, actor, enemy.pos, rng)[0].damage).toBe(0);
    expect(enemy.count).toBe(enemy.initialCount);
    expect(enemy.buffs).toHaveLength(1);
    expect(getBuffStatMods(enemy).atkModPct).toBe(0);
    const plain = duel().enemy;
    const attack = (debuffed: boolean) => {
      const setup = duel();
      setup.actor.count = 1000;
      setup.enemy.stats.agility = 500;
      setup.enemy.buffs = debuffed ? enemy.buffs : plain.buffs;
      return stepCityBattleUnit(setup.battle, setup.rng).find(e => e.action === 'attack')!.damage!;
    };
    expect(Math.abs(attack(true) - attack(false) * 0.75)).toBeLessThanOrEqual(1);
  });

  it('反击按阶位概率和兵科限制；媚术一转上限65%', () => {
    const { actor, enemy, rng } = duel('ancient_evil', 'cavalry_1');
    rng.next = () => 0;
    expect(getPassiveDamageReducePct(actor)).toBe(0);
    expect(checkPassiveCounter(actor, enemy, 100, rng).triggered).toBe(false);
    actor.category = 'infantry';
    actor.stats.toughness = 100;
    rng.next = () => 0.36;
    expect(checkPassiveCounter(actor, enemy, 100, rng).triggered).toBe(false);
    actor.stats.skillId = 'charm';
    actor.stats.promotionTier = 1;
    actor.stats.agility = 300;
    rng.next = () => 0.66;
    expect(checkPassiveDodge(actor, rng)).toBe(false);
    actor.stats.promotionTier = 2;
    expect(checkPassiveDodge(actor, rng)).toBe(true);
  });
});

describe('03 观战与逐次结算', () => {
  it('试算和并行会战不能改变真实战场的状态标识', () => {
    const { battle, actor, enemy, rng } = duel('linked_burn');
    const preview = structuredClone(battle);
    resolveSkillCast(preview, preview.units[1], preview.units[0].pos, SeededRNG.fromState(rng.getState()));
    resolveSkillCast(battle, actor, enemy.pos, rng);
    expect(battle.units).toEqual(preview.units);
  });

  it('无入口候入状态；确认出征后立即登记到战场', () => {
    const { battle, actor, enemy } = duel();
    battle.m1={warned:false,pending:null,units:{}};
    const input = { general: { ...actor.stats, id: 'z' }, troopTypeId: 'archer_1' as const, count: 1, grainRemaining: 3 };
    expect(() => deployArmyToBattle(battle, input, 'bad')).toThrow(/路口/);
    beginBattleRound(battle);
    const waiting = deployArmyToBattle(battle, input, 'west');
    expect(waiting.waitingToEnter).toBe(false);
    expect(applyDamageToUnit(enemy, 5000, waiting).damage).toBeGreaterThan(0);
    expect(waiting.pos.col).toBeGreaterThanOrEqual(0);
  });

  it('只减益的技能不生成虚假暴击、破击与战绩', () => {
    const { actor, battle, enemy, rng } = duel('rumor');
    rng.next = () => 0;
    expect(resolveSkillCast(battle, actor, enemy.pos, rng)[0]).toMatchObject({ damage: 0, killed: 0, isCrit: false, isPierce: false });
  });

  it('立即进场队伍可检视；回放保留当时的数值', () => {
    const { battle, actor, rng } = duel('hundred_paces');
    battle.m1={warned:false,pending:null,units:{}};
    actor.stats.promotionTier = 2;
    actor.stats.rangeBonus = 1;
    beginBattleRound(battle);
    const queued = deployArmyToBattle(battle, {
      general: { ...actor.stats, id: 'z', name: '入口队' }, troopTypeId: 'archer_1', count: 1, grainRemaining: 3,
    }, 'west');
    const noop = () => {};
    const view = renderToStaticMarkup(createElement(BattleGridCanvas, {
      battle, onStepUnit: noop, onStepRound: noop, onAutoResolve: noop,
      onRetreatUnit: noop, onRetreatAll: noop, onCloseWatch: noop,
    }));
    for (const label of ['攻 2队', '入口队', '射程 5', '跳过直出战报', '8×']) expect(view).toContain(label);
    stepCityBattleRound(battle, rng);
    const report = buildCityBattleReport(battle, 1, 0);
    const frame = report.replay!.frames[0];
    expect(frame.units.find(u => u.uid === actor.uid)).toMatchObject({ effectiveRange: 5, effectiveMove: 2 });
    expect(frame.units.some(u => u.uid === queued.uid)).toBe(false);
    const replay = renderToStaticMarkup(createElement(BattleReplayViewer, { replay: report.replay!, title: report.title }));
    expect(replay).toContain('8×');
  });

  it('眩晕未轮到时保留，不重复扣粮或多算持续伤', () => {
    const { battle, actor, enemy, rng } = duel();
    actor.buffs.push({ id: 'stun', kind: 'debuff', name: '眩晕', turnsRemaining: 1, stunned: true },
      { id: '毒', kind: 'debuff', name: '毒', turnsRemaining: 2, poisonPct: 0.1, sourceUid: enemy.uid });
    expect(processRoundEndStatuses(battle).map(e => e.action)).toEqual(['dot']);
    expect(stepCityBattleUnit(battle, rng).map(e => e.action)).toEqual(['stun']);
    expect(actor.grainRemaining).toBe(1000);
    expect(actor.count).toBe(90);
    expect(stepCityBattleRound(battle, rng).filter(e => e.action === 'dot')).toHaveLength(1);
    expect(actor.buffs).toHaveLength(0);
  });

  it.each(['benevolence', 'joint_defense'] as const)('%s 围绕自身，必含自己，不可捎带圈外友军', skill => {
    const { actor, battle, rng } = duel(skill, 'infantry_1');
    const offset = (n: number) => ({ col: actor.pos.col - n, row: actor.pos.row });
    battle.units.push({ ...actor, uid: 'friend', buffs: [], pos: offset(1) }, { ...actor, uid: 'far', buffs: [], pos: offset(2) });
    expect(resolveSkillCast(battle, actor, offset(1), rng)[0]).toMatchObject({ areaCenter: actor.pos, targetUids: [actor.uid, 'friend'] });
  });

  it('强袭二转包含直线第三格并扫荡主目标3×3，首击必暴', () => {
    const { actor, enemy, battle, rng } = duel('fierce_assault', 'cavalry_1');
    actor.stats.promotionTier = 2;
    rng.next = () => 0.99;
    battle.units.push({ ...enemy, uid: 'third', pos: { col: actor.pos.col + 3, row: actor.pos.row } },
      { ...enemy, uid: 'wing', pos: { col: enemy.pos.col, row: enemy.pos.row + 1 } });
    expect(resolveSkillCast(battle, actor, enemy.pos, rng)[0]).toMatchObject({ targetUids: [enemy.uid, 'wing', 'third'], isCrit: true });
  });
});

describe('04 战斗装备快照', () => {
  function equipped() {
    const state = { equipment: {}, techs: {} } as GameState;
    const gen = createGeneralFromTemplate(GENERAL_TEMPLATE_MAP.G01, 1, 'home', null, 'id');
    gen.troopTypeId = 'archer_1';
    const rng = new SeededRNG(123);
    const mods = createEmptyModifiers();
    for (const slot of ['weapon', 'armor', 'boots', 'mount'] as const) {
      const item = generateRandomEquipment('set_purple', 40, rng, 'white_tiger', slot);
      item.affixes = [];
      item.primaryStatBonus = {};
      state.equipment[item.id] = item;
      gen.equipmentIds[slot] = item.id;
    }
    return { state, gen, mods, snapshot: () => buildBattleGeneralSnapshot(state, gen, mods) };
  }

  it('白虎先手独立于敏捷技能率，疾风营半点不截断，统率封顶', () => {
    const { gen, mods, state, snapshot } = equipped();
    const { actor } = duel();
    mods.campAgilityFlat = 1.5;
    state.equipment[gen.equipmentIds.mount!].primaryStatBonus.leadership = 20;
    actor.stats = snapshot();
    expect(actor.stats.agility).toBe(gen.stats.agility + 12 + 1.5);
    expect(computeEffectiveAgility(actor)).toBeCloseTo(actor.stats.agility * 1.15);
    expect(actor.stats.leadership).toBe(100);
  });

  it('青龙只给物理主动的下一轮加暴击，击破回自身10%兵，封顶不复活', () => {
    const { actor, enemy, battle, rng } = duel('divine_shot');
    actor.stats.postSkillCritPct = 0.25;
    actor.stats.killHealPct = 0.1;
    actor.count = 55;
    enemy.count = 1;
    rng.next = () => 0.2;
    expect(resolveSkillCast(battle, actor, enemy.pos, rng)[0].isCrit).toBe(false);
    expect(actor.count).toBe(65);
    processRoundEndStatuses(battle);
    expect(getBuffStatMods(actor).critModPct).toBe(0.25);
    processRoundEndStatuses(battle);
    expect(getBuffStatMods(actor).critModPct).toBe(0);
    enemy.alive = true;
    enemy.count = 100;
    actor.stats.skillId = 'chibi_fire';
    resolveSkillCast(battle, actor, enemy.pos, rng);
    processRoundEndStatuses(battle);
    expect(getBuffStatMods(actor).critModPct).toBe(0);
  });

  it('物理/谋略按本次出手分流，物理丸与谋伤词条不串用；固守影响触发而非反伤', () => {
    const { mods, gen, state, snapshot } = equipped();
    const attack = (cast: boolean) => {
      const { actor, enemy, battle, rng } = duel();
      actor.stats = snapshot();
      actor.stats.agility = 100;
      rng.next = () => 0.99;
      if (cast) return resolveSkillCast(battle, actor, enemy.pos, rng)[0].damage!;
      return stepCityBattleUnit(battle, rng).find(e => e.action === 'attack')!.damage!;
    };
    const plain = attack(false), skill = attack(true);
    mods.hqStrategyDmgPct = 20;
    expect(attack(false)).toBe(plain);
    expect(attack(true)).toBeGreaterThan(skill);
    mods.hqStrategyDmgPct = 0;
    gen.pills.power = true;
    expect(attack(false)).toBeGreaterThan(plain);
    expect(attack(true)).toBe(skill);
    mods.hqDodgeCounterPct = 8;
    expect(snapshot().counterDmgBonusPct).toBe(0);
    const armor = state.equipment[gen.equipmentIds.armor!];
    armor.affixes = [{ key: 'strategyReducePct', label: '谋略减伤', value: 15, isPercent: true }];
    const { actor } = duel();
    actor.stats = snapshot();
    expect(getPassiveDamageReducePct(actor)).toBe(0);
  });

  it('坐骑暴伤只作用于暴击，破甲技法也适用于普攻', () => {
    const { mods, gen, state, snapshot } = equipped();
    const attack = (critical: boolean) => {
      const { actor, enemy, battle, rng } = duel();
      actor.stats = { ...snapshot(), skillId: null, agility: 100, critChancePct: critical ? 1 : 0 };
      rng.next = () => 0.5;
      enemy.baseDef = 200;
      return stepCityBattleUnit(battle, rng).find(e => e.action === 'attack')!.damage!;
    };
    const plain = attack(false), crit = attack(true);
    state.equipment[gen.equipmentIds.mount!].affixes = [{ key: 'critDmgPct', label: '暴伤', value: 15, isPercent: true }];
    expect(attack(false)).toBe(plain);
    expect(attack(true)).toBeGreaterThan(crit);
    mods.hqIgnoreDefPct = 15;
    expect(attack(false)).toBeGreaterThan(plain);
  });
});

describe('05 个人战绩', () => {
  it('扣盾后按真实承伤封顶，不重复记死队，不结算友伤', () => {
    const { actor, enemy } = duel();
    enemy.count = 3;
    enemy.buffs.push({ id: 'shield', kind: 'buff', name: '盾', turnsRemaining: 1, shieldHp: 100 });
    applyDamageToUnit(enemy, 90, actor);
    expect(actor.totalDamageDealt).toBe(0);
    applyDamageToUnit(enemy, 35, actor);
    expect(actor.totalDamageDealt).toBe(25);
    applyDamageToUnit(enemy, 1e9, actor);
    expect(applyDamageToUnit(enemy, 1e9, actor).destroyed).toBe(false);
    expect(actor.totalDamageDealt).toBe(25 + 2 * enemy.singleHp);
    expect(enemy.totalDamageTaken).toBe(actor.totalDamageDealt);
    expect(actor.totalKills).toBe(3);
    applyDamageToUnit({ ...actor, uid: 'ally' }, 1e6, actor);
    expect(actor.totalKills).toBe(3);
  });

  it.each([null, 'divine_shot'] as const)('普攻/主动 %s 仅记残兵有效血量，回放和战报同源', (skill) => {
    const { actor, enemy, battle, rng } = duel(skill);
    enemy.count = enemy.initialCount = 1;
    const events = skill ? resolveSkillCast(battle, actor, enemy.pos, rng) : stepCityBattleUnit(battle, rng);
    expect(events.find(e => e.action === (skill ? 'skill' : 'attack'))?.damage).toBe(enemy.singleHp);
    expect(buildCityBattleReport(battle, 1, 0).unitStats[0]).toMatchObject({ kills: 1, damageDealt: enemy.singleHp });
  });

  it('反击伤害归反击者而非先手方', () => {
    const { actor, enemy, rng } = duel('counter_strike', 'infantry_1');
    enemy.count = 1;
    for (let i = 0; i < 50 && enemy.alive; i++) {
      const hit = checkPassiveCounter(actor, enemy, 10, rng);
      if (hit.triggered) expect(hit.counterEvent?.damage).toBe(enemy.singleHp);
    }
    expect(actor.totalKills).toBe(1);
    expect(actor.totalDamageDealt).toBe(enemy.singleHp);
    expect(enemy.totalKills).toBe(0);
  });

  it.each(['linked_burn', 'spirit_fire', 'chaos_poison'] as const)('%s 读档后持续伤归已离场的原施法队', (skill) => {
    const { battle, actor, enemy, rng } = duel(skill);
    resolveSkillCast(battle, actor, enemy.pos, rng);
    actor.retreated = true;
    enemy.count = 1;
    const restored: CityBattleSession = JSON.parse(JSON.stringify(battle));
    const dot = processRoundEndStatuses(restored).find(e => e.action === 'dot');
    expect(dot).toMatchObject({ actorUid: actor.uid, side: actor.side, killed: 1, targetUids: [enemy.uid] });
    expect(restored.units[1].totalKills).toBe(actor.totalKills + 1);
    expect(restored.units[1].totalDamageDealt).toBe(actor.totalDamageDealt + dot!.damage!);
    expect(dot!.damage!).toBeLessThanOrEqual(enemy.singleHp);
  });
});
