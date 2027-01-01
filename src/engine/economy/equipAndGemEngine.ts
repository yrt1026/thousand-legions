import type {
  BeastAffinity,
  EquipQuality,
  EquipSlot,
  FourStats,
  GemType,
} from '../../types/config';
import type { ActionResult } from '../../types/events';
import type { DropLinks } from '../../types/rewards';
import type { TrialNode, TrialReport } from './secretRealmEngine';
import type { EquipAffix, EquipmentInstance, GameState, GeneralState } from '../../types/state';
import {
  BEAST_SETS,
  DARK_IRON_YIELD,
  GEM_MERGE_PERCENT,
  EQUIP_QUALITY_MULT,
  EQUIP_QUALITY_META,
  FORGE_COST,
  FORGE_LEVELS,
  FORGE_QUALITIES,
  GEMS,
} from '../../data';
import { SeededRNG } from '../rng';
import { computeEmpireModifiers, pushWorldLog } from './domesticAndCourt';

const SLOT_NAMES: Record<EquipSlot, string[]> = {
  weapon: ['铁脊长枪', '古锭刀', '青龙偃月刀', '霸王戟', '羽扇'],
  armor: ['玄铁甲', '锁子连环铠', '明光宝甲', '虎皮战袍', '锦绣儒衣'],
  boots: ['疾风战靴', '踏雪乌云履', '赤兔蹬靴', '白虎轻靴', '行军皮靴'],
  mount: ['大宛良马', '爪黄飞电', '的卢', '绝影', '赤兔宝马'],
};

const QUALITY_PREFIX: Record<EquipQuality, string> = {
  white: '凡品',
  green: '精良',
  blue: '稀有',
  purple: '史诗',
  set_purple: '神兽',
  set_orange: '传说',
};

const SET_NAMES: Record<BeastAffinity, string> = {
  azure_dragon: '青龙',
  white_tiger: '白虎',
  vermilion_bird: '朱雀',
  black_tortoise: '玄武',
};

const AFFIX_POOL: Record<EquipSlot, Array<{ key: string; label: string; base: number; isPercent: boolean }>> = {
  weapon: [
    { key: 'physAtkPct', label: '物理攻击', base: 4, isPercent: true },
    { key: 'strategyDmgPct', label: '谋略伤害', base: 4, isPercent: true },
    { key: 'critPct', label: '暴击率', base: 2, isPercent: true },
    { key: 'piercePct', label: '破击率', base: 2.5, isPercent: true },
    { key: 'skillProcPct', label: '技能触发率', base: 2, isPercent: true },
  ],
  armor: [
    { key: 'physReducePct', label: '物理减伤', base: 3, isPercent: true },
    { key: 'strategyReducePct', label: '谋略减伤', base: 3, isPercent: true },
    { key: 'leadershipFlat', label: '统率', base: 2, isPercent: false },
    { key: 'woundedRatePct', label: '伤兵转化率', base: 3, isPercent: true },
  ],
  boots: [
    { key: 'initFlat', label: '先手值', base: 4, isPercent: false },
    { key: 'dodgePct', label: '闪避率', base: 2.5, isPercent: true },
    { key: 'marchSpeedPct', label: '行军速度', base: 5, isPercent: true },
  ],
  mount: [
    { key: 'maxTroopsFlat', label: '带兵量', base: 80, isPercent: false },
    { key: 'allStatsFlat', label: '全属性', base: 3, isPercent: false },
    { key: 'battleGrainReducePct', label: '战场耗粮减免', base: 4, isPercent: true },
    { key: 'critDmgPct', label: '暴击伤害', base: 6, isPercent: true },
  ],
};

export interface EquipmentBonusSummary {
  flatAtk: number;
  flatDef: number;
  flatHp: number;
  bonusDmg: number;
  stats: FourStats;
  leadership: number;
  maxTroopsFlat: number;
  critPct: number;
  piercePct: number;
  dodgePct: number;
  skillProcPct: number;
  dmgReducePct: number;
  physDmgPct: number;
  strategyDmgPct: number;
  woundedRatePct: number;
  troopHpPct: number;
  strategyIgnoreDefPct: number;
  firstTurnDmgPct: number;
  postSkillCritPct: number;
  killHealPct: number;
  frontlineRegenPct: number;
  counterDmgPct: number;
  marchSpeedPct: number;
  battleGrainReducePct: number;
  activeSet2Affinity: BeastAffinity | null;
  activeSet4Affinity: BeastAffinity | null;
  resonanceActive: boolean;
}

