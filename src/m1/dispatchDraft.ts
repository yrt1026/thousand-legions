import type { TroopTypeId } from '../types/config';
import { heroName } from './armoryInfo';
import { bareCapacity, prepareFive } from './economy';
import { mods } from './gear';
import { recommend } from './roster';
import type { Campaign, CampaignHero, Gear, Order } from './types';
import { frontierOrigins } from './worldMap';

export type Draft = { orders: Record<string,Order>; team: string[]; manual: string[] };
// 切档及重开随 session 卸载。确认出征后只记手选兵种，不复用兵数和勾选。
export type DraftBook = { last?: {target:string; draft:Draft}; troops:Map<string,TroopTypeId> };

const available = (g: CampaignHero) => g.status === 'idle' && !g.injuryDaysRemaining;

/** 仅供一次已发布的战局快照使用；不跨指令缓存可变的 heroes / gear / rules。 */
function indexRoster(s: Campaign, target?: string) {
  const battle = target ? s.battles[target] : undefined;
  const rules = battle?.m3Rules ?? s.rules;
  const combat = battle ? {...s,rules,strategy:{...s.strategy,chosen:battle.m3Chosen ?? s.strategy.chosen}} : s;
  const {values,evaluate} = prepareFive(combat);
  const origins = target ? frontierOrigins(s,target) : [];
  const generals = Object.values(s.heroes);
  // 与 equipped 相同，保持背包顺序（同名特效只标首件），不逐将扫描整个库存。
  const owner = new Map<string,CampaignHero>();
  const loadouts = new Map<string,Gear[]>();
  for (const g of generals) {
    loadouts.set(g.id,[]);
    for (const id of Object.values(g.equipmentIds)) if (id) owner.set(id,g);
  }
  for (const item of s.gear) {
    const g = owner.get(item.id);
    if (g && g.equipmentIds[item.slot] === item.id) loadouts.get(g.id)!.push(item);
  }
  const rows = generals.map(g => {
    const worn = loadouts.get(g.id)!;
    const bonus = mods(worn,0,rules);
    const stats = evaluate(g,bonus);
    const limit = bareCapacity(stats.leadership,rules,0) + bonus.capacity;
    const suggestion = recommend(s.roster[g.templateId],stats,rules);
    return {id:g.id, g, worn, bonus, stats, limit, suggestion, label:heroName(s.roster,g.id)};
  });
  const ready = origins.length ? rows.filter(row => available(row.g)) : [];
  const byId = new Map(ready.map(row => [row.id,row]));
  return {combat, values, origins, rows, ready, byId, unavailable:generals.filter(g => !byId.has(g.id))};
}

export function muster(s: Campaign, target?: string) {
  const m = indexRoster(s,target);
  m.ready.sort((a,b) => b.limit - a.limit || a.id.localeCompare(b.id));
  return m;
}
export type Muster = ReturnType<typeof muster>;
export type MusterRow = Muster['rows'][number];

function defaultOrder(m: Muster, row: MusterRow): Order {
  const order:Order = {hero:row.id, troop:row.suggestion.troop, count:Math.min(row.limit,m.combat.wallet.troops),
    preference:row.g.targetPreference, wall:false};
  if (m.origins.length === 1) order.from = m.origins[0];
  return order;
}

/** 已解雇者的命令和手动标记作废；保留失效勾选阻断整批，等玩家明确移除或重新全选。 */
export function restoreDraft(m: Muster, saved?: Draft, troops?: DraftBook['troops']): Draft {
  if (saved && m.rows.length === Object.keys(saved.orders).length && m.rows.every(row => saved.orders[row.id] && !saved.orders[row.id].wall)) return saved;
  const orders: Draft['orders'] = {};
  for (const row of m.rows) {
    const prior = saved?.orders[row.id];
    const order = prior ?? defaultOrder(m,row);
    if (!prior && troops?.has(row.id)) order.troop = troops.get(row.id)!;
    orders[row.id] = order.wall ? {...order,wall:false} : order;
  }
  return {orders, team:saved?.team ?? [], manual:saved?.manual.filter(id => !!orders[id]) ?? []};
}

export function initialDraft(s: Campaign, target?: string): Draft {
  return restoreDraft(indexRoster(s,target));
}

export function fillTeam(m: Muster, draft: Draft, confirm = (message:string) => window.confirm(message)): Draft {
  const {combat:s} = m;
  const team: string[] = [];
  let orders = draft.orders;
  let remaining = s.wallet.troops;
  for (const row of m.ready) {
    if (!remaining) break;
    const count = Math.min(row.limit,remaining);
    if (!count) continue;
    const prior = orders[row.id];
    if (prior?.count !== count) {
      if (orders === draft.orders) orders = {...orders};
      orders[row.id] = {...(prior ?? defaultOrder(m,row)),count};
    }
    team.push(row.id);
    remaining -= count;
  }
  if (!draft.manual.length) {
    if (orders === draft.orders && team.length === draft.team.length && team.every((id,i) => id === draft.team[i])) return draft;
    return {...draft, orders, team};
  }
  const before = new Set(draft.team), after = new Set(team);
  const manual = draft.manual.filter(id => !!s.heroes[id]);
  const overwritten = manual.filter(id => draft.orders[id].count !== orders[id].count || (before.has(id) && !after.has(id)));
  if (overwritten.length && !confirm(`全选将重新分配兵力，覆盖${overwritten.map(id => heroName(s.roster,id)).join('、')}的手动配兵，分不到兵的武将会取消勾选。确认全选？`)) return draft;
  return {orders, team, manual:manual.filter(id => !after.has(id))};
}

export function selectAll(s: Campaign, target: string, draft: Draft, confirm?: (message:string) => boolean): Draft {
  return fillTeam(muster(s,target),draft,confirm);
}

export function editDraft(draft: Draft, id: string, fields: Partial<Order>): Draft {
  const orders = {...draft.orders, [id]: {...draft.orders[id], ...fields}};
  const manual = fields.count !== undefined && !draft.manual.includes(id) ? [...draft.manual,id] : draft.manual;
  return {...draft, orders, manual};
}

export function toggleDraft(draft: Draft, id: string): Draft {
  const team = draft.team.includes(id) ? draft.team.filter(i => i !== id) : [...draft.team,id];
  return {...draft, team};
}

/** 面板内复用当前快照；外部调用按最新战局逐个复核，不需要排序。 */
export function draftIssue(s: Campaign, target: string, draft: Draft, m = indexRoster(s,target)) {
  if (s.cities[target]?.owner !== 'neutral') return '目标已被攻克，请返回地图';
  const {origins,byId} = m;
  if (!origins.length) return '须先攻克相邻城池';
  if (!draft.team.length) return m.rows.length ? '请勾选出征武将' : '请先在酒馆招募武将';
  let sent = 0;
  for (const id of draft.team) {
    const g = s.heroes[id], order = draft.orders[id], row = byId.get(id);
    if (!g) return `${heroName(s.roster,id)}已解雇，请移除失效勾选`;
    if (!row || !available(g) || g.currentCityId !== 'home') return `${heroName(s.roster,id)}未在家待命，请取消勾选`;
    if (order?.hero !== id) return '出征草案失效，请重新勾选';
    const {from,count} = order;
    if (from ? !origins.includes(from) : origins.length > 1) return `请为${heroName(s.roster,id)}选择入口`;
    const {limit} = row;
    if (!Number.isInteger(count) || count < 1 || count > limit) return `${heroName(s.roster,id)}带兵数须为 1 至 ${limit} 的整数`;
    sent += count;
  }
  return sent > s.wallet.troops ? '预备兵不足，请重新配兵' : '';
}
