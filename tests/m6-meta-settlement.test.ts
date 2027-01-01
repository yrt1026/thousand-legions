import { expect, test } from 'vitest';
import { defaults } from '../src/m1/rules';
import { advance, dispatch, retreat, roundDays, continueSupply, finish } from '../src/m1/world';
import { decode, encode } from '../src/m1/saves';
import { trialFrom } from '../src/m1/debugSchemes';
import { bossFrontier } from './boss-frontier';
import { staffed } from './m79-fixture';

test('BOSS城先破、同刻后序城仍在断粮游标，补完同刻后才可选结束本局',()=>{
  const {s,after}=bossFrontier();
  advance(s,roundDays(s.rules));
  expect(s.alert?.city).toBe(after);
  expect(s.cities.LY.firstCleared).toBe(true);
  expect(s.cyclePending).toBe(false);
  expect(()=>encode({...s,day:s.day+1})).toThrow(/BOSS城/);
  expect(()=>encode({...s,outcome:'abandon',alert:null})).toThrow(/BOSS城/);
  expect(()=>encode({...s,cyclePending:true})).toThrow();
  expect(()=>encode({...s,alert:null})).toThrow();
  const swapped = Object.entries(s.cities);
  const i=swapped.findIndex(([id])=>id===after), j=swapped.findIndex(([id])=>id==='LY');
  [swapped[i],swapped[j]]=[swapped[j],swapped[i]];
  expect(()=>encode({...s,cities:Object.fromEntries(swapped)})).toThrow(/BOSS城/);
  const backup=encode(s), tampered=JSON.parse(backup);
  tampered.payload.cities=Object.fromEntries(swapped);
  expect(()=>decode(JSON.stringify(tampered))).toThrow(/BOSS城/);
  const loaded=decode(backup);
  continueSupply(loaded);
  expect(loaded).toMatchObject({cyclePending:true,outcome:null,alert:null});
  const pending=decode(encode(loaded));
  expect(pending).toEqual(loaded);
  finish(pending);
  expect(pending.cyclePending).toBe(false);
  expect(pending.outcome).toBe('victory');
  expect(decode(encode(pending)).outcome).toBe('victory');
  expect(pending.abandoned).toEqual([after]);
  expect(()=>encode({...pending,outcome:null})).toThrow(/中止会战损耗/);
  // 中止记录要求已有结局；改成弃局而非清空结局，单独验证洛阳首破必须获胜。
  expect(()=>encode({...pending,outcome:'abandon'})).toThrow(/BOSS城/);
});

function draining(rate:number) {
  const values={...defaults(),'guard.1.teams.max':1,'guard.1.base':1000,'guard.1.bravery':80,'guard.1.toughness':10000,
    'guard.1.agility':1,'combat.defender.drain':rate,'troop.archer.gridRange':30,'troop.infantry.gridRange':30,'troop.cavalry.gridRange':30};
  const s=staffed('守军吸血',['G31'],{name:'守军吸血',values});
  dispatch(s,'A',[{hero:'G31',troop:'archer_1',count:500}]);
  expect(s.battles.A).toMatchObject({round:0,startedDay:1});
  advance(s,roundDays(s.rules));
  return s;
}

test('守军按开战参数吸血，独立编解码保留实时超额；无吸血或凭空增兵拒收，退场清除超额',()=>{
  const plain=draining(0);
  const forged=plain.battles.A.units.find(u=>u.side==='defender')!;
  forged.count=forged.initialCount+1;
  expect(()=>encode(plain)).toThrow(/战场|守军/);
  const s=draining(500), b=s.battles.A, u=b.units.find(u=>u.side==='defender')!;
  expect(b.events.some(e=>e.actorUid===u.uid && e.drained)).toBe(true);
  expect(u.count).toBeGreaterThan(u.maxCount);
  u.count++;
  expect(()=>encode(s)).toThrow(/战场|守军/);
  u.count--;
  const trial=trialFrom(s,{name:'后续关吸血',values:{...s.rules,'combat.defender.drain':0}});
  const resumed=decode(encode(trial));
  expect(resumed.battles.A.units.find(v=>v.uid===u.uid)?.count).toBe(u.count);
  retreat(resumed,'A');
  const done=decode(encode(resumed)), city=done.cities.A;
  expect(city.garrisonUnits[0].count).toBe(u.maxCount);
  city.garrisonUnits[0].count++;
  expect(()=>encode(done)).toThrow(/守军/);
  city.garrisonUnits[0].count--;
  const snap=city.lastBattleSnapshot!.survivingDefenders[0];
  snap.remainingCount++;
  expect(()=>encode(done)).toThrow(/快照/);
  snap.remainingCount--;
  done.reports[0].summary.unitStats.find(v=>v.uid===u.uid)!.remainingCount++;
  expect(()=>encode(done)).toThrow(/战报|守军/);
});
