import type { FourStats, GeneralClass, TroopTypeId } from '../types/config';
import type { Param, Values } from './params';
import { growthDefaults, skillPrefix, valuePrefix } from './growth.params.ts';
import manifest from '../../public/assets/manifest.json' with { type: 'json' };
import data from './roster.json' with { type: 'json' };

export type Grade = '蓝' | '紫' | '橙' | '红';
export type Effect =
  'heaven_thunder' | 'peerless' | 'crescent' | 'wall' | 'retaliation' | 'seize' |
  'roar' | 'inferno' | 'convert' | 'cavalry_charge' | 'raid' | 'alternate' |
  'legacy' | 'chain_lightning' | 'poison' | 'evil_guard' | 'balance' | 'blaze' |
  'discord' | 'hundred_paces' | 'long_shot' | 'last_stand' | 'arrow_pull' | 'ambush' |
  'crossing' | 'green_sac' | 'thunder_centers' | 'charge' | 'hold' | 'fire';
type Axis = typeof axes[number];
type Stats = Record<Axis, number>;
type Scaling = { stat: Axis } & ({ perPoint: number } | { first: number; factor: number; step: number; cap?: number });
type Breakthrough = { base: number; count: number; step: number; cap?: number; next?: { gate: number; value: number } };
export type SkillStage = {
  level: number; values: Values; scaling?: Record<string, Scaling>;
  troop?: GeneralClass; timing?: string; condition?: string; target?: string; shape?: string;
};
export type HeroDef = {
  id: string; name: string; era: string; portrait: string; grade?: Grade; weights: number[];
  // 旧引擎可单独构造技能；进入名册时 core 必填，不由权重或推荐兵种推导。
  core?: keyof typeof cores; tavern?: boolean; prep?: boolean;
  // 首档保留旧 values 接口；stages 仅存后续完整档，避免首档有两个真源。
  skill: Omit<SkillStage, 'level'> & { id: string; name: string; effect: Effect; troop: GeneralClass;
    level?: number; stages?: SkillStage[];
    parts?: Partial<Record<'target'|'move'|'attack'|'status'|'growth'|'budget',boolean>> };
};
export type Roster = Record<string, HeroDef>;
const axes = ['bravery','intellect','toughness','agility','leadership'] as const;
const axisLabels = ['勇武','智谋','坚韧','敏捷','统帅'];
const cores = {
  bravery:['bravery'], intellect:['intellect'], toughness:['toughness'], agility:['agility'], leadership:['leadership'],
  'bravery+agility':['bravery','agility'], 'bravery+toughness':['bravery','toughness'],
} as const;
export const coreChoices = Object.keys(cores);
export function coreAxes(d: HeroDef): readonly Axis[] {
  if (!d.core || !Object.hasOwn(cores,d.core)) throw Error(`${d.id}：核心属性无效`);
  return cores[d.core];
}
export const coreName = (d: HeroDef) => coreAxes(d).map(k => axisLabels[axes.indexOf(k)]).join('＋');
const troops = { infantry: '步兵', cavalry: '骑兵', archer: '弓兵', all: '全兵种' };
const maxWeight = 10000;
const fields = {
  proc:['基础发动率',0,100,'%'], targets:['目标上限',1,10000,'队'], damage:['攻击值倍率',0,1000,'%'],
  stun:['眩晕概率',0,100,'%'], stunTurns:['眩晕持续',1,100,'次行动'],
  shred:['降攻',0,100,'%'], turns:['持续',1,100,'轮'], heal:['缺失兵力治疗比例',0,300,'%'],
  healRate:['治疗系数',0,1000,'%'], shield:['护盾系数',0,1000,'%'], riposte:['额外反击率',0,100,'%'],
  toughnessRate:['坚韧系数',0,500,'%'], leadershipRate:['普攻额外统帅系数',0,500,'%'],
  agilityRate:['普攻额外敏捷系数',0,500,'%'], segments:['连击（含首击）',1,10000,'段'],
  movedSegments:['后续移动连击',1,10000,'段'], pursuit:['主动直伤灭队追击概率',0,100,'%'],
  rangeBonus:['射程加成',0,10000,'格'], reach:['延伸距离',1,10000,'格'],
  growthBase:['永久成长 · 首点所需敌军实损',1,Number.MAX_SAFE_INTEGER,'兵'],
  growthStep:['永久成长 · 每获一点后需求递增',1,Number.MAX_SAFE_INTEGER,'兵'],
  distance:['最低曼哈顿距离',0,30,'格'], threshold:['入场兵力比例上限',0,100,'%'],
  side:['方形边长',1,9999,'格'], maxSide:['最大方形边长',1,9999,'格'], center:['原格存活目标额外增伤',0,1000,'%'],
  roundLimit:['每轮上限（0 不限）',0,1000000,'次'], battleLimit:['每战上限（0 不限）',0,1000000,'次'],
  budget:['每战追击预算',1,10000,'次'], magic:['智谋倍率',0,1000,'%'], moveRate:['每格移动加攻',0,1000,'%'],
  movedDamage:['移动后加攻',0,1000,'%'], flankDamage:['次目标倍率',0,1000,'%'], flankRate:['次目标坚韧系数',0,500,'%'],
} as const;
type Field = keyof typeof fields;
function template(troop: GeneralClass, timing: string, condition: string, target: string, shape: string, fields: Field[], scalable: Field[]) {
  const optional: Field[] = fields.includes('proc') ? ['roundLimit','battleLimit'] : [];
  return { troop, timing, condition, target, shape, fields, optional, scalable };
}
// 火攻仅保留旧测试的类型，不是可录入的技能。
export const templates: Record<Exclude<Effect,'fire'>,ReturnType<typeof template>> = {
  heaven_thunder: template('archer','主动','射程内有敌','目标周围敌军','方形',
    ['proc','damage','side','stun','stunTurns'],['side','stun']),
  peerless: template('cavalry','主动','普通移动前突进','落点周围敌军','方形',
    ['proc','damage','side','growthBase','growthStep'],['side']),
  crescent: template('cavalry','主动','射程内有敌','目标及两侧敌军','横列',
    ['proc','damage','flankDamage','reach'],['reach']),
  wall: template('infantry','受击','受敌方普攻或主动直击命中','伤害来源','单体',
    ['toughnessRate'],[]),
  retaliation: template('archer','主动','每轮首次主动行动','全场兵力最多敌军及周围敌军','方形',
    ['damage','side','shred','turns'],['side']),
  seize: template('cavalry','普攻','主动普攻或本人造成敌军实损','射程内敌军','连击',
    ['agilityRate','segments','pursuit','growthBase','growthStep'],['segments']),
  roar: template('infantry','主动','射程内有敌','自身周围敌军','方形',
    ['proc','damage','side','shred','turns'],['side','damage']),
  inferno: template('all','普攻反应结清后','本人主动普攻实际损兵且本人存活','原受击格为中心的方形敌队（原目标另增伤）','方形',
    ['proc','damage','side','center'],['side']),
  convert: template('infantry','主动行动后','每轮首次主动行动结清反应且存活','全场兵力比例最低的伤员，无伤改护盾','多目标',
    ['leadershipRate','growthBase','growthStep','targets','heal','healRate','shield'],['targets']),
  cavalry_charge: template('cavalry','普攻','主动普攻，移动增伤','主目标及后方敌军','纵列',
    ['moveRate','damage','reach'],['reach']),
  raid: template('cavalry','普攻','每轮首次主动普攻','主目标及射程内另选敏捷最高敌军','多目标',
    ['targets','damage','shred','turns'],['targets']),
  alternate: template('cavalry','主动','有目标时物理、智谋交替','射程内敌军或目标周围敌军','连击或方形',
    ['segments','damage','magic','side'],['segments','side']),
  legacy: template('archer','主动行动前','本轮其他友军首次遭敌方直击实损后','伤害来源及兵力最多敌军','多目标',
    ['damage','targets'],[]),
  chain_lightning: template('archer','主动','射程内有敌','从首目标逐跳选择未选敌军','连锁',
    ['proc','targets','damage'],['targets']),
  poison: template('archer','普攻后','主动普攻命中','受击格周围敌军','方形',
    ['side','damage','turns'],['side']),
  evil_guard: template('infantry','受击','直接命中且存活','攻击者及周围敌军','方形',
    ['riposte','toughnessRate','flankDamage','side'],['side']),
  balance: template('infantry','普攻前','每轮首次主动普攻','自身及射程内最低兵力比例友军','多目标',
    ['targets','shield','leadershipRate'],['targets']),
  blaze: template('archer','普攻后','每轮首次主动普攻造成实损','受击格周围固定火场','方形',
    ['side','damage','turns'],['side']),
  discord: template('archer','普攻后','每轮首次主动普攻命中','原目标周围的其他敌军','方形',
    ['targets','side','damage','magic'],['targets']),
  hundred_paces: template('archer','主动','射程内有敌','射程内随机敌军','射程内随机',
    ['proc','damage','targets','rangeBonus'],['targets','rangeBonus']),
  long_shot: template('archer','普攻','每次主动普攻','射程内敌军，远距加攻','连击',
    ['segments','distance','damage','rangeBonus'],['rangeBonus','damage']),
  last_stand: template('infantry','普攻与受击','低兵力时范围普攻，首次降至门槛时获盾','自身及周围敌军','方形',
    ['toughnessRate','threshold','damage','side','shield'],['side']),
  arrow_pull: template('infantry','受击','直接命中','攻击者及周围敌军','方形',
    ['toughnessRate','threshold','side','maxSide'],[]),
  ambush: template('cavalry','普攻','每战首次有目标或后续移动后主动普攻','射程内敌军','连击',
    ['segments','movedSegments'],['segments']),
  crossing: template('infantry','普攻','每战前几次主动普攻追加目标并降防','主目标及射程内其他敌军','多目标',
    ['battleLimit','targets','leadershipRate','shred','turns'],['targets']),
  green_sac: template('all','普攻反应结清后','每轮首次主动普攻反应结清且存活','自身周围全体友军，无伤改自身护盾','方形',
    ['side','heal','healRate','shield'],['side']),
  thunder_centers: template('archer','普攻后','每轮首次主动普攻','射程内兵力最多的不同格敌军及周围敌军','多中心方形',
    ['side','targets','damage'],['targets']),
  charge: template('cavalry','普攻','主动普攻加攻，直接击灭可追击','原目标','单体',
    ['damage','movedDamage','budget'],['damage','movedDamage','budget']),
  hold: template('infantry','普攻','每次主动普攻','主目标及周围敌军','方形',
    ['side','damage','toughnessRate','flankDamage','flankRate','shred','turns'],['side']),
} satisfies Record<Exclude<Effect,'fire'>, ReturnType<typeof template>>;

