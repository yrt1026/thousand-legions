import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { GearIcon } from '../src/m1/armoryInfo';
import { GearBag } from '../src/m1/Armory';
import { AutoEquip } from '../src/m1/AutoEquip';
import { confirmAutoEquip, previewAllEquip, previewAutoEquip } from '../src/m1/autoEquip';
import { trialFrom } from '../src/m1/debugSchemes';
import { dismissHero, previewDismiss } from '../src/m1/dismiss';
import { equip, finalFive, flags, snapshot, unequip } from '../src/m1/economy';
import { craft, enhance, forgeRoll, socket, swapH } from '../src/m1/forgeActions';
import { dropsFor, makeGear } from '../src/m1/gear';
import { bases, names, slots } from '../src/m1/gear.params';
import { setSlotLock } from '../src/m1/heroOrder';
import { addGem, confirmTrade, gearValue, quoteTrade, setLock, setPolicy } from '../src/m1/market';
import type { PanelProps } from '../src/m1/panelsShared';
import { PARAMETERS, validateRules, weightOdds } from '../src/m1/rules';
import { decode, encode } from '../src/m1/saves';
import { giveGear, hire, staffed } from './m79-fixture';

const order = ['weapon','armor','boots','mount','shoes'] as const;
const axes = ['bravery','intellect','toughness','agility'];

it('§34.2 默认五部位等权，随机与指定打造只相差一次部位抽取，原价计费', () => {
  const s = staffed('踏云',['G29']), gold = s.wallet.gold;
  const targeted = structuredClone(s), {rng} = forgeRoll(s,'craft');
  const [random] = craft(s,0,1);
  expect(random).toMatchObject({slot:'shoes',name:'踏云履'});
  expect(slots).toEqual(order);
  expect(names.shoes).toEqual(['行军靴','踏云履','疾风靴']);
  expect(bases.shoes).toEqual(axes);
  const odds = weightOdds(PARAMETERS,s.rules);
  for (const slot of order) expect(odds.get(`gear.slot.${slot}`)).toBe(20);
  for (const i of [0,1,2]) expect(odds.get(`gear.shoes.name.${i}`)).toBeCloseTo(100/3);
  for (const k of axes) expect(odds.get(`gear.shoes.base.${k}`)).toBe(25);
  // 同一序号下，第一个随机数属于第五部位；指定打造应直接用它抽第三个名字。
  expect(rng.next()).toBeGreaterThanOrEqual(.8);
  expect(random).toEqual(makeGear(rng,s.rules,0,'forge_1',random.source!,'shoes'));
  const [target] = craft(targeted,0,1,'shoes');
  expect(target).toMatchObject({slot:'shoes',name:'疾风靴'});
  expect(s.wallet.gold).toBe(gold - 30);
  expect(targeted.wallet.gold).toBe(gold - 60);
  expect([s.forgeSerial,targeted.forgeSerial]).toEqual([1,1]);
});

it('§34.2 试调部位、鞋名和基础属性独立生效；原商店批次不变，新批次、首破、打造共用新权重', () => {
  const s = staffed('试鞋',['G29']);
  const values: typeof s.rules = {...s.rules,'market.goods.gem':0,'market.goods.ticket':0};
  for (const slot of order) values[`gear.slot.${slot}`] = Number(slot==='shoes');
  for (const i of [0,1,2]) values[`gear.shoes.name.${i}`] = Number(i===2);
  for (const k of axes) values[`gear.shoes.base.${k}`] = Number(k==='intellect');
  const t = trialFrom(s,{name:'试鞋',values});
  expect(t.market).toEqual(s.market);
  confirmTrade(t,quoteTrade(t,{kind:'refresh'}));
  const shoe = {slot:'shoes',name:'疾风靴',base:{key:'intellect'}};
  for (const p of t.market!.slots) expect(p).toMatchObject({kind:'gear',item:shoe});
  const city = Object.values(t.cities).find(c => c.tier===1 && c.id!=='home')!;
  const drops = dropsFor(t.seed,city,t.rules);
  expect(drops).toHaveLength(t.rules['reward.1.draws']);
  expect(drops[0]).toMatchObject(shoe);
  expect(craft(t,0,1)[0]).toMatchObject(shoe);
  const changed = trialFrom(t,{name:'同名异属',values:{...values,'gear.shoes.base.intellect':0,'gear.shoes.base.agility':1}});
  expect(craft(changed,0,1,'shoes')[0]).toMatchObject({...shoe,base:{key:'agility'}});
  expect(validateRules({...values,'gear.shoes.base.intellect':0}).join()).toContain('gear.shoes.base');
  expect(decode(encode(t)).gear).toEqual(t.gear);
  expect(s.gear).toEqual([]);
});

