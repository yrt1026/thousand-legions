import {
  ENTRANCE_WIDTH,
  LUOYANG_GRID_COLS,
  LUOYANG_GRID_ROWS,
  STANDARD_GRID_COLS,
  STANDARD_GRID_ROWS,
  type BattleEntranceZone,
  type EntranceEdge,
  type GridPos,
} from '../../types/combat';
import type { SkillTargetPattern } from '../../types/config';
import type { Values } from '../../m1/params';
import type { CityState } from '../../types/state';

export {
  STANDARD_GRID_COLS,
  STANDARD_GRID_ROWS,
  LUOYANG_GRID_COLS,
  LUOYANG_GRID_ROWS,
  ENTRANCE_WIDTH,
};

export interface GridCityCoord {
  id: string;
  name: string;
  x: number;
  y: number;
}

const EDGE_LABELS: Record<EntranceEdge, string> = {
  north: '北口',
  south: '南口',
  west: '西口',
  east: '东口',
};

const EDGE_ORDER: readonly EntranceEdge[] = ['west', 'south', 'east', 'north'];

const ORTHO_DIRS: readonly GridPos[] = [
  { col: 1, row: 0 },
  { col: -1, row: 0 },
  { col: 0, row: 1 },
  { col: 0, row: -1 },
];

export function getGridSize(isLuoyang: boolean, v?: Values): { cols: number; rows: number } {
  const key = isLuoyang ? 'combat.luoyang.' : 'combat.standard.';
  return {
    cols: v?.[key+'cols'] ?? (isLuoyang ? LUOYANG_GRID_COLS : STANDARD_GRID_COLS),
    rows: v?.[key+'rows'] ?? (isLuoyang ? LUOYANG_GRID_ROWS : STANDARD_GRID_ROWS),
  };
}

export function isInside(pos: GridPos, cols: number, rows: number): boolean {
  return pos.col >= 0 && pos.col < cols && pos.row >= 0 && pos.row < rows;
}

export function posKey(pos: GridPos): string {
  return `${pos.col},${pos.row}`;
}

export function samePos(a: GridPos, b: GridPos): boolean {
  return a.col === b.col && a.row === b.row;
}

export function chebyshevDist(a: GridPos, b: GridPos): number {
  return Math.max(Math.abs(a.col - b.col), Math.abs(a.row - b.row));
}

export function manhattanDist(a: GridPos, b: GridPos): number {
  return Math.abs(a.col - b.col) + Math.abs(a.row - b.row);
}

function classifyEdge(dx: number, dy: number): EntranceEdge {
  if (Math.abs(dx) >= Math.abs(dy)) {
    return dx >= 0 ? 'east' : 'west';
  }
  return dy >= 0 ? 'south' : 'north';
}

function edgeCapacity(edge: EntranceEdge, cols: number, rows: number, width: number): number {
  const length = edge === 'north' || edge === 'south' ? cols : rows;
  return Math.max(1, Math.floor(length / width));
}

function computeSlotStarts(count: number, length: number, width: number): number[] {
  if (count <= 0) return [];
  const totalNeeded = count * width;
  const maxStart = Math.max(0, length - width);

  // 若留出角落余量后仍放得下且可留间隔，优先缩进 1 格避开四角
  const needWithGaps = totalNeeded + (count - 1);
  const useMargin = length - 2 >= needWithGaps;
  const usableStart = useMargin ? 1 : 0;
  const usableEnd = useMargin ? length - 2 : length - 1;
  const usableSpan = usableEnd - usableStart + 1;

  if (totalNeeded > length) {
    // 极端兜底：仅在超多邻城挤占同边时发生，均匀夹逼到边界内
    const out: number[] = [];
    for (let i = 0; i < count; i++) {
      const t = count === 1 ? 0.5 : i / (count - 1);
      out.push(Math.round(t * maxStart));
    }
    return out;
  }

  const starts: number[] = [];
  if (count === 1) {
    starts.push(usableStart + Math.floor((usableSpan - width) / 2));
  } else {
    const gap = (usableSpan - totalNeeded) / (count + 1);
    for (let i = 0; i < count; i++) {
      const raw = usableStart + Math.round(gap * (i + 1) + i * width);
      starts.push(Math.max(0, Math.min(maxStart, raw)));
    }
  }

  // 左向右保证互不重叠
  for (let i = 1; i < starts.length; i++) {
    if (starts[i] < starts[i - 1] + width) {
      starts[i] = starts[i - 1] + width;
    }
  }
  // 若最末段越界，则右向左回推
  if (starts[starts.length - 1] > maxStart) {
    starts[starts.length - 1] = maxStart;
    for (let i = starts.length - 2; i >= 0; i--) {
      if (starts[i] > starts[i + 1] - width) {
        starts[i] = Math.max(0, starts[i + 1] - width);
      }
    }
  }

  return starts;
}

