import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { AutoEquip } from '../src/m1/AutoEquip';
import { confirmAutoEquip, previewAutoEquip } from '../src/m1/autoEquip';
import { equip, finalFive, recruit } from '../src/m1/economy';
import type { Gear } from '../src/m1/types';
import { hire, staffed } from './m79-fixture';

function item(id:string, slot:Gear['slot'], key:Gear['base']['key'], value:number, extra:Partial<Gear> = {}): Gear {
  return { id, slot, city:'home', name:id, quality:1, material:1, base:{key,value}, normal:[], special:[], ...extra };
}

it('全军逐槽全局竞争：双核等权，先穿的武器影响下一槽百分比，余件补空；已穿不动', () => {
  const s = staffed('配装顺序',['G29','G02']);
  const a = s.heroes.G29, b = s.heroes.G02;
  a.stats.bravery = 100;
  b.stats.bravery = 60;
  s.gear.push(item('old','mount','agility',1), item('fast','mount','agility',100),
    item('blade','weapon','bravery',70,{locked:true,sockets:[{key:'agility',level:1}]}),
    item('coat','armor','toughness',1,{normal:[{key:'braveryPct',value:20}]}),
    item('other','armor','toughness',99), item('noGain','boots','leadership',0));
  equip(s,b.id,'old');
  const before = structuredClone(s);
  const plan = previewAutoEquip(s);
  expect(s).toEqual(before); // 丢弃预览即取消
  expect(plan.count).toBe(5);
  confirmAutoEquip(s,plan);
  expect(b.equipmentIds).toEqual({weapon:'blade',armor:'coat',boots:'noGain',mount:'old',shoes:null});
  expect(a.equipmentIds).toEqual({weapon:null,armor:'other',boots:null,mount:'fast',shoes:null});
  expect(s.gear).toEqual(before.gear);
  expect(s.wallet).toEqual(before.wallet);
  expect(previewAutoEquip(s).count).toBe(0);
});

it('同名个体按稳定编号而非列表顺序，先看五维再看装备编号；伤退可用，战中跳过，空包不提交', () => {
  const s = staffed('配装编号',['G29','G31']);
  s.wallet.gold += 400;
  hire(s,'G29');
  s.heroes = Object.fromEntries(Object.entries(s.heroes).reverse());
  s.heroes.G31.status = 'battling';
  s.heroes.G29.status = 'injured';
  const empty = previewAutoEquip(s);
  expect(empty.count).toBe(0);
  expect(() => confirmAutoEquip(s,empty)).toThrow();
  expect(s.goals).not.toContain('equip');
  s.gear.push(item('w_10','weapon','bravery',7),item('w_2','weapon','bravery',7),
    item('w_1','weapon','bravery',7,{normal:[{key:'crit',value:99}],quality:5}),
    item('b','armor','toughness',11),item('a','armor','toughness',10));
  s.gear[0].sockets = s.gear[1].sockets = [{key:'intellect',level:1}];
  const plan = previewAutoEquip(s);
  expect(plan.skipped).toContainEqual(expect.objectContaining({id:'G31',reason:expect.stringContaining('战斗')}));
  confirmAutoEquip(s,plan);
  expect(s.heroes.G29.equipmentIds).toMatchObject({weapon:'w_2',armor:'b'});
  expect(s.heroes['G29#2'].equipmentIds).toMatchObject({weapon:'w_10',armor:'a'});
  expect(s.goals).toContain('equip');
});

