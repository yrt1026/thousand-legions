import type { BattleUnitState as Unit, CityBattleSession as Battle, GridPos } from '../../types/combat';
import { chebyshevDist } from './battleGrid';
import { getUnitEffectiveMove, getUnitEffectiveRange } from './skillResolver';
import { getBuffStatMods } from './damageMath';
import { campaignRoutes } from './campaignRoutes';

export const onField = (u: Unit) => u.alive && !u.retreated && !u.waitingToEnter && u.count > 0;

/** 一轮一份占位、阵营索引和寻路工作区；暂停恢复从实况重建，不入档。 */
export function campaignBoard(b: Battle) {
  const {cols, rows} = b, size = cols * rows;
  const index = (p: GridPos) => p.row * cols + p.col;
  const pos = (i: number) => ({row: Math.floor(i / cols), col: i % cols});
  const allowFriendlyStack=!!b.m1;
  const cells=()=>new Array<Set<Unit>|undefined>(size);
  const occupied={attacker:cells(),defender:cells()};
  const firstUid=new WeakMap<Set<Unit>,Unit>();
  const queue=new Int32Array(size), prefix=new Int32Array(size);
  // 以阻挡方为键。只有该方占格变化才使对方距离场失效；叠位增减不改变通路。
  const routes={attacker:campaignRoutes(cols,rows,occupied.attacker,queue),
    defender:campaignRoutes(cols,rows,occupied.defender,queue)};
  function enter(u:Unit, i:number) {
    const cell=occupied[u.side][i]??=new Set<Unit>();
    if(!cell.size) routes[u.side].clear();
    firstUid.delete(cell);
    cell.add(u);
  }
  function leave(u:Unit, i:number) {
    const cell=occupied[u.side][i];
    if(!cell?.delete(u)) return;
    if(firstUid.get(cell)===u) firstUid.delete(cell);
    if(!cell.size) routes[u.side].clear();
  }
  const sides = {attacker: new Set<Unit>(), defender: new Set<Unit>()};
  const byId = new Map<string,Unit>();
  const order = new Map<Unit,number>();
  let waiting = 0;
  for (const u of b.units) {
    order.set(u, byId.size); byId.set(u.uid,u);
    if (u.side==='attacker' && u.waitingToEnter && !u.retreated && u.alive) waiting++;
    if (!onField(u)) continue;
    enter(u,index(u.pos));
    sides[u.side].add(u);
  }
  const opposing = (u:Unit) => u.side === 'attacker' ? 'defender' : 'attacker';
  const enemies = (u: Unit) => sides[opposing(u)];
  function remove(u: Unit) {
    sides[u.side].delete(u);
    leave(u,index(u.pos));
  }
  // 同距圈必须查完再按 uid 破平。安全度另求全局最小曼哈顿距，可能来自下一圈。
  // 当查格比逐队更贵时回退扫描全部敌军，不截断搜索。
  function near(team:Unit['side'], c:number, r:number, select:boolean) {
    const cells=occupied[team], units=sides[team];
    let best:Unit|undefined, safe=Infinity, sm=Infinity;
    for(let d=0;(2*d+1)**2<=units.size;d++) {
      for(let y=Math.max(0,r-d);y<=Math.min(rows-1,r+d);y++) {
        const dy=Math.abs(y-r), stride=dy===d ? 1 : 2*d;
        for(let x=c-d;x<=c+d;x+=stride) {
          if(x<0 || x>=cols) continue;
          const cell=cells[y*cols+x];
          if(!cell?.size) continue;
          if(select) {
            let first=firstUid.get(cell);
            if(!first) {
              for(const t of cell) if(!first || t.uid<first.uid) first=t;
              firstUid.set(cell,first!);
            }
            if(!best || first!.uid<best.uid) best=first;
          } else {
            safe=Math.min(safe,d); sm=Math.min(sm,dy+Math.abs(x-c));
          }
        }
      }
      if(best || sm<=d+1) return {best,safe,sm};
    }
    // 索敌回退交由 target；安全度未能证明取到最小值时也必须精确算完。
    if(!select) {
      for(const t of units) {
        const x=Math.abs(c-t.pos.col),y=Math.abs(r-t.pos.row);
        safe=Math.min(safe,Math.max(x,y)); sm=Math.min(sm,x+y);
      }
    }
    return {best,safe,sm};
  }
  function target(u: Unit) {
    let best: Unit | undefined, score = Infinity, dist = Infinity;
    if(u.targetPreference==='nearest') {
      best=near(opposing(u),u.pos.col,u.pos.row,true).best;
      if(best) return best;
    }
    for (const t of enemies(u)) {
      let s = 0;
      switch (u.targetPreference) {
        case 'highest_troops': s=-t.count; break;
        case 'lowest_troops': s=t.count; break;
        case 'highest_attack': s=-t.stats.bravery * Math.max(0,1+getBuffStatMods(t).atkModPct); break;
      }
      const d = chebyshevDist(u.pos,t.pos);
      if (!best || s<score || (s===score && (d<dist || (d===dist && t.uid<best.uid)))) {
        best=t; score=s; dist=d;
      }
    }
    return best;
  }
  function area(center: GridPos, side: number, team: Unit['side'], preference?: Unit['targetPreference'], actor?: Unit) {
    const lo=Math.floor((side-1)/2), hi=Math.floor(side/2), out: Unit[]=[];
    for(let r=Math.max(0,center.row-lo);r<=Math.min(rows-1,center.row+hi);r++) {
      for(let c=Math.max(0,center.col-lo);c<=Math.min(cols-1,center.col+hi);c++) {
        const cell=occupied[team][r*cols+c];
        if(!cell?.size) continue;
        if(!preference) { for(const u of cell) out.push(u); }
        else out.push([...cell].sort((a,b)=>{
          const score=(u:Unit)=>preference==='highest_troops'?-u.count:preference==='lowest_troops'?u.count:
            preference==='highest_attack'?-u.stats.bravery*Math.max(0,1+getBuffStatMods(u).atkModPct):0;
          return score(a)-score(b) || chebyshevDist(actor?.pos ?? center,a.pos)-chebyshevDist(actor?.pos ?? center,b.pos) || a.uid.localeCompare(b.uid);
        })[0]);
      }
    }
    return out.sort((a,c)=>order.get(a)!-order.get(c)!);
  }

  const seen=new Float64Array(size), distance=new Int32Array(size), previous=new Int32Array(size);
  let run=0;
  // 初次搜索沿最短路 DAG 传递最优落点。已有反向距离时，只需在移动范围内
  // 正向搜索，保留原先的右、左、下、上首次访问顺序和完整回放轨迹。
  function move(u: Unit, t: Unit): GridPos[] {
    const limit=getUnitEffectiveMove(u), range=getUnitEffectiveRange(u);
    if(!limit || u.starved) return [];
    const start=index(u.pos), tx=t.pos.col, ty=t.pos.row;
    const enemy=opposing(u), blocked=occupied[enemy], allies=occupied[u.side];
    // 不可叠位或敌我同格起步时，起点通行是个例，不能共享距离场。
    const route=allowFriendlyStack && !blocked[start]?.size ? routes[enemy].lookup(start,t.pos,range) : undefined;
    const remaining=route?.remaining, step=remaining ? Math.min(limit,remaining[start]) : limit;
    run++; seen[start]=run; distance[start]=0; queue[0]=start; prefix[start]=start;
    let head=0,tail=1, best=-1, bestRange=-1, safety=-1, steps=Infinity, safeMan=-1, bestMan=Infinity;
    let goal=remaining ? limit : Infinity, closest=Infinity, nearest=Infinity, approach=start;
    let bestPrefix=Infinity;
    const metric=(i:number)=>{
      const x=Math.abs(i%cols-tx), y=Math.abs(Math.floor(i/cols)-ty);
      return (Math.max(x,y)*(cols+rows)+x+y)*size+i;
    };
    while(head<tail) {
      const i=queue[head++], d=distance[i];
      if (d>goal) break;
      const c=i%cols,r=Math.floor(i/cols),dx=Math.abs(c-tx),dy=Math.abs(r-ty),ch=Math.max(dx,dy),man=dx+dy;
      if(ch<=range) {
        if(d<=limit) {
          goal=limit;
          const {safe,sm}=near(enemy,c,r,false);
          const better=ch-bestRange || safe-safety || steps-d || sm-safeMan || bestMan-man || best-i;
          if(better>0) { best=i; bestRange=ch; safety=safe; steps=d; safeMan=sm; bestMan=man; }
        } else {
          if(goal===Infinity || metric(prefix[i])<metric(approach)) approach=prefix[i];
          goal=d;
        }
      } else if(remaining) {
        // 恰处于一条最短路上的本轮落点；若已进射程，下面的 best 优先。
        if(d===step && d+remaining[i]===remaining[start] && metric(i)<bestPrefix) {
          bestPrefix=metric(i); approach=i;
        }
      } else if(goal===Infinity) {
        const score=closest-ch || nearest-man || steps-d;
        if(score>0 || (!score && metric(prefix[i])<metric(approach))) {
          closest=ch; nearest=man; steps=d; approach=prefix[i];
        }
      }
      if(d>=goal) continue;
      for(let k=0;k<4;k++) {
        const j=k===0 ? (c+1<cols?i+1:-1) : k===1 ? (c?i-1:-1) : k===2?i+cols:i-cols;
        if(j<0 || j>=size || blocked[j]?.size || (!allowFriendlyStack && allies[j]?.size)) continue;
        if(seen[j]===run) {
          if(d>=limit && distance[j]===d+1 && metric(prefix[i])<metric(prefix[j])) prefix[j]=prefix[i];
          continue;
        }
        seen[j]=run; previous[j]=i; distance[j]=d+1;
        prefix[j]=d>=limit?prefix[i]:j; queue[tail++]=j;
      }
    }
    if(route && !remaining && best<0) route.work+=tail;
    const end=best<0?approach:best;
    if(end===start) return [];
    const path: GridPos[]=[];
    for(let i=end;i!==start;i=previous[i]) path.push(pos(i));
    path.push(u.pos);
    leave(u,start); enter(u,end); u.pos=path[0];
    return path.reverse();
  }
  // 突进不能叠友军，也不能复用普通寻路：只换占位，不虚构中间步。
  function empty(p:GridPos) {
    return p.row>=0 && p.row<rows && p.col>=0 && p.col<cols &&
      !occupied.attacker[index(p)]?.size && !occupied.defender[index(p)]?.size;
  }
  function jump(u:Unit,to:GridPos) {
    if(!empty(to)) throw Error('突进落点不可用');
    leave(u,index(u.pos)); enter(u,index(to)); u.pos=to;
  }
  return {target, move, remove, area, byId, order, sides, enemies, waiting, empty, jump};
}
export type CampaignBoard = ReturnType<typeof campaignBoard>;
