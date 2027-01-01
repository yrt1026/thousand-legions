import type {
  BuildingId,
  DestinyId,
  ResourceBundle,
  ResourceType,
  TechId,
  TroopCategory,
  TroopTypeId,
} from '../../types/config';
import type { ActionResult } from '../../types/events';
import type { CityState, FiefPlot, FiefState, GameState, MetaProfile } from '../../types/state';
import {
  BUILDINGS,
  DESTINIES,
  FIEF_UNLOCK_ROWS,
  RECRUIT_POINT_STORAGE_DAYS,
  STARTER_RECRUIT_POINTS,
  TECHS,
  TROOPS,
  WASTELAND_GOLD_COSTS,
  getBuildingLevelRow,
} from '../../data';
import {
  addResourcesClamped,
  computeEmpireModifiers,
  getHighestBuildingLevel,
  getSharedWarehouseCap,
  hasResources,
  pushWorldLog,
  spendResources,
  type EmpireModifiers,
} from './domesticAndCourt';
import { getGeneralMaxTroops } from './generalEngine';

export const FIEF_PLOT_COUNT = 24;
export const MAX_BUILD_QUEUE_SIZE = 2;
export { BASE_WAREHOUSE_CAP, getSharedWarehouseCap } from './domesticAndCourt';

export function createInitialFief(
  city: CityState,
  destinyId: DestinyId,
  _metaTalentAncestorLevel: number,
  isStarter = city.kind === 'capital',
): FiefState {
  const destiny = DESTINIES[destinyId];
  const freeWasteland = destiny.modifiers.freeWastelandPlots ?? 0;

  const plots: FiefPlot[] = [];
  for (let i = 0; i < FIEF_PLOT_COUNT; i++) {
    if (i === 0) {
      plots.push({ index: 0, status: 'fixed', buildingId: 'mansion', level: 1 });
    } else if (i === 1) {
      plots.push({ index: 1, status: 'fixed', buildingId: 'builder', level: 1 });
    } else if (i >= 18) {
      const order = i - 17; // 1..6
      if (order <= freeWasteland) {
        plots.push({ index: i, status: 'open', buildingId: null, level: 0 });
      } else {
        plots.push({ index: i, status: 'wasteland', buildingId: null, level: 0, wastelandOrder: order });
      }
    } else {
      plots.push({ index: i, status: 'open', buildingId: null, level: 0 });
    }
  }

  // 若天命赠送初始市场等级（如「青」初始市场 Lv.3），自动置于 2 号空地
  const marketInitLv = destiny?.starterGrant.marketInitialLevel ?? 0;
  if (marketInitLv > 0) {
    plots[2].buildingId = 'market';
    plots[2].level = Math.min(20, marketInitLv);
  }

  const fiefId = `fief_${city.id}`;
  city.fiefId = fiefId;

  const initialRecruitPoints = isStarter
    ? STARTER_RECRUIT_POINTS + (destiny?.starterGrant.initialRecruitPoints ?? 0)
    : 0;

  return {
    id: fiefId,
    cityId: city.id,
    name: `${city.name}封地`,
    plots,
    buildQueue: [],
    autoBuildTemplate: [],
    recruitQueue: [],
    recruitPoints: initialRecruitPoints,
    reserveTroops: {},
    woundedTroops: {},
  };
}

export function getFiefLimit(state: GameState, meta?: MetaProfile): number {
  const expansionLv = state.techs.fief_expansion ?? 0;
  const mods = computeEmpireModifiers(state, meta);
  return Math.min(7, 1 + Math.floor(expansionLv / 2) + mods.fiefCapBonus);
}

function getFiefMansionPlot(fief: FiefState): FiefPlot | undefined {
  return fief.plots.find((p) => p.buildingId === 'mansion');
}

export function getFiefBuildingLevel(fief: FiefState, buildingId: BuildingId): number {
  let maxLv = 0;
  for (const plot of fief.plots) {
    if (plot.buildingId === buildingId && plot.level > maxLv) {
      maxLv = plot.level;
    }
  }
  return maxLv;
}

export function getMansionProductionBonusPct(mansionLevel: number): number {
  const row = getBuildingLevelRow('mansion', Math.max(1, mansionLevel));
  if (!row) return 0;
  return row.secondaryValue ?? 0;
}