export function isEquipmentUnsealed(state: GameState, eq: EquipmentInstance): boolean {
  return Object.hasOwn(state.equipment, eq.id);
}

export function isGemUnsealed(_state: GameState, gemLevel: number): boolean {
  return Number.isInteger(gemLevel) && gemLevel >= 1 && gemLevel <= 10;
}

const BUSY_MESSAGE = '行军或战斗中的装备不可变更';

export function isGeneralGearBusy(state: GameState, generalId: string): boolean {
  const general = state.generals[generalId];
  if (!general || (general.status !== 'idle' && general.status !== 'injured')) return true;
  // 试炼使用虚拟队伍，不依赖真实武将状态被改为战斗中。
  return Object.values(state.activeBattles).some(b => b.secretRealmId && b.units.some(u => u.generalId === generalId));
}

export function isEquipmentBusy(state: GameState, eq: EquipmentInstance): boolean {
  return !!eq.equippedByGeneralId && isGeneralGearBusy(state, eq.equippedByGeneralId);
}

export function setEquipmentLocked(state: GameState, id: string, locked: boolean): ActionResult {
  const eq = state.equipment[id];
  if (!eq) return { ok: false, error: '装备未启用或不存在' };
  if (isEquipmentBusy(state, eq)) return { ok: false, error: BUSY_MESSAGE };
  eq.locked = locked;
  return { ok: true };
}

export function getForgeLevel(state: GameState): number {
  const owned = Object.values(state.cities).filter(c => c.owner === 'player');
  const famous = owned.filter(c => c.kind === 'famous').length;
  if (famous >= 6 || owned.some(c => c.kind === 'luoyang')) return 5;
  if (famous >= 3) return 4;
  if (famous >= 1) return 3;
  return owned.some(c => c.kind === 'pass') ? 2 : 1;
}

export function rollForgeQuality(level: number, rng: SeededRNG): EquipQuality {
  const row = FORGE_LEVELS[level - 1];
  if (!row) throw new RangeError('铁匠铺等级须为 1～5');
  let draw = rng.next() * 100;
  for (const [index, weight] of row.chances.entries()) {
    draw -= weight;
    if (draw < 0) return FORGE_QUALITIES[index];
  }
  throw new Error('铁匠铺品质概率配置不完整');
}

// 同名掉落可能已被分解；历史记录的指向不能因为新物品入包而复活。
function linkedToReceipt(state: GameState, id: string) {
  const contains = (links?: DropLinks) => links && Object.values(links).some(link =>
    link.kind === 'equipment' && link.equipId === id);
  return state.logs.some(log => log.equipId === id || log.sourceEquipId === id) ||
    state.reports.some((report: TrialReport) => report.trialReward?.equipmentId === id ||
      contains(report.rewards?.firstClearLinks) || report.rewards?.teams.some(team => contains(team.dropLinks))) ||
    Object.values(state.secretRealms).some((node: TrialNode) => node.trialReward?.equipmentId === id);
}

/** 只对新生成的装备分配 ID；已在库内的资产启用时沿用原 ID。 */
export function addEquipmentToInventory(state: GameState, eq: EquipmentInstance): EquipmentInstance {
  let id = eq.id;
  let suffix = 0;
  while (state.equipment[id] || state.vault.equipment[id] || linkedToReceipt(state,id)) id = `${eq.id}_${++suffix}`;
  const item = { ...eq, id };
  state.equipment[id] = item;
  return item;
}

export function forgeEquipment(state: GameState, slot: EquipSlot): ActionResult<EquipmentInstance> {
  if (!Object.hasOwn(SLOT_NAMES, slot)) return { ok: false, error: '请选择装备部位' };
  if (state.items.darkIron < FORGE_COST) return { ok: false, error: `打造需要 ${FORGE_COST} 玄铁` };
  const level = getForgeLevel(state);
  const rng = SeededRNG.fromState(state.rngState);
  const quality = rollForgeQuality(level, rng);
  const eq = generateRandomEquipment(quality, FORGE_LEVELS[level - 1].base, rng, undefined, slot);
  const item = addEquipmentToInventory(state, eq);
  state.rngState = rng.getState();
  state.items.darkIron -= FORGE_COST;
  pushWorldLog(state, 'info', `消耗 ${FORGE_COST} 玄铁，打造【${item.name}】（${EQUIP_QUALITY_META[quality].label}）。`,
    { equipId: item.id });
  return { ok: true, data: item };
}

