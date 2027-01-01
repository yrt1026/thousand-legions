import { buildCityEntrances, fieldLayout, isInside, samePos } from '../engine/combat/battleGrid';
import { getNeighborCities } from '../engine/map/pathfinding';
import type { GridPos, BattleTurnEvent, BattleEntranceZone, SkillGrowth, SkillContributions } from '../types/combat';
import { activeSkill, flags, grownFive } from './economy';
import { goalName } from './goals';
import { saveRelease, transact, type SaveRow } from './profileStore';
import type { Values } from './params';
import { names, normal, special, bases, slots } from './gear.params';
import { gemKeys } from './gear';
import { validateMarket } from './market';
import { newGameOnly, parametersFor, validateRules } from './rules';
import { instanceId, instanceName, templateId } from './heroIdentity';
import { validateRoster } from './roster';
import { finalStat, growthAxis } from './skillGrowth';
import { validateTavern } from './tavern';
import { openingIssue } from './tavern.params';
import { cityNames, gateName, outerTiers } from './world.params';
import { cycleRules } from './cycle';
import { validateStrategy } from './strategy';
import type { Affix, Campaign, Gear, GearMods, Wallet } from './types';
import { freezeRoster, newRunId, roundDays } from './world';
import { battleOrder } from './worldMap';
import { validGateLinks } from './worldRoads';
import { validateCombatStatus } from './combatStatus';

const projectId = `wangchao-bayu-v2-m${saveRelease}`;
const formatVersion = 1;

const city = (s: Campaign, id: string) => text(id) && Object.hasOwn(s.cities, id);
const attributes = ['bravery', 'intellect', 'toughness', 'agility'] as const;
const modifierKeys: (keyof GearMods)[] = [...attributes, 'leadership','capacity','grain', ...normal, ...special];
const record = (v: unknown) => !!v && typeof v === 'object' && !Array.isArray(v);
const text = (v: unknown) => typeof v === 'string' && v.length > 0;
const count = (n: number) => Number.isSafeInteger(n) && n >= 0;
const rng = (n: number) => count(n) && n <= 0xffffffff;
const troop = (id: string) => text(id) && /^(infantry|cavalry|archer)_1$/.test(id);
const preference = (v: string) => ['nearest', 'highest_troops', 'lowest_troops', 'highest_attack'].includes(v);
const distinct = (ids: string[]) => new Set(ids).size === ids.length;
const wallet = (w: Wallet) => record(w) && [w.gold, w.troops, w.grain].every(count);
const validGoals = (keys?: string[]) => Array.isArray(keys) && distinct(keys) && keys.every(goalName);
const delta = (w: Wallet) => record(w) && [w.gold, w.troops, w.grain].every(Number.isSafeInteger);

function check(valid: unknown, section: string): asserts valid {
  if (!valid) throw new Error(`M7 存档损坏：${section}无效`);
}

function validateParams(s: Campaign, values: unknown, source: string) {
  const errors = validateRules(values, s.roster);
  if (errors.length) throw new Error(`M7 存档损坏：${source}参数无效\n${errors.join('\n')}`);
  const rules = values as Values;
  const parameters = parametersFor(s.roster, s.trial ? rules : undefined);
  check(s.trial || (Object.keys(rules).length === parameters.length && parameters.every(p => rules[p.key] === p.value)), `${source}正式档含试调参数`);
  if (rules !== s.rules) check(parameters.every(p => !newGameOnly(p) || rules[p.key] === s.rules[p.key]), '战场新局参数');
}

function affix(a: Affix, pool: readonly string[]) {
  return pool.includes(a?.key) && count(a.value);
}

function gear(s: Campaign, g: Gear) {
  if (!text(g?.id) || !slots.includes(g.slot) || !text(g.source) || !text(g.city) ||
      !count(g.h!) || typeof g.locked !== 'boolean' || !Array.isArray(g.sockets) ||
      !g.sockets.every(x => x === null || (gemKeys.includes(x?.key) && count(x.level) && x.level > 0)) ||
      !Array.isArray(g.normal) || !Array.isArray(g.special) || !g.base) return false;
  if (g.city === 'home') return false;
  if (!names[g.slot].includes(g.name) || !count(g.material) || !g.material ||
      !count(g.quality) || g.quality < 1 || g.quality > 5 || !affix(g.base,bases[g.slot]) || !g.base.value ||
      !g.normal.every(a => affix(a,normal)) || !g.special.every(a => affix(a,special) && a.value === 1) ||
      !distinct(g.special.map(a => a.key))) return false;
  // 试调不按新件参数追溯已生成物；普通词条允许同名。
  const v = s.rules, q = g.quality;
  return !!s.trial || (g.normal.length === v[`gear.normal.${q}`] && g.sockets.length === v[`gear.sockets.${q}`] &&
    g.special.length >= v[`gear.special.${q}.min`] && g.special.length <= v[`gear.special.${q}.max`] &&
    g.base.value >= v['gear.base.min'] * g.material && g.base.value <= v['gear.base.max'] * g.material &&
    g.normal.every(a => a.value >= v[`gear.${a.key}.min`] && a.value <= v[`gear.${a.key}.max`]));
}

