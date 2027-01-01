import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { CampaignMap } from '../src/m1/CampaignMap';
import { World } from '../src/m1/App';
import { WorldIntel } from '../src/m1/WorldIntel';
import { getCityNeighbors } from '../src/engine/map/pathfinding';
import { createCampaign, dispatch, retreat } from '../src/m1/world';

it('缩放地图不依赖洛阳在最远层；城市与道路在同一坐标系，邻城有兵力', () => {
  const s = createCampaign('巨图','G02','G06');
  const html = renderToStaticMarkup(createElement(CampaignMap,{s,selected:'A',select:()=>{},watch:()=>{}}));
  expect(html.match(/data-testid="city-/g)).toHaveLength(Object.keys(s.cities).length);
  expect(html).toContain(`守军 ${s.cities.A.guards!.total}`);
  expect(html.match(/aria-label="4级关隘 · 强敌"/g)).toHaveLength(10);
  expect(html.match(/>4级关隘<small/g)).toHaveLength(10);
  expect(html).toContain('map-home');
  expect(html).not.toContain('NaN');
});

it('29 关隘在前沿和情报中明确标示，未相邻不泄漏驻军',()=>{
  const s=createCampaign('关口','G02','G06');
  const gate=Object.values(s.cities).find(c=>c.gate)!;
  const intel=()=>renderToStaticMarkup(createElement(WorldIntel,{s,city:gate}));
  expect(intel()).toContain('外圈');
  expect(intel()).not.toContain('首破黄金');
  const from=getCityNeighbors(s.roads,gate.id).find(id=>s.cities[id].tier===3)!;
  s.cities[from].owner='player';
  const html=renderToStaticMarkup(createElement(World,{s}));
  expect(html).toContain(`data-testid="neighbor-${gate.id}">4级关隘`);
  expect(intel()).toContain('首破黄金');
});

it('29 内圈的同层长路绕开中间城，避免把非邻城误看成可达',()=>{
  const s=createCampaign('同列','G02','G06');
  const {home,A,B,C}=s.cities;
  s.cities={home,A,B,C};
  [A,B,C].forEach((c,y)=>{c.x=1;c.y=y;});
  s.roads=[{id:'AC',from:'A',to:'C',baseDistance:2}];
  const html=renderToStaticMarkup(createElement(CampaignMap,{s,selected:'A',select:()=>{},watch:()=>{}}));
  expect(html.match(/<path d="M[^"L]+Q/g)).toHaveLength(4);
});

it('情报：远城无预览，邻城只公开基础值和首破范围，首战后保留已灭精英情报', async () => {
  const s = createCampaign('精英','G02','G06');
  const intel = (id:string) => renderToStaticMarkup(createElement(WorldIntel,{s,city:s.cities[id]}));
  const far = Object.values(s.cities).find(c=>c.layer>1)!;
  expect(intel(far.id)).not.toContain('首破黄金');
  const before = intel('A');
  expect(before).toContain('30～100');
  expect(before).toContain('60～200');
  expect(before).toContain('600～2000');
  expect(before).toContain('基础攻');
  expect(before).not.toContain('铁壁');
  expect(s.cities.A.garrisonUnits).toEqual([]);
  dispatch(s,'A',[{hero:'G02',count:50,troop:'infantry_1'}]);
  expect(s.battles.A).toMatchObject({round:0,startedDay:1});
  const g = s.cities.A.garrisonUnits[0];
  g.elite = '铁壁';
  expect(intel('A')).toContain('铁壁');
  retreat(s,'A');
  g.count = 0;
  const after = intel('A');
  expect(after).toContain(g.monsterName);
  expect(after).toContain('铁壁');
  expect(after).toContain('已灭');
});
