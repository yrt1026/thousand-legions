import { createElement as h } from 'react';
import { renderToStaticMarkup as render } from 'react-dom/server';
import { expect, it } from 'vitest';
import { Heroes } from '../src/m1/panelsHeroes';
import { Exchange, Tavern } from '../src/m1/panelsSupply';
import { startCampaign } from '../src/m1/world';
import { recruit } from '../src/m1/economy';
import { describeSkill } from '../src/m1/roster';
import type { Campaign } from '../src/m1/types';

const unexpected = () => { throw Error('预览不能下达指令'); };
const props = (s: Campaign, target = '') => ({ s, panel: 'tavern', target, rate: 0 as const,
  open: unexpected, close: unexpected, run: unexpected, speed: unexpected });

it('酒馆跳过空位，重名按格选择，原画并列且只详述当前候选', () => {
  const s = startCampaign('画廊');
  s.tavern.slots.forEach(slot => { slot.id = 'G08'; });
  recruit(s, 'G08', 0);
  const html = render(h(Tavern, props(s)));
  expect(html.match(/<button[^>]*aria-pressed="true"[^>]*>/g)).toEqual([
    expect.stringContaining('查看第 2 格 · 周瑜'),
  ]);
  expect(html.match(/<img[^>]*src="[^"?]*generals\/gen_g08_zhouyu.webp/g)).toHaveLength(4);
  expect(html.split(describeSkill(s.roster.G08, s.rules))).toHaveLength(2);
  expect(html.match(/<img[^>]*stat_(bravery|intellect|toughness|agility|leadership)\.webp/g)).toHaveLength(5);
});

it('调配把首购预留纳入预览和最大批数，增补黄金后给出真实换入量', () => {
  const s = startCampaign('预留');
  s.wallet.gold = 200;
  const view = () => render(h(Exchange, props(s)));
  const exact = view();
  expect(exact).toContain('首购前须保留 200 金');
  expect(exact).toMatch(/<button[^>]*disabled[^>]*>确认兑换<\/button>/);
  s.wallet.gold += 12;
  s.rules['supply.troopsPerGold'] = 7;
  const funded = view();
  expect(funded).toContain('max="12"');
  expect(funded).toContain('+7');
  expect(funded).toContain('2007');
});

it('武将按个体显示大图、五维和经验进度，周目待选不可分配', () => {
  const s = startCampaign('成长');
  s.tavern.slots[0].id = 'G08';
  recruit(s, 'G08', 0);
  s.heroes.G08.exp = 37;
  const view = () => render(h(Heroes, props(s, 'G08')));
  const html = view();
  expect(html).toMatch(/role="progressbar"[^>]*aria-valuenow="37"[^>]*aria-valuemax="100"/);
  expect(html).toContain('generals/gen_g08_zhouyu.webp');
  expect(html).toContain('stat_intellect.webp');
  expect(html).toContain('resource_xp.webp');
  expect(html).toContain('resource_shared_xp.webp');
  expect(html).toContain('使用全部');
  s.cyclePending = true;
  expect(view()).not.toContain('使用全部');
});
