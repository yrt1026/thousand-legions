import { describe, expect, it, vi } from 'vitest';
import { generateWorldMap, generateWorldMapFromData, getNeighborCities, recoverDamagedNeutralCities, type GeneratedWorldMap } from '../src/engine/map';
import { buildCityEntrances, getGridSize } from '../src/engine/combat/battleGrid';
import { BIOMES, FAMOUS_AFFIXES, NEUTRAL_TIERS } from '../src/data/mapConfigs';
import { DESTINIES } from '../src/data/destinies';
import type { CityState } from '../src/types/state';
import { createCityBattleSession } from '../src/engine/combat/battleSession';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { WorldMapCanvas } from '../src/ui/canvas/WorldMapCanvas';
import { createNewCampaign } from '../src/engine/gameController';
import * as storeModule from '../src/store/useGameStore';
import { DispatchModal } from '../src/ui/panels/DispatchModal';

it('出征只列相邻野城和邻城带兵将；显示逐路三格图示，无兵时提供前线调防', () => {
  const game = createNewCampaign({ seed: 'map-dispatch' });
  const city = Object.values(game.cities).find(c => c.tier === 2)!;
  const neighbors = getNeighborCities(game.cities, game.roads, city.id);
  const general = Object.values(game.generals)[0];
  general.troopCount = 80;
  general.troopTypeId = 'infantry_1';
  general.status = 'idle';
  const state = { ...storeModule.useGameStore.getState(), game, dispatchTargetCityId: city.id, dispatchModalMode: 'attack' as const };
  const store = vi.spyOn(storeModule, 'useGameStore').mockImplementation((select = s => s) => select(state));
  try {
    const markup = () => renderToStaticMarkup(createElement(DispatchModal));
    const html = markup();
    expect((html.match(/<option /g) ?? []).length).toBe(3);
    expect((html.match(/data-entrance-tile=/g) ?? []).length).toBe(3 * neighbors.length);
    expect(html).toContain('进场路口');
    expect(html).toContain(general.name);
    for (const g of Object.values(game.generals)) g.troopCount = 0;
    expect(markup()).toContain('调防至');
    general.troopCount = 80;
    const rear = Object.values(game.cities).find(c => c.kind === 'luoyang')!;
    general.currentCityId = rear.id;
    rear.owner = 'player';
    expect(markup()).not.toContain(general.name);
  } finally {
    store.mockRestore();
  }
});

it('地图有可访问的城名、试炼与道路操作，未交战不暴露守军、产量或战场', () => {
  const game = createNewCampaign({ seed: 'map-ui' });
  const cities = Object.values(game.cities);
  const city = cities.find(c => c.tier === 2)!;
  const noop = () => {};
  const markup = renderToStaticMarkup(createElement(WorldMapCanvas, {
    game, selectedCityId: city.id, onSelectCity: noop, onOpenFief: noop, onCreateFief: noop,
    onOpenDispatch: noop, onWatchBattle: noop, onOpenSnapshot: noop, onDepositGrain: noop,
  }));
  expect((markup.match(/data-city-id=/g) ?? []).length).toBe(cities.length);
  expect((markup.match(/data-road-id=/g) ?? []).length).toBe(game.roads.length);
  expect((markup.match(/data-trial-id=/g) ?? []).length).toBe(6);
  for (const c of cities) expect(markup).toContain(c.name);
  for (const r of Object.values(game.secretRealms)) expect(markup).toContain(r.name);
  expect(markup).toContain('调遣大军出征');
  expect(markup).not.toContain(city.garrisonUnits[0].monsterName);
  expect(markup).not.toContain('查看快照');
  expect(markup).not.toContain(`${city.production.orePct}%`);
});

// 独立 BFS，不能用生成器计划中的层号自证。
function layersOf(map: GeneratedWorldMap) {
  const { cities, roads, capitalCityId } = map;
  const queue = [cities[capitalCityId]];
  const depth = new Map([[capitalCityId, 0]]);
  const layers: CityState[][] = [];
  for (const city of queue) {
    const layer = depth.get(city.id)!;
    (layers[layer] ??= []).push(city);
    for (const next of getNeighborCities(cities, roads, city.id)) {
      if (depth.has(next.id)) continue;
      depth.set(next.id, layer + 1);
      queue.push(next);
    }
  }
  return layers;
}

