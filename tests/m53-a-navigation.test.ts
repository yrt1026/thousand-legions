import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { createNewCampaign, dispatchArmy, tickWorldClock } from '../src/engine/gameController';
import { getNeighborCities } from '../src/engine/map';
import { enterSecretRealm } from '../src/engine/economy/secretRealmEngine';
import { useGameStore } from '../src/store/useGameStore';
import { useNav } from '../src/ui/navigation';

test('独立渲染面板时也可以安全使用导航', () => {
  expect(useNav).toBeTypeOf('function');
  function IsolatedPanel() {
    const nav = useNav();
    return nav.active ? nav.route.panel : null;
  }
  expect(renderToStaticMarkup(createElement(IsolatedPanel))).toBe('map');
});

const store = useGameStore.getState;
beforeEach(() => {
  useGameStore.setState({ ...useGameStore.getInitialState(), screen: 'playing', game: createNewCampaign({ seed: 'nav53' }) });
});
afterEach(() => {
  store().clearToast();
  vi.unstubAllGlobals();
});

test('一级入口保留独立实例；同页直达不覆盖；草案确认前不丢来源', () => {
  const game = store().game!;
  const initial = structuredClone(game);
  const [a,b] = Object.keys(game.generals);
  store().setActivePanel('generals');
  const original = store().nav.roots.find(f => f.route.panel === 'generals')!;
  store().openDispatchModal('city', 'attack');
  const draft = store().nav.stack[0];
  store().updateFrame(draft.id, { dirty: true, label: '出征准备' });
  store().navigate({ panel: 'generals', generalId: b, slot: 'weapon' });
  store().navigate({ panel: 'generals', generalId: a });
  expect(store().nav.stack.at(-1)?.route.generalId).toBe(a);
  store().goBack();
  expect(store().nav.stack.at(-1)?.route.generalId).toBe(b);
  const confirm = vi.fn(() => false);
  vi.stubGlobal('confirm', confirm);
  store().setActivePanel('shop');
  expect(confirm).toHaveBeenCalledWith(expect.stringContaining('出征准备'));
  expect(store().nav.stack[0]).toMatchObject({ id: draft.id, dirty: true });
  confirm.mockReturnValue(true);
  store().setActivePanel('shop');
  expect(store().nav.stack).toHaveLength(0);
  expect(store().activePanel).toBe('shop');
  store().setActivePanel('generals');
  expect(store().nav.roots.find(f => f.route.panel === 'generals')).toBe(original);
  expect(game).toEqual(initial);
});

test('循环直达有界，逐级返回；旧实例延迟触发的返回不穿透', () => {
  const id = store().nav.roots[0].id;
  for (let i = 0; i < 80; i++) store().navigate({ panel: i % 2 ? 'forge' : 'bag', equipId: 'weapon' });
  const stack = store().nav.stack;
  expect(stack.length).toBeLessThan(80);
  expect(stack.length).toBeGreaterThan(1);
  expect(store().toast?.text).toMatch(/返回/);
  for (const frame of stack.slice().reverse()) {
    expect(store().nav.stack.at(-1)).toBe(frame);
    store().goBack(frame.id);
    store().goBack(frame.id);
  }
  expect(store().nav.roots[0].id).toBe(id);
});

test('存档、同一局重读、退出和弃局重开均清除旧界面；损坏导入不清除', async () => {
  store().openSecretRealm('julu');
  const old = store().nav.roots[0].id;
  expect(await store().importSaveJson('{}')).toBe(false);
  expect(store().nav.stack[0].route.realmId).toBe('julu');
  await store().saveToSlot('slot_2');
  expect(store().nav.stack).toHaveLength(0);
  expect(store().nav.roots[0].id).not.toBe(old);
  expect(store().exportSaveJson()).not.toContain('"nav"');
  for (const action of [() => store().loadFromSlot('slot_2'), store().returnToTitle, store().abandonCampaign]) {
    if (store().screen === 'title') await store().startNewCampaign();
    store().setActivePanel('tavern');
    store().navigate({ panel: 'generals', generalId: 'old' });
    const prior = store().nav.nextId;
    await action();
    expect(store().nav.roots).toHaveLength(1);
    expect(store().nav.roots[0].id).toBeGreaterThanOrEqual(prior);
    expect(store().nav.stack).toHaveLength(0);
    expect(store().activePanel).toBe('map');
  }
});

