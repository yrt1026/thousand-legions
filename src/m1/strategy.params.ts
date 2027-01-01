import { SeededRNG } from '../engine/rng';
import type { Param, Values } from './params';
import { five, skillAt, templates, type HeroDef } from './roster';
import { troop, troopIds } from './troops';
import type { Campaign } from './types';
import type { CampaignCity } from './worldMap';

function parameter(id: string, label: string, value: number, unit = '%', max = 100, min = 0, when = '新战斗'): Param {
  return { key: `strategy.${id}`, label, group: '军略', value, unit, min, max, when };
}

function effect(id: string, label: string, value: number, unit?: string, max?: number, min?: number, when?: string) {
  return growing.has(id)
    ? parameter(id, `${id}·首级${label}`, value, unit, max ?? 1000, 1, '新局')
    : parameter(id, `${id}·${label}`, value, unit, max, min, when);
}

export const growing = new Set(['势如破竹','以逸待劳','围攻','身经百战','先声夺人','破釜沉舟','斩将','借力','夹击','取资','破关',
  '勇冠三军','运筹帷幄','铁壁铜墙','兵贵神速','韩信点兵']);
export const capped = new Set(['势如破竹','破釜沉舟']);
const effects = [
  effect('神行', '首次移动额外距离', 1, '格', 30),
  effect('势如破竹', '每格增伤', 5),
  effect('乘胜追击', '每队每战追击上限', 1, '次', 30),
  effect('以逸待劳', '原地直接增伤', 12),
  effect('固守', '开场兵力转盾比例', 5),
  effect('整军', '本轮损兵恢复比例', 15),
  effect('围攻', '跟进友军增伤', 12),
  effect('强弓', '远程普攻额外射程', 1, '格', 30),
  effect('妙手回春', '溢出治疗转盾比例', 50),
  effect('战利搜集', '首破额外掉落概率', 20, '%', 100, 0, '新结算'),
  effect('慧眼识珠', '首破装备提质概率', 15, '%', 100, 0, '新结算'),
  effect('身经百战', '个人战绩经验加成', 15, '%', 500),
  effect('先声夺人', '首次主动技能直伤加成', 20),
  effect('破釜沉舟', '每段损失增伤', 2),
  effect('斩将', '低兵力目标增伤', 20),
  effect('横扫', '普攻溅射比例', 25),
  effect('破阵', '移动普攻削弱比例', 15),
  effect('披坚', '首受远程普攻减伤', 30),
  effect('背水一战', '开场兵力转盾比例', 12),
  effect('借力', '反击或反弹增伤', 20),
  effect('避其锋芒', '连续受击减伤', 12),
  effect('护阵', '邻接友军范围技减伤', 15),
  effect('连射', '弱射触发概率', 25),
  effect('夹击', '近战普攻增伤', 15),
  effect('援护', '治疗友队后自疗比例', 20),
  effect('振奋', '受治后普攻增伤', 20),
  effect('策应', '多目标直伤后友军普攻增伤', 15),
  effect('轻装', '入场首轮节粮', 30),
  effect('休整', '新伤退恢复时长系数', 70, '%', 100, 1, '新伤退'),
  effect('取资', '首破强敌支城额外黄金', 100, '金', 10000),
  effect('破关', '首破更高威胁档额外预备兵', 150, '兵', 10000),
  effect('勇冠三军', '勇武加成', 10),
  effect('运筹帷幄', '智谋加成', 10),
  effect('铁壁铜墙', '坚韧加成', 10),
  effect('兵贵神速', '敏捷加成', 10),
  effect('韩信点兵', '统帅加成', 10),
];

