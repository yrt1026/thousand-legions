import { describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { ForgeAndGemsPanel } from '../src/ui/panels/ForgeAndGemsPanel';
import { useGameStore } from '../src/store/useGameStore';
import { SeededRNG } from '../src/engine/rng';
import { GENERAL_TEMPLATE_MAP } from '../src/data';
import { createGeneralFromTemplate } from '../src/engine/economy/generalEngine';
import { createNewCampaign } from '../src/engine/gameController';
import * as smith from '../src/engine/economy/equipAndGemEngine';
import type { EquipQuality, EquipSlot } from '../src/types/config';
import type { GameState } from '../src/types/state';

const qualities: EquipQuality[] = ['white', 'green', 'blue', 'purple', 'set_purple', 'set_orange'];
const slots: EquipSlot[] = ['weapon', 'armor', 'boots', 'mount'];
function campaign() {
  const state = createNewCampaign({ seed: 'M5-FORGE', destinyId: 'yu' });
  state.items.darkIron = 20;
  state.items.emery = 500;
  state.items.protectionTickets = 1;
  state.resources.copper = 100000;
  return state;
}

function gear(s: GameState, n = 0, slot: EquipSlot = 'weapon', quality: EquipQuality = 'green') {
  const eq = smith.generateRandomEquipment(quality, 40, new SeededRNG(101), undefined, slot);
  eq.enhanceLevel = n;
  return smith.addEquipmentToInventory(s, eq);
}

describe('强化判定与面板', () => {
  it.each([
    [9, false, 1, false, 9, 0], [10, false, 1, false, 9, 0],
    [10, true, 1, false, 10, 1], [10, true, 7, true, 11, 0],
  ] as const)('+%i 保护=%s RNG=%i', (n, protect, seed, success, end, tickets) => {
    const s = campaign();
    const eq = gear(s, n);
    s.rngState = seed;
    const ref = new SeededRNG(seed);
    expect(ref.next() < 1 / (1 + (n / 10) ** 2)).toBe(success);
    expect(smith.enhanceEquipment(s, eq.id, protect)).toMatchObject({
      ok: true, data: { success, downgraded: end < n, usedTicket: tickets > 0 },
    });
    expect(s.rngState).toBe(ref.getState());
    expect(eq.enhanceLevel).toBe(end);
    expect(s.items.protectionTickets).toBe(1 - tickets);
    expect(s.items.emery).toBe(500 - 10 - Math.floor(n / 5));
    expect(s.resources.copper).toBe(100000 - 500 - 100 * n);
  });

  it('低阶禁券，高阶无券、铜或砂不足，均不尝试也不扣费', () => {
    const s = campaign();
    const eq = gear(s, 9);
    for (const [n, tickets, copper, emery] of [[9,1,9999,99],[10,0,9999,99],[10,1,1499,12],[10,1,1500,11]]) {
      eq.enhanceLevel = n;
      s.items.protectionTickets = tickets;
      s.resources.copper = copper;
      s.items.emery = emery;
      const before = structuredClone(s);
      expect(smith.enhanceEquipment(s, eq.id, true).ok).toBe(false);
      expect(s).toEqual(before);
    }
  });

  it('无上限，+200 按未截断概率判定，极小概率显示非零，砂合并折扣向上取整', () => {
    expect(smith.enhancementTerms(200, 15)).toMatchObject({ probability: 1 / 401, emery: 43, copper: 20500 });
    expect(smith.enhancementTerms(0, 100).emery).toBe(1);
    expect(parseFloat(smith.formatProbability(smith.enhancementTerms(100000000).probability))).toBeGreaterThan(0);
    const s = campaign();
    const eq = gear(s, 200);
    let seed = 1;
    while (new SeededRNG(seed).next() >= 1 / 401) seed++;
    s.rngState = seed;
    expect(smith.enhanceEquipment(s, eq.id).ok).toBe(true);
    expect(eq.enhanceLevel).toBe(201);
  });

  it('按次推进，可随时停；达到目标、次数、无券或材料不足即停，失败计入汇总', () => {
    const s = campaign();
    const eq = gear(s, 9);
    let batch = smith.startEnhancementBatch(12, 6, true);
    s.rngState = 1;
    batch = smith.stepEnhancementBatch(s, eq.id, batch).data!;
    expect(batch).toMatchObject({ attempts: 1, failures: 1, successes: 0, ticketsUsed: 0 });
    expect(eq.enhanceLevel).toBe(9);
    const stopped = smith.stopEnhancementBatch(batch);
    expect(smith.stepEnhancementBatch(s, eq.id, stopped).ok).toBe(false);
    s.items.protectionTickets = 0;
    s.rngState = 7;
    batch = smith.stepEnhancementBatch(s, eq.id, batch).data!;
    expect(batch).toMatchObject({ attempts: 2, failures: 1, successes: 1, ticketsUsed: 0, stopReason: '保护券不足' });
    expect(eq.enhanceLevel).toBe(10);
    s.rngState = 1;
    const once = smith.stepEnhancementBatch(s, eq.id, smith.startEnhancementBatch(20, 1, false));
    expect(once.data).toMatchObject({ failures: 1, downgrades: 1, stopReason: '达到次数上限' });
    s.rngState = 7;
    const goal = smith.stepEnhancementBatch(s, eq.id, smith.startEnhancementBatch(10, 30, false));
    expect(goal.data?.stopReason).toBe('达到目标');
    s.items.emery = 12;
    const last = smith.stepEnhancementBatch(s, eq.id, smith.startEnhancementBatch(30, 5, false));
    expect(last.data?.stopReason).toContain('金刚砂不足');
  });

  it('批处理始终绑定首件装备，不能因背包重排扣另一件的材料', () => {
    const s = campaign();
    const first = gear(s, 10);
    const other = gear(s, 10);
    s.rngState = 1;
    const batch = smith.stepEnhancementBatch(s, first.id, smith.startEnhancementBatch(20, 10, false)).data!;
    expect(first.enhanceLevel).toBe(9);
    const before = structuredClone(s);
    expect(smith.stepEnhancementBatch(s, other.id, batch).ok).toBe(false);
    expect(s).toEqual(before);
  });

  it('Lv.1 白起和吕布使用同一高底材武器贡献相同；强化只乘基础面板，不乘词条、宝石', () => {
    const s = campaign();
    const eq = gear(s, 200, 'weapon', 'purple');
    eq.isReincarnated = true;
    eq.affixes = [{ key: 'critPct', label: '暴击率', value: 4.2, isPercent: true }];
    eq.socketedGems[0] = { type: 'attack', level: 10 };
    for (const id of ['G31', 'G02']) s.generals[id] = createGeneralFromTemplate(GENERAL_TEMPLATE_MAP[id], 1, 'capital', null, id);
    expect(smith.equipItem(s, 'G31', eq.id).ok).toBe(true);
    const summary = smith.getEquipmentBonusSummary(s, s.generals.G31);
    expect(summary).toMatchObject({ flatAtk: eq.baseAtk * 21 + 30, critPct: 4.2, stats: { bravery: eq.primaryStatBonus.bravery! * 21 } });
    expect(smith.equipItem(s, 'G02', eq.id).ok).toBe(false);
    expect(smith.unequipSlot(s, 'G31', 'weapon').ok).toBe(true);
    expect(smith.equipItem(s, 'G02', eq.id).ok).toBe(true);
    expect(smith.getEquipmentBonusSummary(s, s.generals.G02)).toEqual(summary);
  });

  it.each(['marching', 'battling', 'in_realm'] as const)('%s 不可变更出战资产', status => {
    const s = campaign();
    const g = Object.values(s.generals)[0];
    const eq = gear(s);
    const spare = gear(s);
    expect(smith.equipItem(s, g.id, eq.id).ok).toBe(true);
    g.status = status;
    const before = structuredClone(s);
    expect(smith.equipItem(s, g.id, spare.id).ok).toBe(false);
    expect(smith.unequipSlot(s, g.id, eq.slot).ok).toBe(false);
    expect(smith.openEquipSocket(s, eq.id).ok).toBe(false);
    expect(smith.socketGem(s, eq.id, 0, 'attack', 1).ok).toBe(false);
    expect(smith.unsocketGem(s, eq.id, 0).ok).toBe(false);
    expect(smith.enhanceEquipment(s, eq.id).ok).toBe(false);
    expect(smith.setEquipmentLocked(s, eq.id, true).ok).toBe(false);
    expect(s).toEqual(before);
  });
});

describe('分解与继承', () => {
  it('批量只选闲置未锁 +0 白绿，退回镶嵌，不碰已穿、锁定、未启用、强化、蓝及以上', () => {
    const s = campaign();
    s.equipment = {};
    const items = qualities.map((q, i) => gear(s, 0, slots[i % 4], q));
    const enhanced = gear(s, 1);
    const locked = gear(s);
    const worn = gear(s);
    const vault = gear(s);
    s.vault.equipment[vault.id] = vault;
    delete s.equipment[vault.id];
    expect(smith.setEquipmentLocked(s, locked.id, true).ok).toBe(true);
    expect(smith.equipItem(s, Object.keys(s.generals)[0], worn.id).ok).toBe(true);
    items[0].socketedGems[0] = { type: 'hp', level: 6 };
    for (const eq of [locked, worn, vault]) expect(smith.decomposeEquipment(s, eq.id, true).ok).toBe(false);
    for (const eq of [enhanced, ...items.slice(3)]) expect(smith.decomposeEquipment(s, eq.id).ok).toBe(false);
    expect(smith.bulkDecomposeEquipment(s)).toMatchObject({ ok: true, data: { count: 2, darkIron: 3, gemsReturned: 1 } });
    expect(s.gems.find(g => g.type === 'hp' && g.level === 6)?.count).toBe(1);
    expect(s.items.darkIron).toBe(23);
    expect(smith.bulkDecomposeEquipment(s).ok).toBe(false);
    for (const eq of [locked, worn, enhanced, ...items.slice(2)]) expect(s.equipment[eq.id]).toEqual(eq);
  });

  it('各品质确认分解只给玄铁，不返强化材料和结晶', () => {
    const s = campaign();
    const old = structuredClone(s.items);
    qualities.forEach((q, i) => {
      const eq = gear(s, 200, slots[i % 4], q);
      eq.spentEmery = 1200;
      expect(smith.decomposeEquipment(s, eq.id, true).data?.darkIron).toBe([1,2,4,8,12,16][i]);
      expect(s.equipment[eq.id]).toBeUndefined();
    });
    expect(s.items).toEqual({ ...old, darkIron: 63 });
  });

  it('跨套 +200 → +5 仅转强化，覆盖前需确认；非法请求无副作用', () => {
    const s = campaign();
    const src = gear(s, 200, 'armor', 'set_orange');
    const dst = gear(s, 5, 'armor', 'set_purple');
    dst.setAffinity = src.setAffinity === 'azure_dragon' ? 'white_tiger' : 'azure_dragon';
    dst.openSockets = 3;
    dst.socketedGems[2] = { type: 'hp', level: 10 };
    src.socketedGems[0] = { type: 'crit', level: 8 };
    const reject = (a: string, b: string, confirmed = true) => {
      const before = structuredClone(s);
      expect(smith.inheritEnhancement(s, a, b, confirmed).ok).toBe(false);
      expect(s).toEqual(before);
    };
    reject(src.id, dst.id, false);
    reject(src.id, src.id);
    reject(src.id, gear(s, 0, 'boots').id);
    reject(src.id, gear(s, 200, 'armor').id);
    reject(dst.id, src.id);
    reject('unavailable', dst.id);
    smith.setEquipmentLocked(s, dst.id, true);
    reject(src.id, dst.id);
    smith.setEquipmentLocked(s, dst.id, false);
    const id = Object.keys(s.generals)[0];
    smith.equipItem(s, id, src.id);
    reject(src.id, dst.id);
    smith.unequipSlot(s, id, 'armor');
    s.items.darkIron = 0;
    reject(src.id, dst.id);
    s.items.darkIron = 2;
    const expected = structuredClone([src, dst]);
    expected[0].enhanceLevel = 0;
    expected[1].enhanceLevel = 200;
    expect(smith.inheritEnhancement(s, src.id, dst.id, true).ok).toBe(true);
    expect([src, dst]).toEqual(expected);
    expect(s.items.darkIron).toBe(1);
    expect(smith.inheritEnhancement(s, dst.id, src.id, true).ok).toBe(true);
    expect(src.enhanceLevel).toBe(200);
    expect(s.items.darkIron).toBe(0);
  });
});

describe('宝石', () => {
  it('逐孔消耗对应符；高阶即用，同类互斥，替换与拆卸免费无损', () => {
    const s = campaign();
    const eq = gear(s, 0, 'boots', 'purple');
    s.items.socketLow = s.items.socketMid = s.items.socketHigh = 1;
    for (const key of ['socketLow', 'socketMid', 'socketHigh'] as const) {
      expect(smith.openEquipSocket(s, eq.id).ok).toBe(true);
      expect(s.items[key]).toBe(0);
    }
    expect(smith.openEquipSocket(s, eq.id).ok).toBe(false);
    smith.addGemToInventory(s, 'attack', 10);
    expect(smith.socketGem(s, eq.id, 3, 'attack', 10).ok).toBe(true);
    expect(smith.socketGem(s, eq.id, 2, 'attack', 1).ok).toBe(false);
    expect(smith.socketGem(s, eq.id, 3, 'attack', 1).ok).toBe(true);
    expect(smith.unsocketGem(s, eq.id, 3).ok).toBe(true);
    expect(s.gems.filter(g => g.type === 'attack').map(g => g.count)).toEqual([1, 1]);
  });

  it('三合一失败仍消耗三颗并前进随机数；批量不吃其他等级、类型或新产物', () => {
    const s = campaign();
    s.gems = [];
    s.rngState = 2;
    smith.addGemToInventory(s, 'hp', 9, 3);
    expect(smith.mergeGems(s, 'hp', 9)).toMatchObject({ ok: true, data: { mergedCount: 0, failedCount: 1, attempts: 1 } });
    expect(s.gems).toEqual([]);
    expect(s.rngState).not.toBe(2);
    smith.addGemToInventory(s, 'attack', 8, 31);
    smith.addGemToInventory(s, 'attack', 9, 3);
    smith.addGemToInventory(s, 'hp', 8, 3);
    const ref = SeededRNG.fromState(s.rngState);
    const made = Array.from({ length: 10 }, () => ref.next()).filter(n => n < 0.7).length;
    expect(smith.mergeGems(s, 'attack', 8, true).data).toMatchObject({ attempts: 10, mergedCount: made, failedCount: 10 - made });
    expect(s.rngState).toBe(ref.getState());
    expect(s.gems.map(g => g.count)).toEqual([1, 3 + made, 3]);
    expect(smith.mergeGems(s, 'attack', 8).ok).toBe(false);
    smith.addGemToInventory(s, 'hp', 10, 3);
    expect(smith.mergeGems(s, 'hp', 10).ok).toBe(false);
    expect(s.resources.copper).toBe(100000);
    expect(s.gold).toBe(60);
  });
});

describe('效果数值', () => {
  it('十类宝石按表加入面板，不受 +200 强化放大，也不要求官邸等级', () => {
    const s = campaign();
    const gen = Object.values(s.generals)[0];
    const gems = ['bravery','toughness','intellect','agility','attack','damage','defense','hp','crit','pierce'] as const;
    for (const slot of slots) {
      const eq = gear(s, 200, slot, 'purple');
      eq.primaryStatBonus = {};
      eq.baseAtk = eq.baseDef = eq.baseHp = 0;
      eq.affixes = [];
      eq.openSockets = 4;
      expect(smith.equipItem(s, gen.id, eq.id).ok).toBe(true);
    }
    gems.forEach((type, i) => {
      smith.addGemToInventory(s, type, 10);
      expect(smith.socketGem(s, gen.equipmentIds[slots[Math.floor(i / 4)]]!, i % 4, type, 10).ok).toBe(true);
    });
    expect(smith.getEquipmentBonusSummary(s, gen)).toMatchObject({
      stats: { bravery: 15, toughness: 15, intellect: 15, agility: 15 },
      flatAtk: 30, bonusDmg: 60, flatDef: 35, flatHp: 100, critPct: 5, piercePct: 6,
    });
  });

  it('四神兽的二件、四件与同相性共鸣独立于强化', () => {
    const s = campaign();
    const gen = Object.values(s.generals)[0];
    gen.stats = { bravery: 100, toughness: 100, intellect: 100, agility: 100 };
    const sets = {
      azure_dragon: { stats: { bravery: 27 }, physDmgPct: 10, postSkillCritPct: 25, killHealPct: 10, piercePct: 8 },
      white_tiger: { stats: { agility: 37 }, marchSpeedPct: 15, firstTurnDmgPct: 25, dodgePct: 10 },
      vermilion_bird: { stats: { intellect: 27 }, skillProcPct: 16, strategyIgnoreDefPct: 20, strategyDmgPct: 12 },
      black_tortoise: { stats: { toughness: 27 }, troopHpPct: 15, dmgReducePct: 15, frontlineRegenPct: 5, counterDmgPct: 20 },
    };
    for (const affinity of Object.keys(sets) as (keyof typeof sets)[]) {
      gen.affinity = affinity;
      for (const slot of slots) {
        const eq = gear(s, 200, slot, 'set_purple');
        eq.setAffinity = affinity;
        eq.primaryStatBonus = {};
        eq.affixes = [];
        expect(smith.equipItem(s, gen.id, eq.id).ok).toBe(true);
      }
      expect(smith.getEquipmentBonusSummary(s, gen)).toMatchObject({
        ...sets[affinity], activeSet2Affinity: affinity, activeSet4Affinity: affinity, resonanceActive: true,
      });
      smith.unequipSlot(s, gen.id, 'weapon');
      expect(smith.getEquipmentBonusSummary(s, gen)).toMatchObject({ activeSet2Affinity: affinity, activeSet4Affinity: null, resonanceActive: false });
    }
  });
});

describe('操作界面', () => {
  it('显示打造、成功率、消耗、失败后果、保护、批量、继承、锁定与宝石数值', () => {
    const game = campaign();
    game.equipment = {};
    gear(game, 200, 'weapon', 'set_orange');
    gear(game, 5, 'weapon', 'purple');
    smith.addGemToInventory(game, 'damage', 9, 6);
    const initial = useGameStore.getInitialState();
    const previous = initial.game;
    initial.game = game;
    try {
      const view = renderToStaticMarkup(createElement(ForgeAndGemsPanel)).replace(/<[^>]*>/g, '');
      for (const text of ['铁匠铺', '打造', '20 玄铁', '底材', '锁定', '批量分解', '强化继承',
        '成功率', smith.formatProbability(1 / 401), '金刚砂 50', '铜钱 20500', '失败降至 +199',
        '保护券', '连续强化', '目标', '次数', '65%', '失败消耗', '伤害宝石', '+56']) {
        expect(view.includes(text), `界面缺少 ${text}`).toBe(true);
      }
      expect(view).not.toMatch(/结晶|升阶图纸|官邸|封印|稳定强化/);
    } finally {
      initial.game = previous;
    }
  });
});

describe('铁匠铺', () => {
  it('五档品质按规定边界独立掷出，零权重品质不出', () => {
    const edges = [
      [45,80,96,100,100,100], [25,65,90,99,100,100], [10,45,80,96,100,100],
      [5,25,63,90,99,100], [0,10,45,80,97,100],
    ];
    edges.forEach((row, i) => {
      const rng = new SeededRNG('forge');
      const ref = new SeededRNG('forge');
      for (let n = 0; n < 500; n++) {
        const draw = ref.next() * 100;
        expect(smith.rollForgeQuality(i + 1, rng)).toBe(qualities[row.findIndex(x => draw < x)]);
      }
      expect(rng.getState()).toBe(ref.getState());
    });
  });

  it('取满足条件的最高铺级；定部位每件 20 玄铁，底材与铺级相符，余额不足不掷', () => {
    const s = campaign();
    const cities = Object.values(s.cities);
    const famous = cities.filter(c => c.kind === 'famous');
    expect(smith.getForgeLevel(s)).toBe(1);
    cities.find(c => c.kind === 'pass')!.owner = 'player';
    expect(smith.getForgeLevel(s)).toBe(2);
    famous.slice(0, 6).forEach((city, i) => {
      city.owner = 'player';
      expect(smith.getForgeLevel(s)).toBe([3,3,4,4,4,5][i]);
    });
    famous.forEach(city => { city.owner = 'neutral'; });
    cities.find(c => c.kind === 'luoyang')!.owner = 'player';
    expect(smith.getForgeLevel(s)).toBe(5);
    for (const slot of slots) {
      s.items.darkIron = 20;
      const made = smith.forgeEquipment(s, slot).data!;
      expect(s.equipment[made.id]).toMatchObject({ slot, levelReq: 40, openSockets: 1 });
      expect(s.items.darkIron).toBe(0);
      const before = s.rngState;
      expect(smith.forgeEquipment(s, slot).ok).toBe(false);
      expect(s.rngState).toBe(before);
    }
  });

  it('神兽不再写死底材；同种子可复现，重复生成避开本局与库内 ID', () => {
    const s = campaign();
    const make = () => smith.generateRandomEquipment('set_purple', 40, new SeededRNG(7), 'white_tiger', 'weapon');
    const original = make();
    expect(original).toMatchObject({ levelReq: 40, baseAtk: Math.round(14 * 4.2 * 2.8), maxSockets: 4 });
    expect(make()).toEqual(original);
    s.vault.equipment[original.id] = original;
    const a = smith.addEquipmentToInventory(s, make());
    const b = smith.addEquipmentToInventory(s, make());
    expect(new Set([original.id, a.id, b.id]).size).toBe(3);
    expect(s.equipment[a.id]).toEqual(a);
    expect(s.equipment[b.id]).toEqual(b);
  });
});
