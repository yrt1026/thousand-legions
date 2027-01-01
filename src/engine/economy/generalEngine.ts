import type {
  FourStats,
  GeneralQuality,
  GeneralTemplate,
  TargetPreference,
  TroopTypeId,
} from '../../types/config';
import type { ActionResult } from '../../types/events';
import type {
  FiefState,
  GameState,
  GeneralPills,
  GeneralState,
  TavernCandidate,
} from '../../types/state';
import {
  BATTLE_PILL_BREW_COST,
  BLUE_TO_PURPLE_GROWTH_BONUS,
  DEFAULT_CARRIED_GRAIN_TURNS,
  DESTINIES,
  EXP_BOOK_VALUE,
  GENERAL_TEMPLATE_MAP,
  GENERAL_TEMPLATES,
  GENERAL_TRIALS,
  POOL_OFFICERS,
  INJURY_HEAL_GOLD_PER_DAY,
  PILL_VITALITY_TROOPS_PCT,
  TROOPS,
  WOUNDED_BASE_RATE_PCT,
  WOUNDED_RATE_CAP_PCT,
  getBuildingLevelRow,
  getExpToNextLevel,
  getGeneralStatsAtLevel,
} from '../../data';
import { SeededRNG } from '../rng';
import {
  computeEmpireModifiers,
  pushWorldLog,
  type EmpireModifiers,
} from './domesticAndCourt';
import { getEquipmentBonusSummary, isGeneralGearBusy } from './equipAndGemEngine';
import { canRecruit, collectedGeneral, createRecruitPool, TAVERN_PRICE } from './generalCollection';
export * from './generalCollection';

const QUALITY_RANK: Record<GeneralQuality, number> = {
  white: 0,
  green: 1,
  blue: 2,
  purple: 3,
  orange: 4,
};

const VALID_TARGET_PREFS: readonly TargetPreference[] = [
  'nearest',
  'highest_troops',
  'lowest_troops',
  'highest_attack',
];

export const GENERAL_LEVEL_CAP = 40;
const STAT_KEYS = ['bravery', 'toughness', 'intellect', 'agility'] as const;

export function getGeneralCapacity(state: GameState): number {
  const cities = Object.values(state.cities);
  const conquests = cities.filter(c => c.kind !== 'capital' && c.owner === 'player');
  if (conquests.some(c => c.kind === 'luoyang')) return 35;
  return Math.min(35, 6 + Math.floor(29 * conquests.length / Math.max(1, cities.length - 1)));
}

function normalizeWeights(stats: FourStats): FourStats {
  const sum = stats.bravery + stats.toughness + stats.intellect + stats.agility;
  if (sum <= 0) {
    return { bravery: 0.25, toughness: 0.25, intellect: 0.25, agility: 0.25 };
  }
  return {
    bravery: stats.bravery / sum,
    toughness: stats.toughness / sum,
    intellect: stats.intellect / sum,
    agility: stats.agility / sum,
  };
}

export function getLocalFiefForGeneral(state: GameState, general: GeneralState): FiefState | undefined {
  const currentCityFiefId = state.cities[general.currentCityId]?.fiefId;
  if (currentCityFiefId && state.fiefs[currentCityFiefId]) {
    return state.fiefs[currentCityFiefId];
  }
  if (general.fiefId && state.fiefs[general.fiefId]?.cityId === general.currentCityId) {
    return state.fiefs[general.fiefId];
  }
  return undefined;
}

export function createGeneralFromTemplate(
  template: GeneralTemplate,
  level: number,
  cityId: string,
  fiefId: string | null,
  id: string,
): GeneralState {
  const lv = Math.min(GENERAL_LEVEL_CAP, Math.max(1, Math.floor(level)));
  const stats = getGeneralStatsAtLevel(template, lv);

  // 新招募武将初始均处于 0 转，须达 Lv.20 / Lv.40 后消耗初级/高级转职书手动晋升
  const promotionTier: 0 | 1 | 2 = 0;

  return {
    id,
    templateId: template.id,
    name: template.name,
    quality: template.quality,
    canPromotePurple: template.canPromotePurple,
    generalClass: template.generalClass,
    affinity: template.affinity,
    level: lv,
    exp: 0,
    leadership: template.leadership,
    stats,
    stars: template.isPoolOfficer ? undefined : 1,
    washWeights: normalizeWeights(template.baseStatsLv1),
    pendingWashStats: null,
    promotionTier,
    skillId: template.skillId,
    skillLevel: Math.max(1, Math.min(5, Math.floor(lv / 10) + 1)),
    troopTypeId: null,
    troopCount: 0,
    carriedGrainTurns: DEFAULT_CARRIED_GRAIN_TURNS,
    targetPreference: 'nearest',
    pills: {
      power: false,
      defense: false,
      vitality: false,
    },
    equipmentIds: {
      weapon: null,
      armor: null,
      boots: null,
      mount: null,
    },
    fiefId,
    currentCityId: cityId,
    injuryDaysRemaining: 0,
    status: 'idle',
    reincarnationStars: 0,
    bonusReincarnationPoints: 0,
    battlesFought: 0,
  };
}

function starBonus(g: GeneralState) {
  return 3 * ((g.stars ?? 1) - 1);
}

function washDistribution(stats: FourStats, bonus: number): FourStats {
  const base = { ...stats };
  for (const key of STAT_KEYS) base[key] -= bonus;
  return normalizeWeights(base);
}

