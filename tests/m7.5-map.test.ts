import { expect, it } from 'vitest';
import { worldSeed } from '../src/m1/cycle';
import { buildWorld } from '../src/m1/worldMap';
import { conditionalOdds, params, validateWorldRules } from '../src/m1/world.params';
import { innerPlan } from '../src/m1/worldRoads';

const rules = Object.fromEntries(params.map(p => [p.key,p.value]));

function checkZones({cities, roads}: ReturnType<typeof buildWorld>, n:number, v = rules) {
  const all = Object.values(cities);
  expect(all).toHaveLength(n);
  const adj = new Map(all.map(c => [c.id, new Set<string>()]));
  for (const {from,to} of roads) {
    adj.get(from)!.add(to);
    adj.get(to)!.add(from);
  }
  expect([...adj.values()].reduce((sum,a) => sum + a.size,0)).toBe(roads.length*2);
  const links = (id:string) => [...adj.get(id)!].map(i => cities[i]);
  const inner = all.filter(c => c.tier >= 1 && c.tier <= 3);
  const gates = all.filter(c => c.gate);
  const outer = new Set(all.filter(c => !c.gate && c.tier >= 4 && c.tier <= 6).map(c => c.id));
  expect(gates).toHaveLength(v['map.gates']);
  for (const t of [1,2,3]) expect(inner.filter(c => c.tier === t)).toHaveLength(v[`map.inner.${t}`]);
  expect(new Set(links('home'))).toEqual(new Set(inner.filter(c => c.tier === 1)));
  for (const c of inner) {
    const ns = links(c.id);
    expect(ns.every(d => Math.abs(c.tier-d.tier) <= 1 && (d.tier < 4 || d.gate))).toBe(true);
    expect(ns.some(d => d.tier === c.tier-1)).toBe(true);
    if (c.tier < 3) expect(ns.some(d => d.tier === c.tier+1)).toBe(true);
  }
  expect(new Set([...outer].map(i => cities[i].tier))).toEqual(new Set(v['map.outer.4'] ? [4,5,6] : [5,6]));
  expect(links('LY').every(c => outer.has(c.id))).toBe(true);
  expect(all.every(c => !adj.get(c.id)!.has(c.id) && adj.get(c.id)!.size >= v['map.roads.min'] && adj.get(c.id)!.size <= v['map.roads.max'])).toBe(true);
  const walk = (start:string, allow:(i:string)=>boolean) => {
    const reached = new Map([[start,0]]);
    for (const [i,dist] of reached) for (const j of adj.get(i)!) if (!reached.has(j) && allow(j)) reached.set(j,dist+1);
    return reached;
  };
  const bfs = walk('home',()=>true);
  expect(all.every(c => bfs.get(c.id) === c.layer)).toBe(true);
  expect(walk('home',i=>!cities[i].gate).size).toBe(inner.length+1);
  expect(walk([...outer][0],i=>outer.has(i)).size).toBe(outer.size);
  const exits = new Map(inner.filter(c=>c.tier===3).map(c=>[c.id,0])), landings = new Set<string>();
  for (const g of gates) {
    expect(g).toMatchObject({name:'4级关隘',tier:4,layer:4,strong:v['map.strongTier']<=4});
    const ns = links(g.id);
    const from = ns.filter(c => c.tier === 3), to = ns.filter(c => outer.has(c.id));
    expect(from).toHaveLength(1);
    expect(to.length).toBeGreaterThan(0);
    expect(ns.length).toBe(from.length+to.length);
    exits.set(from[0].id,exits.get(from[0].id)!+1);
    for (const c of to) { expect(landings.has(c.id)).toBe(false); landings.add(c.id); }
    const open = walk('home',i=>!cities[i].gate || i===g.id);
    expect(open.has('LY') && [...outer].every(i => open.has(i))).toBe(true);
  }
  expect(Math.min(...exits.values())).toBe(Math.floor(gates.length/exits.size));
  expect(Math.max(...exits.values())).toBe(Math.ceil(gates.length/exits.size));
  expect(links('home').filter(c=>walk(c.id,i=>i!=='home').has('LY')).length).toBeGreaterThanOrEqual(2);
  expect(all.filter(c=>links(c.id).filter(a=>a.layer<c.layer).length>=2).length).toBeGreaterThanOrEqual(2);
}