export function field(effect: Effect, key: Field): readonly [string,number,number,string] {
  const [label,min,max,unit] = fields[key];
  if (effect === 'arrow_pull' && key === 'threshold') return ['扩圈每档损兵比例',1,max,unit];
  if (effect === 'crossing' && key === 'battleLimit') return ['多目标普攻次数',1,max,unit];
  if (key === 'shred' && ['hold','crossing'].includes(effect)) return ['降防',min,max,unit];
  if (key === 'damage') {
    if (['heaven_thunder','retaliation','inferno','legacy','chain_lightning','poison','blaze','thunder_centers'].includes(effect)) return ['智谋倍率',min,max,unit];
    if (effect === 'long_shot') return ['远距加攻',min,max,unit];
    if (effect === 'charge') return ['未移动加攻',min,max,unit];
  }
  if (key === 'targets' && ['balance','raid','crossing','discord'].includes(effect)) return ['额外目标上限',min,max,unit];
  if (key === 'targets' && effect === 'thunder_centers') return ['雷心数量',min,max,'处'];
  if (key === 'reach') return [effect === 'crescent' ? '每侧长度' : '后方长度',min,max,unit];
  return [label,min,max,unit];
}

const record = (x: unknown) => !!x && typeof x === 'object' && !Array.isArray(x);
const text = (x: unknown) => typeof x === 'string' && !!x && x === x.trim() && !/[\x00-\x1f\x7f]/.test(x);
const validId = (x: string) => text(x) && /^[A-Za-z][A-Za-z0-9_-]*$/.test(x) && !(x in Object.prototype);
const stageFields = ['level','values','scaling','troop','timing','condition','target','shape'];
// 与修改器共用数值契约，百分比按百分点相加；尺寸、队数、持续等离散量保留整数。
function scaleFields(key: Field, scale: Scaling) {
  const unit = fields[key][3] === '%' ? '百分点' : fields[key][3];
  const integer = unit !== '百分点';
  if ('perPoint' in scale) return [
    { key:'perPoint', label:'每点增加', value:scale.perPoint, min:0, max:10000, unit, integer },
  ];
  return [
    { key:'first', label:'首次门槛', value:scale.first, min:1, max:Number.MAX_SAFE_INTEGER, unit:'点', integer:true },
    { key:'factor', label:'后续门槛倍率', value:scale.factor, min:1.000001, max:10000, unit:'倍', integer:false },
    { key:'step', label:'每次突破增加', value:scale.step, min:integer ? 1 : 0.000001, max:key === 'stun' ? 100 : 10000, unit, integer },
    ...(key === 'stun' ? [{ key:'cap', label:'突破上限', value:scale.cap!, min:0, max:100, unit:'%', integer:true }] : []),
  ];
}

