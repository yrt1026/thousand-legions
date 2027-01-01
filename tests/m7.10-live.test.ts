import { deepStrictEqual } from 'node:assert';
import { afterEach, expect, it, vi } from 'vitest';
import { appendEvents, beginBattleRound, buildCityBattleReport } from '../src/engine/combat/battleSession';
import { fightRound } from '../src/m1/combat';
import { liveModel, scene } from '../src/m1/m2Field';
import { ROSTER } from '../src/m1/roster';
import { createRoundKernel, type RoundReply, type RoundRequest } from '../src/m1/roundKernel';
import { requestRound, resetRoundWorker } from '../src/m1/roundWorker';
import { defaults } from '../src/m1/rules';
import { advance, dispatch, roundDays } from '../src/m1/world';
import { frontierOrigins } from '../src/m1/worldMap';
import { setup, wallet } from './m4-combat-fixture';
import { staffed } from './m79-fixture';

afterEach(() => { resetRoundWorker(); vi.unstubAllGlobals(); });

it('同步与复用 Worker 逐轮一致，超时结算只留累计战绩；末轮仍可看实际出手和撤退', async () => {
  const s = staffed('实况结算', ['G05']);
  const city = Object.keys(s.cities).find(id => frontierOrigins(s,id).length)!;
  const limit = s.rules['combat.roundLimit'] = 6;
  dispatch(s, city, [{hero:'G05', troop:'archer_1', count:50}]);
  const b = s.battles[city], enemy = b.units[0], hero = b.units.at(-1)!;
  b.units = [enemy,hero];
  enemy.count = enemy.initialCount = enemy.maxCount = enemy.stats.capacity = enemy.stats.baseline = 100000;
  enemy.stats.toughness = enemy.stats.bravery = enemy.gridMove = 0;
  const sync = structuredClone(s), reference = sync.battles[city];
  const run = createRoundKernel();
  const requests: number[] = [];
  let mirror: RoundRequest['battle'];
  let reply: RoundReply | undefined;
  vi.stubGlobal('Worker',class {
    onmessage?: (message: {data: RoundReply}) => void;
    terminate() {}
    postMessage(request: RoundRequest, transfer: Transferable[]) {
      const copy = structuredClone(request,{transfer});
      if (copy.battle) { requests.push(copy.round); mirror = copy.battle; }
      reply = structuredClone(run(copy));
      this.onmessage?.({data:reply});
    }
  });
  let kills = 0;
  for (let round=1; round<=limit; round++) {
    const before = enemy.count, dt = roundDays(b.m3Rules);
    const apply = await requestRound(b,s.wallet);
    expect(reply?.battle.round).toBe(round);
    expect(reply?.events.every(e=>e.round===round)).toBe(true);
    expect(reply).not.toHaveProperty('frames');
    expect(b.round).toBe(round-1);
    advance(s,dt,apply);
    advance(sync,dt);
    deepStrictEqual([b,s.wallet,s.reports],[reference,sync.wallet,sync.reports]);
    const model = liveModel(b,undefined,1);
    const cast = model.events.find(e=>e.action==='skill')!;
    expect(cast.killed).toBeGreaterThan(0);
    kills += cast.killed!;
    expect(scene(model,[cast],0,0).units.find(u=>u.uid===enemy.uid)?.count).toBe(before);
    expect(scene(model,[cast],0,.5).units.find(u=>u.uid===enemy.uid)?.count).toBe(enemy.count);
    expect(b.events.every(e=>e.round===round && e.action!=='enter')).toBe(true);
    expect(b.recentEvents).toBe(b.events);
    expect(b).not.toHaveProperty('replayFrames');
    expect(mirror?.events).toEqual([]);
    expect(mirror?.recentEvents).toEqual([]);
    expect(mirror).not.toHaveProperty('liveStart');
    expect(mirror).not.toHaveProperty('replayFrames');
  }
  expect(requests).toEqual([0]);
  expect(s.battles[city]).toBeUndefined();
  expect(liveModel(b,undefined,1).events.at(-1)?.action).toBe('retreat');
  const report = s.reports[0];
  expect(report).toMatchObject({result:'timeout',lines:[{kills,damage:kills,actions:limit}],
    summary:{rounds:limit,defenderLost:kills,retreatedCount:1}});
  expect(report.summary.highlights).toContain(`累计施放绝技 ${limit} 次`);
  expect(report.summary).not.toHaveProperty('replay');
  expect(s.cities[city].lastBattleSnapshot?.totalRemainingTroops).toBe(enemy.count);
});

it('断粮暂停和继续不截当轮；换轮即使尚无新行动，也不留旧事件或旧概率诊断', () => {
  const {b,u,enemy} = setup(ROSTER.G05,'archer_1',{...defaults(),'combat.entryGap':6});
  enemy.count = enemy.stats.capacity = 10000;
  const w = wallet(0);
  expect(fightRound(b,w)?.uid).toBe(u.uid);
  const events = Array.from({length:801},(_,i)=>({round:b.round,actorUid:u.uid,actorName:u.name,
    side:u.side,action:'buff' as const,skillId:'balance_art' as const,message:`测试提示 ${i}`}));
  appendEvents(b,events);
  expect(liveModel(b,undefined,0).events).toEqual(events);
  // 附技即便使用独立技能动画，也不能当成主动施放加进战报。
  appendEvents(b,[{...events[0],action:'skill',skillName:'追加伤害'}]);
  w.grain = 500;
  expect(fightRound(b,w,true)).toBeNull();
  expect(liveModel(b,undefined,1).events.slice(0,events.length)).toEqual(events);
  b.m1!.idleTrials = [{round:b.round,actorUid:u.uid,actorName:u.name,attemptedSkill:'过往诊断',procChance:.5}];
  beginBattleRound(b);
  expect(b.events.length).toBe(0);
  expect(b.recentEvents.length).toBe(0);
  expect(b.m1!.idleTrials?.length??0).toBe(0);
  expect(buildCityBattleReport(b,1,0).highlights).toContain('累计施放绝技 1 次');
});

it('反击按实际技能来源标记，合并反击不重复；通用反击不套用武将特效', () => {
  for (const id of ['G16','G24','G07']) {
    const {b,enemy} = setup(ROSTER[id],'infantry_1',{...defaults(),'combat.entryGap':6,'combat.attacker.riposte':100});
    enemy.count = enemy.stats.capacity = 10000;
    fightRound(b,wallet());
    const counters = b.events.filter(e=>e.action==='counter');
    expect(counters).toHaveLength(1);
    expect(counters[0].skillId).toBe(id==='G07'?undefined:ROSTER[id].skill.id);
    expect(b.m1!.skillCount??0).toBe(b.events.filter(e=>e.action==='skill' && e.attemptedSkill).length);
  }
});
