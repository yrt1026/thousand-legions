import type { FourStats, GeneralQuality, MetaTalentId } from '../../types/config';
import type { ActionResult } from '../../types/events';
import type {
  CampaignVault, EquipmentInstance, GameState, GeneralState, MetaProfile,
} from '../../types/state';
import { getGeneralCapacity, resetHistoricalGeneral } from './generalEngine';
import { addGemToInventory } from './equipAndGemEngine';

export type VaultKind = 'general' | 'equipment' | 'gem';
export interface VaultSelection {
  generals: string[];
  equipment: string[];
  gems: Record<string, number>;
}

export function getVaultAllowance(round: number): Record<VaultKind, number> {
  const k = Math.min(3, Math.floor(round / 2));
  return { general: k, equipment: 2 * k, gem: 2 * k };
}

const generalCosts: Partial<Record<GeneralQuality, number>> = { blue: 20, purple: 50, orange: 100 };
const equipmentCosts = { white: 1, green: 2, blue: 5, purple: 10, set_purple: 20, set_orange: 30 };

export function vaultPrice(vault: CampaignVault, kind: VaultKind, id: string): number | undefined {
  switch (kind) {
    case 'general': return generalCosts[vault.generals[id]?.quality];
    case 'equipment': return equipmentCosts[vault.equipment[id]?.quality];
    case 'gem': return vault.gems.find(gem => gem.id === id)?.level;
  }
}

/** 每次从未启用区移走一件，只有开局整批校验时允许免单。 */
function moveAsset(game: GameState, kind: VaultKind, id: string): ActionResult {
  const { vault } = game;
  const price = vaultPrice(vault, kind, id);
  if (!price || !Number.isInteger(price) || price < 1) return { ok: false, error: '资产不存在或已启用' };
  const cost = game.choosingVault ? 0 : price;
  if (game.gold < cost) return { ok: false, error: `黄金不足，需要 ${cost} 金，现有 ${game.gold} 金` };
  if (kind === 'general') {
    const gen = vault.generals[id];
    if (gen.templateId !== id || game.benched[id] || Object.values(game.resting).some(g => g.templateId === id)
      || Object.values(game.generals).some(g => g.templateId === id)) {
      return { ok: false, error: '同名武将已在本局' };
    }
    if (Object.keys(game.generals).length >= getGeneralCapacity(game)) return { ok: false, error: '本局武将容量已满' };
    const capital = Object.values(game.cities).find(c => c.kind === 'capital');
    if (!capital) return { ok: false, error: '找不到国都' };
    const fresh = resetHistoricalGeneral(gen, capital.id, capital.fiefId);
    while (game.generals[fresh.id] || game.resting[fresh.id]) fresh.id += '_vault';
    game.generals[fresh.id] = fresh;
    delete vault.generals[id];
  } else if (kind === 'equipment') {
    const eq = vault.equipment[id];
    if (game.equipment[id] || eq.id !== id) return { ok: false, error: '装备编号冲突' };
    game.equipment[id] = eq;
    delete vault.equipment[id];
  } else {
    const gem = vault.gems.find(g => g.id === id)!;
    if (gem.count < 1) return { ok: false, error: '宝石数量不足' };
    addGemToInventory(game, gem.type, gem.level, 1);
    if (--gem.count === 0) vault.gems.splice(vault.gems.indexOf(gem), 1);
  }
  game.gold -= cost;
  return { ok: true };
}

export function activateVaultAsset(game: GameState, kind: VaultKind, id: string): ActionResult {
  if (game.choosingVault) return { ok: false, error: '请先确认开局选择' };
  return moveAsset(game, kind, id);
}

export function confirmVaultSelection(
  game: GameState,
  pick: VaultSelection = { generals: [], equipment: [], gems: {} },
): ActionResult {
  if (!game.choosingVault) return { ok: false, error: '开局选择已结束' };
  const limits = getVaultAllowance(game.ascensionLevel);
  const counts = Object.values(pick.gems);
  if (pick.generals.length > limits.general || pick.equipment.length > limits.equipment ||
      counts.some(n => !Number.isSafeInteger(n) || n < 0) || counts.reduce((a, b) => a + b, 0) > limits.gem) {
    return { ok: false, error: '取用数量无效或超过免费额度' };
  }
  const assets = structuredClone({
    generals: game.generals, equipment: game.equipment, gems: game.gems, vault: game.vault,
  });
  const draft = { ...game, ...assets };
  const list: [VaultKind, string][] = [];
  for (const id of pick.generals) list.push(['general', id]);
  for (const id of pick.equipment) list.push(['equipment', id]);
  for (const [id, count] of Object.entries(pick.gems)) {
    for (let i = 0; i < count; i++) list.push(['gem', id]);
  }
  for (const [kind, id] of list) {
    const moved = moveAsset(draft, kind, id);
    if (!moved.ok) return moved;
  }
  Object.assign(game, assets, { choosingVault: false });
  return { ok: true };
}

export function getReincarnationBlocker(game: GameState): string | null {
  if (game.choosingVault || game.phase !== 'luoyang_conquered' ||
      !Object.values(game.cities).some(c => c.kind === 'luoyang' && c.owner === 'player')) {
    return '请先攻克本局皇城';
  }
  return Object.values(game.activeBattles).some(b => !b.secretRealmId) ? '尚有真实会战，请先结算' : null;
}

