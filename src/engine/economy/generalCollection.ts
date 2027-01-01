import { GENERAL_TEMPLATE_MAP, GENERAL_TEMPLATES, GENERAL_TRIALS } from '../../data';
import type { GeneralQuality, GeneralTemplate } from '../../types/config';
import type { ActionResult } from '../../types/events';
import type { GameState, GeneralState } from '../../types/state';
import type { SeededRNG } from '../rng';
import { computeEmpireModifiers, pushWorldLog } from './domesticAndCourt';
import { isGeneralGearBusy } from './equipAndGemEngine';

const qualities = ['green', 'blue', 'purple', 'orange'] as const;
const weights = { normal: [73, 22, 4, 1], gold: [40, 42, 14, 4], souls: [0, 70, 25, 5] };
export const TAVERN_PRICE: Record<GeneralQuality, number> = {
  white: 0, green: 2500, blue: 9500, purple: 28000, orange: 65000,
};
export const CARD_SOULS: Record<GeneralQuality, number> = {
  white: 0, green: 0, blue: 1, purple: 3, orange: 8,
};

export function canRecruit(state: GameState, id: string): boolean {
  return !!GENERAL_TEMPLATE_MAP[id] && (!GENERAL_TRIALS[id] || state.qualifications.includes(id));
}

/** 两阶段独立抽取。只剔除未开放的模板，不排重；空品质不进入分母。 */
export function createRecruitPool(state: GameState, mode: keyof typeof weights) {
  const mult = mode === 'souls' ? 1 : computeEmpireModifiers(state).tavernHighQualityMult;
  const pools = qualities.map((quality, i) => ({
    quality,
    weight: weights[mode][i] * (quality === 'blue' || quality === 'purple' ? mult : 1),
    templates: GENERAL_TEMPLATES.filter(t => t.quality === quality && canRecruit(state, t.id)),
  })).filter(p => p.templates.length && p.weight > 0);
  const total = pools.reduce((sum, p) => sum + p.weight, 0);
  return {
    odds: pools.map(p => ({ quality: p.quality, probability: p.weight / total })),
    draw(rng: SeededRNG): GeneralTemplate {
      let roll = rng.next() * total;
      for (const p of pools) {
        roll -= p.weight;
        if (roll < 0) return rng.pick(p.templates);
      }
      return rng.pick(pools[pools.length - 1].templates);
    },
  };
}

export function collectedGeneral(state: GameState, id: string): GeneralState | undefined {
  if (GENERAL_TEMPLATE_MAP[id]?.isPoolOfficer) return undefined;
  return state.benched[id] ?? state.vault.generals[id] ?? Object.values(state.generals).find(g => g.templateId === id)
    ?? Object.values(state.resting).find(g => g.templateId === id);
}

export function upgradeStar(state: GameState, id: string): ActionResult {
  const gen = collectedGeneral(state, id);
  if (!gen) return { ok: false, error: '仅已收藏的历史武将可以升星' };
  if (state.resting[gen.id]) return { ok: false, error: '休整中，复出后可升星' };
  const stars = gen.stars ?? 1;
  if (stars >= 5) return { ok: false, error: '已经满星' };
  if ((state.cards[id] ?? 0) < stars) return { ok: false, error: `需要同名卡 ${stars} 张` };
  state.cards[id] -= stars;
  gen.stars = stars + 1;
  for (const key of ['bravery', 'toughness', 'intellect', 'agility'] as const) {
    gen.stats[key] += 3;
    if (gen.pendingWashStats) gen.pendingWashStats[key] += 3;
  }
  pushWorldLog(state, 'info', `【${gen.name}】消耗 ${stars} 张同名卡，升至 ${gen.stars} 星，裸四维各 +3。`,
    state.generals[gen.id] ? { generalId: gen.id } : { templateId: id });
  return { ok: true };
}

export function dismantleCards(state: GameState, id: string, count: number, confirmed = false): ActionResult<number> {
  const tpl = GENERAL_TEMPLATE_MAP[id];
  if (!tpl || !CARD_SOULS[tpl.quality]) return { ok: false, error: '只能分解蓝、紫、橙武将卡' };
  if (!Number.isSafeInteger(count) || count <= 0 || count > (state.cards[id] ?? 0)) {
    return { ok: false, error: '分解数量无效或卡数不足' };
  }
  if (!confirmed) return { ok: false, error: '请先确认分解，将魂在本局结束后清零' };
  const gained = count * CARD_SOULS[tpl.quality];
  state.cards[id] -= count;
  state.items.souls += gained;
  pushWorldLog(state, 'info', `分解【${tpl.name}】卡 ×${count}，获得 ${gained} 将魂。`, { templateId: id });
  return { ok: true, data: gained };
}

/** 休整和遣散共用同一组条件。试炼使用快照，本人仍可能是 idle。 */
export function releaseBlockers(state: GameState, id: string): string[] {
  const gen = state.generals[id];
  if (!gen) return ['武将未启用'];
  const reasons: string[] = [];
  if (gen.status === 'injured' || gen.injuryDaysRemaining > 0) reasons.push('伤退未愈');
  if (isGeneralGearBusy(state, id)) reasons.push('行军、出战或试炼中');
  if (Object.values(state.court).includes(id)) reasons.push('请先卸任官职');
  if (Object.values(state.cities).some(c => c.governorGeneralId === id)) reasons.push('请先卸任太守');
  if (gen.troopCount) reasons.push('请先卸兵');
  if (Object.values(gen.equipmentIds).some(Boolean) || Object.values(state.equipment).some(e => e.equippedByGeneralId === id)) {
    reasons.push('请先卸下装备');
  }
  return reasons;
}

export function restGeneral(state: GameState, id: string): ActionResult {
  const gen = state.generals[id];
  if (!gen || !GENERAL_TEMPLATE_MAP[gen.templateId] || GENERAL_TEMPLATE_MAP[gen.templateId].isPoolOfficer) {
    return { ok: false, error: '仅已启用的历史武将可休整' };
  }
  const reasons = releaseBlockers(state, id);
  if (reasons.length) return { ok: false, error: reasons.join('、') };
  state.resting[id] = gen;
  delete state.generals[id];
  pushWorldLog(state, 'info', `【${gen.name}】已在${state.cities[gen.currentCityId].name}休整，有空位后可免费复出。`,
    { generalId: id, cityId: gen.currentCityId });
  return { ok: true };
}

export function dismissOfficer(state: GameState, id: string): ActionResult {
  const gen = state.generals[id];
  if (!gen || gen.quality !== 'green') return { ok: false, error: '只能遣散临时绿将' };
  const reasons = releaseBlockers(state, id);
  if (reasons.length) return { ok: false, error: reasons.join('、') };
  delete state.generals[id];
  pushWorldLog(state, 'info', `已遣散偏将【${gen.name}】，不返还资源。`, { generalId: id });
  return { ok: true };
}
