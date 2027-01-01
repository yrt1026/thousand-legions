import type { Values } from './params';
import { economyDefaults } from './economy.params';
import { five, isM78, recommend, ROSTER, type HeroDef, type Roster } from './roster';
import { bareCapacity, finalStat, growthAxis, recoverable, returnable, syncGrowth } from './skillGrowth';
import { instanceId, instanceName, templateId } from './heroIdentity';
import { reserveIssue } from './opening';
import { setSlotLock } from './heroOrder';
import { onTavernClear, takeCandidate } from './tavern';
import { troop, troopIds } from './troops';
import { GENERAL_TEMPLATE_MAP } from '../data/generals';
import { buildCityBattleReport } from '../engine/combat/battleSession';
import type { BattleGeneralSnapshot, CityBattleSession } from '../types/combat';
import { cost, stats } from './combat';
import { grantStrategy, strategyRules } from './strategy';
import { mark } from './goals';
import { equipped, mods } from './gear';
import { creditLoot, rollLoot } from './loot';
import { liquidationGold } from './market';
import type { Campaign, CampaignHero, Gear, Line, Order, Preparation, Report, Wallet } from './types';

export { reward } from './loot';

export const HEROES = Object.keys(ROSTER);

type Economy = Pick<Campaign, 'wallet' | 'heroes' | 'hired' | 'dismissed' | 'gear' | 'reports' | 'exchanges'>;

/** 每次从名册重算；不应用旧调用传入的额外加成。 */
export function grownFive(d: HeroDef, level: number, v: Values, _power = 0) {
  return five(d, level, v);
}

export { bareCapacity };

/** 只有保留的主动技走旧引擎调度；不以武将编号或录入的技能编号反查模板。 */
export function activeSkill(d: HeroDef): BattleGeneralSnapshot['skillId'] {
  switch (d.skill.effect) {
    case 'heaven_thunder': case 'peerless': case 'roar': case 'hundred_paces': case 'green_sac':
      return d.skill.effect;
    default: return null;
  }
}

function newHero(template: string, rules: Values, roster: Roster, serial = 1): CampaignHero {
  if (!Object.hasOwn(roster, template)) throw new Error('本局不可选择此武将');
  const d = roster[template], id = instanceId(template, serial);
  const { leadership, ...stats } = grownFive(d, 1, rules);
  return {
    skillId: activeSkill(d), id, templateId: template, name: instanceName(roster, id), generalClass: d.skill.troop,
    // 只保留原快照中的四象元数据，不参与名册资格、成长或战斗。
    affinity: GENERAL_TEMPLATE_MAP[template]?.affinity ?? 'black_tortoise',
    level: 1, exp: 0, levelXP: 0, leadership, stats, stars: 1, promotionTier: 0, skillLevel: 1,
    washWeights: { bravery: 0, intellect: 0, toughness: 0, agility: 0 }, pendingWashStats: null,
    troopTypeId: null, troopCount: 0, carriedGrainTurns: 0, targetPreference: 'nearest',
    pills: { power: false, defense: false, vitality: false },
    equipmentIds: { weapon: null, armor: null, boots: null, mount: null, shoes: null },
    fiefId: null, currentCityId: 'home', injuryDaysRemaining: 0, status: 'idle',
    reincarnationStars: 0, bonusReincarnationPoints: 0, battlesFought: 0,
  } as CampaignHero;
}

export function initEconomy(p: Preparation, rules: Values, roster: Roster, _legacy?: unknown): Economy {
  return {
    wallet: {
      gold: rules['start.gold'], troops: rules['start.troops'], grain: rules['start.grain'],
    },
    heroes: Object.fromEntries(p.heroes.map(id => [id, newHero(id, rules, roster)])),
    hired: [...p.heroes], dismissed: {}, gear: [], reports: [], exchanges: [],
  };
}

function requireActive(s: Campaign) {
  if (s.outcome) throw new Error('本局已结束');
  if (s.cyclePending) throw new Error('请先完成周目选择');
}

function heroOf(s: Campaign, id: string): CampaignHero {
  if (!Object.hasOwn(s.heroes, id)) throw new Error('尚未招募此武将');
  return s.heroes[id];
}


