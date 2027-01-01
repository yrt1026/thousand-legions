import { expect, it } from 'vitest';
import { getUnitEffectiveRange, getUnitSkillRange } from '../src/engine/combat/skillResolver';
import { cost, prepare, stats } from '../src/m1/combat';
import { canFight, finalFive, flags, recruit, settle, snapshot } from '../src/m1/economy';
import { dismissHero, previewDismiss } from '../src/m1/dismiss';
import { advance, dispatch, nextCycle, retreat, roundDays } from '../src/m1/world';
import { frontierOrigins } from '../src/m1/worldMap';
import { creditGrowth, recoverable } from '../src/m1/skillGrowth';
import { ROSTER } from '../src/m1/roster';
import { setup } from './m4-combat-fixture';
import { staffed } from './m79-fixture';

const costs = { 'skill.G09.growthBase':100, 'skill.G09.growthStep':2,
  'skill.G02.growthBase':100, 'skill.G02.growthStep':2, 'skill.G06.growthBase':100, 'skill.G06.growthStep':2 };

it('§32.4 非成长武将有零值战绩，造成实损也不凭空取得永久成长', () => {
  const { b, u } = setup(ROSTER.G07, 'infantry_1', costs);
  expect(stats(b,u.uid)).toMatchObject({ growthPoints:0, growthLoss:0, recruits:0, segments:0, pursuits:0 });
  creditGrowth(b,u,100);
  expect(u.stats.skillGrowth).toBeUndefined();
  expect(stats(b,u.uid)).toMatchObject({growthLoss:0,growthPoints:0,recruits:0});
});

it('§32.3 原始永久点先于百分比，兵种不符仍上面板，基准不变', () => {
  const s = staffed('growth',['G09','G02']), g = s.heroes.G09;
  Object.assign(s.rules,costs,{'strategy.韩信点兵':50});
  s.strategy.chosen = ['韩信点兵'];
  const order = {hero:g.id, troop:'cavalry_1', count:10} as const;
  const bare = snapshot(s,order);
  g.skillGrowth = {points:2,remainder:99};
  const locked = snapshot(s,order);
  expect(finalFive(s,g).leadership).toBe(bare.leadership+3);
  expect(locked).toMatchObject({baseline:bare.baseline, leadership:bare.leadership+3, skillGrowth:g.skillGrowth});
  expect(locked.skillGrowth).not.toBe(g.skillGrowth);
});

it('§32.3 逐档扣除实损，只补本次存活统帅净增长，阵亡后仍记点', () => {
  const {b,u} = setup(ROSTER.G09,'infantry_1',{...costs,'growth.minCap':500,'growth.baseCap':50,'growth.perLeadership':10});
  Object.assign(u.stats,{leadership:45, capacity:530, growthInput:{flat:30,percent:50}});
  u.count = 70;
  for (const [loss,points,remainder] of [[99,0,99],[1,1,0],[102,2,0],[104,3,0]]) {
    creditGrowth(b,u,loss);
    expect(u.stats.skillGrowth).toEqual({points,remainder});
  }
  expect(u.stats).toMatchObject({leadership:49,capacity:570});
  expect(u).toMatchObject({count:110,initialCount:100,recruits:40});
  expect(recoverable(u)).toBe(140);
  u.alive = false; u.count = 0;
  creditGrowth(b,u,215);
  expect(u.stats.skillGrowth).toEqual({points:5,remainder:1});
  expect(u.count).toBe(0);
  expect(stats(b,u.uid)).toMatchObject({growthPoints:5,growthLoss:521,recruits:40,healed:0,drained:0,converted:0});
});

const liu = { hero:'G09', troop:'infantry_1', count:100 } as const;

function pair() {
  const s = staffed('ledger',['G09','G07']);
  Object.assign(s.rules,costs);
  const city = Object.keys(s.cities).find(id=>frontierOrigins(s,id).length)!;
  const initial = s.wallet.troops;
  dispatch(s,city,[liu,{...liu,hero:'G07'}]);
  const b = s.battles[city], u = b.units.find(x=>x.generalId===liu.hero)!;
  return {s,city,b,u,initial};
}

