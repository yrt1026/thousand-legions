import type { Param, Values } from './params';
export const params: Param[] = [];
export const grades = ['普通','精良','高级','大师'];
function add(key:string, label:string, unit:string, value:number, min=1, max=1_000_000, extra:Partial<Param>={}) {
  params.push({key:`forge.${key}`,group:'军需与招募',when:'新交易',label,unit,value,min,max,...extra});
}
[30,300,3000,30000].forEach((price,i) => add(`price.${i}`, `${grades[i]}随机打造`, '金', price));
add('target', '指定部位打造价倍率','倍',2);
add('gemPrice', '常驻一级宝石价格','金',2);
add('gemRatio', '宝石买价每级倍率','倍',3,1,10);
add('gain','强化每级基础值加成','%',10,0,1000,{when:'新战斗'});
add('gemFlat','五维宝石初值','点',3,1,1000,{when:'新战斗'});
add('gemGrowth','五维宝石每级倍率','倍',1.7,1,10,{integer:false,when:'新战斗'});
add('gemPoint','概率宝石每级效果','百分点',1,0,1000,{when:'新战斗'});
add('gemCrit','额外暴伤宝石每级效果','百分点',3,0,1000,{when:'新战斗'});
add('shopMax','常驻宝石最高出售等级','级',6,1,24);
add('fee','强化消耗系数（乘当前级加一）','金',5);
add('safe','强化必成区间上界（不含）','级',5,0,1e6);
add('dropAt','强化降级风险起点 / 高档公式分子','级',10);
add('down','高档强化失败降级','级',1);
function chance(key:string,label:string,value:number){add(key,label,'%',value,0,100,{integer:false});}
chance('mid','中档强化成功率',75);
chance('late','高档强化基础成功率',40);
chance('bonus','高档强化浮动成功率（再乘风险起点除以当前等级）',20);
export const jumps=[0,1,2,3];
jumps.forEach(i=>{
  add(`jump.${i}.levels`,`强化成功 · 第${i+1}档提升量`,'级',[1,2,5,10][i]);
  add(`jump.${i}.weight`,`强化成功 · 第${i+1}档权重`,'份',[920,70,9,1][i],0,1e6,{integer:false,weightGroup:'forge.jump'});
});
add('merge','宝石合成每次投入','颗',3,2,100);
add('loss','宝石合成失败损耗','颗',1,1,100);
add('certain','宝石合成必成产物最高等级','级',6,1,1000);
chance('chance','宝石合成风险首档成功率',80);
add('step','宝石合成风险每级成功率下降','百分点',5,0,100,{integer:false});
chance('minimum','宝石合成最低成功率',50);
export function validateDomain(v:Values) {
  const errors:string[]=[];
  if(v['forge.safe']>v['forge.dropAt']) errors.push('强化必成上界不能超过降级起点');
  if(v['forge.down']>v['forge.dropAt']) errors.push('强化失败降级不能超过降级起点');
  if(v['forge.late']+v['forge.bonus']>100) errors.push('强化高档首级成功率不得超过100%');
  if(v['forge.minimum']>v['forge.chance']) errors.push('合成最低成功率不能超过首档');
  if(v['forge.loss']>v['forge.merge']) errors.push('失败损耗不能超过合成投入');
  if(v['market.gemRatio']>v['forge.merge']) errors.push('合成后宝石售回价不能高于原材料售回价之和');
  if(!Number.isSafeInteger(v['forge.gemPrice']*v['forge.gemRatio']**(v['forge.shopMax']-1)*v['forge.merge'])) errors.push('常驻最高级宝石单批合成补价须能精确计金');
  return errors;
}
export const forgeDefaults:Values=Object.fromEntries(params.map(p=>[p.key,p.value]));
