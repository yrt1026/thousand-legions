import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { giveGear, hire } from './m79-fixture';
import { getCityNeighbors } from '../src/engine/map/pathfinding';
import { heroName } from '../src/m1/armoryInfo';
import { allocateXP, equip, previewXP, recommended, recruit } from '../src/m1/economy';
import { instanceId, instanceName, templateId } from '../src/m1/heroIdentity';
import { innateSkill } from '../src/m1/strategy.params';
import { Battle } from '../src/m1/panelsBattle';
import { Heroes } from '../src/m1/panelsHeroes';
import { Reports } from '../src/m1/panelsReports';
import type { PanelProps } from '../src/m1/panelsShared';
import { ROSTER } from '../src/m1/roster';
import { defaults } from '../src/m1/rules';
import { decode, encode } from '../src/m1/saves';
import { refreshTavern, toggleLock } from '../src/m1/tavern';
import type { Campaign } from '../src/m1/types';
import { advance, dispatch, freezeRoster, nextCycle, retreat, roundDays, startCampaign } from '../src/m1/world';

const trio = ['G22','G22#2','G22#3'];
const props = (s:Campaign,target = ''): PanelProps => ({s,target,panel:'',open(){},close(){},speed(){},run:()=>false,rate:0});
const reload = (s:Campaign) => decode(encode(s));

// 预置试调：仅太史慈有正权重；一支耐打、低攻的守军。
function draw(tuned: Campaign['rules'] = {}) {
  const values = defaults();
  Object.assign(values, {'start.gold':200 + 400 + 400 + 800 + values['tavern.fee'],
    'troop.archer.gridRange':30,
    'guard.1.teams.min':1,'guard.1.teams.max':1,'guard.1.base':10000,'guard.1.bravery':1},tuned);
  for (const id of Object.keys(ROSTER)) values[`tavern.weight.${id}`] = Number(id === 'G22');
  return startCampaign('同场',{name:'同场',values});
}

it('§29.1 战场行动带允许长武将名换行，不把末尾编号省略', () => {
  const css = readFileSync('src/m1/m2Battle.css','utf8');
  expect(/\.mv-turns strong\.mp-good\s*\{[^}]*white-space:\s*normal/.test(css)).toBe(true);
});

it('§29.1 战场及战报逐人取名不反复扫冻结名册；自定义重名仍能区分，可变草稿不被缓存', () => {
  const draft = structuredClone(ROSTER);
  expect(heroName(draft,'G22#2')).toBe('太史慈 #2');
  draft.G01.name = draft.G22.name;
  expect(heroName(draft,'G22#2')).toBe('太史慈 #2〔G22〕');
  let scans = 0;
  const frozen = new Proxy(freezeRoster(draft),{ownKeys(r) { scans++; return Reflect.ownKeys(r); }});
  expect(trio.map(id => heroName(frozen,id))).toEqual(['太史慈 #1〔G22〕','太史慈 #2〔G22〕','太史慈 #3〔G22〕']);
  expect(scans).toBeLessThanOrEqual(2);
});

