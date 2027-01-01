import { describe, expect, it } from 'vitest';
import { BIOMES, GENERAL_TEMPLATE_MAP, NEUTRAL_TIERS, TROOPS } from '../src/data';
import { createCityBattleSession, deployArmyToBattle } from '../src/engine/combat';
import {
  activateBenched, activateVaultAsset, addGemToInventory, buildBattleGeneralSnapshot, canRecruit,
  collectCampaignVault, computeEmpireModifiers, confirmVaultSelection, createDefaultMetaProfile,
  createGeneralFromTemplate, decomposeEquipment, dismantleCards, equipItem, generateRandomEquipment,
  getVaultAllowance, performManualReincarnation, recruitFromTavern, refreshTavern,
  socketGem, unequipSlot, upgradeMetaTalent, upgradeStar,
} from '../src/engine/economy';
import {
  autoResolveCityBattle, createNewCampaign, executeGameCommand, tickWorldClock,
} from '../src/engine/gameController';
import { getNeighborCities } from '../src/engine/map';
import { buildGarrison } from '../src/engine/map/garrison';
import { SeededRNG } from '../src/engine/rng';
import { deleteSave, loadGame } from '../src/storage/saveManager';
import {
  deserializeGameState, deserializeMetaProfile, serializeGameState, serializeMetaProfile,
} from '../src/storage/serializer';
import { useGameStore } from '../src/store/useGameStore';
import type { SecretRealmId } from '../src/types/config';
import type { CampaignVault, GameState, GeneralState } from '../src/types/state';

// 预置已练成的弓将与兵种，战斗、试炼奖励、跨局提交均走真实结算。
function veterans(state: GameState, ids = ['G05', 'G13', 'G14', 'G15']) {
  const fief = Object.values(state.fiefs)[0];
  fief.plots.find(p => p.buildingId === 'barracks')!.level = 12;
  state.techs.archer_tech = 20;
  return ids.map(id => {
    const gen = createGeneralFromTemplate(GENERAL_TEMPLATE_MAP[id], 40, fief.cityId, fief.id, `gen_${id}`);
    gen.promotionTier = 2;
    gen.troopTypeId = 'archer_4';
    state.generals[gen.id] = gen;
    return gen;
  });
}

function startSiege(state: GameState, cityId: string, gen: GeneralState) {
  const neighbors = getNeighborCities(state.cities, state.roads, cityId);
  const session = createCityBattleSession({
    id: `siege_${cityId}`, city: state.cities[cityId], neighbors, day: state.day, rngState: state.rngState,
  });
  expect(session.units.length).toBeGreaterThan(0);
  expect(session.units.every(u => u.side === 'defender' && u.stats.skillId === null)).toBe(true);
  deployArmyToBattle(session, {
    armyId: 'army_unlock_adj', originCityId: neighbors[0].id,
    general: buildBattleGeneralSnapshot(state, gen, computeEmpireModifiers(state)),
    troopTypeId: gen.troopTypeId!, count: gen.troopCount, grainRemaining: 200000, targetPreference: 'nearest',
  }, neighbors[0].id);
  state.activeBattles[cityId] = session;
}

function enter(state: GameState, realmId: SecretRealmId, generals: GeneralState[]) {
  return executeGameCommand(state, { type: 'ENTER_SECRET_REALM', realmId, generalIds: generals.map(g => g.id) });
}

function unlock(state: GameState, id: SecretRealmId) {
  const node = state.secretRealms[id];
  state.cities[node.adjacentCityId].owner = 'player';
  node.unlocked = true;
}

