import { expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup as render } from 'react-dom/server';
import { GearBag } from '../src/m1/Armory';
import { Heroes } from '../src/m1/panelsHeroes';
import { Contributions } from '../src/m1/panelsShared';
import { Reports } from '../src/m1/panelsReports';
import { Trade } from '../src/m1/Trade';
import { Forge } from '../src/m1/Forge';
import { Selection } from '../src/m1/Court';
import { gearTitle } from '../src/m1/armoryInfo';
import type { PanelProps } from '../src/m1/panelsShared';
import { checkDefeat, equip, unequip } from '../src/m1/economy';
import { enhance, socket, swapH } from '../src/m1/forgeActions';
import { quoteTrade, setLock } from '../src/m1/market';
import { giveGear, staffed } from './m79-fixture';
import type { Campaign } from '../src/m1/types';

const a = 'G31', b = 'G29';
function fixture() {
  const s = staffed('gear',[a,b]);
  giveGear(s,'weapon');
  const [weapon] = s.gear;
  weapon.id = 'prep-weapon';
  weapon.name = '环首刀';
  weapon.material = 1;
  s.gear.push({...weapon, id:'old'}, {...weapon, id:'new', name:'长戟', material:3, h:15});
  equip(s,a,weapon.id);
  equip(s,b,'old');
  return s;
}
function occupy(s:Campaign, id:string, waitingToEnter=false) {
  s.heroes[id].status = 'battling';
  s.battles.A = {units:[{generalId:id, side:'attacker', waitingToEnter, stats:{}}]} as unknown as Campaign['battles'][string];
}
function panel(s:Campaign, target:string):PanelProps {
  return {s, target, panel:'gear', rate:0, run:()=>true, open(){}, close(){}, speed(){}};
}

it.each([false, true])('暂停时按参战者锁定，待入场=%s；两个换装入口仍允许乙换下和替换', waiting => {
  const s=fixture();
  occupy(s,a,waiting);
  const locked = structuredClone(s.battles);
  const slot = render(createElement(GearBag,panel(s,`slot:${b}:weapon`)));
  const bag = render(createElement(GearBag,panel(s,'old')));
  const hero = render(createElement(Heroes,panel(s,b)));
  for (const [html, attr] of [[slot,'data-action="equip"'],[bag,'data-action="unequip"'],[hero,'data-unequip="weapon"']]) {
    const button = html.match(new RegExp(`<button[^>]*${attr}[^>]*>`))?.[0];
    expect(button).toBeDefined();
    expect(button).not.toContain('disabled');
  }
  const busy = render(createElement(GearBag,panel(s,'prep-weapon')));
  expect(busy).toMatch(/<button disabled="" data-action="unequip"/);
  expect(busy).toContain(waiting ? '待入场' : '会战中');
  equip(s,b,'new');
  expect(s.heroes[b].equipmentIds.weapon).toBe('new');
  unequip(s,b,'weapon');
  expect(s.heroes[b].equipmentIds.weapon).toBeNull();
  expect(s.battles).toEqual(locked);
});

it.each([a,b])('移交确认前 %s 被占用，点名拒绝且不改任一槽或培养，战中仍禁交易和铁匠铺', id => {
  const s=fixture();
  expect(()=>equip(s,b,'prep-weapon')).toThrow('请确认');
  occupy(s,id,true);
  const before=structuredClone({heroes:s.heroes,gear:s.gear,wallet:s.wallet});
  for (const fn of [()=>equip(s,b,'prep-weapon',a),()=>equip(s,a,'old',b),()=>unequip(s,id,'weapon'),()=>equip(s,id,'new')]) {
    expect(fn).toThrow(s.heroes[id].name);
  }
  expect(()=>enhance(s,'new',false,1000)).toThrow('战斗中');
  expect(()=>socket(s,'prep-weapon',0,null)).toThrow('战斗中');
  expect(()=>swapH(s,'new','old')).toThrow('战斗中');
  expect(()=>setLock(s,'new',true)).toThrow('战斗中');
  expect({heroes:s.heroes,gear:s.gear,wallet:s.wallet}).toEqual(before);
  delete s.battles.A;
  s.heroes[id].status='idle';
  equip(s,b,'prep-weapon',a);
  expect(s.heroes[a].equipmentIds.weapon).toBeNull();
  expect(s.heroes[b].equipmentIds.weapon).toBe('prep-weapon');
});

