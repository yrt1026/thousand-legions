import { expect, it } from 'vitest';
import { createNewCampaign, executeGameCommand } from '../src/engine/gameController';
import { getNeighborCities } from '../src/engine/map';
import { assignGeneralTroop } from '../src/engine/economy';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { vi } from 'vitest';
import * as store from '../src/store/useGameStore';
import * as orders from '../src/ui/panels/dispatchDraft';
import { DispatchModal } from '../src/ui/panels/DispatchModal';
import { FiefPanel } from '../src/ui/panels/FiefPanel';
import { WorldMapCanvas } from '../src/ui/canvas/WorldMapCanvas';
import { NavContext, type NavRoute } from '../src/ui/navigation';
function setup() {
  const game = createNewCampaign({ seed: 'B-preparation' });
  const [a, b] = Object.values(game.generals);
  const city = game.cities[a.currentCityId];
  const [target] = getNeighborCities(game.cities, game.roads, city.id);
  expect(assignGeneralTroop(game, b.id, 'infantry_1', 32).ok).toBe(true);
  const team = [a, b].map((g, i) => ({ generalId: g.id, fromCityId: city.id, turns: 10 + i }));
  return { game, a, b, city, target, team };
}

function html(game: ReturnType<typeof createNewCampaign>, route: NavRoute, panel = DispatchModal) {
  const state = { ...store.useGameStore.getState(), game };
  const mock = vi.spyOn(store, 'useGameStore').mockImplementation((select = s => s) => select(state));
  const noop = () => {};
  try {
    return renderToStaticMarkup(createElement(NavContext.Provider, {
      value: { route, active: true, go: noop, back: noop, label: noop, dirty: noop, backLabel: '沙盘' },
    }, createElement(panel)));
  } finally { mock.mockRestore(); }
}

it('武将进入出征预选本人及驻地、无默认目标，显示该将的四槽', () => {
  const { game, city, b } = setup();
  const markup = html(game, { panel: 'dispatch', mode: 'attack', generalId: b.id, fromCityId: city.id });
  expect(markup).toContain('请选择目标城');
  expect(markup).toContain(`aria-label="选择${b.name}" checked`);
  for (const slot of ['武器', '铠甲', '战靴', '坐骑']) expect(markup).toContain(`${b.name} · ${slot}`);
  expect(markup).toContain(`出发城：${city.name}`);
  expect(markup.includes('type="range"')).toBe(true);
  expect(markup.includes('15回合')).toBe(true);
});

it('两将出征共用出发城粮：在途不计、整队校验、逐将保留携粮回合和路口', () => {
  const { game, city, target, team } = setup();
  const check = () => orders.previewOrders(game, 'attack', target.id, team);
  const total = check().supply[0].need;
  const from = getNeighborCities(game.cities, game.roads, city.id)[1];
  from.owner = 'player';
  from.grainStock = total;
  expect(executeGameCommand(game, { type: 'DISPATCH_GRAIN_CONVOY', fromCityId: from.id, toCityId: city.id, amount: total }).ok).toBe(true);
  city.grainStock = total - 1;
  expect(check().supply[0].deficit).toBe(1);
  expect(orders.sendOrders(game, 'attack', target.id, team).ok).toBe(false);
  expect(game.armies).toEqual({});
  expect(city.grainStock).toBe(total - 1);
  city.grainStock++;
  expect(check().ok).toBe(true);
  expect(orders.sendOrders(game, 'attack', target.id, team).ok).toBe(true);
  expect(city.grainStock).toBe(0);
  expect(Object.values(game.armies).map(m => [m.generalId, m.entryNeighborCityId, m.carriedGrainTurns]))
    .toEqual(team.map(t => [t.generalId, city.id, t.turns]));
});
it('驻地、兵数、出征状态或城池失效时，须重选而不改派他人', () => {
  const { game, city, target, b, team } = setup();
  const check = () => orders.previewOrders(game, 'attack', target.id, team);
  b.status = 'marching';
  expect(check().rows[1].error).toContain('行军');
  b.status = 'idle';
  b.currentCityId = target.id;
  expect(check().rows[1].error).toContain('驻地');
  b.currentCityId = city.id;
  const draft = [team[0], { ...team[1], troopId: b.troopTypeId!, count: 50 }];
  game.fiefs[city.fiefId!].reserveTroops.infantry_1 = 0;
  expect(orders.previewOrders(game, 'attack', target.id, draft).rows[1].error).toContain('预备兵');
  target.owner = 'player';
  expect(check().error).toContain('已占领');
  delete game.generals[b.id];
  expect(check().rows[1].error).toContain('不在');
  expect(check().rows[0].general?.id).toBe(team[0].generalId);
  expect(game.armies).toEqual({});
});