/** 从本级模板重建，避免逐级四舍五入漂移；洗髓只重分配裸四维，星级始终最后平加。 */
function rebuildStats(g: GeneralState, pendingWeights?: FourStats) {
  const tpl = GENERAL_TEMPLATE_MAP[g.templateId];
  const base = getGeneralStatsAtLevel(tpl, g.level);
  const original = normalizeWeights(tpl.baseStatsLv1);
  if (g.awakenedPurple) {
    for (const key of STAT_KEYS) base[key] = Math.round(base[key] * (1 + BLUE_TO_PURPLE_GROWTH_BONUS));
  }
  const total = STAT_KEYS.reduce((sum, key) => sum + base[key], 0);
  const distribute = (weights: FourStats, washed: boolean) => {
    const result = { ...base };
    if (washed) {
      for (const key of STAT_KEYS) result[key] = Math.round(total * weights[key]);
      result.bravery += total - STAT_KEYS.reduce((sum, key) => sum + result[key], 0);
    }
    for (const key of STAT_KEYS) result[key] += starBonus(g);
    return result;
  };
  g.stats = distribute(g.washWeights, STAT_KEYS.some(key => g.washWeights[key] !== original[key]));
  if (pendingWeights) g.pendingWashStats = distribute(pendingWeights, true);
}

export function resetHistoricalGeneral(gen: GeneralState, cityId: string, fiefId: string | null): GeneralState {
  const g = createGeneralFromTemplate(GENERAL_TEMPLATE_MAP[gen.templateId], 1, cityId, fiefId, gen.id);
  g.stars = gen.stars ?? 1;
  g.quality = gen.quality;
  g.awakenedPurple = gen.awakenedPurple;
  g.washWeights = { ...gen.washWeights };
  rebuildStats(g);
  return g;
}

export function getGeneralMaxTroops(
  state: GameState,
  general: GeneralState,
  mods?: EmpireModifiers,
): number {
  const effectiveMods = mods ?? computeEmpireModifiers(state);
  const eq = getEquipmentBonusSummary(state, general);
  const effectiveLeadership = Math.min(100, general.leadership + eq.leadership);
  const base = 50 + general.level * effectiveLeadership;

  // 校场带兵上限加成（取武将所属封地或当前城池封地的校场 secondaryValue）
  let rallyPct = 0;
  const fief =
    (general.fiefId ? state.fiefs[general.fiefId] : undefined) ??
    (state.cities[general.currentCityId]?.fiefId
      ? state.fiefs[state.cities[general.currentCityId].fiefId!]
      : undefined);
  if (fief) {
    let bestRallyLv = 0;
    for (const plot of fief.plots) {
      if (plot.buildingId === 'rally_ground' && plot.level > bestRallyLv) {
        bestRallyLv = plot.level;
      }
    }
    if (bestRallyLv > 0) {
      const row = getBuildingLevelRow('rally_ground', bestRallyLv);
      rallyPct = row?.secondaryValue ?? 0;
    }
  }

  const vitalityPct = general.pills?.vitality ? PILL_VITALITY_TROOPS_PCT : 0;
  // mods.maxTroopsBonusPct 已汇总统兵科技 + 朝堂太常 + 爵位
  const totalPct =
    effectiveMods.maxTroopsBonusPct + rallyPct + effectiveMods.hqMaxTroopsPct + vitalityPct;
  return Math.floor(base * (1 + totalPct / 100)) + Math.round(eq.maxTroopsFlat);
}

function rollGreenAffinity(state: GameState, officer: GeneralState) {
  const rng = SeededRNG.fromState(state.rngState);
  officer.affinity = rng.pick(['azure_dragon', 'white_tiger', 'vermilion_bird', 'black_tortoise'] as const);
  state.rngState = rng.getState();
}

function getStarterTroopForClass(generalClass: GeneralState['generalClass']): TroopTypeId {
  if (generalClass === 'cavalry') return 'cavalry_1';
  if (generalClass === 'archer') return 'archer_1';
  return 'infantry_1';
}

