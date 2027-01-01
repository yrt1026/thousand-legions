import { expect, it } from 'vitest';
import { projectTrial, trialFrom } from '../src/m1/debugSchemes';
import { equip } from '../src/m1/economy';
import { craft, enhance, socket, swapH } from '../src/m1/forgeActions';
import { addGem, confirmTrade, quoteTrade } from '../src/m1/market';
import { staffed } from './m79-fixture';
import { defaults, validateRules } from '../src/m1/rules';
import { decode, encode } from '../src/m1/saves';
import { dispatch, startCampaign } from '../src/m1/world';

const seed = 'M6-cap';
const start = () => staffed(seed, ['G31']);

it('当前进度与新局均在方案确认前拒绝不能精确存档的续掷结果，不扣款或推进打造序号', () => {
  const s = start(), before = encode(s);
  const values = { ...s.rules, 'gear.0.continue': 99.99999999999999 };
  const scheme = { name: '极端续掷', values };
  const why = /普通打造.*续掷.*安全整数/;
  expect(projectTrial(s, values).errors.join()).toMatch(why);
  expect(() => trialFrom(s, scheme)).toThrow(why);
  expect(() => startCampaign(seed, scheme)).toThrow(why);
  expect(encode(s)).toBe(before);
  expect(craft(s, 0, 1)[0]).toMatchObject({ id: 'forge_1', material: 1, base: { key: 'intellect', value: 4 } });
});

it.each([0, 1, 2, 3])('第 %i 行阶级仍安全、基础上限乘数放大后越界，也必须拒绝', row => {
  const values = { ...defaults(), [`gear.${row}.continue`]: 99.9999999999, 'gear.base.max': 10000 };
  expect(validateRules(values).join()).toMatch(/续掷.*基础值.*安全整数/);
});

it('高续掷且可精确表示时保留原抽样结果和随机进度，不设阶级上限', () => {
  const s = trialFrom(start(), { name: '高续掷', values: { ...defaults(), 'gear.0.continue': 99.99999 } });
  const [item] = craft(s, 0, 1);
  expect(item).toMatchObject({ material: 15808175, base: { key: 'intellect', value: 70076900 } });
  const copy = decode(encode(s));
  expect(copy.gear).toEqual([item]);
  expect(craft(copy, 0, 1)).toEqual(craft(s, 0, 1));
});

it('即使绕过方案入口，生成结果越界也不能提交打造账本', () => {
  const s = start();
  s.rules['gear.0.continue'] = 99.99999999999999;
  const before = structuredClone(s);
  expect(() => craft(s, 0, 1)).toThrow(/安全整数/);
  expect(s).toEqual(before);
});

const cheap = { 'forge.gemRatio': 1, 'market.gemRatio': 1 };
const highest = { ...cheap, 'forge.shopMax': 24 };
it('宝石价能精确计金也不代表带兵能存档，拒绝整份试调且不改原局', () => {
  const s = start(), before = encode(s);
  const values = { ...s.rules, ...highest, 'forge.gemGrowth': 10 };
  const scheme = { name: '高倍率统帅石', values };
  const why = /宝石.*带兵.*安全整数/;
  expect(projectTrial(s, values).errors.join()).toMatch(why);
  expect(() => trialFrom(s, scheme)).toThrow(why);
  expect(() => startCampaign(seed, scheme)).toThrow(why);
  expect(encode(s)).toBe(before);
});

it.each(['market.level.max', 'loot.normal.gemMax', 'loot.elite.gemMax', 'reward.1.gemLevel', 'reward.7.gemLevel'])('%s 同样校验宝石来源', key => {
  expect(validateRules({ ...defaults(), ...cheap, 'forge.gemGrowth': 10, [key]: 24 }).join()).toMatch(/宝石.*安全整数/);
});

it('单颗数值安全，四件同类镶满、叠加统帅比例后带兵溢出，拒绝该组合', () => {
  const values = { ...defaults(), ...cheap, 'forge.shopMax': 14, 'forge.gemGrowth': 10 };
  expect(validateRules(values).join()).toMatch(/带兵.*安全整数/);
  expect(validateRules({ ...values, 'growth.perLeadership': 1 })).toEqual([]);
});

function trialWithGem() {
  const s = trialFrom(start(), { name: '高等级', values: { ...defaults(), ...highest } });
  const [item] = craft(s, 0, 1);
  equip(s, 'G31', item.id);
  const gem = { key: 'leadership', level: 24 };
  confirmTrade(s, quoteTrade(s, { kind: 'regular', product: { kind: 'gem', ...gem }, count: 1 }));
  socket(s, item.id, 0, gem);
  return { s, gem };
}

it('二次试调降低在售等级不能掩盖已镶嵌的 24 级统帅石；预览与确认都拒绝且原档不变', () => {
  const { s } = trialWithGem();
  const before = encode(s);
  const changed = { ...s.rules, 'forge.shopMax': 6, 'forge.gemGrowth': 10 };
  expect(validateRules(changed, s.roster)).toEqual([]);
  const why = /宝石.*带兵.*安全整数/;
  expect(() => trialFrom(s, { name: '二次试调', values: changed })).toThrow(why);
  expect(projectTrial(s, changed).errors.join()).toMatch(why);
  expect(encode(s)).toBe(before);
});

it('可表示的高等级宝石保留原加成；打造、购买、穿戴、镶嵌后实际出征可存读', () => {
  const { s, gem } = trialWithGem();
  dispatch(s, 'A', [{ hero: 'G31', troop: 'archer_1', count: 500 }]);
  const copy = decode(encode(s));
  const unit = copy.battles.A.units.find(u => u.generalId === 'G31')!;
  expect(unit.stats.capacity).toBe(50 + 10 * (s.heroes.G31.leadership + 599027));
  expect(unit.initialCount).toBe(500);
  expect(copy.heroes.G31.status).toBe('battling');
  expect(copy.gear[0].sockets).toEqual([gem]);
});

it('合成或原库存可超出出售等级；危险镶嵌不拆旧石、不丢库存', () => {
  const s = trialFrom(start(), { name: '高倍率', values: { ...defaults(), 'forge.gemGrowth': 10 } });
  const [item] = craft(s, 0, 1);
  equip(s, 'G31', item.id);
  addGem(s, 'leadership', 1, 1);
  addGem(s, 'leadership', 16, 1);
  socket(s, item.id, 0, { key: 'leadership', level: 1 });
  const before = encode(s);
  expect(() => socket(s, item.id, 0, { key: 'leadership', level: 16 })).toThrow(/安全整数/);
  expect(encode(s)).toBe(before);
});

it('高阶基础值本身可存，但叠加统帅与带兵倍率后越界也要在方案阶段拒绝', () => {
  const values = { ...defaults(), 'gear.2.continue': 99.9999999999 };
  expect(validateRules(values).join()).toMatch(/带兵.*安全整数/);
});

it('旧装备强化和互换算出不能存档的属性时均整笔拒绝', () => {
  const s = start();
  const [a, b] = craft(s, 0, 2);
  a.base.value = 1_000_000_000_000;
  b.h = 1_000_000;
  s.rules['forge.jump.0.levels'] = b.h;
  for (let i = 1; i <= 3; i++) s.rules[`forge.jump.${i}.weight`] = 0;
  const before = structuredClone(s);
  expect(() => enhance(s, a.id, false, 5)).toThrow(/安全整数/);
  expect(() => swapH(s, a.id, b.id)).toThrow(/安全整数/);
  expect(s).toEqual(before);
});
