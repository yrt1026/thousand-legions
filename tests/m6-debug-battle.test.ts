import { expect, test } from 'vitest';
import { defaults } from '../src/m1/rules';
import { staffed } from './m79-fixture';
import { trialFrom } from '../src/m1/debugSchemes';
import { advance, dispatch } from '../src/m1/world';
import { craft, socket } from '../src/m1/forgeActions';
import { equip } from '../src/m1/economy';
import { addGem } from '../src/m1/market';
import { mods } from '../src/m1/gear';

// 定向试调：零轮内分批入场。敌城一队，不依赖开出装备或首破额外件。
function running() {
  // 两次招募后留 30 金打造，确保两将均能带 500 弓兵，首轮各付一次粮。
  const values = { ...defaults(), 'start.gold': 630, 'growth.perLeadership': 11,
    'guard.1.teams.min': 1, 'guard.1.teams.max': 1,
    'guard.scale.low': 0, 'guard.scale.high': 0, 'troop.archer.gridRange': 30,
    'combat.vs.archer.cavalry': 100, 'combat.vs.archer.infantry': 100,
    'guard.1.base': 200, 'guard.1.bravery': 1, 'guard.1.toughness': 1, 'combat.roundDays': 3 };
  const s = staffed('M6-R-reinforce', ['G31', 'G29'], { name: '预置', values });
  const [item] = craft(s, 0, 1);
  addGem(s, 'crit', 2, 1);
  socket(s, item.id, 0, { key: 'crit', level: 2 });
  equip(s, 'G29', item.id);
  dispatch(s, 'A', [{ hero: 'G31', troop: 'archer_1', count: 500 }]);
  expect(s.battles.A).toMatchObject({ round: 0, startedDay: 1 });
  const trial = trialFrom(s, { name: '新参数', values: { ...s.rules, 'forge.gemPoint': 99,
    'troop.archer.grain': 1, 'loot.normal.ticketChance': 100, 'loot.normal.ticketCount': 3, 'xp.shared': 50 } });
  dispatch(trial, 'A', [{ hero: 'G29', troop: 'archer_1', count: 500 }]);
  expect(trial.day).toBe(s.day);
  expect(trial.heroes.G29.status).toBe('battling');
  expect(trial.battles.A.id).toBe(s.battles.A.id);
  return { s, trial, item };
}

test('§24 增援及首队使用原粮耗；本场尚未结算的共享经验和保护券用新值', () => {
  const { s, trial } = running();
  advance(trial, 60);
  const report = trial.reports[0];
  expect(report.result).toBe('win');
  expect(report.lines.map(l => l.grain)).toEqual([150, 150]);
  expect(report.tickets).toBe(3);
  expect(trial.market!.tickets).toBe(3);
  expect(trial.sharedXP).toBe(report.lines.reduce((total, l) => total + l.xp, 0) * 0.5);
  expect(s.reports).toHaveLength(0);
  expect(s.sharedXP).toBe(0);
  expect(s.market!.tickets).toBe(0);
});

test('§24 旧场增援的战斗宝石加成也按开战快照，不取试调后下一场新值', () => {
  const { s, trial, item } = running(), b = trial.battles.A;
  const ally = b.units.find(u => u.generalId === 'G29')!;
  const old = mods([item], 0, s.rules).crit;
  expect(mods([item], 0, trial.rules).crit).toBeGreaterThan(old);
  expect(b.m1!.units[ally.uid].mods.crit).toBe(old);
});
