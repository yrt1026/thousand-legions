import { expect, it } from 'vitest';
import { confirmAutoEquip, previewAllEquip, previewAutoEquip } from '../src/m1/autoEquip';
import { equip, finalFive, recruit } from '../src/m1/economy';
import { moveHero, setSlotLock } from '../src/m1/heroOrder';
import type { Campaign, Gear } from '../src/m1/types';
import { hire, staffed } from './m79-fixture';

function blade(id:string, value:number, extra:Partial<Gear> = {}):Gear {
  return {id,name:id,slot:'weapon',city:'home',quality:1,material:1,base:{key:'bravery',value},
    normal:[],special:[],h:0,sockets:[null],...extra};
}
const pct = (value:number) => ({key:'braveryPct',value} as const);
const mage = {key:'intellect',value:30} as const;
const red = {key:'bravery',level:1}, blue = {key:'intellect',level:2}, green = {key:'agility',level:3};

it('吕布双核心跨属性；类别先于 P、X、品质、阶级与闲置编号；全同留原，皆无只补空', () => {
  const s = staffed('天生词条',['G02','G29']);
  const add = (item:Gear, expected:string) => {
    s.gear.push(item);
    const plan = previewAutoEquip(s,'G02');
    expect(plan.mode).toBe('single');
    expect(plan.changes[0].slots[0].proposed?.id).toBe(expected);
  };
  add(blade('plain',0,{base:mage,quality:5}),'plain');
  add(blade('x',500,{h:30}),'x');
  add(blade('p',0,{base:mage,normal:[pct(80)]}),'p');
  add(blade('both',20,{normal:[{key:'agilityPct',value:10}]}),'both');
  const both = (id:string,x:number,quality=1,material=1) => blade(id,x,{quality,material,normal:[pct(5),pct(6)]});
  add(both('repeat',1,5),'repeat');
  add(both('base',2,1,30),'base');
  add(both('quality',2,2),'quality');
  add(both('w_10',2,2,2),'w_10');
  add(both('w_2',2,2,2),'w_2');
  equip(s,'G02','w_10');
  expect(previewAutoEquip(s,'G02').count).toBe(0);
  s.gear.push(blade('old',0,{base:mage,slot:'boots'}),blade('other',0,{base:mage,slot:'boots',quality:5}));
  equip(s,'G02','old');
  expect(previewAutoEquip(s,'G02').count).toBe(0);
});

it('面板、突破和特效可下降：仅 P 胜仅 X，真实试穿结果和提交一致', () => {
  const s = staffed('下降',['G21','G29']), g = s.heroes.G21;
  g.stats.bravery = 150;
  s.gear.push(blade('old',110,{special:[{key:'thorns',value:1}]}),blade('new',0,{base:mage,normal:[pct(5)]}));
  equip(s,g.id,'old');
  const plan = previewAutoEquip(s,g.id), row = plan.changes[0];
  expect(row.before).toEqual(finalFive(s,g));
  expect(row.after.bravery).toBeLessThan(row.before.bravery);
  expect(row.skillChanges).toContainEqual(expect.objectContaining({key:'targets',threshold:true,before:3,after:2}));
  expect(row.lost).toEqual(['thorns']);
  confirmAutoEquip(s,plan);
  expect(row.after).toEqual(finalFive(s,g));
});

it('一石也不可降品；原石须全进新件，排除后仍选下一件；无石可降品，新件强化更高不倒换', () => {
  const s = staffed('降品',['G29','G31']);
  s.gear.push(blade('old',1,{quality:3,h:1,sockets:[null,red,null]}),
    blade('low',40,{quality:2,h:7,sockets:[null,green]}),blade('small',30,{quality:4,sockets:[]}),
    blade('next',20,{quality:3,h:4,sockets:[null,blue]}));
  equip(s,'G29','old');
  const step = previewAutoEquip(s,'G29').changes[0].slots[0];
  expect(step.proposed).toMatchObject({id:'next',h:4,sockets:[red,blue]});
  expect(step.outgoing).toMatchObject({id:'old',h:1,sockets:[null,null,null]});
  expect(step.finalOwner).toBeUndefined();
  s.gear[0].sockets![1] = null;
  const plan = previewAutoEquip(s,'G29');
  expect(plan.changes[0].slots[0].proposed).toMatchObject({id:'low',h:7,sockets:[green,null]});
  confirmAutoEquip(s,plan);
  expect(s.gear[0].h).toBe(1);
});

