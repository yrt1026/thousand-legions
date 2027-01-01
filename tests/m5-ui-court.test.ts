import { createElement as h } from 'react';
import { renderToStaticMarkup as render } from 'react-dom/server';
import { expect, it } from 'vitest';
import { App, Saves } from '../src/m1/App';
import { Selection } from '../src/m1/Court';
import { startCampaign } from '../src/m1/world';

it('实际标题菜单只给正式或试调新局入口，均直达空将酒馆开局', () => {
  const menu = render(h(App));
  for (const label of ['V2-M7.10','正式档','试调档','继续征战','开始新局 · 前往酒馆','设置']) expect(menu).toContain(label);
  expect(menu).toContain('data-testid="title-trial"');
  expect(render(h(Selection,{trial:true,start(){}}))).toContain('试调新局 · 前往酒馆');
  expect(menu).not.toMatch(/筹备|霸业点|霸业成长|新手目标|里程碑|data-grade=/);
  const blank = startCampaign('ui-empty');
  expect(blank.hired).toEqual([]);
  expect(blank.heroes).toEqual({});
  expect(blank.gear).toEqual([]);
  expect(render(h(Saves,{s:null}))).toContain('V2-M7.10');
});