it('§34.2 全军补空按原顺序追加鞋子，五件共同进入面板和出征快照，同名嗜血只生效一次', () => {
  const s = staffed('五件',['G29']), g = s.heroes.G29;
  giveGear(s,...order);
  const keys = ['bravery','toughness','leadership','agility','intellect'] as const;
  const expected = finalFive(s,g);
  s.gear.forEach((item,i) => {
    item.base = {key:keys[i],value:10+i};
    item.normal = [{key:'drain',value:1}];
    item.special = [{key:'blood',value:1}];
    expected[keys[i]] += 10+i;
  });
  const plan = previewAutoEquip(s);
  expect(plan.changes[0].slots.map(step=>step.slot)).toEqual(order);
  expect(plan.filled).toBe(5);
  const html = renderToStaticMarkup(createElement(AutoEquip,{s,plan,run:()=>false,finish:()=>{}}));
  expect(html).toContain('武器、铠甲、饰品、坐骑、鞋子');
  confirmAutoEquip(s,plan);
  expect(finalFive(s,g)).toEqual(expected);
  expect(snapshot(s,{hero:g.id,troop:'infantry_1',count:1})).toMatchObject(expected);
  expect(flags(s,g.id,false).mods).toMatchObject({drain:5,blood:1});
});

it('§34.2 鞋子独立锁位、锁售、强化互换与镶嵌可存读；解锁后全员配装转移培养，解雇返还原件', () => {
  const s = staffed('穿鞋',['G29']), g = s.heroes.G29;
  giveGear(s,'boots','shoes');
  const [jade,shoe] = s.gear;
  equip(s,g.id,jade.id); equip(s,g.id,shoe.id);
  setSlotLock(s,g.id,'shoes',true);
  setLock(s,shoe.id,true);
  enhance(s,jade.id,false,100);
  swapH(s,jade.id,shoe.id);
  const gem = {key:'bravery',level:1};
  addGem(s,gem.key,gem.level,1);
  socket(s,shoe.id,0,gem);
  const t = decode(encode(s));
  expect(t.heroes.G29).toMatchObject({equipmentIds:{boots:jade.id,shoes:shoe.id},slotLocks:{shoes:true}});
  expect(t.gear).toEqual(s.gear);
  const wrong = structuredClone(t);
  wrong.heroes.G29.equipmentIds.shoes = jade.id;
  expect(()=>encode(wrong)).toThrow(/穿戴/);
  const better = {...structuredClone(shoe),id:'better',locked:false,h:0,base:{key:'bravery' as const,value:1000},
    normal:[{key:'braveryPct' as const,value:100}],sockets:[null]};
  t.gear.push(better);
  expect(previewAutoEquip(t,g.id).count).toBe(0);
  expect(previewAllEquip(t).count).toBe(0);
  setSlotLock(t,g.id,'shoes',false);
  const plan = previewAutoEquip(t,g.id);
  expect(plan.changes[0].slots.at(-1)?.proposed).toMatchObject({id:better.id,h:shoe.h,sockets:[gem]});
  confirmAutoEquip(t,previewAllEquip(t));
  expect(t.heroes.G29.equipmentIds).toMatchObject({boots:jade.id,shoes:better.id});
  expect(t.gear[1]).toMatchObject({h:0,sockets:shoe.sockets!.map(()=>null),locked:true});
  const sale = {kind:'sell',ids:[shoe.id],gems:{}} as const;
  expect(quoteTrade(t,sale).count).toBe(0);
  setLock(t,shoe.id,false);
  expect(quoteTrade(t,sale).delta).toBe(gearValue(t.rules,shoe));
  confirmTrade(t,quoteTrade(t,sale));
  t.wallet.gold += 400;
  hire(t,'G31');
  const dismissal = previewDismiss(t,g.id);
  expect(dismissal.gear).toContainEqual(expect.objectContaining({id:better.id,h:shoe.h,sockets:[gem]}));
  dismissHero(t,dismissal);
  equip(t,'G31',better.id); unequip(t,'G31','shoes');
  expect(t.heroes.G31.equipmentIds.shoes).toBeNull();
  setPolicy(t,{battle:true,forge:true,keep:[],sell:[{slot:['shoes']}]});
  const [sold] = craft(t,0,1,'shoes');
  expect(sold.soldGold).toBe(gearValue(t.rules,sold));
});

it('§34.2 饰品用玉环，鞋子用战靴，不复用旧版槽名决定图标', () => {
  const icon = (slot:'boots'|'shoes') => renderToStaticMarkup(createElement(GearIcon,{slot}));
  expect(icon('boots')).toContain('/assets/items/equip_accessory.webp');
  expect(icon('shoes')).toContain('/assets/items/equip_boots.webp');
});

it('背包宝石按实际已提供的属性图展示，缺图保留属性名', () => {
  const s = staffed('玉石',['G29']);
  addGem(s,'bravery',1,1); addGem(s,'leadership',1,1);
  const props = {s,target:'',panel:'gear',rate:0,open(){},close(){},run(){return true;},speed(){}} as PanelProps;
  const html = renderToStaticMarkup(createElement(GearBag,props));
  expect(html).toContain('/assets/items/gem_bravery.webp');
  expect(html).toContain('统帅宝石');
  expect(html).toContain('/assets/items/gem_leadership.webp');
});