it('§29.1 空局候选不计序号；招募按模板独立递增而非按排序或同名计数', () => {
  const s = draw();
  expect(Object.keys(s.roster)).toHaveLength(29);
  expect(s.heroes).toEqual({});
  expect(s.hired).toEqual([]);
  expect(s.gear).toEqual([]);
  hire(s,'G31');
  giveGear(s,'weapon');
  expect(Object.keys(s.heroes)).toEqual(['G31']);
  expect(s.heroes.G31).toMatchObject({id:'G31',templateId:'G31',name:'文丑 #1'});
  expect(instanceId('G31',1)).toBe('G31');
  expect(instanceId('G31',12)).toBe('G31#12');
  expect(templateId('G31#12')).toBe('G31');
  expect(instanceName(s.roster,'G31#12')).toBe('文丑 #12');
  // 预置交错格，覆盖精确格号、仅剩唯一候选的旧调用及已培养的首招将。
  s.tavern.slots[0].id = s.tavern.slots[2].id = 'G31';
  equip(s,'G31',s.gear[0].id);
  s.sharedXP = 123;
  allocateXP(s,previewXP(s,'G31','all'));
  expect(() => recruit(s,'G31')).toThrow();
  recruit(s,'G31',2);
  expect(() => recruit(s,'G31',2)).toThrow();
  recruit(s,'G22',1);
  s.heroes = Object.fromEntries(Object.entries(s.heroes).reverse());
  recruit(s,'G31');
  expect(s.hired).toEqual(['G31','G31#2','G22','G31#3']);
  expect(s.wallet.gold).toBe(s.rules['tavern.fee']);
  expect(s.heroes.G31).toMatchObject({level:2,exp:23,equipmentIds:{weapon:s.gear[0].id}});
  for (const id of ['G31#2','G31#3']) {
    expect(s.heroes[id]).toMatchObject({id,templateId:'G31',name:`文丑 ${id.slice(3)}`,level:1,exp:0,
      status:'idle',currentCityId:'home',battlesFought:0,troopCount:0,injuryDaysRemaining:0});
    expect(Object.values(s.heroes[id].equipmentIds).every(x => x === null)).toBe(true);
    expect(recommended(s,id).troop).toBe('infantry_1');
    expect(innateSkill(s,id).id).toBe('hold');
  }
  expect(s.heroes['G31#2'].stats).not.toBe(s.heroes['G31#3'].stats);
  expect(s.heroes['G31#2'].equipmentIds).not.toBe(s.heroes['G31#3'].equipmentIds);
  const loaded = reload(s);
  expect(loaded.heroes).toEqual(s.heroes);
  expect(loaded.hired).toEqual(s.hired);
  refreshTavern(loaded);
  refreshTavern(s);
  expect(loaded.wallet.gold).toBe(0);
  expect(loaded.tavern).toEqual(s.tavern);
});

it('§29.1 同模板各自占用，观战索引及快照区分个体；旧坚壁开关无效，伪造快照拒绝', () => {
  const s = draw();
  hire(s,'G04','G04');
  const city = getCityNeighbors(s.roads,'home')[0];
  const ids = ['G04','G04#2'];
  dispatch(s,city,ids.map((hero,i) => ({hero,count:50,troop:'infantry_1',wall:i === 1})));
  s.view = {mode:'watch',ids};
  const loaded = reload(s), b = loaded.battles[city];
  expect(loaded.view?.ids).toEqual(ids);
  expect(ids.map(id => loaded.heroes[id].status)).toEqual(['battling','battling']);
  expect(b.units.filter(u => u.side === 'attacker').map(u => b.m1!.units[u.uid].wall)).toEqual([false,false]);
  const unit = b.units.find(u => u.generalId === ids[1])!;
  b.m1!.units[unit.uid].wall = true;
  expect(() => encode(loaded)).toThrow(/战场武将定义或技能/);
  b.m1!.units[unit.uid].wall = false;
  unit.stats.id = ids[0];
  expect(() => encode(loaded)).toThrow(/战场武将身份/);
});

it('§29.3.1 百步穿杨每战一次的额度按人计算，快照往返不重置', () => {
  const s = draw({'skill.hundred_paces.battleLimit':1,'combat.procMin':100,'combat.procMax':100});
  hire(s,'G21','G21','G21');
  const city = getCityNeighbors(s.roads,'home').find(id => s.cities[id].tier === 1)!;
  dispatch(s,city,s.hired.map(hero => ({hero,count:100,troop:'archer_1'})));
  advance(s,roundDays(s.rules));
  const loaded = reload(s), battle = loaded.battles[city];
  const units = battle.units.filter(u => u.side === 'attacker');
  expect(units.map(u => u.generalId)).toEqual(['G21','G21#2','G21#3']);
  expect(units.map(u => u.tactics?.casts?.total)).toEqual([1,1,1]);
  // 行动记录只保留当前轮；首轮逐人施放，次轮额度用尽改为普攻。
  for (const u of units) {
    const panel = renderToStaticMarkup(createElement(Heroes,props(loaded,u.generalId)));
    expect(panel).toContain('每战至多 1 次');
    expect(battle.events.filter(e => e.actorUid === u.uid && e.action === 'skill' && e.skillName === '百步穿杨')).toHaveLength(1);
  }
  advance(loaded,roundDays(loaded.rules));
  for (const u of units) {
    expect(battle.m1!.units[u.uid].actions).toBe(2);
    expect(u.tactics?.casts?.total).toBe(1);
    expect(battle.events.filter(e => e.actorUid === u.uid).map(e => e.action)).toEqual(['attack']);
  }
});