export function grantStarterGenerals(state: GameState): void {
  const capital =
    Object.values(state.cities).find((c) => c.kind === 'capital') ??
    Object.values(state.cities).find((c) => c.owner === 'player');
  if (!capital) return;
  const fiefId = capital.fiefId;

  const destiny = DESTINIES[state.destinyId];
  const preferredBlue = {
    liang: 'G24', yang: 'G22', yi: 'G21', yu: 'G18', yong: 'G23',
    qing: 'G25', xu: 'G20', you: 'G24', ning: 'G19',
  };
  const grantBlue = (preferredId: string, role: string) => {
    const preferred = GENERAL_TEMPLATE_MAP[preferredId];
    const available = GENERAL_TEMPLATES.filter(t => t.quality === 'blue' && !GENERAL_TRIALS[t.id]
      && !Object.values(state.generals).some(g => g.templateId === t.id));
    const tpl = available.find(t => t.id === preferredId)
      ?? available.find(t => t.generalClass === preferred.generalClass) ?? available[0];
    const saved = state.vault.generals[tpl.id];
    const gen = saved ? resetHistoricalGeneral(saved, capital.id, fiefId)
      : createGeneralFromTemplate(tpl, 1, capital.id, fiefId, `gen_starter_${role}_${tpl.id}`);
    delete state.vault.generals[tpl.id];
    state.generals[gen.id] = gen;
    return gen;
  };
  const mainGen = grantBlue(preferredBlue[state.destinyId], 'main');
  const greenTpl = POOL_OFFICERS[0];
  const deputyGen = createGeneralFromTemplate(greenTpl, 1, capital.id, fiefId, `gen_starter_sub_${greenTpl.id}`);
  rollGreenAffinity(state, deputyGen);
  state.generals[deputyGen.id] = deputyGen;

  // 若选「雍」天命，额外再赠 1 名蓝将步兵统领
  if (destiny?.starterGrant.bonusBlueInfantryGeneral) {
    grantBlue('G23', 'bonus');
  }

  // 国都预备 1 级步 320 / 骑 180 / 弓 160，并为主将满编对应职业 1 级兵
  if (fiefId && state.fiefs[fiefId]) {
    const fief = state.fiefs[fiefId];
    fief.reserveTroops.infantry_1 = (fief.reserveTroops.infantry_1 ?? 0) + 320;
    fief.reserveTroops.cavalry_1 = (fief.reserveTroops.cavalry_1 ?? 0) + 180;
    fief.reserveTroops.archer_1 = (fief.reserveTroops.archer_1 ?? 0) + 160;

    const starterTroop = getStarterTroopForClass(mainGen.generalClass);
    const mainMax = getGeneralMaxTroops(state, mainGen);
    const stock = fief.reserveTroops[starterTroop] ?? 0;
    const take = Math.min(stock, mainMax);
    if (take > 0) {
      mainGen.troopTypeId = starterTroop;
      mainGen.troopCount = take;
      fief.reserveTroops[starterTroop] = stock - take;
      if (fief.reserveTroops[starterTroop] === 0) {
        delete fief.reserveTroops[starterTroop];
      }
    }
  }

  pushWorldLog(state, 'info', `开局迎得名将【${mainGen.name}】与偏将【${deputyGen.name}】辅佐霸业！`,
    { generalId: mainGen.id, otherGeneralIds: [deputyGen.id] });
}

export function refreshTavern(state: GameState, useGold: boolean | 'token' = false): ActionResult<TavernCandidate[]> {
  const copperCost = 1000;
  const goldCost = 10;

  if (useGold === 'token') {
    if (state.items.recruitToken < 1) return { ok: false, error: '招贤令不足' };
    state.items.recruitToken--;
  } else if (useGold) {
    if (state.gold < goldCost) {
      return { ok: false, error: `黄金不足（高级刷新需 ${goldCost} 黄金）` };
    }
    state.gold -= goldCost;
  } else {
    if (state.resources.copper < copperCost) {
      return { ok: false, error: `铜钱不足（刷新酒馆需 ${copperCost} 铜钱）` };
    }
    state.resources.copper -= copperCost;
  }

  const rng = SeededRNG.fromState(state.rngState);
  const pool = createRecruitPool(state, useGold === true ? 'gold' : 'normal');
  const candidates: TavernCandidate[] = [];

  for (let i = 0; i < 4; i++) {
    const tpl = pool.draw(rng);
    candidates.push({
      id: `tav_${state.rngState}_${i}_${tpl.id}`,
      templateId: tpl.id,
      name: tpl.name,
      quality: tpl.quality,
      generalClass: tpl.generalClass,
      leadership: tpl.leadership,
      costCopper: TAVERN_PRICE[tpl.quality],
      costGold: 0,
    });
  }

  state.rngState = rng.getState();
  state.tavern = candidates;
  return { ok: true, data: candidates };
}

export function recruitFromTavern(state: GameState, candidateId: string): ActionResult<GeneralState> {
  const idx = state.tavern.findIndex((c) => c.id === candidateId);
  if (idx === -1) return { ok: false, error: '该武将已离开酒馆' };
  const candidate = state.tavern[idx];

  const tpl = GENERAL_TEMPLATE_MAP[candidate.templateId];
  if (!tpl || !canRecruit(state, tpl.id)) return { ok: false, error: '尚未开放该武将招募资格' };
  const cost = TAVERN_PRICE[tpl.quality];
  if (state.resources.copper < cost) return { ok: false, error: `铜钱不足（需 ${cost} 铜钱）` };
  const result = collectRecruit(state, tpl);
  if (result.ok) {
    state.resources.copper -= cost;
    state.tavern.splice(idx, 1);
  }
  return result;
}

function collectRecruit(state: GameState, tpl: GeneralTemplate): ActionResult<GeneralState> {
  const existing = collectedGeneral(state, tpl.id);
  if (existing) {
    state.cards[tpl.id] = (state.cards[tpl.id] ?? 0) + 1;
    pushWorldLog(state, 'info', `已收藏【${tpl.name}】，获得同名卡 ×1。`, { templateId: tpl.id });
    return { ok: true, data: existing };
  }
  const full = Object.keys(state.generals).length >= getGeneralCapacity(state);
  if (full && tpl.isPoolOfficer) return { ok: false, error: '已满员，临时绿将不能暂存' };
  const capital = Object.values(state.cities).find(c => c.kind === 'capital')!;
  const id = tpl.isPoolOfficer ? `gen_${tpl.id}_${state.rngState}` : `gen_${tpl.id}`;
  const gen = createGeneralFromTemplate(tpl, 1, capital.id, capital.fiefId, id);
  if (tpl.isPoolOfficer) rollGreenAffinity(state, gen);
  if (full) {
    state.benched[tpl.id] = gen;
  } else {
    state.generals[id] = gen;
  }
  pushWorldLog(state, 'info', `招得【${tpl.name}】${full ? '，已暂存，有空位时可免费启用' : '，已在国都待命'}。`,
    full ? { templateId: tpl.id } : { generalId: gen.id, cityId: capital.id });
  return { ok: true, data: gen };
}

