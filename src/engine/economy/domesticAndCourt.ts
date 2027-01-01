import type {
  AscensionLevelConfig,
  BuildingId,
  CourtOfficeId,
  GemType,
  GovernorPolicyId,
  HeadquartersCampId,
  HeadquartersTechId,
  ResourceBundle,
  ResourceType,
} from '../../types/config';
import type { ActionResult } from '../../types/events';
import type {
  CityState,
  GameState,
  GeneralState,
  HeadquartersState,
  MetaProfile,
  WorldEventLog,
} from '../../types/state';
import {
  ASCENSION_LEVELS,
  BASE_MAX_CARRIED_GRAIN_TURNS,
  COURT_OFFICES,
  COURT_OFFICE_LIST,
  DESTINIES,
  FAMOUS_AFFIXES,
  GOVERNOR_POLICIES,
  HEADQUARTERS_CAMPS,
  HEADQUARTERS_TECHS,
  MAX_CARRIED_GRAIN_TURNS_CAP,
  NOBILITY_RANKS,
  TECHS,
  getBuildingLevelRow,
  getHeadquartersCampUpgradeCost,
  getHeadquartersTechUpgradeCost,
} from '../../data';

export const MAX_WORLD_LOGS = 200;

export interface EmpireModifiers {
  // 资源产出百分比加成（以百分数计，如 25 表示 +25%）
  foodProdPct: number;
  woodProdPct: number;
  ironProdPct: number;
  copperProdPct: number;
  // 建筑、科技、朝堂、封地、征兵点与市场
  buildSpeedPct: number;
  techSpeedPct: number;
  courtEffectPct: number;
  extraCourtSlots: number;
  marketZeroFee: boolean;
  goldRewardPct: number;
  fiefCapBonus: number;
  warehouseCapPct: number;
  emeryCostReducePct: number;
  recruitSpeedPct: number;
  infCavRecruitSpeedPct: number;
  recruitPointProdPct: number;
  highTierCostReducePct: number;
  freeWastelandPlots: number;
  // 后勤与大本营成本减免
  battleGrainReducePct: number;
  maxCarriedGrainTurns: number;
  convoySpeedPct: number;
  campsCostReducePct: number;
  windCampCostReducePct: number;
  // 战斗与统兵（nobilityAtkDefPct / nobilityMaxTroopsPct 仅作分项展示，已计入 allAtkPct / allDefPct / maxTroopsBonusPct）
  allAtkPct: number;
  allDefPct: number;
  infantryDefPct: number;
  cavalryAtkPct: number;
  cavInfAtkPct: number;
  archerAtkPct: number;
  archerCritPct: number;
  allAgilityFlat: number;
  allIntellectFlat: number;
  firstBattleCritPct: number;
  activeSkillProcBonus: number;
  critPct: number;
  piercePct: number;
  maxTroopsBonusPct: number;
  nobilityAtkDefPct: number;
  nobilityMaxTroopsPct: number;
  // 大本营四大营（独立分项，仅 headquarters.unlocked === true 时生效，不重复计入上方基础字段）
  campDefPct: number;
  campInfantryHpPct: number;
  campAtkPct: number;
  campCritPierceFlatPct: number;
  campMarchSpeedPct: number;
  campAgilityFlat: number;
  campWoundedRatePct: number;
  // 大本营技法所（独立分项，仅 headquarters.unlocked === true 时生效）
  hqPhysAtkPct: number;
  hqStrategyDmgPct: number;
  hqIgnoreDefPct: number;
  hqPhysReducePct: number;
  hqStrategyReducePct: number;
  hqDodgeCounterPct: number;
  hqMaxTroopsPct: number;
  // 行军、军医、战绩经验与酒馆
  marchSpeedPct: number;
  cavalryMarchSpeedPct: number;
  marchFoodCostPct: number;
  woundedRateBonus: number;
  expGainPct: number;
  tavernHighQualityMult: number;
  captureRecruitBonus: number; // 旧接口占位，不再有招降收益
  // 统计信息
  unlockedCourtSlots: number;
  ownedCitiesCount: number;
  famousCitiesCount: number;
  totalCitiesCount: number;
}

