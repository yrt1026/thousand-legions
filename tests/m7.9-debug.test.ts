import { expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { DebugPanel } from '../src/m1/DebugPanel';
import { parseScheme, exportScheme, projectTrial, restoreGroup, trialFrom } from '../src/m1/debugSchemes';
import { defaults, PARAMETERS, validateRules } from '../src/m1/rules';
import { initMarket } from '../src/m1/market';
import { quoteRanges } from '../src/m1/market.params';
import { startCampaign } from '../src/m1/world';

it('M7.9 parameter catalog excludes retired meta and preparation paths', () => {
  expect(PARAMETERS.some(p => p.key.startsWith('meta.') || p.key.startsWith('prep.'))).toBe(false);
  expect(validateRules({ ...defaults(), 'prep.budget': 2 })).toContain('未知参数：prep.budget');
});

it('M7.10 rejects older scheme releases without upgrading their keys', () => {
  const file = JSON.parse(exportScheme({ name: 'baseline', values: defaults() }));
  expect(file.release).toBe('7.10');
  for (const release of ['7.8','7.9']) {
    expect(() => parseScheme(JSON.stringify({...file,release}))).toThrow(/版本不支持/);
  }
});

it('M7.9 trial edits preserve opening reserves, isolate the campaign, and reset one group', () => {
  const s = startCampaign('debug-zero-hero');
  const proposed = { ...s.rules, 'market.refresh': 111 };
  const trial = trialFrom(s, { name: 'fee probe', values: proposed });
  expect(trial.rules['market.refresh']).toBe(111);
  expect(s.rules['market.refresh']).not.toBe(111);
  expect(trial.rules).not.toBe(s.rules);
  expect(projectTrial(s, {
    ...s.rules,
    ...Object.fromEntries(Array.from({ length: 8 }, (_, i) => [`tavern.price.${i + 1}`, 601])),
  }).errors.join('\n')).toContain('首购前须保留 601 金');
  expect(restoreGroup(s.roster, proposed, '军需与招募')['market.refresh']).toBe(defaults()['market.refresh']);
});

it('M7.9 asymmetric quote trial selects the next tier for each gear quality', () => {
  const s = startCampaign('quote-trial');
  const values: typeof s.rules = { ...s.rules, 'market.goods.gem': 0, 'market.goods.ticket': 0 };
  for (let q = 1; q <= 5; q++) for (let tier = 1; tier <= 5; tier++) {
    values[`market.quote.${q}.${tier}`] = tier === q % 5 + 1 ? 1 : 0;
  }
  const trial = trialFrom(s, { name: 'quote cycle', values });
  expect(initMarket('quote-trial', trial.rules).slots.every(offer => {
    if (offer?.kind !== 'gear') return false;
    const [lo, hi] = quoteRanges[offer.item.quality % 5];
    return offer.price >= lo && offer.price <= hi;
  })).toBe(true);
});

it('M7.9 debug panel keeps probability inspection and trial transfer controls only', () => {
  const html = renderToStaticMarkup(createElement(DebugPanel, { s: null, close: () => {}, apply: () => {} }));
  expect(html).toContain('实际条件概率');
  expect(html).toContain('试调下局使用');
  expect(html).not.toMatch(/霸业成长|筹备预算|求贤|成长上限|奖点/);
});