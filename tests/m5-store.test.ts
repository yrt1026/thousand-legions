import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createNewCampaign } from '../src/engine/gameController';
import { clearAllSaves, loadGame, saveGame } from '../src/storage/saveManager';
import { deserializeGameState, serializeGameState } from '../src/storage/serializer';
import { GENERAL_TEMPLATE_MAP } from '../src/data';
import { createGeneralFromTemplate } from '../src/engine/economy/generalEngine';
import { enterSecretRealm } from '../src/engine/economy/secretRealmEngine';
import {
  activateVaultAsset, collectCampaignVault, confirmVaultSelection, getVaultAllowance,
  getReincarnationBlocker, createDefaultMetaProfile, extractVaultGeneral, upgradeMetaTalent,
} from '../src/engine/economy/reincarnationEngine';
import type { CampaignVault, GameState } from '../src/types/state';
import { useGameStore } from '../src/store/useGameStore';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { NewCampaignModal } from '../src/ui/panels/NewCampaignModal';

const store = useGameStore.getState;
function makeGeneral(id: string) {
  return createGeneralFromTemplate(GENERAL_TEMPLATE_MAP[id], 1, 'old', null, `archived_${id}`);
}
function fixture(): CampaignVault {
  const eq = Object.values(createNewCampaign({ seed: 'arsenal' }).equipment)[0];
  return {
    generals: { G02: makeGeneral('G02'), G08: makeGeneral('G08'), G31: makeGeneral('G31') },
    equipment: { relic: { ...eq, id: 'relic', quality: 'set_orange', enhanceLevel: 200 } },
    gems: [{ id: 'ruby', type: 'bravery', level: 10, count: 4 }],
    cards: { G02: 3 }, qualifications: ['G02', 'G08', 'G31'],
  };
}
function conquered(game: GameState) {
  game.phase = 'luoyang_conquered';
  Object.values(game.cities).find(c => c.kind === 'luoyang')!.owner = 'player';
}
beforeEach(async () => {
  await clearAllSaves();
  useGameStore.setState(useGameStore.getInitialState());
});