function validateWorld(s: Campaign) {
  const scaled = cycleRules(s.rules,s.cycle);
  const ids = Object.keys(s.cities);
  const { home, LY } = s.cities;
  check(ids.length >= s.rules['map.cities.min'] && ids.length <= s.rules['map.cities.max'] && ids[0] === 'home' &&
    home?.owner === 'player' && home.layer === 0 && home.tier === 0 &&
    LY?.kind === 'luoyang' && LY.tier === 7 && LY.layer >= 1, '地图');
  check(ids.every((id, i) => {
    const c = s.cities[id];
    const g = c?.guards;
    const guards = id === 'home' || (g && count(g.teams) && g.teams >= scaled[`guard.${c.tier}.teams.min`] &&
      g.teams <= scaled[`guard.${c.tier}.teams.max`] && c.cityDefenseBonusPct === scaled[`guard.${c.tier}.defense`] &&
      count(g.total) && Array.isArray(g.byType) &&
      g.byType.length === 3 && g.byType.every(count) && g.byType.reduce((sum,n) => sum+n,0) === g.teams &&
      [g.minAtk,g.maxAtk,g.minDef,g.maxDef].every(count) && g.minAtk <= g.maxAtk && g.minDef <= g.maxDef &&
      (c.garrisonUnits.length ? c.garrisonUnits.length === g.teams && distinct(c.garrisonUnits.map(u => u.id))
        : !c.lastBattleSnapshot || c.firstCleared));
    return guards && c?.id === id && text(id) && !(id in Object.prototype) &&
      (c.gate === undefined || (c.gate === true && c.tier === 4)) && c.name === (c.gate ? gateName : cityNames[c.tier]) &&
      c.kind === (id === 'home' ? 'capital' : id === 'LY' ? 'luoyang' : 'inner') &&
      count(c.layer) && (!i || (c.layer > 0 && c.layer >= s.cities[ids[i - 1]].layer)) &&
      c.strong === (id !== 'LY' && c.tier >= s.rules['map.strongTier']) && count(c.tier) && (id === 'home' || id === 'LY' || (c.tier >= 1 && c.tier <= 6)) &&
      ['player', 'neutral'].includes(c.owner) && c.firstCleared === (c.owner === 'player') &&
      [c.x, c.y, c.cityDefenseBonusPct, c.domestic?.traffic].every(Number.isFinite) &&
      Array.isArray(c.garrisonUnits) && c.garrisonUnits.every(g => text(g?.id) && troop(g.troopTypeId) &&
        [g.stats?.bravery, g.stats?.toughness, g.stats?.agility, g.monsterLevel].every(Number.isFinite) &&
        count(g.count) && count(g.maxCount) && g.count <= g.maxCount &&
        (g.xpSpent === undefined || (count(g.xpSpent) && g.xpSpent <= g.maxCount))) &&
      (c.lastBattleSnapshot === null || c.lastBattleSnapshot?.cityId === id);
  }) && new Set(ids.map(id => s.cities[id].tier)).size === 8, '城池或守军');

  // 每城有上一层来路且没有跳层边，故能回溯至国都；横路不能掩盖断路。
  const neighbors = new Map(ids.map(id => [id, new Set<string>()]));
  check(Array.isArray(s.roads), '道路');
  for (const r of s.roads) {
    const a = neighbors.get(r?.from), b = neighbors.get(r?.to);
    check(text(r?.id) && a && b && a !== b && !a.has(r.to) && [2, 3, 4, 5].includes(r.baseDistance) &&
      Math.abs(s.cities[r.from].layer - s.cities[r.to].layer) <= 1, '道路');
    a.add(r.to);
    b.add(r.from);
  }
  check(distinct(s.roads.map(r => r.id)), '道路');
  for (const [id, links] of neighbors) {
    check(links.size >= s.rules['map.roads.min'] && links.size <= s.rules['map.roads.max'] && (id === 'home' || [...links].some(n => s.cities[n].layer === s.cities[id].layer - 1)), '来路');
  }
  validateZones(s,neighbors);
}

// 上面的来路校验已证实 layer 为最短距离。前三级逐级、第四层全是关隘，
// 因此只需再证明关隘入口均摊、外侧互异落点，以及不借道关隘或 BOSS 的外圈连通性。
function validateZones(s:Campaign, neighbors:Map<string,Set<string>>) {
  const cities = Object.values(s.cities), v = s.rules;
  const links = (id:string) => [...neighbors.get(id)!].map(i=>s.cities[i]);
  const outer = new Set(cities.filter(c=>c.layer>4 && c.id!=='LY').map(c=>c.id));
  const gates = cities.filter(c=>c.gate);
  check(cities.every(c=>c.layer<4 ? c.tier===c.layer : c.layer===4 ? c.gate : !c.gate && c.tier>=4) &&
    gates.length===v['map.gates'] && outerTiers.every(t=>cities.some(c=>c.tier===t && outer.has(c.id))), '地图分区或关隘');
  for (const t of [1,2,3]) {
    const group = cities.filter(c=>c.tier===t);
    check(group.length===v[`map.inner.${t}`] && (t===3 || group.every(c=>links(c.id).some(b=>b.tier===t+1))), '内圈分区');
  }
  check(validGateLinks(s,neighbors),'关隘出入口');
  const connected = (start:string,allowed:(id:string)=>boolean) => {
    const seen = new Set([start]);
    for (const id of seen) for (const n of neighbors.get(id)!) if (allowed(n)) seen.add(n);
    return seen;
  };
  check(connected([...outer][0],id=>outer.has(id)).size===outer.size, '外圈连通');
  const approaches = connected('LY',id=>id!=='home');
  check(links('home').filter(c=>approaches.has(c.id)).length>=2 &&
    cities.filter(c=>links(c.id).filter(b=>b.layer<c.layer).length>=2).length>=2, '首路或合攻');
}

// 每个已结束世界还有一座 BOSS 城；只计入本局汇总，不重复发奖或计入军略。
const pastCities = (s: Pick<Campaign,'cycle' | 'clearedBefore'>) => s.clearedBefore + (s.cycle - 1);

export function rewardPreview(s: Pick<Campaign,'cities' | 'cycle' | 'clearedBefore'>) {
  const cities = pastCities(s) + Object.values(s.cities).filter(c => c.id !== 'home' && c.firstCleared).length;
  return { cities };
}

