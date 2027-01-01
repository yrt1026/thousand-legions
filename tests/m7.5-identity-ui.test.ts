import { createElement } from 'react';
import { renderToStaticMarkup as render } from 'react-dom/server';
import { expect, it } from 'vitest';
import { Dispatch, World, draftIssue, editDraft, initialDraft, toggleDraft } from '../src/m1/App';
import { Panels } from '../src/m1/Panels';
import { heroName } from '../src/m1/armoryInfo';
import { allocateXP, equip, previewXP } from '../src/m1/economy';
import { layout, liveModel, type Model } from '../src/m1/m2Field';
import { drawUnits } from '../src/m1/m2Units';
import { ROSTER } from '../src/m1/roster';
import type { Campaign } from '../src/m1/types';
import { advance, dispatch, freezeRoster, roundDays, startCampaign } from '../src/m1/world';
import { frontierOrigins } from '../src/m1/worldMap';
import { hire } from './m79-fixture';

const frontier = (s:Campaign) => Object.keys(s.cities).find(id => frontierOrigins(s,id).includes('home'))!;

function panel(s:Campaign, panel:string, target='') {
  const unexpected = () => { throw Error('预览不应执行操作'); };
  return render(createElement(Panels,{s,panel,target,rate:0,open:unexpected,close:unexpected,run:unexpected,speed:unexpected}));
}

function hireAnother(s:Campaign,id:string) {
  hire(s,id);
}

// 用正常空酒馆开局和真实招募安排身份测试队伍。
function withArcher(seed:string, roster=ROSTER) {
  const s = startCampaign(seed,undefined,roster);
  s.wallet.gold=100000;
  hire(s,'G21');
  return s;
}

it('空开局不渲染筹备选择；真实同名招募按获得史续号，异模板同名显式标识', () => {
  const s=startCampaign('identity-empty');
  expect(Object.keys(s.heroes)).toEqual([]);
  expect(s.hired).toEqual([]);
  const draft = structuredClone(ROSTER);
  expect(heroName(draft,'G31')).toBe('文丑 #1');
  draft.G29.name = '文丑';
  expect(heroName(draft,'G31#2')).toBe('文丑 #2〔G31〕');
  const frozen = freezeRoster(draft);
  expect(heroName(frozen,'G29')).toBe('文丑 #1〔G29〕');
  expect(heroName(frozen,'G31')).toBe('文丑 #1〔G31〕');
  hireAnother(s,'G21');
  hireAnother(s,'G21');
  expect(s.hired).toEqual(['G21','G21#2']);
  expect(heroName(s.roster,'G21#2')).toBe('黄忠 #2');
});

it('武将详情与换装按人定位；排序不重编号，独立显示等级、武器与移交双方', () => {
  const s = withArcher('instance-gear');
  expect(panel(s,'heroes','G21').split('data-hero-detail="G21"')[1].split('</h3>')[0]).toContain('黄忠 #1');
  hireAnother(s,'G21');
  s.heroes = Object.fromEntries(Object.entries(s.heroes).reverse());
  s.sharedXP = 10000;
  allocateXP(s,previewXP(s,'G21#2',2));
  s.gear.push({id:'book',name:'兵书',slot:'weapon',city:'home',material:1,quality:2,
    base:{key:'intellect',value:66},normal:[],special:[{key:'chain',value:1}]});
  equip(s,'G21#2','book');
  const detail = (id:string) => panel(s,'heroes',id).split(`data-hero-detail="${id}"`)[1];
  expect(detail('G21')).toContain('黄忠 #1　Lv.1');
  expect(detail('G21')).not.toContain('data-equipped="book"');
  expect(detail('G21#2')).toContain('黄忠 #2　Lv.2');
  expect(detail('G21#2')).toContain('data-recommend="G21#2"');
  expect(detail('G21#2')).toContain('data-equipped="book"');
  const bag = panel(s,'gear','book');
  expect(bag).toContain('data-recipient="G21#2"');
  expect(bag).toContain('黄忠 #2穿戴中');
  const picker = panel(s,'gear','slot:G21:weapon');
  expect(picker).toContain('移交给黄忠 #1');
  expect(picker).toContain('黄忠 #2 · 卸下后');
  equip(s,'G21','book','G21#2');
  expect(panel(s,'gear','slot:G21#2:weapon')).toContain('移交给黄忠 #2');
  expect(detail('G21#2')).not.toContain('data-equipped="book"');
  expect(detail('G21')).toContain('data-equipped="book"');
});

