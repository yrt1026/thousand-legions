import { expect, it, vi } from 'vitest';
import type { Campaign } from '../src/m1/types';
import { advance, createCampaign, finish, roundDays } from '../src/m1/world';

import { createShell } from '../src/m1/useCampaign';
const make = (seed = 'SHELL'): Campaign => createCampaign(seed, 'G04', 'G02');

it('新局先落盘；调配往返保留出征目标，暂停不推进，读档清除上局界面', async () => {
  const saved: string[] = [];
  const game = createShell({ save: async s => { saved.push(s.seed); }, advance: (s, days) => { s.day += days; }, check: () => {} });
  const { transition, open, close, speed, tick } = game.getState();
  await transition(() => make());
  expect(saved).toEqual(['SHELL']);
  speed(8);
  tick(0.25);
  open('dispatch', 'B');
  expect(saved).toEqual(['SHELL', 'SHELL']); // 非战时从推进切到面板，仍保存暂停点。
  open('exchange');
  close();
  tick(0.25);
  expect(game.getState()).toMatchObject({ rate: 0, s: { day: 1.25 }, stack: [{panel: 'dispatch', target: 'B'}] });
  await transition(() => make('SECOND'));
  expect(game.getState()).toMatchObject({ rate: 0, s: { seed: 'SECOND', day: 1 }, stack: [] });
  await transition(() => null);
  expect(saved).toEqual(['SHELL', 'SHELL', 'SECOND', 'SECOND']);
  expect(game.getState().s).toBeNull();
});

it('断粮时优先显示事发战场，调配后回到告警，新的战报阻止自动恢复；结束后冻结', async () => {
  const saves: string[] = [];
  const game = createShell({ save: async s => {
    saves.push(s.alert?.uid ?? s.outcome ?? s.reports[0]?.id ?? '-');
    if (s.outcome) s.receipt = {cities: 0};
  },
    advance(s) { s.alert = { city: 'D', uid: 'u', need: 4 }; }, check: () => {} });
  const { transition, speed, tick, run, open, close } = game.getState();
  await transition(make);
  speed(8); tick(0.25);
  expect(game.getState()).toMatchObject({ rate: 0, stack: [{ panel: 'battle', target: 'D' }] });
  open('exchange');
  run(s => { s.wallet.grain += 100; });
  expect(game.getState().stack.at(-1)?.panel).toBe('exchange');
  close(); close(); speed(8);
  expect(game.getState()).toMatchObject({ rate: 0, stack: [{ panel: 'battle', target: 'D' }] });
  run(s => { s.alert = null; s.reports.unshift({ id: 'one' } as Campaign['reports'][number]); });
  speed(1);
  expect(game.getState()).toMatchObject({ rate: 0, stack: [{panel: 'reports', target: 'one'}] });
  expect(saves).toEqual(['-']);
  close();
  expect(saves).toEqual(['-', 'one']);
  expect(run(finish)).toBe(true);
  await vi.waitFor(() => expect(game.getState().busy).toBe(false));
  expect(game.getState().stack).toEqual([]);
  expect(run(s => { s.day++; })).toBe(false);
  expect(saves).toEqual(['-', 'one', 'abandon']);
});

