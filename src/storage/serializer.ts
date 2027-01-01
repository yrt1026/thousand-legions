import type { CampaignVault, GameState, MetaProfile } from '../types/state';
import { DESTINIES, EQUIP_QUALITY_META, GEMS, GENERAL_TEMPLATE_MAP } from '../data';
import { getCityNeighbors } from '../engine/map/pathfinding';
import { drawMysteryShop, validMysteryShop } from '../engine/economy/shopEngine';

const PROJECT_ID = 'wangchao-bayu-v2';
export const SAVE_FORMAT_VERSION = 2;
const PAYLOAD_VERSION = 5;

export interface SerializedEnvelope<T> {
  projectId: typeof PROJECT_ID;
  formatVersion: typeof SAVE_FORMAT_VERSION;
  savedAtIso: string;
  payload: T;
}

function serialize<T extends { version: number }>(payload: T): string {
  if (payload.version !== PAYLOAD_VERSION) throw new Error('数据版本不符，无法保存为 V2 存档');
  const envelope: SerializedEnvelope<T> = {
    projectId: PROJECT_ID, formatVersion: SAVE_FORMAT_VERSION,
    savedAtIso: new Date().toISOString(), payload,
  };
  return JSON.stringify(envelope);
}

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function parse(json: string) {
  const parsed: unknown = JSON.parse(json);
  if (!record(parsed) || parsed.projectId !== PROJECT_ID || parsed.formatVersion !== SAVE_FORMAT_VERSION ||
      !record(parsed.payload) || parsed.payload.version !== PAYLOAD_VERSION) {
    throw new Error('仅支持 V2 独立存档，请选择 V2 导出的 JSON 备份');
  }
  return parsed.payload;
}

function checkCollection(vault: CampaignVault, active = false) {
  if (!record(vault) || !record(vault.generals) || !record(vault.equipment) ||
      !record(vault.cards) || !Array.isArray(vault.qualifications) || !Array.isArray(vault.gems) ||
      !vault.qualifications.every(id => typeof id === 'string') ||
      !Object.values(vault.cards).every(n => Number.isSafeInteger(n) && n >= 0) ||
      !Object.entries(vault.generals).every(([key, g]) => g?.templateId && g.stats && g.equipmentIds && g.washWeights &&
        (active || (key === g.templateId && Object.hasOwn(GENERAL_TEMPLATE_MAP, key) && ['blue', 'purple', 'orange'].includes(g.quality)))) ||
      !Object.entries(vault.equipment).every(([id, eq]) => eq?.id === id && Object.hasOwn(EQUIP_QUALITY_META, eq.quality) &&
        Array.isArray(eq.socketedGems) && Array.isArray(eq.affixes) && (active || (!eq.equippedByGeneralId && !eq.socketedGems.some(Boolean)))) ||
      new Set(vault.gems.map(g => g.id)).size !== vault.gems.length ||
      !vault.gems.every(g => g && Object.hasOwn(GEMS, g.type) && Number.isSafeInteger(g.count) && g.count > 0 &&
        Number.isInteger(g.level) && g.level >= 1 && g.level <= 10)) {
    throw new Error('存档损坏：收藏或回滚基线不完整');
  }
}

export function serializeGameState(state: GameState): string {
  return serialize(state);
}

// V2 不迁移旧档，不重建地图、队伍或随机状态；避免读档改变守军倍率、结算标志及周目。
export function deserializeGameState(json: string): GameState {
  const game = parse(json) as unknown as GameState;
  if (!game.campaignId || typeof game.seed !== 'string' || !Number.isInteger(game.rngState) ||
      !Number.isSafeInteger(game.ascensionLevel) || game.ascensionLevel < 1 ||
      !Object.hasOwn(DESTINIES, game.destinyId) || !['active', 'luoyang_conquered'].includes(game.phase) ||
      typeof game.choosingVault !== 'boolean' || !Number.isFinite(game.gold) || !Number.isFinite(game.freeExp) ||
      ![game.cities, game.resources, game.secretRealms, game.benched, game.items, game.activeBattles,
        game.armies, game.fiefs, game.techs, game.court, game.autoPause, game.grainConvoys,
        game.headquarters?.camps, game.headquarters?.techniques].every(record) ||
      ![game.roads, game.reports, game.logs, game.tavern, game.autoGrainRoutes].every(Array.isArray) ||
      !Object.values(game.cities).some(c => c.kind === 'capital' && c.owner === 'player') ||
      !Object.values(game.cities).some(c => c.kind === 'luoyang') ||
      Object.keys(game.secretRealms).length !== 6 ||
      Object.values(game.secretRealms).some(node => !node?.trialGeneralId || !game.cities[node.adjacentCityId]) ||
      ![game.items.darkIron, game.items.souls, game.items.protectionTickets].every(n => Number.isSafeInteger(n) && n >= 0) ||
      ('chronicle' in game && game.chronicle !== undefined && !Array.isArray(game.chronicle))) {
    throw new Error('存档损坏：战役信息不完整');
  }
  checkCollection(game.baseline);
  checkCollection(game.vault);
  checkCollection(game, true);
  if (game.mysteryShop === undefined) game.mysteryShop = drawMysteryShop(game);
  if (!validMysteryShop(game.mysteryShop)) throw new Error('存档损坏：神秘商店货架不完整');
  if (game.resting === undefined) game.resting = {};
  const seen = new Set(Object.values(game.generals).map(g => g.templateId));
  if (!record(game.resting)) throw new Error('存档损坏：休整区不完整');
  for (const [id, g] of Object.entries(game.resting)) {
    if (!g || g.id !== id || !Object.hasOwn(GENERAL_TEMPLATE_MAP, g.templateId) ||
        g.quality === 'green' || !g.stats || !g.washWeights || !g.equipmentIds || !game.cities[g.currentCityId] ||
        game.generals[id] || seen.has(g.templateId) || game.benched[g.templateId] || game.vault.generals[g.templateId]) {
      throw new Error('存档损坏：休整武将信息不全或重复启用');
    }
    seen.add(g.templateId);
  }
  if (Object.keys(game.equipment).some(id => Object.hasOwn(game.vault.equipment, id)) ||
      Object.values(game.generals).some(g => game.vault.generals[g.templateId] || game.benched[g.templateId])) {
    throw new Error('存档损坏：存在重复启用的资产');
  }
  if (game.mapDepth === undefined) {
    const capital = Object.values(game.cities).find(c => c.kind === 'capital')!;
    const hops = new Map([[capital.id, 0]]);
    for (const [id, distance] of hops) {
      if (game.cities[id]?.kind === 'luoyang') {
        game.mapDepth = distance;
        break;
      }
      for (const next of getCityNeighbors(game.roads, id)) {
        if (!hops.has(next)) hops.set(next, distance + 1);
      }
    }
  }
  game.headquarters.spentMilitaryScore ??= 0;
  game.items.upgradeBlueprint ??= 0;
  game.items.battlePills ??= { power: 0, defense: 0, vitality: 0 };
  delete game.activeMetaTalents;
  return game;
}

export function serializeMetaProfile(meta: MetaProfile): string {
  return serialize(meta);
}

export function deserializeMetaProfile(json: string): MetaProfile {
  const meta = parse(json) as unknown as MetaProfile;
  if (!record(meta.talents) || !Array.isArray(meta.chronicle)) throw new Error('无效的档案');
  return meta;
}