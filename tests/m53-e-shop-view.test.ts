import { expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createNewCampaign } from '../src/engine/gameController';
import { useGameStore } from '../src/store/useGameStore';
import { NavContext } from '../src/ui/navigation';
import { ShopPanel } from '../src/ui/panels/ShopPanel';

it('缺道具直达常备目标，神秘页只说明当前售罄或缺货；渲染不触发交易', ({ onTestFinished }) => {
  const game = createNewCampaign({ seed: 'E-SHOP' });
  game.mysteryShop.offers = ['protectionTickets', 'socketHigh', 'emery', 'classBook2'].map((item, i) => ({
    item: item as typeof game.mysteryShop.offers[number]['item'], sold: !i,
  }));
  const initial = useGameStore.getInitialState(), previous = initial.game;
  onTestFinished(() => { initial.game = previous; });
  initial.game = game;
  const before = structuredClone(game);
  const render = (tab: string, item: string) => renderToStaticMarkup(createElement(NavContext.Provider, { value: {
    route: { panel: 'shop', tab, item }, active: true, label() {}, dirty() {}, backLabel: '武将', go() {}, back() {},
  } }, createElement(ShopPanel)));
  const regular = render('regular', 'awakenScroll');
  expect(regular).toContain('名将觉醒帖');
  expect(regular).toContain('40 金');
  expect(regular).toContain('aria-current="true"');
  expect(regular).not.toContain('强化保护券');
  expect(render('mystery','awakenScroll')).toContain('名将觉醒帖 · 本批无货');
  expect(render('mystery','protectionTickets')).toContain('强化保护券 · 已售罄');
  expect(game).toEqual(before);
});
