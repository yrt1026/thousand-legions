import { describe, expect, it } from 'vitest';
import { BOW_MELEE_PENALTY, TROOPS } from '../src/data';
import {
  autoFinishBattle,
  calculateAttackDamage,
  calculateSkillProcChance,
  calculateTierSuppress,
  checkPassiveCounter,
  checkPassiveDodge,
  createCityBattleSession,
  deployArmyToBattle,
  getCounterMultiplier,
  restoreBattleRng,
} from '../src/engine/combat';
import { SeededRNG } from '../src/engine/rng';
import type { BattleGeneralSnapshot, BattleUnitState } from '../src/types/combat';
import type { CityState } from '../src/types/state';

function makeGeneralSnapshot(overrides: Partial<BattleGeneralSnapshot> = {}): BattleGeneralSnapshot {
  return {
    id: 'g_test',
    templateId: 'G03',
    name: '测试武将',
    level: 30,
    promotionTier: 1,
    generalClass: 'cavalry',
    affinity: 'azure_dragon',
    leadership: 97,
    bravery: 110,
    toughness: 80,
    intellect: 60,
    agility: 80,
    skillId: 'sweeping_slash',
    atkBonusPct: 0.22 + 0.3 + 0.1,
    defBonusPct: 0.22 + 0.3,
    hpBonusPct: 0,
    flatAtk: 0,
    flatDef: 0,
    flatHp: 0,
    bonusDmgPerTroopPower: 0,
    critChancePct: 0.05,
    pierceChancePct: 0.05,
    dodgeChancePct: 0,
    skillProcBonusPct: 0,
    dmgReducePct: 0,
    archerCritBonusPct: 0,
    strategyIgnoreDefPct: 0,
    firstTurnDmgPct: 0,
    postSkillCritPct: 0,
    killHealPct: 0,
    frontlineRegenPct: 0,
    counterDmgBonusPct: 0,
    battleGrainReducePct: 0,
    ...overrides,
  };
}

function makeDummyUnit(overrides: Partial<BattleUnitState> = {}): BattleUnitState {
  const stats = makeGeneralSnapshot(overrides.stats);
  const troop = TROOPS[overrides.troopTypeId ?? 'cavalry_3'];
  return {
    uid: 'u_test',
    side: 'attacker',
    generalId: stats.id,
    templateId: stats.templateId,
    name: stats.name,
    troopTypeId: troop.id,
    category: troop.category,
    tier: troop.tier,
    pos: { col: 4, row: 7 },
    count: 1000,
    maxCount: 1000,
    initialCount: 1000,
    singleHp: troop.hp,
    baseAtk: troop.atk,
    baseDef: troop.def,
    gridMove: troop.gridMove,
    gridRange: troop.gridRange,
    battleGrainPerTroop: troop.battleGrainPerTroop,
    grainRemaining: 10000,
    starved: false,
    enteredOnRound: 0,
    justEntered: false,
    targetPreference: 'nearest',
    alive: true,
    retreated: false,
    buffs: [],
    stats,
    totalDamageDealt: 0,
    totalDamageTaken: 0,
    totalKills: 0,
    lockedTargetUid: null,
    ...overrides,
  };
}

function makeTestCity(): CityState {
  return {
    id: 'c_test',
    name: '测试城',
    kind: 'outer',
    ring: 1,
    biome: 'zhongyuan',
    zoneIndex: 0,
    x: 500,
    y: 500,
    owner: 'neutral',
    tier: 4,
    production: { forestPct: 100, fertilityPct: 100, orePct: 100, tempFertilityBonusPct: 0 },
    domestic: { stability: 500, traffic: 500, defense: 500 },
    governorGeneralId: null,
    governorPolicy: null,
    cityDefenseBonusPct: 18,
    garrisonUnits: [
      {
        id: 'def_1',
        monsterName: '关隘贼军',
        monsterLevel: 20,
        troopTypeId: 'infantry_2',
        count: 600,
        maxCount: 600,
        stats: { bravery: 34, toughness: 34, agility: 40 },
        skillId: null,
      },
      {
        id: 'def_2',
        monsterName: '关隘贼军',
        monsterLevel: 20,
        troopTypeId: 'archer_2',
        count: 450,
        maxCount: 450,
        stats: { bravery: 34, toughness: 34, agility: 40 },
        skillId: null,
      },
    ],
    lastBattleSnapshot: null,
    grainStock: 0,
    revealed: true,
    firstCleared: false,
    fiefId: null,
  };
}