test('试炼观战不能跳转、购买或改装，结算弹层返回原配队', () => {
  const game = store().game!;
  const trial = game.secretRealms.julu;
  trial.unlocked = true;
  game.cities[trial.adjacentCityId].owner = 'player';
  store().openSecretRealm(trial.id);
  const source = store().nav.stack[0];
  const generalId = Object.keys(game.generals)[0];
  expect(store().runAction(s => enterSecretRealm(s, trial.id, [generalId])).ok).toBe(true);
  store().setActivePanel('shop');
  store().navigate({ panel: 'bag' });
  store().goBack();
  expect(store().nav.stack).toEqual([source]);
  expect(store().runAction(s => { s.gold--; return { ok: true }; }).ok).toBe(false);
  expect(store().dispatchCommand({ type: 'EQUIP_ITEM', generalId, equipId: Object.keys(game.equipment)[0] }).ok).toBe(false);
  store().closeBattleWatch();
  expect(store().nav.stack.at(-1)?.route.report).toBe(store().game!.reports[0]);
  expect(store().activeReportModal?.secretRealmId).toBe(trial.id);
  store().setActiveReportModal(null);
  expect(store().nav.stack).toEqual([source]);
  expect(store().activeReportModal).toBeNull();
  expect(store().game?.gold).toBe(game.gold);
});

test('实战观战与回放分离，跳过后战报支持继续直达，关闭回到此前页面', () => {
  const game = store().game!;
  const g = Object.values(game.generals)[0];
  const target = getNeighborCities(game.cities, game.roads, g.currentCityId)[0];
  expect(dispatchArmy(game, g.id, target.id, 'attack', 15).ok).toBe(true);
  game.clockSpeed = 8;
  for (let i = 0; i < 300 && !game.activeBattles[target.id]; i++) tickWorldClock(game, 100);
  const battle = game.activeBattles[target.id];
  expect(battle).toBeDefined();
  store().setActivePanel('shop');
  store().watchBattle(target.id);
  store().navigate({ panel: 'generals' });
  expect(store().nav.stack).toHaveLength(0);
  expect(store().runAction(() => ({ ok: true })).ok).toBe(false);
  expect(store().dispatchCommand({ type: 'UNEQUIP_SLOT', generalId: g.id, slot: 'weapon' }).ok).toBe(false);
  store().autoResolveWatchedBattle();
  expect(store().activeReportModal?.id).toBe(`rpt_${battle.id}`);
  store().navigate({ panel: 'map', cityId: target.id });
  expect(store().activeReportModal).toBeNull();
  store().goBack();
  expect(store().activeReportModal?.id).toBe(`rpt_${battle.id}`);
  store().goBack();
  expect(store().activePanel).toBe('shop');
  expect(store().game?.reports).toHaveLength(1);
});

test('轮回前配置可取消丢弃，确认后不串原局选择', async () => {
  const game = store().game!;
  game.phase = 'luoyang_conquered';
  Object.values(game.cities).find(c => c.kind === 'luoyang')!.owner = 'player';
  store().setActivePanel('realms');
  const id = store().nav.roots.at(-1)!.id;
  store().updateFrame(id, { dirty: true });
  const confirm = vi.fn(() => false);
  vi.stubGlobal('confirm', confirm);
  await store().confirmReincarnation();
  expect(store().game).toBe(game);
  confirm.mockReturnValue(true);
  await store().confirmReincarnation();
  expect(store().game?.ascensionLevel).toBe(game.ascensionLevel + 1);
  expect(store().nav.roots).toHaveLength(1);
  expect(store().nav.roots[0].id).toBeGreaterThan(id);
  store().navigate({ panel: 'shop' }, id);
  expect(store().activePanel).toBe('map');
});
