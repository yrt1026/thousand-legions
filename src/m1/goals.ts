import type { Campaign } from './types';

// 兼容历史测试类型；本局里程碑只读写 goals，跨周目保留。
declare module './types' {
  interface Campaign {
    goalHistory?: string[];
  }
}

export const goals = [
  ['dispatch', '征战', '有效出征', '邻城 → 出征'],
  ['capture', '征战', '攻克城池', '击灭全城守军'],
  ['strategy', '征战', '选择军略', '首破后 → 军略'],
  ['recruit', '人事', '招募武将', '酒馆 → 招募'],
  ['xp', '人事', '分配共享经验', '武将 → 共享经验'],
  ['equip', '人事', '穿戴装备', '武将或背包 → 穿戴'],
  ['exchange', '军需', '手动兑换', '军需 → 兑换'],
  ['shop', '军需', '常驻商店购买', '商店 → 常驻'],
  ['refresh', '军需', '主动刷新神秘商店', '商店 → 神秘商店'],
  ['craft', '培养', '打造装备', '铁匠铺 → 打造'],
  ['enhance', '培养', '强化成功', '铁匠铺 → 强化'],
  ['socket', '培养', '镶嵌宝石', '铁匠铺 → 镶嵌'],
].map(([key, group, label, hint]) => ({ key, group, label, hint }));

export const goalName = (key: string) => goals.find(g => g.key === key)?.label;

/** 只在业务提交成功后调用。只记本局战绩。 */
export function mark(s: Campaign, key: string): boolean {
  if (s.outcome || !goalName(key) || s.goals?.includes(key)) return false;
  (s.goals ??= []).push(key);
  return true;
}
