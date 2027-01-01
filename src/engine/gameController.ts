/**
 * 《王朝霸域（方案一 · M5.0）》引擎统一门面（GameController）
 * 零 React/DOM 依赖；统一编排随机地图、RTWP 时钟、封地征兵点、多城调兵运粮、
 * 朝堂/大本营军府钩子与 24×16（皇城 32×22）全自动多路口大网格会战。
 */

import {
  DESTINIES,
  FAMOUS_AFFIXES,
  INJURY_DAYS,
  SECRET_REALMS,
  STARTER_CAPITAL_GRAIN,
  TROOPS,
  WOUNDED_BASE_RATE_PCT,
  WOUNDED_RATE_CAP_PCT,
} from '../data';
import {
  BATTLE_ROUND_DAYS,
  MAX_BATTLE_ROUNDS,
  type BattleReportSummary,
  type CityBattleSession,
  type CityBattleSnapshot,
} from '../types/combat';
import type { DestinyId, MapSizeId, TechId } from '../types/config';
import type { ActionResult, EngineStepResult, GameCommand } from '../types/events';
import type {
  ArmyMarchState,
  ArmyMission,
  CampaignVault,
  CityState,
  GameState,
  GeneralState,
  MetaProfile,
  WorldEventLog,
} from '../types/state';
import {
  autoFinishBattle,
  beginBattleRound,
  buildCityBattleReport,
  buildLastBattleSnapshot,
  createCityBattleSession,
  deployArmyToBattle,
  grainPerRound,
  pruneOldReportReplays,
  requiredCarriedGrain,
  restoreBattleRng,
  retreatAllAttackers,
  retreatBattleUnit,
  stepCityBattleRound,
  stepCityBattleUnit,
} from './combat';
import {
  addEquipmentToInventory,
  addGemToInventory,
  advanceWorldDays,
  assignGeneralTroop,
  autoAssignReserveToIdleGenerals,
  autoFillGeneral,
  awakenBlueToPurple,
  brewBattlePill,
  buildBattleGeneralSnapshot,
  buildOrUpgradePlot,
  commitWashStats,
  computeEmpireModifiers,
  createDefaultHeadquarters,
  createFief,
  createInitialFief,
  decomposeEquipment,
  deleteAutoGrainRoute,
  depositFoodToCityGrain,
  dispatchGrainConvoy,
  enhanceEquipment,
  enterSecretRealm,
  equipItem,
  exchangeResource,
  generateRandomEquipment,
  getEquipmentBonusSummary,
  getGeneralMaxTroops,
  getMarchSpeedBonus,
  grantStarterGenerals,
  healInjuredGeneralWithGold,
  mergeGems,
  openEquipSocket,
  openWastelandPlot,
  promoteGeneralClass,
  pushWorldLog,
  recalculateNobility,
  recruitFromTavern,
  recruitTroops,
  refreshTavern,
  relocateFief,
  researchTech,
  setAutoBuildTemplate,
  setAutoGrainRoute,
  setCityGovernor,
  setCourtOffice,
  setGeneralBattleConfig,
  settleSecretRealmBattle,
  socketGem,
  DAYS_PER_REAL_SECOND_AT_1X,
  MAX_FRAME_DELTA_MS,
  type ClockHooks,
  unequipSlot,
  unlockHeadquarters,
  unsocketGem,
  upgradeHeadquartersCamp,
  upgradeHeadquartersTech,
  useExpBookOnGeneral,
  washGeneralStats,
} from './economy';
import {
  calculateEdgeMarchDays,
  findMarchPath,
  findRoadEdge,
  generateWorldMapFromData,
  getNeighborCities,
  recoverDamagedNeutralCities,
  revealAdjacentCities,
} from './map';
import { SeededRNG, generateRandomSeedString } from './rng';
import { settleBattleRewards } from './battleRewards';
import { drawMysteryShop } from './economy/shopEngine';

/** 日志只存对象键，不复制战报或持有失效的对象快照。 */
function logEvent(
  state: GameState, refs: Omit<WorldEventLog, 'id' | 'day' | 'kind' | 'message'>,
  kind: WorldEventLog['kind'], message: string,
) {
  pushWorldLog(state, kind, message);
  Object.assign(state.logs.at(-1)!, refs);
}

export interface CreateNewCampaignOptions {
  vault?: CampaignVault;
  choosingVault?: boolean;
  seed?: string;
  mapSize?: MapSizeId;
  destinyId?: DestinyId;
  ascensionLevel?: number;
  meta?: MetaProfile;
}

function createDefaultTechs(): Record<TechId, number> {
  return {
    fief_expansion: 0,
    command: 0,
    infantry_tech: 0,
    cavalry_tech: 0,
    archer_tech: 0,
    forced_march: 0,
    medicine: 0,
    farming: 0,
    logging: 0,
    mining: 0,
    taxation: 0,
  };
}

