import { expect, it } from 'vitest';
import { staffed } from './m79-fixture';
import { startCampaign, dispatch, advance } from '../src/m1/world';
import { openStrategy, pickStrategy, refreshStrategy, nextStrategy, strategyRules } from '../src/m1/strategy';
import { strategyIds } from '../src/m1/strategy.params';
import { defaults } from '../src/m1/rules';
import { decode, encode } from '../src/m1/saves';
import { trialFrom } from '../src/m1/debugSchemes';
import { finalFive, recruit } from '../src/m1/economy';
import { rollLoot } from '../src/m1/loot';
import type { CityBattleSession } from '../src/types/combat';

it('新局试调：真实出征结算、刷新、中途备份、重复选择、后招生效与二次存读', () => {
  const values = defaults();
  Object.assign(values, {'strategy.grant':2,'strategy.slots':1,'strategy.勇冠三军.exponent':0.75,
    'guard.1.teams.max':1,'guard.1.base':1});
  for (const id of strategyIds) values[`strategy.${id}.weight`] = Number(['勇冠三军','神行'].includes(id));
  const s = staffed('军略·升级存读',['G31'],{name:'定向军略',values});
  const target = Object.values(s.cities).find(c => c.layer === 1 && c.tier === 1)!;
  dispatch(s,target.id,[{hero:'G31',troop:'archer_1',count:500}]);
  advance(s,50);
  expect(s.reports[0]).toMatchObject({result:'win',strategyGrantCount:2});
  expect(s.strategy.pending).toBe(2);
  expect(nextStrategy(s)).toBe(2);
  openStrategy(s);
  refreshStrategy(s,0);
  const copy = decode(encode(s));
  expect(copy.strategy).toEqual(s.strategy);
  expect(() => refreshStrategy(copy,0)).toThrow();
  for (const state of [s,copy]) {
    expect(state.strategy.options).toEqual(['勇冠三军']);
    pickStrategy(state,'勇冠三军');
    openStrategy(state);
    if (state.strategy.options[0] !== '勇冠三军') refreshStrategy(state,0);
    pickStrategy(state,'勇冠三军');
    expect(state.goals?.filter(k => k === 'strategy')).toEqual(['strategy']);
    const index = state.tavern.slots.findIndex(slot => slot.id !== null);
    recruit(state,state.tavern.slots[index].id!,index);
    expect(Object.keys(state.heroes)).toHaveLength(2);
    for (const g of Object.values(state.heroes)) {
      const n = state.strategy.chosen.filter(k => k === '勇冠三军').length;
      expect(finalFive(state,g).bravery).toBe(Math.floor(g.stats.bravery * (100 + 10 * n ** 0.75) / 100));
    }
  }
  expect(copy.strategy.chosen).toEqual(['勇冠三军','勇冠三军']);
  expect(decode(encode(copy)).strategy).toEqual(s.strategy);
});

it('暂停续调保留已见项与刷新权，新权重仅影响新抽取，发放和曲线留待下一局', () => {
  const values = defaults();
  const s = startCampaign('军略·续调');
  s.strategy.pending = 1;
  openStrategy(s);
  refreshStrategy(s,1);
  const next = strategyIds.find(id => !s.strategy.seen.includes(id))!;
  for (const id of strategyIds) values[`strategy.${id}.weight`] = Number(id === next);
  Object.assign(values, {'strategy.first':9,'strategy.interval':7,'strategy.grant':4,'strategy.refreshes':0,
    'strategy.取资.exponent':0.8,'strategy.取资':300,'strategy.势如破竹':25,'strategy.势如破竹.cap':80});
  const trial = trialFrom(s,{name:'续调',values});
  expect(trial.rules).toMatchObject({'strategy.first':1,'strategy.interval':1,'strategy.grant':1,
    'strategy.取资.exponent':0.5,'strategy.取资':100,'strategy.势如破竹':5,'strategy.势如破竹.cap':20,
    'strategy.refreshes':0});
  expect(trial.strategy).toEqual(s.strategy);
  expect(() => refreshStrategy(trial,1)).toThrow();
  refreshStrategy(trial,0);
  expect(trial.strategy.options[0]).toBe(next);
  expect(s.strategy.seen).not.toContain(next);
  pickStrategy(trial,trial.strategy.options[2]);
  expect(trial.goals).toContain('strategy');
  expect(s.goals).toEqual([]);
});

it('定向结算：取资、破关每事件取整一次，额外抽装与提质仅作用于首破，不改变灭队掉落', () => {
  const values = defaults();
  Object.assign(values, {'strategy.战利搜集':100,'strategy.慧眼识珠':100,'loot.normal.gearChance':100,
    'strategy.慧眼识珠.steps':4});
  const s = startCampaign('军略·掉落',{name:'定向掉落',values});
  const city = Object.values(s.cities).find(c => c.tier===4)!;
  const battle = {cityId:city.id,units:[{side:'defender',initialCount:8,count:0,uid:'g1'}]} as unknown as CityBattleSession;
  const base = rollLoot(s,battle,true,values,[]);
  s.strategy.chosen.push('取资','取资','破关','破关','战利搜集','慧眼识珠');
  const v = strategyRules(s.strategy.chosen,values);
  const got = rollLoot(s,battle,true,v,[]);
  expect(got.reward).toEqual({gold:base.reward!.gold+141,troops:base.reward!.troops+212,grain:base.reward!.grain});
  expect(got.drops).toHaveLength(base.drops.length+1);
  expect(got.drops.slice(1).every(item => item.quality===5)).toBe(true);
  expect(rollLoot(s,battle,false,v,[]).drops).toEqual([base.drops[0]]);
  city.firstCleared = true;
  const ly = rollLoot(s,{...battle,cityId:'LY'},true,v,[]);
  expect(ly.reward).toEqual({gold:ly.firstGold,troops:ly.firstGold*2+212,grain:ly.firstGold*20});
});
