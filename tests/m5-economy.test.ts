import { describe, expect, it } from 'vitest';
import { createNewCampaign } from '../src/engine/gameController';
import { COUNTER_MATRIX, NOBILITY_RANKS, TECH_LIST, TROOP_LIST, getBuildingLevelRow, getHeadquartersTechUpgradeCost } from '../src/data';
import {
  computeEmpireModifiers, processDailyGovernorPolicies, setCityGovernor, setCourtOffice,
  calculateMerit, grantQuarterlySalary, recalculateNobility, upgradeHeadquartersTech,
  createFief, createInitialFief, getAscensionConfig, getFiefLimit, getSharedWarehouseCap,
  getUnlockedCourtOfficeCount, relocateFief, openWastelandPlot, exchangeResource,
  buildOrUpgradePlot, getFiefDailyRecruitPoints, getFiefMaxRecruitPoints, recruitTroops,
  researchTech, upgradeHeadquartersCamp,
  depositFoodToCityGrain, dispatchGrainConvoy, estimateConvoyDays, processAutoGrainRoutes,
  processGrainConvoys, setAutoGrainRoute, advanceWorldDays, getDailyRecruitCapacity,
} from '../src/engine/economy';
import type { DestinyId } from '../src/types/config';

function start(destinyId: DestinyId = 'yu') {
  const game = createNewCampaign({ seed: 'M5-ECONOMY', destinyId });
  const [fief] = Object.values(game.fiefs);
  const capital = game.cities[fief.cityId];
  const [general] = Object.values(game.generals);
  return { game, fief, capital, general };
}