export const strategyIds = effects.map(p => p.key.slice('strategy.'.length));
export const params: Param[] = [
  ...effects,
  ...Array.from(growing, id => ({ ...parameter(`${id}.exponent`, `${id}·递减指数（总值为首级值乘等级的此次数幂）`,
    0.5, '次幂', 1, 0, '新局'), integer: false })),
  ...strategyIds.map(id => ({ ...parameter(`${id}.weight`, `${id}·新抽选与刷新相对权重`, 1, '权重', 100, 0, '新抽选或刷新'),
    weightGroup: '军略抽选与刷新' })),
  parameter('势如破竹.cap', '势如破竹·首级增伤上限', 20, '%', 1000, 1, '新局'),
  parameter('破釜沉舟.step', '破釜沉舟·每段损失占开场兵力', 10, '%', 100, 1),
  parameter('破釜沉舟.cap', '破釜沉舟·首级增伤上限', 18, '%', 1000, 1, '新局'),
  parameter('斩将.threshold', '斩将·敌军兵力警戒线', 30),
  parameter('背水一战.threshold', '背水一战·己方兵力警戒线', 30),
  parameter('连射.damage', '连射·弱射基础伤害比例', 50),
  parameter('shieldCap', '临时护盾上限（固守、妙手回春、背水一战）', 25),
  parameter('shieldTurns', '临时护盾·生成后第几轮末失效', 1, '轮', 10, 1),
  parameter('战利搜集.count', '战利搜集·单次额外掉落件数', 1, '件', 5, 1, '新结算'),
  parameter('慧眼识珠.steps', '慧眼识珠·单次提升品质档数（红色封顶）', 1, '档', 5, 1, '新结算'),
  parameter('first', '首次发放军略所需首破城数', 1, '城', 1000, 1, '新局'),
  parameter('interval', '每次发放后所需新增首破城数再增加', 1, '城', 1000, 1, '新局'),
  parameter('grant', '每次发放待选次数', 1, '次', strategyIds.length, 1, '新局'),
  parameter('slots', '开轮候选格数', 3, '格', strategyIds.length, 1, '新抽选或刷新'),
  parameter('guaranteed', '开轮适用项保底格数（不足则自由抽）', 1, '格', strategyIds.length, 0, '新抽选或刷新'),
  parameter('refreshes', '每格免费刷新次数（开轮锁定）', 1, '次', strategyIds.length - 1, 0, '新抽选或刷新'),
];

export function validateDomain(v: Values): string[] {
  const errors = v['strategy.guaranteed'] > v['strategy.slots'] ? ['军略开轮保底格数不能超过候选格数'] : [];
  for (const id of growing) {
    const key = `strategy.${id}`, power = v[`${key}.exponent`];
    if (!(power > 0 && power < 1)) errors.push(`${id}·递减指数须大于 0 且小于 1，保证收益递增且边际递减`);
    if (v[key] <= 0 || (capped.has(id) && v[`${key}.cap`] <= 0)) errors.push(`${id}·首级收益与上限必须为正`);
  }
  return errors;
}

/** 主动技基础率还会叠加主属性和技能等级，并受上下界钳制。只判断是否可能发动。 */
export function canCast(v: Values, skill: HeroDef['skill']) {
  if (skill.values.proc === undefined) return true; // 条件必发，不读取概率技的上下界
  const proc = 'stage' in skill ? skill.values.proc : v[`skill.${skill.id}.proc`] ?? skill.values.proc;
  return v['combat.procMax'] !== 0 && (v['combat.procMin'] !== 0 || v['combat.procLevel'] !== 0
    || v['combat.procStat'] !== 0 || proc > 0);
}

/** 仁德取低，青囊相加。先取整再截断；相加式在仅缺一兵时最容易溢出。 */
export function canHeal(skill: HeroDef['skill'], stats: Pick<ReturnType<typeof five>,'leadership'|'intellect'>, overflow = false) {
  const { heal, healRate } = skill.values;
  if (skill.parts?.status === false) return false;
  if (skill.effect === 'convert') {
    const cap = Math.floor(stats.leadership * healRate / 100);
    // 比例项至少多出一整兵，且统帅上限还容得下这一兵。
    return overflow ? heal > 100 && cap > Math.ceil(100 / (heal - 100)) : heal > 0 && cap > 0;
  }
  if (skill.effect !== 'green_sac') return false;
  const extra = stats.intellect * healRate / 100;
  return overflow ? heal > 100 || Math.floor(heal / 100 + extra) > 1 : heal > 0 || extra >= 1;
}

