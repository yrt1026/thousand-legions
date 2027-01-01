import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, test } from 'vitest';
import { CourtSession, Selection } from '../src/m1/Court';
import { ItemInfo, qualities } from '../src/m1/armoryInfo';
import { giveGear, staffed } from './m79-fixture';
import { dispatchPreview, FinishDialog, Summary, World } from '../src/m1/App';
import { startCampaign, dispatch } from '../src/m1/world';
import { fieldLayout } from '../src/engine/combat/battleGrid';
import { getNeighborCities } from '../src/engine/map/pathfinding';

test('战绩保留周目、种子与累计统计，出征前后均无新手引导、里程碑或局外强化', () => {
  const auto=staffed('m6-board',['G31']);
  const board=()=>renderToStaticMarkup(createElement(CourtSession,{auto}));
  const open = board();
  dispatch(auto,'A',[{hero:'G31',troop:'infantry_1',count:1}]);
  const active=board();
  for(const html of [open,active]) {
    expect(html).toContain('第 1 周目 · 第 1 日 · 种子 m6-board');
    expect(html).toContain('累计攻克 0 城 · 招募 1 人 · 会战 0 场');
    expect(html).not.toMatch(/data-goal=|里程碑|新手目标|商店 → 神秘商店|upgrade-budget|霸业点|下一局开局生效/);
  }
});

test('开局直达酒馆，不赠装备；获得装备后仍展示品质、真实词条与空孔', () => {
  const entry=renderToStaticMarkup(createElement(Selection,{start(){}}));
  expect(entry).toContain('开始新局 · 前往酒馆');
  expect(entry).not.toMatch(/筹备|练兵刀/);
  const s=startCampaign('m6-gear');
  expect(s.gear).toEqual([]);
  giveGear(s,'weapon');
  const item=s.gear[0];
  item.normal[0]={key:'braveryPct',value:7};
  const html = renderToStaticMarkup(createElement(ItemInfo,{s,item}));
  expect(html).not.toContain('白装');
  expect(html).toContain(`${qualities[item.quality-1]}品`);
  expect(html).toContain(item.name);
  expect(html).toContain('强化 +0');
  expect(html).toContain('空孔');
  expect(html).toContain('勇武比例 +7%');
});

test('结束预览与结局只列本局战绩，复用动态战场预览；三处菜单入口可见', () => {
  const s = staffed('m6-app',['G31']);
  s.goals!.push('shop');
  const dialog=renderToStaticMarkup(createElement(FinishDialog,{s}));
  expect(dialog).toContain('本局战绩 · 累计攻克 0 城');
  expect(dialog).not.toMatch(/新手目标|里程碑|常驻商店购买/);
  expect(dialog).not.toMatch(/预计获得|霸业点/);
  const preview=dispatchPreview(s,'LY',[]);
  const layout=fieldLayout(s.cities.LY,getNeighborCities(s.cities,s.roads,'LY'),s.rules);
  expect(preview.cols).toBe(layout.cols);
  expect(preview.rows).toBe(layout.rows);
  const html=renderToStaticMarkup(createElement(World,{s}));
  for(const id of ['nav-forge','nav-trade','nav-records']) expect(html.includes(id),id).toBe(true);
  expect(html).not.toMatch(/nav-growth|新手目标|里程碑|data-goal=/);
  s.outcome='abandon';
  s.receipt={cities:0};
  const end=renderToStaticMarkup(createElement(Summary,{s}));
  expect(end).toContain('战绩已保存 · 累计攻克 0 城');
  expect(end).not.toMatch(/洛阳额外|霸业点/);
  expect(end).not.toMatch(/新手目标|里程碑|常驻商店购买/);
});
