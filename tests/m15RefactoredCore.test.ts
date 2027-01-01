import { describe, expect, it } from 'vitest';
import {
  BASE_MAX_CARRIED_GRAIN_TURNS,
  BOW_MELEE_PENALTY,
  DESTINIES,
  GENERAL_TEMPLATE_MAP,
  TROOPS,
  TROOP_LIST,
} from '../src/data';
import {
  beginBattleRound,
  calculateAttackDamage,
  chebyshevDist,
  createCityBattleSession,
  deployArmyToBattle,
  ENTRANCE_WIDTH,
  getCounterMultiplier,
  grainPerRound,
  isInside,
  LUOYANG_GRID_COLS,
  LUOYANG_GRID_ROWS,
  posKey,
  resolveSkillCast,
  restoreBattleRng,
  selectTarget,
  STANDARD_GRID_COLS,
  STANDARD_GRID_ROWS,
  stepCityBattleRound,
} from '../src/engine/combat';
import {
  computeEmpireModifiers,
  createGeneralFromTemplate,
  depositFoodToCityGrain,
  dispatchGrainConvoy,
  getFiefDailyRecruitPoints,
  getFiefMaxRecruitPoints,
  recruitTroops,
  setAutoGrainRoute,
  unlockHeadquarters,
  upgradeHeadquartersCamp,
  upgradeHeadquartersTech,
} from '../src/engine/economy';
import {
  createNewCampaign,
  dispatchArmy,
  estimateArmyMarch,
  tickWorldClock,
} from '../src/engine/gameController';
import { getNeighborCities } from '../src/engine/map';
import { SeededRNG } from '../src/engine/rng';
import type { BattleGeneralSnapshot, BattleUnitState, CityBattleSession } from '../src/types/combat';
import type { CityState } from '../src/types/state';

