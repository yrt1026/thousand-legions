import { getCityNeighbors } from '../engine/map/pathfinding';
import { SeededRNG } from '../engine/rng';
import type { CityState } from '../types/state';
import type { Campaign } from './types';
import type { Values } from './params';
import { cityNames, gateName, outerChoices, outerTiers, params, validateWorldRules } from './world.params';
import { fixedRoll, integerRoll, layout } from './worldRoads';
import { generateGuards, guardGenerator } from './worldGuards';
import { cycleRules, worldSeed } from './cycle';

const mapDefaults: Values = Object.fromEntries(params.map(p => [p.key, p.value]));
export type CampaignCity = CityState & { layer:number; gate?:boolean; strong:boolean; guards?:ReturnType<typeof generateGuards> };

export function ensureGuards(s: Pick<Campaign,'seed'|'cities'|'rules'> & {cycle?:number}, id:string): void {
  const c = s.cities[id];
  if (c.owner === 'neutral' && !c.garrisonUnits.length) {
    const cycle = s.cycle ?? 1;
    c.guards = generateGuards(worldSeed(s.seed,cycle),id,c.tier,cycleRules(s.rules,cycle),c.garrisonUnits);
  }
}

/** 仅在展示时合并领土，原路邻居仍一一对应战场入口。 */
export function frontierOrigins(s: Campaign, to: string): string[] {
  if (s.cities[to]?.owner !== 'neutral') return [];
  return getCityNeighbors(s.roads,to).filter(id => s.cities[id]?.owner === 'player');
}

export function intel(s: Campaign, id: string): boolean {
  const c = s.cities[id];
  return !!c && (c.owner === 'player' || !!c.lastBattleSnapshot || !!s.battles[id] ||
    frontierOrigins(s,id).length > 0);
}

export function battleOrder(s: Campaign): string[] {
  // 建图按 BFS 层序插入，全部是非数字键；不受各战场建立先后影响。
  return Object.keys(s.cities).filter(id => id !== 'home');
}

function assignTiers(rng:SeededRNG, graph:ReturnType<typeof layout>, v:Values) {
  const tiers:Record<string,number> = {home:0, LY:7};
  // 内圈无跳级边且各城都有前一级来路，故前三层与显示等级严格对应。
  for (const t of [1,2,3]) for (const id of graph.layers[t]) tiers[id]=t;
  for (const id of graph.gates) tiers[id]=4;
  const outer = graph.layers.slice(5).flat().filter(id=>id!=='LY');
  const roll = fixedRoll(outerChoices.map(t=>v[`map.outer.${t}`]));
  rng.shuffle(outer).forEach((id,i)=>{
    tiers[id] = outerTiers[i] ?? outerChoices[roll(rng)];
  });
  return tiers;
}

/** options 仅供边界预置；不再预设洛阳距离。 */
export function buildWorld(seed:string, options?:{n:number;length?:number}, rules = mapDefaults, cycle = 1): Pick<Campaign,'seed'|'rng'|'cities'|'roads'> {
  const errors = validateWorldRules(rules);
  if (errors.length) throw new Error(errors.join('；'));
  const v = cycleRules(rules, cycle);
  const rng = new SeededRNG(seed);
  const read = (key:string) => v[key];
  const rolled = integerRoll(read,'map.cities')(rng), n = options?.n ?? rolled;
  if (!Number.isInteger(n) || n < v['map.cities.min'] || n > v['map.cities.max']) throw new Error('地图规模超出范围');
  const graph = layout(rng.fork('roads'),n,0,v);
  const tiers = assignTiers(rng.fork('tiers'),graph,v);
  const guards = guardGenerator(seed,v);
  const cities:Record<string,CampaignCity> = {};
  graph.layers.forEach((ids,layer) => {
    for (const id of ids) {
      const tier = tiers[id], strong = tier >= v['map.strongTier'] && id !== 'LY';
      cities[id] = {
        id, name:cityNames[tier], ...(graph.gates.has(id) && {gate:true,name:gateName}),
        ...graph.points.get(id)!, layer, strong, tier,
        kind: !tier ? 'capital' : id === 'LY' ? 'luoyang' : 'inner',
        owner: tier ? 'neutral' : 'player', firstCleared: !tier, revealed:true,
        cityDefenseBonusPct: tier ? v[`guard.${tier}.defense`] : 0, garrisonUnits:[],
        ...(tier && {guards:guards(id,tier)}),
        lastBattleSnapshot:null, ring:id === 'LY' ? 3 : 0, zoneIndex:-1, biome:'sizhou',
        production:{forestPct:0,fertilityPct:0,orePct:0,tempFertilityBonusPct:0},
        domestic:{traffic:0, stability:0, defense:0},
        governorGeneralId:null, governorPolicy:null, grainStock:0, fiefId:null,
      };
    }
  });
  return {seed, rng:rng.getState(), cities, roads:graph.roads};
}