import { expect, it, vi } from 'vitest';
import type { CityBattleSession } from '../src/types/combat';
import type { Campaign, Order } from '../src/m1/types';
import { advance, continueSupply, createCampaign, dispatch, retreat, roundDays } from '../src/m1/world';
import { ensureGuards } from '../src/m1/worldMap';

// 仅预置战斗轮的终止方式；召唤即时进场，结算、返回和伤退走真实实现。
const decision = vi.hoisted(() => ({mode:'win'}));
vi.mock('../src/m1/combat', () => ({
  prepare: () => {}, timedOut: () => false, cost: () => 1,
  fightRound(b:CityBattleSession,_wallet:unknown,resume:boolean) {
    if (decision.mode === 'alert' && !resume) return {city:b.cityId,uid:b.units.find(u=>u.side==='attacker')!.uid,need:10};
    b.round++;
    if (decision.mode === 'continue') return null;
    b.status = decision.mode === 'win' ? 'attacker_win' : 'defender_win';
    for (const u of b.units) if ((u.side === 'defender') === (b.status === 'attacker_win')) {
      u.alive = false; u.count = 0;
    }
    return null;
  },
}));
vi.mock('../src/m1/economy', async importOriginal => ({
  ...await importOriginal<typeof import('../src/m1/economy')>(),
  settle(_s:Campaign,b:CityBattleSession,result:string) {
    return {city:b.cityId,result,lines:b.units.filter(u=>u.side==='attacker').map(u=>({hero:u.generalId}))};
  },
}));
const order:Order = {hero:'G02',troop:'infantry_1',count:15};
function atBoundary() {
  const s = createCampaign('同刻','G02','G06');
  ensureGuards(s,'A');
  dispatch(s,'A',[order]);
  expect(s.battles.A).toMatchObject({round:0,startedDay:1});
  dispatch(s,'A',[{...order,hero:'G06'}]);
  s.battles.A.roundAccumulatorDays = roundDays(s.rules);
  return s;
}
it.each(['win','loss','continue','alert'])('20 同刻调度：%s', mode => {
  decision.mode = mode;
  const s = atBoundary(), b = s.battles.A;
  advance(s,roundDays(s.rules));
  if (mode === 'alert') {
    expect(s.alert?.city).toBe('A');
    expect(s.battles.A.units.filter(u=>u.side==='attacker')).toHaveLength(2);
    continueSupply(s);
  }
  if (mode === 'continue') {
    expect(s.battles.A).toBe(b);
    expect(s.battles.A.units.filter(u=>u.side==='attacker')).toHaveLength(2);
    retreat(s,'A');
    expect(s.reports[0].lines.map(l=>l.hero)).toEqual(['G02','G06']);
  } else {
    expect(s.reports[0].lines.map(l=>l.hero)).toEqual(['G02','G06']);
    if (mode === 'win') {
      expect(s.heroes.G02).toMatchObject({status:'idle',currentCityId:'home'});
      expect(s.heroes.G06).toMatchObject({status:'idle',currentCityId:'home'});
      expect(s.battles.A).toBeUndefined();
    } else {
      expect(s.battles.A).toBeUndefined();
      expect(s.heroes.G06.status).toBe('injured');
      expect(s.heroes.G02.status).toBe('injured');
    }
  }
});
