import type { SeededRNG } from '../engine/rng';
import type { RoadEdge } from '../types/state';
import type { Param, Values } from './params';
import type { Campaign } from './types';

// 地图与掉落共用：基础分布保留全部合法取值，抽取时仅在当前上下限内归一。
export function integerWeights(p: Param): Param[] {
  const weightGroup = `${p.pair}.weight`;
  return Array.from({ length: p.max - p.min + 1 }, (_, i) => ({
    key: `${weightGroup}.${p.min + i}`, group: p.group, when: p.when,
    label: `${p.label.replace(/下限$/, '')} · ${p.min + i}${p.unit}抽取权重`,
    unit: '份', value: 1, min: 0, max: 1000, weightGroup, integer: false,
  }));
}

/** 仅允许已排除对象的动态池在剩余全零时等权兜底。 */
export function weightedIndex(rng: SeededRNG, weights: number[], fallback = false): number {
  const sum = weights.reduce((n, w) => n + w, 0);
  if (!sum && fallback && weights.length) return Math.floor(rng.next() * weights.length);
  // 不把随机数乘回极小总权重：次正规数舍入会丢失区间，甚至命中右端点。
  // 与总和同序累加，最后一个正权的累计概率必为 1，仍只消耗一次随机数。
  const roll = rng.next();
  let cumulative = 0;
  for (let i = 0; i < weights.length; i++) {
    if (weights[i] === 0) continue;
    cumulative += weights[i];
    if (roll < cumulative / sum) return i;
  }
  throw new Error('无可用抽取权重');
}

/** 固定池重复抽取。与 weightedIndex 同序求和、同序归一，零权仍跳过。
 * 不合并相同权重，也不省略单一正权池的随机数。 */
export function fixedRoll(weights: number[]) {
  const sum = weights.reduce((n, w) => n + w, 0);
  let cumulative = 0;
  const thresholds = weights.map(w => w === 0 ? 0 : (cumulative += w) / sum);
  return (rng: SeededRNG) => {
    const roll = rng.next();
    for (let i = 0; i < thresholds.length; i++) if (roll < thresholds[i]) return i;
    throw new Error('无可用抽取权重');
  };
}

export function integerRoll(read: (key: string) => number, key: string, consumeSingle = false) {
  const lo = read(`${key}.min`), hi = read(`${key}.max`);
  const weights = Array.from({ length: hi - lo + 1 }, (_, i) => read(`${key}.weight.${lo + i}`));
  return (rng: SeededRNG) => lo === hi && !consumeSingle ? lo : lo + weightedIndex(rng, weights);
}

export function oddsText(items: (number | string)[], weights: number[], fallback = false): string {
  const sum = weights.reduce((n, w) => n + w, 0);
  if (!items.length || !Number.isFinite(sum) || weights.some(w => w < 0) || (!sum && !fallback)) return '无有效分布';
  const parts: string[] = [];
  for (let i = 0; i < items.length; i++) {
    const first = i;
    while (i + 1 < items.length && typeof items[i] === 'number' && Number(items[i]) + 1 === items[i + 1] && weights[i] === weights[i + 1]) i++;
    const label = first === i ? items[i] : `${items[first]}～${items[i]}各`;
    const pct = sum ? weights[i] / sum * 100 : 100 / items.length;
    parts.push(`${label} ${Number(pct.toPrecision(6))}%`);
  }
  return (sum ? '' : '剩余全零，均匀兜底：') + parts.join('、');
}

export function integerPools(v: Values, ranges: Param[]) {
  const errors: string[] = [], odds: string[] = [];
  for (const p of ranges) {
    const lo = v[`${p.pair}.min`], hi = v[`${p.pair}.max`];
    if (!Number.isSafeInteger(lo) || !Number.isSafeInteger(hi) || lo < p.min || hi > p.max || lo > hi) continue;
    const label = p.label.replace(/下限$/, '');
    const items = Array.from({ length: hi - lo + 1 }, (_, i) => lo + i);
    const weights = items.map(i => v[`${p.pair}.weight.${i}`]);
    if (!weights.some(n => n > 0)) errors.push(`${label} ${lo}～${hi}${p.unit} 范围内须有正权重`);
    odds.push(`${label}（${p.unit}，区间外 0%）：${oddsText(items, weights)}`);
  }
  return { errors, odds };
}

/** 按百分比分布消费一次原随机流，兼容等概率抽取。 */
export function draw<T extends string | number>(rng: SeededRNG, v: Values, prefix: string, choices: readonly T[]): T {
  return choices[weightedIndex(rng, choices.map(id => v[`${prefix}.${id}`]))];
}

