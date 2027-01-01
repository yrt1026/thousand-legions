import type { ActionResult } from '../../types/events';
import type { AutoGrainRouteState, GameState, GrainConvoyState } from '../../types/state';
import { AUTO_GRAIN_ROUTE_MIN_INTERVAL_DAYS, CONVOY_BASE_SPEED, CONVOY_MIN_DAYS, CONVOY_MAX_DAYS } from '../../data';
import { calculateEdgeMarchDays, findMarchPath, findRoadEdge } from '../map/pathfinding';
import { computeEmpireModifiers, pushWorldLog } from './domesticAndCourt';

function makeConvoyId(state: GameState, fromCityId: string, toCityId: string): string {
  const base = `convoy_${state.day}_${Math.floor(state.dayFloat * 1000)}_${fromCityId}_${toCityId}`;
  if (!state.grainConvoys[base]) return base;
  let seq = 1;
  while (state.grainConvoys[`${base}_${seq}`]) {
    seq += 1;
  }
  return `${base}_${seq}`;
}

function makeRouteId(state: GameState, fromCityId: string, toCityId: string): string {
  const base = `groute_${fromCityId}_${toCityId}`;
  if (!state.autoGrainRoutes.some((r) => r.id === base)) return base;
  let seq = 1;
  while (state.autoGrainRoutes.some((r) => r.id === `${base}_${seq}`)) {
    seq += 1;
  }
  return `${base}_${seq}`;
}

/** 国库拨粮入己方城池军粮仓 */
export function depositFoodToCityGrain(
  state: GameState,
  cityId: string,
  amount: number,
): ActionResult<{ deposited: number; newStock: number }> {
  const city = state.cities[cityId];
  if (!city) return { ok: false, error: '城池不存在' };
  if (city.owner !== 'player') return { ok: false, error: '只能向己方城池拨入军粮' };

  const qty = Math.floor(amount);
  if (!Number.isSafeInteger(qty) || qty <= 0) return { ok: false, error: '拨粮数量必须大于 0' };
  if (state.resources.food < qty) {
    return {
      ok: false,
      error: `国库粮食不足（需 ${qty.toLocaleString()}，当前 ${state.resources.food.toLocaleString()}）`,
    };
  }

  state.resources.food -= qty;
  city.grainStock = Math.max(0, Math.floor(city.grainStock ?? 0)) + qty;
  pushWorldLog(state, 'info', `向「${city.name}」军粮仓拨入军粮 ${qty.toLocaleString()}。`);
  return { ok: true, data: { deposited: qty, newStock: city.grainStock } };
}

/** 将全程基础耗时限制在四日内，再算各段交通、运筹，避免长线吃不到加速。 */
function convoySchedule(state: GameState, path: string[], speedBonus: number) {
  const durations: number[] = [];
  let rawDays = 0;
  let baseDays = 0;
  for (let i = 1; i < path.length; i++) {
    const from = state.cities[path[i - 1]];
    const to = state.cities[path[i]];
    const edge = findRoadEdge(state.roads, path[i - 1], path[i]);
    if (!from || !to || !edge) return null;
    baseDays += edge.baseDistance / CONVOY_BASE_SPEED;
    const days = calculateEdgeMarchDays(edge, from, to, CONVOY_BASE_SPEED, speedBonus);
    rawDays += days;
    durations.push(days);
  }
  const accelerated = rawDays * Math.min(1, CONVOY_MAX_DAYS / baseDays);
  const totalDays = Number(Math.max(CONVOY_MIN_DAYS, accelerated).toFixed(2));
  return { totalDays, edgeDays: durations.map(d => d * totalDays / rawDays) };
}

/** 估算己方城池之间运粮队耗时（游戏日）；路径不通或非己方城池时返回 null */
export function estimateConvoyDays(
  state: GameState,
  fromCityId: string,
  toCityId: string,
): number | null {
  const fromCity = state.cities[fromCityId];
  const toCity = state.cities[toCityId];
  if (!fromCity || !toCity) return null;
  if (fromCity.owner !== 'player' || toCity.owner !== 'player') return null;
  if (fromCityId === toCityId) return 0;

  const pathRes = findMarchPath(state.cities, state.roads, fromCityId, toCityId);
  if (!pathRes || pathRes.edges.length === 0) return null;

  return convoySchedule(state, pathRes.path, computeEmpireModifiers(state).convoySpeedPct / 100)?.totalDays ?? null;
}