export function createDefaultHeadquarters(): HeadquartersState {
  return {
    unlocked: false,
    spentMilitaryScore: 0,
    camps: {
      earth: 0,
      fire: 0,
      wind: 0,
      water: 0,
    },
    techniques: {
      strong_atk: 0,
      strategy_dmg: 0,
      armor_pierce: 0,
      iron_wall: 0,
      resist_strategy: 0,
      hold_fast: 0,
      store_grain: 0,
      logistics: 0,
      elite_troops: 0,
    },
  };
}

export function createEmptyModifiers(): EmpireModifiers {
  return {
    foodProdPct: 0,
    woodProdPct: 0,
    ironProdPct: 0,
    copperProdPct: 0,
    buildSpeedPct: 0,
    techSpeedPct: 0,
    courtEffectPct: 0,
    extraCourtSlots: 0,
    marketZeroFee: false,
    goldRewardPct: 0,
    fiefCapBonus: 0,
    warehouseCapPct: 0,
    emeryCostReducePct: 0,
    recruitSpeedPct: 0,
    infCavRecruitSpeedPct: 0,
    recruitPointProdPct: 0,
    highTierCostReducePct: 0,
    freeWastelandPlots: 0,
    battleGrainReducePct: 0,
    maxCarriedGrainTurns: BASE_MAX_CARRIED_GRAIN_TURNS,
    convoySpeedPct: 0,
    campsCostReducePct: 0,
    windCampCostReducePct: 0,
    allAtkPct: 0,
    allDefPct: 0,
    infantryDefPct: 0,
    cavalryAtkPct: 0,
    cavInfAtkPct: 0,
    archerAtkPct: 0,
    archerCritPct: 0,
    allAgilityFlat: 0,
    allIntellectFlat: 0,
    firstBattleCritPct: 0,
    activeSkillProcBonus: 0,
    critPct: 0,
    piercePct: 0,
    maxTroopsBonusPct: 0,
    nobilityAtkDefPct: 0,
    nobilityMaxTroopsPct: 0,
    campDefPct: 0,
    campInfantryHpPct: 0,
    campAtkPct: 0,
    campCritPierceFlatPct: 0,
    campMarchSpeedPct: 0,
    campAgilityFlat: 0,
    campWoundedRatePct: 0,
    hqPhysAtkPct: 0,
    hqStrategyDmgPct: 0,
    hqIgnoreDefPct: 0,
    hqPhysReducePct: 0,
    hqStrategyReducePct: 0,
    hqDodgeCounterPct: 0,
    hqMaxTroopsPct: 0,
    marchSpeedPct: 0,
    cavalryMarchSpeedPct: 0,
    marchFoodCostPct: 0,
    woundedRateBonus: 0,
    expGainPct: 0,
    tavernHighQualityMult: 1,
    captureRecruitBonus: 0,
    unlockedCourtSlots: 1,
    ownedCitiesCount: 0,
    famousCitiesCount: 0,
    totalCitiesCount: 0,
  };
}

export function getOwnedCities(state: GameState): CityState[] {
  return Object.values(state.cities).filter((c) => c.owner === 'player');
}

export function getAscensionConfig(level: number): AscensionLevelConfig {
  const found = ASCENSION_LEVELS.find((a) => a.level === level);
  return { ...(found ?? ASCENSION_LEVELS[0]), level, maxGeneralLevel: 40 };
}

export function getHighestBuildingLevel(state: GameState, buildingId: BuildingId): number {
  let maxLv = 0;
  for (const fief of Object.values(state.fiefs)) {
    for (const plot of fief.plots) {
      if (plot.buildingId === buildingId && plot.level > maxLv) {
        maxLv = plot.level;
      }
    }
  }
  return maxLv;
}

// 单对象沿用战报日志的键；批量操作保持一条流水，按操作顺序补齐其余对象。
export type WorldLogRefs = Omit<WorldEventLog, 'id' | 'day' | 'kind' | 'message'> & {
  otherGeneralIds?: string[];
  templateId?: string;
  officeId?: CourtOfficeId;
  governor?: boolean;
  item?: 'darkIron' | 'battlePills';
  gemType?: GemType;
  gemLevel?: number;
};

