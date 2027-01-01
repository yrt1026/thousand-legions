import type { Values } from './params';
import { isM78, type SkillParam } from './roster';
import type { Campaign } from './types';

export const params: SkillParam[] = [];
function add(key: string, label: string, value: number, min = 0, max = 100, unit = '%', integer = true, pair?: string) {
  const group = key.startsWith('strategy.') ? '军略' : '兵种与战斗';
  params.push({ key, label, value, min, max, unit, integer, pair, group, when: '新战斗' });
}

add('combat.savingCap', '装备与轻装节粮合计上限', 60);
add('combat.guardCap', '装备与军略直接减伤合计上限', 60);
add('combat.roundLimit', '僵局撤退轮数', 100, 1, 400, '轮');
add('combat.entranceWidth', '战场每路入口宽度', 3, 1, 4, '格');
add('strategy.夹击.min', '夹击·目标身旁最低己方队数', 2, 2, 8, '队');
add('strategy.策应.min', '策应·主动直伤最低命中数', 2, 2, 32, '队');
add('combat.forceFloor','基准以下兵力系数·底值',0.01,0,1,'倍',false);
add('combat.forceGain','基准以下兵力系数·根式权重',0.99,0,1,'倍',false);
add('combat.exponent','基准以下兵力系数·幂指数',0.5,0.01,10,'指数',false);
add('combat.forceLog','超基准兵力系数·自然对数权重',0.2,0,10,'倍',false);
add('combat.agilityFirst','高敏首档门槛',1000,1,1e9,'点');
add('combat.agilityFactor','高敏后续门槛倍率（须大于1）',10,1.01,1000,'倍',false);
add('combat.block','不破防·防御达到攻击倍数',20,0.01,1e5,'倍',false);
add('combat.positiveMin','正伤害最低值',1,1,1000,'兵');
add('combat.critDamage','每重暴击基础增伤',50,0,1000,'%',false);
add('combat.eliteCounter','反击精英·反击率',50);
add('combat.decayBase','超额衰减·基础比例',10);
add('combat.decayScale','超额衰减·超额占比增幅',70);
add('combat.pursuitLimit','装备追击·每队每轮上限',1,1,1000,'次');
add('combat.pursuit','装备追击·主动击灭后立即行动概率',25);
add('combat.cleaveRadius','横斩·围绕原格半径',1,1,30,'格');
add('combat.cleave','横斩·普攻反击实损溅射',30,0,1000);
add('combat.blood','嗜血·普攻反击额外吸血',25,0,1000);
add('combat.frenzyThreshold','狂战·当前兵力低于入场兵力',40);
add('combat.frenzy','狂战·低兵力直伤加成',60,0,1000);
add('combat.breaker','破军·对方兵更多时直伤加成',35,0,1000);
add('combat.chain','连环·主动伤害技能追加概率',20);
add('combat.chainDamage','连环·首段实损比例',50,0,1000);
add('combat.insight','洞察·直接攻击额外命中',80,0,1000);
add('combat.thorns','荆棘·实损反伤率',75,0,1000);
for (const [side, name] of [['defender', '守军'], ['attacker', '武将']]) {
  for (const [id,label] of [['crit','暴击率'],['pierce','破甲率'],['dodge','闪避率'],['hit','额外命中'],
    ['riposte','反击率'],['drain','吸血率'],['reflect','反伤率']]) {
    add(`combat.${side}.${id}`,`${name}基础${label}`,0,0,['riposte','pierce'].includes(id)?100:10000,'%',false);
  }
}
const kinds = ['infantry', 'cavalry', 'archer'];
const names = ['步兵', '骑兵', '弓兵'];
const matrix = [[100, 120, 85], [85, 100, 120], [120, 85, 100]];
kinds.forEach((atk, i) => {
  add(`combat.${atk}.toughness`,`${names[i]}通常防御·坚韧系数`,i===0?120:100,0,500);
  kinds.forEach((def, j) => add(`combat.vs.${atk}.${def}`, `${names[i]}对${names[j]}伤害`, matrix[i][j], 0, 500));
});
add('combat.procMin', '主动技能发动率下界', 12, 0, 100, '%', true, '主动发动率');
add('combat.procMax', '主动技能发动率上界', 75, 0, 100, '%', true, '主动发动率');
add('combat.procStat', '主动技能每点主属性发动加成', 0.22, 0, 10, '%', false);
add('combat.procLevel', '主动技能每级发动加成', 1.2, 0, 100, '%', false);

