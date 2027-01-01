import { createElement as h } from 'react';
import { renderToStaticMarkup as render } from 'react-dom/server';
import { expect, it } from 'vitest';
import { CampaignMap, mapBounds } from '../src/m1/CampaignMap';
import { WorldIntel } from '../src/m1/WorldIntel';
import { createCampaign, dispatch } from '../src/m1/world';

it('窄屏初始视野容纳家和首城之间的完整六行，缩放前后全览不裁切', () => {
  const frame = {w:320,h:283};
  const normal = mapBounds(42,24,frame,2,6);
  expect(normal.pitch*6).toBeLessThanOrEqual(frame.h);
  expect(normal.cell*2).toBeLessThanOrEqual(frame.w);
  const widths = Array.from({length:6},(_,zoom)=>mapBounds(42,24,frame,zoom).width);
  expect(widths.slice(1).every((width,i)=>width>widths[i])).toBe(true);
  expect(mapBounds(42,24,frame,0)).toMatchObject({width:frame.w,height:frame.h});
});

it('道路交叉不等于连通：只标亮所选直邻，合并后仍区分前沿和远城', () => {
  const s = createCampaign('交叉', 'G02', 'G06');
  const {home, A, B, C, D} = s.cities;
  s.cities = {home, A, B, C, D};
  [A, B, C, D].forEach((city,i) => Object.assign(city, {x: 1 + i % 2, y: Math.floor(i / 2)}));
  s.roads = [[home,A], [home,C], [A,D], [B,C]].map(([a,b]) => ({from:a.id,to:b.id,id:a.id+b.id,baseDistance:2}));
  const draw = (selected:string) => render(h(CampaignMap,{s,selected,select(){},watch(){}}));
  const marks = (html:string, key:string) => Array.from(html.matchAll(/<button data-testid="city-([^"]+)"[^>]+>/g))
    .filter(([tag]) => tag.includes(`${key}="true"`)).map(([,id])=>id).sort();
  const before = draw('A');
  expect(marks(before,'data-linked')).toEqual(['D','home']);
  expect(marks(before,'data-frontier')).toEqual(['A','C']);
  A.owner = 'player';
  const after = draw('home');
  expect(marks(after,'data-linked')).toEqual(['C','D']);
  expect(marks(after,'data-frontier')).toEqual(['C','D']);
});

it('出征前先见兵力和城防，首破明细可展开，交战后按实况更新并揭示精英', () => {
  const s = createCampaign('城防', 'G02', 'G06');
  const city = s.cities.A;
  const report = () => render(h(WorldIntel,{s,city}));
  const summary = () => report().split('<details')[0].replace(/<[^>]*>/g,'');
  expect(summary()).toContain(`${city.guards!.total} 兵`);
  expect(summary()).toContain(`城防 +${city.cityDefenseBonusPct}%`);
  expect(summary()).not.toContain('预备兵');
  expect(report()).toMatch(/<summary[^>]*>[^]*?首破黄金[^]*?<\/summary>[^]*?预备兵[^]*?<\/details>/);
  expect(report()).not.toContain('status_elite_');
  dispatch(s,'A',[{hero:'G02',count:50,troop:'infantry_1'}]);
  const team = city.garrisonUnits[0];
  team.elite = '铁壁';
  const unit = s.battles.A.units.find(u => u.garrisonTeamId===team.id)!;
  const total = city.guards!.total - unit.count;
  unit.count = 0;
  expect(summary()).toContain(`${total} 兵`);
  expect(report()).toContain('status_elite_iron.webp');
  expect(report()).toContain('已灭');
});