export function createNewCampaign(options: CreateNewCampaignOptions = {}): GameState {
  const seed = (options.seed?.trim() || generateRandomSeedString()).toUpperCase();
  const mapSize: MapSizeId = options.mapSize ?? 'medium';
  const ascensionLevel = Math.max(1, Math.floor(options.ascensionLevel ?? 1));
  const initRng = new SeededRNG(seed).fork(`campaign_init_${ascensionLevel}`);
  const destinyId = options.destinyId ?? initRng.pick(Object.values(DESTINIES)).id;
  const baseline: CampaignVault = structuredClone(options.vault ?? {
    generals: {}, equipment: {}, gems: [], cards: {}, qualifications: [],
  });

  const generated = generateWorldMapFromData(seed, mapSize, destinyId, ascensionLevel);
  const capital = generated.cities[generated.capitalCityId];
  capital.grainStock = Math.max(capital.grainStock, STARTER_CAPITAL_GRAIN);

  const destiny = DESTINIES[destinyId];

  const initialFief = createInitialFief(
    capital,
    destinyId,
    0,
    true,
  );
  // 起始给予农/林/矿/民/兵/校/书院各 1 栋，让玩家首日即可发育、募兵与出征
  initialFief.plots[3] = { index: 3, status: 'open', buildingId: 'farm', level: 1 };
  initialFief.plots[4] = { index: 4, status: 'open', buildingId: 'lumber', level: 1 };
  initialFief.plots[5] = { index: 5, status: 'open', buildingId: 'mine', level: 1 };
  initialFief.plots[6] = { index: 6, status: 'open', buildingId: 'house', level: 1 };
  initialFief.plots[7] = { index: 7, status: 'open', buildingId: 'barracks', level: 1 };
  initialFief.plots[8] = { index: 8, status: 'open', buildingId: 'rally_ground', level: 1 };
  initialFief.plots[9] = { index: 9, status: 'open', buildingId: 'academy', level: 1 };

  const state: GameState = {
    version: 5,
    vault: structuredClone(baseline),
    baseline,
    choosingVault: options.choosingVault ?? false,
    cards: { ...baseline.cards },
    qualifications: [...baseline.qualifications],
    benched: {},
    resting: {},
    mysteryShop: drawMysteryShop({ seed, ascensionLevel }),
    freeExp: 0,
    campaignId: `camp_${seed}_${Date.now().toString(36)}`,
    seed,
    rngState: initRng.getState(),
    mapSize,
    mapTendency: generated.mapTendency,
    mapDepth: generated.mapDepth,
    destinyId,
    ascensionLevel,
    phase: 'active',
    dayFloat: 0,
    day: 1,
    quarter: 1,
    year: 1,
    clockSpeed: 0,
    lastNonZeroSpeed: 1,
    autoPause: {
      onArrivalBattle: true,
      onTechUnlock: true,
      onFamousCapture: true,
      onWarehouseFull: true,
    },
    resources: {
      food: 12000,
      wood: 10000,
      iron: 6000,
      copper: 18000 + (destiny?.starterGrant.copper ?? 0),
    },
    gold: 60,
    developmentScore: 200,
    militaryScore: 0,
    nobilityRank: 1,
    cities: generated.cities,
    roads: generated.roads,
    secretRealms: generated.secretRealms,
    fiefs: {
      [initialFief.id]: initialFief,
    },
    techs: createDefaultTechs(),
    activeTechQueue: null,
    court: {},
    generals: {},
    armies: {},
    activeBattles: {},
    watchingBattleCityId: null,
    grainConvoys: {},
    autoGrainRoutes: [],
    headquarters: createDefaultHeadquarters(),
    tavern: [],
    prisoners: [],
    equipment: {},
    gems: [],
    items: {
      darkIron: 0,
      protectionTickets: 0,
      souls: 0,
      emery: 20,
      crystals: { white: 6, green: 2, blue: 0, purple: 0 },
      classBook1: 1,
      classBook2: 0,
      awakenScroll: 0,
      marrowPill: 3 + (destiny?.starterGrant.marrowPills ?? 0),
      socketLow: 2,
      socketMid: 0,
      socketHigh: 0,
      upgradeBlueprint: 0,
      battlePills: { power: 2, defense: 2, vitality: 2 },
      relocateCard: 1,
      recruitToken: destiny?.starterGrant.recruitTokens ?? 0,
      reincarnatePill: 0,
      reincarnateTalisman: 0,
      expBooks: 0,
    },
    reports: [],
    logs: [],
    unsealedFlags: {
      innerCityCaptured: false,
      passCaptured: false,
      famousCaptured: false,
      luoyangCaptured: false,
    },
    luoyangCapturedDay: null,
    activeAutoPauseAlert: null,
    extractedVaultGeneralIds: [],
    extractedVaultEquipIds: [],
    totalBattlesWon: 0,
    totalBattlesLost: 0,
  };

  grantStarterGenerals(state);

  // 赠送 1 件 Lv.1 精良绿装武器与 2 颗 1 级基础宝石，开局即可体验神兵强化与宝石打孔镶嵌
  const rng = SeededRNG.fromState(state.rngState);
  const starterWeapon = generateRandomEquipment('green', 1, rng, undefined, 'weapon');
  addEquipmentToInventory(state, starterWeapon);
  addGemToInventory(state, 'bravery', 1, 1);
  addGemToInventory(state, 'attack', 1, 1);
  state.rngState = rng.getState();

  // 免费生成首轮酒馆候选，不能消耗徐天命赠令。
  const prevCopper = state.resources.copper;
  const prevTokens = state.items.recruitToken;
  state.items.recruitToken = 0;
  refreshTavern(state, false);
  state.resources.copper = prevCopper;
  state.items.recruitToken = prevTokens;

  logEvent(
    state, { cityId: capital.id },
    'info',
    `新霸业开启！地图种子【${seed}】，天命【${destiny.name}·${destiny.title}】，国都设于【${capital.name}】（军粮仓 ${capital.grainStock.toLocaleString()}）。`,
  );

  return state;
}

export function getGeneralTotalTroops(general: GeneralState): number {
  return general.troopTypeId ? Math.max(0, general.troopCount) : 0;
}

export function getArmyBaseMarchSpeed(general: GeneralState): number {
  if (!general.troopTypeId) return 1.0;
  return TROOPS[general.troopTypeId]?.marchSpeed ?? 1.0;
}

export function getGeneralGrainReducePct(
  state: GameState,
  general: GeneralState,
  mods = computeEmpireModifiers(state),
): number {
  return buildBattleGeneralSnapshot(state, general, mods).battleGrainReducePct;
}