describe('M5 路网与地名', () => {
  it('耗尽地名后按战区补名，仍与全部固定名城、皇城互斥', () => {
    const map = generateWorldMap({ seed: 'short-pool', mapSize: 'small', destinyId: 'yu', ascensionLevel: 1,
      biomes: BIOMES, neutralTiers: NEUTRAL_TIERS, famousAffixes: FAMOUS_AFFIXES, destinies: DESTINIES,
      cityNamePool: ['虎牢关', '虎牢关', '潼关', '成都', '长安', '洛阳'],
    });
    const cities = Object.values(map.cities);
    expect(new Set(cities.map(c => c.name)).size).toBe(cities.length);
    for (const c of cities.filter(c => !c.famousAffixId && c.kind !== 'luoyang')) {
      expect(c.name).toMatch(new RegExp(`^${BIOMES[c.biome].name}·第[1-9]\\d*郡$`));
    }
  });

  it('试炼标记避开道路，不把前置挂点误认成中转站', () => {
    for (let i = 0; i < 128; i++) {
      const { cities, roads, secretRealms } = generateWorldMapFromData(`clearance-${i}`, 'medium', 'yu', 1);
      for (const r of Object.values(secretRealms)) {
        for (const road of roads) {
          const a = cities[road.from], b = cities[road.to];
          const dx = b.x - a.x, dy = b.y - a.y;
          const t = ((r.x - a.x) * dx + (r.y - a.y) * dy) / (dx * dx + dy * dy);
          if (t <= 0 || t >= 1) continue;
          expect(Math.hypot(r.x - a.x - t * dx, r.y - a.y - t * dy), `clearance-${i}/${r.id}`).toBeGreaterThan(10);
        }
      }
    }
  });

  it('同种子重现且不由旧地图档位决定；各规模、纵深与五座皇城均出现', () => {
    const sizes = new Set<number>();
    const depths = new Set<number>();
    const names = new Set<string>();
    for (let i = 0; i < 256; i++) {
      const seed = `world-${i}`;
      const map = generateWorldMapFromData(seed, 'small', 'yu', 1);
      if (!i) expect(map).toEqual(generateWorldMapFromData(seed, 'large', 'yu', 1));
      const layers = layersOf(map);
      const L = layers.length - 1;
      const cities = Object.values(map.cities);
      const n = cities.length;
      sizes.add(n);
      depths.add(L);
      names.add(map.cities[map.luoyangCityId].name);
      expect(layers.flat().length, seed).toBe(n);
      expect(layers.slice(1, L).every(row => row.length >= 2)).toBe(true);
      expect(layers[1].map(c => c.tier).sort()).toEqual([1, 1, 2]);
      const [wood, grain, ore] = layers[1].sort((a, b) => a.y - b.y);
      expect(Math.min(wood.production.forestPct, grain.production.fertilityPct, ore.production.orePct)).toBeGreaterThanOrEqual(120);
      expect(layers[2].map(c => c.tier)).toEqual([3, 3]);
      expect(layers[3].map(c => c.tier)).toEqual([4, 4, 4]);
      expect(new Set(layers[3].map(c => c.biome)).size).toBe(3);
      for (const pass of layers[3]) {
        expect(layers[4].some(c => c.biome === pass.biome && map.roads.some(r => r.from === pass.id && r.to === c.id))).toBe(true);
      }
      for (const layer of [L - 2, L - 3]) expect(layers[layer].filter(c => c.tier === 7 && c.kind === 'famous')).toHaveLength(3);
      expect(layers[L - 1].map(c => c.tier)).toEqual([9, 9, 9]);
      expect(layers[L].map(c => c.id)).toEqual([map.luoyangCityId]);
      const outer = layers.flatMap(row => row.filter(c => c.kind === 'outer').map(c => c.tier).sort());
      expect(outer).toEqual([5, 6, 8].flatMap((tier, k) => Array(Math.ceil((n - 19 - k) / 3)).fill(tier)));
      expect(new Set(cities.map(c => c.name)).size).toBe(n);
      expect(cities.every(c => c.revealed && !c.wildGeneralId && !c.zoneAffixes)).toBe(true);
      const famous = cities.filter(c => c.kind === 'famous');
      expect(famous.map(c => c.famousAffixId).sort()).toEqual(Object.keys(FAMOUS_AFFIXES).sort());
      for (const c of famous) expect(FAMOUS_AFFIXES[c.famousAffixId!].name.split('（')[0].split(' / ')).toContain(c.name);
      expect(new Set(map.roads.map(r => [r.from, r.to].sort().join(':'))).size).toBe(map.roads.length);
      expect(map.roads.every(r => r.from !== r.to && map.cities[r.from] && map.cities[r.to])).toBe(true);
      expect(cities.every(c => {
        const degree = getNeighborCities(map.cities, map.roads, c.id).length;
        return degree >= 2 && degree <= 4;
      }), seed).toBe(true);
    }
    expect([...sizes].sort()).toEqual(Array.from({ length: 33 }, (_, i) => i + 32));
    expect([...depths].sort((a, b) => a - b)).toEqual([9, 10, 11, 12, 13]);
    expect(names).toEqual(new Set(['长安', '洛阳', '临安', '开封', '咸阳']));
  });

  it('每条道路映射独立三格路口，皇城三路来自不同名城', () => {
    for (let i = 0; i < 12; i++) {
      const map = generateWorldMapFromData(`port-${i}`, 'medium', 'yi', 1);
      for (const c of Object.values(map.cities)) {
        const neighbors = getNeighborCities(map.cities, map.roads, c.id);
        const { cols, rows } = getGridSize(c.kind === 'luoyang');
        const entries = buildCityEntrances(c, neighbors, cols, rows);
        expect(entries.map(e => e.fromCityId).sort()).toEqual(neighbors.map(n => n.id));
        expect(new Set(entries.flatMap(e => e.tiles.map(t => `${t.col}:${t.row}`))).size).toBe(3 * neighbors.length);
        if (c.kind === 'luoyang') {
          expect([cols, rows]).toEqual([32, 22]);
          expect(neighbors.map(n => n.tier)).toEqual([9, 9, 9]);
          expect(new Set(entries.map(e => e.edge)).size).toBe(3);
        }
      }
    }
  });
});

