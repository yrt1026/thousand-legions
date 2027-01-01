import { expect, it } from 'vitest';
import { buildWorld } from '../src/m1/worldMap';
import { fieldLayout, chebyshevDist, manhattanDist, posKey } from '../src/engine/combat/battleGrid';

it('14 中心向外同距行列序，六路入口分开，单队至万队均保留通路并按存活数收缩', () => {
  const {cities} = buildWorld('六路');
  const target = cities.LY, neighbors = Object.values(cities).slice(0,6);
  for (const n of [1,2,3,8,15,32,155,1000,10000,12000]) {
    target.garrisonUnits = Array.from({length:n+1}, (_,i) => ({count:i}) as typeof target.garrisonUnits[number]);
    const {cols,rows,positions,entrances} = fieldLayout(target,neighbors,{'combat.entranceWidth':3,'combat.entryGap':4});
    const center = {row:Math.floor(rows/2),col:Math.floor(cols/2)};
    expect(positions.length).toBe(n);
    expect(positions[0]).toEqual(center);
    expect(positions.every((p,i) => {
      if (!i) return true;
      const prev = positions[i-1];
      return (chebyshevDist(center,p)-chebyshevDist(center,prev) || p.row-prev.row || p.col-prev.col) > 0;
    })).toBe(true);
    expect(entrances).toHaveLength(6);
    expect(new Set(entrances.map(e => e.edge)).size).toBe(4);
    expect(new Set([...positions,...entrances.flatMap(e => e.tiles)].map(posKey)).size).toBe(n+18);
    for (const e of entrances) {
      const dist = Math.min(...e.tiles.map(a => Math.min(...positions.map(p => manhattanDist(a,p)))));
      expect(dist).toBeGreaterThanOrEqual(3);
      expect(dist).toBeLessThanOrEqual(6);
    }
  }
});