/** 预览行军路径、耗时、进场邻城路口与所需军粮 */
export function estimateArmyMarch(
  state: GameState,
  generalId: string,
  targetCityId: string,
  mission: ArmyMission = 'attack',
  carriedGrainTurnsOverride?: number,
): {
  ok: boolean;
  error?: string;
  path?: string[];
  totalDays?: number;
  entryNeighborCityId?: string;
  grainPerRoundCost?: number;
  requiredGrain?: number;
  carriedGrainTurns?: number;
} {
  const gen = state.generals[generalId];
  if (!gen) return { ok: false, error: '未找到该武将' };
  const target = state.cities[targetCityId];
  if (!target) return { ok: false, error: '目标城池不存在' };
  if (!gen.troopTypeId || gen.troopCount <= 0) {
    return { ok: false, error: '该武将尚未编组主力兵种' };
  }
  if (gen.currentCityId === targetCityId) {
    return { ok: false, error: '部队已在目标城池' };
  }
  if (mission === 'transfer' && target.owner !== 'player') {
    return { ok: false, error: '调兵驻防目标必须是己方占领城池' };
  }
  if (mission === 'attack' && target.owner === 'player') {
    return { ok: false, error: '目标城池已归属己方，请使用【调兵驻防】' };
  }

  if (state.cities[gen.currentCityId]?.owner !== 'player') return { ok: false, error: '只能从己方城池出发' };
  const road = findRoadEdge(state.roads, gen.currentCityId, targetCityId);
  if (mission === 'attack' && !road) return { ok: false, error: '只能攻打相邻野城，请先调防至前线' };
  const pathRes = mission === 'attack' && road
    ? { path: [gen.currentCityId, targetCityId], edges: [road] }
    : findMarchPath(state.cities, state.roads, gen.currentCityId, targetCityId);
  if (!pathRes) {
    return { ok: false, error: '无法抵达目标城池（不能穿越尚未占领的敌城）' };
  }

  const mods = computeEmpireModifiers(state);
  const baseSpeed = getArmyBaseMarchSpeed(gen);
  const speedBonus = getMarchSpeedBonus(state, gen, mods);

  let totalDays = 0;
  for (const edge of pathRes.edges) {
    const u = state.cities[edge.from];
    const v = state.cities[edge.to];
    totalDays += calculateEdgeMarchDays(edge, u, v, baseSpeed, speedBonus);
  }

  const entryNeighborCityId = pathRes.path[pathRes.path.length - 2] ?? gen.currentCityId;
  const reducePct = getGeneralGrainReducePct(state, gen, mods);
  const perRound = grainPerRound(gen.troopCount, gen.troopTypeId, reducePct);

  if (mission === 'transfer') {
    // 调兵驻防仅消耗少量行军口粮（按 1 回合基准的 30%，支持从出发城军粮仓或国库扣除）
    const transferGrain = Math.max(0, Math.round(perRound * 0.3 * Math.max(1, pathRes.edges.length)));
    return {
      ok: true,
      path: pathRes.path,
      totalDays: Number(totalDays.toFixed(2)),
      entryNeighborCityId,
      grainPerRoundCost: perRound,
      requiredGrain: transferGrain,
      carriedGrainTurns: 0,
    };
  }

  if (!Number.isFinite(carriedGrainTurnsOverride ?? gen.carriedGrainTurns)) {
    return { ok: false, error: '携粮回合数无效' };
  }
  const turns = Math.max(
    0,
    Math.min(mods.maxCarriedGrainTurns, Math.floor(carriedGrainTurnsOverride ?? gen.carriedGrainTurns)),
  );
  const reqGrain = requiredCarriedGrain(gen.troopCount, gen.troopTypeId, turns, reducePct);

  return {
    ok: true,
    path: pathRes.path,
    totalDays: Number(totalDays.toFixed(2)),
    entryNeighborCityId,
    grainPerRoundCost: perRound,
    requiredGrain: reqGrain,
    carriedGrainTurns: turns,
  };
}

/** 派遣大军（不限同时出征队伍总数！attack 扣出发城军粮仓；transfer 调兵驻防） */
export function dispatchArmy(
  state: GameState,
  generalId: string,
  targetCityId: string,
  mission: ArmyMission = 'attack',
  carriedGrainTurnsOverride?: number,
): ActionResult<ArmyMarchState> {
  if (hasTrial(state)) return { ok: false, error: '试炼期间世界暂停' };
  const gen = state.generals[generalId];
  if (!gen) return { ok: false, error: '未找到该武将' };
  if (gen.status !== 'idle') {
    const map: Record<string, string> = {
      marching: '该武将正在行军途中',
      battling: '该武将正在会战中',
      in_realm: '该武将正在演义试炼中',
      injured: `该武将重伤休养中（剩 ${gen.injuryDaysRemaining} 日）`,
    };
    return { ok: false, error: map[gen.status] ?? '当前无法出征' };
  }

  const est = estimateArmyMarch(state, generalId, targetCityId, mission, carriedGrainTurnsOverride);
  if (
    !est.ok ||
    !est.path ||
    est.totalDays === undefined ||
    est.requiredGrain === undefined ||
    !est.entryNeighborCityId
  ) {
    return { ok: false, error: est.error ?? '无法出征' };
  }

  const startCity = state.cities[est.path[0]];
  const nextCity = state.cities[est.path[1]];
  const targetCity = state.cities[targetCityId];

  if (mission === 'attack') {
    // 硬规则：出征攻城的随军携粮直接从出发城池军粮仓扣除（携粮 0 回合所需军粮为 0）
    if (startCity.grainStock < est.requiredGrain) {
      return {
        ok: false,
        error: `【${startCity.name}】军粮仓存粮不足（需 ${est.requiredGrain.toLocaleString()}，现有 ${Math.floor(startCity.grainStock).toLocaleString()}）。请先从国库拨粮或由后方派运粮队！`,
      };
    }
    startCity.grainStock -= est.requiredGrain;
    if (carriedGrainTurnsOverride !== undefined) {
      gen.carriedGrainTurns = est.carriedGrainTurns ?? gen.carriedGrainTurns;
    }
  } else {
    // 调兵驻防：优先扣出发城军粮仓，不足再补扣国库粮食
    const need = est.requiredGrain;
    if (startCity.grainStock + state.resources.food < need) {
      return { ok: false, error: `调兵行军粮草不足（需 ${need.toLocaleString()} 粮）` };
    }
    const fromCity = Math.min(startCity.grainStock, need);
    startCity.grainStock -= fromCity;
    state.resources.food -= need - fromCity;
  }

  const edge = findRoadEdge(state.roads, startCity.id, nextCity.id);
  const mods = computeEmpireModifiers(state);
  const baseSpeed = getArmyBaseMarchSpeed(gen);
  const speedBonus = getMarchSpeedBonus(state, gen, mods);
  const firstEdgeDays = edge
    ? calculateEdgeMarchDays(edge, startCity, nextCity, baseSpeed, speedBonus)
    : Math.max(0.25, est.totalDays);

  const rng = SeededRNG.fromState(state.rngState);
  const suffix = rng.nextInt(1000, 9999);
  state.rngState = rng.getState();

  const armyId = `army_${gen.id}_d${state.day}_${suffix}`;
  const army: ArmyMarchState = {
    id: armyId,
    generalId: gen.id,
    mission,
    fromCityId: startCity.id,
    targetCityId,
    entryNeighborCityId: est.entryNeighborCityId,
    path: est.path,
    currentEdgeIdx: 0,
    edgeProgressDays: 0,
    edgeTotalDays: firstEdgeDays,
    status: 'marching',
    x: startCity.x,
    y: startCity.y,
    carriedGrain: mission === 'attack' ? est.requiredGrain : 0,
    carriedGrainTurns: mission === 'attack' ? (est.carriedGrainTurns ?? 0) : 0,
  };

  state.armies[armyId] = army;
  gen.status = 'marching';

  const entryName = state.cities[est.entryNeighborCityId]?.name ?? startCity.name;
  if (mission === 'transfer') {
    logEvent(
      state, { generalId, fromCityId: startCity.id, cityId: targetCityId },
      'info',
      `【调兵驻防】${gen.name} 率 ${gen.troopCount} 兵自【${startCity.name}】移师【${targetCity.name}】（约 ${est.totalDays.toFixed(1)} 日）。`,
    );
  } else {
    logEvent(
      state, { generalId, fromCityId: startCity.id, cityId: targetCityId },
      'info',
      `【出征】${gen.name} 率 ${gen.troopCount} 兵（携粮 ${army.carriedGrainTurns} 回合 / ${army.carriedGrain} 粮）自【${startCity.name}】奔赴【${targetCity.name}】（由【${entryName}】口入场，约 ${est.totalDays.toFixed(1)} 日）。`,
    );
  }

  return { ok: true, data: army };
}