export function innateCounter(skill: HeroDef['skill']) {
  switch (skill.effect) {
    case 'wall': return skill.values.toughnessRate > 0;
    case 'evil_guard': return skill.values.riposte > 0;
    case 'arrow_pull': return true;
    default: return false;
  }
}

/** 按主动技单次直击的目标上限判断，不把逐段索敌、额外打击或普攻附效算作同批命中。 */
export function activeTargets(v: Values, skill: HeroDef['skill']) {
  const { effect, values:n } = skill;
  if (effect === 'fire' || templates[effect].timing !== '主动' || !canCast(v,skill) || skill.parts?.attack === false) return 0;
  switch (effect) {
    case 'crescent': return Number(n.damage > 0) + (n.flankDamage > 0 ? 2*n.reach : 0);
    case 'alternate': return Math.max(Number(n.damage > 0), n.magic > 0 ? n.side ** 2 : 0);
    case 'hundred_paces': case 'chain_lightning': return n.damage > 0 ? n.targets : 0;
    case 'roar': case 'peerless': return n.damage > 0 ? n.side ** 2 - 1 : 0;
    default: return n.damage > 0 ? n.side ** 2 : 0;
  }
}

/** 百步按技能射程内存活序号抽取。只判断可能性，不预测走位。 */
function canTarget(s: Campaign, skill: HeroDef['skill'], needed: number, range: number) {
  if (activeTargets(s.rules,skill) < needed) return false;
  let required = needed;
  if (skill.effect === 'hundred_paces') {
    const slots = (2 * (range + skill.values.rangeBonus) + 1) ** 2 - 1;
    let hits = 0;
    for (required = 1; required <= slots; required++) {
      if (s.rules[`combat.target.${skill.effect}.${required}`] !== 0 && ++hits >= needed) break;
    }
    if (required > slots) return false;
  }
  return Object.values(s.cities).some(city => {
    if (city.firstCleared || city.owner === 'player') return false;
    if (!city.garrisonUnits.length) return (city.guards?.teams ?? 0) >= required;
    let alive = 0;
    for (const team of city.garrisonUnits) if (team.count > 0 && ++alive >= required) return true;
    return false;
  });
}

/** 保底只看已招者的自带能力；未招者仅在说明中按首档列示。 */
export function innateSkill(s: Campaign, id: string) {
  const g = s.heroes[id], d = s.roster[g?.templateId ?? id];
  const stats = g?.stats ? { ...g.stats, leadership:g.leadership } : five(d,g?.level ?? 1,s.rules);
  return { ...skillAt(d,g?.level ?? 1,s.rules,stats), stats };
}

/** 仅筛保底，不限待命或当前配兵；护阵和不能溢出的妙手仍在自由池。 */
export function suitable(s: Campaign, id: string): boolean {
  if (id === '护阵') return false; // 守军无范围技能
  return Object.keys(s.heroes).some(hero => {
    const skill = innateSkill(s,hero);
    const allowed = troopIds.map(key => troop(key, s.rules))
      .filter(t => skill.troop === 'all' || skill.troop === t.category);
    if (!allowed.length) return false;
    switch (id) {
      case '横扫': case '夹击': return allowed.some(t => t.gridRange === 1);
      case '强弓': case '连射': return allowed.some(t => t.gridRange > 1);
      case '借力': return innateCounter(skill);
      case '妙手回春': case '援护': case '振奋':
        return canHeal(skill,skill.stats,id === '妙手回春');
      case '先声夺人': case '策应':
        return canTarget(s,skill,id === '策应' ? (s.rules['strategy.策应.min'] ?? 2) : 1,
          Math.max(...allowed.map(t => t.gridRange)));
      default: return true;
    }
  });
}

