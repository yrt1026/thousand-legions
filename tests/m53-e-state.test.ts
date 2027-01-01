import { expect, it } from 'vitest';
import { createNewCampaign } from '../src/engine/gameController';
import { deserializeGameState, serializeGameState } from '../src/storage/serializer';

it('休整区独立于暂存：新局与 M5.0 旧档默认空，按实例 id 保留', () => {
  const game = createNewCampaign({ seed: 'E-SAVE' });
  expect(game.resting).toEqual({});
  const legacy = JSON.parse(serializeGameState(game));
  delete legacy.payload.resting;
  const loaded = deserializeGameState(JSON.stringify(legacy));
  expect(loaded.resting).toEqual({});
  const g = Object.values(loaded.generals).find(g => g.quality === 'blue')!;
  delete loaded.generals[g.id];
  loaded.resting[g.id] = { ...g, troopCount: 0, troopTypeId: null };
  expect(deserializeGameState(serializeGameState(loaded)).resting).toEqual(loaded.resting);
  loaded.generals[g.id] = g;
  expect(() => deserializeGameState(serializeGameState(loaded))).toThrow(/重复/);
});
