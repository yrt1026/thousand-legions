import { expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup as render } from 'react-dom/server';
import { hire, staffed } from './m79-fixture';
import { trialFrom } from '../src/m1/debugSchemes';
import { dispatch, retreat } from '../src/m1/world';
import { frontierOrigins } from '../src/m1/worldMap';
import { Reports } from '../src/m1/panelsReports';
import { Heroes } from '../src/m1/panelsHeroes';
import { equip, finalFive } from '../src/m1/economy';
import { Dispatch, initialDraft } from '../src/m1/App';
import { Tavern } from '../src/m1/panelsSupply';
import { Tech } from '../src/m1/StrategyPanel';
import { Battle } from '../src/m1/panelsBattle';
import { previewAutoEquip } from '../src/m1/autoEquip';
import { AutoEquip } from '../src/m1/AutoEquip';
import type { Campaign } from '../src/m1/types';
import { actionSummary } from '../src/m1/battleView';
import { eventText, liveModel, scene, type Event, type Model, type Unit } from '../src/m1/m2Field';

const frontier = (s:Campaign) => Object.keys(s.cities).find(id => frontierOrigins(s,id).includes('home'))!;
const props = (s:Campaign, target:string) => ({s,target,panel:'reports',rate:0 as const,
  open() {}, close() {}, speed() {}, run:()=>false});
const text = (html:string) => html.replace(/<[^>]+>/g,'').replace(/\s+/g,' ');

it('出征、酒馆、军略和观战采用有效技能；同场增援沿用战场参数，恢复草案不再免粮',()=>{
  let s=staffed('增援版次',['G04','G06']);
  const target=frontier(s);
  s.wallet.gold=400;
  hire(s,'G09');
  s.tavern.slots[0].id='G06';
  s.strategy.chosen=['借力','整军'];
  const orders=()=>render(createElement(Dispatch,{s,target}));
  const show=()=>text(render(createElement(Battle,props(s,target))));
  const modern=orders();
  expect(modern).not.toMatch(/wall-G04|未开启|截粮|收编|零耗粮/);
  for(const part of ['七进七出','永久统帅','实损进度 0 / 100','正常行动']) expect(text(modern)).toContain(part);
  expect(text(render(createElement(Tavern,props(s,''))))).not.toMatch(/截粮|收编/);
  expect(text(render(createElement(Tech,props(s,''))))).not.toMatch(/战前开启|不超过开场兵力/);
  dispatch(s,target,[{hero:'G06',troop:'cavalry_1',count:10}]);
  expect(show()).toContain('七进七出');
  expect(show()).not.toMatch(/截粮|收编/);
  const details=(id:string)=>text(render(createElement(Heroes,props(s,id))));
  expect(details('G06')).toContain('行动顺序和次数仍按轮初敏捷');
  expect(details('G04')).toContain('反击、反伤、派生和持续伤害不触发');
  s=trialFrom(s,{name:'技能试调',values:{...s.rules,'skill.G06.segments':4,'skill.G04.toughnessRate':50}});
  expect(show()).toContain('下次主动普攻 2 段');
  const [locked,next]=details('G06').split('下次出征');
  expect(locked).toContain('主动普攻 2 段');
  expect(locked).not.toContain('主动普攻 4 段');
  expect(next).toContain('主动普攻 4 段');
  expect(next).not.toMatch(/截粮|立即获得 3 粮/);
  expect(orders()).not.toMatch(/wall-G04|收编/);
  expect(text(orders())).toContain('反伤基数 110');
  const draft=initialDraft(s,target);
  draft.orders.G04.wall=true; draft.orders.G04.count=100; draft.team=['G04'];
  const book={last:{target,draft},troops:new Map()};
  const restore=()=>render(createElement(Dispatch,{s,target,book}));
  expect(text(restore())).toContain('各队首次行动合计 30 粮');
  retreat(s,target);
  const restored=restore();
  expect(text(restored)).toContain('各队首次行动合计 30 粮');
  expect(restored).not.toMatch(/未开启|坚壁无法|坚壁固守/);
  // 借力仅对有反击或反伤的队伍生效，不能把其他队的提示算在曹操身上。
  const card=(id:string)=>text(restored.split(`data-testid="dispatch-${id}"`)[1].split('</article>')[0]);
  expect(card('G04')).toContain('反伤基数 55');
  expect(card('G04')).toContain('借力');
  expect(card('G04')).not.toContain('本队不生效');
  expect(card('G06')).toContain('无反击或反伤，本队不生效');
});

