import { createElement as h } from 'react';
import { renderToStaticMarkup as render } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import { App, CampaignMenu, Dispatch, FinishDialog, Summary, World } from '../src/m1/App';
import { Panels } from '../src/m1/Panels';
import { createShell } from '../src/m1/useCampaign';
import { startCampaign } from '../src/m1/world';
import { CourtSession, Selection, trialPlan } from '../src/m1/Court';
import { Contributions, recordedSkill } from '../src/m1/panelsShared';
import { conditionalOdds, suitable } from '../src/m1/strategy.params';
import { recruit } from '../src/m1/economy';
import { rewardPreview } from '../src/m1/saves';
import { staffed } from './m79-fixture';
import { inactiveEffect } from '../src/m1/armoryInfo';
import { previewAutoEquip } from '../src/m1/autoEquip';
import { makeGear } from '../src/m1/gear';
import { SeededRNG } from '../src/engine/rng';
import { frontierOrigins } from '../src/m1/worldMap';

const retired = /筹备|霸业点|霸业成长|新手目标|里程碑|data-goal=|局外成长|求贤|data-grade|undefined品/;

it('§33 新局登记和零将续档都打开酒馆，已招募后不强制打开；终局只列战绩', async () => {
  const s = startCampaign('酒馆入口');
  expect(s.hired).toEqual([]);
  expect(s.heroes).toEqual({});
  expect(s.tavern.slots).toHaveLength(5);
  const save = vi.fn(async () => {});
  const shell = createShell({ save, advance:vi.fn(), check:vi.fn() }).getState;
  await shell().transition(() => s,'registered');
  expect(shell().stack).toEqual([{ panel:'tavern', target:'' }]);
  expect(save).not.toHaveBeenCalled();
  shell().close();
  expect(shell().stack).toEqual([]);
  await shell().transition(() => s);
  expect(shell().stack[0]?.panel).toBe('tavern');
  recruit(s,s.tavern.slots[0].id!,0);
  await shell().transition(() => s);
  expect(shell().stack).toEqual([]);
  const record = render(h(CourtSession,{auto:s}));
  expect(record).toContain('招募 1 人');
  expect(record).toContain('会战 0 场');
  s.outcome = 'abandon';
  s.receipt = rewardPreview(s);
  await shell().transition(() => s);
  expect(shell().stack).toEqual([]);
  const title = render(h(App));
  expect(title).toContain('继续征战');
  expect(title).toContain('新局');
  const end = render(h(Summary,{s}));
  expect(end).toContain('战绩');
  expect(end).toContain('新局');
  const trial = render(h(Selection,{trial:true,start:vi.fn()}));
  expect(trial).toContain('试调新局 · 前往酒馆');
  expect(trial).not.toMatch(/disabled|role="alert"/);
  const trialStart = startCampaign('试调入口',trialPlan(null));
  await shell().transition(() => trialStart,'registered');
  expect(shell().stack).toEqual([{panel:'tavern',target:''}]);
  expect(shell().s?.trial).toBe('默认试调');
  expect(title+record+trial+end+render(h(FinishDialog,{s}))).not.toMatch(retired);
});

it('§33 无人时武将与已有装备均可查看，出征不可提交，装备品质仍可筛选', () => {
  const s = startCampaign('空名册界面');
  s.gear = [makeGear(new SeededRNG('装备'),s.rules,1,'fixture','铁匠铺')];
  const target = Object.keys(s.cities).find(id => frontierOrigins(s,id).length)!;
  const view = (panel:string) => render(h(Panels,{s,panel,target:'',rate:0,open:vi.fn(),close:vi.fn(),run:vi.fn(),speed:vi.fn()}));
  expect(view('heroes')).toContain('酒馆');
  expect(view('gear')).toContain('全部品质');
  expect(view('gear')).not.toContain('data-recipient=');
  const dispatch = render(h(Dispatch,{s,target}));
  expect(dispatch).toMatch(/data-testid="confirm-dispatch"[^>]*disabled/);
  const views=[dispatch,render(h(World,{s})),render(h(CampaignMenu,{s,stack:[]})),...['heroes','gear','tech','reports','forge','trade','exchange','tavern'].map(view)];
  expect(views.join('').match(retired)).toBeNull();
});