function checkStages(s: HeroDef['skill'], fail: (msg: string) => void) {
  if (s.effect === 'fire') { fail(`不支持的技能效果 ${s.effect}`); return; }
  const t = templates[s.effect];
  if (s.level !== undefined && s.level !== 1) fail('首档须为 1 级');
  if (s.stages !== undefined && !Array.isArray(s.stages)) fail('stages 须为后续档数组');
  const rows = [s, ...(Array.isArray(s.stages) ? s.stages : [])];
  let prev = 1;
  rows.forEach((row,i) => {
    const error = (msg: string) => fail(`第 ${i+1} 档：${msg}`);
    if (!record(row)) return error('须为技能档对象');
    if (i) {
      for (const key of Object.keys(row)) if (!stageFields.includes(key)) error(`不支持的字段 ${key}`);
      if (!Number.isSafeInteger(row.level) || row.level! <= prev) error('进入等级须为严格递增的正整数');
      else prev = row.level!;
    }
    for (const k of ['troop','timing','condition','target','shape'] as const) {
      if ((!i && k === 'troop' || Object.hasOwn(row,k)) && row[k] !== t[k]) error(`不支持的技能组合：${k} 应为 ${t[k]}`);
    }
    if (!record(row.values)) return error('技能数值须为对象');
    const keys = [...t.fields,...t.optional];
    for (const k of keys) {
      if (!t.fields.includes(k) && !Object.hasOwn(row.values,k)) continue;
      const [label,min,max,unit] = field(s.effect,k), n = row.values[k];
      if (!Number.isSafeInteger(n) || n < min || n > max) error(`${label}（${k}）须为 ${min}～${max}${unit} 的整数`);
      if ((k === 'side' || k === 'maxSide') && Number.isSafeInteger(n) && n % 2 === 0) error('方形边长须为正奇数');
    }
    if (row.values.maxSide < row.values.side) error('最大边长不得小于初始边长');
    for (const k of Object.keys(row.values)) if (!keys.includes(k as Field)) error(`不支持的技能数值 ${k}`);
    if (row.scaling === undefined) return;
    if (!record(row.scaling)) return error('scaling 须为属性加成对象');
    for (const [key, scale] of Object.entries(row.scaling)) {
      const k = key as Field;
      if (!t.scalable.includes(k)) { error(`不支持的加成字段 ${k}`); continue; }
      if (!record(scale)) { error(`${k} 须为线性或突破式对象`); continue; }
      if (!axes.includes(scale.stat)) error(`${k}.stat 须指定一项五维`);
      if (k === 'side' && 'perPoint' in scale) error('方形边长仅支持突破式增长');
      if (k === 'stun') {
        if ('perPoint' in scale || scale.stat !== 'intellect') error('眩晕概率仅支持带上限的智谋突破');
        else if (scale.cap! < row.values.stun) error('眩晕概率基础值不能超过突破上限');
      }
      const options = scaleFields(k,scale);
      for (const attr of Object.keys(scale)) {
        if (attr !== 'stat' && !options.some(p => p.key === attr)) error(`${k} 不支持的加成字段 ${attr}`);
      }
      for (const p of options) {
        if (k === 'side' && p.key === 'step' && Number.isSafeInteger(p.value) && p.value % 2 !== 0) error('方形边长突破须按偶数增量');
        if (!Number.isFinite(p.value) || (p.integer && !Number.isSafeInteger(p.value)) || p.value < p.min || p.value > p.max) {
          error(`${k}.${p.key}（${p.label}）须为 ${p.min}～${p.max}${p.unit}${p.integer ? '的整数' : ''}`);
        }
      }
    }
  });
}