it('§32.3 单撤与再入逐队对账：超额不返、不追赠，补给只算实际投入缺口', () => {
  const {s,city,b,u,initial} = pair();
  creditGrowth(b,u,199);
  u.totalKills = 199;
  u.count += 50; // 吸血超出实际入场+技能实补，但仍低于带兵上限。
  retreat(s,city,u.uid);
  expect(s.heroes.G09.skillGrowth).toEqual({points:1,remainder:99});
  expect(s.wallet.troops).toBe(initial-90);
  expect(b.events.find(e=>e.action==='retreat')?.message).toContain('保留 110 兵力');
  dispatch(s,city,[liu]);
  const again = b.units.at(-1)!;
  expect(s.wallet.troops).toBe(initial-190);
  expect(again.count).toBe(100);
  expect(again.stats.skillGrowth).toEqual({points:1,remainder:99});
  creditGrowth(b,again,3);
  again.totalKills = 3;
  again.count -= 13;
  retreat(s,city);
  const report = s.reports[0];
  expect(s.heroes.G09.skillGrowth).toEqual({points:2,remainder:0});
  expect(report.lines).toMatchObject([
    {hero:'G09',sent:100,lost:0,recruits:10,growthLoss:199,growthPoints:1,converted:0},
    {hero:'G07',growthPoints:0},
    {hero:'G09',sent:100,lost:13,recruits:10,growthLoss:3,growthPoints:1,converted:0},
  ]);
  expect(report.summary.attackerLost).toBe(13);
  expect(report.supply).toBe(3);
  expect(s.wallet.troops).toBe(initial+10);
});

it('§33 曹操首发和增援都不能凭旧开关免粮，军需不足亦不可借此续战', () => {
  const s = staffed('wall',['G04','G07']);
  Object.assign(s.rules,costs);
  const city = Object.keys(s.cities).find(id=>frontierOrigins(s,id).length)!;
  const order = {...liu,hero:'G04',wall:true};
  s.wallet = {gold:0,troops:1,grain:0};
  expect(canFight(s)).toBe(false);
  expect(flags(s,'G04',true).wall).toBe(false);
  expect(cost(100,'infantry_1',undefined,true,s.rules)).toBe(30);
  s.wallet = {gold:0,troops:500,grain:100};
  dispatch(s,city,[order]);
  const b = s.battles[city], u = b.units.at(-1)!;
  expect(u.gridMove).toBeGreaterThan(0);
  advance(s,roundDays(s.rules));
  expect(stats(b,u.uid)).toMatchObject({wall:false,grain:30,actions:1});
  retreat(s,city);
  dispatch(s,city,[{...liu,hero:'G07'}]);
  const next = s.battles[city];
  dispatch(s,city,[order]);
  const reinforcement = next.units.at(-1)!;
  expect(reinforcement.gridMove).toBe(2);
  advance(s,roundDays(s.rules));
  expect(stats(next,reinforcement.uid)).toMatchObject({wall:false,grain:30,actions:1});
});

it('§32.2 黄忠在兵种原始射程判定强弓后，普攻及技能独立加一次突破值', () => {
  for (const [native,troop,basic,skill] of [[3,'archer_1',6,5],[1,'archer_1',3,3],[1,'infantry_1',1,1]] as const) {
    const {b,u} = setup(ROSTER.G21,troop,{...costs,'troop.archer.gridRange':native},['强弓']);
    u.stats.bravery = 1000;
    const loadout = b.m1!.units[u.uid];
    prepare(b,u,loadout);
    expect([getUnitEffectiveRange(u),getUnitSkillRange(u)]).toEqual([basic,skill]);
  }
});

