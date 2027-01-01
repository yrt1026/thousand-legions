import { describe, expect, it } from 'vitest';
import { BIOMES, NEUTRAL_TIERS, TROOP_AGILITY_MOD, TROOPS } from '../src/data';
import {
  beginBattleRound,
  checkPassiveCounter,
  checkPassiveDodge,
  compareBattleUnitTurnOrder,
  computeEffectiveAgility,
  createCityBattleSession,
  deployArmyToBattle,
  getPassiveDamageReducePct,
  isSkillUsableByUnit,
  restoreBattleRng,
  stepCityBattleRound,
  stepCityBattleUnit,
} from '../src/engine/combat';
import {
  createNewCampaign,
  dispatchArmy,
  getNeutralCityIntel,
  retreatAllBattleUnitsCommand,
  stepWatchedBattleRound,
  tickWorldClock,
} from '../src/engine/gameController';
import { generateWorldMapFromData, getCityNeighbors, recoverDamagedNeutralCities } from '../src/engine/map';
import { SeededRNG } from '../src/engine/rng';
import type { BattleGeneralSnapshot, BattleUnitState, CityBattleSession } from '../src/types/combat';
import type { CityState } from '../src/types/state';

function makeSnapshot(overrides: Partial<BattleGeneralSnapshot> = {}): BattleGeneralSnapshot {
  return {
    id: 'g_m16',
    templateId: 'G03',
    name: '测试名将',
    level: 30,
    promotionTier: 1,
    generalClass: 'cavalry',
    affinity: 'azure_dragon',
    leadership: 95,
    bravery: 120,
    toughness: 85,
    intellect: 90,
    agility: 90,
    skillId: 'sweeping_slash',
    skillLevel: 4,
    atkBonusPct: 0.3,
    defBonusPct: 0.2,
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

function makeCity(overrides: Partial<CityState> = {}): CityState {
  return {
    id: 'm16_city',
    name: '校准城',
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

function pushUnit(
  session: CityBattleSession,
  overrides: Partial<BattleUnitState> & {
    uid: string;
    side: 'attacker' | 'defender';
    pos: { col: number; row: number };
  },
): BattleUnitState {
  const stats = makeSnapshot(overrides.stats);
  const troop = TROOPS[overrides.troopTypeId ?? 'cavalry_3'];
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
    waitingToEnter: false,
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

describe('M1.6 Incremental Calibration — Global Agility Queue, Pure Stat Monsters & Last Battle Snapshot', () => {
  it('Test 1A: computes EffectiveAgility (cav +8 / arc 0 / inf -5), interleaves ally & enemy in one queue, and resolves ties cleanly', () => {
    expect(TROOP_AGILITY_MOD).toEqual({ cavalry: 8, archer: 0, infantry: -5 });

    const session = createCityBattleSession({
      id: 'm16_queue_order',
      city: makeCity(),
      neighbors: [{ id: 'nb_w', name: '西邻城', x: 200, y: 500 }],
      day: 1,
      rngState: new SeededRNG('M16_ORDER').getState(),
    });

    // 同敏捷 80 下：骑兵 88 > 弓兵 80 > 步兵 75；且敌我混排交替
    const atkCav = pushUnit(session, {
      uid: 'atk_cav',
      side: 'attacker',
      pos: { col: 1, row: 7 },
      troopTypeId: 'cavalry_3',
      enteredOnRound: 1,
      stats: makeSnapshot({ id: 'a1', name: '骑将', agility: 80 }),
    });
    const defArc = pushUnit(session, {
      uid: 'def_arc',
      side: 'defender',
      pos: { col: 10, row: 7 },
      troopTypeId: 'archer_3',
      enteredOnRound: 0,
      stats: makeSnapshot({ id: 'd1', name: '守弓', agility: 80, skillId: null }),
    });
    const atkInf = pushUnit(session, {
      uid: 'atk_inf',
      side: 'attacker',
      pos: { col: 2, row: 7 },
      troopTypeId: 'infantry_3',
      enteredOnRound: 1,
      stats: makeSnapshot({ id: 'a2', name: '步将', agility: 80 }),
    });
    // 同有效敏捷 80 下的同值判定：已在场老队 (enteredOnRound=0) > 新入场队 (enteredOnRound=1) → 高阶兵 > 低阶兵
    const newArcT4 = pushUnit(session, {
      uid: 'atk_arc_t4',
      side: 'attacker',
      pos: { col: 1, row: 6 },
      troopTypeId: 'archer_4',
      enteredOnRound: 1,
      stats: makeSnapshot({ id: 'a3', name: '高阶新弓', agility: 80 }),
    });
    const newArcT2 = pushUnit(session, {
      uid: 'atk_arc_t2',
      side: 'attacker',
      pos: { col: 1, row: 8 },
      troopTypeId: 'archer_2',
      enteredOnRound: 1,
      stats: makeSnapshot({ id: 'a4', name: '低阶新弓', agility: 80 }),
    });

    expect(computeEffectiveAgility(atkCav)).toBe(88);
    expect(computeEffectiveAgility(defArc)).toBe(80);
    expect(computeEffectiveAgility(atkInf)).toBe(75);
    expect(compareBattleUnitTurnOrder(defArc, newArcT4)).toBeLessThan(0);
    expect(compareBattleUnitTurnOrder(newArcT4, newArcT2)).toBeLessThan(0);

    beginBattleRound(session);
    expect(session.turnQueue).toEqual([
      atkCav.uid,   // 88 (attacker)
      defArc.uid,   // 80, enteredOnRound=0 (defender — interleaved!)
      newArcT4.uid, // 80, enteredOnRound=1, T4
      newArcT2.uid, // 80, enteredOnRound=1, T2
      atkInf.uid,   // 75 (attacker)
    ]);
  });

  it('Test 1B: high-agility unit A killing low-agility unit B immediately prevents B from acting in the same round', () => {
    const session = createCityBattleSession({
      id: 'm16_kill_blocks_turn',
      city: makeCity(),
      neighbors: [{ id: 'nb_w', name: '西邻城', x: 200, y: 500 }],
      day: 1,
      rngState: new SeededRNG('M16_KILL').getState(),
    });

    const fastA = pushUnit(session, {
      uid: 'atk_fast_a',
      side: 'attacker',
      pos: { col: 10, row: 7 },
      troopTypeId: 'cavalry_4',
      count: 3500,
      maxCount: 3500,
      initialCount: 3500,
      stats: makeSnapshot({
        id: 'fast_a',
        name: '高敏吕布',
        agility: 140,
        bravery: 160,
        skillId: null, // 纯普攻即稳定秒杀
        atkBonusPct: 0.5,
      }),
    });
    const slowB = pushUnit(session, {
      uid: 'def_slow_b',
      side: 'defender',
      pos: { col: 11, row: 7 },
      troopTypeId: 'archer_1',
      count: 60,
      maxCount: 60,
      initialCount: 60,
      stats: makeSnapshot({ id: 'slow_b', name: '低敏流寇', agility: 15, toughness: 12, skillId: null }),
    });
    // 放置一名远离战线的守军，防止整场战役瞬间结束，以完整验证序列指针继续推进
    pushUnit(session, {
      uid: 'def_far_c',
      side: 'defender',
      pos: { col: 22, row: 14 },
      troopTypeId: 'infantry_4',
      count: 5000,
      maxCount: 5000,
      initialCount: 5000,
      stats: makeSnapshot({ id: 'far_c', name: '远端重步', agility: 10, skillId: null }),
    });

    const rng = restoreBattleRng(session);
    // 第 1 步仅执行 1 支部队（高敏 A），立即击杀低敏 B
    const step1Events = stepCityBattleUnit(session, rng);
    expect(session.round).toBe(1);
    expect(step1Events.some((e) => e.actorUid === fastA.uid && e.action === 'attack')).toBe(true);
    expect(slowB.alive).toBe(false);
    expect(slowB.count).toBe(0);

    // 继续跑完本大回合，确认低敏 B 在本回合无任何移动、攻击或技能事件
    const restEvents = stepCityBattleRound(session, rng);
    const allR1Events = [...step1Events, ...restEvents];
    const slowBActions = allR1Events.filter(
      (e) =>
        e.actorUid === slowB.uid &&
        (e.action === 'move' || e.action === 'attack' || e.action === 'skill'),
    );
    expect(slowBActions).toHaveLength(0);
    expect(fastA.count).toBe(3500);
  });

  it('Test 1C: high-agility unit A stunning low-agility unit B immediately prevents B from acting later in the same round', () => {
    const session = createCityBattleSession({
      id: 'm16_stun_blocks_turn',
      city: makeCity(),
      neighbors: [{ id: 'nb_w', name: '西邻城', x: 200, y: 500 }],
      day: 1,
      rngState: new SeededRNG('M16_STUN').getState(),
    });

    // 诸葛亮高敏先手；通过高技能触发率配合测试种子触发天雷并眩晕高血低敏目标 B
    const fastCaster = pushUnit(session, {
      uid: 'atk_zhuge_fast',
      side: 'attacker',
      pos: { col: 9, row: 7 },
      troopTypeId: 'archer_4',
      count: 600,
      maxCount: 600,
      initialCount: 600,
      stats: makeSnapshot({
        id: 'zhuge_fast',
        name: '高敏诸葛亮',
        generalClass: 'archer',
        promotionTier: 2,
        intellect: 160,
        agility: 140,
        skillId: 'heaven_thunder',
        skillLevel: 5,
        skillProcBonusPct: 0.5,
      }),
    });
    const slowTankB = pushUnit(session, {
      uid: 'def_tank_b',
      side: 'defender',
      pos: { col: 11, row: 7 },
      troopTypeId: 'infantry_4',
      count: 6000,
      maxCount: 6000,
      initialCount: 6000,
      stats: makeSnapshot({
        id: 'tank_b',
        name: '低敏重步野怪',
        agility: 20,
        toughness: 120,
        bravery: 120,
        skillId: null,
      }),
    });

    // 寻找确定性种子使高敏 A 在第 1 步触发天雷并成功挂上眩晕
    let verifiedStunSkip = false;
    for (let attempt = 1; attempt <= 60; attempt++) {
      // 重置副本会话
      const testSession: CityBattleSession = {
        ...session,
        round: 0,
        roundPhase: 'idle',
        turnQueue: [],
        turnCursor: 0,
        activeUnitUid: null,
        status: 'ongoing',
        rngState: new SeededRNG(`STUN_TRY_${attempt}`).getState(),
        events: [],
        recentEvents: [],
        units: [
          { ...fastCaster, pos: { ...fastCaster.pos }, buffs: [], count: 600, alive: true },
          { ...slowTankB, pos: { ...slowTankB.pos }, buffs: [], count: 6000, alive: true },
        ],
      };
      const rng = restoreBattleRng(testSession);
      const step1 = stepCityBattleUnit(testSession, rng);
      const targetAfterStep1 = testSession.units[1];
      if (!targetAfterStep1.buffs.some((b) => b.stunned)) continue;

      // 此时已验证高敏 A 刚把低敏 B 打晕！执行第 2 步（轮到低敏 B），验证其当回合被直接跳过且不移动不攻击
      const step2 = stepCityBattleUnit(testSession, rng);
      expect(step1.some((e) => e.actorUid === fastCaster.uid && e.action === 'skill')).toBe(true);
      expect(step2.some((e) => e.actorUid === slowTankB.uid && e.action === 'stun')).toBe(true);
      expect(
        step2.some(
          (e) =>
            e.actorUid === slowTankB.uid &&
            (e.action === 'move' || e.action === 'attack' || e.action === 'skill'),
        ),
      ).toBe(false);
      // 眩晕已被消费清除，且 A 未受反伤/普攻掉血
      expect(targetAfterStep1.buffs.some((b) => b.stunned)).toBe(false);
      expect(testSession.units[0].count).toBe(600);
      verifiedStunSkip = true;
      break;
    }
    expect(verifiedStunSkip).toBe(true);
  });

  it('Test 1D: congested 3-tile entrance queues 4th+ unit outside entrance and admits FIFO on next round', () => {
    const session = createCityBattleSession({
      id: 'm16_entrance_queue',
      city: makeCity({
        garrisonUnits: [
          {
            id: 'd_center',
            monsterName: '乡野流寇',
            monsterLevel: 5,
            troopTypeId: 'infantry_1',
            count: 5000,
            maxCount: 5000,
            stats: { bravery: 12, toughness: 12, agility: 15 },
            skillId: null,
          },
        ],
      }),
      neighbors: [{ id: 'nb_w', name: '西邻城', x: 200, y: 500 }],
      day: 1,
      rngState: new SeededRNG('M16_QUEUE_FULL').getState(),
    });

    const deployed: BattleUnitState[] = [];
    for (let i = 1; i <= 4; i++) {
      deployed.push(
        deployArmyToBattle(
          session,
          {
            general: makeSnapshot({ id: `g_${i}`, name: `第${i}军`, agility: 100 }),
            troopTypeId: 'cavalry_2',
            count: 300,
            grainRemaining: 5000,
          },
          'nb_w',
        ),
      );
    }

    // 前 3 队落入宽 3 格路口，第 4 队因入口满员排队等待下一大回合
    expect(deployed[0].waitingToEnter).toBe(false);
    expect(deployed[1].waitingToEnter).toBe(false);
    expect(deployed[2].waitingToEnter).toBe(false);
    expect(deployed[3].waitingToEnter).toBe(true);

    // 第 1 大回合：前 3 队骑兵向前推进腾空入口格；第 4 队仍未入列
    stepCityBattleRound(session, restoreBattleRng(session));
    expect(deployed[3].waitingToEnter).toBe(true);

    // 第 2 大回合开始：第 4 队自动补入腾空的入口格并编入全局敏捷序列
    beginBattleRound(session);
    expect(deployed[3].waitingToEnter).toBe(false);
    expect(session.turnQueue).toContain(deployed[3].uid);
  });

  it('Test 2: all Tier 1~10 neutral cities are guarded exclusively by pure-stat monsters with null skillId and exact biome biases', () => {
    const mapAsc1 = generateWorldMapFromData('M16_MONSTERS_L', 'large', 'yu', 1);
    const neutralCities = Object.values(mapAsc1.cities).filter((c) => c.owner === 'neutral');
    const seenTiers = new Set<number>();

    for (const city of neutralCities) {
      seenTiers.add(city.tier);
      expect(city.garrisonUnits.length).toBeGreaterThan(0);

      const tierCfg = NEUTRAL_TIERS[city.tier - 1];
      // 01 §一、§三：首层 T1 不套战区增益；皇城固定司州、表列守军。
      const bias = city.tier === 1 || city.tier === 10 ? undefined : BIOMES[city.biome];
      const expectedTeams = Math.round(tierCfg.teamCount * (bias?.extraTroopCountMult ?? 1));
      const expectedTroops = Math.round(tierCfg.troopsPerTeam * (bias?.troopsPerTeamMult ?? 1));
      expect(city.garrisonUnits).toHaveLength(expectedTeams);
      expect(city.cityDefenseBonusPct).toBe(tierCfg.cityDefenseBonusPct + (bias?.extraDefensePct ?? 0));

      // 验证每支野怪均为纯数值、无任何技能，且符合战区属性偏向
      const expectedBravery = Math.round(
        tierCfg.monsterStats.bravery * (bias?.monsterBraveryMult ?? 1),
      );
      const expectedToughness = Math.round(
        tierCfg.monsterStats.toughness * (bias?.monsterToughnessMult ?? 1),
      );
      const expectedAgility = Math.round(
        tierCfg.monsterStats.agility * (bias?.monsterAgilityMult ?? 1),
      );

      for (const team of city.garrisonUnits) {
        expect(team.maxCount).toBe(expectedTroops);
        expect(team.count).toBe(expectedTroops);
        expect(team.skillId).toBeNull();
        expect(team.monsterLevel).toBe(tierCfg.monsterLevel);
        expect(team.monsterName).toBe(tierCfg.monsterName);
        expect(team.stats).toEqual({
          bravery: expectedBravery,
          toughness: expectedToughness,
          agility: expectedAgility,
        });
      }

      // 转换为战场会话后验证所有守方部队 skillId === null、无闪避/反击/减伤/套装特效
      const session = createCityBattleSession({
        id: `chk_${city.id}`,
        city,
        neighbors: [{ id: 'nb', name: '邻城', x: city.x - 100, y: city.y }],
        day: 1,
        rngState: 12345,
      });
      const rng = new SeededRNG(`CHK_${city.id}`);
      const dummyAtk = pushUnit(session, {
        uid: 'dummy_atk',
        side: 'attacker',
        pos: { col: 0, row: 7 },
      });
      for (const def of session.units.filter((u) => u.side === 'defender')) {
        expect(def.stats.skillId).toBeNull();
        expect(isSkillUsableByUnit(def)).toBe(false);
        expect(def.stats.dodgeChancePct).toBe(0);
        expect(def.stats.hasSet4Affinity).toBeUndefined();
        expect(getPassiveDamageReducePct(def)).toBe(0);
        expect(checkPassiveDodge(def, rng)).toBe(false);
        expect(checkPassiveCounter(def, dummyAtk, 1000, rng, 1).triggered).toBe(false);
      }
    }

    expect(seenTiers).toEqual(new Set([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]));

    // 04 §四：五周目 T1～3 不加难度，皇城只增加兵力与攻防，不增加队数、等级或技能。
    const mapAsc5 = generateWorldMapFromData('M16_MONSTERS_L', 'large', 'yu', 5);
    for (const city of neutralCities.filter((c) => c.tier <= 3)) {
      expect(mapAsc5.cities[city.id].garrisonUnits).toEqual(city.garrisonUnits);
    }
    const imperial = mapAsc5.cities[mapAsc5.luoyangCityId];
    expect(imperial.biome).toBe('sizhou');
    expect(imperial.garrisonUnits).toHaveLength(45);
    for (const team of imperial.garrisonUnits) {
      expect(team).toMatchObject({
        monsterLevel: 45, count: 7200, maxCount: 7200, powerMultiplier: 1.2, skillId: null,
      });
    }
  });

  it('Test 3: un-attacked neutral city blocks garrison intel; battle end persists lastBattleSnapshot; re-entry refreshes snapshot', () => {
    const state = createNewCampaign({ seed: 'M16_SNAPSHOT_TEST', mapSize: 'small', destinyId: 'yu' });
    const capital = Object.values(state.cities).find((c) => c.kind === 'capital')!;
    const neighborIds = getCityNeighbors(state.roads, capital.id);
    const targetCity = neighborIds
      .map((id) => state.cities[id])
      .find((c) => c && c.owner === 'neutral')!;
    expect(targetCity).toBeDefined();

    // 1. 未出兵前：严格禁止查看守军明细（canViewGarrison === false, snapshot === null）
    expect(targetCity.lastBattleSnapshot).toBeNull();
    const intelBefore = getNeutralCityIntel(state, targetCity.id);
    expect(intelBefore).not.toBeNull();
    expect(intelBefore!.canViewGarrison).toBe(false);
    expect(intelBefore!.snapshot).toBeNull();

    // 强化目标城守军血量，确保第 1 次出兵交锋 2 回合后主动撤退时城内仍有残敌
    for (const team of targetCity.garrisonUnits) {
      team.count = 1500;
      team.maxCount = 1500;
    }

    const gen = Object.values(state.generals)[0];
    gen.troopTypeId = 'cavalry_2';
    gen.troopCount = 280;
    gen.carriedGrainTurns = 15;
    capital.grainStock = 50000;

    // 2. 首次派兵入场并推进 2 个大回合后撤退
    const d1 = dispatchArmy(state, gen.id, targetCity.id, 'attack', 15);
    expect(d1.ok, d1.error).toBe(true);

    state.clockSpeed = 8;
    state.autoPause.onArrivalBattle = false;
    state.autoPause.onWarehouseFull = false;
    for (let i = 0; i < 80 && !state.activeBattles[targetCity.id]; i++) {
      tickWorldClock(state, 100);
    }
    expect(state.activeBattles[targetCity.id]).toBeDefined();

    stepWatchedBattleRound(state, targetCity.id);
    stepWatchedBattleRound(state, targetCity.id);
    const retreatDay1 = state.day;
    const retRes = retreatAllBattleUnitsCommand(state, targetCity.id);
    expect(retRes.ok).toBe(true);
    expect(state.activeBattles[targetCity.id]).toBeUndefined();

    // 校验首次战斗结束持久化保存的 lastBattleSnapshot
    const intelAfter1 = getNeutralCityIntel(state, targetCity.id);
    expect(intelAfter1!.canViewGarrison).toBe(true);
    const snap1 = intelAfter1!.snapshot!;
    expect(snap1).not.toBeNull();
    expect(snap1.recordedDay).toBe(retreatDay1);
    expect(snap1.totalRounds).toBeGreaterThanOrEqual(2);
    expect(snap1.outcome).toBe('retreated');
    expect(snap1.survivingDefenders.length).toBeGreaterThan(0);
    expect(snap1.totalRemainingTroops).toBeLessThan(targetCity.garrisonUnits.length * 1500);
    // 守军残兵已精确回写至 city.garrisonUnits
    const liveSumAfter1 = targetCity.garrisonUnits.reduce((s, u) => s + u.count, 0);
    expect(liveSumAfter1).toBe(snap1.totalRemainingTroops);

    // 3. 战后推进数日：野城实际守军每日恢复 +6%，而历史快照忠实保持 recordedDay 当日数值
    state.day += 3;
    state.dayFloat += 3;
    recoverDamagedNeutralCities(state.cities);
    const liveSumAfterRecovery = targetCity.garrisonUnits.reduce((s, u) => s + u.count, 0);
    expect(liveSumAfterRecovery).toBeGreaterThan(snap1.totalRemainingTroops);
    expect(targetCity.lastBattleSnapshot!.recordedDay).toBe(retreatDay1);
    expect(targetCity.lastBattleSnapshot!.totalRemainingTroops).toBe(snap1.totalRemainingTroops);

    // 4. 二次派兵进入该城战场，战毕后快照自动覆盖刷新为最新末回合状态
    gen.status = 'idle';
    gen.currentCityId = capital.id;
    gen.troopTypeId = 'cavalry_4';
    gen.troopCount = 1200;
    const d2 = dispatchArmy(state, gen.id, targetCity.id, 'attack', 15);
    expect(d2.ok, d2.error).toBe(true);

    for (let i = 0; i < 80 && !state.activeBattles[targetCity.id]; i++) {
      tickWorldClock(state, 100);
    }
    expect(state.activeBattles[targetCity.id]).toBeDefined();

    stepWatchedBattleRound(state, targetCity.id);
    stepWatchedBattleRound(state, targetCity.id);
    stepWatchedBattleRound(state, targetCity.id);
    const retreatDay2 = state.day;
    retreatAllBattleUnitsCommand(state, targetCity.id);

    const intelAfter2 = getNeutralCityIntel(state, targetCity.id);
    const snap2 = intelAfter2!.snapshot!;
    expect(snap2.recordedDay).toBe(retreatDay2);
    expect(snap2.recordedDay).toBeGreaterThan(snap1.recordedDay);
    expect(snap2.totalRemainingTroops).not.toBe(snap1.totalRemainingTroops);
  });
});
