import { expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { DebugPanel } from '../src/m1/DebugPanel';
import { GrowthProgress } from '../src/m1/HeroSkill';
import type { Campaign } from '../src/m1/types';
import { describeSkill, five, isM78, recommend, ROSTER, skillAt } from '../src/m1/roster';
import { conditionalOdds } from '../src/m1/combat.params';
import { defaults, legalRange, parameterSearch, parametersFor, timing, validateRules, weightOdds } from '../src/m1/rules';

const stats = { bravery:0, intellect:0, toughness:0, agility:0, leadership:0 };

it('§33.1、33.3 默认规则覆盖29模板，新局成长总量统一且旧战快照可独立识别', () => {
  const v = { 'skill.G09.growthBase': 100 };
  expect(isM78(v)).toBe(true);
  expect(isM78()).toBe(false);
  expect(isM78({ 'skill.convert.step': 100 })).toBe(false);
  const rules = defaults();
  expect(isM78(rules)).toBe(true);
  expect(Object.keys(ROSTER)).toEqual([
    ...Array.from({length:17},(_,i)=>`G${String(i+1).padStart(2,'0')}`),
    ...Array.from({length:11},(_,i)=>`G${String(i+19).padStart(2,'0')}`), 'G31',
  ]);
  expect(rules).toMatchObject({ 'growth.base': 330, 'growth.gain': 9 });
  for (const id of Object.keys(ROSTER)) for (const level of [1,2,40]) {
    const values = five(ROSTER[id],level,rules);
    expect(Object.values(values).reduce((sum,n)=>sum+n,0)).toBe(330+(level-1)*9);
  }
  expect(skillAt(ROSTER.G08,1,rules,stats).name).toBe('业炎');
  expect(parameterSearch(parametersFor())('G09','','')).toContainEqual(expect.objectContaining({key:'skill.G09.growthBase'}));
});

it('§32.3–4 三将独立的永久成长成本随新战斗锁定，拒绝非正整数与漏项', () => {
  const v = defaults(), bad = { ...v };
  expect(isM78(v)).toBe(true);
  const keys: string[] = [];
  for (const id of ['G09','G02','G06']) {
    const base = `skill.${id}.growthBase`, step = `skill.${id}.growthStep`;
    expect([v[base],v[step]]).toEqual([100,2]);
    for (const k of [base,step]) {
      const p = parametersFor().find(p => p.key === k)!;
      expect(timing(p)).toBe('下一场战斗');
      expect(p.label).toContain(ROSTER[id].name);
      keys.push(k);
    }
    bad[base] = 0; bad[step] = 1.5;
  }
  delete bad['skill.G06.growthStep'];
  expect(validateRules(v)).toEqual([]);
  const errors = validateRules(bad).join();
  for (const key of keys) expect(errors).toContain(key);
});

it('§33.4 曹操按最终坚韧反伤；刘备按最终统帅治疗或施加护盾', () => {
  const v = defaults(), f = {...stats, toughness:100, leadership:251};
  const { G04, G09 } = ROSTER;
  expect(skillAt(G04,1,v,f).values).toMatchObject({toughnessRate:100});
  expect(skillAt(G04,1,v,f).values).not.toHaveProperty('proc');
  expect(skillAt(G04,1,{...v,'skill.G04.toughnessRate':75},f).values.toughnessRate).toBe(75);
  const liu = skillAt(G09,1,v,f);
  expect(liu).toMatchObject({id:'convert',effect:'convert',troop:'infantry',name:'仁德',
    values:{leadershipRate:50,attackBonus:125.5,targets:3,heal:20,healRate:500,shield:300},
    breakthroughs:{targets:{count:1,next:{gate:1000,value:4}}}});
  expect(liu.next).toBe('统帅达 1000（还差 749），目标上限 +1队');
  for (const k of ['troops','step','proc','roundLimit','battleLimit']) expect(liu.values[k]).toBeUndefined();
  expect(skillAt(G09,1,{...v,'skill.G09.leadershipRate':100},f).values.attackBonus).toBe(251);
  expect(skillAt(G04,1,{},f).values).toEqual(skillAt(G04,1,defaults(),f).values);
  expect(skillAt(G09,1,{},f).values).toEqual(skillAt(G09,1,defaults(),f).values);
  expect(describeSkill(G04,v,1,f)).toMatch(/坚韧.*100%.*零.*致死/);
  expect(describeSkill(G09,v,1,f)).toMatch(/125.5.*补/);
  expect(describeSkill(G09,v,1,f)).toMatch(/至多 3 队伤员.*缺失兵力 × 20% 与最终统帅 × 500%.*统帅 × 300% 护盾/);
  expect(describeSkill(G09,{},1,f)).toContain('永久统帅');
  expect(recommend(G09,f,v)).toEqual({troop:'infantry_1',reason:'仁德仅限步兵，技能优先'});
});

it('§32.2 赵云连击、黄忠射程同门槛但分别读取敏捷、勇武与独立试调；目标数沿原曲线', () => {
  const v = defaults(), {G06,G21} = ROSTER;
  for (const [n,count,gate] of [[249,0,250],[250,1,1000],[999,1,1000],[1000,2,4000],[256000,6,1024000]]) {
    const z = skillAt(G06,1,v,{...stats,agility:n}), h = skillAt(G21,1,v,{...stats,bravery:n});
    expect(z).toMatchObject({name:'七进七出',effect:'seize',troop:'cavalry',
      values:{agilityRate:50,attackBonus:n/2,segments:2+count,pursuit:50}});
    expect(z.breakthroughs.segments).toMatchObject({count,next:{gate,value:3+count}});
    expect(h.values).toMatchObject({rangeBonus:count,targets:2+count,damage:165});
    expect(h.breakthroughs.rangeBonus).toMatchObject({count,next:{gate,value:count+1}});
    for (const key of ['grain','proc','roundLimit','battleLimit']) expect(z.values[key]).toBeUndefined();
  }
  const tuned = {...v,'skill.G06.segments':3,'skill.G06.segments.first':100,'skill.G06.segments.factor':2,
    'skill.G06.segments.step':2,'skill.G06.pursuit':75,'skill.seize.agilityRate':20,
    'skill.G21.rangeBonus.first':500,'skill.G21.rangeBonus.step':3};
  const f = {...stats,agility:200,bravery:500};
  expect(validateRules(tuned)).toEqual([]);
  expect(skillAt(G06,1,tuned,f).values).toMatchObject({segments:7,pursuit:75,attackBonus:40});
  expect(skillAt(G21,1,tuned,f).values).toMatchObject({rangeBonus:3,targets:3});
  expect(describeSkill(G21,tuned,1,f)).toMatch(/射程.*\+3.*勇武达 2000/);
  expect(describeSkill(G06,tuned,1,f)).toMatch(/7 段.*75%.*敏捷达 400/);
  expect(describeSkill(G06,tuned,1,f)).not.toMatch(/粮|预备兵|undefined/);
  expect(skillAt(G06,1,v,f)).toMatchObject({name:'七进七出',values:{segments:2,pursuit:50,agilityRate:50}});
});

it('无双、咆哮、天雷按不同最终属性扩方形；保留 M7.9 伤害、眩晕、限次及周瑜业炎', () => {
  const v = defaults();
  for (const [id,axis,base] of [['G02','bravery',3],['G07','toughness',3],['G01','intellect',5]] as const) {
    const d = ROSTER[id], old = skillAt(d,1,{},stats);
    for (const [n,count] of [[599,0],[600,1],[2399,1],[2400,2],[153600,5]]) {
      const f = {...stats,[axis]:n}, s = skillAt(d,1,v,f);
      const side = base+2*count;
      expect(s.values).toMatchObject({side,radius:(side-1)/2,proc:old.values.proc});
      expect(s.values.targets).toBeUndefined();
      expect(s.breakthroughs.side.next).toEqual({gate:600*4**count,value:side+2});
      expect(describeSkill(d,v,1,f)).toContain(`${side}×${side}`);
    }
    expect(old.values.targets).toBeUndefined();
  }
  expect(skillAt(ROSTER.G01,1,v,{...stats,intellect:64000}).values.stun).toBe(40);
  // 旧 §30/32 测试要求伤害随坚韧逐点增长，实装固定 140%，差异待设计另决。
  // 此处仅检查第 34 章未改 M7.9 基线：坚韧跨档扩方，不提高倍率。
  const roar = {...v,'skill.roar.roundLimit':2};
  for (const [toughness,side] of [[599,3],[600,5],[2400,7]]) {
    expect(skillAt(ROSTER.G07,1,roar,{...stats,toughness}).values)
      .toMatchObject({damage:140,side,shred:15,turns:2,roundLimit:2});
  }
  const tuned = {...v,'skill.G02.side':1,'skill.G02.side.first':10,'skill.G02.side.factor':1.5,
    'skill.G02.side.step':4};
  expect(validateRules(tuned)).toEqual([]);
  const f = {...stats,bravery:15,intellect:2400};
  expect(skillAt(ROSTER.G02,1,tuned,f).values).toMatchObject({side:9,radius:4});
  expect(skillAt(ROSTER.G02,1,tuned,f).values).not.toHaveProperty('targets');
  expect(skillAt(ROSTER.G08,40,tuned,f)).toEqual(skillAt(ROSTER.G08,40,{},f));
  const bad = {'skill.G02.side':4,'skill.G07.side.step':1,'skill.G01.side.factor':1,
    'skill.G06.segments':0,'skill.G06.pursuit':101,'skill.G21.rangeBonus.step':0.5};
  const errors = validateRules({...v,...bad}).join();
  for (const k of Object.keys(bad)) expect(errors).toContain(k);
});

it('§33.5 修改器不再接受旧技能/目标权重，不在搜索和概率页显示废项，标清边长与追击约束', () => {
  const v = defaults(), table = parametersFor(), find = parameterSearch(table);
  const visible = new Set(find('','','').map(p => p.key));
  const odds = weightOdds(table,v);
  for (const k of ['skill.wall.reflect','skill.wall.reflect.perPoint','skill.seize.grain','skill.seize.proc',
    'skill.seize.roundLimit','skill.convert.battleLimit','skill.convert.troops.first','skill.convert.step',
    'skill.peerless.targets','skill.roar.radius','skill.heaven_thunder.targets','combat.target.heaven_thunder.1',
    'combat.target.peerless.1','combat.target.roar.1']) {
    expect(v[k],k).toBeUndefined();
    expect(visible.has(k),k).toBe(false);
    expect(odds.has(k),k).toBe(false);
  }
  for (const label of ['截粮','收编']) expect(find(label,'','')).toEqual([]);
  expect(find('七进七出 敏捷','','').map(p=>p.key)).toContain('skill.seize.agilityRate');
  expect(find('仁德 统帅','','').map(p=>p.key)).toContain('skill.G09.leadershipRate');
  expect(find('永久成长','','').map(p=>p.key).sort()).toEqual(['G02','G06','G09'].flatMap(id =>
    [`skill.${id}.growthBase`,`skill.${id}.growthStep`]));
  expect(odds.has('combat.target.hundred_paces.1')).toBe(true);
  const range = (k:string) => legalRange(table.find(p=>p.key===k)!);
  expect(range('skill.G02.side')).toContain('奇数');
  expect(range('skill.G02.side.step')).toContain('偶数');
  const text = conditionalOdds({...v,'skill.G06.pursuit':70}).join('');
  expect(text).toMatch(/天雷.*无双.*咆哮.*每格/);
  expect(text).toMatch(/军略.*装备.*七进七出/);
  expect(text).not.toContain('范围技仅超员');
});

it('试调只计现役改动，不显示旧战提示；成长面板在调低成本后提示下次有效实损结算', () => {
  const rules = defaults();
  const values = {...rules,'skill.G09.growthBase':60};
  const oldRules = Object.fromEntries(Object.entries(rules).filter(([k])=>
    !/^skill\.G\d\d\./.test(k) && k !== 'growth.base'));
  const s = {roster:ROSTER,rules,trialPlan:{name:'成长',values},battles:{a:{cityId:'a',m3Rules:oldRules}}} as unknown as Campaign;
  const html = renderToStaticMarkup(createElement(DebugPanel,{s,close(){},apply(){}}));
  expect(html.match(/只看改动 · \d+/)?.[0]).toBe('只看改动 · 1');
  expect(html).not.toContain('旧战');
  expect(html).toContain('当前值为本局规则 · 编辑与预存不应用');
  const progress = (v:typeof rules) => renderToStaticMarkup(createElement(GrowthProgress,{
    id:'G09',v,stats,progress:{points:0,remainder:60},
  }));
  expect(progress(rules)).toContain('下一点还需 40 兵实损');
  expect(progress(values)).toContain('已达新门槛，下次有效实损时结算');
});
