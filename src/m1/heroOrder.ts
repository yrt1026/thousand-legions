import { slots } from './gear.params';
import type { Campaign, EquipSlot } from './types';

/** 从未调序的本局（含旧档）沿用原在册顺序；预览和列表只拿副本。 */
export function orderedHeroIds(s: Campaign): string[] {
  return s.heroOrder?.slice() ?? Object.keys(s.heroes);
}

function editableHero(s: Campaign, id: string) {
  if (s.outcome) throw new Error('本局已结束');
  if (s.cyclePending) throw new Error('请先完成周目选择');
  if (!Object.hasOwn(s.heroes,id)) throw new Error('该武将已不在册');
  return s.heroes[id];
}

export function moveHero(s: Campaign, id: string, rank: number): void {
  editableHero(s,id);
  const order = orderedHeroIds(s);
  if (!Number.isInteger(rank) || rank < 1 || rank > order.length) {
    throw new Error(`目标名次须为 1 至 ${order.length} 的整数`);
  }
  const from = order.indexOf(id);
  if (from < 0) throw new Error('该武将不在当前排序中');
  if (from === rank - 1) return;
  order.splice(from,1);
  order.splice(rank - 1,0,id);
  s.heroOrder = order;
}

export function slotLocked(s: Campaign, id: string, slot: EquipSlot): boolean {
  return s.heroes[id]?.slotLocks?.[slot] === true;
}

export function setSlotLock(s: Campaign, id: string, slot: EquipSlot, locked: boolean): void {
  const g = editableHero(s,id);
  if (!slots.includes(slot) || !Object.hasOwn(g.equipmentIds,slot)) throw new Error('无效装备槽');
  if (locked) {
    if (!g.equipmentIds[slot]) throw new Error('空槽不可锁定');
    (g.slotLocks ??= {})[slot] = true;
  } else if (g.slotLocks) {
    delete g.slotLocks[slot];
    if (!Object.keys(g.slotLocks).length) delete g.slotLocks;
  }
}
