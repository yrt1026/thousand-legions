import { describe, expect, it, vi } from 'vitest';
import { campaignBoard } from '../src/engine/combat/campaignBoard';
import { afterBasic } from '../src/m1/combatEffects';
import { defaults, validateRules } from '../src/m1/rules';
import type { Combat } from '../src/m1/combatDamage';
import type { BattleUnitState as Unit, CityBattleSession as Battle } from '../src/types/combat';

const unit = (uid:string, side:Unit['side'], pos={row:2,col:2}, count=10) => ({
  uid, side, pos:{...pos}, alive:true, retreated:false, waitingToEnter:false, count, initialCount:10,
  targetPreference:'nearest', stats:{bravery:10,toughness:10}, buffs:[], gridMove:1, gridRange:1,
} as unknown as Unit);

it('M7.3 damage target selection chooses at most one stacked enemy per covered cell by current preference', () => {
  const actor=unit('a','attacker',{row:2,col:0});
  const nearSmall=unit('x-small','defender',{row:2,col:2},5);
  const nearLarge=unit('x-large','defender',{row:2,col:2},9);
  const far=unit('y','defender',{row:2,col:3},7);
  const board=campaignBoard({units:[actor,nearLarge,nearSmall,far],cols:7,rows:7,m1:{units:{}}} as unknown as Battle);
  expect(board.area({row:2,col:2},3,'defender','nearest',actor)).toEqual([nearLarge,far]);
  expect(board.area({row:2,col:2},3,'defender','highest_troops',actor)).toEqual([nearLarge,far]);
});

it('天雷和业炎的方形边长突破拒绝奇数步进，接受偶数步进', () => {
  const values=defaults();
  for (const [key,odd] of [['skill.G01.side.step',1],['skill.inferno.side.step',3]] as const) {
    expect(validateRules({...values,[key]:odd}).join()).toContain(`（${key}）方形边长突破须按偶数增量`);
    expect(validateRules({...values,[key]:odd+1})).toEqual([]);
  }
});

it('M7.3 连射独立攻击重新按当前索敌结果选目标', () => {
  const actor=unit('a','attacker',{row:2,col:0});
  actor.gridRange=2;
  const first=unit('first','defender',{row:2,col:1});
  const selected=unit('selected','defender',{row:2,col:2});
  const direct=vi.fn(()=>({message:'shot'}));
  const c={
    mods:()=>undefined,
    value:(key:string)=>key==='连射'?100:0,
    rng:{chance:()=>true},
    board:{target:()=>selected},
    direct,
    note:vi.fn(),
  } as unknown as Combat;
  afterBasic(c,actor,first,10,false);
  expect(direct).toHaveBeenCalledWith(actor,[selected],'shot',{skillName:'连射',derived:true});
  expect(actor.lockedTargetUid).toBe(selected.uid);
});
