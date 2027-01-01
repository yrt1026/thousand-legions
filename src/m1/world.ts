import { fieldLayout } from '../engine/combat/battleGrid';
import {
  buildLastBattleSnapshot, createCityBattleSession, deployArmyToBattle, retreatAllAttackers, retreatBattleUnit,
} from '../engine/combat/battleSession';
import { getNeighborCities } from '../engine/map/pathfinding';
import { SeededRNG } from '../engine/rng';
import { BATTLE_ROUND_DAYS } from '../types/combat';
import { fightRound, prepare, timedOut } from './combat';
import { worldSeed } from './cycle';
import { cap, checkDefeat, flags, initEconomy, settle, snapshot } from './economy';
import { recoverable, returnable, syncGrowth } from './skillGrowth';
import type { Values } from './params';
import { defaults, validateRules, type Scheme } from './rules';
import { isM78, ROSTER, validateRoster, type Roster } from './roster';
import { initTavern } from './tavern';
import { initMarket } from './market';
import { mark } from './goals';
import { clearDeparted } from './combatStatus';
import { clearedCount, initStrategy } from './strategy';
import type { Campaign, CampaignHero, March, Order, Preparation, Report } from './types';
import { battleOrder, buildWorld, ensureGuards, frontierOrigins } from './worldMap';

type Field = Campaign['battles'][string];

declare module './types' {
  interface Campaign { abandonedCosts?: {lost:number; grain:number} }
}

/** 名册是纯数据。新局先复制，读档直接冻结，均不改动开发侧的原记录。 */
export function freezeRoster(roster: Roster): Roster {
  function freezeTree(value: unknown) {
    if (!value || typeof value !== 'object' || Object.isFrozen(value)) return;
    Object.freeze(value);
    Object.values(value).forEach(freezeTree);
  }
  freezeTree(roster);
  return roster;
}

/** 不依赖种子或世界随机游标；局域网 HTTP 环境也可使用 getRandomValues。 */
export function newRunId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
}

export function startCampaign(seed: string, scheme?: Scheme, source?: Roster): Campaign;
/** @deprecated 仅为历史调用保留位置，忽略旧开局输入。 */
export function startCampaign(seed: string, p: Preparation, levels: unknown, scheme?: Scheme, source?: Roster): Campaign;
export function startCampaign(seed: string, input?: Scheme | Preparation, source?: unknown, scheme?: Scheme, legacySource?: Roster): Campaign {
  if (input && 'heroes' in input) return buildCampaign(seed, scheme, legacySource);
  return buildCampaign(seed, input, source as Roster | undefined);
}

/** 仅供旧引擎用例构造任意双将阵容；玩家开局必须经 startCampaign。 */
export function createCampaign(seed: string, first: string, second: string, scheme?: Scheme, source = ROSTER): Campaign {
  if (first === second) throw new Error('请选择两位不同的武将');
  return buildCampaign(seed, scheme, source, [first, second]);
}

function buildCampaign(seed: string, scheme?: Scheme, source: Roster = ROSTER, fixtures: string[] = []): Campaign {
  const issues = validateRoster(source);
  if (issues.length) throw new Error(issues.join('；'));
  const roster = freezeRoster(structuredClone(source));
  if (scheme && !scheme.name.trim()) throw new Error('试调方案名称不能为空');
  const rules = scheme ? { ...scheme.values } : defaults(roster);
  const errors = validateRules(rules, roster);
  if (errors.length) throw new Error(errors.join('；'));
  const economy = initEconomy({ heroes: fixtures, items: [] }, rules, roster);
  return {
    runId: newRunId(), cycle: 1, clearedBefore: 0, cyclePending: false,
    ...buildWorld(seed, undefined, rules), ...economy, day: 1, marches: [], battles: {},
    roster, tavern: initTavern(seed, roster, economy.hired, rules),
    market: initMarket(seed,rules), sharedXP: 0, goals: [],
    rules, strategy: initStrategy(seed), ...(scheme ? { trial: scheme.name, trialPlan: structuredClone(scheme) } : {}),
    alert: null, outcome: null, abandoned: [],
  };
}

function active(s: Campaign) {
  if (s.outcome) throw new Error('本局已结束');
  if (s.cyclePending) throw new Error('请先选择结束本局或继续下一周目');
}

function ready(s: Campaign, hero: string): CampaignHero {
  const g = s.heroes[hero];
  if (!g || g.status !== 'idle' || g.injuryDaysRemaining > 0) throw new Error('请选择待命武将');
  if (g.currentCityId !== 'home') throw new Error('只能从家出发');
  return g;
}

