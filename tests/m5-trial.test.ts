import { describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { useGameStore } from '../src/store/useGameStore';
import { SecretRealmsPanel } from '../src/ui/panels/SecretRealmsPanel';
import { autoResolveCityBattle, createNewCampaign, retreatAllBattleUnitsCommand, stepWatchedBattleRound, tickWorldClock } from '../src/engine/gameController';
import { enterSecretRealm, settleSecretRealmBattle, type TrialOrder } from '../src/engine/economy/secretRealmEngine';
import { deserializeGameState, serializeGameState } from '../src/storage/serializer';
import { GENERAL_TEMPLATE_MAP, TRIAL_SLOTS, getGeneralStatsAtLevel } from '../src/data';
import { buildBattleGeneralSnapshot } from '../src/engine/economy/battleSnapshot';
import { computeEmpireModifiers } from '../src/engine/economy/domesticAndCourt';
import { createGeneralFromTemplate, getGeneralMaxTroops } from '../src/engine/economy/generalEngine';
import { requiredCarriedGrain } from '../src/engine/combat/grain';
import type { SecretRealmId } from '../src/types/config';
import type { GameState } from '../src/types/state';

function fixture(id: SecretRealmId = 'julu', template = 'G28') {
  const state = createNewCampaign({ seed: 'TRIAL-M5', destinyId: 'yu' });
  const node = state.secretRealms[id];
  node.trialGeneralId = template;
  node.name = TRIAL_SLOTS.find(s => s.id === id)!.candidates.find(c => c[0] === template)![1];
  node.unlocked = true;
  state.cities[node.adjacentCityId].owner = 'player';
  const gen = Object.values(state.generals)[0];
  return { state, node, gen };
}

function veterans(state: GameState) {
  const home = Object.values(state.fiefs)[0];
  home.plots.find(p => p.buildingId === 'barracks')!.level = 12;
  state.techs.archer_tech = 20;
  return ['G05', 'G13', 'G14', 'G15', 'G22'].map(id => {
    const g = createGeneralFromTemplate(GENERAL_TEMPLATE_MAP[id], 40, home.cityId, home.id, id);
    g.promotionTier = 2;
    state.generals[g.id] = g;
    return { generalId: g.id, troopTypeId: 'archer_4' } as const;
  });
}

function world(state: GameState) {
  const { reports, logs, activeBattles, watchingBattleCityId, secretRealms, ...rest } = state;
  return structuredClone(rest);
}

describe('01 §五 演义试炼', () => {
  it('面板展示本局节点、敌阵、实际首通奖励和虚拟编队入口，通关后关闭', () => {
    const { state, gen, node } = fixture('guandu', 'G31');
    gen.troopTypeId = null;
    gen.troopCount = 0;
    const initial = useGameStore.getInitialState();
    const prev = { game: initial.game, selectedRealmId: initial.selectedRealmId };
    const render = () => renderToStaticMarkup(createElement(SecretRealmsPanel)).replace(/<[^>]+>/g, '');
    try {
      Object.assign(initial, { game: state, selectedRealmId: node.id });
      const text = render();
      for (const n of Object.values(state.secretRealms)) expect(text.includes(n.name)).toBe(true);
      for (const item of [gen.name, '白起', '剑阵', '保护券×1', '招募资格', '虚拟', '一键列阵', '开始试炼', '(16,7)']) {
        expect(text.includes(item), item).toBe(true);
      }
      expect(text).not.toMatch(/季刷|高倍|轮回丹|招降/);
      node.clearedCount = 1;
      expect(render()).toContain('已通关');
      expect(render()).not.toContain('开始试炼');
    } finally {
      Object.assign(initial, prev);
    }
  });

  it('试炼中世界暂停，中途存读档与直接跳过的演算和随机装备一致', () => {
    const { state } = fixture('bazhentu', 'G35');
    const orders = veterans(state);
    state.clockSpeed = 8;
    const trial = enterSecretRealm(state, 'bazhentu', orders).data!;
    const direct = structuredClone(state);
    tickWorldClock(state, 3000);
    expect(state).toEqual(direct);
    stepWatchedBattleRound(state, trial.cityId);
    const saved = deserializeGameState(serializeGameState(state));
    autoResolveCityBattle(saved, trial.cityId);
    autoResolveCityBattle(direct, trial.cityId);
    expect(saved.reports).toEqual(direct.reports);
    expect(saved.equipment).toEqual(direct.equipment);
    expect(saved.rngState).toBe(state.rngState);
  });

  it('实战败退可重试，敌阵重置且独立随机序列可复现，无真实损耗或战利', () => {
    const { state, gen, node } = fixture();
    state.phase = 'luoyang_conquered';
    const before = world(state);
    const order = [{ generalId: gen.id, troopCount: 1 }];
    const first = enterSecretRealm(state, 'julu', order).data!;
    const seed = first.rngState;
    const enemies = structuredClone(first.units.filter(u => u.side === 'defender'));
    const defeat = autoResolveCityBattle(state, first.cityId)!;
    expect(defeat).toMatchObject({ victory: false, attackerLost: 1, attackerWounded: 0 });
    expect(world(state)).toEqual(before);
    const saved = deserializeGameState(serializeGameState(state));
    saved.rngState = 42;
    const second = enterSecretRealm(state, 'julu', order).data!;
    expect(second.rngState).not.toBe(seed);
    expect(second.rngState).toBe(enterSecretRealm(saved, 'julu', order).data!.rngState);
    expect(second.units.filter(u => u.side === 'defender')).toEqual(enemies);
    stepWatchedBattleRound(state, second.cityId);
    expect(retreatAllBattleUnitsCommand(state, second.cityId).ok).toBe(true);
    expect(world(state)).toEqual(before);
    expect(node).toMatchObject({ attempts: 2, clearedCount: 0 });
    expect(enterSecretRealm(state, 'julu', order).ok).toBe(true);
  });

  it('断粮只判全体无行动能力的试炼，立即结算可再战', () => {
    const { state, gen } = fixture();
    const trial = enterSecretRealm(state, 'julu', [{ generalId: gen.id, carriedGrainTurns: 0 }]).data!;
    expect(stepWatchedBattleRound(state, trial.cityId)).toMatchObject({ victory: false, starvedCount: 1, rounds: 1 });
    const mixed = enterSecretRealm(state, 'julu', Object.values(state.generals).map((g, i) => ({ generalId: g.id, carriedGrainTurns: i ? 5 : 0 }))).data!;
    expect(stepWatchedBattleRound(state, mixed.cityId)).toBeNull();
    expect(mixed.status).toBe('ongoing');
  });

  it.each([
    ['julu','G28','classBook1',1], ['guandu','G31','protectionTickets',1],
    ['hulao','G33','classBook2',1], ['changban','G34','purple',30],
    ['bazhentu','G35','set_purple',40], ['chibi','G08','protectionTickets',3],
  ] as const)('%s 真实首胜，%s 仅开资格、发固定奖励；重复结算与跨季读档不重领', (id, template, reward, amount) => {
    const { state, node } = fixture(id, template);
    const orders = veterans(state);
    const before = world(state);
    const session = enterSecretRealm(state, id, orders).data!;
    const report = autoResolveCityBattle(state, session.cityId)!;
    expect(report.victory).toBe(true);
    expect(report.defenderLost).toBe(report.defenderInitial);
    expect(report.highlights.join('')).toContain('招募资格');
    expect(node.clearedCount).toBe(1);
    before.qualifications.push(template);
    if (reward === 'purple' || reward === 'set_purple') {
      const added = Object.values(state.equipment).filter(eq => !before.equipment[eq.id]);
      expect(added).toHaveLength(1);
      expect(added[0]).toMatchObject({ quality: reward, levelReq: amount });
      expect(Boolean(added[0].setAffinity)).toBe(reward === 'set_purple');
      before.equipment[added[0].id] = added[0];
    } else before.items[reward] += amount;
    expect(world(state)).toEqual(before);
    settleSecretRealmBattle(state, session);
    expect(world(state)).toEqual(before);
    expect(state.reports).toHaveLength(1);
    state.dayFloat = 29.99;
    state.day = 30;
    state.clockSpeed = 1;
    tickWorldClock(state, 750);
    expect(state.quarter).toBe(2);
    const saved = deserializeGameState(serializeGameState(state));
    expect(enterSecretRealm(saved, id, orders).ok).toBe(false);
    expect(saved.secretRealms[id].clearedCount).toBe(1);
  });

  it.each(['active', 'vault', 'benched', 'qualified'])('收藏状态 %s：已收藏仅多得一张卡，空资格不补卡', source => {
    const { state, node, gen } = fixture();
    const g = createGeneralFromTemplate(GENERAL_TEMPLATE_MAP.G28, 1, gen.currentCityId, null, 'zhang');
    state.qualifications = ['G28'];
    if (source === 'active') state.generals[g.id] = g;
    if (source === 'vault') state.vault.generals.G28 = g;
    if (source === 'benched') state.benched.G28 = g;
    const books = state.items.classBook1;
    const session = enterSecretRealm(state, node.id, veterans(state)).data!;
    expect(autoResolveCityBattle(state, session.cityId)?.victory).toBe(true);
    expect(state.items.classBook1).toBe(books + 1);
    expect(state.qualifications).toEqual(['G28']);
    expect(state.cards).toEqual(source === 'qualified' ? {} : { G28: 1 });
    expect(state.baseline.qualifications).toEqual([]);
  });

  it('前置、启用状态、人数、重复、兵种与数量边界均在开战前校验', () => {
    const { state, gen, node } = fixture();
    const decline = (selection: (string | TrialOrder)[]) => {
      const old = structuredClone(state);
      expect(enterSecretRealm(state, 'julu', selection).ok).toBe(false);
      expect(state).toEqual(old);
    };
    const id = gen.id;
    node.unlocked = false;
    decline([id]);
    node.unlocked = true;
    state.cities[node.adjacentCityId].owner = 'neutral';
    decline([id]);
    state.cities[node.adjacentCityId].owner = 'player';
    decline([]);
    decline([id, id]);
    decline(['not-active']);
    const ids = ['a','b','c','d','e','f'];
    for (const key of ids) state.generals[key] = { ...gen, id: key };
    decline(ids);
    for (const status of ['battling', 'marching', 'injured'] as const) {
      gen.status = status;
      decline([id]);
    }
    gen.status = 'idle';
    for (const troopCount of [NaN, 0, 1.5, getGeneralMaxTroops(state, gen) + 1]) decline([{ generalId: id, troopCount }]);
    for (const carriedGrainTurns of [-1, 1.5, 26]) decline([{ generalId: id, carriedGrainTurns }]);
    decline([{ generalId: id, troopTypeId: 'archer_2' }]);
    node.clearedCount = 1;
    decline([id]);
  });

  it('任意己方封地兵营 + 科技可用；保留该兵种的常驻加成、索敌与自选粮', () => {
    const { state, node, gen } = fixture();
    const fief = structuredClone(Object.values(state.fiefs)[0]);
    fief.cityId = node.adjacentCityId;
    fief.id = 'second';
    fief.plots.find(p => p.buildingId === 'barracks')!.level = 12;
    fief.recruitPoints = 0;
    state.fiefs.second = fief;
    const order: TrialOrder = { generalId: gen.id, troopTypeId: 'archer_4', troopCount: 1, carriedGrainTurns: 7, targetPreference: 'highest_attack' };
    expect(enterSecretRealm(state, 'julu', [order]).ok).toBe(false);
    state.techs.archer_tech = 15;
    const weapon = Object.values(state.equipment)[0];
    gen.equipmentIds.weapon = weapon.id;
    weapon.equippedByGeneralId = gen.id;
    const expected = buildBattleGeneralSnapshot(state, { ...gen, troopTypeId: 'archer_4' }, computeEmpireModifiers(state));
    gen.pills = { power: true, defense: true, vitality: true };
    expect(enterSecretRealm(state, 'julu', [order]).ok).toBe(true);
    const u = state.activeBattles.realm_julu.units.find(u => u.side === 'attacker')!;
    expect(u).toMatchObject({ troopTypeId: 'archer_4', count: 1, grainRemaining: 7, targetPreference: 'highest_attack', stats: expected });
    expect(enterSecretRealm(state, 'julu', [order]).ok).toBe(false);
  });

  it.each([
    ['julu','G28',8,0,'archer_1',240,2,220],
    ['guandu','G06',18,0,'cavalry_2',800,4,520],
    ['hulao','G02',25,1,'cavalry_2',1500,4,800],
    ['changban','G32',30,1,'cavalry_3',2000,4,1150],
    ['bazhentu','G01',38,1,'archer_3',2800,5,1550],
    ['chibi','G08',40,2,'archer_4',4000,6,2100],
  ] as const)('%s 固定敌将 %s、护卫队与站位，不叠周目', (id, template, level, promotionTier, troopTypeId, count, n, guardCount) => {
    const { state, gen } = fixture(id, template);
    state.ascensionLevel = 10;
    expect(enterSecretRealm(state, id, [gen.id]).ok).toBe(true);
    const defenders = state.activeBattles[`realm_${id}`].units.filter(u => u.side === 'defender');
    const [boss, ...guards] = defenders;
    const tpl = GENERAL_TEMPLATE_MAP[template];
    expect(boss).toMatchObject({ templateId: template, troopTypeId, count, stats: {
      ...getGeneralStatsAtLevel(tpl, level), level, promotionTier, skillId: tpl.skillId, skillLevel: 1,
      atkBonusPct: [0.10, 0.22, 0.38][promotionTier], defBonusPct: [0.10, 0.22, 0.38][promotionTier],
    }});
    expect(guards).toHaveLength(n);
    expect(defenders.map(u => [u.pos.col, u.pos.row])).toEqual([[16,7],[15,7],[15,8],[16,6],[16,9],[17,7],[17,8]].slice(0, n+1));
    expect(guards.map(u => u.category)).toEqual(['infantry','cavalry','archer','infantry','cavalry','archer'].slice(0,n));
    if (id === 'guandu') expect(guards.map(u => u.tier)).toEqual([1,2,1,2]);
    if (id === 'changban') expect(guards.map(u => u.tier)).toEqual([2,3,2,3]);
    for (const g of guards) expect(g).toMatchObject({ count: guardCount, stats: { skillId: null, defBonusPct: 0, atkBonusPct: 0 } });
  });

  it('五将依选取顺序首轮同场；不要求实兵、军粮，不套用丹药', () => {
    const { state, gen } = fixture();
    gen.troopTypeId = null;
    gen.troopCount = 0;
    gen.carriedGrainTurns = 0;
    const max = getGeneralMaxTroops(state, gen);
    gen.pills = { power: true, defense: true, vitality: true };
    state.cities[gen.currentCityId].grainStock = 0;
    const ids = ['e', 'a', 'c', 'b', 'd'];
    for (const id of ids) state.generals[id] = { ...gen, id };
    const before = structuredClone(state.generals);
    const result = enterSecretRealm(state, 'julu', ids);
    expect(result.ok).toBe(true);
    const battle = state.activeBattles.realm_julu;
    expect(state.watchingBattleCityId).toBe(battle.cityId);
    expect([battle.cols, battle.rows, battle.round, battle.cityDefenseBonusPct]).toEqual([24, 16, 1, 0]);
    const allies = battle.units.filter(u => u.side === 'attacker');
    expect(allies.map(u => u.generalId)).toEqual(ids);
    expect(allies.map(u => [u.pos.col, u.pos.row])).toEqual([[2,7],[2,8],[1,6],[1,9],[1,7]]);
    expect(battle.turnQueue.slice().sort()).toEqual(battle.units.map(u => u.uid).sort());
    expect(battle.replayFrames?.[0].units).toHaveLength(8);
    for (const u of allies) {
      expect(u.count).toBe(max);
      expect(u.grainRemaining).toBe(requiredCarriedGrain(max, u.troopTypeId, 25, u.stats.battleGrainReducePct));
    }
    expect(state.generals).toEqual(before);
    expect(state.cities[gen.currentCityId].grainStock).toBe(0);
  });
});