/** 读档已核对道路与分区；零出口的三级城也必须参与均摊校验。 */
export function validGateLinks(s:Campaign, neighbors:Map<string,Set<string>>):boolean {
  const cities = Object.values(s.cities), gates = cities.filter(c=>c.gate);
  const loads = new Map(cities.filter(c=>c.tier===3).map(c=>[c.id,0]));
  if (gates.length!==s.rules['map.gates'] || loads.size!==s.rules['map.inner.3']) return false;
  const destinations = new Map<string,string[]>();
  for (const g of gates) {
    let source:string|undefined;
    const outer:string[] = [];
    for (const id of neighbors.get(g.id) ?? []) {
      const c = s.cities[id];
      if (loads.has(id) && source===undefined) source=id;
      else if (c?.layer===5 && !c.gate && c.tier>=4 && c.tier<=6 && id!=='LY') outer.push(id);
      else return false;
    }
    if (source===undefined || !outer.length) return false;
    loads.set(source,loads.get(source)!+1);
    destinations.set(g.id,outer);
  }
  if (Math.max(...loads.values())-Math.min(...loads.values())>1) return false;

  // 每关须能分得一个互异落点。附加道路有交集时，不能贪心占掉别关的唯一选择。
  const assigned = new Map<string,string>();
  function reserve(gate:string, seen:Set<string>):boolean {
    for (const id of destinations.get(gate)!) {
      if (seen.has(id)) continue;
      seen.add(id);
      const other = assigned.get(id);
      if (other===undefined || reserve(other,seen)) {
        assigned.set(id,gate);
        return true;
      }
    }
    return false;
  }
  return gates.every(g=>reserve(g.id,new Set()));
}

type Site = { x:number; y:number; links:Set<Site>; id:string; layer:number };
const site = (x:number,y:number):Site => ({x,y,links:new Set(),id:'',layer:-1});
function link(a:Site,b:Site) { a.links.add(b); b.links.add(a); }

/** 验参和生成用同一副无随机骨架。先做相邻层的边覆盖，再补各点度数；
 * 位置、编号、额外道路均在可行解之上随机化，不会抽到无法接通的残局。 */
export function innerPlan(v:Values) {
  const min = v['map.roads.min'], max = v['map.roads.max'];
  const column = (x:number,n:number) => Array.from({length:n},(_,i)=>site(x,i));
  const home = site(0,0), first = column(1,v['map.inner.1']), second = column(2,v['map.inner.2']);
  const third = column(3,v['map.inner.3']), gates = column(4,v['map.gates']);
  if (first.length<min || first.length>max) return null;
  for (const a of first) link(home,a);
  function cover(left:Site[],right:Site[]) {
    for (let i=0; i<Math.max(left.length,right.length); i++) link(left[i%left.length],right[i%right.length]);
  }
  // 相邻两次轮转方向相反，余数优先给来路较少的城。三级城的实际编号和
  // 坐标在 layout 中分别洗牌，连多一关的是随机的，不会因重抽而超出容量。
  cover(first,second);
  cover([...second].reverse(),third);
  gates.forEach((g,i)=>link(g,third[third.length-1-i%third.length]));
  // 保证首关的上游和另一座二级城都可从两座首城合攻。即使单关、无可选
  // 道路，也有两条首城不同的出关路线，且不依赖外圈斜路凑合攻点。
  const origin = second.length-1-(third.length-1)%second.length;
  for (const i of [origin,(origin+1)%second.length]) {
    const b = second[i];
    if (first.filter(a=>b.links.has(a)).length<2) link(b,first[(i+1)%first.length]);
  }
  const inner = [...first,...second,...third];
  if (inner.some(a=>a.links.size>max)) return null;
  const candidates = (a:Site) => inner.filter(b=>a!==b && Math.abs(a.x-b.x)<=1 && !a.links.has(b) && b.links.size<max);
  // 只在至多 18 个普通城内搜索；优先补选择余量最小的城。
  function complete():boolean {
    let target:Site|undefined, choices:Site[] = [], slack = Infinity;
    for (const a of inner) {
      if (a.links.size>=min) continue;
      const options = candidates(a), left = options.length+a.links.size-min;
      if (left<0) return false;
      if (left<slack) { slack=left; target=a; choices=options; }
    }
    if (!target) return true;
    for (const b of choices.sort((b,c)=>b.links.size-c.links.size)) {
      link(target,b);
      if (complete()) return true;
      target.links.delete(b); b.links.delete(target);
    }
    return false;
  }
  return complete() ? {home,first,second,third,gates,inner} : null;
}