export function pushWorldLog(
  state: GameState,
  kind: WorldEventLog['kind'],
  message: string,
  refs: WorldLogRefs = {},
): void {
  const entry: WorldEventLog = {
    ...refs,
    id: `log_${state.day}_${state.logs.length}_${Math.floor(state.dayFloat * 1000)}`,
    day: state.day,
    kind,
    message,
  };
  state.logs.push(entry);
  if (state.logs.length > MAX_WORLD_LOGS) {
    state.logs.splice(0, state.logs.length - MAX_WORLD_LOGS);
  }
}

export function hasResources(state: GameState, cost: Partial<ResourceBundle>): boolean {
  return (
    state.resources.food >= (cost.food ?? 0) &&
    state.resources.wood >= (cost.wood ?? 0) &&
    state.resources.iron >= (cost.iron ?? 0) &&
    state.resources.copper >= (cost.copper ?? 0)
  );
}

export function spendResources(state: GameState, cost: Partial<ResourceBundle>): void {
  state.resources.food = Math.max(0, state.resources.food - Math.round(cost.food ?? 0));
  state.resources.wood = Math.max(0, state.resources.wood - Math.round(cost.wood ?? 0));
  state.resources.iron = Math.max(0, state.resources.iron - Math.round(cost.iron ?? 0));
  state.resources.copper = Math.max(0, state.resources.copper - Math.round(cost.copper ?? 0));
}

export function addResourcesClamped(
  state: GameState,
  gain: Partial<ResourceBundle>,
  warehouseCap: number,
): boolean {
  let hitFull = false;
  const keys: ResourceType[] = ['food', 'wood', 'iron', 'copper'];
  for (const key of keys) {
    const add = gain[key] ?? 0;
    if (add <= 0) continue;
    // 若因首破奖励等原因已超过仓库上限，不回砍既有存量，仅停止日产叠加
    if (state.resources[key] >= warehouseCap) {
      hitFull = true;
      continue;
    }
    const next = state.resources[key] + add;
    if (next >= warehouseCap) {
      state.resources[key] = warehouseCap;
      hitFull = true;
    } else {
      state.resources[key] = next;
    }
  }
  return hitFull;
}

export function getCourtOfficeRequiredCities(state: GameState, officeId: CourtOfficeId): number {
  const extra = DESTINIES[state.destinyId]?.modifiers.extraCourtSlots ?? 0;
  const index = COURT_OFFICES[officeId].slotIndex - 1 - extra;
  return COURT_OFFICE_LIST[Math.max(0, index)].unlockCityCount;
}

export function getUnlockedCourtOfficeCount(state: GameState): number {
  const ownedCount = getOwnedCities(state).length;
  return COURT_OFFICE_LIST.filter(office => getCourtOfficeRequiredCities(state, office.id) <= ownedCount).length;
}

function getGeneralCourtStatValue(
  general: GeneralState,
  key: keyof GeneralState['stats'] | 'leadership',
): number {
  if (key === 'leadership') return general.leadership;
  return general.stats[key];
}

