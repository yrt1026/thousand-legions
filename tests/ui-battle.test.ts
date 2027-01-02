import { expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { Battle, BattleControls } from '../src/m1/panelsBattle';
import { Reports } from '../src/m1/panelsReports';
import { advance, createCampaign, dispatch } from '../src/m1/world';
import { finalFrame } from '../src/m1/useCampaign';
import { layout, type Event, type Unit } from '../src/m1/m2Field';
import { drawUnits } from '../src/m1/m2Units';
import { ROSTER } from '../src/m1/roster';

it('快进群攻逐格核对身份：换防不借牌，也不吞掉同击的实损、闪避和未破防', () => {
  const field = { cols: 12, rows: 9, entrances: [], cityDefenseBonusPct: 0 };
  const v = layout(field, 840, 600);
  const caster: Unit = { uid: 'a', side: 'attacker', generalId: 'G02#2', name: '吕布', col: 3, row: 3,
    category: 'cavalry', tier: 1, count: 100, maxCount: 100 };
  const targets: Unit[] = [4,5,6,7].map(col => ({ ...caster, side:'defender', uid:`t${col}`, col, generalId:undefined }));
  const event: Event = { round:1, side:'attacker', actorUid:caster.uid, actorName:caster.name, from:caster,
    action:'skill', skillId:'peerless', skillName:'无双', message:'无双', targetUids:targets.map(t=>t.uid),
    targetPositions:targets, targetResults:targets.map((t,i)=>({ uid:t.uid, ...[{killed:7},{killed:23},{dodged:true},{blocked:true}][i] })) };
  const art = { 'skill:G02':{ width:128, height:128 } as HTMLImageElement };
  const units = [caster, targets[0], {...targets[1],uid:'replacement'}, ...targets.slice(2)];
  const labels:string[] = [], impacts:number[] = [];
  const ctx = new Proxy({ measureText:(s:string)=>({width:s.length*10}), fillText:(s:string)=>labels.push(s),
    drawImage:(img:HTMLImageElement,x:number,_y:number,w:number)=>{ if(img===art['skill:G02']) impacts.push(x+w/2); },
  },{ get:(obj,key)=>Reflect.get(obj,key)??(()=>{}) }) as unknown as CanvasRenderingContext2D;
  const paint = (e:Event, visibleUnits=units) => drawUnits(ctx,v,{ field, round:1, rate:8, events:[e], units:visibleUnits, shot:{ event:e,t:.65 } },art,[],1,undefined,ROSTER);
  paint(event);
  expect(impacts).toEqual([expect.closeTo(v.point(targets[0]).x)]);
  expect(labels).toEqual(expect.arrayContaining(['−7','闪避','未破防']));
  expect(labels).not.toContain('−23');
  paint(event,[caster,...targets]);
  expect(impacts.slice(1)).toEqual(expect.arrayContaining([
    expect.closeTo(v.point(targets[0]).x),expect.closeTo(v.point(targets[1]).x),
  ]));
  expect(impacts).toHaveLength(3); // 仅两格实际扣兵；闪避与格挡无技能命中贴图。
  paint({...event, action:'counter', skillId:'counter_strike'});
  expect(impacts).toHaveLength(3); // 反击不串用发动者的武将技贴图。
});

it('实况收起事件、决胜轮展开并保留调速；战果兵损条只用结算实录', () => {
  const s=createCampaign('battle-scene','G02','G08');
  const road=s.roads.find(e=>e.from==='home'||e.to==='home')!;
  const target=road.from==='home'?road.to:road.from;
  dispatch(s,target,[{hero:'G02',troop:'cavalry_1',count:120},{hero:'G08',troop:'archer_1',count:90}]);
  const b=s.battles[target];
  const props={s,target,panel:'battle',rate:8 as const,run:()=>false,open(){},close(){},speed(){}};
  const live=renderToStaticMarkup(createElement(Battle,props));
  for(const name of ['hud_flag_ally','hud_flag_defender','战况记录','兵力对比']) expect(live).toContain(name);
  expect(live).toMatch(/<details class="mv-journal">/);
  for(let i=0;i<10 && s.battles[target];i++) advance(s,s.rules['combat.roundDays']);
  const report=s.reports[0], finale=finalFrame(report,8,b);
  expect(finale).toBeDefined();
  const deciding=renderToStaticMarkup(createElement(Battle,{...props,finale}));
  expect(deciding).toMatch(/<details class="mv-journal" open="">/);
  expect(deciding).not.toContain('全军撤退');
  // 决胜轮刚起播时，顶部守军兵力随当前动画帧显示，不在出手前就提前归零。
  if (finale!.model.events.length && finale!.model.previous?.some(u => u.side === 'defender' && u.count > 0)) {
    expect(deciding).not.toContain('守军 0');
  }
  const controls=renderToStaticMarkup(createElement(BattleControls,{...props,finale}));
  expect(controls).toContain('view_speed');
  expect(controls).toContain('action_pause');
  expect(controls).toMatch(/aria-pressed="true"[^>]*>8×/);
  const html=renderToStaticMarkup(createElement(Reports,{...props,target:report.id,panel:'reports'}));
  expect(html).toContain('outcome_victory');
  expect(html).toContain(`aria-label="我军损兵 ${report.lines.reduce((n,l)=>n+l.lost,0)} / 210"`);
  expect(html).toContain(`aria-label="歼敌 ${report.summary.defenderLost} / ${report.summary.defenderInitial}"`);
  expect(html).not.toMatch(/回放|<canvas|outcome_defeat/);
});