export function levelCost(v: Values, level: number) {
  return Math.round(v['growth.exp'] * level ** v['growth.power']);
}

// 战斗、共享池指定等级与全部分配共用：本次实际消耗 = 原余量 + 新增 - 新余量。
function levelResult(g: CampaignHero, level: number, exp: number, xp: number, s: Campaign) {
  const total = g.levelXP + g.exp + xp;
  if (!Number.isSafeInteger(total) || total < exp) throw new Error('累计经验超出精确计数范围');
  const { leadership, ...stats } = grownFive(s.roster[g.templateId], level, s.rules);
  return { level, exp, levelXP: total - exp, leadership, stats };
}

/** 一场合计后一次性升级；不再有旧满级、清余数或局外重复加成。 */
function earned(g: CampaignHero, xp: number, s: Campaign) {
  let level = g.level, exp = g.exp + xp;
  if (!Number.isSafeInteger(exp) || exp < 0) throw new Error('个人经验超出精确计数范围');
  while (exp >= levelCost(s.rules, level)) {
    const need = levelCost(s.rules, level);
    if (!(need > 0)) throw new Error('升级经验必须为正数');
    exp -= need;
    level++;
  }
  return levelResult(g, level, exp, xp, s);
}

function targetCost(g: CampaignHero, target: number, pool: number, v: Values) {
  if (!Number.isSafeInteger(target) || target <= g.level) throw new Error('目标须为高于当前等级的整数');
  const n = target - g.level;
  if (v['growth.power'] === 1) {
    const cost = n * (2 * g.level + n - 1) / 2 * v['growth.exp'] - g.exp;
    if (!Number.isSafeInteger(cost)) throw new Error('共享经验不足，目标所需经验过大');
    return cost;
  }
  // 试调指数曲线要逐级取整。先用单调性排除明显不可达的大数输入。
  if (n * levelCost(v, g.level) > pool + g.exp) throw new Error('共享经验不足');
  let cost = -g.exp;
  for (let level = g.level; level < target; level++) {
    cost += levelCost(v, level);
    if (cost > pool) throw new Error('共享经验不足');
  }
  return cost;
}

export function previewXP(s: Campaign, id: string, target: number | 'all') {
  const g = heroOf(s, id), pool = s.sharedXP ?? 0;
  const cost = target === 'all' ? Math.floor(pool) : targetCost(g, target, pool, s.rules);
  const next = target === 'all' ? earned(g, cost, s) : levelResult(g, target, 0, cost, s);
  return { runId: s.runId, id, target, pool, cost, from: g.level, current: g.exp,
    level: next.level, exp: next.exp, before: finalFive(s, g), after: finalFive(s, { ...g, ...next }) };
}

/** 以百分之一经验为累积单位，避免十次 0.1 仍不可用。 */
export function poolAfter(s: Campaign, hundredths: number) {
  const total = Math.round((s.sharedXP ?? 0) * 100) + hundredths;
  if (!Number.isSafeInteger(total) || total < 0 || Math.round(total / 100 * 100) !== total) {
    throw new Error('共享经验超出精确计数范围');
  }
  return total / 100;
}

export function allocateXP(s: Campaign, plan: ReturnType<typeof previewXP>) {
  requireActive(s);
  if (Object.keys(s.battles).length) throw new Error('战斗中不可分配共享经验');
  const current = previewXP(s, plan.id, plan.target);
  if (JSON.stringify(current) !== JSON.stringify(plan)) throw new Error('共享经验或武将状态已改变，请重新确认');
  if (current.cost <= 0 || current.cost > current.pool) throw new Error('共享经验不足');
  const g = heroOf(s, current.id);
  const next = levelResult(g, current.level, current.exp, current.cost, s);
  s.sharedXP = poolAfter(s, -current.cost * 100);
  Object.assign(g, next);
  mark(s, 'xp');
}

