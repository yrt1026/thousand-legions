import { expect } from 'vitest';
import { staffed } from './m79-fixture';
import { recommended } from '../src/m1/economy';
import { defaults, parametersFor } from '../src/m1/rules';
import { five, type Roster } from '../src/m1/roster';
import type { Campaign } from '../src/m1/types';

export const seed = 'M4-A-0';
export function evidence(row: object) {
  if (process.env.M4_ROSTER_EVIDENCE) console.log('M4-ROSTER ' + JSON.stringify({seed,...row}));
}

// 从业务输入列举，而不是枚举参数表后自证。每个对照仅改变一个键。
export function control(r: Roster, id: string, key: string, changed: number) {
  const source = defaults(r), params = parametersFor(r).find(p=>p.key === key)!;
  const start = (trial: boolean) => staffed(seed,[id],
    trial ? { name:'M4-A-单改', values:{...source,[key]:changed} } : undefined,r);
  const before = start(false), after = start(true);
  expect(before.cities).toEqual(after.cities);
  expect(Object.keys(source).filter(k => before.rules[k] !== after.rules[k])).toEqual([key]);
  const record = (input: object, read: (s: Campaign)=>unknown) => {
    const a = read(before), b = read(after);
    expect(a,key).not.toEqual(b);
    evidence({id,key,path:`设置/数值调试/${params.group}/${params.label}`,default:source[key],changed,
      range:[params.min,params.max],unit:params.unit,when:params.when,input,before:a,after:b});
  };
  if (key.startsWith('recommend.')) {
    record({stats:before.heroes[id].stats},s=>recommended(s,id).troop);
  } else if (key.endsWith('.gain')) {
    expect(after.heroes[id].stats).toEqual(before.heroes[id].stats);
    record({level:2},s=>five(s.roster[id],2,s.rules));
  } else {
    record({level:1},s=>({...s.heroes[id].stats,leadership:s.heroes[id].leadership}));
  }
}
export function checkWeights(r: Roster, id: string) {
  ['bravery','intellect','toughness','agility','leadership'].forEach((key,i)=>{
    control(r,id,`hero.${id}.weight.${key}`,r[id].weights[i]+1);
  });
}
