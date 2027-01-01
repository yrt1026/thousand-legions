import { expect, it } from 'vitest';
import { dismissHero, previewDismiss } from '../src/m1/dismiss';
import { allocateXP, equip, previewXP, recruit, unequip } from '../src/m1/economy';
import { moveHero, orderedHeroIds, setSlotLock, slotLocked } from '../src/m1/heroOrder';
import type { Campaign } from '../src/m1/types';
import { nextCycle } from '../src/m1/world';
import { staffed, hire as hireTarget, giveGear } from './m79-fixture';

const fresh = () => {
  const s=staffed('名次与部位锁',['G29','G31']);
  giveGear(s,'weapon','armor');
  return s;
};

function hire(s: Campaign) {
  s.wallet.gold = Math.max(s.wallet.gold, s.rules['start.gold']);
  hireTarget(s,'G29');
}

it('§31.4 默认按在册顺序；跨行插入不换号、不改底层顺序，升级和伤退不影响名次', () => {
  const s = fresh();
  hire(s);
  const original = ['G29','G31','G29#2'];
  expect(orderedHeroIds(s)).toEqual(original);
  orderedHeroIds(s).reverse();
  moveHero(s,'G29#2',1);
  expect(orderedHeroIds(s)).toEqual(['G29#2','G29','G31']);
  moveHero(s,'G29#2',3);
  expect(orderedHeroIds(s)).toEqual(original);
  moveHero(s,'G31',1);
  orderedHeroIds(s).pop();
  s.sharedXP = 100;
  allocateXP(s,previewXP(s,'G29#2',2));
  s.heroes.G31.status = 'injured';
  expect(orderedHeroIds(s)).toEqual(['G31','G29','G29#2']);
  expect(Object.keys(s.heroes)).toEqual(original);
  expect(s.heroes['G29#2'].level).toBe(2);
});

it('§31.3/4 非法名次、非在册个体、空位锁定均拒绝且不写入', () => {
  const s = fresh(), before = structuredClone(s);
  for (const rank of [0,-1,3,1.5,NaN,Infinity]) expect(() => moveHero(s,'G31',rank)).toThrow();
  expect(() => moveHero(s,'G29#2',1)).toThrow();
  expect(() => setSlotLock(s,'G29#2','weapon',true)).toThrow();
  expect(() => setSlotLock(s,'G29','weapon',true)).toThrow();
  expect(s).toStrictEqual(before);
});

it('§31.3 同名分锁；锁售不禁穿，换件保锁，移交只解原主空槽，卸空和手动解锁不留空记录', () => {
  const s = fresh(), [first,armor] = s.gear;
  hire(s);
  const second = { ...structuredClone(first), id:'second', locked:true };
  s.gear.push(second);
  equip(s,'G29',first.id);
  equip(s,'G29',armor.id);
  setSlotLock(s,'G29','weapon',true);
  setSlotLock(s,'G29','armor',true);
  equip(s,'G29',second.id);
  equip(s,'G29#2',first.id);
  expect(slotLocked(s,'G29','weapon')).toBe(true);
  expect(slotLocked(s,'G29#2','weapon')).toBe(false);
  setSlotLock(s,'G29#2','weapon',true);
  expect(() => equip(s,'G29#2',second.id)).toThrow(/确认/);
  expect(slotLocked(s,'G29','weapon')).toBe(true);
  equip(s,'G29#2',second.id,'G29');
  expect(s.heroes.G29.equipmentIds.weapon).toBeNull();
  expect(s.heroes.G29.slotLocks).toEqual({armor:true});
  expect(s.heroes['G29#2'].equipmentIds.weapon).toBe(second.id);
  expect(slotLocked(s,'G29#2','weapon')).toBe(true);
  unequip(s,'G29#2','weapon');
  expect(s.heroes['G29#2']).not.toHaveProperty('slotLocks');
  expect(second.locked).toBe(true);
  setSlotLock(s,'G29','armor',false);
  expect(s.heroes.G29).not.toHaveProperty('slotLocks');
  expect(s.heroes.G29.equipmentIds.armor).toBe(armor.id);
});

it('§31.3/4 终局、切图待选只读；跨周目保留名次和锁；解雇补位，新招排尾且不继承锁', () => {
  const s = fresh(), item = s.gear[0];
  moveHero(s,'G31',1);
  hire(s);
  equip(s,'G29',item.id);
  setSlotLock(s,'G29','weapon',true);
  s.cities.LY.owner = 'player';
  s.cities.LY.firstCleared = s.cyclePending = true;
  expect(() => moveHero(s,'G29',1)).toThrow(/周目/);
  expect(() => setSlotLock(s,'G29','weapon',false)).toThrow(/周目/);
  nextCycle(s);
  expect(orderedHeroIds(s)).toEqual(['G31','G29','G29#2']);
  expect(slotLocked(s,'G29','weapon')).toBe(true);
  // 留下的两人也要保持非默认次序，不能在解雇时重建整张榜。
  moveHero(s,'G29#2',1);
  moveHero(s,'G29',2);
  dismissHero(s,previewDismiss(s,'G29'));
  expect(orderedHeroIds(s)).toEqual(['G29#2','G31']);
  expect(s.dismissed.G29).not.toHaveProperty('slotLocks');
  hire(s);
  expect(orderedHeroIds(s)).toEqual(['G29#2','G31','G29#3']);
  equip(s,'G29#3',item.id);
  expect(slotLocked(s,'G29#3','weapon')).toBe(false);
  s.outcome = 'abandon';
  expect(() => moveHero(s,'G29#3',1)).toThrow(/结束/);
  expect(() => setSlotLock(s,'G29#3','weapon',true)).toThrow(/结束/);
  expect(orderedHeroIds(s)).toEqual(['G29#2','G31','G29#3']);
  expect(slotLocked(s,'G29#3','weapon')).toBe(false);
});