export function getBuildTimeDays(
  fief: FiefState,
  baseDays: number,
  mods: EmpireModifiers,
): number {
  const builderLv = getFiefBuildingLevel(fief, 'builder');
  const builderBonus = 0.1 * builderLv;
  const empireSpeedBonus = mods.buildSpeedPct / 100;
  return Math.max(0.2, baseDays / (1 + builderBonus + empireSpeedBonus));
}

/** 封地每日产出的征兵点（新兵）：兵营 effectValue 汇总 × (1 + recruitPointProdPct%) */
export function getFiefDailyRecruitPoints(
  state: GameState,
  fief: FiefState,
  mods?: EmpireModifiers,
): number {
  let baseDaily = 0;
  for (const plot of fief.plots) {
    if (plot.buildingId === 'barracks' && plot.level > 0) {
      const row = getBuildingLevelRow('barracks', plot.level);
      baseDaily += row?.effectValue ?? 0;
    }
  }
  if (baseDaily <= 0) return 0;
  const effectiveMods = mods ?? computeEmpireModifiers(state);
  return Math.max(0, Math.round(baseDaily * (1 + effectiveMods.recruitPointProdPct / 100)));
}

/** 封地征兵点存储上限 = 日产征兵点 × RECRUIT_POINT_STORAGE_DAYS（10 日上限） */
export function getFiefMaxRecruitPoints(
  state: GameState,
  fief: FiefState,
  mods?: EmpireModifiers,
): number {
  return getFiefDailyRecruitPoints(state, fief, mods) * RECRUIT_POINT_STORAGE_DAYS;
}

/** 封地每日募兵训练速度（兵营基础速率 × 校场训练速% × 全局募兵提速%） */
export function getDailyRecruitCapacity(
  fief: FiefState,
  category: TroopCategory,
  mods: EmpireModifiers,
): number {
  let baseCap = 0;
  for (const plot of fief.plots) {
    if (plot.buildingId === 'barracks' && plot.level > 0) {
      const row = getBuildingLevelRow('barracks', plot.level);
      baseCap += row?.effectValue ?? 0;
    }
  }
  if (baseCap <= 0) return 0;

  let rallyTrainSpeedPct = 0;
  const rallyLv = getFiefBuildingLevel(fief, 'rally_ground');
  if (rallyLv > 0) {
    rallyTrainSpeedPct = getBuildingLevelRow('rally_ground', rallyLv)?.effectValue ?? 0;
  }

  let speedPct = mods.recruitSpeedPct + rallyTrainSpeedPct;
  if (category === 'infantry' || category === 'cavalry') {
    speedPct += mods.infCavRecruitSpeedPct;
  }
  return Math.max(1, Math.round(baseCap * (1 + speedPct / 100)));
}

export function calculateFiefDailyProduction(
  state: GameState,
  fief: FiefState,
  mods: EmpireModifiers,
): ResourceBundle {
  const city = state.cities[fief.cityId];
  const forestMult = (city?.production.forestPct ?? 100) / 100;
  const fertilityMult =
    ((city?.production.fertilityPct ?? 100) + (city?.production.tempFertilityBonusPct ?? 0)) / 100;
  const oreMult = (city?.production.orePct ?? 100) / 100;
  const stabilityMult = 1 + 0.5 * Math.min(1, Math.max(0, (city?.domestic.stability ?? 0) / 1000));

  const mansionLv = getFiefMansionPlot(fief)?.level ?? 1;
  const mansionMult = 1 + getMansionProductionBonusPct(mansionLv) / 100;

  let food = 0;
  let wood = 0;
  let iron = 0;
  let copper = 0;

  for (const plot of fief.plots) {
    if (!plot.buildingId || plot.level <= 0) continue;
    const row = getBuildingLevelRow(plot.buildingId, plot.level);
    const baseOut = row?.dailyOutput ?? 0;
    if (baseOut <= 0) continue;

    switch (plot.buildingId) {
      case 'farm':
        food += baseOut * fertilityMult;
        break;
      case 'lumber':
        wood += baseOut * forestMult;
        break;
      case 'mine':
        iron += baseOut * oreMult;
        break;
      case 'house':
        copper += baseOut * stabilityMult;
        break;
      default:
        break;
    }
  }

  return {
    food: Math.round(food * mansionMult * (1 + mods.foodProdPct / 100)),
    wood: Math.round(wood * mansionMult * (1 + mods.woodProdPct / 100)),
    iron: Math.round(iron * mansionMult * (1 + mods.ironProdPct / 100)),
    copper: Math.round(copper * mansionMult * (1 + mods.copperProdPct / 100)),
  };
}

