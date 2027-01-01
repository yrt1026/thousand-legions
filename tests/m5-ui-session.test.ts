import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createElement as h } from 'react';
import { renderToStaticMarkup as render } from 'react-dom/server';
import { Selection, trialPlan } from '../src/m1/Court';
import { setNextScheme, trialFrom } from '../src/m1/debugSchemes';
import { defaults } from '../src/m1/rules';
import { exchange, recruit } from '../src/m1/economy';
import { startCampaign } from '../src/m1/world';
import { beginCampaign, beginTrial, readSave, writeSave } from '../src/m1/saves';
import { createShell } from '../src/m1/useCampaign';

beforeEach(() => {
  const data = new Map<string,string>();
  vi.stubGlobal('indexedDB',undefined);
  vi.stubGlobal('localStorage',{ getItem:(k:string) => data.get(k) ?? null,
    setItem:(k:string,v:string) => data.set(k,v), removeItem:(k:string) => data.delete(k) });
});
afterEach(() => { vi.unstubAllGlobals(); });

it('暂停正式局创建独立试调登记；招募和兑换只记本局战绩', async () => {
  const shell = createShell({save:s=>writeSave(0,s), advance:vi.fn(), check:vi.fn()}).getState;
  const {transition,run,speed,open} = shell();
  await transition(() => beginCampaign(startCampaign('M79-UI')),'registered');
  const formal = shell().s!;
  expect(shell().stack).toEqual([{panel:'tavern',target:''}]);
  const hero = formal.tavern.slots[0].id!;
  expect(run(s=>recruit(s,hero,0))).toBe(true);
  await vi.waitFor(()=>expect(shell().busy).toBe(false));
  expect(shell().s?.goals).toEqual(['recruit']);
  speed(8);
  open('menu');
  expect(shell().rate).toBe(0);
  const paused = shell().s!;
  const formalSnapshot = structuredClone(paused);
  const plan = {name:'试调首购',values:{...defaults(),'tavern.price.1':250}};
  await transition(()=>beginTrial(trialFrom(paused,plan),paused),'registered');
  const trial = shell().s!;
  expect(shell().rate).toBe(0);
  expect(trial.trial).toBe(plan.name);
  expect(trial.runId).not.toBe(paused.runId);
  expect(trial.hired).toEqual(paused.hired);
  expect(trial.wallet).toEqual(paused.wallet);
  expect(paused).toEqual(formalSnapshot);
  expect(run(s=>exchange(s,'gold','troops',1))).toBe(true);
  await vi.waitFor(()=>expect(shell().busy).toBe(false));
  await writeSave(0,shell().s!);
  expect((await readSave(0))?.wallet).toEqual(paused.wallet);
  expect((await readSave(0,true))?.goals).toEqual(['recruit','exchange']);
  setNextScheme(undefined);
  expect(shell().rate).toBe(0);
  const saved = await readSave(0);
  expect(saved).toMatchObject({runId:paused.runId,hired:[hero],goals:['recruit']});
  expect(saved?.trial).toBeUndefined();
  expect(saved?.trialPlan).toBeUndefined();
});

it('下局配置只改试调规则；正式新局继续采用默认值且未登记历史身份', () => {
  const values = {...defaults(),'tavern.price.1':250};
  setNextScheme({name:'下局试调',values});
  const official = startCampaign('M79-UI-official');
  const html = render(h(Selection,{trial:true,auto:null,start:vi.fn()}));
  expect(html).toContain('下局试调 · 下局试调');
  expect(html).toContain('data-testid="new-trial"');
  const trial = startCampaign('M79-UI-trial',trialPlan(null));
  expect(official.rules['tavern.price.1']).toBe(200);
  expect(official.trial).toBeUndefined();
  expect(trial.rules['tavern.price.1']).toBe(250);
  expect(trial.trial).toBe('下局试调');
  expect(official.hired).toEqual([]);
  expect(trial.hired).toEqual([]);
  setNextScheme(undefined);
  expect(trialPlan(null).values['tavern.price.1']).toBe(200);
  expect(startCampaign('M79-UI-reset').rules['tavern.price.1']).toBe(200);
});