export function validateRoster(r: Roster): string[] {
  if (!record(r)) return ['名册必须是编号对应的对象'];
  const errors: string[] = [];
  const ids = new Set<string>(), skillIds = new Set<string>(), names = new Set<string>();
  for (const [key,d] of Object.entries(r)) {
    const fail = (msg: string) => errors.push(`${key}：${msg}`);
    const checkKeys = (row: object, allowed: string[]) => {
      for (const field of Object.keys(row)) if (!allowed.includes(field)) fail(`不支持的字段 ${field}`);
    };
    if (!record(d)) { fail('武将必须是对象'); continue; }
    checkKeys(d,['id','name','era','portrait','core','weights','skill','tavern']);
    if (typeof d.core !== 'string' || !Object.hasOwn(cores,d.core)) fail(`核心属性 core 须指定 ${coreChoices.join('、')} 之一`);
    if (Object.hasOwn(d,'tavern') && d.tavern !== true) fail('武将须可在酒馆招募');
    if (d.id === 'G18' || d.id === 'G30') fail('已移除的武将编号');
    if (!validId(d.id) || d.id !== key) fail('武将编号非法或与键不符');
    if (ids.has(d.id)) fail(`重复编号 ${d.id}`);
    ids.add(d.id);
    if (!text(d.name)) fail('显示名非法');
    if (!text(d.era)) fail('时代非法');
    if (!text(d.portrait) || !Object.hasOwn(manifest.files,d.portrait) ||
        !(manifest.files as Record<string,string>)[d.portrait].startsWith('/assets/generals/')) fail('头像资源不存在');
    if (!Array.isArray(d.weights) || d.weights.length !== axes.length) fail('五维权重须有五项');
    axes.forEach((_,i) => {
      const w = d.weights?.[i];
      if (!Number.isSafeInteger(w) || w < 1 || w > maxWeight) fail(`${axisLabels[i]}权重应为 1～${maxWeight} 的正整数`);
    });
    const s = d.skill;
    if (!record(s)) { fail('须有且只有一个技能对象'); continue; }
    checkKeys(s,['id','name','effect','stages','parts',...stageFields]);
    if (s.parts !== undefined) {
      if (!record(s.parts)) fail('技能组件开关须为对象');
      else {
        checkKeys(s.parts,['target','move','attack','status','growth','budget']);
        if (Object.values(s.parts).some(x => typeof x !== 'boolean')) fail('技能组件开关须为布尔值');
      }
    }
    if (!validId(s.id)) fail('技能编号非法');
    if (!text(s.name)) fail('技能名非法');
    if (skillIds.has(s.id)) fail(`重复技能编号 ${s.id}`);
    if (names.has(s.name)) fail(`重复独有技能 ${s.name}`);
    skillIds.add(s.id); names.add(s.name);
    if (!text(s.effect) || !Object.hasOwn(templates,s.effect)) { fail('不支持的技能效果'); continue; }
    checkStages(s, fail);
  }
  if (!ids.size) errors.push('名册不能为空');
  return errors;
}

export function readRoster(rows: unknown): Roster {
  if (!Array.isArray(rows)) throw Error('名册须为数组');
  const roster: Roster = {}, errors: string[] = [];
  // 数组逐项保留重复项直至校验，不能先按编号去重覆盖旧记录。
  rows.forEach((d,i) => {
    const id = d?.id;
    const key = validId(id) && !Object.hasOwn(roster,id) ? id : `#${i + 1}`;
    roster[key] = d;
  });
  errors.push(...validateRoster(roster));
  if (errors.length) throw Error(errors.join('\n'));
  return roster;
}
export const ROSTER: Roster = readRoster(data);

export function isM78(v?: Values): boolean {
  return !!v && (Object.hasOwn(v,'growth.base') || Object.hasOwn(v,'skill.G09.growthBase'));
}

const axisLabel = (key: Axis) => axisLabels[axes.indexOf(key)];

// 倍率接近 1 时不能逐档循环；用实际门槛修正对数在整次幂位置的舍入误差。
function tierCount(n: number, first: number, factor: number) {
  if (n < first) return 0;
  const count = Math.floor(Math.log(n/first) / Math.log(factor)) + 1;
  if (first * factor ** (count-1) > n) return count-1;
  return first * factor ** count <= n ? count+1 : count;
}

