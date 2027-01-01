import {describe,it,expect} from 'vitest';
import {hitText,eventText,type Event,type Unit} from '../src/m1/m2Field';
import { appendEvents, beginBattleRound } from '../src/engine/combat/battleSession';

const hero:Unit={uid:'red',generalId:'G02',side:'attacker',name:'吕布',count:117,maxCount:90,category:'infantry',tier:1,col:2,row:2};
const enemy=(i:number):Unit=>({...hero,side:'defender',generalId:undefined,uid:'d'+i,name:'步兵'+i,col:i+3});
const attack={actorUid:hero.uid,actorName:hero.name,side:hero.side,round:2,action:'skill',skillName:'无双',message:'实际战斗',from:{col:2,row:2},
  targetUids:['d0','d1','d2','d3'],targetPositions:[0,1,2,3].map(i=>({col:i+3,row:2})),killed:12,
  drained:15,extra:1,targetResults:[{uid:'d0',dodged:true},{uid:'d1',blocked:true},{uid:'d2',absorbed:7},{uid:'d3',critLayers:3,killed:12}],
} as Event;
describe('§23 目标反馈',()=>{
  it('逐队标出判定，不按总计给每队重复报数',()=>{
    expect([0,1,2,3].map(i=>hitText(attack,i))).toEqual(['闪避','未破防','吸盾7','暴击×3 −12']);
    for(const text of ['吕布','无双','额外1','吸血 +15','(4,3) 闪避','(7,3) 暴击×3 −12']) expect(eventText(attack)).toContain(text);
  });
});

import * as view from '../src/m1/battleView';
const elite={...enemy(4),elite:'必中'} as Unit;
const counter={...attack,actorUid:'d2',actorName:'步兵2',action:'counter',side:'defender',extra:undefined,skillName:undefined,targetResults:[{uid:'red',killed:2}],targetUids:['red'],killed:2} as Event;
it('只折普通敌人；普通队移动接普攻只算一队，精英和追击、额外行动独列',()=>{
  const enemyAttack=(i:number)=>({...counter,actorUid:'d'+i,action:'attack'} as Event);
  const events=[{...enemyAttack(1),action:'move'} as Event,enemyAttack(1),enemyAttack(2),enemyAttack(4),attack,counter,{...attack,pursuit:true},enemyAttack(0),enemyAttack(4)];
  const before=structuredClone(events);
  const turns=view.timeline(events,[hero,enemy(1),enemy(2),elite,enemy(0)]);
  expect(turns.map(t=>[t.uid,t.teams,t.tag])).toEqual([['d1',2,''],['d4',1,''],['red',1,'额外1'],['d2',1,'反击'],['red',1,'追击'],['d0',1,''],['d4',1,'']]);
  expect(events).toEqual(before);
});
it('只计实际判定；反击与衰减不归原攻击者，实录逐队击灭不重复',()=>{
  const death={...counter,actorUid:'d3',action:'destroy'} as Event;
  const events=[attack,death,counter,{...attack,pursuit:true}];
  const result=view.actionSummary(events,0);
  for(const word of ['吕布','无双','命中2队','实损12','击灭1队','吸血 +15','步兵2反击','追击']) expect(result).toContain(word);
  expect(view.actionSummary(events,2)).toContain('实损2');
});
it('镜头只在我方行动跟随；自由、暂停、目标离场、非名单保持原位',()=>{
  const lens:view.Lens={mode:'watch',ids:['G02'],center:{col:7,row:7}};
  expect(view.follow(lens,hero,1)).toEqual({col:2,row:2});
  for(const unit of [undefined,enemy(1),{...hero,generalId:'G01'}]) expect(view.follow(lens,unit,1)).toEqual(lens.center);
  expect(view.follow(lens,hero,0)).toEqual(lens.center);
  expect(view.follow({...lens,mode:'free'},hero,1)).toEqual(lens.center);
  expect(view.follow({...lens,mode:'auto',ids:[]},hero,8)).toEqual({col:2,row:2});
});