/** 预览新战用当前参数；已开战的增援只看该场入口，不能按续调后的尺寸重排。 */
export function campaignEntrances(s: Campaign, to: string) {
  if (s.battles[to]) return s.battles[to].entrances;
  const city = s.cities[to];
  if (!city) return [];
  return fieldLayout(city, getNeighborCities(s.cities, s.roads, to), s.rules).entrances;
}

export function entranceLabel(s: Campaign, to: string, from: string): string {
  return campaignEntrances(s, to).find(e => e.fromCityId === from)?.label ?? '';
}

/** @deprecated 仅供历史测试编译。 */
export function travelDays(_s: Campaign, _to: string, _order: Order): number { return 0; }
/** @deprecated 仅供历史测试编译。 */
export function transfer(_s: Campaign, _hero: string, _to: string): void { throw new Error('已取消调将'); }
/** @deprecated 仅供历史测试编译。 */
export function recall(_s: Campaign, _id: string): void { throw new Error('已取消途中召回'); }
/** @deprecated 仅供历史测试编译。 */
export function validTransferRoute(_s: Campaign, _m: March): boolean { return false; }

export function dispatch(s: Campaign, to: string, orders: Order[], _legacyTogether?: boolean): void {
  active(s);
  const city = s.cities[to];
  if (city?.owner !== 'neutral' || city.firstCleared) throw new Error('请选择未攻克的目标城池');
  if (!orders.length) throw new Error('请至少选择一名武将');
  const origins = frontierOrigins(s, to);
  if (!origins.length) throw new Error('只能出击与家相邻的城池');
  const current = s.battles[to];
  if (current && current.status !== 'ongoing') throw new Error('战斗已结束');
  const rules = current?.m3Rules ?? s.rules;
  const seen = new Set<string>();
  let total = 0;
  // 整批复核并锁定快照后才动驻军、余额与战场，增援沿用该场规则。
  const batch = orders.map((order, i) => {
    const { hero, troop, count, preference } = order;
    const g = ready(s, hero);
    if (seen.has(hero)) throw new Error('不可重复派遣同一武将');
    seen.add(hero);
    const from = order.from === undefined && origins.length === 1 ? origins[0] : order.from;
    if (!from || !origins.includes(from) || (current && !current.entrances.some(e => e.fromCityId === from && e.tiles.length))) {
      throw new Error(`请为${g.name}选择有效的战场入口`);
    }
    const limit = cap(g, s, rules);
    if (!Number.isInteger(count) || count < 1 || count > limit) throw new Error(`${g.name}带兵数须为 1 至 ${limit} 的整数`);
    if (order.wall !== undefined && typeof order.wall !== 'boolean') throw new Error('坚壁开关无效');
    // 兼容旧草稿；仅旧战增援保留开关。新战不能借旧命令免粮或停动。
    const wall = !isM78(rules) && order.wall === true;
    if (wall && (s.roster[g.templateId].skill.effect !== 'wall' || troop !== 'infantry_1')) {
      throw new Error('仅拥有坚壁技能的武将带步兵时可以开启坚壁');
    }
    if (preference !== undefined && !['nearest', 'highest_troops', 'lowest_troops', 'highest_attack'].includes(preference)) {
      throw new Error('索敌偏好无效');
    }
    total += count;
    const serial = (s.marchSerial ?? 0) + i + 1;
    const general = snapshot(s, { ...order, lockedCap: limit }, rules);
    return { g, from, general, troop, count, preference, wall, armyId: `army_${hero}_${serial}` };
  });
  if (total > s.wallet.troops) throw new Error('预备兵不足，请重新配兵');
  if (!current) {
    ensureGuards(s, to);
    const id = batch[0].armyId;
    s.battles[to] = createCityBattleSession({
      id: `battle_${to}_${id}`, day: s.day, city, m3Rules: rules, m3Chosen: s.strategy.chosen,
      neighbors: getNeighborCities(s.cities, s.roads, to),
      rngState: SeededRNG.fromState(s.rng).fork(id).getState(),
    });
    s.battles[to].exchangeStart = s.exchanges.length;
    city.hasBattleAlert = true;
  }
  const field = s.battles[to];
  s.wallet.troops -= total;
  s.marchSerial = (s.marchSerial ?? 0) + batch.length;
  for (const { g, from, general, troop, count, preference, wall, armyId } of batch) {
    g.status = 'battling';
    g.troopCount = count;
    g.troopTypeId = troop;
    g.targetPreference = preference ?? g.targetPreference;
    const unit = deployArmyToBattle(field, {
      armyId, originCityId: from, general, troopTypeId: troop, count, grainRemaining: 0,
      targetPreference: g.targetPreference,
    }, from);
    prepare(field, unit, flags(s, g.id, wall));
  }
  mark(s, 'dispatch');
}

