import { expect, it } from 'vitest';
import { GENERAL_TEMPLATE_MAP } from '../src/data';
import * as generals from '../src/engine/economy/generalEngine';
import { activateVaultAsset, collectCampaignVault, vaultPrice } from '../src/engine/economy/reincarnationEngine';
import { enterSecretRealm } from '../src/engine/economy/secretRealmEngine';
import { buyRegular } from '../src/engine/economy/shopEngine';
import { createNewCampaign, executeGameCommand } from '../src/engine/gameController';
import { deserializeGameState, serializeGameState } from '../src/storage/serializer';
import type { GameState } from '../src/types/state';

function offer(game: GameState, id: string) {
  const t = GENERAL_TEMPLATE_MAP[id];
  game.tavern = [{ id, templateId: id, name: t.name, quality: t.quality, generalClass: t.generalClass,
    leadership: t.leadership, costCopper: generals.TAVERN_PRICE[t.quality], costGold: 0 }];
  return generals.recruitFromTavern(game, id);
}

function fixture() {
  const game = createNewCampaign({ seed: 'M53-REST', destinyId: 'liang' });
  game.resources.copper = 200000;
  const hero = offer(game, 'G17').data!;
  return { game, hero };
}

it('05 休整保留原将，在空位激活暂存；重复招募和读档不绕过满员，复出不再收费', () => {
  const { game, hero } = fixture();
  for (const id of ['G18', 'G19', 'G20', 'G21']) expect(offer(game, id).ok).toBe(true);
  expect(game.benched.G21).toBeDefined();
  hero.currentCityId = Object.values(game.cities).find(c => c.kind !== 'capital')!.id;
  game.cities[hero.currentCityId].owner = 'player';
  generals.grantGeneralExp(hero, 338330);
  expect(generals.promoteGeneralClass(game, hero.id).ok).toBe(true);
  const before = structuredClone(hero);
  const gold = game.gold;
  expect(generals.restGeneral(game, hero.id).ok).toBe(true);
  expect(game.generals[hero.id]).toBeUndefined();
  expect(game.resting[hero.id]).toEqual(before);
  expect(generals.activateBenched(game, 'G21').ok).toBe(true);
  expect(generals.activateBenched(game, 'G17').ok).toBe(false);
  expect(activateVaultAsset(game, 'general', 'G17').ok).toBe(false);
  expect(offer(game, 'G17').ok).toBe(true);
  expect(game.cards.G17).toBe(1);
  const loaded = deserializeGameState(serializeGameState(game));
  expect(generals.collectedGeneral(loaded, 'G17')).toEqual(before);
  expect(generals.resumeGeneral(loaded, hero.id).ok).toBe(false);
  expect(generals.assignGeneralTroop(loaded, hero.id, 'archer_1', 1).ok).toBe(false);
  loaded.items.marrowPill = 1;
  expect(executeGameCommand(loaded, { type: 'WASH_GENERAL_STATS', generalId: hero.id }).ok).toBe(false);
  expect(generals.washGeneralStats(loaded.resting[hero.id], loaded).ok).toBe(false);
  expect(loaded.items.marrowPill).toBe(1);
  expect(generals.upgradeStar(loaded, 'G17').ok).toBe(false);
  expect(loaded.cards.G17).toBe(1);
  expect(generals.restGeneral(loaded, 'gen_G21').ok).toBe(true);
  expect(generals.resumeGeneral(loaded, hero.id).ok).toBe(true);
  expect(generals.resumeGeneral(loaded, hero.id).ok).toBe(false);
  expect(loaded.benched).toEqual({});
  expect(loaded.generals[hero.id]).toEqual(before);
  expect(loaded.gold).toBe(gold);
  expect(loaded.resting[hero.id]).toBeUndefined();
  const vault = collectCampaignVault(loaded);
  expect(vault.generals.G21).toMatchObject({ level: 1, promotionTier: 0 });
  const next = createNewCampaign({ seed: 'M53-REST2', vault, ascensionLevel: 2, destinyId: 'liang' });
  expect(next.resting).toEqual({});
  expect(generals.resumeGeneral(next, 'gen_G21').ok).toBe(false);
  expect(activateVaultAsset(next, 'general', 'G21').ok).toBe(true);
  expect(next.gold).toBe(40);
  expect(generals.restGeneral(next, 'gen_G21').ok).toBe(true);
  const paid = deserializeGameState(serializeGameState(next));
  expect(activateVaultAsset(paid, 'general', 'G21').ok).toBe(false);
  expect(generals.resumeGeneral(paid, 'gen_G21').ok).toBe(true);
  expect(paid.gold).toBe(40);
  expect(paid.generals.gen_G21.troopCount).toBe(0);
});

