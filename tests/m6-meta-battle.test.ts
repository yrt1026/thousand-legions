import { expect, test } from 'vitest';
import { advance, dispatch, retreat, roundDays, startCampaign } from '../src/m1/world';
import { beginCampaign, encode, decode, readSave } from '../src/m1/saves';
import { saveInBackground } from '../src/m1/saveBridge';
import { createShell } from '../src/m1/useCampaign';
import { liveModel } from '../src/m1/m2Field';
import type { Campaign } from '../src/m1/types';
import { defaults } from '../src/m1/rules';
import { cap, checkDefeat } from '../src/m1/economy';
import { quoteTrade } from '../src/m1/market';
import { hire } from './m79-fixture';

const start=()=>startCampaign('m6-meta-battle');

async function enter(s:Campaign,...heroes:string[]) {
  hire(s,...heroes);
  const game=createShell({advance,check:checkDefeat,save:saveInBackground}).getState;
  await game().transition(()=>s,'registered');
  game().open('dispatch','A');
  expect(await game().confirmDispatch('A',heroes.map(hero=>({hero,troop:'archer_1',count:cap(s.heroes[hero],s)})))).toBe(true);
  return game;
}

test('零将登记后首购，万队实时首轮保留全场 ID 和镜头，不录制、不写战档或携带局外成长',async()=>{
  const values={...defaults(),'guard.1.teams.min':10000,'guard.1.teams.max':10000};
  const s=await beginCampaign(startCampaign('m6-meta-battle',{name:'万队实况',values}));
  expect(s.heroes).toEqual({});
  expect(s.wallet.gold).toBe(600);
  expect(['levels','bonus','preparation'].every(key=>!(key in s))).toBe(true);
  const game=await enter(s,'G31');
  expect(game().s!.battles.A).toMatchObject({round:0,startedDay:1});
  game().speed(4);
  game().tick(roundDays(s.rules));
  const active=game().s!, b=active.battles.A;
  expect(b.round).toBe(1);
  const defenders=b.units.filter(u=>u.side==='defender');
  expect(defenders).toHaveLength(10000);
  expect(new Set(defenders.map(u=>u.uid)).size).toBe(10000);
  const live=liveModel(b,undefined,4);
  expect(live.events.length).toBeGreaterThan(0);
  expect(live.events.every(e=>e.round===1)).toBe(true);
  expect(b).not.toHaveProperty('replayFrames');
  active.view={mode:'watch',ids:['G31'],scene:b.id,battle:'A',rate:4,progress:0.4,fields:{[b.id]:{round:b.round,zoom:2}}};
  await expect(saveInBackground(active)).rejects.toThrow(/交战/);
  const checkpoint=(await readSave(0,true))!;
  expect(checkpoint.battles).toEqual({});
  expect(checkpoint.goals).toEqual(['recruit']);
  expect(checkpoint.heroes.G31.status).toBe('idle');
  // 独立编解码验证实时数据，不把战场写回玩家档案。
  const read=decode(encode(active));
  expect(read.view).toEqual(active.view);
  expect(read.goals).toEqual(['recruit','dispatch']);
  expect(['levels','bonus','preparation'].every(key=>!(key in read))).toBe(true);
  expect(read.heroes.G31).not.toHaveProperty('quality');
  expect(read.battles.A.units.map(u=>u.uid)).toEqual(b.units.map(u=>u.uid));
  expect(read.battles.A.events).toEqual(live.events);
  expect(read.battles.A).not.toHaveProperty('replayFrames');
  expect(()=>encode({...read,battles:{A:{...read.battles.A,replayFrames:[]}}})).toThrow(/战场版本/);
  read.view!.fields![b.id].zoom=-1;
  expect(()=>encode(read)).toThrow(/观战/);
},30000);

test('零将登记后首购，单退不写档，全撤关战报后一次结账', async()=>{
  const s=await beginCampaign(start());
  const troops=s.wallet.troops;
  const game=await enter(s,'G31','G29');
  const joined=game().s!;
  expect(joined.goals).toEqual(['recruit','dispatch']);
  expect(joined.day).toBe(1);
  expect(joined.battles.A).toMatchObject({round:0,startedDay:1});
  expect([joined.heroes.G31.status,joined.heroes.G29.status]).toEqual(['battling','battling']);
  const checkpoint=(await readSave(0))!;
  expect(checkpoint.battles).toEqual({});
  expect(checkpoint.wallet.troops).toBe(troops);
  expect(()=>quoteTrade(joined,{kind:'refresh'})).toThrow(/战斗中/);
  const one=joined.battles.A.units.find(u=>u.generalId==='G31')!;
  expect(game().run(d=>retreat(d,'A',one.uid))).toBe(true);
  const resume=decode(encode(game().s!));
  expect(resume.heroes.G31).toMatchObject({status:'idle',currentCityId:'home'});
  expect(resume.heroes.G29.status).toBe('battling');
  expect(resume.wallet.troops).toBe(troops-cap(s.heroes.G29,s));
  expect(await readSave(0)).toEqual(checkpoint);
  expect(game().run(d=>retreat(d,'A'))).toBe(true);
  const settled=game().s!;
  expect(game().stack).toEqual([{panel:'reports',target:settled.reports[0].id}]);
  expect(await readSave(0)).toEqual(checkpoint);
  game().close();
  const out=(await readSave(0))!;
  expect(out.heroes.G29).toMatchObject({status:'idle',currentCityId:'home'});
  expect(out.wallet.troops).toBe(troops);
  expect(out.wallet).toEqual(settled.wallet);
  expect(out.reports[0].summary).toEqual(settled.reports[0].summary);
  expect(out.goals).toEqual(['recruit','dispatch']);
  expect(out.reports).toHaveLength(1);
});

test('实时战场逐轮独立编解码不录制，战报、剩余兵、掉落与经验不重领',()=>{
  let s=start();
  hire(s,'G31','G29');
  dispatch(s,'A',['G31','G29'].map(hero=>({hero,troop:'archer_1',count:cap(s.heroes[hero],s)})));
  expect(s.battles.A).toMatchObject({round:0,startedDay:1});
  for (let i=0;i<100 && !s.reports.length;i++) {
    advance(s,roundDays(s.rules));
    s=decode(encode(s));
    if (s.battles.A) {
      expect(s.battles.A).not.toHaveProperty('replayFrames');
      expect(s.battles.A.events.every(e=>e.round===s.battles.A.round)).toBe(true);
    }
  }
  expect(s.reports).toHaveLength(1);
  expect(s.reports[0].rounds).toBeGreaterThan(0);
  expect(s.reports[0].summary).not.toHaveProperty('replay');
  expect(decode(encode(s))).toEqual(s);
});