/**
 * 为目标城池的每个相邻城一对一生成宽 3 格（ENTRANCE_WIDTH）的战场边缘方向进场路口。
 * 按目标城 → 邻城世界坐标向量落入 north / south / west / east 边；同边多路口均匀错开且互不重叠。
 */
export function buildCityEntrances(
  targetCity: { id: string; x: number; y: number },
  neighbors: ReadonlyArray<GridCityCoord>,
  cols: number,
  rows: number,
  width = ENTRANCE_WIDTH,
  distribute = false,
): BattleEntranceZone[] {
  if (neighbors.length === 0) return [];

  const buckets: Record<EntranceEdge, Array<{ city: GridCityCoord; tangent: number }>> = {
    west: [],
    south: [],
    east: [],
    north: [],
  };

  const angle = (p:GridCityCoord) => Math.atan2(p.y-targetCity.y,p.x-targetCity.x);
  const sortedInput = neighbors.slice().sort((a, b) => (distribute ? angle(a)-angle(b) : 0) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

  for (const [index, neighbor] of sortedInput.entries()) {
    const dx = neighbor.x - targetCity.x;
    const dy = neighbor.y - targetCity.y;
    let edge = classifyEdge(dx, dy);
    if (distribute && sortedInput.length > 4) {
      // 依地理方位绕边一周，按路数均分，六路时相对两侧各有两个独立入口。
      const theta = angle(sortedInput[0]) + index * Math.PI * 2 / sortedInput.length;
      edge = classifyEdge(Math.cos(theta), Math.sin(theta));
    }

    // 极端情况下单边容量已满则分流到负载最低的边，确保不重叠
    if (buckets[edge].length >= (distribute ? 2 : edgeCapacity(edge, cols, rows, width))) {
      const candidate = EDGE_ORDER.slice().sort((a, b) => {
        const loadA = buckets[a].length / edgeCapacity(a, cols, rows, width);
        const loadB = buckets[b].length / edgeCapacity(b, cols, rows, width);
        return loadA - loadB;
      })[0];
      edge = candidate;
    }

    const tangent = edge === 'north' || edge === 'south' ? neighbor.x : neighbor.y;
    buckets[edge].push({ city: neighbor, tangent });
  }

  const zones: BattleEntranceZone[] = [];

  for (const edge of EDGE_ORDER) {
    const list = buckets[edge];
    if (list.length === 0) continue;

    list.sort((a, b) => {
      if (a.tangent !== b.tangent) return a.tangent - b.tangent;
      return a.city.id < b.city.id ? -1 : a.city.id > b.city.id ? 1 : 0;
    });

    const isHorizontal = edge === 'north' || edge === 'south';
    const length = isHorizontal ? cols : rows;
    const starts = distribute ? computeSlotStarts(list.length,length-2,width).map(n => n+1)
      : computeSlotStarts(list.length, length, width);

    for (let i = 0; i < list.length; i++) {
      const start = starts[i];
      const tiles: GridPos[] = [];
      for (let offset = 0; offset < width; offset++) {
        const coord = Math.max(0, Math.min(length - 1, start + offset));
        const pos: GridPos = isHorizontal
          ? { col: coord, row: edge === 'north' ? 0 : rows - 1 }
          : { col: edge === 'west' ? 0 : cols - 1, row: coord };
        if (isInside(pos, cols, rows)) {
          tiles.push(pos);
        }
      }
      const id = `${edge}_${i + 1}`;
      const label = list.length === 1 ? EDGE_LABELS[edge] : `${EDGE_LABELS[edge]}${i + 1}`;
      zones.push({
        id,
        label,
        fromCityId: list[i].city.id,
        fromCityName: list[i].city.name,
        edge,
        tiles,
      });
    }
  }

  return zones;
}

/** 预览不展开守军。正式入场只数尚存队伍，按战场距离逐圈、圈内行列序填满。 */
export function fieldLayout(city:CityState, neighbors:readonly GridCityCoord[], v:Values) {
  const summary = (city as CityState & {guards?:{teams:number}}).guards;
  const count = city.garrisonUnits.length ? city.garrisonUnits.reduce((n,g) => n + Number(g.count > 0),0)
    : city.owner === 'neutral' ? summary?.teams ?? 0 : 0;
  const width = v['combat.entranceWidth'] ?? ENTRANCE_WIDTH;
  const gap = v['combat.entryGap'] ?? 4;
  const radius = Math.max(0, Math.ceil((Math.sqrt(count)-1)/2));
  // 两个同边入口不占角格；最外一圈未满时，完整内圈也能从边缘直达。
  const center = Math.max(width+1, radius+gap);
  const cols = center*2+1, rows = cols;
  const entrances = buildCityEntrances(city,neighbors,cols,rows,width,true);
  // 入口预览与读档校验只需尺寸和入口。取阵位时按调用时的存活数生成本次独有的格子。
  let positions:GridPos[] | undefined;
  return {cols,rows,entrances,get positions() {
    return positions ??= guardPositions(count,center,radius);
  }};
}

function guardPositions(count:number, center:number, radius:number) {
  const positions:GridPos[] = [];
  for (let r = 0; r <= radius && positions.length < count; r++) {
    const lo = center-r, hi = center+r;
    for (let row = lo; row <= hi && positions.length < count; row++) {
      const stride = row === lo || row === hi ? 1 : 2*r;
      for (let col = lo; col <= hi && positions.length < count; col += stride) positions.push({row,col});
    }
  }
  return positions;
}

function parseBlockedMask(blocked: ReadonlySet<string>, cols: number, rows: number): Uint8Array {
  const mask = new Uint8Array(cols * rows);
  for (const key of blocked) {
    const commaIdx = key.indexOf(',');
    if (commaIdx <= 0) continue;
    const c = Number(key.slice(0, commaIdx));
    const r = Number(key.slice(commaIdx + 1));
    if (c >= 0 && c < cols && r >= 0 && r < rows) {
      mask[r * cols + c] = 1;
    }
  }
  return mask;
}

export interface OptimalMoveParams {
  /** 可选：输出搜索树中通向最终落点的最短路径（含起点）。 */
  path?: GridPos[];
  from: GridPos;
  targetPos: GridPos;
  effectiveMove: number;
  effectiveRange: number;
  blocked: ReadonlySet<string>;
  enemyPositions: ReadonlyArray<GridPos>;
  cols: number;
  rows: number;
}

function runMultiSourceReverseBfs(
  sources: number[],
  bfsDist: Int32Array,
  cols: number,
  rows: number,
): Int32Array {
  const total = cols * rows;
  const distToGoal = new Int32Array(total);
  distToGoal.fill(-1);
  const queue = new Int32Array(total);
  let head = 0;
  let tail = 0;

  for (let i = 0; i < sources.length; i++) {
    const s = sources[i];
    if (distToGoal[s] !== -1) continue;
    distToGoal[s] = 0;
    queue[tail++] = s;
  }

  while (head < tail) {
    const curIdx = queue[head++];
    const curD = distToGoal[curIdx];
    const curRow = Math.floor(curIdx / cols);
    const curCol = curIdx - curRow * cols;

    for (let i = 0; i < ORTHO_DIRS.length; i++) {
      const nc = curCol + ORTHO_DIRS[i].col;
      const nr = curRow + ORTHO_DIRS[i].row;
      if (nc < 0 || nc >= cols || nr < 0 || nr >= rows) continue;
      const nextIdx = nr * cols + nc;
      if (bfsDist[nextIdx] === -1 || distToGoal[nextIdx] !== -1) continue;
      distToGoal[nextIdx] = curD + 1;
      queue[tail++] = nextIdx;
    }
  }

  return distToGoal;
}

/**
 * 全兵种统一的纯数据驱动最优射程 BFS 走位算法（仅由 effectiveMove 与 effectiveRange 驱动）：
 * 1. 计算 effectiveMove 步数内所有 BFS 可达空格（含原地 steps = 0）：
 *    - 若存在可攻击目标格（dist(p, targetPos) <= effectiveRange），按严格字典序择优：
 *      (1) 最大化 dist(p, targetPos)（尽量停在最大射程边界上，被贴近时先拉远再开火）
 *      (2) 同等攻击距离下，最大化与场上所有存活敌方单位的最小距离（全局安全度优先）
 *      (3) 评分相同时，最小化移动步数 steps（原地 steps=0 优先，避免折返晃动）
 *      (4) 确定性破平：最大最小敌军曼哈顿距 → 最小对目标曼哈顿距 → 最小格子索引
 * 2. 若走满 effectiveMove 仍无任何格可攻击目标：
 *    - 沿可达最短路径朝目标推进最多 effectiveMove 格，停在最接近目标的位置。
 */
export function findOptimalCombatMove(params: OptimalMoveParams): GridPos {
  const { from, targetPos, blocked, enemyPositions, cols, rows } = params;
  const maxSteps = Math.max(0, Math.floor(params.effectiveMove));
  const safeRange = Math.max(1, Math.floor(params.effectiveRange));

  if (maxSteps <= 0 || !isInside(from, cols, rows)) {
    return { col: from.col, row: from.row };
  }

  const total = cols * rows;
  const blockedMask = parseBlockedMask(blocked, cols, rows);
  const startIdx = from.row * cols + from.col;
  blockedMask[startIdx] = 0;

  // 全图正交 4 邻域 BFS，求起点到所有可达空格的最短步数
  const previous = params.path ? new Int32Array(total) : null;
  const bfsDist = new Int32Array(total);
  bfsDist.fill(-1);
  const queue = new Int32Array(total);
  let head = 0;
  let tail = 0;

  bfsDist[startIdx] = 0;
  queue[tail++] = startIdx;

  while (head < tail) {
    const curIdx = queue[head++];
    const curDist = bfsDist[curIdx];
    const curRow = Math.floor(curIdx / cols);
    const curCol = curIdx - curRow * cols;

    for (let i = 0; i < ORTHO_DIRS.length; i++) {
      const nc = curCol + ORTHO_DIRS[i].col;
      const nr = curRow + ORTHO_DIRS[i].row;
      if (nc < 0 || nc >= cols || nr < 0 || nr >= rows) continue;
      const nextIdx = nr * cols + nc;
      if (bfsDist[nextIdx] !== -1 || blockedMask[nextIdx] === 1) continue;
      if (previous) previous[nextIdx] = curIdx;
      bfsDist[nextIdx] = curDist + 1;
      queue[tail++] = nextIdx;
    }
  }

  function destination(index: number) {
    const cell = (i: number) => ({ col: i % cols, row: Math.floor(i / cols) });
    if (params.path && previous) {
      for (let i = index; i !== startIdx; i = previous[i]) params.path.push(cell(i));
      params.path.push(cell(startIdx));
      params.path.reverse();
    }
    return cell(index);
  }

  // 分支 A：在 maxSteps 步内（含原地）寻找所有可攻击目标的可达格
  let bestAtkIdx = -1;
  let bestAtkDistToTarget = -1;
  let bestAtkMinEnemyCheb = -1;
  let bestAtkSteps = Number.POSITIVE_INFINITY;
  let bestAtkMinEnemyMan = -1;
  let bestAtkManToTarget = Number.POSITIVE_INFINITY;

  const hasEnemies = enemyPositions.length > 0;

  for (let idx = 0; idx < total; idx++) {
    const steps = bfsDist[idx];
    if (steps < 0 || steps > maxSteps) continue;

    const r = Math.floor(idx / cols);
    const c = idx - r * cols;
    const distToTarget = Math.max(Math.abs(c - targetPos.col), Math.abs(r - targetPos.row));
    if (distToTarget > safeRange) continue;

    const manToTarget = Math.abs(c - targetPos.col) + Math.abs(r - targetPos.row);
    let minEnemyCheb = distToTarget;
    let minEnemyMan = manToTarget;

    if (hasEnemies) {
      minEnemyCheb = Number.POSITIVE_INFINITY;
      minEnemyMan = Number.POSITIVE_INFINITY;
      for (let e = 0; e < enemyPositions.length; e++) {
        const ep = enemyPositions[e];
        const ec = Math.max(Math.abs(c - ep.col), Math.abs(r - ep.row));
        const em = Math.abs(c - ep.col) + Math.abs(r - ep.row);
        if (ec < minEnemyCheb) minEnemyCheb = ec;
        if (em < minEnemyMan) minEnemyMan = em;
      }
    }

    let isBetter = false;
    if (bestAtkIdx === -1) {
      isBetter = true;
    } else if (distToTarget !== bestAtkDistToTarget) {
      isBetter = distToTarget > bestAtkDistToTarget;
    } else if (minEnemyCheb !== bestAtkMinEnemyCheb) {
      isBetter = minEnemyCheb > bestAtkMinEnemyCheb;
    } else if (steps !== bestAtkSteps) {
      isBetter = steps < bestAtkSteps;
    } else if (minEnemyMan !== bestAtkMinEnemyMan) {
      isBetter = minEnemyMan > bestAtkMinEnemyMan;
    } else if (manToTarget !== bestAtkManToTarget) {
      isBetter = manToTarget < bestAtkManToTarget;
    } else {
      isBetter = idx < bestAtkIdx;
    }

    if (isBetter) {
      bestAtkIdx = idx;
      bestAtkDistToTarget = distToTarget;
      bestAtkMinEnemyCheb = minEnemyCheb;
      bestAtkSteps = steps;
      bestAtkMinEnemyMan = minEnemyMan;
      bestAtkManToTarget = manToTarget;
    }
  }

  if (bestAtkIdx !== -1) {
    return destination(bestAtkIdx);
  }

  // 分支 B：本回合走满 maxSteps 仍无法进入射程，沿最短可达路径向目标推进最多 maxSteps 格
  let minGoalSteps = Number.POSITIVE_INFINITY;
  for (let idx = 0; idx < total; idx++) {
    const d = bfsDist[idx];
    if (d < 0) continue;
    const r = Math.floor(idx / cols);
    const c = idx - r * cols;
    const cheb = Math.max(Math.abs(c - targetPos.col), Math.abs(r - targetPos.row));
    if (cheb <= safeRange && d < minGoalSteps) {
      minGoalSteps = d;
    }
  }

  const goalSources: number[] = [];
  let targetTotalSteps = minGoalSteps;

  if (Number.isFinite(minGoalSteps)) {
    for (let idx = 0; idx < total; idx++) {
      if (bfsDist[idx] !== minGoalSteps) continue;
      const r = Math.floor(idx / cols);
      const c = idx - r * cols;
      const cheb = Math.max(Math.abs(c - targetPos.col), Math.abs(r - targetPos.row));
      if (cheb <= safeRange) {
        goalSources.push(idx);
      }
    }
  } else {
    // 目标射程圈全被堵死时，退化为朝全图可达且最接近目标的格子推进
    let bestCheb = Number.POSITIVE_INFINITY;
    let bestMan = Number.POSITIVE_INFINITY;
    let bestD = Number.POSITIVE_INFINITY;
    for (let idx = 0; idx < total; idx++) {
      const d = bfsDist[idx];
      if (d < 0) continue;
      const r = Math.floor(idx / cols);
      const c = idx - r * cols;
      const cheb = Math.max(Math.abs(c - targetPos.col), Math.abs(r - targetPos.row));
      const man = Math.abs(c - targetPos.col) + Math.abs(r - targetPos.row);
      if (
        cheb < bestCheb ||
        (cheb === bestCheb && man < bestMan) ||
        (cheb === bestCheb && man === bestMan && d < bestD)
      ) {
        bestCheb = cheb;
        bestMan = man;
        bestD = d;
      }
    }
    if (!Number.isFinite(bestD) || bestD === 0) {
      return { col: from.col, row: from.row };
    }
    for (let idx = 0; idx < total; idx++) {
      if (bfsDist[idx] !== bestD) continue;
      const r = Math.floor(idx / cols);
      const c = idx - r * cols;
      const cheb = Math.max(Math.abs(c - targetPos.col), Math.abs(r - targetPos.row));
      const man = Math.abs(c - targetPos.col) + Math.abs(r - targetPos.row);
      if (cheb === bestCheb && man === bestMan) {
        goalSources.push(idx);
      }
    }
    if (bestD <= maxSteps) {
      return destination(goalSources[0]);
    }
    targetTotalSteps = bestD;
  }

  const distToGoal = runMultiSourceReverseBfs(goalSources, bfsDist, cols, rows);
  const stepCap = Math.min(maxSteps, targetTotalSteps);

  let bestStepIdx = startIdx;
  let bestStepCheb = Number.POSITIVE_INFINITY;
  let bestStepMan = Number.POSITIVE_INFINITY;

  for (let idx = 0; idx < total; idx++) {
    if (bfsDist[idx] !== stepCap || distToGoal[idx] < 0) continue;
    if (bfsDist[idx] + distToGoal[idx] !== targetTotalSteps) continue;
    const r = Math.floor(idx / cols);
    const c = idx - r * cols;
    const cheb = Math.max(Math.abs(c - targetPos.col), Math.abs(r - targetPos.row));
    const man = Math.abs(c - targetPos.col) + Math.abs(r - targetPos.row);
    if (
      cheb < bestStepCheb ||
      (cheb === bestStepCheb && man < bestStepMan) ||
      (cheb === bestStepCheb && man === bestStepMan && idx < bestStepIdx)
    ) {
      bestStepIdx = idx;
      bestStepCheb = cheb;
      bestStepMan = man;
    }
  }

  return destination(bestStepIdx);
}

/**
 * 兼容包装：委托给统一的最优最大射程 BFS 走位算法 findOptimalCombatMove。
 */
export function findNextStepToward(
  from: GridPos,
  targetPos: GridPos,
  range: number,
  blocked: ReadonlySet<string>,
  cols: number,
  rows: number,
  maxSteps: number
): GridPos {
  return findOptimalCombatMove({
    from,
    targetPos,
    effectiveMove: maxSteps,
    effectiveRange: range,
    blocked,
    enemyPositions: [targetPos],
    cols,
    rows,
  });
}

function dedupeInsideTiles(tiles: GridPos[], cols: number, rows: number): GridPos[] {
  const seen = new Set<string>();
  const out: GridPos[] = [];
  for (const t of tiles) {
    if (!isInside(t, cols, rows)) continue;
    const k = posKey(t);
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(t);
  }
  return out;
}

function squareTiles(center: GridPos, radius: number): GridPos[] {
  const out: GridPos[] = [];
  for (let dc = -radius; dc <= radius; dc++) {
    for (let dr = -radius; dr <= radius; dr++) {
      out.push({ col: center.col + dc, row: center.row + dr });
    }
  }
  return out;
}

function resolveFacing(casterPos: GridPos, targetPos: GridPos): { dx: number; dy: number } {
  const dc = targetPos.col - casterPos.col;
  const dr = targetPos.row - casterPos.row;
  if (dc === 0 && dr === 0) return { dx: 1, dy: 0 };
  if (Math.abs(dc) >= Math.abs(dr)) {
    return { dx: dc >= 0 ? 1 : -1, dy: 0 };
  }
  return { dx: 0, dy: dr >= 0 ? 1 : -1 };
}

function lineTiles(casterPos: GridPos, targetPos: GridPos, length: number): GridPos[] {
  const { dx, dy } = resolveFacing(casterPos, targetPos);
  const start = samePos(casterPos, targetPos)
    ? { col: casterPos.col + dx, row: casterPos.row + dy }
    : targetPos;
  const out: GridPos[] = [];
  for (let i = 0; i < length; i++) {
    out.push({ col: start.col + dx * i, row: start.row + dy * i });
  }
  return out;
}

function frontBoxTiles(
  casterPos: GridPos,
  targetPos: GridPos,
  depth: number,
  halfWidth: number
): GridPos[] {
  const { dx, dy } = resolveFacing(casterPos, targetPos);
  const px = -dy;
  const py = dx;
  const out: GridPos[] = [];
  for (let step = 1; step <= depth; step++) {
    for (let w = -halfWidth; w <= halfWidth; w++) {
      out.push({
        col: casterPos.col + dx * step + px * w,
        row: casterPos.row + dy * step + py * w,
      });
    }
  }
  return out;
}

function allGridTiles(cols: number, rows: number): GridPos[] {
  const out: GridPos[] = [];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      out.push({ col: c, row: r });
    }
  }
  return out;
}

