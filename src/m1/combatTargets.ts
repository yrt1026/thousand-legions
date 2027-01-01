import type { BattleUnitState as Unit, GridPos } from '../types/combat';
import { chebyshevDist, manhattanDist } from '../engine/combat/battleGrid';
import type { Combat } from './combatDamage';

export const areaInfo=(areaCenter:GridPos,areaSide:number)=>({areaCenter,areaSide,areaRadius:Math.floor(areaSide/2)});
export const enemiesAt=(c:Combat,u:Unit,p:GridPos,side:number)=>
  c.board.area(p,side,u.side==='attacker'?'defender':'attacker',u.targetPreference,u);

function preference(c:Combat,u:Unit,t:Unit) {
  switch(u.targetPreference) {
    case 'highest_troops': return -t.count;
    case 'lowest_troops': return t.count;
    case 'highest_attack': return -c.attack(t);
    default: return 0;
  }
}

/** 先按敌队优先级；只有同一敌队的四邻才比较覆盖数，再按行列。 */
export function landing(c:Combat,u:Unit,side:number,normalOnly=false) {
  const pool=normalOnly?[c.board.target(u)!]:Array.from(c.board.enemies(u)).sort((a,b)=>
    manhattanDist(u.pos,a.pos)-manhattanDist(u.pos,b.pos) || preference(c,u,a)-preference(c,u,b) ||
    chebyshevDist(u.pos,a.pos)-chebyshevDist(u.pos,b.pos) || c.board.order.get(a)!-c.board.order.get(b)!);
  for(const target of pool) {
    const {row,col}=target.pos;
    let best:GridPos|undefined, count=-1;
    for(const p of [{row:row-1,col},{row,col:col-1},{row,col:col+1},{row:row+1,col}]) {
      if(!c.board.empty(p)) continue;
      const coverage=enemiesAt(c,u,p,side).length;
      if(coverage>count) { best=p; count=coverage; }
    }
    if(best) return {target,to:best};
  }
}