describe('1. M5 演义试炼（01 §五、05）：动态敌将、虚拟兵粮与一次性奖励', () => {
  it('实战攻克前置城才开启对应节点；两将零库存出战，跨季读档仍不能重领', () => {
    const state = createNewCampaign({ seed: 'M3-REALM-TEST', destinyId: 'yu' });
    const nodes = Object.values(state.secretRealms);
    expect(nodes).toHaveLength(6);
    expect(nodes.every(n => !n.unlocked)).toBe(true);
    expect(new Set(nodes.map(n => n.adjacentCityId)).size).toBe(6);
    const node = state.secretRealms.changban;
    const id = node.trialGeneralId!;
    expect(['G32', 'G34']).toContain(id);
    const team = veterans(state, ['G05', 'G13']);
    expect(enter(state, node.id, team).ok).toBe(false);
    const city = state.cities[node.adjacentCityId];
    expect(city.tier).toBe(7);
    team[0].troopCount = 3000;
    startSiege(state, city.id, team[0]);
    expect(autoResolveCityBattle(state, city.id)?.victory).toBe(true);
    expect(nodes.filter(n => n.unlocked)).toEqual([node]);
    expect(canRecruit(state, id)).toBe(false);

    for (const g of team) {
      g.troopCount = 0;
      state.cities[g.currentCityId].grainStock = 0;
    }
    const before = structuredClone(state);
    expect(enter(state, node.id, team).ok).toBe(true);
    const battle = state.activeBattles.realm_changban;
    expect(battle).toMatchObject({ cols: 24, rows: 16, secretRealmId: node.id });
    const defenders = battle.units.filter(u => u.side === 'defender');
    const attackers = battle.units.filter(u => u.side === 'attacker');
    expect(attackers).toHaveLength(2);
    expect(attackers.every(u => u.count > 0 && u.grainRemaining > 0)).toBe(true);
    expect(defenders.filter(u => u.stats.skillId !== null)).toMatchObject([
      { templateId: id, count: 2000, stats: { skillId: GENERAL_TEMPLATE_MAP[id].skillId } },
    ]);
    expect(defenders.filter(u => u.stats.skillId === null)).toHaveLength(4);
    expect(autoResolveCityBattle(state, battle.cityId)?.victory).toBe(true);
    expect(state).toMatchObject({
      dayFloat: before.dayFloat, rngState: before.rngState, militaryScore: before.militaryScore,
      freeExp: before.freeExp, qualifications: [id], prisoners: [], gold: before.gold,
    });
    expect(state.generals).toEqual(before.generals);
    expect(state.cities).toEqual(before.cities);
    expect(state.items).toEqual(before.items);
    expect(state.cards).toEqual({});
    expect(Object.values(state.equipment).filter(eq => !before.equipment[eq.id])).toMatchObject([{ quality: 'purple' }]);
    expect(canRecruit(state, id)).toBe(true);

    state.autoPause = { onArrivalBattle: false, onWarehouseFull: false, onTechUnlock: false, onFamousCapture: false };
    state.clockSpeed = 8;
    for (let i = 0; state.day < 31 && i < 500; i++) tickWorldClock(state, 100);
    expect(state.day).toBeGreaterThanOrEqual(31);
    const restored = deserializeGameState(serializeGameState(state));
    expect(restored.secretRealms.changban.clearedCount).toBe(1);
    expect(enter(restored, node.id, team).ok).toBe(false);
    expect(restored.equipment).toEqual(state.equipment);
    expect(restored.qualifications).toEqual([id]);
  });

  it('第六周目仍按本局候选单将出场；赤壁与传奇试炼只给固定奖励，不翻倍、不招降', () => {
    const state = createNewCampaign({ seed: 'M3-ASC6-CHIBI', destinyId: 'yu', ascensionLevel: 6 });
    const team = veterans(state);
    const before = structuredClone(state.items);
    for (const [slot, candidates, count] of [
      ['guandu', ['G31', 'G06'], 800], ['chibi', ['G08'], 4000], ['bazhentu', ['G01', 'G35'], 2800],
    ] as const) {
      unlock(state, slot);
      const id = state.secretRealms[slot].trialGeneralId!;
      expect(candidates).toContain(id);
      expect(enter(state, slot, team).ok).toBe(true);
      const battle = state.activeBattles[`realm_${slot}`];
      expect(battle.units.filter(u => u.side === 'defender' && u.stats.skillId !== null)).toMatchObject([
        { templateId: id, count, stats: { skillId: GENERAL_TEMPLATE_MAP[id].skillId } },
      ]);
      expect(autoResolveCityBattle(state, battle.cityId)?.victory).toBe(true);
      expect(state.qualifications).toContain(id);
      expect(enter(state, slot, team).ok).toBe(false);
    }
    expect(state.items).toEqual({ ...before, protectionTickets: before.protectionTickets + 1 + 3 });
    expect(Object.values(state.equipment).filter(eq => eq.quality === 'set_purple')).toHaveLength(1);
    expect(state.prisoners).toEqual([]);
    expect(state.cards).toEqual({});
  });
});