it('§29.1 读档拒绝重排、跳号、模板错配、冒名及身份重复，不按对象键顺序重编', () => {
  const s = draw();
  trio.forEach((_,i) => recruit(s,'G22',i));
  const json = encode(s);
  function invalid(change:(c:Campaign) => void) {
    const backup = JSON.parse(json);
    change(backup.payload);
    expect(() => decode(JSON.stringify(backup))).toThrow(/招募|武将/);
  }
  invalid(c => c.hired.reverse());
  invalid(c => { c.hired[2] = 'G22#2'; });
  invalid(c => { c.heroes['G22#2'].templateId = 'G31'; });
  invalid(c => { c.heroes['G22#2'].name = '太史慈 #1'; });
  invalid(c => {
    const g = c.heroes['G22#3'];
    delete c.heroes[g.id];
    g.id = c.hired[2] = 'G22#4';
    g.name = '太史慈 #4';
    c.heroes[g.id] = g;
  });
});

it('§29.1 实战事件、战报明细与汇总不能在同模板个体间冒名', () => {
  const s = startCampaign('同场');
  const ids = trio.slice(0,2), city = getCityNeighbors(s.roads,'home')[0];
  hire(s,'G22','G22');
  dispatch(s,city,ids.map((hero,i) => ({hero,count:100+i,troop:'archer_1'})));
  advance(s,roundDays(s.rules));
  const battle = s.battles[city];
  const token = battle.units.find(u => u.generalId === ids[1])!;
  const event = battle.events.find(e => e.actorUid === token.uid)!;
  expect(event.actorName).toBe('太史慈 #2');
  event.actorName = '太史慈 #1';
  expect(() => encode(s)).toThrow(/战场行动/);
  event.actorName = '太史慈 #2';
  retreat(s,city);
  const loaded = reload(s), report = loaded.reports[0];
  const row = report.summary.unitStats.find(u => u.generalId === ids[1])!;
  expect(row.uid).toBe(token.uid);
  expect(report.summary).not.toHaveProperty('replay');
  expect(token).toMatchObject({generalId:'G22#2',templateId:'G22',name:'太史慈 #2'});
  const line = report.lines.find(l => l.hero === ids[1])!;
  line.hero = ids[0];
  expect(() => encode(loaded)).toThrow(/战报/);
  line.hero = ids[1];
  const other = report.lines.find(l => l.hero === ids[0])!;
  [line.hero,other.hero] = [other.hero,line.hero];
  expect(() => encode(loaded)).toThrow(/战报/);
  [line.hero,other.hero] = [other.hero,line.hero];
  row.name = '太史慈 #1';
  expect(() => encode(loaded)).toThrow(/战报/);
  row.name = '太史慈 #2';
  row.generalId = ids[0];
  row.name = '太史慈 #1';
  expect(() => encode(loaded)).toThrow(/战报明细归属/);
});

