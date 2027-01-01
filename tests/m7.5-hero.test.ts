import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { Heroes } from '../src/m1/panelsHeroes';
import { equip, finalFive, previewXP, allocateXP } from '../src/m1/economy';
import { trialFrom } from '../src/m1/debugSchemes';
import { ROSTER } from '../src/m1/roster';
import { startCampaign } from '../src/m1/world';
import type { Campaign } from '../src/m1/types';
import { hire, giveGear, staffed } from './m79-fixture';

function panel(s:Campaign,id:string) {
  const html=renderToStaticMarkup(createElement(Heroes,{s,target:id,panel:'heroes',rate:0,
    open(){},close(){},speed(){},run:()=>false}));
  return html.split(`data-hero-detail="${id}">`)[1].replace(/<[^>]+>/g,'').replace(/\s+/g,' ');
}

it('§33.3 面板五维、兵种攻防及战斗技能说明基于同一实际模板',()=>{
  const s=staffed('hero-panel',['G21','G29']), view=panel(s,'G21'), g=s.heroes.G21;
  expect(view).toContain('Lv.1 · 三国 · G21');
  expect(view).not.toMatch(/品 ·|品质|筹备|霸业强化|本局成长/);
  expect(view).toContain(`勇武 ${g.stats.bravery}`);
  expect(view).toContain('步兵 普攻攻击值');
  expect(view).toContain('骑兵 普攻攻击值');
  expect(view).toContain('弓兵 普攻攻击值');
  expect(view).toContain('坚韧');
  expect(view).toContain('百步穿杨');
  giveGear(s,'weapon');
  const gear=s.gear[0]; equip(s,'G21',gear.id);
  expect(panel(s,'G21')).toContain('智谋');
  expect(panel(s,'G29')).not.toContain(gear.name);
});

it('§33.3 试调只改变新战斗攻防，五维初值和成长权重留待新局',()=>{
  const s=staffed('hero-trial',['G21']);
  const t=trialFrom(s,{name:'成长调整',values:{...s.rules,'growth.base':360,'growth.gain':12,
    'hero.G21.weight.bravery':7,'combat.archer.toughness':150}});
  const view=panel(t,'G21');
  expect(view).toContain('勇武 110');
  expect(view).toContain('通常防御 117');
  expect(panel(s,'G21')).not.toContain('通常防御 117');
  expect(t.rules['growth.base']).toBe(330);
  expect(t.trialPlan?.values['growth.base']).toBe(360);
  const next=staffed('hero-next',['G21'],t.trialPlan);
  expect(next.rules['growth.gain']).toBe(12);
  expect(panel(next,'G21')).toContain('勇武 148');
});

it('§33.4 技能升档与属性突破分别显示；同名招募的身份独立',()=>{
  const s=startCampaign('hero-stage');
  s.wallet.gold=100000;
  hire(s,'G08','G21','G08');
  s.sharedXP=10000000;
  const g=s.heroes.G08;
  allocateXP(s,previewXP(s,'G08',15));
  const current=panel(s,'G08');
  expect(current).toContain('周瑜 #1');
  expect(current).toContain('第 2 档');
  expect(current).toContain('业炎');
  expect(current).not.toContain('火攻');
  expect(finalFive(s,g).intellect).toBeGreaterThan(0);
  expect(panel(s,'G08#2')).toContain('周瑜 #2');
  expect(panel(s,'G08#2')).toContain('等级第 1 档');
  expect(panel(s,'G21')).not.toContain('第 2 档');
});

it('§33.6 零将名册面板有明确酒馆入口，不构造伪武将详情',()=>{
  const s=startCampaign('hero-empty');
  const html=renderToStaticMarkup(createElement(Heroes,{s,target:'',panel:'heroes',rate:0,
    open(){},close(){},speed(){},run:()=>false}));
  expect(Object.keys(s.heroes)).toEqual([]);
  expect(html).toContain('麾下暂无武将');
  expect(html).toContain('前往酒馆招募');
  expect(html).not.toContain('data-hero-detail=');
});

it('§33.3/4 29名技能面板按各自模板显示技能名与实际数值，不读旧品质字段',()=>{
  const ids=Object.keys(ROSTER), s=startCampaign('hero-all');
  s.wallet.gold=1000000;
  hire(s,...ids);
  expect(s.hired).toEqual(ids);
  for(const id of ids) {
    const view=panel(s,id);
    expect(view,id).toContain(s.roster[id].skill.name);
    expect(view,id).not.toMatch(/NaN|undefined|火攻|截粮|收编|品 ·|筹备/);
  }
});