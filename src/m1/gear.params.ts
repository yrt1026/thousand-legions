import type { Param, Values } from './params';
import type { Campaign, EquipSlot, GearMods } from './types';
import { integerPools, integerWeights, oddsText } from './worldRoads';
import { grades } from './forge.params';

export const names = {
  weapon: ['长戟', '环首刀', '角弓'], armor: ['札甲', '鱼鳞甲', '玄铁甲'],
  boots: ['虎符', '玉佩', '铜镜'], mount: ['青骢', '白鹄', '乌骓'],
  shoes: ['行军靴', '踏云履', '疾风靴'],
} satisfies Record<EquipSlot,string[]>;
export const slotNames = {weapon:'武器',armor:'铠甲',boots:'饰品',mount:'坐骑',shoes:'鞋子'};
export const slots = Object.keys(names) as EquipSlot[];
export const attributes = ['bravery','intellect','toughness','agility','leadership'] as const;
export const bases = {
  weapon:['bravery','intellect'], armor:['toughness','leadership'], boots:attributes, mount:['agility','leadership'],
  shoes:['bravery','intellect','toughness','agility'],
} as const;
export const colors = ['绿','蓝','紫','橙','红'];
export const normal: readonly (keyof GearMods)[] = ['braveryPct','intellectPct','toughnessPct','agilityPct','leadershipPct',
  'crit','dodge','hit','drain','riposte','pierce','critDamage','reflect'] as const;
export const special: readonly (keyof GearMods)[] = ['pursuit','cleave','blood','frenzy','breaker','chain','insight','thorns'];
export const modNames:Record<string,string> = {
  bravery:'勇武',intellect:'智谋',toughness:'坚韧',agility:'敏捷',leadership:'统帅',capacity:'带兵上限',grain:'节粮',
  braveryPct:'勇武比例',intellectPct:'智谋比例',toughnessPct:'坚韧比例',agilityPct:'敏捷比例',leadershipPct:'统帅比例',
  crit:'暴击率',dodge:'闪避',hit:'额外命中',drain:'吸血',riposte:'反击率',pierce:'破甲',critDamage:'额外暴伤',reflect:'反伤',
  pursuit:'追击',cleave:'横斩',blood:'嗜血',frenzy:'狂战',breaker:'破军',chain:'连环',insight:'洞察',thorns:'荆棘',
};
export const params:Param[]=[];
function add(key:string,label:string,unit:string,value:number,min:number,max:number,extra:Partial<Param>={}) {
  params.push({key:`gear.${key}`,label:`下件生成 · ${label}`,unit,value,min,max,group:'掉落与装备',when:'新抽选或刷新',...extra});
}
function weight(group:string,id:string|number,label:string,value=1) {
  add(`${group}.${id}`,label+'权重','份',value,0,1e6,{integer:false,weightGroup:`gear.${group}`});
}
slots.forEach(slot=>{
  weight('slot',slot,`部位 · ${slotNames[slot]}`);
  names[slot].forEach((name,j)=>weight(`${slot}.name`,j,`${slotNames[slot]} · ${name}`));
  bases[slot].forEach(k=>weight(`${slot}.base`,k,`${slotNames[slot]}基础 · ${modNames[k]}`));
});
export const rowNames = ['普通击杀 / 普通打造','精英 / 精良打造',...grades.slice(2).map(g=>g+'打造')];
[[6500,2600,800,95,5],[3500,3800,2200,470,30],[1500,3000,3600,1750,150],[500,1800,3400,3800,500]].forEach((weights,row)=>{
  const label=rowNames[row];
  weights.forEach((w,i)=>weight(`${row}.quality`,i+1,`${label} · ${colors[i]}品`,w));
  add(`${row}.start`,`${label} 起点`,'级',[1,3,8,15][row],1,1e6);
  add(`${row}.continue`,`${label} 续掷概率（须小于100%）`,'%',[65,75,82,88][row],0,100,{integer:false});
});
add('base.min','基础值下限乘数','倍',4,1,1e4,{pair:'gear.base'});
add('base.max','基础值上限乘数','倍',8,1,1e4,{pair:'gear.base'});
const ranges:Param[]=[];
function range(key:string,label:string,unit:string,lo:number,hi:number,min:number,max:number){
  const pair=`gear.${key}`;
  add(key+'.min',label+'下限',unit,lo,min,max,{pair});
  const p=params.at(-1)!;
  add(key+'.max',label+'上限',unit,hi,min,max,{pair});
  ranges.push(p);
  params.push(...integerWeights(p));
}
colors.forEach((c,i)=>{
  add(`normal.${i+1}`,`${c}品普通词条数`,'条',i+1,0,100);
  add(`sockets.${i+1}`,`${c}品固定孔数`,'孔',i+1,0,100);
  range(`special.${i+1}`,`${c}品特殊效果数`,'条',[0,0,1,1,2][i],[0,1,1,2,3][i],0,special.length);
});
for(const k of [...normal,...special]) {
  const isSpecial=special.includes(k), label=`${isSpecial?'特效':'普通'} · ${modNames[k]}`;
  add(`${k}.weight`,label+'权重','份',1,0,1e6,{integer:false,weightGroup:isSpecial?'gear.special.weight':'gear.normal.weight'});
  if(!isSpecial){
    const pct=k.endsWith('Pct'), high=k==='critDamage'||k==='reflect';
    range(k,label,pct?'%':'百分点',pct?5:high?10:3,pct?25:high?40:12,0,100);
  }
}
export const gearDefaults:Values=Object.fromEntries(params.map(p=>[p.key,p.value]));