function returnHome(s: Campaign, g: CampaignHero, survivors: number) {
  g.currentCityId = 'home';
  g.status = 'idle';
  g.troopCount = 0;
  g.troopTypeId = null;
  s.wallet.troops += survivors;
}

// 每游戏日 3 秒：微秒和 60/120/144 Hz 帧长均为整数刻。避免过细刻度
// 在长局日历（如第 100000 日）超出安全整数范围，导致快慢档跨日不一致。
const TICKS_PER_DAY = 108_000_000;
function time(n: number) {
  return Math.round(n * TICKS_PER_DAY) / TICKS_PER_DAY;
}

/** 与累计时间落到同一精度，避免剩余不足半刻却永远无法到期。 */
export function roundDays(rules?: Values): number {
  const days = rules?.['combat.roundDays'] ?? BATTLE_ROUND_DAYS;
  return Number.isFinite(days) && days > 0 ? Math.max(1 / TICKS_PER_DAY, time(days)) : BATTLE_ROUND_DAYS;
}

export function finish(s: Campaign): void {
  if (s.outcome) throw new Error('本局已结束');
  s.outcome = s.cities.LY.firstCleared ? 'victory' : 'abandon';
  s.cyclePending = false;
  s.abandoned = battleOrder(s).filter(id => s.battles[id]);
  // 未结战场只收兵并保留实际损耗，不发战利品、不生成战报，也不带着战场写终局档。
  if (s.abandoned.length) {
    let lost = 0, grain = 0;
    for (const id of s.abandoned) {
      const b = s.battles[id];
      for (const u of b.units) if (u.side === 'attacker') {
        lost += recoverable(u) - returnable(u);
        grain += b.m1?.units[u.uid]?.grain ?? 0;
      }
      releaseAttackers(s,b);
      s.cities[id].hasBattleAlert = false;
    }
    s.abandonedCosts = {lost, grain};
    s.battles = {};
  }
  delete s.view;
  delete s.watchPaused;
  s.alert = null;
}

/** 正常封场和跨图收兵共用；已单撤的武将可能已再次出征，不得改写其新状态。 */
function releaseAttackers(s: Campaign, b: Field, report?: Report) {
  if (!report) syncGrowth(s,b);
  const released = new Set(b.released);
  for (const u of b.units) {
    if (u.side !== 'attacker' || released.has(u.uid)) continue;
    const g = s.heroes[u.generalId];
    returnHome(s, g, returnable(u));
    if (u.count > 0) continue;
    const base = s.rules['recovery.injuryDays'];
    const days = s.strategy.chosen.includes('休整') ? time(base * s.rules['strategy.休整'] / 100) : base;
    g.status = 'injured';
    g.injuryDaysRemaining = days;
    if (report && days < base) (report.strategyLog ??= []).push(`休整 · ${g.name} 伤退缩短 ${time(base - days)} 日（${base}→${days}）`);
  }
}

export function nextCycle(s: Campaign): void {
  if (s.outcome || !s.cyclePending || !s.cities.LY.firstCleared) throw new Error('当前不可继续下一周目');
  const seed = s.seed, cycle = s.cycle + 1, clearedBefore = clearedCount(s);
  // 先生成再切换；未结束战场只收兵，不结算、不发奖、不跨图保留战报。
  const world = buildWorld(worldSeed(seed, cycle), undefined, s.rules, cycle);
  for (const b of Object.values(s.battles)) releaseAttackers(s, b);
  Object.assign(s, world, { seed, cycle, clearedBefore, cyclePending: false });
  s.battles = {};
  s.reports = [];
  s.abandoned = [];
  s.alert = null;
  delete s.view;
  delete s.watchPaused;
}

function complete(s: Campaign, id: string, reason: Report['result']) {
  const b: Field = s.battles[id], city = s.cities[id];
  const report = settle(s, b, reason);
  report.exchanges = s.exchanges.slice(b.exchangeStart ?? 0);
  s.reports.unshift(report);
  city.hasBattleAlert = false;
  city.lastBattleSnapshot = buildLastBattleSnapshot(b, s.day);
  const won = reason === 'win';
  if (won) {
    city.owner = 'player';
    city.firstCleared = true;
  }
  const teams = new Map(city.garrisonUnits.map(t => [t.id,t]));
  for (const u of b.units) {
    if (u.side !== 'defender') continue;
    const team = u.garrisonTeamId && teams.get(u.garrisonTeamId);
    if (!team) continue;
    if (u.totalDamageTaken > 0) {
      const spent = u.xpSpentBefore ?? (team.maxCount - u.initialCount);
      team.xpSpent = Math.min(team.maxCount, spent + u.totalDamageTaken);
    }
    team.count = u.count;
  }
  releaseAttackers(s, b, report);
  delete s.battles[id];
}

