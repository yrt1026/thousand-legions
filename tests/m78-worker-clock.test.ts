import { expect, it, vi } from 'vitest';
import { fightRound } from '../src/m1/combat';
import { checkDefeat, exchange } from '../src/m1/economy';
import { submitEnhance, submitMerge } from '../src/m1/Forge';
import { autoMerge } from '../src/m1/forgeGems';
import { hire } from './m79-fixture';
import { defaults } from '../src/m1/rules';
import { restoreSnapshot } from '../src/m1/saveProtocol';
import { applySaveResult, beginCampaign, encode, readSave, writeSnapshot } from '../src/m1/saves';
import type { Campaign } from '../src/m1/types';
import { createShell, pendingActionSave } from '../src/m1/useCampaign';
import { advance, continueSupply, createCampaign, dispatch, nextCycle, retreat, roundDays, startCampaign } from '../src/m1/world';

const make = () => createCampaign('时钟', 'G02', 'G06');
const enter = (s: Campaign, city = 'A', hero = 'G02') => dispatch(s, city, [{hero, troop:'cavalry_1', count:100}]);

// 仅手动控制消息到达时机；战斗、成长、断粮、结算仍使用真实引擎。
async function delayed(s: Campaign, prepare?: (d:Campaign)=>void, step = advance) {
  const pending: {deliver: () => void; reject: () => void}[] = [];
  const applied = vi.fn();
  const requestRound = vi.fn((b: Campaign['battles'][string], w: Campaign['wallet']) => {
    const field = structuredClone(b), wallet = {...w};
    const alert = fightRound(field, wallet);
    return new Promise<() => typeof alert>((resolve, reject) => {
      pending.push({reject, deliver:() => resolve(() => {
        applied(b.cityId, field.round);
        Object.assign(b, field, {roundAccumulatorDays:b.roundAccumulatorDays});
        Object.assign(w, wallet);
        return alert;
      })});
    });
  });
  const resetRoundWorker = vi.fn();
  const saves: Campaign[] = [];
  const save = async (d:Campaign) => { saves.push(structuredClone(d)); };
  const progress = vi.fn(step);
  const {getState} = createShell({advance:progress, check:checkDefeat, save, background:{requestRound,resetRoundWorker}});
  await getState().transition(() => s);
  if (prepare) expect(getState().run(prepare)).toBe(true);
  getState().speed(8);
  saves.length = 0;
  resetRoundWorker.mockClear();
  return {getState, ...getState(), pending, applied, requestRound, resetRoundWorker, saves, progress};
}

it('纯休整、暂停、开面板与关战报复用地图版本和存档历史；战中不写档', async () => {
  const save = vi.fn(async (_s: Campaign, _idle?: boolean) => {});
  const {getState} = createShell({advance, check:checkDefeat, save});
  const {transition, run, speed, tick, cycle, open, close} = getState();
  expect(getState().worldRevision).toBe(0);
  const s = make();
  Object.assign(s.heroes.G02, {status:'injured', injuryDaysRemaining:3});
  await transition(() => s);
  speed(8); tick(4);
  expect(getState().worldRevision).toBe(1);
  expect(getState().s?.heroes.G02.status).toBe('idle');
  expect(save).toHaveBeenCalledOnce();
  speed(0);
  expect(save.mock.calls.at(-1)).toEqual([expect.objectContaining({day:5}), true]);
  speed(8); open('reports'); close();
  expect(save.mock.calls.map(([,idle]) => idle)).toEqual([undefined,true,true]);
  expect(getState().worldRevision).toBe(1);
  save.mockClear();
  expect(run(d => exchange(d,'troops','grain',1))).toBe(true);
  expect(save.mock.calls).toEqual([[expect.objectContaining({exchanges:[{gold:0,troops:-1,grain:10}]})]]);
  save.mockClear();
  run(d => { d.day = 9.99; enter(d); });
  expect(getState().worldRevision).toBe(3);
  speed(8); tick(.05);
  expect(getState().worldRevision).toBe(4);
  expect(getState().s?.day).toBe(10.04);
  expect(save).not.toHaveBeenCalled();
  speed(0); close(); speed(8); open('reports'); close();
  expect(save).not.toHaveBeenCalled();
  run(d => { retreat(d,'A'); d.cities.LY.firstCleared = d.cyclePending = true; });
  expect(cycle(nextCycle)).toBe(true);
  expect(getState().worldRevision).toBe(6);
  await transition(() => null);
  expect(getState().worldRevision).toBe(7);
  expect(save.mock.calls.every(args => args.length === 1)).toBe(true);
});