export function generateRandomEquipment(
  quality: EquipQuality,
  levelReq: 1 | 10 | 20 | 30 | 40,
  rng: SeededRNG,
  setAffinity?: BeastAffinity,
  fixedSlot?: EquipSlot,
): EquipmentInstance {
  const slots: EquipSlot[] = ['weapon', 'armor', 'boots', 'mount'];
  const slot = fixedSlot ?? rng.pick(slots);
  const isSet = quality === 'set_purple' || quality === 'set_orange';
  const resolvedAffinity: BeastAffinity | undefined = isSet
    ? (setAffinity ?? rng.pick(['azure_dragon', 'white_tiger', 'vermilion_bird', 'black_tortoise']))
    : undefined;
  const mult = EQUIP_QUALITY_MULT[quality] ?? 1.0;
  const lvScale = 1 + levelReq * 0.08;

  let baseAtk = 0;
  let baseDef = 0;
  let baseHp = 0;
  const primaryStatBonus: Partial<FourStats & { leadership: number }> = {};

  switch (slot) {
    case 'weapon':
      baseAtk = Math.round(14 * lvScale * mult);
      primaryStatBonus.bravery = Math.max(1, Math.round(4 * (lvScale / 2) * mult));
      if (rng.chance(0.4)) {
        primaryStatBonus.intellect = Math.max(1, Math.round(3 * (lvScale / 2) * mult));
      }
      break;
    case 'armor':
      baseDef = Math.round(12 * lvScale * mult);
      baseHp = Math.round(45 * lvScale * mult);
      primaryStatBonus.toughness = Math.max(1, Math.round(4 * (lvScale / 2) * mult));
      break;
    case 'boots':
      baseDef = Math.round(6 * lvScale * mult);
      baseHp = Math.round(25 * lvScale * mult);
      primaryStatBonus.agility = Math.max(1, Math.round(4 * (lvScale / 2) * mult));
      break;
    case 'mount':
      baseAtk = Math.round(8 * lvScale * mult);
      baseHp = Math.round(35 * lvScale * mult);
      primaryStatBonus.leadership = Math.max(1, Math.round(2 * mult));
      primaryStatBonus.bravery = Math.max(1, Math.round(2 * (lvScale / 2.2) * mult));
      break;
  }

  const { affixCount, maxSockets } = EQUIP_QUALITY_META[quality];
  const shuffledPool = rng.shuffle(AFFIX_POOL[slot]);
  const affixes: EquipAffix[] = shuffledPool.slice(0, affixCount).map((tpl) => ({
    key: tpl.key,
    label: tpl.label,
    value: Number((tpl.base * mult * (0.85 + rng.next() * 0.35)).toFixed(tpl.isPercent ? 1 : 0)),
    isPercent: tpl.isPercent,
  }));

  const slotTitle = rng.pick(SLOT_NAMES[slot]);
  const name = resolvedAffinity
    ? `${SET_NAMES[resolvedAffinity]}·${slotTitle}`
    : `${QUALITY_PREFIX[quality]}${slotTitle}`;

  return {
    id: `eq_${quality}_${slot}_${rng.nextInt(100000, 999999)}_${rng.getState()}`,
    name,
    slot,
    quality,
    levelReq,
    enhanceLevel: 0,
    baseAtk,
    baseDef,
    baseHp,
    primaryStatBonus,
    affixes,
    openSockets: 1,
    maxSockets,
    socketedGems: Array.from({ length: maxSockets }, () => null),
    setAffinity: resolvedAffinity,
    equippedByGeneralId: null,
  };
}

/** 展示、继承预览和实战共用同一取整点。 */
export function equipmentBaseStats(eq: EquipmentInstance, level = eq.enhanceLevel) {
  const scale = (value = 0) => Math.round(value * (10 + level) / 10);
  const primary = eq.primaryStatBonus;
  return {
    flatAtk: scale(eq.baseAtk), flatDef: scale(eq.baseDef), flatHp: scale(eq.baseHp),
    bravery: scale(primary.bravery), toughness: scale(primary.toughness),
    intellect: scale(primary.intellect), agility: scale(primary.agility), leadership: scale(primary.leadership),
  };
}

