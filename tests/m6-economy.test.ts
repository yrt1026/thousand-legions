import { expect, test } from 'vitest';
import { economyDefaults as v, params } from '../src/m1/economy.params';
import { params as growth } from '../src/m1/growth.params';
import { ROSTER, five } from '../src/m1/roster';
import { staffed } from './m79-fixture';
import type { Campaign } from '../src/m1/types';
import type { CityBattleSession } from '../src/types/combat';
import { mods } from '../src/m1/gear';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { Heroes } from '../src/m1/panelsHeroes';
import { inactiveEffect } from '../src/m1/armoryInfo';
import { allocateXP, canFight, cap, checkDefeat, equip, exchange, finalFive, flags,
  previewXP, recruit, recoveryHint, settle, snapshot } from '../src/m1/economy';

test('七档首破、击灭与经验参数替换旧表；分开校验生效时点', () => {
  expect(Array.from({ length: 7 }, (_, i) => ['goldMin','goldMax','draws','gems','gemLevel'].map(key => v[`reward.${i+1}.${key}`])))
    .toEqual([[30,100,1,1,1], [80,800,2,2,2], [500,5000,3,3,3], [3000,30000,5,4,4],
      [20000,200000,8,5,5], [120000,1200000,12,6,6], [800000,8000000,20,7,7]]);
  expect(v).toMatchObject({ 'reward.troopsPerGold': 2, 'reward.grainPerGold': 20, 'reward.supply': 10,
    'xp.kill': 1, 'xp.heal': 1, 'xp.shared': 10 });
  expect(['normal', 'elite'].map(k => ['goldMin','goldMax','gearChance','gemChance','gemMin','gemMax','ticketChance'].map(f => v[`loot.${k}.${f}`])))
    .toEqual([[1,3,8,12,1,3,0.3],[8,20,65,60,3,6,10]]);
  expect(params.filter(p => /^(xp|reward|loot)\./.test(p.key)).every(p => p.when === '新结算')).toBe(true);
  const keys = [...params,...growth].map(p => p.key);
  expect(new Set(keys).size).toBe(keys.length);
  expect(keys).not.toContain('growth.maxLevel');
  expect(keys).not.toContain('xp.damage');
  expect(Object.fromEntries([...params,...growth].map(p => [p.key,p.value]))).toMatchObject({ 'growth.exp': 100, 'growth.power': 1 });
});

function position() {
  const s = staffed('m6-economy',['G31']);
  s.rng = 0;
  return s;
}

test('§33.1 裸统帅只算基准；五维先合计强化和宝石再按军略与装备百分比取整，入场上限锁定', () => {
  const s = position(), g = s.heroes.G31, bare = five(ROSTER.G31, 1, s.rules);
  s.gear.push({ id: 'horse', slot: 'mount', city: 'home', name: '白鹄', quality: 2, material: 3,
    base: { key: 'leadership', value: 20 }, h: 5, sockets: [{key:'leadership',level:1}, null],
    normal: [{key:'leadershipPct', value: 14}, {key:'leadershipPct',value:6}], special: [] });
  equip(s, g.id, 'horse');
  const lock = cap(g, s);
  s.strategy.chosen.push('韩信点兵','韩信点兵','勇冠三军','运筹帷幄','铁壁铜墙','兵贵神速');
  const leadership = Math.floor((bare.leadership+30+3)*(120+10*Math.sqrt(2))/100);
  expect(finalFive(s,g)).toEqual({ leadership, bravery: Math.floor(bare.bravery*110/100),
    intellect: Math.floor(bare.intellect*110/100), toughness: Math.floor(bare.toughness*110/100),
    agility: Math.floor(bare.agility*110/100) });
  expect(cap(g,s)).toBe(Math.max(500, 50+10*leadership));
  expect(cap(g,s)).toBeGreaterThan(lock);
  expect(snapshot(s,{hero:g.id,troop:'archer_1',count:1,lockedCap:lock})).toMatchObject({
    ...finalFive(s,g), baseline:Math.max(500,50+10*bare.leadership), capacity:lock });
  expect(g.leadership).toBe(bare.leadership);
  expect(s.goals).toEqual(['recruit','equip']);
});

