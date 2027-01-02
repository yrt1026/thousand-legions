import { existsSync } from 'node:fs';
import { createElement as h } from 'react';
import { renderToStaticMarkup as render } from 'react-dom/server';
import { expect, it } from 'vitest';
import { AutoEquip } from '../src/m1/AutoEquip';
import { previewAutoEquip } from '../src/m1/autoEquip';
import { Forge } from '../src/m1/Forge';
import { Trade } from '../src/m1/Trade';
import { GearBag } from '../src/m1/Armory';
import { GemIcon, TicketIcon } from '../src/m1/armoryInfo';
import { gemKeys } from '../src/m1/gear';
import { craft } from '../src/m1/forgeActions';
import { staffed } from './m79-fixture';
import type { PanelProps } from '../src/m1/panelsShared';

function panel(): PanelProps {
  const s = staffed('ui-gear',['G31']);
  function stop(): never { throw new Error('浏览不能修改装备'); }
  return { s, panel:'gear', target:'', rate:0, speed:stop, run:stop, open:stop, close:stop };
}

it('同名装备按实例定位：格中标识品质、强化、锁售，详情保留孔序和空孔', () => {
  const p = panel();
  const [a,b] = craft(p.s,0,2,'boots');
  b.name=a.name; b.material=a.material;
  a.quality=4; a.h=6; a.locked=true; a.sockets=[null,{key:'bravery',level:2}];
  const view=render(h(GearBag,{...p,target:a.id}));
  const selected=view.split(`data-item="${a.id}"`)[1].split('</button>')[0];
  expect(selected).toContain('aria-pressed="true"');
  expect(selected).toContain('aria-label="橙品饰品"');
  expect(selected).toContain('强化 +6');
  expect(selected).toContain('已锁定');
  const detail=view.split(`data-gear="${a.id}"`)[1];
  expect(detail).toMatch(/第 1 孔：空孔.*第 2 孔：勇武宝石 2 级/s);
  expect(detail).toContain('equip_accessory.webp');
});
it('强化台按当局跃升档预览成功与降级后的基础值，不预扣', () => {
  const p=panel();
  const [item]=craft(p.s,0,1,'weapon');
  item.h=10; item.base={key:'bravery',value:20};
  p.s.rules['forge.jump.0.levels']=3;
  const before=structuredClone(p.s);
  const view=render(h(Forge,{...p,target:item.id})).replace(/<[^>]+>/g,'');
  expect(view).toContain('强化 +13 · 勇武 +46');
  expect(view).toContain('强化 +9 · 勇武 +38');
  expect(p.s).toEqual(before);
});
it('商店预选锁定装备不计入待售价值，展示具体保护原因和可售数', () => {
  const p=panel();
  const [a,b]=craft(p.s,0,2,'armor');
  a.locked=true;
  const sale=(target:string)=>render(h(Trade,{...p,target})).replace(/<[^>]+>/g,'');
  expect(sale(a.id)).toContain('可售 0 件 · 排除 1 件');
  expect(sale(a.id)).toContain('已锁定');
  expect(sale(b.id)).toContain('可售 1 件 · 排除 0 件');
});
it('一键配装的建议件显示实例对应的品质，空位与锁售分开标明',()=>{
  const {s,run}=panel();
  const [shoes]=craft(s,0,1,'shoes');
  shoes.quality=3; shoes.locked=true;
  const plan=previewAutoEquip(s,'G31');
  const view=render(h(AutoEquip,{s,run,plan,finish(){}}));
  const row=view.split('data-auto-slot="shoes"')[1];
  expect(row).toContain('空位');
  expect(row).toContain('aria-label="紫品鞋子"');
  expect(row).toContain('装备已锁售');
  expect(row).toContain('补空 · 培养原样保留');
});
it('全部 11 种宝石与强化保护券均映射至真实 WebP 图标且文件存在', () => {
  for (const stat of gemKeys) {
    const html = render(h(GemIcon, { stat, size: 32 }));
    const src = html.match(/src="([^"]+)"/)?.[1];
    expect(src, stat).toMatch(/^\/assets\/items\/gem_[a-z_]+\.webp$/);
    expect(existsSync(`public${src}`), `${stat}: public${src}`).toBe(true);
  }
  const ticketHtml = render(h(TicketIcon, { size: 32 }));
  expect(ticketHtml).toContain('src="/assets/items/item_enhance_ticket.webp"');
  expect(existsSync('public/assets/items/item_enhance_ticket.webp')).toBe(true);
});