/** 派遣运粮队沿己方路网将出发城军粮仓粮食运往目标城 */
export function dispatchGrainConvoy(
  state: GameState,
  fromCityId: string,
  toCityId: string,
  amount: number,
): ActionResult<GrainConvoyState> {
  if (fromCityId === toCityId) {
    return { ok: false, error: '出发城与目标城不能相同' };
  }
  const fromCity = state.cities[fromCityId];
  const toCity = state.cities[toCityId];
  if (!fromCity || !toCity) return { ok: false, error: '城池不存在' };
  if (fromCity.owner !== 'player' || toCity.owner !== 'player') {
    return { ok: false, error: '只能在己方城池之间运送军粮' };
  }

  const qty = Math.floor(amount);
  if (!Number.isSafeInteger(qty) || qty <= 0) return { ok: false, error: '运粮数量必须大于 0' };

  const currentStock = Math.max(0, Math.floor(fromCity.grainStock ?? 0));
  if (currentStock < qty) {
    return {
      ok: false,
      error: `「${fromCity.name}」军粮仓存粮不足（需 ${qty.toLocaleString()}，当前 ${currentStock.toLocaleString()}）`,
    };
  }

  const pathRes = findMarchPath(state.cities, state.roads, fromCityId, toCityId);
  if (!pathRes || pathRes.path.length < 2 || pathRes.edges.length === 0) {
    return { ok: false, error: '两城之间无己方连通道路，无法派遣运粮队' };
  }

  const schedule = convoySchedule(state, pathRes.path, computeEmpireModifiers(state).convoySpeedPct / 100);
  if (!schedule) return { ok: false, error: '运粮道路不存在' };

  fromCity.grainStock = currentStock - qty;

  const convoy: GrainConvoyState = {
    id: makeConvoyId(state, fromCityId, toCityId),
    fromCityId,
    toCityId,
    amount: qty,
    path: pathRes.path,
    currentEdgeIdx: 0,
    edgeProgressDays: 0,
    edgeTotalDays: schedule.edgeDays[0],
    x: fromCity.x,
    y: fromCity.y,
  };
  state.grainConvoys[convoy.id] = convoy;
  pushWorldLog(
    state,
    'info',
    `从「${fromCity.name}」派出运粮队，向「${toCity.name}」运送军粮 ${qty.toLocaleString()}。`,
  );
  return { ok: true, data: convoy };
}

/** 微步推进全部在途运粮队，返回本步抵达事件数 */
export function processGrainConvoys(state: GameState, dt: number): number {
  const convoys = Object.values(state.grainConvoys);
  if (convoys.length === 0 || !Number.isFinite(dt) || dt <= 0) return 0;

  let events = 0;
  const mods = computeEmpireModifiers(state);
  const speedBonus = mods.convoySpeedPct / 100;

  for (const convoy of convoys) {
    if (convoy.path.length < 2) {
      delete state.grainConvoys[convoy.id];
      continue;
    }

    convoy.edgeProgressDays += dt;
    while (convoy.currentEdgeIdx < convoy.path.length - 1) {
      const edgeTotal = convoy.edgeTotalDays;
      if (convoy.edgeProgressDays < edgeTotal - 1e-6) {
        const fromCity = state.cities[convoy.path[convoy.currentEdgeIdx]];
        const toCity = state.cities[convoy.path[convoy.currentEdgeIdx + 1]];
        const t = Math.min(1, Math.max(0, convoy.edgeProgressDays / edgeTotal));
        if (fromCity && toCity) {
          convoy.x = fromCity.x + (toCity.x - fromCity.x) * t;
          convoy.y = fromCity.y + (toCity.y - fromCity.y) * t;
        }
        break;
      }

      convoy.edgeProgressDays -= edgeTotal;
      convoy.currentEdgeIdx += 1;

      if (convoy.currentEdgeIdx >= convoy.path.length - 1) {
        const targetCity = state.cities[convoy.toCityId];
        if (targetCity && targetCity.owner === 'player') {
          targetCity.grainStock = Math.max(0, Math.floor(targetCity.grainStock ?? 0)) + convoy.amount;
          pushWorldLog(
            state,
            'info',
            `运粮队抵达「${targetCity.name}」，入仓军粮 ${convoy.amount.toLocaleString()}。`,
          );
        } else {
          // 异常情况保底退回国库，防止军粮凭空丢失
          state.resources.food += convoy.amount;
          pushWorldLog(
            state,
            'warning',
            `运粮队目标城池已变更，军粮 ${convoy.amount.toLocaleString()} 已退回国库。`,
          );
        }
        delete state.grainConvoys[convoy.id];
        events += 1;
        break;
      }

      const nextFrom = state.cities[convoy.path[convoy.currentEdgeIdx]];
      const schedule = convoySchedule(state, convoy.path, speedBonus);
      if (nextFrom && schedule) {
        convoy.x = nextFrom.x;
        convoy.y = nextFrom.y;
        convoy.edgeTotalDays = schedule.edgeDays[convoy.currentEdgeIdx];
      } else {
        convoy.edgeTotalDays = 0.25;
      }
    }
  }

  return events;
}