test('后招、伤退、回家待命可给经验；指定等级只扣缺口，超过40级继续成长，分配不再入池', () => {
  const s = position(), index = s.tavern.slots.findIndex(slot => slot.id !== null);
  const template = s.tavern.slots[index].id!;
  recruit(s, template, index);
  const id = s.hired[1];
  const g = s.heroes[id];
  g.status = 'injured'; g.exp = 30;
  s.sharedXP = 82000.7;
  const plan = previewXP(s,id,41);
  expect(plan).toMatchObject({cost:81970,level:41,exp:0});
  expect(g.level).toBe(1);
  allocateXP(s,plan);
  expect([g.level,g.exp,s.sharedXP]).toEqual([41,0,30.7]);
  expect(finalFive(s,g)).toEqual(plan.after);
  expect(g.leadership).toBe(five(s.roster[template],41,s.rules).leadership);
  g.status = 'idle';
  allocateXP(s,previewXP(s,id,'all'));
  expect([g.level,g.exp,s.sharedXP]).toEqual([41,30,0.7]);
  expect(s.goals).toEqual(['recruit','xp']);
  expect(() => allocateXP(s,previewXP(s,id,'all'))).toThrow();
});

test('不足、失效确认、战斗中、结局不扣点不计目标；手动兑换仅成功记一次', () => {
  const s = position(), id = 'G31';
  s.sharedXP = 100;
  const plan = previewXP(s,id,2);
  expect(() => allocateXP(s,previewXP(s,id,11))).toThrow(/不足/);
  expect(() => allocateXP(s,previewXP(s,id,1))).toThrow();
  s.sharedXP = 110;
  expect(() => allocateXP(s,plan)).toThrow(/重新/);
  s.sharedXP = 100;
  s.battles.A = {} as Campaign['battles'][string];
  expect(() => allocateXP(s,plan)).toThrow(/战/);
  delete s.battles.A;
  s.outcome = 'abandon';
  expect(() => allocateXP(s,plan)).toThrow(/结束/);
  expect(s.sharedXP).toBe(100);
  s.outcome = null;
  expect(() => exchange(s,'gold','troops',0)).toThrow();
  expect(s.goals).toEqual(['recruit']);
  exchange(s,'gold','troops',1);
  exchange(s,'troops','gold',10);
  expect(s.goals).toEqual(['recruit','exchange']);
});

/** 预置已终止战场，保留 B 的贡献账本、敌我本次入场兵数和原始队号。 */
function finished(s: Campaign, won = false, tier = 1) {
  const id = tier === 7 ? 'LY' : 'A';
  const city = { id, name: '测试城', firstCleared: false, strong: tier >= 4 && tier !== 7, tier };
  s.cities[id] = city as Campaign['cities'][string];
  s.day = 6;
  const ally = { side:'attacker', uid:'a1', generalId:'G31', troopTypeId:'archer_1', initialCount:100,
    count:87, enteredOnRound:1, totalKills:won ? 180 : 120, totalDamageDealt:2000, stats:{arrivedDay:2} };
  const enemy = { side:'defender', uid:'d1', garrisonTeamId:'first', initialCount:90, count:0, totalKills:13 };
  return { id:'field1', cityId:id, cityName:city.name, round:4, startedDay:2, events:[],
    status:won ? 'attacker_win' : 'defender_win', m3Rules: { ...s.rules },
    units:[ally, enemy, {...enemy, uid:'d2', garrisonTeamId:'second', count:won ? 0 : 60, elite:'铁壁'}],
    m1:{units:{a1:{mods:mods([]), healed:11, converted:2, seized:30, grain:3, reflected:6,
      actions:5, decay:20, drained:50, skillStage:2, effects:[]}}} } as unknown as CityBattleSession;
}

