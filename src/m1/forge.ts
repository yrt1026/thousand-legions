import type { Values } from './params';
export function craftPrice(v:Values,row:number):number { return v[`forge.price.${row}`]; }
export function gemPrice(v:Values,level:number):number { return v['forge.gemPrice'] * v['forge.gemRatio'] ** (level - 1); }
