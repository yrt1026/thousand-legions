import type { BattleUnitState as Unit, GridPos } from '../../types/combat';

interface Route {
  work: number;
  remaining?: Int32Array;
}

/** 同一敌方占格下，按目标格、实际射程复用距离。只在本轮存活，不记单位或路径。 */
export function campaignRoutes(cols:number, rows:number, blocked:(Set<Unit>|undefined)[], queue:Int32Array) {
  const size=cols*rows, routes=new Map<string,Route>();

  // 只处理本次起点的连通分量。可进射程时全部可攻击格都是源；否则只用
  // (切比雪夫距, 曼哈顿距) 最小的格。由反向 BFS 再按各自起点选最短步数。
  function fillComponent(start:number, target:GridPos, range:number, dist:Int32Array) {
    function flood(tail:number) {
      for(let head=0;head<tail;head++) {
        const i=queue[head], c=i%cols;
        for(let k=0;k<4;k++) {
          const j=k===0 ? (c+1<cols?i+1:-1) : k===1 ? (c?i-1:-1) : k===2?i+cols:i-cols;
          if(j<0 || j>=size || dist[j]!==-1 || blocked[j]?.size) continue;
          dist[j]=dist[i]+1;
          queue[tail++]=j;
        }
      }
      return tail;
    }
    dist[start]=0; queue[0]=start;
    const count=flood(1);
    let best=Infinity, seeds=0;
    for(let n=0;n<count;n++) {
      const i=queue[n], x=Math.abs(i%cols-target.col), y=Math.abs(Math.floor(i/cols)-target.row);
      const ch=Math.max(x,y), score=ch<=range ? 0 : ch*(rows+cols)+x+y;
      dist[i]=-1;
      if(score<best) {best=score; seeds=0;}
      if(score===best) queue[seeds++]=i;
    }
    for(let n=0;n<seeds;n++) dist[queue[n]]=0;
    flood(seeds);
  }

  function lookup(start:number, target:GridPos, range:number) {
    const key=`${target.row*cols+target.col}:${range}`;
    let route=routes.get(key);
    if(!route) routes.set(key,route={work:0});
    // 累计重复搜索达到一次全图成本才建场，避免偶发目标、近身战各分配整张图。
    if(route.work>=size) {
      const dist=route.remaining??=new Int32Array(size).fill(-1);
      if(dist[start]===-1) fillComponent(start,target,range,dist);
    }
    return route;
  }
  return {lookup,clear:()=>routes.clear()};
}