/** 新增或更新自动定期运粮路线 */
export function setAutoGrainRoute(
  state: GameState,
  fromCityId: string,
  toCityId: string,
  intervalDays: number,
  sendPct: number,
): ActionResult<AutoGrainRouteState> {
  if (fromCityId === toCityId) {
    return { ok: false, error: '出发城与目标城不能相同' };
  }
  const fromCity = state.cities[fromCityId];
  const toCity = state.cities[toCityId];
  if (!fromCity || !toCity) return { ok: false, error: '城池不存在' };
  if (fromCity.owner !== 'player' || toCity.owner !== 'player') {
    return { ok: false, error: '自动运粮路线仅支持己方城池' };
  }

  const pathRes = findMarchPath(state.cities, state.roads, fromCityId, toCityId);
  if (!pathRes || pathRes.path.length < 2) {
    return { ok: false, error: '两城之间无己方连通道路，无法设立自动运粮路线' };
  }

  if (!Number.isFinite(intervalDays) || !Number.isFinite(sendPct)) {
    return { ok: false, error: '运粮间隔和比例必须为有效数值' };
  }
  const interval = Math.max(AUTO_GRAIN_ROUTE_MIN_INTERVAL_DAYS, Math.min(60, Math.round(intervalDays)));
  const pct = Math.max(1, Math.min(100, Math.round(sendPct)));

  const existing = state.autoGrainRoutes.find(
    (r) => r.fromCityId === fromCityId && r.toCityId === toCityId,
  );
  if (existing) {
    existing.intervalDays = interval;
    existing.sendPct = pct;
    existing.nextDispatchDay = state.day + interval;
    existing.enabled = true;
    pushWorldLog(
      state,
      'info',
      `更新自动运粮路线：「${fromCity.name}」→「${toCity.name}」（每 ${interval} 日运送 ${pct}% 存粮）。`,
    );
    return { ok: true, data: existing };
  }

  const route: AutoGrainRouteState = {
    id: makeRouteId(state, fromCityId, toCityId),
    fromCityId,
    toCityId,
    intervalDays: interval,
    sendPct: pct,
    nextDispatchDay: state.day + interval,
    enabled: true,
  };
  state.autoGrainRoutes.push(route);
  pushWorldLog(
    state,
    'info',
    `设立自动运粮路线：「${fromCity.name}」→「${toCity.name}」（每 ${interval} 日运送 ${pct}% 存粮）。`,
  );
  return { ok: true, data: route };
}

/** 删除自动定期运粮路线 */
export function deleteAutoGrainRoute(state: GameState, routeId: string): ActionResult {
  const idx = state.autoGrainRoutes.findIndex((r) => r.id === routeId);
  if (idx === -1) {
    return { ok: false, error: '自动运粮路线不存在' };
  }
  state.autoGrainRoutes.splice(idx, 1);
  return { ok: true };
}

/** 整日结调用：触发到达排程日的自动定期运粮路线 */
export function processAutoGrainRoutes(state: GameState): number {
  let events = 0;
  for (const route of state.autoGrainRoutes) {
    if (!route.enabled) continue;
    if (state.day < route.nextDispatchDay) continue;

    route.nextDispatchDay = state.day + Math.max(1, Math.round(route.intervalDays));
    const fromCity = state.cities[route.fromCityId];
    const toCity = state.cities[route.toCityId];
    if (!fromCity || !toCity || fromCity.owner !== 'player' || toCity.owner !== 'player') {
      continue;
    }

    const stock = Math.max(0, Math.floor(fromCity.grainStock ?? 0));
    const sendAmount = Math.floor(stock * (route.sendPct / 100));
    if (sendAmount <= 0) continue;

    const res = dispatchGrainConvoy(state, route.fromCityId, route.toCityId, sendAmount);
    if (res.ok) {
      events += 1;
    }
  }
  return events;
}
