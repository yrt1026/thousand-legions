import { expect, test } from 'vitest';
import * as ai from '../src/engine/combat/tacticalAI';
import { campaignBoard } from '../src/engine/combat/campaignBoard';
import type { BattleUnitState as Unit, CityBattleSession } from '../src/types/combat';

test('M7.3 同格友军叠位可通过，敌军占格仍阻挡移动', () => {
  const ally = { uid:'ally', side:'attacker', count:10, alive:true, retreated:false, waitingToEnter:false,
    pos:{col:1,row:1}, targetPreference:'nearest', stats:{bravery:10}, gridMove:3, gridRange:1, buffs:[] } as unknown as Unit;
  const mover = { ...ally, uid:'mover', pos:{col:0,row:1} } as Unit;
  const enemy = { ...ally, uid:'enemy', side:'defender', pos:{col:3,row:1} } as Unit;
  const b={units:[ally,mover,enemy],cols:5,rows:3,m1:{units:{}}} as unknown as CityBattleSession;
  const board=campaignBoard(b);
  expect(ai).toHaveProperty('campaignBoard');
  const path=board.move(mover,enemy);
  expect(path.length).toBeGreaterThan(0);
  expect(mover.pos).not.toEqual(enemy.pos);
  expect(board.area({row:1,col:1},1,'attacker')).toContain(ally);
});
