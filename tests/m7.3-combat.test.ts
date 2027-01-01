import { describe, expect, it } from 'vitest';
import { campaignBoard } from '../src/engine/combat/campaignBoard';
import { ROSTER, skillAt } from '../src/m1/roster';
import { defaults, validateRules } from '../src/m1/rules';
import type { BattleUnitState as Unit, CityBattleSession as Battle } from '../src/types/combat';

const unit = (uid:string, side:Unit['side'], pos={row:2,col:2}, preference:Unit['targetPreference']='nearest') => ({
  uid, side, pos:{...pos}, alive:true, retreated:false, waitingToEnter:false, count:10, initialCount:10,
  targetPreference:preference, stats:{bravery:10,toughness:10}, buffs:[], gridMove:1, gridRange:1,
} as unknown as Unit);
const boardFor = (...units:Unit[]) => campaignBoard({units, cols:7, rows:7, m1:{units:{}}} as unknown as Battle);

describe('M7.3 stacked battle cells', () => {
  it('keeps multiple allied units in one cell and still resolves one enemy target per cell', () => {
    const a=unit('a','attacker'), b=unit('b','attacker'), x=unit('x','defender'), y=unit('y','defender');
    const board=boardFor(a,b,x,y);
    expect(board.area({row:2,col:2},1,'attacker')).toHaveLength(2);
    expect(board.area({row:2,col:2},1,'defender','nearest')).toHaveLength(1);
    expect(board.target(a)).toBe(x);
  });
  it('does not move through an enemy-occupied cell', () => {
    const a=unit('a','attacker',{row:2,col:0}), ally=unit('ally','attacker',{row:2,col:1}), enemy=unit('enemy','defender',{row:2,col:3});
    const board=boardFor(a,ally,enemy);
    board.move(a,enemy);
    expect(a.pos).not.toEqual(enemy.pos);
    expect(board.area({row:2,col:1},1,'attacker')).toContain(ally);
  });
});

describe('M7.3 odd skill shapes', () => {
  it('§33 keeps 1x1 arrow pull and 3x3 inferno, with intellect expanding inferno by two', () => {
    const v:Record<string,number>={};
    const pull=ROSTER.G24, inferno=ROSTER.G08;
    expect(ROSTER.G18).toBeUndefined();
    expect(skillAt(pull,1,v,{bravery:1,intellect:1,toughness:1,agility:1,leadership:1}).values.side).toBe(1);
    expect(skillAt(inferno,1,v,{bravery:1,intellect:1,toughness:1,agility:1,leadership:1}).values.side).toBe(3);
    expect(skillAt(inferno,600,v,{bravery:1,intellect:600,toughness:1,agility:1,leadership:1}).values.side).toBe(5);
  });
  it('rejects even imported shape modifiers instead of rounding them', () => {
    const values=defaults();
    values['skill.inferno.side']=2;
    expect(validateRules(values).some(e=>e.includes('方形边长须为正奇数'))).toBe(true);
  });
});
