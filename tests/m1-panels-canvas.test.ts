import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { createCityBattleSession } from '../src/engine/combat/battleSession';
import { createNewCampaign } from '../src/engine/gameController';
import { BattleGridCanvas } from '../src/ui/canvas/BattleGridCanvas';

it('M1 仅复用实战棋盘，不带回逐队携粮、旧计时器控件；M0 默认界面不变', () => {
  const city = createNewCampaign({ seed: 'M1-BOARD' }).cities.city_luoyang;
  const battle = createCityBattleSession({ id: 'board', city, neighbors: [], day: 1, rngState: 14 });
  const noop = () => {};
  const props = { battle, onStepUnit: noop, onStepRound: noop, onAutoResolve: noop, onRetreatAll: noop, onRetreatUnit: noop, onCloseWatch: noop };
  expect(renderToStaticMarkup(createElement(BattleGridCanvas, props))).toContain('攻方随军粮条');
  const board = renderToStaticMarkup(createElement(BattleGridCanvas, { ...props, boardOnly: true }));
  expect(board).toContain('<canvas');
  expect(board).not.toMatch(/随军|单步|跳过直出战报|撤退|<button/);
  expect(board).toContain(`${city.name}会战棋盘`);
});
