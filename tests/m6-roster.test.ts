import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { Tavern } from '../src/m1/panelsSupply';
import { startCampaign } from '../src/m1/world';
import { defaults as ruleDefaults } from '../src/m1/rules';
import { ROSTER, five, skillAt, heroParams, validateRoster, readRoster, describeSkill } from '../src/m1/roster';
import { params, validateDomain } from '../src/m1/growth.params';

const defaults = Object.fromEntries([...params,...heroParams(ROSTER)].map(p=>[p.key,p.value]));
const stats=(intellect:number,toughness=0)=>({intellect,toughness,agility:1,leadership:2,bravery:3});

describe('§33 统一五维与技能参数',()=>{
  it('参数键唯一且无品质成长；G08 的三档和范围突破共用可调技能值',()=>{
    const table=heroParams(ROSTER), keys=table.map(p=>p.key);
    expect(new Set(keys).size).toBe(keys.length);
    expect(defaults).toMatchObject({'growth.base':330,'growth.gain':9});
    expect(keys).not.toContain('skill.fire.stage2.level');
    expect(keys).not.toContain('skill.G18.damage');
    expect(Object.keys(defaults).filter(k=>/^growth\.[蓝紫橙红]\./.test(k))).toEqual([]);
    expect(table.find(p=>p.key==='skill.inferno.stage2.level')).toMatchObject({value:15,when:'新局'});
    const tuned={...defaults,'skill.inferno.stage2.level':8,'skill.inferno.stage2.damage':111,
      'skill.inferno.stage2.side.first':400,'skill.inferno.stage2.side.factor':2,'skill.inferno.stage2.side.step':4};
    expect(validateDomain(tuned,ROSTER)).toEqual([]);
    expect(skillAt(ROSTER.G08,8,tuned,stats(3200))).toMatchObject({stage:2,values:{damage:111,side:19,center:30}});
    expect(skillAt(ROSTER.G08,7,tuned,stats(3200)).stage).toBe(1);
    expect(validateDomain({...tuned,'skill.inferno.stage3.level':8},ROSTER).join('')).toMatch(/周瑜.*严格递增/);
  });

  it('29模板在所有等级使用相同累计总量并精确按权重分完余点',()=>{
    expect(Object.keys(ROSTER)).toHaveLength(29);
    for(const d of Object.values(ROSTER)) {
      expect(d).not.toHaveProperty('grade');
      expect(d).not.toHaveProperty('prep');
      for(const level of [1,2,15,40,41,10000]) {
        const actual=Object.values(five(d,level,defaults));
        expect(actual.reduce((a,b)=>a+b,0)).toBe(330+(level-1)*9);
      }
    }
    const d={...ROSTER.G31,id:'QA',weights:[9999,1,1,1,1]};
    // 直接以 BigInt 计算整份和余数名次，不依赖生产代码的分批乘法。
    const level=1_000_000_000_655;
    const total=330n+BigInt(level-1)*9n;
    const sum=d.weights.reduce((n,w)=>n+BigInt(w),0n);
    const numerators=d.weights.map(w=>total*BigInt(w));
    const left=total-numerators.reduce((n,x)=>n+x/sum,0n);
    const expected=numerators.map((x,i)=>{
      const rank=numerators.filter((y,j)=>y%sum>x%sum || (y%sum===x%sum && j<i)).length;
      return Number(x/sum)+Number(rank<left);
    });
    expect(Object.values(five(d,level,defaults))).toEqual(expected);
  });

  it('名册拒绝重新引入品质、筹备、G18/G30及空名单',()=>{
    expect(()=>readRoster([])).toThrow(/空/);
    for(const bad of [{prep:true},{grade:'蓝'},{id:'G18'},{id:'G30'},{tavern:false}]) {
      expect(()=>readRoster([{...ROSTER.G05,...bad}])).toThrow();
    }
    expect(validateRoster(ROSTER)).toEqual([]);
  });

  it('全员技能说明可读固定/突破属性，不泄漏退役机制或非数字值',()=>{
    const ids=Object.keys(ROSTER);
    const s=startCampaign('全员技能',{name:'全员展示',values:{...ruleDefaults(),'tavern.slots':ids.length}});
    s.tavern.slots.forEach((slot,i)=>{slot.id=ids[i];});
    const invalid=()=>{throw new Error('展示技能不应触发指令');};
    const html=renderToStaticMarkup(createElement(Tavern,{s,panel:'tavern',target:'',run:invalid,
      open:invalid,close:invalid,rate:0,speed:invalid}));
    expect(Array.from(html.matchAll(/<b>([^<]+)<\/b>　等级第/g),m=>m[1]))
      .toEqual(ids.map(id=>ROSTER[id].skill.name));
    for(const d of Object.values(ROSTER)) {
      const summary=describeSkill(d,defaults,40,five(d,40,defaults));
      expect(summary,d.id).not.toMatch(/undefined|NaN|筹备|品质|截粮|收编|火攻/);
      expect(summary,d.id).toMatch(/固定技能，无属性突破|属性突破：|含.+ × /);
    }
    expect(ROSTER.G13.skill.name).toBe('遗计');
    expect(describeSkill(ROSTER.G13,defaults)).toMatch(/其他友军遭敌方直击实损.*额外打击来源.*最多 2 队.*160%.*固定技能/);
  });
});