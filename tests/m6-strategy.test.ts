import { expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { Tech } from '../src/m1/StrategyPanel';
import type { PanelProps } from '../src/m1/panelsShared';
import { ROSTER } from '../src/m1/roster';
import { canRefresh, exhausted, grantStrategy, initStrategy, nextStrategy, openStrategy, pickStrategy, refreshStrategy,
  strategyRules, suitable, validateStrategy } from '../src/m1/strategy';
import { conditionalOdds, params, strategyIds, strategyPool, validateDomain } from '../src/m1/strategy.params';
import type { Campaign } from '../src/m1/types';

// 只预置城池，模拟结算先发放、再记首破的固定顺序；不依赖世界生成或开战。
function fixture(n = 24) {
  const cities = Object.fromEntries(['home','LY', ...Array.from({length:n}, (_,i) => `c${i+1}`)].map(id => {
    const tier = id === 'home' ? 0 : id === 'LY' ? 7 : Number(id.slice(1)) % 6 + 1;
    return [id, {id,tier,strong:tier >= 4 && tier < 7,firstCleared:id === 'home'}];
  }));
  return { cities, clearedBefore:0, strategy:initStrategy('军略·同轮'), heroes:{}, roster:{}, battles:{}, goals:[],
    rules:Object.fromEntries(params.map(p => [p.key,p.value])) } as unknown as Campaign;
}
function capture(s: Campaign, n: number) {
  const c = s.cities[`c${n}`];
  const granted = grantStrategy(s,c);
  c.firstCleared = true;
  return granted;
}

it('累计 1、3、6、10…发放，不需消费；大地图积累超过全池种类数仍可存读', () => {
  const s = fixture(998);
  expect(grantStrategy(s,s.cities.home)).toBe(false);
  expect(grantStrategy(s,s.cities.LY)).toBe(false);
  const grants: number[] = [];
  for (let i=1; i<=998; i++) if (capture(s,i)) grants.push(i);
  expect(grants.slice(0,6)).toEqual([1,3,6,10,15,21]);
  expect(grants).toHaveLength(44);
  expect(s.strategy).toMatchObject({pending:44,options:[]});
  expect(nextStrategy(s)).toBe(37);
  expect(grantStrategy(s,s.cities.c1)).toBe(false);
  validateStrategy(s);
});

it('试调新局独立改变首档、每档新增城数的增量与每次发放量', () => {
  const s = fixture();
  Object.assign(s.rules, {'strategy.first':2,'strategy.interval':3,'strategy.grant':2});
  const grants: number[] = [];
  for (let i=1; i<=16; i++) if (capture(s,i)) grants.push(i);
  expect(grants).toEqual([2,7,15]);
  expect(nextStrategy(s)).toBe(10);
  expect(s.strategy.pending).toBe(6);
});

const axes = ['勇冠三军','运筹帷幄','铁壁铜墙','兵贵神速','韩信点兵'];
const numeric = ['势如破竹','以逸待劳','围攻','身经百战','先声夺人','破釜沉舟','斩将','借力','夹击','取资','破关',...axes];
function only(s: Campaign, ...ids: string[]) {
  for (const id of strategyIds) s.rules[`strategy.${id}.weight`] = Number(ids.includes(id));
}

function render(s: Campaign) {
  return renderToStaticMarkup(createElement(Tech,{s} as PanelProps));
}

it('保底读取未战守军汇总，按同城存活队而不按原始队数；无效技能仍能自由抽', () => {
  const s = fixture(1);
  const c = s.cities.LY;
  Object.assign(c,{garrisonUnits:[],guards:{teams:3}});
  s.roster = ROSTER;
  s.heroes.G21 = {id:'G21',level:1} as Campaign['heroes'][string];
  capture(s,1);
  expect(suitable(s,'策应')).toBe(true);
  expect(c.garrisonUnits).toEqual([]);
  Object.assign(c,{garrisonUnits:[{count:0,maxCount:10},{count:2,maxCount:10},{count:0,maxCount:10}]});
  expect(suitable(s,'策应')).toBe(false);
  expect(suitable(s,'先声夺人')).toBe(true);
  only(s,'强弓','策应','横扫');
  s.rules['strategy.slots'] = 1;
  expect(conditionalOdds(s.rules,s).at(-1)).toContain('保底：强弓 100%');
  openStrategy(s);
  expect(s.strategy.options).toEqual(['强弓']);
  refreshStrategy(s,0);
  expect(['策应','横扫']).toContain(s.strategy.options[0]);
});

it('保底读取当前升级档及其试调值，百步不把射程外序号当成合法目标', () => {
  const s = fixture(0);
  Object.assign(s.cities.LY,{garrisonUnits:[],guards:{teams:9000}});
  const d = structuredClone(ROSTER.G21);
  d.skill.stages = [{level:10,values:{...d.skill.values,targets:1}}];
  s.roster.G21 = d;
  const g = s.heroes.G21 = {id:'G21',level:1} as Campaign['heroes'][string];
  expect(suitable(s,'策应')).toBe(true);
  g.level=10;
  expect(suitable(s,'策应')).toBe(false);
  s.rules['skill.hundred_paces.stage2.targets'] = 2;
  expect(suitable(s,'策应')).toBe(true);
  for (let i=1;i<=48;i++) s.rules[`combat.target.hundred_paces.${i}`] = 0;
  expect(suitable(s,'先声夺人')).toBe(false);
  s.rules['combat.target.hundred_paces.48'] = 1;
  expect(suitable(s,'先声夺人')).toBe(true);
  expect(suitable(s,'策应')).toBe(false);
});
it('军略页合并同名，列当前进度与差额、下级总值及实际增量，唯一项显式标明', () => {
  const s = fixture();
  for (let i=1; i<=16; i++) capture(s,i);
  s.strategy.chosen = ['势如破竹','势如破竹','取资','取资'];
  s.strategy.pending = 1;
  only(s,'势如破竹','勇冠三军','神行');
  openStrategy(s);
  const html = render(s);
  const text = html.replace(/<[^>]+>/g,'').replace(/\s/g,'');
  expect(text).toContain('首破进度1/6');
  expect(text).toContain('还差5城');
  expect(text).toContain('【唯一】');
  expect(text).toContain('勇武+10%');
  expect(text).toContain('当前2级');
  expect(text).toContain('下级3级');
  expect(text).toContain('本次增量');
  for (const value of ['7.07%','8.66%','1.59%','28.28%','34.64%','6.36%','141金','173金','32金']) expect(text).toContain(value);
  expect(html.match(/data-strategy="取资"/g)).toHaveLength(1);
  expect(html.match(/data-strategy="势如破竹"/g)).toHaveLength(2);
  s.outcome = 'abandon';
  expect(render(s)).not.toContain('data-pick');
});

it('在已有全部军略的只读页可见五维和首破限制，显示无缺项', () => {
  const s = fixture();
  Object.assign(s.rules, {'combat.savingCap':60,'combat.guardCap':60,'strategy.策应.min':2,'strategy.夹击.min':2});
  s.strategy.chosen = [...strategyIds];
  s.outcome = 'victory';
  const html = render(s);
  expect(html).not.toMatch(/undefined|NaN|Infinity/);
  for (const key of ['勇武','智谋','坚韧','敏捷','统帅']) expect(html).toContain(`${key} +10%`);
  expect(html).toContain('不影响击杀掉落');
  expect(html.match(/【唯一】/g)).toHaveLength(20);
  expect(html).not.toContain('疾行');
  expect(html).toContain('神行');
});

it('§33 妙手回春保底和说明同时看青囊智谋项、缺失比例及当前等级档', () => {
  const s = fixture();
  const d = structuredClone(ROSTER.G27);
  d.skill.stages = [{level:10, values:{...d.skill.values,heal:120,healRate:0}}];
  s.roster.G27 = d;
  s.strategy.chosen = ['妙手回春'];
  const g = s.heroes.G27 = {id:'G27',level:1} as Campaign['heroes'][string];
  // 缺 1 兵时，首档的智谋 × 25% 已可溢出；仅关闭智谋项后才看比例。
  expect(suitable(s,'妙手回春')).toBe(true);
  expect(render(s)).not.toContain('无法溢出');
  s.rules['skill.green_sac.healRate'] = 0;
  expect(render(s)).toContain('无法溢出');
  expect(suitable(s,'妙手回春')).toBe(false);
  g.level = 10;
  expect(suitable(s,'妙手回春')).toBe(true);
  expect(render(s)).toContain('120%');
  expect(render(s)).not.toContain('无法溢出');
});

it('一项数值池连续升级，重开同轮、已见与选择可存读，教程仅在首次成功确认时记录', () => {
  const s = fixture(998);
  only(s,'勇冠三军');
  for (let i=1; i<=998; i++) capture(s,i);
  expect(s.strategy.pending).toBe(44);
  for (let i=0; i<44; i++) {
    openStrategy(s);
    expect(s.strategy.options).toEqual(['勇冠三军']);
    expect(canRefresh(s,0)).toBe(false);
    expect(() => pickStrategy(s,'固守')).toThrow();
    expect(s.goals).toEqual(i ? ['strategy'] : []);
    validateStrategy(JSON.parse(JSON.stringify(s)));
    pickStrategy(s,'勇冠三军');
    expect(s.goals).toEqual(['strategy']);
  }
  expect(s.strategy.chosen).toEqual(Array(44).fill('勇冠三军'));
  expect(s.strategy.pending).toBe(0);
  validateStrategy(s);
});

it('唯一项移除、数值项每轮一席，已选次数不改权重；战斗和终局均锁定', () => {
  const s = fixture();
  only(s,'神行','取资','破关');
  for (let i=1; i<=10; i++) capture(s,i);
  for (const id of ['神行','取资','取资']) {
    openStrategy(s);
    pickStrategy(s,id);
  }
  expect(strategyPool(s)).toEqual(['取资','破关']);
  expect(conditionalOdds(s.rules,s).join()).toContain('取资 50%、破关 50%');
  openStrategy(s);
  expect(s.strategy.options).toHaveLength(2);
  for (const state of [{battles:{city:{}}},{outcome:'victory'}]) {
    const locked = Object.assign(structuredClone(s),state) as Campaign;
    expect(() => pickStrategy(locked,'破关')).toThrow();
    expect(() => refreshStrategy(locked,0)).toThrow();
    expect(locked.strategy).toEqual(s.strategy);
  }
  const invalid = structuredClone(s);
  invalid.strategy.chosen[1]='神行';
  expect(() => validateStrategy(invalid)).toThrow(/军略/);
  s.strategy.options.push('神行');
  expect(() => pickStrategy(s,'神行')).toThrow();
});

it('已选全表后仅可升级；同轮见过不再出，单格免费刷新和两条随机进度可恢复', () => {
  const s = fixture(998);
  for (let i=1; i<=998; i++) capture(s,i);
  s.strategy.chosen = [...strategyIds];
  s.strategy.pending -= strategyIds.length;
  expect(strategyPool(s).sort()).toEqual(numeric.filter(id => id !== '取资').sort());
  openStrategy(s);
  refreshStrategy(s,1);
  const copy = JSON.parse(JSON.stringify(s)) as Campaign;
  validateStrategy(copy);
  for (const entry of [s,copy]) {
    openStrategy(entry);
    expect(() => refreshStrategy(entry,1)).toThrow();
    refreshStrategy(entry,0);
    refreshStrategy(entry,2);
    expect(new Set(entry.strategy.seen).size).toBe(6);
    validateStrategy(entry);
  }
  expect(copy.strategy).toEqual(s.strategy);
  copy.strategy.seen[0] = copy.strategy.seen[1];
  expect(() => validateStrategy(copy)).toThrow(/军略/);
});

it('末座强敌首破后不再提供取资；洛阳计作更高威胁，不是取资条件', () => {
  const s = fixture(3);
  only(s,'取资','破关');
  capture(s,1); capture(s,2);
  expect(strategyPool(s)).toEqual(['取资','破关']);
  capture(s,3);
  expect(strategyPool(s)).toEqual(['破关']);
  s.cities.LY.firstCleared=true;
  expect(exhausted(s)).toBe(true);
});

it('全表 36 项各占一个等权位置；16 项正向成长，含两道封顶，不提升触发门槛或提前取整', () => {
  const {rules:v} = fixture();
  expect(new Set(strategyIds).size).toBe(36);
  expect(strategyIds).toHaveLength(36);
  expect(strategyIds).not.toContain('疾行');
  expect(v['strategy.神行']).toBe(1);
  for (const id of axes) expect(v[`strategy.${id}`]).toBe(10);
  for (const id of strategyIds) expect(v[`strategy.${id}.weight`]).toBe(1);
  const out = strategyRules([...strategyIds,...numeric],Object.freeze(v));
  const scaled = new Set([...numeric,'势如破竹.cap','破釜沉舟.cap'].map(id => `strategy.${id}`));
  for (const [key,value] of Object.entries(v)) {
    expect(out[key],key).toBe(scaled.has(key) ? value * Math.sqrt(2) : value);
  }
  expect(strategyRules([],v)).not.toBe(v);
  expect(strategyRules(Array(400).fill('斩将'),v)['strategy.斩将']).toBe(400);
});

it('试调可逐项配置递减指数和首级；不接受非正初值、线性或递增边际', () => {
  const {rules:v} = fixture();
  expect(validateDomain(v)).toEqual([]);
  v['strategy.势如破竹'] = 8;
  v['strategy.势如破竹.exponent'] = 0.25;
  const actual = strategyRules([...Array(16).fill('势如破竹'),'勇冠三军','勇冠三军'],v);
  expect(actual['strategy.势如破竹']).toBe(16);
  expect(actual['strategy.势如破竹.cap']).toBe(40);
  expect(actual['strategy.勇冠三军']).toBe(10 * Math.sqrt(2));
  for (const bad of [0,1,1.01,-1]) {
    expect(validateDomain({...v,'strategy.势如破竹.exponent':bad}).join()).toContain('势如破竹');
  }
  for (const key of ['取资','破釜沉舟.cap','勇冠三军']) {
    expect(validateDomain({...v,[`strategy.${key}`]:0}).join()).toContain(key.split('.')[0]);
  }
});