export function computeEmpireModifiers(state: GameState, _meta?: MetaProfile): EmpireModifiers {
  const mods = createEmptyModifiers();
  const cities = Object.values(state.cities);
  const ownedCities = cities.filter((c) => c.owner === 'player');
  mods.totalCitiesCount = cities.length;
  mods.ownedCitiesCount = ownedCities.length;
  mods.famousCitiesCount = ownedCities.filter((c) => c.kind === 'famous').length;

  // 1. 开局天命增益
  const destiny = DESTINIES[state.destinyId];
  if (destiny) {
    const dm = destiny.modifiers;
    mods.cavalryAtkPct += dm.cavalryAtkPct ?? 0;
    mods.cavalryMarchSpeedPct += dm.cavalryMarchSpeedPct ?? 0;
    mods.archerAtkPct += dm.archerAtkPct ?? 0;
    mods.copperProdPct += dm.copperProdPct ?? 0;
    mods.foodProdPct += dm.foodProdPct ?? 0;
    mods.freeWastelandPlots += dm.freeWastelandPlots ?? 0;
    mods.techSpeedPct += dm.techSpeedPct ?? 0;
    mods.courtEffectPct += dm.courtEffectPct ?? 0;
    mods.extraCourtSlots += dm.extraCourtSlots ?? 0;
    mods.infantryDefPct += dm.infantryDefPct ?? 0;
    mods.recruitPointProdPct += dm.recruitPointProdPct ?? 0;
    mods.windCampCostReducePct += dm.windCampCostReducePct ?? 0;
    if (dm.marketZeroFee) mods.marketZeroFee = true;
    mods.goldRewardPct += dm.goldRewardPct ?? 0;
    if (dm.tavernHighQualityMult) {
      mods.tavernHighQualityMult *= dm.tavernHighQualityMult;
    }
    mods.allAgilityFlat += dm.allAgilityFlat ?? 0;
    mods.firstBattleCritPct += dm.firstBattleCritPct ?? 0;
    mods.infCavRecruitSpeedPct += dm.infCavRecruitSpeedPct ?? 0;
    mods.activeSkillProcBonus += dm.activeSkillProcBonus ?? 0;
    mods.woundedRateBonus += dm.woundedRateBonus ?? 0;
  }

  // 2. 已占历史名城词缀
  for (const city of ownedCities) {
    if (!city.famousAffixId) continue;
    const affix = FAMOUS_AFFIXES[city.famousAffixId];
    if (!affix) continue;
    const b = affix.bonuses;
    mods.cavInfAtkPct += b.cavInfAtkPct ?? 0;
    mods.foodProdPct += b.foodProdPct ?? 0;
    mods.battleGrainReducePct += b.battleGrainReducePct ?? 0;
    mods.recruitPointProdPct += b.recruitPointProdPct ?? 0;
    mods.campsCostReducePct += b.campsCostReducePct ?? 0;
    mods.marchFoodCostPct += b.marchFoodCostPct ?? 0;
    mods.copperProdPct += b.copperProdPct ?? 0;
    mods.archerCritPct += b.archerCritPct ?? 0;
    mods.techSpeedPct += b.techSpeedPct ?? 0;
    mods.courtEffectPct += b.courtEffectPct ?? 0;
    mods.ironProdPct += b.ironProdPct ?? 0;
    mods.cavalryMarchSpeedPct += b.cavalrySpeedPct ?? 0;
    mods.marchSpeedPct += b.globalMarchSpeedPct ?? 0;
    mods.woundedRateBonus += b.woundedRateBonus ?? 0;
    mods.emeryCostReducePct += b.emeryCostReducePct ?? 0;
    mods.recruitSpeedPct += b.recruitSpeedPct ?? 0;
    mods.fiefCapBonus += b.fiefCapBonus ?? 0;
    mods.warehouseCapPct += b.warehouseCapPct ?? 0;
    mods.highTierCostReducePct += b.highTierCostReducePct ?? 0;
  }

  // 3. 11 项科技加成
  const getTechTotal = (techId: keyof typeof state.techs): number => {
    const lv = state.techs[techId] ?? 0;
    if (lv <= 0) return 0;
    const cfg = TECHS[techId];
    if (!cfg) return 0;
    const row = cfg.levels.find((r) => r.level === lv);
    return row ? row.totalBonus : lv * cfg.perLevelBonus;
  };
  mods.maxTroopsBonusPct += getTechTotal('command');
  mods.marchSpeedPct += getTechTotal('forced_march');
  mods.woundedRateBonus += getTechTotal('medicine');
  mods.foodProdPct += getTechTotal('farming');
  mods.woodProdPct += getTechTotal('logging');
  mods.ironProdPct += getTechTotal('mining');
  mods.copperProdPct += getTechTotal('taxation');

  // 4. 爵位加成
  const rankCfg = NOBILITY_RANKS.find((r) => r.rank === state.nobilityRank) ?? NOBILITY_RANKS[0];
  if (rankCfg) {
    mods.nobilityAtkDefPct = rankCfg.atkDefBonusPct;
    mods.nobilityMaxTroopsPct = rankCfg.maxTroopsBonusPct;
    mods.allAtkPct += rankCfg.atkDefBonusPct;
    mods.allDefPct += rankCfg.atkDefBonusPct;
    mods.maxTroopsBonusPct += rankCfg.maxTroopsBonusPct;
  }

  // 5. 13 重朝堂官职委任（不阻断出征，受天命「豫」与名城「许昌」courtEffectPct 放大）
  const unlockedCount = getUnlockedCourtOfficeCount(state);
  mods.unlockedCourtSlots = unlockedCount;
  const courtMultiplier = 1 + mods.courtEffectPct / 100;

  for (const office of COURT_OFFICE_LIST) {
    if (office.slotIndex > unlockedCount) continue;
    const generalId = state.court[office.id];
    if (!generalId) continue;
    const general = state.generals[generalId];
    if (!general) continue;

    const statVal = getGeneralCourtStatValue(general, office.primaryStat);
    const primaryEffect = statVal * office.ratePerStat * courtMultiplier;
    const secondaryEffect =
      office.secondaryRatePerStat !== undefined
        ? statVal * office.secondaryRatePerStat * courtMultiplier
        : 0;

    switch (office.id) {
      case 'chancellor':
        mods.techSpeedPct += primaryEffect;
        mods.allIntellectFlat += Math.round(5 * courtMultiplier);
        break;
      case 'grand_marshal':
        mods.allAtkPct += primaryEffect;
        break;
      case 'situ':
        mods.copperProdPct += primaryEffect;
        break;
      case 'sikong':
        mods.buildSpeedPct += primaryEffect;
        break;
      case 'taichang':
        mods.maxTroopsBonusPct += primaryEffect;
        break;
      case 'censor':
        mods.expGainPct += primaryEffect;
        break;
      case 'sinong':
        mods.foodProdPct += primaryEffect;
        mods.marchFoodCostPct += secondaryEffect;
        mods.battleGrainReducePct += secondaryEffect;
        break;
      case 'weiwei':
        mods.allDefPct += primaryEffect;
        break;
      case 'honglu':
        mods.tavernHighQualityMult *= 1 + primaryEffect / 100;
        break;
      case 'tingwei':
        mods.critPct += primaryEffect;
        break;
      case 'shaofu':
        mods.emeryCostReducePct += primaryEffect;
        break;
      case 'vanguard_general':
        mods.marchSpeedPct += primaryEffect;
        break;
      case 'campaign_general':
        mods.piercePct += primaryEffect;
        mods.recruitPointProdPct += Number(secondaryEffect.toFixed(2));
        break;
      default:
        break;
    }
  }

  // 6. 大本营军府：四大营 + 技法所 9 项（仅 headquarters.unlocked === true 时生效）
  let storeGrainBonus = 0;
  const hq = state.headquarters;
  if (hq?.unlocked) {
    for (const campId of Object.keys(HEADQUARTERS_CAMPS) as HeadquartersCampId[]) {
      const lv = Math.max(0, hq.camps[campId] ?? 0);
      if (lv <= 0) continue;
      const p = HEADQUARTERS_CAMPS[campId]?.perLevel;
      if (!p) continue;
      mods.campDefPct += (p.defPct ?? 0) * lv;
      mods.campInfantryHpPct += (p.infantryHpPct ?? 0) * lv;
      mods.campAtkPct += (p.atkPct ?? 0) * lv;
      mods.campCritPierceFlatPct += (p.critPierceFlatPct ?? 0) * lv;
      mods.campMarchSpeedPct += (p.marchSpeedPct ?? 0) * lv;
      mods.campAgilityFlat += (p.agilityFlat ?? 0) * lv;
      mods.campWoundedRatePct += (p.woundedRatePct ?? 0) * lv;
      mods.battleGrainReducePct += (p.battleGrainReducePct ?? 0) * lv;
      mods.recruitPointProdPct += (p.recruitPointProdPct ?? 0) * lv;
    }

    for (const techId of Object.keys(HEADQUARTERS_TECHS) as HeadquartersTechId[]) {
      const lv = Math.max(0, hq.techniques[techId] ?? 0);
      if (lv <= 0) continue;
      const p = HEADQUARTERS_TECHS[techId]?.perLevel;
      if (!p) continue;
      mods.hqPhysAtkPct += (p.physAtkPct ?? 0) * lv;
      mods.hqStrategyDmgPct += (p.strategyDmgPct ?? 0) * lv;
      mods.hqIgnoreDefPct += (p.ignoreDefPct ?? 0) * lv;
      mods.hqPhysReducePct += (p.physReducePct ?? 0) * lv;
      mods.hqStrategyReducePct += (p.strategyReducePct ?? 0) * lv;
      mods.hqDodgeCounterPct += (p.dodgeCounterPct ?? 0) * lv;
      storeGrainBonus += (p.maxGrainTurnsFlat ?? 0) * lv;
      mods.convoySpeedPct += (p.convoyEfficiencyPct ?? 0) * lv;
      mods.hqMaxTroopsPct += (p.maxTroopsPct ?? 0) * lv;
    }
  }

  mods.maxCarriedGrainTurns = Math.min(
    MAX_CARRIED_GRAIN_TURNS_CAP,
    BASE_MAX_CARRIED_GRAIN_TURNS + storeGrainBonus,
  );

  // 上限安全钳制
  mods.emeryCostReducePct = Math.min(60, Math.max(0, mods.emeryCostReducePct));
  mods.marchFoodCostPct = Math.min(60, Math.max(0, mods.marchFoodCostPct));
  mods.battleGrainReducePct = Math.min(75, Math.max(0, mods.battleGrainReducePct));
  mods.highTierCostReducePct = Math.min(50, Math.max(0, mods.highTierCostReducePct));
  mods.campsCostReducePct = Math.min(60, Math.max(0, mods.campsCostReducePct));
  mods.windCampCostReducePct = Math.min(60, Math.max(0, mods.windCampCostReducePct));

  return mods;
}