it('8× 休整十日照常归队，纯时钟按现实十五秒保底，改速不重计、指令保存后重计', async () => {
  const s = make();
  Object.assign(s.heroes.G02, {status:'injured', injuryDaysRemaining:10});
  const now = vi.spyOn(performance,'now').mockReturnValue(20000);
  try {
    const game = await delayed(s);
    for (let i = 1; i <= 100; i++) {
      now.mockReturnValue(20000 + i * 37.5);
      game.tick(.1);
    }
    expect(game.getState().s).toMatchObject({day:11, heroes:{G02:{status:'idle', injuryDaysRemaining:0}}});
    game.speed(1);
    now.mockReturnValue(34999); game.tick(.05);
    expect(game.saves).toEqual([]);
    now.mockReturnValue(35000); game.tick(.05);
    expect(game.saves.map(d => d.day)).toEqual([11.1]);
    now.mockReturnValue(49000); game.tick(.05);
    game.run(d => exchange(d,'troops','grain',1));
    now.mockReturnValue(63999); game.tick(.05);
    expect(game.saves.map(d => d.day)).toEqual([11.1,11.15]);
    now.mockReturnValue(64000); game.tick(.05);
    await Promise.resolve();
    game.speed(0);
    expect(game.saves.map(d => d.day)).toEqual([11.1,11.15,11.25]);
    now.mockReturnValue(90000); game.speed(8); game.tick(.05);
    expect(game.saves).toHaveLength(3);
    game.speed(0);
    expect(game.saves.at(-1)?.day).toBe(11.3);
  } finally { now.mockRestore(); }
});

it('暂停复用同刻在途检查点，失败只补写当前局，切局不继承旧计时或迟到的失败', async () => {
  const save = vi.fn(async (_s:Campaign, _idle?:boolean) => {});
  const {getState} = createShell({advance,check:checkDefeat,save});
  const {transition,speed,tick} = getState();
  const now = vi.spyOn(performance,'now').mockReturnValue(0);
  try {
    await transition(make,'registered');
    speed(8);
    save.mockRejectedValueOnce(Error('写盘失败'));
    now.mockReturnValue(15000); tick(.1); speed(0);
    expect(save).toHaveBeenCalledOnce();
    await Promise.resolve();
    expect(save).toHaveBeenCalledTimes(2);
    expect(save.mock.calls[1]).toEqual([getState().s,true]);
    let fail!: () => void;
    save.mockImplementationOnce(() => new Promise<void>((_,reject) => { fail = reject; }));
    speed(8); now.mockReturnValue(30000); tick(.1); speed(0);
    expect(save).toHaveBeenCalledTimes(3);
    now.mockReturnValue(44000); await transition(make,'registered');
    fail(); await Promise.resolve();
    expect(getState().notice).toBe('');
    speed(8); now.mockReturnValue(45000); tick(.2);
    expect(save).toHaveBeenCalledTimes(3);
    await transition(() => null);
    expect(save).toHaveBeenCalledTimes(4);
    expect(save.mock.calls[3]).toEqual([expect.objectContaining({day:1.2})]);
  } finally { now.mockRestore(); }
});

it('自动锻造逐笔判负、刷新、验档回读，仅复用地图路网及独立的掉落战报', async () => {
  vi.stubGlobal('indexedDB', undefined);
  vi.stubGlobal('localStorage', undefined);
  try {
    const values = {...defaults(), 'loot.normal.gearChance':100, 'loot.elite.gearChance':100};
    const s = await beginCampaign(startCampaign('掉落', {name:'掉落',values}));
    hire(s,'G31');
    enter(s,'A','G31');
    const enemy = s.battles.A.units.find(u => u.side === 'defender')!;
    enemy.count = 0; enemy.alive = false;
    retreat(s,'A');
    const drop = s.reports[0].drops[0];
    expect(drop).toBeDefined();
    expect(s.gear.find(g => g.id === drop.id)).not.toBe(drop);
    const history = structuredClone({cities:s.cities, roads:s.roads, reports:s.reports});
    const check = vi.fn(checkDefeat);
    const save = vi.fn(async (d:Campaign, idle?:boolean) => {
      const copy = structuredClone(idle ? {...d,cities:undefined,roads:undefined,reports:undefined} : d);
      applySaveResult(d, await writeSnapshot(restoreSnapshot(copy, history)));
    });
    const {getState} = createShell({advance,check,save});
    const {run,transition} = getState();
    await transition(()=>s);
    expect(getState().notice).toBe('');
    async function verify(revision:number, idle = true) {
      const current = getState().s!;
      await pendingActionSave(current);
      expect(getState().notice).toBe('');
      expect(getState().worldRevision).toBe(revision);
      expect(check).toHaveBeenCalledTimes(revision-1);
      expect(save).toHaveBeenCalledTimes(revision);
      expect(save.mock.calls.at(-1)?.slice(1)).toEqual(idle ? [true] : []);
      expect({cities:current.cities, roads:current.roads, reports:current.reports}).toEqual(history);
      expect(encode((await readSave(0,true))!)).toBe(encode(current));
    }
    submitMerge(run,autoMerge(s,'hit',6,2,1));
    await verify(2);
    expect(submitEnhance(run,drop.id,false,s.wallet.gold,true)?.success).toBe(true);
    expect(s.gear.find(g => g.id === drop.id)!.h).toBeGreaterThan(drop.h ?? 0);
    await verify(3);
    expect(submitEnhance(run,drop.id,false,s.wallet.gold,false)).toBeDefined();
    await verify(4,false);
    expect(submitEnhance(run,drop.id,false,0,true)).toBeUndefined();
    expect(save).toHaveBeenCalledTimes(4);
    expect(getState().notice).toContain('剩余预算不足');
  } finally { vi.unstubAllGlobals(); }
});