it('兵营按兵种显示独立的建筑与科技缺口，书院直达该科技，迁城后不回落到首城', () => {
  const { game, city, target } = setup();
  const route = { panel: 'fief', cityId: city.id, tab: 'recruit', troopId: 'archer_4' } as const;
  const barracks = html(game, route, FiefPanel);
  expect(barracks.includes('data-troop="archer_4" aria-current="true"')).toBe(true);
  expect(barracks.includes('去兵营地块')).toBe(true);
  expect(barracks.includes('去书院 · 弓兵科技')).toBe(true);
  const academy = html(game, { ...route, tab: 'tech', techId: 'archer_tech' }, FiefPanel);
  expect(academy.includes('data-tech="archer_tech" aria-current="true"')).toBe(true);
  const build = html(game, { ...route, tab: 'build', item: 'barracks' }, FiefPanel);
  expect(build.includes('使用兵营')).toBe(true);
  expect(build.includes('升级 Lv.')).toBe(true);
  target.owner = 'player';
  const invalid = html(game, { ...route, cityId: target.id }, FiefPanel);
  expect(invalid.includes('无可用封地')).toBe(true);
  expect(invalid.includes('兵营征兵点')).toBe(false);
  const market = html(game, { ...route, tab: 'market' }, FiefPanel);
  expect(market.includes('去市场地块')).toBe(true);
});

it('沙盘提供驻将本人、太守、军令和通往皇城的前置道路', () => {
  const { game, city, b } = setup();
  const noop = () => {};
  const inspector = (selectedCityId: string) => renderToStaticMarkup(createElement(WorldMapCanvas, {
    game, selectedCityId, onSelectCity: noop, onOpenFief: noop, onCreateFief: noop,
    onOpenDispatch: noop, onWatchBattle: noop, onOpenSnapshot: noop, onDepositGrain: noop,
  })).split('<aside')[1];
  const mine = inspector(city.id);
  expect(mine.includes(`查看武将${b.name}`)).toBe(true);
  expect(mine.includes('太守')).toBe(true);
  const palace = Object.values(game.cities).find(c => c.kind === 'luoyang')!;
  const path = inspector(palace.id);
  expect(path.includes('前置路径')).toBe(true);
  expect(path.includes(city.name)).toBe(true);
  expect(path.includes(palace.garrisonUnits[0].monsterName)).toBe(false);
});

it('无封地的前线将领不能借后方兵库，能主动调回封地；不能偷用国库作攻城粮', () => {
  const { game, city, target, b } = setup();
  target.owner = 'player';
  b.currentCityId = target.id;
  const next = getNeighborCities(game.cities, game.roads, target.id).find(c => c.owner === 'neutral')!;
  const route = { panel: 'dispatch', cityId: next.id, generalId: b.id, fromCityId: target.id, mode: 'attack' } as const;
  const markup = html(game, route);
  expect(markup.includes('调回封地')).toBe(true);
  expect(markup.includes(`去${target.name}军粮仓`)).toBe(true);
  expect(markup.includes('军粮不足')).toBe(true);
  const team = [{ generalId: b.id, fromCityId: target.id, turns: 12 }];
  expect(orders.previewOrders(game, 'attack', next.id, [{ ...team[0], count: 33 }]).error).toContain('无封地');
  expect(orders.sendOrders(game, 'transfer', city.id, team).ok).toBe(true);
});

it('同城两将共用预备兵，拒绝超领和重复选将；退补互抵，不因选将顺序自动截短', () => {
  const { game, city, target, a, b, team } = setup();
  expect(assignGeneralTroop(game, a.id, 'infantry_1', 40).ok).toBe(true);
  const fief = game.fiefs[city.fiefId!];
  fief.reserveTroops.infantry_1 = 10;
  const draft = [{...team[0], count: 50}, {...team[1], count: 33}];
  expect(orders.sendOrders(game, 'attack', target.id, draft).error).toContain('预备兵');
  expect(orders.sendOrders(game, 'attack', target.id, [team[0], team[0]]).error).toContain('重复');
  expect(fief.reserveTroops.infantry_1).toBe(10);
  draft[0].count = 55;
  draft[1].count = 27;
  expect(orders.sendOrders(game, 'attack', target.id, draft).ok).toBe(true);
  expect([a.troopCount, b.troopCount, fief.reserveTroops.infantry_1 ?? 0]).toEqual([55, 27, 0]);
});
