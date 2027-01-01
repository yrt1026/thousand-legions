import { describe, expect, it } from 'vitest';
import {
  BATTLE_PILL_BREW_COST,
  BEAST_SETS,
  GENERAL_TEMPLATE_MAP,
  INJURY_HEAL_GOLD_PER_DAY,
  getGemValue,
  getHeadquartersCampUpgradeCost,
  getHeadquartersTechUpgradeCost,
} from '../src/data';
import {
  addGemToInventory,
  buildBattleGeneralSnapshot,
  calculateMerit,
  computeEmpireModifiers,
  countFiefReserveTroops,
  createGeneralFromTemplate,
  decomposeEquipment,
  equipmentBaseStats,
  generateRandomEquipment,
  getEquipmentBonusSummary,
  getForgeLevel,
  getGeneralMaxTroops,
  inheritEnhancement,
  previewTraining,
  processDailyGovernorPolicies,
  setCityGovernor,
  useExpBookOnGeneral,
} from '../src/engine/economy';
import {
  autoResolveCityBattle,
  createNewCampaign,
  executeGameCommand,
  finalizeCompletedBattle,
} from '../src/engine/gameController';
import { createCityBattleSession, deployArmyToBattle } from '../src/engine/combat';
import { getNeighborCities } from '../src/engine/map';
import { SeededRNG } from '../src/engine/rng';
import { deserializeGameState, serializeGameState } from '../src/storage/serializer';
import type { EquipSlot } from '../src/types/config';

