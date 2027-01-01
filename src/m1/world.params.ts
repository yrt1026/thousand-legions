import { BATTLE_ROUND_DAYS } from '../types/combat';
import type { Param, Values } from './params';
import type { Campaign } from './types';
import { innerPlan, integerPools, integerWeights, oddsText } from './worldRoads';

const MAP = '开局与地图', GUARD = '守军与城防';
export const params: Param[] = [];
const ranges: Param[] = [];
function add(group: string, key: string, label: string, unit: string, value: number, min: number, max: number,
  options: Partial<Param> = {}) {
  params.push({ group, key, label, unit, value, min, max, when: '新局', ...options });
}
function range(key: string, label: string, unit: string, low: number, high: number, min: number, max: number) {
  add(MAP, key + '.min', label + '下限', unit, low, min, max, { pair: key });
  const lower = params.at(-1)!;
  add(MAP, key + '.max', label + '上限', unit, high, min, max, { pair: key });
  ranges.push(lower);
  params.push(...integerWeights(lower));
}
function weight(group: string, weightGroup: string, id: string | number, label: string, value = 1) {
  add(group, `${weightGroup}.${id}`, label + '权重', '份', value, 0, 10000, { weightGroup, integer: false });
}
function chance(group: string, key: string, label: string, value: number) {
  add(group, key, label, '%', value, 0, 100, { integer: false });
}

export const cityNames = ['家','1级城','2级城','3级城','4级城','5级城','6级城','BOSS城'];
export const gateName = '4级关隘';
// 建图与读档共同要求的保底城级。四级仍参与外圈抽取，但只保证有关隘。
export const outerTiers = [5,6] as const;
export const outerChoices = [4,...outerTiers] as const;
add('兵种与战斗', 'combat.roundDays', '战斗回合间隔', '日', BATTLE_ROUND_DAYS, .05, 3, { when: '新战斗', integer: false });
add('兵种与战斗', 'combat.entryGap', '战场入口至完整守军外圈间距', '步', 4, 3, 6, { when: '新战斗' });
add('经验与恢复', 'recovery.injuryDays', '武将零兵伤退恢复时长', '日', 10, 1, 365, { when: '新伤退' });

range('map.cities', '地图总城数（含家、关隘和BOSS城）', '城', 500, 1000, 500, 1000);
add(MAP, 'map.roads.min', '每城道路下限', '路', 3, 3, 4, { pair:'map.roads' });
add(MAP, 'map.roads.max', '每城道路上限', '路', 6, 5, 6, { pair:'map.roads' });
chance(MAP, 'map.joint', '保底外可选道路概率（内圈加路、外圈斜路）', 50);
chance(MAP, 'map.diagonal', '外圈可选斜路取西北至东南方向概率', 50);
for (const t of [1,2,3]) add(MAP, `map.inner.${t}`, `内圈${t}级普通城数量`, '城', 4, t===1 ? 3 : 2, 6);
add(MAP, 'map.gates', '4级关隘数量', '座', 10, 1, 10);
for (const t of outerChoices) weight(MAP, 'map.outer', t, `外圈五、六级各保底一座后 · ${t}级城`);
add(MAP, 'map.strongTier', '普通城列为强敌的起始等级', '级', 4, 1, 6);
const mapParams = params.filter(p=>p.key.startsWith('map.'));