it('黄忠射程与目标数独立增长，强弓只加普攻；换装预览用中文展示射程与段数',()=>{
  const s=staffed('射程与段数',['G21','G06']), target=frontier(s);
  s.strategy.chosen=['强弓'];
  for (const key of ['bravery','agility'] as const) s.gear.push({id:key,name:key,city:'home',slot:'weapon',material:1,quality:2,
    base:{key,value:140},normal:[],special:[]});
  const preview=(id:string)=>text(render(createElement(AutoEquip,{...props(s,id),plan:previewAutoEquip(s,id),finish(){}})));
  expect(preview('G21')).toContain('射程加成 0 格 → 1 格');
  expect(preview('G06')).toContain('连击 2 段 → 3 段');
  expect(preview('G06')).not.toMatch(/未开启坚壁|截粮|segments/);
  equip(s,'G21','bravery');
  const range='普攻射程 5 格 · 技能射程 4 格';
  expect(text(render(createElement(Dispatch,{s,target})))).toContain(range);
  dispatch(s,target,[{hero:'G21',troop:'archer_1',count:30}]);
  const [locked,next]=text(render(createElement(Heroes,props(s,'G21')))).split('下次出征');
  for (const view of [locked,next]) for(const part of [range,'9×9','至多 3 队','勇武 250 / 1000','独立算伤']) expect(view).toContain(part);
});

it('补装按同模板个体永久点计算百分比收益；统帅加攻和坚韧反伤显示实际增量',()=>{
  const s=staffed('同名配装',['G09','G04']);
  s.wallet.gold=400;
  hire(s,'G09');
  s.heroes['G09#2'].skillGrowth={points:100,remainder:0};
  s.gear.push({id:'flag',name:'旗',city:'home',slot:'weapon',material:1,quality:2,
    base:{key:'leadership',value:10},normal:[{key:'leadershipPct',value:10}],special:[]});
  const row=previewAutoEquip(s).changes[0];
  expect(row.id).toBe('G09#2');
  expect(row.skillChanges).toContainEqual(expect.objectContaining({key:'attackBonus',axis:'leadership',before:row.before.leadership/2,after:row.after.leadership/2}));
  s.gear.push({id:'shield',name:'盾',city:'home',slot:'armor',material:1,quality:2,
    base:{key:'toughness',value:11},normal:[],special:[]});
  expect(text(render(createElement(AutoEquip,{...props(s,'G04'),plan:previewAutoEquip(s,'G04'),finish(){}})))).toContain('反伤基数 110 → 121');
});

it('面板区分原始永久点和百分比后五维，按本人战场成本展示余数，错兵种保留点数', () => {
  let s=staffed('成长面板',['G09','G06']);
  const city=frontier(s);
  const g=s.heroes.G09;
  g.skillGrowth={points:3,remainder:97};
  s.strategy.chosen=['韩信点兵'];
  s.rules['strategy.韩信点兵']=50;
  const view=()=>text(render(createElement(Heroes,props(s,'G09'))));
  const n=finalFive(s,g).leadership;
  expect(view()).toContain(`永久统帅 +3 · 最终统帅 ${n}`);
  expect(view()).toContain('实损进度 97 / 106 · 下一点还需 9');
  expect(view()).toContain(`统帅 ${n}（+${n-g.leadership-3}）`);
  dispatch(s,city,[{hero:'G09',troop:'cavalry_1',count:10}]);
  s=trialFrom(s,{name:'成长试调',values:{...s.rules,'skill.G09.growthBase':40,'skill.G09.growthStep':4}});
  const [locked,next]=view().split('下次出征');
  expect(locked).toContain('兵种不符，本战不发动');
  expect(locked).toContain('永久统帅 +3');
  expect(locked).toContain('实损进度 97 / 106');
  expect(locked).toContain('兵种不符，保留点数，暂停累计');
  expect(locked).not.toMatch(/统帅转|本人主动普攻攻击值/);
  expect(next).toContain('实损进度 97 / 52');
  expect(next).toContain('下次有效实损');
  expect(next).not.toMatch(/收编|还需 -/);
});