describe('2. M5 周目成长（02、03 §七、04 §四、05）：等级、守军、天命与招募资格', () => {
  it.each([1, 7, 9, 10, 11])('第 %i 周目：满级攻城战绩全溢出；皇城只增兵与攻防，04 §四.6 不封顶', ascensionLevel => {
    const state = createNewCampaign({ seed: 'M3-CAP', destinyId: 'yu', ascensionLevel });
    expect(state.ascensionLevel).toBe(ascensionLevel);
    const cities = Object.values(state.cities);
    const inner = cities.find(c => c.tier === 1)!;
    expect(inner.garrisonUnits).toHaveLength(3);
    expect(inner.garrisonUnits.every(g => g.count === 220 && (g.powerMultiplier ?? 1) === 1)).toBe(true);
    const [gen] = veterans(state, ['G05']);
    gen.troopCount = 3000;
    startSiege(state, inner.id, gen);
    const report = autoResolveCityBattle(state, inner.id)!;
    expect(report.victory).toBe(true);
    const merit = report.rewards!.generals[0];
    expect(merit.exp).toBeGreaterThan(0);
    expect(merit.overflow).toBe(merit.exp);
    expect(state.freeExp).toBe(merit.exp);
    expect(gen).toMatchObject({ level: 40, exp: 0 });

    const city = cities.find(c => c.kind === 'luoyang')!;
    const battle = createCityBattleSession({
      id: 'imperial', city, neighbors: getNeighborCities(state.cities, state.roads, city.id),
      day: state.day, rngState: state.rngState,
    });
    const h = ascensionLevel - 1;
    expect(battle.units).toHaveLength(45);
    expect(battle.units.find(u => u.category === 'archer')?.gridRange).toBe(3);
    expect(battle.units.find(u => u.category === 'cavalry')?.stats.agility).toBe(115);
    for (const unit of battle.units) {
      const troop = TROOPS[unit.troopTypeId];
      expect(unit.stats.skillId).toBeNull();
      expect(unit.count).toBe(Math.ceil(4500 * (100 + 15 * h) / 100));
      expect(unit.baseAtk).toBeCloseTo(troop.atk * (1 + 0.05 * h));
      expect(unit.baseDef).toBeCloseTo(troop.def * (1 + 0.05 * h));
    }
  });

  it('01 §二：战区只调整守军数值，江东弓兵不加射程、陇右骑兵按比例加敏', () => {
    const state = createNewCampaign({ seed: 'M3-AFFIX-TEST', destinyId: 'yu', ascensionLevel: 5 });
    const city = Object.values(state.cities).find(c => c.tier === 6)!;
    const tier = NEUTRAL_TIERS.find(t => t.tier === 6)!;
    for (const biome of ['jiangdong', 'longyou'] as const) {
      const garrisonUnits = buildGarrison(new SeededRNG(42), city.id, tier, BIOMES[biome], state.ascensionLevel);
      const { units } = createCityBattleSession({
        id: biome, city: { ...city, biome, garrisonUnits }, day: 1, rngState: state.rngState,
        neighbors: getNeighborCities(state.cities, state.roads, city.id),
      });
      expect(units.every(u => u.stats.skillId === null)).toBe(true);
      if (biome === 'jiangdong') {
        expect(units.find(u => u.category === 'archer')).toMatchObject({
          gridRange: 3, stats: { bravery: Math.round(55 * 1.1), agility: 62 },
        });
      } else {
        expect(units.find(u => u.category === 'cavalry')?.stats).toMatchObject({
          bravery: 55, agility: Math.round(62 * 1.15),
        });
      }
    }
  });

  it('益天命多开两格；旧开垦与施工天赋即使传入也不生效', () => {
    const meta = createDefaultMetaProfile();
    meta.talents.ancestor_reclaim = 2;
    meta.talents.military_haste = 4;
    const base = createNewCampaign({ seed: 'M3-HASTE', destinyId: 'yu' });
    const legacy = createNewCampaign({ seed: 'M3-HASTE', destinyId: 'yu', meta });
    const yi = createNewCampaign({ seed: 'M3-HASTE', destinyId: 'yi' });
    const open = (s: GameState) => Object.values(s.fiefs)[0].plots.filter(p => p.status === 'open').length;
    expect(open(legacy)).toBe(open(base));
    expect(open(yi)).toBe(open(base) + 2);
    function build(s: GameState) {
      const fief = Object.values(s.fiefs)[0];
      const plotIndex = fief.plots.findIndex(p => p.status === 'open' && !p.buildingId);
      expect(executeGameCommand(s, { type: 'BUILD_OR_UPGRADE', fiefId: fief.id, plotIndex, buildingId: 'farm' }).ok).toBe(true);
      return fief.buildQueue[0].totalDays;
    }
    expect(build(legacy)).toBe(build(base));
  });

  it('高周目不解锁神·周瑜；赤壁首胜仅开资格，之后可金刷招募，和蓝周瑜并存', () => {
    const state = createNewCampaign({ seed: 'M3-TAV2', destinyId: 'yu', ascensionLevel: 11 });
    const team = veterans(state);
    unlock(state, 'chibi');
    state.gold = 2000;
    state.resources.copper = 65000;
    function findG08() {
      for (let i = 0; i < 80; i++) {
        expect(refreshTavern(state, true).ok).toBe(true);
        const candidate = state.tavern.find(c => c.templateId === 'G08');
        if (candidate) return candidate;
      }
    }
    expect(canRecruit(state, 'G08')).toBe(false);
    expect(findG08()).toBeUndefined();
    expect(enter(state, 'chibi', team).ok).toBe(true);
    expect(autoResolveCityBattle(state, 'realm_chibi')?.victory).toBe(true);
    expect(canRecruit(state, 'G08')).toBe(true);
    expect(Object.values(state.generals).some(g => g.templateId === 'G08')).toBe(false);
    expect(state.cards.G08).toBeUndefined();
    const candidate = findG08()!;
    expect(candidate).toBeDefined();
    expect(recruitFromTavern(state, candidate.id).ok).toBe(true);
    expect(state.benched.G08).toMatchObject({ templateId: 'G08', stars: 1 });
    expect(activateBenched(state, 'G08').ok).toBe(false);
    conquer(state);
    const gold = state.gold;
    expect(activateBenched(state, 'G08').ok).toBe(true);
    expect(state.gold).toBe(gold);
    expect(Object.values(state.generals).map(g => g.templateId)).toEqual(expect.arrayContaining(['G08', 'G18']));
    expect(state.resources.copper).toBe(0);
  });
});