export function getEquipmentBonusSummary(
  state: GameState,
  general: GeneralState,
): EquipmentBonusSummary {
  const summary: EquipmentBonusSummary = {
    flatAtk: 0,
    flatDef: 0,
    flatHp: 0,
    bonusDmg: 0,
    stats: { bravery: 0, toughness: 0, intellect: 0, agility: 0 },
    leadership: 0,
    maxTroopsFlat: 0,
    critPct: 0,
    piercePct: 0,
    dodgePct: 0,
    skillProcPct: 0,
    dmgReducePct: 0,
    physDmgPct: 0,
    strategyDmgPct: 0,
    woundedRatePct: 0,
    troopHpPct: 0,
    strategyIgnoreDefPct: 0,
    firstTurnDmgPct: 0,
    postSkillCritPct: 0,
    killHealPct: 0,
    frontlineRegenPct: 0,
    counterDmgPct: 0,
    marchSpeedPct: 0,
    battleGrainReducePct: 0,
    activeSet2Affinity: null,
    activeSet4Affinity: null,
    resonanceActive: false,
  };

  const setCounts: Partial<Record<BeastAffinity, number>> = {};

  for (const equipId of Object.values(general.equipmentIds)) {
    if (!equipId) continue;
    const eq = state.equipment[equipId];
    if (!eq || !isEquipmentUnsealed(state, eq)) continue;

    const base = equipmentBaseStats(eq);
    summary.flatAtk += base.flatAtk;
    summary.flatDef += base.flatDef;
    summary.flatHp += base.flatHp;
    summary.stats.bravery += base.bravery;
    summary.stats.toughness += base.toughness;
    summary.stats.intellect += base.intellect;
    summary.stats.agility += base.agility;
    summary.leadership += base.leadership;

    for (const af of eq.affixes) {
      switch (af.key) {
        case 'physAtkPct':
          summary.physDmgPct += af.value;
          break;
        case 'strategyDmgPct':
          summary.strategyDmgPct += af.value;
          break;
        case 'critPct':
          summary.critPct += af.value;
          break;
        case 'piercePct':
          summary.piercePct += af.value;
          break;
        case 'skillProcPct':
          summary.skillProcPct += af.value;
          break;
        case 'physReducePct':
        case 'strategyReducePct':
          summary.dmgReducePct += af.value * 0.5;
          break;
        case 'leadershipFlat':
          summary.leadership += af.value;
          break;
        case 'woundedRatePct':
          summary.woundedRatePct += af.value;
          break;
        case 'initFlat':
          summary.stats.agility += Math.round(af.value);
          break;
        case 'dodgePct':
          summary.dodgePct += af.value;
          break;
        case 'marchSpeedPct':
          summary.marchSpeedPct += af.value;
          break;
        case 'maxTroopsFlat':
          summary.maxTroopsFlat += af.value;
          break;
        case 'allStatsFlat':
          summary.stats.bravery += af.value;
          summary.stats.toughness += af.value;
          summary.stats.intellect += af.value;
          summary.stats.agility += af.value;
          break;
        case 'battleGrainReducePct':
          summary.battleGrainReducePct += af.value;
          break;
        default:
          break;
      }
    }

    // 宝石属性
    for (const gem of eq.socketedGems) {
      if (!gem || !isGemUnsealed(state, gem.level)) continue;
      const gCfg = GEMS[gem.type];
      if (!gCfg) continue;
      const val = gCfg.values[Math.max(0, Math.min(9, gem.level - 1))];
      switch (gem.type) {
        case 'bravery':
          summary.stats.bravery += val;
          break;
        case 'intellect':
          summary.stats.intellect += val;
          break;
        case 'toughness':
          summary.stats.toughness += val;
          break;
        case 'agility':
          summary.stats.agility += val;
          break;
        case 'attack':
          summary.flatAtk += val;
          break;
        case 'damage':
          summary.bonusDmg += val;
          break;
        case 'defense':
          summary.flatDef += val;
          break;
        case 'hp':
          summary.flatHp += val;
          break;
        case 'crit':
          summary.critPct += val;
          break;
        case 'pierce':
          summary.piercePct += val;
          break;
      }
    }

    if (eq.setAffinity) {
      setCounts[eq.setAffinity] = (setCounts[eq.setAffinity] ?? 0) + 1;
    }
  }

  // 四大神兽套装 2/4 件效果与相性共鸣
  for (const [affinityStr, count] of Object.entries(setCounts)) {
    const affinity = affinityStr as BeastAffinity;
    if (count < 2) continue;
    const setCfg = BEAST_SETS[affinity];
    if (!setCfg) continue;

    summary.activeSet2Affinity = affinity;
    summary.stats[setCfg.twoPieceBonus.statKey] += setCfg.twoPieceBonus.statVal;
    summary.physDmgPct += setCfg.twoPieceBonus.physDmgPct ?? 0;
    summary.marchSpeedPct += setCfg.twoPieceBonus.marchAndInitPct ?? 0;
    summary.skillProcPct += setCfg.twoPieceBonus.skillProcPct ?? 0;
    summary.troopHpPct += setCfg.twoPieceBonus.troopHpPct ?? 0;

    if (count >= 4) {
      summary.activeSet4Affinity = affinity;
      summary.postSkillCritPct += setCfg.fourPieceBonus.postSkillCritPct ?? 0;
      summary.killHealPct += setCfg.fourPieceBonus.killHealPct ?? 0;
      summary.firstTurnDmgPct += setCfg.fourPieceBonus.firstTurnDmgPct ?? 0;
      summary.dodgePct += setCfg.fourPieceBonus.dodgePct ?? 0;
      summary.strategyIgnoreDefPct += setCfg.fourPieceBonus.strategyIgnoreDefPct ?? 0;
      summary.skillProcPct += setCfg.fourPieceBonus.skillProcPct ?? 0;
      summary.dmgReducePct += setCfg.fourPieceBonus.dmgReducePct ?? 0;
      summary.frontlineRegenPct += setCfg.fourPieceBonus.frontlineRegenPct ?? 0;

      if (general.affinity === affinity) {
        summary.resonanceActive = true;
        const r = setCfg.resonanceBonus;
        const pct = r.allStatsPct / 100;
        summary.stats.bravery += Math.round(general.stats.bravery * pct);
        summary.stats.toughness += Math.round(general.stats.toughness * pct);
        summary.stats.intellect += Math.round(general.stats.intellect * pct);
        summary.stats.agility += Math.round(general.stats.agility * pct) + (r.agilityFlat ?? 0);
        summary.piercePct += r.piercePct ?? 0;
        summary.physDmgPct += r.skillDmgPct ?? 0;
        summary.strategyDmgPct += r.skillDmgPct ?? 0;
        summary.counterDmgPct += r.counterDmgPct ?? 0;
      }
    }
  }

  return summary;
}