describe('M5 天命与封地', () => {
  it('跨周目不再读取旧天赋，所有周目上限 40', () => {
    const { game, capital } = start('yi');
    game.activeMetaTalents = {
      military_haste: 5, ancestor_reclaim: 3, armory_vault: 0, treasury_legacy: 0,
      destiny_unseal: 0, hero_shrine: 0,
    };
    expect(computeEmpireModifiers(game)).toMatchObject({
      buildSpeedPct: 0, techSpeedPct: 0, freeWastelandPlots: 2, foodProdPct: 30,
    });
    const fief = createInitialFief(capital, 'yi', 3);
    expect(fief.plots.filter(p => p.status === 'wasteland')).toHaveLength(4);
    for (const r of [1, 4, 10, 11, 50]) expect(getAscensionConfig(r).maxGeneralLevel).toBe(40);
  });

  it('下邳直接加一座可建封地，益每地免费两格，满科技封顶七座', () => {
    const { game, fief } = start('yi');
    const cities = Object.values(game.cities).filter(c => c.kind !== 'capital');
    for (const c of cities) c.owner = 'player';
    game.resources.food = game.resources.copper = 2000000;
    expect(getFiefLimit(game)).toBe(2);
    expect(getSharedWarehouseCap(game)).toBe(35000); // 还没建仓库时也有基础仓容
    fief.plots[10] = { index: 10, status: 'open', buildingId: 'warehouse', level: 1 };
    expect(getSharedWarehouseCap(game)).toBe(35000);
    expect(createFief(game, cities[0].id).ok).toBe(true);
    expect(createFief(game, cities[1].id).ok).toBe(false);
    game.techs.fief_expansion = 10;
    expect(getFiefLimit(game)).toBe(7);
    expect(createFief(game, cities[0].id).ok).toBe(false);
    for (const city of cities.slice(1, 6)) expect(createFief(game, city.id).ok).toBe(true);
    expect(createFief(game, cities[6].id).ok).toBe(false);
    for (const land of Object.values(game.fiefs)) {
      expect(land.plots).toHaveLength(24);
      expect(land.plots.filter(p => p.status === 'wasteland')).toHaveLength(4);
    }
    game.gold = 70;
    expect(openWastelandPlot(game, fief.id, 23).ok).toBe(true);
    expect(game.gold).toBe(0);
  });

  it('迁城后可在原城再建，原封地、在建项目与武将归属不被覆盖', () => {
    const { game, fief, capital, general } = start();
    const target = Object.values(game.cities).find(c => c.kind === 'inner')!;
    target.owner = 'player';
    game.techs.fief_expansion = 2;
    game.resources.food = game.resources.copper = 50000;
    expect(buildOrUpgradePlot(game, fief.id, 0, 'mansion').ok).toBe(true);
    const before = structuredClone(fief.buildQueue);
    fief.reserveTroops = { infantry_1: 1 };
    expect(relocateFief(game, fief.id, target.id).ok).toBe(false);
    expect(relocateFief(game, fief.id, target.id, true).ok).toBe(true);
    expect(game.items.relocateCard).toBe(0);
    expect(fief.reserveTroops).toEqual({});
    expect(createFief(game, capital.id).ok).toBe(true);
    expect(capital.fiefId).not.toBe(target.fiefId);
    expect(game.fiefs[target.fiefId!]).toBe(fief);
    expect(game.fiefs[target.fiefId!].buildQueue).toEqual(before);
    expect(general.currentCityId).toBe(target.id);
  });

  it('市场受仓容影响，交易回执只计实际入库资源', () => {
    const { game } = start('qing');
    game.resources.iron = getSharedWarehouseCap(game) - 50;
    expect(exchangeResource(game, 'food', 'iron', 100).data?.received).toBe(50);
    expect(game.resources.iron).toBe(getSharedWarehouseCap(game));
  });

  it('徐只翻倍蓝紫权重，不启用招降；青首破黄金 +20%，市场 1:1', () => {
    const { game } = start('xu');
    expect(computeEmpireModifiers(game)).toMatchObject({ tavernHighQualityMult: 2, captureRecruitBonus: 0 });
    expect(game.items.recruitToken).toBe(5);
    const qing = start('qing');
    expect(computeEmpireModifiers(qing.game).goldRewardPct).toBe(20);
    expect(qing.fief.plots.find(p => p.buildingId === 'market')?.level).toBe(3);
    expect(exchangeResource(qing.game, 'food', 'iron', 100).data).toEqual({ received: 100, feePct: 0 });
  });

  it('豫多四席，科技提速；雍、宁、幽、凉、扬各自加成', () => {
    const { game } = start();
    expect(getUnlockedCourtOfficeCount(game)).toBe(5);
    expect(computeEmpireModifiers(game)).toMatchObject({ techSpeedPct: 25, courtEffectPct: 20 });
    const you = start('you');
    expect(you.fief.recruitPoints).toBe(1600);
    expect(computeEmpireModifiers(you.game)).toMatchObject({ allAgilityFlat: 8, firstBattleCritPct: 10, windCampCostReducePct: 20 });
    expect(computeEmpireModifiers(start('yong').game)).toMatchObject({ infantryDefPct: 18, recruitPointProdPct: 20 });
    const ning = start('ning');
    expect(ning.game.items.marrowPill).toBe(13);
    expect(computeEmpireModifiers(ning.game)).toMatchObject({ activeSkillProcBonus: 6, woundedRateBonus: 15 });
    expect(computeEmpireModifiers(start('liang').game)).toMatchObject({ cavalryAtkPct: 15, cavalryMarchSpeedPct: 20 });
    const yang = start('yang');
    expect(yang.game.resources.copper).toBe(38000);
    expect(computeEmpireModifiers(yang.game)).toMatchObject({ archerAtkPct: 12, copperProdPct: 25 });
  });
});