it('地图、配兵草稿和军略预览区分同模板两人，只编辑第二人的兵数和兵种', () => {
  const s = withArcher('instance-dispatch');
  hireAnother(s,'G21');
  s.strategy.chosen = ['先声夺人'];
  const target = frontier(s);
  const chosen = toggleDraft(toggleDraft(initialDraft(s,target),'G21'),'G21#2');
  const first = editDraft(chosen,'G21',{count:70});
  const draft = editDraft(first,'G21#2',{count:32,troop:'infantry_1'});
  expect(draftIssue(s,target,editDraft(draft,'G21#2',{count:0}))).toContain('黄忠 #2带兵数');
  expect(draftIssue(s,target,draft)).toBe('');
  const book = {last:{target,draft},troops:new Map()};
  const html = render(createElement(Dispatch,{s,target,book}));
  const map = render(createElement(World,{s}));
  for (const [id,name,count] of [['G21','黄忠 #1',70],['G21#2','黄忠 #2',32]] as const) {
    expect(map.split(`data-testid="general-${id}"`)[1].split('</button>')[0]).toContain(name);
    expect(html).toContain(`${name} · ${count} 兵`);
    const row = html.split(`data-testid="dispatch-${id}"`)[1].split('</article>')[0];
    expect(row).toContain(`aria-label="${name}带兵数"`);
    expect(row).toContain(`data-ready-strategy="${id}"`);
    expect(row.includes('兵种不符')).toBe(id === 'G21#2');
  }
});

it('妙手回春说明不漏掉后招、不同等级档的同模板治疗者', () => {
  const d = structuredClone(ROSTER.G27);
  d.skill.stages = [{level:2,values:{...d.skill.values,heal:120}}];
  const s = startCampaign('instance-strategy',undefined,{...ROSTER,G27:d});
  s.wallet.gold=100000;
  hire(s,'G27');
  hireAnother(s,'G27');
  s.sharedXP = 10000;
  allocateXP(s,previewXP(s,'G27#2',2));
  s.strategy.chosen = ['妙手回春'];
  const html = panel(s,'tech');
  for (const [n,heal] of [[1,18],[2,120]]) {
    const label = `华佗 #${n} · 青囊济世（第 ${n} 档）：`;
    const note = html.split(label)[1].split('。');
    expect(note[0]).toBe(`缺失兵力的 ${heal}% + 智谋 × 25%`);
    expect(note[1]).not.toBe('当前无法溢出');
  }
});

function doubleBattle() {
  const s = withArcher('instance-battle');
  hireAnother(s,'G21');
  const target = frontier(s);
  s.rules['combat.roundLimit'] = 1;
  dispatch(s,target,[{hero:'G21',troop:'archer_1',count:70},{hero:'G21#2',troop:'infantry_1',count:32}]);
  const battle = s.battles[target];
  const second = battle.units.find(u => u.generalId === 'G21#2')!;
  s.view = {mode:'watch',ids:['G21#2'],scene:battle.id,selected:second.uid};
  return {s,target,battle,second};
}

function checkWatchList(html:string) {
  const list = html.split('名单 · ')[1].split('</details>')[0];
  expect(list).toContain('value="G21"/>黄忠 #1');
  expect(list).toContain('checked="" value="G21#2"/>黄忠 #2');
  expect(list.match(/checked=""/g)).toHaveLength(1);
}