function chain() {
  const s = staffed('三人传递',['G29','G21']);
  s.wallet.gold += 400;
  hire(s,'G29');
  s.market!.gems = {'agility:3':2};
  s.gear.push(blade('best',90,{locked:true,quality:2,h:2,sockets:[null,blue]}),
    blade('middle',60,{locked:true,quality:2,h:8,sockets:[red,green]}),
    blade('last',30,{quality:2,h:5,sockets:[null,red]}));
  equip(s,'G29','middle'); equip(s,'G21','last');
  return s;
}
function ledger(s:Campaign) {
  return {wallet:s.wallet,market:s.market,ids:s.gear.map(({h,sockets,...fixed}) => fixed),
    levels:s.gear.map(e => e.h).sort(),stones:s.gear.flatMap(e => e.sockets!.flatMap(g => g ? [`${g.key}:${g.level}`] : [])).sort()};
}

it('全员按名次与逐将确认一致；换下件立即回池，展示当步培养和最终归属，取消无副作用', () => {
  const s = chain(), sequential = structuredClone(s), before = structuredClone(s);
  const plan = previewAllEquip(s);
  expect(s).toEqual(before);
  expect(plan).toMatchObject({mode:'all',order:['G29','G21','G29#2'],count:3,filled:1,replaced:2});
  expect(plan.changes.map(row => row.id)).toEqual(plan.order);
  const [a,b,c] = plan.changes.map(row => row.slots[0]);
  expect(a).toMatchObject({from:2,to:1,original:{id:'middle',h:8,sockets:[red,green]},incoming:{id:'best',h:2,sockets:[null,blue]},
    proposed:{id:'best',h:8,sockets:[red,green]},outgoing:{id:'middle',h:2,sockets:[blue,null]},finalOwner:'G21'});
  expect(b.incoming).toEqual(a.outgoing);
  expect(b.proposed).toMatchObject({id:'middle',h:5,sockets:[red,blue]});
  expect(b.finalOwner).toBe('G29#2');
  expect(c.proposed).toEqual(b.outgoing);
  for (const id of plan.order) confirmAutoEquip(sequential,previewAutoEquip(sequential,id));
  confirmAutoEquip(s,plan);
  expect(s).toEqual(sequential);
  expect(ledger(s)).toEqual(ledger(before));
  expect(a.outgoing?.sockets).toEqual([blue,null]);
  for (const row of plan.changes) expect(row.after).toEqual(finalFive(s,s.heroes[row.id]));
  for (const [i,step] of [a,b,c].entries()) expect(s.gear[i]).toEqual(step.proposed);
});

it('名次只改变全员优先级；全军补装按旧仲裁且空槽不重排孔位', () => {
  const s = staffed('争夺',['G29','G21']);
  s.gear.push(blade('best',50,{h:6,sockets:[null,red]}));
  const other = structuredClone(s);
  moveHero(other,'G21',1);
  expect(previewAllEquip(s).changes[0].id).toBe('G29');
  expect(previewAllEquip(other).changes[0].id).toBe('G21');
  const single = previewAutoEquip(s,'G29');
  expect(single.changes[0].slots[0].proposed).toEqual(s.gear[0]);
  const fill = previewAutoEquip(s);
  expect(fill).toEqual(previewAutoEquip(other));
  expect(fill).toMatchObject({mode:'fill',filled:1,replaced:0});
  confirmAutoEquip(other,fill);
  expect(other.gear).toEqual(s.gear);
  expect(other.heroes.G21.equipmentIds.weapon).toBe('best');
});