export function unlockHeadquarters(
  state: GameState,
): ActionResult<{ newlyUnlocked: boolean }> {
  if (!state.headquarters) {
    state.headquarters = createDefaultHeadquarters();
  }
  if (state.headquarters.unlocked) {
    return { ok: true, data: { newlyUnlocked: false } };
  }
  state.headquarters.unlocked = true;
  pushWorldLog(state, 'info', '国都「大本营军府」已开启！四大营与技法所现可研建。');
  return { ok: true, data: { newlyUnlocked: true } };
}

export function upgradeHeadquartersCamp(
  state: GameState,
  campId: HeadquartersCampId,
): ActionResult<{ level: number; cost: ResourceBundle }> {
  if (!state.headquarters) {
    state.headquarters = createDefaultHeadquarters();
  }
  if (!state.headquarters.unlocked) {
    return { ok: false, error: '大本营军府尚未开启（攻克首座关内城后自动解锁）' };
  }
  const cfg = HEADQUARTERS_CAMPS[campId];
  if (!cfg) {
    return { ok: false, error: '大本营营地类型无效' };
  }
  const currentLv = Math.max(0, state.headquarters.camps[campId] ?? 0);
  const targetLv = currentLv + 1;
  if (targetLv > cfg.maxLevel) {
    return { ok: false, error: `【${cfg.name}】已达满级 Lv.${cfg.maxLevel}` };
  }

  const mods = computeEmpireModifiers(state);
  const totalReducePct = Math.min(
    60,
    Math.max(0, mods.campsCostReducePct + (campId === 'wind' ? mods.windCampCostReducePct : 0)),
  );
  const discountMult = 1 - totalReducePct / 100;
  const rawCost = getHeadquartersCampUpgradeCost(campId, targetLv);
  const cost: ResourceBundle = {
    food: Math.round((rawCost.food ?? 0) * discountMult),
    wood: Math.round((rawCost.wood ?? 0) * discountMult),
    iron: Math.round((rawCost.iron ?? 0) * discountMult),
    copper: Math.round((rawCost.copper ?? 0) * discountMult),
  };

  if (!hasResources(state, cost)) {
    return {
      ok: false,
      error: `资源不足（需粮 ${cost.food} / 木 ${cost.wood} / 铁 ${cost.iron} / 铜 ${cost.copper}）`,
    };
  }

  spendResources(state, cost);
  state.headquarters.camps[campId] = targetLv;
  state.developmentScore += targetLv * 15;
  pushWorldLog(state, 'build', `大本营【${cfg.name}】已升至 Lv.${targetLv}！`);
  return { ok: true, data: { level: targetLv, cost } };
}

