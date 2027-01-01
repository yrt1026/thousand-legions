import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { DebugPanel } from '../src/m1/DebugPanel';
import { startCampaign } from '../src/m1/world';

it('试调分类标出改动；跨字段校验失败时保留分类恢复但禁止保存和应用', () => {
  const s = startCampaign('调整军略候选');
  const render = () => renderToStaticMarkup(createElement(DebugPanel, { s, close() {}, apply() {} }));
  expect(render()).toContain('校验通过');
  s.trialPlan = { name: '候选不足', values: { ...s.rules, 'strategy.guaranteed': s.rules['strategy.slots'] + 1 } };
  const html = render();
  expect(html).toContain('军略 · 1 项改动');
  expect(html).toContain('军略开轮保底格数不能超过候选格数');
  expect(html).not.toContain('校验通过');
  expect(html).toContain('data-testid="debug-reset-group"');
  for (const action of ['save', 'apply-current', 'apply-next', 'export', 'odds']) {
    expect(html.match(new RegExp(`data-testid="debug-${action}"[^>]*`))?.[0], action).toContain('disabled');
  }
});