/** 每批出征或试穿只合成一次军略，保持装备加成与军略分离。 */
export function prepareFive(s: Campaign, rules = s.rules) {
  const chosen = s.strategy.chosen;
  const values = chosen.length > 1 ? strategyRules(chosen, rules) : rules;
  const bonus = (id: string) => chosen.includes(id) ? values[`strategy.${id}`] : 0;
  const pct = {
    bravery: bonus('勇冠三军'), intellect: bonus('运筹帷幄'), toughness: bonus('铁壁铜墙'),
    agility: bonus('兵贵神速'), leadership: bonus('韩信点兵'),
  };
  function input(key: keyof typeof pct, g: CampaignHero, gear: ReturnType<typeof mods>, extra?: ReturnType<typeof mods>) {
    const rate = `${key}Pct` as const;
    const flat = (key === 'leadership' ? g.leadership : g.stats[key]) + (gear[key] + (extra?.[key] ?? 0));
    const percent = gear[rate] + (extra?.[rate] ?? 0) + pct[key];
    return { flat, percent };
  }
  function evaluate(g: CampaignHero, gear: ReturnType<typeof mods>, extra?: ReturnType<typeof mods>) {
    const axis = g.skillGrowth && isM78(rules) ? growthAxis(g.templateId) : undefined;
    // 先合并其余装备与试穿件，再加军略，最后只取整一次。
    function total(key: keyof typeof pct) {
      const { flat, percent } = input(key,g,gear,extra);
      return finalStat(flat, percent, key === axis ? g.skillGrowth?.points : 0);
    }
    return { bravery: total('bravery'), intellect: total('intellect'), toughness: total('toughness'),
      agility: total('agility'), leadership: total('leadership') };
  }
  return { values, evaluate, input };
}

export function finalFive(s: Campaign, g: CampaignHero, rules = s.rules, gear = mods(equipped(s, g.id), 0, rules)) {
  return prepareFive(s, rules).evaluate(g, gear);
}

export function cap(g: CampaignHero, s: Campaign, rules = s.rules): number {
  const gear = mods(equipped(s, g.id), 0, rules);
  const { leadership } = finalFive(s, g, rules, gear);
  return bareCapacity(leadership, rules, 0) + gear.capacity;
}

export function recommended(s: Campaign, id: string, rules = s.rules) {
  const g = heroOf(s, id);
  return recommend(s.roster[g.templateId], finalFive(s, g, rules), rules);
}

/** 召唤时锁定上限并用该场规则取五维；基准只取裸统帅。 */
export function snapshot(s: Campaign, order: Order, rules = s.rules): BattleGeneralSnapshot {
  const g = heroOf(s, order.hero);
  troop(order.troop, rules);
  const d = s.roster[g.templateId];
  const { evaluate, input } = prepareFive(s,rules), gear = mods(equipped(s,g.id),0,rules);
  const axis = isM78(rules) && growthAxis(g.templateId);
  return {
    id: g.id, templateId: g.templateId, name: g.name, level: g.level, promotionTier: g.promotionTier,
    generalClass: g.generalClass, affinity: g.affinity, ...evaluate(g,gear), m4Hero: d,
    ...(axis && { growthInput:input(axis,g,gear), skillGrowth:{ ...g.skillGrowth ?? {points:0,remainder:0} } }),
    baseline: bareCapacity(five(d, g.level, rules).leadership, rules, 0),
    capacity: order.lockedCap ?? cap(g, s, rules),
    // 到达而非实际落位决定是否增援；同刻因拥堵排队不算增援。
    ...(order.lockedCap !== undefined && { arrivedDay: s.day }),
    skillId: activeSkill(d), skillLevel: g.skillLevel, isFirstBattle: !g.battlesFought,
    atkBonusPct: 0, strategyAtkBonusPct: 0, defBonusPct: 0, hpBonusPct: 0,
    flatAtk: 0, flatDef: 0, flatHp: 0, bonusDmgPerTroopPower: 0,
    critChancePct: (rules['combat.attacker.crit'] ?? 0) / 100, pierceChancePct: (rules['combat.attacker.pierce'] ?? 0) / 100,
    dodgeChancePct: (rules['combat.attacker.dodge'] ?? 0) / 100, skillProcBonusPct: 0,
    dmgReducePct: 0, archerCritBonusPct: 0, strategyIgnoreDefPct: 0, firstTurnDmgPct: 0,
    postSkillCritPct: 0, killHealPct: 0, frontlineRegenPct: 0, counterDmgBonusPct: 0, battleGrainReducePct: 0,
  };
}