export function upgradeHeadquartersTech(
  state: GameState,
  techId: HeadquartersTechId,
): ActionResult<{ level: number; requiredMerit: number; meritCost: number; copperCost: number }> {
  if (!state.headquarters) {
    state.headquarters = createDefaultHeadquarters();
  }
  if (!state.headquarters.unlocked) {
    return { ok: false, error: '大本营军府尚未开启（攻克首座关内城后自动解锁）' };
  }
  const cfg = HEADQUARTERS_TECHS[techId];
  if (!cfg) {
    return { ok: false, error: '技法所技法类型无效' };
  }
  const currentLv = Math.max(0, state.headquarters.techniques[techId] ?? 0);
  const targetLv = currentLv + 1;
  if (targetLv > cfg.maxLevel) {
    return { ok: false, error: `【${cfg.name}】已达满级 Lv.${cfg.maxLevel}` };
  }

  const rawCost = getHeadquartersTechUpgradeCost(techId, targetLv);
  const requiredMerit = rawCost.merit;
  const copperCost = Math.max(0, Math.round(rawCost.copper ?? 0));

  if (state.militaryScore < requiredMerit) {
    return {
      ok: false,
      error: `累计军功未达门槛（需 ${requiredMerit.toLocaleString()}，当前 ${state.militaryScore.toLocaleString()}）`,
    };
  }
  if (state.resources.copper < copperCost) {
    return {
      ok: false,
      error: `铜钱不足（需 ${copperCost.toLocaleString()}，当前 ${state.resources.copper.toLocaleString()}）`,
    };
  }

  state.resources.copper -= copperCost;
  state.headquarters.techniques[techId] = targetLv;
  state.developmentScore += targetLv * 25;
  pushWorldLog(state, 'tech', `技法所【${cfg.name}】已升至 Lv.${targetLv}！`);
  return { ok: true, data: { level: targetLv, requiredMerit, meritCost: 0, copperCost } };
}

