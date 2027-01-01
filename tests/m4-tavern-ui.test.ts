import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { Tavern } from '../src/m1/panelsSupply';
import type { Campaign } from '../src/m1/types';
import { startCampaign } from '../src/m1/world';
import { recruit } from '../src/m1/economy';
import { describeSkill, five, recommend } from '../src/m1/roster';
import { toggleLock } from '../src/m1/tavern';

function view(s: Campaign) {
  const invalid = () => { throw new Error('打开酒馆不得触发指令'); };
  const snapshot = JSON.stringify(s);
  const html = renderToStaticMarkup(createElement(Tavern, { s, panel:'tavern', target:'', run:invalid,
    open:invalid, close:invalid, rate:0, speed:invalid }));
  expect(JSON.stringify(s)).toBe(snapshot);
  return html;
}

it('仅展示本局候选、技能、推荐和价格，招后原格留空，锁态和禁用原因可见', () => {
  const s = startCampaign('m4-tavern-ui');
  s.tavern.slots.forEach(slot => { slot.id = 'G08'; });
  toggleLock(s,0);
  toggleLock(s,2);
  const html = view(s);
  expect(html).toContain('data-refresh-tavern');
  expect(html).toContain('50 金');
  expect(html).toContain('再首破 3 城');
  expect(html).toContain('独立有放回');
  expect(html).toContain('招募第 3 格 · 周瑜 · 200 金');
  expect(html).toContain('解锁第 3 格 · 周瑜');
  expect(html).not.toMatch(/神周瑜|周瑜 #|data-grade|求贤/);
  expect(html.match(/data-recruit=/g)).toHaveLength(5);
  const d = s.roster.G08, stats = five(d,1,s.rules);
  for (const word of [d.name,d.skill.name,describeSkill(d,s.rules,1,stats),`统帅 ${stats.leadership}`,
    recommend(d,stats,s.rules).reason, '招募 · 200 金 · 下次 400 金', 'data-recruit="G08"',
    'data-lock="G08" aria-pressed="true"']) expect(html).toContain(word);
  const hired = s.tavern.slots[2].id!;
  recruit(s,hired,2);
  const after = view(s);
  expect(after).not.toContain('招募第 3 格');
  expect(after).not.toContain('解锁第 3 格');
  expect(after).toContain('招募第 1 格 · 周瑜 · 400 金');
  expect(after).toContain('解锁第 1 格 · 周瑜');
  expect(after).toContain('招募 · 400 金 · 下次 400 金');
  expect(after).toContain('第 3 格 · 空位');
  expect(after).toContain('下次刷新补入');
  expect(after).toContain('周瑜 #1 · 查看');
  expect(after).toContain('本局招募');
});

it('黄金不足、全锁、战斗和结局各自明示；所有只读操作在界面禁用', () => {
  const s = startCampaign('m4-tavern-ui');
  s.wallet.gold = 0;
  expect(view(s)).toContain('黄金不足');
  s.tavern.slots.forEach((_,i) => toggleLock(s,i));
  expect(view(s)).toContain('全部锁定');
  s.wallet.gold = 600;
  for (const outcome of [null,'victory'] as const) {
    s.outcome = outcome;
    s.battles = (outcome ? {} : { A:{} }) as Campaign['battles'];
    const html = view(s);
    expect(html).toContain('只读');
    const controls = html.match(/<button [^>]*data-(?:lock|recruit|refresh-tavern)[^>]*>/g)!;
    expect(controls).toHaveLength(11);
    expect(controls.every(tag => tag.includes('disabled'))).toBe(true);
  }
});