/**
 * 覆盖全部 17 种 SkillTargetPattern 的大网格作用格计算（已去重并裁剪至边界内）。
 */
export function getAreaTiles(
  pattern: SkillTargetPattern,
  casterPos: GridPos,
  targetPos: GridPos,
  cols: number,
  rows: number, radius?: number,
): GridPos[] {
  switch (pattern) {
    case 'self_3x3':
      return dedupeInsideTiles(squareTiles(casterPos, radius ?? 1), cols, rows);
    case 'self_5x5':
      return dedupeInsideTiles(squareTiles(casterPos, radius ?? 2), cols, rows);
    case 'target_3x3':
    case 'ally_3x3':
      return dedupeInsideTiles(squareTiles(targetPos, radius ?? 1), cols, rows);
    case 'target_5x5':
    case 'ally_5x5':
      return dedupeInsideTiles(squareTiles(targetPos, radius ?? 2), cols, rows);
    case 'front_3x3':
      return dedupeInsideTiles(frontBoxTiles(casterPos, targetPos, 3, 1), cols, rows);
    case 'front_5x5':
      return dedupeInsideTiles(frontBoxTiles(casterPos, targetPos, 5, 2), cols, rows);
    case 'line_3':
      return dedupeInsideTiles(lineTiles(casterPos, targetPos, 3), cols, rows);
    case 'line_4':
      return dedupeInsideTiles(lineTiles(casterPos, targetPos, 4), cols, rows);
    case 'line_5':
      return dedupeInsideTiles(lineTiles(casterPos, targetPos, 5), cols, rows);
    case 'line_and_flank': {
      const { dx, dy } = resolveFacing(casterPos, targetPos);
      const px = -dy;
      const py = dx;
      const mainLine = lineTiles(casterPos, targetPos, 4);
      const flanks: GridPos[] = [];
      for (let i = 0; i < Math.min(2, mainLine.length); i++) {
        const pt = mainLine[i];
        flanks.push({ col: pt.col + px, row: pt.row + py });
        flanks.push({ col: pt.col - px, row: pt.row - py });
      }
      return dedupeInsideTiles([...mainLine, ...flanks], cols, rows);
    }
    case 'adjacent_multi':
      return dedupeInsideTiles(squareTiles(casterPos, radius ?? 1), cols, rows);
    case 'single':
      return dedupeInsideTiles([targetPos], cols, rows);
    case 'multi_random':
    case 'lowest_def_backline':
      return allGridTiles(cols, rows);
    case 'passive_self':
      return dedupeInsideTiles([casterPos], cols, rows);
  }
}

