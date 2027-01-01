import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { BOW_MELEE_PENALTY, TROOPS } from '../src/data';
import {
  beginBattleRound,
  calculateAttackDamage,
  chebyshevDist,
  computeUnitEffectiveAttack,
  createCityBattleSession,
  getUnitEffectiveMove,
  getUnitEffectiveRange,
  planUnitMove,
  restoreBattleRng,
  selectTarget,
  stepCityBattleUnit,
} from '../src/engine/combat';
import { createNewCampaign, executeGameCommand } from '../src/engine/gameController';
import { SeededRNG } from '../src/engine/rng';
import { deserializeGameState, serializeGameState } from '../src/storage/serializer';
import type { BattleGeneralSnapshot, BattleUnitState, CityBattleSession } from '../src/types/combat';
import type { TargetPreference, TroopTypeId } from '../src/types/config';
import type { CityState } from '../src/types/state';

function makeEmptyBattleSession(id: string): CityBattleSession {
  const city: CityState = {
    id: 'city_hotfix_arena',
    name: '演武校场',
    kind: 'outer',
    ring: 2,
    tier: 5,
    biome: 'zhongyuan',
    zoneIndex: 0,
    x: 500,
    y: 500,
    owner: 'neutral',
    production: { forestPct: 100, fertilityPct: 100, orePct: 100, tempFertilityBonusPct: 0 },
    domestic: { stability: 80, traffic: 80, defense: 80 },
    governorGeneralId: null,
    governorPolicy: null,
    cityDefenseBonusPct: 0,
    garrisonUnits: [],
    lastBattleSnapshot: null,
    grainStock: 100000,
    revealed: true,
    firstCleared: false,
    fiefId: null,
  };
  return createCityBattleSession({
    id,
    city,
    neighbors: [
      { id: 'n_west', name: '西营', x: 200, y: 500 },
      { id: 'n_east', name: '东营', x: 800, y: 500 },
    ],
    day: 1,
    rngState: new SeededRNG(id).getState(),
  });
}

function makeSnap(overrides: Partial<BattleGeneralSnapshot> = {}): BattleGeneralSnapshot {
  return {
    id: overrides.id ?? 'snap_unit',
    templateId: overrides.templateId ?? 'G30_1',
    name: overrides.name ?? '演武统领',
    level: overrides.level ?? 30,
    promotionTier: overrides.promotionTier ?? 0,
    generalClass: overrides.generalClass ?? 'infantry',
    affinity: overrides.affinity ?? 'azure_dragon',
    leadership: overrides.leadership ?? 80,
    bravery: overrides.bravery ?? 80,
    toughness: overrides.toughness ?? 80,
    intellect: overrides.intellect ?? 60,
    agility: overrides.agility ?? 80,
    skillId: overrides.skillId !== undefined ? overrides.skillId : null,
    skillLevel: overrides.skillLevel ?? 1,
    atkBonusPct: overrides.atkBonusPct ?? 0,
    defBonusPct: overrides.defBonusPct ?? 0,
    hpBonusPct: overrides.hpBonusPct ?? 0,
    flatAtk: overrides.flatAtk ?? 0,
    flatDef: overrides.flatDef ?? 0,
    flatHp: overrides.flatHp ?? 0,
    bonusDmgPerTroopPower: overrides.bonusDmgPerTroopPower ?? 0,
    critChancePct: overrides.critChancePct ?? 0,
    pierceChancePct: overrides.pierceChancePct ?? 0,
    dodgeChancePct: overrides.dodgeChancePct ?? 0,
    skillProcBonusPct: overrides.skillProcBonusPct ?? 0,
    dmgReducePct: overrides.dmgReducePct ?? 0,
    archerCritBonusPct: overrides.archerCritBonusPct ?? 0,
    strategyIgnoreDefPct: overrides.strategyIgnoreDefPct ?? 0,
    firstTurnDmgPct: overrides.firstTurnDmgPct ?? 0,
    postSkillCritPct: overrides.postSkillCritPct ?? 0,
    killHealPct: overrides.killHealPct ?? 0,
    frontlineRegenPct: overrides.frontlineRegenPct ?? 0,
    counterDmgBonusPct: overrides.counterDmgBonusPct ?? 0,
    battleGrainReducePct: overrides.battleGrainReducePct ?? 0,
    moveBonus: overrides.moveBonus,
    rangeBonus: overrides.rangeBonus,
  };
}