export function recallArmy(state: GameState, armyId: string): ActionResult {
  if (hasTrial(state)) return { ok: false, error: '试炼期间世界暂停' };
  const army = state.armies[armyId];
  if (!army) return { ok: false, error: '未找到该行军部队' };
  if (army.status === 'in_battle') {
    return { ok: false, error: '部队已在战场交锋，请前往战场执行单队或全军撤退' };
  }
  const gen = state.generals[army.generalId];
  const originCity = state.cities[army.fromCityId];
  if (originCity && army.carriedGrain > 0) {
    originCity.grainStock += army.carriedGrain;
  }
  delete state.armies[armyId];
  if (gen) {
    gen.status = 'idle';
    logEvent(state, { generalId: gen.id, cityId: army.fromCityId }, 'info', `【${gen.name}】奉命折返【${originCity?.name ?? '大营'}】，随军军粮已归仓。`);
  }
  return { ok: true };
}

/** 将抵达野城的攻城部队投入对应路口 */
function deployArrivedArmyIntoCityBattle(state: GameState, army: ArmyMarchState): boolean {
  const city = state.cities[army.targetCityId];
  const gen = state.generals[army.generalId];
  if (!city || !gen || !gen.troopTypeId || gen.troopCount <= 0) {
    delete state.armies[army.id];
    if (gen) gen.status = 'idle';
    return false;
  }

  // 若抵城时目标已被己方占领，则直接转为驻防该城并归还随军粮
  if (city.owner === 'player') {
    gen.currentCityId = city.id;
    gen.fiefId = city.fiefId;
    gen.status = 'idle';
    city.grainStock += army.carriedGrain;
    delete state.armies[army.id];
    return false;
  }

  let session = state.activeBattles[city.id];
  if (!session) {
    const neighbors = getNeighborCities(state.cities, state.roads, city.id);
    session = createCityBattleSession({
      // 同日同城两支在途军队可能先后开战，前场零击破时世界随机游标不变。
      id: `battle_${city.id}_d${state.day}_${state.totalBattlesWon + state.totalBattlesLost}`,
      city,
      neighbors,
      day: state.day,
      rngState: SeededRNG.fromState(state.rngState).fork(army.id).getState(),
    });
    state.activeBattles[city.id] = session;
    city.hasBattleAlert = true;
    logEvent(
      state, { cityId: city.id, reportId: `rpt_${session.id}` },
      'battle',
      `【会战打响】大军抵达【${city.name}】，${session.cols}×${session.rows} 多路口大网格会战开启！`,
    );
  }

  const mods = computeEmpireModifiers(state);
  const snapshot = buildBattleGeneralSnapshot(state, gen, mods);
  const deployed = deployArmyToBattle(
    session,
    {
      armyId: army.id,
      originCityId: army.fromCityId,
      general: snapshot,
      troopTypeId: gen.troopTypeId,
      count: gen.troopCount,
      grainRemaining: army.carriedGrain,
      targetPreference: gen.targetPreference,
    },
    army.entryNeighborCityId,
  );

  army.status = 'in_battle';
  gen.status = 'battling';
  const entrance = session.entrances.find((e) => e.id === deployed.entranceId);
  logEvent(
    state, { generalId: gen.id, cityId: city.id, reportId: `rpt_${session.id}` },
    'battle',
    deployed.waitingToEnter
      ? `【增援抵达】${gen.name}（${gen.troopCount}兵，${army.carriedGrainTurns}回合粮）抵达【${city.name}】${entrance?.label ?? '边缘路口'}待命，将于下一大回合编入全局敏捷序列！`
      : `【大军入场】${gen.name}（${gen.troopCount}兵，${army.carriedGrainTurns}回合粮）自 ${entrance?.label ?? '边缘路口'} 踏入【${city.name}】战场！`,
  );
  return true;
}

export interface NeutralCityIntel {
  cityId: string;
  cityName: string;
  owner: 'player' | 'neutral';
  biome: CityState['biome'];
  hasActiveBattle: boolean;
  /** 未出兵进入过战场的野城严格为 false，禁止读取城内守军明细 */
  canViewGarrison: boolean;
  snapshot: CityBattleSnapshot | null;
}