/** 仅依赖本次战斗的名册、参数与最终五维，绝不回查新局数据或写回原档。 */
export function skillAt(d: HeroDef, level: number, v: Values, stats: Stats): HeroDef['skill'] & {
  stage: number; next?: string; breakthroughs: Record<string,Breakthrough>;
} {
  const skill = d.skill;
  let stage = 1, row: HeroDef['skill'] | SkillStage = skill;
  for (const item of skill.stages ?? []) {
    if (level < (v[skillPrefix(skill.id, stage+1)+'level'] ?? item.level)) break;
    row = item;
    stage++;
  }
  const prefix = skillPrefix(skill.id,stage);
  if (skill.effect === 'fire') throw new Error('不支持的技能效果 fire');
  const t = templates[skill.effect];
  const values: Values = { ...row.values };
  for (const k of t.optional) values[k] ??= 0;
  for (const k in values) values[k] = v[valuePrefix(d,stage,k)+k] ?? values[k];
  if (values.agilityRate !== undefined) values.attackBonus = stats.agility * values.agilityRate / 100;
  if (values.leadershipRate !== undefined) values.attackBonus = stats.leadership * values.leadershipRate / 100;
  const scaling = row.scaling && { ...row.scaling };
  const next: string[] = [];
  const breakthroughs: Record<string,Breakthrough> = {};
  for (const [key, scale] of Object.entries(scaling ?? {})) {
    const source = valuePrefix(d,stage,key);
    const n = stats[scale.stat], keyPrefix = `${source}${key}.`;
    if ('perPoint' in scale) {
      const perPoint = v[keyPrefix+'perPoint'] ?? scale.perPoint;
      scaling![key] = { ...scale, perPoint };
      values[key] += n * perPoint;
    } else {
      const first = v[keyPrefix+'first'] ?? scale.first;
      const factor = v[keyPrefix+'factor'] ?? scale.factor, step = v[keyPrefix+'step'] ?? scale.step;
      const cap = key === 'stun' ? v[keyPrefix+'cap'] ?? scale.cap : undefined;
      scaling![key] = { ...scale, first, factor, step, ...(cap === undefined ? {} : {cap}) };
      const base = values[key], count = tierCount(n,first,factor);
      const total = (tiers: number) => Math.min(cap ?? Infinity,base + tiers*step);
      values[key] = total(count);
      const info: Breakthrough = { base, count, step, cap };
      breakthroughs[key] = info;
      if (values[key] === cap) {
        info.count = Math.ceil((cap-base)/step);
        continue;
      }
      // 门槛向上取整后可能一次越过多档，末档也可能仅剩部分收益。
      const gate = Math.ceil(first * factor ** count);
      if (!Number.isSafeInteger(gate) || gate <= n) continue;
      const value = total(tierCount(gate,first,factor));
      if (value <= values[key]) continue;
      info.next = { gate, value };
      const [label,,,unit] = field(skill.effect,key as Field);
      next.push(`${axisLabel(scale.stat)}达 ${gate}（还差 ${gate-n}），${key === 'side' ? '边长' : label} +${display(value-values[key])}${unit === '%' ? ' 个百分点' : unit}`);
    }
  }
  if (values.side !== undefined) values.radius = (values.side-1)/2;
  const { timing,condition,target,shape } = t;
  return { ...skill, timing, condition, target, shape,
    level:stage === 1 ? 1 : v[prefix+'level'] ?? row.level,
    scaling, values, stage, breakthroughs, next: next.join('；') || undefined };
}

export type SkillParam = Param & { hidden?: boolean };
export function heroParams(r: Roster): SkillParam[] {
  const result: SkillParam[] = [];
  const common = { group: '武将与技能', integer: true };
  function addScale(prefix: string, caption: string, k: Field, title: string, scale: Scaling, pair?: string) {
    for (const p of scaleFields(k,scale)) {
      result.push({ ...common, ...p, key:`${prefix}${k}.${p.key}`,
        pair:p.key === 'cap' ? pair : undefined,
        label:p.key === 'cap' ? `${caption}眩晕概率上限` : `${caption}${title} · ${axisLabel(scale.stat)}${p.label}`,
        when:p.key === 'first' || p.key === 'factor' ? '新局' : '新战斗' });
    }
  }
  for (const d of Object.values(r)) {
    axes.forEach((key,i) => result.push({ ...common, key: `hero.${d.id}.weight.${key}`,
      label: `${d.name} · ${axisLabels[i]}权重`, value: d.weights[i], min: 1, max: maxWeight, unit: '权重', when: '新局' }));
    const s = d.skill;
    if (s.effect === 'fire') throw new Error(`不支持的技能效果 ${s.effect}`);
    const t = templates[s.effect];
    [s,...(s.stages ?? [])].forEach((row,i) => {
      const prefix = skillPrefix(s.id,i+1), caption = `${d.name}·${s.name} 第 ${i+1} 档 · `;
      if (i) result.push({ ...common, key:prefix+'level', label:caption+'进入等级', value:row.level!,
        min:2, max:Number.MAX_SAFE_INTEGER, unit:'级', when:'新局' });
      for (const k of [...t.fields,...t.optional]) {
        const [title,min,max,unit] = field(s.effect,k);
        const scale = row.scaling?.[k], source = valuePrefix(d,i+1,k);
        const pair = k === 'stun' && scale ? `${source}stun` : undefined;
        result.push({ ...common, key:source+k, label:caption+title, pair,
          value:row.values[k] ?? 0, min, max, unit, when:'新战斗' });
        if (scale) addScale(source,caption,k,title,scale,pair);
      }
    });
  }
  return result;
}