function makeSnapshot(overrides: Partial<BattleGeneralSnapshot> = {}): BattleGeneralSnapshot {
  return {
    id: 'g_m15',
    templateId: 'G03',
    name: '测试将',
    level: 30,
    promotionTier: 1,
    generalClass: 'cavalry',
    affinity: 'azure_dragon',
    leadership: 97,
    bravery: 110,
    toughness: 80,
    intellect: 90,
    agility: 90,
    skillId: 'sweeping_slash',
    atkBonusPct: 0.22,
    defBonusPct: 0.22,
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

function makeBattleCity(overrides: Partial<CityState> = {}): CityState {
  return {
    id: 'target_city',
    name: '要塞城',
    kind: 'outer',
    ring: 1,
    biome: 'zhongyuan',
    zoneIndex: 0,
    x: 500,
    y: 500,
    owner: 'neutral',
    tier: 3,
    production: { forestPct: 100, fertilityPct: 100, orePct: 100, tempFertilityBonusPct: 0 },
    domestic: { stability: 500, traffic: 500, defense: 500 },
    governorGeneralId: null,
    governorPolicy: null,
    cityDefenseBonusPct: 12,
    garrisonUnits: [],
    lastBattleSnapshot: null,
    grainStock: 0,
    revealed: true,
    firstCleared: false,
    fiefId: null,
    ...overrides,
  };
}

function makeManualUnit(
  session: CityBattleSession,
  overrides: Partial<BattleUnitState> & { uid: string; side: 'attacker' | 'defender'; pos: { col: number; row: number } },
): BattleUnitState {
  const stats = makeSnapshot(overrides.stats);
  const troop = TROOPS[overrides.troopTypeId ?? 'infantry_3'];
  const unit: BattleUnitState = {
    generalId: stats.id,
    templateId: stats.templateId,
    name: stats.name,
    troopTypeId: troop.id,
    category: troop.category,
    tier: troop.tier,
    count: 1000,
    maxCount: 1000,
    initialCount: 1000,
    singleHp: troop.hp,
    baseAtk: troop.atk,
    baseDef: troop.def,
    gridMove: troop.gridMove,
    gridRange: troop.gridRange,
    battleGrainPerTroop: troop.battleGrainPerTroop,
    grainRemaining: 100000,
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
  session.units.push(unit);
  return unit;
}

describe('M1.5 Refactored Core — All 7 Mandatory Acceptance Cases', () => {
  it('Case 1: maps multi-neighbor world roads 1-to-1 to 24×16 (and Luoyang 32×22) width-3 non-overlapping border entrances', () => {
    const stdCity = makeBattleCity({ id: 'c_std', kind: 'outer', x: 500, y: 500 });
    const stdNeighbors = [
      { id: 'nb_w', name: '西城', x: 200, y: 490 },
      { id: 'nb_s', name: '南城', x: 510, y: 800 },
      { id: 'nb_e', name: '东城', x: 820, y: 480 },
      { id: 'nb_n', name: '北城', x: 490, y: 180 },
    ];
    const stdSession = createCityBattleSession({
      id: 'b_std',
      city: stdCity,
      neighbors: stdNeighbors,
      day: 1,
      rngState: new SeededRNG('CASE1_STD').getState(),
    });

    expect(stdSession.cols).toBe(STANDARD_GRID_COLS);
    expect(stdSession.rows).toBe(STANDARD_GRID_ROWS);
    expect(stdSession.cols).toBe(24);
    expect(stdSession.rows).toBe(16);
    expect(stdSession.entrances).toHaveLength(stdNeighbors.length);

    const checkEntrances = (session: CityBattleSession, expectedIds: string[]) => {
      const seenTiles = new Set<string>();
      const seenCities = new Set<string>();
      const ids = session.entrances.map((e) => e.id);
      expect(new Set(ids).size).toBe(expectedIds.length);
      for (const id of ids) {
        expect(id).toMatch(/^(north|south|west|east)_\d+$/);
      }

      for (const e of session.entrances) {
        expect(e.tiles).toHaveLength(ENTRANCE_WIDTH);
        expect(expectedIds).toContain(e.fromCityId);
        expect(seenCities.has(e.fromCityId)).toBe(false);
        seenCities.add(e.fromCityId);

        for (const t of e.tiles) {
          expect(isInside(t, session.cols, session.rows)).toBe(true);
          const onBorder =
            t.col === 0 || t.col === session.cols - 1 || t.row === 0 || t.row === session.rows - 1;
          expect(onBorder).toBe(true);
          const k = posKey(t);
          expect(seenTiles.has(k)).toBe(false);
          seenTiles.add(k);
        }
      }
    };

    checkEntrances(
      stdSession,
      stdNeighbors.map((n) => n.id),
    );

    // 验证部队从指定邻城切入后精确落在该邻城对应路口
    for (const nb of stdNeighbors) {
      const unit = deployArmyToBattle(
        stdSession,
        {
          general: makeSnapshot({ id: `g_${nb.id}`, name: nb.name }),
          troopTypeId: 'cavalry_2',
          count: 300,
          grainRemaining: 3000,
        },
        nb.id,
      );
      const zone = stdSession.entrances.find((e) => e.fromCityId === nb.id)!;
      expect(unit.entranceId).toBe(zone.id);
      expect(zone.tiles.some((t) => t.col === unit.pos.col && t.row === unit.pos.row)).toBe(true);
    }

    // 洛阳 32×22 + 多个同边邻城路口验证不重叠
    const luoyangCity = makeBattleCity({ id: 'luoyang', name: '洛阳', kind: 'luoyang', tier: 10, x: 520, y: 480 });
    const luoyangNeighbors = [
      { id: 'l_w1', name: '潼关', x: 180, y: 380 },
      { id: 'l_w2', name: '武关', x: 200, y: 580 },
      { id: 'l_s1', name: '宛城', x: 460, y: 820 },
      { id: 'l_e1', name: '许昌', x: 840, y: 480 },
      { id: 'l_n1', name: '邺城', x: 520, y: 150 },
    ];
    const luoyangSession = createCityBattleSession({
      id: 'b_ly',
      city: luoyangCity,
      neighbors: luoyangNeighbors,
      day: 10,
      rngState: new SeededRNG('CASE1_LY').getState(),
    });
    expect(luoyangSession.cols).toBe(LUOYANG_GRID_COLS);
    expect(luoyangSession.rows).toBe(LUOYANG_GRID_ROWS);
    expect(luoyangSession.cols).toBe(32);
    expect(luoyangSession.rows).toBe(22);
    checkEntrances(
      luoyangSession,
      luoyangNeighbors.map((n) => n.id),
    );
  });

  it('Case 2: mid-round reinforcements wait at entrance without cutting into current turn queue, and join next big round', () => {
    const city = makeBattleCity({
      garrisonUnits: [
        {
          id: 'def_center',
          monsterName: '黄巾散勇',
          monsterLevel: 10,
          troopTypeId: 'infantry_1',
          count: 500,
          maxCount: 500,
          stats: { bravery: 18, toughness: 18, agility: 22 },
          skillId: null,
        },
      ],
    });
    const session = createCityBattleSession({
      id: 'case2_entry',
      city,
      neighbors: [
        { id: 'n_w', name: '西邻城', x: 200, y: 500 },
        { id: 'n_e', name: '东邻城', x: 800, y: 500 },
      ],
      day: 1,
      rngState: new SeededRNG('CASE2_ENTRY').getState(),
    });

    const initialGrain = 5000;
    const unitA = deployArmyToBattle(
      session,
      {
        general: makeSnapshot({ id: 'gen_a', name: '先头部队', agility: 100 }),
        troopTypeId: 'cavalry_2',
        count: 500,
        grainRemaining: initialGrain,
      },
      'n_w',
    );
    expect(unitA.enteredOnRound).toBe(1);
    expect(unitA.waitingToEnter).toBe(false);

    // 开启第 1 大回合全局敏捷序列后，在中途抵达东路口的增援 B 须进入待命区，不插队第 1 大回合
    beginBattleRound(session);
    expect(session.round).toBe(1);
    expect(session.turnQueue).toContain(unitA.uid);

    const unitB = deployArmyToBattle(
      session,
      {
        general: makeSnapshot({ id: 'gen_b', name: '增援主力', agility: 110 }),
        troopTypeId: 'cavalry_3',
        count: 600,
        grainRemaining: initialGrain,
      },
      'n_e',
    );
    expect(unitB.waitingToEnter).toBe(true);
    expect(session.turnQueue).not.toContain(unitB.uid);

    // 完结第 1 大回合：A 行动并扣粮；B 保持待命，不行动不扣粮
    const r1Events = stepCityBattleRound(session, restoreBattleRng(session));
    expect(session.round).toBe(1);
    const expectedCostA = grainPerRound(unitA.count, unitA.troopTypeId, 0);
    expect(unitA.grainRemaining).toBe(initialGrain - expectedCostA);
    expect(unitB.waitingToEnter).toBe(true);
    expect(unitB.grainRemaining).toBe(initialGrain);
    expect(
      r1Events.some((e) => e.actorUid === unitB.uid && (e.action === 'move' || e.action === 'attack' || e.action === 'skill')),
    ).toBe(false);

    // 第 2 大回合：B 正式入场并编入全局敏捷序列行动与扣粮
    const r2Events = stepCityBattleRound(session, restoreBattleRng(session));
    expect(session.round).toBe(2);
    expect(unitB.waitingToEnter).toBe(false);
    expect(unitB.enteredOnRound).toBe(2);
    const expectedCostB = grainPerRound(unitB.count, unitB.troopTypeId, 0);
    expect(unitB.grainRemaining).toBe(initialGrain - expectedCostB);
    expect(
      r2Events.some((e) => e.actorUid === unitB.uid && (e.action === 'move' || e.action === 'attack' || e.action === 'skill')),
    ).toBe(true);
  });

  it('Case 3: nearest-target lock selects the closest active enemy across multiple directional entrances', () => {
    const city = makeBattleCity({
      garrisonUnits: [],
    });
    const session = createCityBattleSession({
      id: 'case3_nearest',
      city,
      neighbors: [
        { id: 'n_west', name: '西邻城', x: 200, y: 500 },
        { id: 'n_east', name: '东邻城', x: 800, y: 500 },
      ],
      day: 1,
      rngState: new SeededRNG('CASE3_NEAREST').getState(),
    });

    // 守军位于偏西中场 (8, 7)，靠近西口 (col=0) 而远离东口 (col=23)
    const defender = makeManualUnit(session, {
      uid: 'def_guard',
      side: 'defender',
      name: '关隘贼军 Lv.20',
      troopTypeId: 'infantry_2',
      count: 1200,
      maxCount: 1200,
      initialCount: 1200,
      pos: { col: 8, row: 7 },
      stats: makeSnapshot({ id: 'def_g', name: '关隘贼军', agility: 40, skillId: null }),
    });
    const defStartCol = defender.pos.col;

    // 西口部署携粮 0 回合单位，东口部署满粮骑兵单位
    const westUnit = deployArmyToBattle(
      session,
      {
        general: makeSnapshot({ id: 'g_west', name: '西路步军', agility: 50, skillId: 'joint_defense' }),
        troopTypeId: 'infantry_1',
        count: 1,
        grainRemaining: 0,
      },
      'n_west',
    );
    const eastUnit = deployArmyToBattle(
      session,
      {
        general: makeSnapshot({ id: 'g_east', name: '东路骑军', agility: 110, skillId: 'sweeping_slash' }),
        troopTypeId: 'cavalry_3',
        count: 1500,
        grainRemaining: 50000,
      },
      'n_east',
    );
    const westPos = { ...westUnit.pos };
    const eastStartCol = eastUnit.pos.col;

    // 第 1 大回合：西路 0 粮单位因剩粮不足 1 回合进入断粮状态原地静止；守军锁定更近的西路单位并向西移动；东路骑军向中心推进
    stepCityBattleRound(session, restoreBattleRng(session));
    expect(westUnit.starved).toBe(true);
    expect(westUnit.pos).toEqual(westPos);
    expect(selectTarget(session, defender)?.uid).toBe(westUnit.uid);
    expect(defender.lockedTargetUid).toBe(westUnit.uid);
    expect(defender.pos.col).toBeLessThan(defStartCol);
    expect(eastUnit.pos.col).toBeLessThan(eastStartCol);
  });

  it('Case 4: grain deducts every active turn, <1 round immediately triggers starved state, and 0-grain unit stays stationary', () => {
    const city = makeBattleCity({ garrisonUnits: [] });
    const session = createCityBattleSession({
      id: 'case4_grain',
      city,
      neighbors: [
        { id: 'n_w', name: '西邻城', x: 200, y: 500 },
        { id: 'n_e', name: '东邻城', x: 800, y: 500 },
      ],
      day: 1,
      rngState: new SeededRNG('CASE4_GRAIN').getState(),
    });

    makeManualUnit(session, {
      uid: 'def_far',
      side: 'defender',
      name: '远端守军',
      troopTypeId: 'infantry_1',
      count: 500,
      maxCount: 500,
      initialCount: 500,
      pos: { col: 14, row: 7 },
      stats: makeSnapshot({ id: 'def_f', agility: 20, skillId: null }),
    });

    const perRoundCost = grainPerRound(400, 'cavalry_2', 0);
    // 给予 1.5 回合粮草：R1 扣 1 回合剩 0.5；R2 < 1 回合立即进入断粮状态
    const limitedGrainUnit = deployArmyToBattle(
      session,
      {
        general: makeSnapshot({ id: 'g_limited', name: '轻骑先锋', agility: 90, skillId: 'sweeping_slash' }),
        troopTypeId: 'cavalry_2',
        count: 400,
        grainRemaining: perRoundCost + Math.floor(perRoundCost * 0.5),
      },
      'n_w',
    );
    const zeroGrainUnit = deployArmyToBattle(
      session,
      {
        general: makeSnapshot({ id: 'g_zero', name: '零粮步兵', agility: 85, skillId: 'joint_defense' }),
        troopTypeId: 'infantry_1',
        count: 1,
        grainRemaining: 0,
      },
      'n_e',
    );
    const zeroOrigin = { ...zeroGrainUnit.pos };

    // R1：limitedGrainUnit 扣 1 回合粮并前进；zeroGrainUnit 立即断粮跳过行动且原地静止
    const r1Events = stepCityBattleRound(session, restoreBattleRng(session));
    expect(limitedGrainUnit.grainRemaining).toBe(Math.floor(perRoundCost * 0.5));
    expect(limitedGrainUnit.starved).toBe(false);
    const posAfterR1 = { ...limitedGrainUnit.pos };

    expect(zeroGrainUnit.starved).toBe(true);
    expect(zeroGrainUnit.pos).toEqual(zeroOrigin);
    expect(r1Events.some((e) => e.actorUid === zeroGrainUnit.uid && e.action === 'starve')).toBe(true);
    expect(
      r1Events.some((e) => e.actorUid === zeroGrainUnit.uid && (e.action === 'move' || e.action === 'attack' || e.action === 'skill')),
    ).toBe(false);

    // R2：limitedGrainUnit 剩粮不足 1 回合 → 立即进入断粮状态（跳过移动/攻击/放技）
    const r2Events = stepCityBattleRound(session, restoreBattleRng(session));
    expect(limitedGrainUnit.starved).toBe(true);
    expect(session.starvedCount).toBeGreaterThanOrEqual(2);
    expect(limitedGrainUnit.pos).toEqual(posAfterR1);
    expect(r2Events.some((e) => e.actorUid === limitedGrainUnit.uid && e.action === 'starve')).toBe(true);
    expect(
      r2Events.some((e) => e.actorUid === limitedGrainUnit.uid && (e.action === 'move' || e.action === 'attack' || e.action === 'skill')),
    ).toBe(false);
    expect(zeroGrainUnit.pos).toEqual(zeroOrigin);
  });

  it('Case 5: barracks recruit points accumulate up to 10-day cap, recruit all 12 troops at 1/1.5/2.2/3.2, and counter/range/melee rules hold', () => {
    const state = createNewCampaign({ seed: 'CASE5_RECRUIT', destinyId: 'yong' });
    const fief = Object.values(state.fiefs)[0];
    expect(DESTINIES.yong.modifiers.recruitPointProdPct).toBe(20);

    // 初始国都征兵点 = 600，雍天命日产 = round(120 * 1.2) = 144，10 日上限 = 1440
    const dailyPts = getFiefDailyRecruitPoints(state, fief);
    const maxPts = getFiefMaxRecruitPoints(state, fief);
    expect(dailyPts).toBe(144);
    expect(maxPts).toBe(1440);
    expect(fief.recruitPoints).toBe(600);

    // 推进世界时钟 1 日，检查征兵点实时累积
    state.clockSpeed = 8;
    state.autoPause.onWarehouseFull = false;
    const beforePts = fief.recruitPoints;
    for (let i = 0; i < 6; i++) {
      tickWorldClock(state, 100);
    }
    expect(fief.recruitPoints).toBeGreaterThan(beforePts);

    // 继续推进至超过 10 日，验证严格封顶 maxPts
    for (let i = 0; i < 120; i++) {
      tickWorldClock(state, 100);
    }
    expect(fief.recruitPoints).toBeLessThanOrEqual(maxPts + 1e-6);
    expect(fief.recruitPoints).toBeCloseTo(maxPts, 3);

    // 升级官邸/兵营到 Lv.12、三系兵种科技到 Lv.15，验证 12 兵种全部按 1/1.5/2.2/3.2 扣征兵点募兵
    fief.plots[0].level = 12;
    fief.plots[7].level = 12;
    state.techs.infantry_tech = 15;
    state.techs.cavalry_tech = 15;
    state.techs.archer_tech = 15;
    state.resources = { food: 500000, wood: 500000, iron: 500000, copper: 500000 };

    const expectedCosts: Record<number, number> = { 1: 1.0, 2: 1.5, 3: 2.2, 4: 3.2 };
    expect(TROOP_LIST).toHaveLength(12);
    for (const troop of TROOP_LIST) {
      fief.recruitPoints = 500;
      const qty = 10;
      const res = recruitTroops(state, fief.id, troop.id, qty);
      expect(res.ok, `Recruit ${troop.id} failed: ${res.error}`).toBe(true);
      expect(fief.recruitPoints).toBe(500 - Math.ceil(qty * expectedCosts[troop.tier]));
    }

    // 复核克制矩阵与弓兵射程/贴脸衰减
    expect(getCounterMultiplier('infantry', 'cavalry')).toBe(1.25);
    expect(getCounterMultiplier('cavalry', 'archer')).toBe(1.25);
    expect(getCounterMultiplier('archer', 'infantry')).toBe(1.25);
    expect(TROOPS.archer_4.gridRange).toBe(3);

    const dmgAt3 = calculateAttackDamage({
      attackerCategory: 'archer',
      attackerTier: 2,
      attackerCount: 300,
      baseAtk: TROOPS.archer_2.atk,
      bravery: 80,
      atkBonusPct: 0,
      defenderCategory: 'infantry',
      defenderTier: 2,
      defenderCount: 300,
      baseDef: TROOPS.infantry_2.def,
      toughness: 60,
      defBonusPct: 0,
      defenderSingleHp: TROOPS.infantry_2.hp,
      distance: 3,
      randRoll: 1.0,
    });
    const dmgAt1 = calculateAttackDamage({
      attackerCategory: 'archer',
      attackerTier: 2,
      attackerCount: 300,
      baseAtk: TROOPS.archer_2.atk,
      bravery: 80,
      atkBonusPct: 0,
      defenderCategory: 'infantry',
      defenderTier: 2,
      defenderCount: 300,
      baseDef: TROOPS.infantry_2.def,
      toughness: 60,
      defBonusPct: 0,
      defenderSingleHp: TROOPS.infantry_2.hp,
      distance: 1,
      randRoll: 1.0,
    });
    expect(dmgAt1.finalDamage).toBeCloseTo(dmgAt3.finalDamage * BOW_MELEE_PENALTY, 4);
  });

  it('Case 6: 3×3 / 5×5 AOE skills hit multiple units on the 24×16 grid (Zhuge Liang 10 enemies, Liu Bei ally shields, Guan Yu forward cleave)', () => {
    const session = createCityBattleSession({
      id: 'case6_aoe',
      city: makeBattleCity({ garrisonUnits: [] }),
      neighbors: [{ id: 'n_w', name: '西口', x: 200, y: 500 }],
      day: 1,
      rngState: new SeededRNG('CASE6_AOE').getState(),
    });

    // ① 诸葛亮 2转 5×5 天雷最多命中 10 支敌军，范围外敌军不受伤
    const zhuge = makeManualUnit(session, {
      uid: 'atk_zhuge',
      side: 'attacker',
      troopTypeId: 'archer_4',
      pos: { col: 10, row: 8 },
      stats: makeSnapshot({
        id: 'G01',
        name: '诸葛亮',
        generalClass: 'archer',
        skillId: 'heaven_thunder',
        promotionTier: 2,
        intellect: 150,
      }),
    });

    const anchor = { col: 13, row: 8 };
    const in5x5Enemies: BattleUnitState[] = [];
    const offsets5x5: Array<[number, number]> = [
      [0, 0], [-1, 0], [1, 0], [0, -1], [0, 1],
      [-2, -2], [2, -2], [-2, 2], [2, 2], [-1, -2], [1, 2], [2, 0],
    ];
    offsets5x5.forEach(([dc, dr], i) => {
      in5x5Enemies.push(
        makeManualUnit(session, {
          uid: `def_z_${i}`,
          side: 'defender',
          troopTypeId: 'infantry_3',
          count: 1500,
          maxCount: 1500,
          initialCount: 1500,
          pos: { col: anchor.col + dc, row: anchor.row + dr },
          stats: makeSnapshot({ id: `dz_${i}`, name: `敌营${i}`, skillId: 'joint_defense', promotionTier: 0 }),
        }),
      );
    });
    const outsideEnemy = makeManualUnit(session, {
      uid: 'def_outside',
      side: 'defender',
      troopTypeId: 'infantry_3',
      count: 1500,
      maxCount: 1500,
      initialCount: 1500,
      pos: { col: 22, row: 14 },
      stats: makeSnapshot({ id: 'd_out', name: '圈外敌军', skillId: 'joint_defense', promotionTier: 0 }),
    });

    const zhugeEvents = resolveSkillCast(session, zhuge, anchor, new SeededRNG('CASE6_Z'));
    const thunderEvt = zhugeEvents.find((e) => e.action === 'skill' && e.skillId === 'heaven_thunder');
    expect(thunderEvt).toBeDefined();
    expect(thunderEvt!.areaRadius).toBe(2);
    expect(thunderEvt!.targetUids).toHaveLength(10);
    expect(thunderEvt!.targetUids).not.toContain(outsideEnemy.uid);
    expect(outsideEnemy.count).toBe(1500);

    // ② 刘备 0转 (3×3 最多 4 队友) & 2转 (5×5 最多 8 队友) 仁德护盾
    const liubeiSession = createCityBattleSession({
      id: 'case6_liubei',
      city: makeBattleCity({ garrisonUnits: [] }),
      neighbors: [{ id: 'n_w', name: '西口', x: 200, y: 500 }],
      day: 1,
      rngState: new SeededRNG('CASE6_LB').getState(),
    });
    const liubei = makeManualUnit(liubeiSession, {
      uid: 'atk_liubei',
      side: 'attacker',
      troopTypeId: 'infantry_3',
      pos: { col: 6, row: 7 },
      stats: makeSnapshot({
        id: 'G09',
        name: '刘备',
        generalClass: 'infantry',
        skillId: 'benevolence',
        promotionTier: 0,
        toughness: 120,
        intellect: 110,
      }),
    });
    const allyOffsets: Array<[number, number]> = [
      [-1, 0], [1, 0], [0, -1], [0, 1], [1, 1],
      [-2, 0], [2, 0], [0, -2], [0, 2],
    ];
    const allies: BattleUnitState[] = [liubei];
    allyOffsets.forEach(([dc, dr], i) => {
      allies.push(
        makeManualUnit(liubeiSession, {
          uid: `ally_${i}`,
          side: 'attacker',
          troopTypeId: 'infantry_2',
          count: 1000,
          maxCount: 1000,
          initialCount: 1000,
          pos: { col: 6 + dc, row: 7 + dr },
          stats: makeSnapshot({ id: `al_${i}`, skillId: 'joint_defense', promotionTier: 0 }),
        }),
      );
    });

    const lbT0Evts = resolveSkillCast(liubeiSession, liubei, liubei.pos, new SeededRNG('CASE6_LB0'));
    const lbT0 = lbT0Evts.find((e) => e.action === 'buff' && e.skillId === 'benevolence');
    expect(lbT0).toBeDefined();
    expect(lbT0!.areaRadius).toBe(1);
    expect(lbT0!.targetUids).toHaveLength(4);
    for (const uid of lbT0!.targetUids!) {
      const a = allies.find((u) => u.uid === uid)!;
      const buff = a.buffs.find((b) => b.name === '仁德');
      expect(buff?.defModPct).toBeCloseTo(0.18, 6);
      expect(buff?.shieldHp).toBeGreaterThan(0);
    }

    // 切换 2转 5×5，验证惠及 8 支友军且护盾/防御提升至 2转数值
    liubei.stats.promotionTier = 2;
    for (const a of allies) a.buffs = [];
    const lbT2Evts = resolveSkillCast(liubeiSession, liubei, liubei.pos, new SeededRNG('CASE6_LB2'));
    const lbT2 = lbT2Evts.find((e) => e.action === 'buff' && e.skillId === 'benevolence');
    expect(lbT2).toBeDefined();
    expect(lbT2!.areaRadius).toBe(2);
    expect(lbT2!.targetUids).toHaveLength(8);
    for (const uid of lbT2!.targetUids!) {
      const a = allies.find((u) => u.uid === uid)!;
      const buff = a.buffs.find((b) => b.name === '仁德');
      expect(buff?.defModPct).toBeCloseTo(0.35, 6);
      expect(buff?.shieldHp).toBeGreaterThan(0);
    }

    // ③ 关羽 1转 (front_3x3 最多 7 敌) 通斩只劈前方多敌队，不误伤身后敌队
    const gySession = createCityBattleSession({
      id: 'case6_gy',
      city: makeBattleCity({ garrisonUnits: [] }),
      neighbors: [{ id: 'n_w', name: '西口', x: 200, y: 500 }],
      day: 1,
      rngState: new SeededRNG('CASE6_GY').getState(),
    });
    const guanyu = makeManualUnit(gySession, {
      uid: 'atk_gy',
      side: 'attacker',
      troopTypeId: 'cavalry_3',
      pos: { col: 8, row: 7 },
      stats: makeSnapshot({
        id: 'G03',
        name: '关羽',
        generalClass: 'cavalry',
        skillId: 'sweeping_slash',
        promotionTier: 1,
        bravery: 130,
      }),
    });
    // 前方（东侧 col 9..11, row 6..8 共 9 格）布置 8 支敌军，身后（col 7）放 1 支敌军
    const frontCoords: Array<[number, number]> = [
      [9, 7], [9, 6], [9, 8], [10, 7], [10, 6], [10, 8], [11, 7], [11, 6],
    ];
    frontCoords.forEach(([c, r], i) => {
      makeManualUnit(gySession, {
        uid: `gy_def_${i}`,
        side: 'defender',
        troopTypeId: 'archer_3',
        count: 1500,
        maxCount: 1500,
        initialCount: 1500,
        pos: { col: c, row: r },
        stats: makeSnapshot({ id: `gyd_${i}`, skillId: 'joint_defense', promotionTier: 0 }),
      });
    });
    const behindEnemy = makeManualUnit(gySession, {
      uid: 'gy_def_behind',
      side: 'defender',
      troopTypeId: 'archer_3',
      count: 1500,
      maxCount: 1500,
      initialCount: 1500,
      pos: { col: 7, row: 7 },
      stats: makeSnapshot({ id: 'gyd_back', skillId: 'joint_defense', promotionTier: 0 }),
    });

    const gyEvts = resolveSkillCast(gySession, guanyu, { col: 9, row: 7 }, new SeededRNG('CASE6_GY1'));
    const slashEvt = gyEvts.find((e) => e.action === 'skill' && e.skillId === 'sweeping_slash');
    expect(slashEvt).toBeDefined();
    expect(slashEvt!.targetUids).toHaveLength(7);
    expect(slashEvt!.targetUids).not.toContain(behindEnemy.uid);
    expect(behindEnemy.count).toBe(1500);
  });

  it('Case 7: transfer garrisoning, city grainStock convoy & auto-route, unlimited simultaneous marches (>=4 armies), and HQ camp/tech hooks', () => {
    const state = createNewCampaign({ seed: 'CASE7_INTEGRATION', destinyId: 'yu' });
    state.autoPause.onWarehouseFull = false;
    state.autoPause.onTechUnlock = false;
    state.autoPause.onArrivalBattle = false;

    const capital = Object.values(state.cities).find((c) => c.kind === 'capital')!;
    const neighbors = getNeighborCities(state.cities, state.roads, capital.id);
    expect(neighbors.length).toBeGreaterThanOrEqual(2);

    const allyCity = neighbors[0];
    const targetNeutral = neighbors[1];
    allyCity.owner = 'player';
    allyCity.grainStock = 0;

    // 充裕资源、仓库容量、国库粮草与军功分（避免日结 addResourcesClamped 按初始 25,000 仓库上限截断）
    const capFief = state.fiefs[capital.fiefId!];
    capFief.plots[10] = { index: 10, status: 'open', buildingId: 'warehouse', level: 15 };
    state.resources = { food: 400000, wood: 400000, iron: 400000, copper: 600000 };
    state.militaryScore = 100000;

    // ① 城池军粮仓：国库拨粮 + 手动运粮队 + 自动运粮路线
    const depositRes = depositFoodToCityGrain(state, capital.id, 10000);
    expect(depositRes.ok).toBe(true);
    expect(capital.grainStock).toBe(25000);

    const convoyRes = dispatchGrainConvoy(state, capital.id, allyCity.id, 6000);
    expect(convoyRes.ok).toBe(true);
    expect(capital.grainStock).toBe(19000);

    const routeRes = setAutoGrainRoute(state, capital.id, allyCity.id, 1, 20);
    expect(routeRes.ok).toBe(true);
    expect(state.autoGrainRoutes).toHaveLength(1);

    // 推进时钟使运粮队抵达且跨日触发自动运粮路线
    state.clockSpeed = 8;
    for (let i = 0; i < 60 && Object.keys(state.grainConvoys).length > 0; i++) {
      tickWorldClock(state, 100);
    }
    expect(allyCity.grainStock).toBeGreaterThanOrEqual(6000);

    const dayBeforeAuto = state.day;
    for (let i = 0; i < 30 && state.day === dayBeforeAuto; i++) {
      tickWorldClock(state, 100);
    }
    // 跨日后自动运粮至少再派发或送达一笔
    expect(capital.grainStock).toBeLessThan(19000);

    // 准备 5 名武将（确保 ≥4 支部队同时出征无队伍上限 + 1 支调兵驻防）
    const extraTemplates = ['G01', 'G02', 'G03', 'G04', 'G05'];
    const readyGenerals = extraTemplates.map((tid, idx) => {
      const id = `gen_c7_${idx}`;
      const g = createGeneralFromTemplate(GENERAL_TEMPLATE_MAP[tid], 20, capital.id, capital.fiefId, id);
      g.troopTypeId = idx % 2 === 0 ? 'cavalry_2' : 'infantry_2';
      g.troopCount = 200;
      g.carriedGrainTurns = 10;
      state.generals[id] = g;
      return g;
    });

    // ② 大本营四大营 / 技法所属性钩子
    expect(state.headquarters.unlocked).toBe(false);
    expect(computeEmpireModifiers(state).maxCarriedGrainTurns).toBe(BASE_MAX_CARRIED_GRAIN_TURNS);
    expect(BASE_MAX_CARRIED_GRAIN_TURNS).toBe(25);

    const unlockRes = unlockHeadquarters(state);
    expect(unlockRes.ok).toBe(true);
    expect(state.headquarters.unlocked).toBe(true);

    expect(upgradeHeadquartersCamp(state, 'earth').ok).toBe(true);
    expect(upgradeHeadquartersCamp(state, 'fire').ok).toBe(true);
    expect(upgradeHeadquartersCamp(state, 'water').ok).toBe(true);
    expect(upgradeHeadquartersTech(state, 'store_grain').ok).toBe(true);
    expect(upgradeHeadquartersTech(state, 'store_grain').ok).toBe(true);
    expect(upgradeHeadquartersTech(state, 'store_grain').ok).toBe(true);

    const mods = computeEmpireModifiers(state);
    expect(mods.campDefPct).toBe(2);
    expect(mods.campAtkPct).toBe(2);
    expect(mods.battleGrainReducePct).toBeGreaterThanOrEqual(1.5);
    expect(mods.recruitPointProdPct).toBeGreaterThanOrEqual(2);
    expect(mods.maxCarriedGrainTurns).toBe(28);
    expect(mods.maxCarriedGrainTurns).toBeGreaterThan(25);

    // 验证出征预览已允许携带超过 25 回合（如 28 回合）
    const est28 = estimateArmyMarch(state, readyGenerals[0].id, targetNeutral.id, 'attack', 28);
    expect(est28.ok).toBe(true);
    expect(est28.carriedGrainTurns).toBe(28);

    // ③ 调兵驻防（transfer）至己方邻城
    const transferGen = readyGenerals[4];
    const transferRes = dispatchArmy(state, transferGen.id, allyCity.id, 'transfer');
    expect(transferRes.ok, `transfer failed: ${transferRes.error}`).toBe(true);
    expect(transferGen.status).toBe('marching');

    // ④ 无队伍数上限：同时派出 4 支进攻部队奔赴野城（加上在途 transfer 共 ≥ 5 支并发）
    capital.grainStock = 100000;
    const attackIds: string[] = [];
    for (let i = 0; i < 4; i++) {
      const res = dispatchArmy(state, readyGenerals[i].id, targetNeutral.id, 'attack', 10);
      expect(res.ok, `attack #${i} failed: ${res.error}`).toBe(true);
      attackIds.push(res.data!.id);
    }
    expect(attackIds).toHaveLength(4);
    expect(Object.keys(state.armies).length).toBeGreaterThanOrEqual(5);

    // 推进时钟验证调兵部队顺利驻防 allyCity
    for (let i = 0; i < 120 && transferGen.status === 'marching'; i++) {
      tickWorldClock(state, 100);
    }
    expect(transferGen.currentCityId).toBe(allyCity.id);
    expect(transferGen.status).toBe('idle');
  });
});
