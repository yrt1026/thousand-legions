import { expect, it } from 'vitest';
import { getNeighborCities } from '../src/engine/map/pathfinding';
import { cap } from '../src/m1/economy';
import { advance, campaignEntrances, createCampaign, dispatch, finish, retreat, roundDays } from '../src/m1/world';
import { ensureGuards } from '../src/m1/worldMap';
import type { Campaign, Order } from '../src/m1/types';

const first:Order = {hero:'G02',count:100,troop:'cavalry_1'};
const other:Order = {...first,hero:'G06'};
function start() {
  const s = createCampaign('分兵','G02','G06');
  ensureGuards(s,'A');
  return s;
}
function enter(s:Campaign,orders=[first]) {
  dispatch(s,'A',orders);
  expect(s.battles.A).toMatchObject({round:0,roundAccumulatorDays:0});
  return s.battles.A;
}

it('新局有交易批次和空共享池；合法出征才锁定上限、登记目标，预览与入场一致', () => {
  const s = createCampaign('预览','G02','G06');
  expect(s.sharedXP).toBe(0);
  expect(s.market?.tickets).toBe(0);
  expect(() => dispatch(s,'A',[{...first,count:0}])).toThrow();
  expect(s.goals ?? []).not.toContain('dispatch');
  const preview = campaignEntrances(s,'A');
  expect(s.cities.A.garrisonUnits).toEqual([]);
  const limit = cap(s.heroes[first.hero],s);
  dispatch(s,'A',[{...first,lockedCap:1}]);
  expect(s.heroes.G02.status).toBe('battling');
  expect(s.battles.A.units.find(u => u.generalId === first.hero)?.stats.capacity).toBe(limit);
  expect(s.goals).toContain('dispatch');
  expect(s.battles.A.entrances).toEqual(preview);
  expect(s.battles.A.units.filter(u => u.side === 'defender').length).toBe(s.cities.A.guards!.teams);
});

it('§26.3 轮限前一刻召唤加入旧场，封场后同日召唤另开下一场', () => {
  for (const early of [false,true]) {
    // §32.2 赵云首轮可连击；首次生成守军前提高兵额，保证比较的是轮限而非歼灭。
    const s = createCampaign('分兵','G02','G06');
    s.rules['guard.1.base'] = 1000;
    s.rules['combat.roundLimit'] = 1;
    const b = enter(s);
    const dt = roundDays(b.m3Rules), tick = 1/108_000_000;
    advance(s,dt-tick);
    expect(b.round).toBe(0);
    if (early) dispatch(s,'A',[other]);
    advance(s,tick);
    expect(s.battles.A).toBeUndefined();
    expect(s.reports).toHaveLength(1);
    expect(s.reports[0].result).toBe('timeout');
    expect(s.reports[0].lines.map(l => l.hero)).toEqual(early ? ['G02','G06'] : ['G02']);
    if (!early) {
      const wallet = {...s.wallet};
      dispatch(s,'A',[other]);
      expect(s.battles.A.id).not.toBe(b.id);
      expect(s.battles.A.round).toBe(0);
      expect(s.heroes.G06.status).toBe('battling');
      expect(s.wallet).toEqual({...wallet,troops:wallet.troops-other.count});
      expect(s.reports).toHaveLength(1);
    }
    expect(s.day).toBe(1+dt);
  }
});

it('单撤立即归还不超过入场兵，重新出征后旧战清账不重复归还或覆盖新命令', () => {
  const s = start(), before = s.wallet.troops;
  const b = enter(s,[first,other]);
  const leaving = b.units.find(u => u.generalId === first.hero)!;
  leaving.count = 900;
  retreat(s,'A',leaving.uid);
  expect(s.wallet.troops).toBe(before-other.count);
  expect(s.reports).toHaveLength(0);
  expect(s.heroes.G02.status).toBe('idle');
  dispatch(s,'B',[{...first,count:45}]);
  const saved: Campaign = JSON.parse(JSON.stringify(s));
  retreat(saved,'A');
  expect(saved.wallet.troops).toBe(before-45);
  expect(saved.heroes.G02.status).toBe('battling');
  expect(saved.battles.B.units.find(u => u.generalId === first.hero)).toMatchObject({count:45});
  expect(saved.reports).toHaveLength(1);
});

it('跨战零兵不复活、残兵与原 B 不变，重开只布存活队伍', () => {
  const s = start(), city = s.cities.A;
  city.garrisonUnits = [city.garrisonUnits[0],{...city.garrisonUnits[0],id:'second'}];
  const b = enter(s);
  const [dead,hurt] = b.units.filter(u => u.side === 'defender');
  dead.count = 0; dead.alive = false; hurt.count = 9;
  retreat(s,'A');
  advance(s,200);
  expect(city.garrisonUnits.map(t => t.count)).toEqual([0,9]);
  const next = enter(s).units.filter(u => u.side === 'defender');
  expect(next).toHaveLength(1);
  expect(next[0]).toMatchObject({garrisonTeamId:'second',count:9,initialCount:9,maxCount:city.garrisonUnits[1].maxCount});
});

it('洛阳胜利等同刻其他城结清后生效，即使它先排序', () => {
  const s = start();
  const target = getNeighborCities(s.cities,s.roads,'LY').find(c => c.id !== 'A' && c.id !== 'home')!;
  target.owner = 'player';
  s.cities = {home:s.cities.home,LY:s.cities.LY,...s.cities};
  for (const id of ['A','LY']) {
    ensureGuards(s,id);
    const g = s.cities[id].garrisonUnits[0];
    s.cities[id].garrisonUnits = [{...g,count:1,maxCount:1,elite:undefined,stats:{bravery:1,toughness:1,agility:1}}];
    dispatch(s,id,[id === 'A' ? {...first,from:'home'} : {...other,from:target.id}]);
  }
  expect(s.day).toBe(1);
  for (const b of Object.values(s.battles)) {
    const defender = b.units.find(u => u.side === 'defender')!;
    const player = b.units.find(u => u.side === 'attacker')!;
    player.pos = {...defender.pos,col:defender.pos.col-1};
  }
  advance(s,roundDays(s.rules));
  expect(s.cyclePending).toBe(true);
  expect(s.outcome).toBeNull();
  expect(s.reports.map(r => r.city)).toEqual(['A','LY']);
  finish(s);
  expect(s.outcome).toBe('victory');
  expect(s.reports.map(r => r.city)).toEqual(['A','LY']);
  expect(s.abandoned).toEqual([]);
});