/** 传入预览时的原件（null 表示空槽），提交时不得顶掉另一件。 */
export function equipItem(state: GameState, generalId: string, equipId: string, expected?: string | null): ActionResult {
  const general = state.generals[generalId];
  if (!general) return { ok: false, error: '武将不存在' };
  const eq = state.equipment[equipId];
  if (!eq) return { ok: false, error: '装备不存在' };
  if (isGeneralGearBusy(state, generalId)) return { ok: false, error: BUSY_MESSAGE };
  if (eq.equippedByGeneralId && eq.equippedByGeneralId !== generalId) {
    return { ok: false, error: '请先从原武将卸下再换将' };
  }

  const oldEquipId = general.equipmentIds[eq.slot];
  if (expected !== undefined && oldEquipId !== expected) return { ok: false, error: '原装备已变更，请重新比较' };
  if (oldEquipId && state.equipment[oldEquipId]) {
    state.equipment[oldEquipId].equippedByGeneralId = null;
  }

  general.equipmentIds[eq.slot] = equipId;
  eq.equippedByGeneralId = generalId;
  return { ok: true };
}

export function unequipSlot(state: GameState, generalId: string, slot: EquipSlot, expected?: string): ActionResult {
  const general = state.generals[generalId];
  if (!general) return { ok: false, error: '武将不存在' };
  if (isGeneralGearBusy(state, generalId)) return { ok: false, error: BUSY_MESSAGE };
  const equipId = general.equipmentIds[slot];
  if (expected !== undefined && equipId !== expected) return { ok: false, error: '原装备已变更，请重新选择' };
  if (!equipId) return { ok: true };
  if (state.equipment[equipId]) {
    state.equipment[equipId].equippedByGeneralId = null;
  }
  general.equipmentIds[slot] = null;
  return { ok: true };
}

export function enhancementTerms(n: number, discount = 0) {
  return {
    probability: 1 / (1 + (n / 10) ** 2),
    emery: Math.max(1, Math.ceil((10 + Math.floor(n / 5)) * (100 - discount) / 100)),
    copper: 500 + 100 * n,
    risk: n >= 10,
  };
}

export function formatProbability(probability: number): string {
  return `${Number((probability * 100).toPrecision(5))}%`;
}

