import { deepStrictEqual } from 'node:assert';
import { afterEach, expect, it, vi } from 'vitest';
import { fightRound } from '../src/m1/combat';
import { Combat } from '../src/m1/combatDamage';
import { ROSTER } from '../src/m1/roster';
import { defaults } from '../src/m1/rules';
import { requestRound, resetRoundWorker } from '../src/m1/roundWorker';
import { createRoundKernel, unpackGuards, type RoundRequest, type RoundReply } from '../src/m1/roundKernel';
import { sample, setup, wallet } from './m4-combat-fixture';

// 只替换传输层；双向结构化克隆，手动送达，内核走实际 fightRound。
class Channel {
  static current: Channel;
  run = createRoundKernel();
  requests: RoundRequest[] = [];
  onmessage?: (event: { data: RoundReply }) => void;
  onerror?: () => void;
  terminate = vi.fn();
  constructor() { Channel.current = this; }
  postMessage(data: RoundRequest, transfer: Transferable[] = []) {
    this.requests.push(structuredClone(data, { transfer }));
  }
  deliver() {
    const data = structuredClone(this.run(structuredClone(this.requests.at(-1)!)));
    this.onmessage?.({ data });
    return data;
  }
}

afterEach(() => {
  resetRoundWorker();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

function fixture() {
  const f = setup(ROSTER.G06, 'cavalry_1', defaults());
  f.u.pos = { col: 2, row: 3 };
  f.enemy.pos = { col: 3, row: 3 };
  f.enemy.stats.bravery = f.enemy.stats.toughness = 0;
  f.enemy.count = f.enemy.stats.capacity = 1200;
  f.b.roundAccumulatorDays = 0.25;
  return f;
}

it('复用镜像同步新增状态、原地嵌套修改、删除标记与清空队列', async () => {
  vi.stubGlobal('Worker', Channel);
  const { b, u } = fixture(), w = wallet();
  const [ref, cash] = structuredClone([b, w] as const);
  const endRound = Combat.prototype.endRound;
  const spy = vi.spyOn(Combat.prototype, 'endRound').mockImplementation(function(this: Combat) {
    endRound.call(this);
    const unit = this.b.units.find(x => x.uid === u.uid)! as typeof u & { action79?: Record<string, number> };
    const state = this.b.m1!;
    if (this.b.round === 1) {
      unit.action79 = { actions: 1, obsolete: 1 };
      state.fires79 = { fixture: {
        sourceUid: unit.uid, name: 'fixture', cell: 4, order: 1,
        sourceAtk: 10, sourceForce: 1, turnsRemaining: 2,
      } };
      state.dotOrder79 = 1;
    } else if (this.b.round === 2) {
      unit.action79!.actions++;
      delete unit.action79!.obsolete;
      state.fires79!.fixture.turnsRemaining--;
      state.fires79!.fixture.cell++;
    } else if (this.b.round === 3) {
      delete unit.action79;
      delete state.fires79;
      delete state.dotOrder79;
    }
  });
  try {
    for (let i = 0; i < 4; i++) {
      const pending = requestRound(b, w);
      expect(!!Channel.current.requests.at(-1)!.battle).toBe(i === 0);
      const reply = Channel.current.deliver();
      expect((await pending)()).toStrictEqual(fightRound(ref, cash));
      deepStrictEqual([b, w], [ref, cash]);
      if (i < 3) expect(reply.units.some(change => 'stats' in change.fields)).toBe(false);
    }
    const unit = b.units.find(x => x.uid === u.uid)! as typeof u & { action79?: Record<string, number> };
    expect(unit.action79).toBeUndefined();
    expect(b.m1!.fires79).toBeUndefined();
    expect(b.m1!.dotOrder79).toBeUndefined();
  } finally {
    spy.mockRestore();
  }
});

it('最后一层盾原地耗尽时同步空数组，复用镜像不残留旧盾', async () => {
  vi.stubGlobal('Worker', Channel);
  const { b, enemy } = fixture(), w = wallet();
  enemy.buffs.push({ id: 'shield', name: '盾', kind: 'buff', turnsRemaining: 3, shieldHp: 1 });
  const [ref, cash] = structuredClone([b, w] as const);
  for (let i = 0; i < 2; i++) {
    const request = requestRound(b, w);
    expect(!!Channel.current.requests.at(-1)!.battle).toBe(i === 0);
    Channel.current.deliver();
    expect((await request)()).toStrictEqual(fightRound(ref, cash));
    expect(ref.units[0].buffs).toStrictEqual([]);
    deepStrictEqual([b, w], [ref, cash]);
  }
});

it('守军首发压缩往返不合并个体，保留异型字段、位置、非整数和大数，实战逐项一致', async () => {
  vi.stubGlobal('Worker', Channel);
  const { b, enemies } = setup(ROSTER.G06, 'cavalry_1', defaults(), [], 12);
  b.units.at(-1)!.pos = { col: 1, row: 1 };
  enemies.forEach((u, i) => {
    u.pos = { col: 2 + i % 4, row: 2 + Math.floor(i / 4) };
    u.stats.bravery = u.baseAtk = i + 0.25;
    u.stats.agility += i;
    u.count += i;
  });
  enemies[2].count = enemies[2].maxCount = enemies[2].stats.baseline = enemies[2].stats.capacity = 2 ** 40 + 1;
  enemies[3].stats.dodgeChancePct = 0.375;
  enemies[4].elite = '必中';
  enemies[5].xpSpentBefore = 7;
  enemies[6].buffs.push({ id: 'x', name: '盾', kind: 'buff', turnsRemaining: 2, shieldHp: 75 });
  enemies[7].tactics = { losses: 4 };
  delete enemies[8].elite;
  enemies[9].lockedTargetUid = 'other';
  enemies[10].stats.flatAtk = -0;
  enemies[11].stats.agility = 1.5;
  enemies[11].uid = '另一支守军';
  enemies[11].generalId = enemies[11].stats.id = '自定义';
  const w = wallet(), [ref, cash] = structuredClone([b, w] as const);
  const promise = requestRound(b, w);
  const request = structuredClone(Channel.current.requests[0]);
  expect(request.battle!.units.length).toBeLessThan(b.units.length - 1);
  expect(request.guards?.data.byteLength).toBeGreaterThan(0);
  expect(request.guards?.names).not.toContain(enemies[2].uid);
  const restored = unpackGuards(request);
  deepStrictEqual(restored, b.units);
  expect(new Set(restored).size).toBe(b.units.length);
  for (const key of ['stats', 'pos', 'buffs'] as const) expect(new Set(restored.map(u => u[key])).size).toBe(b.units.length);
  Channel.current.deliver();
  expect((await promise)()).toStrictEqual(fightRound(ref, cash));
  deepStrictEqual([b, w], [ref, cash]);
});

it('只投递一次战场，逐轮延迟提交到攻克，钱包、成长、当轮事件和单位引用与同步一致', async () => {
  vi.stubGlobal('Worker', Channel);
  const { b, u } = fixture(), w = wallet();
  const [ref, cash] = structuredClone([b, w] as const);
  const line = b.m1!.units[u.uid], stats = u.stats, effects = line.effects;
  const entry = b.events[0];
  while (ref.status === 'ongoing' && ref.round < 20) {
    w.grain = cash.grain += 25;
    const before = structuredClone([b, w]);
    const promise = requestRound(b, w);
    const worker = Channel.current;
    expect(worker.requests).toHaveLength(ref.round + 1);
    expect(!!worker.requests.at(-1)!.battle).toBe(ref.round === 0);
    expect(worker.requests.at(-1)!.battle ?? {}).not.toHaveProperty('replayFrames');
    const response = worker.deliver();
    expect(JSON.stringify(response)).not.toMatch(/"(?:frames|replayFrames)":/);
    const apply = await promise;
    deepStrictEqual([b, w], before);
    if (ref.round > 0) {
      expect(JSON.stringify(response)).not.toContain(entry.message);
      expect(JSON.stringify(response)).not.toContain('combat.roundLimit');
      if (effects.length) expect(JSON.stringify(response)).not.toContain(effects[0]);
    }
    b.roundAccumulatorDays = ref.roundAccumulatorDays = ref.round / 10;
    expect(apply()).toStrictEqual(fightRound(ref, cash));
    deepStrictEqual([b, w], [ref, cash]);
    expect(b.units.at(-1)).toBe(u);
    expect(u.stats).toBe(stats);
    expect(b.m1!.units[u.uid]).toBe(line);
    expect(line.effects).toBe(effects);
    expect(b).not.toHaveProperty('replayFrames');
    expect(b.events.length).toBeGreaterThan(0);
    expect(b.events.every(e => e.round === b.round)).toBe(true);
    expect(b.events).not.toContain(entry);
    expect(b.recentEvents.at(-1)).toBe(b.events.at(-1));
  }
  expect(b.status).toBe('attacker_win');
  expect(b.round).toBeGreaterThan(2);
  expect(line.growthLoss).toBeGreaterThan(0);
});

it('断粮停在同一个队伍，重入不推进，主线程续完本轮后从实况重新建镜像', async () => {
  vi.stubGlobal('Worker', Channel);
  const { b, send } = fixture(), w = wallet(30);
  const second = send(ROSTER.G09, 'infantry_1');
  second.stats.agility = 50;
  second.pos = { col: 3, row: 4 };
  const [ref, cash] = structuredClone([b, w] as const);
  const pending = requestRound(b, w);
  Channel.current.deliver();
  const alert = (await pending)();
  expect(alert).toBe(b.m1!.pending);
  expect(alert?.uid).toBe(second.uid);
  expect(alert).toStrictEqual(fightRound(ref, cash));
  deepStrictEqual([b, w], [ref, cash]);
  resetRoundWorker();
  expect((await requestRound(b, w))()).toBe(alert);
  deepStrictEqual([b, w], [ref, cash]);
  expect(fightRound(b, w, true)).toBe(fightRound(ref, cash, true));
  expect(b.round).toBe(1);
  const next = requestRound(b, w);
  Channel.current.deliver();
  expect((await next)()).toBe(fightRound(ref, cash));
  deepStrictEqual([b, w], [ref, cash]);
  expect(b.starvedCount).toBeGreaterThan(0);
});

it('换镜像不搬运逐轮效果流水，又不会重复写入一次性减粮提示', async () => {
  vi.stubGlobal('Worker', Channel);
  const { b, u } = fixture(), w = wallet(), line = b.m1!.units[u.uid];
  line.mods.grain = 20;
  fightRound(b, w);
  const [ref, cash] = structuredClone([b, w] as const);
  expect(line.effects.some(s => s.startsWith('第1轮'))).toBe(true);
  const pending = requestRound(b, w);
  const posted = Channel.current.requests[0];
  expect(posted.battle!.m1!.units[u.uid].effects.some(s => s.startsWith('第1轮'))).toBe(false);
  Channel.current.deliver();
  (await pending)();
  fightRound(ref, cash);
  deepStrictEqual([b, w], [ref, cash]);
});

it('旧战中途接管保持锁定的截粮与轮限，同 ID 同轮的另一个战场不能沿用缓存', async () => {
  vi.stubGlobal('Worker', Channel);
  // 用旧战基础参数开场，不混入新版成长标记或现役 G06 的连击技能。
  const hero = sample('seize', { grain: 3 }, 'G06');
  const { b, u, enemy } = setup(hero, 'cavalry_1', {
    [`skill.${hero.skill.id}.grain`]: 5, 'combat.roundLimit': 3,
  });
  u.pos = { col: 2, row: 3 };
  enemy.pos = { col: 3, row: 3 };
  enemy.stats.bravery = enemy.stats.toughness = 0;
  enemy.count = enemy.stats.capacity = 1200;
  const w = wallet(), initialGrain = w.grain;
  let kills = 0;
  function checkRound(field: typeof b, round: number) {
    expect(field.round).toBe(round);
    expect(field.events.every(e => e.round === round)).toBe(true);
    const attacks = field.events.filter(e => e.actorUid === u.uid && e.action === 'attack' && !e.derived);
    expect(attacks).toHaveLength(1);
    const hit = attacks[0];
    expect(hit.killed).toBeGreaterThan(0);
    expect(hit.seized).toBe(hit.killed! * 5);
    kills += hit.killed!;
    const line = field.m1!.units[u.uid];
    expect(line).toMatchObject({directKills: kills, seized: kills * 5});
    expect(w.grain).toBe(initialGrain - line.grain + kills * 5);
  }
  fightRound(b, w);
  checkRound(b, 1);
  const [ref, cash] = structuredClone([b, w] as const);
  let target = b;
  for (const round of [2, 3]) {
    expect(target.status).toBe('ongoing');
    const pending = requestRound(target, w);
    const posted = Channel.current.requests.at(-1)!;
    expect(posted.battle?.events).toHaveLength(0);
    expect(posted.battle).not.toHaveProperty('replayFrames');
    expect(posted.battle!.units[0].count).toBe(target.units[0].count);
    Channel.current.deliver();
    expect((await pending)()).toStrictEqual(fightRound(ref, cash));
    deepStrictEqual([target, w], [ref, cash]);
    checkRound(target, round);
    if (ref.round === 2) {
      target = structuredClone(b);
      target.units[0].count = ref.units[0].count += 100;
    }
  }
  expect(target.m1!.timeout).toBe(true);
});

it('无 m3Rules 的旧战仍按同步引擎截断事件，不回传旧历史', async () => {
  const worker = vi.fn();
  vi.stubGlobal('Worker', worker);
  const { b, u } = fixture(), w = wallet();
  delete b.m3Rules;
  delete u.stats.m4Hero;
  b.round = 79;
  b.events = Array.from({ length: 800 }, (_, i) => ({ ...b.events[0], round: 1, message: `旧记录${i}` }));
  b.recentEvents = b.events.slice(-120);
  const [ref, cash] = structuredClone([b, w] as const);
  for (let i = 0; i < 2; i++) {
    const pending = requestRound(b, w);
    expect(worker).not.toHaveBeenCalled();
    expect((await pending)()).toBe(fightRound(ref, cash));
    deepStrictEqual([b, w], [ref, cash]);
  }
});

it('reset 释放在途任务，迟到消息、待提交闭包和丢弃的前一轮不可修改新局或推进镜像', async () => {
  vi.stubGlobal('Worker', Channel);
  const { b } = fixture(), w = wallet();
  const [ref, cash] = structuredClone([b, w] as const);
  const flight = requestRound(b, w), old = Channel.current;
  resetRoundWorker();
  expect(old.terminate).toHaveBeenCalledOnce();
  const stale = await flight;
  const next = requestRound(b, w);
  old.deliver();
  stale();
  Channel.current.deliver();
  const discarded = await next;
  const retry = requestRound(b, w);
  discarded();
  Channel.current.deliver();
  deepStrictEqual([b, w], [ref, cash]);
  const apply = await retry;
  apply(); apply(); fightRound(ref, cash);
  deepStrictEqual([b, w], [ref, cash]);
  const late = requestRound(b, w);
  Channel.current.deliver();
  const done = await late;
  resetRoundWorker();
  done();
  deepStrictEqual([b, w], [ref, cash]);
}, 1500);

it.each(['unavailable', 'post', 'error', 'timeout'])('%s 时回退也只在确认时执行一次', async mode => {
  vi.useFakeTimers();
  vi.stubGlobal('Worker', mode === 'unavailable' ? undefined : mode === 'post' ? class extends Channel {
    postMessage() { throw new Error('无法发送'); }
  } : Channel);
  const { b } = fixture(), w = wallet();
  const [ref, cash] = structuredClone([b, w] as const);
  const promise = requestRound(b, w);
  if (mode === 'error') Channel.current.onerror!();
  if (mode === 'timeout') vi.runAllTimers();
  const apply = await promise;
  if (mode !== 'unavailable') expect(Channel.current.terminate).toHaveBeenCalledOnce();
  deepStrictEqual([b, w], [ref, cash]);
  expect(apply()).toStrictEqual(fightRound(ref, cash));
  apply();
  deepStrictEqual([b, w], [ref, cash]);
}, 1500);