it('§33 仁德与青囊按治疗公式保底，轻装及治疗说明不再引用旧加成', () => {
  const s = staffed('治疗军略',['G09']);
  s.rules['combat.procMax'] = 0;
  expect(['援护','振奋','妙手回春'].map(id => suitable(s,id))).toEqual([true,true,false]);
  expect(recordedSkill(s.roster.G09,{growthPoints:0}).name).toBe('仁德');
  s.strategy.chosen=['援护','妙手回春','轻装'];
  const preview = (troop:'infantry_1'|'archer_1') => render(h(Contributions,{s,order:{hero:'G09',troop,count:1,preference:'nearest'}}));
  expect(preview('infantry_1')).not.toContain('无主动治疗');
  expect(preview('archer_1')).toContain('无主动治疗');
  const cards = render(h(Panels,{s,panel:'tech',target:'',rate:0,open:vi.fn(),close:vi.fn(),run:vi.fn(),speed:vi.fn()}));
  expect(cards).toMatch(/仁德.*20%.*统帅.*500%/);
  expect(cards).toMatch(/青囊济世.*18%.*智谋.*25%/);
  expect(cards).not.toMatch(retired);
  s.rules['skill.convert.heal']=101;
  s.rules['skill.convert.healRate']=2;
  expect(suitable(s,'妙手回春')).toBe(false); // 需至少缺100兵，而统帅上限不足101
  s.rules['skill.convert.healRate']=500;
  expect(suitable(s,'妙手回春')).toBe(true);
  const medic = staffed('青囊军略',['G27']);
  medic.rules['combat.procMax']=0;
  expect(suitable(medic,'妙手回春')).toBe(true);
  medic.rules['skill.green_sac.healRate']=0;
  expect(suitable(medic,'妙手回春')).toBe(false);
  medic.rules['skill.green_sac.heal']=0;
  expect(suitable(medic,'援护')).toBe(false);
});

it('§33 主动直伤保底与预览按发动条件、同批格数和剩余守军判断，不把追加技或连击段数算作目标', () => {
  for (const hero of ['G03','G05','G12','G14'] as const) {
    const s = staffed('主动军略',[hero]);
    expect(suitable(s,'先声夺人'),hero).toBe(true);
    expect(suitable(s,'策应'),hero).toBe(true);
    expect(inactiveEffect(s,hero,'chain'),hero).toBe('');
    s.rules['combat.procMax']=0;
    const guaranteed = hero==='G05' || hero==='G12';
    expect(suitable(s,'先声夺人'),hero).toBe(guaranteed);
    expect(conditionalOdds(s.rules,s).find(x=>x.includes('第 1 抽·保底'))?.includes('先声夺人'),hero).toBe(guaranteed);
    s.rules['combat.procMax']=75;
    s.rules['strategy.策应.min']=({G03:4,G05:10,G12:10,G14:6})[hero]!;
    expect(suitable(s,'策应'),hero).toBe(false);
    s.rules['strategy.策应.min']=2;
    for (const city of Object.values(s.cities)) Object.assign(city,{garrisonUnits:[],guards:{teams:1}});
    expect(suitable(s,'策应'),hero).toBe(false);
  }
  const s = staffed('普攻后附加',['G08','G28']);
  expect(suitable(s,'先声夺人')).toBe(false);
  expect(inactiveEffect(s,'G28','chain')).toBeTruthy();
});

it('§33 无双突进和后发制人不显示普通技能射程限制；强弓只增加普通射程', () => {
  const s=staffed('全场索敌',['G02','G05']);
  s.strategy.chosen=['强弓'];
  for(const [hero,troop] of [['G02','cavalry_1'],['G05','archer_1']] as const) {
    const view=render(h(Contributions,{s,order:{hero,troop,count:1}}));
    expect(view).toContain('普攻射程');
    expect(view).toContain('全场索敌');
    expect(view).not.toMatch(/技能射程 \d+ 格/);
  }
});

it('§33 借力识别反伤、概率反击与必定反击；错配兵种时仅通用反应仍可用', () => {
  for (const hero of ['G04','G16','G24']) {
    const s=staffed('反应军略',[hero]);
    s.strategy.chosen=['借力'];
    const view = (troop:'infantry_1'|'archer_1') => render(h(Contributions,{s,order:{hero,troop,count:1}}));
    expect(suitable(s,'借力'),hero).toBe(true);
    expect(view('infantry_1')).not.toContain('无反击或反伤');
    expect(view('archer_1')).toContain('无反击或反伤');
    s.rules['combat.attacker.riposte']=10;
    expect(view('archer_1')).not.toContain('无反击或反伤');
    if (hero==='G16') {
      s.rules['skill.evil_guard.riposte']=0;
      expect(suitable(s,'借力')).toBe(false);
    }
  }
});

it('§33 配装预览区分反击加攻和反伤，新增主动伤害技可用连环', () => {
  for (const hero of ['G16','G05']) {
    const s=staffed('配装技能',[hero]);
    const item=makeGear(new SeededRNG('试穿'),s.rules,1,'fixture','铁匠铺');
    item.base={key:'toughness',value:50};
    item.special=[{key:'chain',value:1}];
    s.gear.push(item);
    const row=previewAutoEquip(s,hero).changes[0];
    if (hero==='G05') expect(row.added).toContain('chain');
    else {
      expect(row.added).not.toContain('chain');
      expect(row.skillChanges.map(x=>x.key)).not.toContain('reflectBase');
      expect(row.skillChanges.some(x=>x.axis==='toughness' && x.after>x.before)).toBe(true);
    }
  }
});
