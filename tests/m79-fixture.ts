import { SeededRNG } from '../src/engine/rng';
import { makeGear } from '../src/m1/gear';
import { recruit } from '../src/m1/economy';
import { startCampaign } from '../src/m1/world';
import type { Scheme } from '../src/m1/rules';
import type { Roster } from '../src/m1/roster';
import type { Campaign, EquipSlot } from '../src/m1/types';

/** 只预置目标候选；仍按实际报价逐笔招募，不足的资金须由调用方显式预置。 */
export function hire(s: Campaign, ...ids: string[]): void {
  for (const id of ids) {
    if (!Object.hasOwn(s.roster,id) || s.roster[id].tavern === false) {
      throw new Error(`不可招募的酒馆模板：${id}`);
    }
  }
  for (const id of ids) {
    const slots = s.tavern.slots;
    let index = slots.findIndex(slot => slot.id === id);
    if (index < 0) index = slots.findIndex(slot => !slot.locked);
    if (index < 0) throw new Error('没有未锁定的酒馆格可放置测试候选');
    const previous = slots[index];
    slots[index] = { id, locked:previous.locked };
    try {
      recruit(s,id,index);
    } catch (error) {
      slots[index] = previous;
      throw error;
    }
  }
}

/** 仅供定向回归；需登记时先 beginCampaign(startCampaign(...))，再 hire。 */
export function staffed(seed: string, ids: string[], scheme?: Scheme, source?: Roster): Campaign {
  const s = startCampaign(seed,scheme,source);
  hire(s,...ids);
  return s;
}

/** 显式预置背包装备；独立随机流，不作为开局赠品。 */
export function giveGear(s: Campaign, ...slots: EquipSlot[]): void {
  const ids = new Set(s.gear.map(item => item.id));
  let serial = 0;
  for (const slot of slots) {
    let id: string;
    do { id = `m79-fixture-${++serial}`; } while (ids.has(id));
    const rng = new SeededRNG(JSON.stringify([s.seed,id,slot]));
    s.gear.push(makeGear(rng,s.rules,0,id,'M7.9 定向测试预置',slot));
  }
}