/** 预览和提交共享同一纯函数。不能从 baseline 补库存：已分解、消耗的资产不再属于本局。 */
export function collectCampaignVault(game: GameState): CampaignVault {
  const vault = structuredClone(game.vault);
  vault.cards = { ...game.cards };
  vault.qualifications = [...game.qualifications];
  for (const gen of [...Object.values(game.benched), ...Object.values(game.resting), ...Object.values(game.generals)]) {
    if (!generalCosts[gen.quality]) continue;
    vault.generals[gen.templateId] = resetHistoricalGeneral(gen, '', null);
  }
  function add(type: CampaignVault['gems'][number]['type'], level: number, count: number) {
    const stack = vault.gems.find(g => g.type === type && g.level === level);
    if (stack) stack.count += count;
    else vault.gems.push({ type, level, count, id: `vault_${type}_${level}` });
  }
  for (const gem of game.gems) if (gem.count > 0) add(gem.type, gem.level, gem.count);
  for (const eq of Object.values(game.equipment)) {
    const copy = structuredClone(eq);
    copy.equippedByGeneralId = null;
    for (const gem of copy.socketedGems) if (gem) add(gem.type, gem.level, 1);
    copy.socketedGems.fill(null);
    vault.equipment[copy.id] = copy;
  }
  return vault;
}

export function createDefaultMetaProfile(): MetaProfile {
  return {
    version: 5, dynastyPoints: 0, unlockedAscension: 1, totalCyclesCompleted: 0,
    talents: { hero_shrine: 0, armory_vault: 0, treasury_legacy: 0, ancestor_reclaim: 0, destiny_unseal: 0, military_haste: 0 },
    vaultGold: 0, vaultGenerals: [], vaultEquipment: [], vaultGems: [], chronicle: [],
  };
}

export function performManualReincarnation(
  game: GameState, meta: MetaProfile, _selectedGeneralIds?: string[], _selectedEquipIds?: string[],
) {
  const error = getReincarnationBlocker(game);
  if (error) return { ok: false as const, error, newMeta: meta, earnedPoints: 0 };
  const cities = Object.values(game.cities);
  const owned = cities.filter(c => c.owner === 'player');
  const newMeta = createDefaultMetaProfile();
  newMeta.totalCyclesCompleted = game.ascensionLevel;
  newMeta.unlockedAscension = game.ascensionLevel + 1;
  newMeta.chronicle = [...meta.chronicle, {
    cycle: game.ascensionLevel, ascensionLevel: game.ascensionLevel, seed: game.seed,
    mapSize: game.mapSize, destinyId: game.destinyId, daysUsed: game.day,
    citiesCaptured: owned.length, totalCities: cities.length, famousCaptured: owned.filter(c => c.kind === 'famous').length,
    dynastyPointsEarned: 0, completedAtIso: new Date().toISOString(),
  }];
  return { ok: true as const, newMeta, vault: collectCampaignVault(game), earnedPoints: 0 };
}

// 仅保留旧模块接口，不提供天赋、提取、剥离或加点旁路。
const retired = () => ({ ok: false, error: '旧版轮回操作已停用' });
export const upgradeMetaTalent = (_meta: MetaProfile, _id: MetaTalentId): ActionResult => retired();
export const allocateVaultGeneralPoints = (_meta: MetaProfile, _id: string, _points: FourStats): ActionResult => retired();
export const extractVaultGeneral = (_game: GameState, _meta: MetaProfile, _id: string, _points?: FourStats): ActionResult<GeneralState> => retired();
export const extractVaultEquipment = (_game: GameState, _meta: MetaProfile, _id: string): ActionResult<EquipmentInstance> => retired();
export const findUnsocketedRiskGems = (_game: GameState, _ids: string[]) => 0;
export const stripGemsFromNonKeptEquips = findUnsocketedRiskGems;
export const GOLD_CARRY_RATIOS = [0];
export const getGoldCarryRatio = (_meta: MetaProfile) => 0;
export const getMaxKeepGenerals = (_meta: MetaProfile) => Infinity;
export const getMaxKeepEquipment = getMaxKeepGenerals;
export const isVaultGeneralUnsealed = (_game: GameState, _quality: GeneralQuality) => ({ unsealed: true, reason: '' });
export const isVaultEquipmentUnsealed = (_game: GameState, _quality: EquipmentInstance['quality']) => ({ unsealed: true, reason: '' });
export const checkVaultUnsealStatus = (_game: GameState) => ({ blueGeneral: true, purpleGeneralAndSet: true, orangeGeneral: true, gemMid: true, gemHigh: true });
export const calculateDynastyPoints = (_game: GameState) => 0;
export function getDynastyPointsBreakdown(game: GameState) {
  const cities = Object.values(game.cities);
  const owned = cities.filter(c => c.owner === 'player');
  return {
    base: 0, ownedCities: owned.length, totalCities: cities.length, cityPoints: 0,
    famousCaptured: owned.filter(c => c.kind === 'famous').length, famousPoints: 0,
    isFullClear: owned.length === cities.length, fullClearBonus: 0, luoyangCapturedDay: game.luoyangCapturedDay,
    speedBonus: 0, subtotal: 0, mapMult: 1, ascMult: 1, total: 0,
  };
}
export type DynastyPointsBreakdown = ReturnType<typeof getDynastyPointsBreakdown>;