import {layout,scene,identity,type Model} from '../src/m1/m2Field';
import {drawUnits} from '../src/m1/m2Units';
const field={cols:120,rows:120,entrances:[],cityDefenseBonusPct:0};
const many=Array.from({length:10000},(_,i)=>({...enemy(i),col:i%100,row:Math.floor(i/100)}));
function paint(m:Model,v=layout(field,960,600),events:Event[]=[]) {
  const words:string[]=[];
  let draws=0;
  const c=new Proxy({measureText:(s:string)=>({width:s.length*13}),fillText:(s:string)=>words.push(s)},
    {get:(o,k)=>Reflect.get(o,k)??(()=>{draws++})}) as unknown as CanvasRenderingContext2D;
  const hits=drawUnits(c,v,m,{},events,.65);
  return {words,draws,hits};
}
it('万队全览逐队可点，放大裁剪，编号不按每个单位遍历整队',()=>{
  const order=many.map(u=>u.uid);
  order.indexOf=()=>{throw new Error('线性查找叠加');};
  const m={field,units:many,events:[],order,round:0,rate:0};
  const all=paint(m);
  expect(all.hits).toHaveLength(many.length);
  expect(all.draws).toBeLessThan(many.length*6);
  const zoom=layout(field,960,600,{center:{col:50,row:50},zoom:10});
  expect(zoom.point({col:50,row:50})).toEqual({x:480,y:300});
  const close=paint(m,zoom);
  expect(close.hits.length).toBeLessThan(500);
  expect(close.hits.some(h=>h.uid==='d5050')).toBe(true);
});
it('吸血、衰减和群攻回看不改原帧，抗性和超额明确可读',()=>{
  const units=[{...hero,capacity:110},...many.slice(0,4),elite];
  const events=[{...attack,decay:3}];
  const model={field,rate:0,round:2,events,units,previous:units};
  const paused=scene(model,events,.65);
  expect(paused.units.map(u=>u.count)).toEqual([129,117,117,117,105,117]);
  expect(identity(paused.units[0])).toContain('129 / 110　超额 +19');
  expect(identity(elite)).toContain('精英·必中');
  expect(units[0].count).toBe(117);
});

import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {Battlefield} from '../src/m1/Battlefield';
import {ROSTER} from '../src/m1/roster';
it('观战展示六格、精英、逐队及来源，万队不挂一万个节点',()=>{
  const events=[attack,counter,...many.slice(0,7).map(u=>({...attack,actorName:u.name,side:u.side,actorUid:u.uid,extra:undefined}))];
  const model={field,round:2,events,units:[hero,...many.map(u=>u.uid===elite.uid?elite:u)],rate:0};
  const html=renderToStaticMarkup(createElement(Battlefield,{model,title:'万队',heroes:ROSTER,focus:events[0],inspect:()=>{}}));
  for(const label of ['自动跟随','重点关注','自由','敌军 ×4','精英·必中','吕布','实损12']) expect(html.includes(label),label).toBe(true);
  expect(html.length).toBeLessThan(25000);
});
it('只给常速我方关键行动足够读数时间；加速不排队追赶',()=>{
  const events=[attack,counter,{...attack,pursuit:true},counter,attack];
  const slow=view.schedule(events,[hero,enemy(2)],1);
  expect(slow.slots.filter(x=>x.key).length).toBe(3);
  for(const z of slow.slots.filter(x=>x.key)) expect(z.ms*(1-view.IMPACT)).toBeGreaterThanOrEqual(350);
  expect(view.schedule(events,[hero,enemy(2)],8).ms).toBeLessThan(100);
});

import {Reports} from '../src/m1/panelsReports';
import type {Campaign,Gear,Report} from '../src/m1/types';
import type {PanelProps} from '../src/m1/panelsShared';
const gear:Gear={id:'keep',name:'长戟',slot:'weapon',material:4,quality:2,city:'A',base:{key:'bravery',value:6},normal:[],special:[]};
const report={id:'r1',city:'A',startedDay:1.5,day:3,rounds:2,result:'retreat',reinforcements:2,remainingTeams:1,destroyed:2,
  lines:[{hero:'G02',troop:'infantry_1',sent:90,lost:20,kills:12,damage:15,reflected:0,actions:2,drained:15,decay:3,healed:4,skillStage:1,xp:13,before:1,after:1,grain:8,seized:0,converted:0}],
  drops:[gear,{...gear,id:'sold',soldGold:0},{...gear,id:'removed'}],killGold:16,firstGold:0,supply:1,sharedXP:1.3,autoGold:0,tickets:1,gems:[{key:'hit',level:3,count:4}],
  exchanges:[],reward:null,goals:['capture'],summary:{defenderInitial:20,defenderLost:12,starvedCount:0,unitStats:[]}} as unknown as Report;