describe('M5 生产、兵种、科技与名城', () => {
  it('03 兵种逐阶攻防血、移动、射程、行军、四资源及战场耗粮', () => {
    expect(TROOP_LIST.map(t => [t.atk, t.def, t.hp, t.gridMove, t.gridRange, t.marchSpeed,
      t.cost.food, t.cost.wood, t.cost.iron, t.cost.copper, t.battleGrainPerTroop])).toEqual([
      [12, 20, 68, 2, 1, 1, 8, 4, 2, 10, 0.15],
      [24, 40, 135, 2, 1, 1, 16, 9, 7, 22, 0.22],
      [48, 80, 270, 2, 1, 1.05, 32, 18, 18, 46, 0.32],
      [96, 162, 540, 2, 1, 1.10, 64, 36, 44, 95, 0.45],
      [17, 14, 54, 4, 1, 1.50, 12, 4, 4, 14, 0.22],
      [34, 28, 108, 4, 1, 1.55, 24, 9, 11, 30, 0.32],
      [68, 56, 216, 4, 1, 1.60, 46, 18, 26, 62, 0.46],
      [136, 114, 435, 4, 1, 1.65, 90, 36, 62, 128, 0.65],
      [21, 9, 42, 2, 3, 1.15, 10, 8, 2, 12, 0.16],
      [42, 18, 84, 2, 3, 1.15, 20, 17, 7, 26, 0.24],
      [84, 36, 168, 2, 3, 1.20, 38, 34, 17, 54, 0.35],
      [168, 74, 340, 2, 3, 1.25, 76, 68, 42, 112, 0.50],
    ]);
    expect(COUNTER_MATRIX).toEqual({
      infantry: { infantry: 1, cavalry: 1.25, archer: 0.85 },
      cavalry: { infantry: 0.85, cavalry: 1, archer: 1.25 },
      archer: { infantry: 1.25, cavalry: 0.85, archer: 1 },
    });
  });

  it('多兵营共池，校场提速训练但不增产征兵点，日推进结训并停止在十日上限', () => {
    const { game, fief } = start();
    expect([1, 5, 10, 15, 20].map(l => getBuildingLevelRow('barracks', l).effectValue)).toEqual([120, 350, 850, 1800, 3600]);
    fief.plots[10] = { index: 10, status: 'open', buildingId: 'barracks', level: 5 };
    fief.plots[8].level = 20;
    expect(getFiefDailyRecruitPoints(game, fief)).toBe(470);
    expect(getDailyRecruitCapacity(fief, 'infantry', computeEmpireModifiers(game))).toBe(541);
    fief.reserveTroops = {};
    expect(recruitTroops(game, fief.id, 'infantry_1', 500).ok).toBe(true);
    advanceWorldDays(game, 11, {}, true);
    expect(fief.recruitQueue).toHaveLength(0);
    expect(fief.reserveTroops.infantry_1).toBe(500);
    expect(fief.recruitPoints).toBe(4700);
  });

  it('资源田在 4、8 级间指数插值，建造司与司空共同缩短工期', () => {
    const { game, general, fief } = start();
    const row = getBuildingLevelRow('farm', 6);
    expect(row).toMatchObject({ costWood: 1878, costIron: 805, costCopper: 1453, dailyOutput: 828 });
    expect(row.buildDays).toBeCloseTo(Math.sqrt(2.2), 2);
    expect(getBuildingLevelRow('house', 6).dailyOutput).toBe(1189);
    fief.plots[0].level = 6;
    fief.plots[3].level = 5;
    general.stats.toughness = 100;
    expect(setCourtOffice(game, 'sikong', general.id).ok).toBe(true);
    expect(buildOrUpgradePlot(game, fief.id, 3, 'farm').ok).toBe(true);
    expect(fief.buildQueue[0].totalDays).toBeCloseTo(row.buildDays / (1 + 0.1 + 0.36));
  });

  it('邺城只减高阶兵资源与四营费用；100 名三阶步兵恰扣 220 点', () => {
    const { game, fief } = start('you');
    const ye = Object.values(game.cities).find(c => c.famousAffixId === 'yecheng')!;
    ye.owner = 'player';
    game.headquarters.unlocked = true;
    expect(upgradeHeadquartersCamp(game, 'wind').data?.cost).toEqual({ food: 1625, copper: 1625, wood: 0, iron: 0 });
    fief.plots[7].level = 8;
    fief.recruitPoints = 220;
    expect(recruitTroops(game, fief.id, 'infantry_3', 100).ok).toBe(false);
    game.techs.infantry_tech = 10;
    const before = { ...game.resources };
    expect(recruitTroops(game, fief.id, 'infantry_3', 100).ok).toBe(true);
    expect(fief.recruitPoints).toBe(0);
    expect(game.resources).toEqual({
      food: before.food - 2720, wood: before.wood - 1530, iron: before.iron - 1530, copper: before.copper - 3910,
    });
  });

  it('九名城效果与军府满级效果各计一次，征兵点池容为十日产量', () => {
    const { game, fief } = start('qing');
    for (const city of Object.values(game.cities)) city.owner = 'player';
    expect(computeEmpireModifiers(game)).toMatchObject({
      famousCitiesCount: 9, cavInfAtkPct: 12, foodProdPct: 30, battleGrainReducePct: 20,
      copperProdPct: 30, archerCritPct: 8, techSpeedPct: 25, courtEffectPct: 20, ironProdPct: 30,
      cavalryMarchSpeedPct: 20, marchSpeedPct: 15, woundedRateBonus: 15, emeryCostReducePct: 15,
      recruitPointProdPct: 25, fiefCapBonus: 1, warehouseCapPct: 40, highTierCostReducePct: 15,
      campsCostReducePct: 15,
    });
    game.headquarters.unlocked = true;
    game.headquarters.camps = { earth: 20, wind: 20, fire: 20, water: 20 };
    game.headquarters.techniques = {
      strong_atk: 10, strategy_dmg: 10, armor_pierce: 10, iron_wall: 10, resist_strategy: 10,
      hold_fast: 10, store_grain: 10, logistics: 10, elite_troops: 10,
    };
    expect(computeEmpireModifiers(game)).toMatchObject({
      campDefPct: 40, campInfantryHpPct: 50, campAtkPct: 40, campCritPierceFlatPct: 10,
      campMarchSpeedPct: 30, campAgilityFlat: 30, campWoundedRatePct: 20, battleGrainReducePct: 50,
      recruitPointProdPct: 65, hqPhysAtkPct: 20, hqStrategyDmgPct: 20, hqIgnoreDefPct: 15,
      hqPhysReducePct: 15, hqStrategyReducePct: 15, hqDodgeCounterPct: 8,
      maxCarriedGrainTurns: 35, convoySpeedPct: 50, hqMaxTroopsPct: 15,
    });
    expect(getFiefDailyRecruitPoints(game, fief)).toBe(198);
    expect(getFiefMaxRecruitPoints(game, fief)).toBe(1980);
  });

  it('十二兵种双门槛、征兵点及十一项书院科技满级值，豫与书院加速同算', () => {
    const { game, fief } = start();
    expect(TROOP_LIST).toHaveLength(12);
    for (const t of TROOP_LIST) {
      expect([t.requiredBarracksLevel, t.requiredTechLevel, t.recruitPointCost]).toEqual(
        [[1, 0, 1], [4, 5, 1.5], [8, 10, 2.2], [12, 15, 3.2]][t.tier - 1],
      );
      expect(t.requiredTechId).toBe(`${t.category}_tech`);
    }
    expect(TECH_LIST.map(t => t.levels[t.maxLevel - 1].totalBonus)).toEqual([5, 40, 60, 60, 60, 40, 30, 60, 60, 60, 60]);
    fief.plots[9].level = 10;
    expect(researchTech(game, 'cavalry_tech').ok).toBe(true);
    expect(game.activeTechQueue?.totalDays).toBeCloseTo(0.5 / 1.55);
  });
});

