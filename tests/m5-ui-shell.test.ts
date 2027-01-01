import { expect, it, vi } from 'vitest';
import { createShell } from '../src/m1/useCampaign';
import type { Campaign } from '../src/m1/types';

// 只测壳层与异步存档边界，不要求名册、数值或存储后端先就绪。
function position() {
  return { day: 1, hired: ['G31'], reports: [], battles: {}, alert: null, outcome: null } as unknown as Campaign;
}
const receipt = {cities: 2};
const finish = (s: Campaign) => { s.outcome = 'abandon'; };

it('已原子注册的新局与试调不再写档；普通恢复须通过保存准入', async () => {
  const save = vi.fn(async () => { throw Error('已被取代'); });
  const state = createShell({save, advance:vi.fn(), check:vi.fn()}).getState;
  const enter = vi.fn(async () => position());
  const {transition} = state();
  await Promise.all([transition(enter,'registered'),transition(enter,'registered')]);
  expect(enter).toHaveBeenCalledTimes(1);
  expect(save).not.toHaveBeenCalled();
  expect(state()).toMatchObject({session:1, rate:0, busy:false});
  const original = state().s;
  await transition(position);
  expect(save).toHaveBeenCalledTimes(1);
  expect(state().s).toBe(original);
  expect(state().notice).toContain('已被取代');
});

it('确认结束冻结原位，成功保存才发布战绩；保存中不能重复触发或切档', async () => {
  let done!: () => void;
  const pending = new Promise<void>(resolve => { done = resolve; });
  const save = vi.fn(async (s: Campaign) => {
    if (s.outcome) { await pending; s.receipt = receipt; }
  });
  const state = createShell({save, advance:vi.fn(), check:vi.fn()}).getState;
  const {run, transition, open, close, speed, tick} = state();
  await transition(position);
  speed(2);
  expect(state().rate).toBe(2);
  open('menu'); open('finish');
  expect(state().rate).toBe(0);
  const before = state().s;
  close();
  speed(4); tick(1);
  expect(state().rate).toBe(0);
  expect(state().s).toBe(before);
  expect(state().stack).toEqual([{panel:'menu',target:''}]);
  open('finish');
  expect(run(finish)).toBe(true);
  expect(state()).toMatchObject({busy:true,rate:0,stack:[]});
  expect(state().s?.receipt).toBeUndefined();
  expect(run(finish)).toBe(false);
  await transition(() => null);
  expect(save).toHaveBeenCalledTimes(3); // 恢复准入、打开菜单暂停、提交结局
  done(); await pending;
  await vi.waitFor(() => expect(state().busy).toBe(false));
  expect(state().s?.receipt).toEqual(receipt);
  await transition(() => null);
  expect(save).toHaveBeenCalledTimes(3);
});

it('自然终局写盘失败不宣称成功，重试不重跑结算或时钟', async () => {
  let fail = true;
  const save = vi.fn(async (s: Campaign) => {
    if (!s.outcome) return;
    if (fail) throw Error('空间不足');
    s.receipt = receipt;
  });
  const advance = vi.fn((s:Campaign) => { s.outcome='defeat'; });
  const state = createShell({save, advance, check:vi.fn()}).getState;
  const {speed, tick, transition} = state();
  await transition(position);
  speed(2); tick(.05);
  await vi.waitFor(() => expect(state().busy).toBe(false));
  expect(state().settlementError).toContain('空间不足');
  expect(state().s?.receipt).toBeUndefined();
  await transition(position);
  expect(state().s?.outcome).toBe('defeat');
  fail = false;
  await Promise.all([state().retrySettlement(),state().retrySettlement()]);
  expect(state().s?.receipt).toEqual(receipt);
  expect(state().settlementError).toBe('');
  expect(save).toHaveBeenCalledTimes(3);
  expect(advance).toHaveBeenCalledTimes(1);
});