test.each([90, 0])('守军吸血重复受损：仅 xpKills=%i 计个人和共享经验，战绩与补给仍按全部实杀', xpKills => {
  const s = position(), b = finished(s);
  b.units[0].xpKills = xpKills;
  s.strategy.chosen.push('身经百战');
  const r = settle(s, b, 'retreat');
  const xp = Math.floor((xpKills + 11) * 115 / 100);
  expect(r.lines[0]).toMatchObject({ kills:120, healed:11, xp });
  expect(s.heroes.G31.exp).toBe(xp % 100);
  expect(r.supply).toBe(12);
  expect([r.sharedXP, s.sharedXP]).toEqual([xp / 10, xp / 10]);
});

test.each(['G19', 'G08'])('连环不适用于 %s 的普攻后火场或业炎，主动天雷仍可触发', id => {
  const s = position();
  expect(inactiveEffect(s, id, 'chain')).toBe('无适用的主动伤害技能');
  expect(inactiveEffect(s, 'G01', 'chain')).toBe('');
});

test.each(['retreat','loss','timeout'] as const)('%s：只抽灭队，实损含残队；伤退、有效他疗和超额分账，自动售出不二次入账', result => {
  const s = position(), b = finished(s), before = {...s.wallet};
  // 按下一次结算，而非已在进行的战斗参数发奖。
  Object.assign(s.rules, {'loot.normal.gearChance':100, 'loot.normal.gemChance':100, 'loot.normal.ticketChance':100,
    'loot.normal.goldMin':2, 'loot.normal.goldMax':2, 'loot.normal.gemMin':3, 'loot.normal.gemMax':3});
  s.market!.policy = { battle:true, forge:false, keep:[], sell:[{min:1}] };
  s.strategy.chosen.push('身经百战');
  const r = settle(s,b,result);
  expect(r).toMatchObject({ result, startedDay:2, remainingTeams:1, destroyed:1, killGold:2, firstGold:0, reward:null,
    tickets:1, supply:12, goals:[], sharedXP:15, gems:[{level:3,count:1}] });
  expect(r.lines[0]).toMatchObject({ kills:120, healed:11, xp:150, before:1, after:2, lost:13, decay:20, drained:50, actions:5, skillStage:2 });
  expect(s.heroes.G31.exp).toBe(50);
  expect(s.sharedXP).toBe(15);
  expect(s.market!.tickets).toBe(1);
  expect(s.market!.gems).toEqual({[`${r.gems![0].key}:3`]:1});
  expect(s.gear).toHaveLength(0);
  expect(r.drops).toHaveLength(1);
  expect(r.autoGold).toBe(r.drops[0].soldGold);
  expect(s.wallet).toEqual({ ...before, gold:before.gold+2+r.autoGold!, troops:before.troops+12+2 });
  s.reports.push(r);
  const after = structuredClone(s.wallet);
  expect(() => settle(s,b,result)).toThrow(/已结算/);
  expect(s.wallet).toEqual(after);
});

test('亏空时可售库存、伤将、等待周目选择不提前判败，不自动出售；曹操一兵零粮仍判败', () => {
  const s = position();
  s.wallet = {gold:0, grain:0, troops:0};
  s.heroes.G31.status = 'injured';
  s.market!.gems['drain:1'] = 1;
  checkDefeat(s);
  expect(s.outcome).toBeNull();
  expect(canFight(s)).toBe(true);
  expect(recoveryHint(s)).toMatch(/宝石/);
  expect(s.market!.gems['drain:1']).toBe(1);
  s.market!.gems = {};
  s.cyclePending = true;
  checkDefeat(s);
  expect(s.outcome).toBeNull();
  s.cyclePending = false;
  s.wallet.troops = 1;
  s.tavern.slots[0].id = 'G04';
  s.wallet.gold = 400;
  recruit(s,'G04',0);
  expect(s.wallet).toEqual({gold:0,grain:0,troops:1});
  const noFood = structuredClone(s);
  checkDefeat(noFood);
  expect(noFood.outcome).toBe('defeat');
  s.wallet.grain = 1;
  checkDefeat(s);
  expect(s.outcome).toBeNull();
  s.wallet.troops = s.wallet.grain = 0;
  checkDefeat(s);
  expect(s.outcome).toBe('defeat');
});

