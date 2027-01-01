import type { CityState, RoadEdge } from '../../types/state';
import type { SeededRNG } from '../rng';

/** 每列为一层最短跳数。先留固定节点，再逐城分配；不因布点失败重掷 N、L。 */
export function rollLayerWidths(rng: SeededRNG, count: number, depth: number): number[] {
  const widths = [1, 3, 2, 3];
  for (let i = 4; i <= depth - 2; i++) {
    // 三关各有出口，倒数两层外环各留三个名城席位。
    widths.push(i === 4 || i >= depth - 3 ? 3 : 2);
  }
  widths.push(3, 1);
  const slots = widths.map((_, i) => i).slice(4, depth - 1);
  let free = count - widths.reduce((sum, n) => sum + n, 0);
  while (free-- > 0) {
    // 一个入口，最多三个出口。15 是 900 地图单位内仍能留足 60 间距的上限。
    const candidates = slots.filter(i => widths[i] < Math.min(15, widths[i - 1] * 3));
    widths[rng.pick(candidates)]++;
  }
  return widths;
}

/** 等分上一层入口给下一层，从北到南顺序连线，不交叉。 */
export function parentIndex(index: number, width: number, previousWidth: number): number {
  return Math.floor((index + 0.5) * previousWidth / width);
}

export function buildRoads(rng: SeededRNG, layers: CityState[][]): RoadEdge[] {
  const roads: RoadEdge[] = [];
  const degrees = new Map<CityState, number>();
  const degree = (c: CityState) => degrees.get(c) ?? 0;
  function link(a: CityState, b: CityState) {
    const d = Math.hypot(a.x - b.x, a.y - b.y);
    const baseDistance = Math.round(Math.min(5, Math.max(2, 1.8 + d / 75)) * 10) / 10;
    roads.push({
      id: `road_${a.id}_${b.id}`, from: a.id, to: b.id, baseDistance,
      ...(a.kind === 'pass' || b.kind === 'pass' ? { isPassGate: true } : {}),
    });
    degrees.set(a, degree(a) + 1);
    degrees.set(b, degree(b) + 1);
  }
  for (let i = 1; i < layers.length; i++) {
    const prev = layers[i - 1];
    const layer = layers[i];
    if (i === layers.length - 1) {
      for (const city of prev) link(city, layer[0]);
    } else {
      layer.forEach((city, j) => link(prev[parentIndex(j, layer.length, prev.length)], city));
    }
  }
  // 仅在收窄层可能出现度 1；这时每城最多一进一出，必能加与左右相邻的横路。
  for (const layer of layers) {
    for (let j = 1; j < layer.length; j++) {
      const a = layer[j - 1], b = layer[j];
      if (degree(a) === 4 || degree(b) === 4) continue;
      if (degree(a) < 2 || degree(b) < 2 || rng.chance(0.45)) link(a, b);
    }
  }
  return roads;
}
