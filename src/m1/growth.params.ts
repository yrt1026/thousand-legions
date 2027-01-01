import type { Param, Values } from './params';
import type { Roster } from './roster';

const common = { group:'武将与技能', when:'新局', integer:true, unit:'点' };
export const params: Param[] = [
  { ...common, key:'growth.base', label:'五维初始总量', value:330, min:1, max:10000 },
  { ...common, key:'growth.gain', label:'五维每级成长总量', value:9, min:0, max:1000 },
];
// 推荐分只用于新出征的首次预选；不读取或改写实战的攻防系数。
for (const [key, label, value] of [
  ['infantry.toughness','步兵 · 坚韧',120],
  ['cavalry.bravery','骑兵 · 勇武',50], ['cavalry.agility','骑兵 · 敏捷',50],
  ['archer.bravery','弓兵 · 勇武',100], ['archer.intellect','弓兵 · 智谋',100],
] as const) {
  params.push({ key: `recommend.${key}`, label: `推荐分 · ${label}系数`, value, min: 0, max: 1000,
    group: '武将与技能', when: '新出征', integer: true, unit: '%' });
}
export const growthDefaults: Values = Object.fromEntries(params.map(p => [p.key,p.value]));
// 旧接口与单档名册读取首档不变；后续档号从 2 起，独立于可调的进入等级。
export const skillPrefix = (id: string, stage: number) => `skill.${id}.` + (stage === 1 ? '' : `stage${stage}.`);

// 已发布的部分技能项以模板编号为前缀，其他项沿用独有技能编号；每项只有一个键。
export function valuePrefix(d: Roster[string], stage: number, key: string) {
  const {id,effect} = d.skill;
  const byHero = key === 'growthBase' || key === 'growthStep' ||
    (key === 'side' && ['heaven_thunder','peerless','roar'].includes(effect)) ||
    (key === 'rangeBonus' && effect === 'hundred_paces') ||
    (effect === 'wall' && key === 'toughnessRate') ||
    (effect === 'convert' && key === 'leadershipRate') ||
    (effect === 'seize' && (key === 'segments' || key === 'pursuit'));
  return skillPrefix(byHero ? d.id : id, stage);
}

export function validateDomain(v: Values, r: Roster): string[] {
  const errors: string[] = [];
  for (const { name,skill } of Object.values(r)) {
    if (skill.effect === 'arrow_pull') {
      [skill,...skill.stages ?? []].forEach((_,i) => {
        const prefix = skillPrefix(skill.id,i+1), max = v[prefix+'maxSide'];
        if (max % 2 !== 1) errors.push(`${name}·${skill.name} 最大边长须为正奇数（${prefix}maxSide）`);
        if (max < v[prefix+'side']) errors.push(`${name}·${skill.name} 最大边长不得小于初始边长（${prefix}maxSide）`);
      });
    }
    let prev = 1;
    skill.stages?.forEach((_,i) => {
      const key = skillPrefix(skill.id,i+2)+'level';
      if (!(v[key] > prev)) errors.push(`${name}·${skill.name} 第 ${i+2} 档进入等级须严格递增（${key}）`);
      prev = v[key];
    });
  }
  return errors;
}