describe('M5 操作', () => {
  it('损坏备份不替换当前战役：回滚库、动态试炼和资产数量都必须有效', async () => {
    const current = createNewCampaign({ seed: 'proper' });
    await saveGame('slot_auto', current);
    for (const damage of [
      (g: GameState) => { g.baseline.generals.G08.templateId = 'G31'; },
      (g: GameState) => { g.vault.gems.push({ ...g.vault.gems[0] }); },
      (g: GameState) => { g.vault.generals.G02.quality = 'green'; },
      (g: GameState) => { g.secretRealms.guandu.trialGeneralId = undefined; },
      (g: GameState) => { g.items.protectionTickets = -1; },
    ]) {
      const game = createNewCampaign({ seed: 'damaged', vault: fixture(), ascensionLevel: 2 });
      damage(game);
      expect(await store().importSaveJson(serializeGameState(game))).toBe(false);
      expect((await loadGame('slot_auto'))?.campaignId).toBe(current.campaignId);
    }
  });

  it('存储失败不揭示新随机结果且不替换本局', async () => {
    const game = createNewCampaign({ seed: 'save-error' });
    useGameStore.setState({ game, screen: 'playing' });
    vi.stubGlobal('localStorage', { setItem() { throw new Error('空间不足'); } });
    try {
      await store().abandonCampaign();
      expect(store().game?.campaignId).toBe(game.campaignId);
      expect(store().toast?.kind).toBe('error');
      expect(store().transitioning).toBe(false);
    } finally {
      vi.unstubAllGlobals();
    }
  });
  it('关闭试炼观战时同步结算存档，重载不回到尝试前', async () => {
    const game = createNewCampaign({ seed: 'M5-CLOSE' });
    const node = game.secretRealms.julu;
    node.unlocked = true;
    game.cities[node.adjacentCityId].owner = 'player';
    useGameStore.setState({ game, screen: 'playing' });
    expect(store().runAction(g => enterSecretRealm(g, node.id, [Object.keys(g.generals)[0]])).ok).toBe(true);
    expect((await loadGame('slot_auto'))?.watchingBattleCityId).toBeTruthy();
    store().closeBattleWatch();
    const restored = await loadGame('slot_auto');
    expect(restored?.watchingBattleCityId).toBeNull();
    expect(restored?.reports.length).toBe(1);
    expect(restored?.secretRealms.julu.attempts).toBe(1);
    expect(restored?.dayFloat).toBe(0);
    expect(restored?.rngState).toBe(game.rngState);
    expect(restored?.secretRealms.julu).toEqual(store().game?.secretRealms.julu);
  });

  it('初始赠将从库中启用不占免费额度，同名卡和洗髓权重保持独立', () => {
    const vault = fixture();
    const main = makeGeneral('G18');
    Object.assign(main, { quality: 'purple', stars: 3, awakenedPurple: true, washWeights: { bravery: .1, intellect: .6, toughness: .2, agility: .1 } });
    vault.generals.G18 = main;
    vault.cards.G18 = 2;
    const game = createNewCampaign({ seed: 'M5-STARTER', destinyId: 'yu', ascensionLevel: 2, choosingVault: true, vault });
    expect(game.vault.generals.G18).toBeUndefined();
    expect(game.cards.G18).toBe(2);
    expect(confirmVaultSelection(game, { generals: ['G31'], equipment: [], gems: {} }).ok).toBe(true);
    const stored = collectCampaignVault(game);
    expect(stored.generals.G18).toMatchObject({ stars: 3, quality: 'purple', awakenedPurple: true, washWeights: main.washWeights });
    stored.generals.G18.washWeights.intellect = 0;
    expect(game.baseline.generals.G18.washWeights.intellect).toBe(.6);
  });
  it('新局不再手选地图、难度、天命、种子或购买天赋', () => {
    const html = renderToStaticMarkup(createElement(NewCampaignModal));
    expect(/地图规模|霸业难度|选择开局天命|输入任意种子|天赋树/.test(html)).toBe(false);
    expect(html).toContain('开启新局');
  });
  it('首次揭示前已存档，退出、刷新、再次开局均不会重抽，初选期间时钟锁定', async () => {
    await store().initStore();
    await store().startNewCampaign({ seed: 'first' });
    const initial = store().game!;
    expect(initial.choosingVault).toBe(true);
    expect((await loadGame('slot_auto'))?.campaignId).toBe(initial.campaignId);
    store().setSpeed(8);
    expect(store().game?.clockSpeed).toBe(0);
    await store().returnToTitle();
    useGameStore.setState(useGameStore.getInitialState());
    await store().initStore();
    await store().startNewCampaign({ seed: 'second' });
    expect(store().game?.campaignId).toBe(initial.campaignId);
    expect(store().game?.rngState).toBe(initial.rngState);
    expect(store().game?.choosingVault).toBe(true);
    await store().deleteSaveSlot('slot_auto');
    expect((await loadGame('slot_auto'))?.seed).toBe(initial.seed);
  });

  it('弃局回滚本轮前，手动备份与导入隔离；正常退出保持进度，零金通关直接进入下一周目', async () => {
    const game = createNewCampaign({ seed: 'm5-loop', vault: fixture(), ascensionLevel: 11 });
    useGameStore.setState({ game, screen: 'playing' });
    await store().saveToSlot('slot_1');
    delete game.vault.equipment.relic;
    game.vault.generals.G02.stars = 5;
    game.cards.G02 = 0;
    game.qualifications.push('G35');
    game.gold = 0;
    game.freeExp = 200;
    game.items.darkIron = game.items.souls = game.items.protectionTickets = 40;
    const edited = store().exportSaveJson()!;
    await store().returnToTitle();
    await store().loadFromSlot('slot_auto');
    expect(store().game?.freeExp).toBe(200);
    expect(store().game?.vault.equipment.relic).toBeUndefined();
    await store().confirmReincarnation();
    expect(store().game?.ascensionLevel).toBe(11);
    await store().abandonCampaign();
    const reset = store().game!;
    expect(reset.ascensionLevel).toBe(11);
    expect(reset.campaignId).not.toBe(game.campaignId);
    expect(reset.baseline).toEqual(game.baseline);
    expect(reset.vault.equipment.relic.enhanceLevel).toBe(200);
    expect(reset.cards.G02).toBe(3);
    expect(reset.qualifications).not.toContain('G35');
    expect(await store().importSaveJson(edited)).toBe(true);
    expect((await loadGame('slot_1'))?.vault.equipment.relic).toBeTruthy();
    expect(await store().importSaveJson('{"version":1}')).toBe(false);
    expect((await loadGame('slot_auto'))?.freeExp).toBe(200);
    conquered(store().game!);
    await store().confirmReincarnation();
    const next = store().game!;
    expect(next.ascensionLevel).toBe(12);
    expect(next.choosingVault).toBe(true);
    expect(next.baseline.generals.G02.stars).toBe(5);
    expect(next.baseline.equipment.relic).toBeUndefined();
    expect(next.cards.G02).toBe(0);
    expect(next.qualifications).toContain('G35');
    expect(next.gold).toBe(60);
    expect(next.freeExp).toBe(0);
    expect(next.items).toMatchObject({ expBooks: 0, darkIron: 0, souls: 0, protectionTickets: 0 });
    expect((await loadGame('slot_auto'))?.campaignId).toBe(next.campaignId);
    await store().loadFromSlot('slot_1');
    expect(store().game?.ascensionLevel).toBe(11);
    expect(store().game?.vault.equipment.relic).toBeTruthy();
    expect(store().game?.qualifications).not.toContain('G35');
  });
  it('免费额度按周目封顶，不限品质，宝石按颗；超量、重复时整批不提交', () => {
    expect([1, 2, 3, 4, 5, 6, 17].map(r => getVaultAllowance(r).general)).toEqual([0, 1, 1, 2, 2, 3, 3]);
    const game = createNewCampaign({ seed: 'free', ascensionLevel: 2, vault: fixture(), choosingVault: true });
    const pick = { generals: ['G08'], equipment: ['relic'], gems: { ruby: 2 } };
    for (const bad of [{ gems: { ruby: -1 } }, { gems: { ruby: 3 } }, { equipment: ['relic', 'relic'] }, { generals: ['G08', 'G31'] }]) {
      expect(confirmVaultSelection(game, { ...pick, ...bad }).ok).toBe(false);
      expect(game.vault).toEqual(game.baseline);
    }
    expect(activateVaultAsset(game, 'gem', 'ruby').ok).toBe(false);
    expect(confirmVaultSelection(game, pick).ok).toBe(true);
    expect(confirmVaultSelection(game, pick).ok).toBe(false);
    expect(game.gold).toBe(60);
    expect(game.vault.gems[0].count).toBe(2);
    expect(game.gems.find(g => g.level === 10)?.count).toBe(2);
    expect(game.equipment.relic.enhanceLevel).toBe(200);
    expect(game.vault.generals.G08).toBeUndefined();
    const hero = Object.values(game.generals).find(g => g.templateId === 'G08')!;
    expect(hero.troopCount).toBe(0);
    expect(game.cities[hero.currentCityId].kind).toBe('capital');
    expect(game.baseline.gems[0].count).toBe(4);
  });

  it('跳过后按件扣金，余额和容量不足不扣费；旧提取、天赋停用', () => {
    const game = createNewCampaign({ seed: 'paid', ascensionLevel: 2, vault: fixture(), choosingVault: true });
    expect(confirmVaultSelection(game).ok).toBe(true);
    expect(activateVaultAsset(game, 'general', 'G08').ok).toBe(false);
    expect(activateVaultAsset(game, 'equipment', 'relic').ok).toBe(true);
    expect(activateVaultAsset(game, 'equipment', 'relic').ok).toBe(false);
    expect(activateVaultAsset(game, 'gem', 'ruby').ok).toBe(true);
    expect(game.gold).toBe(20);
    game.gold = 100;
    expect(activateVaultAsset(game, 'general', 'G31').ok).toBe(true);
    expect(activateVaultAsset(game, 'general', 'G31').ok).toBe(false);
    while (Object.keys(game.generals).length < 6) game.generals[`sub${Object.keys(game.generals).length}`] = makeGeneral('G04');
    expect(activateVaultAsset(game, 'general', 'G02').ok).toBe(false);
    expect(game.gold).toBe(50);
    const meta = createDefaultMetaProfile();
    meta.dynastyPoints = 999999;
    expect(upgradeMetaTalent(meta, 'hero_shrine').ok).toBe(false);
    expect(extractVaultGeneral(game, meta, 'G08').ok).toBe(false);
  });

  it('皇城后仅未完真实战斗阻止轮回；预览不改原局，无损脱装拆石且不复生已消耗资产', () => {
    const game = createNewCampaign({ seed: 'next', ascensionLevel: 2, vault: fixture() });
    expect(getReincarnationBlocker(game)).toMatch(/皇城/);
    conquered(game);
    game.activeBattles.city = {} as GameState['activeBattles'][string];
    expect(getReincarnationBlocker(game)).toMatch(/结算/);
    game.activeBattles.city.secretRealmId = 'julu';
    game.gold = 0;
    expect(getReincarnationBlocker(game)).toBeNull();
    game.cards.G02 = 1;
    game.qualifications.push('G35');
    game.benched.G04 = makeGeneral('G04');
    const g = makeGeneral('G03');
    Object.assign(g, { level: 40, promotionTier: 2, exp: 102, stars: 4, status: 'injured', injuryDaysRemaining: 6 });
    game.generals[g.id] = g;
    const eq = Object.values(game.equipment)[0];
    eq.enhanceLevel = 200;
    eq.equippedByGeneralId = g.id;
    eq.socketedGems[0] = { type: 'bravery', level: 10 };
    g.equipmentIds.weapon = eq.id;
    delete game.vault.equipment.relic;
    const vault = collectCampaignVault(game);
    expect(vault).toEqual(collectCampaignVault(game));
    expect(vault.generals.G03).toMatchObject({ stars: 4, level: 1, exp: 0, promotionTier: 0, status: 'idle', injuryDaysRemaining: 0, equipmentIds: { weapon: null } });
    expect(vault.generals.G04).toBeTruthy();
    expect(vault.generals.G08).toBeTruthy();
    expect(Object.values(vault.generals).some(h => h.quality === 'green')).toBe(false);
    expect(vault.cards.G02).toBe(1);
    expect(vault.qualifications).toContain('G35');
    expect(vault.gems.find(g => g.level === 10)?.count).toBe(5);
    expect(vault.equipment[eq.id]).toMatchObject({ enhanceLevel: 200, equippedByGeneralId: null });
    expect(vault.equipment[eq.id].socketedGems.every(g => g === null)).toBe(true);
    expect(vault.equipment.relic).toBeUndefined();
    expect(eq.socketedGems[0]).toBeTruthy();
  });
  it('新档及备份使用独立命名空间；拒绝旧版、丢失基线的档案', async () => {
    const game = createNewCampaign({ seed: 'm5-version', ascensionLevel: 17 });
    const team = Object.values(game.cities).flatMap(c => c.garrisonUnits)[0];
    team.powerMultiplier = 1.175;
    const oldSave = { formatVersion: 1, payload: { ...game, version: 1 } };
    const files = new Map([['wcby_v1_slot_auto', JSON.stringify(oldSave)], ['wcby_v1_meta_profile', 'M4']]);
    vi.stubGlobal('localStorage', {
      setItem: (key: string, value: string) => files.set(key, value),
      getItem: (key: string) => files.get(key) ?? null,
      removeItem: (key: string) => files.delete(key),
    });
    try {
      await saveGame('slot_auto', game);
      expect(files.get('wcby_v1_slot_auto')).toBe(JSON.stringify(oldSave));
      expect((await loadGame('slot_auto'))?.ascensionLevel).toBe(17);
      expect((await loadGame('slot_auto'))?.cities).toEqual(game.cities);
      expect(() => deserializeGameState(JSON.stringify(oldSave))).toThrow(/V2/);
      expect(() => deserializeGameState(JSON.stringify(oldSave.payload))).toThrow(/V2/);
      expect(() => deserializeGameState(serializeGameState({ ...game, baseline: undefined! }))).toThrow();
      await clearAllSaves();
      expect([...files.keys()]).toEqual(['wcby_v1_slot_auto', 'wcby_v1_meta_profile']);
    } finally {
      vi.unstubAllGlobals();
    }
  });
  it('runAction 刷新并持久化成功操作，失败提示且不提交', async () => {
    const game = createNewCampaign({ seed: 'm5-actions' });
    useGameStore.setState({ game, screen: 'playing' });
    expect(store().runAction).toBeTypeOf('function');
    expect(store().runAction(g => { g.gold = 25; return { ok: true, data: 25 }; }, '已完成')).toEqual({ ok: true, data: 25 });
    expect(store().game).not.toBe(game);
    expect(store().toast?.text).toBe('已完成');
    expect(store().runAction(g => { g.gold = 1; return { ok: false, error: '余额不足' }; }).ok).toBe(false);
    expect(store().toast).toEqual({ kind: 'error', text: '余额不足' });
    expect(store().game?.gold).toBe(25);
    expect((await loadGame('slot_auto'))?.gold).toBe(25);
  });
});
