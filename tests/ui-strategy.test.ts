import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { Tech } from '../src/m1/StrategyPanel';
import type { PanelProps } from '../src/m1/panelsShared';
import { startCampaign } from '../src/m1/world';

it('选策先展示实际入账差额，已选按项展开；五维使用对应属性徽记', () => {
  const s = startCampaign('选策预览');
  Object.assign(s.strategy, {
    chosen: ['取资', '取资'], pending: 1, options: ['取资', '运筹帷幄'], refreshed: [false, false],
  });
  const html = renderToStaticMarkup(createElement(Tech, { s } as PanelProps));
  const offers = html.split('data-strategy="取资"')[1].split('</article>')[0];
  expect(offers).toContain('aria-label="取资：当前 +141金，下级 +173金，本次增量 +32金"');
  expect(offers).toContain('data-pick="取资"');
  expect(html).toMatch(/<summary[^>]*>[^<]*选策规则/);
  expect(html).toMatch(/<summary[^>]*>(?:(?!<\/summary>).)*取资.*<\/summary>/);
  expect(html).toContain('stat_intellect.webp');
  expect(html).toContain('五维');
});