it('只在到期点单飞，等待时战局不变；按原 tick 发布，战中跨五日不写档', async () => {
  const s = make();
  s.day = 4.7;
  const game = await delayed(s,enter);
  game.tick(.2);
  expect(game.requestRound).not.toHaveBeenCalled();
  const before = structuredClone(game.getState().s!);
  const expected = structuredClone(before);
  for (const days of [.05, .05, .1, .1]) {
    game.tick(days);
    advance(expected, days);
  }
  expect(game.requestRound).toHaveBeenCalledOnce();
  expect(game.getState().s).toEqual(before);
  expect(game.saves).toEqual([]);
  game.pending.shift()!.deliver();
  await vi.waitFor(() => expect(game.requestRound).toHaveBeenCalledTimes(2));
  expect(game.getState().s?.battles.A.round).toBe(1);
  expect(game.saves).toEqual([]);
  game.pending.shift()!.deliver();
  await vi.waitFor(() => expect(game.applied).toHaveBeenCalledTimes(2));
  expect(game.progress.mock.calls.map(([,days]) => days)).toEqual([.2,.05,.05,.1,.1]);
  expect(game.getState().s).toEqual(expected);
  expect(game.resetRoundWorker).not.toHaveBeenCalled();
});

it('暂停后立即恢复、改速、退场和指令作废在途批次；战中禁止切局，旧回包不干扰新请求', async () => {
  const s = make();
  const game = await delayed(s,enter);
  const dt = roundDays(s.rules);
  for (const interrupt of [
    () => { game.speed(0); game.speed(8); },
    () => game.speed(4),
    () => game.close(),
    () => { game.open('menu'); game.close(); game.speed(8); },
    () => game.run(d => { d.wallet.grain++; }),
  ]) {
    game.resetRoundWorker.mockClear();
    game.tick(dt); game.tick(dt);
    await interrupt();
    expect(game.resetRoundWorker).toHaveBeenCalled();
  }
  const before = structuredClone(game.getState().s);
  const saved = game.saves.length;
  game.tick(dt);
  const load = vi.fn(make);
  await game.transition(load);
  expect(load).not.toHaveBeenCalled();
  const active = game.pending.pop()!;
  game.resetRoundWorker.mockClear();
  for (const stale of game.pending) stale.deliver();
  await Promise.resolve();
  expect(game.getState().s).toEqual(before);
  expect(game.applied).not.toHaveBeenCalled();
  expect(game.resetRoundWorker).not.toHaveBeenCalled();
  expect(game.saves).toHaveLength(saved);
  active.deliver();
  await vi.waitFor(() => expect(game.applied).toHaveBeenCalledOnce());
  expect(game.progress).toHaveBeenCalledOnce();
});

it('隐藏不追赶；按真实延迟反压，同刻回调和已入队的原始步长不因慢回包或失败被截断', async () => {
  const s = make();
  const game = await delayed(s,enter);
  game.tick(.25);
  try {
    vi.stubGlobal('document', {hidden:true});
    game.tick(.25);
    expect(game.resetRoundWorker).toHaveBeenCalled();
    game.pending.shift()!.deliver();
    await Promise.resolve();
    game.tick(.25);
    expect(game.applied).not.toHaveBeenCalled();
    expect(game.pending).toHaveLength(0);
    vi.stubGlobal('document', {hidden:false});
    game.tick(.25);
    vi.stubGlobal('document', {hidden:true});
    game.pending.shift()!.deliver();
    await Promise.resolve();
    expect(game.applied).not.toHaveBeenCalled();
  } finally { vi.unstubAllGlobals(); }
  game.resetRoundWorker.mockClear();
  const now = vi.spyOn(performance,'now').mockReturnValue(0);
  const burst = Array(100).fill(.001);
  try {
    game.tick(.25);
    burst.forEach(game.tick);
    now.mockReturnValue(99); game.tick(.02);
    now.mockReturnValue(101); game.tick(.04);
    now.mockReturnValue(5000); game.tick(.05);
    game.pending.shift()!.reject();
    await Promise.resolve();
    expect(game.resetRoundWorker).toHaveBeenCalled();
    game.tick(.01);
    expect(game.progress.mock.calls.map(([,days]) => days)).toEqual([.25,...burst,.02,.01]);
  } finally { now.mockRestore(); }
  expect(game.getState().s!.battles.A.round).toBe(1);
  expect(game.pending).toHaveLength(0);
});