export function drawWithSouls(state: GameState): ActionResult<GeneralState> {
  if (state.items.souls < 10) return { ok: false, error: '需要 10 将魂' };
  const rng = SeededRNG.fromState(state.rngState);
  const result = collectRecruit(state, createRecruitPool(state, 'souls').draw(rng));
  if (result.ok) {
    state.items.souls -= 10;
    state.rngState = rng.getState();
  }
  return result;
}

export function resumeGeneral(state: GameState, id: string): ActionResult {
  const gen = state.resting[id];
  if (!gen || gen.id !== id || state.generals[id] || collectedGeneral(state, gen.templateId) !== gen) {
    return { ok: false, error: '无可复出的休整武将' };
  }
  if (Object.keys(state.generals).length >= getGeneralCapacity(state)) return { ok: false, error: '武将容量已满' };
  const city = state.cities[gen.currentCityId];
  if (!city || city.owner !== 'player') return { ok: false, error: '原驻地不可用' };
  state.generals[id] = gen;
  delete state.resting[id];
  pushWorldLog(state, 'info', `【${gen.name}】已免费复出，驻守${city.name}。`, { generalId: gen.id, cityId: city.id });
  return { ok: true };
}

export function activateBenched(state: GameState, id: string): ActionResult {
  const gen = state.benched[id];
  if (!gen || gen.templateId !== id || !canRecruit(state, id) || state.vault.generals[id]
    || Object.values(state.resting).some(g => g.templateId === id)
    || Object.values(state.generals).some(g => g.templateId === id)) {
    return { ok: false, error: '无可启用的暂存武将' };
  }
  if (Object.keys(state.generals).length >= getGeneralCapacity(state)) return { ok: false, error: '武将容量已满' };
  const capital = Object.values(state.cities).find(c => c.kind === 'capital')!;
  gen.currentCityId = capital.id;
  gen.fiefId = capital.fiefId;
  state.generals[gen.id] = gen;
  delete state.benched[id];
  pushWorldLog(state, 'info', `已免费启用【${gen.name}】，在国都待命。`, { generalId: gen.id, cityId: capital.id });
  return { ok: true };
}

export function grantGeneralExp(
  general: GeneralState,
  amount: number,
  maxLevel = GENERAL_LEVEL_CAP,
): { leveledUp: boolean; newLevel: number } {
  maxLevel = Math.min(maxLevel, GENERAL_LEVEL_CAP);
  if (!Number.isFinite(amount) || amount <= 0 || general.level >= maxLevel) {
    return { leveledUp: false, newLevel: general.level };
  }

  const startLv = general.level;
  general.exp += Math.round(amount);

  while (general.level < maxLevel) {
    const need = getExpToNextLevel(general.level);
    if (general.exp < need) break;
    general.exp -= need;
    general.level += 1;
  }
  if (general.level !== startLv) {
    rebuildStats(general, general.pendingWashStats ? washDistribution(general.pendingWashStats, starBonus(general)) : undefined);
  }

  if (general.level >= maxLevel) {
    general.exp = 0;
  }

  return { leveledUp: general.level > startLv, newLevel: general.level };
}

export function expToLevel(g: GeneralState, target = GENERAL_LEVEL_CAP): number {
  let need = -g.exp;
  for (let lv = g.level; lv < Math.min(target, GENERAL_LEVEL_CAP); lv++) need += getExpToNextLevel(lv);
  return Math.max(0, need);
}

export function applyCombatExp(state: GameState, gen: GeneralState, amount: number): number {
  if (!Number.isFinite(amount) || amount <= 0) return 0;
  const overflow = Math.max(0, Math.round(amount) - expToLevel(gen));
  grantGeneralExp(gen, amount);
  state.freeExp += overflow;
  return overflow;
}

export function washGeneralStats(general: GeneralState, state: GameState): ActionResult<FourStats> {
  if (state.resting[general.id]) return { ok: false, error: '休整中，不能洗髓' };
  if (state.items.marrowPill < 1) {
    return { ok: false, error: '缺少「洗髓丹」' };
  }
  state.items.marrowPill -= 1;

  const total =
    general.stats.bravery +
    general.stats.toughness +
    general.stats.intellect +
    general.stats.agility - 4 * starBonus(general);

  const rng = SeededRNG.fromState(state.rngState);
  const rawB = 0.5 + rng.next() * 1.5;
  const rawT = 0.5 + rng.next() * 1.5;
  const rawI = 0.5 + rng.next() * 1.5;
  const rawA = 0.5 + rng.next() * 1.5;
  state.rngState = rng.getState();

  const rawSum = rawB + rawT + rawI + rawA;
  const rolled: FourStats = {
    bravery: Math.max(5, Math.round((total * rawB) / rawSum)),
    toughness: Math.max(5, Math.round((total * rawT) / rawSum)),
    intellect: Math.max(5, Math.round((total * rawI) / rawSum)),
    agility: Math.max(5, Math.round((total * rawA) / rawSum)),
  };

  const diff = total - (rolled.bravery + rolled.toughness + rolled.intellect + rolled.agility);
  rolled.bravery = Math.max(1, rolled.bravery + diff);
  for (const key of STAT_KEYS) rolled[key] += starBonus(general);

  general.pendingWashStats = rolled;
  return { ok: true, data: rolled };
}