function conquer(state: GameState) {
  Object.values(state.cities).find(c => c.kind === 'luoyang')!.owner = 'player';
  state.phase = 'luoyang_conquered';
  state.luoyangCapturedDay = state.day;
}

describe('3. M5 手动轮回（04 §四）：通关门槛与双周目零复制结转', () => {
  it('皇城未破或尚有真实会战均拒绝；结算后不必清图，零金、无丹符也能轮回', () => {
    const state = createNewCampaign({ seed: 'M3-REINC-GATE', destinyId: 'yu' });
    const meta = createDefaultMetaProfile();
    expect(performManualReincarnation(state, meta).ok).toBe(false);
    const [gen] = veterans(state, ['G05']);
    gen.troopCount = 3000;
    // 预置只剩一支残军的皇城，验证实战结算确实点亮手动轮回。
    const imperial = Object.values(state.cities).find(c => c.kind === 'luoyang')!;
    imperial.garrisonUnits = [{ ...imperial.garrisonUnits[0], count: 1 }];
    startSiege(state, imperial.id, gen);
    expect(autoResolveCityBattle(state, imperial.id)?.victory).toBe(true);
    expect(state.phase).toBe('luoyang_conquered');
    expect(state.ascensionLevel).toBe(1);
    const inner = Object.values(state.cities).find(c => c.tier === 1)!;
    startSiege(state, inner.id, gen);
    expect(performManualReincarnation(state, meta).ok).toBe(false);
    expect(autoResolveCityBattle(state, inner.id)?.victory).toBe(true);
    expect(Object.values(state.cities).some(c => c.owner === 'neutral')).toBe(true);
    state.gold = 0;
    expect(performManualReincarnation(state, meta)).toMatchObject({ ok: true, earnedPoints: 0 });
  });

  it('全清自动卸装、拆宝石；次局保留未启用资产，分解不复生，强化、星级不重置也不叠加', () => {
    const state = createNewCampaign({ seed: 'M3-REINC-1', destinyId: 'yu' });
    const meta = createDefaultMetaProfile();
    state.day = 100;
    for (const city of Object.values(state.cities)) city.owner = 'player';
    conquer(state);
    const [gen] = veterans(state, ['G05']);
    gen.troopCount = 3000;
    gen.washWeights = { bravery: 0.1, toughness: 0.2, intellect: 0.5, agility: 0.2 };
    state.cards.G05 = 3;
    expect(upgradeStar(state, 'G05').ok).toBe(true);
    state.gold = 2000;
    state.freeExp = 1234;
    state.items.darkIron = state.items.souls = state.items.protectionTickets = state.items.expBooks = 10;
    const rng = new SeededRNG(42);
    const weapon = generateRandomEquipment('set_purple', 40, rng, 'azure_dragon', 'weapon');
    weapon.enhanceLevel = 7;
    weapon.openSockets = 2;
    weapon.socketedGems[0] = { type: 'attack', level: 5 };
    const armor = generateRandomEquipment('blue', 20, rng, undefined, 'armor');
    armor.openSockets = 2;
    armor.socketedGems[0] = { type: 'defense', level: 3 };
    armor.socketedGems[1] = { type: 'hp', level: 4 };
    for (const eq of [weapon, armor]) state.equipment[eq.id] = eq;
    expect(equipItem(state, gen.id, weapon.id).ok).toBe(true);
    state.gems = [];
    addGemToInventory(state, 'bravery', 6, 1);
    expect(executeGameCommand(state, { type: 'STRIP_NON_KEPT_GEMS', keepEquipIds: [] }).ok).toBe(false);
    const preview = collectCampaignVault(state);
    expect(weapon.equippedByGeneralId).toBe(gen.id);
    expect(weapon.socketedGems[0]).toEqual({ type: 'attack', level: 5 });
    const first = performManualReincarnation(state, meta);
    if (!first.ok) throw new Error(first.error);
    expect(first.vault).toEqual(preview);
    expect(first.newMeta).toMatchObject({ unlockedAscension: 2, totalCyclesCompleted: 1, dynastyPoints: 0, vaultGold: 0 });
    expect(first.newMeta.chronicle).toMatchObject([{ daysUsed: 100, citiesCaptured: Object.keys(state.cities).length }]);
    expect(deserializeMetaProfile(serializeMetaProfile(first.newMeta))).toEqual(first.newMeta);
    const vault = first.vault;
    expect(Object.keys(vault.generals).sort()).toEqual(['G05', 'G18']);
    expect(vault.generals.G05).toMatchObject({
      level: 1, exp: 0, promotionTier: 0, troopCount: 0, stars: 2, washWeights: gen.washWeights,
      equipmentIds: { weapon: null },
    });
    expect(vault.cards).toEqual({ G05: 2 });
    for (const eq of [weapon, armor]) {
      expect(vault.equipment[eq.id]).toEqual({ ...eq, equippedByGeneralId: null, socketedGems: eq.socketedGems.map(() => null) });
    }
    const gemCounts = (v: CampaignVault) => v.gems.map(g => `${g.type}:${g.level}:${g.count}`).sort();
    expect(gemCounts(vault)).toEqual(['attack:5:1', 'bravery:6:1', 'defense:3:1', 'hp:4:1']);

    const next = createNewCampaign({
      seed: 'M3-REINC-2', destinyId: 'yu', ascensionLevel: first.newMeta.unlockedAscension, vault, choosingVault: true,
    });
    expect(next).toMatchObject({ gold: 60, freeExp: 0, items: { darkIron: 0, souls: 0, protectionTickets: 0, expBooks: 0 } });
    expect(next.cards).toEqual({ G05: 2 });
    expect(next.vault.generals.G18).toBeUndefined();
    expect(Object.values(next.generals).filter(g => g.templateId === 'G18')).toHaveLength(1);
    expect(next.gems).toHaveLength(2);
    const attack = vault.gems.find(g => g.type === 'attack')!;
    expect(confirmVaultSelection(next, { generals: [], equipment: [armor.id], gems: { [attack.id]: 1 } }).ok).toBe(true);
    expect(decomposeEquipment(next, armor.id).ok).toBe(true);
    expect(decomposeEquipment(next, weapon.id, true).ok).toBe(false);
    const orange = generateRandomEquipment('set_orange', 40, rng, 'white_tiger', 'weapon');
    next.equipment[orange.id] = orange;
    expect(socketGem(next, orange.id, 0, 'attack', 5).ok).toBe(true);
    for (let i = 0; i < 3; i++) {
      const boots = generateRandomEquipment('blue', 10, rng, undefined, 'boots');
      next.equipment[boots.id] = boots;
    }
    conquer(next);
    next.gold = 0;
    const second = performManualReincarnation(next, first.newMeta);
    if (!second.ok) throw new Error(second.error);
    expect(second.newMeta.unlockedAscension).toBe(3);
    expect(second.newMeta.chronicle).toHaveLength(2);
    expect(second.vault.generals.G05).toEqual(vault.generals.G05);
    expect(second.vault.cards).toEqual({ G05: 2 });
    expect(second.vault.equipment[weapon.id]).toEqual(vault.equipment[weapon.id]);
    expect(second.vault.equipment[armor.id]).toBeUndefined();
    expect(second.vault.equipment[orange.id].socketedGems.every(g => !g)).toBe(true);
    expect(Object.keys(second.vault.equipment).sort()).toEqual([...Object.keys(next.vault.equipment), ...Object.keys(next.equipment)].sort());
    expect(gemCounts(second.vault)).toEqual(['attack:1:1', 'attack:5:1', 'bravery:1:1', 'bravery:6:1', 'defense:3:1', 'hp:4:1']);
  });
});