describe('Combat Math & M1.5 Damage Engine', () => {
  it('reproduces calibrated Doc 03 §6.4 Guan Yu sanity check (basic ~1,051±10, sweeping_slash T1 ~1,840±15)', () => {
    const baseParams = {
      attackerCategory: 'cavalry' as const,
      attackerTier: 3,
      attackerCount: 3200,
      baseAtk: TROOPS.cavalry_3.atk, // 68
      bravery: 110,
      atkBonusPct: 0.62, // 职业一转 +22% + 骑兵科技 Lv.10 +30% + 烈火营 Lv.5 +10%
      defenderCategory: 'archer' as const,
      defenderTier: 3,
      defenderCount: 3000,
      baseDef: TROOPS.archer_3.def, // 36
      toughness: 75,
      defBonusPct: 0.2, // 城防 +20%
      defenderSingleHp: 201.6, // 168 * 1.2
      randRoll: 1.0,
    };

    const basic = calculateAttackDamage(baseParams);
    expect(basic.unitAtk).toBeCloseTo(184.96, 2);
    expect(basic.unitDef).toBeCloseTo(70.2, 2);
    expect(basic.counterRate).toBe(1.25);
    expect(Math.abs(basic.lostTroops - 1051)).toBeLessThanOrEqual(10);

    const sweepingSlash = calculateAttackDamage({
      ...baseParams,
      skillMult: 1.75,
      isBasicAttack: false,
    });
    expect(Math.abs(sweepingSlash.lostTroops - 1840)).toBeLessThanOrEqual(15);
  });

  it('verifies counter triangle (inf>cav>arc>inf 1.25, reverse 0.85), archer range=3 & melee 0.80x, 4-tier suppress [0.50, 1.60], and proc clamp [0.12, 0.75]', () => {
    // 步克骑 1.25 / 骑克弓 1.25 / 弓克步 1.25，逆向 0.85
    expect(getCounterMultiplier('infantry', 'cavalry')).toBe(1.25);
    expect(getCounterMultiplier('cavalry', 'archer')).toBe(1.25);
    expect(getCounterMultiplier('archer', 'infantry')).toBe(1.25);
    expect(getCounterMultiplier('cavalry', 'infantry')).toBe(0.85);
    expect(getCounterMultiplier('archer', 'cavalry')).toBe(0.85);
    expect(getCounterMultiplier('infantry', 'archer')).toBe(0.85);

    // 弓兵隔 2 格射程 === 3 与贴脸 dist === 1 衰减 0.80×
    expect(TROOPS.archer_1.gridRange).toBe(3);
    expect(TROOPS.archer_2.gridRange).toBe(3);
    expect(TROOPS.archer_3.gridRange).toBe(3);
    expect(TROOPS.archer_4.gridRange).toBe(3);

    const bowRanged = calculateAttackDamage({
      attackerCategory: 'archer',
      attackerTier: 3,
      attackerCount: 400,
      baseAtk: TROOPS.archer_3.atk,
      bravery: 100,
      atkBonusPct: 0,
      defenderCategory: 'infantry',
      defenderTier: 3,
      defenderCount: 400,
      baseDef: TROOPS.infantry_3.def,
      toughness: 50,
      defBonusPct: 0,
      defenderSingleHp: TROOPS.infantry_3.hp,
      distance: 3,
      isBasicAttack: true,
      randRoll: 1.0,
    });
    const bowMelee = calculateAttackDamage({
      attackerCategory: 'archer',
      attackerTier: 3,
      attackerCount: 400,
      baseAtk: TROOPS.archer_3.atk,
      bravery: 100,
      atkBonusPct: 0,
      defenderCategory: 'infantry',
      defenderTier: 3,
      defenderCount: 400,
      baseDef: TROOPS.infantry_3.def,
      toughness: 50,
      defBonusPct: 0,
      defenderSingleHp: TROOPS.infantry_3.hp,
      distance: 1,
      isBasicAttack: true,
      randRoll: 1.0,
    });
    expect(bowMelee.meleePenalty).toBe(BOW_MELEE_PENALTY);
    expect(bowMelee.finalDamage).toBeCloseTo(bowRanged.finalDamage * 0.8, 4);

    // 破击 0.55× 折防
    const normal = calculateAttackDamage({
      attackerCategory: 'infantry',
      attackerTier: 3,
      attackerCount: 500,
      baseAtk: TROOPS.infantry_3.atk,
      bravery: 100,
      atkBonusPct: 0,
      defenderCategory: 'infantry',
      defenderTier: 3,
      defenderCount: 500,
      baseDef: TROOPS.infantry_3.def,
      toughness: 100,
      defBonusPct: 0,
      defenderSingleHp: TROOPS.infantry_3.hp,
      isPierce: false,
      randRoll: 1.0,
    });
    const pierced = calculateAttackDamage({
      attackerCategory: 'infantry',
      attackerTier: 3,
      attackerCount: 500,
      baseAtk: TROOPS.infantry_3.atk,
      bravery: 100,
      atkBonusPct: 0,
      defenderCategory: 'infantry',
      defenderTier: 3,
      defenderCount: 500,
      baseDef: TROOPS.infantry_3.def,
      toughness: 100,
      defBonusPct: 0,
      defenderSingleHp: TROOPS.infantry_3.hp,
      isPierce: true,
      randRoll: 1.0,
    });
    expect(pierced.effectiveDef).toBeCloseTo(normal.unitDef * 0.55, 6);
    expect(pierced.finalDamage).toBeGreaterThan(normal.finalDamage);

    // 4 阶压制 [0.50, 1.60]
    expect(calculateTierSuppress(1, 4)).toBe(0.5);
    expect(calculateTierSuppress(1, 6)).toBe(0.5);
    expect(calculateTierSuppress(4, 1)).toBe(1.6);
    expect(calculateTierSuppress(8, 1)).toBe(1.6);
    expect(calculateTierSuppress(3, 2)).toBeCloseTo(1.2, 6);
    expect(calculateTierSuppress(2, 3)).toBeCloseTo(0.8, 6);
    expect(calculateTierSuppress(3, 3)).toBe(1.0);

    // 技发概率钳位 [0.12, 0.75]
    expect(calculateSkillProcChance(0.01, 0, 0, 0)).toBe(0.12);
    expect(calculateSkillProcChance(0.9, 200, 10, 0.5)).toBe(0.75);
    expect(calculateSkillProcChance(0.22, 100, 5, 0)).toBeCloseTo(0.22 + 0.22 + 0.06, 6);
  });

  it('caps Diao Chan charm dodge at 0.78 and triggers Cao Cao guaranteed counter with 40% T2 damage reduction', () => {
    const diaoChan = makeDummyUnit({
      uid: 'diaochan',
      side: 'defender',
      troopTypeId: 'infantry_3',
      stats: makeGeneralSnapshot({
        id: 'G20',
        name: '貂蝉',
        skillId: 'charm',
        promotionTier: 2,
        agility: 500,
        intellect: 300,
        dodgeChancePct: 0.5,
      }),
    });

    const rngDodge = new SeededRNG('DODGE_CAP_M15');
    let dodged = 0;
    const trials = 10000;
    for (let i = 0; i < trials; i++) {
      if (checkPassiveDodge(diaoChan, rngDodge)) dodged += 1;
    }
    const dodgeRate = dodged / trials;
    expect(dodgeRate).toBeGreaterThan(0.75);
    expect(dodgeRate).toBeLessThan(0.81);

    const caoCao = makeDummyUnit({
      uid: 'caocao',
      side: 'defender',
      troopTypeId: 'infantry_3',
      stats: makeGeneralSnapshot({
        id: 'G04',
        name: '曹操',
        skillId: 'counter_strike',
        promotionTier: 2,
        toughness: 134,
        bravery: 98,
      }),
    });
    const attacker = makeDummyUnit({
      uid: 'atk_1',
      side: 'attacker',
      troopTypeId: 'cavalry_3',
      count: 1000,
      maxCount: 1000,
      initialCount: 1000,
    });

    const rngCounter = new SeededRNG('COUNTER_M15');
    let counterCount = 0;
    for (let i = 0; i < 100; i++) {
      attacker.count = 1000;
      attacker.alive = true;
      caoCao.count = 1000;
      caoCao.alive = true;
      const res = checkPassiveCounter(caoCao, attacker, 1000, rngCounter, 1);
      if (res.triggered) {
        counterCount += 1;
        expect(res.reducedDamage).toBeCloseTo(600, 4); // 二转反击减伤 40%
        expect(res.counterEvent).toBeDefined();
        expect(res.counterEvent!.action).toBe('counter');
        expect(res.counterEvent!.damage).toBeGreaterThan(0);
      }
    }
    expect(counterCount).toBeGreaterThan(25);
  });

  it('produces completely deterministic large-grid battle outcomes for identical seed', () => {
    const run = (seed: string) => {
      const initRng = new SeededRNG(seed);
      const session = createCityBattleSession({
        id: 'det_m15',
        city: makeTestCity(),
        neighbors: [
          { id: 'n_west', name: '西邻城', x: 200, y: 500 },
          { id: 'n_east', name: '东邻城', x: 800, y: 500 },
        ],
        day: 1,
        rngState: initRng.getState(),
      });
      deployArmyToBattle(
        session,
        {
          general: makeGeneralSnapshot({ id: 'atk_a', name: '关羽', agility: 102 }),
          troopTypeId: 'cavalry_3',
          count: 900,
          grainRemaining: 20000,
        },
        'n_west',
      );
      deployArmyToBattle(
        session,
        {
          general: makeGeneralSnapshot({ id: 'atk_b', name: '张飞', skillId: 'roar', agility: 78 }),
          troopTypeId: 'infantry_3',
          count: 900,
          grainRemaining: 20000,
        },
        'n_east',
      );
      autoFinishBattle(session, restoreBattleRng(session));
      return {
        status: session.status,
        round: session.round,
        eventsCount: session.events.length,
        units: session.units.map((u) => ({ uid: u.uid, count: u.count, dmg: u.totalDamageDealt })),
      };
    };

    expect(run('M15_DET_SEED')).toEqual(run('M15_DET_SEED'));
  });
});