describe('M5 多城后勤', () => {
  it('只能沿己方道路运粮，全程一至四日；预估、抵达与定期路线一致', () => {
    const { game, capital } = start();
    const [mid, front] = Object.values(game.cities).filter(c => c.kind === 'inner');
    game.roads = [
      { id: 'a', from: capital.id, to: mid.id, baseDistance: 3 },
      { id: 'b', from: mid.id, to: front.id, baseDistance: 5 },
    ];
    for (const c of [capital, mid, front]) c.domestic.traffic = 0;
    front.owner = 'player';
    front.grainStock = 0;
    capital.grainStock = 0;
    expect(depositFoodToCityGrain(game, capital.id, 2000).ok).toBe(true);
    expect(dispatchGrainConvoy(game, capital.id, front.id, 1000).ok).toBe(false);
    expect(capital.grainStock).toBe(2000);
    mid.owner = 'player';
    expect(estimateConvoyDays(game, capital.id, front.id)).toBe(4);
    expect(dispatchGrainConvoy(game, capital.id, front.id, 1000).ok).toBe(true);
    expect(processGrainConvoys(game, 3.99)).toBe(0);
    expect(processGrainConvoys(game, 0.01)).toBe(1);
    expect(front.grainStock).toBe(1000);
    expect(estimateConvoyDays(game, capital.id, mid.id)).toBe(3);
    game.headquarters.unlocked = true;
    game.headquarters.techniques.logistics = 10;
    expect(estimateConvoyDays(game, capital.id, mid.id)).toBe(2);
    expect(estimateConvoyDays(game, capital.id, front.id)).toBeLessThan(4);
    capital.domestic.traffic = mid.domestic.traffic = 1000;
    expect(estimateConvoyDays(game, capital.id, mid.id)).toBe(1.43);
    game.roads[0].baseDistance = 2;
    expect(estimateConvoyDays(game, capital.id, mid.id)).toBe(1);
    expect(setAutoGrainRoute(game, capital.id, mid.id, 5, 50).ok).toBe(true);
    expect(processAutoGrainRoutes(game)).toBe(0);
    game.day += 5;
    expect(processAutoGrainRoutes(game)).toBe(1);
    expect(processAutoGrainRoutes(game)).toBe(0);
    expect(capital.grainStock).toBe(500);
    expect(processGrainConvoys(game, 1)).toBe(1);
  });

  it('无效数量不得破坏国库、军粮及自动路线', () => {
    const { game, capital } = start('qing');
    const next = Object.values(game.cities).find(c => c.kind === 'inner')!;
    next.owner = 'player';
    const before = { ...game.resources };
    expect(depositFoodToCityGrain(game, capital.id, NaN).ok).toBe(false);
    expect(dispatchGrainConvoy(game, capital.id, next.id, NaN).ok).toBe(false);
    expect(setAutoGrainRoute(game, capital.id, next.id, NaN, 50).ok).toBe(false);
    expect(exchangeResource(game, 'food', 'wood', NaN).ok).toBe(false);
    expect(game.resources).toEqual(before);
    expect(game.autoGrainRoutes).toHaveLength(0);
  });
});