export function setCityGovernor(
  state: GameState,
  cityId: string,
  generalId: string | null,
  policy: GovernorPolicyId | null,
): ActionResult {
  const city = state.cities[cityId];
  if (!city) return { ok: false, error: '城池不存在' };
  if (city.owner !== 'player') return { ok: false, error: '只能委任己方城池的太守' };

  if (generalId === null) {
    city.governorGeneralId = null;
    city.governorPolicy = null;
    return { ok: true };
  }

  const general = state.generals[generalId];
  if (!general) return { ok: false, error: '武将不存在' };
  if (general.status !== 'idle') return { ok: false, error: '仅可委派闲置武将担任太守' };
  if (policy !== null && !GOVERNOR_POLICIES[policy]) {
    return { ok: false, error: '无效的内政方针' };
  }

  for (const other of Object.values(state.cities)) {
    if (other.id !== cityId && other.governorGeneralId === generalId) {
      other.governorGeneralId = null;
      other.governorPolicy = null;
    }
  }

  city.governorGeneralId = generalId;
  city.governorPolicy = policy ?? 'patrol';
  pushWorldLog(state, 'info', `委任【${general.name}】出任「${city.name}」太守。`, { generalId, cityId, governor: true });
  return { ok: true };
}

export function setCourtOffice(
  state: GameState,
  officeId: CourtOfficeId,
  generalId: string | null,
): ActionResult {
  const office = COURT_OFFICES[officeId];
  if (!office) return { ok: false, error: '官职不存在' };

  const unlockedCount = getUnlockedCourtOfficeCount(state);
  if (office.slotIndex > unlockedCount) {
    return { ok: false, error: `需占领 ${getCourtOfficeRequiredCities(state, officeId)} 座城池后方可解锁【${office.name}】` };
  }

  if (generalId === null) {
    delete state.court[officeId];
    return { ok: true };
  }

  const general = state.generals[generalId];
  if (!general) return { ok: false, error: '武将不存在' };

  for (const [key, assignedId] of Object.entries(state.court)) {
    if (key !== officeId && assignedId === generalId) {
      delete state.court[key as CourtOfficeId];
    }
  }

  state.court[officeId] = generalId;
  pushWorldLog(state, 'info', `任命【${general.name}】出任朝堂【${office.name}】（不阻断出征）。`, { generalId, officeId });
  return { ok: true };
}

/**
 * 每日太守自动内政结算。返回本日太守内政产生的净铜钱变动（招商收益 - 方针开支）。
 */