const s={cities:{A:{name:'宋城'}},reports:[report],roster:ROSTER,heroes:{},gear:[gear],rules:{},strategy:{pending:0}} as unknown as Campaign;
it('不再结算，按实例定位；零价自动售出、后续移除均不定位同名物',()=>{
  const copy=structuredClone(s);
  const html=renderToStaticMarkup(createElement(Reports,{s,target:'r1'} as PanelProps));
  for(const label of ['增援 2','剩余守军 1 队','击灭 2 队','击杀黄金 +16','补给 +1','共享经验 +1.3','自动售出','额外命中宝石','出手','实损','有效恢复','超额衰减','品质筛选','data-gear="keep"']) expect(html.includes(label),label).toBe(true);
  expect(html).not.toMatch(/里程碑|攻克城池|新手目标/);
  expect(html).not.toContain('data-gear="sold"');expect(html).not.toContain('data-gear="removed"');
  expect(s).toEqual(copy);
});
it('空列表和已结算战报都没有回放入口；查阅不改实时镜头和名册',()=>{
  const state={...s,view:{mode:'auto' as const,ids:['G02'],rate:2 as const}};
  const before=structuredClone(state);
  for(const reports of [[],state.reports]) {
    const html=renderToStaticMarkup(createElement(Reports,{s:{...state,reports},target:'r1'} as PanelProps));
    expect(html).toContain(reports.length?'宋城 · 撤退':'尚无战报');
    expect(html).not.toMatch(/回放|data-replay|<canvas|8×/);
    expect(html.length).toBeLessThan(30000);
  }
  expect(state).toEqual(before);
});

import {advance,createCampaign,dispatch} from '../src/m1/world';
import {Battle} from '../src/m1/panelsBattle';
import {Contributions} from '../src/m1/panelsShared';
import {liveModel} from '../src/m1/m2Field';
it('实战首轮同源实录，已知敏捷序不预掷，部队查找可用且未渲染无关记录',()=>{
  const s=createCampaign('m6-observe','G02','G27');
  const adj=s.roads.find(r=>r.from==='home'||r.to==='home')!;
  const target=adj.from==='home'?adj.to:adj.from;
  const order={hero:'G02',troop:'cavalry_1' as const,count:1};
  s.strategy.chosen=['勇冠三军','勇冠三军'];
  const preview=renderToStaticMarkup(createElement(Contributions,{s,order}));
  expect(preview).toContain('勇冠三军 · 2级');
  dispatch(s,target,[order]);
  expect(s.battles[target]).toMatchObject({round:0,startedDay:1});
  const b=s.battles[target], rng=b.rngState;
  const html=renderToStaticMarkup(createElement(Battle,{s,target,rate:0} as PanelProps));
  expect(html).toContain('查找部队');expect(html).toContain('出征上限');
  expect(html).not.toContain('宝石掉落');
  expect(b.rngState).toBe(rng);
  advance(s,s.rules['combat.roundDays']);
  const model=liveModel(b,undefined,0);
  expect(model.round).toBe(1);
  expect(model.events.length).toBeGreaterThan(0);
  expect(model.events).toEqual(b.events.filter(e=>e.round===1 && e.action!=='enter'));
  expect(b).not.toHaveProperty('replayFrames');
});

it('真实移动只跟踪目标，不记命中；实录暂停停在路径中点',()=>{
  const e:Event={actorUid:'red',actorName:'吕布',side:'attacker',action:'move',message:'移动',targetUids:['d0'],from:{col:2,row:2},to:{col:4,row:2},path:[2,3,4].map(col=>({col,row:2}))};
  expect(view.actionSummary([e],0)).not.toContain('命中');
  const paused=scene({field,round:1,rate:0,events:[e],units:[],previous:[hero]},[e],.01,.5);
  expect(paused.units[0].col).toBe(3);
});
it('偶数边长的火攻与判定同格：偶数多出的一格偏东南，不能多画一圈',()=>{
  const field={cols:10,rows:10,entrances:[],cityDefenseBonusPct:0};
  const v=layout(field,900,600),p=v.point({col:2,row:2});
  const e:Event={...attack,areaCenter:{col:2,row:2},areaRadius:1,areaSide:2,targetPositions:[],targetUids:[]};
  const boxes:number[][]=[];
  const c=new Proxy({measureText:()=>({width:20}),strokeRect:(...xy:number[])=>boxes.push(xy)},
    {get:(o,k)=>Reflect.get(o,k)??(()=>{})}) as unknown as CanvasRenderingContext2D;
  drawUnits(c,v,{field,round:2,rate:0,events:[e],units:[hero]}, {},[e],.65);
  expect(boxes).toContainEqual([p.x-v.cw/2,p.y-v.ch/2,v.cw*2,v.ch*2]);
});
it('最新的已结算动作仅表明真实结果，反伤保留原格即使其来源已灭',async()=>{
  const {onBoard}=await import('../src/m1/m2Field');
  const reflected={...counter,reflected:true,from:{col:4,row:3},targetPositions:[{col:2,row:2}]};
  expect(onBoard(reflected,[hero])).toBeTruthy();
  expect(onBoard(reflected,[hero,{...enemy(1),col:4,row:3}])).toBeFalsy();
});

