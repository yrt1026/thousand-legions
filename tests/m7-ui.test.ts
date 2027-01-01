import { Children, createElement as h, isValidElement } from 'react';
import { renderToStaticMarkup as render } from 'react-dom/server';
import { expect, it } from 'vitest';
import { CampaignMap, mapRoads } from '../src/m1/CampaignMap';
import { App, BatchOrigin, CycleChoice, Dispatch, draftIssue, initialDraft, selectAll, editDraft, toggleDraft, dispatchPreview, World, Summary, Saves } from '../src/m1/App';
import { createShell, finalFrame } from '../src/m1/useCampaign';
import { liveModel } from '../src/m1/m2Field';
import type { Report } from '../src/m1/types';
import { advance, dispatch, finish, nextCycle, roundDays } from '../src/m1/world';
import { rewardPreview } from '../src/m1/saves';
import { hire, staffed } from './m79-fixture';

function small() {
  const s = staffed('聚合',['G29','G31']);
  const {home,A,B,LY} = s.cities;
  s.cities = {home,A,B,LY};
  Object.assign(home, {name:'家',x:0,y:0});
  Object.assign(A, {name:'1级城',x:1,y:0,owner:'player',firstCleared:true});
  Object.assign(B, {name:'1级城',x:1,y:1});
  Object.assign(LY, {name:'BOSS城',x:2,y:1});
  s.roads = [['home','A'],['home','B'],['B','A'],['LY','B']].map(([from,to])=>({id:from+'-'+to,from,to,baseDistance:2}));
  return s;
}

