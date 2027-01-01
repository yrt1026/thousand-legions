import type { Param, Values } from './params';
import { goals } from './goals';

export type Track = 'supply' | 'power' | 'capacity' | 'saving' | 'talent' | 'budget';
export type Levels = Record<Track, number>;
export type Growth = { points: number; levels: Levels; goals?: string[] };
export type Bonus = { gold: number; troops: number; grain: number; power: number; capacity: number; saving: number; budget: number; talent: number };
export const tracks: Track[] = ['supply', 'power', 'capacity', 'saving', 'talent', 'budget'];
export const trackNames: Record<Track, string> = {
  supply: '初始军资', power: '全军强化', capacity: '扩军', saving: '节粮', talent: '求贤', budget: '筹备',
};
export const metaGroup = '霸业成长与筹备';
const grades = ['蓝', '紫', '橙', '红'];
const weights = [
  [[75,22,2,1], [60,34,5,1], [45,42,11,2]],
  [[62,28,8,2], [45,36,15,4], [30,39,23,8]],
  [[50,30,15,5], [30,35,25,10], [15,30,35,20]],
];
const prices = [2, 4];
const costKey = (k: Track, level: number) => `meta.${k}.${level}.cost`;
export const costAt = (k: Track, level: number, v: Values) => v[costKey(k, level)];

// 费用是每个可购买等级必有的行首。只认连续行，不按外部传入的最大下标分配内存。
export function capLevel(k: Track, v: Values): number {
  let end = 0;
  while (Object.hasOwn(v, costKey(k, end + 1))) end++;
  return end;
}

function param(key: string, label: string, value: number, unit: string, max: number, when: string): Param {
  return { key, label, value, unit, max, when, min: 0, integer: true, group: metaGroup };
}
const fixed = [
  param('prep.budget', '开局筹备 · 初始预算', 2, '点', 10000, '新局'),
  param('prep.price.蓝', '开局筹备 · 蓝将价格', 1, '点', 10000, '新局'),
  param('prep.price.紫', '开局筹备 · 紫将价格', 3, '点', 10000, '新局'),
];
for (const [slot, name, stat] of [
  ['weapon', '练兵刀', '勇武'], ['armor', '布甲', '坚韧'], ['boots', '竹简', '智谋'], ['mount', '驮马', '敏捷'],
]) {
  fixed.push(param(`prep.${slot}.cost`, `开局筹备 · ${name}价格`, 2, '点', 10000, '新局'),
    param(`prep.${slot}.value`, `开局筹备 · ${name}${stat}加成`, 4, '点', 100, '新局'));
}

function levelParams(k: Track, level: number): Param[] {
  const title = `${trackNames[k]} ${level} 级`;
  const row: Param[] = [];
  if (level) row.push(param(costKey(k, level), `${title} · 升级费用`, prices[level-1] ?? prices.at(-1)!, '霸业点', 10000, '下次购买'));
  function add(id: string, text: string, value: number, unit: string, max: number) {
    row.push(param(`meta.${k}.${level}.${id}`, `${title} · ${text}`, value, unit, max, '新局筹备'));
  }
  switch (k) {
    case 'supply':
      add('gold', '黄金增量', 100, '金', 1_000_000);
      add('troops', '预备兵增量', 300, '兵', 1_000_000);
      add('grain', '粮草增量', 5000, '粮', 1_000_000);
      break;
    case 'power': add('value', '五维各增加', 2, '点', 10000); break;
    case 'capacity': add('value', '带兵上限增量', 50, '兵', 10000); break;
    case 'saving': add('value', '战斗粮耗减免增量', 5, '百分点', 100); break;
    case 'budget': add('value', '开局预算增量', 1, '点', 10000); break;
    case 'talent':
      (weights[level] ?? weights.at(-1)!).forEach((stage, i) => {
        const weightGroup = `${title} · 酒馆阶段 ${i+1}`;
        grades.forEach((g, j) => row.push({
          ...param(`talent.${level}.${i+1}.${g}`, `${weightGroup} · ${g}品权重`, stage[j], '权重', 10000, '新抽选或刷新'),
          integer: false, weightGroup,
        }));
      });
  }
  return row;
}

