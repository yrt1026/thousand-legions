import { createElement, type FC } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, test } from 'vitest';
import { autoResolveCityBattle, createNewCampaign, finalizeCompletedBattle } from '../src/engine/gameController';
import { createGeneralFromTemplate } from '../src/engine/economy/generalEngine';
import { GENERAL_TEMPLATE_MAP } from '../src/data';
import { enterSecretRealm } from '../src/engine/economy/secretRealmEngine';
import { useGameStore } from '../src/store/useGameStore';
import { NavContext, type NavRoute } from '../src/ui/navigation';
import { ReincarnationVaultPanel } from '../src/ui/panels/ReincarnationVaultPanel';
import { ReincarnationModal } from '../src/ui/panels/ReincarnationModal';
import { HeadquartersPanel } from '../src/ui/panels/HeadquartersPanel';
import { CourtAndCityPanel } from '../src/ui/panels/CourtAndCityPanel';
import { SecretRealmsPanel } from '../src/ui/panels/SecretRealmsPanel';
import { deserializeGameState, serializeGameState } from '../src/storage/serializer';
import type { GameState } from '../src/types/state';

function render(game: GameState, panel: FC, route: NavRoute) {
  const init = useGameStore.getInitialState();
  const prev = init.game;
  init.game = game;
  const noop = () => {};
  try {
    return renderToStaticMarkup(createElement(NavContext.Provider, {
      value: { active: true, label: noop, go: noop, dirty: noop, back: noop, backLabel: '', route },
    }, createElement(panel))).replace(/<[^>]+>/g, '');
  } finally { init.game = prev; }
}

const trial = (game: GameState) => render(game, SecretRealmsPanel, { panel: 'realms', realmId: 'guandu' });

test('07 §3 试炼直达按本局节点定位前置城，不默认巨鹿', () => {
  const game = createNewCampaign({ seed: 'm53-f' });
  const anchor = game.cities[game.secretRealms.guandu.adjacentCityId];
  expect(trial(game)).toContain(`定位前置城 · ${anchor.name}`);
  expect(trial(game)).not.toContain('开始试炼');
});

test('07 §3 败退回配队，保留虚拟阵位、数量、粮、索敌；失效不换人、不挪位', () => {
  const game = createNewCampaign({ seed: 'm53-f' });
  const node = game.secretRealms.guandu;
  game.cities[node.adjacentCityId].owner = 'player';
  node.unlocked = true;
  const [first, second] = Object.values(game.generals);
  const orders = [second, first].map(g => ({ generalId: g.id, troopCount: 2, troopTypeId: 'archer_1', carriedGrainTurns: 0, targetPreference: 'highest_attack' } as const));
  const before = structuredClone(game.generals);
  const session = enterSecretRealm(game, 'guandu', orders).data!;
  const report = autoResolveCityBattle(game, session.cityId)!;
  expect(report.victory).toBe(false);
  expect(game.generals).toEqual(before);
  const saved = deserializeGameState(serializeGameState(game));
  expect(saved.reports[0]).toMatchObject({ trialOrders: orders });
  saved.generals[second.id].status = 'marching';
  const view = trial(saved);
  expect(view).toContain(`${second.name}正在行军`);
  expect(view).toContain(`2 · ${first.name}`);
  expect(view).toContain('(2,8)');
  expect(view).toContain('重新挑战');
  const next = enterSecretRealm(saved, 'guandu', [orders[1]]).data!;
  autoResolveCityBattle(saved, next.cityId);
  expect(trial(saved)).not.toContain(`${second.name}正在行军`);
  const old = render(saved, SecretRealmsPanel, { panel: 'realms', realmId: 'guandu', report });
  expect(old).toContain(`${second.name}正在行军`);
  expect(old).toContain(`2 · ${first.name}`);
});
test('07 §1 军府仅直达与我城相邻的关内城，不自动出兵', () => {
  const game = createNewCampaign({ seed: 'm53-f' });
  const view = render(game, HeadquartersPanel, { panel: 'headquarters' });
  for (const c of Object.values(game.cities).filter(c => c.kind === 'inner')) {
    expect(view.includes(`攻城准备 · ${c.name}`)).toBe(c.tier < 3);
  }
  expect(Object.keys(game.activeBattles)).toHaveLength(0);
  expect(render(game, HeadquartersPanel, { panel: 'headquarters', tab: 'tech' })).toContain('研习');
});