it.each([30000, 0])('观战及后台交战禁止存读档和保存退出，菜单可取消或结束本局（粮草 %i）', async grain => {
  const saves: Campaign[] = [];
  const game = createShell({ save: async s => {
    if (s.outcome) s.receipt = {cities: 0};
    saves.push(structuredClone(s));
  }, advance, check: () => {} });
  const { transition, confirmDispatch, tick, open, close, run } = game.getState();
  const s = createCampaign('WATCH', 'G04', 'G02');
  s.wallet.grain = grain;
  await transition(() => s, 'registered');
  open('dispatch', 'A');
  const troops = s.wallet.troops;
  expect(await confirmDispatch('A', [{ hero: 'G02', troop: 'cavalry_1', count: 300 }])).toBe(true);
  expect(saves).toHaveLength(1);
  expect(saves[0].battles).toEqual({});
  expect(saves[0]).toMatchObject({wallet:{troops, grain}, heroes:{G02:{status:'idle'}}});
  // 有粮时确认 shell 不自行推进首轮；断粮时推进至首个补给告警。
  expect(game.getState().s!.battles.A.round).toBe(0);
  if (!grain) tick(roundDays(s.rules));
  expect(!!game.getState().s?.alert).toBe(grain === 0);
  expect(game.getState().stack).toEqual([{ panel: 'battle', target: 'A' }]);
  open('menu');
  const menu = game.getState().stack;
  open('saves');
  expect(game.getState().stack).toEqual(menu);
  open('finish');
  expect(game.getState().stack.at(-1)?.panel).toBe('finish');
  close();
  expect(game.getState().stack).toEqual(menu);
  const exit = vi.fn(() => null);
  await transition(exit);
  expect(exit).not.toHaveBeenCalled();
  expect(game.getState().stack).toEqual(menu);
  close();
  expect(game.getState().stack).toEqual([{ panel: 'battle', target: 'A' }]);
  close();
  if (grain) {
    expect(game.getState().stack).toEqual([]);
    expect(game.getState().s?.battles.A).toBeDefined();
  } else {
    expect(game.getState().stack).toEqual([{ panel: 'battle', target: 'A' }]);
    expect(game.getState().s?.alert?.city).toBe('A');
  }
  open('menu'); open('saves');
  expect(game.getState().stack.at(-1)?.panel).toBe('menu');
  const load = vi.fn(() => saves[0]);
  await transition(load);
  expect(load).not.toHaveBeenCalled();
  expect(saves).toHaveLength(1);
  open('finish');
  expect(run(finish)).toBe(true);
  expect(game.getState()).toMatchObject({ stack: [], s: { outcome: 'abandon', abandoned: ['A'] } });
  await vi.waitFor(() => expect(game.getState().busy).toBe(false));
  expect(saves).toHaveLength(2);
  expect(saves[1].battles).toEqual({});
  expect(saves[1]).toMatchObject({alert:null, outcome:'abandon', abandoned:['A'], receipt:{cities:0}});
  open('saves');
  expect(game.getState().stack.at(-1)?.panel).toBe('saves');
});

it('错误命令不保存，读档失败不替换原局，双击不会重复切换', async () => {
  const saves: string[] = [];
  const game = createShell({ save: async s => { if (s.seed === 'bad') throw Error('写入失败'); saves.push(s.seed); },
    advance: () => {}, check: () => {} });
  const { transition, run } = game.getState();
  await Promise.all([transition(make), transition(() => make('dbl'))]);
  expect(run(() => { throw Error('兵力不足'); })).toBe(false);
  expect(game.getState().notice).toContain('兵力不足');
  await transition(() => make('bad'));
  expect(game.getState()).toMatchObject({ busy: false, s: { seed: 'SHELL' } });
  expect(game.getState().notice).toContain('写入失败');
  expect(saves).toEqual(['SHELL']);
});

it('同一时刻甲城结算乙城断粮：先处置断粮，再暂停查看甲城战报', async () => {
  const game = createShell({ save: async () => {}, check: () => {}, advance(s) {
    s.reports.unshift({ id: 'A:first', day:s.day } as Campaign['reports'][number]);
    s.alert = { city: 'B', uid: 'guard', need: 50 };
  }});
  const { transition, speed, tick, run } = game.getState();
  await transition(make);
  speed(8); tick(0.25);
  expect(game.getState().stack.at(-1)).toEqual({panel:'battle', target:'B'});
  run(s => { s.alert = null; });
  speed(1);
  expect(game.getState()).toMatchObject({rate:0, stack:[{panel:'reports',target:'A:first'}]});
});
