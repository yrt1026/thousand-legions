import { expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createNewCampaign, dispatchArmy, finalizeCompletedBattle, tickWorldClock } from '../src/engine/gameController';
import { useGameStore } from '../src/store/useGameStore';
import { BattleReportModal } from '../src/ui/canvas/BattleReportModal';
import { ReportsAndLogsPanel } from '../src/ui/panels/ReportsAndLogsPanel';
import { deserializeGameState, serializeGameState } from '../src/storage/serializer';
import { decomposeEquipment } from '../src/engine/economy/equipAndGemEngine';
import { enterSecretRealm } from '../src/engine/economy';
import { buyMystery } from '../src/engine/economy/shopEngine';
import type { BattleReportSummary } from '../src/types/combat';
import type { GameState } from '../src/types/state';
import { NavContext } from '../src/ui/navigation';

function field(victory = false, tier = 1) {
  const g = createNewCampaign({ seed: 'E-REPORT', destinyId: 'yu' });
  const gen = Object.values(g.generals)[0];
  const city = g.cities.city_inner_1;
  const march = dispatchArmy(g, gen.id, city.id, 'attack', 15);
  expect(march.ok).toBe(true);
  march.data!.edgeTotalDays = 0.1;
  g.clockSpeed = 1;
  for (let i=0; i<3; i++) tickWorldClock(g, 100);
  g.rngState = 3599;
  city.tier = tier;
  const session = g.activeBattles[city.id];
  const enemy = session.units.find(u => u.side === 'defender')!;
  enemy.count = 0;
  enemy.alive = false;
  session.status = victory ? 'attacker_win' : 'defender_win';
  const report = finalizeCompletedBattle(g, city.id)!;
  return { g, report, city, gen };
}

it.each([1,4,8,9])('T%i 首破及击破战报关联入包后确切实例，存读不丢；结算不重发', tier => {
  const { g, report, city } = field(true, tier);
  const first = report.rewards!.firstClearLinks;
  const team = report.rewards!.teams[0];
  expect(first).toBeDefined();
  const ids = [first, team.dropLinks].map(links => Object.values(links!).find(l => l.kind === 'equipment')!.equipId);
  expect(ids.sort()).toEqual(Object.keys(g.equipment).slice(1).sort());
  expect(Object.values(team.dropLinks!).some(l => l.kind === 'gems' && l.gemLevel === Math.ceil(tier / 2))).toBe(true);
  expect(Object.values(team.dropLinks!).some(l => l.kind === 'items' && l.item === 'emery')).toBe(true);
  const loaded = deserializeGameState(serializeGameState(g));
  expect(loaded.reports[0].rewards).toEqual(report.rewards);
  expect(finalizeCompletedBattle(loaded, city.id)).toBeNull();
  expect(loaded.equipment).toEqual(g.equipment);
  expect(loaded.logs.some(l => l.cityId === city.id && l.reportId === report.id)).toBe(true);
});

function render(g: GameState, report?: BattleReportSummary) {
  const initial = useGameStore.getInitialState(), previous = initial.game;
  initial.game = g;
  try {
    return renderToStaticMarkup(createElement(NavContext.Provider, { value: {
      route: report ? { panel: 'report', report } : { panel: 'reports', tab: 'logs' },
      active: true, label() {}, dirty() {}, backLabel: '战报', go() {}, back() {},
    } }, report ? createElement(BattleReportModal, { report, onClose() {} }) : createElement(ReportsAndLogsPanel)));
  } finally { initial.game = previous; }
}

it('首破日志直接保存入包 ID，战报裁剪后不丢失、分解后不猜同名', () => {
  const { g, report } = field(true);
  const equipId = Object.values(report.rewards!.firstClearLinks!).find(l => l.kind === 'equipment')!.equipId;
  const gear = g.equipment[equipId];
  Object.values(g.equipment)[0].name = gear.name;
  g.reports = [];
  const log = render(g);
  expect(log).toContain(`data-equip-id="${equipId}"`);
  expect(log).toContain('战报已归档');
  expect(decomposeEquipment(g, equipId, true).ok).toBe(true);
  expect(render(g)).not.toContain('data-equip-id');
});

it('同名实物、已分解、旧档无关联、战报可再战与占领后改查看，日志只按确切战次', () => {
  const { g, report, city, gen } = field();
  const [same, drop] = Object.values(g.equipment);
  same.name = drop.name;
  const current = render(g, report);
  expect(current).toContain(`data-equip-id="${drop.id}"`);
  expect(current).not.toContain(`data-equip-id="${same.id}"`);
  expect(current).toContain('再战准备');
  expect(current).toContain('自由经验');
  expect(current).toContain(gen.name);
  expect(current).toContain('返回战报');
  expect(render(g).split('九州编年日志')[1]).toContain(`data-report-id="${report.id}"`);
  const legacy = structuredClone(report);
  for (const team of legacy.rewards!.teams) delete team.dropLinks;
  expect(render(g, legacy)).toContain('仅历史记录');
  expect(render(g, legacy)).not.toContain('data-equip-id');
  expect(decomposeEquipment(g, drop.id, true).ok).toBe(true);
  const after = render(g, report);
  expect(after).not.toContain('data-equip-id');
  expect(after).toContain('已分解');
  delete g.generals[gen.id];
  expect(render(g, report)).toContain('已离队');
  g.roads = [];
  expect(render(g, report)).toContain('无相邻己方城');
  city.owner = 'player';
  expect(render(g, report)).not.toContain('再战准备');
  expect(render(g, report)).toContain('查看城池');
});

it('试炼战报仅回配队，不误开普通攻城；首通装备和资格有确切去向', () => {
  const g = createNewCampaign({ seed: 'E-TRIAL' });
  expect(buyMystery(g, g.mysteryShop.offers[0].item, 1).ok).toBe(true);
  const sold = structuredClone(g.mysteryShop);
  const node = g.secretRealms.changban;
  node.unlocked = true;
  g.cities[node.adjacentCityId].owner = 'player';
  const generalId = Object.keys(g.generals)[0];
  for (const win of [false,true]) {
    const session = enterSecretRealm(g, node.id, [{ generalId }]).data!;
    session.status = win ? 'attacker_win' : 'defender_win';
    const report = finalizeCompletedBattle(g, session.cityId)!;
    const html = render(g, report);
    expect(g.mysteryShop).toEqual(sold);
    expect(html).not.toContain('再战准备');
    if (!win) expect(html).toContain('返回试炼配队');
    else {
      expect(html).toContain(`data-equip-id="${Object.keys(g.equipment)[1]}"`);
      expect(html).toContain('查看招募资格');
    }
  }
});