describe('M5 内政与任职', () => {
  it('豫解锁额外四席，未解锁职位报真实所需城数，达标即可委任', () => {
    const { game, general } = start();
    expect(setCourtOffice(game, 'censor', general.id).error).toContain('需占领 3 座');
    for (const city of Object.values(game.cities).filter(c => c.kind === 'inner').slice(0, 2)) city.owner = 'player';
    expect(setCourtOffice(game, 'censor', general.id).ok).toBe(true);
  });

  it('季界与仓满同刻仍结算一次，太守无经验、无稀缺收入', () => {
    const { game, general, capital } = start('you');
    game.day = 30;
    game.dayFloat = 29;
    game.clockSpeed = 1;
    game.autoPause.onWarehouseFull = true;
    game.resources.wood = getSharedWarehouseCap(game);
    game.resources.copper = 500;
    expect(setCityGovernor(game, capital.id, general.id, 'road').ok).toBe(true);
    const before = structuredClone({ gold: game.gold, items: game.items, gems: game.gems, freeExp: game.freeExp });
    expect(advanceWorldDays(game, 1, {})).toMatchObject({ autoPaused: true, quarterAdvanced: true });
    expect(game.day).toBe(31);
    expect(game.resources.copper).toBeGreaterThanOrEqual(5150);
    expect(game.logs.filter(l => l.message.includes('季饷'))).toHaveLength(1);
    expect(game).toMatchObject(before);
    expect(general).toMatchObject({ level: 1, exp: 0 });
  });

  it('8 阶季饷仅发旧表粮木铁铜，不产生其他收益', () => {
    const { game } = start();
    const original = structuredClone({ gold: game.gold, gems: game.gems, items: game.items });
    const copper = [5000, 12000, 25000, 50000, 90000, 150000, 250000, 400000];
    const food = [3000, 5000, 10000, 20000, 35000, 60000, 100000, 160000];
    for (let i = 0; i < 8; i++) {
      game.nobilityRank = i + 1;
      game.resources = { food: 0, wood: 0, iron: 0, copper: 0 };
      grantQuarterlySalary(game, 500000);
      const other = i === 0 ? 0 : food[i];
      expect(game.resources).toEqual({ food: food[i], wood: other, iron: other, copper: copper[i] });
      expect(game).toMatchObject(original);
      expect(NOBILITY_RANKS[i].quarterlyReward).toEqual({ ...game.resources, gold: 0 });
    }
  });

  it('累计军功达门槛可并行研习，只扣铜；功勋不重复累计旧支出', () => {
    const { game } = start();
    const { merit, copper } = getHeadquartersTechUpgradeCost('store_grain', 1);
    game.militaryScore = merit;
    game.resources.copper = copper * 2;
    expect(upgradeHeadquartersTech(game, 'store_grain').ok).toBe(false);
    game.headquarters.unlocked = true;
    game.militaryScore--;
    expect(upgradeHeadquartersTech(game, 'store_grain').ok).toBe(false);
    expect(game.resources.copper).toBe(copper * 2);
    game.militaryScore++;
    expect(upgradeHeadquartersTech(game, 'store_grain').ok).toBe(true);
    expect(game.militaryScore).toBe(merit);
    expect(game.headquarters.spentMilitaryScore ?? 0).toBe(0);
    expect(upgradeHeadquartersTech(game, 'logistics').ok).toBe(true);
    expect(game.resources.copper).toBe(0);
    expect(game.militaryScore).toBe(merit);
    expect(computeEmpireModifiers(game)).toMatchObject({ maxCarriedGrainTurns: 26, convoySpeedPct: 5 });
    game.headquarters.spentMilitaryScore = 900000;
    expect(calculateMerit(game)).toBe(Math.floor(game.developmentScore * 0.4 + merit + 1500));
    expect(recalculateNobility(game).newRank).toBe(1);
    game.militaryScore = 650000;
    expect(recalculateNobility(game).rankName).toBe('王爵');
    expect(computeEmpireModifiers(game)).toMatchObject({ allAtkPct: 20, allDefPct: 20, maxTroopsBonusPct: 20 });
  });

  it('御史大夫不增加内政经验；五种方针仍推进内政', () => {
    const { game, capital, general } = start();
    for (const city of Object.values(game.cities)) city.owner = 'player';
    general.stats.intellect = 100;
    expect(setCourtOffice(game, 'censor', general.id).ok).toBe(true);
    const mods = computeEmpireModifiers(game);
    expect(mods.expGainPct).toBe(42); // 豫与许昌各增幅 20%
    const before = { level: general.level, exp: general.exp };
    const { stability, traffic, defense } = capital.domestic;
    const copper = game.resources.copper;
    for (const policy of ['patrol', 'road', 'irrigation', 'commerce', 'fortify'] as const) {
      expect(setCityGovernor(game, capital.id, general.id, policy).ok).toBe(true);
      processDailyGovernorPolicies(game, mods);
    }
    expect(general).toMatchObject(before);
    expect(capital.domestic.stability).toBe(Math.min(1000, stability + 16));
    expect(capital.domestic.traffic).toBe(Math.min(1000, traffic + 16));
    expect(capital.domestic.defense).toBeGreaterThanOrEqual(defense);
    expect(capital.production.tempFertilityBonusPct).toBe(0.5);
    expect(game.resources.copper).toBe(copper + 2100 - 300 - 350 - 350 - 400);
  });

  it('只可委派闲置太守，拒绝时不误免原职；朝堂调任不改变出征状态', () => {
    const { game, capital, general } = start();
    const city = Object.values(game.cities).find(c => c.id !== capital.id)!;
    city.owner = 'player';
    expect(setCityGovernor(game, capital.id, general.id, 'road').ok).toBe(true);
    expect(setCourtOffice(game, 'chancellor', general.id).ok).toBe(true);
    for (const status of ['marching', 'injured', 'battling', 'in_realm'] as const) {
      general.status = status;
      expect(setCityGovernor(game, city.id, general.id, 'commerce').ok).toBe(false);
      expect(capital.governorGeneralId).toBe(general.id);
    }
    general.status = 'marching';
    expect(setCourtOffice(game, 'taichang', general.id).ok).toBe(true);
    expect(game.court).toEqual({ taichang: general.id });
    expect(general.status).toBe('marching');
    general.status = 'idle';
    expect(setCityGovernor(game, city.id, general.id, 'commerce').ok).toBe(true);
    expect(capital).toMatchObject({ governorGeneralId: null, governorPolicy: null });
  });
});
