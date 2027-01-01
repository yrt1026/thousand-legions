import type { TroopTypeId } from '../../types/config';
import type { AutoPauseReason, EngineStepResult } from '../../types/events';
import type { ArmyMarchState, GameState, GeneralState } from '../../types/state';
import { getEquipmentBonusSummary } from './equipAndGemEngine';
import { BUILDINGS, QUARTERLY_SALARY_DAYS, TECHS, TROOPS } from '../../data';
import { BATTLE_ROUND_DAYS, type CityBattleSession } from '../../types/combat';
import { createWorldClockHooks } from '../gameController';
import { calculateEdgeMarchDays, findRoadEdge } from '../map/pathfinding';
import {
  addResourcesClamped,
  computeEmpireModifiers,
  grantQuarterlySalary,
  processDailyGovernorPolicies,
  pushWorldLog,
  recalculateNobility,
  type EmpireModifiers,
} from './domesticAndCourt';
import {
  calculateFiefDailyProduction,
  getDailyRecruitCapacity,
  getFiefDailyRecruitPoints,
  getFiefMaxRecruitPoints,
  getSharedWarehouseCap,
  processAutoBuildTemplates,
} from './fiefEngine';
import { healDailyWoundedTroops, tickInjuredGenerals } from './generalEngine';
import { processAutoGrainRoutes, processGrainConvoys } from './logisticsEngine';

export const DAYS_PER_REAL_SECOND_AT_1X = 1 / 3.0;
export const SUB_TICK_DAYS = 0.05;
export const MAX_FRAME_DELTA_MS = 100;

// 旧入口与帧时钟共用同一个门面，不能绕过抵达、结算或试炼暂停。
export { tickWorldClock as stepWorldClock } from '../gameController';

export interface ClockHooks {
  onTickStart?: (state: GameState, dtDays: number) => void;
  onDayEnd?: (state: GameState) => void;
  onArmyArrived?: (state: GameState, army: ArmyMarchState) => boolean;
  onSubTick?: (state: GameState, dtDays: number) => void;
}

function advanceRecruitPoints(state: GameState, dt: number, mods: EmpireModifiers): void {
  for (const fief of Object.values(state.fiefs)) {
    const maxPts = getFiefMaxRecruitPoints(state, fief, mods);
    const currentPts = fief.recruitPoints ?? 0;
    if (currentPts >= maxPts) continue;
    const dailyPts = getFiefDailyRecruitPoints(state, fief, mods);
    if (dailyPts <= 0) continue;
    fief.recruitPoints = Math.min(maxPts, currentPts + dailyPts * dt);
  }
}

function advanceBuildQueues(state: GameState, dt: number): number {
  let events = 0;
  for (const fief of Object.values(state.fiefs)) {
    const remaining = [];
    let completedAny = false;
    for (const item of fief.buildQueue) {
      item.remainingDays -= dt;
      if (item.remainingDays <= 1e-6) {
        const plot = fief.plots[item.plotIndex];
        if (plot) {
          plot.buildingId = item.buildingId;
          plot.level = item.targetLevel;
          state.developmentScore += item.targetLevel * 12;
          const bName = BUILDINGS[item.buildingId]?.name ?? item.buildingId;
          pushWorldLog(state, 'build', `「${fief.name}」的【${bName}】已升至 Lv.${item.targetLevel}。`);
          events += 1;
        }
        completedAny = true;
      } else {
        remaining.push(item);
      }
    }
    fief.buildQueue = remaining;
    if (completedAny || fief.buildQueue.length < 2) {
      processAutoBuildTemplates(state, fief);
    }
  }
  return events;
}