export function five(d: HeroDef, level: number, v: Values): FourStats & { leadership: number } {
  const base = 'growth.base', gain = 'growth.gain';
  const total = (v[base] ?? growthDefaults[base]) + (level - 1) * (v[gain] ?? growthDefaults[gain]);
  const weights = axes.map((key,i) => v[`hero.${d.id}.weight.${key}`] ?? d.weights[i]);
  const sum = weights.reduce((a,b) => a+b,0);
  // 先分整份，再按余量分配；高等级时直接乘权重会先失去整数精度，打乱余点次序。
  const rest = total % sum, batches = (total-rest) / sum;
  const points = weights.map(w => batches*w + Math.floor(rest*w/sum));
  const extra = total - points.reduce((a,b) => a+b,0);
  weights.map((w,i) => ({ i, remainder: rest*w%sum }))
    .sort((a,b) => b.remainder - a.remainder || a.i - b.i).slice(0,extra).forEach(({i}) => points[i]++);
  const [bravery,intellect,toughness,agility,leadership] = points;
  return { bravery,intellect,toughness,agility,leadership };
}

export function recommend(d: HeroDef, stats: FourStats, v: Values): { troop: TroopTypeId; reason: string } {
  const limit = d.skill.troop;
  const name = d.skill.name;
  if (limit !== 'all') return { troop: `${limit}_1`, reason: `${name}仅限${troops[limit]}，技能优先` };
  const cav = stats.bravery*v['recommend.cavalry.bravery'] + stats.agility*v['recommend.cavalry.agility'];
  const inf = stats.toughness*v['recommend.infantry.toughness'];
  const bow = Math.max(stats.bravery*v['recommend.archer.bravery'],stats.intellect*v['recommend.archer.intellect']);
  const best = cav >= inf && cav >= bow ? 'cavalry' : inf >= bow ? 'infantry' : 'archer';
  return { troop: `${best}_1`, reason: `推荐分：骑 ${cav/100}、步 ${inf/100}、弓 ${bow/100}（同分依此次序）` };
}

const display = (n: number) => Number.isSafeInteger(n) ? n : Number(n.toPrecision(14));

type Skill = ReturnType<typeof skillAt>;
const square = (side: number) => `${side}×${side}`;
export const primary: Partial<Record<Effect,Axis>> = {
  heaven_thunder:'intellect', peerless:'agility', crescent:'bravery', roar:'toughness',
  chain_lightning:'intellect', hundred_paces:'bravery',
};

// 面板、酒馆和录入工具只解释已求出的档位；试调门槛也从同一份快照读取。
export function progression(s: Skill, stats: Stats) {
  return Object.entries(s.scaling ?? {}).map(([key,scale]) => {
    const [label,,,unit] = field(s.effect,key as Field);
    const axis = scale.stat, name = axisLabel(axis), value = stats[axis];
    const delta = unit === '%' ? ' 个百分点' : ` ${unit}`;
    const format = (n: number) => key === 'side' ? square(n) : `${label} ${display(n)}${unit === '%' ? '' : ' '}${unit}`;
    if ('perPoint' in scale) return { axis, key, text:`${format(s.values[key])}，含${name} ${value} × ${scale.perPoint}${delta}。` };
    const { base,count,step,cap,next } = s.breakthroughs[key];
    const gates = [0,1,2].map(i => Math.ceil(scale.first * scale.factor ** i)).join('/');
    const limit = cap === undefined ? '' : `，${s.values[key] === cap ? '已达上限' : '上限'} ${cap}%`;
    const target = next ? ` / ${next.gate}，达标后 ${format(next.value)}` : '';
    return { axis, key, text:`${format(s.values[key])} · 前三档 ${gates}，后续 ×${scale.factor}。` +
      `属性突破：${name} ${value}${target}；基础 ${base}${unit}，已突破 ${count} 档，每档 +${step}${delta}${limit}。` };
  });
}

export function levelNote(d: HeroDef, s: Skill, stats: Stats, level: number, v: Values) {
  const later = d.skill.stages?.[s.stage-1];
  if (!later) return '';
  const at = v[skillPrefix(s.id,s.stage+1)+'level'] ?? later.level;
  if (s.effect === 'fire') throw new Error(`不支持的技能效果 ${s.effect}`);
  const next = skillAt(d,at,v,stats), template = templates[s.effect];
  const diff = [...template.fields,...template.optional].filter(k => s.values[k] !== next.values[k]).map(k => {
    const [label,,,unit] = field(s.effect,k);
    return `${label} ${k.endsWith('Limit') && !next.values[k] ? '不限' : display(next.values[k])+unit}`;
  });
  return `等级升档：${at} 级（还差 ${at-level} 级），按当前五维：${diff.join('、') || '效果不变'}。`;
}

export function describeSkill(d: HeroDef, v: Values, level = 1, stats: Stats = five(d,level,v)): string {
  const s = skillAt(d,level,v,stats), n = s.values;
  const axis = primary[s.effect];
  const text = [`等级第 ${s.stage} 档 · ${troops[s.troop]} · `];
  if (n.proc !== undefined) text.push(`${axis ? axisLabel(axis)+'主动基础' : '被动'}发动率 ${n.proc}%。`);
  if (n.roundLimit) text.push(`每轮至多 ${n.roundLimit} 次。`);
  if (n.battleLimit && s.effect !== 'crossing') text.push(`每战至多 ${n.battleLimit} 次。`);
  text.push(describeEffect(s,stats));
  if (n.growthBase) {
    const label = s.effect === 'convert' ? '统帅' : s.effect === 'seize' ? '敏捷' : '勇武';
    text.push(`本人造成敌军实损累计提升永久${label}，首点需 ${n.growthBase} 兵，每得一点需求 +${n.growthStep} 兵，余数跨战保留。`);
  }
  const rows = progression(s,stats);
  text.push(...rows.map(row => row.text));
  if (!rows.length) text.push('固定技能，无属性突破。');
  if (s.next) text.push(`下次突破：${s.next}。`);
  text.push(levelNote(d,s,stats,level,v));
  return text.join('');
}