it('反击在衰减之前；根动作不把反击实损或追击击灭重复记为本击',()=>{
  const root:Event={...attack,decay:3,destroyed:0};
  const next={...attack,pursuit:true,destroyed:1};
  const events=[root,counter,next];
  const previous=[hero,enemy(0),enemy(1),enemy(2),enemy(3)];
  const m={field,events,previous,units:[],round:2,rate:1};
  expect(scene(m,[root],0,.7).units[0].count).toBe(132);
  expect(scene(m,[counter],0,.7).units[0].count).toBe(127);
  expect(view.actionSummary(events,0)).toContain('击灭0队');
  expect(view.actionSummary(events,2)).toContain('击灭1队');
});
it('同轮断粮不把前120条之外的动作丢掉或重放入场',()=>{
  const s=createCampaign('m6-observe','G02','G27');
  const adj=s.roads.find(r=>r.from==='home'||r.to==='home')!;
  const id=adj.from==='home'?adj.to:adj.from;
  dispatch(s,id,[{hero:'G02',troop:'cavalry_1',count:1}]);
  expect(s.battles[id].events[0].action).toBe('enter');
  const b=s.battles[id];
  const entry=b.events[0];
  beginBattleRound(b);
  expect(b.roundPhase).toBe('acting');
  appendEvents(b,Array.from({length:152},()=>({...entry,action:'move' as const,round:1})));
  const events=liveModel(b,undefined,0).events;
  expect(events.length).toBe(152);expect(events).not.toContain(entry);
});

it('同一武将首动只走位而额外动直接攻击时，不能合成一次或吞掉额外标记',()=>{
  const step={...attack,action:'move',extra:undefined} as Event;
  const plan=view.schedule([step,attack],[hero],1);
  expect(plan.turns.map(t=>t.tag)).toEqual(['','额外1']);
  expect(view.schedule([],[],8).ms).toBeGreaterThan(0);
});
it('战报起止去除二进制小数尾差，战利收益不随之改写',()=>{
  const details={...s,reports:[{...report,day:3.100000000000001}]};
  const html=renderToStaticMarkup(createElement(Reports,{s:details,target:'r1'} as PanelProps));
  expect(html).toContain('1.5 → 3.1 日');
});
it('真实入场能力用兵种图上动态精英徽标；超额与常规兵力分开显示',()=>{
 const model={field,round:1,events:[],units:[{...hero,capacity:90},elite],rate:0};
 const {words}=paint(model,layout(field,960,600,{center:hero,zoom:12}));
 expect(words).toContain('必中');expect(words).toContain('117/90');
});

it('快进仅一项时仍按当前格复原，暂停不把镜头投到后续换防队',()=>{
 const gone={...attack,actorUid:hero.uid,action:'destroy',targetUids:[],targetResults:[],targetPositions:[hero]} as Event;
 const events=[attack,gone];
 const model={field,previous:[hero,enemy(0)],units:[{...enemy(0),col:hero.col}],events,rate:8,round:2};
 expect(view.schedule(events,model.previous,8).slots[0].index).toBe(0);
 expect(scene(model,[attack],.01,.65).units.map(x=>x.uid)).toEqual(['red','d0']);
});
it('技能后紧接其他武将反击、对方反伤与追击时，连击和后续衰减归对应来源',()=>{
 const first={...attack,extra:undefined};
 const splash={...first,derived:true,skillName:'横斩'};
 const follow={...first,pursuit:true};
 const tail={...first,action:'buff',pursuit:true,skillName:undefined,decay:11} as Event;
 const events=[first,splash,follow,counter,tail];
 expect(view.actionSummary(events,0)).toContain('横斩');
 expect(view.actionSummary(events,2)).toContain('衰减 −11');
 expect(view.actionSummary(events,2)).not.toContain(' · 追击 · 技能·无双 · 追击');
});

import {playBattleSounds} from '../src/m1/m2Sound';
it('逐动作窗口各记一次，移动不吞掉同一轮下一次攻击的反馈',()=>{
  const heard=new Set<Event>();
  const move={...attack,action:'move'} as Event;
  for(const e of [move,attack,counter,counter]) playBattleSounds([e],heard,1,.5,true);
  expect([...heard]).toEqual([move,attack,counter]);
});