/**
 * 野城战场情报与末回合快照查询门面：
 * - 未出兵进入过战场的野城：禁止返回任何野怪阵型、队数、兵种、等级或残兵数据（canViewGarrison = false, snapshot = null）；
 * - 曾出兵进入过战场的野城：返回最近一次交战结束时留存的「最后一回合结束」完整快照。
 */
export function getNeutralCityIntel(
  state: GameState,
  cityId: string,
): NeutralCityIntel | null {
  const city = state.cities[cityId];
  if (!city) return null;
  const hasActiveBattle = Boolean(state.activeBattles[cityId]);
  if (city.owner === 'player') {
    return {
      cityId: city.id,
      cityName: city.name,
      owner: 'player',
      biome: city.biome,
      hasActiveBattle,
      canViewGarrison: true,
      snapshot: city.lastBattleSnapshot ?? null,
    };
  }
  const snapshot = city.lastBattleSnapshot ?? null;
  return {
    cityId: city.id,
    cityName: city.name,
    owner: 'neutral',
    biome: city.biome,
    hasActiveBattle,
    canViewGarrison: snapshot !== null,
    snapshot,
  };
}

/** 仅在会战结束后回写一次；试炼不得进入真实结算。 */
export function finalizeCompletedBattle(
  state: GameState,
  cityId: string,
): BattleReportSummary | null {
  const session = state.activeBattles[cityId];
  if (!session || session.status === 'ongoing' || (!session.secretRealmId && hasTrial(state))) return null;

  const participants = Object.fromEntries(session.units
    .filter(u => u.side === 'attacker' && !u.waitingToEnter).map(u => [u.uid, u.generalId]));
  // 试炼不触发世界爵位、伤兵、经验和普通掉落。
  if (session.secretRealmId) {
    const report = settleSecretRealmBattle(state, session);
    report.participants ??= participants;
    delete state.activeBattles[cityId];
    if (state.watchingBattleCityId === cityId) {
      state.watchingBattleCityId = null;
    }
    return report;
  }

  const city = state.cities[cityId];
  if (!city || city.owner === 'player' || state.reports.some(r => r.id === `rpt_${session.id}`)) {
    delete state.activeBattles[cityId];
    if (state.watchingBattleCityId === cityId) state.watchingBattleCityId = null;
    return null;
  }
  const mods = computeEmpireModifiers(state);
  const woundedRatePct = Math.min(
    WOUNDED_RATE_CAP_PCT,
    WOUNDED_BASE_RATE_PCT + mods.woundedRateBonus + mods.campWoundedRatePct,
  );

  const report = buildCityBattleReport(session, state.day, woundedRatePct / 100);
  if (report.victory) city.owner = 'player';
  report.participants = participants;
  report.rewards = settleBattleRewards(state, session, mods);
  report.attackerWounded = 0;
  state.reports = pruneOldReportReplays([report, ...state.reports].slice(0, 60));

  const totalEnemyKilled = session.totalDefenderKilled;
  state.militaryScore += Math.round(totalEnemyKilled * (1 + (city?.tier ?? 1) * 0.2));

  // 回写参战己方武将兵力、伤兵、剩余军粮、经验与重伤
  const attackerUnits = session.units.filter((u) => u.side === 'attacker');
  for (const u of attackerUnits) {
    const gen = state.generals[u.generalId];
    if (u.armyId) {
      delete state.armies[u.armyId];
    }
    if (!gen) continue;

    // 入口待命者仍需回写部队和兵粮，但未入场不消耗幽天命的首次交战。
    if (!u.waitingToEnter) gen.battlesFought += 1;
    const lost = Math.max(0, u.initialCount - u.count);
    const genEq = getEquipmentBonusSummary(state, gen);
    const genWoundedRatePct = Math.min(WOUNDED_RATE_CAP_PCT, woundedRatePct + genEq.woundedRatePct);
    const wounded = Math.floor((lost * genWoundedRatePct) / 100);
    gen.troopCount = Math.max(0, u.count);
    if (gen.troopCount <= 0) {
      gen.troopTypeId = null;
    }

    // 伤兵返回原封地或国都封地
    const fief =
      (gen.fiefId ? state.fiefs[gen.fiefId] : undefined) ??
      (u.originCityId && state.cities[u.originCityId]?.fiefId
        ? state.fiefs[state.cities[u.originCityId].fiefId!]
        : undefined) ??
      Object.values(state.fiefs)[0];
    if (wounded > 0 && fief) {
      report.attackerWounded += wounded;
      fief.woundedTroops[u.troopTypeId] = (fief.woundedTroops[u.troopTypeId] ?? 0) + wounded;
    }

    // 战后位置与剩粮归仓
    const remainingGrain = Math.max(0, Math.floor(u.grainRemaining));
    if (u.count <= 0) {
      gen.status = 'injured';
      gen.injuryDaysRemaining = INJURY_DAYS;
      logEvent(
        state, { generalId: gen.id, cityId, reportId: report.id },
        'warning',
        `【${gen.name}】全军覆没，负伤休养（${INJURY_DAYS} 游戏日后复出）。`,
      );
    } else if (session.status === 'attacker_win' && !u.retreated && city) {
      gen.currentCityId = city.id;
      gen.fiefId = city.fiefId;
      gen.status = 'idle';
      city.grainStock += remainingGrain;
    } else {
      const retreatCity =
        (u.originCityId && state.cities[u.originCityId]?.owner === 'player'
          ? state.cities[u.originCityId]
          : undefined) ?? Object.values(state.cities).find((c) => c.owner === 'player');
      if (retreatCity) {
        gen.currentCityId = retreatCity.id;
        gen.fiefId = retreatCity.fiefId;
        retreatCity.grainStock += remainingGrain;
      }
      gen.status = 'idle';
    }

    // 战前丹药仅整场会战生效，战后自动褪去；若因补体丸褪去超出带兵上限则多余兵力无损退回封地预备库
    gen.pills = { power: false, defense: false, vitality: false };
    if (gen.troopTypeId && gen.troopCount > 0) {
      const postMax = getGeneralMaxTroops(state, gen, mods);
      if (gen.troopCount > postMax) {
        const excess = gen.troopCount - postMax;
        gen.troopCount = postMax;
        const returnFief =
          (gen.fiefId ? state.fiefs[gen.fiefId] : undefined) ??
          fief ??
          Object.values(state.fiefs)[0];
        if (returnFief) {
          returnFief.reserveTroops[gen.troopTypeId] =
            (returnFief.reserveTroops[gen.troopTypeId] ?? 0) + excess;
        }
      }
    }
  }

  // 回写守军、末回合战场快照与城池归属
  if (city) {
    city.hasBattleAlert = false;
    // 无论胜败、全灭还是撤退，均持久化保存该场战斗「最后一回合结束时」的完整战场状态快照
    city.lastBattleSnapshot = buildLastBattleSnapshot(session, state.day);

    if (session.status === 'attacker_win') {
      state.totalBattlesWon += 1;
      city.garrisonUnits = [];
      const newlyRevealed = revealAdjacentCities(state.cities, state.roads, city.id);
      if (newlyRevealed.length > 0) {
        logEvent(state, { cityId }, 'info', `探马回报：已揭开【${city.name}】周边的 ${newlyRevealed.length} 座城池动向。`);
      }

      if (report.rewards.firstClear) {
        city.firstCleared = true;
        for (const realm of Object.values(state.secretRealms)) {
          if (!realm.unlocked && realm.adjacentCityId === city.id) {
            realm.unlocked = true;
            logEvent(state, { cityId, realmId: realm.id }, 'capture', `演义试炼【${realm.name}】已开启！`);
          }
        }

        const gear = Object.values(report.rewards.firstClearLinks ?? {}).find(link => link.kind === 'equipment');
        logEvent(
          state, { cityId, reportId: report.id, ...(gear && { equipId: gear.equipId }) },
          'capture',
          `攻陷【${city.name}】（T${city.tier}）！首破：${report.rewards.firstClear.join('、')}。`,
        );
      }

      if (city.kind === 'inner') {
        state.unsealedFlags.innerCityCaptured = true;
        // 攻克第 1 座关内城自动开启大本营军府（M2 界面开放升级）
        unlockHeadquarters(state);
      }
      if (city.kind === 'pass') {
        state.unsealedFlags.passCaptured = true;
        logEvent(state, { cityId, reportId: report.id }, 'capture', `破关成功！【${city.name}】雄关易主。`);
      }
      if (city.kind === 'famous') {
        state.unsealedFlags.famousCaptured = true;
        const affix = city.famousAffixId ? FAMOUS_AFFIXES[city.famousAffixId] : undefined;
        if (affix) {
          logEvent(state, { cityId, reportId: report.id }, 'capture', `收复名城【${city.name}】，激活全局词缀：${affix.globalEffectSummary}`);
        }
        if (state.autoPause.onFamousCapture) {
          state.clockSpeed = 0;
          state.activeAutoPauseAlert = {
            reason: 'FAMOUS_CAPTURE',
            message: `已攻克历史名城【${city.name}】${affix ? `（${affix.globalEffectSummary}）` : ''}！`,
            cityId: city.id,
          };
        }
      }
      if (city.kind === 'luoyang') {
        state.unsealedFlags.luoyangCaptured = true;
        state.phase = 'luoyang_conquered';
        state.luoyangCapturedDay = state.day;
        state.clockSpeed = 0;
        state.activeAutoPauseAlert = {
          reason: 'LUOYANG_CONQUERED',
          message:
            `皇城【${city.name}】已克！可继续征战、挑战试炼或手动开启下周目。`,
          cityId: city.id,
        };
        logEvent(state, { cityId, reportId: report.id }, 'reincarnation', `攻克皇城【${city.name}】，已解锁手动轮回！`);
      }

    } else {
      state.totalBattlesLost += 1;
      // 按 garrisonTeamId 精确回写残余纯数值野怪兵力（后续每日按 6% 休整恢复）
      const defByTeamId = new Map(
        session.units
          .filter((u) => u.side === 'defender')
          .map((u) => [u.garrisonTeamId ?? u.uid.replace(/^def_/, ''), u]),
      );
      for (const team of city.garrisonUnits) {
        const u = defByTeamId.get(team.id);
        if (u) {
          team.count = Math.max(0, u.count);
        }
      }
      logEvent(
        state, { cityId, reportId: report.id },
        'warning',
        `攻打【${city.name}】未能竟功，已留存第 ${state.day} 日末回合战场快照（残余守军将每日恢复 6%）。`,
      );
    }
  }

  recalculateNobility(state);
  delete state.activeBattles[cityId];
  if (state.watchingBattleCityId === cityId) state.watchingBattleCityId = null;
  return report;
}