function addUnit(
  session: CityBattleSession,
  opts: {
    uid: string;
    side: 'attacker' | 'defender';
    name?: string;
    troopTypeId: TroopTypeId;
    col: number;
    row: number;
    count?: number;
    targetPreference?: TargetPreference;
    gridMove?: number;
    gridRange?: number;
    stats?: Partial<BattleGeneralSnapshot>;
  },
): BattleUnitState {
  const tr = TROOPS[opts.troopTypeId];
  const count = opts.count ?? 1000;
  const unit: BattleUnitState = {
    uid: opts.uid,
    side: opts.side,
    generalId: opts.uid,
    templateId: opts.stats?.templateId ?? 'G30_1',
    name: opts.name ?? opts.uid,
    troopTypeId: opts.troopTypeId,
    category: tr.category,
    tier: tr.tier,
    pos: { col: opts.col, row: opts.row },
    count,
    maxCount: count,
    initialCount: count,
    singleHp: tr.hp,
    baseAtk: tr.atk,
    baseDef: tr.def,
    gridMove: opts.gridMove ?? tr.gridMove,
    gridRange: opts.gridRange ?? tr.gridRange,
    battleGrainPerTroop: tr.battleGrainPerTroop,
    grainRemaining: 999999,
    starved: false,
    enteredOnRound: 1,
    justEntered: false,
    waitingToEnter: false,
    targetPreference: opts.targetPreference ?? 'nearest',
    alive: true,
    retreated: false,
    buffs: [],
    stats: makeSnap({
      id: opts.uid,
      name: opts.name ?? opts.uid,
      generalClass: tr.category,
      ...opts.stats,
    }),
    totalDamageDealt: 0,
    totalDamageTaken: 0,
    totalKills: 0,
    lockedTargetUid: null,
  };
  session.units.push(unit);
  return unit;
}

