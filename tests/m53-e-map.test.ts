import { expect, it } from 'vitest';
import { createNewCampaign } from '../src/engine/gameController';
import { createCityBattleSession } from '../src/engine/combat';
import { settleBattleRewards } from '../src/engine/battleRewards';
import { computeEmpireModifiers } from '../src/engine/economy';
import { getCityNeighbors } from '../src/engine/map';
import { deserializeGameState, serializeGameState } from '../src/storage/serializer';
import type { GameState } from '../src/types/state';

it('01 §1.2 三倾向的全部七种组合、可达性与复现', () => {
  const depths = { 紧凑: [9,10], 均衡: [10,11,12], 纵深: [12,13] };
  const examples = new Map<string, string>();
  for (let i = 0; i < 80; i++) {
    const seed = `E-MAP-${i}`;
    const g = createNewCampaign({ seed });
    expect(g.mapTendency).toBeDefined();
    expect(depths[g.mapTendency!]).toContain(g.mapDepth);
    const distance = new Map([['city_capital', 0]]);
    for (const [id, d] of distance) for (const next of getCityNeighbors(g.roads, id)) {
      if (!distance.has(next)) distance.set(next, d+1);
    }
    expect(distance.size).toBe(Object.keys(g.cities).length);
    expect(distance.get('city_luoyang')).toBe(g.mapDepth);
    const key = `${g.mapTendency}-${g.mapDepth}`;
    if (!examples.has(key)) {
      examples.set(key, seed);
      expect(createNewCampaign({ seed }).roads).toEqual(g.roads);
      const loaded = deserializeGameState(serializeGameState(g));
      expect([loaded.mapTendency, loaded.mapDepth]).toEqual([g.mapTendency, g.mapDepth]);
    }
  }
  expect(examples.size).toBe(7);
  console.info('三倾向可达样例', Object.fromEntries(examples));
});

function imperialRewards(g: GameState) {
  const city = g.cities.city_luoyang;
  const battle = createCityBattleSession({ id: 'm53-empire', city, neighbors: [], day: 1, rngState: 42 });
  battle.status = 'attacker_win';
  battle.units[0].count = 0;
  g.rngState = 3599;
  return settleBattleRewards(g, battle, computeEmpireModifiers(g));
}

it.each([[10,10575,1.45,2350,24,118],[11,11250,1.5,2500,25,125],[21,18000,2,4000,40,200]])(
  '04 §四.6 第 %i 周目：T1 不变，皇城兵力、攻防、首破金、击杀金与砂无封顶',
  (r, count, powerMultiplier, first, coins, emery) => {
    const g = createNewCampaign({ seed: 'E-CYCLE', destinyId: 'yu', ascensionLevel: r });
    expect(g.cities.city_inner_1.garrisonUnits[0]).toMatchObject({ count: 220, powerMultiplier: 1 });
    expect(g.cities.city_luoyang.garrisonUnits[0]).toMatchObject({ count, powerMultiplier });
    const rewards = imperialRewards(g);
    expect(rewards.firstClear).toContain(`黄金×${first}`);
    expect(rewards.teams[0].drops).toEqual(expect.arrayContaining([`黄金×${coins}`, `金刚砂×${emery}`]));
  },
);

it('M5.0 第 11 周目读档只推导原图纵深；二次存读仍用旧收益，下一世界改用新公式', () => {
  const old = createNewCampaign({ seed: 'E-CYCLE', destinyId: 'yu', ascensionLevel: 10 });
  const depth = old.mapDepth;
  old.ascensionLevel = 11;
  delete old.mapTendency;
  delete old.mapDepth;
  const loaded = deserializeGameState(serializeGameState(old));
  expect(loaded.mapDepth).toBeDefined();
  expect(loaded.mapDepth).toBe(depth);
  expect(loaded.mapTendency).toBeUndefined();
  expect(loaded.roads).toEqual(old.roads);
  expect(loaded.cities).toEqual(old.cities);
  expect(loaded.rngState).toBe(old.rngState);
  const result = imperialRewards(deserializeGameState(serializeGameState(loaded)));
  expect(result.firstClear).toContain('黄金×2350');
  expect(result.teams[0].drops).toEqual(expect.arrayContaining(['黄金×24', '金刚砂×118']));
  expect(imperialRewards(createNewCampaign({ seed: old.seed, destinyId: 'yu', ascensionLevel: 12 })).firstClear).toContain('黄金×2650');
});
