import { expect, test } from 'vitest';
import { hire } from './m79-fixture';
import { defaults } from '../src/m1/rules';
import { beginCampaign, beginTrial, decode, encode, readSave, writeSave } from '../src/m1/saves';
import { trialFrom } from '../src/m1/debugSchemes';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { Reports } from '../src/m1/panelsReports';
import type { PanelProps } from '../src/m1/panelsShared';
import { liveModel } from '../src/m1/m2Field';
import { advance, dispatch, finish, roundDays, startCampaign } from '../src/m1/world';
import type { Campaign } from '../src/m1/types';

function fixture(teams: number) {
  const values = { ...defaults(), 'guard.1.teams.min': teams, 'guard.1.teams.max': teams,
    'combat.roundLimit': 8, 'guard.1.elite': 0, 'combat.attacker.dodge': 100, 'combat.defender.dodge': 100 };
  return startCampaign('审阅', { name: '审阅', values });
}
function attack(s: Campaign) {
  if (!s.hired.length) hire(s, 'G29');
  dispatch(s, 'A', [{ hero: 'G29', troop: 'infantry_1', count: 10 }]);
  expect(s.battles.A).toMatchObject({ round: 0, startedDay: s.day });
  advance(s, roundDays(s.rules));
}

test('首轮各队位置、临时状态与属性独立，观战不生成历史帧', () => {
  const s = fixture(8);
  attack(s);
  const b = decode(encode(s)).battles.A;
  expect(b).toEqual(s.battles.A);
  const model = liveModel(b,undefined,1);
  expect(model.units.map(u => u.uid)).toEqual(b.units.map(u => u.uid));
  expect(b).not.toHaveProperty('replayFrames');
  for (const field of ['pos','stats','buffs'] as const) {
    expect(new Set(b.units.map(u => u[field])).size).toBe(b.units.length);
  }
  const broken = JSON.parse(encode(s));
  const field = broken.payload.battles.A;
  field.liveStart[0].index = field.units.length;
  expect(() => decode(JSON.stringify(broken))).toThrow(/轮初队伍/);
});

test('超时战报与城池末轮快照无损往返，不落盘逐轮帧或行动历史', () => {
  const s = fixture(8);
  attack(s);
  const b = s.battles.A;
  advance(s, 7 * roundDays(s.rules));
  expect(s.battles.A).toBeUndefined();
  expect(s.reports[0]).toMatchObject({result:'timeout',rounds:8});
  expect(s.reports[0].summary.unitStats).toHaveLength(b.units.length);
  expect(s.reports[0].summary).not.toHaveProperty('replay');
  const snapshot = s.cities.A.lastBattleSnapshot!;
  expect(snapshot.totalRounds).toBe(8);
  expect(snapshot.survivingDefenders).toHaveLength(8);
  const original = JSON.stringify(s);
  const reportSave = encode(s);
  expect(reportSave).not.toMatch(/"(?:replay|replayFrames|frames|events|recentEvents)":/);
  expect(JSON.stringify(s)).toBe(original);
  expect(JSON.stringify(decode(reportSave))).toBe(original);
  expect(encode(decode(reportSave))).toBe(reportSave);
});

test('当前档、续调与终局备份保留战报，排队写入不跟随下一场出征', async () => {
  const s = await beginCampaign(fixture(4));
  attack(s);
  advance(s,7 * roundDays(s.rules));
  const firstReport = structuredClone(s.reports[0]);
  const pending = writeSave(0,s);
  attack(s);
  await pending;
  const first = (await readSave(0,true))!;
  expect(first.battles).toEqual({});
  expect(first.reports).toEqual([firstReport]);
  advance(s,7 * roundDays(s.rules));
  expect(s.reports).toHaveLength(2);
  await writeSave(0,s);
  const draft = trialFrom(s,{name:'复攻',values:s.rules});
  const next = await beginTrial(draft,s);
  expect(JSON.stringify(next.reports)).toBe(JSON.stringify(s.reports));
  finish(next);
  await writeSave(0,next);
  expect(next.reports[0].summary).not.toHaveProperty('replay');
  const manual = decode(encode(next));
  expect(encode(manual)).toBe(encode(next));
  await expect(writeSave(1,next)).rejects.toThrow();
  await writeSave(0,manual);
  expect(encode((await readSave(0,true))!)).toBe(encode(next));
  manual.reports[0].summary.title += '篡改';
  await expect(writeSave(0,manual)).rejects.toThrow(/结局/);
});