function vaultFixture() {
  const rng = new SeededRNG(77);
  const mount = generateRandomEquipment('blue', 10, rng, undefined, 'mount');
  const weapon = generateRandomEquipment('set_orange', 40, rng, 'vermilion_bird', 'weapon');
  weapon.enhanceLevel = 200;
  const general = (id: string) => createGeneralFromTemplate(GENERAL_TEMPLATE_MAP[id], 1, '', null, `vg_${id}`);
  const vault: CampaignVault = {
    generals: { G17: general('G17'), G11: general('G11'), G08: general('G08') },
    equipment: { [mount.id]: mount, [weapon.id]: weapon },
    gems: [{ id: 'ruby', type: 'bravery', level: 10, count: 3 }],
    cards: { G08: 1 }, qualifications: ['G08'],
  };
  const state = createNewCampaign({ seed: 'M3-VAULT-UNSEAL', destinyId: 'yu', ascensionLevel: 2, vault, choosingVault: true });
  return { state, vault, mount, weapon };
}

describe('4. M5 仓库与存档（04 §四、05）：免费初选、一次性启用、退出与弃局', () => {
  it('额度随周目增长而非天赋；整批超额不移库，未破城也能免费选橙将、神兽和高级宝石', () => {
    const { state, vault, weapon, mount } = vaultFixture();
    const meta = createDefaultMetaProfile();
    meta.dynastyPoints = 5000;
    for (const talent of ['hero_shrine', 'armory_vault', 'treasury_legacy'] as const) {
      expect(upgradeMetaTalent(meta, talent).ok).toBe(false);
    }
    expect(meta.dynastyPoints).toBe(5000);
    for (const [round, k] of [[1, 0], [2, 1], [3, 1], [4, 2], [6, 3], [11, 3]]) {
      expect(getVaultAllowance(round)).toEqual({ general: k, equipment: 2 * k, gem: 2 * k });
    }
    const pick = { generals: ['G08'], equipment: [weapon.id], gems: { ruby: 2 } };
    expect(activateVaultAsset(state, 'general', 'G08').ok).toBe(false);
    expect(confirmVaultSelection(state, { ...pick, generals: ['G08', 'G11'] }).ok).toBe(false);
    expect(confirmVaultSelection(state, { ...pick, gems: { ruby: 3 } }).ok).toBe(false);
    expect(confirmVaultSelection(state, { ...pick, equipment: [weapon.id, weapon.id] }).ok).toBe(false);
    expect(state.vault).toEqual(vault);
    expect(state.choosingVault).toBe(true);
    expect(confirmVaultSelection(state, pick).ok).toBe(true);
    expect(state.gold).toBe(60);
    expect(state.vault.generals.G08).toBeUndefined();
    expect(state.vault.equipment[weapon.id]).toBeUndefined();
    expect(state.vault.gems[0].count).toBe(1);
    const zhou = Object.values(state.generals).find(g => g.templateId === 'G08')!;
    const capital = Object.values(state.cities).find(c => c.kind === 'capital')!;
    expect(zhou).toMatchObject({ level: 1, troopCount: 0, currentCityId: capital.id, status: 'idle' });
    expect(upgradeStar(state, 'G08').ok).toBe(true);
    expect(upgradeStar(state, 'G08').ok).toBe(false);
    expect(zhou.stars).toBe(2);
    const tpl = GENERAL_TEMPLATE_MAP.G08;
    for (const stat of ['bravery', 'toughness', 'intellect', 'agility'] as const) {
      expect(zhou.stats[stat]).toBe(tpl.baseStatsLv1[stat] + 3);
    }
    expect(zhou.leadership).toBe(tpl.leadership);
    expect(confirmVaultSelection(state, { generals: [], equipment: [mount.id], gems: {} }).ok).toBe(false);
    expect(activateVaultAsset(state, 'equipment', mount.id).ok).toBe(true);
    expect(state.gold).toBe(55);
    expect(activateVaultAsset(state, 'gem', 'ruby').ok).toBe(true);
    expect(state.gold).toBe(45);
    expect(state.gems.find(g => g.level === 10)?.count).toBe(3);
    expect(state.vault.gems).toHaveLength(0);
    expect(activateVaultAsset(state, 'general', 'G11').ok).toBe(false);
    expect(state.vault.generals.G11).toEqual(vault.generals.G11);
    expect(state.gold).toBe(45);
    expect(activateVaultAsset(state, 'general', 'G17').ok).toBe(true);
    expect(state.gold).toBe(25);
    expect(state.baseline).toEqual(vault);
  });

  it('跳过初选后按件付费；读档不能重复启用或补选，强化不加价，换装不二次收费', () => {
    const { state, weapon } = vaultFixture();
    expect(confirmVaultSelection(state).ok).toBe(true);
    const meta = createDefaultMetaProfile();
    expect(executeGameCommand(state, { type: 'EXTRACT_VAULT_GENERAL', meta, vaultGeneralId: 'G08' }).ok).toBe(false);
    expect(executeGameCommand(state, { type: 'EXTRACT_VAULT_EQUIP', meta, vaultEquipId: weapon.id }).ok).toBe(false);
    // 重复启用时仍有足够黄金，避免因余额不足而误过防复制断言。
    state.gold = 400;
    expect(activateVaultAsset(state, 'general', 'G08').ok).toBe(true);
    expect(state.gold).toBe(300);
    expect(activateVaultAsset(state, 'general', 'G11').ok).toBe(true);
    expect(state.gold).toBe(250);
    expect(activateVaultAsset(state, 'equipment', weapon.id).ok).toBe(true);
    expect(state.gold).toBe(220);
    const zhou = Object.values(state.generals).find(g => g.templateId === 'G08')!;
    expect(equipItem(state, zhou.id, weapon.id).ok).toBe(true);
    const restored = deserializeGameState(serializeGameState(state));
    expect(restored).toEqual(state);
    expect(restored.equipment[weapon.id]).toMatchObject({ equippedByGeneralId: zhou.id, enhanceLevel: 200 });
    expect(confirmVaultSelection(restored).ok).toBe(false);
    expect(activateVaultAsset(restored, 'general', 'G08').ok).toBe(false);
    expect(activateVaultAsset(restored, 'equipment', weapon.id).ok).toBe(false);
    expect(unequipSlot(restored, zhou.id, 'weapon').ok).toBe(true);
    const other = Object.values(restored.generals).find(g => g.templateId === 'G11')!;
    expect(equipItem(restored, other.id, weapon.id).ok).toBe(true);
    expect(restored.gold).toBe(220);
    expect(Object.values(restored.generals).filter(g => g.templateId === 'G08')).toHaveLength(1);
  });

  it('库内名将试炼给卡不强制启用；同一进度正常退出保留，弃局回滚，通关永久提交', async () => {
    const { state, vault, mount } = vaultFixture();
    expect(confirmVaultSelection(state, { generals: [], equipment: [mount.id], gems: { ruby: 1 } }).ok).toBe(true);
    expect(decomposeEquipment(state, mount.id).ok).toBe(true);
    const team = veterans(state);
    conquer(state);
    for (const id of ['chibi', 'julu'] as const) {
      unlock(state, id);
      expect(enter(state, id, team).ok).toBe(true);
      expect(autoResolveCityBattle(state, `realm_${id}`)?.victory).toBe(true);
    }
    expect(state.qualifications).toEqual(['G08', 'G28']);
    expect(state.cards).toEqual({ G08: 2 });
    expect(upgradeStar(state, 'G08').ok).toBe(true);
    expect(dismantleCards(state, 'G08', 1, true).ok).toBe(true);
    expect(state.cards.G08).toBe(0);
    expect(state.items.souls).toBe(8);
    expect(state.vault.generals.G08.stars).toBe(2);
    expect(Object.values(state.generals).some(g => g.templateId === 'G08')).toBe(false);
    expect(state.baseline).toEqual(vault);
    const store = useGameStore.getState;
    const previous = store();
    try {
      useGameStore.setState({ game: state, screen: 'playing' });
      await store().returnToTitle();
      await store().loadFromSlot('slot_auto');
      expect(store().game).toEqual(state);
      const saved = store().exportSaveJson()!;
      await store().abandonCampaign();
      const reset = (await loadGame('slot_auto'))!;
      expect(reset.campaignId).not.toBe(state.campaignId);
      expect(reset).toMatchObject({ ascensionLevel: 2, choosingVault: true, phase: 'active' });
      expect(reset.baseline).toEqual(vault);
      expect(reset.vault.generals.G08.stars).toBe(1);
      expect(reset.vault.equipment[mount.id]).toEqual(mount);
      expect(reset.vault.gems).toEqual(vault.gems);
      expect(reset.cards).toEqual(vault.cards);
      expect(reset.items.souls).toBe(0);
      expect(reset.qualifications).toEqual(['G08']);
      expect(canRecruit(reset, 'G28')).toBe(false);

      expect(await store().importSaveJson(saved)).toBe(true);
      await store().confirmReincarnation();
      const next = (await loadGame('slot_auto'))!;
      expect(next).toMatchObject({ ascensionLevel: 3, choosingVault: true, phase: 'active', gold: 60 });
      expect(next.baseline.generals.G08.stars).toBe(2);
      expect(next.vault.equipment[mount.id]).toBeUndefined();
      expect(next.vault.gems.find(g => g.level === 10)?.count).toBe(3);
      expect(next.cards).toEqual(state.cards);
      expect(next.items.souls).toBe(0);
      expect(next.qualifications).toEqual(['G08', 'G28']);
      expect(canRecruit(next, 'G28')).toBe(true);
      expect(next.secretRealms.julu.clearedCount).toBe(0);
    } finally {
      store().clearToast();
      useGameStore.setState(previous);
      await deleteSave('slot_auto');
    }
  });
});