function advanceRecruitQueues(state: GameState, dt: number, mods: EmpireModifiers): number {
  let events = 0;
  for (const fief of Object.values(state.fiefs)) {
    if (fief.recruitQueue.length === 0) continue;
    const item = fief.recruitQueue[0];
    const troop = TROOPS[item.troopTypeId];
    if (!troop) {
      fief.recruitQueue.shift();
      continue;
    }

    const workPerDay = getDailyRecruitCapacity(fief, troop.category, mods);
    if (workPerDay <= 0) continue;

    const workFactor = Math.max(0.5, troop.recruitPointCost || 1);
    item.progressFraction += (workPerDay * dt) / workFactor;

    const completed = Math.min(item.remainingCount, Math.floor(item.progressFraction));
    if (completed > 0) {
      item.progressFraction -= completed;
      item.remainingCount -= completed;
      fief.reserveTroops[item.troopTypeId as TroopTypeId] =
        (fief.reserveTroops[item.troopTypeId as TroopTypeId] ?? 0) + completed;
    }

    if (item.remainingCount <= 0) {
      pushWorldLog(state, 'build', `「${fief.name}」完成征募【${troop.name}】×${item.totalCount}。`);
      fief.recruitQueue.shift();
      events += 1;
    }
  }
  return events;
}

function advanceTechQueue(
  state: GameState,
  dt: number,
): { events: number; unlockedTechName?: string; unlockedTechLv?: number } {
  const q = state.activeTechQueue;
  if (!q) return { events: 0 };

  q.remainingDays -= dt;
  if (q.remainingDays > 1e-6) return { events: 0 };

  state.techs[q.techId] = q.targetLevel;
  const techName = TECHS[q.techId]?.name ?? q.techId;
  state.developmentScore += q.targetLevel * 20;
  state.activeTechQueue = null;
  pushWorldLog(state, 'tech', `科技「${techName}」研发完成，升至 Lv.${q.targetLevel}！`);
  return { events: 1, unlockedTechName: techName, unlockedTechLv: q.targetLevel };
}

/** 预览、发兵与调防后续各路段均包含战靴词条及白虎加成。 */
export function getMarchSpeedBonus(state: GameState, gen: GeneralState, mods: EmpireModifiers): number {
  const cavalry = gen.troopTypeId && TROOPS[gen.troopTypeId].category === 'cavalry';
  return (mods.marchSpeedPct + mods.campMarchSpeedPct + (cavalry ? mods.cavalryMarchSpeedPct : 0)
    + getEquipmentBonusSummary(state, gen).marchSpeedPct) / 100;
}

function advanceArmies(
  state: GameState,
  dt: number,
  mods: EmpireModifiers,
  hooks: Required<ClockHooks>,
): { events: number; shouldPauseCityId?: string; arrivedMessage?: string } {
  let events = 0;
  let shouldPauseCityId: string | undefined;
  let arrivedMessage: string | undefined;

  for (const army of Object.values(state.armies)) {
    if (army.status !== 'marching') continue;
    if (army.path.length < 2) continue;

    const fromId = army.path[army.currentEdgeIdx];
    const toId = army.path[army.currentEdgeIdx + 1];
    const fromCity = state.cities[fromId];
    const toCity = state.cities[toId];
    const edgeTotal = Math.max(0.1, army.edgeTotalDays);

    army.edgeProgressDays += dt;
    const t = Math.min(1, army.edgeProgressDays / edgeTotal);
    if (fromCity && toCity) {
      army.x = fromCity.x + (toCity.x - fromCity.x) * t;
      army.y = fromCity.y + (toCity.y - fromCity.y) * t;
    }

    if (army.edgeProgressDays < edgeTotal - 1e-6) continue;

    // 抵达当前路段终点
    army.currentEdgeIdx += 1;
    army.edgeProgressDays = 0;

    if (army.currentEdgeIdx < army.path.length - 1) {
      const nextFrom = state.cities[army.path[army.currentEdgeIdx]];
      const nextTo = state.cities[army.path[army.currentEdgeIdx + 1]];
      if (nextFrom && nextTo) {
        army.x = nextFrom.x;
        army.y = nextFrom.y;
        const nextEdge = findRoadEdge(state.roads, nextFrom.id, nextTo.id);
        if (nextEdge) {
          const gen = state.generals[army.generalId];
          const troop = gen?.troopTypeId ? TROOPS[gen.troopTypeId] : undefined;
          const baseSpeed = troop?.marchSpeed ?? 1.0;
          const speedBonus = getMarchSpeedBonus(state, gen, mods);
          army.edgeTotalDays = calculateEdgeMarchDays(
            nextEdge,
            nextFrom,
            nextTo,
            baseSpeed,
            speedBonus,
          );
        }
      }
      continue;
    }

    // 抵达最终目标城池
    const gen = state.generals[army.generalId];
    const targetCity = state.cities[army.targetCityId];
    if (targetCity) {
      army.x = targetCity.x;
      army.y = targetCity.y;
    }

    if (army.mission === 'transfer') {
      if (gen) {
        gen.currentCityId = army.targetCityId;
        gen.fiefId = targetCity?.fiefId ?? null;
        gen.status = gen.injuryDaysRemaining > 0 ? 'injured' : 'idle';
      }
      pushWorldLog(
        state,
        'info',
        `【${gen?.name ?? '部队'}】已调防抵达「${targetCity?.name ?? army.targetCityId}」原地驻防待命。`,
      );
      delete state.armies[army.id];
      events += 1;
    } else {
      const cityName = targetCity?.name ?? army.targetCityId;
      const msg = `【${gen?.name ?? '部队'}】已抵达「${cityName}」城下，投入战斗！`;
      events += 1;
      if (hooks.onArmyArrived(state, army)) {
        shouldPauseCityId = army.targetCityId;
        arrivedMessage = msg;
      }
    }
  }

  return { events, shouldPauseCityId, arrivedMessage };
}