export function enhancementBlocker(
  state: GameState, eq: EquipmentInstance, protect: boolean,
  terms = enhancementTerms(eq.enhanceLevel, computeEmpireModifiers(state).emeryCostReducePct),
): string {
  if (isEquipmentBusy(state, eq)) return BUSY_MESSAGE;
  if (protect && !terms.risk) return '+10 以下不能使用保护券';
  if (protect && state.items.protectionTickets < 1) return '保护券不足';
  if (state.items.emery < terms.emery) return '金刚砂不足';
  if (state.resources.copper < terms.copper) return '铜钱不足';
  return '';
}

export interface EnhancementResult {
  success: boolean;
  downgraded: boolean;
  usedTicket: boolean;
  level: number;
}

/** ok 表示发生了尝试。判定失败也必须提交材料、等级和随机状态。 */
export function enhanceEquipment(state: GameState, equipId: string, protect = false): ActionResult<EnhancementResult> {
  const eq = state.equipment[equipId];
  if (!eq) return { ok: false, error: '装备未启用或不存在' };
  const n = eq.enhanceLevel;
  const terms = enhancementTerms(n, computeEmpireModifiers(state).emeryCostReducePct);
  const error = enhancementBlocker(state, eq, protect, terms);
  if (error) return { ok: false, error };
  const rng = SeededRNG.fromState(state.rngState);
  const success = rng.next() < terms.probability;
  state.rngState = rng.getState();
  const usedTicket = !success && terms.risk && protect;
  const downgraded = !success && terms.risk && !protect;
  state.items.emery -= terms.emery;
  state.resources.copper -= terms.copper;
  if (usedTicket) state.items.protectionTickets--;
  eq.enhanceLevel += success ? 1 : downgraded ? -1 : 0;
  const outcome = success ? '成功' : usedTicket ? '失败，耗券保级' : downgraded ? '失败降级' : '失败保级';
  pushWorldLog(state, 'info', `【${eq.name}】强化${outcome}：+${n} → +${eq.enhanceLevel}，消耗 ${terms.emery} 金刚砂、${terms.copper} 铜。`,
    { equipId: eq.id });
  return { ok: true, data: { success, downgraded, usedTicket, level: eq.enhanceLevel } };
}

export function startEnhancementBatch(target: number, limit: number, protect: boolean, equipId = '') {
  return { equipId, target, limit, protect, attempts: 0, successes: 0, failures: 0, downgrades: 0, ticketsUsed: 0, stopReason: '' };
}

export type EnhancementBatch = ReturnType<typeof startEnhancementBatch>;

export function stopEnhancementBatch(batch: EnhancementBatch, reason = '手动停止'): EnhancementBatch {
  return { ...batch, stopReason: batch.stopReason || reason };
}

function batchStopReason(eq: EquipmentInstance, batch: EnhancementBatch): string {
  if (batch.stopReason) return batch.stopReason;
  if (batch.equipId && batch.equipId !== eq.id) return '强化目标已变更';
  if (![batch.target, batch.limit].every(x => Number.isSafeInteger(x) && x > 0)) return '目标与次数须为正整数';
  if (eq.enhanceLevel >= batch.target) return '达到目标';
  if (batch.attempts >= batch.limit) return '达到次数上限';
  return '';
}

/** 每次只结算一次，交还 UI 事件循环，停止后不能继续扣费。 */
export function stepEnhancementBatch(state: GameState, equipId: string, batch: EnhancementBatch): ActionResult<EnhancementBatch> {
  const eq = state.equipment[equipId];
  if (!eq) return { ok: false, error: '装备未启用或不存在' };
  const error = batchStopReason(eq, batch);
  if (error) return { ok: false, error };
  const result = enhanceEquipment(state, equipId, batch.protect && eq.enhanceLevel >= 10);
  if (!result.data) return { ok: false, error: result.error };
  const next = { ...batch, equipId, attempts: batch.attempts + 1 };
  if (result.data.success) next.successes++;
  else next.failures++;
  if (result.data.downgraded) next.downgrades++;
  if (result.data.usedTicket) next.ticketsUsed++;
  next.stopReason = batchStopReason(eq, next) || enhancementBlocker(state, eq, next.protect && eq.enhanceLevel >= 10);
  return { ok: true, data: next };
}

