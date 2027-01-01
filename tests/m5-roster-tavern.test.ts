import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { defaults, validateRules } from '../src/m1/rules';
import { trialFrom } from '../src/m1/debugSchemes';
import { ROSTER, validateRoster } from '../src/m1/roster';
import { advance, dispatch, startCampaign } from '../src/m1/world';
import { getCityNeighbors } from '../src/engine/map/pathfinding';
import { decode, encode } from '../src/m1/saves';
import { cap, recruit } from '../src/m1/economy';
import { conditionalOdds } from '../src/m1/tavern.params';
import { initTavern, onTavernClear, refreshBlock, refreshTavern, tavernOdds, toggleLock, validateTavern } from '../src/m1/tavern';
import { Tavern } from '../src/m1/panelsSupply';
import { Reports } from '../src/m1/panelsReports';
import type { Campaign } from '../src/m1/types';
import type { Values } from '../src/m1/params';

function weights(v: Values, pool: Record<string, number>, r = ROSTER) {
  for (const id of Object.keys(r)) v[`tavern.weight.${id}`] = pool[id] ?? 0;
}
function open(values: Values, r = ROSTER) {
  return startCampaign('招贤', {name:'试调',values}, r);
}
const shown = (s: Campaign) => s.tavern.slots.map(x => x.id);

it('§33.1–2 仅按模板权重归一，不再使用求贤等级或品质概率表', () => {
  const v = defaults();
  expect(Object.keys(v).filter(k => /^(tavern\.odds|talent|meta|prep)\./.test(k))).toEqual([]);
  expect(conditionalOdds(v).join('；')).toContain('独立有放回');
  expect(Object.keys(ROSTER).map(id => v[`tavern.weight.${id}`])).toEqual(Array(Object.keys(ROSTER).length).fill(1));
  weights(v, {G01:1,G02:3});
  expect(validateRules(v)).toEqual([]);
  expect(conditionalOdds(v,open(v))[1]).toMatch(/G01 25%.*G02 75%/);
  weights(v, {});
  expect(validateRules(v).join()).toMatch(/酒馆.*权重/);
});

it('同种子复现，首破和付费刷新保留锁位；局中改权只影响下一次抽选', () => {
  const v = defaults();
  v['tavern.slots'] = 2;
  weights(v,{G01:1,G02:1});
  const s = open(v);
  expect(s.tavern).toEqual(open(v).tavern);
  expect(refreshBlock(s)).toBe('');
  toggleLock(s,1);
  const locked = s.tavern.slots[1].id!;
  const initial = structuredClone(s.tavern);
  const natural = {...v};
  weights(natural,{G23:1});
  const copy = trialFrom(s,{name:'首破刷新',values:natural});
  expect(copy.tavern).toEqual(initial);
  for (let i = 0; i < 2; i++) onTavernClear(copy);
  expect(copy.tavern.slots).toEqual(initial.slots);
  onTavernClear(copy);
  expect(shown(copy)).toEqual(['G23',locked]);
  expect(copy.wallet.gold).toBe(600);
  const old = structuredClone(copy.tavern);
  const edited = {...v};
  weights(edited,{G25:1});
  const trial = trialFrom(copy,{name:'改权重',values:edited});
  const odds = tavernOdds(trial);
  expect(odds[0]).toContain('独立有放回');
  expect(odds[1]).toContain('G25 100%');
  expect(odds[1]).toContain(`${locked} 0%`);
  expect(odds[2]).toMatch(/第 2 格.*已锁定/);
  expect(trial.trialPlan?.values).toEqual(edited);
  expect(trial.tavern).toEqual(old);
  refreshTavern(trial);
  expect(trial.wallet.gold).toBe(550);
  expect(shown(trial)).toEqual(['G25',locked]);
  expect(trial.tavern.slots[1]).toEqual({id:locked,locked:true});
  expect(trial.tavern.clears).toBe(3);
  expect(trial).not.toHaveProperty('bonus');
  expect(copy.tavern).toEqual(old);
  expect(s.tavern).toEqual(initial);
});

