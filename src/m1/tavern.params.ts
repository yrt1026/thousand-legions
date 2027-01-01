import type { Param, Values } from './params';
import { openingIssue, priceTiers } from './opening';
export { openingIssue } from './opening';
import type { Roster } from './roster';
import type { Campaign } from './types';
import { tavernOdds, tavernPool } from './tavern';

const group = '军需与招募', draw = '新抽选或刷新';
export const params: Param[] = [];
function add(key: string, label: string, when: string, unit: string, value: number, min: number, max: number) {
  params.push({ group, key: `tavern.${key}`, label: `酒馆 · ${label}`, when, unit, value, min, max, integer: true });
}
add('slots', '候选格数', '新局', '格', 5, 1, 100);
add('interval', '自动刷新首破间隔', '新局', '城', 3, 1, 100);
add('fee', '手动刷新费用', '新交易', '金', 50, 0, 10000);
priceTiers.forEach((price,i) => {
  const start = i * (i+1) / 2 + 1;
  add(`price.${i+1}`, `招募价格第 ${i+1} 档 · 第 ${i ? `${start}～${start+i}` : start} 人`, '新交易', '金', price, 1, 1_000_000);
});

export function tavernHeroParams(r: Roster): Param[] {
  return tavernPool(r).map(d => ({
    key: `tavern.weight.${d.id}`, group, label: `酒馆 · ${d.name} ${d.id} 单格抽取权重`,
    unit: '权重', value: 1, min: 0, max: 10000, integer: false, weightGroup: '酒馆 · 候选', when: draw,
  }));
}

export function validateDomain(v: Values, r?: Roster): string[] {
  const issue = openingIssue(v, {gold:v['start.gold'],troops:v['start.troops'],grain:v['start.grain']});
  const errors = issue ? [issue] : [];
  if (r && !tavernPool(r).length) errors.push('酒馆 · 至少须有一个可招募模板');
  if (priceTiers.some((_,i) => i && v[`tavern.price.${i+1}`] < v[`tavern.price.${i}`])) {
    errors.push('酒馆 · 招募价格不得低于前一档');
  }
  return errors;
}

export function conditionalOdds(v: Values, s?: Campaign): string[] {
  if (s) return tavernOdds({ ...s, rules: v });
  return ['未锁格独立有放回，已拥有、已锁定和同屏模板均可重复。'];
}