export function addGemToInventory(state: GameState, type: GemType, level: number, count = 1): void {
  if (!Number.isSafeInteger(count) || count <= 0 || !isGemUnsealed(state, level) || !Object.hasOwn(GEMS, type)) return;
  const existing = state.gems.find((g) => g.type === type && g.level === level);
  if (existing) {
    existing.count += count;
  } else {
    const prefix = `gem_${type}_${level}_`;
    let i = state.gems.length + 1;
    while (state.vault.gems.some(g => g.id === prefix + i) || state.gems.some(g => g.id === prefix + i)) i++;
    state.gems.push({ id: prefix + i, type, level, count });
  }
}

export function isBulkDecomposable(eq: EquipmentInstance): boolean {
  return !eq.locked && !eq.equippedByGeneralId && eq.enhanceLevel === 0 &&
    (eq.quality === 'white' || eq.quality === 'green');
}

export function previewDecomposition(items: EquipmentInstance[]) {
  const darkIron = items.reduce((sum, eq) => sum + DARK_IRON_YIELD[eq.quality], 0);
  const gemsReturned = items.reduce((sum, eq) => sum + eq.socketedGems.filter(Boolean).length, 0);
  return { count: items.length, darkIron, gemsReturned };
}

type Decomposition = ReturnType<typeof previewDecomposition>;

function consumeEquipment(state: GameState, items: EquipmentInstance[]): ActionResult<Decomposition> {
  const data = previewDecomposition(items);
  for (const eq of items) {
    for (const gem of eq.socketedGems) if (gem) addGemToInventory(state, gem.type, gem.level);
    delete state.equipment[eq.id];
  }
  state.items.darkIron += data.darkIron;
  pushWorldLog(state, 'info', `分解 ${data.count} 件装备，获得 ${data.darkIron} 玄铁，退回 ${data.gemsReturned} 颗宝石。`,
    { item: 'darkIron' });
  return { ok: true, data };
}

export function bulkDecomposeEquipment(state: GameState): ActionResult<Decomposition> {
  const items = Object.values(state.equipment).filter(isBulkDecomposable);
  if (!items.length) return { ok: false, error: '没有可批量分解的未强化白绿装' };
  return consumeEquipment(state, items);
}

export function decomposeEquipment(state: GameState, equipId: string, confirmed = false): ActionResult<Decomposition> {
  const eq = state.equipment[equipId];
  if (!eq) return { ok: false, error: '装备未启用或不存在' };
  if (eq.equippedByGeneralId) return { ok: false, error: '请先卸下装备再分解' };
  if (eq.locked) return { ok: false, error: '锁定装备不可分解' };
  if (!confirmed && (eq.enhanceLevel > 0 || ['purple', 'set_purple', 'set_orange'].includes(eq.quality))) {
    return { ok: false, error: '强化或紫色以上装备须单独确认永久销毁' };
  }
  return consumeEquipment(state, [eq]);
}

export function inheritEnhancement(state: GameState, sourceId: string, targetId: string, confirmed = false): ActionResult {
  const src = state.equipment[sourceId];
  const dst = state.equipment[targetId];
  if (!src || !dst) return { ok: false, error: '须使用本局已启用的装备' };
  if (src === dst || src.slot !== dst.slot) return { ok: false, error: '须选择同部位的两件不同装备' };
  if (src.equippedByGeneralId || dst.equippedByGeneralId || src.locked || dst.locked) {
    return { ok: false, error: '请先卸下并解锁两件装备' };
  }
  if (src.enhanceLevel <= dst.enhanceLevel) return { ok: false, error: '来源强化等级必须高于目标' };
  if (state.items.darkIron < 1) return { ok: false, error: '继承需要 1 玄铁' };
  if (!confirmed) return { ok: false, error: '请确认覆盖目标强化等级' };
  state.items.darkIron--;
  dst.enhanceLevel = src.enhanceLevel;
  src.enhanceLevel = 0;
  pushWorldLog(state, 'info', `消耗 1 玄铁，【${dst.name}】继承 +${dst.enhanceLevel}，【${src.name}】归零。`,
    { equipId: dst.id, sourceEquipId: src.id });
  return { ok: true };
}

export function openEquipSocket(state: GameState, equipId: string): ActionResult {
  const eq = state.equipment[equipId];
  if (!eq) return { ok: false, error: '装备不存在' };
  if (isEquipmentBusy(state, eq)) return { ok: false, error: BUSY_MESSAGE };
  if (eq.openSockets >= eq.maxSockets) {
    return { ok: false, error: `该装备孔位已全开（${eq.openSockets}/${eq.maxSockets}）` };
  }

  const nextSocket = eq.openSockets + 1;
  if (nextSocket === 2) {
    if (state.items.socketLow < 1) return { ok: false, error: '缺少「初级开孔符」' };
    state.items.socketLow -= 1;
  } else if (nextSocket === 3) {
    if (state.items.socketMid < 1) return { ok: false, error: '缺少「中级开孔符」' };
    state.items.socketMid -= 1;
  } else if (nextSocket === 4) {
    if (state.items.socketHigh < 1) return { ok: false, error: '缺少「高级开孔符」' };
    state.items.socketHigh -= 1;
  }

  eq.openSockets = nextSocket;
  return { ok: true };
}