export function recruit(s: Campaign, id: string, index?: number): void {
  requireActive(s);
  // 按本局获得史续号，包含已解雇的个体。
  let serial = 1;
  for (const acquired of s.hired) if (templateId(acquired) === id) serial++;
  const g = newHero(id, s.rules, s.roster, serial);
  takeCandidate(s, id, index);
  s.heroes[g.id] = g;
  s.heroOrder?.push(g.id);
  s.hired.push(g.id);
  mark(s, 'recruit');
}

/** 召唤即标记 battling（含入口排队）；单撤后战场仍有旧单位，不能据此继续锁人。 */
export function gearBlock(s: Campaign, hero: CampaignHero, owner?: CampaignHero): string {
  if (s.outcome) return '本局已结束';
  if (s.cyclePending) return '请先完成周目选择';
  const involved = owner && owner !== hero ? [hero, owner] : [hero];
  const busy = involved.filter(g => g.status !== 'idle' && g.status !== 'injured');
  return busy.length ? `${busy.map(g => `${g.name}〔${g.id}〕`).join('、')}已被战斗占用，不可换装` : '';
}

export function equip(s: Campaign, hero: string, gearId: string, confirmedOwner?: string): void {
  const g = heroOf(s, hero);
  const item = s.gear.find(e => e.id === gearId);
  if (!item) throw new Error('找不到此装备');
  const owner = Object.values(s.heroes).find(other => other.equipmentIds[item.slot] === gearId);
  const blocked = gearBlock(s, g, owner);
  if (blocked) throw new Error(blocked);
  if (confirmedOwner !== undefined && confirmedOwner !== owner?.id) throw new Error('穿戴者已改变，请重新确认');
  if (owner && owner !== g) {
    if (confirmedOwner !== owner.id) throw new Error(`请确认从${owner.name}移交装备`);
    unequip(s, owner.id, item.slot);
  }
  if (owner === g) return;
  g.equipmentIds[item.slot] = gearId;
  mark(s, 'equip');
}

export function unequip(s: Campaign, hero: string, slot: Gear['slot']): void {
  const g = heroOf(s, hero);
  const blocked = gearBlock(s, g);
  if (blocked) throw new Error(blocked);
  setSlotLock(s, hero, slot, false);
  g.equipmentIds[slot] = null;
}

export function flags(s: Campaign, hero: string, wall: boolean) {
  const g = heroOf(s, hero);
  // 已抵达的增援也沿用开场参数；单将提前撤出后，其旧单位不再锁定新出征。
  const battle = Object.values(s.battles).find(b => b.units.some(u => u.generalId === hero && !u.retreated));
  const rules = battle?.m3Rules ?? s.rules;
  return { wall: wall && !isM78(rules) && s.roster[g.templateId].skill.effect === 'wall',
    mods: mods(equipped(s, hero), 0, rules) };
}

/** 仅两个独立正整数汇率，三角闭合，任意一单位均能精确换成粮。 */
export function rates(v = economyDefaults): Wallet {
  const troops = v['supply.grainPerTroop'];
  return { gold: v['supply.troopsPerGold'] * troops, troops, grain: 1 };
}

export function quote(w: Wallet, from: keyof Wallet, to: keyof Wallet, amount: number, rules = economyDefaults): Wallet {
  const valueInGrain = rates(rules);
  if (from === to || !Object.hasOwn(valueInGrain, from) || !Object.hasOwn(valueInGrain, to)) {
    throw new Error('请选择两种不同的军需');
  }
  if (!Number.isSafeInteger(amount) || amount < 1) throw new Error('兑换数量须为正整数');
  if (w[from] < amount) throw new Error('可用余额不足');
  const ratio = valueInGrain[from] / valueInGrain[to];
  const batch = Math.max(1, valueInGrain[to] / valueInGrain[from]);
  if (amount % batch) throw new Error('请按整批兑换');
  const gain = amount / batch * Math.max(1, ratio);
  if (!Number.isSafeInteger(w[to] + gain)) throw new Error('兑换数量过大');
  return { ...w, [from]: w[from] - amount, [to]: w[to] + gain };
}

