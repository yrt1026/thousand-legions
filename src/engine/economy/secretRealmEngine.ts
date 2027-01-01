import {
  CAREER_MASTERY_BONUS_PCT, GENERAL_TEMPLATE_MAP, NEUTRAL_TIERS, TROOP_LIST,
  TRIAL_SLOTS, getGeneralStatsAtLevel,
} from '../../data';
import type { BattleReportSummary, CityBattleSession, GridPos } from '../../types/combat';
import type { SecretRealmId, TargetPreference, TroopTypeId } from '../../types/config';
import type { ActionResult } from '../../types/events';
import type { GameState, GarrisonTeamState, GeneralState, SecretRealmNodeState } from '../../types/state';
import {
  beginBattleRound, buildCityBattleReport, createCityBattleSession, deployArmyToBattle,
  pruneOldReportReplays,
} from '../combat/battleSession';
import { requiredCarriedGrain } from '../combat/grain';
import { SeededRNG } from '../rng';
import { buildBattleGeneralSnapshot } from './battleSnapshot';
import { computeEmpireModifiers, type EmpireModifiers } from './domesticAndCourt';
import { addEquipmentToInventory, generateRandomEquipment } from './equipAndGemEngine';
import { getFiefBuildingLevel } from './fiefEngine';
import { collectedGeneral } from './generalCollection';
import { getGeneralMaxTroops } from './generalEngine';

// 仅按 01 第五节的行号取数，实际人选、试炼名、前置城和奖励文案来自本局地图。
const TRIALS = {
  julu:     { level: 8,  promotion: 0, tier: 1, count: 240,  guards: 2, guardTier: 1 },
  guandu:   { level: 18, promotion: 0, tier: 2, count: 800,  guards: 4, guardTier: 3 },
  hulao:    { level: 25, promotion: 1, tier: 2, count: 1500, guards: 4, guardTier: 4 },
  changban: { level: 30, promotion: 1, tier: 3, count: 2000, guards: 4, guardTier: 5 },
  bazhentu: { level: 38, promotion: 1, tier: 3, count: 2800, guards: 5, guardTier: 6 },
  chibi:    { level: 40, promotion: 2, tier: 4, count: 4000, guards: 6, guardTier: 7 },
} as const satisfies Record<SecretRealmId, object>;

export const TRIAL_POSITIONS: readonly GridPos[] = [
  { col: 2, row: 7 }, { col: 2, row: 8 }, { col: 1, row: 6 }, { col: 1, row: 9 }, { col: 1, row: 7 },
];
const ENEMY_POSITIONS: readonly GridPos[] = [
  { col: 16, row: 7 }, { col: 15, row: 7 }, { col: 15, row: 8 }, { col: 16, row: 6 },
  { col: 16, row: 9 }, { col: 17, row: 7 }, { col: 17, row: 8 },
];
const GUARD_CLASSES = ['infantry', 'cavalry', 'archer'] as const;
export const TRIAL_TARGETS: Record<TargetPreference, string> = {
  nearest: '最近距离', highest_troops: '兵力最高', lowest_troops: '兵力最低', highest_attack: '攻击最高',
};

export interface TrialOrder {
  generalId: string;
  troopTypeId?: TroopTypeId;
  troopCount?: number;
  carriedGrainTurns?: number;
  targetPreference?: TargetPreference;
}

// 只记录本次确认的虚拟命令。跨页、读档和战报重试均不可反推真实战备。
type TrialSession = CityBattleSession & { trialOrders?: TrialOrder[] };
export type TrialNode = SecretRealmNodeState & { trialReward?: TrialReport['trialReward'] };
export type TrialReport = BattleReportSummary & {
  trialOrders?: TrialOrder[];
  trialReward?: { card: boolean; equipmentId?: string; text: string };
};