it('§32.4 轮中断粮也同步；跨周目按实补上限收兵，不重结算', () => {
  const {s,city,b,u,initial} = pair();
  b.m3Rules!['skill.G09.growthBase'] = 1;
  u.stats.agility = 500;
  u.gridRange = 30;
  for (const t of b.units.filter(x=>x.side==='defender')) {
    t.stats.bravery = t.stats.agility = t.stats.toughness = 0;
    t.count = 10000;
  }
  s.wallet.grain = 30;
  advance(s,roundDays(s.rules));
  expect(s.alert?.city).toBe(city);
  expect(b.roundPhase).toBe('acting');
  expect(u.recruits).toBeGreaterThan(0);
  const progress = u.stats.skillGrowth;
  expect(s.heroes.G09.skillGrowth).toEqual(progress);
  expect(s.heroes.G09.skillGrowth).not.toBe(progress);
  expect(b.events.find(e=>e.actorUid===u.uid && e.action==='attack')?.recruits).toBe(u.recruits);
  expect(s.wallet.troops).toBe(initial-200);
  u.count += 50;
  s.cyclePending = s.cities.LY.firstCleared = true;
  nextCycle(s);
  expect(s.wallet.troops).toBe(initial+u.recruits!);
  expect(s.heroes.G09.skillGrowth).toEqual(progress);
  expect(s.reports).toHaveLength(0);
});

it('§32.4 同名独立，单撤换城后旧场结算不回滚；解雇只返经验，新招从零起', () => {
  const s = staffed('instances',['G02','G06']);
  s.wallet.gold = 1200;
  s.tavern.slots[0].id = 'G02';
  recruit(s,'G02',0);
  const [first,second] = Object.keys(s.cities).filter(id=>frontierOrigins(s,id).length);
  const order = {hero:'G02',troop:'cavalry_1',count:100} as const;
  dispatch(s,first,[order,{...order,hero:'G02#2'}]);
  const old = s.battles[first], [a,b] = old.units.filter(x=>x.side==='attacker');
  creditGrowth(old,a,100);
  creditGrowth(old,b,98);
  retreat(s,first,a.uid);
  dispatch(s,second,[order]);
  const fresh = s.battles[second];
  creditGrowth(fresh,fresh.units.at(-1)!,121);
  retreat(s,second);
  retreat(s,first);
  expect(s.heroes.G02.skillGrowth).toEqual({points:2,remainder:19});
  expect(s.heroes['G02#2'].skillGrowth).toEqual({points:0,remainder:98});
  const xp = s.sharedXP;
  dismissHero(s,previewDismiss(s,'G02'));
  expect(s.sharedXP).toBe(xp);
  expect(s.dismissed.G02).not.toHaveProperty('skillGrowth');
  s.tavern.slots[0].id = 'G02';
  recruit(s,'G02',0);
  expect(s.heroes['G02#3'].skillGrowth).toBeUndefined();
  expect(s.heroes['G02#2'].skillGrowth).toEqual({points:0,remainder:98});
});

it('§32.4 续调后仅下一次适用兵种的有效实损扣旧余数，按模板分别计费', () => {
  const {b,u,send} = setup(ROSTER.G06,'cavalry_1',{...costs,'skill.G06.growthBase':10,'skill.G06.growthStep':5});
  const other = send(ROSTER.G02,'cavalry_1'), wrong = send(ROSTER.G06,'archer_1');
  for (const x of [u,other,wrong]) x.stats.skillGrowth = {points:1,remainder:34};
  creditGrowth(b,u,0);
  creditGrowth(b,wrong,100);
  for (const x of [u,wrong]) expect(x.stats.skillGrowth).toEqual({points:1,remainder:34});
  creditGrowth(b,u,1);
  creditGrowth(b,other,1);
  expect(u.stats.skillGrowth).toEqual({points:3,remainder:0});
  expect(other.stats.skillGrowth).toEqual({points:1,remainder:35});
  expect(stats(b,wrong.uid).growthLoss).toBe(0);
});

it('§32.3 失利直接结算保留伤退后实损，结算失败不污染武将', () => {
  const {s,b,u} = pair();
  for (const x of b.units.filter(x=>x.side==='attacker')) { x.alive = false; x.count = 0; }
  b.status = 'defender_win';
  creditGrowth(b,u,101);
  u.totalKills = 101;
  s.sharedXP = Number.MAX_SAFE_INTEGER;
  expect(()=>settle(s,b,'loss')).toThrow(/共享经验/);
  expect(s.heroes.G09.skillGrowth).toBeUndefined();
  s.sharedXP = 0;
  const report = settle(s,b,'loss');
  expect(report.lines[0]).toMatchObject({recruits:0, growthPoints:1, growthLoss:101, xp:101});
  expect(s.heroes.G09.skillGrowth).toEqual({points:1,remainder:1});
});
