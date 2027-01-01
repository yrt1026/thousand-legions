/// <reference types="vite/client" />
import type { Param, Values } from './params';
import { gearSafetyIssue } from './gearSafety';
import { ROSTER, heroParams, type Roster, type SkillParam } from './roster';
import { tavernHeroParams } from './tavern.params';
import type { Campaign } from './types';

export type Scheme = { name: string; values: Values };
export const GROUPS = ['开局与地图', '守军与城防', '武将与技能', '兵种与战斗', '军需与招募', '经验与恢复', '掉落与装备', '军略'];
const timings: Record<string, string> = {
  新局: '仅新局', 新战斗: '下一场战斗', 新交易: '下一笔交易', 新结算: '下次未结算交战',
  新出征: '下次出征', 新伤退: '下次伤退', 新招募: '下次招募', 次日: '次日',
  新抽选或刷新: '下次抽选或刷新',
};
type Domain = {
  params: Param[];
  validateWorldRules?: (v: Values) => string[];
  validateDomain?: (v: Values, r: Roster) => string[];
  conditionalOdds?: (v: Values, s?: Campaign) => string[];
};
const domains = import.meta.glob<Domain>('./*.params.ts', { eager: true });
const fixed = Object.values(domains).flatMap(d => d.params);
const cache = new WeakMap<Roster, Param[]>();
export function parametersFor(r: Roster = ROSTER, _values?: Values): Param[] {
  let rows = cache.get(r);
  if (!rows) {
    rows = fixed.concat(heroParams(r), tavernHeroParams(r));
    // 只复用已确定的局内快照；开发工具传入的可变草稿须重新生成。
    if (r === ROSTER || Object.isFrozen(r)) cache.set(r, rows);
  }
  return rows;
}
export const PARAMETERS = parametersFor();
const base: Values = Object.fromEntries(fixed.map(p => [p.key, p.value]));
export function defaults(r: Roster = ROSTER): Values {
  const values = { ...base };
  for (const p of parametersFor(r).slice(fixed.length)) values[p.key] = p.value;
  return values;
}
export const newGameOnly = (p: Param) => p.when === '新局';
export function timing(p: Param): string {
  if (p.when === '新抽选或刷新') {
    if (p.key.startsWith('gear.')) return '下件装备生成';
    if (p.key.startsWith('market.')) return '神秘商店新批次';
    if (p.key.startsWith('strategy.')) return '军略新选项';
    if (p.key.startsWith('tavern.')) return '酒馆新候选';
  }
  return timings[p.when];
}

export function legalRange(p: Param) {
  if (/^skill\..+\.(side|maxSide)$/.test(p.key)) return `${p.min}～${p.max} 正奇数`;
  if (/^skill\..+\.side\.step$/.test(p.key)) return `${p.min}～${p.max} 正偶数`;
  if (/^gear\.\d+\.continue$/.test(p.key)) return `${p.min} ≤ 值 < ${p.max}`;
  if (/^strategy\..+\.exponent$/.test(p.key)) return `${p.min} < 值 < ${p.max}`;
  return `${p.min}～${p.max}${p.integer !== false ? ' 整数' : ''}`;
}

export const currentParameter = (p: SkillParam) => !p.hidden;

/** 先列玩法本身，再列逐值权重；例如搜「百步穿杨」时，不必翻过全部目标序号。 */
export function parameterSearch(table: Param[]) {
  const visible = table.filter(currentParameter);
  const ordered = visible.filter(p => !p.weightGroup).concat(visible.filter(p => p.weightGroup));
  const index = ordered.map(p => [p.label, p.key, p.group, p.sum, p.pair, p.weightGroup, p.when, timing(p)].join(' ').toLowerCase());
  return (query: string, group: string, when: string) => {
    const words = query.trim().toLowerCase().split(/\s+/);
    return ordered.filter((p, i) => (!group || group === p.group) && (!when || timing(p) === when) &&
      words.every(word => index[i].includes(word)));
  };
}

/** 仅在打开概率页后调用。筛选、从池中移除和零权兜底由相应抽选域解释。 */
export function conditionalOdds(v: Values, s?: Campaign, effective = v) {
  const labels: Record<string, string> = {
    tavern: '酒馆', strategy: '军略', gear: '装备生成', world: '新局地图与守军',
    economy: '战后掉落', market: '神秘商店', forge: '铁匠铺',
  };
  return Object.entries(domains).flatMap(([path, d]) => {
    if (!d.conditionalOdds) return [];
    const id = path.slice(2, -'.params.ts'.length);
    return [{ id, title: labels[id] ?? d.params[0].group, lines: d.conditionalOdds(id === 'world' ? v : effective, s) }];
  });
}

function grouped(table: Param[], by: 'sum' | 'pair' | 'weightGroup') {
  const groups = new Map<string, Param[]>();
  for (const p of table) {
    const name = p[by];
    if (!name) continue;
    const list = groups.get(name);
    if (list) list.push(p);
    else groups.set(name, [p]);
  }
  return groups;
}