it('05 禁止伤退、任职、驻兵、装备、出征、试炼中和临时偏将休整', () => {
  const { game, hero } = fixture();
  const green = Object.values(game.generals).find(g => g.quality === 'green')!;
  expect(generals.restGeneral(game, green.id).ok).toBe(false);
  const blocked = () => {
    const before = structuredClone(game);
    expect(generals.restGeneral(game, hero.id).ok).toBe(false);
    expect(game).toEqual(before);
  };
  for (const status of ['injured', 'marching', 'battling', 'in_realm'] as const) { hero.status = status; blocked(); }
  hero.status = 'idle';
  hero.injuryDaysRemaining = 1; blocked(); hero.injuryDaysRemaining = 0;
  game.court.sikong = hero.id; blocked(); delete game.court.sikong;
  const city = game.cities[hero.currentCityId];
  city.governorGeneralId = hero.id; blocked(); city.governorGeneralId = null;
  hero.troopCount = 1; blocked(); hero.troopCount = 0;
  hero.equipmentIds.weapon = 'e'; blocked(); hero.equipmentIds.weapon = null;
  const node = Object.values(game.secretRealms)[0];
  node.unlocked = true;
  game.cities[node.adjacentCityId].owner = 'player';
  expect(enterSecretRealm(game, node.id, [hero.id]).ok).toBe(true);
  blocked();
});

it('03 §八 未二转、忙碌、非指定蓝将与重复点击均不扣帖；G18 独立于 G08', () => {
  const { game, hero } = fixture();
  game.items.awakenScroll = 3;
  const awaken = (generalId: string) => executeGameCommand(game, { type: 'AWAKEN_BLUE_GENERAL', generalId }).ok;
  generals.grantGeneralExp(hero, 2913602);
  expect(awaken(hero.id)).toBe(false);
  hero.promotionTier = 2;
  for (const status of ['marching', 'battling', 'in_realm'] as const) {
    hero.status = status;
    expect(awaken(hero.id)).toBe(false);
  }
  const wrong = offer(game, 'G22').data!;
  Object.assign(wrong, { level: 40, promotionTier: 2, canPromotePurple: true });
  expect(awaken(wrong.id)).toBe(false);
  expect(game.items.awakenScroll).toBe(3);
  hero.status = 'idle';
  expect(awaken(hero.id)).toBe(true);
  expect(awaken(hero.id)).toBe(false);
  const zhou = offer(game, 'G18').data!;
  Object.assign(zhou, { level: 40, promotionTier: 2 });
  expect(awaken(zhou.id)).toBe(true);
  expect(game.items.awakenScroll).toBe(1);
  expect(zhou.templateId).toBe('G18');
  expect(generals.collectedGeneral(game, 'G08')).toBeUndefined();
  const copper = game.resources.copper;
  expect(offer(game, 'G18').data).toBe(zhou);
  expect(game.resources.copper).toBe(copper - 9500);
  expect(generals.dismantleCards(game, 'G18', 1, true).data).toBe(1);
});

it('03 §八 模板各项先取整，再按洗髓配比，最后加星；轮回后重新计算、按紫将收费', () => {
  const { game, hero } = fixture();
  game.gold = 39;
  expect(buyRegular(game, 'awakenScroll', 1).ok).toBe(false);
  expect(game.items.awakenScroll).toBe(0);
  game.gold = 40;
  expect(buyRegular(game, 'awakenScroll', 1).ok).toBe(true);
  expect([game.gold, game.items.awakenScroll]).toEqual([0, 1]);
  game.items.marrowPill = 2;
  game.cards.G17 = 1;
  generals.grantGeneralExp(hero, 2913602);
  hero.promotionTier = 2;
  generals.upgradeStar(game, 'G17');
  generals.washGeneralStats(hero, game);
  generals.commitWashStats(hero, true);
  generals.washGeneralStats(hero, game);
  const before = structuredClone(hero);
  function expected(stats: typeof hero.stats) {
    const total = Object.values(stats).reduce((sum, n) => sum + Math.round(n * 1.1), 0);
    const toughness = Math.round(total * hero.washWeights.toughness);
    const intellect = Math.round(total * hero.washWeights.intellect);
    const agility = Math.round(total * hero.washWeights.agility);
    return { bravery: total - toughness - intellect - agility + 3, toughness: toughness + 3, intellect: intellect + 3, agility: agility + 3 };
  }
  const end = expected(GENERAL_TEMPLATE_MAP.G17.statsLv40);
  const first = expected(GENERAL_TEMPLATE_MAP.G17.baseStatsLv1);
  expect(generals.previewAwakening(hero)).toEqual(end);
  expect(hero).toEqual(before);
  expect(generals.awakenBlueToPurple(game, hero.id).ok).toBe(true);
  expect(hero).toMatchObject({ stats: end, stars: 2, level: 40, promotionTier: 2, skillId: before.skillId, skillLevel: before.skillLevel });
  expect(Object.values(hero.pendingWashStats!).reduce((a, b) => a + b)).toEqual(Object.values(end).reduce((a, b) => a + b));
  expect(generals.restGeneral(game, hero.id).ok).toBe(true);
  const vault = collectCampaignVault(game);
  expect(vaultPrice(vault, 'general', 'G17')).toBe(50);
  const next = createNewCampaign({ seed: 'M53-PURPLE', ascensionLevel: 2, vault, destinyId: 'liang' });
  expect(activateVaultAsset(next, 'general', 'G17').ok).toBe(true);
  const restored = next.generals[hero.id];
  expect(restored).toMatchObject({ level: 1, promotionTier: 0, stats: first, quality: 'purple', stars: 2, awakenedPurple: true });
  generals.grantGeneralExp(restored, 2913602);
  expect(restored.stats).toEqual(end);
});