export function createFief(state: GameState, cityId: string, meta?: MetaProfile): ActionResult<FiefState> {
  const city = state.cities[cityId];
  if (!city) return { ok: false, error: '城池不存在' };
  if (city.owner !== 'player') return { ok: false, error: '只能在我方占领的城池建立封地' };
  if (city.fiefId && state.fiefs[city.fiefId]) {
    return { ok: false, error: '该城池已拥有封地' };
  }

  const currentCount = Object.keys(state.fiefs).length;
  const limit = getFiefLimit(state, meta);
  if (currentCount >= limit) {
    return { ok: false, error: `封地数量已达上限（${currentCount}/${limit}），请升级「列土封疆」科技或占领名城` };
  }

  const nextIndex = currentCount + 1;
  const row =
    FIEF_UNLOCK_ROWS.find((r) => r.fiefIndex === nextIndex) ??
    FIEF_UNLOCK_ROWS[FIEF_UNLOCK_ROWS.length - 1];
  // 名城增加的是可直接使用的名额；科技已在 getFiefLimit 中计入，不重复设门槛。
  const cost: Partial<ResourceBundle> = {
    copper: row.createCopper,
    food: row.createFood,
  };
  if (!hasResources(state, cost)) {
    return { ok: false, error: `资源不足（需铜钱 ${row.createCopper.toLocaleString()}、粮食 ${row.createFood.toLocaleString()}）` };
  }

  spendResources(state, cost);
  const fief = createInitialFief(city, state.destinyId, 0, false);
  // 迁城保留旧封地 ID。在原址重建时不能覆盖迁出的封地及其武将引用。
  const baseId = fief.id;
  let suffix = 1;
  while (state.fiefs[fief.id]) fief.id = `${baseId}_${suffix++}`;
  city.fiefId = fief.id;
  state.fiefs[fief.id] = fief;
  state.developmentScore += 150;
  pushWorldLog(state, 'build', `在「${city.name}」建立了第 ${nextIndex} 座封地！`);
  return { ok: true, data: fief };
}

export function buildOrUpgradePlot(
  state: GameState,
  fiefId: string,
  plotIndex: number,
  buildingId: BuildingId,
): ActionResult {
  const fief = state.fiefs[fiefId];
  if (!fief) return { ok: false, error: '封地不存在' };
  const plot = fief.plots[plotIndex];
  if (!plot) return { ok: false, error: '地块不存在' };
  if (plot.status === 'wasteland') return { ok: false, error: '荒地需先耗费黄金开垦' };

  const cfg = BUILDINGS[buildingId];
  if (!cfg) return { ok: false, error: '建筑类型无效' };

  if (cfg.fixedPlotIndex !== undefined && cfg.fixedPlotIndex !== plotIndex) {
    return { ok: false, error: `【${cfg.name}】仅能升级固定地块 ${cfg.fixedPlotIndex}` };
  }
  if (plot.status === 'fixed' && plot.buildingId !== buildingId) {
    return { ok: false, error: '固定地块不可替换为其他建筑' };
  }
  if (plot.buildingId !== null && plot.buildingId !== buildingId) {
    return { ok: false, error: '该地块已建有其他建筑' };
  }

  if (fief.buildQueue.length >= MAX_BUILD_QUEUE_SIZE) {
    return { ok: false, error: `建造队列已满（最多 ${MAX_BUILD_QUEUE_SIZE} 个并发工程）` };
  }
  if (fief.buildQueue.some((q) => q.plotIndex === plotIndex)) {
    return { ok: false, error: '该地块正在施工中' };
  }

  const targetLevel = plot.level + 1;
  if (targetLevel > cfg.maxLevel) {
    return { ok: false, error: `【${cfg.name}】已达满级 Lv.${cfg.maxLevel}` };
  }

  const mansionLv = getFiefMansionPlot(fief)?.level ?? 1;
  if (buildingId !== 'mansion' && targetLevel > mansionLv) {
    return { ok: false, error: `建筑等级不能超过官邸等级（当前官邸 Lv.${mansionLv}）` };
  }

  const row = getBuildingLevelRow(buildingId, targetLevel);
  if (!row) return { ok: false, error: '找不到对应等级建筑配置' };

  const cost: Partial<ResourceBundle> = {
    wood: row.costWood,
    iron: row.costIron,
    copper: row.costCopper,
  };
  if (!hasResources(state, cost)) {
    return { ok: false, error: `资源不足（需木 ${row.costWood} / 铁 ${row.costIron} / 铜 ${row.costCopper}）` };
  }

  spendResources(state, cost);
  const mods = computeEmpireModifiers(state);
  const totalDays = getBuildTimeDays(fief, row.buildDays, mods);

  fief.buildQueue.push({
    id: `bld_${fiefId}_${plotIndex}_${targetLevel}_${state.day}`,
    plotIndex,
    buildingId,
    targetLevel,
    remainingDays: totalDays,
    totalDays,
  });
  return { ok: true };
}