function violation(p: Param, n: number) {
  if (!Number.isFinite(n)) return '须为有限数字';
  if (/^skill\..+\.(side|maxSide)$/.test(p.key) && n % 2 === 0) return '方形边长须为正奇数';
  if (/^skill\..+\.side\.step$/.test(p.key) && n % 2 !== 0) return '方形边长突破须按偶数增量';
  if (p.integer !== false && !Number.isSafeInteger(n)) return '须为整数';
  if (n < p.min || n > p.max || (p.weightGroup && n < 0) || (p.sum && (n < 0 || n > 100))) {
    return `越界：${legalRange(p)}（${p.unit}）`;
  }
}

/** 未排除任何对象的基础分布。无效组不产生看似可用的概率。 */
export function weightOdds(table: Param[], v: Values): Map<string, number> {
  const result = new Map<string, number>();
  for (const list of grouped(table.filter(currentParameter), 'weightGroup').values()) {
    if (list.some(p => violation(p, v[p.key]))) continue;
    const total = list.reduce((sum, p) => sum + v[p.key], 0);
    if (!Number.isFinite(total) || total <= 0) continue;
    for (const p of list) result.set(p.key, v[p.key] / total * 100);
  }
  return result;
}

export function checkValues(table: Param[], input: unknown): string[] {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return ['参数表必须是对象'];
  const values = input as Values;
  const errors: string[] = [];
  const extra = new Set(Object.keys(input));
  for (const p of table) {
    const error = extra.delete(p.key) ? violation(p, values[p.key]) : '缺项';
    if (error) errors.push(`${p.label}（${p.key}）${error}`);
  }
  for (const key of extra) errors.push(`未知参数：${key}`);
  for (const [name, list] of grouped(table, 'weightGroup')) {
    if (!list.some(p => Number.isFinite(values[p.key]) && values[p.key] > 0)) errors.push(`${name}（${list[0].label}等）相对权重至少一项须为正`);
  }
  for (const [name, list] of grouped(table, 'sum')) {
    if (!list.every(p => Number.isFinite(values[p.key]))) continue;
    const total = list.reduce((n, p) => n + values[p.key], 0);
    if (Math.abs(total - 100) > 1e-10) errors.push(`${name}（${list.map(p => p.label).join('、')}）合计应为 100%，当前 ${total}%`);
  }
  for (const [name, list] of grouped(table, 'pair')) {
    const [a, b] = list;
    if (list.length !== 2) errors.push(`${name}上下界定义不完整`);
    else if (Number.isFinite(values[a.key]) && Number.isFinite(values[b.key]) && values[a.key] > values[b.key]) {
      errors.push(`${a.label}不能超过${b.label}`);
    }
  }
  return errors;
}

export function validateRules(input: unknown, r: Roster = ROSTER, current?: Campaign): string[] {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return ['参数表必须是对象'];
  let v = input as Values;
  const errors = checkValues(parametersFor(r), v);
  // 导入的非数值不得进入域内比较；仍要列出其他独立的组合错误，不做默认值填补。
  if (errors.length) for (const key of Object.keys(input)) {
    if (Number.isFinite(v[key])) continue;
    if (v === input) v = { ...v };
    v[key] = NaN;
  }
  for (const domain of Object.values(domains)) {
    if (!domain.validateWorldRules && !domain.validateDomain) continue;
    if (domain.validateWorldRules && domain.validateWorldRules !== domain.validateDomain) errors.push(...domain.validateWorldRules(v));
    if (domain.validateDomain) errors.push(...domain.validateDomain(v, r));
  }
  if (!errors.length) {
    const issue = gearSafetyIssue(v, current?.gear);
    if (issue) errors.push(issue);
  }
  return errors;
}

/** 开发时各表可独立挂接；发布入口、覆盖清单及整体验收必须校验全域。 */
export function assertCatalog() {
  const errors = validateRules(defaults());
  for (const key of ['world', 'economy', 'gear', 'troop', 'combat', 'strategy', 'growth', 'tavern', 'forge', 'market']) {
    if (!domains[`./${key}.params.ts`]?.params.length) errors.push(`缺失参数表 ${key}`);
  }
  if (!domains['./world.params.ts']?.validateWorldRules) errors.push('缺失地图组合校验');
  for (const group of GROUPS) if (!PARAMETERS.some(p => p.group === group)) errors.push(`缺失分类 ${group}`);
  for (const p of PARAMETERS) {
    if (!p.key || !p.label || !p.unit || !GROUPS.includes(p.group) || !Object.hasOwn(timings, p.when) ||
      !Number.isFinite(p.min) || !Number.isFinite(p.max)) errors.push(`元数据不全：${p.key}`);
  }
  if (errors.length) throw new Error(errors.join('\n'));
}
if (import.meta.env.PROD) assertCatalog();