export function commitWashStats(general: GeneralState, accept: boolean): ActionResult {
  if (!general.pendingWashStats) {
    return { ok: false, error: '当前无待确认的洗髓方案' };
  }
  if (accept) {
    general.stats = { ...general.pendingWashStats };
    general.washWeights = washDistribution(general.stats, starBonus(general));
  }
  general.pendingWashStats = null;
  return { ok: true };
}

export function promoteGeneralClass(state: GameState, generalId: string): ActionResult {
  const general = state.generals[generalId];
  if (!general) return { ok: false, error: '武将不存在' };

  if (general.promotionTier === 0) {
    if (general.level < 20) return { ok: false, error: '一转需要武将达到 Lv.20' };
    if (state.items.classBook1 < 1) return { ok: false, error: '缺少「初级转职书」' };
    state.items.classBook1 -= 1;
    general.promotionTier = 1;
    general.skillLevel = Math.max(general.skillLevel, 3);
    pushWorldLog(state, 'info', `【${general.name}】完成一转，职业精通与技能大幅提升！`, { generalId });
    return { ok: true };
  }

  if (general.promotionTier === 1) {
    if (general.level < 40) return { ok: false, error: '二转需要武将达到 Lv.40' };
    if (state.items.classBook2 < 1) return { ok: false, error: '缺少「高级转职书」' };
    state.items.classBook2 -= 1;
    general.promotionTier = 2;
    general.skillLevel = Math.max(general.skillLevel, 5);
    pushWorldLog(state, 'info', `【${general.name}】完成二转，解锁终极技能形态！`, { generalId });
    return { ok: true };
  }

  return { ok: false, error: '该武将已完成全部转职' };
}

/** 03 §八：与升级、轮回共用模板重算，洗髓待选方案也按新总量重分配。 */
function awakenedStats(g: GeneralState) {
  const draft = { ...g, awakenedPurple: true };
  rebuildStats(draft, g.pendingWashStats ? washDistribution(g.pendingWashStats, starBonus(g)) : undefined);
  return { stats: draft.stats, pendingWashStats: draft.pendingWashStats };
}

export function previewAwakening(g: GeneralState): FourStats {
  return awakenedStats(g).stats;
}

export function awakeningBlocker(state: GameState, generalId: string): string | undefined {
  const general = state.generals[generalId];
  if (!general) return '武将未启用';
  if (general.awakenedPurple) return '已觉醒升紫';
  if (general.quality !== 'blue' || !GENERAL_TEMPLATE_MAP[general.templateId]?.canPromotePurple) {
    return '仅孙权、周瑜、陆逊、貂蝉、黄忠的蓝将形态可觉醒';
  }
  if (isGeneralGearBusy(state, generalId)) return '行军、战斗或试炼中，不能觉醒';
  if (general.level !== GENERAL_LEVEL_CAP || general.promotionTier !== 2) return '需满 Lv.40 且完成二转后方可觉醒升紫';
  if (!(state.items.awakenScroll >= 1)) return '缺少「名将觉醒帖」';
}

export function awakenBlueToPurple(state: GameState, generalId: string): ActionResult {
  const error = awakeningBlocker(state, generalId);
  if (error) return { ok: false, error };
  const general = state.generals[generalId];
  const recalculated = awakenedStats(general);
  state.items.awakenScroll -= 1;
  general.quality = 'purple';
  general.awakenedPurple = true;
  Object.assign(general, recalculated);

  pushWorldLog(state, 'info', `【${general.name}】觉醒升紫，模板裸四维永久 +10%！`, { generalId });
  return { ok: true };
}

/** 1 将选定 1 种主力兵种（1~4 级步/骑/弓）并从所在封地预备兵库拨入 */
export function assignGeneralTroop(
  state: GameState,
  generalId: string,
  troopTypeId: TroopTypeId | null,
  count: number,
): ActionResult {
  const general = state.generals[generalId];
  if (!general) return { ok: false, error: '武将不存在' };
  if (general.status !== 'idle') return { ok: false, error: '只能给闲置武将调整兵力编组' };

  const fief = getLocalFiefForGeneral(state, general);
  if (!fief) return { ok: false, error: '武将所在城池无封地兵库' };

  if (troopTypeId === null || count <= 0) {
    if (general.troopTypeId && general.troopCount > 0) {
      fief.reserveTroops[general.troopTypeId] =
        (fief.reserveTroops[general.troopTypeId] ?? 0) + general.troopCount;
    }
    general.troopTypeId = null;
    general.troopCount = 0;
    return { ok: true };
  }

  if (!TROOPS[troopTypeId]) {
    return { ok: false, error: '兵种不存在' };
  }

  const maxTroops = getGeneralMaxTroops(state, general);
  const availableStock =
    (fief.reserveTroops[troopTypeId] ?? 0) +
    (general.troopTypeId === troopTypeId ? general.troopCount : 0);

  if (availableStock <= 0) {
    return { ok: false, error: '封地预备兵库中无该兵种' };
  }

  const assignCount = Math.min(Math.floor(count), maxTroops, availableStock);
  if (assignCount <= 0) {
    return { ok: false, error: '武将带兵量已达上限' };
  }

  // 先退回旧兵，再拨入新兵（原子性无丢兵）
  if (general.troopTypeId && general.troopCount > 0) {
    fief.reserveTroops[general.troopTypeId] =
      (fief.reserveTroops[general.troopTypeId] ?? 0) + general.troopCount;
  }

  const newStock = (fief.reserveTroops[troopTypeId] ?? 0) - assignCount;
  if (newStock <= 0) {
    delete fief.reserveTroops[troopTypeId];
  } else {
    fief.reserveTroops[troopTypeId] = newStock;
  }

  general.troopTypeId = troopTypeId;
  general.troopCount = assignCount;
  return { ok: true };
}