// 高续掷率直接抽连续成功次数；校验与生成共用逆分布，不截断阶级或重掷。
export const directRollThreshold = .999;
export const streak = (p:number,roll:number) => Math.floor(Math.log1p(-roll)/Math.log(p));
export function directTier(v:Values,row:number){
  const p=v[`gear.${row}.continue`]/100;
  // SeededRNG.next() 返回 32 位无符号整数 / 2^32，取逆分布最大可达输入。
  return v[`gear.${row}.start`]+(p>directRollThreshold ? streak(p,1-2**-32) : 0);
}

export function validateDomain(v:Values) {
  const {errors}=integerPools(v,ranges);
  rowNames.forEach((label,row)=>{
    const p=v[`gear.${row}.continue`]/100;
    if(p>=1) errors.push(`${label}续掷概率必须小于100%`);
    else if(p>directRollThreshold){
      const t=directTier(v,row);
      if(!Number.isSafeInteger(t)||!Number.isSafeInteger(t*v['gear.base.max']))
        errors.push(`${label} · 续掷（gear.${row}.continue）可能使阶级或基础值超出存档安全整数范围，请降低续掷概率或基础值上限乘数`);
    }
  });
  const available=special.filter(k=>v[`gear.${k}.weight`]>0).length;
  colors.forEach((c,i)=>{
    const key=`gear.special.${i+1}`;
    if(special.some((_,n)=>n+1>available && n+1>=v[key+'.min'] && n+1<=v[key+'.max'] && v[`${key}.weight.${n+1}`]>0))
      errors.push(`${c}品特效不重复，正权特效不足`);
  });
  return errors;
}
export function rowOdds(v:Values,row:number,chance=0){
  const weights=colors.map((_,i)=>v[`gear.${row}.quality.${i+1}`]), final=weights.map(()=>0);
  weights.forEach((w,i)=>{
    final[i]+=w*(1-chance/100);
    final[Math.min(colors.length-1,i+(v['strategy.慧眼识珠.steps']??1))]+=w*chance/100;
  });
  return `${oddsText(colors,final)}；起点 +${v[`gear.${row}.start`]}，每次 ${v[`gear.${row}.continue`]}% 再升一级`;
}
export function conditionalOdds(v:Values,s?:Campaign){
  const chance=s?.strategy.chosen.includes('慧眼识珠')?v['strategy.慧眼识珠']:0;
  const lines=rowNames.flatMap((label,row)=>[`${label}：${rowOdds(v,row)}`,...(chance?[`同表首破含慧眼识珠：${rowOdds(v,row,chance)}`]:[])]);
  lines.push('普通逐条独立，可重复；特殊每抽一条剔除该项再归一。');
  let pool=[...special];
  const excluded:string[]=[];
  while(pool.length && pool.some(k=>v[`gear.${k}.weight`]>0)){
    lines.push(`特效${excluded.length?'（例：排除'+excluded.join('、')+'）':'首条'}：${oddsText(pool.map(k=>modNames[k]),pool.map(k=>v[`gear.${k}.weight`]))}`);
    const key=pool.find(k=>v[`gear.${k}.weight`]>0)!;
    excluded.push(modNames[key]);pool=pool.filter(k=>k!==key);
  }
  return [...lines,...integerPools(v,ranges).odds];
}
