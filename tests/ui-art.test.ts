import { readdirSync, statSync } from 'node:fs';
import { createElement as h } from 'react';
import { renderToStaticMarkup as render } from 'react-dom/server';
import { expect, it } from 'vitest';

it('当前界面装饰目录中的 WebP 资源均存在且非空', () => {
  const names = readdirSync('src/m1/art/ui').filter(name => name.endsWith('.webp'));
  expect(names).toContain('action_settings.webp');
  expect(names.length).toBeGreaterThan(0);
  for (const name of names) expect(statSync(`src/m1/art/ui/${name}`).size, name).toBeGreaterThan(0);
});

it('ArtGlyph 按原名输出装饰图，非方图等比显示，缺图不发出请求', async () => {
  const { ArtGlyph } = await import('../src/m1/ArtGlyph');
  const icon = render(h(ArtGlyph, {name:'action_settings'}));
  expect(icon).toContain('<img');
  expect(icon).toContain('src="/src/m1/art/ui/action_settings.webp');
  expect(icon).toContain('aria-hidden="true"');
  expect(icon).toContain('alt=""');
  expect(icon).toContain('width="20"');
  expect(icon).toContain('height="20"');
  const wide = render(h(ArtGlyph, {name:'action_minus', size:16, className:'map-icon'}));
  expect(wide).toContain('class="map-icon"');
  expect(wide).toContain('width="16"');
  expect(wide).toContain('height="16"');
  expect(wide).toContain('object-fit:contain');
  expect(render(h(ArtGlyph, {name:'not_an_icon'}))).toBe('');
});