describe('Combat Hotfix: 全兵种统一的「4 目标偏好 + 最优最大射程走位」纯数据驱动机制', () => {
  it('1. 零兵种硬编码分支：静态源码审计 + 同 effectiveMove/effectiveRange 步/弓行为 100% 一致', () => {
    // 静态审计：核心走位、索敌与伤害公式文件中严禁出现任何按兵种名写死的分支
    const coreFiles = [
      'src/engine/combat/battleGrid.ts',
      'src/engine/combat/tacticalAI.ts',
      'src/engine/combat/damageMath.ts',
    ];
    for (const relPath of coreFiles) {
      const text = readFileSync(resolve(process.cwd(), relPath), 'utf8');
      expect(text).not.toMatch(/['"](archer|cavalry|infantry)['"]/);
    }

    // 行为一致性：步兵赋予 rangeBonus = +2（effectiveRange = 3, effectiveMove = 2）与弓兵（effectiveRange = 3, effectiveMove = 2）在相同局势下走位完全一致
    const sInf = makeEmptyBattleSession('parity_inf');
    const sArch = makeEmptyBattleSession('parity_arch');

    const infWithRange3 = addUnit(sInf, {
      uid: 'atk_1',
      side: 'attacker',
      troopTypeId: 'infantry_3',
      col: 5,
      row: 5,
      stats: { rangeBonus: 2 },
    });
    const archWithRange3 = addUnit(sArch, {
      uid: 'atk_1',
      side: 'attacker',
      troopTypeId: 'archer_3',
      col: 5,
      row: 5,
    });
    const defInf = addUnit(sInf, { uid: 'def_1', side: 'defender', troopTypeId: 'infantry_3', col: 6, row: 6 });
    const defArch = addUnit(sArch, { uid: 'def_1', side: 'defender', troopTypeId: 'infantry_3', col: 6, row: 6 });
    addUnit(sInf, { uid: 'def_flank', side: 'defender', troopTypeId: 'infantry_3', col: 2, row: 5 });
    addUnit(sArch, { uid: 'def_flank', side: 'defender', troopTypeId: 'infantry_3', col: 2, row: 5 });

    expect(getUnitEffectiveRange(infWithRange3)).toBe(3);
    expect(getUnitEffectiveRange(archWithRange3)).toBe(3);
    expect(getUnitEffectiveMove(infWithRange3)).toBe(2);
    expect(getUnitEffectiveMove(archWithRange3)).toBe(2);

    const posInf = planUnitMove(sInf, infWithRange3, defInf);
    const posArch = planUnitMove(sArch, archWithRange3, defArch);
    expect(posInf).toEqual(posArch);
    expect(posInf).toEqual({ col: 5, row: 3 });

    // 近战贴脸 0.80× 衰减纯由 effectiveRange >= 2 && dist === 1 驱动（步兵 effectiveRange = 2 贴脸同样衰减；弓兵 effectiveRange = 1 贴脸不衰减）
    const infR2Dist2 = calculateAttackDamage({
      attackerCategory: 'infantry',
      attackerTier: 3,
      attackerCount: 500,
      baseAtk: 50,
      bravery: 100,
      atkBonusPct: 0,
      defenderCategory: 'infantry',
      defenderTier: 3,
      defenderCount: 500,
      baseDef: 50,
      toughness: 50,
      defBonusPct: 0,
      defenderSingleHp: 200,
      distance: 2,
      attackerEffectiveRange: 2,
      isBasicAttack: true,
      randRoll: 1,
    });
    const infR2Dist1 = calculateAttackDamage({
      attackerCategory: 'infantry',
      attackerTier: 3,
      attackerCount: 500,
      baseAtk: 50,
      bravery: 100,
      atkBonusPct: 0,
      defenderCategory: 'infantry',
      defenderTier: 3,
      defenderCount: 500,
      baseDef: 50,
      toughness: 50,
      defBonusPct: 0,
      defenderSingleHp: 200,
      distance: 1,
      attackerEffectiveRange: 2,
      isBasicAttack: true,
      randRoll: 1,
    });
    expect(infR2Dist2.meleePenalty).toBe(1.0);
    expect(infR2Dist1.meleePenalty).toBe(BOW_MELEE_PENALTY);
    expect(infR2Dist1.finalDamage).toBeCloseTo(infR2Dist2.finalDamage * 0.8, 4);

    const archR1Dist1 = calculateAttackDamage({
      attackerCategory: 'archer',
      attackerTier: 3,
      attackerCount: 500,
      baseAtk: 50,
      bravery: 100,
      atkBonusPct: 0,
      defenderCategory: 'archer',
      defenderTier: 3,
      defenderCount: 500,
      baseDef: 50,
      toughness: 50,
      defBonusPct: 0,
      defenderSingleHp: 200,
      distance: 1,
      attackerEffectiveRange: 1,
      isBasicAttack: true,
      randRoll: 1,
    });
    expect(archR1Dist1.meleePenalty).toBe(1.0);
  });

  it('2. effectiveRange = 3 走位：相距 4 格仅推进 1 格停在 dist=3 开火、稳定不折返，被贴脸到 dist=1 时拉距至 dist=3 并躲避侧翼敌军', () => {
    // 2A：相距 4 格（(2,5) vs (6,5)），effectiveMove=2, effectiveRange=3 → 只走 1 格停在 (3,5) (dist=3) 并立即攻击
    const sApproach = makeEmptyBattleSession('r3_approach');
    const ranger = addUnit(sApproach, {
      uid: 'atk_ranger',
      side: 'attacker',
      troopTypeId: 'archer_3',
      col: 2,
      row: 5,
      stats: { agility: 120, skillId: null },
    });
    const dummy = addUnit(sApproach, {
      uid: 'def_dummy',
      side: 'defender',
      troopTypeId: 'infantry_3',
      col: 6,
      row: 5,
      stats: { agility: 10, skillId: null },
    });

    beginBattleRound(sApproach);
    const events1 = stepCityBattleUnit(sApproach, restoreBattleRng(sApproach));
    expect(ranger.pos).toEqual({ col: 3, row: 5 });
    expect(chebyshevDist(ranger.pos, dummy.pos)).toBe(3);
    expect(events1.some((e) => e.action === 'attack' && e.actorUid === ranger.uid)).toBe(true);
    expect(dummy.count).toBeLessThan(dummy.initialCount);

    // 下一回合已在 dist=3 且无其他威胁 → 第三优先（步数最少=0）原地开火，不发生无意义晃动
    const nextPosStable = planUnitMove(sApproach, ranger, dummy);
    expect(nextPosStable).toEqual({ col: 3, row: 5 });

    // 2B：被敌军贴脸到 dist=1（(5,5) vs 目标 T (6,6)），且左侧存在侧翼敌军 E2 (2,5)
    // 可达 dist(p, T)=3 的格有 (3,5)（距 E2=1）与 (5,3)（距 E2=3），必须按第二优先安全度选 (5,3) 拉距至 dist=3 后再开火
    const sKite = makeEmptyBattleSession('r3_kite_safe');
    const kiter = addUnit(sKite, {
      uid: 'atk_kiter',
      side: 'attacker',
      troopTypeId: 'archer_3',
      col: 5,
      row: 5,
      stats: { agility: 130, skillId: null },
    });
    const targetT = addUnit(sKite, {
      uid: 'def_target_t',
      side: 'defender',
      troopTypeId: 'infantry_3',
      col: 6,
      row: 6,
      stats: { agility: 20, skillId: null },
    });
    const flankE2 = addUnit(sKite, {
      uid: 'def_flank_e2',
      side: 'defender',
      troopTypeId: 'cavalry_3',
      col: 2,
      row: 5,
      stats: { agility: 15, skillId: null },
    });

    beginBattleRound(sKite);
    const kiteEvents = stepCityBattleUnit(sKite, restoreBattleRng(sKite));
    expect(kiter.pos).toEqual({ col: 5, row: 3 });
    expect(chebyshevDist(kiter.pos, targetT.pos)).toBe(3);
    expect(chebyshevDist(kiter.pos, flankE2.pos)).toBe(3);
    expect(kiteEvents.some((e) => e.action === 'attack' && e.actorUid === kiter.uid)).toBe(true);
    expect(targetT.count).toBeLessThan(targetT.initialCount);
  });

  it('3. 动态射程扩展：任意单位 effectiveRange 提至 2 或二转黄忠（effectiveRange = 4）均自动按新最大射程走位与开火', () => {
    // 3A：将一名近战骑兵通过装备/词缀 rangeBonus = +1 提升至 effectiveRange = 2
    const sRange2 = makeEmptyBattleSession('dynamic_range_2');
    const longSpearCav = addUnit(sRange2, {
      uid: 'atk_long_cav',
      side: 'attacker',
      troopTypeId: 'cavalry_3', // 基础 gridMove=4, gridRange=1
      col: 2,
      row: 5,
      stats: { agility: 130, rangeBonus: 1, skillId: null },
    });
    const enemyA = addUnit(sRange2, {
      uid: 'def_enemy_a',
      side: 'defender',
      troopTypeId: 'infantry_3',
      col: 7,
      row: 5,
      stats: { agility: 10, skillId: null },
    });

    expect(getUnitEffectiveRange(longSpearCav)).toBe(2);
    beginBattleRound(sRange2);
    const r2Events = stepCityBattleUnit(sRange2, restoreBattleRng(sRange2));
    // 距离 5 格，移动 4 格内可达 dist=2 格 (5,5)，应停在 dist=2 而非贴脸 (6,5) 并立即开火
    expect(longSpearCav.pos).toEqual({ col: 5, row: 5 });
    expect(chebyshevDist(longSpearCav.pos, enemyA.pos)).toBe(2);
    expect(r2Events.some((e) => e.action === 'attack' && e.actorUid === longSpearCav.uid)).toBe(true);

    // 被贴脸到 (6,5) 后再走位，自动拉回 dist=2 的 (5,5)
    longSpearCav.pos = { col: 6, row: 5 };
    expect(planUnitMove(sRange2, longSpearCav, enemyA)).toEqual({ col: 5, row: 5 });

    // 3B：二转黄忠（G21, promotionTier=2, hundred_paces 二转 rangeBonus: +1 → effectiveRange = 4）
    const sHuangZhong = makeEmptyBattleSession('huangzhong_r4');
    const huangZhong = addUnit(sHuangZhong, {
      uid: 'atk_hz',
      side: 'attacker',
      name: '黄忠',
      troopTypeId: 'archer_4', // gridMove=2, gridRange=3
      col: 1,
      row: 8,
      stats: {
        templateId: 'G21',
        generalClass: 'archer',
        promotionTier: 2,
        skillId: 'hundred_paces',
        skillLevel: 5,
        agility: 140,
      },
    });
    const enemyB = addUnit(sHuangZhong, {
      uid: 'def_enemy_b',
      side: 'defender',
      troopTypeId: 'infantry_4',
      col: 6,
      row: 8, // 相距 5 格
      stats: { agility: 10, skillId: null },
    });

    expect(getUnitEffectiveRange(huangZhong)).toBe(4);
    beginBattleRound(sHuangZhong);
    const hzEvents = stepCityBattleUnit(sHuangZhong, restoreBattleRng(sHuangZhong));
    // 相距 5 格仅前移 1 格停在 (2,8)（dist = 4）并立刻发动普攻或【百步穿杨】
    expect(huangZhong.pos).toEqual({ col: 2, row: 8 });
    expect(chebyshevDist(huangZhong.pos, enemyB.pos)).toBe(4);
    expect(
      hzEvents.some(
        (e) =>
          (e.action === 'attack' || e.action === 'skill') && e.actorUid === huangZhong.uid,
      ),
    ).toBe(true);
    expect(enemyB.count).toBeLessThan(enemyB.initialCount);

    // 若二转黄忠被逼近至 (4,8)（dist=2），可退 2 格重回 (2,8)（dist=4）
    huangZhong.pos = { col: 4, row: 8 };
    expect(planUnitMove(sHuangZhong, huangZhong, enemyB)).toEqual({ col: 2, row: 8 });
  });

  it('4. 4 种目标偏好（最近 / 最高生命 / 最低生命 / 最高攻击）均精确切换目标、走位走向与配置持久化', () => {
    const setupFourEnemies = (pref: TargetPreference) => {
      const s = makeEmptyBattleSession(`pref_${pref}`);
      const actor = addUnit(s, {
        uid: 'atk_actor',
        side: 'attacker',
        troopTypeId: 'cavalry_3', // gridMove=4, gridRange=1
        col: 10,
        row: 8,
        targetPreference: pref,
        stats: { agility: 150, skillId: null },
      });
      // 北侧：最近（dist = 2），中等兵力 1000，低攻
      const eNear = addUnit(s, {
        uid: 'def_near',
        side: 'defender',
        troopTypeId: 'infantry_2',
        col: 10,
        row: 6,
        count: 1000,
        stats: { bravery: 40, agility: 10, skillId: null },
      });
      // 东侧：最高生命（兵力 5000），低攻，dist = 6
      const eTank = addUnit(s, {
        uid: 'def_tank',
        side: 'defender',
        troopTypeId: 'infantry_1',
        col: 16,
        row: 8,
        count: 5000,
        stats: { bravery: 30, agility: 10, skillId: null },
      });
      // 南侧：最低生命（兵力 120），中等攻，dist = 6
      const eLow = addUnit(s, {
        uid: 'def_low',
        side: 'defender',
        troopTypeId: 'infantry_2',
        col: 10,
        row: 14,
        count: 120,
        stats: { bravery: 50, agility: 10, skillId: null },
      });
      // 西侧：最高单兵有效攻击（4 级弓 + 高勇武，但兵力仅 400），dist = 6
      const eHighAtk = addUnit(s, {
        uid: 'def_high_atk',
        side: 'defender',
        troopTypeId: 'archer_4',
        col: 4,
        row: 8,
        count: 400,
        stats: { bravery: 160, atkBonusPct: 0.3, agility: 10, skillId: null },
      });
      return { s, actor, eNear, eTank, eLow, eHighAtk };
    };

    // A. 最近距离（默认）→ 锁定北侧 eNear，向北移动并攻击
    {
      const { s, actor, eNear } = setupFourEnemies('nearest');
      expect(selectTarget(s, actor)?.uid).toBe(eNear.uid);
      beginBattleRound(s);
      stepCityBattleUnit(s, restoreBattleRng(s));
      expect(actor.lockedTargetUid).toBe(eNear.uid);
      expect(actor.pos.row).toBeLessThan(8);
      expect(eNear.count).toBeLessThan(eNear.initialCount);
    }

    // B. 最高生命（兵力）→ 锁定东侧 eTank，向东推进（col 增大）
    {
      const { s, actor, eTank } = setupFourEnemies('highest_troops');
      expect(selectTarget(s, actor)?.uid).toBe(eTank.uid);
      beginBattleRound(s);
      stepCityBattleUnit(s, restoreBattleRng(s));
      expect(actor.lockedTargetUid).toBe(eTank.uid);
      expect(actor.pos.col).toBeGreaterThan(10);
    }

    // C. 最低生命（兵力）→ 锁定南侧 eLow，向南推进（row 增大）
    {
      const { s, actor, eLow } = setupFourEnemies('lowest_troops');
      expect(selectTarget(s, actor)?.uid).toBe(eLow.uid);
      beginBattleRound(s);
      stepCityBattleUnit(s, restoreBattleRng(s));
      expect(actor.lockedTargetUid).toBe(eLow.uid);
      expect(actor.pos.row).toBeGreaterThan(8);
    }

    // D. 最高攻击 → 锁定西侧 eHighAtk（单兵有效攻击最高），向西推进（col 减小）
    {
      const { s, actor, eTank, eHighAtk } = setupFourEnemies('highest_attack');
      expect(computeUnitEffectiveAttack(eHighAtk)).toBeGreaterThan(computeUnitEffectiveAttack(eTank));
      expect(selectTarget(s, actor)?.uid).toBe(eHighAtk.uid);
      beginBattleRound(s);
      stepCityBattleUnit(s, restoreBattleRng(s));
      expect(actor.lockedTargetUid).toBe(eHighAtk.uid);
      expect(actor.pos.col).toBeLessThan(10);
    }

    // E. 同值破平：两队攻击力相同时按距离近 → 确定性 ID 破平
    {
      const sTie = makeEmptyBattleSession('pref_tie');
      const actor = addUnit(sTie, {
        uid: 'atk_tie',
        side: 'attacker',
        troopTypeId: 'infantry_3',
        col: 10,
        row: 8,
        targetPreference: 'highest_attack',
      });
      addUnit(sTie, { uid: 'def_far', side: 'defender', troopTypeId: 'archer_3', col: 15, row: 8 });
      addUnit(sTie, { uid: 'def_b_near', side: 'defender', troopTypeId: 'archer_3', col: 12, row: 8 });
      addUnit(sTie, { uid: 'def_a_near', side: 'defender', troopTypeId: 'archer_3', col: 8, row: 8 });
      expect(selectTarget(sTie, actor)?.uid).toBe('def_a_near');
    }

    // F. 命令层 SET_GENERAL_CONFIG 与存档序列化完整保留 'highest_attack'
    const camp = createNewCampaign({ seed: 'HOTFIX-PREF-SAVE', mapSize: 'small', destinyId: 'yu' });
    const g0 = Object.values(camp.generals)[0];
    expect(
      executeGameCommand(camp, {
        type: 'SET_GENERAL_CONFIG',
        generalId: g0.id,
        targetPreference: 'highest_attack',
      }).ok,
    ).toBe(true);
    expect(g0.targetPreference).toBe('highest_attack');
    const restored = deserializeGameState(serializeGameState(camp));
    expect(restored.generals[g0.id].targetPreference).toBe('highest_attack');
  });
});