export function exchange(s: Campaign, from: keyof Wallet, to: keyof Wallet, amount: number): void {
  requireActive(s);
  const w = s.wallet;
  const next = quote(w, from, to, amount, s.rules);
  const issue = reserveIssue(s,next);
  if (issue) throw new Error(issue);
  s.exchanges.push({ gold: next.gold - w.gold, troops: next.troops - w.troops, grain: next.grain - w.grain });
  Object.assign(w, next);
  mark(s, 'exchange');
}

function affordable(s: Campaign, sale: number): boolean {
  const { gold, troops, grain } = s.wallet;
  const rate = rates(s.rules);
  const remaining = (gold + sale) * rate.gold + troops * rate.troops + grain - rate.troops;
  if (remaining < 0) return false;
  return Object.values(s.heroes).some(g => {
    if (g.status !== 'idle' && g.status !== 'injured') return false;
    const loadout = flags(s, g.id, true);
    return troopIds.some(id => remaining >= cost(1, id, loadout.mods, loadout.wall && id === 'infantry_1',
      s.rules, s.strategy.chosen));
  });
}

export function canFight(s: Campaign): boolean {
  return affordable(s, 0) || (!!s.market && affordable(s, liquidationGold(s)));
}

export function recoveryHint(s: Campaign): string {
  if (s.outcome || s.cyclePending || s.alert || Object.keys(s.battles).length || !s.market || affordable(s, 0)) return '';
  const sale = liquidationGold(s);
  return affordable(s, sale)
    ? `军需不足，仍可出售装备或宝石，最多回收 ${sale} 金再兑换兵粮。可先卸下、解锁、拆石或互换强化。`
    : '';
}

export function checkDefeat(s: Campaign): void {
  if (s.outcome || s.cyclePending || s.alert || Object.keys(s.battles).length) return;
  if (s.hired.length && !canFight(s)) s.outcome = 'defeat';
}

