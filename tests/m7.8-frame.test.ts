import { expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { schedule } from '../src/m1/battleView';
import { scene, type Event, type Model, type Unit } from '../src/m1/m2Field';

const a:Unit={uid:'a',name:'刘备',generalId:'G09',side:'attacker',category:'infantry',tier:1,
  col:1,row:1,count:50,maxCount:60,capacity:60};
const b:Unit={...a,uid:'b',name:'守军',generalId:undefined,side:'defender',col:2};
const field={cols:120,rows:120,entrances:[],cityDefenseBonusPct:0};
const attack:Event={actorUid:a.uid,actorName:a.name,side:a.side,action:'attack',message:'普攻',targetUids:[b.uid],killed:1};

it('同一轮连续定位只还原一次已播前缀；旧画面不被后续命中改写',()=>{
  let reads=0;
  const first={...attack,get killed(){reads++;return 3;}};
  const m:Model={field,round:1,rate:1,previous:[a,b],units:[],events:[first,{...attack},{...attack}]};
  const cache={};
  const before=scene(m,[m.events[1]],.01,0,cache);
  const once=reads;
  expect(once).toBeGreaterThan(0);
  const hit=scene(m,[m.events[1]],.01,.24,cache);
  const next=scene({...m,rate:8},[m.events[2]],.01,.65,cache);
  expect([before,hit,next].map(x=>x.units[1].count)).toEqual([47,46,45]);
  expect(reads).toBe(once);
  expect(b.count).toBe(50);
});

it('插值、反击后衰减、换防与回退定位逐帧等于从头还原，含暂停及快进',()=>{
  const c={...a,uid:'c',generalId:'G09#2',capacity:68};
  const enter:Event={...attack,action:'enter',actorUid:c.uid,to:{col:1,row:2},targetUids:[],killed:0};
  const path=[1,2,3].map(col=>({col,row:2}));
  const events:Event[]=[enter,{...enter,action:'move',to:path[2],path},
    {...attack,actorUid:c.uid,recruits:8,drained:12,decay:4,targetUids:[b.uid,a.uid],
      targetResults:[{uid:b.uid,killed:2},{uid:a.uid,stunned:true}]},
    {...attack,actorUid:b.uid,action:'counter',targetUids:[c.uid],killed:3},
    {...attack,action:'stun',targetUids:[]},{...attack,action:'starve',targetUids:[]},
    {...enter,action:'destroy'},{...enter,action:'move',actorUid:a.uid,to:path[2]},
    {...enter,action:'retreat',actorUid:a.uid},{...attack,actorUid:b.uid,action:'heal',targetUids:[b.uid],healed:2,killed:0}];
  const m:Model={field,round:3,previous:[a,b],units:[b],roster:[{...c,initialCount:50}],events,
    selected:a.uid,locked:b.uid,waiting:[{...a,uid:'waiting'}],pending:'waiting',rate:1};
  const original=structuredClone(m),cache={};
  for(const i of [...events.keys(),2,3,8,0,9]) {
    for(const t of [0,.239,.24,.5,.75,.751,1]) {
      const model={...m,rate:t===.5?0:t===1?8:1};
      const frame=scene(model,[events[i]],.01,t,cache);
      expect(frame).toStrictEqual(scene(model,[events[i]],.01,t));
      if(i===3 && t===.24) expect(frame.units.at(-1)).toMatchObject({uid:'c',count:63,capacity:68});
    }
  }
  for(const rate of [0,1,8]) for(const phase of [0,.2,.73,1]) {
    const model={...m,rate};
    expect(scene(model,events.slice(1),phase,undefined,cache)).toStrictEqual(scene(model,events.slice(1),phase));
  }
  expect(scene({...m,previous:undefined},events,0,.5,cache).units).toBe(m.units);
  expect(scene(m,[{...attack}],0,.5,cache)).toBe(m);
  expect(m).toStrictEqual(original);
});

it('轮中追加重算增援入场上限及衰减落点，切换实录不复用旧兵牌',()=>{
  const enter:Event={...attack,action:'enter',to:{row:4,col:2},targetUids:[]};
  const root={...attack,drained:20,decay:5};
  const m:Model={field,round:2,previous:[b],units:[a,b],events:[enter,root],rate:0};
  const cache={};
  const at=(event:Event)=>scene(m,[event],0,.5,cache).units.at(-1);
  expect(at(root)).toMatchObject({capacity:60,count:75});
  const counter:Event={...attack,action:'counter',actorUid:b.uid,targetUids:[a.uid],killed:2};
  m.events.push(counter,{...attack,recruits:10});
  expect(at(root)).toMatchObject({capacity:50,count:80});
  expect(at(counter)).toMatchObject({capacity:50,count:73});
  expect(at(m.events[3])).toMatchObject({capacity:60,count:83});
  m.units=[];m.roster=[{...a,initialCount:22}];
  expect(at(m.events[3])).toMatchObject({capacity:60,count:45});
  m.events=[enter,{...root,drained:10},counter,m.events[3]];
  expect(at(m.events[3])).toMatchObject({capacity:60,count:35});
});

// 可选工程对照：同一份文件在新规则未优化版、候选版分别运行。校验在计时外。
if(process.env.M78_FRAME_BENCH) it('万队观战 scene 函数开销（不含绘制与播放等待）',()=>{
  const previous=Array.from({length:10000},(_,i)=>({...((i+1)%500?b:a),uid:`u${i}`,col:i%100,row:Math.floor(i/100),
    count:20000,maxCount:20000,capacity:20000}));
  const events=previous.map((u,i)=>({...attack,round:1,actorUid:u.uid,actorName:u.name,side:u.side,
    targetUids:[previous[u.side==='defender'?9999:i-1].uid],recruits:u.side==='attacker'?5:0}));
  const units=previous.map(u=>({...u}));
  for(const rate of [1,8]) {
    const m={field,round:1,rate,units,previous,events};
    const {slots,ms}=schedule(events,previous,rate);
    expect(slots).toHaveLength(rate===1?40:1);
    const steps=slots.flatMap(s=>(rate===1?[0,.5,.8]:[.5]).map(t=>({event:events[s.index],t})));
    const hash=createHash('sha256');
    function run(check=false){
      const cache={};
      const start=performance.now();
      for(const {event,t} of steps) {
        const frame=scene({...m},[event],.01,t,cache);
        if(check) hash.update(JSON.stringify([frame.units,frame.events,frame.selected,frame.locked]));
      }
      return performance.now()-start;
    }
    run(true);
    run();
    const samples=Array.from({length:7},()=>run());
    console.log('FRAME',JSON.stringify({rate,units:new Set(previous.map(u=>u.uid)).size,actors:new Set(events.map(e=>e.actorUid)).size,
      events:events.length,slots:slots.length,planMs:ms,frames:steps.length,digest:hash.digest('hex'),samplesMs:samples}));
  }
},120000);