it('伤退可交可收，确认的原持有人不符时拒绝',()=>{
  const s=fixture();
  s.heroes[a].status='injured';
  equip(s,b,'prep-weapon',a);
  expect(()=>equip(s,a,'prep-weapon',a)).toThrow('穿戴者已改变');
  equip(s,a,'prep-weapon',b);
  unequip(s,a,'weapon');
  expect(s.heroes[a].status).toBe('injured');
});

it('周目选择中不可操作或误判战败',()=>{
  const s=fixture();
  s.cyclePending=true;
  s.wallet={gold:0,troops:0,grain:0};
  expect(()=>equip(s,b,'new')).toThrow();
  expect(()=>enhance(s,'new',false,1000)).toThrow('周目');
  expect(()=>setLock(s,'new',true)).toThrow('周目');
  s.gear=[];
  checkDefeat(s);
  expect(s.outcome).toBeNull();
  s.cyclePending=false;
  checkDefeat(s);
  expect(s.outcome).toBe('defeat');
});

it('天生阶级冠名，不读强化等级，不截断高阶',()=>{
  const item=fixture().gear[2];
  for (const [material, expected] of [[3,'三'],[10,'十'],[15,'十五'],[86,'八十六'],[101,'一百零一'],[10010,'一万零一十'],[100000001,'一亿零一']] as const) {
    expect(gearTitle({...item,material})).toBe(`${expected}阶长戟`);
  }
  expect(item.name).toBe('长戟');
});

it('武将、背包、出征、交易、铁匠铺、战报均独列强化，战报定位也带阶级',()=>{
  const s=fixture();
  equip(s,b,'new');
  s.reports=[{id:'r',city:'home',result:'win',day:1,lines:[],drops:[s.gear[2]],summary:{},exchanges:[]} as unknown as Campaign['reports'][number]];
  const report=render(createElement(Reports,panel(s,'r')));
  for (const html of [report, render(createElement(Heroes,panel(s,b))), render(createElement(GearBag,panel(s,'new'))),
    render(createElement(Contributions,{s,order:{hero:b,troop:'infantry_1',count:1}})),
    render(createElement(Trade,panel(s,'new'))),render(createElement(Forge,panel(s,'new')))]) {
    expect(html).toContain('三阶长戟');
    expect(html).toContain('强化 +15');
    expect(html).not.toContain('长戟 +');
  }
  expect(report).toContain('aria-label="三阶长戟 · 第 3 件 · 背包定位"');
});

it('买卖复核与筛选区分阶级和强化',()=>{
  const s=fixture();
  s.market!.slots[0]={kind:'gear',row:1,price:600,item:{...s.gear[2],id:'secret',h:0}};
  expect(quoteTrade(s,{kind:'secret',index:0}).lines[0]).toContain('三阶长戟');
  const bill=quoteTrade(s,{kind:'sell',ids:['old','new'],gems:{}});
  expect(bill.excluded[0]).toContain('一阶环首刀');
  expect(bill.excluded[1]).toContain('三阶长戟：强化 +15');
  for(const Component of [GearBag,Trade]) {
    expect(render(createElement(Component,panel(s,'new')))).toContain('阶级下限');
  }
});

it('新局无筹备装备，背包阶级和强化分列，打造预览不再将起点写成加号',()=>{
  const html=render(createElement(Selection,{start(){}}));
  expect(html).toContain('前往酒馆');
  expect(html).not.toMatch(/筹备预算|练兵刀|强化 \+0/);
  const s=fixture();
  const bag=render(createElement(GearBag,panel(s,'old')));
  expect(bag).toContain('一阶环首刀');
  expect(bag).toContain('强化 +0');
  const forge=render(createElement(Forge,panel(s,'')));
  expect(forge).toContain('三阶');
  expect(forge).not.toContain('起点 +');
});