it('30 §5 多种子、两端规模与下一周目：十关均摊，单关可达外圈全境', () => {
  expect([rules['map.inner.1'],rules['map.inner.2'],rules['map.inner.3'],rules['map.gates']]).toEqual([4,4,4,10]);
  const bosses = new Set<string>(), layouts = new Set<string>(), innerRoads = new Set<string>();
  for (const n of [500,1000]) for (const seed of ['江陵','陈仓']) for (const cycle of [1,2]) {
    const w = buildWorld(worldSeed(seed,cycle),{n},rules,cycle);
    checkZones(w,n);
    bosses.add(`${w.cities.LY.x}:${w.cities.LY.y}`);
    layouts.add(JSON.stringify(Object.values(w.cities).filter(c=>c.layer<=4).map(c=>[c.x,c.y])));
    innerRoads.add(JSON.stringify(w.roads.filter(r=>w.cities[r.to].layer<=4 && w.cities[r.from].layer<=4).map(r=>r.id).sort()));
  }
  for (const choices of [bosses,layouts,innerRoads]) expect(choices.size).toBeGreaterThan(1);
},30000);

it('30 §5 枚举试调城数、关隘和道路上下限：只拒绝容量不足的组合',()=>{
  for (const min of [3,4]) for (const max of [5,6]) for (let a=3;a<=6;a++)
    for (let b=2;b<=6;b++) for (let c=2;c<=6;c++) for (let g=1;g<=10;g++) {
      const v={...rules,'map.inner.1':a,'map.inner.2':b,'map.inner.3':c,'map.gates':g,'map.roads.min':min,'map.roads.max':max};
      // 二级需承载两边的边覆盖；三级需容纳二级来路和全部关口，分关最少者也须能补足度数。
      const possible = a>=min && a<=max && Math.max(a,b)+Math.max(b,c)<=b*max &&
        Math.max(b,c)+g<=c*max && b+c-1+Math.floor(g/c)>=min;
      const errors=validateWorldRules(v);
      expect(errors.length===0,`${min}～${max} 路，${a}/${b}/${c}/${g} 城：${errors}`).toBe(possible);
      if (possible) expect(innerPlan(v)!.inner.every(s=>s.links.size>=min && s.links.size<=max)).toBe(true);
    }
});

it('30 §5 外圈四级不保底；极端单权重、单关与最多关隘均保持分区，道路不随权重重抽',()=>{
  expect(params.filter(p=>/^map\.(threat|offset|random|openings|firstTier|exitTier)\b/.test(p.key))).toEqual([]);
  expect([4,5,6].map(t=>rules[`map.outer.${t}`])).toEqual([1,1,1]);
  for (const g of [1,6,10]) {
    const v={...rules,'map.inner.1':5,'map.inner.2':3,'map.inner.3':6,'map.gates':g,
      'map.roads.min':4,'map.roads.max':5,'map.strongTier':5,'map.joint':g===1?0:100,
      'map.outer.4':0,'map.outer.5':Number.MIN_VALUE,'map.outer.6':0};
    expect(conditionalOdds(v).join()).toContain('5级 100%');
    const w=buildWorld('内外边界',{n:500},v);
    checkZones(w,500,v);
    expect(Object.values(w.cities).filter(c=>!c.gate && c.tier===4)).toHaveLength(0);
    expect(Object.values(w.cities).filter(c=>c.tier===6)).toHaveLength(1);
    expect(buildWorld('内外边界',{n:500},{...v,'map.outer.4':1}).roads).toEqual(w.roads);
  }
});