it('全名册须可招募；移除的模板不进权重表，候选或已招伪造资格时拒绝', () => {
  const r = structuredClone(ROSTER);
  r.G29.tavern = false;
  expect(validateRoster(r).join()).toMatch(/G29.*须可在酒馆招募/);
  delete r.G29;
  const v = defaults(r);
  v['tavern.slots'] = 15;
  weights(v,{G01:1,G31:1},r);
  const s = open(v,r);
  const ids = s.tavern.slots.map(slot => slot.id);
  expect(ids).not.toContain('G29');
  expect(tavernOdds(s)[1]).toContain('G31');
  expect(ids.filter(Boolean)).toHaveLength(15);
  expect(new Set(ids).size).toBeLessThan(15);
  expect(v).not.toHaveProperty(['tavern.weight.G29']);
  expect(() => validateTavern(s)).not.toThrow();
  expect(refreshBlock(s)).toBe('');
  s.tavern.slots[0].id = 'G29';
  expect(() => validateTavern(s)).toThrow(/资格/);
  expect(() => recruit(s,'G29')).toThrow();
  expect(s.wallet.gold).toBe(600);
  s.tavern.slots[0].id = ids[0];
  s.hired.push('G29');
  expect(() => validateTavern(s)).toThrow(/资格/);
});

it('锁将后招募的实际成长与预览一致，同名不消耗其他格的概率', () => {
  const v = defaults();
  weights(v,{G23:1});
  const s = open(v);
  expect(s.tavern).toEqual(initTavern('招贤',ROSTER,[],v));
  expect(s.tavern.slots.map(x => x.id)).toEqual(Array(5).fill('G23'));
  const odds = conditionalOdds(v,s);
  expect(odds[1]).toContain('许褚 G23 100%');
  const html = renderToStaticMarkup(createElement(Tavern,{s,panel:'tavern',target:'',open:()=>{},close:()=>{},run:()=>false,speed:()=>{},rate:1}));
  expect(html).not.toContain('求贤');
  expect(html).toContain('查看下次刷新概率');
  expect(html).toContain('勇武 110');
  expect(html).toContain('统帅 66');
  expect(html).toContain('带兵上限 710');
  toggleLock(s,0);
  recruit(s,'G23',0);
  expect(s.wallet.gold).toBe(400);
  expect(s.tavern.slots[0]).toEqual({id:null,locked:false});
  expect(s.heroes.G23.stats.bravery).toBe(110);
  expect(s.heroes.G23.leadership).toBe(66);
  expect(cap(s.heroes.G23,s)).toBe(710);
  expect(conditionalOdds(v,s)[1]).toBe(odds[1]);
  expect(() => validateTavern(s)).not.toThrow();
});

it('试调全链路：实际抽将、招募、读档、同批出征及战报保留三将实绩', () => {
  const v = defaults();
  const orders = [
    {hero:'G22',troop:'archer_1',count:100},
    {hero:'G23',troop:'infantry_1',count:100},
    {hero:'G25',troop:'cavalry_1',count:100},
  ] as const;
  weights(v,{G22:1,G23:1,G25:1});
  // §33.2 三笔按 200、400、400 扣款。给连击留足目标，许褚以低兵门槛覆盖全场。
  Object.assign(v, {'start.gold':1050, 'tavern.slots':30,
    'guard.1.teams.min':30, 'guard.1.teams.max':30, 'guard.1.base':10,
    'troop.archer.gridRange':30, 'troop.cavalry.gridRange':30, 'troop.infantry.gridRange':30,
    'skill.last_stand.threshold':100, 'skill.last_stand.side':61});
  const s = open(v);
  for (const {hero} of orders) recruit(s,hero,s.tavern.slots.findIndex(slot => slot.id === hero));
  expect(s.wallet.gold).toBe(50);
  const loaded = decode(encode(s));
  expect(loaded.tavern).toEqual(s.tavern);
  const city = getCityNeighbors(loaded.roads,'home').find(id => loaded.cities[id].tier === 1)!;
  dispatch(loaded,city,[...orders]);
  advance(loaded,100);
  const restored = decode(encode(loaded));
  const report = restored.reports[0];
  const html = renderToStaticMarkup(createElement(Reports,{s:restored,panel:'reports',target:report.id,open:()=>{},close:()=>{},run:()=>false,speed:()=>{},rate:1}));
  expect(report.lines).toEqual(loaded.reports[0].lines);
  expect(report.lines).toHaveLength(orders.length);
  expect(html).not.toContain('兵种不符');
  for (const {hero,troop} of orders) {
    const line = report.lines.find(l => l.hero === hero)!;
    expect(line).toMatchObject({troop,skillStage:1,sent:100});
    expect(line.kills).toBeGreaterThan(0);
    expect(html).toContain(`武将技 · ${ROSTER[hero].skill.name}`);
    if (hero === 'G23') expect(line.kills).toBeGreaterThan(20);
    else {
      expect(line.segments).toBeGreaterThanOrEqual(hero === 'G22' ? 2 : 4);
      expect(html).toContain(`连击 ${line.segments} 段`);
    }
  }
});