/**
 * 为画布特效提供技能作用中心格与半径（如 3×3 半径=1，5×5 半径=2）。
 */
export function getPatternAreaMeta(
  pattern: SkillTargetPattern,
  casterPos: GridPos,
  targetPos: GridPos,
  cols: number,
  rows: number, radius?: number,
): { areaCenter: GridPos; areaRadius: number } {
  const clampPos = (p: GridPos): GridPos => ({
    col: Math.max(0, Math.min(cols - 1, p.col)),
    row: Math.max(0, Math.min(rows - 1, p.row)),
  });

  switch (pattern) {
    case 'self_3x3':
      return { areaCenter: clampPos(casterPos), areaRadius: radius ?? 1 };
    case 'self_5x5':
      return { areaCenter: clampPos(casterPos), areaRadius: radius ?? 2 };
    case 'target_3x3':
    case 'ally_3x3':
      return { areaCenter: clampPos(targetPos), areaRadius: radius ?? 1 };
    case 'target_5x5':
    case 'ally_5x5':
      return { areaCenter: clampPos(targetPos), areaRadius: radius ?? 2 };
    case 'front_3x3': {
      const { dx, dy } = resolveFacing(casterPos, targetPos);
      return { areaCenter: clampPos({ col: casterPos.col + dx * 2, row: casterPos.row + dy * 2 }), areaRadius: radius ?? 1 };
    }
    case 'front_5x5': {
      const { dx, dy } = resolveFacing(casterPos, targetPos);
      return { areaCenter: clampPos({ col: casterPos.col + dx * 3, row: casterPos.row + dy * 3 }), areaRadius: radius ?? 2 };
    }
    case 'line_3':
      return { areaCenter: clampPos(targetPos), areaRadius: radius ?? 1 };
    case 'line_4':
    case 'line_5':
    case 'line_and_flank':
      return { areaCenter: clampPos(targetPos), areaRadius: radius ?? 2 };
    case 'adjacent_multi':
      return { areaCenter: clampPos(casterPos), areaRadius: radius ?? 1 };
    case 'single':
      return { areaCenter: clampPos(targetPos), areaRadius: 0 };
    case 'passive_self':
      return { areaCenter: clampPos(casterPos), areaRadius: 0 };
    case 'multi_random':
    case 'lowest_def_backline':
      return { areaCenter: clampPos(targetPos), areaRadius: radius ?? 2 };
  }
}
