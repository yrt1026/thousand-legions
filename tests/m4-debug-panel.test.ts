import { expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { DebugPanel } from '../src/m1/DebugPanel';
import { ROSTER } from '../src/m1/roster';
import type { Campaign } from '../src/m1/types';
import * as rules from '../src/m1/rules';

const render = (s: Campaign | null) => renderToStaticMarkup(createElement(DebugPanel, { s, close() {}, apply() {} }));

it('10 数值调试仅渲染可见页；旧局按入档名册显示且不可误套新局，入口可见', () => {
  const roster = structuredClone(ROSTER);
  roster.G08.skill.id = 'archived_fire';
  const s = { roster, rules: rules.defaults(roster), battles: {} } as Campaign;
  const old = render(s);
  expect(old).not.toContain('debug-errors');
  expect(old).toContain('本局名册');
  expect(old).toMatch(/debug-apply-next[^>]*disabled/);
  expect(old).toContain('debug-apply-current');
  for (const html of [old, render(null)]) {
    expect(html).toContain('实际条件概率');
    expect(html.match(/data-testid="param-/g)).toHaveLength(50);
  }
});

it('10 地图区间内归一与整表基础概率不同；关掉唯一合格项拒绝整个方案，保留独立错误', () => {
  const v = rules.defaults();
  v['map.cities.min'] = 500; v['map.cities.max'] = 501;
  v['map.cities.weight.500'] = 3;
  expect(rules.validateRules(v)).toEqual([]);
  const pct = rules.weightOdds(rules.PARAMETERS, v).get('map.cities.weight.500')!;
  expect(pct).toBeGreaterThan(0);
  expect(pct).toBeLessThan(1);
  expect(rules.conditionalOdds).toBeTypeOf('function');
  const rows = rules.conditionalOdds(v);
  expect(rows.find(d => d.id === 'world')?.lines.join()).toMatch(/500 75%.*501 25%/);
  expect(rows.find(d => d.id === 'strategy')?.lines.join()).toContain('军略');
  expect(rows.find(d => d.id === 'gear')?.lines.join()).toContain('普通逐条独立，可重复');
  v['map.cities.weight.500'] = v['map.cities.weight.501'] = 0;
  delete v['start.gold'];
  const errors = rules.validateRules(v);
  expect(errors.join()).toContain('start.gold');
  expect(errors.filter(e => e.includes('500～501'))).toHaveLength(1);
});