it('战场检视、撤回与重点关注均指向 #2，队名和头像不丢失', () => {
  const {s,target} = doubleBattle();
  const html = panel(s,'battle',target);
  checkWatchList(html);
  expect(html).toContain('撤回黄忠 #2一队');
  expect(html).toContain('G21#2 · 武将技「百步穿杨」');
  expect(html).toContain('title="黄忠 #2 · G21"');
  const canvas = html.split('<canvas aria-label="')[1].split('"')[0];
  expect(canvas).toContain('黄忠 #1·弓兵');
  expect(canvas).toContain('黄忠 #2·步兵');
});

function checkPortraits(model:Model) {
  const face = {src:'/assets/generals/gen_g21_huangzhong.webp',width:300} as HTMLImageElement;
  const images:unknown[] = [], names:string[] = [];
  const ctx = new Proxy({measureText:(text:string)=>({width:text.length*12}),
    drawImage:(image:unknown)=>images.push(image),fillText:(text:string)=>names.push(text)},
    {get:(o,k)=>Reflect.get(o,k)??(()=>{})}) as unknown as CanvasRenderingContext2D;
  drawUnits(ctx,layout(model.field,1400,900),model,{'hero:G21':face},[],1);
  expect(names).toEqual(expect.arrayContaining(['黄忠 #1','黄忠 #2']));
  expect(images).toEqual([face,face]);
}

it('实时棋盘按模板取同一画像，按个体绘制两枚独立名签', () => {
  const {s,battle} = doubleBattle();
  checkPortraits(liveModel(battle,undefined,0));
  advance(s,roundDays(s.rules));
  const {summary}=s.reports[0];
  expect(summary).not.toHaveProperty('replay');
  expect(summary.unitStats.filter(u=>u.side==='attacker').map(u=>u.generalId).sort()).toEqual(['G21','G21#2']);
});

it('战报按人列兵种、投入和实际技能条件，保留 #2 的参战身份', () => {
  const {s,second} = doubleBattle();
  advance(s,roundDays(s.rules));
  const report = s.reports[0];
  const html = panel(s,'reports',report.id);
  const rows = html.split('<th scope="row">').slice(1).map(row => row.split('</tr>')[0]);
  expect(rows).toHaveLength(2);
  for (const [id,name,troop,count] of [['G21','黄忠 #1','弓兵',70],['G21#2','黄忠 #2','步兵',32]] as const) {
    const row = rows.find(row => row.includes(`title="${name} · G21"`))!;
    expect(row).toContain('gen_g21_huangzhong');
    expect(row).toContain(`</span>${name}</th><td>${troop}</td><td>${count}</td>`);
    const effects = html.split(`data-effects="${id}"`)[1].split(/data-effects=|<\/dd>/)[0];
    expect(effects).toContain(`<b>${name}〔${id}〕</b>`);
    expect(effects.includes('兵种不符')).toBe(id === 'G21#2');
    expect(effects).not.toContain(id === 'G21' ? '黄忠 #2' : '黄忠 #1');
  }
  expect(report.summary.unitStats.find(u=>u.uid===second.uid)).toMatchObject({generalId:'G21#2',initialCount:32});
  expect(html).not.toMatch(/回放|data-replay/);
});

it('同名异模板的首人同场时，检视与战报各自标明模板，技能归属不叠写编号', () => {
  const roster = {...ROSTER,G29:{...ROSTER.G29,name:ROSTER.G21.name}};
  const s = withArcher('instance-homonym',roster);
  hireAnother(s,'G29');
  const target = frontier(s);
  s.rules['combat.roundLimit'] = 1;
  dispatch(s,target,[{hero:'G21',troop:'archer_1',count:70},{hero:'G29',troop:'cavalry_1',count:32}]);
  const live = panel(s,'battle',target);
  advance(s,roundDays(s.rules));
  const report = s.reports[0];
  const text = panel(s,'reports',report.id);
  expect(text).not.toContain('回放');
  for (const id of ['G21','G29']) {
    const name = `黄忠 #1〔${id}〕`;
    expect(live.split('<canvas aria-label="')[1].split('"')[0]).toContain(name);
    expect(report.lines.filter(line=>line.hero===id)).toHaveLength(1);
    expect(text.split(`data-effects="${id}"`)[1].split('</b>')[0]).toBe(`><b>${name}`);
  }
});
