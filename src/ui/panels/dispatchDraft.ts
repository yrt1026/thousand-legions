import { computeEmpireModifiers, getGeneralMaxTroops } from '../../engine/economy';
import { estimateArmyMarch, executeGameCommand } from '../../engine/gameController';
import type { ActionResult, GameState, GeneralState, TroopTypeId } from '../../types';

export interface MarchDraft {
  generalId: string;
  fromCityId: string;
  turns: number;
  // 未改兵数时沿用战备里的实际编组；手动编辑后绑定原兵种，不随外部操作漂移。
  count?: number;
  troopId?: TroopTypeId;
}

type Mission = 'attack' | 'transfer';
const statusText = { marching: '行军中', battling: '交战中', in_realm: '试炼中', injured: '伤退中', idle: '' };

export function previewOrders(game: GameState, mission: Mission, cityId: string, team: MarchDraft[]) {
  const attack = mission === 'attack';
  const target = game.cities[cityId];
  const mods = computeEmpireModifiers(game);
  const demand = new Map<string, number>();
  const seen = new Set<string>();
  const stocks = new Map<string, number>();
  const rows = team.map(draft => {
    const general: GeneralState | undefined = game.generals[draft.generalId];
    const origin = game.cities[draft.fromCityId];
    const fief = origin?.fiefId ? game.fiefs[origin.fiefId] : undefined;
    const count = draft.count ?? general?.troopCount ?? 0;
    const max = general ? getGeneralMaxTroops(game, general, mods) : 0;
    const troopId = general?.troopTypeId;
    const extra = count - (general?.troopCount ?? 0);
    const stockKey = `${origin?.id}:${troopId}`;
    let error = '';
    if (!general) error = '该将已不在麾下（已休整或遣散）';
    else if (seen.has(general.id)) error = '武将重复';
    else if (general.status !== 'idle') error = statusText[general.status];
    else if (general.currentCityId !== draft.fromCityId) error = '驻地已变更，请移除后重新选择';
    else if (origin?.owner !== 'player') error = '出发城不存在或不归我方';
    else if (draft.troopId && draft.troopId !== troopId) error = '兵种已变更，请采用当前编组';
    else if (!troopId || !general.troopCount) error = '尚未编组，请先去战备配兵';
    else if (!Number.isSafeInteger(count) || count < 1 || count > max) error = `兵数须在 1～${max} 之间`;
    else if (extra && (!fief || fief.cityId !== origin.id)) error = '本城无封地，无法调整兵力';
    else if (attack && (!Number.isInteger(draft.turns) || draft.turns < 0 || draft.turns > mods.maxCarriedGrainTurns)) error = '携粮回合超限';
    seen.add(draft.generalId);
    const view = extra && general ? { ...game, generals: { ...game.generals, [general.id]: { ...general, troopCount: count } } } : game;
    const estimate = !error && cityId ? estimateArmyMarch(view, draft.generalId, cityId, mission, draft.turns) : undefined;
    if (estimate && !estimate.ok) error = estimate.error ?? '无法抵达';
    if (!error && extra && troopId && fief) {
      stocks.set(stockKey, (stocks.get(stockKey) ?? fief.reserveTroops[troopId] ?? 0) - extra);
    }
    if (estimate?.ok) demand.set(origin.id, (demand.get(origin.id) ?? 0) + estimate.requiredGrain!);
    return { draft, general, origin, fief, max, count, extra, stockKey, estimate, error };
  });
  for (const row of rows) {
    if (!row.error && row.extra > 0 && (stocks.get(row.stockKey) ?? 0) < 0) {
      row.error = `本城同兵种预备兵不足，合计缺 ${-stocks.get(row.stockKey)!}`;
    }
  }
  let treasury = attack ? 0 : game.resources.food;
  const supply = Array.from(demand, ([id, need]) => {
    const city = game.cities[id];
    const paid = Math.min(treasury, Math.max(0, need - city.grainStock));
    treasury -= paid;
    return { city, need, paid, deficit: Math.ceil(Math.max(0, need - city.grainStock - paid)) };
  });
  const error = !cityId ? '请选择目标城' : !target ? '目标城已不存在'
    : attack && target.owner !== 'neutral' ? '目标已占领，不能再次攻城'
    : !attack && target.owner !== 'player' ? '驻防目标已不归我方'
    : !rows.length ? '请选择武将' : rows.find(r => r.error)?.error
      || (supply.some(s => s.deficit) ? '军粮不足' : '');
  return { error, ok: !error, rows, supply, maxTurns: mods.maxCarriedGrainTurns };
}

/** 仅作用在 runAction 的事务副本上。复查当下状态，整队成功才由 store 发布、保存。 */
export function sendOrders(game: GameState, mission: Mission, cityId: string, team: MarchDraft[]): ActionResult<unknown> {
  const plan = previewOrders(game, mission, cityId, team);
  if (!plan.ok) return { ok: false, error: plan.error };
  // 先退兵再补兵；只调动同驻地、同兵种预备兵。禁止引擎自动截短草案。
  for (const row of plan.rows.filter(r => r.extra).sort((a, b) => a.extra - b.extra)) {
    const g = row.general!;
    const result = executeGameCommand(game, { type: 'ASSIGN_GENERAL_TROOP', generalId: g.id, troopTypeId: g.troopTypeId, count: row.count });
    if (!result.ok) return result;
    if (g.troopCount !== row.count) return { ok: false, error: `${g.name} 的可用兵力已变化` };
  }
  for (const draft of team) {
    const result = executeGameCommand(game, { type: 'DISPATCH_ARMY', generalId: draft.generalId,
      targetCityId: cityId, mission, carriedGrainTurns: mission === 'attack' ? draft.turns : undefined });
    if (!result.ok) return result;
  }
  return { ok: true };
}
