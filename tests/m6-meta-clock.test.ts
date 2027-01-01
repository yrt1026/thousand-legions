import { expect, test } from 'vitest';
import { createShell, type Finale } from '../src/m1/useCampaign';
import { hold } from '../src/m1/battleView';
import type { Campaign } from '../src/m1/types';
import { advance, dispatch, finish, retreat } from '../src/m1/world';
import { staffed } from './m79-fixture';

test('实时观战读数窗口内不补时，暂停只在内存保留镜头，拒绝载入在战档',async()=>{
  const run=staffed('时钟',['G02','G21']);
  run.view={mode:'watch',ids:['G21']};
  const saved: Campaign[]=[];
  const save=async (s:Campaign)=>{saved.push(structuredClone(s));};
  const store=createShell({check:()=>{},advance,save});
  const {transition,tick,speed,open,close,confirmDispatch}=store.getState();
  await transition(()=>run,'registered');
  open('dispatch','A');
  expect(await confirmDispatch('A',[{hero:'G02',troop:'cavalry_1',count:100}])).toBe(true);
  close();
  open('dispatch','B');
  expect(await confirmDispatch('B',[{hero:'G21',troop:'archer_1',count:100}])).toBe(true);
  speed(2);
  expect(store.getState().stack).toEqual([{panel:'battle',target:'B'}]);
  expect(store.getState().rate).toBe(2);
  const release=hold(store.getState().s!.battles.B,2000);
  tick(0.5);
  expect(store.getState().s!.day).toBe(1);
  release();
  tick(0.5);
  expect(store.getState().s!.day).toBe(1.5);
  speed(0);
  tick(1);
  expect(store.getState().s!.day).toBe(1.5);
  const paused=store.getState().s!;
  expect(paused).toMatchObject({watchPaused:true,view:{mode:'watch',ids:['G21'],battle:'B',rate:2}});
  expect(paused.battles.B.round).toBeGreaterThan(0);
  expect(saved).toHaveLength(1);
  expect(saved[0].battles).toEqual({});
  expect(saved[0].view).toEqual({mode:'watch',ids:['G21']});
  const other=createShell({check:()=>{},advance,save});
  await other.getState().transition(()=>paused);
  expect(other.getState().notice).toContain('不能载入交战中的进度');
  expect(other.getState()).toMatchObject({s:null,rate:0,stack:[]});
  expect(saved).toHaveLength(1);
  await other.getState().transition(()=>saved[0]);
  expect(other.getState()).toMatchObject({rate:0,stack:[],s:{day:1}});
  expect(other.getState().s!.battles).toEqual({});
});

test('终局战报只读，打开及返回不创建回放镜头、不写盘、不允许战局指令',async()=>{
  const saved: Campaign[]=[];
  const store=createShell({check:()=>{},advance,save:async s=>{saved.push(structuredClone(s));}});
  const end=staffed('终局战报',['G21']);
  dispatch(end,'A',[{hero:'G21',troop:'archer_1',count:100}]);
  retreat(end,'A');
  finish(end);
  const before=structuredClone(end);
  const {transition,open,close,run,speed,tick}=store.getState();
  await transition(()=>end,'registered');
  open('reports',end.reports[0].id);
  expect(store.getState().stack).toEqual([{panel:'reports',target:end.reports[0].id}]);
  expect(end).not.toHaveProperty('view');
  expect(end.reports[0].summary).not.toHaveProperty('replay');
  expect(run(s=>{s.day++;})).toBe(false);
  close();
  speed(8);tick(1);
  expect(store.getState()).toMatchObject({stack:[],rate:0});
  expect(store.getState().s).toEqual(before);
  expect(saved).toEqual([]);
});

test('决胜轮速度和暂停只控制演出，不推动世界',()=>{
  const store=createShell({check:()=>{},advance:()=>{ throw Error('不应推动世界'); },save:async()=>{}});
  store.setState({finale:{model:{rate:1}} as Finale});
  for(const n of [0,2,4,8,1] as const){
    store.getState().speed(n);
    expect(store.getState().finale!.model.rate).toBe(n);
    expect(store.getState().rate).toBe(0);
  }
});