/** 仅详细面板传入兵种攻击值；其他入口保留同一公式，不假定当前配兵。 */
export function describeEffect(s: Skill, stats: Stats, attack?: number, cast?: number): string {
  const {effect,values:n} = s;
  const area = (center: string) => `以${center}为中心，${square(n.side)} 方形内按索敌偏好，每格至多选 1 队敌军`;
  const intelligence = (rate: number) => `谋略攻击值 ${display(stats.intellect*rate/100)}（智谋 ${stats.intellect} × ${rate}%）`;
  const physical = () => {
    if (attack === undefined) return `攻击值 × ${display(n.damage)}%`;
    const rate = s.scaling?.damage;
    const detail = rate && 'perPoint' in rate ? `（基础 ${display(n.damage-stats[rate.stat]*rate.perPoint)}% + ${axisLabel(rate.stat)} ${stats[rate.stat]} × ${rate.perPoint} 个百分点）` : '';
    return `物理攻击值 ${display(attack*n.damage/100)}（${troops[s.troop]}攻击值 ${display(attack)} × ${display(n.damage)}%${detail}）`;
  };
  const bonus = () => {
    const axis = effect === 'seize' ? 'agility' : 'leadership';
    const formula = `${axisLabel(axis)} ${stats[axis]} × ${n[axis+'Rate']}%`;
    return attack === undefined ? `普攻攻击值额外 +${display(n.attackBonus)}（${formula}）。` :
      `本人主动普攻攻击值 ${display(attack+n.attackBonus)}（${troops[s.troop]}攻击值 ${display(attack)} + ${formula} = 额外 ${display(n.attackBonus)}）。`;
  };
  const debuff = (stat: string) => `命中且存活者降${stat} ${n.shred}%，持续 ${n.turns} 轮（含当轮），同类取强并刷新。`;
  const combo = '逐段重选，段间不移动，死亡或无目标即停。';
  const healing = '治疗向下取整，不复活，不超入场兵力加技能实补新兵，不扣预备兵。';
  const dot = () => `持续 ${n.turns} 轮，含施放当轮。每轮末按施放时智谋 × ${n.damage}% × 当时兵力系数结算，先扣盾，不判防御、不触发反应。同源刷新快照与时长，异源独立。`;
  const pursuit = '反应结清后存活且仍有敌军时，军略、装备、本技能依次争用一次追击，不递归。';
  switch (effect) {
    case 'heaven_thunder': return `${area('目标')}，${intelligence(n.damage)}。命中且存活的目标各有 ${display(n.stun)}% 概率眩晕 ${n.stunTurns} 次行动。`;
    case 'peerless': return `普通移动前判定突进，无视距离选最近敌队的四邻合法空格，优先覆盖更多敌格，同数按行列升序。无空格换敌，全堵则空过。落地后${area('自身')}，${physical()}。留在落点，不算普通移动，不增加行动或耗粮。`;
    case 'crescent': return `沿位移较大的轴定朝向，同值取横轴。主目标${physical()}，垂直方向左右各 ${n.reach} 格，攻击值各 × ${n.flankDamage}%。`;
    case 'wall': return `正常行动和耗粮。受普攻或主动直击命中，反伤基数 ${display(stats.toughness*n.toughnessRate/100)}（最终坚韧 ${stats.toughness} × ${n.toughnessRate}%）。零实损、全盾、致死照弹，闪避不触发。反击、反伤、派生和持续伤害不触发。与普通实损反伤合并后计一次兵力系数和借力，存活取受击后兵数，致死取受击前。`;
    case 'retaliation': return `每轮首次主动行动锁定全场当前兵力最多敌队，同兵先近再按队序，失效重选。${area('目标')}，${intelligence(n.damage)}。仅主目标${debuff('攻')}`;
    case 'seize': return `${bonus()}主动普攻 ${n.segments} 段，首段前锁定段数，${combo}行动顺序和次数仍按轮初敏捷。主动直伤灭队时追击概率 ${n.pursuit}%，${pursuit}追击可连击。`;
    case 'roar': return `${area('自身')}，${physical()}。${debuff('攻')}`;
    case 'inferno': return `本人${n.roundLimit === 1 ? '每轮首次' : ''}主动普攻造成实损，反应结清且本人存活。${area('原目标格')}，各直击一次，${intelligence(n.damage)}。仅当原目标被选中时，对其另增伤 ${n.center}%。可触发受击反应，不再触发自身。`;
    case 'convert': return `${bonus()}永久统帅成长时，存活则按带兵上限净增即时补入新兵，不补旧缺口。每轮首次主动行动反应结清且存活，治疗全场兵力比例最低的至多 ${n.targets} 队伤员（含自身，同值按队序），每人恢复缺失兵力 × ${n.heal}% 与最终统帅 × ${n.healRate}% 中较小值。无伤员时自身和另 1 名最低比例友军各得统帅 × ${n.shield}% 护盾至轮末。${healing}仁德不产经验或成长。`;
    case 'cavalry_charge': return `实际移动每格使本次主动攻击 +${n.moveRate}%。无论移动与否，沿位移较大的轴（同值取横轴）攻击主目标后方连续 ${n.reach} 格，攻击值各 × ${n.damage}%。`;
    case 'raid': return `每轮首次主动普攻额外突袭射程内敏捷最高的另 ${n.targets} 队，各${physical()}。主目标及突袭目标中${debuff('攻')}`;
    case 'alternate': return `主动行动交替出招。物理首式 ${n.segments} 段，每段${physical()}，${combo}智谋式${area('目标')}，${intelligence(n.magic)}。无目标不切换，跨轮保留、跨战重置。`;
    case 'legacy': return `每轮首次其他友军遭敌方直击实损时记录来源。本轮下次主动行动开始额外打击来源，离场则改选射程内最近敌队，最多 ${n.targets} 队；其余选兵力最多者，同兵按队序。${intelligence(n.damage)}。该次窗口或轮末清除记录。`;
    case 'chain_lightning': return `从首目标起共至多 ${n.targets} 队，逐跳选上一目标周围 3×3 最近未选敌格，同距按队序，不必击灭。每队${intelligence(n.damage)}，不递归。`;
    case 'poison': return `主动普攻命中后，对受击格周围 ${square(n.side)} 的敌军施毒，跟随目标。${dot()}`;
    case 'evil_guard': return `直接命中且存活时反击率 +${n.riposte}%，与通用反击率相加封顶 100%，只反击一次。${area('攻击者')}。主目标攻击值为自身攻击 + 坚韧 × ${n.toughnessRate}%，旁目标取该攻击值 ${n.flankDamage}%，不递归。每次反击只按攻击者这一队的实损吸血，合并嗜血等所有吸血率后向下取整。攻击者闪避或未损兵时，即使旁队受损也不恢复。`;
    case 'balance': return `${bonus()}每轮首次主动普攻前，自身与射程内另外 ${n.targets} 名兵力比例最低的友军各得统帅 × ${n.shield}% 护盾至轮末。`;
    case 'blaze': return `每轮首次主动普攻造成实损后，在受击格周围布置 ${square(n.side)} 固定火场，不跟随目标，同源每队每轮至多一次。${dot()}`;
    case 'discord': return `每轮首次主动普攻命中后，追加打击原目标周围固定 ${square(n.side)} 内最近的另 ${n.targets} 队，无其他目标则不追加。攻击值为自身最终攻击 × ${n.damage}% + 自身智谋 × ${n.magic}%，不递归。`;
    case 'hundred_paces': return `普攻与技能射程各 +${n.rangeBonus} 格。${cast ? `以自身为中心，${square(2*cast+1)}，` : '射程内'}按索敌偏好，每格至多选 1 队敌军，再从中随机选择至多 ${n.targets} 队。${physical()}，逐队独立算伤，不传递余伤。`;
    case 'long_shot': return `普攻与技能射程各 +${n.rangeBonus} 格。每次主动普攻固定 ${n.segments} 箭，逐箭重选。曼哈顿距离至少 ${n.distance} 格时每箭攻击 +${display(n.damage)}%。`;
    case 'last_stand': return `普攻额外坚韧 × ${n.toughnessRate}%。兵力不高于入场 ${n.threshold}% 时主动普攻改为自身中心 ${square(n.side)}，含加攻后 × ${n.damage}%。首次降至门槛且存活获得入场兵力 ${n.shield}% 护盾，最迟战终清除。`;
    case 'arrow_pull': return `直接命中即反击，零损、全盾也触发，闪避不算。以攻击者为中心，攻击值为最终攻击 + 坚韧 × ${n.toughnessRate}%。基础 ${square(n.side)}，每损失入场兵力的完整 ${n.threshold} 个百分点，边长 +2，最大 ${square(n.maxSide)}。存活取受击后，致死取受击前。与通用反击合为一次，不引发反击、反伤、连击或追击。整次反击不吸血，嗜血也不生效。主动攻击吸血不变。`;
    case 'ambush': return `每战首次有合法目标的主动普攻 ${n.segments} 段，此后每次移动后的主动普攻固定 ${n.movedSegments} 段。${combo}`;
    case 'crossing': return `${bonus()}每战前 ${n.battleLimit} 次主动普攻额外选 ${n.targets} 队，主次目标均有加攻，${debuff('防')}次数用尽后仍保留单体加攻。`;
    case 'green_sac': return `每轮首次主动普攻反应结清且存活，治疗自身中心 ${square(n.side)} 内全体友军（含自身），各恢复缺失兵力 × ${n.heal}% + 智谋 × ${n.healRate}%。无伤员时自身得智谋 × ${n.shield}% 护盾至轮末。${healing}`;
    case 'thunder_centers': return `每轮首次主动普攻后，选射程内兵力最多的不同格敌队作为 ${n.targets} 个雷心，各雷击固定 ${square(n.side)}，${intelligence(n.damage)}。重叠格同批去重。`;
    case 'charge': return `主动普攻攻击 +${display(n.damage)}%，移动后改为 +${display(n.movedDamage)}%。直接击灭整队可追击，个人预算每战 ${n.budget} 次，实际由技能派生才扣 1 次。${pursuit}`;
    case 'hold': return `每次主动普攻转为主目标中心 ${square(n.side)}。主目标最终攻击 × ${n.damage}% + 坚韧 × ${n.toughnessRate}%，其他目标最终攻击 × ${n.flankDamage}% + 坚韧 × ${n.flankRate}%。${debuff('防')}不受移动影响，不额外出手，不引发反击、连击或追击。`;
    case 'fire': throw Error('不支持的技能效果');
  }
}
