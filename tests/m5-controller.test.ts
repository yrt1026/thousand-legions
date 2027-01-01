import { expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { BattleReportModal } from '../src/ui/canvas/BattleReportModal';
import {
  autoResolveCityBattle, createNewCampaign, dispatchArmy, estimateArmyMarch, executeGameCommand,
  finalizeCompletedBattle, getGeneralGrainReducePct, retreatAllBattleUnitsCommand, stepWatchedBattleRound, stepWatchedBattleUnit, tickWorldClock,
} from '../src/engine/gameController';
import { getNeighborCities } from '../src/engine/map';
import {
  advanceWorldDays, autoFillGeneral, buildBattleGeneralSnapshot, computeEmpireModifiers, enterSecretRealm,
  equipItem, recruitFromTavern, setGeneralBattleConfig, stepWorldClock,
} from '../src/engine/economy';
import type { CampaignVault } from '../src/types/state';

it('新周目只继承库、卡与资格，基线及实际资产隔离，首批免费不耗令', () => {
  const vault: CampaignVault = { generals: {}, equipment: {}, gems: [], cards: { G31: 1 }, qualifications: ['G31'] };
  const game = createNewCampaign({ seed: 'M5-01', destinyId: 'xu', ascensionLevel: 21, vault, choosingVault: true });
  expect(game.version).toBe(5);
  expect(game.ascensionLevel).toBe(21);
  expect(game.choosingVault).toBe(true);
  expect(game.items).toMatchObject({ expBooks: 0, recruitToken: 5, darkIron: 0, protectionTickets: 0, souls: 0 });
  expect(game.gold).toBe(60);
  expect(game.freeExp).toBe(0);
  expect(game.resources.copper).toBe(18000);
  expect(game.tavern).toHaveLength(4);
  game.cards.G31++;
  game.qualifications.push('G32');
  game.vault.cards.G31++;
  expect(game.baseline).toEqual(vault);
  expect(vault.cards.G31).toBe(1);
  expect(game.baseline.qualifications).toEqual(['G31']);
});

it('无旧库和经验书的首城实战：首批酒馆、赠装、预备兵、行军与会战归算', () => {
  const game = createNewCampaign({ seed: 'FIRST-12' });
  expect(game.destinyId).toBe('yong');
  const [first, , third] = game.tavern;
  for (const t of [first, third]) expect(recruitFromTavern(game, t.id).ok).toBe(true);
  const gens = Object.values(game.generals);
  const city = getNeighborCities(game.cities, game.roads, gens[0].currentCityId).find(c => c.tier === 1)!;
  expect(equipItem(game, gens[0].id, Object.values(game.equipment)[0].id).ok).toBe(true);
  const troops = ['infantry_1', 'cavalry_1', 'archer_1', 'infantry_1', 'cavalry_1'] as const;
  for (const [i, gen] of gens.entries()) {
    if (i < 2) expect(setGeneralBattleConfig(game, gen.id, { pills: { power: true, defense: true, vitality: true } }).ok).toBe(true);
    expect(autoFillGeneral(game, gen.id, troops[i]).ok).toBe(true);
    expect(dispatchArmy(game, gen.id, city.id, 'attack', 25).ok).toBe(true);
  }
  expect(game.items.expBooks).toBe(0);
  game.clockSpeed = 8;
  for (let i = 0; i < 500 && game.clockSpeed; i++) tickWorldClock(game, 100);
  const saved = JSON.parse(JSON.stringify(game));
  const report = autoResolveCityBattle(game, city.id)!;
  expect(report).toMatchObject({ victory: true, defenderLost: 660, attackerTeams: 5 });
  expect(report.rewards?.generals.reduce((n, g) => n + g.kills, 0)).toBe(660);
  expect(report.rewards?.firstClear).toContain('黄金×10');
  expect(city.owner).toBe('player');
  expect(game.armies).toEqual({});
  expect(autoResolveCityBattle(saved, city.id)).toEqual(report);
  expect(saved.rngState).toBe(game.rngState);
  expect(saved.items).toEqual(game.items);
});

function battlefield(count = 1, destinyId: 'qing' | 'you' = 'qing') {
  const game = createNewCampaign({ seed: 'M5-02', destinyId });
  const generals = Object.values(game.generals);
  const neighbors = getNeighborCities(game.cities, game.roads, generals[0].currentCityId);
  const cities = neighbors.sort((a, b) => a.tier - b.tier);
  for (let i = 0; i < count; i++) {
    if (!generals[i].troopTypeId) {
      generals[i].troopTypeId = 'infantry_1';
      generals[i].troopCount = 100;
    }
    const march = dispatchArmy(game, generals[i].id, cities[i].id, 'attack', 10);
    expect(march.ok, march.error).toBe(true);
    march.data!.edgeTotalDays = 0.1;
  }
  game.clockSpeed = 1;
  for (let i = 0; i < 3; i++) tickWorldClock(game, 100);
  return { game, cities, generals, city: cities[0], session: game.activeBattles[cities[0].id] };
}

it('出征只走相邻道路，调防可穿己城；装备行军加速体现在预览与实际', () => {
  const { game, cities, generals: [gen] } = battlefield(0);
  const frontier = cities.find(c => getNeighborCities(game.cities, game.roads, c.id).some(n => n.owner === 'neutral' && !cities.includes(n)))!;
  frontier.owner = 'player';
  const distant = getNeighborCities(game.cities, game.roads, frontier.id).find(n => n.owner === 'neutral' && !cities.includes(n))!;
  expect(dispatchArmy(game, gen.id, distant.id).ok).toBe(false);
  distant.owner = 'player';
  const before = estimateArmyMarch(game, gen.id, distant.id, 'transfer');
  const eq = Object.values(game.equipment)[0];
  gen.equipmentIds.weapon = eq.id;
  eq.equippedByGeneralId = gen.id;
  eq.affixes = [{ key: 'marchSpeedPct', label: '行军速度', value: 100, isPercent: true }];
  const after = estimateArmyMarch(game, gen.id, distant.id, 'transfer');
  expect(after.totalDays!).toBeLessThan(before.totalDays!);
  const army = dispatchArmy(game, gen.id, distant.id, 'transfer').data!;
  const start = game.dayFloat;
  for (let i = 0; i < 600 && game.armies[army.id]; i++) tickWorldClock(game, 100);
  expect(gen.currentCityId).toBe(distant.id);
  expect(game.dayFloat - start).toBeCloseTo(after.totalDays!, 1);
});

it('撤回未出手队伍无保底，无击破不掷；不会把主随机数回退到战斗游标', () => {
  const { game, city, generals: [gen] } = battlefield();
  game.rngState = 123;
  expect(retreatAllBattleUnitsCommand(game, city.id).ok).toBe(true);
  expect(gen.exp).toBe(0);
  expect(game.rngState).toBe(123);
  expect(game.reports[0].rewards?.teams.every(t => !t.defeated && !t.drops.length)).toBe(true);
  expect(city.lastBattleSnapshot?.outcome).toBe('retreated');
  expect(finalizeCompletedBattle(game, city.id)).toBeNull();
});

it.each(['撤退', '攻克'])('幽天命·%s：场外待命不算参战；已进场未出手算首战、战绩为零', outcome => {
  const { game, city, session, generals: [first, late] } = battlefield(1, 'you');
  const origin = game.cities[late.currentCityId];
  const before = origin.grainStock;
  expect(autoFillGeneral(game, late.id, 'infantry_1').ok).toBe(true);
  // 攻克后移驻无校场城池，超编部分应回原封地预备兵，合计不变。
  const fief = game.fiefs[late.fiefId!];
  const troops = () => first.troopCount + late.troopCount + Object.values(fief.reserveTroops).reduce((n, v) => n + v, 0);
  const beforeTroops = troops();
  const march = dispatchArmy(game, late.id, city.id, 'attack', 10).data!;
  march.edgeTotalDays = 0.1;
  advanceWorldDays(game, 0.1, {}, true);
  const waiting = session.units.find(u => u.generalId === late.id)!;
  expect(waiting.waitingToEnter).toBe(true);
  expect(session.turnCursor).toBe(0);
  const destination = outcome === '攻克' ? city : origin;
  const expectedGrain = outcome === '攻克'
    ? city.grainStock + session.units.filter(u => u.side === 'attacker').reduce((n, u) => n + u.grainRemaining, 0)
    : before + session.units.find(u => u.generalId === first.id)!.grainRemaining;
  if (outcome === '攻克') {
    session.status = 'attacker_win';
    finalizeCompletedBattle(game, city.id);
  } else {
    expect(retreatAllBattleUnitsCommand(game, city.id).ok).toBe(true);
  }
  const report = game.reports[0];
  expect(game.armies).toEqual({});
  expect(late).toMatchObject({ status: 'idle', currentCityId: destination.id, troopTypeId: 'infantry_1', exp: 0 });
  expect(late.troopCount).toBeGreaterThan(0);
  expect(troops()).toBe(beforeTroops);
  expect(destination.grainStock).toBe(expectedGrain);
  expect(report.attackerTeams).toBe(1);
  expect(first.battlesFought).toBe(1);
  expect.soft(late.battlesFought).toBe(0);
  expect.soft(report.rewards?.generals).toEqual([expect.objectContaining({ generalId: first.id, exp: 0 })]);
  const mods = computeEmpireModifiers(game);
  const firstCrit = buildBattleGeneralSnapshot(game, first, mods).critChancePct;
  expect(buildBattleGeneralSnapshot(game, late, mods).critChancePct - firstCrit).toBeCloseTo(0.1);
});

it('05 撤退重进按残兵降概率、灭队不重掷，日恢复后可再杀再掉，补满回到完整概率', () => {
  const { game, city, session, generals: [gen] } = battlefield();
  const target = session.units.find(u => u.side === 'defender')!;
  const team = city.garrisonUnits.find(t => t.id === target.garrisonTeamId)!;
  const sand = game.items.emery;
  const gold = game.gold;
  const reenter = () => {
    const army = dispatchArmy(game, gen.id, city.id, 'attack', 10).data!;
    army.edgeTotalDays = 0.1;
    advanceWorldDays(game, 0.1, {}, true);
    return game.activeBattles[city.id].units.find(u => u.garrisonTeamId === team.id);
  };
  function defeatAndRetreat() {
    const enemy = reenter()!;
    expect(enemy.initialCount).toBe(team.count);
    enemy.count = 0;
    enemy.alive = false;
    // 同一组独立判定：黄金掷出约 19.1%，砂约 4.54%，不改开战兵力。
    game.rngState = 1370;
    expect(retreatAllBattleUnitsCommand(game, city.id).ok).toBe(true);
    expect(team.count).toBe(0);
    return game.reports[0].rewards!.teams.find(t => t.uid === enemy.uid)!;
  }
  target.count = target.maxCount / 2;
  retreatAllBattleUnitsCommand(game, city.id);
  expect(team.count).toBe(team.maxCount / 2);
  expect(defeatAndRetreat()).toMatchObject({ q: 0.5, drops: ['金刚砂×5'] });
  expect(game.items.emery).toBe(sand + 5);
  expect(reenter()).toBeUndefined();
  const rng = game.rngState;
  retreatAllBattleUnitsCommand(game, city.id);
  expect(game.rngState).toBe(rng);
  expect(game.items.emery).toBe(sand + 5);
  advanceWorldDays(game, 1, {}, true);
  expect(team.count).toBe(Math.ceil(team.maxCount * 0.06));
  const q = team.count / team.maxCount;
  expect(defeatAndRetreat()).toMatchObject({ q, drops: ['金刚砂×5'] });
  expect(game.items.emery).toBe(sand + 10);
  expect(game.gold).toBe(gold);
  advanceWorldDays(game, 17, {}, true);
  expect(team.count).toBe(team.maxCount);
  expect(defeatAndRetreat()).toMatchObject({ q: 1, drops: ['黄金×1', '金刚砂×5'] });
  expect(game.items.emery).toBe(sand + 15);
  expect(game.gold).toBe(gold + 1);
});

it('旧时钟入口附加观测回调不应替换会战或行军逻辑', () => {
  const { game, cities: [city], generals: [gen] } = battlefield(0);
  const march = dispatchArmy(game, gen.id, city.id).data!;
  march.edgeTotalDays = 0.1;
  let observed = 0;
  const hooks = { onSubTick: () => { observed++; }, onArmyArrived: () => false };
  game.clockSpeed = 8;
  stepWorldClock(game, 100, hooks);
  expect(march.status).toBe('in_battle');
  game.clockSpeed = 8;
  stepWorldClock(game, 100, hooks);
  expect(observed).toBeGreaterThan(0);
  expect(game.activeBattles[city.id].roundAccumulatorDays).toBeLessThan(0.25);
});

it('含装备的出征粮减免上限和战场实际快照一致', () => {
  const { game, generals: [gen] } = battlefield(0);
  const eq = Object.values(game.equipment)[0];
  eq.affixes = [{ key: 'battleGrainReducePct', label: '战场耗粮减免', value: 90, isPercent: true }];
  expect(equipItem(game, gen.id, eq.id).ok).toBe(true);
  const snapshot = buildBattleGeneralSnapshot(game, gen, computeEmpireModifiers(game));
  expect(getGeneralGrainReducePct(game, gen)).toBe(snapshot.battleGrainReducePct);
});

it('同日两军先后抵达同一城，前军撤退无掉落后不将后军误判为重复结算', () => {
  const { game, cities: [city], generals } = battlefield(0);
  for (const [i, gen] of generals.slice(0, 2).entries()) {
    gen.troopTypeId = 'infantry_1';
    gen.troopCount = 100;
    dispatchArmy(game, gen.id, city.id).data!.edgeTotalDays = (i + 1) * 0.1;
  }
  for (let i = 0; i < 2; i++) {
    game.clockSpeed = 8;
    tickWorldClock(game, 100);
    expect(retreatAllBattleUnitsCommand(game, city.id).ok).toBe(true);
    expect(game.reports).toHaveLength(i + 1);
    expect(generals[i].status).toBe('idle');
  }
  expect(game.armies).toEqual({});
  expect(game.reports[0].id).not.toBe(game.reports[1].id);
});

it('战绩恰好半点时一次四舍五入，不因浮点误差少一分', () => {
  const { game, city, session } = battlefield();
  const attacker = session.units.find(u => u.side === 'attacker')!;
  attacker.totalKills = 31;
  attacker.totalDamageDealt = 1650;
  expect(city.tier).toBe(1);
  retreatAllBattleUnitsCommand(game, city.id);
  expect(game.reports[0].rewards?.generals[0].exp).toBe(58);
});

it('全灭按个人 K/D 归算并入池，半血守军仅掷一次，读档无重复', () => {
  const { game, city, session, generals: [gen] } = battlefield();
  const attacker = session.units.find(u => u.side === 'attacker')!;
  const target = session.units.find(u => u.side === 'defender')!;
  target.initialCount = target.maxCount / 2;
  target.count = 0;
  target.alive = false;
  attacker.totalKills = target.initialCount;
  attacker.totalDamageDealt = 5000;
  attacker.count = 0;
  attacker.alive = false;
  gen.level = 40;
  session.status = 'defender_win';
  const report = finalizeCompletedBattle(game, city.id)!;
  const exp = Math.round((1.4 * target.initialCount + 20) * (1 + city.tier * 0.15));
  expect(game.freeExp).toBe(exp);
  expect(report.rewards?.generals).toEqual([expect.objectContaining({ kills: target.initialCount, damage: 5000, exp, overflow: exp })]);
  expect(report.rewards?.teams.filter(t => t.defeated)).toEqual([expect.objectContaining({ q: 0.5 })]);
  expect(gen.injuryDaysRemaining).toBe(10);
  expect(city.owner).toBe('neutral');
  const restored = JSON.parse(JSON.stringify(game));
  expect(autoResolveCityBattle(restored, city.id)).toBeNull();
  expect(restored.freeExp).toBe(exp);
  expect(restored.reports[0].rewards).toEqual(report.rewards);
});

it.each([1, 2, 3, 4, 5, 6, 7, 8, 9, 10])('T%i 首破独立入账，不产生旧材料或俘虏', tier => {
  const { game, city, session } = battlefield();
  game.ascensionLevel = 3;
  city.tier = tier;
  city.kind = tier === 10 ? 'luoyang' : [7, 9].includes(tier) ? 'famous' : 'inner';
  city.wildGeneralId = 'G01';
  game.secretRealms.julu.adjacentCityId = city.id;
  session.status = 'attacker_win'; // 单独测试首破，不触发击破掷骰
  const report = finalizeCompletedBattle(game, city.id)!;
  expect(report.rewards?.firstClear?.length).toBeGreaterThan(0);
  expect(game.gold).toBe(60 + Math.round([0, 10, 15, 25, 50, 60, 80, 150, 180, 300, 1000][tier] * 1.3 * 1.2));
  expect(game.items.protectionTickets).toBe(tier === 9 ? 2 : tier === 10 ? 5 : 0);
  expect(game.items.recruitToken).toBe(tier === 7 ? 1 : tier === 9 ? 2 : 0);
  expect(game.items.classBook1).toBe(tier === 3 ? 2 : 1);
  expect(game.items.classBook2).toBe(tier === 7 ? 1 : 0);
  expect(game.items.socketMid).toBe(tier === 6 ? 1 : 0);
  expect(game.items.marrowPill).toBe(tier === 4 ? 6 : 3);
  expect(game.items.emery).toBe(tier === 5 ? 46 : 20);
  expect(game.items).toMatchObject({ awakenScroll: 0, socketHigh: 0, upgradeBlueprint: 0, reincarnatePill: 0, reincarnateTalisman: 0 });
  expect(game.prisoners).toHaveLength(0);
  expect(game.secretRealms.julu.unlocked).toBe(true);
  expect(game.gems.reduce((n, g) => n + g.count, 0)).toBe([2, 8].includes(tier) ? 3 : 2);
  if ([1, 4, 8, 9].includes(tier)) expect(Object.values(game.equipment)[1].levelReq).toBe([1, 10, 30, 40][[1, 4, 8, 9].indexOf(tier)]);
  if (tier === 10) {
    expect(game.phase).toBe('luoyang_conquered');
    expect(game.activeAutoPauseAlert?.message).toContain(city.name);
  }
});

it('名城首破只与 05 击破叠加，命中高级开孔符仅发一张', () => {
  const { game, session, city } = battlefield();
  game.rngState = 4;
  city.tier = 7;
  city.kind = 'famous';
  const enemy = session.units.find(u => u.side === 'defender')!;
  enemy.count = 0;
  enemy.alive = false;
  session.status = 'attacker_win';
  const report = finalizeCompletedBattle(game, city.id)!;
  expect(report.rewards?.firstClear?.join('')).not.toMatch(/开孔符|觉醒帖/);
  expect(report.rewards?.teams.find(t => t.uid === enemy.uid)?.drops).toContain('高级开孔符×1');
  expect(game.items).toMatchObject({ socketHigh: 1, awakenScroll: 0 });
});

it('观战逐将、整轮、跳过与后台共享同一时间轴，另一城不双算', () => {
  const { game, city, cities, session } = battlefield(2);
  const other = game.activeBattles[cities[1].id];
  expect(other.rngState).not.toBe(session.rngState);
  const start = game.dayFloat;
  const fast = structuredClone(game);
  const background = structuredClone(game);
  game.clockSpeed = 8;
  executeGameCommand(game, { type: 'OPEN_BATTLE_WATCH', cityId: city.id });
  tickWorldClock(game, 100);
  expect(game.dayFloat).toBe(start);
  stepWatchedBattleUnit(game, city.id);
  expect(game.dayFloat).toBe(start);
  stepWatchedBattleRound(game, city.id);
  expect(game.dayFloat - start).toBeCloseTo(0.25);
  expect(other.round).toBe(1);
  expect(other.roundAccumulatorDays).toBeCloseTo(0);
  const report = autoResolveCityBattle(game, city.id)!;
  expect(game.dayFloat - start).toBeCloseTo(report.rounds * 0.25);
  expect(autoResolveCityBattle(fast, city.id)).toEqual(report);
  expect(fast.dayFloat).toBeCloseTo(game.dayFloat);
  expect(fast.resources).toEqual(game.resources);
  background.clockSpeed = 1;
  for (let i = 0; i < 3500 && background.activeBattles[city.id]; i++) stepWorldClock(background, 100);
  expect(background.reports.find(r => r.cityId === city.id)).toEqual(report);
  expect(background.dayFloat - start).toBeCloseTo(report.rounds * 0.25, 1);
});

it('中途切入观战只补剩余时间，未完成回合的后到增援排在下一轮', () => {
  const { game, city, session, generals: [, deputy] } = battlefield();
  deputy.troopTypeId = 'infantry_1';
  deputy.troopCount = 100;
  const next = dispatchArmy(game, deputy.id, city.id).data!;
  next.edgeTotalDays = 0.2;
  const start = game.dayFloat;
  game.clockSpeed = 1;
  for (let i = 0; i < 3; i++) tickWorldClock(game, 100);
  expect(session.roundAccumulatorDays).toBeCloseTo(0.1);
  executeGameCommand(game, { type: 'OPEN_BATTLE_WATCH', cityId: city.id });
  stepWatchedBattleRound(game, city.id);
  expect(game.dayFloat - start).toBeCloseTo(0.25);
  expect(next.status).toBe('in_battle');
  const reinforcement = session.units.find(u => u.generalId === deputy.id)!;
  expect(reinforcement.waitingToEnter).toBe(true);
  expect(session.turnQueue).not.toContain(reinforcement.uid);
  stepWatchedBattleRound(game, city.id);
  expect(reinforcement.enteredOnRound).toBe(2);
  expect(session.turnQueue).toContain(reinforcement.uid);
});

it('跨季跳过不漏同刻科技、日结与季饷；实战不补兵，无季刷', () => {
  const { game, city, cities } = battlefield();
  game.dayFloat = 29.9;
  game.day = 30;
  game.activeTechQueue = { techId: 'farming', targetLevel: 1, remainingDays: 0.1, totalDays: 0.1 };
  city.garrisonUnits[0].count = 0;
  cities[1].garrisonUnits[0].count = 0;
  game.secretRealms.julu.remainingHighDrops = 0;
  stepWatchedBattleRound(game, city.id);
  expect(game.dayFloat).toBeCloseTo(30.15);
  expect(game.day).toBe(31);
  expect(game.techs.farming).toBe(1);
  expect(game.logs.some(l => l.kind === 'season')).toBe(true);
  expect(game.gold).toBe(60);
  expect(game.secretRealms.julu.remainingHighDrops).toBe(0);
  expect(city.garrisonUnits[0].count).toBe(0);
  expect(cities[1].garrisonUnits[0].count).toBeGreaterThan(0);
});

it('试炼冻结所有真实时间入口及并发会战，断粮失败无损并可立即重试', () => {
  const { game, city, session, generals: [, deputy] } = battlefield();
  game.secretRealms.julu.unlocked = true;
  game.cities[game.secretRealms.julu.adjacentCityId].owner = 'player';
  const order = [{ generalId: deputy.id, carriedGrainTurns: 0 }];
  game.clockSpeed = 8;
  const trial = enterSecretRealm(game, 'julu', order).data!;
  const before = structuredClone({ day: game.dayFloat, session, gens: game.generals, resources: game.resources, rng: game.rngState });
  tickWorldClock(game, 100);
  stepWorldClock(game, 100);
  advanceWorldDays(game, 31, {}, true);
  stepWatchedBattleRound(game, city.id);
  stepWatchedBattleUnit(game, city.id);
  expect(autoResolveCityBattle(game, city.id)).toBeNull();
  expect(retreatAllBattleUnitsCommand(game, city.id).ok).toBe(false);
  expect(autoResolveCityBattle(game, trial.cityId)).toMatchObject({ victory: false, rounds: 1 });
  expect({ day: game.dayFloat, session, gens: game.generals, resources: game.resources, rng: game.rngState }).toEqual(before);
  expect(enterSecretRealm(game, 'julu', order).ok).toBe(true);
});

it('败退击破按开战兵力降低概率而非数量；战报逐将逐队展示，裁掉回放仍可看', () => {
  const { game, session, city } = battlefield();
  game.ascensionLevel = 12;
  game.rngState = 3599;
  city.tier = 9;
  const enemy = session.units.find(u => u.side === 'defender')!;
  enemy.count = 0;
  enemy.alive = false;
  const half = structuredClone(game);
  half.activeBattles[city.id].units.find(u => u.uid === enemy.uid)!.initialCount = enemy.maxCount / 2;
  // 04 §四.6、05：新世界第 12 周目不封顶；T9 击破基础砂 45、黄金 9。
  const multiplier = 1 + 0.15 * (12 - 1);
  const emery = Math.round(45 * multiplier);
  for (const state of [game, half]) {
    expect(retreatAllBattleUnitsCommand(state, city.id).ok).toBe(true);
    expect(state.items.emery).toBe(20 + emery);
    expect(state.items.expBooks).toBe(1);
    expect(Object.values(state.equipment)[1]).toMatchObject({ levelReq: 40, quality: 'blue' });
    expect(state.gems.some(g => g.level === 5)).toBe(true);
  }
  expect(game.gold).toBe(60 + Math.round(9 * multiplier));
  expect(half.gold).toBe(60);
  expect(game.items).toMatchObject({ protectionTickets: 1, classBook2: 1 });
  expect(half.items).toMatchObject({ protectionTickets: 0, classBook2: 0 });
  const report = { ...half.reports[0], replay: undefined };
  const html = renderToStaticMarkup(createElement(BattleReportModal, { report, onClose() {} }));
  for (const field of ['斩敌 K', '有效伤害 D', '战绩经验', '溢出', '击破掉落', '未击破', `金刚砂×${emery}`, '50%']) {
    expect(html.includes(field), field).toBe(true);
  }
});
