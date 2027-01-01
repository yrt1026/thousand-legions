import { describe, expect, it } from 'vitest';
import {
  BEAST_SET_LIST,
  BEAST_SETS,
  BIOME_LIST,
  BOW_MELEE_PENALTY,
  BUILDING_LIST,
  BUILDINGS,
  CITY_NAME_POOL,
  COUNTER_MATRIX,
  COURT_OFFICE_LIST,
  DARK_IRON_YIELD,
  DESTINIES,
  DESTINY_LIST,
  FAMOUS_AFFIX_LIST,
  FORGE_COST,
  FORGE_LEVELS,
  GEM_LIST,
  GEM_MERGE_PERCENT,
  GEMS,
  GENERAL_TEMPLATES,
  GENERAL_TEMPLATE_MAP,
  GENERAL_TRIALS,
  GOVERNOR_POLICY_LIST,
  HEADQUARTERS_CAMPS,
  HEADQUARTERS_CAMP_LIST,
  HEADQUARTERS_TECHS,
  HEADQUARTERS_TECH_LIST,
  IMPERIAL_CITY_NAMES,
  META_TALENT_LIST,
  NEUTRAL_TIERS,
  NOBILITY_RANKS,
  SKILLS,
  SKILL_PROC_MAX,
  SKILL_PROC_MIN,
  TECH_LIST,
  TECHS,
  TRIAL_SLOTS,
  TROOP_LIST,
  TROOPS,
  WASTELAND_GOLD_COSTS,
} from '../src/data';
import { createDefaultMetaProfile, enhancementTerms, getVaultAllowance, upgradeMetaTalent } from '../src/engine/economy';
import { generateWorldMapFromData } from '../src/engine/map';