export function getTrialTroops(state: GameState) {
  const barracks = Math.max(0, ...Object.values(state.fiefs)
    .filter(f => state.cities[f.cityId]?.owner === 'player')
    .map(f => getFiefBuildingLevel(f, 'barracks')));
  return TROOP_LIST.filter(t => barracks >= t.requiredBarracksLevel &&
    state.techs[t.requiredTechId] >= t.requiredTechLevel);
}

export function canJoinTrial(gen: GeneralState): boolean {
  return gen.status === 'idle' && gen.injuryDaysRemaining <= 0;
}

const withoutPills = (gen: GeneralState): GeneralState => ({
  ...gen, pills: { power: false, defense: false, vitality: false },
});

export function trialDefaults(
  state: GameState, gen: GeneralState, mods: EmpireModifiers, troops: ReturnType<typeof getTrialTroops>,
) {
  const troop = troops.find(t => t.id === gen.troopTypeId) ??
    troops.find(t => t.category === gen.generalClass) ?? troops[0];
  return {
    generalId: gen.id, troopTypeId: troop?.id, troopCount: getGeneralMaxTroops(state, withoutPills(gen), mods),
    carriedGrainTurns: mods.maxCarriedGrainTurns, targetPreference: gen.targetPreference,
  };
}

/** 预览与开战共用。只构造虚拟军阵，不接入真实城防、道路、战区词缀和周目倍率。 */
export function prepareTrial(state: GameState, node: SecretRealmNodeState): CityBattleSession | null {
  const cfg = TRIALS[node.id];
  const boss = node.trialGeneralId && GENERAL_TEMPLATE_MAP[node.trialGeneralId];
  const anchor = state.cities[node.adjacentCityId];
  if (!cfg || !boss || !anchor || boss.generalClass === 'all') return null;
  if (!TRIAL_SLOTS.find(slot => slot.id === node.id)?.candidates.some(([id]) => id === boss.id)) return null;
  const tier = NEUTRAL_TIERS.find(t => t.tier === cfg.guardTier)!;
  const key = `realm_${node.id}`;
  const baseStats = getGeneralStatsAtLevel(boss, cfg.level);
  const teams: GarrisonTeamState[] = [{
    id: `${key}_0`, monsterName: boss.name, monsterLevel: cfg.level, stats: baseStats,
    count: cfg.count, maxCount: cfg.count, troopTypeId: `${boss.generalClass}_${cfg.tier}`, skillId: null,
  }];
  for (let i = 0; i < cfg.guards; i++) {
    const category = GUARD_CLASSES[i % GUARD_CLASSES.length];
    const rank = tier.troopTiers[i % tier.troopTiers.length];
    teams.push({
      id: `${key}_${i + 1}`, monsterName: tier.monsterName, monsterLevel: tier.monsterLevel,
      stats: { ...tier.monsterStats }, count: tier.troopsPerTeam, maxCount: tier.troopsPerTeam,
      troopTypeId: `${category}_${rank}`, skillId: null,
    });
  }
  const attempt = (node.attempts ?? 0) + 1;
  const session = createCityBattleSession({
    id: `${key}_${attempt}`, day: state.day, neighbors: [],
    rngState: new SeededRNG(`${state.seed}:trial:${node.id}:${attempt}`).getState(),
    city: {
      ...anchor, id: key, name: `试炼·${node.name}`, kind: 'outer', cityDefenseBonusPct: 0,
      garrisonUnits: teams, zoneAffixes: [],
    },
  });
  session.secretRealmId = node.id;
  // 城战工厂按兵种重排守军；这里按队号还原固定站位，再将首队换为一星模板和职业精通。
  session.units.sort((a, b) => a.uid.localeCompare(b.uid));
  session.units.forEach((unit, i) => { unit.pos = { ...ENEMY_POSITIONS[i] }; });
  const leader = session.units[0];
  const mastery = CAREER_MASTERY_BONUS_PCT[cfg.promotion] / 100;
  leader.templateId = boss.id;
  leader.stats = {
    ...leader.stats, ...baseStats, templateId: boss.id, promotionTier: cfg.promotion,
    generalClass: boss.generalClass, affinity: boss.affinity, leadership: boss.leadership,
    skillId: boss.skillId, skillLevel: 1, atkBonusPct: mastery, defBonusPct: mastery,
  };
  return session;
}

