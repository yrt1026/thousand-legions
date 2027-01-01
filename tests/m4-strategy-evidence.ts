import { params as strategy } from '../src/m1/strategy.params';
import { params as combat } from '../src/m1/combat.params';

export const strategyTable = [...strategy, ...combat.filter(p => p.group === '军略')];

// M4_AUDIT=1 npm test -- tests/m4-strategy*.test.ts；每个 M4-G 行为一个独立 JSON 对象。
export function evidence(record: { key?: string; seed: string; [field: string]: unknown }) {
  if (!(process.env.M4_AUDIT || process.env.M4_STRATEGY_EVIDENCE)) return;
  const p = strategyTable.find(p => p.key === record.key);
  const path = p && `设置 → 数值调试 → 军略 → ${p.label}`;
  console.log('M4-G', JSON.stringify({ ...p, path, ...record }));
}
