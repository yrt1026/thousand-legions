import { expect, test } from 'vitest';
import { campaignBoard } from '../src/engine/combat/campaignBoard';
import { findOptimalCombatMove, posKey } from '../src/engine/combat/battleGrid';
import { getUnitEffectiveMove, getUnitEffectiveRange } from '../src/engine/combat/skillResolver';
import type { BattleUnitState as Unit, CityBattleSession as Battle, GridPos } from '../src/types/combat';

const unit = (uid:string, side:Unit['side'], col:number, row:number) => ({
  uid, side, pos:{col,row}, alive:true, count:10, stats:{bravery:10}, targetPreference:'highest_troops',
  gridMove:3, gridRange:1, buffs:[],
} as unknown as Unit);

test('同侧叠位逐格走原最短路；隔墙、重叠堵口、最后一队阵亡、敌将移位均按当前局面',()=>{
  const cols=19, rows=13;
  const wall=Array.from({length:rows},(_,r)=>unit(`w${r}`,'attacker',9,r));
  const extra=unit('extra','attacker',9,2), hero=unit('hero','attacker',17,9);
  hero.count=100;
  const guards=Array.from({length:96},(_,i)=>unit(`d${i}`,'defender',i%6,i%rows));
  let sideReads=0;
  for(const guard of guards) Object.defineProperty(guard,'side',{get(){sideReads++;return 'defender';}});
  const units=[hero,extra,...wall,...guards];
  const board=campaignBoard({units,cols,rows,m1:{}} as Battle);
  function check(u:Unit, t:Unit) {
    const enemyPositions=Array.from(board.enemies(u),e=>e.pos);
    const path:GridPos[]=[];
    findOptimalCombatMove({cols,rows,path,from:u.pos,targetPos:t.pos,enemyPositions,
      blocked:new Set(enemyPositions.map(posKey)),effectiveMove:getUnitEffectiveMove(u),effectiveRange:getUnitEffectiveRange(u)});
    expect(board.move(u,t)).toEqual(path);
  }
  for(const [i,u] of guards.entries()) {
    if(i===24) board.remove(wall[2]);
    if(i===48) board.remove(extra);
    if(i===72) check(hero,guards[0]);
    u.gridRange=i%2+1;
    u.firstMoveBonus=i%3;
    expect(board.target(u)).toBe(hero);
    check(u,hero);
  }
  // 计实读而非墙钟：同阵营通行不应反复检查整批友军。
  expect(sideReads).toBeLessThan(guards.length**2);
});

test('密阵最近索敌查完整同距圈，不遍历远队；同格退出、兵力与增益变化后重新择敌',()=>{
  const actor=unit('guard','defender',1,1);
  const z=unit('z','attacker',0,0), a=unit('a','attacker',2,2), upper=unit('B','attacker',2,2);
  const far=Array.from({length:100},(_,i)=>unit(`x${i}`,'attacker',4+i%10,Math.floor(i/10)));
  let reads=0;
  for(const u of far) {
    const pos=u.pos;
    Object.defineProperty(u,'pos',{get(){ reads++; return pos; }});
  }
  const board=campaignBoard({units:[actor,z,a,upper,...far],cols:14,rows:10,m1:{}} as Battle);
  reads=0;
  actor.targetPreference='nearest';
  expect(board.target(actor)).toBe(upper); // 原索敌按 uid <，与范围选敌 localeCompare 不同
  board.remove(upper);
  expect(board.target(actor)).toBe(a);
  expect(reads).toBe(0);
  actor.targetPreference='highest_troops';
  z.count=20;
  expect(board.target(actor)).toBe(z);
  z.count=1;
  expect(board.target(actor)).toBe(a);
  actor.targetPreference='lowest_troops';
  expect(board.target(actor)).toBe(z);
  actor.targetPreference='highest_attack';
  far[0].buffs.push({id:'buff',name:'增益',kind:'buff',turnsRemaining:1,atkModPct:1});
  expect(board.target(actor)).toBe(far[0]);
  far[0].buffs=[];
  expect(board.target(actor)).toBe(a);
});
