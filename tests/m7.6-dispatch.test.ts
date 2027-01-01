import { createElement } from 'react';
import { renderToStaticMarkup as render } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import { Dispatch, draftIssue, editDraft, initialDraft, selectAll, toggleDraft } from '../src/m1/App';
import { dismissHero, previewDismiss } from '../src/m1/dismiss';
import { muster } from '../src/m1/dispatchDraft';
import { cap, equip, finalFive, recommended } from '../src/m1/economy';
import { priceFor } from '../src/m1/tavern';
import { startCampaign, dispatch } from '../src/m1/world';
import { frontierOrigins } from '../src/m1/worldMap';
import { hire as hireTarget } from './m79-fixture';

function setup() {
  const s = startCampaign('全选与失效草案');
  s.wallet.gold=10000;
  hireTarget(s,'G04','G06');
  const target = Object.keys(s.cities).find(id => frontierOrigins(s,id).includes('home'))!;
  function hire() {
    s.wallet.gold = Math.max(s.wallet.gold,priceFor(s));
    hireTarget(s,'G04');
  }
  hire();
  s.strategy.chosen = ['韩信点兵','韩信点兵','轻装'];
  return {s,target,hire};
}

it('整批预计算与逐人五维、带兵上限、推荐一致，叠级军略和装备不重复计入', () => {
  const {s,target} = setup();
  s.strategy.chosen.push('勇冠三军','运筹帷幄','兵贵神速','铁壁铜墙','铁壁铜墙');
  s.gear.push({id:'command',name:'帅印',slot:'weapon',city:'home',material:1,quality:2,
    base:{key:'leadership',value:29},normal:[{key:'leadershipPct',value:9}],special:[]});
  equip(s,'G04#2','command');
  for (const row of muster(s,target).rows) {
    expect(row.stats).toEqual(finalFive(s,row.g));
    expect(row.limit).toBe(cap(row.g,s));
    expect(row.suggestion).toEqual(recommended(s,row.id));
  }
});

it('全选按上限与个体编号排序；手动覆盖只确认一次，未改动的命令可复用', () => {
  const {s,target} = setup();
  const sorted = Object.values(s.heroes).sort((a,b) => cap(b,s) - cap(a,s) || a.id.localeCompare(b.id));
  const [first,second,last] = sorted;
  s.wallet.troops = cap(first,s) + 1;
  const d = toggleDraft(editDraft(initialDraft(s,target),last.id,{count:2}),last.id);
  const confirm = vi.fn(() => false);
  expect(selectAll(s,target,d,confirm)).toBe(d);
  expect(confirm).toHaveBeenCalledTimes(1);
  const all = selectAll(s,target,d,() => true);
  expect(all.team).toEqual([first.id,second.id]);
  expect(all.orders[first.id]).toBe(d.orders[first.id]);
  expect(all.orders[second.id].count).toBe(1);
  expect(all.manual).toEqual([last.id]);
  expect(draftIssue(s,target,all)).toBe('');
  s.wallet.troops--;
  expect(draftIssue(s,target,all)).toContain('预备兵不足');
});

it('旧档增援全选沿用开战上限、坚壁与入口，不把最新试调参数套入旧战', () => {
  const {s,target} = setup();
  dispatch(s,target,[{hero:'G06',troop:'archer_1',count:1}]);
  s.battles[target].m3Rules=Object.fromEntries(Object.entries(s.rules).filter(([k])=>!/^skill\.G\d\d\./.test(k)));
  const limit = cap(s.heroes.G04,s,s.battles[target].m3Rules);
  s.rules['growth.minCap'] = limit + 100;
  s.wallet.troops = limit + 3;
  const d = editDraft(initialDraft(s,target),'G04',{troop:'infantry_1',wall:true,preference:'highest_attack'});
  const all = selectAll(s,target,d);
  expect(all.team).toEqual(['G04','G04#2']);
  expect(all.orders.G04).toMatchObject({count:limit,wall:true,from:'home',preference:'highest_attack'});
  expect(all.orders['G04#2'].count).toBe(3);
  expect(draftIssue(s,target,editDraft(all,'G04',{count:limit+1}))).toContain(`至 ${limit}`);
});

it('恢复草案时已解雇者阻断整批；显式移除后保留其他人的手动设定，不代选同模板', () => {
  const {s,target,hire} = setup();
  let draft = editDraft(initialDraft(s,target),'G04#2',{count:13,troop:'cavalry_1',preference:'lowest_troops'});
  draft = toggleDraft(toggleDraft(draft,'G04'),'G04#2');
  dismissHero(s,previewDismiss(s,'G04'));
  hire();
  const view = (d:typeof draft) => render(createElement(Dispatch,{s,target,book:{last:{target,draft:d},troops:new Map()}}));
  expect(draftIssue(s,target,draft)).toContain('已解雇');
  const html = view(draft);
  expect(html).toContain('移除失效勾选');
  expect(html).toMatch(/data-testid="confirm-dispatch"[^>]*disabled/);
  expect(html).not.toContain('data-testid="dispatch-G04"');
  expect(html).toContain('data-testid="dispatch-G04#3"');
  expect(html).not.toMatch(/data-testid="dispatch-G04#3"[^>]*checked/);
  const restored = toggleDraft(draft,'G04');
  expect(restored.team).toEqual(['G04#2']);
  expect(draftIssue(s,target,restored)).toBe('');
  expect(view(restored)).toContain(`${s.heroes['G04#2'].name} · 13 兵`);
  expect(restored.orders['G04#2']).toMatchObject({count:13,troop:'cavalry_1',preference:'lowest_troops'});
});
