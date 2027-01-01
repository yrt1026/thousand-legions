import { expect, it } from 'vitest';
import { defaults } from '../src/m1/rules';
import { decode, encode } from '../src/m1/saves';
import { advance, continueSupply, dispatch, finish, retreat } from '../src/m1/world';
import type { Order } from '../src/m1/types';
import { bossFrontier } from './boss-frontier';
import { staffed } from './m79-fixture';

// §26.3 即时入场，断粮用例另预置余粮，真实战斗、清账、存读。
const first:Order = {hero:'G31',troop:'archer_1',count:200};
const aid:Order = {...first,hero:'G29'};
it.each(['同局','存读'])('20 洛阳先结账，另城同刻断粮：%s恢复其余城后再定胜', mode => {
  const {s,after,prior}=bossFrontier();
  advance(s,4);
  expect(s.alert?.city,s.seed).toBe(after);
  expect(s.cities.LY.firstCleared).toBe(true);
  expect(s.cyclePending).toBe(false);
  expect(s.outcome).toBeNull();
  const saved=mode === '存读' ? decode(encode(s)) : s;
  retreat(saved,after);
  expect(saved.cyclePending).toBe(true);
  expect(saved.outcome).toBeNull();
  expect(saved.reports.map(r=>r.city)).toEqual([after,'LY',...prior]);
  finish(saved);
  expect(saved.outcome).toBe('victory');
});
function stage(extra:Record<string,number> = {}) {
  const values = {...defaults(),'map.cities.max':500,
    'troop.archer.gridRange':30,'combat.roundDays':2,
    'guard.1.teams.max':1,'guard.1.base':1,'guard.1.bravery':1,'guard.1.toughness':1,...extra};
  const s = staffed('双路接力',['G31','G29'],{name:'定向时序',values});
  dispatch(s,'A',[first]);
  expect(s.battles.A).toMatchObject({round:0,startedDay:1});
  dispatch(s,'A',[aid]);
  return s;
}

it('§20/26 旧战结算后再召唤，未攻克城开启新场且只结算新批次', () => {
  const s = staffed('双路接力',['G31','G29'],
    {name:'结算再出征',values:{...defaults(),'map.cities.max':500,'combat.roundLimit':1,
      'guard.1.teams.min':1,'guard.1.teams.max':1,'guard.1.base':100000,
      'guard.1.bravery':1,'guard.1.toughness':1}});
  dispatch(s,'A',[first]);
  const old=s.battles.A.id;
  advance(s,2);
  expect(s.reports[0]).toMatchObject({city:'A',result:'timeout'});
  expect(s.heroes.G31).toMatchObject({status:'idle',currentCityId:'home'});
  const settled=decode(encode(s)), wallet={...settled.wallet};
  dispatch(settled,'A',[aid]);
  expect(settled.battles.A.id).not.toBe(old);
  expect(settled.heroes.G29.status).toBe('battling');
  expect(settled.wallet.troops).toBe(wallet.troops-aid.count);
  expect(settled.reports).toHaveLength(1);
  advance(settled,2);
  expect(settled.reports).toHaveLength(2);
  expect(settled.reports[0].lines.map(l=>l.hero)).toEqual(['G29']);
});

it('20 旧战未终止则同刻登记，下一轮入场，读档后只结一场', () => {
  const s = stage({'guard.1.base':100000,'combat.roundLimit':2});
  const id = s.battles.A.id;
  advance(s,2);
  expect(s.battles.A.id).toBe(id);
  expect(s.battles.A.units.find(u=>u.generalId==='G29')).toMatchObject({waitingToEnter:false,enteredOnRound:1});
  const joined = decode(encode(s));
  advance(joined,2);
  expect(joined.reports).toHaveLength(1);
  expect(joined.reports[0]).toMatchObject({result:'timeout',reinforcements:0});
  expect(joined.reports[0].lines.map(l=>l.hero)).toEqual(['G31','G29']);
  const residual = joined.cities.A.garrisonUnits[0].count;
  expect(residual).toBeLessThan(joined.cities.A.garrisonUnits[0].maxCount);
  const saved = decode(encode(joined));
  advance(saved,120);
  expect(saved.cities.A.garrisonUnits[0].count).toBe(residual);
  expect(saved.wallet).toEqual(joined.wallet);
  expect(saved.reports).toHaveLength(1);
});

it.each(['继续','撤退'])('20 断粮暂停保留同刻在途，存读并%s后先封旧战再开新战', action => {
  const s = stage({'guard.1.base':100000,'combat.roundLimit':1});
  s.wallet.grain=0;
  advance(s,2);
  expect(s.alert?.city).toBe('A');
  const saved = decode(encode(s));
  if (action==='继续') continueSupply(saved); else retreat(saved,'A');
  expect(saved.battles.A).toBeUndefined();
  expect(saved.reports[0].lines.map(l=>l.hero)).toEqual(['G31','G29']);
  const closed=saved.reports[0];
  const old=s.battles.A.id;
  dispatch(saved,'A',[aid]);
  expect(saved.battles.A.round).toBe(0);
  expect(saved.battles.A.id).not.toBe(old);
  const next = decode(encode(saved));
  expect(next.alert).toBeNull();
  expect(next.heroes.G29.status).toBe('battling');
  expect(next.reports).toEqual([closed]);
});
