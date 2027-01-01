import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { DebugPanel } from '../src/m1/DebugPanel';
import { projectTrial, trialFrom } from '../src/m1/debugSchemes';
import { defaults } from '../src/m1/rules';
import { startCampaign } from '../src/m1/world';

it('§33.1 局中载入完整试调方案，显示下局差异，不再提供六轨编辑入口', () => {
  const s = trialFrom(startCampaign('panel-lock'), { name: '试调甲', values: { ...defaults(), 'start.gold': 900 } });
  const html = renderToStaticMarkup(createElement(DebugPanel, { s, close() {}, apply() {} }));
  expect(html.includes('debug-errors')).toBe(false);
  expect(html).not.toMatch(/debug-(add|remove)-|霸业成长与筹备|求贤|霸业点/);
  expect(html).toContain('本局完整试调方案');
  expect(html).toContain('同档续调');
  expect(html.includes('试调甲')).toBe(true);
  expect(html.includes('试调下局配置 · <b>试调甲</b>')).toBe(true);
  expect(html).toContain('军需与招募');
  expect(html.includes('只看改动 · 1')).toBe(true);
});

it('§33.2 预览区分下局初始金与本局首购保护，不改动当前余额或方案', () => {
  const s = startCampaign('panel-preview', { name: '低金', values: { ...defaults(), 'start.gold': 200 } });
  const before = structuredClone(s);
  const proposed = defaults();
  proposed['tavern.price.1'] = 350;
  const preview = projectTrial(s, proposed);
  expect(preview.values['start.gold']).toBe(200);
  expect(preview.values['tavern.price.1']).toBe(350);
  expect(preview.errors).toContainEqual(expect.stringMatching(/首购前须保留 350 金/));
  expect(proposed['start.gold']).toBe(600);
  expect(s).toEqual(before);
});