/** 配队面板与最终出战按同一实时上限校验；不能丢弃失效阵位后偷偷少上一将。 */
export function checkTrialOrder(
  state: GameState, order: TrialOrder, mods: EmpireModifiers, troops: ReturnType<typeof getTrialTroops>,
) {
  const gen = state.generals[order.generalId];
  if (!gen) {
    const resting = state.resting?.[order.generalId];
    return { error: resting ? `${resting.name}正在休整，复出后方可试炼` : '该将已不在麾下，请移除后重新选将' };
  }
  if (!canJoinTrial(gen)) {
    const reason = gen.status === 'marching' ? '正在行军' : gen.status === 'injured' || gen.injuryDaysRemaining > 0
      ? '尚未伤愈' : '正在作战';
    return { error: `${gen.name}${reason}，暂不可试炼` };
  }
  const defaults = trialDefaults(state, gen, mods, troops);
  const troopTypeId = order.troopTypeId ?? defaults.troopTypeId;
  const count = order.troopCount ?? defaults.troopCount;
  const turns = order.carriedGrainTurns ?? defaults.carriedGrainTurns;
  const targetPreference = order.targetPreference ?? defaults.targetPreference;
  if (!troopTypeId || !troops.some(t => t.id === troopTypeId)) return { error: '己方封地尚不能招募该兵种' };
  if (!Number.isInteger(count) || count < 1 || count > defaults.troopCount) return { error: `${gen.name} 可带 1～${defaults.troopCount} 兵` };
  if (!Number.isInteger(turns) || turns < 0 || turns > mods.maxCarriedGrainTurns) return { error: `携粮须为 0～${mods.maxCarriedGrainTurns} 回合` };
  if (!Object.hasOwn(TRIAL_TARGETS, targetPreference)) return { error: '索敌偏好无效' };
  return { gen, troopTypeId, count, turns, targetPreference };
}

export function enterSecretRealm(
  state: GameState, realmId: SecretRealmId, selection: readonly (string | TrialOrder)[],
): ActionResult<CityBattleSession> {
  const node = state.secretRealms[realmId];
  if (state.choosingVault || state.phase === 'reincarnating') return { ok: false, error: '当前不可开始试炼' };
  if (!node) return { ok: false, error: '试炼不存在' };
  const anchor = state.cities[node.adjacentCityId];
  if (!node.unlocked || anchor?.owner !== 'player') return { ok: false, error: `请先攻克【${anchor?.name ?? '前置城'}】` };
  if (node.clearedCount > 0) return { ok: false, error: '本局已通关，试炼关闭' };
  if (Object.values(state.activeBattles).some(b => b.secretRealmId)) return { ok: false, error: '请先结束当前试炼' };
  const orders = selection.map(o => typeof o === 'string' ? { generalId: o } : o);
  if (!orders.length || orders.length > TRIAL_POSITIONS.length || new Set(orders.map(o => o.generalId)).size !== orders.length) {
    return { ok: false, error: '请选 1～5 名不同的武将' };
  }
  const session: TrialSession | null = prepareTrial(state, node);
  if (!session) return { ok: false, error: '试炼敌阵不可用' };
  const troops = getTrialTroops(state);
  const mods = computeEmpireModifiers(state);
  // 复用真实部队部署、事件与首帧回放。仅在列阵时提供五个按序落点，不保留增援口。
  session.entrances = [{
    id: 'formation', label: '试炼阵位', edge: 'west', fromCityId: session.cityId,
    fromCityName: node.name, tiles: TRIAL_POSITIONS.map(p => ({ ...p })),
  }];
  const snapshot: TrialOrder[] = [];
  for (const order of orders) {
    const check = checkTrialOrder(state, order, mods, troops);
    if (check.error !== undefined) return { ok: false, error: check.error };
    const { gen, troopTypeId, count, turns, targetPreference } = check;
    snapshot.push({ generalId: gen.id, troopTypeId, troopCount: count, carriedGrainTurns: turns, targetPreference });
    const general = buildBattleGeneralSnapshot(state, { ...withoutPills(gen), troopTypeId }, mods);
    deployArmyToBattle(session, {
      general, troopTypeId, count, targetPreference,
      grainRemaining: requiredCarriedGrain(count, troopTypeId, turns, general.battleGrainReducePct),
    }, session.cityId);
  }
  session.trialOrders = snapshot;
  session.entrances = [];
  beginBattleRound(session);
  node.attempts = (node.attempts ?? 0) + 1;
  state.activeBattles[session.cityId] = session;
  state.watchingBattleCityId = session.cityId;
  return { ok: true, data: session };
}

