import { expect, test } from 'vitest';
import type { Order } from '../src/m1/types';
import { advance, dispatch, finish, nextCycle, retreat, roundDays } from '../src/m1/world';
import { staffed } from './m79-fixture';
import { defaults } from '../src/m1/rules';

const a: Order = { hero: 'G29', count: 100, troop: 'archer_1' };
const b: Order = { ...a, hero: 'G31' };

// 预置小图与一兵守军，逻辑边界最多推进一轮，不需跑图。
function fixture() {
  const values = defaults();
  for (let i = 1; i <= 7; i++) {
    for (const key of ['teams.min','teams.max','bravery','toughness','agility','base']) values[`guard.${i}.${key}`] = 1;
    values[`guard.${i}.elite`] = 0;
  }
  values['combat.entranceWidth'] = 1;
  values['troop.archer.gridRange'] = 20;
  const s = staffed('定点',[a.hero,b.hero],{name:'边界',values});
  const { home, A, B, LY } = s.cities;
  s.cities = {home, A, B, LY};
  s.roads = [['home','A'],['A','B'],['home','LY']].map(([from,to]) => ({id:`${from}-${to}`, from,to,baseDistance:3}));
  return s;
}

test('即时开战、增援排队、单撤后复用、全撤后另开一场，离场不重复返兵', () => {
  const s = fixture(), before = { ...s.wallet };
  s.strategy.chosen.push('神行');
  expect(() => dispatch(s,'B',[a])).toThrow();
  dispatch(s,'A',[a]);
  const field = s.battles.A;
  expect(field).toBeDefined();
  expect(s.day).toBe(1);
  expect(s.wallet).toEqual({...before, troops:before.troops-a.count});
  const first = field.units.find(u => u.side === 'attacker')!;
  expect(first).toMatchObject({originCityId:'home', waitingToEnter:false, firstMoveBonus:1});
  dispatch(s,'A',[b]);
  expect(s.battles.A).toBe(field);
  expect(field.units.at(-1)).toMatchObject({generalId:b.hero,waitingToEnter:false});
  expect(s.heroes[b.hero].status).toBe('battling');
  expect(() => dispatch(s,'LY',[b])).toThrow();
  retreat(s,'A',first.uid);
  dispatch(s,'LY',[a]);
  retreat(s,'A');
  expect(s.wallet.troops).toBe(before.troops-a.count);
  expect(s.heroes[a.hero].status).toBe('battling');
  expect(s.reports).toHaveLength(1);
  dispatch(s,'A',[b]);
  expect(s.battles.A.id).not.toBe(field.id);
  expect(s.reports).toHaveLength(1);
});

test('多入口逐将选原路，整批复核，首破即返家并开放后继，拒绝重复结算', () => {
  const s = fixture();
  s.cities.B.owner = 'player';
  s.roads[2].from = 'A';
  const fromHome = {...a,from:'home'};
  const before = JSON.stringify(s);
  for (const invalid of [b, {...b,from:'LY'}, {...b,from:'B',count:0}, {...b,from:'B',troop:'invalid' as Order['troop']}]) {
    expect(() => dispatch(s,'A',[fromHome,invalid])).toThrow();
    expect(JSON.stringify(s)).toBe(before);
  }
  dispatch(s,'A',[fromHome,{...b,from:'B'}]);
  const units = s.battles.A.units.filter(u => u.side === 'attacker');
  expect(units.map(u => u.originCityId)).toEqual(['home','B']);
  expect(units[0].entranceId).not.toBe(units[1].entranceId);
  advance(s,roundDays(s.rules));
  expect(s.reports[0]).toMatchObject({city:'A',result:'win'});
  for (const g of Object.values(s.heroes)) expect(g).toMatchObject({status:'idle',currentCityId:'home'});
  const paid = JSON.stringify(s);
  expect(() => dispatch(s,'A',[a])).toThrow();
  expect(JSON.stringify(s)).toBe(paid);
  dispatch(s,'LY',[a]);
  expect(s.battles.LY.units.at(-1)?.originCityId).toBe('A');
});

test('BOSS先胜仍清账同刻普通城，再停表待选；结束或换图均不重发奖励', () => {
  const s = fixture();
  expect(s).toMatchObject({cycle:1,clearedBefore:0,cyclePending:false});
  const {home,LY,A,B} = s.cities;
  s.cities = {home,LY,A,B};
  dispatch(s,'LY',[a]);
  dispatch(s,'A',[b]);
  advance(s,roundDays(s.rules));
  expect(s.reports.map(r => r.city)).toEqual(['A','LY']);
  expect(s.reports[1].firstGold).toBeGreaterThan(0);
  expect(s.outcome).toBeNull();
  expect(s.cyclePending).toBe(true);
  expect(s.strategy.pending).toBe(1);
  const paid = structuredClone(s);
  advance(s,1);
  expect(() => dispatch(s,'B',[a])).toThrow();
  expect(s).toEqual(paid);
  finish(paid);
  expect(paid).toMatchObject({outcome:'victory',cyclePending:false,wallet:s.wallet,reports:s.reports});
  expect(() => nextCycle(paid)).toThrow();

  s.gear[0].h = 15;
  s.gear[0].sockets = [{key:'bravery',level:3}];
  s.heroes[a.hero].equipmentIds[s.gear[0].slot] = s.gear[0].id;
  s.view = {mode:'auto',ids:[],battle:'LY'};
  const carry = (state: typeof s) => {
    const {seed,runId,day,marchSerial,heroes,wallet,gear,market,sharedXP,strategy,tavern,goals,hired} = state;
    return {seed,runId,day,marchSerial,heroes,wallet,gear,market,sharedXP,strategy,tavern,goals,hired};
  };
  const held = structuredClone(carry(s));
  nextCycle(s);
  expect(carry(s)).toEqual(held);
  expect(s).toMatchObject({cycle:2,clearedBefore:1,cyclePending:false,outcome:null,reports:[],abandoned:[]});
  expect(s.view).toBeUndefined();
  expect(s.cities.LY).not.toBe(LY);
  expect(s.cities.LY.firstCleared).toBe(false);
  expect(Object.values(s.cities).filter(c => c.owner === 'player')).toEqual([s.cities.home]);
  expect(() => nextCycle(s)).toThrow();
});

test.each([0, 37, 140])('换图收回未结战场的 %i 残兵，排除已撤者、超额与额外结算', remaining => {
  const s = fixture();
  dispatch(s,'A',[a,b]);
  const [first,second] = s.battles.A.units.filter(u => u.side === 'attacker');
  retreat(s,'A',first.uid);
  second.count = remaining;
  second.alive = remaining > 0;
  s.heroes[a.hero].status = 'injured';
  s.heroes[a.hero].injuryDaysRemaining = 0.5;
  s.cyclePending = s.cities.LY.firstCleared = true;
  s.cities.LY.owner = 'player';
  const wallet = {...s.wallet};
  nextCycle(s);
  expect(s.battles).toEqual({});
  expect(s.wallet).toEqual({...wallet,troops:wallet.troops+Math.min(remaining,b.count)});
  expect(s.heroes[a.hero]).toMatchObject({status:'injured',injuryDaysRemaining:0.5});
  expect(s.heroes[b.hero]).toMatchObject({currentCityId:'home',troopCount:0,status:remaining?'idle':'injured',
    injuryDaysRemaining:remaining?0:s.rules['recovery.injuryDays']});
});