export function openWastelandPlot(
  state: GameState,
  fiefId: string,
  plotIndex: number,
): ActionResult {
  const fief = state.fiefs[fiefId];
  if (!fief) return { ok: false, error: '封地不存在' };
  const plot = fief.plots[plotIndex];
  if (!plot) return { ok: false, error: '地块不存在' };
  if (plot.status !== 'wasteland') return { ok: false, error: '该地块并非未开垦荒地' };

  const alreadyOpenWastelands = fief.plots
    .slice(18)
    .filter((p) => p.status !== 'wasteland').length;
  const costGold =
    WASTELAND_GOLD_COSTS[alreadyOpenWastelands] ??
    WASTELAND_GOLD_COSTS[(plot.wastelandOrder ?? 1) - 1] ??
    WASTELAND_GOLD_COSTS[WASTELAND_GOLD_COSTS.length - 1];

  if (state.gold < costGold) {
    return { ok: false, error: `黄金不足（开垦此荒地需 ${costGold} 黄金）` };
  }

  state.gold -= costGold;
  plot.status = 'open';
  plot.buildingId = null;
  plot.level = 0;
  pushWorldLog(state, 'build', `在「${fief.name}」消耗 ${costGold} 黄金开垦了一块荒地。`);
  return { ok: true };
}

export function setAutoBuildTemplate(
  state: GameState,
  fiefId: string,
  template: BuildingId[],
): ActionResult {
  const fief = state.fiefs[fiefId];
  if (!fief) return { ok: false, error: '封地不存在' };
  fief.autoBuildTemplate = template.filter((id) => Boolean(BUILDINGS[id]));
  return { ok: true };
}

export function processAutoBuildTemplates(state: GameState, fief: FiefState): void {
  if (fief.autoBuildTemplate.length === 0) return;

  while (fief.buildQueue.length < MAX_BUILD_QUEUE_SIZE) {
    const mansionLv = getFiefMansionPlot(fief)?.level ?? 1;
    let chosenPlot: FiefPlot | null = null;
    let chosenBuilding: BuildingId | null = null;
    let lowestLevel = Infinity;

    for (const buildingId of fief.autoBuildTemplate) {
      const cfg = BUILDINGS[buildingId];
      if (!cfg) continue;

      for (const plot of fief.plots) {
        if (plot.status === 'wasteland') continue;
        if (fief.buildQueue.some((q) => q.plotIndex === plot.index)) continue;
        if (cfg.fixedPlotIndex !== undefined && plot.index !== cfg.fixedPlotIndex) continue;
        if (plot.buildingId !== null && plot.buildingId !== buildingId) continue;
        if (plot.status === 'fixed' && plot.buildingId !== buildingId) continue;

        const targetLv = plot.level + 1;
        if (targetLv > cfg.maxLevel) continue;
        if (buildingId !== 'mansion' && targetLv > mansionLv) continue;

        const row = getBuildingLevelRow(buildingId, targetLv);
        if (!row) continue;
        if (
          !hasResources(state, {
            wood: row.costWood,
            iron: row.costIron,
            copper: row.costCopper,
          })
        ) {
          continue;
        }

        if (plot.level < lowestLevel) {
          lowestLevel = plot.level;
          chosenPlot = plot;
          chosenBuilding = buildingId;
        }
      }
    }

    if (!chosenPlot || !chosenBuilding) break;
    const res = buildOrUpgradePlot(state, fief.id, chosenPlot.index, chosenBuilding);
    if (!res.ok) break;
  }
}

