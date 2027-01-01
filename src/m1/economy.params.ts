import type { Param, Values } from './params';
import { gemKeys, modNames } from './gear';
import { oddsText } from './worldRoads';

export const params: Param[] = [];
function add(group: string, when: string, key: string, label: string, unit: string,
  value: number, min: number, max: number, extra: Pick<Param, 'integer' | 'pair' | 'weightGroup'> = {}) {
  params.push({ key, label, group, when, unit, value, min, max, ...extra });
}
const resources = ['gold', 'troops', 'grain'];
const labels = ['黄金', '预备兵', '粮草'];
const units = ['金', '兵', '粮'];
resources.forEach((key, i) => add('开局与地图', '新局', `start.${key}`, `开局${labels[i]}`, units[i],
  [600, 2000, 30000][i], 0, 1_000_000));
add('军需与招募', '新交易', 'supply.troopsPerGold', '兑换 · 每金折合预备兵', '兵', 10, 1, 1000);
add('军需与招募', '新交易', 'supply.grainPerTroop', '兑换 · 每兵折合粮草（金粮汇率联动）', '粮', 10, 1, 1000);

add('武将与技能', '新局', 'growth.minCap', '带兵上限保底', '兵', 500, 1, 10000);
add('武将与技能', '新局', 'growth.baseCap', '带兵上限基础值', '兵', 50, 0, 10000);
add('武将与技能', '新局', 'growth.perLeadership', '带兵上限 · 每点统帅增加', '兵', 10, 0, 500);

add('经验与恢复', '新局', 'growth.exp', '升级所需经验基数', '经验', 100, 1, 10000);
add('经验与恢复', '新局', 'growth.power', '升级所需经验等级指数', '指数', 1, 0.01, 5, { integer: false });
add('经验与恢复', '新结算', 'xp.kill', '个人经验 · 每实杀一兵', '经验', 1, 0, 1000);
add('经验与恢复', '新结算', 'xp.heal', '个人经验 · 每有效治疗他人一兵', '经验', 1, 0, 1000);
add('经验与恢复', '新结算', 'xp.shared', '共享经验 · 个人所得额外入池', '%', 10, 0, 1000);
add('经验与恢复', '新结算', 'reward.supply', '战后补给 · 实杀转预备兵（最多补齐损兵）', '%', 10, 0, 100);
add('军需与招募', '新结算', 'reward.troopsPerGold', '首破 · 每金另得预备兵', '兵', 2, 0, 1000);
add('军需与招募', '新结算', 'reward.grainPerGold', '首破 · 每金另得粮草', '粮', 20, 0, 10000);

const gemLevels = Array.from({ length: 30 }, (_, i) => i + 1);
const kills = [
  ['normal', '击灭普通队', 1, 3, 8, 12, 1, 3, 0.3],
  ['elite', '击灭精英队', 8, 20, 65, 60, 3, 6, 10],
] as const;
function source(prefix: string, name: string, minGold: number, maxGold: number) {
  const param = (field: string, label: string, unit: string, value: number, min: number, max: number,
    extra: Pick<Param,'integer'|'pair'|'weightGroup'> = {}) =>
    add('掉落与装备', '新结算', `${prefix}.${field}`, `${name} · ${label}`, unit, value, min, max, extra);
  param('goldMin', '保底黄金下限', '金', minGold, 1, 100_000_000, {pair: prefix+'.gold'});
  param('goldMax', '保底黄金上限', '金', maxGold, 1, 100_000_000, {pair: prefix+'.gold'});
  gemKeys.forEach(k => param(`gem.${k}`, `${modNames[k]}宝石权重`, '份', 1, 0, 1000,
    {integer:false, weightGroup:prefix+'.gem'}));
  return param;
}
for (const [kind, label, lo, hi, gear, gem, low, high, ticket] of kills) {
  const prefix = `loot.${kind}`;
  const param = source(prefix, label, lo, hi);
  for (const [key, name, chance, unit] of [['gear','装备',gear,'件'],['gem','宝石',gem,'颗'],['ticket','保护券',ticket,'张']] as const) {
    param(key+'Chance', name+'独立概率', '%', chance, 0, 100, {integer:false});
    param(key+'Count', name+'命中数量', unit, 1, 1, 100);
  }
  param('gemMin', '宝石等级下限', '级', low, 1, gemLevels.length, {pair: prefix+'.level'});
  param('gemMax', '宝石等级上限', '级', high, 1, gemLevels.length, {pair: prefix+'.level'});
  gemLevels.forEach(g => param(`level.${g}`, `${g}级宝石权重`, '份', 1, 0, 1000,
    {integer:false, weightGroup:prefix+'.level'}));
}
const rewards = [
  [30,100,1], [80,800,2], [500,5000,3], [3000,30000,5], [20000,200000,8],
  [120000,1200000,12], [800000,8000000,20],
];
rewards.forEach(([lo, hi, draws], index) => {
  const tier = index + 1;
  const param = source(`reward.${tier}`, `${tier === 7 ? 'BOSS城' : tier+'级城'}首破`, lo, hi);
  param('draws', '装备抽数', '件', draws, 0, 1000);
  param('gems', '宝石数量', '颗', tier, 0, 1000);
  param('gemLevel', '宝石等级', '级', tier, 1, gemLevels.length);
});

export function levelPool(v: Values, prefix: string) {
  return gemLevels.filter(g => g >= v[prefix+'.gemMin'] && g <= v[prefix+'.gemMax']);
}
export function validateDomain(v: Values) {
  return kills.flatMap(([k, name]) => levelPool(v, `loot.${k}`).some(g => v[`loot.${k}.level.${g}`] > 0)
    ? [] : [`${name} · 宝石等级区间内至少一项权重须为正`]);
}
export function conditionalOdds(v: Values) {
  return kills.map(([k, name]) => {
    const pool = levelPool(v, `loot.${k}`);
    return `${name} · 命中宝石后：${oddsText(pool, pool.map(g => v[`loot.${k}.level.${g}`]))}（级，区间外 0%）`;
  });
}

export const economyDefaults: Values = Object.fromEntries(params.map(p => [p.key, p.value]));
