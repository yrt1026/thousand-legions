import { createElement as h } from 'react';
import { renderToStaticMarkup as render } from 'react-dom/server';
import { expect, it } from 'vitest';
import { App, Dispatch, Summary, World, initialDraft, toggleDraft, editDraft } from '../src/m1/App';

it('标题页使用完整独立骑兵主画，保留题名与标题操作', () => {
  const html = render(h(App));
  const title = html.split('class="sh-title"')[1]?.split('</main>')[0] ?? '';
  expect(title).toContain('千军百炼');
  expect(title).toContain('逐鹿洛阳');
  expect(title).toContain('title_foreground.webp');
  expect(title).not.toContain('gen_g02_lvbu.webp');
  expect(title).toContain('title-official');
  expect(title).toContain('title-trial');
  expect(title).toContain('data-testid="settings"');
});
import { startCampaign } from '../src/m1/world';
import { hire } from './m79-fixture';

it('指挥栏从招募切换为待命头像，前沿可选，已选军略默认收起', () => {
  const s = startCampaign('指挥栏');
  const side = () => render(h(World,{s})).split('data-testid="inspector"')[1].split('</aside>')[0];
  expect(side()).toContain('前往酒馆招募');
  hire(s,'G04');
  s.strategy.chosen.push('整军');
  const ready = side();
  expect(ready).not.toContain('前往酒馆招募');
  expect(ready).toMatch(/general-G04[^>]*>.*?\/faces\//);
  expect(ready).toContain('neighbor-A');
  expect(ready).toMatch(/<details[^>]*><summary>[^<]*军略.*?整军 · 1 级/);
  expect(ready).toContain('role="progressbar"');
});

it('军略导航仅在有待选次数时亮起红印，清空后仍显示次数', () => {
  const s = startCampaign('军略提示');
  const tech = () => render(h(World,{s})).split('data-testid="nav-tech"')[1].split('</button>')[0];
  s.strategy.pending = 2;
  const pending = tech();
  expect(pending).toContain('待选 2');
  expect(pending).toContain('notice_dot.webp');
  s.strategy.pending = 0;
  const cleared = tech();
  expect(cleared).toContain('待选 0');
  expect(cleared).not.toContain('notice_dot.webp');
});

it('恢复手配时，勾选与总消耗在折叠详情之外，错配风险不折叠', () => {
  const s = startCampaign('手配');
  hire(s,'G04');
  const target='A';
  const draft=editDraft(toggleDraft(initialDraft(s,target),'G04'),'G04',{count:17,troop:'archer_1'});
  const html=render(h(Dispatch,{s,target,book:{last:{target,draft},troops:new Map()}}));
  const overview=html.replace(/<details\b[^>]*>[\s\S]*?<\/details>/g,'');
  expect(overview).toMatch(/dispatch-G04[^>]*checked/);
  expect(overview).toContain('兵种不符');
  expect(overview).not.toContain('武将技 ·');
  expect(overview).toContain('投入 <b>17</b> 兵');
  expect(overview).toContain('confirm-dispatch');
  expect(html).toContain('武将技 ·');
});

it('胜败分用结算徽记，主动结束不冒充战败', () => {
  const s = startCampaign('结算');
  for (const outcome of ['victory','defeat','abandon'] as const) {
    const html = render(h(Summary,{s:{...s,outcome}}));
    if (outcome === 'abandon') expect(html).not.toMatch(/outcome_(victory|defeat)/);
    else expect(html).toContain(`outcome_${outcome}.webp`);
  }
});