/** 预览与实际征募同价。先换成十分点计算，避免 100 × 2.2 向上取整为 221。 */
export function getRecruitCost(troopTypeId: TroopTypeId, qty: number, mods: EmpireModifiers) {
  const troop = TROOPS[troopTypeId];
  const multiplier = troop.tier >= 3 ? 1 - mods.highTierCostReducePct / 100 : 1;
  const totalCost: ResourceBundle = {
    food: Math.round(troop.cost.food * qty * multiplier),
    wood: Math.round(troop.cost.wood * qty * multiplier),
    iron: Math.round(troop.cost.iron * qty * multiplier),
    copper: Math.round(troop.cost.copper * qty * multiplier),
  };
  const neededPoints = Math.ceil(qty * Math.round(troop.recruitPointCost * 10) / 10);
  return { neededPoints, totalCost };
}

export function recruitTroops(
  state: GameState,
  fiefId: string,
  troopTypeId: TroopTypeId,
  count: number,
): ActionResult {
  const fief = state.fiefs[fiefId];
  if (!fief) return { ok: false, error: '封地不存在' };
  const qty = Math.floor(count);
  if (!Number.isSafeInteger(qty) || qty <= 0) return { ok: false, error: '征募数量必须大于 0' };

  const troop = TROOPS[troopTypeId];
  if (!troop) return { ok: false, error: '兵种不存在' };

  const barracksLv = getFiefBuildingLevel(fief, 'barracks');
  if (barracksLv < troop.requiredBarracksLevel) {
    return {
      ok: false,
      error: `征募【${troop.name}】需要兵营 Lv.${troop.requiredBarracksLevel}（当前 Lv.${barracksLv}）`,
    };
  }

  const techLv = state.techs[troop.requiredTechId] ?? 0;
  if (techLv < troop.requiredTechLevel) {
    const techName = TECHS[troop.requiredTechId]?.name ?? troop.requiredTechId;
    return {
      ok: false,
      error: `征募【${troop.name}】需要科技「${techName}」Lv.${troop.requiredTechLevel}（当前 Lv.${techLv}）`,
    };
  }

  const { neededPoints, totalCost } = getRecruitCost(troopTypeId, qty, computeEmpireModifiers(state));
  const currentPoints = fief.recruitPoints ?? 0;
  if (currentPoints < neededPoints) {
    return {
      ok: false,
      error: `征兵点不足（需 ${neededPoints.toLocaleString()}，当前 ${Math.floor(currentPoints).toLocaleString()}）`,
    };
  }

  if (!hasResources(state, totalCost)) {
    return {
      ok: false,
      error: `资源不足（需粮 ${totalCost.food} / 木 ${totalCost.wood} / 铁 ${totalCost.iron} / 铜 ${totalCost.copper}）`,
    };
  }

  fief.recruitPoints = Math.max(0, currentPoints - neededPoints);
  spendResources(state, totalCost);
  fief.recruitQueue.push({
    id: `rec_${fiefId}_${troopTypeId}_${state.day}_${fief.recruitQueue.length}`,
    troopTypeId,
    remainingCount: qty,
    totalCount: qty,
    progressFraction: 0,
  });
  return { ok: true };
}

export function getResearchSpeedPct(academyLevel: number, mods: EmpireModifiers): number {
  const academy = getBuildingLevelRow('academy', academyLevel);
  return (academy.secondaryValue ?? 0) + mods.techSpeedPct;
}