// 逐将的技能数值从局内名册生成；兵种系数只影响己方，不和推荐分联动。
add('combat.infantry.bravery','步兵普攻·勇武系数',100,0,500);
add('combat.cavalry.bravery','骑兵普攻·勇武系数',50,0,500);
add('combat.cavalry.agility','骑兵普攻·敏捷系数',50,0,500);
add('combat.archer.bravery','弓兵普攻取高·勇武系数',100,0,500);
add('combat.archer.intellect','弓兵普攻取高·智谋系数',100,0,500);

// 只有百步穿杨随机抽取；扩大射程后，表外序号沿用权重 1。
const weightGroup = '百步穿杨类·随机目标';
for (let slot = 1; slot < 61**2; slot++) params.push({
  key:`combat.target.hundred_paces.${slot}`, weightGroup, label:`${weightGroup}·守军${slot}号`,
  value:1, min:0, max:10000, unit:'权重', integer:false, group:'兵种与战斗', when:'新战斗',
});

export function conditionalOdds(v: Values, s?: Campaign): string[] {
  const lines = [
    `主动实际发动率：基础率 + 主属性×${v['combat.procStat']}% + 技能等级×${v['combat.procLevel']}%，限制在 ${v['combat.procMin']}%～${v['combat.procMax']}%；兵种、射程、控制等不合格不发动。`,
    `百步穿杨从射程内随机抽取。按范围内有效队伍的战场表序号，排除已抽目标后逐抽归一，没有正权则停止抽取。`,
  ];
  if (isM78(v)) {
    lines.push('天雷、无双、咆哮覆盖方形内全部合法敌格，每格至多 1 队，不按目标序号抽取。百步穿杨扩大射程后，超出原序号表的权重为 1。');
    if (v['skill.G06.pursuit'] !== undefined) lines.push(`赵云骑兵主动根行动直伤灭队，结清反应后存活且战斗继续：军略、装备、七进七出（${v['skill.G06.pursuit']}%）依次判定，成功即停，最多追击一次。`);
  }
  for (const side of ['attacker','defender']) {
    const text = ['crit','pierce','dodge','hit','riposte','drain','reflect'].map((k,i) => `${['暴击','破甲','闪避','额外命中','反击','吸血','反伤'][i]} ${v[`combat.${side}.${k}`]}%`);
    lines.push(`新战斗${side === 'attacker' ? '武将' : '守军'}基础：${text.join('、')}。每满100%暴击保一重，余数再判；闪避减额外命中后与反击分别限定在0～100%。`);
  }
  for (const b of Object.values(s?.battles ?? {})) {
    for (const e of b.m1?.idleTrials ?? []) {
      lines.push(`${b.cityName}第${e.round}轮 ${e.actorName}·${e.attemptedSkill}（开战快照，原地待命）发动率 ${+(100 * e.procChance!).toFixed(4)}% · 未施放`);
    }
    for (const e of b.events) {
      if (!e.targetDraw && e.procChance === undefined) continue;
      const label = `${b.cityName}第${e.round}轮 ${e.actorName}·${e.skillName ?? e.attemptedSkill}（开战快照）`;
      if (e.procChance !== undefined) lines.push(`${label}发动率 ${+(100 * e.procChance).toFixed(4)}% · ${e.action==='skill'||e.action==='heal' ? '已施放' : '未施放'}`);
      if (!e.targetDraw) continue;
      const pool = [...e.targetDraw.pool];
      if (!e.targetDraw.picks.length && pool.every(x => !x.weight)) lines.push(`${label}合格目标无正权，不抽取`);
      for (const [index, slot] of e.targetDraw.picks.entries()) {
        const total = pool.reduce((n,x) => n+x.weight,0);
        const odds = pool.map(x=>`${x.slot}号 ${+(100*x.weight/total).toFixed(4)}%`).join('、');
        lines.push(`${label}第${index+1}抽 ${odds} → ${slot}号`);
        pool.splice(pool.findIndex(x=>x.slot===slot),1);
      }
    }
  }
  return lines;
}