/** 手动推进只补当前回合剩余时长；自动暂停仍生效，但不截断已请求的战斗回合。 */
export function advanceWorldDays(
  state: GameState,
  totalDeltaDays: number,
  observers: ClockHooks = {},
  manual = false,
  alreadyPlayed?: CityBattleSession,
): EngineStepResult {
  const result: EngineStepResult = {
    autoPaused: false,
    dayAdvanced: false,
    quarterAdvanced: false,
    newEventsCount: 0,
  };

  if (!Number.isFinite(totalDeltaDays) || totalDeltaDays <= 0 || state.choosingVault ||
      state.phase === 'reincarnating' || Object.values(state.activeBattles).some(b => b.secretRealmId) ||
      (!manual && (!state.clockSpeed || (state.watchingBattleCityId && state.activeBattles[state.watchingBattleCityId])))) return result;

  function pause(reason: AutoPauseReason, message: string, cityId?: string) {
    if (state.clockSpeed) state.lastNonZeroSpeed = state.clockSpeed;
    state.clockSpeed = 0;
    state.activeAutoPauseAlert = { reason, message, cityId };
    result.autoPaused = true;
    result.pauseReason = reason;
    result.pauseMessage = message;
    result.pauseCityId = cityId;
  }

  const hooks = createWorldClockHooks(observers, alreadyPlayed);
  let remainingDays = totalDeltaDays;
  while (remainingDays > 1e-9) {
    // 在抵达、轮末及日界切步，避免新到部队凭空获得一段战斗时间。
    let dt = Math.min(SUB_TICK_DAYS, remainingDays);
    const limit = (days: number) => { if (days > 1e-9) dt = Math.min(dt, days); };
    limit(state.day - state.dayFloat);
    if (state.activeTechQueue) limit(state.activeTechQueue.remainingDays);
    for (const army of Object.values(state.armies)) {
      if (army.status === 'marching') limit(Math.max(0.1, army.edgeTotalDays) - army.edgeProgressDays);
    }
    for (const battle of Object.values(state.activeBattles)) limit(BATTLE_ROUND_DAYS - battle.roundAccumulatorDays);
    const mods = computeEmpireModifiers(state);
    remainingDays -= dt;
    hooks.onTickStart(state, dt);
    state.dayFloat += dt;
    if (Math.abs(state.dayFloat - state.day) < 1e-9) state.dayFloat = state.day;

    // 1. 封地征兵点累积（封顶 10 日上限）
    advanceRecruitPoints(state, dt, mods);

    // 2. 建造队列（含自动排队模板）
    result.newEventsCount += advanceBuildQueues(state, dt);

    // 3. 募兵队列
    result.newEventsCount += advanceRecruitQueues(state, dt, mods);

    // 4. 科技研发队列
    const techRes = advanceTechQueue(state, dt);
    result.newEventsCount += techRes.events;
    if (techRes.unlockedTechName && state.autoPause.onTechUnlock) {
      pause('TECH_UNLOCK', `科技「${techRes.unlockedTechName}」已升至 Lv.${techRes.unlockedTechLv}！`);
    }

    // 5. 运粮队行进
    result.newEventsCount += processGrainConvoys(state, dt);

    // 6. 大地图行军队列（调防直接驻防；出征调用 hooks.onArmyArrived）
    const armyRes = advanceArmies(state, dt, mods, hooks);
    result.newEventsCount += armyRes.events;
    if (armyRes.shouldPauseCityId && state.autoPause.onArrivalBattle) {
      pause('BATTLE_ARRIVAL', armyRes.arrivedMessage ?? '大军已抵城下，战斗开启！', armyRes.shouldPauseCityId);
    }

    // 7. 整数日结先于同时刻的战后回写，避免新伤退当天少休一天、守军立即回补。
    const targetDay = Math.floor(state.dayFloat) + 1;
    if (targetDay > state.day) {
      state.day = targetDay;
      state.quarter = Math.floor((state.day - 1) / 30) + 1;
      state.year = Math.floor((state.day - 1) / 120) + 1;
      result.dayAdvanced = true;

      const dayMods = computeEmpireModifiers(state);
      const warehouseCap = getSharedWarehouseCap(state);

      // 封地日产入库
      for (const fief of Object.values(state.fiefs)) {
        const prod = calculateFiefDailyProduction(state, fief, dayMods);
        addResourcesClamped(state, prod, warehouseCap);
      }

      // 太守自动内政
      processDailyGovernorPolicies(state, dayMods);

      // 伤兵自动救治 & 重伤倒计时
      healDailyWoundedTroops(state, dayMods);
      tickInjuredGenerals(state);

      // 自动定期运粮路线
      result.newEventsCount += processAutoGrainRoutes(state);

      // 日结钩子（如野城每日恢复等）
      hooks.onDayEnd(state);

      // 仓库爆仓预警（>=95%）
      if (state.autoPause.onWarehouseFull && warehouseCap > 0) {
        const ratioFood = state.resources.food / warehouseCap;
        const ratioWood = state.resources.wood / warehouseCap;
        const ratioIron = state.resources.iron / warehouseCap;
        const ratioCopper = state.resources.copper / warehouseCap;
        const maxRatio = Math.max(ratioFood, ratioWood, ratioIron, ratioCopper);
        if (maxRatio >= 0.95) {
          pause('WAREHOUSE_FULL', `国库资源存储已达 ${Math.round(maxRatio * 100)}%，请升级仓库或尽快消耗！`);
          result.newEventsCount++;
        }
      }

      // 30 日季结仅晋爵、发季饷，不刷新试炼。
      if ((state.day - 1) % QUARTERLY_SALARY_DAYS === 0 && state.day > 1) {
        result.quarterAdvanced = true;
        recalculateNobility(state);
        grantQuarterlySalary(state, warehouseCap);
        result.newEventsCount += 1;
      }
    }
    // 8. 同一时刻的所有事件处理完整后才允许暂停。
    const previousAlert = state.activeAutoPauseAlert;
    hooks.onSubTick(state, dt);
    const alert = state.activeAutoPauseAlert;
    if (alert && alert !== previousAlert && (alert.reason === 'FAMOUS_CAPTURE' || alert.reason === 'LUOYANG_CONQUERED')) {
      pause(alert.reason, alert.message, alert.cityId);
    }
    if (!manual && result.autoPaused) break;
  }

  return result;
}