test('武将页显示池、四种分配、当前经验和技能档；结局只读', () => {
  const s = position();
  s.cities.home = {name:'国都'} as Campaign['cities'][string];
  s.sharedXP = 100.8;
  const view = () => renderToStaticMarkup(createElement(Heroes, {s, panel:'heroes', target:'G31',
    open:()=>{}, close:()=>{}, run:()=>false, speed:()=>{}, rate:0}));
  const ui = view();
  for (const word of ['共享经验', '100.8','当前经验','升 1 级','升 10 级','升至指定等级','使用全部','第 1 档','基准兵力']) expect(ui).toContain(word);
  s.outcome = 'defeat';
  expect(view()).not.toContain('使用全部');
});

test('击灭与首破分别独立抽取，游戏读取时复现；取资、破关按等级取整且只按 G 发兵粮', () => {
  const s = position(), b = finished(s, true, 4), before = {...s.wallet};
  s.strategy.chosen = ['取资','取资','破关','破关','战利搜集','慧眼识珠'];
  Object.assign(s.rules, {
    'strategy.战利搜集':100, 'strategy.慧眼识珠':100, 'reward.4.goldMin':3000, 'reward.4.goldMax':3000,
    'loot.normal.gearChance':100,'loot.normal.gemChance':0,'loot.normal.ticketChance':0,
    'loot.elite.gearChance':100,'loot.elite.gemChance':100,'loot.elite.ticketChance':100,
    'loot.elite.goldMin':20,'loot.elite.goldMax':20, 'loot.normal.goldMin':1,'loot.normal.goldMax':1,
  });
  for (const row of [0,1,2,3]) {
    s.rules[`gear.${row}.continue`] = 0;
    for (const q of [2,3,4,5]) s.rules[`gear.${row}.quality.${q}`] = 0;
  }
  const copy = structuredClone(s), r = settle(s,b,'win');
  const repeat = settle(copy,structuredClone(b),'win');
  expect(r).toEqual(repeat);
  expect(r).toMatchObject({ killGold:21, firstGold:3000, reward:{gold:3141,troops:6212,grain:60000},
    destroyed:2, tickets:1, remainingTeams:0, goals:['capture'], supply:13 });
  expect(r.drops.map(item=>[item.quality,item.material])).toEqual([[1,1],[1,3],...Array(6).fill([2,8])]);
  expect(r.gems!.reduce((sum,x)=>sum+x.count,0)).toBe(5);
  expect(s.wallet).toEqual({gold:before.gold+21+3141,troops:before.troops+6212+13+2,grain:before.grain+60000});
  expect(s.tavern.clears).toBe(1);
  expect(s.gear).toEqual(r.drops);
  s.gear[0].h = 5;
  expect(r.drops[0].h).toBe(0);
  expect(s.cities.A.firstCleared).toBe(false);
});