// undefined 表示无可用预取，null 表示已完成且无告警。
export type ConsumeRound = (field: Field) => Campaign['alert'] | undefined;

// 只预判到期顺序；不推进日历、扣粮或触碰战场。跨日和同刻采用与 advance 相同的精度和城序。
export function* dueRounds(s: Campaign, days: number): Generator<Field, undefined> {
  const left = time(days);
  if (!(left > 0) || !Number.isFinite(left)) return;
  const due = Object.values(s.battles).map(field => {
    const period = roundDays(field.m3Rules);
    return {field, period, at:time(period - field.roundAccumulatorDays)};
  }).filter(entry => entry.at <= left);
  if (due.length > 1) {
    const order = battleOrder(s);
    due.sort((a,b) => order.indexOf(a.field.cityId) - order.indexOf(b.field.cityId));
  }
  while (due.length) {
    const first = due.reduce((a,b) => a.at <= b.at ? a : b);
    if (first.at > left) break;
    yield first.field;
    first.at = time(first.at + first.period);
  }
}

// 仅完成整轮才扣除累计时间。告警时当前城以及同刻排在其后的城仍保留到期标记，
// 存档后无需补时间，继续或撤退都可以从断点完成整个同刻批次。
function resolveDue(s: Campaign, resumeCity?: string, consume?: ConsumeRound) {
  if (s.alert || s.outcome) return;
  const order = Object.values(s.battles).some(b => b.roundAccumulatorDays >= roundDays(b.m3Rules))
    ? battleOrder(s) : [];
  for (const id of order) {
    if (s.alert || s.outcome) return;
    const b = s.battles[id];
    if (!b || b.roundAccumulatorDays < roundDays(b.m3Rules)) continue;
    const alert = consume?.(b);
    s.alert = alert === undefined ? fightRound(b, s.wallet, resumeCity === id) : alert;
    // 轮中暂停也立即同步；终局由 settle 连同本场经验一起写回。
    if (b.status === 'ongoing') syncGrowth(s,b);
    if (s.alert) return;
    b.roundAccumulatorDays = 0;
    if (b.status === 'attacker_win') complete(s, id, 'win');
    else if (b.status === 'defender_win') complete(s, id, timedOut(b) ? 'timeout' : 'loss');
  }
  if (s.cities.LY.firstCleared) s.cyclePending = true;
  else checkDefeat(s);
}

export function continueSupply(s: Campaign): void {
  active(s);
  if (!s.alert) throw new Error('没有待处理的断粮行动');
  const { city } = s.alert;
  s.alert = null;
  resolveDue(s, city);
}

export function retreat(s: Campaign, city: string, uid?: string): void {
  active(s);
  const b: Field = s.battles[city];
  if (!b || b.status !== 'ongoing') throw new Error('此处没有进行中的战斗');
  if (uid === undefined) retreatAllAttackers(b);
  else {
    const unit = b.units.find(u => u.uid === uid && u.side === 'attacker');
    if (!unit || !retreatBattleUnit(b, uid)) {
      throw new Error('请选择仍在参战的己方部队');
    }
    if (b.status === 'ongoing') {
      const g = s.heroes[unit.generalId];
      syncGrowth(s,b);
      unit.count = returnable(unit);
      returnHome(s,g,unit.count);
      (b.released ??= []).push(uid);
    }
  }
  clearDeparted(b);
  const pending = s.alert?.city === city && (uid === undefined || uid === s.alert.uid);
  if (pending) s.alert = null;
  if (b.status !== 'ongoing') complete(s, city, 'retreat');
  resolveDue(s, pending ? city : undefined);
}

export function advance(s: Campaign, days: number, consume?: ConsumeRound): void {
  if (s.outcome || s.cyclePending || s.alert || !Number.isFinite(days) || days <= 0) return;
  const reports = s.reports.length;
  let left = time(days);
  while (left > 0 && !s.outcome && !s.cyclePending && !s.alert && s.reports.length === reports) {
    let dt = Math.min(left, 1 - (s.day % 1));
    const battles = Object.values(s.battles);
    for (const b of battles) dt = Math.min(dt, roundDays(b.m3Rules) - b.roundAccumulatorDays);
    for (const b of battles) b.roundAccumulatorDays = time(b.roundAccumulatorDays + dt);
    for (const g of Object.values(s.heroes)) {
      if (g.status !== 'injured') continue;
      g.injuryDaysRemaining = Math.max(0, time(g.injuryDaysRemaining - dt));
      if (!g.injuryDaysRemaining) g.status = 'idle';
    }
    left = time(left - dt);
    s.day = time(s.day + dt);
    resolveDue(s, undefined, consume);
  }
}
