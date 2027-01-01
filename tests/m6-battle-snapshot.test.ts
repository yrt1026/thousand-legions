import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, test } from 'vitest';
import { Dispatch, draftIssue, editDraft, initialDraft, selectAll } from '../src/m1/App';
import { Battle } from '../src/m1/panelsBattle';
import type { PanelProps } from '../src/m1/panelsShared';
import { eliteInfo } from '../src/m1/battleView';
import { trialFrom } from '../src/m1/debugSchemes';
import { cap, equip, finalFive } from '../src/m1/economy';
import { craft, socket } from '../src/m1/forgeActions';
import { addGem } from '../src/m1/market';
import { staffed } from './m79-fixture';
import { defaults } from '../src/m1/rules';
import { decode, encode } from '../src/m1/saves';
import { advance, dispatch, retreat } from '../src/m1/world';

function campaign(extra = {}) {
  const values = { ...defaults(), 'guard.1.teams.min': 1, 'guard.1.teams.max': 1,
    'guard.1.base': 200, 'guard.1.bravery': 1, 'guard.1.toughness': 1, 'combat.roundDays': 3, ...extra };
  return staffed('M6-R-reinforce', ['G31', 'G29'], { name: '预置', values });
}
const first = { hero: 'G31', troop: 'archer_1', count: 500 } as const;
const ally = { ...first, hero: 'G29' };

function reinforce() {
  // 颜良裸统帅固定为 38（285 × 2/15），仅宝石改变统帅；旧场触及 500 保底，新场越过保底。
  const s = campaign({ 'growth.base': 285, 'gear.leadershipPct.weight': 0 });
  s.wallet.gold = s.rules['forge.price.0'] * s.rules['forge.target'];
  const [item] = craft(s, 0, 1, 'weapon');
  addGem(s, 'leadership', 1, 1);
  socket(s, item.id, 0, { key: 'leadership', level: 1 });
  equip(s, 'G29', item.id);
  dispatch(s, 'A', [first]);
  expect(s.battles.A).toMatchObject({ round: 0, startedDay: 1 });
  expect(s.battles.A.m3Rules!['forge.gemFlat']).toBe(3);
  const trial = trialFrom(s, { name: '增援', values: { ...s.rules, 'forge.gemFlat': 1000 } });
  expect(cap(s.heroes.G29, s)).toBe(500);
  expect(cap(trial.heroes.G29, trial)).toBe(10430);
  return { s, trial };
}

test('§15/24 旧场增援按原统帅宝石拒绝超编，确认上限与入场五维一致；下一场使用新值', () => {
  const { s, trial } = reinforce();
  const over = { ...ally, count: 501 };
  expect(() => dispatch(trial, 'A', [over])).toThrow('带兵数须为 1 至 500');
  dispatch(trial, 'A', [ally]);
  expect(trial.day).toBe(s.day);
  expect(trial.heroes.G29.status).toBe('battling');
  expect(trial.battles.A.id).toBe(s.battles.A.id);
  expect(trial.battles.A.units.find(u => u.generalId === 'G29')!.stats).toMatchObject({
    ...finalFive(s, s.heroes.G29), capacity: 500,
  });
  retreat(trial, 'A');
  dispatch(trial, 'A', [over]);
  expect(trial.battles.A.id).not.toBe(s.battles.A.id);
  expect(trial.battles.A.units.find(u => u.generalId === 'G29')!.stats).toMatchObject({
    ...finalFive(trial, trial.heroes.G29), capacity: 10430,
  });
});

test('§24 增援面板默认值、满编上限、全选和手动校验都使用目标战场参数', () => {
  const { trial } = reinforce();
  const html = renderToStaticMarkup(createElement(Dispatch, { s: trial, target: 'A' }));
  const input = html.match(/<input [^>]*data-testid="count-G29"[^>]*>/)?.[0];
  expect(input).toContain('max="500"');
  expect(input).toContain('value="500"');
  const all = selectAll(trial, 'A', initialDraft(trial, 'A'));
  expect(all.orders.G29.count).toBe(500);
  expect(draftIssue(trial, 'A', editDraft(all, 'G29', { count: 501 }))).toContain('带兵数须为 1 至 500');
});

test('§15/26 增援确认即锁定旧场五维和 C，撤退后同日重派才改用新场快照', () => {
  const { trial, s } = reinforce();
  dispatch(trial, 'A', [ally]);
  const old = trial.battles.A.units.find(u => u.generalId === 'G29')!.stats;
  retreat(trial, 'A');
  expect(trial.reports[0].lines.map(l => l.hero)).toEqual(['G31', 'G29']);
  expect(trial.heroes.G29).toMatchObject({ status: 'idle', currentCityId: 'home' });
  dispatch(trial, 'A', [ally]);
  expect(trial.day).toBe(s.day);
  const stats = trial.battles.A.units.find(u => u.generalId === 'G29')!.stats;
  expect(stats.leadership).toBe(finalFive(trial, trial.heroes.G29).leadership);
  expect(stats.capacity).toBe(10430);
  expect(old.leadership).toBe(finalFive(s, s.heroes.G29).leadership);
  expect(old.capacity).toBe(500);
});

test.each(['战后', '战中'])('§23/24 %s试调反击率并存读，实况和战报保留开战时的精英能力', when => {
  const s = campaign({ 'guard.1.base': 2000, 'guard.1.elite': 100, 'guard.eliteMult': 3,
    'guard.skill.必中': 0, 'guard.skill.破防': 0, 'guard.skill.铁壁': 0, 'combat.eliteCounter': 100 });
  dispatch(s, 'A', [first]);
  expect(s.battles.A.round).toBe(0);
  const change = { name: '关闭反击', values: { ...s.rules, 'combat.eliteCounter': 0 } };
  const fighting = when === '战中' ? trialFrom(s, change) : s;
  const battle = fighting.battles.A;
  const elite = battle.units.find(u => u.elite === '反击')!;
  fighting.view = {mode:'auto',ids:[],scene:battle.id,selected:elite.uid};
  const html = renderToStaticMarkup(createElement(Battle,{s:fighting,target:'A',rate:0} as PanelProps));
  let counter = false;
  for (let i=0; i<100 && fighting.battles.A; i++) {
    advance(fighting,battle.m3Rules!['combat.roundDays']);
    counter ||= battle.events.some(e => e.actorUid === elite.uid && e.action === 'counter');
  }
  expect(fighting.reports).toHaveLength(1);
  const trial = decode(encode(when === '战后' ? trialFrom(fighting, change) : fighting));
  expect(trial.rules['combat.eliteCounter']).toBe(0);
  const report = trial.reports[0];
  expect(report.summary).not.toHaveProperty('replay');
  expect(report.summary.unitStats.some(u => u.uid === elite.uid)).toBe(true);
  expect(counter).toBe(true);
  expect(html).toContain(eliteInfo('反击',report.eliteRules));
  expect(html.match(/精英·反击｜[^<]+/)?.[0]).toContain('兵攻防 ×3；受到直接攻击时有 100% 概率反击');
  expect(report.eliteRules).toEqual({ 'guard.eliteMult': 3, 'guard.ironMult': 3, 'combat.eliteCounter': 100 });
});