describe('M5 战区与试炼', () => {
  it('按最大余数分队、兵阶交替，周目仅增兵和攻防，04 §四.6 不封顶', () => {
    for (let i = 0; i < 16; i++) {
      const roll = (r: number) => generateWorldMapFromData(`guard-${i}`, 'medium', 'yu', r);
      const base = roll(1);
      const high = roll(10);
      if (!i) {
        const late = roll(999);
        expect(late.roads).toEqual(high.roads);
        expect(late.cities[late.luoyangCityId].garrisonUnits[0].count).toBe(4500 + 675 * 998);
      }
      for (const c of Object.values(high.cities).filter(c => c.tier)) {
        const row = NEUTRAL_TIERS[c.tier - 1];
        const biome = BIOMES[c.biome];
        const bonus = c.tier === 1 ? undefined : biome;
        const teams = c.garrisonUnits;
        const steps = 9 * Math.max(0, c.tier - 3);
        const count = Math.round(row.troopsPerTeam * (bonus?.troopsPerTeamMult ?? 1));
        expect(teams).toHaveLength(Math.round(row.teamCount * (bonus?.extraTroopCountMult ?? 1)));
        expect(teams[0].stats).toEqual({
          bravery: Math.round(row.monsterStats.bravery * (bonus?.monsterBraveryMult ?? 1)),
          toughness: Math.round(row.monsterStats.toughness * (bonus?.monsterToughnessMult ?? 1)),
          agility: Math.round(row.monsterStats.agility * (bonus?.monsterAgilityMult ?? 1)),
        });
        expect(teams[0].powerMultiplier).toBeCloseTo(1 + steps / 140);
        expect(teams.every((t, k) => t.skillId === null && !t.critBonusPct && !t.pierceBonusPct &&
          t.monsterLevel === row.monsterLevel && t.maxCount === Math.ceil(count * (140 + 3 * steps) / 140) &&
          t.troopTypeId.endsWith(`_${row.troopTiers[k % row.troopTiers.length]}`) &&
          t.troopTypeId === base.cities[c.id].garrisonUnits[k].troopTypeId && t.count === t.maxCount)).toBe(true);
        expect(c.cityDefenseBonusPct).toBe(row.cityDefenseBonusPct + (c.tier === 10 ? 0 : bonus?.extraDefensePct ?? 0));
        const quotas = Object.entries(biome.troopWeights).map(([type, weight]) => {
          const exact = Math.round(weight * teams.length * 100);
          const got = teams.filter(t => t.troopTypeId.startsWith(type)).length;
          expect([Math.floor(exact / 100), Math.ceil(exact / 100)]).toContain(got);
          return { up: got > Math.floor(exact / 100), remainder: exact % 100 };
        });
        for (const q of quotas.filter(q => q.up)) expect(quotas.every(p => p.up || p.remainder <= q.remainder)).toBe(true);
      }
    }
  });

  it('每行独立抽签，挂点互斥、不占道路、不随周目改变', () => {
    const options = [['G28'], ['G31', 'G06'], ['G02', 'G33'], ['G32', 'G34'], ['G01', 'G35'], ['G08']];
    const seen = new Set<string>();
    for (let i = 0; i < 32; i++) {
      const map = generateWorldMapFromData(`quest-${i}`, 'small', 'yu', 1);
      const nodes = Object.values(map.secretRealms);
      expect(nodes.map(r => r.id)).toEqual(['julu', 'guandu', 'hulao', 'changban', 'bazhentu', 'chibi']);
      expect(nodes.map(r => r.tier)).toEqual([2, 4, 7, 7, 9, 9]);
      expect(new Set(nodes.map(r => r.adjacentCityId)).size).toBe(6);
      expect(nodes.map(r => r.rewardText)).toEqual(['初级转职书×1', '保护券×1', '高级转职书×1', '紫装×1', '随机神兽紫装×1', '保护券×3']);
      nodes.forEach((r, k) => {
        expect(options[k]).toContain(r.trialGeneralId);
        seen.add(r.trialGeneralId!);
        expect(map.cities[r.adjacentCityId].tier).toBe(r.tier);
        expect([r.unlocked, r.clearedCount, r.attempts, r.remainingHighDrops]).toEqual([false, 0, 0, 0]);
        expect(Object.values(map.cities).every(c => Math.hypot(r.x - c.x, r.y - c.y) >= 30)).toBe(true);
      });
      if (!i) expect(map.secretRealms).toEqual(generateWorldMapFromData(`quest-${i}`, 'small', 'yu', 11).secretRealms);
    }
    expect(seen).toEqual(new Set(options.flat()));
  });
});