// 外圈正交骨架，长出的末列至少两城，去掉任一点仍连通；方格提供多处合攻。
export function layout(rng: SeededRNG, n: number, _length: number, v: Values,
  _legacyObserver?: (pool:number[], selected:number) => void) {
  const plan = innerPlan(v);
  if (!plan) throw new Error('内圈城数无法满足道路要求');
  const {home,first,second,third,gates,inner} = plan;
  const min = v['map.roads.min'], max = v['map.roads.max'];
  const outer = n-1-inner.length-gates.length;
  // 每关占用左边界 min-1 个独立落点，并为可能落在边界的 BOSS 多留一格。
  const landings = gates.length*(min-1);
  const rows = Math.max(landings+1,Math.round(Math.sqrt(outer / 1.6)));
  const extra = outer % rows;
  const grid = Array.from({length:rows}, (_,y) => {
    const length = Math.floor(outer/rows) + Number(y < extra) + (extra === 1 ? Number(y === 1) - Number(y === rows-1) : 0);
    return Array.from({length}, (_,x)=>site(x,y));
  });
  const sites = grid.flat();
  const ly = rng.fork('boss').pick(sites);
  for (const a of sites) {
    if (a.x) link(a,grid[a.y][a.x-1]);
    if (a.y) link(a,grid[a.y-1][a.x]);
  }
  const bank = grid.map(row=>row[0]).filter(a=>a!==ly);
  const start = rng.nextInt(0,bank.length-landings);
  rng.shuffle(gates).forEach((gate,i)=>{
    const offset = start+i*(min-1);
    const group = bank.slice(offset,offset+min-1);
    gate.y = rng.pick(group).y;
    for (const a of group) link(gate,a);
  });
  home.y = bank[start+Math.floor(landings/2)].y;
  for (const col of [first,second,third]) {
    const span = col.length+2, top = Math.max(0,Math.min(rows-span,home.y-Math.floor(span/2)));
    const positions = rng.shuffle(Array.from({length:span},(_,i)=>top+i));
    col.forEach((a,i)=>{ a.y=positions[i]; });
  }
  for (const a of rng.shuffle(inner)) {
    const options = inner.filter(b=>b!==a && Math.abs(a.x-b.x)<=1 && !a.links.has(b) && b.links.size<max);
    if (a.links.size<max && options.length && rng.chance(v['map.joint']/100)) link(a,rng.pick(options));
  }
  // 试调要求四路、上限五路时，边缘一圈可能已满，允许向更内层补路。
  // 坐标差互质时，两城之间不会穿过任何其他整点城池。
  function clearLine(a:Site,b:Site) {
    let dx = Math.abs(a.x-b.x), dy = Math.abs(a.y-b.y);
    while (dy) [dx,dy] = [dy,dx%dy];
    return dx === 1;
  }
  // 补路只取最近的可用点，等距保留原 sites 序，等价于稳定排序后逐个取用。
  // 每次新连的点才会增度，且已从后续候选排除；其他候选的资格不变。
  function nearest(a:Site, clear:boolean) {
    let best:Site|undefined, distance = Infinity;
    for (const b of sites) {
      const d = (a.x-b.x)**2 + (a.y-b.y)**2;
      if (d>=distance || b===a || b.links.size>=max || a.links.has(b)) continue;
      if (clear && !clearLine(a,b)) continue;
      best = b;
      distance = d;
    }
    return best;
  }
  for (const a of sites) while (a.links.size < min) {
    const b = nearest(a,true) ?? nearest(a,false);
    if (!b) break;
    link(a,b);
  }
  for (const a of rng.shuffle(sites)) {
    const b = grid[a.y][a.x+1], c = grid[a.y+1]?.[a.x], d = grid[a.y+1]?.[a.x+1];
    if (!d || a.links.has(d) || b.links.has(c) || !rng.chance(v['map.joint']/100)) continue;
    const [u,w] = rng.chance(v['map.diagonal']/100) ? [a,d] : [b,c];
    if (u.links.size < max && w.links.size < max) link(u,w);
  }
  for (const a of sites) a.x+=5;
  sites.push(home,...inner,...gates);
  const queue = [home];
  home.layer = 0;
  for (const a of queue) for (const b of a.links) if (b.layer < 0) {
    b.layer = a.layer+1;
    queue.push(b);
  }
  const layers:string[][] = [];
  let serial = 0;
  for (const a of new Set([home,...rng.shuffle(first),...rng.shuffle(second),...rng.shuffle(third),...queue])) {
    if (a === home || a === ly) a.id = a === home ? 'home' : 'LY';
    else a.id = ++serial <= 26 ? String.fromCharCode(64+serial) : `N${serial}`;
    (layers[a.layer] ??= []).push(a.id);
  }
  const roads:RoadEdge[] = [], distance = rng.fork('distance');
  for (const a of sites) for (const b of a.links) if (a.id < b.id) {
    const from = a.id, to = b.id;
    // 保留原图的路长数据，召唤不按路长计时。
    roads.push({id:`road_${from}_${to}`,from,to,baseDistance:distance.nextInt(2,5)});
  }
  const points = new Map(sites.map(({id,x,y}) => [id,{x,y}]));
  const ids = (col:Site[]) => col.map(a=>a.id);
  return {layers,roads,points,first:ids(first.slice(0,2)),exits:ids(second.slice(0,2)),gates:new Set(ids(gates))};
}