describe('Data Integrity — M5.0 Calibrated Config Tables', () => {
  it('contains 9 starter destinies with unique IDs/names and exact Yong/You modifiers', () => {
    expect(DESTINY_LIST).toHaveLength(9);
    const ids = new Set(DESTINY_LIST.map((d) => d.id));
    const names = new Set(DESTINY_LIST.map((d) => d.name));
    expect(ids.size).toBe(9);
    expect(names.size).toBe(9);

    // 雍：兵营征兵点产出 +20%
    expect(DESTINIES.yong.modifiers.recruitPointProdPct).toBe(20);
    // 幽：起家初始多 1,000 征兵点，大本营疾风营成本 -20%
    expect(DESTINIES.you.starterGrant.initialRecruitPoints).toBe(1000);
    expect(DESTINIES.you.modifiers.windCampCostReducePct).toBe(20);
  });

  it('has 11 buildings Lv.1~20 with monotonic progression and exact barracks recruit point anchors', () => {
    expect(BUILDING_LIST).toHaveLength(11);

    for (const bld of BUILDING_LIST) {
      expect(bld.maxLevel).toBe(20);
      expect(bld.levels).toHaveLength(20);

      for (let i = 0; i < 20; i++) {
        const row = bld.levels[i];
        expect(row.level).toBe(i + 1);
        if (i > 0) {
          const prev = bld.levels[i - 1];
          expect(row.costWood).toBeGreaterThanOrEqual(prev.costWood);
          expect(row.costIron).toBeGreaterThanOrEqual(prev.costIron);
          expect(row.costCopper).toBeGreaterThanOrEqual(prev.costCopper);
          expect(row.buildDays).toBeGreaterThanOrEqual(prev.buildDays);

          // 市场损耗率递减（25% → 0%），其余建筑效果值单调递增
          if (bld.id === 'market') {
            expect(row.effectValue).toBeLessThanOrEqual(prev.effectValue);
          } else {
            expect(row.effectValue).toBeGreaterThanOrEqual(prev.effectValue);
          }

          if (bld.category === 'resource') {
            expect(row.dailyOutput!).toBeGreaterThan(prev.dailyOutput!);
          }
        }
      }
    }

    // 农田/伐木场/矿场 Lv.1/10/20 === 180 / 2200 / 13600
    for (const id of ['farm', 'lumber', 'mine'] as const) {
      const levels = BUILDINGS[id].levels;
      expect(levels[0].dailyOutput).toBe(180);
      expect(levels[9].dailyOutput).toBe(2200);
      expect(levels[19].dailyOutput).toBe(13600);
    }

    // 民居 Lv.1/10/20 === 260 / 3200 / 19800
    expect(BUILDINGS.house.levels[0].dailyOutput).toBe(260);
    expect(BUILDINGS.house.levels[9].dailyOutput).toBe(3200);
    expect(BUILDINGS.house.levels[19].dailyOutput).toBe(19800);

    // 兵营每日征兵点：Lv.1=120 / Lv.5=350 / Lv.10=850 / Lv.15=1800 / Lv.20=3600，上限 10 日产出
    const barracks = BUILDINGS.barracks.levels;
    expect(barracks[0].effectValue).toBe(120);
    expect(barracks[4].effectValue).toBe(350);
    expect(barracks[9].effectValue).toBe(850);
    expect(barracks[14].effectValue).toBe(1800);
    expect(barracks[19].effectValue).toBe(3600);
    for (const row of barracks) {
      expect(row.secondaryValue).toBe(row.effectValue * 10);
    }
    expect(barracks[0].unlockedTier).toBe(1);
    expect(barracks[3].unlockedTier).toBe(2);
    expect(barracks[7].unlockedTier).toBe(3);
    expect(barracks[11].unlockedTier).toBe(4);
  });

  it('has wasteland reclaim costs summing to exactly 620 gold', () => {
    expect(WASTELAND_GOLD_COSTS).toHaveLength(6);
    const totalGold = WASTELAND_GOLD_COSTS.reduce((sum, c) => sum + c, 0);
    expect(totalGold).toBe(620);
  });

  it('has 11 techs (no siege_tech), 13 court offices, 5 governor policies, and 8 nobility ranks', () => {
    expect(TECH_LIST).toHaveLength(11);
    expect((TECHS as Record<string, unknown>).siege_tech).toBeUndefined();
    expect(TECH_LIST.some((t) => (t.id as string) === 'siege_tech')).toBe(false);
    expect(TECHS.fief_expansion.maxLevel).toBe(10);
    expect(TECHS.fief_expansion.levels).toHaveLength(10);

    for (const tech of TECH_LIST) {
      if (tech.id !== 'fief_expansion') {
        expect(tech.maxLevel).toBe(20);
      }
      expect(tech.levels).toHaveLength(tech.maxLevel);
      for (let i = 1; i < tech.levels.length; i++) {
        expect(tech.levels[i].cost.copper).toBeGreaterThanOrEqual(tech.levels[i - 1].cost.copper);
        expect(tech.levels[i].totalBonus).toBeGreaterThanOrEqual(tech.levels[i - 1].totalBonus);
      }
    }

    expect(COURT_OFFICE_LIST).toHaveLength(13);
    expect(GOVERNOR_POLICY_LIST).toHaveLength(5);
    expect(NOBILITY_RANKS).toHaveLength(8);
    for (let i = 1; i < NOBILITY_RANKS.length; i++) {
      expect(NOBILITY_RANKS[i].requiredMerit).toBeGreaterThan(NOBILITY_RANKS[i - 1].requiredMerit);
    }
  });

  it('has 12 troops (inf/cav/arc × T1~4, no T5/siege), exact recruit points, grain costs, counter matrix, and bow melee penalty', () => {
    expect(TROOP_LIST).toHaveLength(12);
    const categories = new Set(TROOP_LIST.map((t) => t.category));
    expect(categories).toEqual(new Set(['infantry', 'cavalry', 'archer']));
    expect(TROOP_LIST.some((t) => (t.category as string) === 'siege')).toBe(false);
    expect(TROOP_LIST.every((t) => t.tier >= 1 && t.tier <= 4)).toBe(true);

    const expectedRecruitPts: Record<number, number> = { 1: 1.0, 2: 1.5, 3: 2.2, 4: 3.2 };
    for (const cat of ['infantry', 'cavalry', 'archer'] as const) {
      for (let tier = 1; tier <= 4; tier++) {
        const curr = TROOPS[`${cat}_${tier}` as keyof typeof TROOPS];
        expect(curr).toBeDefined();
        expect(curr.recruitPointCost).toBe(expectedRecruitPts[tier]);
        expect(curr.battleGrainPerTroop).toBeGreaterThanOrEqual(0.15);
        expect(curr.battleGrainPerTroop).toBeLessThanOrEqual(0.65);

        if (cat === 'archer') {
          expect(curr.gridRange).toBe(3);
        } else {
          expect(curr.gridRange).toBe(1);
        }

        if (tier >= 2) {
          const prev = TROOPS[`${cat}_${tier - 1}` as keyof typeof TROOPS];
          expect(curr.atk).toBeGreaterThan(prev.atk);
          expect(curr.def).toBeGreaterThan(prev.def);
          expect(curr.hp).toBeGreaterThan(prev.hp);
          expect(curr.battleGrainPerTroop).toBeGreaterThan(prev.battleGrainPerTroop);
        }
      }
    }

    // 精确核对耗粮极值
    expect(TROOPS.infantry_1.battleGrainPerTroop).toBe(0.15);
    expect(TROOPS.cavalry_4.battleGrainPerTroop).toBe(0.65);

    // 步克骑 1.25 → 骑克弓 1.25 → 弓克步 1.25（逆向 0.85，同科 1.00）
    expect(COUNTER_MATRIX.infantry.cavalry).toBe(1.25);
    expect(COUNTER_MATRIX.cavalry.archer).toBe(1.25);
    expect(COUNTER_MATRIX.archer.infantry).toBe(1.25);
    expect(COUNTER_MATRIX.cavalry.infantry).toBe(0.85);
    expect(COUNTER_MATRIX.archer.cavalry).toBe(0.85);
    expect(COUNTER_MATRIX.infantry.archer).toBe(0.85);
    expect(COUNTER_MATRIX.infantry.infantry).toBe(1.0);
    expect(COUNTER_MATRIX.cavalry.cavalry).toBe(1.0);
    expect(COUNTER_MATRIX.archer.archer).toBe(1.0);
    expect(BOW_MELEE_PENALTY).toBe(0.8);
  });

  it('has 34 historical generals, 8 G30 templates and 32 skills with 0/1/2 tiers and SKILL_PROC_MAX=0.75', () => {
    expect(GENERAL_TEMPLATES).toHaveLength(42);
    expect(GENERAL_TEMPLATES.filter((g) => g.isPoolOfficer)).toHaveLength(8);
    expect(GENERAL_TEMPLATE_MAP.G29).toMatchObject({ name: '颜良/文丑', skillId: 'twin_heroes' });
    expect(GENERAL_TEMPLATES.some((g) => g.name === '颜良' || g.name === '文丑')).toBe(false);
    // 03 §4.2、§7：战国五将仅共享技能，不复用原将身份。
    for (const [id, name, original] of [
      ['G31', '白起', 'G12'], ['G32', '李牧', 'G06'], ['G33', '廉颇', 'G16'],
      ['G34', '王翦', 'G11'], ['G35', '孙武', 'G05'],
    ]) {
      expect(GENERAL_TEMPLATE_MAP[id]).toMatchObject({
        id, name, quality: 'purple', skillId: GENERAL_TEMPLATE_MAP[original].skillId,
      });
    }

    const genIds = new Set(GENERAL_TEMPLATES.map((g) => g.id));
    expect(genIds.size).toBe(GENERAL_TEMPLATES.length);

    for (const gen of GENERAL_TEMPLATES) {
      expect(
        SKILLS[gen.skillId],
        `General ${gen.id} (${gen.name}) references missing skill ${gen.skillId}`,
      ).toBeDefined();
      expect(gen.leadership).toBeGreaterThanOrEqual(1);
      expect(gen.leadership).toBeLessThanOrEqual(100);
    }

    const skillEntries = Object.values(SKILLS);
    expect(skillEntries).toHaveLength(32);
    expect(SKILL_PROC_MIN).toBe(0.12);
    expect(SKILL_PROC_MAX).toBe(0.75);

    for (const skill of skillEntries) {
      expect(skill.tiers).toHaveLength(3);
      expect(skill.tiers[0].tier).toBe(0);
      expect(skill.tiers[1].tier).toBe(1);
      expect(skill.tiers[2].tier).toBe(2);
    }
  });

  it('validates Tier 1~10 anchors, headquarters 4 camps (Lv.1~20) & 9 techs (Lv.1~10), map sizes, biomes, affixes, realms, and unique names', () => {
    expect(NEUTRAL_TIERS).toHaveLength(10);

    // Tier 1 = 3队×220/+5%防 · Lv.5 乡野流寇 12/12/15
    expect(NEUTRAL_TIERS[0].tier).toBe(1);
    expect(NEUTRAL_TIERS[0].teamCount).toBe(3);
    expect(NEUTRAL_TIERS[0].troopsPerTeam).toBe(220);
    expect(NEUTRAL_TIERS[0].cityDefenseBonusPct).toBe(5);
    expect(NEUTRAL_TIERS[0].monsterName).toBe('乡野流寇');
    expect(NEUTRAL_TIERS[0].monsterLevel).toBe(5);
    expect(NEUTRAL_TIERS[0].monsterStats).toEqual({ bravery: 12, toughness: 12, agility: 15 });

    // Tier 4 = 10队×800/+18%防 · Lv.20 关隘贼军 34/34/40
    expect(NEUTRAL_TIERS[3].tier).toBe(4);
    expect(NEUTRAL_TIERS[3].teamCount).toBe(10);
    expect(NEUTRAL_TIERS[3].troopsPerTeam).toBe(800);
    expect(NEUTRAL_TIERS[3].cityDefenseBonusPct).toBe(18);
    expect(NEUTRAL_TIERS[3].monsterName).toBe('关隘贼军');
    expect(NEUTRAL_TIERS[3].monsterLevel).toBe(20);
    expect(NEUTRAL_TIERS[3].monsterStats).toEqual({ bravery: 34, toughness: 34, agility: 40 });

    // Tier 10 皇城 = 45队×4500/+45%防 · Lv.45 皇家重甲禁军 110/110/115
    expect(NEUTRAL_TIERS[9].tier).toBe(10);
    expect(NEUTRAL_TIERS[9].teamCount).toBe(45);
    expect(NEUTRAL_TIERS[9].troopsPerTeam).toBe(4500);
    expect(NEUTRAL_TIERS[9].cityDefenseBonusPct).toBe(45);
    expect(NEUTRAL_TIERS[9].monsterName).toBe('皇家重甲禁军');
    expect(NEUTRAL_TIERS[9].monsterLevel).toBe(45);
    expect(NEUTRAL_TIERS[9].monsterStats).toEqual({ bravery: 110, toughness: 110, agility: 115 });

    // 四大营 Lv.1~20 与 9 项技法 Lv.1~10
    expect(HEADQUARTERS_CAMP_LIST).toHaveLength(4);
    expect(Object.keys(HEADQUARTERS_CAMPS).sort()).toEqual(['earth', 'fire', 'water', 'wind']);
    for (const camp of HEADQUARTERS_CAMP_LIST) {
      expect(camp.maxLevel).toBe(20);
      expect(camp.costAnchors[0].level).toBe(1);
      expect(camp.costAnchors[camp.costAnchors.length - 1].level).toBe(20);
    }

    expect(HEADQUARTERS_TECH_LIST).toHaveLength(9);
    expect(HEADQUARTERS_TECHS.store_grain.perLevel.maxGrainTurnsFlat).toBe(1);
    for (const tech of HEADQUARTERS_TECH_LIST) {
      expect(tech.maxLevel).toBe(10);
      expect(tech.meritCostBase).toBeGreaterThan(0);
      expect(tech.copperCostBase).toBeGreaterThan(0);
    }

    // 01 §一：旧图档参数不能决定城数；同种子实际生成的城池、道路一致。
    expect(IMPERIAL_CITY_NAMES).toEqual(['洛阳', '长安', '开封', '临安', '咸阳']);
    const world = generateWorldMapFromData('M5-config', 'small', 'yu', 1);
    for (const size of ['medium', 'large'] as const) {
      const other = generateWorldMapFromData('M5-config', size, 'yu', 1);
      expect(other.cities).toEqual(world.cities);
      expect(other.roads).toEqual(world.roads);
    }
    const cities = Object.values(world.cities);
    expect(cities.length).toBeGreaterThanOrEqual(32);
    expect(cities.length).toBeLessThanOrEqual(64);
    expect(new Set(cities.map((city) => city.name)).size).toBe(cities.length);
    expect(IMPERIAL_CITY_NAMES).toContain(world.cities[world.luoyangCityId].name);
    expect(cities.filter((city) => city.kind === 'famous')).toHaveLength(9);
    expect(cities.filter((city) => city.kind === 'pass')).toHaveLength(3);

    expect(BIOME_LIST).toHaveLength(5);
    expect(FAMOUS_AFFIX_LIST).toHaveLength(9);
    expect(TRIAL_SLOTS.map((slot) => slot.tier)).toEqual([2, 4, 7, 7, 9, 9]);
    expect(TRIAL_SLOTS.map((slot) => slot.candidates.map(([id]) => id))).toEqual([
      ['G28'], ['G31', 'G06'], ['G02', 'G33'], ['G32', 'G34'], ['G01', 'G35'], ['G08'],
    ]);
    expect(TRIAL_SLOTS.flatMap((slot) => slot.candidates.map(([id]) => id)).sort())
      .toEqual(Object.keys(GENERAL_TRIALS).sort());

    const allNames: string[] = [
      ...CITY_NAME_POOL.inner,
      ...CITY_NAME_POOL.pass,
      ...CITY_NAME_POOL.famous,
      ...CITY_NAME_POOL.outer,
    ];
    expect(new Set(allNames).size).toBe(allNames.length);
    expect(allNames.includes('洛阳')).toBe(false);
  });

  it('validates forge tiers, uncapped enhancement, gems (2.5×) and 4 beast sets', () => {
    expect(FORGE_COST).toBe(20);
    expect(DARK_IRON_YIELD).toEqual({ white: 1, green: 2, blue: 4, purple: 8, set_purple: 12, set_orange: 16 });
    expect(FORGE_LEVELS.map((level) => level.base)).toEqual([1, 10, 20, 30, 40]);
    expect(FORGE_LEVELS.map((level) => level.chances)).toEqual([
      [45, 35, 16, 4, 0, 0], [25, 40, 25, 9, 1, 0], [10, 35, 35, 16, 4, 0],
      [5, 20, 38, 27, 9, 1], [0, 10, 35, 35, 17, 3],
    ]);
    // 04 强化：前十档各尝试一次的成本，并非必成十级。
    const attempts = Array.from({ length: 10 }, (_, n) => enhancementTerms(n));
    expect(attempts.reduce((s, r) => s + r.emery, 0)).toBe(105);
    expect(attempts.reduce((s, r) => s + r.copper, 0)).toBe(9500);
    expect(attempts[0].probability).toBe(1);
    expect(attempts[9].risk).toBe(false);
    expect(enhancementTerms(10)).toEqual({ emery: 12, copper: 1500, probability: 0.5, risk: true });
    expect(enhancementTerms(200).probability).toBeCloseTo(1 / 401, 12);

    expect(GEM_LIST).toHaveLength(10);
    expect(GEM_MERGE_PERCENT).toEqual([100, 100, 95, 90, 85, 80, 75, 70, 65]);
    for (const gem of Object.values(GEMS)) {
      expect(gem.values).toHaveLength(10);
      expect(gem.values[9] / gem.values[0]).toBeCloseTo(2.5, 6);
      for (let i = 1; i < 10; i++) {
        expect(gem.values[i]).toBeGreaterThan(gem.values[i - 1]);
      }
    }

    expect(BEAST_SET_LIST).toHaveLength(4);
    expect(Object.keys(BEAST_SETS)).toHaveLength(4);
    expect(BEAST_SETS.vermilion_bird.fourPieceBonus.skillProcPct).toBe(8);
  });

  it('04 §四.6 scales imperial troops beyond round 10 without changing team count or vault caps', () => {
    // 04 §四：免费启用取代霸业点天赋，周目本身无上限。
    const meta = createDefaultMetaProfile();
    meta.dynastyPoints = 100000;
    const before = structuredClone(meta);
    expect(META_TALENT_LIST).toHaveLength(6);
    for (const talent of META_TALENT_LIST) {
      expect(upgradeMetaTalent(meta, talent.id).ok).toBe(false);
    }
    expect(meta).toEqual(before);
    for (const round of [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 100]) {
      const k = Math.min(3, Math.floor(round / 2));
      expect(getVaultAllowance(round)).toEqual({ general: k, equipment: 2 * k, gem: 2 * k });
      const world = generateWorldMapFromData('M5-round', 'medium', 'yu', round);
      const guards = world.cities[world.luoyangCityId].garrisonUnits;
      const h = round - 1;
      expect(guards).toHaveLength(45);
      for (const guard of guards) {
        expect(guard.maxCount).toBe(4500 + 675 * h);
        expect(guard.powerMultiplier).toBeCloseTo(1 + 0.05 * h, 10);
      }
    }
  });
});
