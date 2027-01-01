import { newGameOnly, parametersFor, validateRules, type Scheme } from './rules';
import { gearValue, gemValue } from './market';
import type { Values } from './params';
import { ROSTER, type Roster } from './roster';
import type { Campaign } from './types';
import { freezeRoster } from './world';
import { releases, saveRelease, storageKey } from './profileStore';
import { openingIssue } from './tavern.params';

export const DEFAULT_NAME = '默认方案';
const projectId = 'wangchao-bayu-v2-m7-scheme';
const formatVersion = 1;
// 按参数来源分库：开发侧增删将或修改初值后，旧方案既不破坏新局，也能随旧进度再打开。
function catalog(r: Roster) {
  // 同一个参数名在不同技能档、兵种或缩放属性下可能含义不同。保留数组顺序，忽略对象字段顺序。
  return JSON.stringify(r, (_, value) => value && typeof value === 'object' && !Array.isArray(value)
    ? Object.fromEntries(Object.keys(value).sort().map(k => [k, value[k]])) : value);
}
const active = catalog(ROSTER);
export const currentCatalog = (r = ROSTER) => r === ROSTER || catalog(r) === active;
const bankKey = (r: Roster) => `schemes:${catalog(r)}`;
const nextKey = `next:${active}`;

export const compareTable = (r: Roster, ..._ignored: Values[]) => parametersFor(r);
export function restoreGroup(r: Roster, values: Values, group: string): Values {
  const result = { ...values };
  for (const p of parametersFor(r)) if (p.group === group) result[p.key] = p.value;
  return result;
}

function checked(a: Scheme, r: Roster): Scheme {
  if (typeof a?.name !== 'string' || !a.name.trim()) throw new Error('请填写方案名');
  const name = a.name.trim();
  if (name === DEFAULT_NAME) throw new Error('默认方案只读，请另取方案名');
  const errors = validateRules(a.values, r);
  if (errors.length) throw new Error(errors.join('\n'));
  return { name, values: { ...a.values } };
}

function envelope(a: Scheme, r: Roster) {
  return { projectId, formatVersion, release:saveRelease, roster: catalog(r), name: a.name, values: a.values };
}
function parse(json: string) {
  let parsed;
  try { parsed = JSON.parse(json); } catch { throw new Error('无法解析方案，请选择完整的 JSON 文件'); }
  // JSON.parse 会静默保留同名字段的最后一项。语法校验后只扫描对象边界和键，忽略字符串内的标点。
  const stack: Set<string>[] = [];
  for (const [token, quoted, colon] of json.matchAll(/[{}]|("(?:[^"\\]|\\.)*")\s*(:)?/g)) {
    if (token === '{') stack.push(new Set());
    else if (token === '}') stack.pop();
    else if (colon) {
      const keys = stack.at(-1)!, key = JSON.parse(quoted);
      if (keys.has(key)) throw new Error(`方案含重复字段：${key}`);
      keys.add(key);
    }
  }
  return parsed;
}
function unpack(a: ReturnType<typeof envelope>, r: Roster): Scheme {
  if (a?.projectId !== projectId || a.formatVersion !== formatVersion || a.release !== saveRelease) {
    throw new Error(`方案版本不支持，请使用 M${saveRelease} 数值方案`);
  }
  if (a.roster !== catalog(r)) throw new Error('方案与当前名册或技能档位不兼容');
  const extra = Object.keys(a).filter(k => !['projectId', 'formatVersion', 'release', 'roster', 'name', 'values'].includes(k));
  if (extra.length) throw new Error(`方案含未知字段：${extra.join('、')}`);
  return checked(a, r);
}
export const exportScheme = (a: Scheme, r = ROSTER) => JSON.stringify(envelope(checked(a, r), r), null, 2);
export const parseScheme = (json: string, r = ROSTER): Scheme => unpack(parse(json), r);

function read(suffix: string) {
  if (typeof window === 'undefined' && !Object.getOwnPropertyDescriptor(globalThis, 'localStorage')?.value) return null;
  return globalThis.localStorage?.getItem(storageKey(suffix)) ?? null;
}
function store(suffix: string, json: string) {
  try {
    localStorage.setItem(storageKey(suffix), json);
  } catch { throw new Error('方案未保存，请检查本地存储权限和剩余空间，或导出文件'); }
}
export function savedSchemes(r = ROSTER): Scheme[] {
  const list = parse(read(bankKey(r)) ?? '[]');
  if (!Array.isArray(list)) throw new Error('本地方案列表无效');
  const result = list.map(a => unpack(a, r));
  if (new Set(result.map(a => a.name)).size !== result.length) throw new Error('本地方案重名');
  return result;
}
export function saveScheme(a: Scheme, r = ROSTER) {
  const entry = checked(a, r), list = savedSchemes(r);
  if (list.some(b => b.name === entry.name)) throw new Error('方案已存在，请换名另存');
  store(bankKey(r), JSON.stringify([...list, entry].map(a => envelope(a, r))));
}
export function removeScheme(name: string, r = ROSTER) {
  store(bankKey(r), JSON.stringify(savedSchemes(r).filter(a => a.name !== name).map(a => envelope(a, r))));
}

// 下局使用的是独立快照，另存、移除、更名均不会改变这份选择。
export function nextScheme(): Scheme | undefined {
  const json = read(nextKey);
  return json == null || json === 'null' ? undefined : parseScheme(json);
}
export function setNextScheme(a: Scheme | undefined) {
  // 显式清除必须遮住旧键，否则下次读取会重新选中旧方案。
  store(nextKey, a ? exportScheme(a) : 'null');
}

/** 整套方案通过后，再按本局结构检查混合结果。预览和确认走相同路径，不推进随机流。 */
export function projectTrial(s: Campaign, proposed: Values) {
  const values = { ...s.rules };
  for (const p of parametersFor(s.roster, s.rules)) {
    if (!newGameOnly(p) && Object.hasOwn(proposed, p.key)) values[p.key] = proposed[p.key];
  }
  const errors = [...validateRules(proposed, s.roster), ...validateRules(values, s.roster, s)];
  if (!s.hired.length) {
    const issue = openingIssue(values, s.wallet);
    if (issue) errors.push(issue);
  }
  // 新价表本身闭合，不代表新售回价低于旧批次仍可购买的锁价。
  s.market?.slots.forEach((offer, i) => {
    if (!offer || offer.kind === 'ticket') return;
    const sale = offer.kind === 'gear' ? gearValue(values, offer.item) : gemValue(values, offer.level);
    if (!Number.isSafeInteger(sale) || sale >= offer.price) {
      errors.push(`神秘商店第 ${i + 1} 格 · 新售回价须低于已展示锁价 ${offer.price} 金；请调整售价或仅下局使用`);
    }
  });
  return { values, errors: [...new Set(errors)] };
}

export function trialFrom(s: Campaign, a: Scheme): Campaign {
  if (s.outcome) throw new Error('已结束的战局不可试调');
  const trialPlan = checked(a, s.roster);
  const { values, errors } = projectTrial(s, trialPlan.values);
  if (errors.length) throw new Error(errors.join('\n'));
  const copy = structuredClone(s);
  freezeRoster(copy.roster);
  return { ...copy, rules: values, trial: trialPlan.name, trialPlan };
}
