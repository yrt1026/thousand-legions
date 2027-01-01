import { SeededRNG } from '../engine/rng';
import type { GarrisonTeamState } from '../types/state';
import type { Values } from './params';
import { categories, elites, labels, scales } from './world.params';
import { fixedRoll } from './worldRoads';

/** 每城独立子流；新局只算汇总，首次交战重放同一子流写出队伍，不动战利品随机游标。 */
export function generateGuards(seed:string, id:string, tier:number, v:Values, out?:GarrisonTeamState[]) {
  return guardGenerator(seed,v)(id,tier,out);
}

function tierRow(tier:number, v:Values) {
  const prefix = `guard.${tier}.`;
  const stats = scales.map(t => {
    const adjust = (key:string) => Math.max(1,Math.floor(v[prefix+key] * v[`guard.mult.${t}`] / 100));
    return {base:adjust('base'),attack:adjust('bravery'),defense:adjust('toughness'),agility:adjust('agility')};
  });
  return { min:v[prefix+'teams.min'], max:v[prefix+'teams.max'], eliteRate:v[prefix+'elite']/100, stats };
}

/** 仅在本次建图内复用常量；每城仍从原始种子独立派生，实体逐队新建。 */
export function guardGenerator(seed:string, v:Values) {
  const root = new SeededRNG(seed);
  const major = fixedRoll(categories.map(t => v[`guard.major.${t}`]));
  const types = categories.map(m => fixedRoll(categories.map(t => v[`guard.${m}.${t}`])));
  const scale = fixedRoll(scales.map(t => v[`guard.scale.${t}`]));
  const skill = fixedRoll(elites.map(t => v[`guard.skill.${t}`]));
  const eliteMult = v['guard.eliteMult'], ironMult = v['guard.ironMult'];
  const rows:ReturnType<typeof tierRow>[] = [];
  return (id:string, tier:number, out?:GarrisonTeamState[]) => {
    const rng = root.fork(`garrison_${id}`);
    const {min,max,eliteRate,stats} = rows[tier] ??= tierRow(tier,v);
    const teams = rng.nextInt(min,max);
    const troop = types[major(rng)];
    const byType = [0,0,0];
    let total = 0, minAtk = Infinity, maxAtk = 0, minDef = Infinity, maxDef = 0;
    for (let i = 1; i <= teams; i++) {
      const type = troop(rng);
      const {base,attack,defense,agility} = stats[scale(rng)];
      const elite = rng.chance(eliteRate) ? elites[skill(rng)] : undefined;
      const factor = elite ? eliteMult : 1;
      const count = base * factor;
      byType[type]++;
      total += count;
      // 邻城只显示基础攻防；精英身份和额外加成待首次交战公开。
      minAtk = Math.min(minAtk,attack); maxAtk = Math.max(maxAtk,attack);
      minDef = Math.min(minDef,defense); maxDef = Math.max(maxDef,defense);
      if (out) out.push({
        id:`${id}_g_${String(i).padStart(6,'0')}`, monsterName:`${labels[type]}${i}`, monsterLevel:tier,
        troopTypeId:`${categories[type]}_1`, count, maxCount:count, skillId:null, ...(elite && {elite}),
        stats:{bravery:attack*factor,toughness:defense*factor*(elite === '铁壁' ? ironMult : 1),agility},
      });
    }
    return {teams, total, byType, minAtk, maxAtk, minDef, maxDef};
  };
}