export function processDailyGovernorPolicies(state: GameState, _mods: EmpireModifiers): number {
  let netCopperDelta = 0;

  for (const city of Object.values(state.cities)) {
    if (city.owner !== 'player' || !city.governorGeneralId || !city.governorPolicy) continue;
    const general = state.generals[city.governorGeneralId];
    if (!general) {
      city.governorGeneralId = null;
      city.governorPolicy = null;
      continue;
    }

    const policyCfg = GOVERNOR_POLICIES[city.governorPolicy];
    if (!policyCfg) continue;

    if (policyCfg.dailyCopperCost > 0 && state.resources.copper < policyCfg.dailyCopperCost) {
      continue;
    }

    if (policyCfg.dailyCopperCost > 0) {
      state.resources.copper -= policyCfg.dailyCopperCost;
      netCopperDelta -= policyCfg.dailyCopperCost;
    }

    const intellect = general.stats.intellect;
    const toughness = general.stats.toughness;

    switch (city.governorPolicy) {
      case 'patrol': {
        const gain = Math.round(8 * (1 + intellect / 100));
        city.domestic.stability = Math.min(policyCfg.maxAttrValue, city.domestic.stability + gain);
        state.developmentScore += 2;
        break;
      }
      case 'road': {
        const gain = Math.round(8 * (1 + intellect / 100));
        city.domestic.traffic = Math.min(policyCfg.maxAttrValue, city.domestic.traffic + gain);
        state.developmentScore += 2;
        break;
      }
      case 'irrigation': {
        city.production.tempFertilityBonusPct = Math.min(
          policyCfg.maxAttrValue,
          Number((city.production.tempFertilityBonusPct + 0.5).toFixed(2)),
        );
        state.developmentScore += 2;
        break;
      }
      case 'commerce': {
        const copperEarned = Math.round(600 + intellect * 15);
        state.resources.copper += copperEarned;
        netCopperDelta += copperEarned;
        state.developmentScore += 1;
        break;
      }
      case 'fortify': {
        const gain = Math.round(10 * (1 + toughness / 100));
        city.domestic.defense = Math.min(policyCfg.maxAttrValue, city.domestic.defense + gain);
        state.developmentScore += 5;
        break;
      }
      default:
        break;
    }
  }

  return netCopperDelta;
}

export function calculateMerit(state: GameState): number {
  const ownedCities = getOwnedCities(state).length;
  return Math.floor(state.developmentScore * 0.4 + state.militaryScore + ownedCities * 1500);
}

export function recalculateNobility(state: GameState): {
  promoted: boolean;
  newRank: number;
  rankName: string;
} {
  const merit = calculateMerit(state);
  let target = NOBILITY_RANKS[0];
  for (const rank of NOBILITY_RANKS) {
    if (merit >= rank.requiredMerit) {
      target = rank;
    }
  }
  const promoted = target.rank > state.nobilityRank;
  if (promoted) {
    state.nobilityRank = target.rank;
    pushWorldLog(state, 'season', `声望功勋达 ${merit.toLocaleString()}，朝廷晋封为【${target.name}】！`);
  }
  return {
    promoted,
    newRank: state.nobilityRank,
    rankName: target.name,
  };
}

export const BASE_WAREHOUSE_CAP = 25000;

export function getSharedWarehouseCap(state: GameState): number {
  let totalCap = 0;
  for (const fief of Object.values(state.fiefs)) {
    for (const plot of fief.plots) {
      if (plot.buildingId === 'warehouse' && plot.level > 0) {
        totalCap += getBuildingLevelRow('warehouse', plot.level).effectValue;
      }
    }
  }
  const base = Math.max(BASE_WAREHOUSE_CAP, totalCap);
  return Math.floor(base * (100 + computeEmpireModifiers(state).warehouseCapPct) / 100);
}

export function grantQuarterlySalary(state: GameState, effectiveCap = getSharedWarehouseCap(state)): void {
  const rankCfg = NOBILITY_RANKS.find((r) => r.rank === state.nobilityRank) ?? NOBILITY_RANKS[0];
  if (!rankCfg) return;
  const r = rankCfg.quarterlyReward;
  addResourcesClamped(
    state,
    { copper: r.copper, food: r.food, wood: r.wood, iron: r.iron },
    effectiveCap,
  );
  pushWorldLog(
    state,
    'season',
    `第 ${state.year} 年第 ${((state.quarter - 1) % 4) + 1} 季【${rankCfg.name}】季饷：粮 ${r.food}、木 ${r.wood}、铁 ${r.iron}、铜 ${r.copper}（受仓容限制）。`,
  );
}
