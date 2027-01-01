import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import {
  DESTINY_LIST,
  GEM_LIST,
  GENERAL_TEMPLATE_MAP,
  SKILLS,
  TROOPS,
  TROOP_AGILITY_MOD,
  getGemValue,
} from '../src/data';
import {
  MAX_REPORTS_WITH_REPLAY,
  calculateAttackDamage,
  calculateTierSuppress,
  computeEffectiveAgility,
  createCityBattleSession,
  deployArmyToBattle,
  getCounterMultiplier,
} from '../src/engine/combat';
import {
  activateVaultAsset,
  addGemToInventory,
  advanceWorldDays,
  buildBattleGeneralSnapshot,
  canRecruit,
  commitWashStats,
  computeEmpireModifiers,
  confirmVaultSelection,
  createDefaultMetaProfile,
  createGeneralFromTemplate,
  decomposeEquipment,
  enhanceEquipment,
  enhancementTerms,
  equipItem,
  generateRandomEquipment,
  getEquipmentBonusSummary,
  getForgeLevel,
  getGeneralCapacity,
  getGeneralMaxTroops,
  performManualReincarnation,
  socketGem,
  upgradeStar,
  washGeneralStats,
} from '../src/engine/economy';
import {
  autoResolveCityBattle,
  createNewCampaign,
  executeGameCommand,
  retreatAllBattleUnitsCommand,
} from '../src/engine/gameController';
import { generateWorldMapFromData, getNeighborCities } from '../src/engine/map';
import { SeededRNG } from '../src/engine/rng';
import { clearAllSaves, loadGame, loadMetaProfile, saveMetaProfile } from '../src/storage/saveManager';
import { deserializeGameState, serializeGameState } from '../src/storage/serializer';
import { useGameStore } from '../src/store/useGameStore';
import {
  UI_ASSET_KEYS,
  VFX_ASSET_KEYS,
  getSkillVfxKey,
} from '../src/ui/assets/AssetRegistry';
import type { DestinyId, EquipSlot, MapSizeId, SkillId } from '../src/types/config';
import type { GameState, GeneralState } from '../src/types/state';

function makeBattleReadyGeneral(
  state: GameState,
  templateId: string,
  id: string,
  cityId: string,
  level: number,
  troopCount: number,
): GeneralState {
  const tpl = GENERAL_TEMPLATE_MAP[templateId];
  const gen = createGeneralFromTemplate(tpl, level, cityId, state.cities[cityId]?.fiefId ?? null, id);
  gen.promotionTier = 2;
  gen.skillLevel = 5;
  gen.stats = { bravery: 280, toughness: 250, intellect: 240, agility: 240 };
  gen.troopTypeId =
    tpl.generalClass === 'cavalry'
      ? 'cavalry_4'
      : tpl.generalClass === 'archer'
        ? 'archer_4'
        : 'infantry_4';
  gen.troopCount = troopCount;
  gen.carriedGrainTurns = 35;
  state.generals[gen.id] = gen;
  return gen;
}

// 00、06 §5：内存夹具只代替浏览器存储，仍由 saveManager 选择库名、键、序列化及读写。
// 全程跟踪访问，避免只比较退出时的内容，漏掉先覆盖再恢复的情况。
function isolateLegacySaves(backend: 'localStorage' | 'IndexedDB') {
  const ids = ['slot_auto', 'slot_1', 'slot_2', 'slot_3', 'meta_profile'];
  const oldPrefix = backend === 'localStorage' ? 'wcby_v1_' : 'wangchao_bayu_v1_db/saves/';
  const m5Prefix = backend === 'localStorage' ? 'wcby_m5_' : 'wangchao_bayu_m5_db/saves/';
  const newPrefix = backend === 'localStorage' ? 'wcby_v2_' : 'wangchao_bayu_v2_db/saves/';
  const legacy = new Map(ids.map(key => [
    oldPrefix + key, JSON.stringify({ formatVersion: 1, payload: { version: 1, campaignId: `M4_${key}` } }),
  ]));
  const game = createNewCampaign({ seed: 'V1-M5' });
  const meta = { ...createDefaultMetaProfile(), totalCyclesCompleted: 42 };
  for (const id of ids) {
    legacy.set(m5Prefix + id, JSON.stringify({
      formatVersion: 5, savedAtIso: new Date().toISOString(), payload: id === 'meta_profile' ? meta : game,
    }));
  }
  const files = new Map(legacy);
  const touched = new Set<string>();
  const storage = {
    getItem(key: string) { touched.add(key); return files.get(key) ?? null; },
    setItem(key: string, value: string) { touched.add(key); files.set(key, value); },
    removeItem(key: string) { touched.add(key); files.delete(key); },
  };
  // 仅模拟已存在的对象库，异步发出请求、事务完成事件。
  function request<T>(result: T) {
    const req = { result, onsuccess: () => {} };
    queueMicrotask(() => req.onsuccess());
    return req;
  }
  const opened = new Set<string>();
  vi.stubGlobal('localStorage', storage);
  vi.stubGlobal('indexedDB', backend === 'localStorage' ? undefined : {
    open(db: string) {
      opened.add(db);
      return request({
        transaction() {
          const tx = {
            oncomplete: () => {},
            objectStore(name: string) {
              const prefix = `${db}/${name}/`;
              return {
                get: (id: string) => request(storage.getItem(prefix + id)),
                put: (value: string, id: string) => storage.setItem(prefix + id, value),
                delete: (id: string) => storage.removeItem(prefix + id),
              };
            },
          };
          queueMicrotask(() => tx.oncomplete());
          return tx;
        },
      });
    },
  });
  onTestFinished(() => {
    useGameStore.getState().clearToast();
    useGameStore.setState(useGameStore.getInitialState());
    vi.unstubAllGlobals();
  });
  return {
    oldSave: legacy.get(oldPrefix + 'slot_auto')!,
    m5Save: legacy.get(m5Prefix + 'slot_auto')!,
    verifyWritten() {
      for (const id of ['slot_auto', 'slot_1', 'meta_profile']) {
        expect(JSON.parse(files.get(newPrefix + id)!)).toMatchObject({
          projectId: 'wangchao-bayu-v2', formatVersion: 2, payload: { version: 5 },
        });
      }
    },
    verify() {
      expect(opened).toEqual(new Set(backend === 'IndexedDB' ? ['wangchao_bayu_v2_db'] : []));
      expect(touched).toEqual(new Set(ids.map(id => newPrefix + id)));
      expect(files).toEqual(legacy);
    },
  };
}