export function trialCollectionReward(state: GameState, id: string) {
  const name = GENERAL_TEMPLATE_MAP[id].name;
  if (collectedGeneral(state, id)) return { card: true, text: `${name}同名卡×1` };
  return { card: false, text: state.qualifications.includes(id)
    ? `${name}招募资格已开放，尚未收藏，不补卡` : `开放${name}招募资格，不赠送武将` };
}

function grantTrialReward(state: GameState, node: SecretRealmNodeState, session: CityBattleSession) {
  const id = node.trialGeneralId!;
  const reward = trialCollectionReward(state, id);
  if (!state.qualifications.includes(id)) state.qualifications.push(id);
  if (reward.card) state.cards[id] = (state.cards[id] ?? 0) + 1;
  let extra = node.rewardText;
  let equipmentId: string | undefined;
  switch (node.id) {
    case 'julu': state.items.classBook1++; break;
    case 'guandu': state.items.protectionTickets++; break;
    case 'hulao': state.items.classBook2++; break;
    case 'chibi': state.items.protectionTickets += 3; break;
    case 'changban':
    case 'bazhentu': {
      const rng = SeededRNG.fromState(session.rngState);
      const eq = node.id === 'changban'
        ? generateRandomEquipment('purple', 30, rng)
        : generateRandomEquipment('set_purple', 40, rng);
      equipmentId = addEquipmentToInventory(state, eq).id;
      extra = `${extra}（${eq.name}）`;
      break;
    }
  }
  node.clearedCount = 1;
  return { card: reward.card, equipmentId, text: `本局首通：${extra}；${reward.text}。本节点已关闭。` };
}

/** 全程只写试炼进度、首通奖励和战报；战场与观战出口统一由 controller 清理。 */
export function settleSecretRealmBattle(state: GameState, session: TrialSession): TrialReport {
  const previous = state.reports.find(r => r.id === `rpt_${session.id}`);
  if (previous) return previous;
  const report: TrialReport = buildCityBattleReport(session, state.day, 0);
  report.secretRealmId = session.secretRealmId;
  const node: TrialNode | undefined = session.secretRealmId && state.secretRealms[session.secretRealmId];
  if (!node?.trialGeneralId || node.clearedCount || session.status === 'ongoing' ||
      state.activeBattles[session.cityId] !== session) return report;
  if (session.trialOrders) report.trialOrders = session.trialOrders;
  if (report.victory) {
    const receipt = grantTrialReward(state, node, session);
    // 战报会裁剪。节点保留本局领取凭据，不按后来的收藏或同名装备反推首胜。
    node.trialReward = receipt;
    report.trialReward = receipt;
    report.highlights.unshift(receipt.text);
  } else {
    report.highlights.unshift('试炼未通过，可立即重试。敌阵将恢复满编。');
  }
  report.highlights.push('本次兵粮和战损均为虚拟，不计伤退、经验、军功或击破掉落。');
  state.reports = pruneOldReportReplays([report, ...state.reports].slice(0, 60));
  return report;
}