export function socketGem(
  state: GameState,
  equipId: string,
  socketIndex: number,
  gemType: GemType,
  gemLevel: number,
): ActionResult {
  const eq = state.equipment[equipId];
  if (!eq) return { ok: false, error: '装备不存在' };
  if (isEquipmentBusy(state, eq)) return { ok: false, error: BUSY_MESSAGE };
  if (!Number.isInteger(socketIndex) || socketIndex < 0 || socketIndex >= eq.openSockets) {
    return { ok: false, error: '孔位未开启或索引无效' };
  }
  if (!isGemUnsealed(state, gemLevel)) {
    return { ok: false, error: '宝石等级无效' };
  }

  for (let i = 0; i < eq.socketedGems.length; i++) {
    if (i === socketIndex) continue;
    const other = eq.socketedGems[i];
    if (other && other.type === gemType) {
      const gemName = GEMS[gemType]?.name ?? gemType;
      return { ok: false, error: `宝石同名互斥：该装备已镶嵌【${gemName}】，不可重复镶嵌` };
    }
  }

  const invItem = state.gems.find((g) => g.type === gemType && g.level === gemLevel && g.count > 0);
  if (!invItem) {
    return { ok: false, error: '包裹中无此等级宝石' };
  }

  const prevGem = eq.socketedGems[socketIndex];
  if (prevGem) {
    addGemToInventory(state, prevGem.type, prevGem.level, 1);
  }

  invItem.count -= 1;
  if (invItem.count <= 0) {
    state.gems = state.gems.filter((g) => g.count > 0);
  }

  eq.socketedGems[socketIndex] = { type: gemType, level: gemLevel };
  return { ok: true };
}

export function unsocketGem(state: GameState, equipId: string, socketIndex: number): ActionResult {
  const eq = state.equipment[equipId];
  if (!eq) return { ok: false, error: '装备不存在' };
  if (isEquipmentBusy(state, eq)) return { ok: false, error: BUSY_MESSAGE };
  if (!Number.isInteger(socketIndex) || socketIndex < 0 || socketIndex >= eq.openSockets) {
    return { ok: false, error: '孔位索引无效' };
  }

  const gem = eq.socketedGems[socketIndex];
  if (!gem) return { ok: true };

  addGemToInventory(state, gem.type, gem.level, 1);
  eq.socketedGems[socketIndex] = null;
  return { ok: true };
}

export function mergeGems(
  state: GameState,
  gemType: GemType,
  level: number,
  mergeAll = false,
): ActionResult<{ attempts: number; mergedCount: number; failedCount: number; targetLevel: number }> {
  if (!Number.isInteger(level) || level < 1 || level >= 10) {
    return { ok: false, error: '宝石最高 10 级，无法继续合成' };
  }
  const invItem = state.gems.find((g) => g.type === gemType && g.level === level);
  if (!invItem || invItem.count < 3) {
    return { ok: false, error: '合成需要至少 3 颗同级同类宝石' };
  }

  const times = mergeAll ? Math.floor(invItem.count / 3) : 1;
  invItem.count -= times * 3;
  if (invItem.count <= 0) {
    state.gems = state.gems.filter((g) => g.count > 0);
  }
  const rng = SeededRNG.fromState(state.rngState);
  const chance = GEM_MERGE_PERCENT[level - 1] / 100;
  let mergedCount = 0;
  for (let i = 0; i < times; i++) if (rng.next() < chance) mergedCount++;
  state.rngState = rng.getState();
  addGemToInventory(state, gemType, level + 1, mergedCount);
  const failedCount = times - mergedCount;
  pushWorldLog(state, 'info', `Lv.${level} ${GEMS[gemType].name}合成：成功 ${mergedCount}，失败 ${failedCount}，消耗 ${times * 3} 颗。`,
    { gemType, gemLevel: mergedCount ? level + 1 : level });
  return { ok: true, data: { attempts: times, mergedCount, failedCount, targetLevel: level + 1 } };
}
