/**
 * 确定性伪随机数生成器（Mulberry32）
 * 零外部依赖，支持种子哈希、状态序列化/恢复与子种子派生。
 */

export function hashSeed(seed: string | number): number {
  const str = String(seed);
  let h = 2166136261 >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0) || 0x9e3779b9;
}

export class SeededRNG {
  private state: number;

  constructor(seed: string | number) {
    this.state = typeof seed === 'number' ? (seed >>> 0) || 0x9e3779b9 : hashSeed(seed);
  }

  static fromState(state: number): SeededRNG {
    const rng = new SeededRNG(1);
    rng.state = (state >>> 0) || 0x9e3779b9;
    return rng;
  }

  getState(): number {
    return this.state >>> 0;
  }

  /** 返回 [0, 1) 均匀分布浮点数 */
  next(): number {
    let t = (this.state += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  /** 返回 [min, max] 含端点整数 */
  nextInt(min: number, max: number): number {
    const lo = Math.ceil(Math.min(min, max));
    const hi = Math.floor(Math.max(min, max));
    if (lo === hi) return lo;
    return lo + Math.floor(this.next() * (hi - lo + 1));
  }

  /** 返回 [min, max) 均匀分布浮点数 */
  nextFloat(min: number, max: number): number {
    return min + this.next() * (max - min);
  }

  chance(probability: number): boolean {
    if (probability <= 0) return false;
    if (probability >= 1) return true;
    return this.next() < probability;
  }

  pick<T>(items: readonly T[]): T {
    if (items.length === 0) {
      throw new Error('SeededRNG.pick called with empty array');
    }
    return items[Math.floor(this.next() * items.length)];
  }

  shuffle<T>(items: readonly T[]): T[] {
    const copy = items.slice();
    for (let i = copy.length - 1; i > 0; i--) {
      const j = Math.floor(this.next() * (i + 1));
      const tmp = copy[i];
      copy[i] = copy[j];
      copy[j] = tmp;
    }
    return copy;
  }

  fork(label: string): SeededRNG {
    const combined = (this.state ^ hashSeed(label)) >>> 0;
    return SeededRNG.fromState(combined);
  }
}

export function generateRandomSeedString(): string {
  const prefixes = ['SANGUO', 'LUOYANG', 'JIUZHOU', 'CHIBI', 'GUANDU', 'TAOBA'];
  const p = prefixes[Math.floor(Math.random() * prefixes.length)];
  const n = Math.floor(100000 + Math.random() * 899999);
  return `${p}-${n}`;
}