function hasTrial(state: GameState): boolean {
  return Object.values(state.activeBattles).some(b => b.secretRealmId);
}

/** 所有战场共享一次历法推进；只给微步开始时已存在的战场计时。 */
export function createWorldClockHooks(observers: ClockHooks, alreadyPlayed?: CityBattleSession): Required<ClockHooks> {
  return {
    onTickStart: (s, dt) => {
      for (const battle of Object.values(s.activeBattles)) {
        if (battle !== alreadyPlayed && battle.roundPhase === 'idle') beginBattleRound(battle);
        battle.roundAccumulatorDays += dt;
      }
      observers.onTickStart?.(s, dt);
    },
    onDayEnd: (s) => {
      recoverDamagedNeutralCities(s.cities, s.activeBattles);
      observers.onDayEnd?.(s);
    },
    onArmyArrived: (s, army) => {
      const joined = deployArrivedArmyIntoCityBattle(s, army);
      return observers.onArmyArrived?.(s, army) || joined;
    },
    onSubTick: (s, dt) => {
      for (const [id, battle] of Object.entries(s.activeBattles)) {
        if (battle.roundAccumulatorDays < BATTLE_ROUND_DAYS - 1e-9) continue;
        battle.roundAccumulatorDays = 0;
        if (battle !== alreadyPlayed) stepCityBattleRound(battle, restoreBattleRng(battle));
        if (battle.status !== 'ongoing') finalizeCompletedBattle(s, id);
      }
      observers.onSubTick?.(s, dt);
    },
  };
}