function validateSettlement(s: Campaign) {
  const cleared = s.reports.filter(r => r.reward !== null).map(r => r.city);
  // 洛阳也发首破奖励，战报须与本周目已破城池一一对应。
  const currentCleared = new Set(Object.values(s.cities)
    .filter(c => c.id !== 'home' && c.firstCleared).map(c => c.id));
  const reward = rewardPreview(s);
  const cost = s.abandonedCosts;
  check(s.abandoned.length ? s.outcome && !Object.keys(s.battles).length && distinct(s.abandoned) &&
    s.abandoned.every(id => s.cities[id].owner === 'neutral' && !s.cities[id].hasBattleAlert) &&
    cost && count(cost.lost) && count(cost.grain) : cost === undefined, '中止会战损耗');
  // resolveDue 要先结清同刻旧战；后序城断粮会在洛阳已破、国势尚未判定时暂停。
  // validateBattles 已核对该城待执行的行动、轮次游标和到期时间。
  const order = s.alert && battleOrder(s);
  const settledBoss = s.cities.LY.lastBattleSnapshot?.recordedDay === s.day &&
    s.reports.some(r => r.city === 'LY' && r.result === 'win' && r.day === s.day && r.summary.day === s.day);
  const awaiting = s.outcome === null && s.alert !== null && order !== null && settledBoss &&
    order.indexOf(s.alert.city) > order.indexOf('LY');
  check(!s.cyclePending || (s.outcome === null && s.alert === null && settledBoss), '周目待选');
  check(distinct(cleared) && cleared.length === currentCleared.size && cleared.every(id => currentCleared.has(id)) &&
    (s.outcome === 'victory' || s.cyclePending || awaiting) === s.cities.LY.firstCleared, '首破战报或 BOSS城胜负');
  const r = s.receipt;
  if (r !== undefined) check(s.outcome && record(r) && Object.keys(r).length === 1 &&
    count(r.cities) && r.cities === reward.cities, '终局记录');
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

type Identity = Pick<Campaign['heroes'][string], 'id' | 'templateId' | 'name'>;

// 每个获得过的编号恰好在「在册」和「已解雇」之一。按获得顺序验号，
// 不按剩余人数补号，也不用当前曲线倒推历次升级成本。
function validateHistory(s: Campaign) {
  check(record(s.heroes) && record(s.dismissed) && Array.isArray(s.hired), '武将或招募历史');
  const acquired = s.hired;
  const owned = Object.keys(s.heroes).length;
  check(owned + Object.keys(s.dismissed).length === acquired.length && (!acquired.length || owned > 0), '招募或解雇人数');
  if (!acquired.length) {
    check(s.cycle === 1 && !s.marchSerial && !s.reports.length && !Object.keys(s.battles).length &&
      !s.sharedXP && !s.abandoned.length && (s.outcome === null || s.outcome === 'abandon'), '首购前战绩');
    check(!openingIssue(s.rules,s.wallet), '首购前军资');
  }
  const serials = new Map<string,number>(), history = new Map<string,Identity>();
  for (const id of acquired) {
    check(text(id), '武将编号');
    const template = templateId(id), n = (serials.get(template) ?? 0) + 1;
    check(Object.hasOwn(s.roster,template) && id === instanceId(template,n), '武将招募序号');
    serials.set(template,n);
    const active = Object.hasOwn(s.heroes,id);
    check(active !== Object.hasOwn(s.dismissed,id) && (!active || s.heroes[id]?.templateId === template), '武将身份或解雇记录');
    const g = active ? s.heroes[id] : s.dismissed[id];
    check(record(g) && !('quality' in g) && !('grade' in g) && count(g.level) && g.level > 0 && count(g.exp) && count(g.levelXP) &&
      (g.level === 1 ? g.levelXP === 0 : g.levelXP >= g.level - 1) && count(g.levelXP + g.exp), '武将经验投入');
    history.set(id,{ id, templateId:template, name:instanceName(s.roster,id) });
  }
  return history;
}

// 余数可能在试调调低门槛后超过下点需求，须保留到下次有效实损。
const progress = (p: SkillGrowth) => record(p) && count(p.points) && count(p.remainder);
const contributions = (line: SkillContributions) =>
  [line.growthPoints,line.growthLoss,line.recruits,line.segments,line.pursuits].every(n => n === undefined || count(n));

function validateHeroFields(s: Campaign) {
  check(record(s.heroes), '武将');
  const order = s.heroOrder;
  if (order !== undefined) {
    check(Array.isArray(order), '武将排名');
    const ids = Object.keys(s.heroes), ranked = new Set(order);
    check(order.length === ids.length && ids.every(id => ranked.has(id)), '武将排名');
  }
  for (const g of Object.values(s.heroes)) {
    if (g?.skillGrowth !== undefined) {
      check(growthAxis(g.templateId) && progress(g.skillGrowth), '武将技能成长');
    }
    const locks = g?.slotLocks;
    if (locks === undefined) continue;
    check(record(locks) && Object.entries(locks).every(([key, value]) =>
      value === true && slots.some(slot => slot === key && text(g.equipmentIds?.[slot]))), '武将部位锁');
  }
  check(record(s.dismissed) && Object.values(s.dismissed).every(g => record(g) && !Object.hasOwn(g,'slotLocks')), '解雇武将部位锁');
  check(Object.values(s.dismissed).every(g => !Object.hasOwn(g,'skillGrowth')), '解雇武将技能成长');
}

// 只校验，不补默认值、不重新造图或重跑结算。恢复和落盘使用同一边界。
function validate(s: Campaign) {
  check(record(s) && text(s.runId) && text(s.seed) && rng(s.rng) && Number.isFinite(s.day) && s.day >= 1 &&
    wallet(s.wallet) && !('tech' in s) && !('learned' in s) && Array.isArray(s.exchanges) && s.exchanges.every(delta) &&
    [null, 'victory', 'defeat', 'abandon'].includes(s.outcome) && record(s.cities) &&
    Array.isArray(s.abandoned) && s.abandoned.every(id => city(s, id)), '战役');
  check(s.trial === undefined || (typeof s.trial === 'string' && s.trial.trim()), '试调方案名');
  check(record(s.roster) && !validateRoster(s.roster).length, '武将名册');
  validateParams(s, s.rules, '战役');
  const serial = s.marchSerial === undefined ? 0 : s.marchSerial;
  check(count(s.cycle) && s.cycle > 0 && count(s.clearedBefore) && typeof s.cyclePending === 'boolean' &&
    s.clearedBefore <= (s.cycle - 1) * (s.rules['map.cities.max'] - 2) &&
    count(serial) && serial >= pastCities(s), '周目与累计首破');
  check((s.cycle === 1) === (s.clearedBefore === 0), '周目累计首破');
  const ordinaryCleared = Object.values(s.cities).filter(c => c.id !== 'home' && c.id !== 'LY' && c.firstCleared).length;
  check(ordinaryCleared <= (s.rules['map.cities.max'] - 2) &&
    (s.cyclePending ? s.cities.LY.firstCleared : true), '当前周目首破');
  check(!('marches' in s) || (Array.isArray(s.marches) && !s.marches.length), '旧队列');
  check(validGoals(s.goals ?? []), '本局战绩');
  check(['levels','bonus','preparation','growth','goalHistory'].every(k => !(k in s)), '版本字段');
  validateWorld(s);
  if (s.trial !== undefined || s.trialPlan !== undefined) check(s.trial && s.trialPlan?.name === s.trial &&
    !validateRules(s.trialPlan.values, s.roster).length && parametersFor(s.roster).every(p =>
      newGameOnly(p) || s.trialPlan!.values[p.key] === s.rules[p.key]), '试调方案');

  const history = validateHistory(s);
  validateHeroFields(s);
  check(Array.isArray(s.gear) && distinct(s.gear.map(g => g.id)) &&
    s.gear.every(g => g.soldGold === undefined && gear(s,g)), '装备');
  validateMarket(s);
  if (s.market) {
    check(s.market.slots.every(p => p?.kind !== 'gear' || gear(s,p.item)), '神秘商店装备');
  }
  check(s.sharedXP !== undefined && count(Math.round(s.sharedXP * 100)) &&
    Math.round(s.sharedXP * 100) / 100 === s.sharedXP, '共享经验');
  check(s.watchPaused === undefined || typeof s.watchPaused === 'boolean', '观战暂停状态');
  if (s.view !== undefined) {
    type View = NonNullable<Campaign['view']>;
    const bookmark = (v: Partial<View>) => record(v) &&
      (v.rate === undefined || [0,1,2,4,8].includes(v.rate)) &&
      (v.progress === undefined || (Number.isFinite(v.progress) && v.progress >= 0 && v.progress <= 1)) &&
      (v.selected === undefined || typeof v.selected === 'string') &&
      [v.round,v.focus].every(n => n === undefined || count(n)) &&
      (v.zoom === undefined || (Number.isFinite(v.zoom) && v.zoom > 0)) &&
      (v.center === undefined || [v.center?.col,v.center?.row].every(Number.isFinite));
    const lens = (v: View) => bookmark(v) && ['auto','free','watch'].includes(v.mode) &&
      Array.isArray(v.ids) && distinct(v.ids) && v.ids.every(id => history.has(id));
    check(lens(s.view) && s.view.ids.every(id => Object.hasOwn(s.heroes,id)) &&
      [s.view.scene,s.view.battle].every(id=>id === undefined || text(id)) &&
      !('replays' in s.view) && (s.view.fields === undefined ||
        (record(s.view.fields) && Object.values(s.view.fields).every(bookmark))), '观战设置');
  }
  const inventory = new Map(s.gear.map(g => [g.id, g]));
  const worn = new Set<string>();
  for (const [id, g] of Object.entries(s.heroes)) {
    check(g.id === id && g.currentCityId === 'home' &&
      ['idle', 'battling', 'injured'].includes(g.status) && record(g.stats) &&
      attributes.every(k => Number.isFinite(g.stats[k])) && preference(g.targetPreference) &&
      count(g.troopCount) && (g.troopTypeId === null || troop(g.troopTypeId)) &&
      count(g.battlesFought) &&
      Number.isFinite(g.injuryDaysRemaining) && record(g.equipmentIds), '武将');
    const d = s.roster[g.templateId];
    const bare = grownFive(d, g.level, s.rules);
    check(g.name === history.get(id)!.name &&
      g.generalClass === d.skill.troop && g.skillId === activeSkill(d) &&
      g.promotionTier === 0 && g.skillLevel === 1 && g.stars === 1 &&
      bare.leadership === g.leadership && attributes.every(k => bare[k] === g.stats[k]), '武将定义、技能或成长');
    for (const slot of slots) {
      const item = g.equipmentIds[slot];
      if (item === null) continue;
      check(!worn.has(item) && inventory.get(item)?.slot === slot, '穿戴');
      worn.add(item);
    }
  }
  try { validateStrategy(s); } catch { throw new Error('M7 存档损坏：军略选项、刷新或随机状态无效'); }
  try { validateTavern(s); } catch { throw new Error('M7 存档损坏：酒馆候选、锁定、进度或随机状态无效'); }
  validateBattles(s);
  validateReports(s, inventory, history);
  validateSettlement(s);
  // 战后仍要保留序号：下次出征不能重复使用既有战报 ID 与随机流。
  check(serial >= pastCities(s) + Object.keys(s.battles).length + s.abandoned.length + s.reports.length, '出征序号');
}

// 已强化、镶嵌或锁售的装备仍须与战报里的原始掉落一致。
function sameDrop(item: Gear, stored: Gear) {
  return stored.city === item.city && stored.name === item.name && stored.slot === item.slot &&
    stored.material === item.material && stored.quality === item.quality &&
    same(stored.base,item.base) && same(stored.normal,item.normal) && same(stored.special,item.special);
}

type Participants = Map<string, Identity>;

function validateReports(s: Campaign, inventory: Map<string, Gear>, history: Map<string,Identity>) {
  check(Array.isArray(s.reports), '战报');
  const latest = new Set<string>();
  const limits = new Map<string,Map<string,number>>();
  for (const r of s.reports) {
    check(text(r?.id) && city(s, r.city) && ['win', 'loss', 'retreat', 'timeout'].includes(r.result) &&
      (r.strategyLog === undefined || (Array.isArray(r.strategyLog) && r.strategyLog.every(text))) &&
      (r.strategyGranted === undefined || typeof r.strategyGranted === 'boolean') &&
      (r.strategyGrantCount === undefined || (count(r.strategyGrantCount) &&
        (s.trial || r.strategyGrantCount <= s.rules['strategy.grant']) &&
        r.strategyGranted === (r.strategyGrantCount > 0))) &&
      (!r.strategyGranted || (r.result === 'win' && r.reward !== null && r.city !== 'home' && r.city !== 'LY')) &&
      Number.isFinite(r.day) && count(r.rounds) && Array.isArray(r.exchanges) && r.exchanges.every(delta), '战报');
    check((r.reward === null ? r.result !== 'win' : r.result === 'win' && wallet(r.reward) && s.cities[r.city].firstCleared) &&
      Array.isArray(r.drops) && r.drops.every(g => gear(s,g) &&
        (g.soldGold !== undefined ? count(g.soldGold) && !inventory.has(g.id) : !inventory.has(g.id) || sameDrop(g,inventory.get(g.id)!))), '战报掉落');
    check(validGoals(r.goals ?? []) && [r.killGold,r.firstGold,r.supply,r.autoGold,r.destroyed,r.tickets,r.reinforcements,r.remainingTeams]
      .every(n => n === undefined || count(n)) && (r.sharedXP === undefined || (Number.isFinite(r.sharedXP) && r.sharedXP >= 0)) &&
      (r.gems === undefined || (Array.isArray(r.gems) && r.gems.every(g => gemKeys.includes(g.key) && count(g.level) && g.level && count(g.count)))), '战报收益');
    check(Array.isArray(r.lines) && r.lines.every(l => history.has(l?.hero) && troop(l.troop) &&
      [l.sent, l.lost, l.kills, l.xp, l.before, l.after, l.grain, l.seized, l.converted].every(count) &&
      Number.isFinite(l.damage) && Number.isFinite(l.reflected) && contributions(l) &&
      [l.actions,l.healed,l.drained,l.decay].every(n => n === undefined || count(n)) &&
      (l.effects === undefined || (Array.isArray(l.effects) && l.effects.every(text)))), '战报明细');
    const summary = r.summary;
    // 离场清除的是超过生成兵数 C 的部分，残兵复攻时本次入场数可能小于 C。
    if (!limits.has(r.city)) limits.set(r.city,new Map(s.cities[r.city].garrisonUnits.map(g=>[`def_${g.id}`,g.maxCount])));
    const cap = limits.get(r.city)!;
    check(summary?.id === r.id && summary.cityId === r.city && summary.rounds === r.rounds && summary.day === r.day &&
      !('replay' in summary) &&
      summary.victory === (r.result === 'win') && Array.isArray(summary.unitStats) &&
      summary.unitStats.every(u => text(u?.uid) && count(u.initialCount) && count(u.remainingCount) &&
        (u.side === 'attacker' || (u.side === 'defender' && u.remainingCount <= (cap.get(u.uid) ?? 0)))), '战报汇总');
    // 汇总按击杀数排序，明细按到场顺序；同一人单撤再入会留下多条记录。
    const participants: Participants = new Map();
    const deployments: string[] = [];
    for (const u of summary.unitStats) {
      if (u.side !== 'attacker') continue;
      const identity = u.generalId && history.get(u.generalId);
      check(identity && u.name === identity.name && !participants.has(u.uid), '战报武将身份');
      participants.set(u.uid, identity);
      deployments.push(`${identity.id}:${u.category}_${u.tier}:${u.initialCount}`);
    }
    check(same(deployments.sort(), r.lines.map(l => `${l.hero}:${l.troop}:${l.sent}`).sort()), '战报明细归属');
    // 战报从新到旧排列。同城复攻可能改尺寸，末轮快照只对应其中最新一场。
    if (!latest.has(r.city)) {
      latest.add(r.city);
      const snap = s.cities[r.city].lastBattleSnapshot;
      check(snap && snap.totalRounds === r.rounds && snap.recordedDay === r.day && field(s,r.city,snap) &&
        Array.isArray(snap.survivingDefenders) && snap.survivingDefenders.every(u =>
          troop(u?.troopTypeId) && count(u.remainingCount) && u.maxCount === cap.get(u.uid) &&
          u.remainingCount <= u.maxCount && inside(u.pos, snap)) &&
        snap.totalRemainingTroops === snap.survivingDefenders.reduce((n,u)=>n+u.remainingCount,0), '末轮快照');
    }
  }
  check(Object.values(s.cities).every(c => !c.lastBattleSnapshot || latest.has(c.id)), '末轮快照');
  check(distinct(s.reports.map(r => r.id)) && distinct(s.reports.flatMap(r => r.drops.map(g => g.id))), '战报编号或掉落');
}

type Grid = { cols: number; rows: number };
const inside = (p: GridPos, grid: Grid) => count(p?.col) && count(p.row) && isInside(p, grid.cols, grid.rows);

function sameEntrances(list: BattleEntranceZone[], expected: BattleEntranceZone[]) {
  return Array.isArray(list) && list.length === expected.length && expected.every((gate, i) => {
    const e = list[i];
    return e?.id === gate.id && e.fromCityId === gate.fromCityId && e.edge === gate.edge &&
      e.label === gate.label && e.fromCityName === gate.fromCityName && Array.isArray(e.tiles) &&
      e.tiles.length === gate.tiles.length && gate.tiles.every((p, j) => e.tiles[j] && samePos(p, e.tiles[j]));
  });
}

/** 在战按本场锁定值校验；城池快照自带尺寸和入口，不让当前试调改判已结束的战斗。 */
function field(s: Campaign, id: string, data: Grid & { entrances: BattleEntranceZone[] }, locked?: Campaign['rules']) {
  const { cols, rows, entrances } = data;
  const width = entrances?.[0]?.tiles?.length;
  if (!count(cols) || !cols || !count(rows) || !rows || !count(width) || !width || width >= cols) return false;
  const neighbors = getNeighborCities(s.cities,s.roads,id);
  if (locked) {
    const plan = fieldLayout(s.cities[id],neighbors,locked);
    return cols === plan.cols && rows === plan.rows && sameEntrances(entrances,plan.entrances);
  }
  const expected = buildCityEntrances(s.cities[id], neighbors, cols, rows, width, true);
  return expected.length > 0 && sameEntrances(entrances, expected);
}

function events(list: BattleTurnEvent[], grid: Grid, participants: Participants) {
  const pos = (p: GridPos) => inside(p, grid);
  return Array.isArray(list) && list.every(e => text(e?.actorUid) && text(e.actorName) && text(e.action) && text(e.message) &&
    (e.side !== 'attacker' || participants.get(e.actorUid!)?.name === e.actorName) &&
    (e.recruits === undefined || (count(e.recruits) && participants.get(e.actorUid!)?.templateId === 'G09')) &&
    (e.from === undefined || pos(e.from)) && (e.to === undefined || pos(e.to)) &&
    (e.path === undefined || (Array.isArray(e.path) && e.path.every(pos))) &&
    (e.areaCenter === undefined || pos(e.areaCenter)) &&
    (e.targetPositions === undefined || (Array.isArray(e.targetPositions) && e.targetPositions.every(pos))) &&
    (e.targetUids === undefined || (Array.isArray(e.targetUids) && e.targetUids.every(text))) &&
    (e.targetResults === undefined || (Array.isArray(e.targetResults) && e.targetResults.every(r => text(r?.uid)))));
}

type Battle = Campaign['battles'][string];
function validateBattleGrowth(u: Battle['units'][number], line: SkillContributions,
  hero: Campaign['heroes'][string], retired: boolean) {
  const { skillGrowth: p, growthInput: input } = u.stats;
  const axis = growthAxis(hero.templateId);
  check(contributions(line) && (u.recruits === undefined || count(u.recruits)) &&
    (u.recruits ?? 0) === (line.recruits ?? 0) && (!u.recruits || (axis === 'leadership' && u.category === 'infantry' &&
      u.initialCount + u.recruits <= u.stats.capacity!)), '战场技能战绩或新兵');
  if (!axis) {
    check(p === undefined && input === undefined && !line.growthLoss && !line.growthPoints, '战场技能成长');
    return;
  }
  // 叠加军略的百分比可能是小数。只用本次入场锁定值，不按战后升级或续调后的装备重算。
  check(p && progress(p) && p.points >= (line.growthPoints ?? 0) && input && record(input) && count(input.flat) &&
    Number.isFinite(input.percent) && input.percent >= 0 && u.stats[axis] === finalStat(input.flat,input.percent,p.points), '战场技能成长');
  if (!retired) check(p.points === (hero.skillGrowth?.points ?? 0) && p.remainder === (hero.skillGrowth?.remainder ?? 0), '战场与武将技能成长');
}

function validTactics(b: Battle, u: Battle['units'][number], attackers: Set<string>) {
  const t = u.tactics;
  if (t === undefined) return u.side === 'defender';
  if (!record(t)) return false;
  const known = (uid: string) => text(uid) && attackers.has(uid);
  const round = (n: number) => count(n) && n <= b.round;
  const hit = t.attackers;
  return [t.moved, t.firstSkill, t.rangedHit, t.emergency, t.aided, t.inspired].every(x => x === undefined || typeof x === 'boolean') &&
    [t.moveRound, t.hitRound, t.firstBasicRound].every(n => n === undefined || round(n)) &&
    [t.pursued, t.losses].every(n => n === undefined || count(n)) &&
    [t.assist, t.broken].every(mark => mark === undefined || (record(mark) && round(mark.round) && known(mark.uid))) &&
    (hit === undefined || (record(hit) && round(hit.round) && Array.isArray(hit.ids) && distinct(hit.ids) && hit.ids.every(known)));
}

function validateBattles(s: Campaign) {
  const a = s.alert;
  check(record(s.battles), '战场');
  check(a === null || (!s.outcome && city(s, a?.city) && text(a.uid) && count(a.need) &&
    s.battles[a.city]?.m1?.pending?.uid === a.uid), '断粮行动');
  const deployed = new Set<string>();
  for (const [id, b] of Object.entries(s.battles)) {
    check(city(s, id) && s.cities[id].owner === 'neutral' && b?.cityId === id && text(b.id) &&
      b.status === 'ongoing' && rng(b.rngState) && count(b.round) &&
      Number.isFinite(b.roundAccumulatorDays) && b.roundAccumulatorDays >= 0 && b.roundAccumulatorDays <= roundDays(b.m3Rules) &&
      b.exchangeStart !== undefined && count(b.exchangeStart) && b.exchangeStart <= s.exchanges.length &&
      Array.isArray(b.units) && Array.isArray(b.turnQueue) && count(b.turnCursor) &&
      b.turnCursor <= b.turnQueue.length && b.isLuoyang === (id === 'LY') &&
      field(s, id, b, b.m3Rules) &&
      record(b.m1?.units) && typeof b.m1?.warned === 'boolean', '战场');
    const m = b.m1!;
    validateParams(s,b.m3Rules,'战场');
    const { released = [] } = b as Battle & { released?: string[] };
    validateCombatStatus(b);
    const attackers = new Set(b.units.filter(u => u.side === 'attacker').map(u => u.uid));
    const roster = new Map(b.units.map(u => [u.uid,u]));
    const participants: Participants = new Map();
    for (const u of b.units) if (u.side === 'attacker') participants.set(u.uid, s.heroes[u.generalId]);
    check(events(b.events, b, participants) && events(b.recentEvents, b, participants), '战场行动');
    const guards = new Map(s.cities[id].garrisonUnits.map(g => [g.id,g]));
    // 仅留本轮事件。用轮初兵数核对本轮净变化，用累计击杀和实损限制跨轮吸血上限。
    const drain = b.m3Rules!['combat.defender.drain'];
    const opening = new Map<string,number>(), gained = new Map<string,number>();
    if (b.liveStart !== undefined) {
      check(Array.isArray(b.liveStart), '轮初队伍');
      for (const token of b.liveStart) {
        const u = b.units[token.index];
        check(count(token.index) && u && !opening.has(u.uid) && inside(token,b) && count(token.count) && token.count, '轮初队伍');
        opening.set(u.uid,token.count);
      }
    }
    if (drain > 0) for (const e of b.events) {
      for (const hit of e.targetResults ?? []) {
        check(count(hit.killed ?? 0), '战场实损');
        gained.set(hit.uid,(gained.get(hit.uid) ?? 0) - (hit.killed ?? 0));
      }
      if (e.side !== 'defender' || (!e.drained && !e.decay)) continue;
      check(count(e.decay ?? 0) && count(e.drained ?? 0) && (!e.drained ||
        ((e.action === 'attack' || e.action === 'counter') && count(e.killed!) &&
          e.drained === Math.floor(e.killed! * drain / 100))), '守军吸血');
      gained.set(e.actorUid,(gained.get(e.actorUid) ?? 0) + (e.drained ?? 0) - (e.decay ?? 0));
    }
    check(Array.isArray(released) && distinct(released) && released.every(uid => attackers.has(uid) && roster.get(uid)?.retreated), '单将撤退记录');
    const retired = new Set(released);
    check(Array.isArray(b.m3Chosen) && b.m3Chosen.length === s.strategy.chosen.length &&
      b.m3Chosen.every((id, i) => id === s.strategy.chosen[i]), '战场军略快照');
    for (const u of b.units) {
      check(text(u?.uid) && count(u.count) && count(u.initialCount) &&
        troop(u.troopTypeId) && u.troopTypeId === `${u.category}_1` && u.tier === 1 && validTactics(b, u, attackers) &&
        Number.isFinite(u.singleHp) && u.singleHp > 0 && record(u.stats) && attributes.every(k => Number.isFinite(u.stats[k])) &&
        Array.isArray(u.buffs) && u.buffs.every(buff => record(buff) && count(buff.turnsRemaining) &&
          (buff.shieldHp === undefined || (Number.isFinite(buff.shieldHp) && buff.shieldHp >= 0))) &&
        [u.alive, u.retreated, u.starved].every(v => typeof v === 'boolean') &&
        (u.waitingToEnter ? u.enteredOnRound === -1 && u.pos?.col === -1 && u.pos.row === -1 :
          count(u.enteredOnRound) && inside(u.pos, b)), '战场队伍');
      if (u.side === 'defender') {
        const team = u.garrisonTeamId && guards.get(u.garrisonTeamId);
        check(team && u.uid === `def_${team.id}` && team.count === u.initialCount && u.initialCount > 0 &&
          u.xpSpentBefore === team.xpSpent &&
          u.maxCount === team.maxCount && u.stats.capacity === team.maxCount && u.stats.baseline === team.maxCount &&
          (u.count <= u.initialCount || (s.trial && drain > 0 && u.alive && !u.retreated && !u.waitingToEnter &&
            count(u.totalDamageTaken) && count(u.totalKills) &&
            u.count <= u.initialCount + Math.floor(u.totalKills * drain / 100) - u.totalDamageTaken &&
            u.count === (b.round > 1 ? opening.get(u.uid) ?? 0 : u.initialCount) + (gained.get(u.uid) ?? 0))), '战场守军兵力');
        check(!u.stats.m4Hero && u.stats.skillId === null && u.stats.skillGrowth === undefined &&
          u.stats.growthInput === undefined && u.recruits === undefined, '守军技能');
        continue;
      }
      const line = m.units[u.uid];
      const g = s.heroes[u.generalId];
      check(u.side === 'attacker' && text(u.generalId) && Object.hasOwn(s.heroes, u.generalId) &&
        u.templateId === g.templateId && u.name === g.name && u.stats.id === g.id &&
        u.stats.templateId === g.templateId && u.stats.name === g.name, '战场武将身份');
      check((retired.has(u.uid) || (!deployed.has(g.id) && g.status === 'battling')) &&
        b.entrances.some(e => e.id === u.entranceId && e.fromCityId === u.originCityId &&
          s.cities[e.fromCityId]?.owner === 'player') && record(line) &&
        [line.grain, line.seized, line.converted, line.reflected, line.directKills].every(count) &&
        typeof line.wall === 'boolean' && !('tech' in line) &&
        (line.firstHitTaken === undefined || typeof line.firstHitTaken === 'boolean') &&
        Array.isArray(line.effects) && line.effects.every(text) &&
        record(line.mods) && modifierKeys.every(k => count(line.mods[k]!)), '队伍战绩');
      validateBattleGrowth(u,line,g,retired.has(u.uid));
      // 已撤出的将可能再次出征；先前会战的经验也可能在新战期间结清。
      // 入场快照不随此后升级、调参或带兵上限变化重算。
      check(count(u.stats.baseline!) && count(u.stats.capacity!) && u.initialCount <= u.stats.capacity! &&
        count(u.stats.level) && u.stats.level > 0 && u.stats.level <= g.level && same(u.stats.m4Hero,s.roster[g.templateId]) &&
        !line.wall, '战场武将定义或技能');
      if (retired.has(u.uid)) continue;
      const loadout = flags({ ...s, rules:b.m3Rules! },g.id,line.wall);
      check(modifierKeys.every(k => line.mods[k] === loadout.mods[k]), '战场锁定装备');
      deployed.add(g.id);
    }
    check(!('replayFrames' in b), '战场版本');
    // 高敏额外行动会重复同一编号；万队检查只建一次索引。
    check(roster.size === b.units.length && b.turnQueue.every(uid => roster.has(uid) && !roster.get(uid)?.waitingToEnter), '行动队列');
    const p = m.pending;
    if (p === null) {
      check(b.roundPhase === 'idle', '回合进度');
    } else {
      check(m.warned && p?.city === id && count(p.need) && p.need > 0 && b.roundPhase === 'acting' &&
        b.roundAccumulatorDays === roundDays(b.m3Rules) && b.turnQueue[b.turnCursor] === p.uid &&
        Object.hasOwn(m.units, p.uid) && (s.outcome || (a?.city === id && a.uid === p.uid && a.need === p.need)), '待执行行动');
    }
  }
  check(Object.values(s.heroes).every(g => (g.status === 'battling') === deployed.has(g.id)), '参战武将');
}

export function encode(s: Campaign): string {
  validate(s);
  return JSON.stringify({ projectId, formatVersion, release: saveRelease, trial: !!s.trial, payload:s });
}

export function decode(json: string): Campaign {
  let backup;
  try { backup = JSON.parse(json); } catch { throw new Error('无法解析 M7 存档，请选择完整的 JSON 备份'); }
  if (backup?.projectId !== projectId || backup.formatVersion !== formatVersion || backup.release !== saveRelease ||
      backup.trial !== !!backup.payload?.trial) {
    throw new Error(`仅支持带正确正式或试调标记的 M${saveRelease} 备份`);
  }
  return restore(backup.payload);
}

function restore(s: Campaign): Campaign {
  validate(s);
  freezeRoster(s.roster);
  // JSON 往返会拆开共享引用。校验一致后，让在途战场也沿用同一份冻结定义。
  for (const b of Object.values(s.battles)) {
    for (const u of b.units) if (u.side === 'attacker') u.stats.m4Hero = s.roster[u.templateId];
  }
  return s;
}

function key(slot: number, trial: boolean) {
  if (slot !== 0 || typeof trial !== 'boolean') throw new Error('仅支持当前自动存档');
  return { suffix: `${trial ? 'trial:' : ''}${slot}` };
}

type Profile = { trial: boolean; ids: string[]; current: Campaign | null };
function profile(trial: boolean, raw: SaveRow): Profile {
  if (raw === null) return { trial, ids: [], current: null };
  const p = JSON.parse(raw) as Profile;
  check(record(p) && Object.keys(p).sort().join(',') === 'current,ids,trial' && p.trial === trial &&
    Array.isArray(p.ids) && p.ids.every(text) && distinct(p.ids) &&
    (p.current === null ? !p.ids.length : !!p.current?.trial === trial && text(p.current?.runId) &&
      p.current.runId === p.ids.at(-1) && !!p.current.outcome === !!p.current.receipt), '战绩档案');
  return p;
}
function available(p: Profile) {
  if (p.current && !p.current.outcome) throw new Error(`${p.trial ? '试调' : '正式'}征战仍在途，请先继续并结束本局`);
}

function register(p: Profile, s: Campaign) {
  available(p);
  if (p.ids.includes(s.runId)) throw new Error('此局已登记，不能用历史存档重新开局');
  p.ids.push(s.runId);
  p.current = s;
}

export async function beginCampaign(s: Campaign, _legacy?: unknown): Promise<Campaign> {
  const next = restore(structuredClone(s)), trial = !!next.trial;
  if (next.cycle !== 1 || next.goals?.length || next.day !== 1 || next.outcome || next.receipt || next.marchSerial || next.hired.length || next.exchanges.length ||
      Object.keys(next.dismissed).length || next.sharedXP || Object.keys(next.heroes).length || next.gear.length ||
      !same(next.wallet,{gold:next.rules['start.gold'],troops:next.rules['start.troops'],grain:next.rules['start.grain']}) ||
      Object.values(next.cities).some(c => c.id !== 'home' && c.firstCleared)) throw new Error('已有进度不能注册为新局');
  // 连首日尚未出征的副本也不能沿用另一档的身份注册；只读交叉复核，不写另一档。
  const target = key(0, trial);
  return transact([target, key(0, !trial)], target, (raw, other) => {
    const opposite = profile(!trial, other);
    if (opposite.ids.includes(next.runId)) throw new Error('不能复用其他档案的战局身份');
    const p = profile(trial, raw);
    next.goals = [];
    register(p, next);
    return { result: next, write: JSON.stringify(p) };
  });
}

function unchangedStart(prior: Campaign, next: Campaign) {
  return parametersFor(next.roster, next.rules).every(p => !newGameOnly(p) || next.rules[p.key] === prior.rules[p.key]);
}

function registered(p: Profile, s: Campaign) {
  const prior = p.current;
  if (!prior || prior.runId !== s.runId) throw new Error('不是当前已登记的征战，旧备份不能覆盖当前档案');
  if (prior.seed !== s.seed || !same(prior.roster, s.roster) ||
      (p.trial && !unchangedStart(prior, s))) throw new Error('本局开局配置不符');
  if (prior.outcome && !s.outcome) throw new Error('本局已结算，不能恢复先前进度');
  // 旧备份及并行页面不能复活已退还经验的个体；从正式档复制试调也核对这一边界。
  check(Object.entries(prior.dismissed).every(([id,paid]) => same(paid,s.dismissed[id])), '解雇记录回退或变更');
  check(s.cycle >= prior.cycle && (s.cycle !== prior.cycle || !prior.cyclePending || s.cyclePending || !!s.outcome),
    '周目回退或待选被清除');
  return prior;
}

export async function beginTrial(s: Campaign, source: Campaign): Promise<Campaign> {
  validate(s);
  validate(source);
  // 同步核对完整进度；仅首个试调分支取得新身份。
  const continuing = !!source.trial;
  const json = JSON.stringify(s);
  if (!s.trial || !s.trialPlan || source.outcome || !unchangedStart(source, s) ||
      json !== JSON.stringify({ ...source, rules: s.rules, trial: s.trial, trialPlan: s.trialPlan })) {
    throw new Error('只能从当前未结束的征战复制试调，不可改写已有进度或开局配置');
  }
  const next: Campaign = JSON.parse(json);
  const target = key(0, true);
  return transact(continuing ? [target] : [target, key(0, false)], target, (raw, formal) => {
    const p = profile(true, raw);
    if (continuing) {
      registered(p, next);
      p.current = next;
    } else {
      const original = profile(false, formal);
      registered(original, next);
      next.runId = newRunId();
      if (original.ids.includes(next.runId)) throw new Error('试调身份重复，请重试');
      register(p, next);
    }
    const write = JSON.stringify(p);
    return { result: restore(next), write };
  });
}

export async function writeSave(slot: number, s: Campaign): Promise<void> {
  // 时钟原地推进，入队前取快照；队列内只操作该副本和事务中读到的档案。
  key(slot, !!s.trial);
  const next: Campaign = JSON.parse(encode(s)).payload;
  applySaveResult(s, await persist(next,transact));
}

// 仅用于已隔离的后台快照，在事务里核对最新的身份、周目和结局。
export function writeSnapshot(s: Campaign, transaction = transact) {
  validate(s);
  return persist(s,transaction);
}

async function persist(next: Campaign, transaction: typeof transact) {
  const trial = !!next.trial, target = key(0,trial);
  const receipt = await transaction([target], target, raw => {
    const p = profile(trial, raw);
    const prior = registered(p, next);
    if (prior.outcome) {
      // 只允许完全一致的幂等重试，不重新结算。
      if ((next.receipt && !same(next.receipt, prior.receipt)) || !same({ ...next, receipt: prior.receipt }, prior)) {
        throw new Error('本局已结算，不能替换结局');
      }
      return { result: prior.receipt };
    }
    if (next.receipt) throw new Error('未结算战局不能导入结算凭据');
    if (next.outcome) next.receipt = rewardPreview(next);
    p.current = next;
    return { result: next.receipt, write: JSON.stringify(p) };
  });
  return { receipt };
}

export type SaveResult = Awaited<ReturnType<typeof persist>>;
export function applySaveResult(s: Campaign, result: SaveResult) {
  if (result.receipt) s.receipt = result.receipt;
}

export async function readSave(slot: number, trial = false): Promise<Campaign | null> {
  const from = key(slot, trial);
  const raw = await transact([from], null, value => ({ result: value }));
  const { current } = profile(trial, raw);
  return current && restore(current);
}

/** @deprecated M7 只保留当前档案。 */
export async function deleteSave(_slot: number, _trial = false): Promise<void> {
  throw new Error('当前自动存档不可删除');
}