test('洛阳仍发大师首破和7颗七级宝石，不刷酒馆、军略与旧目标', () => {
  const s = position(), b = finished(s,true,7);
  s.goals!.push('capture');
  Object.assign(s.rules, {'loot.normal.gearChance':0,'loot.elite.gearChance':0, 'loot.normal.gemChance':0, 'loot.elite.gemChance':0});
  const r = settle(s,b,'win');
  expect(r.firstGold).toBeGreaterThanOrEqual(800000);
  expect(r.firstGold).toBeLessThanOrEqual(8000000);
  expect(r.drops).toHaveLength(20);
  expect(r.drops.every(d=>d.material >= 15)).toBe(true);
  expect(r.gems!.every(g=>g.level===7)).toBe(true);
  expect(r.gems!.reduce((sum,x)=>sum+x.count,0)).toBe(7);
  expect([r.goals,r.strategyGrantCount,s.tavern.clears]).toEqual([[],0,0]);
});

test('连续磨同一队：只在灭队时抽一次，零头跨战累积，余兵超上限不补给', () => {
  const s = position(), b = finished(s);
  Object.assign(s.rules, {'loot.normal.gearChance':100, 'loot.normal.gemChance':0, 'loot.normal.ticketChance':0});
  b.units.pop();
  b.units[0].totalKills = 1;
  b.units[0].count = 110;
  b.m1!.units.a1.healed = 0;
  for (let i = 10; i >= 1; i--) {
    b.id = `磨损${i}`;
    b.units[1].initialCount = i;
    b.units[1].count = i-1;
    const r = settle(s,structuredClone(b),i === 1 ? 'win' : 'retreat');
    s.reports.push(r);
    expect(r.destroyed).toBe(i === 1 ? 1 : 0);
    expect(r.drops.filter(d=>d.id.startsWith('kill_'))).toHaveLength(i === 1 ? 1 : 0);
    expect(r.supply).toBe(0);
    expect(r.lines[0].lost).toBe(0);
    if (i === 2) b.status='attacker_win';
  }
  expect(s.sharedXP).toBe(1);
  expect(s.heroes.G31.exp).toBe(10);
});

test('战备与增援用已锁定战斗宝石数值；试调只作用下场，结算数值作用本场', () => {
  const s = position(), b = finished(s);
  s.gear.push({id:'h',slot:'mount',city:'home',name:'白鹄',quality:1,material:1,
    base:{key:'agility',value:4},special:[],normal:[],sockets:[{key:'crit',level:2}]});
  equip(s,'G31','h');
  s.battles.A = b;
  s.rules['forge.gemPoint'] = 5;
  expect(flags(s,'G31',false).mods.crit).toBe(2);
  s.rules['xp.shared'] = 20;
  expect(settle(s,b,'retreat').sharedXP).toBe(26.2);
  delete s.battles.A;
  expect(flags(s,'G31',false).mods.crit).toBe(10);
});

test('结算金额无法精确入账时，不留已发的个人经验、零头、装备或军需', () => {
  const s = position(), b = finished(s,true);
  s.wallet.gold = Number.MAX_SAFE_INTEGER;
  const before = structuredClone(s);
  expect(() => settle(s,b,'win')).toThrow(/精确/);
  expect(s).toEqual(before);
});

test('同将提前撤离后重新增援：按入场锁定战损和全场累计实损取整，不把首批排队算成增援', () => {
  const s = position(), b = finished(s);
  const a = b.units[0];
  a.totalKills = 3; a.retreated = true; a.enteredOnRound = 2; a.count = 99;
  const second = { ...a, uid:'a2', retreated:false, count:99, totalKills:4, stats:{...a.stats,arrivedDay:4} };
  b.units.push(second);
  b.units[1].count = 83; b.units[2].count = 90;
  b.m1!.units.a1.healed = 0;
  b.m1!.units.a2 = { ...b.m1!.units.a1 };
  s.strategy.chosen.push('身经百战');
  const r = settle(s,b,'retreat');
  expect(r.reinforcements).toBe(1);
  expect(r.lines.map(x=>x.xp)).toEqual([3,5]);
  expect(r.lines.map(x=>x.lost)).toEqual([1,1]);
  expect(s.heroes.G31.battlesFought).toBe(1);
  expect(s.sharedXP).toBe(0.8);
});