it('§29.3.1 同场独立出手、次数、战报、伤退；等级、经验、装备和身份跨读档与周目保留', () => {
  const s = draw();
  giveGear(s,'weapon','armor','mount');
  s.sharedXP = 423;
  trio.forEach((id,i) => {
    recruit(s,'G22',i);
    equip(s,id,s.gear[i].id);
  });
  allocateXP(s,previewXP(s,trio[1],2));
  allocateXP(s,previewXP(s,trio[2],'all'));
  expect(trio.map(id => [s.heroes[id].level,s.heroes[id].exp])).toEqual([[1,0],[2,0],[3,23]]);
  expect(trio.map(id => Object.values(s.heroes[id].equipmentIds).filter(Boolean))).toEqual(s.gear.map(g => [g.id]));
  for (const id of trio) {
    const panel = renderToStaticMarkup(createElement(Heroes,props(s,id)));
    expect(panel).toContain(`<h3>${s.heroes[id].name}　Lv.${s.heroes[id].level}`);
    expect(panel).toContain('武将技 · 双戟连珠');
    expect(panel).toContain('每次主动普攻固定 2 箭');
    expect(panel).toContain('曼哈顿距离至少');
  }
  const city = getCityNeighbors(s.roads,'home').find(id => s.cities[id].tier === 1)!;
  const orders = trio.map((hero,i) => ({hero,count:100+i,troop:'archer_1' as const}));
  dispatch(s,city,orders);
  expect(() => dispatch(s,city,[orders[1]])).toThrow(/待命/);
  advance(s,roundDays(s.rules));
  const loaded = reload(s), b = loaded.battles[city];
  const units = b.units.filter(u => u.side === 'attacker');
  expect(new Set(units.map(u => u.uid)).size).toBe(3);
  expect(units.map(u => u.generalId)).toEqual(trio);
  for (const u of units) {
    const name = loaded.heroes[u.generalId].name;
    expect(u).toMatchObject({templateId:'G22',name,stats:{id:u.generalId,templateId:'G22',name}});
    expect(u.stats.m4Hero).toBe(loaded.roster.G22);
    expect(b.m1!.units[u.uid]).toMatchObject({actions:1,segments:2});
    expect(b.events.filter(e => e.actorUid === u.uid && e.action === 'attack').map(e => e.message))
      .toEqual([expect.stringContaining('双戟连珠 第 1/2 段'),expect.stringContaining('双戟连珠 第 2/2 段')]);
    const panel = renderToStaticMarkup(createElement(Heroes,props(loaded,u.generalId)));
    expect(panel).toContain(`<h3>${loaded.heroes[u.generalId].name}　Lv.${u.stats.level}`);
    expect(panel).toMatch(new RegExp(`本战锁定 · [^<]+ · Lv.${u.stats.level}</h3>.*武将技 · 双戟连珠.*下次出征.*武将技 · 双戟连珠`,'s'));
    const view = {mode:'auto' as const,ids:[],scene:b.id,selected:u.uid};
    const html = renderToStaticMarkup(createElement(Battle,props({...loaded,view},city)));
    expect(html.split('class="mp-inspect"')[1]).toContain(`${loaded.heroes[u.generalId].name}　`);
  }
  advance(loaded,roundDays(loaded.rules));
  expect(units.map(u => b.m1!.units[u.uid].segments)).toEqual([4,4,4]);
  // 单独预置第二人兵尽，验证实际收兵与伤退归属。
  units[1].alive = false;
  units[1].count = 0;
  retreat(loaded,city);
  const finished = reload(loaded), report = finished.reports[0];
  expect(trio.map(id => finished.heroes[id].status)).toEqual(['idle','injured','idle']);
  const html = renderToStaticMarkup(createElement(Reports,props(finished,report.id)));
  expect(report.lines).toHaveLength(3);
  for (const {hero,count} of orders) {
    const line = report.lines.find(l => l.hero === hero)!;
    expect(line.sent).toBe(count);
    expect(line).toMatchObject({actions:2,segments:4});
    const name = finished.heroes[hero].name;
    const row = html.split(`title="${name} · G22"`)[1].split('</tr>')[0];
    expect(row).toContain('gen_g22_taishici');
    expect(row).toContain(`</span>${name}</th><td>弓兵</td><td>${count}</td>`);
    const effects = html.split(`data-effects="${hero}"`)[1].split(/data-effects=|<\/dd>/)[0];
    expect(effects).toContain(`${name}〔${hero}〕`);
    expect(effects).toContain('武将技 · 双戟连珠');
    expect(effects).toContain('连击 4 段');
  }
  // 只预置换图入口，不跑自然局。调用真实换图、读档，核对本人状态和未招的锁位。
  toggleLock(finished,3);
  const taken = Object.values(finished.cities).filter(c => c.id !== 'home');
  for (const c of taken) {
    c.firstCleared = true;
    c.owner = 'player';
    c.garrisonUnits = [];
  }
  finished.marchSerial = (finished.marchSerial ?? 0) + taken.length;
  finished.tavern.clears = taken.length - 1;
  finished.cyclePending = true;
  const before = structuredClone(finished.heroes), held = structuredClone(finished.tavern);
  nextCycle(finished);
  const next = reload(finished);
  expect(next.cycle).toBe(2);
  expect(next.heroes).toEqual(before);
  expect(next.hired).toEqual(trio);
  expect(next.tavern).toEqual(held);
  expect(Object.keys(next.roster)).toHaveLength(29);
  recruit(next,'G22',4);
  expect(reload(next).heroes['G22#4']).toMatchObject({templateId:'G22',name:'太史慈 #4',level:1,exp:0,status:'idle'});
});