export function tickWorldClock(state: GameState, realDeltaMs: number, hooks: ClockHooks = {}): EngineStepResult {
  const ms = Math.max(0, Math.min(MAX_FRAME_DELTA_MS, realDeltaMs));
  const days = ms / 1000 * DAYS_PER_REAL_SECOND_AT_1X * state.clockSpeed;
  return advanceWorldDays(state, days, hooks);
}

function advanceBattle(state: GameState, cityId: string, mode: 'unit' | 'round' | 'skip'): BattleReportSummary | null {
  const session = state.activeBattles[cityId];
  if (!session || state.phase === 'reincarnating' || state.choosingVault) return null;
  if (session.status !== 'ongoing') return finalizeCompletedBattle(state, cityId);
  if (session.secretRealmId) {
    const play = mode === 'unit' ? stepCityBattleUnit : mode === 'round' ? stepCityBattleRound : autoFinishBattle;
    play(session, restoreBattleRng(session));
    return finalizeCompletedBattle(state, cityId);
  }
  if (hasTrial(state)) return null;

  const turns = mode === 'skip' ? MAX_BATTLE_ROUNDS : 1;
  for (let i = 0; i < turns; i++) {
    const days = BATTLE_ROUND_DAYS - session.roundAccumulatorDays;
    let played: CityBattleSession | undefined;
    if (mode === 'unit') {
      // 若本轮有援军将至，最后一击须让历法先处理增援，不能抢先判全灭。
      const incoming = Object.values(state.armies).some(a => a.status === 'marching' &&
        a.targetCityId === cityId && a.edgeTotalDays - a.edgeProgressDays <= days + 1e-6);
      if (incoming) {
        const preview = structuredClone({ ...session, events: [], recentEvents: [], replayFrames: [] });
        stepCityBattleUnit(preview, restoreBattleRng(preview));
        if (preview.roundPhase === 'acting') {
          stepCityBattleUnit(session, restoreBattleRng(session));
          return null;
        }
      } else {
        stepCityBattleUnit(session, restoreBattleRng(session));
        if (session.roundPhase === 'acting') return null;
        played = session;
      }
    }
    advanceWorldDays(state, days, {}, true, played);
    if (state.activeBattles[cityId] !== session) {
      return state.reports.find(r => r.id === `rpt_${session.id}`) ?? null;
    }
  }
  return null;
}

export function stepWatchedBattleUnit(state: GameState, cityId: string): BattleReportSummary | null {
  return advanceBattle(state, cityId, 'unit');
}

export function stepWatchedBattleRound(state: GameState, cityId: string): BattleReportSummary | null {
  return advanceBattle(state, cityId, 'round');
}

export function autoResolveCityBattle(state: GameState, cityId: string): BattleReportSummary | null {
  return advanceBattle(state, cityId, 'skip');
}

export function retreatBattleUnitCommand(
  state: GameState,
  cityId: string,
  unitUid: string,
): ActionResult {
  const session = state.activeBattles[cityId];
  if (!session) return { ok: false, error: '该城池当前没有进行中的会战' };
  if (!session.secretRealmId && hasTrial(state)) return { ok: false, error: '试炼期间世界暂停' };
  if (!session.units.some(u => u.uid === unitUid && u.side === 'attacker')) return { ok: false, error: '只能撤回己方队伍' };
  const retreated = retreatBattleUnit(session, unitUid);
  if (!retreated) return { ok: false, error: '无法撤回该部队' };
  if (session.status !== 'ongoing') {
    finalizeCompletedBattle(state, cityId);
  }
  return { ok: true };
}

export function retreatAllBattleUnitsCommand(state: GameState, cityId: string): ActionResult {
  const session = state.activeBattles[cityId];
  if (!session) return { ok: false, error: '该城池当前没有进行中的会战' };
  if (!session.secretRealmId && hasTrial(state)) return { ok: false, error: '试炼期间世界暂停' };
  retreatAllAttackers(session);
  if (session.status !== 'ongoing') {
    finalizeCompletedBattle(state, cityId);
  }
  return { ok: true };
}

