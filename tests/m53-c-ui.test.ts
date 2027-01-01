import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { createNewCampaign } from '../src/engine/gameController';
import { useGameStore } from '../src/store/useGameStore';
import { NavContext, type NavRoute } from '../src/ui/navigation';
import { GeneralsPanel } from '../src/ui/panels/GeneralsPanel';

const game = createNewCampaign({ seed: 'M53-C', destinyId: 'ning' });
const [hero, second] = Object.values(game.generals);
function render(route: NavRoute) {
  // Zustand SSR 使用 getInitialState 快照而非客户端最新值，仅在本次同步渲染中提供战役。
  const snapshot = useGameStore.getInitialState();
  const previous = snapshot.game;
  const noop = () => {};
  const value = { route, active: true, label: noop, go: noop, back: noop, backLabel: '', dirty: noop };
  try {
    snapshot.game = game;
    return renderToStaticMarkup(createElement(NavContext.Provider, { value }, createElement(GeneralsPanel)));
  } finally {
    snapshot.game = previous;
  }
}

it('07 酒馆独立页有候选与将魂招募，不消耗或刷新；名将收藏支持三种归属筛选、查看试炼', () => {
  const before = structuredClone(game);
  const tavern = render({ panel: 'tavern' });
  for (const item of ['将魂招募', '普通刷新', '高级刷新', '招贤令', game.tavern[0].name, '预览']) expect(tavern.includes(item), item).toBe(true);
  const collection = render({ panel: 'generals', tab: 'collection', templateId: 'G28' });
  for (const item of ['已启用', '已收藏未启用', '未拥有', '巨鹿', '查看试炼', '本局未出现', '酒馆']) expect(collection.includes(item), item).toBe(true);
  expect(collection.indexOf('张角')).toBeLessThan(collection.indexOf('诸葛亮'));
  expect(game).toEqual(before);
});

it('07 直达指定将战备、培养和缺货路径，始终显示装备四槽，失效目标不偷换', () => {
  const combat = render({ panel: 'generals', tab: 'combat', generalId: second.id });
  for (const item of ['武器', '铠甲', '战靴', '坐骑', '兵营', '军粮仓', '索敌', '丹药', `出征准备`, second.name]) expect(combat.includes(item), item).toBe(true);
  const growth = render({ panel: 'generals', tab: 'cultivation', generalId: hero.id, item: 'awakenScroll' });
  for (const item of ['休整', '升星', '名将觉醒帖', '常备', '转职', '洗髓', '自由经验', '经验书']) expect(growth.includes(item), item).toBe(true);
  const exp = render({ panel: 'generals', tab: 'cultivation', generalId: second.id, item: 'freeExp' });
  expect(exp).toContain('value="amount" selected');
  const pills = render({ panel: 'generals', tab: 'combat', generalId: second.id, item: 'battlePills' });
  expect(pills.includes('ga-priority ga-target')).toBe(true);
  const invalid = render({ panel: 'generals', tab: 'combat', generalId: 'unavailable' });
  expect(invalid).toContain('武将已失效');
  expect(invalid).not.toContain('出征准备');
});
