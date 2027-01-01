import type { EquipSlot, FourStats } from '../types/config';
import { bonuses, capLevel, tracks, type Levels } from './meta';
import type { Values } from './params';
import type { Roster } from './roster';
import type { Gear, Preparation } from './types';

export const prepItems: { slot: EquipSlot; name: string; stat: keyof FourStats }[] = [
  { slot: 'weapon', name: '练兵刀', stat: 'bravery' },
  { slot: 'armor', name: '布甲', stat: 'toughness' },
  { slot: 'boots', name: '竹简', stat: 'intellect' },
  { slot: 'mount', name: '驮马', stat: 'agility' },
];

export function prepCost(p: Preparation, v: Values, r: Roster): number {
  return p.heroes.reduce((sum, id) => sum + v[`prep.price.${r[id].grade}`], 0)
    + p.items.reduce((sum, slot) => sum + v[`prep.${slot}.cost`], 0);
}

/** 预览和确认用同一组检查。试调若需截断等级，应在进入筹备前明确处理。 */
export function prepIssues(p: Preparation, levels: Levels, v: Values, r: Roster): string[] {
  if (!Array.isArray(p?.heroes) || !Array.isArray(p.items)) return ['筹备清单无效'];
  if (!levels || Object.keys(levels).length !== tracks.length || tracks.some(k =>
    !Number.isSafeInteger(levels[k]) || levels[k] < 0 || levels[k] > capLevel(k, v))) return ['霸业成长等级无效'];
  const errors: string[] = [];
  if (!p.heroes.length) errors.push('请至少选择一名武将');
  if (new Set(p.heroes).size !== p.heroes.length) errors.push('筹备武将不可重复');
  if (new Set(p.items).size !== p.items.length) errors.push('筹备装备不可重复');
  for (const id of p.heroes) {
    if (typeof id !== 'string' || !Object.hasOwn(r, id) || !r[id].prep || !r[id].grade || !['蓝', '紫'].includes(r[id].grade)) {
      errors.push('所选武将不在筹备池内');
      break;
    }
  }
  for (const slot of p.items) {
    if (!prepItems.some(item => item.slot === slot)) {
      errors.push('所选装备不在筹备池内');
      break;
    }
  }
  if (!errors.length) {
    const budget = v['prep.budget'] + bonuses(levels, v).budget;
    const cost = prepCost(p, v, r);
    if (cost > budget) errors.push(`筹备预算不足，还差 ${cost - budget} 点`);
  }
  return errors;
}

/** 固定配置不是首破掉落；不消耗随机位，不读取掉落表。 */
export function prepGear(items: EquipSlot[], v: Values): Gear[] {
  return items.map(slot => {
    const item = prepItems.find(entry => entry.slot === slot);
    if (!item) throw new Error('未知筹备装备');
    return {
      id: `prep-${slot}`, slot, name: item.name, city: 'home', material: 1, quality: 1,
      base: { key: item.stat, value: v[`prep.${slot}.value`] },
      normal: [{ key: `${item.stat}Pct`, value: v[`prep.${slot}.pct`] }], special: [],
      h: 0, sockets: [null], source: '开局筹备', locked: false,
    };
  });
}