export function suggestedTroop(fief: FiefState, general: GeneralState, preferTroop?: TroopTypeId): TroopTypeId | undefined {
  // 未编兵：按偏好 → 职业匹配 → 最高阶位 → 存量最多选取主力兵种
  const availableTypes = (Object.keys(fief.reserveTroops) as TroopTypeId[]).filter(
    (tid) => (fief.reserveTroops[tid] ?? 0) > 0,
  );
  availableTypes.sort((a, b) => {
    if (preferTroop && a === preferTroop) return -1;
    if (preferTroop && b === preferTroop) return 1;
    const ta = TROOPS[a];
    const tb = TROOPS[b];
    const matchA = general.generalClass === 'all' || ta?.category === general.generalClass ? 1 : 0;
    const matchB = general.generalClass === 'all' || tb?.category === general.generalClass ? 1 : 0;
    if (matchA !== matchB) return matchB - matchA;
    if ((tb?.tier ?? 0) !== (ta?.tier ?? 0)) return (tb?.tier ?? 0) - (ta?.tier ?? 0);
    return (fief.reserveTroops[b] ?? 0) - (fief.reserveTroops[a] ?? 0);
  });

  return availableTypes[0];
}

export function autoFillGeneral(
  state: GameState,
  generalId: string,
  preferTroop?: TroopTypeId,
): ActionResult<number> {
  const general = state.generals[generalId];
  if (!general) return { ok: false, error: '武将不存在' };
  if (general.status !== 'idle') return { ok: false, error: '只能给闲置武将一键补满' };

  const fief = getLocalFiefForGeneral(state, general);
  if (!fief) return { ok: false, error: '武将所在城池无封地兵库' };

  const maxTroops = getGeneralMaxTroops(state, general);

  // 若指定了偏好兵种且与当前不同，仅当库内有货时切换
  if (preferTroop && TROOPS[preferTroop] && general.troopTypeId !== preferTroop) {
    const preferStock = fief.reserveTroops[preferTroop] ?? 0;
    if (preferStock > 0) {
      if (general.troopTypeId && general.troopCount > 0) {
        fief.reserveTroops[general.troopTypeId] =
          (fief.reserveTroops[general.troopTypeId] ?? 0) + general.troopCount;
      }
      const take = Math.min(preferStock, maxTroops);
      general.troopTypeId = preferTroop;
      general.troopCount = take;
      const remain = preferStock - take;
      if (remain <= 0) delete fief.reserveTroops[preferTroop];
      else fief.reserveTroops[preferTroop] = remain;
      return { ok: true, data: take };
    }
  }

  if (general.troopCount >= maxTroops) return { ok: true, data: 0 };

  // 已有主力兵种优先补满该兵种
  if (general.troopTypeId && general.troopCount > 0) {
    const stock = fief.reserveTroops[general.troopTypeId] ?? 0;
    const take = Math.min(stock, maxTroops - general.troopCount);
    if (take > 0) {
      general.troopCount += take;
      const remain = stock - take;
      if (remain <= 0) delete fief.reserveTroops[general.troopTypeId];
      else fief.reserveTroops[general.troopTypeId] = remain;
    }
    return { ok: true, data: take };
  }

  const chosen = suggestedTroop(fief, general, preferTroop);
  if (!chosen) return { ok: true, data: 0 };

  const stock = fief.reserveTroops[chosen] ?? 0;
  const take = Math.min(stock, maxTroops);
  if (take <= 0) return { ok: true, data: 0 };

  general.troopTypeId = chosen;
  general.troopCount = take;
  const remain = stock - take;
  if (remain <= 0) delete fief.reserveTroops[chosen];
  else fief.reserveTroops[chosen] = remain;
  return { ok: true, data: take };
}