test('实战只展示当轮移动与攻击，断粮停在待行动队伍且不重复展示入场', () => {
  const s = fixture(8);
  attack(s);
  const b = s.battles.A;
  const first = liveModel(b,undefined,1);
  const move = first.events.find(e => e.action === 'move')!;
  expect(move.path?.length).toBeGreaterThan(1);
  expect(move.path?.at(-1)).toEqual(move.to);
  advance(s,4 * roundDays(s.rules));
  const now = liveModel(b,undefined,1);
  expect(now.events.some(e => e.action === 'attack')).toBe(true);
  expect(now.events.every(e => e.round === b.round)).toBe(true);
  expect(now.events).not.toContain(move);
  expect(now.events.at(-1)).toBe(b.recentEvents.at(-1));
  s.wallet.grain = 0;
  advance(s,roundDays(s.rules));
  expect(s.alert).not.toBeNull();
  const paused = liveModel(b,undefined,0);
  expect(paused.pending).toBe(s.alert!.uid);
  expect(paused.events).toEqual(b.events.filter(e => e.round === b.round));
  expect(b).not.toHaveProperty('replayFrames');
  const serialized = encode(s);
  expect(decode(serialized).battles.A).toEqual(b);
  const broken = JSON.parse(serialized);
  broken.payload.battles.A.replayFrames = [];
  expect(() => decode(JSON.stringify(broken))).toThrow(/战场版本/);
  delete broken.payload.battles.A.replayFrames;
  broken.payload.battles.A.events[0] = Number.MAX_SAFE_INTEGER;
  expect(() => decode(JSON.stringify(broken))).toThrow(/战场行动/);
});

test('同城复攻逐份重读战报，保留明细和收支，不提供回放，拒绝损坏的汇总与越界快照', () => {
  const s = fixture(4);
  for (let i = 0; i < 3; ++i) { attack(s); advance(s,7 * roundDays(s.rules)); }
  const json = encode(s);
  const restored = decode(json);
  expect(restored.reports).toHaveLength(3);
  for (const [i,report] of restored.reports.entries()) {
    expect(report.result).toBe('timeout');
    expect(report).toEqual(s.reports[i]);
    expect(report.summary).not.toHaveProperty('replay');
    const html = renderToStaticMarkup(createElement(Reports,{s:restored,target:report.id} as PanelProps));
    expect(html).toContain(`data-report="${report.id}"`);
    expect(html).toContain('超时撤退');
    expect(html).toContain('颜良');
    expect(html).toContain('战斗收支');
    expect(html).not.toMatch(/回放|data-replay|<canvas/);
  }
  const broken = JSON.parse(json);
  broken.payload.reports[1].summary.replay = {frames:[]};
  expect(() => decode(JSON.stringify(broken))).toThrow(/战报/);
  delete broken.payload.reports[1].summary.replay;
  broken.payload.reports[1].summary.rounds++;
  expect(() => decode(JSON.stringify(broken))).toThrow(/战报/);
  broken.payload.reports[1].summary.rounds--;
  const snap = broken.payload.cities.A.lastBattleSnapshot;
  snap.survivingDefenders[0].pos.col = snap.cols;
  expect(() => decode(JSON.stringify(broken))).toThrow(/快照/);
});

test('实时兵牌按各队状态区分断粮和眩晕，不沿用前次观战读数', () => {
  const s = fixture(4);
  attack(s);
  const b = s.battles.A, u = b.units[0];
  const inspect = () => liveModel(b,u.uid,0).units.find(unit => unit.uid === u.uid)!;
  u.starved = true;
  const before = inspect();
  u.starved = false;
  u.buffs.push({id:'stun',name:'眩晕',kind:'debuff',stunned:true,turnsRemaining:1});
  expect(inspect()).toMatchObject({starved:false,stunned:true});
  expect(before).toMatchObject({starved:true,stunned:false});
});
