import { afterEach, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { defaults, GROUPS, PARAMETERS } from '../src/m1/rules';
import { saveScheme, setNextScheme } from '../src/m1/debugSchemes';
import type { Campaign } from '../src/m1/types';

const panel = import.meta.glob<typeof import('../src/m1/DebugPanel')>('../src/m1/DebugPanel.tsx', { eager: true })['../src/m1/DebugPanel.tsx'];
afterEach(() => vi.unstubAllGlobals());

it('设置页展示真实值、下局方案与仅预存未用的副本；无进度时不能从当前试调', () => {
  const map = new Map();
  vi.stubGlobal('localStorage', { setItem: (k: string, v: string) => map.set(k, v), getItem: (k: string) => map.get(k) });
  const a = { name: '下次启用', values: defaults() };
  setNextScheme(a);
  saveScheme({ ...a, name: '仅存副本' });
  expect(panel?.DebugPanel).toBeTypeOf('function');
  const view = (s: Campaign | null) => renderToStaticMarkup(createElement(panel.DebugPanel, { s, close: vi.fn(), apply: vi.fn() }));
  const menu = view(null);
  for (const label of [...GROUPS, '仅存副本', '下次启用', '只看改动', '分类恢复', '整套恢复', '下局使用', '导入', '导出', '复制', '另存', '预存未用']) expect(menu).toContain(label);
  expect(menu).not.toContain('data-testid="debug-apply-current"');
  const game = view({ trial: '本次实测', rules: defaults(), battles: {} } as Campaign);
  for (const label of ['本次实测', '下次启用', '默认值', '当前值', '拟修改值', '生效时机', '从当前进度试调']) expect(game).toContain(label);
  const first = PARAMETERS[0];
  expect(game).toContain(`data-testid="param-${first.key}"`);
  expect(game).toContain(first.label);
});

it('同名试调、战中旧快照、下局和预存未用值不冒充生效', () => {
  const map = new Map();
  vi.stubGlobal('localStorage', { setItem: (k: string, v: string) => map.set(k, v), getItem: (k: string) => map.get(k) });
  const p = PARAMETERS.slice(0, 50).find(p => p.when === '新战斗')!;
  saveScheme({ name: '调试', values: { ...defaults(), [p.key]: p.min } });
  setNextScheme({ name: '下局', values: { ...defaults(), [p.key]: p.max } });
  const s = { trial: '调试', rules: defaults(), cities: { A: { name: '首城' } },
    battles: { A: { cityId: 'A', m3Rules: { ...defaults(), [p.key]: p.min } } } } as unknown as Campaign;
  const view = renderToStaticMarkup(createElement(panel.DebugPanel, { s, close: vi.fn(), apply: vi.fn() }));
  expect(view).toContain('调试 · 预存未用');
  expect(view).toContain(`首城战中及增援：${p.min}`);
  expect(view).toContain(`下局配置：${p.max}`);
});