export function setGeneralBattleConfig(
  state: GameState,
  generalId: string,
  config: {
    carriedGrainTurns?: number;
    targetPreference?: TargetPreference;
    pills?: Partial<GeneralPills>;
  },
): ActionResult {
  const general = state.generals[generalId];
  if (!general) return { ok: false, error: '武将不存在' };

  const mods = computeEmpireModifiers(state);

  if (config.carriedGrainTurns !== undefined) {
    if (!Number.isFinite(config.carriedGrainTurns)) {
      return { ok: false, error: '携粮回合数无效' };
    }
    general.carriedGrainTurns = Math.max(
      0,
      Math.min(mods.maxCarriedGrainTurns, Math.floor(config.carriedGrainTurns)),
    );
  }

  if (config.targetPreference !== undefined) {
    if (!VALID_TARGET_PREFS.includes(config.targetPreference)) {
      return { ok: false, error: '无效的索敌偏好' };
    }
    general.targetPreference = config.targetPreference;
  }

  if (config.pills !== undefined) {
    if (general.status !== 'idle') {
      return { ok: false, error: '仅闲置武将可在战前配置或卸下增益丹药' };
    }
    if (!state.items.battlePills) {
      state.items.battlePills = { power: 0, defense: 0, vitality: 0 };
    }
    const prev = general.pills ?? { power: false, defense: false, vitality: false };
    const pillKeys: Array<keyof GeneralPills> = ['power', 'defense', 'vitality'];
    const pillNames: Record<keyof GeneralPills, string> = {
      power: '巨力丸',
      defense: '强固丸',
      vitality: '补体丸',
    };

    // 先原子校验勾选所需库存，不足不产生半状态改动
    for (const key of pillKeys) {
      const nextVal = config.pills[key] !== undefined ? Boolean(config.pills[key]) : prev[key];
      if (!prev[key] && nextVal && (state.items.battlePills[key] ?? 0) < 1) {
        return { ok: false, error: `【${pillNames[key]}】库存不足，请先在丹房炼制` };
      }
    }

    const nextPills: GeneralPills = { ...prev };
    for (const key of pillKeys) {
      const nextVal = config.pills[key] !== undefined ? Boolean(config.pills[key]) : prev[key];
      if (!prev[key] && nextVal) {
        state.items.battlePills[key] -= 1;
        nextPills[key] = true;
      } else if (prev[key] && !nextVal) {
        state.items.battlePills[key] = (state.items.battlePills[key] ?? 0) + 1;
        nextPills[key] = false;
      }
    }
    general.pills = nextPills;

    // 若卸下补体丸导致带兵超出上限，超出部分无损退回封地预备库
    if (prev.vitality && !general.pills.vitality && general.troopTypeId && general.troopCount > 0) {
      const newMax = getGeneralMaxTroops(state, general, mods);
      if (general.troopCount > newMax) {
        const excess = general.troopCount - newMax;
        general.troopCount = newMax;
        const fief = getLocalFiefForGeneral(state, general) ?? Object.values(state.fiefs)[0];
        if (fief) {
          fief.reserveTroops[general.troopTypeId] =
            (fief.reserveTroops[general.troopTypeId] ?? 0) + excess;
        }
      }
    }
  }

  return { ok: true };
}

export type TrainingRequest = { kind: 'books' | 'level' | 'amount'; value: number } | { kind: 'next' };
interface TrainingPlan {
  rows: { id: string; name: string; cost: number; expGained: number; newLevel: number }[];
  spent: number;
  insufficient: boolean;
}

/** 按勾选顺序逐人预算；预览不改存档，落账前重验同一份请求。 */
export function previewTraining(state: GameState, ids: string[], request: TrainingRequest): ActionResult<TrainingPlan> {
  if (!ids.length || ids.length !== new Set(ids).size) return { ok: false, error: '请选择武将，不可重复' };
  if (request.kind !== 'next' && (!Number.isSafeInteger(request.value) || request.value < 1)) {
    return { ok: false, error: '请输入正整数' };
  }
  if (request.kind === 'level' && request.value > GENERAL_LEVEL_CAP) return { ok: false, error: '目标最高 Lv.40' };
  const books = request.kind === 'books';
  const stock = books ? state.items.expBooks : state.freeExp;
  const plan: TrainingPlan = { rows: [], spent: 0, insufficient: false };
  for (const id of ids) {
    const g = state.generals[id];
    if (!g) return { ok: false, error: '只能分配给本局已启用武将' };
    if (isGeneralGearBusy(state, id)) return { ok: false, error: `【${g.name}】行军或战斗中` };
    if (g.level >= GENERAL_LEVEL_CAP) return { ok: false, error: `【${g.name}】已满级` };
    const target = request.kind === 'next' ? g.level + 1 : request.kind === 'level' ? request.value : GENERAL_LEVEL_CAP;
    const need = expToLevel(g, target);
    if (!need) return { ok: false, error: `【${g.name}】已达目标等级` };
    const wanted = request.kind === 'books' ? Math.min(request.value, Math.ceil(need / EXP_BOOK_VALUE))
      : request.kind === 'amount' ? Math.min(request.value, need) : need;
    const cost = Math.min(stock - plan.spent, wanted);
    const expGained = Math.min(need, books ? cost * EXP_BOOK_VALUE : cost);
    const { newLevel } = grantGeneralExp({ ...g }, expGained);
    plan.rows.push({ id, name: g.name, cost, expGained, newLevel });
    plan.spent += cost;
    if (cost < wanted) plan.insufficient = true;
  }
  if (!plan.spent) return { ok: false, error: books ? '经验书不足' : '自由经验不足' };
  return { ok: true, data: plan };
}

export function trainGenerals(state: GameState, ids: string[], request: TrainingRequest, confirmed = false): ActionResult<TrainingPlan> {
  const result = previewTraining(state, ids, request);
  const plan = result.data;
  if (!plan) return result;
  if (request.kind === 'books') {
    if (!confirmed) return { ok: false, error: '请先确认实际获得经验，再消耗经验书' };
    state.items.expBooks -= plan.spent;
  } else {
    state.freeExp -= plan.spent;
  }
  for (const row of plan.rows) {
    if (row.expGained) grantGeneralExp(state.generals[row.id], row.expGained);
  }
  const cost = request.kind === 'books' ? `${plan.spent} 本经验书` : `${plan.spent} 自由经验`;
  pushWorldLog(state, 'info', `${plan.insufficient ? '余额不足，' : ''}使用 ${cost}：${plan.rows.map(r => `${r.name} +${r.expGained} (Lv.${r.newLevel})`).join('、')}。`,
    { generalId: ids[0], otherGeneralIds: ids.slice(1) });
  return result;
}