it('跨日交错多城、多轮和同刻按城序串行；最后一轮返回前不发布局部结果', async () => {
  const s = make();
  s.day = 1.95;
  s.rules['guard.1.base'] = 1000;
  s.rules['combat.roundDays'] = .1;
  const game = await delayed(s,d => {
    enter(d, 'B', 'G06');
    d.rules['combat.roundDays'] = .2;
    enter(d);
  });
  const before = structuredClone(game.getState().s!);
  const expected = structuredClone(before);
  advance(expected, .3);
  game.tick(.3);
  for (const city of ['B','A','B','B']) {
    await vi.waitFor(() => expect(game.pending).toHaveLength(1));
    expect(game.requestRound.mock.calls.at(-1)?.[0].cityId).toBe(city);
    expect(game.getState().s).toEqual(before);
    game.pending.shift()!.deliver();
  }
  await vi.waitFor(() => expect(game.progress).toHaveBeenCalledOnce());
  expect(game.getState().s).toEqual(expected);
  expect(game.resetRoundWorker).not.toHaveBeenCalled();
});

it.each([false,true])('断粮或同刻结算清空镜像和积压，保留战报、余额和断点，关战报才保存（断粮=%s）', async hungry => {
  const s = make();
  s.rules['guard.1.base'] = 1000;
  s.rules['combat.roundLimit'] = 1;
  const game = await delayed(s,d => {
    enter(d, 'B', 'G06');
    enter(d);
    if (hungry) d.wallet.grain = 0;
  });
  const expected = structuredClone(game.getState().s!);
  expect(expected).toMatchObject({view:{battle:'B',rate:8}, watchPaused:false});
  advance(expected, .4);
  game.tick(.4);
  expect(game.requestRound.mock.calls[0][0].cityId).toBe('A');
  game.pending.shift()!.deliver();
  await vi.waitFor(() => expect(game.getState().rate).toBe(0));
  expect(game.resetRoundWorker).toHaveBeenCalled();
  expect(game.saves).toEqual([]);
  if (hungry) {
    expect(game.getState().s).toEqual(expected);
    expect(game.getState().stack.at(-1)?.target).toBe('A');
    const resume = (d: Campaign) => { d.wallet.grain = 30000; continueSupply(d); };
    resume(expected);
    expect(game.run(resume)).toBe(true);
  }
  const settled = game.getState().s!;
  expect(settled.battles).toEqual({});
  expect(settled.view).not.toHaveProperty('battle');
  expect(settled).not.toHaveProperty('watchPaused');
  // 原始 advance 只结算战场；末战的观战状态由壳层清理。
  delete expected.view!.battle;
  delete expected.watchPaused;
  expect(settled).toEqual(expected);
  expect(settled.reports.map(r => r.city)).toEqual(['B','A']);
  for(const report of settled.reports) expect(report.summary).not.toHaveProperty('replay');
  expect(game.saves).toEqual([]);
  expect(game.getState().stack).toEqual([{panel:'reports',target:expected.reports[hungry ? 1 : 0].id}]);
  const finale = game.getState().finale;
  if (finale) game.endFinale(finale);
  expect(game.saves).toEqual([]);
  game.close();
  expect(game.getState().stack).toEqual([]);
  expect(game.saves).toEqual([expected]);
});

it('多轮途中暂停只显示已发布局面，不保存战档；未被旧版两参推进器消费的结果也清空镜像', async () => {
  const s = make();
  s.rules['guard.1.base'] = 1000;
  const game = await delayed(s,enter,(d,days) => advance(d, days));
  const before = structuredClone(game.getState().s!);
  game.tick(.5);
  game.pending.shift()!.deliver();
  await vi.waitFor(() => expect(game.pending).toHaveLength(1));
  game.speed(0);
  game.pending.shift()!.deliver();
  expect(game.saves).toEqual([]);
  expect(game.getState().s).toEqual({...before, watchPaused:true});
  game.speed(8);
  game.resetRoundWorker.mockClear();
  game.tick(.25);
  game.pending.shift()!.deliver();
  await vi.waitFor(() => expect(game.progress).toHaveBeenCalledOnce());
  advance(before, .25);
  expect(game.getState().s).toEqual(before);
  expect(game.resetRoundWorker).toHaveBeenCalledOnce();
});
