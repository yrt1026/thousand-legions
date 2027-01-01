import { expect, it } from 'vitest';
import { ROSTER as r, five, recommend } from '../src/m1/roster';
import { defaults } from '../src/m1/rules';
import { checkWeights, control, evidence, seed } from './m4-roster-observe';
import { staffed } from './m79-fixture';
import { cap, recommended } from '../src/m1/economy';

it('§33.3 从统一累计总量重新分点，余数并列按表头；单兵种优先于装备后评分', () => {
  const v = defaults();
  expect(v).toMatchObject({'growth.base':330,'growth.gain':9});
  expect(Object.keys(v).filter(k => /^growth\.[蓝紫橙红]\./.test(k))).toEqual([]);
  const stats = five(r.G02,1,v);
  expect(stats).toEqual({bravery:110,intellect:22,toughness:66,agility:88,leadership:44});
  expect(five(r.G02,2,v)).toEqual({bravery:113,intellect:23,toughness:68,agility:90,leadership:45});
  expect(recommend(r.G02,stats,v).troop).toBe('cavalry_1');
  expect(recommend(r.G29,stats,v).troop).toBe('cavalry_1');
  expect(recommend(r.G27,stats,v).troop).toBe('archer_1');
  expect(recommend(r.G27,{...stats,toughness:120},v).troop).toBe('infantry_1');
  expect(recommend(r.G27,{...stats,agility:110},v).troop).toBe('cavalry_1');
  const tie = {bravery:60,agility:60,toughness:50,intellect:60};
  expect(recommend(r.G27,tie,v).troop).toBe('cavalry_1');
  expect(recommend(r.G27,{...tie,agility:59},v).troop).toBe('infantry_1');
  const equal: Record<string,number> = {...v,'growth.base':243};
  for (const k of ['bravery','intellect','toughness','agility','leadership']) equal[`hero.G29.weight.${k}`]=1;
  expect(five(r.G29,1,equal)).toEqual({bravery:49,intellect:49,toughness:49,agility:48,leadership:48});
});

it('29 模板逐级核对总量和最大余数分配、实际招募上限与推荐', () => {
  const base=330, step=9;
  expect(Object.keys(r)).toHaveLength(29);
  for (const d of Object.values(r)) {
    const s = staffed(seed,[d.id]), g = s.heroes[d.id];
    expect(g).not.toHaveProperty('quality');
    for (let level=1;level<=40;level++) {
      const total=base+(level-1)*step, a=five(d,level,s.rules);
      const actual=[a.bravery,a.intellect,a.toughness,a.agility,a.leadership];
      const ranked = d.weights.map((w,i)=>({i,share:w*total%15})).sort((a,b)=>b.share-a.share||a.i-b.i);
      const extras = ranked.reduce((sum,row)=>sum+row.share,0)/15;
      expect(actual).toEqual(d.weights.map((w,i)=>Math.floor(w*total/15)+Number(ranked.slice(0,extras).some(row=>row.i===i))));
      expect(actual.reduce((sum,x)=>sum+x,0)).toBe(total);
    }
    expect(cap(g,s)).toBe(Math.max(500,50+10*g.leadership));
    expect({...g.stats,leadership:g.leadership}).toEqual(five(d,1,s.rules));
    expect(recommended(s,d.id).troop).toBe(d.skill.troop==='all'?'archer_1':`${d.skill.troop}_1`);
    evidence({id:d.id,name:d.name,base,step,lv1:five(d,1,s.rules),lv2:five(d,2,s.rules),capacity:cap(g,s),recommend:recommended(s,d.id)});
  }
});

it('同种子对照：逐将五维、统一初始与成长、推荐系数独立改值改变结果', () => {
  for (const d of Object.values(r)) checkWeights(r,d.id);
  for (const id of ['G29','G09','G04','G02']) {
    control(r,id,'growth.base',450);
    control(r,id,'growth.gain',20);
  }
  // 颜良改为骑兵限定；用全兵种的开发候选隔离勇武取高这一支。
  const physical = {...r,G27:{...r.G27,weights:[5,1,3,4,2]}};
  for (const field of ['infantry.toughness','cavalry.bravery','cavalry.agility']) control(physical,'G27',`recommend.${field}`,300);
  control(physical,'G27','recommend.archer.bravery',0);
  control(r,'G08','recommend.archer.intellect',0);
},60000);