/** 统一命令分发入口 */
export function executeGameCommand(state: GameState, cmd: GameCommand): ActionResult<unknown> {
  if (hasTrial(state) && cmd.type !== 'DISMISS_ALERT' && cmd.type !== 'CLOSE_BATTLE_WATCH' &&
      !(('cityId' in cmd) && state.activeBattles[cmd.cityId]?.secretRealmId &&
        ['OPEN_BATTLE_WATCH', 'RETREAT_BATTLE_UNIT', 'RETREAT_ALL_BATTLE_UNITS'].includes(cmd.type))) {
    return { ok: false, error: '试炼期间世界暂停，请先结束试炼' };
  }
  switch (cmd.type) {
    case 'SET_SPEED':
      if (cmd.speed !== 0) {
        state.lastNonZeroSpeed = cmd.speed;
      }
      state.clockSpeed = cmd.speed;
      return { ok: true };
    case 'UPDATE_AUTO_PAUSE':
      state.autoPause = { ...state.autoPause, ...cmd.settings };
      return { ok: true };
    case 'DISMISS_ALERT':
      state.activeAutoPauseAlert = null;
      return { ok: true };
    case 'CREATE_FIEF':
      return createFief(state, cmd.cityId);
    case 'BUILD_OR_UPGRADE':
      return buildOrUpgradePlot(state, cmd.fiefId, cmd.plotIndex, cmd.buildingId);
    case 'OPEN_WASTELAND':
      return openWastelandPlot(state, cmd.fiefId, cmd.plotIndex);
    case 'SET_AUTO_BUILD_TEMPLATE':
      return setAutoBuildTemplate(state, cmd.fiefId, cmd.template);
    case 'RECRUIT_TROOPS':
      return recruitTroops(state, cmd.fiefId, cmd.troopTypeId, cmd.count);
    case 'RESEARCH_TECH':
      return researchTech(state, cmd.techId);
    case 'EXCHANGE_RESOURCE':
      return exchangeResource(state, cmd.from, cmd.to, cmd.amount);
    case 'RELOCATE_FIEF':
      return relocateFief(state, cmd.fiefId, cmd.targetCityId, Boolean(cmd.confirmDiscardReserve));
    case 'AUTO_ASSIGN_RESERVE':
      return autoAssignReserveToIdleGenerals(state, cmd.fiefId);
    case 'REFRESH_TAVERN':
      return refreshTavern(state, Boolean(cmd.useGold));
    case 'RECRUIT_FROM_TAVERN':
      return recruitFromTavern(state, cmd.candidateId);
    case 'ASSIGN_GENERAL_TROOP':
      return assignGeneralTroop(state, cmd.generalId, cmd.troopTypeId, cmd.count);
    case 'AUTO_FILL_GENERAL':
      return autoFillGeneral(state, cmd.generalId, cmd.preferTroop);
    case 'SET_GENERAL_CONFIG':
      return setGeneralBattleConfig(state, cmd.generalId, {
        carriedGrainTurns: cmd.carriedGrainTurns,
        targetPreference: cmd.targetPreference,
        pills: cmd.pills,
      });
    case 'SET_GOVERNOR':
      return setCityGovernor(state, cmd.cityId, cmd.generalId, cmd.policy);
    case 'SET_COURT_OFFICE':
      return setCourtOffice(state, cmd.officeId, cmd.generalId);
    case 'DISPATCH_ARMY':
      return dispatchArmy(
        state,
        cmd.generalId,
        cmd.targetCityId,
        cmd.mission,
        cmd.carriedGrainTurns,
      );
    case 'RECALL_ARMY':
      return recallArmy(state, cmd.armyId);
    case 'DEPOSIT_CITY_GRAIN':
      return depositFoodToCityGrain(state, cmd.cityId, cmd.amount);
    case 'DISPATCH_GRAIN_CONVOY':
      return dispatchGrainConvoy(state, cmd.fromCityId, cmd.toCityId, cmd.amount);
    case 'SET_AUTO_GRAIN_ROUTE':
      return setAutoGrainRoute(state, cmd.fromCityId, cmd.toCityId, cmd.intervalDays, cmd.sendPct);
    case 'DELETE_AUTO_GRAIN_ROUTE':
      return deleteAutoGrainRoute(state, cmd.routeId);
    case 'OPEN_BATTLE_WATCH': {
      const session = state.activeBattles[cmd.cityId];
      if (!session) {
        return { ok: false, error: '该城池当前没有进行中的会战' };
      }
      if (session.round === 0 && session.roundPhase === 'idle' && session.status === 'ongoing') {
        beginBattleRound(session);
      }
      state.watchingBattleCityId = cmd.cityId;
      return { ok: true };
    }
    case 'CLOSE_BATTLE_WATCH': {
      const watched = state.watchingBattleCityId;
      if (watched && state.activeBattles[watched]?.secretRealmId) autoResolveCityBattle(state, watched);
      state.watchingBattleCityId = null;
      return { ok: true };
    }
    case 'RETREAT_BATTLE_UNIT':
      return retreatBattleUnitCommand(state, cmd.cityId, cmd.unitUid);
    case 'RETREAT_ALL_BATTLE_UNITS':
      return retreatAllBattleUnitsCommand(state, cmd.cityId);
    case 'EQUIP_ITEM':
      return equipItem(state, cmd.generalId, cmd.equipId);
    case 'UNEQUIP_SLOT':
      return unequipSlot(state, cmd.generalId, cmd.slot);
    case 'ENHANCE_EQUIP':
      return enhanceEquipment(state, cmd.equipId);
    case 'DECOMPOSE_EQUIP':
      return decomposeEquipment(state, cmd.equipId);
    case 'OPEN_EQUIP_SOCKET':
      return openEquipSocket(state, cmd.equipId);
    case 'SOCKET_GEM':
      return socketGem(state, cmd.equipId, cmd.socketIndex, cmd.gemType, cmd.gemLevel);
    case 'UNSOCKET_GEM':
      return unsocketGem(state, cmd.equipId, cmd.socketIndex);
    case 'MERGE_GEMS':
      return mergeGems(state, cmd.gemType, cmd.level, Boolean(cmd.all));
    case 'USE_EXP_BOOK':
      return useExpBookOnGeneral(state, cmd.generalId, cmd.count);
    case 'HEAL_INJURED_GENERAL':
      return healInjuredGeneralWithGold(state, cmd.generalId);
    case 'WASH_GENERAL_STATS': {
      const gen = state.generals[cmd.generalId];
      if (!gen) return { ok: false, error: '武将不存在' };
      return washGeneralStats(gen, state);
    }
    case 'COMMIT_WASH_STATS': {
      const gen = state.generals[cmd.generalId];
      if (!gen) return { ok: false, error: '武将不存在' };
      return commitWashStats(gen, cmd.accept);
    }
    case 'PROMOTE_GENERAL_CLASS':
      return promoteGeneralClass(state, cmd.generalId);
    case 'AWAKEN_BLUE_GENERAL':
      return awakenBlueToPurple(state, cmd.generalId);
    case 'BREW_BATTLE_PILL':
      return brewBattlePill(state, cmd.pill, cmd.count);
    case 'UPGRADE_HQ_CAMP':
      return upgradeHeadquartersCamp(state, cmd.campId);
    case 'UPGRADE_HQ_TECH':
      return upgradeHeadquartersTech(state, cmd.techId);
    case 'ENTER_SECRET_REALM':
      return enterSecretRealm(state, cmd.realmId, cmd.generalIds);
    case 'RECRUIT_PRISONER':
    case 'UPGRADE_EQUIP_LEVEL':
    case 'STRIP_NON_KEPT_GEMS':
    case 'EXTRACT_VAULT_GENERAL':
    case 'EXTRACT_VAULT_EQUIP':
      return { ok: false, error: '该旧版指令已停用' };
    default:
      return { ok: false, error: '未知指令' };
  }
}

export { SECRET_REALMS };
export type { CityBattleSession };