/** 世界层在此后统一登记战报、占城、返兵；不在这里提前判负。 */
export function settle(s: Campaign, battle: CityBattleSession, reason: Report['result']): Report {
  requireActive(s);
  const city = s.cities[battle.cityId];
  if (!city || city.id === 'home') throw new Error('无效的会战城池');
  // M0 会重算战损并写回汇总字段，使用浅副本以保留原战场。
  const summary = buildCityBattleReport({ ...battle }, s.day, 0);
  if (s.reports.some(r => r.id === summary.id)) throw new Error('本战已结算');
  if (battle.status === 'ongoing' || summary.victory !== (reason === 'win')) throw new Error('会战结果尚未确定或不符');
  const attackers = battle.units.filter(u => u.side === 'attacker');
  const participants = attackers.filter(u => !u.waitingToEnter);
  const heroes = new Set(participants.map(u => heroOf(s, u.generalId)));
  const first = reason === 'win' && !city.firstCleared;
  if (first && !heroes.size) throw new Error('首破会战缺少参战武将');
  // 只暂存本次涉及的账目。校验失败时不能先发经验，或只售出半批装备。
  const draft: Campaign = {
    ...s, wallet:{...s.wallet}, gear:s.gear.slice(), market:{ ...s.market!, gems:{...s.market!.gems} },
    strategy:{...s.strategy}, tavern:{...s.tavern}, goals:[...s.goals ?? []],
    heroes:{...s.heroes},
  };
  for (const g of heroes) draft.heroes[g.id] = { ...g };
  syncGrowth(draft,battle);
  const chosen = s.strategy.chosen, v = strategyRules(chosen, s.rules);
  const strategyLog: string[] = [];
  const loot = rollLoot(s, battle, first, v, strategyLog);
  const xpRate = chosen.includes('身经百战') ? v['strategy.身经百战'] : 0;
  const bases = new Map<string, number>();
  const totalXP = (base: number) => Math.floor(base * (100 + xpRate) / 100);
  let supplyGap = 0, killsTotal = 0, convertedTotal = 0, xpTotal = 0;
  const lines: Line[] = participants.map(u => {
    const g = draft.heroes[u.generalId];
    const { grain, reflected, seized, converted, effects, healed = 0, actions = 0, drained = 0, decay = 0, skillStage,
      growthPoints, growthLoss, recruits, segments, pursuits } = stats(battle, u.uid);
    // 战绩与补给计全部实损；经验用战斗层按敌队入场数封顶的贡献，守军吸血不刷新额度。
    const { totalKills: kills, totalDamageDealt: damage, initialCount: sent } = u;
    // 战损含已损新兵，战后自动补兵只补原出兵的非负缺口。
    const returned = returnable(u), lost = recoverable(u) - returned;
    supplyGap += Math.max(0, sent - returned);
    // 同一将若多次到场，按个人累计差额避免分段取整损失。
    const previous = bases.get(g.id) ?? 0;
    const base = (u.xpKills ?? kills) * v['xp.kill'] + healed * v['xp.heal'];
    bases.set(g.id, previous + base);
    const xp = totalXP(previous + base) - totalXP(previous);
    if (xp > base) strategyLog.push(`身经百战 · ${g.name} 经验 +${xp - base}（${base}→${xp}）`);
    const before = g.level;
    if (xp > 0) Object.assign(g, earned(g, xp, s));
    killsTotal += kills;
    convertedTotal += converted;
    xpTotal += xp;
    return {
      hero:g.id, troop:u.troopTypeId, sent, lost, kills, damage, xp, before, after:g.level,
      grain, reflected, seized, converted, effects:[...effects], healed, actions, drained, decay, skillStage,
      ...(growthPoints !== undefined && {growthPoints,growthLoss,recruits,segments,pursuits}),
    };
  });
  // 离场数以各战场单位锁定的余兵为准，不再读取可能已经重新出征的将领。
  const supply = Math.min(supplyGap, Math.floor(killsTotal * v['reward.supply'] / 100));
  const shared = xpTotal * v['xp.shared'];
  draft.sharedXP = poolAfter(draft, shared);
  const autoGold = creditLoot(draft, loot, supply + convertedTotal);
  const goals: string[] = [];
  let strategyGrantCount = 0;
  if (first) {
    if (mark(draft, 'capture')) goals.push('capture');
    if (city.id !== 'LY') {
      const pending = draft.strategy.pending;
      grantStrategy(draft, city);
      strategyGrantCount = Math.max(0, draft.strategy.pending - pending);
      onTavernClear(draft);
    }
  }
  for (const g of heroes) {
    Object.assign(g, draft.heroes[g.id]);
    g.battlesFought++;
  }
  Object.assign(s.wallet, draft.wallet);
  Object.assign(s.market!, draft.market);
  Object.assign(s.strategy, draft.strategy);
  s.gear = draft.gear;
  s.tavern = draft.tavern;
  s.goals = draft.goals;
  s.sharedXP = draft.sharedXP;
  const reinforcements = attackers.filter(u => {
    const { arrivedDay } = u.stats as BattleGeneralSnapshot & { arrivedDay?: number };
    return arrivedDay === undefined ? u.enteredOnRound > 1 : arrivedDay > battle.startedDay;
  }).length;
  return {
    id:summary.id, city:city.id, day:s.day, startedDay:battle.startedDay, rounds:battle.round, result:reason,
    lines, ...loot, goals, reinforcements, supply, sharedXP:shared / 100, autoGold,
    exchanges:[], summary, strategyLog, strategyGranted:strategyGrantCount > 0, strategyGrantCount,
    eliteRules: battle.m3Rules && {
      'guard.eliteMult': battle.m3Rules['guard.eliteMult'],
      'guard.ironMult': battle.m3Rules['guard.ironMult'],
      'combat.eliteCounter': battle.m3Rules['combat.eliteCounter'],
    },
  };
}