it('战报只展示本战技能实录，零成长和缺失记录均不显示旧收益', () => {
  const s=staffed('战报版次',['G06','G09']), city=frontier(s);
  dispatch(s,city,[{hero:'G06',troop:'cavalry_1',count:10},{hero:'G09',troop:'infantry_1',count:10}]);
  const entry=liveModel(s.battles[city],undefined,0).units;
  expect(entry.filter(u=>u.side==='attacker').map(u=>u.generalId)).toEqual(['G06','G09']);
  retreat(s,city);
  const report=s.reports[0];
  expect(report.summary).not.toHaveProperty('replay');
  const view=()=>text(render(createElement(Reports,props(s,report.id))));
  const zhao=report.lines.find(l=>l.hero==='G06')!, liu=report.lines.find(l=>l.hero==='G09')!;
  Object.assign(zhao,{growthPoints:0,growthLoss:59,segments:4,pursuits:1});
  Object.assign(liu,{growthPoints:2,growthLoss:211,recruits:20});
  const modern=view();
  expect(modern).not.toMatch(/截粮|收编|本人实杀/);
  for(const term of ['七进七出','永久统帅','成长实损 59','连击 4 段','追击 1 次','统帅 +2','新兵 +20']) expect(modern).toContain(term);
  expect(modern).not.toContain('回放');
  for(const line of report.lines) for(const key of ['growthPoints','growthLoss','recruits','segments','pursuits'] as const) delete line[key];
  zhao.seized=57; liu.converted=12;
  const missing=view();
  expect(missing).toContain('本战无生效记录');
  expect(missing).not.toMatch(/截粮|收编|成长实损 59|新兵 \+20/);
  expect(missing).toContain('七进七出');
  expect(missing).not.toContain('回放');
});

it('命中后才加本段技能新兵与上限，增援不预支轮末成长；无新兵的动作只记吸血', () => {
  const start:Unit = {uid:'a',generalId:'G09',name:'刘备',side:'attacker',category:'infantry',tier:1,
    col:1,row:2,count:30,maxCount:30,capacity:500};
  const attack:Event = {round:2,actorUid:'a',actorName:'刘备',side:'attacker',action:'attack',message:'普攻',drained:3};
  const hit = {...attack,recruits:20}, follow = {...attack,drained:0,recruits:10};
  const m:Model = {field:{} as Model['field'],round:2,rate:0,previous:[start],events:[hit,follow],
    units:[{...start,count:63,capacity:530}],roster:[{...start,initialCount:30,capacity:530}]};
  const at = (event:Event,t=.5) => scene(m,[event],.01,t).units[0];
  expect(at(hit,.1)).toEqual(start);
  expect(at(hit)).toMatchObject({count:53,capacity:520});
  expect(at(follow)).toMatchObject({count:63,capacity:530});
  expect(eventText(hit)).toContain('新兵 +20');
  expect(eventText({...hit,message:'普攻，实损 205，新兵 +20'}).match(/新兵 \+20/g)).toHaveLength(1);
  expect(eventText({...hit,message:'刘备攻击新兵营'})).toContain('新兵 +20');
  expect(actionSummary(m.events,0)).toContain('新兵 +20');
  const enter:Event = {...attack,action:'enter',drained:0,to:{col:1,row:2}};
  m.previous=[];
  m.events.unshift(enter);
  for (const units of [m.units,[]]) {
    m.units=units;
    expect(at(enter)).toMatchObject({count:30,capacity:500});
    expect(at(hit)).toMatchObject({count:53,capacity:520});
  }
  m.previous=[start]; m.events=[attack];
  expect(at(attack)).toMatchObject({count:33,capacity:500});
  expect(eventText(attack)).not.toContain('新兵');
  expect(start).toMatchObject({count:30,capacity:500});
});

it('同名队伍按 UID 补兵，未补兵的增援与无上限的旧兵牌不受影响',()=>{
  const base:Unit={uid:'a',generalId:'G09',name:'刘备',side:'attacker',category:'infantry',tier:1,col:1,row:2,count:10,maxCount:30};
  const enter:Event={actorUid:'b',actorName:'刘备',side:'attacker',action:'enter',message:'到场',to:{row:3,col:2}};
  const hit:Event={actorUid:'a',actorName:'刘备',side:'attacker',action:'counter',message:'反击',recruits:10};
  const other={...base,uid:'b',generalId:'G09#2',capacity:620,...enter.to,count:30,starved:false,stunned:false};
  const m:Model={field:{} as Model['field'],round:2,rate:0,events:[enter,hit],units:[other],previous:[base]};
  const original=structuredClone(m);
  expect(scene(m,[hit],.5,.24).units).toEqual([{...base,count:20,capacity:40},other]);
  expect(m).toEqual(original);
  for(const recruits of [0,undefined]) {
    const plain={...hit,recruits};
    expect(scene({...m,events:[enter,plain]},[plain],.5,.24).units).toEqual([base,other]);
    expect(eventText(plain)).not.toContain('新兵');
  }
});