describe('M5 延续 M4 审计：百种子、核心公式、回放与 VFX、皇城压测和跨局存档', () => {
  it('1. 百种子（100 Seeds）旧三规格不干预随机地图，九天命 × 1~10 周目拓扑审计', () => {
    const sizes: MapSizeId[] = ['small', 'medium', 'large'];
    const destinies: DestinyId[] = DESTINY_LIST.map((d) => d.id);
    expect(new Set(destinies).size).toBe(9);
    const counts = new Set<number>();
    const depths = new Set<number>();
    const imperialNames = new Set<string>();

    for (let i = 0; i < 100; i++) {
      const seed = `M4-AUDIT-SEED-${String(i + 1).padStart(3, '0')}`;
      const mapSize = sizes[i % sizes.length];
      const destinyId = destinies[i % destinies.length];
      const asc = (i % 10) + 1;

      const world = generateWorldMapFromData(seed, mapSize, destinyId, asc);
      const cities = Object.values(world.cities);
      // 01 §一：旧规格只兼容调用签名，不再决定 N；同种子同周目全图复现。
      expect(cities.length).toBeGreaterThanOrEqual(32);
      expect(cities.length).toBeLessThanOrEqual(64);
      counts.add(cities.length);
      const replay = generateWorldMapFromData(seed, sizes[(i + 1) % sizes.length], destinyId, asc);
      expect(JSON.stringify(replay)).toBe(JSON.stringify(world));

      // 城名唯一 & 最小间距 >= 58
      const nameSet = new Set(cities.map((c) => c.name));
      expect(nameSet.size).toBe(cities.length);
      for (let a = 0; a < cities.length; a++) {
        for (let b = a + 1; b < cities.length; b++) {
          const dist = Math.hypot(cities[a].x - cities[b].x, cities[a].y - cities[b].y);
          expect(dist).toBeGreaterThanOrEqual(57.99);
        }
      }

      // BFS 从道路独立测量最短路，不依赖城池生成顺序或 ring 字段。
      const adj = new Map<string, string[]>();
      for (const c of cities) adj.set(c.id, []);
      for (const r of world.roads) {
        adj.get(r.from)?.push(r.to);
        adj.get(r.to)?.push(r.from);
      }
      const visited = new Map([[world.capitalCityId, 0]]);
      const queue = [world.capitalCityId];
      while (queue.length > 0) {
        const cur = queue.shift()!;
        for (const nxt of adj.get(cur) ?? []) {
          if (!visited.has(nxt)) {
            visited.set(nxt, visited.get(cur)! + 1);
            queue.push(nxt);
          }
        }
      }
      expect(visited.size).toBe(cities.length);
      const depth = visited.get(world.luoyangCityId)!;
      depths.add(depth);
      expect(depth).toBeGreaterThanOrEqual(9);
      expect(depth).toBeLessThanOrEqual(13);
      const layers = Array.from({ length: depth + 1 }, (_, hop) => cities.filter(c => visited.get(c.id) === hop));
      expect(layers.slice(1, -1).every(layer => layer.length >= 2)).toBe(true);
      expect(layers[1].map(c => c.tier)).toEqual([1, 1, 2]);
      expect(layers[1][0].production.forestPct).toBeGreaterThanOrEqual(120);
      expect(layers[1][1].production.fertilityPct).toBeGreaterThanOrEqual(120);
      expect(layers[1][2].production.orePct).toBeGreaterThanOrEqual(120);
      expect(layers[2].map(c => c.tier)).toEqual([3, 3]);
      expect(layers[3].map(c => c.tier)).toEqual([4, 4, 4]);
      expect(new Set(layers[3].map(c => c.zoneIndex)).size).toBe(3);
      expect(layers[depth - 1].map(c => c.tier)).toEqual([9, 9, 9]);
      for (const layer of [layers[depth - 2], layers[depth - 3]]) {
        expect(layer.filter(c => c.kind === 'famous' && c.tier === 7)).toHaveLength(3);
      }
      expect(layers[depth].map(c => c.tier)).toEqual([10]);
      expect([...adj.values()].every(ids => ids.length >= 2 && ids.length <= 4 && new Set(ids).size === ids.length)).toBe(true);

      // Ring 0 龙兴之地硬保底（含凉/益专属保底）
      const ring0 = cities.filter((c) => c.ring === 0);
      expect(ring0.some((c) => c.production.forestPct >= 120)).toBe(true);
      expect(ring0.some((c) => c.production.fertilityPct >= 120)).toBe(true);
      expect(ring0.some((c) => c.production.orePct >= 120)).toBe(true);
      if (destinyId === 'liang') {
        expect(ring0.some((c) => c.production.orePct >= 140)).toBe(true);
      }
      if (destinyId === 'yi') {
        expect(ring0.some((c) => c.production.fertilityPct >= 145)).toBe(true);
      }

      // 01 §一、三、五：动态皇城三路，试炼不得混入道路或城数。
      const luoyang = cities.find((c) => c.kind === 'luoyang')!;
      expect(luoyang).toBeDefined();
      imperialNames.add(luoyang.name);
      const luoyangNeighbors = (adj.get(luoyang.id) ?? []).map((nid) => world.cities[nid]);
      expect(luoyangNeighbors).toHaveLength(3);
      expect(luoyangNeighbors.every(c => c.kind === 'famous' && c.tier === 9)).toBe(true);
      expect(luoyang.garrisonUnits).toHaveLength(45);
      const nodes = Object.values(world.secretRealms);
      expect(nodes).toHaveLength(6);
      expect(new Set(nodes.map(node => node.adjacentCityId)).size).toBe(6);
      expect(nodes.map(node => world.cities[node.adjacentCityId].tier).sort()).toEqual([2, 4, 7, 7, 9, 9]);
      expect(nodes.every(node => node.trialGeneralId && !node.unlocked && !adj.has(node.id))).toBe(true);

      for (const c of cities) {
        if (c.owner === 'neutral') {
          expect(c.garrisonUnits.length).toBeGreaterThan(0);
          expect(c.garrisonUnits.every((team) => team.skillId === null)).toBe(true);
        }
      }
    }
    expect(counts.has(32) && counts.has(64)).toBe(true);
    expect(depths).toEqual(new Set([9, 10, 11, 12, 13]));
    expect(imperialNames).toEqual(new Set(['洛阳', '长安', '开封', '临安', '咸阳']));
  });

  it('2. 全核心数值公式审计：统率与洗髓守恒、克制/阶差/暴破、+1~+10 防套利、10 级宝石 2.5× 互斥与神兽共鸣', () => {
    const state = createNewCampaign({ seed: 'M4-MATH-AUDIT', mapSize: 'small', destinyId: 'yu' });
    const capital = Object.values(state.cities).find((c) => c.kind === 'capital')!;
    const hero = makeBattleReadyGeneral(state, 'G03', 'gen_math_g03', capital.id, 30, 1000);
    // 清空国都校场加成验证精确基线 50 + Lv * Leadership
    const capFief = Object.values(state.fiefs)[0];
    for (const p of capFief.plots) {
      if (p.buildingId === 'rally_ground') {
        p.buildingId = null;
        p.level = 0;
      }
    }
    const mods = computeEmpireModifiers(state);
    expect(getGeneralMaxTroops(state, hero, mods)).toBe(50 + 30 * GENERAL_TEMPLATE_MAP.G03.leadership);

    // 20 次随机洗髓：统率恒定不可洗，四维总和严格守恒
    state.items.marrowPill = 30;
    const origLead = hero.leadership;
    const origSum = hero.stats.bravery + hero.stats.toughness + hero.stats.intellect + hero.stats.agility;
    for (let i = 0; i < 20; i++) {
      expect(washGeneralStats(hero, state).ok).toBe(true);
      expect(commitWashStats(hero, true).ok).toBe(true);
      expect(hero.leadership).toBe(origLead);
      const curSum = hero.stats.bravery + hero.stats.toughness + hero.stats.intellect + hero.stats.agility;
      expect(curSum).toBe(origSum);
    }

    // 3×4 兵种克制矩阵与弓兵贴脸衰减、阶差压制 [0.50, 1.60]、破击 0.55× 与暴击 1.65×
    expect(getCounterMultiplier('infantry', 'cavalry')).toBe(1.25);
    expect(getCounterMultiplier('cavalry', 'archer')).toBe(1.25);
    expect(getCounterMultiplier('archer', 'infantry')).toBe(1.25);
    expect(getCounterMultiplier('cavalry', 'infantry')).toBe(0.85);
    const archerDist2 = calculateAttackDamage({
      attackerCategory: 'archer',
      attackerTier: 2,
      attackerCount: 1000,
      baseAtk: TROOPS.archer_2.atk,
      bravery: 100,
      atkBonusPct: 0,
      flatAtk: 0,
      defenderCategory: 'archer',
      defenderTier: 2,
      defenderCount: 1000,
      baseDef: TROOPS.archer_2.def,
      toughness: 100,
      defBonusPct: 0,
      flatDef: 0,
      defenderSingleHp: TROOPS.archer_2.hp,
      defenderDmgReducePct: 0,
      skillMult: 1,
      isPierce: false,
      isCrit: false,
      gemBonusDmg: 0,
      distance: 2,
      isBasicAttack: true,
      randRoll: 1,
    });
    const archerMelee = calculateAttackDamage({
      attackerCategory: 'archer',
      attackerTier: 2,
      attackerCount: 1000,
      baseAtk: TROOPS.archer_2.atk,
      bravery: 100,
      atkBonusPct: 0,
      flatAtk: 0,
      defenderCategory: 'archer',
      defenderTier: 2,
      defenderCount: 1000,
      baseDef: TROOPS.archer_2.def,
      toughness: 100,
      defBonusPct: 0,
      flatDef: 0,
      defenderSingleHp: TROOPS.archer_2.hp,
      defenderDmgReducePct: 0,
      skillMult: 1,
      isPierce: false,
      isCrit: false,
      gemBonusDmg: 0,
      distance: 1,
      isBasicAttack: true,
      randRoll: 1,
    });
    expect(archerMelee.finalDamage / archerDist2.finalDamage).toBeCloseTo(0.8, 2);
    expect(calculateTierSuppress(4, 1)).toBe(1.6);
    expect(calculateTierSuppress(1, 4)).toBe(0.5);

    const baseCalc = calculateAttackDamage({
      attackerCategory: 'infantry',
      attackerTier: 2,
      attackerCount: 1000,
      baseAtk: TROOPS.infantry_2.atk,
      bravery: 100,
      atkBonusPct: 0,
      flatAtk: 0,
      defenderCategory: 'infantry',
      defenderTier: 2,
      defenderCount: 1000,
      baseDef: TROOPS.infantry_2.def,
      toughness: 100,
      defBonusPct: 0,
      flatDef: 0,
      defenderSingleHp: TROOPS.infantry_2.hp,
      defenderDmgReducePct: 0,
      skillMult: 1,
      isPierce: false,
      isCrit: false,
      gemBonusDmg: 0,
      distance: 1,
      isBasicAttack: true,
      randRoll: 1,
    });
    const critCalc = calculateAttackDamage({
      attackerCategory: 'infantry',
      attackerTier: 2,
      attackerCount: 1000,
      baseAtk: TROOPS.infantry_2.atk,
      bravery: 100,
      atkBonusPct: 0,
      flatAtk: 0,
      defenderCategory: 'infantry',
      defenderTier: 2,
      defenderCount: 1000,
      baseDef: TROOPS.infantry_2.def,
      toughness: 100,
      defBonusPct: 0,
      flatDef: 0,
      defenderSingleHp: TROOPS.infantry_2.hp,
      defenderDmgReducePct: 0,
      skillMult: 1,
      isPierce: false,
      isCrit: true,
      gemBonusDmg: 0,
      distance: 1,
      isBasicAttack: true,
      randRoll: 1,
    });
    const pierceCalc = calculateAttackDamage({
      attackerCategory: 'infantry',
      attackerTier: 2,
      attackerCount: 1000,
      baseAtk: TROOPS.infantry_2.atk,
      bravery: 100,
      atkBonusPct: 0,
      flatAtk: 0,
      defenderCategory: 'infantry',
      defenderTier: 2,
      defenderCount: 1000,
      baseDef: TROOPS.infantry_2.def,
      toughness: 100,
      defBonusPct: 0,
      flatDef: 0,
      defenderSingleHp: TROOPS.infantry_2.hp,
      defenderDmgReducePct: 0,
      skillMult: 1,
      isPierce: true,
      isCrit: false,
      gemBonusDmg: 0,
      distance: 1,
      isBasicAttack: true,
      randRoll: 1,
    });
    expect(critCalc.finalDamage / baseCalc.finalDamage).toBeCloseTo(1.65, 2);
    expect(pierceCalc.effectiveDef).toBeCloseTo(baseCalc.unitDef * 0.55, 8);
    expect(pierceCalc.finalDamage).toBeGreaterThan(baseCalc.finalDamage);

    // 04 §一：逐级校验未截断概率、原价和襄阳折扣。指定判定只隔离随机性，不绕过扣费。
    const curve = Array.from({ length: 10 }, (_, n) => enhancementTerms(n));
    expect(curve.reduce((sum, row) => sum + row.emery, 0)).toBe(105);
    expect(curve.reduce((sum, row) => sum + row.copper, 0)).toBe(9500);
    Object.values(state.cities).find(c => c.famousAffixId === 'xiangyang')!.owner = 'player';
    expect(computeEmpireModifiers(state).emeryCostReducePct).toBe(15);
    const rng = new SeededRNG(99);
    const eq = generateRandomEquipment('purple', 40, rng, undefined, 'weapon');
    state.equipment[eq.id] = eq;
    state.items.emery = 5000;
    state.items.crystals.purple = 500;
    state.resources.copper = 2000000;
    state.rngState = 29; // 连续十次成功，下一次约 0.649，高于 +10 的成功率。
    for (let lv = 0; lv < 10; lv++) {
      const sand = 10 + Math.floor(lv / 5);
      const copper = 500 + 100 * lv;
      expect(curve[lv]).toMatchObject({ emery: sand, copper, probability: 1 / (1 + (lv / 10) ** 2) });
      const before = { emery: state.items.emery, copper: state.resources.copper };
      expect(enhanceEquipment(state, eq.id)).toMatchObject({ ok: true, data: { success: true, level: lv + 1 } });
      expect(before.emery - state.items.emery).toBe(Math.ceil(sand * 0.85));
      expect(before.copper - state.resources.copper).toBe(copper);
    }
    expect(eq.enhanceLevel).toBe(10);
    state.items.protectionTickets = 1;
    const emery = state.items.emery;
    const copper = state.resources.copper;
    expect(enhanceEquipment(state, eq.id, true)).toMatchObject({
      ok: true, data: { success: false, usedTicket: true, downgraded: false, level: 10 },
    });
    expect(state.items.protectionTickets).toBe(0);
    expect(state.items.emery).toBe(emery - Math.ceil(12 * 0.85));
    expect(state.resources.copper).toBe(copper - 1500);
    // 防套利：未确认不能销毁；确认后仅产 8 玄铁，不返强化投入或旧结晶。
    const beforeDecomp = structuredClone(state.items);
    expect(decomposeEquipment(state, eq.id).ok).toBe(false);
    expect(state.items).toEqual(beforeDecomp);
    expect(decomposeEquipment(state, eq.id, true).ok).toBe(true);
    expect(state.equipment[eq.id]).toBeUndefined();
    expect(state.items).toEqual({ ...beforeDecomp, darkIron: beforeDecomp.darkIron + 8 });
    expect(decomposeEquipment(state, eq.id, true).ok).toBe(false);
    expect(state.items.darkIron).toBe(beforeDecomp.darkIron + 8);

    // 10 大宝石 Lv.10 = Lv.1 × 2.5，且单件装备同名宝石互斥
    for (const g of GEM_LIST) {
      expect(getGemValue(g.type, 10) / getGemValue(g.type, 1)).toBeCloseTo(2.5, 4);
    }
    const testMount = generateRandomEquipment('set_orange', 1, rng, 'azure_dragon', 'mount');
    testMount.openSockets = 2;
    state.equipment[testMount.id] = testMount;
    addGemToInventory(state, 'agility', 2, 2);
    expect(socketGem(state, testMount.id, 0, 'agility', 2).ok).toBe(true);
    expect(socketGem(state, testMount.id, 1, 'agility', 2).ok).toBe(false);

    // 青龙 4 件 + 青龙相性（关羽）共鸣 +15% & 全局敏捷修正（骑 +8 / 弓 0 / 步 -5）
    const slots: EquipSlot[] = ['weapon', 'armor', 'boots', 'mount'];
    for (const slot of slots) {
      const piece = generateRandomEquipment('set_orange', 1, rng, 'azure_dragon', slot);
      state.equipment[piece.id] = piece;
      expect(equipItem(state, hero.id, piece.id).ok).toBe(true);
    }
    const eqSummary = getEquipmentBonusSummary(state, hero);
    expect(eqSummary.activeSet2Affinity).toBe('azure_dragon');
    expect(eqSummary.activeSet4Affinity).toBe('azure_dragon');
    expect(eqSummary.resonanceActive).toBe(true);
    expect(TROOP_AGILITY_MOD.cavalry).toBe(8);
    expect(TROOP_AGILITY_MOD.archer).toBe(0);
    expect(TROOP_AGILITY_MOD.infantry).toBe(-5);
  });

  it('3. 战报逐回合回放帧录制、12 份归档裁剪、序列化无损及 32 技能 VFX / 4 UI 资产清单全覆盖', () => {
    // 校验 manifest.json 中全部 32 技能 VFX 资产与 4 项 UI 资产真实存在
    const manifestRaw = readFileSync(resolve(process.cwd(), 'public/assets/manifest.json'), 'utf8');
    const manifest = JSON.parse(manifestRaw) as { files: Record<string, string> };
    const allSkillIds = Object.keys(SKILLS) as SkillId[];
    expect(allSkillIds.length).toBe(32);
    for (const sid of allSkillIds) {
      const vfxKey = getSkillVfxKey(sid);
      expect(Object.values(VFX_ASSET_KEYS)).toContain(vfxKey);
      expect(manifest.files[vfxKey]).toBeDefined();
    }
    for (const uiKey of Object.values(UI_ASSET_KEYS)) {
      expect(manifest.files[uiKey]).toBeDefined();
    }

    // 模拟多回合攻城战，验证回放帧（R0 → R_end）完整录制与序列化往返
    const state = createNewCampaign({ seed: 'M4-REPLAY-TEST', mapSize: 'small', destinyId: 'yu' });
    const capital = Object.values(state.cities).find((c) => c.kind === 'capital')!;
    const inner = Object.values(state.cities).find((c) => c.kind === 'inner')!;
    const hero = makeBattleReadyGeneral(state, 'G02', 'gen_replay_g02', capital.id, 25, 1800);
    const nb = getNeighborCities(state.cities, state.roads, inner.id);
    const sess = createCityBattleSession({
      id: 'm4_replay_battle',
      city: inner,
      neighbors: nb,
      day: state.day,
      rngState: state.rngState,
    });
    deployArmyToBattle(
      sess,
      {
        armyId: 'army_replay',
        originCityId: capital.id,
        general: buildBattleGeneralSnapshot(state, hero, computeEmpireModifiers(state)),
        troopTypeId: hero.troopTypeId!,
        count: hero.troopCount,
        grainRemaining: 100000,
        targetPreference: 'nearest',
      },
      nb[0]?.id ?? capital.id,
    );
    state.activeBattles[inner.id] = sess;
    const report = autoResolveCityBattle(state, inner.id)!;
    expect(report.victory).toBe(true);
    expect(report.replay).toBeDefined();
    expect(report.replay!.frames.length).toBeGreaterThanOrEqual(2);
    expect(report.replay!.frames[0].round).toBe(0);
    expect(report.replay!.frames[report.replay!.frames.length - 1].round).toBe(report.rounds);

    // 校验撤退结束同样录制完整回放帧
    const otherNeutral = Object.values(state.cities).find((c) => c.owner === 'neutral')!;
    const retNb = getNeighborCities(state.cities, state.roads, otherNeutral.id);
    const retSess = createCityBattleSession({
      id: 'm4_retreat_replay',
      city: otherNeutral,
      neighbors: retNb,
      day: state.day,
      rngState: state.rngState,
    });
    hero.status = 'idle';
    hero.troopCount = 1000;
    deployArmyToBattle(
      retSess,
      {
        armyId: 'army_retreat',
        originCityId: capital.id,
        general: buildBattleGeneralSnapshot(state, hero, computeEmpireModifiers(state)),
        troopTypeId: hero.troopTypeId!,
        count: 1000,
        grainRemaining: 50000,
        targetPreference: 'nearest',
      },
      retNb[0]?.id ?? capital.id,
    );
    state.activeBattles[otherNeutral.id] = retSess;
    expect(retreatAllBattleUnitsCommand(state, otherNeutral.id).ok).toBe(true);
    expect(state.reports[0].replay).toBeDefined();

    // 存档往返保留回放帧；且超过 MAX_REPORTS_WITH_REPLAY(12) 份后自动裁剪旧战报 replay
    for (let k = 0; k < 15; k++) {
      const dummySess = createCityBattleSession({
        id: `m4_prune_${k}`,
        city: otherNeutral,
        neighbors: retNb,
        day: state.day + k,
        rngState: 100 + k,
      });
      deployArmyToBattle(
        dummySess,
        {
          armyId: `army_p_${k}`,
          originCityId: capital.id,
          general: buildBattleGeneralSnapshot(state, hero, computeEmpireModifiers(state)),
          troopTypeId: hero.troopTypeId!,
          count: 500,
          grainRemaining: 20000,
          targetPreference: 'nearest',
        },
        retNb[0]?.id ?? capital.id,
      );
      state.activeBattles[otherNeutral.id] = dummySess;
      retreatAllBattleUnitsCommand(state, otherNeutral.id);
    }
    expect(state.reports.length).toBeGreaterThan(MAX_REPORTS_WITH_REPLAY);
    expect(state.reports.slice(0, MAX_REPORTS_WITH_REPLAY).every((r) => Boolean(r.replay))).toBe(true);
    expect(state.reports.slice(MAX_REPORTS_WITH_REPLAY).every((r) => r.replay === undefined)).toBe(true);

    const restored = deserializeGameState(serializeGameState(state));
    expect(restored.reports[0].replay?.frames.length).toBeGreaterThanOrEqual(1);
  });

  it.each([45, 60])('4. 十周目皇城 32×22 · %i 队禁军对 12 队主力（实图及 M4 超载压测）', (teamCount) => {
    const meta10 = createDefaultMetaProfile();
    meta10.unlockedAscension = 10;
    const state = createNewCampaign({
      seed: 'M4-LUOYANG-60TEAMS',
      mapSize: 'medium',
      destinyId: 'yu',
      ascensionLevel: 10,
      meta: meta10,
    });
    expect(state.ascensionLevel).toBe(10);

    // 满级大本营军府（四大营 Lv.20 + 技法所 9 项 Lv.10）
    state.headquarters.unlocked = true;
    state.headquarters.camps = { earth: 20, fire: 20, wind: 20, water: 20 };
    state.headquarters.techniques = {
      strong_atk: 10,
      strategy_dmg: 10,
      armor_pierce: 10,
      iron_wall: 10,
      resist_strategy: 10,
      hold_fast: 10,
      store_grain: 10,
      logistics: 10,
      elite_troops: 10,
    };

    const luoyang = Object.values(state.cities).find((c) => c.kind === 'luoyang')!;
    const neighbors = getNeighborCities(state.cities, state.roads, luoyang.id);
    expect(neighbors).toHaveLength(3);
    // 01 §三、04 §四：实图始终是 45 队，十周目只放大兵力和攻防。
    expect(luoyang.garrisonUnits).toHaveLength(45);
    expect(luoyang.garrisonUnits.every(team => team.monsterLevel === 45 && team.count === 10575 &&
      team.maxCount === team.count && team.powerMultiplier === 1.45)).toBe(true);
    // 单独扩容压测夹具，保持原 60 守 + 12 攻的规模与性能门槛。
    for (let i = 45; i < teamCount; i++) {
      luoyang.garrisonUnits.push({ ...structuredClone(luoyang.garrisonUnits[i - 45]), id: `stress_${i}` });
    }
    for (const nb of neighbors) {
      state.cities[nb.id].owner = 'player';
      state.cities[nb.id].grainStock = 9_999_999;
    }

    const session = createCityBattleSession({
      id: 'm4_luoyang_stress',
      city: luoyang,
      neighbors,
      day: 120,
      rngState: state.rngState,
    });
    expect(session.cols).toBe(32);
    expect(session.rows).toBe(22);
    const defenders = session.units.filter((u) => u.side === 'defender');
    expect(defenders).toHaveLength(teamCount);
    expect(defenders.every((u) => u.stats.skillId === null)).toBe(true);

    // 03 §七：武将改为 Lv.40 封顶，仍按每队 48000 人的超额兵力分三路入场。
    const templateIds = ['G01', 'G02', 'G03', 'G04', 'G05', 'G06', 'G07', 'G08', 'G09', 'G10', 'G11', 'G14'];
    const rng = new SeededRNG(2026);
    const mods = computeEmpireModifiers(state);
    templateIds.forEach((tid, idx) => {
      const originCity = neighbors[idx % neighbors.length];
      const gen = makeBattleReadyGeneral(state, tid, `gen_ly_${idx}`, originCity.id, 40, 48000);
      gen.stats = { bravery: 320, toughness: 290, intellect: 310, agility: 290 };
      const slots: EquipSlot[] = ['weapon', 'armor', 'boots', 'mount'];
      for (const sl of slots) {
        const eq = generateRandomEquipment('set_orange', 1, rng, gen.affinity, sl);
        eq.enhanceLevel = 10;
        eq.openSockets = 4;
        eq.socketedGems = [
          { type: 'attack', level: 10 },
          { type: 'damage', level: 10 },
          { type: 'crit', level: 10 },
          { type: 'pierce', level: 10 },
        ];
        state.equipment[eq.id] = eq;
        expect(equipItem(state, gen.id, eq.id).ok).toBe(true);
      }
      const snap = buildBattleGeneralSnapshot(state, gen, mods);
      const u = deployArmyToBattle(
        session,
        {
          armyId: `army_ly_${idx}`,
          originCityId: originCity.id,
          general: snap,
          troopTypeId: gen.troopTypeId!,
          count: gen.troopCount,
          grainRemaining: 8_000_000,
          targetPreference: 'nearest',
        },
        originCity.id,
      );
      expect(computeEffectiveAgility(u)).toBeGreaterThan(250);
    });

    expect(session.units).toHaveLength(teamCount + 12);
    expect(session.units.filter(u => u.waitingToEnter)).toHaveLength(3);
    state.activeBattles[luoyang.id] = session;
    const t0 = performance.now();
    const report = autoResolveCityBattle(state, luoyang.id)!;
    const elapsedMs = performance.now() - t0;

    expect(elapsedMs).toBeLessThan(2000);
    expect(report.rounds).toBeGreaterThan(0);
    expect(report.rounds).toBeLessThan(400);
    expect(report.victory).toBe(true);
    expect(state.phase).toBe('luoyang_conquered');
    expect(report.replay?.cols).toBe(32);
    expect(report.replay?.rows).toBe(22);
    expect(report.replay?.frames.length).toBeGreaterThanOrEqual(2);
    expect(report.unitStats).toHaveLength(teamCount + 12);
    expect(
      report.unitStats.every(
        (u) => Number.isFinite(u.damageDealt) && Number.isFinite(u.remainingCount) && u.remainingCount >= 0,
      ),
    ).toBe(true);
  });

  it.each(['localStorage', 'IndexedDB'] as const)('5. 端到端预置模拟（%s）：军府 → 关隘 → 名城 → 试炼 → 全清皇城 → 零金轮回 → 启用、弃局，全程隔离 M4 和 V1 M5', async backend => {
    const legacy = isolateLegacySaves(backend);
    const store = useGameStore.getState;
    await store().initStore();
    expect(store().saveSlots).toEqual([null, null, null, null]);
    expect(await loadMetaProfile()).toEqual(createDefaultMetaProfile());
    await store().startNewCampaign({
      seed: 'M4-E2E-LIFECYCLE',
      mapSize: 'small',
      destinyId: 'yong',
      ascensionLevel: 1,
    });
    expect(store().runAction(confirmVaultSelection).ok).toBe(true);
    const state = store().game!;
    expect(state.seed).toBe('M4-E2E-LIFECYCLE');
    expect((await loadGame('slot_auto'))?.campaignId).toBe(state.campaignId);
    const meta0 = store().meta;
    const cities = Object.values(state.cities);
    const capital = cities.find(c => c.kind === 'capital')!;
    capital.grainStock = 5_000_000;
    // 延续原压测兵力，预置四阶兵科技和兵营供试炼合法选择；副将改用非试炼专属弓将。
    Object.values(state.fiefs)[0].plots.find(p => p.buildingId === 'barracks')!.level = 12;
    state.techs.cavalry_tech = state.techs.archer_tech = 15;
    const ace = makeBattleReadyGeneral(state, 'G03', 'gen_e2e_ace', capital.id, 40, 25000);
    const wing = makeBattleReadyGeneral(state, 'G05', 'gen_e2e_wing', capital.id, 40, 25000);
    const trial = state.secretRealms.changban;
    const trialId = trial.trialGeneralId!;
    expect(['G32', 'G34']).toContain(trialId);
    const enterTrial = (game: GameState) => executeGameCommand(game, {
      type: 'ENTER_SECRET_REALM', realmId: trial.id, generalIds: [ace.id, wing.id],
    });
    expect(enterTrial(state).ok).toBe(false);
    expect(getForgeLevel(state)).toBe(1);
    expect(getGeneralCapacity(state)).toBe(6);

    const conquerCity = (cityId: string) => {
      const target = state.cities[cityId];
      const nb = getNeighborCities(state.cities, state.roads, cityId);
      const origin = nb.find(c => c.owner === 'player')!;
      expect(origin).toBeDefined();
      expect(target.owner).toBe('neutral');
      const defenderCount = target.garrisonUnits.length;
      const previousExp = state.freeExp;
      const sess = createCityBattleSession({
        id: `e2e_${cityId}`,
        city: target,
        neighbors: nb,
        day: state.day,
        rngState: state.rngState,
      });
      const mods = computeEmpireModifiers(state);
      for (const g of [ace, wing]) {
        expect(g.status).toBe('idle');
        g.currentCityId = origin.id;
        g.troopCount = 25000;
        deployArmyToBattle(
          sess,
          {
            armyId: `e2e_army_${cityId}_${g.id}`,
            originCityId: origin.id,
            general: buildBattleGeneralSnapshot(state, g, mods),
            troopTypeId: g.troopTypeId!,
            count: g.troopCount,
            grainRemaining: 900_000,
            targetPreference: 'nearest',
          },
          origin.id,
        );
      }
      state.activeBattles[cityId] = sess;
      const rep = autoResolveCityBattle(state, cityId)!;
      expect(rep.victory).toBe(true);
      expect(target.owner).toBe('player');
      expect(target.firstCleared).toBe(true);
      expect(rep.rewards!.firstClear).toBeDefined();
      expect(rep.rewards!.teams).toHaveLength(defenderCount);
      expect(rep.rewards!.teams.every(team => team.defeated && team.q === 1)).toBe(true);
      expect(rep.rewards!.generals).toHaveLength(2);
      expect(rep.rewards!.generals.every(g => g.exp === g.overflow)).toBe(true);
      expect(state.freeExp - previousExp).toBe(rep.rewards!.generals.reduce((sum, g) => sum + g.exp, 0));
      expect(state.freeExp).toBeGreaterThan(previousExp);
    };

    // 01、04、05：沿己方前线逐城打穿。首关、名城升级铁匠铺，不再解封品质或赠送武将。
    let famous = 0;
    const roster = Object.keys(state.generals);
    for (let n = 1; n <= cities.length - 2; n++) {
      const next = cities.find(c => c.owner === 'neutral' && c.kind !== 'luoyang' &&
        getNeighborCities(state.cities, state.roads, c.id).some(nb => nb.owner === 'player'))!;
      conquerCity(next.id);
      expect(getGeneralCapacity(state)).toBe(6 + Math.floor(29 * n / (cities.length - 1)));
      if (n === 1) {
        expect(next.kind).toBe('inner');
        expect(state.headquarters.unlocked).toBe(true);
        expect(state.unsealedFlags.innerCityCaptured).toBe(true);
      }
      if (next.kind === 'pass') {
        expect(state.unsealedFlags.passCaptured).toBe(true);
        expect(getForgeLevel(state)).toBe(2);
      }
      if (next.kind === 'famous') {
        famous++;
        expect(state.unsealedFlags.famousCaptured).toBe(true);
        expect(getForgeLevel(state)).toBe(famous >= 6 ? 5 : famous >= 3 ? 4 : 3);
        expect(next.wildGeneralId).toBeUndefined();
        expect(Object.keys(state.generals)).toEqual(roster);
        expect(state.prisoners).toEqual([]);
      }
    }
    expect(famous).toBe(9);
    expect(state.unsealedFlags.passCaptured).toBe(true);
    expect(performManualReincarnation(state, meta0).ok).toBe(false);

    // 01 §五：第四槽是李牧或王翦。首次胜利只开招募资格和一件紫装，真实战绩、兵粮及世界时钟不动。
    expect(trial.unlocked).toBe(true);
    expect(canRecruit(state, trialId)).toBe(false);
    const beforeGear = new Set(Object.keys(state.equipment));
    const worldSnapshot = () => ({
      day: state.dayFloat, rng: state.rngState, merit: state.militaryScore, exp: state.freeExp,
      generals: state.generals, resources: state.resources, grain: cities.map(c => c.grainStock),
    });
    const beforeTrial = structuredClone(worldSnapshot());
    expect(enterTrial(state).ok).toBe(true);
    const realmRep = autoResolveCityBattle(state, 'realm_changban')!;
    expect(realmRep.victory).toBe(true);
    expect(realmRep.replay?.frames.length).toBeGreaterThanOrEqual(2);
    expect(worldSnapshot()).toEqual(beforeTrial);
    expect(trial.clearedCount).toBe(1);
    expect(canRecruit(state, trialId)).toBe(true);
    expect(state.cards[trialId] ?? 0).toBe(0);
    expect(state.benched[trialId]).toBeUndefined();
    const rewards = Object.values(state.equipment).filter(eq => !beforeGear.has(eq.id));
    expect(rewards.map(eq => eq.quality)).toEqual(['purple']);
    const gold = state.gold;
    expect(advanceWorldDays(state, 30, {}, true).quarterAdvanced).toBe(true);
    expect(state.gold).toBe(gold);
    const restored = deserializeGameState(serializeGameState(state));
    expect(enterTrial(restored).ok).toBe(false);
    expect(restored.secretRealms.changban.clearedCount).toBe(1);
    expect(restored.equipment).toEqual(state.equipment);
    expect(restored.qualifications).toEqual([trialId]);

    // 皇城后仍可操作；全图清空、零黄金、无需丹符、无需预先卸装。
    const luoyang = Object.values(state.cities).find((c) => c.kind === 'luoyang')!;
    conquerCity(luoyang.id);
    expect(state.phase).toBe('luoyang_conquered');
    expect(cities.every(c => c.owner === 'player')).toBe(true);
    expect(getGeneralCapacity(state)).toBe(35);
    expect(state.items.reincarnatePill).toBe(0);
    expect(state.items.reincarnateTalisman).toBe(0);
    const scrap = Object.values(state.equipment).find(eq => eq.quality === 'green')!;
    expect(decomposeEquipment(state, scrap.id).ok).toBe(true);
    expect(state.items.darkIron).toBe(2);
    const keepEq = rewards[0];
    expect(enhanceEquipment(state, keepEq.id).ok).toBe(true);
    expect(socketGem(state, keepEq.id, 0, 'bravery', 1).ok).toBe(true);
    expect(equipItem(state, ace.id, keepEq.id).ok).toBe(true);
    const loose = state.gems.find(g => g.type === 'bravery' && g.level === 1)?.count ?? 0;
    state.cards.G03 = 3;
    expect(upgradeStar(state, 'G03').ok).toBe(true);
    const funded = performManualReincarnation({ ...state, gold: 3000 }, meta0);
    expect(funded.ok).toBe(true);
    expect(funded.newMeta.vaultGold).toBe(0);
    state.gold = 0;
    await store().saveToSlot('slot_1');
    await store().returnToTitle();
    await store().loadFromSlot('slot_auto');
    expect(store().game?.phase).toBe('luoyang_conquered');
    expect(store().game?.equipment[keepEq.id]).toEqual(keepEq);
    expect(store().game?.freeExp).toBe(state.freeExp);

    // 04 §四：走实际存档提交路径；预览和落盘的永久资产一致。
    const preview = performManualReincarnation(state, meta0);
    expect(preview.ok).toBe(true);
    await store().confirmReincarnation();
    const newMeta = store().meta;
    expect(newMeta.unlockedAscension).toBe(2);
    expect(newMeta.totalCyclesCompleted).toBe(1);
    expect(newMeta.vaultGold).toBe(0);
    const cycle2 = store().game!;
    expect(cycle2.ascensionLevel).toBe(2);
    expect(cycle2.baseline).toEqual(preview.vault);
    expect(cycle2.gold).toBe(60);
    expect(cycle2.freeExp).toBe(0);
    expect(cycle2.items).toMatchObject({ expBooks: 0, darkIron: 0, souls: 0, protectionTickets: 0, emery: 20 });
    expect(cycle2.qualifications).toEqual([trialId]);
    expect(cycle2.cards.G03).toBe(2);
    expect(cycle2.vault.generals.G03).toMatchObject({ level: 1, exp: 0, promotionTier: 0, stars: 2, troopCount: 0 });
    expect(cycle2.vault.equipment[scrap.id]).toBeUndefined();
    expect(Object.keys(cycle2.vault.equipment).sort()).toEqual(Object.keys(state.equipment).sort());
    expect(cycle2.vault.equipment[keepEq.id]).toEqual({
      ...keepEq, equippedByGeneralId: null, socketedGems: keepEq.socketedGems.map(() => null),
    });
    const gem = cycle2.vault.gems.find(g => g.type === 'bravery' && g.level === 1)!;
    expect(gem.count).toBe(loose + 1);
    expect(getForgeLevel(cycle2)).toBe(1);
    // 不再按品质封印：选一名紫将免费，其余在首关前按件取用且不得重复扣费。
    expect(store().runAction(g => confirmVaultSelection(g, {
      generals: ['G05'], equipment: [keepEq.id], gems: { [gem.id]: 1 },
    })).ok).toBe(true);
    expect(store().game?.gold).toBe(60);
    expect(store().game?.vault.generals.G05).toBeUndefined();
    expect(Object.values(store().game!.generals).filter(g => g.templateId === 'G05')).toHaveLength(1);
    expect(store().game?.equipment[keepEq.id].enhanceLevel).toBe(1);
    expect(store().game?.gems.find(g => g.type === 'bravery' && g.level === 1)?.count).toBe(2);
    expect(store().dispatchCommand({ type: 'EXTRACT_VAULT_GENERAL', meta: newMeta, vaultGeneralId: ace.id }).ok).toBe(false);
    const activateAce = (g: GameState) => activateVaultAsset(g, 'general', 'G03');
    expect(store().runAction(activateAce).ok).toBe(true);
    expect(store().game?.vault.generals.G03).toBeUndefined();
    expect(store().runAction(activateAce).ok).toBe(false);
    expect(store().game?.gold).toBe(10);
    expect(store().game?.unsealedFlags.passCaptured).toBe(false);
    expect(Object.values(store().game!.generals).filter(g => g.templateId === 'G03')).toHaveLength(1);
    expect(store().runAction(g => upgradeStar(g, 'G03')).ok).toBe(true);
    expect(store().runAction(g => decomposeEquipment(g, keepEq.id, true)).ok).toBe(true);
    await store().returnToTitle();
    await store().loadFromSlot('slot_auto');
    expect(store().game?.cards.G03).toBe(0);
    expect(Object.values(store().game!.generals).find(g => g.templateId === 'G03')?.stars).toBe(3);
    expect(store().game?.equipment[keepEq.id]).toBeUndefined();
    expect(store().game?.items.darkIron).toBe(8);
    await store().abandonCampaign();
    const rolledBack = (await loadGame('slot_auto'))!;
    expect(rolledBack.ascensionLevel).toBe(2);
    expect(rolledBack.baseline).toEqual(preview.vault);
    expect(rolledBack.vault.generals.G03.stars).toBe(2);
    expect(rolledBack.cards.G03).toBe(2);
    expect(rolledBack.vault.equipment[keepEq.id].enhanceLevel).toBe(1);
    expect((await loadGame('slot_1'))?.campaignId).toBe(state.campaignId);
    await saveMetaProfile(store().meta);
    expect(await loadMetaProfile()).toEqual(store().meta);
    legacy.verifyWritten();
    expect(await store().importSaveJson(legacy.oldSave)).toBe(false);
    expect(await store().importSaveJson(legacy.m5Save)).toBe(false);
    expect((await loadGame('slot_auto'))?.campaignId).toBe(rolledBack.campaignId);
    await store().deleteSaveSlot('slot_1');
    await clearAllSaves();
    legacy.verify();
  });
});