it('按取整面板试穿：强化、宝石、军略与比例叠加，实际跨档；同名特效留一份，不能触发的连环不报新增', () => {
  const s = staffed('跨档',['G21','G29']);
  const g = s.heroes.G21;
  g.stats.bravery = 150;
  s.strategy.chosen = ['勇冠三军','勇冠三军'];
  const thorns = {key:'thorns',value:1} as const;
  s.gear.push(item('old','weapon','bravery',1,{special:[thorns,{key:'pursuit',value:1}]}),
    item('shield','armor','toughness',1,{special:[thorns]}),
    item('new','weapon','bravery',20,{h:10,sockets:[{key:'bravery',level:1}],
      normal:[{key:'braveryPct',value:16}],special:[{key:'chain',value:1}]}));
  equip(s,g.id,'old'); equip(s,g.id,'shield');
  const plan = previewAutoEquip(s,g.id), row = plan.changes[0];
  expect(row.before).toEqual(finalFive(s,g));
  expect(row.lost).toEqual(['pursuit']);
  expect(row.added).toEqual(['chain']);
  expect(row.skillChanges).toContainEqual(expect.objectContaining({key:'targets',before:2,after:3}));
  confirmAutoEquip(s,plan);
  expect(row.after).toEqual(finalFive(s,g));
  expect(row.after.bravery).toBe(251);
  expect(s.gear[0].special).toHaveLength(2);
  s.gear.push(item('copy','weapon','bravery',300,{special:[{key:'chain',value:1}]}));
  expect(previewAutoEquip(s,'G29').changes[0].added).toEqual([]);
});

it('单将核心持平不替换，不抢别人；新占用、候选易主、培养或结果变化整批拒绝，不静默替换', () => {
  const s = staffed('原子配装',['G29','G31']);
  s.gear.push(item('old','weapon','bravery',10),item('side','weapon','bravery',10,{sockets:[{key:'agility',level:2}]}),
    item('best','weapon','bravery',80), item('x','armor','toughness',5),item('y','boots','bravery',7));
  equip(s,'G29','old'); equip(s,'G31','best');
  const plan = previewAutoEquip(s,'G29');
  expect(plan.count).toBe(2);
  for (const edit of [(t:typeof s)=>{t.heroes.G29.status='battling';},(t:typeof s)=>equip(t,'G31','y'),
    (t:typeof s)=>{t.gear[4].h=5;},(t:typeof s)=>{t.gear[1].base.value++;},(t:typeof s)=>{t.outcome='victory';}]) {
    const t = structuredClone(s);
    edit(t);
    const before = structuredClone(t);
    expect(()=>confirmAutoEquip(t,plan)).toThrow(/重新预览/);
    expect(t).toEqual(before);
  }
  confirmAutoEquip(s,plan);
  expect(s.heroes.G29.equipmentIds.weapon).toBe('old');
  expect(()=>confirmAutoEquip(s,plan)).toThrow(/重新预览/);
});

it('核心正收益先于五维补空；前一人拿走同分首选后，余人仍按实际收益竞争', () => {
  const s = staffed('全军竞争',['G01','G29']);
  s.gear.push(item('huge','weapon','bravery',200),item('small','weapon','bravery',2),
    item('focus','boots','intellect',1),item('plain','boots','toughness',200));
  confirmAutoEquip(s,previewAutoEquip(s));
  expect(s.heroes.G01.equipmentIds).toMatchObject({weapon:'small',boots:'focus'});
  expect(s.heroes.G29.equipmentIds).toMatchObject({weapon:'huge',boots:'plain'});
});

it('预览可查原件、建议件与个体，并提示非衍生普攻加成和常规行动次数的变化', () => {
  const s = staffed('配装明细',['G06','G31']);
  s.heroes.G06.stats.agility = 990;
  s.gear.push(item('mount_1','mount','agility',1),item('mount_2','mount','agility',10));
  equip(s,'G06','mount_1');
  const plan = previewAutoEquip(s,'G06');
  const html = renderToStaticMarkup(createElement(AutoEquip,{s,plan,run:()=>{throw Error('预览不可提交');},finish:()=>{}}));
  for (const text of ['赵云 #1','data-auto-item="mount_1"','data-auto-item="mount_2"','常规每轮行动 1 → 2 次','骑兵普攻额外攻击值','确认配装']) {
    expect(html).toContain(text);
  }
});
