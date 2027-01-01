import { levelPool } from './economy.params';
import { gemBonus, mods } from './gear';
import { attributes, colors, directTier, rowNames, slots } from './gear.params';
import type { Values } from './params';
import type { Gear } from './types';

type Axis = typeof attributes[number];
const strategies = { bravery:'勇冠三军', intellect:'运筹帷幄', toughness:'铁壁铜墙', agility:'兵贵神速', leadership:'韩信点兵' };

// 只取能直接获得且有正权的等级。合成不设顶，超出这些来源的实物在镶嵌前复核。
function gemLevels(v: Values) {
  const levels = { market: 0, 'loot.normal': 0, 'loot.elite': 0 };
  if (v['market.goods.gem'] > 0) {
    for (let g = v['market.level.min']; g <= v['market.level.max']; g++) {
      if (v[`market.level.weight.${g}`] > 0) levels.market = g;
    }
  }
  for (const key of ['loot.normal', 'loot.elite'] as const) {
    if (v[key+'.gemChance'] > 0) levels[key] = Math.max(0, ...levelPool(v, key).filter(g => v[`${key}.level.${g}`] > 0));
  }
  return (axis: Axis) => {
    let highest = v['forge.shopMax'];
    for (const [key, level] of Object.entries(levels)) {
      if (v[`${key}.gem.${axis}`] > 0) highest = Math.max(highest, level);
    }
    for (let i = 1; i <= 7; i++) {
      if (v[`reward.${i}.gems`] > 0 && v[`reward.${i}.gem.${axis}`] > 0) highest = Math.max(highest, v[`reward.${i}.gemLevel`]);
    }
    return highest;
  };
}

/** 各维单独取全部位的可叠加值；统帅还要经过出征带兵公式。仅在逐项校验通过后调用。 */
export function gearSafetyIssue(v: Values, held: Gear[] = []) {
  const level = gemLevels(v);
  const sockets = Math.max(1, ...colors.map((_, i) => v[`gear.sockets.${i+1}`]));
  const lines = Math.max(...colors.map((_, i) => v[`gear.normal.${i+1}`]));
  const base = Math.max(...rowNames.map((_, i) => directTier(v, i))) * v['gear.base.max'];
  // 国都与洛阳不发军略。按全部可选次数集中于同一五维计算，不限制实际选取。
  let picks = 0, cities = v['map.cities.max'] - 2;
  for (let need = v['strategy.first']; need <= cities; need += v['strategy.interval']) {
    cities -= need;
    picks += v['strategy.grant'];
  }
  // 只保留各部位的最大值，连续强化时不复制整包属性快照。
  const inventory = new Map(slots.map(slot => [slot, mods([])]));
  for (const item of held) {
    const max = inventory.get(item.slot)!, stats = mods([item], 0, v);
    for (const axis of attributes) {
      const key = `${axis}Pct` as const;
      max[axis] = Math.max(max[axis], stats[axis]);
      max[key] = Math.max(max[key], stats[key]);
    }
  }
  for (const axis of attributes) {
    const gem = gemBonus(axis, level(axis), v).value;
    const pctKey = `${axis}Pct` as const;
    const pct = v[`gear.${pctKey}.weight`] > 0 ? v[`gear.${pctKey}.max`] * lines : 0;
    const strategy = `strategy.${strategies[axis]}`;
    let total = 10000, percent = v[strategy] * picks ** v[strategy+'.exponent'];
    for (const [slot, max] of inventory) {
      const flat = (v[`gear.${slot}.base.${axis}`] > 0 ? base : 0) + gem * sockets;
      total += Math.max(flat, max[axis]);
      percent += Math.max(pct, max[pctKey]);
    }
    // 开局五维及带兵基础由各自参数限制为至多 10000。
    const stat = Math.floor(total * (100 + percent) / 100);
    const cap = axis === 'leadership' ? 10000 + stat * v['growth.perLeadership'] : 0;
    if (!Number.isSafeInteger(stat) || !Number.isSafeInteger(cap)) {
      return '装备基础值、宝石与加成叠加后，五维或带兵上限可能超出存档安全整数范围，请降低续掷概率、宝石倍率或相关加成';
    }
  }
}
