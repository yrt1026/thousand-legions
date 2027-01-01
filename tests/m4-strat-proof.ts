import { retreatAllAttackers } from '../src/engine/combat/battleSession';
import { fightRound, stats } from '../src/m1/combat';
import { settle } from '../src/m1/economy';
import { ROSTER } from '../src/m1/roster';
import type { Values } from '../src/m1/params';
import type { Order } from '../src/m1/types';
import type { TroopTypeId } from '../src/types/config';
import { advance, createCampaign, dispatch, retreat } from '../src/m1/world';
import { setup, wallet } from './m4-combat-fixture';

// 正例复测已有 G 的实战口径；反例在同一局面各跑未选、已选，不用置零军略系数代替不满足条件。
type Detail = { metric: string; on: string; negative: string; layer: string };
export const scenarios: Record<string,Detail> = {};
function add(name: string,metric: string,on: string,negative: string,layer='预置战场') {
  scenarios[name] = { metric,on,negative,layer };
}
add('神行','首移格数','距敌8格，首移用尽额外距离','曹操开启坚壁，不能移动');
add('势如破竹','首击实伤','走4格后普攻','原地普攻');
add('乘胜追击','普攻次数','首队余1兵，歼灭后还有敌队','只剩1兵，歼灭即胜');
add('以逸待劳','首击实伤','原地普攻','走2格后普攻');
add('固守','轮末盾兵','本轮未移动','本轮走2格');
add('整军','轮末兵数','坚壁受伤未溃散','敌军攻击力为零，无损失');
add('围攻','赵云普攻实伤','吕布先手命中，赵云跟进','吕布远离，赵云独攻','预置＋必发');
add('强弓','普攻实伤','弓距敌4格，移动置零','改骑兵，近战不加射程');
add('妙手回春','赵云盾兵','青囊治疗100%＋装备30%，溢出转盾','青囊默认18%＋装备30%，不溢出','仅试调＋必发');
add('战利搜集','入库件数','普通城首破命中额外掉落','入场即撤，无首破','预选出征');
add('慧眼识珠','首件品质档','首破首件由白升绿','试调原始红品封顶，无法再升','预选出征');
add('身经百战','个人经验','诸葛亮取得战绩','入场即撤，无战绩','预选出征');
add('先声夺人','吕布实伤','无双同时命中两队','吕布改带步兵，仅普攻','预置＋必发');
add('破釜沉舟','普攻实伤','开场100余50兵','满兵');
add('斩将','普攻实伤','敌队余29%','敌队恰余30%');
add('横扫','总实杀','首队20兵被歼，原格旁还有敌队','另一敌队不邻接');
add('破阵','自身承伤','走2格后普攻，敌队本轮反攻','未移动就普攻');
add('披坚','自身承伤','预置敌队弓类、射程3，首受远程普攻','受步兵近战普攻');
add('背水一战','受击后盾兵','100兵余32，受击跌破警戒线','满兵受击，未跌破警戒线');
add('借力','曹操反弹伤害','步兵开启坚壁','步兵关闭坚壁，无原反击');
add('避其锋芒','自身总承伤','同轮受两队直接攻击','只受一队攻击');
add('护阵','刘备承伤','给守军预置咆哮，身旁有曹操','守军无技能，普攻曹操','仅预置敌技＋必发');
add('连射','普攻含弱射实伤','弓兵首击后原敌存活，25%命中','首击歼灭原敌，不追加');
add('夹击','赵云普攻实伤','两队同时邻接目标','只有赵云邻接目标','预置＋必发');
add('援护','华佗轮末兵数','青囊治疗受伤友军后自疗','友军满兵，只治疗自身','预置＋必发');
add('振奋','赵云普攻实伤','赵云先获青囊有效治疗','赵云满兵，无有效治疗','预置＋必发');
add('策应','赵云普攻实伤','无双命中两队后赵云普攻','无双只命中一队','预置＋必发');
add('轻装','首轮粮耗','骑兵正常耗粮','曹操坚壁，原本零耗');
add('疾行','行军日','出征前已选','行军开始后才选，不追溯','预选出征');
add('休整','伤退日','吕布骑1战败伤退','诸葛亮胜利未伤退','预选出征');
add('取资','战后黄金','A城预置强敌标记，首破','普通城首破','预选出征');
add('破关','战后预备兵','首次突破威胁1档','预置此前已破同档城','预选出征');

function campaign(name: string,selected: boolean,match: boolean) {
  const seed = name === '战利搜集' ? 'M4-军略装备-8' : name === '慧眼识珠' ? 'M4-军略装备-4' : 'm4-economy';
  const s = createCampaign(seed,'G01','G02');
  const late = name === '疾行' && !match;
  const fixed: Values = {};
  if (name === '取资') s.cities.A.strong = match;
  if (name === '破关' && !match) Object.assign(s.cities.B,{firstCleared:true,owner:'player',tier:s.cities.A.tier});
  if (name === '慧眼识珠' && !match) {
    for(let q=1;q<=6;q++) fixed[`gear.${s.cities.A.tier}.quality.${q}`] = q===6 ? 100 : 0;
    Object.assign(s.rules,fixed);
  }
  if (selected && !late) s.strategy.chosen.push(name);
  const order: Order = name === '休整' && match ? { hero:'G02',troop:'cavalry_1',count:1 } : { hero:'G01',troop:'archer_1',count:930 };
  const start={ ...s.wallet };
  dispatch(s,'A',[order]);
  if (selected && late) s.strategy.chosen.push(name);
  const march = s.marches[0].days;
  if (!match && ['身经百战','战利搜集'].includes(name)) {
    advance(s,march);
    retreat(s,'A');
  } else advance(s,100);
  const report = s.reports[0];
  const city = s.cities.A;
  const injury = s.heroes[order.hero].injuryDaysRemaining;
  const values: Values = { 取资:s.wallet.gold, 破关:s.wallet.troops, 身经百战:report.lines[0].xp, 疾行:march,
    休整:injury, 战利搜集:s.gear.length, 慧眼识珠:s.gear[0]?.quality };
  return { seed,order,fixed,march,injury,start,end:s.wallet,city:{ name:city.name,tier:city.tier,strong:city.strong },
    value:values[name],report };
}