/** 单将入口同样要求确认，旧命令不可跳过预览。 */
export function useExpBookOnGeneral(
  state: GameState,
  generalId: string,
  count = 1,
  confirmed = false,
): ActionResult<{ booksUsed: number; expGained: number; newLevel: number }> {
  const result = trainGenerals(state, [generalId], { kind: 'books', value: count }, confirmed);
  if (!result.data) return { ok: false, error: result.error };
  const { cost: booksUsed, expGained, newLevel } = result.data.rows[0];
  return { ok: true, data: { booksUsed, expGained, newLevel } };
}

/** 延请名医消耗黄金立即治愈重伤武将 */
export function healInjuredGeneralWithGold(
  state: GameState,
  generalId: string,
): ActionResult<{ goldCost: number; healedDays: number }> {
  const general = state.generals[generalId];
  if (!general) return { ok: false, error: '武将不存在' };
  if (general.injuryDaysRemaining <= 0) {
    return { ok: false, error: '该武将当前未处于重伤状态' };
  }
  const healedDays = general.injuryDaysRemaining;
  const goldCost = healedDays * INJURY_HEAL_GOLD_PER_DAY;
  if (state.gold < goldCost) {
    return { ok: false, error: `黄金不足（名医治愈需 ${goldCost} 黄金）` };
  }
  state.gold -= goldCost;
  general.injuryDaysRemaining = 0;
  if (general.status === 'injured') {
    general.status = 'idle';
  }
  pushWorldLog(state, 'info', `耗费 ${goldCost} 黄金延请名医，【${general.name}】重伤痊愈立即可战！`, { generalId });
  return { ok: true, data: { goldCost, healedDays } };
}

/** 军需丹房炼制战前增益丹药（巨力丸 / 强固丸 / 补体丸） */
export function brewBattlePill(
  state: GameState,
  pill: keyof GeneralPills,
  count = 1,
): ActionResult<{ pill: keyof GeneralPills; brewed: number; newStock: number }> {
  if (pill !== 'power' && pill !== 'defense' && pill !== 'vitality') {
    return { ok: false, error: '无效的丹药类型' };
  }
  const qty = Math.max(1, Math.floor(count));
  const copperCost = BATTLE_PILL_BREW_COST.copper * qty;
  const foodCost = BATTLE_PILL_BREW_COST.food * qty;
  if (state.resources.copper < copperCost) {
    return { ok: false, error: `铜钱不足（炼制需 ${copperCost.toLocaleString()} 铜钱）` };
  }
  if (state.resources.food < foodCost) {
    return { ok: false, error: `粮食不足（炼制需 ${foodCost.toLocaleString()} 粮食）` };
  }

  state.resources.copper -= copperCost;
  state.resources.food -= foodCost;
  if (!state.items.battlePills) {
    state.items.battlePills = { power: 0, defense: 0, vitality: 0 };
  }
  state.items.battlePills[pill] = (state.items.battlePills[pill] ?? 0) + qty;

  const pillNames: Record<keyof GeneralPills, string> = {
    power: '巨力丸',
    defense: '强固丸',
    vitality: '补体丸',
  };
  pushWorldLog(state, 'info', `丹房炼成【${pillNames[pill]}】×${qty}（库存 ${state.items.battlePills[pill]}）。`,
    { item: 'battlePills' });
  return { ok: true, data: { pill, brewed: qty, newStock: state.items.battlePills[pill] } };
}

export function healDailyWoundedTroops(state: GameState, mods: EmpireModifiers): number {
  let healedTotal = 0;
  const totalRatePct = Math.min(
    WOUNDED_RATE_CAP_PCT,
    WOUNDED_BASE_RATE_PCT + mods.woundedRateBonus + mods.campWoundedRatePct,
  );
  const medicineRatio = Math.max(0.05, totalRatePct / 100);

  for (const fief of Object.values(state.fiefs)) {
    for (const key of Object.keys(fief.woundedTroops) as TroopTypeId[]) {
      const wounded = fief.woundedTroops[key] ?? 0;
      if (wounded <= 0) continue;
      const healCount = Math.min(wounded, Math.max(10, Math.ceil(wounded * medicineRatio)));
      fief.woundedTroops[key] = wounded - healCount;
      fief.reserveTroops[key] = (fief.reserveTroops[key] ?? 0) + healCount;
      if (fief.woundedTroops[key] === 0) {
        delete fief.woundedTroops[key];
      }
      healedTotal += healCount;
    }
  }
  return healedTotal;
}

export function tickInjuredGenerals(state: GameState): number {
  let recoveredCount = 0;
  for (const gen of Object.values(state.generals)) {
    if (gen.injuryDaysRemaining > 0) {
      gen.injuryDaysRemaining -= 1;
      if (gen.injuryDaysRemaining <= 0) {
        gen.injuryDaysRemaining = 0;
        if (gen.status === 'injured') {
          gen.status = 'idle';
        }
        recoveredCount += 1;
        pushWorldLog(state, 'info', `【${gen.name}】重伤已愈，可重新领兵出征。`, { generalId: gen.id });
      }
    }
  }
  return recoveredCount;
}

export { QUALITY_RANK };
