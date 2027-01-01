import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import * as world from '../src/m1/world';
import * as economy from '../src/m1/economy';
import { ROSTER, five } from '../src/m1/roster';
import { defaults } from '../src/m1/rules';
import { beginCampaign, beginTrial, readSave, writeSave } from '../src/m1/saves';
import { trialFrom } from '../src/m1/debugSchemes';

beforeEach(() => {
  const data = new Map<string,string>();
  vi.stubGlobal('indexedDB', undefined);
  vi.stubGlobal('localStorage', {
    getItem: (key:string) => data.get(key) ?? null,
    setItem: (key:string,value:string) => data.set(key,value),
  });
});
afterEach(() => { vi.unstubAllGlobals(); });

it('M7.9 等级五维按总量成长；新局没有局外加成入口', () => {
  const v = defaults();
  expect(v['growth.base']).toBe(330);
  expect(v['growth.gain']).toBe(9);
  for (const d of Object.values(ROSTER)) {
    expect(Object.values(five(d, 1, v)).reduce((a,n)=>a+n,0)).toBe(330);
    expect(Object.values(five(d, 8, v)).reduce((a,n)=>a+n,0)).toBe(393);
  }
  const s = world.startCampaign('no-meta');
  expect(s).not.toHaveProperty('levels');
  expect(s).not.toHaveProperty('bonus');
  expect(s).not.toHaveProperty('preparation');
  expect(economy.grownFive(ROSTER.G31, 1, v, 400)).toEqual(five(ROSTER.G31,1,v));
  expect(economy.bareCapacity(30, v, 100)).toBe(600);
  expect(economy.bareCapacity(60, v, 100)).toBe(750);
});

it('空将酒馆开局按正式入口登记；随机种子相同也有独立身份', async () => {
  const a = await beginCampaign(world.startCampaign('国都'));
  const b = world.startCampaign('国都');
  expect(a.runId).toBeTruthy();
  expect(a.runId).not.toBe(b.runId);
  expect(a.cities).toEqual(b.cities);
  expect(a.tavern).toEqual(b.tavern);
  expect(a.hired).toEqual([]);
  expect(a.heroes).toEqual({});
  expect(a.gear).toEqual([]);
  expect(a.tavern.slots).toHaveLength(5);
  expect(a.wallet).toEqual({ gold: 600, troops: 2000, grain: 30000 });
  expect(await readSave(0)).toEqual(a);
});

it('首购通过真实酒馆扣费；暂停局副本试调只写试调槽', async () => {
  const formal = await beginCampaign(world.startCampaign('首购'));
  const id = formal.tavern.slots[0].id!;
  const trial = await beginTrial(trialFrom(formal,{name:'调价',values:{...formal.rules,'tavern.price.1':250}}),formal);
  expect(trial.runId).not.toBe(formal.runId);
  expect(trial.hired).toEqual([]);
  expect(trial.wallet.gold).toBe(600);
  expect(trial.rules['tavern.price.1']).toBe(250);
  expect(await readSave(0)).toEqual(formal);
  economy.recruit(formal,id,0);
  expect(formal.hired).toEqual([id]);
  expect(formal.wallet.gold).toBe(400);
  await writeSave(0,formal);
  expect(await readSave(0)).toEqual(formal);
  expect(await readSave(0,true)).toEqual(trial);
});

it('废弃筹备参数不能进入规则或方案，也不会凭旧开局重载获得赠品', () => {
  const values = defaults();
  for (const key of ['prep.budget','prep.weapon.cost','prep.price.蓝','meta.goal','meta.budget.1.cost']) {
    expect(Object.hasOwn(values,key)).toBe(false);
    expect(world.startCampaign('empty')).not.toHaveProperty('preparation');
  }
  const legacy = world.startCampaign('legacy', {heroes:['G31'],items:['weapon']} as never,
    {budget:999,supply:99} as never);
  expect(legacy.heroes).toEqual({});
  expect(legacy.gear).toEqual([]);
  expect(legacy.hired).toEqual([]);
  expect(legacy.wallet).toEqual({gold:600,troops:2000,grain:30000});
  expect(() => world.startCampaign('bad',{name:'旧筹备',values:{...values,'prep.budget':999}})).toThrow(/未知参数/);
});
