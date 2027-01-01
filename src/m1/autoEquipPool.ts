import type { coreAxes } from './roster';
import type { Gear } from './types';

type Axes = ReturnType<typeof coreAxes>;
// 数字段按数值比较（#2 早于 #10，forge_2 早于 forge_10），不使用背包位置破平。
const numbers = new Intl.Collator('en', {numeric:true});
export const byId = (a:{id:string}, b:{id:string}) => numbers.compare(a.id,b.id) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

function score(item:Gear, axes:Axes) {
  const x = axes.some(k => k === item.base.key) ? item.base.value : 0;
  let p = 0;
  for (const a of item.normal) if (axes.some(k => `${k}Pct` === a.key)) p += a.value;
  const category = p ? (x ? 3 : 2) : (x ? 1 : 0);
  return {item,category,p,x};
}
type Score = ReturnType<typeof score>;
const compare = (a:Score,b:Score) => b.category - a.category || b.p - a.p || b.x - a.x ||
  b.item.quality - a.item.quality || b.item.material - a.item.material;
const ahead = (a:Score,b:Score) => (compare(a,b) || byId(a.item,b.item)) < 0;

// 同一偏好共享优先队列。只在首次查询时建堆；别人拿走的件到达堆顶才剔除。
class Ranking {
  private heap:Score[];
  constructor(private axes:Axes, items:Set<Gear>) {
    this.heap = Array.from(items, item => score(item,axes));
    for (let i = Math.floor(this.heap.length/2)-1; i >= 0; i--) this.down(i);
  }
  private down(i:number) {
    const h = this.heap;
    while (i*2+1 < h.length) {
      let child = i*2+1;
      if (child+1 < h.length && ahead(h[child+1],h[child])) child++;
      if (!ahead(h[child],h[i])) break;
      [h[i],h[child]] = [h[child],h[i]];
      i = child;
    }
  }
  add(item:Gear) {
    const h = this.heap, entry = score(item,this.axes);
    let i = h.length;
    while (i > 0) {
      const parent = Math.floor((i-1)/2);
      if (!ahead(entry,h[parent])) break;
      h[i] = h[parent];
      i = parent;
    }
    h[i] = entry;
  }
  best(items:Set<Gear>) {
    const h = this.heap;
    while (h.length && !items.has(h[0].item)) {
      const last = h.pop()!;
      if (h.length) { h[0] = last; this.down(0); }
    }
    return h[0];
  }
}

type Bucket = {quality:number; holes:number; items:Set<Gear>; rankings:Map<string,Ranking>};

/** 仅供一键与全员使用。按实际孔数分组，不假定试调档的高品质必有更多孔。 */
export function equipPool(idle:Gear[]) {
  const pool = new Map<Gear['slot'],Map<string,Bucket>>();
  function put(item:Gear) {
    const {slot,quality} = item, holes = item.sockets?.length ?? 0;
    const buckets = pool.get(slot) ?? new Map<string,Bucket>();
    const key = `${quality}:${holes}`;
    const bucket:Bucket = buckets.get(key) ?? {quality,holes,items:new Set(),rankings:new Map()};
    bucket.items.add(item);
    for (const ranking of bucket.rankings.values()) ranking.add(item);
    buckets.set(key,bucket);
    pool.set(slot,buckets);
  }
  idle.forEach(put);

  function take(slot:Gear['slot'], axes:Axes, original?:Gear):{incoming?:Gear;reason?:string} {
    const required = original?.sockets?.filter(Boolean).length ?? 0;
    const key = axes.join('+');
    let best:Score | undefined, source:Bucket | undefined;
    let downgrade = false, tooSmall = false;
    for (const bucket of pool.get(slot)?.values() ?? []) {
      if (!bucket.items.size) continue;
      if (original && required && bucket.quality < original.quality) { downgrade = true; continue; }
      if (bucket.holes < required) { tooSmall = true; continue; }
      let ranking = bucket.rankings.get(key);
      if (!ranking) {
        ranking = new Ranking(axes,bucket.items);
        bucket.rankings.set(key,ranking);
      }
      const candidate = ranking.best(bucket.items);
      if (!best || ahead(candidate,best)) { best = candidate; source = bucket; }
    }
    if (!best || !source) {
      const excluded = [downgrade && '原件有石不可降品',tooSmall && '新件孔位不足'].filter(Boolean);
      return {reason:excluded.join('、') || '无可用闲置件'};
    }
    if (original) {
      if (!best.category) return {reason:'未命中核心，仅可补空'};
      if (compare(best,score(original,axes)) >= 0) return {reason:'无更优组合，保留原件'};
    }
    source.items.delete(best.item);
    return {incoming:best.item};
  }
  return {take,put};
}

/** take 已保证原件所有石能放入新件。新件自带石的溢出数不会多于原件移走的石数。 */
export function inherit(original:Gear, incoming:Gear) {
  const gems = [...original.sockets ?? [],...incoming.sockets ?? []].filter(g => g !== null);
  let index = 0;
  function trained(item:Gear,h:number) {
    const copy = {...item};
    if (item.h !== undefined || h) copy.h = h;
    if (item.sockets) copy.sockets = item.sockets.map(() => gems[index++] ?? null);
    return copy;
  }
  const a = original.h ?? 0, b = incoming.h ?? 0;
  const proposed = trained(incoming,Math.max(a,b));
  const outgoing = trained(original,Math.min(a,b));
  return {proposed,outgoing};
}