export function researchTech(state: GameState, techId: TechId): ActionResult {
  if (state.activeTechQueue) {
    return { ok: false, error: '当前已有科技正在研发中' };
  }
  const cfg = TECHS[techId];
  if (!cfg) return { ok: false, error: '科技不存在' };

  const currentLv = state.techs[techId] ?? 0;
  const targetLv = currentLv + 1;
  if (targetLv > cfg.maxLevel) {
    return { ok: false, error: `科技「${cfg.name}」已达满级 Lv.${cfg.maxLevel}` };
  }

  const maxAcademyLv = getHighestBuildingLevel(state, 'academy');
  if (maxAcademyLv < targetLv) {
    return {
      ok: false,
      error: `研发「${cfg.name}」Lv.${targetLv} 需要至少 1 座 Lv.${targetLv} 书院（当前最高 Lv.${maxAcademyLv}）`,
    };
  }

  const row = cfg.levels.find((r) => r.level === targetLv);
  if (!row) return { ok: false, error: '找不到对应科技等级配置' };

  if (!hasResources(state, row.cost)) {
    return { ok: false, error: '研发资源不足' };
  }

  spendResources(state, row.cost);

  const mods = computeEmpireModifiers(state);
  const totalSpeedMult = 1 + getResearchSpeedPct(maxAcademyLv, mods) / 100;
  const totalDays = Math.max(0.2, row.days / totalSpeedMult);

  state.activeTechQueue = {
    techId,
    targetLevel: targetLv,
    remainingDays: totalDays,
    totalDays,
  };
  return { ok: true };
}

export function getMarketFeePct(state: GameState, mods: EmpireModifiers): number {
  if (mods.marketZeroFee) return 0;
  const marketLv = getHighestBuildingLevel(state, 'market');
  if (marketLv <= 0) return 30;
  const row = getBuildingLevelRow('market', marketLv);
  return row?.effectValue ?? 25;
}

export function getExchangeQuote(amount: number, feePct: number, space: number) {
  const afterFee = Math.floor(Math.floor(amount) * (100 - feePct) / 100);
  const received = Math.min(afterFee, Math.max(0, space));
  return { received, overflow: afterFee - received };
}

export function exchangeResource(
  state: GameState,
  from: ResourceType,
  to: ResourceType,
  amount: number,
): ActionResult<{ received: number; feePct: number }> {
  if (from === to) return { ok: false, error: '兑换双方资源不能相同' };
  const qty = Math.floor(amount);
  if (!Number.isSafeInteger(qty) || qty <= 0) return { ok: false, error: '兑换数量必须大于 0' };

  const marketLv = getHighestBuildingLevel(state, 'market');
  const mods = computeEmpireModifiers(state);
  if (marketLv <= 0 && !mods.marketZeroFee) {
    return { ok: false, error: '请先建造至少 1 座市场方可进行资源兑换' };
  }

  if (state.resources[from] < qty) {
    return { ok: false, error: '源资源余额不足' };
  }

  const feePct = getMarketFeePct(state, mods);
  const warehouseCap = getSharedWarehouseCap(state);
  const { received } = getExchangeQuote(qty, feePct, warehouseCap - state.resources[to]);

  state.resources[from] -= qty;
  addResourcesClamped(state, { [to]: received }, warehouseCap);

  return { ok: true, data: { received, feePct } };
}

export function countFiefReserveTroops(fief: FiefState): number {
  let total = 0;
  for (const val of Object.values(fief.reserveTroops)) {
    total += val ?? 0;
  }
  return total;
}

