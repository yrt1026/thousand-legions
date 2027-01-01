import { priceFor, refreshTavern, toggleLock, quoteTavern, recheckTavern, onTavernClear } from '../src/m1/tavern';
import { dismissHero, previewDismiss } from '../src/m1/dismiss';
import { hirePrice } from '../src/m1/opening';
import { expect, test } from 'vitest';
import { checkDefeat, recruit } from '../src/m1/economy';
import { defaults, validateRules } from '../src/m1/rules';
import { startCampaign } from '../src/m1/world';

test('零将开局不带赠品或局外状态，首购无需先出征或筹备', () => {
  const s = startCampaign('柜台', { heroes:['G01'], items:['weapon'] }, { power:99 });
  expect(s.wallet).toEqual({gold:600,troops:2000,grain:30000});
  expect(s.heroes).toEqual({});
  expect(s.gear).toEqual([]);
  expect(s.hired).toEqual([]);
  for (const key of ['preparation','bonus','levels']) expect(s).not.toHaveProperty(key);
  checkDefeat(s);
  expect(s.outcome).toBeNull();
  expect(s.tavern.slots).toHaveLength(5);
  const id = s.tavern.slots[0].id!;
  s.wallet.gold=400;
  recruit(s,id,0);
  expect(s.hired).toEqual([id]);
  expect(s.heroes[id]).not.toHaveProperty('quality');
  expect(s.wallet.gold).toBe(200);
});

test('开局必须实际留出首购金、一兵及至少一种兵的首次行动用粮', () => {
  const v: Record<string,number> = {...defaults(),'start.gold':200,'start.troops':1,'start.grain':1};
  expect(validateRules(v)).toEqual([]);
  for (const key of ['start.gold','start.troops','start.grain']) {
    expect(validateRules({...v,[key]:v[key]-1}).join()).toMatch(/首购/);
  }
  for (const kind of ['infantry','archer','cavalry']) v[`troop.${kind}.grain`] = 101;
  expect(validateRules(v).join()).toMatch(/首购/);
  v['troop.archer.grain'] = 100;
  expect(validateRules(v)).toEqual([]);
});
test('按在册人数计价，锁人不锁价，同名解雇后不退款也不复用编号', () => {
  const v = defaults();
  for (const key of Object.keys(v)) if (key.startsWith('tavern.weight.')) v[key] = +(key === 'tavern.weight.G08');
  const s = startCampaign('同名',{name:'单一候选',values:v});
  expect(s.tavern.slots.map(x => x.id)).toEqual(Array(5).fill('G08'));
  toggleLock(s,1);
  const q = quoteTavern(s,'G08',1);
  expect(q).toMatchObject({price:200,nextPrice:400});
  recruit(s,'G08',0);
  expect(() => recheckTavern(s,q)).toThrow();
  expect(s.tavern.slots[1]).toEqual({id:'G08',locked:true});
  expect(priceFor(s,'G08')).toBe(400);
  recruit(s,'G08',1);
  expect(s.wallet.gold).toBe(0);
  expect(s.hired).toEqual(['G08','G08#2']);
  s.wallet.gold = 2000;
  recruit(s,'G08',2);
  s.heroes.G08.status = 'injured';
  s.heroes['G08#2'].status = 'battling';
  expect(priceFor(s,'G08')).toBe(800);
  dismissHero(s,previewDismiss(s,'G08#3'));
  expect(s.wallet.gold).toBe(1600);
  expect(priceFor(s,'G08')).toBe(400);
  recruit(s,'G08',3);
  expect(s.heroes['G08#4'].templateId).toBe('G08');
  expect(s.wallet.gold).toBe(1200);
  onTavernClear(s);
  toggleLock(s,4);
  refreshTavern(s);
  expect(s.tavern.clears).toBe(1);
  recruit(s,'G08',1);
  onTavernClear(s);
  expect(s.tavern.slots[1].id).toBeNull();
  onTavernClear(s);
  expect(s.tavern.slots[1].id).toBe('G08');
  expect(s.tavern.slots[4].locked).toBe(true);
});

test('累计价格覆盖八档及以后，试调改变实际报价且不可倒挂', () => {
  const v = defaults();
  let total = 0, held = 0;
  for (const [i,sum] of [200,1000,3400,9800,25800,64200,153800,358600].entries()) {
    for (let j=0; j<=i; j++) total += hirePrice(v,held++);
    expect(total).toBe(sum);
  }
  expect(hirePrice(v,held)).toBe(51200);
  v['tavern.price.1']=230;
  const s = startCampaign('改价',{name:'改价',values:v});
  recruit(s,s.tavern.slots[0].id!,0);
  expect(s.wallet.gold).toBe(370);
  v['tavern.price.2']=220;
  expect(validateRules(v).join()).toMatch(/招募价格/);
});
test('首购前酒馆刷新、商店购买、锻造、宝石补购及兑换都保留首购与首战军需', async () => {
  const { confirmTrade, quoteTrade } = await import('../src/m1/market');
  const { craft } = await import('../src/m1/forgeActions');
  const { autoMerge, stepMerge } = await import('../src/m1/forgeGems');
  const { exchange } = await import('../src/m1/economy');
  const s = startCampaign('首购保护',{name:'首购保护',values:defaults()});
  s.wallet.gold = 240;
  expect(() => refreshTavern(s)).toThrow(/首购/);
  s.wallet.gold = 250;
  refreshTavern(s);
  expect(s.wallet.gold).toBe(200);
  expect(() => refreshTavern(s)).toThrow(/首购/);
  s.wallet.gold = 600;
  const ticket = {kind:'ticket' as const};
  expect(() => confirmTrade(s,quoteTrade(s,{kind:'regular',product:ticket,count:5}))).toThrow(/首购/);
  confirmTrade(s,quoteTrade(s,{kind:'regular',product:ticket,count:4}));
  expect(s.wallet.gold).toBe(200);
  s.wallet.gold = 600;
  expect(() => craft(s,0,14)).toThrow(/首购/);
  const batch = autoMerge(s,'bravery',203,2,1);
  s.wallet.gold = 203;
  expect(stepMerge(s,batch)).toBeUndefined();
  expect(batch.reason).toMatch(/首购/);
  expect(s.wallet.gold).toBe(203);
  expect(() => exchange(s,'gold','troops',4)).toThrow(/首购/);
});