const rows = [
  [1,3,90,24,16,18,0], [4,8,180,48,28,32,0], [12,32,420,85,55,55,0],
  [60,160,900,160,110,90,0], [300,800,1800,320,230,150,1],
  [1500,4000,3600,640,460,250,2], [8000,12000,7200,1200,900,400,3],
];
for (const [i, [low, high, base, atk, def, agi, elite]] of rows.entries()) {
  const key = `guard.${i+1}.`, label = `${cityNames[i+1]} · `;
  add(GUARD, key+'teams.min', label+'守军队数下限', '队', low, 1, 100000, { pair:key+'teams' });
  add(GUARD, key+'teams.max', label+'守军队数上限', '队', high, 1, 100000, { pair:key+'teams' });
  add(GUARD, key+'base', label+'单队基准兵数', '兵', base, 1, 1000000);
  add(GUARD, key+'bravery', label+'物攻', '点', atk, 1, 1000000);
  add(GUARD, key+'toughness', label+'防御', '点', def, 1, 1000000);
  add(GUARD, key+'agility', label+'敏捷', '点', agi, 1, 1000000);
  add(GUARD, key+'defense', label+'城防加成', '%', 0, 0, 100);
  chance(GUARD, key+'elite', label+'单队精英率', elite);
}
export const categories = ['infantry', 'cavalry', 'archer'] as const;
export const labels = ['步兵', '骑兵', '弓兵'];
for (const [i, cat] of categories.entries()) {
  weight(GUARD, 'guard.major', cat, `城市主力为${labels[i]}`);
  for (const [j, team] of categories.entries()) weight(GUARD, `guard.${cat}`, team,
    `${labels[i]}主力 · 单队${labels[j]}`, i === j ? 60 : 20);
}
export const scales = ['low','mid','high'];
for (const [i, id] of scales.entries()) {
  const label = `每队兵攻防敏 · ${'低中高'[i]}档`;
  weight(GUARD, 'guard.scale', id, label);
  add(GUARD, `guard.mult.${id}`, label+'倍率', '%', [90,100,110][i], 1, 500);
}
export const elites = ['必中','破防','铁壁','反击'] as const;
for (const name of elites) weight(GUARD, 'guard.skill', name, `精英 · ${name}`);
add(GUARD, 'guard.eliteMult', '精英兵攻防倍率', '倍', 2, 1, 20);
add(GUARD, 'guard.ironMult', '铁壁精英防御额外倍率', '倍', 3, 1, 20);

export function conditionalOdds(v: Values, _s?: Campaign) {
  const { odds } = integerPools(v, ranges);
  odds.push(`家直连全部 ${v['map.inner.1']} 座一级城，逐级经任一关进入外圈。${v['map.gates']} 座四级关隘由 ${v['map.inner.3']} 座三级城均摊，余数随机分配。BOSS城在外圈均匀选址。`);
  odds.push(`外圈普通城：5、6 级各随机保底一座，4 级不保底，其余按权重抽取：${oddsText(outerChoices.map(t=>`${t}级`),outerChoices.map(t=>v[`map.outer.${t}`]))}`);
  odds.push('守军队数在本周目对应闭区间按整数均匀抽取，各队独立抽兵种、倍率及精英。');
  return odds;
}
export function validateWorldRules(v: Values) {
  const { errors } = integerPools(v, ranges);
  if (!(500 <= v['map.cities.min'] && v['map.cities.min'] <= v['map.cities.max'] && v['map.cities.max'] <= 1000)) errors.push('地图总城数须在 500～1000 城内');
  // buildWorld 也可独立调用；异常数量不能用于构造数组或搜索道路。
  const invalid = mapParams.find(p=> !Number.isFinite(v[p.key]) || v[p.key]<p.min || v[p.key]>p.max || (p.integer!==false && !Number.isSafeInteger(v[p.key])));
  if (invalid) errors.push(`${invalid.label}（${invalid.key}）不在合法范围`);
  if (!outerChoices.some(t=>v[`map.outer.${t}`]>0)) errors.push('外圈普通城至少一项城级权重须为正');
  const first = v['map.inner.1'];
  if (first<v['map.roads.min'] || first>v['map.roads.max']) errors.push('家只直连全部一级城，一级城数量必须在每城道路上下限内');
  else if (!invalid && !innerPlan(v)) errors.push('内圈各级城数与关隘数无法同时满足逐级通路、三级城均摊关隘及每城道路上下限');
  if (v['guard.mult.low'] > v['guard.mult.mid'] || v['guard.mult.mid'] > v['guard.mult.high']) errors.push('守军兵攻防敏倍率须满足低档 ≤ 中档 ≤ 高档');
  return errors;
}
export const validateDomain = validateWorldRules;