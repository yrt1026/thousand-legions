import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import { Forge, scheduleForgeStep, submitMerge } from '../src/m1/Forge';
import { craft, enhance } from '../src/m1/forgeActions';
import { autoMerge, idleLevels, planStep, stepMerge } from '../src/m1/forgeGems';
import { startCampaign } from '../src/m1/world';
import { createShell } from '../src/m1/useCampaign';
import { checkDefeat, equip, recruit } from '../src/m1/economy';
import { refreshTavern } from '../src/m1/tavern';
import { beginCampaign, readSave, writeSave } from '../src/m1/saves';
import * as currentGems from '../src/m1/forgeGems';
import { staffed, giveGear } from './m79-fixture';

const fresh = () => staffed('forge-78',['G31']);

it('强化页按实例列出整个背包，背包增大不重复枚举武将，换装后刷新归属', () => {
  const s = fresh(), [first] = craft(s,0,1,'weapon'), hero = s.heroes.G31;
  for (let i=1;i<=40;i++) s.gear.push({...first,id:`extra-${i}`,h:i});
  const other = {...hero,id:'G31#2',equipmentIds:{...hero.equipmentIds,weapon:'extra-40'}};
  s.heroes[other.id] = other;
  let scans = 0;
  s.heroes = new Proxy(s.heroes,{ownKeys: heroes => {scans++;return Reflect.ownKeys(heroes);}});
  const render = () => renderToStaticMarkup(createElement(Forge, {
    s, panel:'forge', target:first.id, rate:0, run:()=>true, open(){}, close(){}, speed(){}
  }));
  const html = render();
  expect(html.match(/<option /g)).toHaveLength(s.gear.length+1);
  expect(html).toMatch(/#41 [^<]+强化 \+40 · [^<]+ #2<\/option>/);
  expect(scans).toBeLessThanOrEqual(3); // 持有人索引、装备详情、持有人状态各至多一次
  other.equipmentIds.weapon='extra-1';
  expect(render()).toMatch(/#41 [^<]+强化 \+40 · 闲置<\/option>.*#2 [^<]+强化 \+1 · [^<]+ #2<\/option>/);
});

it('宝石列表与预览只枚举一次，落单复核最新库存；商店覆盖目标时不扫无关高档', () => {
  const s=fresh(), key='hit';
  let scans=0;
  const gems=s.market!.gems=new Proxy({'hit:2':4,'hit:17':3,'crit:18':8,'hit:3':2,'hit:1':3}, {
    ownKeys: rows=>{scans++;return Reflect.ownKeys(rows);}
  });
  const levels=idleLevels(s,key);
  expect(levels).toEqual([17,3,2,1]);
  expect(planStep(s,key,undefined,levels)).toMatchObject({level:17,cost:0});
  expect(scans).toBe(1);
  const b=autoMerge(s,key,1,5);
  gems['hit:2']=2;
  stepMerge(s,b);
  expect(b.last).toMatchObject({level:1,cost:0,success:true});
  stepMerge(s,b);
  expect(b.last).toMatchObject({level:2,cost:0,success:true});
  stepMerge(s,b);
  expect(b.last).toMatchObject({level:3,cost:0,success:true});
  expect(scans).toBe(1);
});

it('只停单不发布空存档，零金和达标末笔独立保存，停单仍不绕过判负', async () => {
  const s=fresh(),saved:number[]=[];
  const shell=createShell({advance(){},check:checkDefeat,save:async d=>{saved.push(d.forgeSerial!);}});
  await shell.getState().transition(()=>s,'registered');
  const {run}=shell.getState(),publish=vi.fn();
  shell.subscribe(publish);
  s.market!.gems['hit:1']=3;
  const order=autoMerge(s,'hit',1,2);
  submitMerge(run,order);
  expect(order).toMatchObject({done:1,spent:0,reason:''});
  submitMerge(run,order);
  expect(order.reason).toContain('预算');
  const last=autoMerge(s,'hit',6,2,1);
  submitMerge(run,last);
  expect(last).toMatchObject({done:1,spent:6,reason:'目标已达成'});
  expect(saved).toEqual([1,2]);
  expect(publish).toHaveBeenCalledTimes(2);
  const short=autoMerge(s,'hit',1,2);
  s.market!.gems={};
  Object.assign(s.wallet,{gold:0,troops:0,grain:0});
  submitMerge(run,short);
  expect(shell.getState().s?.outcome).toBe('defeat');
});

it('慢存档落盘后再排下一笔，等待期间手停或卸载不会恢复扣费', async () => {
  const s=fresh(),[item]=craft(s,0,1),writes:number[]=[];
  let finish!:()=>void;
  const {getState}=createShell({advance(){}, check(){}, save:d=>{
    writes.push(d.forgeSerial!);
    return new Promise<void>(resolve=>{finish=resolve;});
  }});
  await getState().transition(()=>s,'registered');
  const attempt=()=>getState().run(d=>enhance(d,item.id,false,d.wallet.gold));
  vi.useFakeTimers();
  try {
    attempt();
    scheduleForgeStep(getState().s!,attempt);
    await vi.advanceTimersByTimeAsync(1000);
    expect(writes).toEqual([2]);
    finish();
    await vi.advanceTimersByTimeAsync(140);
    expect(writes).toEqual([2]);
    await vi.advanceTimersByTimeAsync(150);
    expect(writes).toEqual([2,3]);
    const cancel=scheduleForgeStep(getState().s!,attempt);
    cancel();
    finish();
    await vi.advanceTimersByTimeAsync(1000);
    expect(writes).toEqual([2,3]);
  } finally { vi.useRealTimers(); }
});

it('存档报错仍提示，随后预算停单保留原有补写机会、不重复合成', async () => {
  const s=fresh(),writes:number[]=[];
  const {getState}=createShell({advance(){},check(){},save:async d=>{
    writes.push(d.forgeSerial!);
    if(writes.length===1)throw Error('空间不足');
  }});
  await getState().transition(()=>s,'registered');
  const order=autoMerge(s,'hit',6,2);
  submitMerge(getState().run,order);
  await Promise.resolve();
  expect(getState().notice).toContain('空间不足');
  submitMerge(getState().run,order);
  expect(writes).toEqual([1,1]);
  expect(order).toMatchObject({done:1,spent:6});
});

// 可选工程对照。两侧共用同一份局面、判负和内存存档服务，只切换铁匠铺与发布模块。
const reference=process.env.M78_FORGE_BASE;
if(reference)it('铁匠铺同输入对照：逐笔存读、强化页 SSR、宝石落单与预览', async ()=>{
  vi.stubGlobal('indexedDB',undefined);
  vi.stubGlobal('localStorage',undefined);
  try {
    const load=(file:string)=>import(/* @vite-ignore */ `${reference}/src/m1/${file}`);
    const old=[await load('Forge.tsx'),await load('useCampaign.ts'),await load('forgeActions.ts'),await load('forgeGems.ts')];
    const seed=await beginCampaign(startCampaign('forge-reference'));
    seed.wallet.gold=1e9;
    for(let i=1;i<300;i++){
      recruit(seed,seed.tavern.slots[0].id!,0);
      refreshTavern(seed);
    }
    const items=craft(seed,0,2000);
    for(const item of items)giveGear(seed,item.slot);
    Object.keys(seed.heroes).forEach((hero,i)=>equip(seed,hero,items[i].id));
    for(const key of ['hit','crit','dodge','riposte','drain']){
      for(let level=1;level<=128;level++)seed.market!.gems[`${key}:${level}`]=1;
    }
    const median=(ms:number[])=>Number(ms.sort((a,b)=>a-b)[Math.floor(ms.length/2)].toFixed(3));
    async function sample(View:typeof Forge,shell:typeof createShell,attempt:typeof enhance,gems:typeof currentGems){
      const s=structuredClone(seed),target=s.gear.at(-1)!.id;
      await writeSave(0,s);
      let saved:Promise<void>;
      const {getState}=shell({advance(){},check:checkDefeat,save:d=>saved=writeSave(0,d)});
      await getState().transition(()=>s,'registered');
      const {run}=getState(),panels:number[]=[],publish:number[]=[],merge:number[]=[],frames:string[]=[],gemSave:number[]=[];
      for(let i=0;i<12;i++){
        const start=performance.now();
        const ok=run(d=>attempt(d,target,false,d.wallet.gold));
        await saved!;
        const rendered=performance.now();
        frames.push(renderToStaticMarkup(createElement(View,{s:getState().s!,target,run,open(){},close(){},speed(){},rate:0,panel:'forge'})));
        if(i>=3){panels.push(performance.now()-rendered);publish.push(rendered-start);}
        expect(ok).toBe(true);
        expect((await readSave(0))?.forgeSerial).toBe(items.length+i+1);
      }
      const order=gems.autoMerge(getState().s!,'hit',1e7,7);
      for(let i=0;i<12;i++){
        const start=performance.now();
        if(shell===createShell)submitMerge(run,order);
        else run(d=>gems.stepMerge(d,order));
        await saved!;
        if(i>=3)gemSave.push(performance.now()-start);
        const loaded=await readSave(0);
        expect(loaded?.forgeSerial).toBe(items.length+12+i+1);
        expect(loaded?.market!.gems).toEqual(getState().s!.market!.gems);
        expect(loaded?.wallet).toEqual(getState().s!.wallet);
      }
      // 以下仅测合成及预览，不包含提交和存档。
      const plans=[];
      for(let i=0;i<600;i++){
        const d=getState().s!,start=performance.now();
        gems.stepMerge(d,order);
        const levels=gems.idleLevels(d,'hit');
        plans.push([order.last,gems.planStep(d,'hit',7,levels)]);
        if(i>=100)merge.push(performance.now()-start);
      }
      expect(order.success+order.failed).toBe(612);
      const ms={enhanceSave:median(publish),panel:median(panels),merge:median(merge),gemSave:median(gemSave)};
      return {ms,frames,plans,order,last:await readSave(0),state:getState().s};
    }
    const {ms:before,...a}=await sample(old[0].Forge,old[1].createShell,old[2].enhance,old[3]);
    const {ms:after,...b}=await sample(Forge,createShell,enhance,currentGems);
    expect(b).toEqual(a);
    console.log({before,after});
  } finally {vi.unstubAllGlobals();}
},60000);