it('已处理者不回头拿后人旧件；不合格候选留给后人', () => {
  const t = staffed('不回头',['G29','G21']);
  t.gear.push(blade('strong',100,{quality:1}),blade('worn',20,{quality:2,sockets:[red]}),
    blade('weak',5,{quality:2,sockets:[blue]}));
  equip(t,'G29','worn'); equip(t,'G21','weak');
  const p = previewAllEquip(t);
  // 前排受降品保护；后排无石后拿走 strong，换下件即使适合前排也不再处理。
  expect(p.count).toBe(0);
  expect(()=>confirmAutoEquip(t,p)).toThrow(/没有可提交/);
  t.gear[2] = blade('weak',30,{quality:2});
  const next = previewAllEquip(t);
  expect(next.changes.map(r=>r.id)).toEqual(['G21']);
  confirmAutoEquip(t,next);
  expect(t.heroes.G29.equipmentIds.weapon).toBe('worn');
});

it('不同偏好交错取件；同一候选不能重复占用，换下件参与后续各偏好的排序', () => {
  const s = staffed('后人',['G29','G01']);
  s.wallet.gold += 400;
  hire(s,'G29');
  s.gear.push(blade('main',10,{normal:[pct(5),{key:'intellectPct',value:10}]}),
    blade('staff',0,{base:mage}),blade('old',30),blade('reserve',5));
  equip(s,'G01','old');
  const plan = previewAllEquip(s);
  expect(plan.changes.map(row => row.slots[0].proposed?.id)).toEqual(['main','staff','old']);
  expect(plan.changes[1].slots[0].finalOwner).toBe('G29#2');
});

it('锁售不锁部位，同名仅锁本人；伤退可换，战斗跳过，不拆走他人装备', () => {
  const s = chain();
  setSlotLock(s,'G29','weapon',true);
  s.heroes.G21.status = 'battling'; s.heroes['G29#2'].status = 'injured';
  s.gear.push(blade('coat',0,{slot:'armor',base:{key:'toughness',value:1}}));
  const plan = previewAllEquip(s);
  expect(plan.skipped).toContainEqual(expect.objectContaining({id:'G21',reason:expect.stringContaining('战斗')}));
  expect(plan.changes[0].slots[0]).toMatchObject({locked:true,proposed:{id:'middle'}});
  expect(plan.changes[1]).toMatchObject({id:'G29#2'});
  confirmAutoEquip(s,plan);
  expect(s.heroes.G29.equipmentIds.weapon).toBe('middle');
  expect(s.heroes['G29#2'].equipmentIds.weapon).toBe('best');
  expect(s.heroes.G21.equipmentIds.weapon).toBe('last');
  expect(previewAutoEquip(s,'G29').skipped[0].reason).toContain('锁');
});

it('复核顺序、状态、锁、穿戴、候选培养（含未入选件）、整套结果与周目；任何一处失效整批不改', () => {
  const s = chain();
  s.gear.push(blade('reserve',1));
  const plan = previewAllEquip(s);
  const edits:((t:Campaign)=>void)[] = [t=>moveHero(t,'G21',1),t=>{t.heroes['G29#2'].status='battling';},
    t=>setSlotLock(t,'G21','weapon',true),t=>equip(t,'G21','reserve'),t=>{t.gear[3].h=3;},
    t=>{t.gear[3].sockets![0]=green;},t=>{t.gear[1].sockets![0]!.level++;},t=>{t.gear[0].base.value++;},
    t=>{t.heroes.G21.stats.bravery++;},t=>{t.cyclePending=true;},t=>{t.outcome='victory';},t=>{t.cycle++;}];
  for (const edit of edits) {
    const t = structuredClone(s);
    edit(t);
    const before = structuredClone(t);
    expect(()=>confirmAutoEquip(t,plan)).toThrow(/重新预览/);
    expect(t).toEqual(before);
  }
  const original = structuredClone(s);
  plan.changes[1].slots[0].proposed!.sockets![0]!.level++;
  expect(()=>confirmAutoEquip(s,plan)).toThrow(/重新预览/);
  expect(s).toEqual(original);
});

it('培养搬到底材后触及铁匠铺精度边界，仍展示建议但整批拒绝入账', () => {
  const s = chain();
  s.gear[1].h = 1_000_000_000;
  s.gear[0].base.value = 100_000_000;
  const before = structuredClone(s), plan = previewAllEquip(s);
  expect(plan.changes[0].slots[0].proposed?.id).toBe('best');
  expect(()=>confirmAutoEquip(s,plan)).toThrow(/安全整数范围/);
  expect(s).toEqual(before);
});