export function measure(name: string,selected: boolean,match: boolean) {
  const { layer } = scenarios[name];
  if (layer==='预选出征') return campaign(name,selected,match);
  const seed = name==='连射' ? 3 : 42;
  const healer = ['妙手回春','援护','振奋'].includes(name);
  const joint = ['围攻','夹击','策应'].includes(name);
  const wall = ['背水一战','整军'].includes(name) || (name==='借力' ? match : ['轻装','神行'].includes(name) && !match);
  const hero = healer ? 'G27' : joint || name==='先声夺人' ? 'G02' : wall || name==='借力' ? 'G04' : 'G09';
  const troop: TroopTypeId = hero==='G04' || (name==='先声夺人' && !match) ? 'infantry_1'
    : (name==='强弓' && match) || name==='连射' ? 'archer_1' : 'cavalry_1';
  const count=healer ? 200 : 100;
  const enemies = joint || ['先声夺人','横扫'].includes(name) || (match && ['乘胜追击','避其锋芒'].includes(name)) ? 2 : 1;
  const fixed: Values = layer.includes('必发') ? { 'combat.procMin':100,'combat.procMax':100 } : {};
  const heal=name==='妙手回春' ? 30 : 0;
  if (heal && match) fixed['skill.green_sac.heal']=100;
  if (name==='护阵' && match) fixed['skill.roar.radius']=1;
  const chosen=selected ? [name] : [];
  const {b,u,enemy,enemies:[,other],send} = setup(ROSTER[hero],troop,fixed,chosen,enemies,seed,{heal},wall,count);
  let subject = u;
  if (other) other.pos={col:10,row:9};
  if (joint) {
    subject=send(ROSTER.G06,'infantry_1');
    subject.pos={col:9,row:9}; u.stats.agility=500;
    if (!match) {
      if (name==='策应') other.pos={col:15,row:10};
      else u.pos.col=1;
    }
  }
  if (healer) {
    const ally=send(ROSTER.G06,'infantry_1',200);
    ally.pos={col:9,row:9}; ally.count=match || heal ? 100 : 200;
    u.stats.agility=500; u.count=100; enemy.baseAtk=0;
    if (name!=='援护') subject=ally;
  }
  switch (name) {
    case '神行': u.pos.col-=7; break;
    case '势如破竹': if(match) u.pos.col-=4; break;
    case '强弓': u.gridMove=0; u.pos.col-=3; break;
    case '乘胜追击': enemy.count=1; break;
    case '横扫': enemy.count=20; u.baseAtk=5000; if (!match) other.pos={col:15,row:10}; break;
    case '连射': if (!match) enemy.count=1; break;
    case '破釜沉舟': if(match) u.count=50; break;
    case '斩将': enemy.count=match ? 29 : 30; break;
    case '整军': enemy.baseAtk=match ? 80 : 0; break;
    case '背水一战': if(match) u.count=32; enemy.baseAtk=40; break;
    case '破阵': if(match) u.pos.col-=2; break;
    case '固守': case '以逸待劳': if(!match) u.pos.col-=2; break;
    case '披坚': if(match) { enemy.category='archer'; enemy.gridRange=3; } break;
    case '护阵':
      if (match) { enemy.stats.skillId='roar'; enemy.stats.agility=500; }
      send(ROSTER.G04,'infantry_1',100,{},true).pos={col:9,row:9};
      break;
  }
  const initial = b.units.map(t => ({uid:t.uid,name:t.name,pos:{...t.pos},count:t.count,atk:t.baseAtk,skill:t.stats.skillId,
    agility:t.stats.agility,category:t.category,range:t.gridRange,move:t.gridMove}));
  fightRound(b,wallet());
  const line=stats(b,subject.uid);
  const values: Values = {
    神行:(b.events.find(e => e.action==='move' && e.actorUid===subject.uid)?.path?.length ?? 1)-1,
    轻装:line.grain, 借力:line.reflected, 横扫:subject.totalKills, 整军:subject.count, 援护:subject.count,
    乘胜追击:b.events.filter(e => e.actorUid===subject.uid && e.action==='attack').length,
  };
  const shield=subject.buffs.reduce((sum,x) => sum+(x.shieldHp ?? 0),0)/subject.singleHp;
  const value = ['固守','背水一战','妙手回春'].includes(name) ? shield
    : ['披坚','避其锋芒','护阵','破阵'].includes(name) ? subject.totalDamageTaken : values[name] ?? subject.totalDamageDealt;
  const second = b.units.find(t => t.side==='attacker' && t!==u)?.generalId ?? 'G01';
  const s = createCampaign('M4-军略预置',hero,second);
  s.strategy.chosen=chosen;
  // 保留一轮内的实际反馈；未分胜负则正常撤退后结算。清盾前的数值单列，不从撤退后的末帧推算。
  const withdraw=b.status==='ongoing';
  if (withdraw) retreatAllAttackers(b);
  const report=settle(s,b,withdraw ? 'retreat' : b.status==='attacker_win' ? 'win' : 'loss');
  return { seed,hero,troop,count,wall,heal,fixed,initial,subject:subject.uid,shield,value,report };
}