it('只合并视图：家与两个未破目标、两条原入口和远路，攻克后立即开放新边', () => {
  const s = small();
  const snapshot = structuredClone({roads:s.roads,cities:s.cities});
  const map = () => render(h(CampaignMap,{s,selected:'B',select:()=>{},watch:()=>{}}));
  const html = map();
  expect(html).toContain('city-B');
  expect(html).toContain('1级城');
  expect(html).not.toMatch(/威胁|关隘|强敌|洛阳|国都/);
  expect(html.match(/data-origin="[^"]+" data-target="B"/g)).toEqual(['data-origin="home" data-target="B"','data-origin="A" data-target="B"']);
  expect(html).not.toContain('data-target="LY"');
  expect(mapRoads(s).remote).toEqual([s.roads[3]]);
  expect(html).toMatch(/<g><path d="M[\d.]+ [\d.]+ L [\d.]+ [\d.]+"/);
  expect(html).not.toContain('data-road="home-A"');
  expect({roads:s.roads,cities:s.cities}).toEqual(snapshot);
  s.cities.B.owner = 'player';
  const next = map();
  expect(next).not.toContain('city-B');
  expect(next).toContain('data-origin="B" data-target="LY"');
  expect(next).toMatch(/city-home[^>]*aria-pressed="true"/);
});

it('玩家界面显示周目，家只列一份同一目标，不列行军调将和专名', () => {
  const s=small();
  s.cycle=3;
  const world=render(h(World,{s}));
  expect(world.includes('第 3 周目')).toBe(true);
  expect(world.match(/data-testid="neighbor-B"/g)).toHaveLength(1);
  expect(world).not.toMatch(/neighbor-LY|调将|行军|召回|路程|国都|洛阳|关隘/);
  expect(draftIssue(s,'LY',initialDraft(s,'LY'))).toContain('相邻');
});

it('逐将选择不同原入口，队列与粮耗按入口预览，只有一路时自动使用', () => {
  const s=small();
  s.rules['combat.entranceWidth']=1;
  const html=render(h(Dispatch,{s,target:'B'}));
  expect(html).toMatch(/<button data-testid="batch-origin" disabled="">选择入口<\/button>/);
  expect(html.match(/data-testid="origin-G\d+"/g)).toHaveLength(2);
  expect(html.match(/<option value="A"/g)).toHaveLength(2);
  expect(html).not.toMatch(/约定|抵达|行军|调将|路程/);
  const picked=selectAll(s,'B',initialDraft(s,'B'));
  const a=editDraft(picked,'G29',{from:'A'});
  const b=editDraft(a,'G31',{from:'home'});
  expect(draftIssue(s,'B',b)).toBe('');
  expect(draftIssue(s,'B',editDraft(b,'G31',{from:'LY'}))).toContain('入口');
  expect(dispatchPreview(s,'B',Object.values(b.orders)).opening).toContain('整批到场 2 将');
  expect(dispatchPreview(s,'B',Object.values(editDraft(b,'G31',{from:'A'}).orders)).opening).not.toContain('候入');
  const deliberate=[b.orders.G31,b.orders.G29];
  expect(dispatchPreview(s,'B',deliberate).arrivals.map(x=>x.o.hero)).toEqual(['G31','G29']);
  s.cities.B.owner='player';
  const single=render(h(Dispatch,{s,target:'LY'}));
  expect(single).not.toContain('data-testid="origin-');
  expect(single).not.toContain('data-testid="batch-origin');
  expect(single.match(/data-origin="B"/g)).toHaveLength(2);
});

// 直接触发受控组件的选择、取消和应用回调；每步都用当前草稿及入口重绘。
function batchPicker(s: ReturnType<typeof small>, draft: ReturnType<typeof initialDraft>) {
  const ui = {draft, pending:null as string | null};
  const view = () => BatchOrigin({s,target:'B', ...ui, routes:dispatchPreview(s,'B',[]).routes,
    choose: from => { ui.pending = from; }, update: next => { ui.draft = next; }});
  type Control = {'data-testid':string; disabled?:boolean; onClick:()=>void; onChange:(e:{target:{value:string}})=>void};
  function control(id:string) {
    const root = view();
    for (const item of [root, ...Children.toArray(root?.props.children)]) {
      if (isValidElement<Control>(item) && item.props['data-testid'] === id) return item.props;
    }
    throw Error(`未找到 ${id}`);
  }
  function pick(value:string) {
    const open = control('batch-origin');
    expect(open.disabled).toBeFalsy();
    open.onClick();
    expect(control('batch-origin-apply').disabled).toBe(true);
    control('batch-origin-select').onChange({target:{value}});
    expect(control('batch-origin-apply').disabled).toBe(false);
  }
  return {ui, control, pick, view};
}

it('批量入口仅应用给当下勾选者，取消无影响；后来勾选不继承，分路后预览与实战一致', () => {
  const s = small();
  s.rules['combat.entranceWidth']=1;
  s.wallet.gold=800;
  hire(s,'G21');
  let d = editDraft(initialDraft(s,'B'),'G29',{from:'home',count:31,preference:'highest_attack'});
  d = editDraft(d,'G31',{from:'home',count:43,troop:'archer_1'});
  d = editDraft(d,'G21',{from:'home'});
  d = toggleDraft(toggleDraft(d,'G31'),'G29');
  const {ui,control,pick}=batchPicker(s,d);
  const before=structuredClone(d), wallet={...s.wallet};
  pick('A');
  expect(ui.draft).toEqual(before);
  control('batch-origin-cancel').onClick();
  expect(ui.pending).toBeNull();
  expect(ui.draft).toEqual(before);
  ui.draft=toggleDraft(toggleDraft(ui.draft,'G29'),'G21');
  pick('A');
  ui.draft=toggleDraft(toggleDraft(ui.draft,'G21'),'G29');
  control('batch-origin-apply').onClick();
  expect(ui.pending).toBeNull();
  expect(ui.draft).toEqual(editDraft(editDraft(before,'G29',{from:'A'}),'G31',{from:'A'}));
  expect(s.wallet).toEqual(wallet);
  expect(s.battles).toEqual({});
  expect(toggleDraft(ui.draft,'G21').orders.G21.from).toBe('home');
  const orders=()=>ui.draft.team.map(id=>ui.draft.orders[id]);
  expect(dispatchPreview(s,'B',orders()).opening).not.toContain('候入');
  ui.draft=editDraft(ui.draft,'G29',{from:'home'});
  const preview=dispatchPreview(s,'B',orders());
  expect(preview.opening).toContain('整批到场 2 将');
  expect(preview.arrivals.map(a=>a.o.from)).toEqual(['A','home']);
  expect(draftIssue(s,'B',ui.draft)).toBe('');
  dispatch(s,'B',orders());
  expect(s.battles.B.units.filter(u=>u.side==='attacker').map(u=>[u.generalId,u.originCityId,u.waitingToEnter]))
    .toEqual(preview.arrivals.map(({o})=>[o.hero,o.from,false]));
});

it('增援全选应用保留配兵和坚壁，同口同批立即到场且不候入，确认前不扣兵', () => {
  const s=small();
  s.rules['combat.entranceWidth']=1;
  s.wallet.gold=800;
  hire(s,'G04');
  dispatch(s,'B',[{hero:'G29',count:10,troop:'archer_1',from:'A'}]);
  const field=s.battles.B;
  const entrance=field.entrances.find(e=>e.fromCityId==='A')!;
  const blocked={...entrance.tiles[0]};
  Object.assign(field.units.find(u=>u.side==='defender')!.pos,blocked);
  const d=selectAll(s,'B',editDraft(initialDraft(s,'B'),'G04',{wall:true,troop:'infantry_1'}));
  expect(d.team.slice().sort()).toEqual(['G04','G31']);
  const before=structuredClone(d), troops=s.wallet.troops;
  const {ui,control,pick}=batchPicker(s,d);
  pick('A');
  control('batch-origin-apply').onClick();
  expect(ui.draft).toEqual(editDraft(editDraft(before,'G04',{from:'A'}),'G31',{from:'A'}));
  expect(s.wallet.troops).toBe(troops);
  const orders=ui.draft.team.map(id=>ui.draft.orders[id]);
  expect(dispatchPreview(s,'B',orders).opening).toContain('直接入场 2 将');
  dispatch(s,'B',orders);
  const reinforcements=s.battles.B.units.filter(u=>u.side==='attacker' && ['G04','G31'].includes(u.generalId));
  expect(reinforcements.map(u=>[u.generalId,u.waitingToEnter])).toEqual(d.team.map(id=>[id,false]));
  expect(new Set(reinforcements.map(u=>u.enteredOnRound)).size).toBe(1);
  expect(reinforcements.some(u=>u.pos.col===blocked.col && u.pos.row===blocked.row)).toBe(false);
});

it.each(['目标','入口','武将','增援入口'])('批量预选后%s失效，应用时指出对象且整批不写入', kind => {
  const s=small();
  if (kind==='增援入口') {
    s.wallet.gold=800;
    hire(s,'G04');
    dispatch(s,'B',[{hero:'G04',count:10,troop:'infantry_1',from:'home'}]);
  }
  const d=selectAll(s,'B',initialDraft(s,'B'));
  expect(d.team).toHaveLength(2);
  const before=structuredClone(d);
  const {ui,control,pick,view}=batchPicker(s,d);
  pick('A');
  const apply=control('batch-origin-apply').onClick;
  const last=d.team[1];
  if (kind==='目标') s.cities.B.owner='player';
  if (kind==='入口') s.cities.A.owner='neutral';
  if (kind==='武将') s.heroes[last].injuryDaysRemaining=2;
  if (kind==='增援入口') s.battles.B.entrances.find(e=>e.fromCityId==='A')!.tiles=[];
  apply();
  expect(ui.draft).toBe(d);
  expect(ui.draft).toEqual(before);
  const alert=render(view()).match(/role="alert">([^<]+)/)?.[1];
  expect(alert).toContain(kind==='武将' ? s.heroes[last].name : kind==='目标' ? '目标' : '原路 A');
});

it('周目选择按钮真实调用各自动作；结束按钮不再经过被 cyclePending 拦截的 run', async () => {
  const invoke = (node: unknown, testId: string): boolean => {
    if (!node || typeof node !== 'object') return false;
    const element = node as {props?: {['data-testid']?: string; onClick?: () => unknown; children?: unknown}};
    if (element.props?.['data-testid'] === testId) {
      element.props.onClick?.();
      return true;
    }
    const children = element.props?.children;
    return (Array.isArray(children) ? children : [children]).some(child => invoke(child, testId));
  };
  const ended=small(); ended.cyclePending=true; ended.cities.LY.firstCleared=true;
  const endStore=createShell({check:()=>{},advance:()=>{},save:async()=>{}});
  await endStore.getState().transition(()=>ended);
  expect(invoke(CycleChoice({s:ended,onEnd:()=>endStore.getState().cycle(finish)}),'end-cycle')).toBe(true);
  await new Promise(resolve=>setTimeout(resolve,0));
  expect(endStore.getState().s).toMatchObject({outcome:'victory',cyclePending:false});

  const continued=small(); continued.cyclePending=true; continued.cities.LY.firstCleared=true;
  const nextStore=createShell({check:()=>{},advance:()=>{},save:async()=>{}});
  await nextStore.getState().transition(()=>continued);
  expect(invoke(CycleChoice({s:continued,onNext:()=>nextStore.getState().cycle(nextCycle)}),'next-cycle')).toBe(true);
  expect(nextStore.getState().s).toMatchObject({cycle:2,cyclePending:false});
});

it('第三周目待选和终局均计入此前 12 座普通城、2 座 BOSS 城及本图 A 和 LY', () => {
  const s=small();
  s.cycle=3; s.clearedBefore=12; s.cyclePending=true;
  Object.assign(s.cities.LY,{owner:'player',firstCleared:true});
  expect.soft(render(h(CycleChoice,{s}))).toContain('本局累计攻克 16 城');
  finish(s);
  expect(render(h(Summary,{s}))).toContain('正在保存结算');
  s.receipt=rewardPreview(s);
  const summary=render(h(Summary,{s}));
  expect(summary).toContain('累计攻克 16 城');
  expect(summary).not.toMatch(/累计攻克 16\s*(城\s*)?\//);
});

it('主入口及当前备份标注 M7，不再有槽位、列表或手动档', () => {
  expect(render(h(App)).includes('V2-M7')).toBe(true);
  const backup=render(h(Saves,{s:small()}));
  expect(backup).toContain('V2-M7');
  expect(backup).toContain('导出备份');
  expect(backup).not.toMatch(/手动|槽位|load-\d|saves-official|saves-trial/);
});

it('周目待选页展示真正的 BOSS城战报摘要及两个选择，不用同刻其他城替代', () => {
  const s=small();
  s.cyclePending=true;
  s.reports=[{id:'other',city:'B',result:'win',reward:{gold:3},lines:[],drops:[]},
    {id:'boss',city:'LY',result:'win',reward:{gold:54321,troops:12,grain:36},lines:[],drops:[{},{soldGold:10}]} ] as unknown as Report[];
  const html=render(h(CycleChoice,{s}));
  expect(html).toContain('data-testid="next-cycle"');
  expect(html).toContain('data-testid="end-cycle"');
  expect(html).toContain('第 1 周目');
  expect(html).toContain('54321');
  expect(html).toContain('本场装备掉落 2 件，入包 1 件，自动售出 1 件');
  expect(html).not.toMatch(/正在保存结算|再次筹备|返回地图|可从战报查看/);
});

it.each([true,false])('BOSS 结算立即停表、清栈并保存；仅观战时保留实时决胜轮（观战：%s）', async watching => {
  const s=small();
  Object.assign(s.cities.B,{owner:'player',firstCleared:true});
  for (const key of ['teams.min','teams.max','bravery','toughness','agility','base']) s.rules[`guard.7.${key}`]=1;
  s.rules['guard.7.elite']=0;
  s.rules['troop.archer.gridRange']=20;
  s.cities.LY.garrisonUnits=[];
  const saved: boolean[]=[];
  const {getState}=createShell({check:()=>{},save:async d=>{saved.push(d.cyclePending);},advance});
  await getState().transition(()=>s,'registered');
  getState().open('dispatch','LY');
  expect(await getState().confirmDispatch('LY',[{hero:'G29',troop:'archer_1',count:100}])).toBe(true);
  const battle = getState().s!.battles.LY;
  if (!watching) getState().close();
  getState().speed(2);
  getState().tick(roundDays(s.rules));
  expect(getState()).toMatchObject({rate:0,stack:[],s:{cyclePending:true,outcome:null}});
  expect(saved).toEqual([false,true]);
  expect(s.reports[0].summary).not.toHaveProperty('replay');
  expect(finalFrame(s.reports[0],2)).toBeUndefined();
  if (watching) {
    const {finale}=getState();
    expect(finale).toMatchObject({route:{target:'LY'},model:{rate:2,round:s.reports[0].rounds}});
    expect(finale!.model.events.length).toBeGreaterThan(0);
    expect(finale!.model.events).toEqual(liveModel(battle,undefined,2).events);
    expect(finale!.model.roster).toBe(s.reports[0].summary.unitStats);
    expect(getState().cycle(finish)).toBe(false);
    getState().endFinale(finale!);
  }
  expect(getState().finale).toBeUndefined();
  expect(getState().stack).toEqual([]);
  expect(getState().cycle(finish)).toBe(true);
});

it('待选页读档不重开残存观战；关战报仍暂停，不能从其他面板绕过选择', async () => {
  const s=small();
  s.cyclePending=true;
  // 旧镜头可以残留，但不得从在战档恢复或重建战斗。
  s.view={mode:'auto',ids:[],battle:'B',rate:4};
  const store=createShell({check:()=>{},advance:()=>{},save:async()=>{}});
  const {transition,open,close,speed,run}=store.getState();
  await transition(()=>s);
  expect(store.getState()).toMatchObject({rate:0,stack:[]});
  expect(store.getState().finale).toBeUndefined();
  open('reports'); close(); speed(8); open('menu');
  expect(run(()=>{})).toBe(false);
  expect(store.getState()).toMatchObject({rate:0,stack:[],s:{cyclePending:true}});
});

it('结束周目走一次终局保存并显示回执；继续周目清空地图但不重置角色账本', async () => {
  const ended=small();
  ended.cyclePending=true; ended.cities.LY.firstCleared=true; ended.clearedBefore=2;
  const endStore=createShell({check:()=>{},advance:()=>{},save:async s=>{s.receipt=rewardPreview(s);}});
  await endStore.getState().transition(()=>ended);
  expect(endStore.getState().cycle(finish)).toBe(true);
  await new Promise(resolve=>setTimeout(resolve,0));
  expect(endStore.getState()).toMatchObject({busy:false,s:{outcome:'victory',cyclePending:false}});
  expect(endStore.getState().s?.receipt).toEqual({cities:4});

  const continued=small();
  continued.cyclePending=true; continued.cities.LY.firstCleared=true;
  const hero=continued.heroes.G29;
  const keep={runId:continued.runId,day:continued.day,seed:continued.seed,hero:structuredClone(hero),wallet:structuredClone(continued.wallet)};
  const store=createShell({check:()=>{},advance:()=>{},save:async()=>{}});
  await store.getState().transition(()=>continued);
  expect(store.getState().cycle(nextCycle)).toBe(true);
  expect(store.getState().s).toMatchObject({runId:keep.runId,day:keep.day,seed:keep.seed,cycle:2,clearedBefore:1,cyclePending:false});
  expect(store.getState().s?.heroes.G29).toEqual(keep.hero);
  expect(store.getState().s?.wallet).toEqual(keep.wallet);
  expect(store.getState().s?.reports).toEqual([]);
  expect(store.getState().s?.battles).toEqual({});
});