export function metaParams(v?: Values): Param[] {
  const rows = fixed.slice();
  let fullCost = 0;
  for (const k of tracks) {
    const end = v ? capLevel(k, v) : prices.length;
    for (let i = k === 'talent' ? 0 : 1; i <= end; i++) rows.push(...levelParams(k, i));
    for (let i = 1; i <= end; i++) {
      const cost = v ? costAt(k,i,v) : prices[i-1];
      if (Number.isSafeInteger(cost) && cost > 0) fullCost += cost;
    }
  }
  // 费用和等级行可同时修改，按整套草案给校验器和编辑器相同的下界。
  rows.unshift({ ...param('meta.goal', '新手目标 · 每项教程点（须够六项全满）', 3, '霸业点', 10000, '新局'),
    min: Math.ceil(fullCost / goals.length) });
  return rows;
}

export function resizeTrack(v: Values, k: Track, delta: 1 | -1): Values {
  const end = capLevel(k, v);
  if (delta < 0 && !end) throw Error('等级上限不能低于零');
  const copy = { ...v };
  for (const p of levelParams(k, delta > 0 ? end + 1 : end)) {
    if (delta > 0) copy[p.key] = p.value;
    else delete copy[p.key];
  }
  return copy;
}

export function emptyGrowth(): Growth {
  return { points: 0, goals: [], levels: { supply: 0, power: 0, capacity: 0, saving: 0, talent: 0, budget: 0 } };
}
export function clampGrowth(g: Growth, v: Values): Growth {
  const levels = { ...g.levels };
  for (const k of tracks) levels[k] = Math.min(levels[k], capLevel(k, v));
  return { ...g, levels };
}

export function upgrade(g: Growth, k: Track, v: Values): Growth {
  if (!tracks.includes(k)) throw Error('未知成长项目');
  if (!Number.isSafeInteger(g?.points) || g.points < 0) throw Error('霸业点余额无效');
  if (tracks.some(t => !Number.isSafeInteger(g.levels?.[t]) || g.levels[t] < 0)) throw Error('成长等级无效');
  const level = g.levels[k] + 1;
  if (level > capLevel(k, v)) throw Error(`${trackNames[k]}已满级`);
  const cost = costAt(k, level, v);
  const row = levelParams(k, level);
  if (!Number.isSafeInteger(cost) || cost < 0 || cost > row[0].max) throw Error('升级费用无效');
  if (row.some(p => !Number.isFinite(v[p.key]) || v[p.key] < p.min || v[p.key] > p.max ||
    (p.integer && !Number.isSafeInteger(v[p.key])) || (p.weightGroup && !row.some(q => q.weightGroup === p.weightGroup && v[q.key] > 0)))) {
    throw Error(`${trackNames[k]}等级行不完整或数值无效`);
  }
  if (cost > g.points) throw Error(`霸业点不足，还差 ${cost - g.points} 点`);
  return { ...g, points: g.points - cost, levels: { ...g.levels, [k]: level } };
}

function increase(k: Exclude<Track, 'talent'>, level: number, v: Values, field = 'value', one = false) {
  if (!Number.isSafeInteger(level) || level < 0 || level > capLevel(k, v)) throw Error(`${trackNames[k]}等级无效`);
  let total = 0;
  for (let i = one ? Math.max(level, 1) : 1; i <= level; i++) total += v[`meta.${k}.${i}.${field}`];
  return total;
}
export function bonuses(levels: Levels, v: Values): Bonus {
  const supply = (field: string) => increase('supply', levels.supply, v, field);
  return {
    gold: supply('gold'), troops: supply('troops'), grain: supply('grain'),
    power: increase('power', levels.power, v), capacity: increase('capacity', levels.capacity, v),
    saving: increase('saving', levels.saving, v), budget: increase('budget', levels.budget, v), talent: levels.talent,
  };
}

function describe(k: Track, level: number, v: Values, one: boolean): string {
  if (k === 'talent') {
    const n = Math.min(level, capLevel(k, v));
    const stages = [1, 2, 3].map(i => grades.map(g => v[`talent.${n}.${i}.${g}`]).join('/'));
    return `蓝/紫/橙/红权重（按阶段）${stages.join(' · ')}`;
  }
  const amount = (field?: string) => increase(k, level, v, field, one);
  switch (k) {
    case 'supply': return `黄金 +${amount('gold')}、预备兵 +${amount('troops')}、粮草 +${amount('grain')}`;
    case 'power': return `每将五维各 +${amount()}`;
    case 'capacity': return `每将带兵上限 +${amount()}，不送兵`;
    case 'saving': return `战斗粮耗减免 +${amount()} 个百分点（合计上限 ${v['combat.savingCap']}%）`;
    case 'budget': return `开局预算 +${amount()} 点`;
  }
}
export const effectText = (k: Track, level: number, v: Values) => describe(k, level, v, false);
export const stepText = (k: Track, level: number, v: Values) => describe(k, level, v, true);