describe('M2: 大本营军府、完整武将养成、神兵宝石套装与封地迁城保护', () => {
  it('1. 大本营军府：首破解锁、四大营折扣、技法所累计军功门槛与耗铜、V2 独立存档', () => {
    const state = createNewCampaign({ seed: 'M2-HQ-TEST', mapSize: 'small', destinyId: 'you' });
    expect(state.headquarters.unlocked).toBe(false);

    // 未解锁前禁止升级
    const lockedTry = executeGameCommand(state, { type: 'UPGRADE_HQ_CAMP', campId: 'wind' });
    expect(lockedTry.ok).toBe(false);

    // 攻克首座关内城（Ring 0）自动解锁大本营军府
    const capital = Object.values(state.cities).find((c) => c.kind === 'capital')!;
    const innerCity = Object.values(state.cities).find((c) => c.kind === 'inner')!;
    const hero = Object.values(state.generals)[0];
    hero.level = 30;
    hero.stats = { bravery: 120, toughness: 120, intellect: 80, agility: 120 };
    hero.troopTypeId = 'cavalry_4';
    hero.troopCount = 2500;
    hero.carriedGrainTurns = 20;
    capital.grainStock = 200000;

    const neighbors = getNeighborCities(state.cities, state.roads, innerCity.id);
    const session = createCityBattleSession({
      id: 'm2_hq_unlock_battle',
      city: innerCity,
      neighbors,
      day: state.day,
      rngState: state.rngState,
    });
    const snap = buildBattleGeneralSnapshot(state, hero, computeEmpireModifiers(state));
    deployArmyToBattle(
      session,
      {
        armyId: 'army_hq_test',
        originCityId: capital.id,
        general: snap,
        troopTypeId: 'cavalry_4',
        count: 2500,
        grainRemaining: 50000,
        targetPreference: 'nearest',
      },
      capital.id,
    );
    state.activeBattles[innerCity.id] = session;
    const report = autoResolveCityBattle(state, innerCity.id);
    expect(report?.victory).toBe(true);
    expect(innerCity.owner).toBe('player');
    expect(state.headquarters.unlocked).toBe(true);

    // 同时占领邺城名城词缀（四大营 -15%）+ 幽天命（疾风营 -20%）=> 疾风营总计 -35%，厚土营 -15%
    const famousCity = Object.values(state.cities).find((c) => c.famousAffixId === 'yecheng')!;
    famousCity.owner = 'player';

    state.resources = { food: 1000000, wood: 1000000, iron: 1000000, copper: 1000000 };
    const rawWind1 = getHeadquartersCampUpgradeCost('wind', 1);
    const foodBeforeWind = state.resources.food;
    const copperBeforeWind = state.resources.copper;
    const windRes = executeGameCommand(state, { type: 'UPGRADE_HQ_CAMP', campId: 'wind' });
    expect(windRes.ok).toBe(true);
    expect(foodBeforeWind - state.resources.food).toBe(Math.round(rawWind1.food * 0.65));
    expect(copperBeforeWind - state.resources.copper).toBe(Math.round(rawWind1.copper * 0.65));

    const rawEarth1 = getHeadquartersCampUpgradeCost('earth', 1);
    const woodBeforeEarth = state.resources.wood;
    const earthRes = executeGameCommand(state, { type: 'UPGRADE_HQ_CAMP', campId: 'earth' });
    expect(earthRes.ok).toBe(true);
    expect(woodBeforeEarth - state.resources.wood).toBe(Math.round(rawEarth1.wood * 0.85));

    // 02 §3.2：军功只作门槛。差一分，即使爵位功勋和铜钱充足也不能学。
    const learn = () => executeGameCommand(state, { type: 'UPGRADE_HQ_TECH', techId: 'store_grain' });
    const first = getHeadquartersTechUpgradeCost('store_grain', 1);
    const copperBeforeTech = state.resources.copper;
    state.militaryScore = first.merit - 1;
    expect(learn().ok).toBe(false);
    expect(state.resources.copper).toBe(copperBeforeTech);
    expect(computeEmpireModifiers(state).maxCarriedGrainTurns).toBe(25);
    state.militaryScore = first.merit;
    state.resources.copper = first.copper - 1;
    expect(learn().ok).toBe(false);
    expect(state.resources.copper).toBe(first.copper - 1);
    expect(state.militaryScore).toBe(first.merit);
    state.resources.copper = copperBeforeTech;
    state.militaryScore = 500000;
    const meritBefore = calculateMerit(state);
    for (let level = 1; level <= 10; level++) {
      const before = state.resources.copper;
      expect(learn().ok).toBe(true);
      expect(before - state.resources.copper).toBe(getHeadquartersTechUpgradeCost('store_grain', level).copper);
      expect(state.militaryScore).toBe(500000);
    }
    const meritAfter = calculateMerit(state);
    expect(state.headquarters.techniques.store_grain).toBe(10);
    expect(learn().ok).toBe(false);
    expect(state.headquarters.spentMilitaryScore).toBe(0);
    expect(meritAfter).toBeGreaterThanOrEqual(meritBefore);

    const mods = computeEmpireModifiers(state);
    expect(mods.maxCarriedGrainTurns).toBe(35);
    expect(mods.campMarchSpeedPct).toBeCloseTo(1.5, 5);
    expect(mods.campAgilityFlat).toBeCloseTo(1.5, 5);
    expect(mods.campDefPct).toBe(2);
    expect(mods.campInfantryHpPct).toBeCloseTo(2.5, 5);

    // 同版缺省字段兼容，M4 档不作为 V2 读入。
    const json = serializeGameState(state);
    const parsed = JSON.parse(json);
    delete parsed.payload.headquarters.spentMilitaryScore;
    delete parsed.payload.items.upgradeBlueprint;
    delete parsed.payload.items.battlePills;
    const restored = deserializeGameState(JSON.stringify(parsed));
    expect(restored.headquarters.techniques.store_grain).toBe(10);
    expect(restored.militaryScore).toBe(500000);
    expect(restored.headquarters.spentMilitaryScore).toBe(0);
    expect(restored.items.upgradeBlueprint).toBe(0);
    expect(restored.items.battlePills).toEqual({ power: 0, defense: 0, vitality: 0 });
    expect(() => deserializeGameState(JSON.stringify({ ...parsed, formatVersion: 4 }))).toThrow(/V2/);
  });

  it('2. 武将养成：经验书确认、洗髓、手动1/2转、觉醒升紫、三丹药、名医治愈与太守不授经验', () => {
    // 豫开局已送 G18，改用扬以免夹具生成同名分身。
    const state = createNewCampaign({ seed: 'M2-GEN-TEST', mapSize: 'small', destinyId: 'yang' });
    const capital = Object.values(state.cities).find((c) => c.kind === 'capital')!;
    const fief = state.fiefs[capital.fiefId!]!;

    // 招募经典可升紫蓝将周瑜（G18），即使初始 Lv.20 也必须从 0 转起步（禁止免费自动转职）
    const zhouyu = createGeneralFromTemplate(
      GENERAL_TEMPLATE_MAP.G18,
      20,
      capital.id,
      fief.id,
      'gen_m2_zhouyu',
    );
    state.generals[zhouyu.id] = zhouyu;
    expect(zhouyu.quality).toBe('blue');
    expect(zhouyu.canPromotePurple).toBe(true);
    expect(zhouyu.promotionTier).toBe(0);

    // ① 05：预览和旧命令都不扣书；确认后只消耗升至 Lv.40 所需的本数，超额不入池。
    expect(state.items.expBooks).toBe(0);
    state.items.expBooks = 200;
    const need = 2913602 - 338213;
    const books = Math.ceil(need / 15000);
    const preview = previewTraining(state, [zhouyu.id], { kind: 'books', value: 200 });
    expect(preview.data?.rows).toMatchObject([{ id: zhouyu.id, cost: books, expGained: need, newLevel: 40 }]);
    const unconfirmed = executeGameCommand(state, {
      type: 'USE_EXP_BOOK',
      generalId: zhouyu.id,
      count: 200,
    });
    expect(unconfirmed.ok).toBe(false);
    expect(state.items.expBooks).toBe(200);
    expect(zhouyu.level).toBe(20);
    const expRes = useExpBookOnGeneral(state, zhouyu.id, 200, true);
    expect(expRes.ok).toBe(true);
    expect(expRes.data).toEqual({ booksUsed: books, expGained: need, newLevel: 40 });
    expect(zhouyu.level).toBe(40);
    expect(zhouyu.promotionTier).toBe(0);
    expect(state.freeExp).toBe(0);
    expect(useExpBookOnGeneral(state, zhouyu.id, 1, true).ok).toBe(false);
    expect(state.items.expBooks).toBe(200 - books);

    // ② 四维洗髓：总和守恒、统率固定不变、放弃还原、采纳生效
    const origStats = { ...zhouyu.stats };
    const origSum =
      origStats.bravery + origStats.toughness + origStats.intellect + origStats.agility;
    const origLeadership = zhouyu.leadership;
    state.items.marrowPill = 5;

    const w1 = executeGameCommand(state, { type: 'WASH_GENERAL_STATS', generalId: zhouyu.id });
    expect(w1.ok).toBe(true);
    expect(zhouyu.pendingWashStats).not.toBeNull();
    const pendingSum =
      zhouyu.pendingWashStats!.bravery +
      zhouyu.pendingWashStats!.toughness +
      zhouyu.pendingWashStats!.intellect +
      zhouyu.pendingWashStats!.agility;
    expect(pendingSum).toBe(origSum);
    expect(zhouyu.leadership).toBe(origLeadership);

    // 放弃洗髓维持原状
    expect(
      executeGameCommand(state, { type: 'COMMIT_WASH_STATS', generalId: zhouyu.id, accept: false })
        .ok,
    ).toBe(true);
    expect(zhouyu.stats).toEqual(origStats);
    expect(zhouyu.pendingWashStats).toBeNull();

    // 再次洗髓并采纳
    expect(executeGameCommand(state, { type: 'WASH_GENERAL_STATS', generalId: zhouyu.id }).ok).toBe(
      true,
    );
    const acceptedCandidate = { ...zhouyu.pendingWashStats! };
    expect(
      executeGameCommand(state, { type: 'COMMIT_WASH_STATS', generalId: zhouyu.id, accept: true })
        .ok,
    ).toBe(true);
    expect(zhouyu.stats).toEqual(acceptedCandidate);

    // ③ Lv.20 一转 & Lv.40 二转（消耗转职书）
    state.items.classBook1 = 1;
    state.items.classBook2 = 1;
    expect(
      executeGameCommand(state, { type: 'PROMOTE_GENERAL_CLASS', generalId: zhouyu.id }).ok,
    ).toBe(true);
    expect(zhouyu.promotionTier).toBe(1);
    expect(state.items.classBook1).toBe(0);

    // 预置觉醒帖仅验证消耗路径，不代表 M5 名城仍产出。
    state.items.awakenScroll = 1;
    expect(
      executeGameCommand(state, { type: 'AWAKEN_BLUE_GENERAL', generalId: zhouyu.id }).ok,
    ).toBe(false);
    expect(state.items.awakenScroll).toBe(1);
    state.items.awakenScroll = 0;

    expect(
      executeGameCommand(state, { type: 'PROMOTE_GENERAL_CLASS', generalId: zhouyu.id }).ok,
    ).toBe(true);
    expect(zhouyu.promotionTier).toBe(2);
    expect(state.items.classBook2).toBe(0);

    // ④ 经典蓝将荣耀觉醒升紫：品质变 purple，全四维 +10%
    const beforeAwaken = { ...zhouyu.stats };
    const missingScroll = executeGameCommand(state, { type: 'AWAKEN_BLUE_GENERAL', generalId: zhouyu.id });
    expect(missingScroll.ok).toBe(false);
    expect(missingScroll.error).toContain('觉醒帖');
    expect(zhouyu.quality).toBe('blue');
    expect(zhouyu.stats).toEqual(beforeAwaken);
    state.items.awakenScroll = 1;
    const awakenRes = executeGameCommand(state, {
      type: 'AWAKEN_BLUE_GENERAL',
      generalId: zhouyu.id,
    });
    expect(awakenRes.ok).toBe(true);
    expect(state.items.awakenScroll).toBe(0);
    expect(zhouyu.quality).toBe('purple');
    expect(zhouyu.awakenedPurple).toBe(true);
    // 03 §4.2、§八：G18 Lv.40 模板 82/82/120/106 逐项觉醒为 90/90/132/117，
    // 再按采纳的洗髓方案分配；一星无额外加值，勇武承接取整余数。
    const total = 90 + 90 + 132 + 117;
    const share = (points: number) => Math.round(total * points / 390);
    const toughness = share(acceptedCandidate.toughness);
    const intellect = share(acceptedCandidate.intellect);
    const agility = share(acceptedCandidate.agility);
    expect(zhouyu.stats).toEqual({ bravery: total - toughness - intellect - agility, toughness, intellect, agility });

    // ⑤ 战前丹药炼制 + 库存勾选/退库 + 补体丸卸下超编兵力无损退回预备库 + 战后丹药自动褪去
    state.resources.copper = 100000;
    state.resources.food = 100000;
    const stockBeforeBrew = state.items.battlePills.vitality;
    const brewRes = executeGameCommand(state, {
      type: 'BREW_BATTLE_PILL',
      pill: 'vitality',
      count: 2,
    });
    expect(brewRes.ok).toBe(true);
    expect(state.items.battlePills.vitality).toBe(stockBeforeBrew + 2);
    expect(state.resources.copper).toBe(100000 - BATTLE_PILL_BREW_COST.copper * 2);

    const baseMax = getGeneralMaxTroops(state, zhouyu);
    expect(
      executeGameCommand(state, {
        type: 'SET_GENERAL_CONFIG',
        generalId: zhouyu.id,
        pills: { power: true, defense: true, vitality: true },
      }).ok,
    ).toBe(true);
    const boostedMax = getGeneralMaxTroops(state, zhouyu);
    expect(boostedMax).toBeGreaterThan(baseMax);

    // 给周瑜满编至补体丸加成后上限，再卸下补体丸：验证多余兵力退回预备库且丹药返还
    fief.reserveTroops.archer_1 = boostedMax;
    expect(
      executeGameCommand(state, {
        type: 'ASSIGN_GENERAL_TROOP',
        generalId: zhouyu.id,
        troopTypeId: 'archer_1',
        count: boostedMax,
      }).ok,
    ).toBe(true);
    expect(zhouyu.troopCount).toBe(boostedMax);
    expect(fief.reserveTroops.archer_1 ?? 0).toBe(0);

    const vitStockBeforeUncheck = state.items.battlePills.vitality;
    expect(
      executeGameCommand(state, {
        type: 'SET_GENERAL_CONFIG',
        generalId: zhouyu.id,
        pills: { vitality: false },
      }).ok,
    ).toBe(true);
    expect(state.items.battlePills.vitality).toBe(vitStockBeforeUncheck + 1);
    expect(zhouyu.troopCount).toBe(baseMax);
    expect(fief.reserveTroops.archer_1).toBe(boostedMax - baseMax);

    // 验证巨力丸 +15% 攻、强固丸 +15% 防写入战斗快照
    const snapWithPills = buildBattleGeneralSnapshot(state, zhouyu, computeEmpireModifiers(state));
    executeGameCommand(state, {
      type: 'SET_GENERAL_CONFIG',
      generalId: zhouyu.id,
      pills: { power: false, defense: false },
    });
    const snapNoPills = buildBattleGeneralSnapshot(state, zhouyu, computeEmpireModifiers(state));
    expect(snapWithPills.atkBonusPct - snapNoPills.atkBonusPct).toBeCloseTo(0.15, 4);
    expect(snapWithPills.defBonusPct - snapNoPills.defBonusPct).toBeCloseTo(0.15, 4);

    // 战后丹药自动褪去验证
    expect(
      executeGameCommand(state, {
        type: 'SET_GENERAL_CONFIG',
        generalId: zhouyu.id,
        pills: { power: true, vitality: true },
      }).ok,
    ).toBe(true);
    const innerCity = Object.values(state.cities).find((c) => c.kind === 'inner')!;
    const sess = createCityBattleSession({
      id: 'm2_pill_expire_battle',
      city: innerCity,
      neighbors: getNeighborCities(state.cities, state.roads, innerCity.id),
      day: state.day,
      rngState: state.rngState,
    });
    deployArmyToBattle(
      sess,
      {
        armyId: 'army_pill_test',
        originCityId: capital.id,
        general: buildBattleGeneralSnapshot(state, zhouyu, computeEmpireModifiers(state)),
        troopTypeId: 'archer_1',
        count: zhouyu.troopCount,
        grainRemaining: 30000,
        targetPreference: 'nearest',
      },
      capital.id,
    );
    state.activeBattles[innerCity.id] = sess;
    autoResolveCityBattle(state, innerCity.id);
    expect(zhouyu.pills).toEqual({ power: false, defense: false, vitality: false });

    // ⑥ 重伤黄金快速治愈
    zhouyu.status = 'injured';
    zhouyu.injuryDaysRemaining = 7;
    state.gold = 50;
    const healRes = executeGameCommand(state, {
      type: 'HEAL_INJURED_GENERAL',
      generalId: zhouyu.id,
    });
    expect(healRes.ok).toBe(true);
    expect(zhouyu.injuryDaysRemaining).toBe(0);
    expect(zhouyu.status).toBe('idle');
    expect(state.gold).toBe(50 - 7 * INJURY_HEAL_GOLD_PER_DAY);

    // ⑦ 02 §5.1：招商每日产生铜钱，但太守不获取经验，也不成长。
    const govGen = createGeneralFromTemplate(
      GENERAL_TEMPLATE_MAP.G13,
      1,
      capital.id,
      fief.id,
      'gen_m2_gov',
    );
    state.generals[govGen.id] = govGen;
    const govStats = { ...govGen.stats };
    const copperBefore = state.resources.copper;
    const dailyIncome = 600 + govStats.intellect * 15;
    expect(setCityGovernor(state, capital.id, govGen.id, 'commerce').ok).toBe(true);
    for (let d = 0; d < 10; d++) {
      expect(processDailyGovernorPolicies(state, computeEmpireModifiers(state))).toBe(dailyIncome);
    }
    expect(state.resources.copper).toBe(copperBefore + dailyIncome * 10);
    expect(govGen.level).toBe(1);
    expect(govGen.exp).toBe(0);
    expect(govGen.stats).toEqual(govStats);
  });

  it('3. 首破掉落、概率强化与继承、分解防套利、4孔与10级宝石互斥/合成、朱雀套装共鸣', () => {
    const state = createNewCampaign({ seed: 'M2-FORGE-TEST', mapSize: 'small', destinyId: 'yu' });
    const capital = Object.values(state.cities).find((c) => c.kind === 'capital')!;
    const fief = state.fiefs[capital.fiefId!]!;

    // 开局赠送 1 件 Lv.1 绿装武器 + 2 颗 1 级宝石 + 三丹药各 2
    expect(Object.values(state.equipment).some((e) => e.quality === 'green' && e.slot === 'weapon')).toBe(
      true,
    );
    expect(state.gems.reduce((s, g) => s + g.count, 0)).toBeGreaterThanOrEqual(2);
    expect(state.items.battlePills).toEqual({ power: 2, defense: 2, vitality: 2 });

    // ① 01 §三：只触发首破，不模拟击破掷骰，区分名城奖励和队伍随机掉落。
    const tier1City = Object.values(state.cities).find((c) => c.tier === 1 && c.owner === 'neutral')!;
    const tier7City = Object.values(state.cities).find((c) => c.tier === 7)!;
    const tier9City = Object.values(state.cities).find((c) => c.tier === 9)!;
    const before = { ...state.items };

    const triggerCapture = (city: typeof tier1City) => {
      const previousIds = new Set(Object.keys(state.equipment));
      const sess = createCityBattleSession({
        id: `cap_${city.id}`,
        city,
        neighbors: getNeighborCities(state.cities, state.roads, city.id),
        day: state.day,
        rngState: state.rngState,
      });
      sess.status = 'attacker_win';
      state.activeBattles[city.id] = sess;
      finalizeCompletedBattle(state, city.id);
      expect(city.firstCleared).toBe(true);
      return Object.values(state.equipment).filter((eq) => !previousIds.has(eq.id));
    };

    expect(triggerCapture(tier1City)).toMatchObject([{ quality: 'green', levelReq: 1 }]);
    expect(getForgeLevel(state)).toBe(1);
    expect(triggerCapture(tier7City)).toEqual([]);
    expect(state.items.classBook2).toBe(before.classBook2 + 1);
    expect(state.items.recruitToken).toBe(before.recruitToken + 1);
    expect(getForgeLevel(state)).toBe(3);
    expect(triggerCapture(tier9City)).toMatchObject([{ quality: 'set_purple', levelReq: 40 }]);
    expect(state.items.recruitToken).toBe(before.recruitToken + 3);
    expect(state.items.protectionTickets).toBe(before.protectionTickets + 2);
    expect(state.items.awakenScroll).toBe(before.awakenScroll);
    expect(state.items.socketHigh).toBe(before.socketHigh);

    // ② 04 强化与保护券：少府 + 襄阳，折扣合并后逐次向上取整。
    // 委任高智谋诸葛亮为少府（需解锁至第 11 槽，这里直接占满城测试高折扣场景）
    for (const c of Object.values(state.cities)) c.owner = 'player';
    const zhuge = createGeneralFromTemplate(
      GENERAL_TEMPLATE_MAP.G01,
      40,
      capital.id,
      fief.id,
      'gen_m2_zhuge',
    );
    state.generals[zhuge.id] = zhuge;
    expect(
      executeGameCommand(state, {
        type: 'SET_COURT_OFFICE',
        officeId: 'shaofu',
        generalId: zhuge.id,
      }).ok,
    ).toBe(true);

    const modsDiscount = computeEmpireModifiers(state);
    expect(modsDiscount.emeryCostReducePct).toBeGreaterThan(30);

    const rng = new SeededRNG('M2-FORGE-RNG');
    const purpleWeapon = generateRandomEquipment('purple', 20, rng, undefined, 'weapon');
    state.equipment[purpleWeapon.id] = purpleWeapon;
    state.items.emery = 5000;
    const crystalsBefore = { ...state.items.crystals };
    state.resources.copper = 2000000;

    const emeryStart = state.items.emery;
    const enhance = () => executeGameCommand(state, { type: 'ENHANCE_EQUIP', equipId: purpleWeapon.id });
    // 固定随机流：前十次均成功；随后从 +10 裸冲失败，+9 失败保级，再升回 +10。
    state.rngState = 11;
    for (let n = 0; n < 10; n++) {
      const { emery } = state.items;
      const { copper } = state.resources;
      expect(enhance().ok).toBe(true);
      expect(purpleWeapon.enhanceLevel).toBe(n + 1);
      expect(emery - state.items.emery).toBe(
        Math.ceil((10 + Math.floor(n / 5)) * (100 - modsDiscount.emeryCostReducePct) / 100),
      );
      expect(copper - state.resources.copper).toBe(500 + 100 * n);
    }
    const copperAtTen = state.resources.copper;
    state.rngState = 5;
    expect(enhance().data).toMatchObject({ success: false, downgraded: true, level: 9 });
    expect(enhance().data).toMatchObject({ success: false, downgraded: false, level: 9 });
    expect(copperAtTen - state.resources.copper).toBe(1500 + 1400);
    expect(state.items.protectionTickets).toBe(before.protectionTickets + 2);
    state.rngState = 7;
    expect(enhance().ok).toBe(true);
    const actualSpentEmery = emeryStart - state.items.emery;
    expect(purpleWeapon.enhanceLevel).toBe(10);
    expect(state.items.crystals).toEqual(crystalsBefore);

    // ③ 打孔开启 2/3/4 孔 + 单件装备同名互斥 + 3合1 概率合成至 Lv.10
    state.items.socketLow = 2;
    state.items.socketMid = 2;
    state.items.socketHigh = 2;
    expect(purpleWeapon.openSockets).toBe(1);
    expect(executeGameCommand(state, { type: 'OPEN_EQUIP_SOCKET', equipId: purpleWeapon.id }).ok).toBe(
      true,
    );
    expect(executeGameCommand(state, { type: 'OPEN_EQUIP_SOCKET', equipId: purpleWeapon.id }).ok).toBe(
      true,
    );
    expect(executeGameCommand(state, { type: 'OPEN_EQUIP_SOCKET', equipId: purpleWeapon.id }).ok).toBe(
      true,
    );
    expect(purpleWeapon.openSockets).toBe(4);
    expect(executeGameCommand(state, { type: 'OPEN_EQUIP_SOCKET', equipId: purpleWeapon.id }).ok).toBe(false);
    expect(state.items).toMatchObject({ socketLow: 1, socketMid: 1, socketHigh: 1 });

    // 每批只处理当前等级，失败也消耗三颗。固定随机流确保覆盖失败且最终有一颗 Lv.10。
    const copperBeforeMerge = state.resources.copper;
    const goldBeforeMerge = state.gold;
    const braveryCount = (level: number) => state.gems.find((g) => g.type === 'bravery' && g.level === level)?.count ?? 0;
    state.rngState = 1;
    addGemToInventory(state, 'bravery', 1, 5 * 3 ** 9);
    for (let lv = 1; lv < 10; lv++) {
      const count = braveryCount(lv);
      const attempts = Math.floor(count / 3);
      const mRes = executeGameCommand(state, {
        type: 'MERGE_GEMS',
        gemType: 'bravery',
        level: lv,
        all: true,
      });
      expect(mRes.ok).toBe(true);
      const mergedCount = braveryCount(lv + 1);
      expect(mergedCount).toBeGreaterThan(0);
      expect(braveryCount(lv)).toBe(count % 3);
      expect(braveryCount(lv + 2)).toBe(0);
      expect(mRes.data).toMatchObject({ attempts, mergedCount, failedCount: attempts - mergedCount });
      if (lv <= 2) expect(mergedCount).toBe(attempts);
      if (lv === 3) expect(mergedCount).toBeLessThan(attempts);
    }
    expect(braveryCount(10)).toBe(1);
    expect(state.resources.copper).toBe(copperBeforeMerge);
    expect(state.gold).toBe(goldBeforeMerge);
    expect(getGemValue('bravery', 10)).toBe(getGemValue('bravery', 1) * 2.5);

    // 官邸 Lv.1 即可镶 Lv.4 与 Lv.10，替换免费返还原石；越界孔位仍拒绝。
    expect(fief.plots[0].level).toBe(1);
    addGemToInventory(state, 'attack', 4, 1);
    expect(
      executeGameCommand(state, {
        type: 'SOCKET_GEM',
        equipId: purpleWeapon.id,
        socketIndex: 0,
        gemType: 'attack',
        gemLevel: 4,
      }).ok,
    ).toBe(true);
    expect(
      executeGameCommand(state, {
        type: 'SOCKET_GEM',
        equipId: purpleWeapon.id,
        socketIndex: 4,
        gemType: 'bravery',
        gemLevel: 10,
      }).ok,
    ).toBe(false);
    expect(braveryCount(10)).toBe(1);

    // 第 0 孔镶勇武，第 1 孔再镶勇武必拦截。
    expect(
      executeGameCommand(state, {
        type: 'SOCKET_GEM',
        equipId: purpleWeapon.id,
        socketIndex: 0,
        gemType: 'bravery',
        gemLevel: 10,
      }).ok,
    ).toBe(true);
    addGemToInventory(state, 'bravery', 2, 1);
    const mutexTry = executeGameCommand(state, {
      type: 'SOCKET_GEM',
      equipId: purpleWeapon.id,
      socketIndex: 1,
      gemType: 'bravery',
      gemLevel: 2,
    });
    expect(mutexTry.ok).toBe(false);
    expect(mutexTry.error).toContain('同名互斥');

    // 第 1 孔改镶攻击宝石（不同名）应成功
    expect(
      executeGameCommand(state, {
        type: 'SOCKET_GEM',
        equipId: purpleWeapon.id,
        socketIndex: 1,
        gemType: 'attack',
        gemLevel: 4,
      }).ok,
    ).toBe(true);

    // ④ 旧升阶不能绕过 M5 继承：仅转移强化等级，底材、词条、孔和宝石原地保留。
    state.items.upgradeBlueprint = 1;
    const upgRes = executeGameCommand(state, {
      type: 'UPGRADE_EQUIP_LEVEL',
      equipId: purpleWeapon.id,
    });
    expect(upgRes.ok).toBe(false);
    expect(state.items.upgradeBlueprint).toBe(1);
    expect(purpleWeapon.levelReq).toBe(20);
    const target = generateRandomEquipment('set_purple', 40, rng, 'azure_dragon', 'weapon');
    target.enhanceLevel = 5;
    state.equipment[target.id] = target;
    const originalSource = structuredClone(purpleWeapon);
    const originalTarget = structuredClone(target);
    state.items.darkIron = 2;
    expect(inheritEnhancement(state, purpleWeapon.id, target.id).ok).toBe(false);
    expect(inheritEnhancement(state, target.id, purpleWeapon.id, true).ok).toBe(false);
    expect(state.items.darkIron).toBe(2);
    expect(inheritEnhancement(state, purpleWeapon.id, target.id, true).ok).toBe(true);
    expect(state.items.darkIron).toBe(1);
    expect(purpleWeapon).toEqual({ ...originalSource, enhanceLevel: 0 });
    expect(target).toEqual({ ...originalTarget, enhanceLevel: 10 });
    expect(equipmentBaseStats(target).flatAtk).toBe(originalTarget.baseAtk * 2);
    expect(inheritEnhancement(state, target.id, purpleWeapon.id, true).ok).toBe(true);
    expect(state.items.darkIron).toBe(0);
    expect(target.enhanceLevel).toBe(0);
    expect(purpleWeapon.enhanceLevel).toBe(10);
    expect(purpleWeapon.openSockets).toBe(4);
    expect(purpleWeapon.socketedGems[0]).toEqual({ type: 'bravery', level: 10 });
    expect(purpleWeapon.socketedGems[1]).toEqual({ type: 'attack', level: 4 });

    // ⑤ 未确认不可分解；确认后紫装只产 8 玄铁，不返强化费用，宝石各退一次。
    const emeryBeforeDecomp = state.items.emery;
    const copperBeforeDecomp = state.resources.copper;
    const unconfirmed = executeGameCommand(state, {
      type: 'DECOMPOSE_EQUIP',
      equipId: purpleWeapon.id,
    });
    expect(unconfirmed.ok).toBe(false);
    expect(state.equipment[purpleWeapon.id]).toEqual(originalSource);
    expect(state.items.darkIron).toBe(0);
    expect(braveryCount(10)).toBe(0);
    const decompRes = decomposeEquipment(state, purpleWeapon.id, true);
    expect(decompRes.ok).toBe(true);
    expect(state.equipment[purpleWeapon.id]).toBeUndefined();
    expect(decomposeEquipment(state, purpleWeapon.id, true).ok).toBe(false);
    const emeryRefunded = state.items.emery - emeryBeforeDecomp;
    expect(emeryRefunded).toBe(0);
    expect(emeryRefunded).toBeLessThan(actualSpentEmery); // 绝不能套利！
    expect(state.resources.copper).toBe(copperBeforeDecomp);
    expect(state.items.darkIron).toBe(8);
    expect(state.items.crystals).toEqual(crystalsBefore);
    // 10 级勇武宝石与 4 级攻击宝石无损退回包裹
    expect(braveryCount(10)).toBe(1);
    expect(state.gems.find((g) => g.type === 'attack' && g.level === 4)?.count).toBe(1);

    // ⑥ 朱雀套装 2件/4件/同相性共鸣 + 坐骑统率/带兵量 + 谋略词条写入战斗快照
    // 诸葛亮（vermilion_bird 朱雀相性，谋略型技能）穿齐 4 件朱雀套装
    const slots: EquipSlot[] = ['weapon', 'armor', 'boots', 'mount'];
    const maxBeforeEquip = getGeneralMaxTroops(state, zhuge);
    const snapBeforeEquip = buildBattleGeneralSnapshot(state, zhuge, computeEmpireModifiers(state));

    for (const slot of slots) {
      const piece = generateRandomEquipment('set_purple', 1, rng, 'vermilion_bird', slot);
      if (slot === 'mount') {
        piece.primaryStatBonus.leadership = 5;
        piece.affixes = [{ key: 'maxTroopsFlat', label: '带兵量', value: 250, isPercent: false }];
      }
      if (slot === 'weapon') {
        piece.affixes = [{ key: 'strategyDmgPct', label: '谋略伤害', value: 10, isPercent: true }];
      }
      state.equipment[piece.id] = piece;
      expect(
        executeGameCommand(state, { type: 'EQUIP_ITEM', generalId: zhuge.id, equipId: piece.id })
          .ok,
      ).toBe(true);
    }

    const bonus = getEquipmentBonusSummary(state, zhuge);
    expect(bonus.activeSet2Affinity).toBe('vermilion_bird');
    expect(bonus.activeSet4Affinity).toBe('vermilion_bird');
    expect(bonus.resonanceActive).toBe(true);
    expect(bonus.strategyIgnoreDefPct).toBe(BEAST_SETS.vermilion_bird.fourPieceBonus.strategyIgnoreDefPct);
    expect(bonus.strategyDmgPct).toBeCloseTo(
      10 + (BEAST_SETS.vermilion_bird.resonanceBonus.skillDmgPct ?? 0),
      4,
    );
    expect(bonus.maxTroopsFlat).toBe(250);

    const maxAfterEquip = getGeneralMaxTroops(state, zhuge);
    expect(maxAfterEquip).toBeGreaterThan(maxBeforeEquip + 240);

    const snapAfterEquip = buildBattleGeneralSnapshot(state, zhuge, computeEmpireModifiers(state));
    expect(snapAfterEquip.strategyIgnoreDefPct).toBeCloseTo(0.2, 4);
    // 朱雀共鸣只加技能，武器谋伤不应增加物理普攻。
    expect(snapAfterEquip.atkBonusPct).toBeCloseTo(snapBeforeEquip.atkBonusPct, 4);
    expect(snapAfterEquip.strategyAtkBonusPct! - snapBeforeEquip.strategyAtkBonusPct!).toBeCloseTo(0.10, 4);
    expect(snapAfterEquip.skillAtkBonusPct! - snapBeforeEquip.skillAtkBonusPct!).toBeCloseTo(0.12, 4);
    expect(snapAfterEquip.intellect).toBeGreaterThan(snapBeforeEquip.intellect + 25);
  });

  it('4. 封地迁城保护：同城唯一封地锁 + 散兵未确认必拦截 + 一键编组后无损安全迁城', () => {
    const state = createNewCampaign({ seed: 'M2-RELOC-TEST', mapSize: 'small', destinyId: 'yu' });
    const capital = Object.values(state.cities).find((c) => c.kind === 'capital')!;
    const fief = state.fiefs[capital.fiefId!]!;
    const otherCities = Object.values(state.cities).filter((c) => c.id !== capital.id);
    const cityA = otherCities[0];
    const cityB = otherCities[1];
    cityA.owner = 'player';
    cityB.owner = 'player';

    state.resources.copper = 500000;
    state.resources.food = 500000;
    state.items.relocateCard = 2;

    // 给 cityB 先建一座封地，验证同城限 1 封地锁拦截
    state.techs.fief_expansion = 10;
    expect(executeGameCommand(state, { type: 'CREATE_FIEF', cityId: cityB.id }).ok).toBe(true);
    const dupTry = executeGameCommand(state, {
      type: 'RELOCATE_FIEF',
      fiefId: fief.id,
      targetCityId: cityB.id,
      confirmDiscardReserve: true,
    });
    expect(dupTry.ok).toBe(false);
    expect(dupTry.error).toContain('已有封地');

    // 当前封地存在未编组散兵时，未显式确认必拦截
    fief.reserveTroops = { infantry_1: 120 };
    expect(countFiefReserveTroops(fief)).toBe(120);
    const guardTry = executeGameCommand(state, {
      type: 'RELOCATE_FIEF',
      fiefId: fief.id,
      targetCityId: cityA.id,
      confirmDiscardReserve: false,
    });
    expect(guardTry.ok).toBe(false);
    expect(guardTry.error).toContain('未编组预备兵');

    // 先执行一键编组给本城闲置武将，使散兵清零后无损迁城
    const assignRes = executeGameCommand(state, { type: 'AUTO_ASSIGN_RESERVE', fiefId: fief.id });
    expect(assignRes.ok).toBe(true);
    expect(countFiefReserveTroops(fief)).toBe(0);

    const relocateOk = executeGameCommand(state, {
      type: 'RELOCATE_FIEF',
      fiefId: fief.id,
      targetCityId: cityA.id,
      confirmDiscardReserve: false,
    });
    expect(relocateOk.ok).toBe(true);
    expect(fief.cityId).toBe(cityA.id);
    expect(cityA.fiefId).toBe(fief.id);
    expect(capital.fiefId).toBeNull();
    // 闲置武将随封地安全迁往 cityA 且兵力完整保留
    const movedGenerals = Object.values(state.generals).filter((g) => g.fiefId === fief.id);
    expect(movedGenerals.length).toBeGreaterThan(0);
    expect(movedGenerals.every((g) => g.currentCityId === cityA.id)).toBe(true);
    const totalTroopsPreserved = movedGenerals.reduce((sum, g) => sum + g.troopCount, 0);
    expect(totalTroopsPreserved).toBeGreaterThanOrEqual(120);
  });
});
