import { expect, it } from 'vitest';
import { worldSeed } from '../src/m1/cycle';
import { exportScheme, parseScheme, restoreGroup } from '../src/m1/debugSchemes';
import { ROSTER } from '../src/m1/roster';
import { defaults } from '../src/m1/rules';
import { decode, encode } from '../src/m1/saves';
import { startCampaign } from '../src/m1/world';
import { params, validateWorldRules } from '../src/m1/world.params';
import { buildWorld } from '../src/m1/worldMap';
import { validGateLinks } from '../src/m1/worldRoads';

const rules = Object.fromEntries(params.map(p => [p.key,p.value]));
function adjacency({cities,roads}:ReturnType<typeof buildWorld>) {
  const adj = new Map(Object.keys(cities).map(id=>[id,new Set<string>()]));
  for (const {from,to} of roads) {
    adj.get(from)!.add(to);
    adj.get(to)!.add(from);
  }
  expect([...adj.values()].reduce((sum,a)=>sum+a.size,0)).toBe(roads.length*2);
  return adj;
}

it('30 §5/6 多种子与周目：十关均摊、余数随机，移除全部关不通，任选一关可通',()=>{
  const extra = new Set<string>();
  for (const n of [500,1000]) for (const seed of ['函谷','潼关']) for (const cycle of [1,2]) {
    const w = buildWorld(worldSeed(seed,cycle),{n},rules,cycle);
    const all = Object.values(w.cities), gates = all.filter(c=>c.gate), adj = adjacency(w);
    const links = (id:string)=>[...adj.get(id)!].map(i=>w.cities[i]);
    expect(all).toHaveLength(n);
    expect(gates).toHaveLength(10);
    expect(all.every(c=>!adj.get(c.id)!.has(c.id) && links(c.id).length>=3 && links(c.id).length<=6)).toBe(true);
    const loads = all.filter(c=>c.tier===3).map(c=>links(c.id).filter(b=>b.gate).length);
    extra.add(loads.join());
    expect(loads.sort()).toEqual([2,2,3,3]);
    function reachable(keep?:string) {
      const seen = new Set(['home']);
      for (const id of seen) for (const c of links(id)) if (!c.gate || c.id===keep) seen.add(c.id);
      return seen;
    }
    expect(reachable().size).toBe(13);
    const landings = new Set<string>();
    for (const g of gates) {
      expect(g).toMatchObject({tier:4,layer:4,name:'4级关隘'});
      expect(links(g.id).filter(c=>c.tier===3)).toHaveLength(1);
      for (const c of links(g.id).filter(c=>c.tier!==3)) {
        expect(!c.gate && c.layer===5 && c.id!=='LY' && !landings.has(c.id)).toBe(true);
        landings.add(c.id);
      }
      expect(reachable(g.id).size).toBe(n-gates.length+1);
    }
  }
  expect(extra.size).toBeGreaterThan(1);
},30000);

it('30 §5/6 关数试调、容量边界、方案往返与重置；外圈四级可为零且可读档',()=>{
  const p = params.find(p=>p.key==='map.gates')!;
  expect(p).toMatchObject({min:1,max:10,value:10,when:'新局'});
  const v = {...rules,'map.inner.2':3,'map.inner.3':2,'map.roads.max':5,'map.roads.min':4,'map.joint':0};
  for (const count of [0,1.5,8,11]) expect(validateWorldRules({...v,'map.gates':count})).not.toEqual([]);
  for (const count of [1,5,7]) {
    const w = buildWorld('容量边界',{n:500},{...v,'map.gates':count});
    const adj = adjacency(w);
    expect([...adj.values()].every(a=>a.size>=4 && a.size<=5)).toBe(true);
    const loads = Object.values(w.cities).filter(c=>c.tier===3).map(c=>[...adj.get(c.id)!].filter(id=>w.cities[id].gate).length);
    expect(loads.sort()).toEqual([Math.floor(count/2),Math.ceil(count/2)]);
  }
  const values = {...defaults(),'map.gates':7,'map.outer.4':0};
  const scheme = parseScheme(exportScheme({name:'七关',values}));
  expect(restoreGroup(ROSTER,scheme.values,p.group)[p.key]).toBe(10);
  const s = decode(encode(startCampaign('七关',scheme)));
  expect(Object.values(s.cities).filter(c=>c.tier===4)).toHaveLength(7);
  expect(Object.values(s.cities).filter(c=>c.gate)).toHaveLength(7);
});

it('30 §5 关隘存档拒绝多来源、偏摊或无独立落点',()=>{
  const s = startCampaign('关路');
  const adj = adjacency(s), all = Object.values(s.cities);
  const gates = all.filter(c=>c.gate), third = all.filter(c=>c.tier===3);
  const from = third.find(c=>[...adj.get(c.id)!].filter(i=>s.cities[i].gate).length===2)!;
  const other = third.find(c=>c!==from)!;
  const gate = gates.find(c=>adj.get(c.id)!.has(from.id))!;
  expect(validGateLinks(s,adj)).toBe(true);
  const links = adj.get(gate.id)!;
  links.add(other.id);
  expect(validGateLinks(s,adj)).toBe(false);
  links.delete(from.id);
  expect(validGateLinks(s,adj)).toBe(false);
  links.delete(other.id);
  links.add(from.id);

  // 附加道路可有交集，但必须能给每关各挑出一个互异落点。
  const [a,b,c] = gates.map(g=>g.id);
  const [x,y,z] = [a,b].flatMap(id=>[...adj.get(id)!].filter(i=>s.cities[i].layer===5));
  const setOuter = (id:string,...landings:string[])=>{
    const source = [...adj.get(id)!].find(i=>s.cities[i].tier===3)!;
    adj.set(id,new Set([source,...landings]));
  };
  setOuter(a,x,y);
  setOuter(b,x,z);
  setOuter(c,x,z);
  expect(validGateLinks(s,adj)).toBe(true);
  setOuter(a,x,z);
  expect(validGateLinks(s,adj)).toBe(false);
});
