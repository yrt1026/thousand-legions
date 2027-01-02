import {it,expect} from 'vitest';
import {createElement} from 'react';
import {renderToStaticMarkup as render} from 'react-dom/server';
import {GearBag} from '../src/m1/Armory';
import {ItemInfo} from '../src/m1/armoryInfo';
import {equip} from '../src/m1/economy';
import {craft} from '../src/m1/forgeActions';
import {staffed} from './m79-fixture';
import type {PanelProps} from '../src/m1/panelsShared';

function props(target='') {
  const s=staffed('forge',['G31']);
  const [a]=craft(s,0,1,'weapon'),[b]=craft(s,0,1,'armor');
  a.name='环首刀';a.material=86;a.h=25;a.locked=true;a.sockets=[{key:'leadership',level:2},null];
  a.special=b.special=[{key:'pursuit',value:1}];
  equip(s,'G31',b.id);
  return {s,target,panel:'gear',rate:0,open(){},close(){},run(){return true;},speed(){}} as PanelProps;
}
it('详情展示名称阶级、独列强化、孔位、来源、锁定和战斗条件',()=>{
  const {s}=props();const markup=render(createElement(ItemInfo,{s,item:s.gear[0]}));
  for(const text of ['八十六阶环首刀','强化 +25','统帅宝石 2 级','空孔','锁定','普通打造','击灭','25%'])expect(markup).toContain(text);
  expect(markup).not.toContain('环首刀 +86');
  expect(markup).not.toContain('阶底材');
});
it('背包有组合筛选、培养和交易入口，重复特效说明不叠加；失效定位不可偷换成另一件',()=>{
  const p=props();
  const markup=render(createElement(GearBag,{...p,target:p.s.gear[0].id}));
  for(const text of ['普通属性','特殊效果','阶级下限','阶级上限','未叠加','铁匠铺','商店']) expect(markup).toContain(text);
  const lost=render(createElement(GearBag,props('sold')));
  expect(lost).toContain('已不在背包');expect(lost).not.toContain('data-action="equip"');
});

it('空装备背包也可看闲置宝石种类、等级与盾形保护券标记',()=>{
  const p=props();p.s.gear=[];p.s.market!.gems={'crit:6':2};p.s.market!.tickets=3;
  const html=render(createElement(GearBag,p));
  expect(html).toContain('暴击率宝石 6 级');expect(html).toContain('item_enhance_ticket.webp');expect(html).toContain('保护券 3 张');
});

import {Forge} from '../src/m1/Forge';
it('四档可直接打造，背包带入强化默认不勾选保护，显示实际风险与价格',()=>{
  const main=render(createElement(Forge,props()));
  for(const text of ['普通打造','精良打造','高级打造','大师打造','30000','65%','指定部位','宝石合成','强化转移'])expect(main).toContain(text);
  const p=props();
  const h=render(createElement(Forge,{...p,target:p.s.gear[0].id}));
  for(const text of ['八十六阶环首刀','强化 +25','130 金','48%','保护券','失败','金预算','单次强化'])expect(h).toContain(text);
  expect(h).not.toContain('环首刀 +86');
  expect(h).not.toContain('checked=');
});