test('07 §1/3 朝堂直达官职、太守和爵位；查看候选不任命，失效不切换', () => {
  const game = createNewCampaign({ seed: 'm53-f' });
  const city = game.cities[game.secretRealms.julu.adjacentCityId];
  const view = (route: Omit<NavRoute, 'panel'>) => render(game, CourtAndCityPanel, { panel: 'court', ...route });
  expect(view({ tab: 'governor', cityId: city.id })).toContain('不是我方城池');
  city.owner = 'player';
  expect(view({ tab: 'governor', cityId: city.id })).toContain(`${city.name}太守`);
  expect(view({ tab: 'offices', officeId: 'chancellor' })).toContain('确认任命');
  expect(view({ tab: 'nobility' })).toContain('王爵');
  expect(game.court).toEqual({});
  expect(city.governorGeneralId).toBeNull();
});

test('01 §1.2 轮回揭示当前地图倾向、最短跳数，旧档不得猜测倾向', () => {
  const game = createNewCampaign({ seed: 'm53-f' });
  game.choosingVault = true;
  const show = () => render(game, ReincarnationVaultPanel, { panel: 'vault' });
  const depth = game.mapDepth;
  expect(show()).toContain(`${game.mapTendency} · 纵深 ${depth} 跳`);
  delete game.mapTendency;
  delete game.mapDepth;
  expect(show()).toContain(`原有地图 · 纵深 ${depth} 跳`);
  expect(show()).toContain('确认开局');
});

test('07 §3 仓库直达精确模板及部位；失效不默换其他对象', () => {
  const game = createNewCampaign({ seed: 'm53-f' });
  const eq = Object.values(game.equipment)[0];
  const show = (route: Omit<NavRoute, 'panel'>) => render(game, ReincarnationVaultPanel, { panel: 'vault', ...route });
  game.vault.equipment.example = { ...eq, id: 'example', name: '指定武器', slot: 'weapon' };
  game.vault.equipment.other = { ...eq, id: 'other', name: '其他铠甲', slot: 'armor' };
  const weapon = show({ tab: 'equipment', slot: 'weapon' });
  expect(weapon).toContain('指定武器');
  expect(weapon).not.toContain('其他铠甲');
  expect(show({ tab: 'general', templateId: 'G35' })).toContain('不在待启用区');
  const gem = game.gems[0];
  game.vault.gems.push({ ...gem, level: 2 });
  const mismatch = show({ tab: 'gems', gemType: gem.type, gemLevel: 1 });
  expect(mismatch).toContain('该等级宝石不在待启用区');
  expect(mismatch).not.toContain('启用一颗');
  expect(game.gold).toBe(60);
});

test('07 §3 已收藏（休整）首通给同名卡，战报裁剪后仍可查确切首通装备，分解后不链接同名物', () => {
  const game = createNewCampaign({ seed: 'm53-f' });
  const node = game.secretRealms.changban;
  const id = node.trialGeneralId!;
  const tpl = GENERAL_TEMPLATE_MAP[id];
  const g = Object.values(game.generals)[0];
  game.qualifications.push(id);
  game.resting.rest = createGeneralFromTemplate(tpl, 1, g.currentCityId, null, 'rest');
  game.cities[node.adjacentCityId].owner = 'player';
  node.unlocked = true;
  expect(enterSecretRealm(game, node.id, ['rest']).ok).toBe(false);
  const session = enterSecretRealm(game, node.id, [g.id]).data!;
  session.status = 'attacker_win';
  finalizeCompletedBattle(game, session.cityId);
  expect(game.cards[id]).toBe(1);
  game.reports = [];
  const saved = deserializeGameState(serializeGameState(game));
  const view = () => render(saved, SecretRealmsPanel, { panel: 'realms', realmId: node.id });
  const eq = Object.values(saved.equipment).find(e => e.quality === 'purple')!;
  expect(view()).toContain(`查看${tpl.name}同名卡`);
  expect(view()).toContain(`查看首通装备 · ${eq.name}`);
  saved.equipment.other = { ...eq, id: 'other' };
  delete saved.equipment[eq.id];
  expect(view()).toContain('首通装备已不在本局背包');
  expect(view()).not.toContain('查看首通装备');
});

test('04 §四 轮回预览告知休整与付费启用资格均随本局重置', () => {
  const game = createNewCampaign({ seed: 'm53-f' });
  const init = useGameStore.getInitialState();
  const before = init.reincarnateModalOpen;
  try {
    init.reincarnateModalOpen = true;
    const preview = render(game, ReincarnationModal, { panel: 'map' });
    expect(preview).toContain('休整');
    expect(preview).toContain('本局启用资格');
    expect(preview).toContain('请先攻克本局皇城');
  } finally { init.reincarnateModalOpen = before; }
});