const weight = (v: Values, id: string) => v[`strategy.${id}.weight`] ?? 1;

/** 发放、新抽选、刷新、调试预览共用一个合格池；已展示项不追溯。 */
export function strategyPool(s: Campaign, clearing?: CampaignCity) {
  const cities = Object.values(s.cities);
  const taken = (c: CampaignCity) => c.firstCleared || c.id === clearing?.id;
  const highest = Math.max(0, ...cities.filter(c => c.id !== 'home' && taken(c)).map(c => c.tier));
  const left = cities.filter(c => c.id !== 'home' && !taken(c));
  return strategyIds.filter(id => weight(s.rules,id) > 0 && (growing.has(id) || !s.strategy.chosen.includes(id))
    && (id !== '取资' || left.some(c => c.id !== 'LY' && c.strong))
    && (id !== '破关' || left.some(c => c.tier > highest)));
}

export function unseen(s: Campaign) {
  return strategyPool(s).filter(id => !s.strategy.seen.includes(id));
}

const total = (v: Values, pool: string[]) => pool.reduce((n,id) => n + weight(v,id), 0);

export function drawStrategy(v: Values, pool: string[], rng: SeededRNG) {
  let roll = rng.next() * total(v,pool);
  for (const id of pool) {
    roll -= weight(v,id);
    if (roll < 0) return id;
  }
  throw new Error('军略候选为空');
}

/** 只推进传入的随机流。预览按相同抽取顺序展示逐抽条件概率，而非打乱后的卡位概率。 */
export function rollOffers(s: Campaign, rng: SeededRNG, observe?: (label: string, pool: string[]) => void) {
  const pool = strategyPool(s);
  const cards: string[] = [];
  while (cards.length < (s.rules['strategy.slots'] ?? 3) && pool.length) {
    const guarantee = cards.length < (s.rules['strategy.guaranteed'] ?? 1) ? pool.filter(id => suitable(s,id)) : [];
    const choices = guarantee.length ? guarantee : pool;
    observe?.(`第 ${cards.length + 1} 抽·${guarantee.length ? '保底' : '自由'}`, choices);
    const card = drawStrategy(s.rules,choices,rng);
    cards.push(card);
    pool.splice(pool.indexOf(card),1);
  }
  return rng.shuffle(cards);
}

export function refreshLeft(s: Campaign, i: number) {
  const { round, refreshed } = s.strategy;
  if (!round) return refreshed[i] === false ? 1 : 0;
  return round.limit - round.order.filter(index => index === i).length;
}

export function conditionalOdds(v: Values, s?: Campaign): string[] {
  const rows: string[] = [];
  function show(label: string, pool: string[]) {
    const sum = total(v,pool);
    const odds = sum > 0 ? pool.map(id => `${id} ${+(100 * weight(v,id) / sum).toFixed(3)}%`).join('、') : '无正权重候选';
    rows.push(`军略·${label}：${odds}`);
  }
  show('基础分布', strategyIds);
  if (!s) return [...rows, '军略·局内按已招武将的技能与可选兵种保底，排除已选唯一项、同轮已见、地图条件失效和零权重项后逐抽归一。数值项可重复，等级不改变权重。'];
  const preview = { ...s, rules: v };
  if (s.strategy.options.length) {
    rows.push('军略·已展示不重抽，刷新无保底，排除本轮全部已见项。');
    if (s.strategy.options.every((_,i) => !refreshLeft(s,i))) rows.push('军略·本轮刷新次数已用尽');
    else show('刷新实际条件概率', unseen(preview));
  } else {
    rows.push('军略·按当前进度预览实际条件概率：排除已选唯一项和失效地图条件，数值项每轮只占一席，逐抽移除已抽项，最后打乱展示。');
    if (!rollOffers(preview,SeededRNG.fromState(s.strategy.drawRng),show).length) rows.push('军略·合格池已空，停止发放');
  }
  return rows;
}