export function relocateFief(
  state: GameState,
  fiefId: string,
  targetCityId: string,
  confirmDiscardReserve = false,
): ActionResult {
  const fief = state.fiefs[fiefId];
  if (!fief) return { ok: false, error: '封地不存在' };
  const targetCity = state.cities[targetCityId];
  if (!targetCity) return { ok: false, error: '目标城池不存在' };
  if (targetCity.owner !== 'player') return { ok: false, error: '只能迁往我方占领的城池' };
  if (targetCity.fiefId && state.fiefs[targetCity.fiefId]) {
    return { ok: false, error: '目标城池已有封地' };
  }
  if (fief.cityId === targetCityId) {
    return { ok: false, error: '封地已位于目标城池' };
  }
  if (state.items.relocateCard < 1) {
    return { ok: false, error: '缺少「迁城卡」' };
  }

  const reserveCount = countFiefReserveTroops(fief);
  if (reserveCount > 0 && !confirmDiscardReserve) {
    return {
      ok: false,
      error: `警告：该封地仍有 ${reserveCount.toLocaleString()} 名未编组预备兵，迁城将被销毁！请先一键编组或勾选确认销毁后重试。`,
    };
  }

  const fiefKeys = Object.keys(state.fiefs);
  const fiefOrder = Math.max(1, fiefKeys.indexOf(fiefId) + 1);
  const row =
    FIEF_UNLOCK_ROWS.find((r) => r.fiefIndex === fiefOrder) ??
    FIEF_UNLOCK_ROWS[FIEF_UNLOCK_ROWS.length - 1];

  const cost: Partial<ResourceBundle> = {
    copper: row.relocateCopper,
    food: row.relocateFood,
  };
  if (!hasResources(state, cost)) {
    return {
      ok: false,
      error: `迁城资源不足（需铜钱 ${row.relocateCopper.toLocaleString()}、粮食 ${row.relocateFood.toLocaleString()}）`,
    };
  }

  spendResources(state, cost);
  state.items.relocateCard -= 1;

  const oldCity = state.cities[fief.cityId];
  if (oldCity) oldCity.fiefId = null;

  fief.cityId = targetCityId;
  fief.name = `${targetCity.name}封地`;
  targetCity.fiefId = fief.id;
  fief.reserveTroops = {};

  for (const gen of Object.values(state.generals)) {
    if (gen.fiefId === fief.id && gen.status === 'idle') {
      gen.currentCityId = targetCityId;
    }
  }

  pushWorldLog(
    state,
    'info',
    `「${fief.name}」已完成迁城${reserveCount > 0 ? `（销毁散兵 ${reserveCount.toLocaleString()} 名）` : ''}。`,
  );
  return { ok: true };
}

export function autoAssignReserveToIdleGenerals(
  state: GameState,
  fiefId: string,
): ActionResult<number> {
  const fief = state.fiefs[fiefId];
  if (!fief) return { ok: false, error: '封地不存在' };

  const mods = computeEmpireModifiers(state);
  const idleGenerals = Object.values(state.generals).filter(
    (g) => g.status === 'idle' && g.currentCityId === fief.cityId,
  );
  if (idleGenerals.length === 0) {
    return { ok: false, error: '该封地暂无闲置武将可供编组' };
  }

  let assignedTotal = 0;

  for (const gen of idleGenerals) {
    const maxTroops = getGeneralMaxTroops(state, gen, mods);
    if (gen.troopCount >= maxTroops) continue;

    // 已有主力兵种优先补满同兵种
    if (gen.troopTypeId && gen.troopCount > 0) {
      const stock = fief.reserveTroops[gen.troopTypeId] ?? 0;
      const take = Math.min(stock, maxTroops - gen.troopCount);
      if (take > 0) {
        gen.troopCount += take;
        fief.reserveTroops[gen.troopTypeId] = stock - take;
        if (fief.reserveTroops[gen.troopTypeId] === 0) {
          delete fief.reserveTroops[gen.troopTypeId];
        }
        assignedTotal += take;
      }
      continue;
    }

    // 空编武将优先匹配本职业、再选最高阶位兵种
    const availableTypes = (Object.keys(fief.reserveTroops) as TroopTypeId[])
      .filter((tid) => (fief.reserveTroops[tid] ?? 0) > 0)
      .sort((a, b) => {
        const ta = TROOPS[a];
        const tb = TROOPS[b];
        const matchA = gen.generalClass === 'all' || ta?.category === gen.generalClass ? 1 : 0;
        const matchB = gen.generalClass === 'all' || tb?.category === gen.generalClass ? 1 : 0;
        if (matchA !== matchB) return matchB - matchA;
        if ((tb?.tier ?? 0) !== (ta?.tier ?? 0)) return (tb?.tier ?? 0) - (ta?.tier ?? 0);
        return (fief.reserveTroops[b] ?? 0) - (fief.reserveTroops[a] ?? 0);
      });

    const chosen = availableTypes[0];
    if (!chosen) continue;
    const stock = fief.reserveTroops[chosen] ?? 0;
    const take = Math.min(stock, maxTroops);
    if (take <= 0) continue;

    gen.troopTypeId = chosen;
    gen.troopCount = take;
    fief.reserveTroops[chosen] = stock - take;
    if (fief.reserveTroops[chosen] === 0) {
      delete fief.reserveTroops[chosen];
    }
    assignedTotal += take;
  }

  return { ok: true, data: assignedTotal };
}