describe('M5 野城休整', () => {
  it('交战与占领不补；脱战后逐队恢复，含全灭队且不篡改历史快照', () => {
    const { cities } = generateWorldMapFromData('recover', 'small', 'yu', 1);
    const city = Object.values(cities).find(c => c.tier === 1)!;
    const session = createCityBattleSession({ id: 'fight', city, neighbors: [], day: 1, rngState: 42 });
    const [lost, wounded] = city.garrisonUnits;
    lost.count = 0;
    wounded.count--;
    expect(recoverDamagedNeutralCities(cities, { [city.id]: session })).toBe(0);
    expect(lost.count).toBe(0);
    city.lastBattleSnapshot = {
      cityId: city.id, cityName: city.name, biome: city.biome, cols: 24, rows: 16,
      cityDefenseBonusPct: city.cityDefenseBonusPct, recordedDay: 2, totalRounds: 4,
      outcome: 'retreated', entrances: [], survivingDefenders: [], totalRemainingTroops: 0,
    };
    const history = structuredClone(city.lastBattleSnapshot);
    expect(recoverDamagedNeutralCities(cities, {})).toBe(1);
    expect(lost.count).toBe(Math.ceil(lost.maxCount * 0.06));
    expect(wounded.count).toBe(wounded.maxCount);
    expect(city.lastBattleSnapshot).toEqual(history);
    city.owner = 'player';
    expect(recoverDamagedNeutralCities(cities)).toBe(0);
  });
});
