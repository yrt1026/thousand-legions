import { createElement } from 'react';
import { renderToStaticMarkup as render } from 'react-dom/server';
import { expect, it } from 'vitest';
import { AutoEquip } from '../src/m1/AutoEquip';
import { previewAllEquip, previewAutoEquip, type AutoEquipPlan } from '../src/m1/autoEquip';
import { equip } from '../src/m1/economy';
import { priceFor } from '../src/m1/tavern';
import { moveHero, setSlotLock } from '../src/m1/heroOrder';
import { Heroes } from '../src/m1/panelsHeroes';
import type { Campaign, Gear } from '../src/m1/types';
import { staffed, hire } from './m79-fixture';

const unexpected = () => { throw Error('预览不应执行操作'); };
const heroes = (s:Campaign,target='') => render(createElement(Heroes,{
  s,target,panel:'heroes',rate:0,run:unexpected,open:unexpected,close:unexpected,speed:unexpected,
}));
const preview = (s:Campaign,plan:AutoEquipPlan) => render(createElement(AutoEquip,{s,plan,run:unexpected,finish:unexpected}));

function weapon(id:string, value:number, extras:Partial<Gear>):Gear {
  return {id,name:id,slot:'weapon',city:'home',quality:3,material:1,base:{key:'bravery',value},normal:[],special:[],...extras};
}

it('武将页沿用个体序号，默认展示手排首人，区分三个入口、部位锁与装备锁售', () => {
  const s = staffed('武将名次',['G29','G31']);
  s.wallet.gold += priceFor(s);
  hire(s,'G29');
  expect(s.wallet.gold).toBe(0);
  moveHero(s,'G29#2',1);
  s.gear.push(weapon('刀',10,{locked:true}));
  equip(s,'G29#2','刀');
  setSlotLock(s,'G29#2','weapon',true);
  const html = heroes(s);
  expect([...html.matchAll(/data-hero="([^"]+)"/g)].map(m => m[1])).toEqual(['G29#2','G29','G31']);
  expect(html).toContain('data-hero-detail="G29#2"');
  expect(html).toMatch(/<button[^>]*disabled[^>]*>上移<\/button>/);
  expect(html).toMatch(/<button[^>]*disabled[^>]*>下移<\/button>/);
  expect(html).toContain('颜良 #2目标名次');
  for (const text of ['全军补装','全员配装','一键配装','装备已锁售','部位锁定']) expect(html).toContain(text);
  expect(html.match(/data-slot-lock=/g)).toHaveLength(1);
  expect(html).toMatch(/data-slot-lock="weapon"[^>]*aria-pressed="true"/);
  expect(heroes(s,'G29')).not.toContain('data-slot-lock=');
  s.gear.push({...weapon('甲',1,{}),slot:'armor',base:{key:'toughness',value:1}});
  const single = preview(s,previewAutoEquip(s,'G29#2'));
  expect(single).toContain('部位锁定 · 跳过');
  expect(single).toContain('装备已锁售');
  expect(single).toContain('补空 1 件');
  s.outcome = 'victory';
  expect(heroes(s)).not.toMatch(/目标名次|全员配装|全军补装|一键配装|data-slot-lock=/);
});

it('全员按处理次序显示两件培养流转、最终去向，以及核心下降、突破和特效损失', () => {
  const s = staffed('换装核对',['G21','G29']);
  s.heroes.G21.stats.bravery = 100;
  s.gear.push(weapon('旧弓',180,{h:8,sockets:[null,{key:'agility',level:2}],special:[{key:'pursuit',value:1}]}),
    weapon('新弓',1,{h:2,normal:[{key:'braveryPct',value:5}],sockets:[{key:'bravery',level:1},{key:'intellect',level:3}]}));
  equip(s,'G21','旧弓');
  const before = structuredClone(s);
  const html = preview(s,previewAllEquip(s));
  expect(html).toMatch(/data-auto-hero="G21".*data-auto-hero="G29"/s);
  const first = html.split('data-auto-hero="G29"')[0].replace(/<[^>]+>/g,'');
  for (const text of ['补空 1 件','替换 1 件','核心值下降','失去突破','失去：追击','旧件最终去向：颜良 #1',
    '强化 +8 → +2','强化 +2 → +8','1 孔：智谋宝石 3 级','1 孔：敏捷宝石 2 级','2 孔：勇武宝石 1 级']) expect(first).toContain(text);
  expect(html).toContain('一次确认全员配装');
  const single = preview(s,previewAutoEquip(s,'G21'));
  expect(single).toContain('旧件最终去向：背包');
  expect(single).toContain('确认配装');
  const fill = preview(s,previewAutoEquip(s));
  expect(fill).toContain('不搬强化或宝石');
  expect(fill).not.toContain('旧件最终去向');
  expect(s).toEqual(before);
});

it('全员无变化可查跳过原因，不提供提交', () => {
  const s = staffed('跳过',['G29','G31']);
  s.heroes.G31.status = 'battling';
  const html = preview(s,previewAllEquip(s));
  expect(html).toContain('跳过 2 人');
  expect(html).toContain('文丑 #1');
  expect(html).toContain('战斗');
  expect(html).not.toContain('一次确认');
});

it('全员按冻结序列分页，跳过者也占原名次，汇总涵盖后页', () => {
  const s = staffed('全员分页',['G29','G31']);
  s.wallet.gold = 100000;
  for (let i = 0; i < 7; i++) {
    hire(s,'G29');
  }
  s.heroes.G31.status = 'battling';
  moveHero(s,'G31',1);
  const plan = previewAllEquip(s);
  moveHero(s,'G29#8',1);
  const html = preview(s,plan);
  expect(html).toContain('第 1 名 · 文丑 #1');
  expect(html).toContain('跳过 9 人');
  expect(html).toContain('下一页');
  expect(html).not.toContain('颜良 #8');
});
