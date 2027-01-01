import type { CityState, RoadEdge } from '../../types/state';

export interface MarchPathResult {
  path: string[];
  edges: RoadEdge[];
  totalBaseDistance: number;
}

/**
 * 返回与指定城池通过无向道路直接相连的相邻城池 ID 列表（去重且保持稳定顺序）。
 */
export function getCityNeighbors(roads: readonly RoadEdge[], cityId: string): string[] {
  const seen = new Set<string>();
  const neighbors: string[] = [];

  for (const edge of roads) {
    let neighborId: string | null = null;
    if (edge.from === cityId) {
      neighborId = edge.to;
    } else if (edge.to === cityId) {
      neighborId = edge.from;
    }

    if (neighborId !== null && neighborId !== cityId && !seen.has(neighborId)) {
      seen.add(neighborId);
      neighbors.push(neighborId);
    }
  }

  return neighbors;
}

/**
 * 返回与指定城池通过无向道路直接相连的全部相邻城池实体（去重，按 id 升序排列）。
 */
export function getNeighborCities(
  cities: Record<string, CityState>,
  roads: readonly RoadEdge[],
  cityId: string,
): CityState[] {
  return getCityNeighbors(roads, cityId)
    .filter((neighborId) => cities[neighborId] !== undefined)
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
    .map((neighborId) => cities[neighborId]);
}

/**
 * 在道路列表中查找连接两座城池的无向边。
 */
export function findRoadEdge(
  roads: readonly RoadEdge[],
  cityA: string,
  cityB: string,
): RoadEdge | undefined {
  return roads.find(
    (edge) =>
      (edge.from === cityA && edge.to === cityB) ||
      (edge.from === cityB && edge.to === cityA),
  );
}

/**
 * Dijkstra 最短路径寻路（按 totalBaseDistance 最小化）。
 *
 * 核心通行规则：
 * - 任意中间途经节点必须满足 `owner === 'player'`，严禁穿透未占野城直插后方。
 * - 终点 `targetCityId` 可以是己方城池，也可以是与己方领土（或起点）直接相邻的野城。
 */
export function findMarchPath(
  cities: Record<string, CityState>,
  roads: readonly RoadEdge[],
  fromCityId: string,
  targetCityId: string,
): MarchPathResult | null {
  if (!cities[fromCityId] || !cities[targetCityId]) {
    return null;
  }

  if (fromCityId === targetCityId) {
    return {
      path: [fromCityId],
      edges: [],
      totalBaseDistance: 0,
    };
  }

  // 构建邻接表（无向图）
  const adjacency = new Map<string, Array<{ to: string; edge: RoadEdge }>>();
  for (const edge of roads) {
    if (!cities[edge.from] || !cities[edge.to]) continue;

    let fromList = adjacency.get(edge.from);
    if (!fromList) {
      fromList = [];
      adjacency.set(edge.from, fromList);
    }
    fromList.push({ to: edge.to, edge });

    let toList = adjacency.get(edge.to);
    if (!toList) {
      toList = [];
      adjacency.set(edge.to, toList);
    }
    toList.push({ to: edge.from, edge });
  }

  const dist = new Map<string, number>();
  const prevCity = new Map<string, string>();
  const prevEdge = new Map<string, RoadEdge>();
  const visited = new Set<string>();
  const unvisited: string[] = [fromCityId];

  dist.set(fromCityId, 0);

  while (unvisited.length > 0) {
    // 城池规模 <= 80，线性挑选最小距离节点兼具确定性与零依赖
    let bestIdx = 0;
    let bestId = unvisited[0];
    let bestDist = dist.get(bestId) ?? Infinity;

    for (let i = 1; i < unvisited.length; i++) {
      const candidateId = unvisited[i];
      const candidateDist = dist.get(candidateId) ?? Infinity;
      if (
        candidateDist < bestDist ||
        (candidateDist === bestDist && candidateId < bestId)
      ) {
        bestIdx = i;
        bestId = candidateId;
        bestDist = candidateDist;
      }
    }

    unvisited.splice(bestIdx, 1);
    if (visited.has(bestId)) continue;
    visited.add(bestId);

    if (bestId === targetCityId) {
      break;
    }

    // 除起点外，只允许己方城池作为中间途经节点继续扩展
    if (bestId !== fromCityId && cities[bestId].owner !== 'player') {
      continue;
    }

    const outgoing = adjacency.get(bestId);
    if (!outgoing) continue;

    for (const { to, edge } of outgoing) {
      if (visited.has(to)) continue;

      // 中间节点必须是己方城池；只有目标终点允许为野城
      if (to !== targetCityId && cities[to].owner !== 'player') {
        continue;
      }

      const nextDist = bestDist + edge.baseDistance;
      const currentKnown = dist.get(to);
      if (currentKnown === undefined || nextDist < currentKnown) {
        dist.set(to, nextDist);
        prevCity.set(to, bestId);
        prevEdge.set(to, edge);
        if (!unvisited.includes(to)) {
          unvisited.push(to);
        }
      }
    }
  }

  const finalDistance = dist.get(targetCityId);
  if (finalDistance === undefined) {
    return null;
  }

  const path: string[] = [];
  const edges: RoadEdge[] = [];
  let cursor: string | undefined = targetCityId;

  while (cursor !== undefined) {
    path.push(cursor);
    if (cursor === fromCityId) break;
    const edge = prevEdge.get(cursor);
    if (edge) {
      edges.push(edge);
    }
    cursor = prevCity.get(cursor);
  }

  path.reverse();
  edges.reverse();

  return {
    path,
    edges,
    totalBaseDistance: Number(finalDistance.toFixed(4)),
  };
}

/**
 * 计算单条道路的行军天数。
 *
 * 公式：
 * `edge.baseDistance / (armyBaseSpeed * (1 + (from.traffic + to.traffic) / 2000 * 0.4) * (1 + speedBonusPct))`
 * 保底 >= 0.25 游戏日。
 *
 * @param speedBonusPct 小数倍率（例如 0.2 代表 +20% 移速）
 */
export function calculateEdgeMarchDays(
  edge: RoadEdge,
  fromCity: CityState,
  toCity: CityState,
  armyBaseSpeed: number,
  speedBonusPct: number,
): number {
  const safeSpeed = Math.max(0.01, armyBaseSpeed);
  const trafficSum = fromCity.domestic.traffic + toCity.domestic.traffic;
  const trafficMult = 1 + (trafficSum / 2000) * 0.4;
  const bonusMult = Math.max(0.05, 1 + speedBonusPct);
  const effectiveSpeed = safeSpeed * trafficMult * bonusMult;

  if (effectiveSpeed <= 0) {
    return 0.25;
  }

  const rawDays = edge.baseDistance / effectiveSpeed;
  return Math.max(0.25, rawDays);
}

/**
 * 占领城池后揭开该城池及其所有直接相邻城池的迷雾视野。
 * 返回本次新揭开视野（原本 revealed 为 false）的城池 ID 列表。
 */
export function revealAdjacentCities(
  cities: Record<string, CityState>,
  roads: readonly RoadEdge[],
  capturedCityId: string,
): string[] {
  const newlyRevealed: string[] = [];

  const captured = cities[capturedCityId];
  if (captured && !captured.revealed) {
    captured.revealed = true;
    newlyRevealed.push(capturedCityId);
  }

  const neighbors = getCityNeighbors(roads, capturedCityId);
  for (const neighborId of neighbors) {
    const neighbor = cities[neighborId];
    if (neighbor && !neighbor.revealed) {
      neighbor.revealed = true;
      newlyRevealed.push(neighborId);
    }
  }

  return newlyRevealed;
}
