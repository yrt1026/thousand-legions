import { troop as campaignTroop } from '../../m1/troops';
import { recoverable, returnable } from '../../m1/skillGrowth';
import type { Values } from '../../m1/params';
import { SKILLS, TROOP_AGILITY_MOD, TROOPS } from '../../data';
import {
  MAX_BATTLE_ROUNDS,
  type BattleEntranceZone,
  type BattleGeneralSnapshot,
  type BattleReplayEvent,
  type BattleReplayFrame,
  type BattleReplayUnitToken,
  type BattleReportSummary,
  type BattleRules,
  type BattleSide,
  type BattleTurnEvent,
  type BattleUnitState,
  type CityBattleSession,
  type CityBattleSnapshot,
  type GridPos,
  type SnapshotMonsterUnit,
} from '../../types/combat';
import type { TargetPreference, TroopTypeId } from '../../types/config';
import type { CityState, GarrisonTeamState } from '../../types/state';
import { SeededRNG } from '../rng';
import {
  buildCityEntrances,
  fieldLayout,
  chebyshevDist,
  getGridSize,
  isInside,
  manhattanDist,
  posKey,
  samePos,
  type GridCityCoord,
} from './battleGrid';
import {
  calculateSkillProcChance,
  clamp,
  getBuffStatMods,
  getUnitEffectiveSingleHp,
} from './damageMath';
import { grainPerRound } from './grain';
import {
  basicDamage,
  resolveDirectDamage,
  checkPassiveDodge,
  getStatValue,
  getUnitEffectiveMove,
  getUnitEffectiveRange,
  getUnitSkillRange,
  isSkillUsableByUnit,
  processRoundEndStatuses,
  resolveSkillCast,
} from './skillResolver';
import { planUnitMove, selectBestAllySkillAnchor, selectTarget } from './tacticalAI';

const MAX_STORED_EVENTS = 800;
const MAX_RECENT_EVENTS = 120;
const DEFENDER_INFINITE_GRAIN = 1e9;
const MAX_REPLAY_FRAMES = 80;
const MAX_REPLAY_EVENTS_PER_FRAME = 28;
export const MAX_REPORTS_WITH_REPLAY = 12;

export interface CreateCityBattleSessionParams extends Pick<CityBattleSession, 'm3Rules' | 'm3Chosen'> {
  id: string;
  city: CityState;
  neighbors: ReadonlyArray<GridCityCoord>;
  day: number;
  rngState: number;
}

export interface DeployArmyInput {
  armyId?: string;
  general: BattleGeneralSnapshot;
  troopTypeId: TroopTypeId;
  count: number;
  maxCount?: number;
  grainRemaining: number;
  targetPreference?: TargetPreference;
  originCityId?: string;
  uid?: string;
}

function compareUid(a: BattleUnitState, b: BattleUnitState): number {
  return a.uid < b.uid ? -1 : a.uid > b.uid ? 1 : 0;
}

/**
 * 透明有效敏捷公式（文档 03 §1.3）：
 * EffectiveAgility = 武将/野怪敏捷（已含装备/敏捷宝石/白虎套/疾风营） + 兵种修正（骑 +8 / 弓 0 / 步 -5）
 */
export function computeEffectiveAgility(unit: BattleUnitState): number {
  return unit.stats.agility * (1 + (unit.stats.initiativePct ?? 0)) + (unit.initiativeFlat ?? TROOP_AGILITY_MOD[unit.category] ?? 0);
}

/**
 * 单一全局敏捷行动序列比较器（敌我混排）：
 * 1. 有效敏捷降序
 * 2. 已在场老队 > 本轮新入场队（两支老队不再比较资历）
 * 3. 高阶兵 > 低阶兵（tier 降序）
 * 4. 确定性 ID（uid 升序）
 */
export function compareBattleUnitTurnOrder(a: BattleUnitState, b: BattleUnitState): number {
  return compareForRound(a, b, Math.max(a.enteredOnRound, b.enteredOnRound));
}

function compareForRound(a: BattleUnitState, b: BattleUnitState, round: number): number {
  const agiDiff = computeEffectiveAgility(b) - computeEffectiveAgility(a);
  if (agiDiff !== 0) return agiDiff;
  const newDiff = Number(a.enteredOnRound === round) - Number(b.enteredOnRound === round);
  if (newDiff !== 0) return newDiff;
  if (a.tier !== b.tier) return b.tier - a.tier;
  return compareUid(a, b);
}

/** 预览当前/下一大回合的全局敏捷行动序列（供观战序列条使用） */
export function previewGlobalTurnQueue(session: CityBattleSession): string[] {
  if (session.roundPhase === 'acting' && session.turnQueue.length > 0) {
    return session.turnQueue;
  }
  const next = session.round + 1;
  const units = session.units.filter(u => u.alive && !u.retreated && !u.waitingToEnter && u.count > 0);
  for (const { unit } of planAdmissions(session)) units.push({ ...unit, enteredOnRound: next });
  return turnOrder(session,units,next);
}

function turnOrder(b: CityBattleSession, units: BattleUnitState[], round: number) {
  const v=b.m3Rules;
  if(!v) return units.sort((a,b)=>compareForRound(a,b,round)).map(u=>u.uid);
  // 同敏保持既有战场名册次序；后续档只保留上档中够敏捷的队伍。
  units.sort((a,b)=>b.stats.agility-a.stats.agility);
  const queue=units.map(u=>u.uid);
  const factor=v['combat.agilityFactor']??10;
  if(!(factor>1)) throw new Error('高敏门槛倍率须大于 1');
  for(let gate=v['combat.agilityFirst']??1000;gate>0 && gate<=units[0]?.stats.agility;gate*=factor){
    for(const u of units){
      if(u.stats.agility<gate) break;
      const reinforcement=u.stats.arrivedDay===undefined ? round>1 : u.stats.arrivedDay>b.startedDay;
      if(!reinforcement || u.enteredOnRound!==round) queue.push(u.uid);
    }
  }
  return queue;
}

function scoreReplayEventPriority(ev: BattleTurnEvent): number {
  switch (ev.action) {
    case 'skill':
      return 100;
    case 'destroy':
      return 95;
    case 'starve':
    case 'retreat':
      return 90;
    case 'counter':
    case 'heal':
    case 'stun':
      return 80;
    case 'attack':
      return (ev.isCrit || ev.isPierce ? 75 : 60) + Math.min(20, Math.floor((ev.damage ?? 0) / 1000));
    case 'dot':
    case 'buff':
    case 'dodge':
      return 55;
    case 'enter':
      return 45;
    default:
      return 10;
  }
}

/** 录制当前回合的轻量逐回合回放帧（0 = 开战初始列阵；1..N = 第 R 大回合结算） */
export function captureBattleReplayFrame(
  session: CityBattleSession,
  frameRound: number,
): void {
  if (session.m3Rules) return; // V2 只有当轮实况，旧引擎仍可录制。
  if (!session.replayFrames) {
    session.replayFrames = [];
  }

  let attackerTroops = 0;
  let defenderTroops = 0;
  const units: BattleReplayUnitToken[] = [];

  for (const u of session.units) {
    if (!u.alive || u.retreated || u.waitingToEnter || u.count <= 0) continue;
    if (u.side === 'attacker') {
      attackerTroops += u.count;
    } else {
      defenderTroops += u.count;
    }
    const token: BattleReplayUnitToken = {
      uid: u.uid,
      effectiveMove: getUnitEffectiveMove(u),
      effectiveRange: getUnitEffectiveRange(u),
      side: u.side,
      name: u.name,
      templateId: u.templateId,
      category: u.category,
      tier: u.tier,
      col: u.pos.col,
      row: u.pos.row,
      count: u.count,
      maxCount: u.maxCount,
    };
    if (session.m1) {
      token.generalId = u.generalId;
      token.range = token.effectiveRange;
      token.wall = session.m1.units[u.uid]?.wall ?? false;
    }
    if (u.starved) token.starved = true;
    if (u.buffs.some((b) => b.stunned)) token.stunned = true;
    units.push(token);
  }

  // 首批入场日志标为第 1 轮。M1 只在列阵帧展示一次，撤退则按实际轮次（含 0）记录。
  const rawEvents = frameRound === 0 && !session.m1
    ? session.events.filter((ev) => ev.round <= 1 && ev.action === 'enter').slice(0, 16)
    : session.events.filter((ev) => {
        const round = session.m1 && ev.action === 'enter' && ev.round === 1 ? 0 : ev.round;
        return round === frameRound && (session.m1 || ev.action !== 'move');
      });

  const selectedEvents =
    session.m1 || rawEvents.length <= MAX_REPLAY_EVENTS_PER_FRAME
      ? rawEvents
      : rawEvents
          .map((ev, idx) => ({ ev, idx, prio: scoreReplayEventPriority(ev) }))
          .sort((a, b) => b.prio - a.prio || a.idx - b.idx)
          .slice(0, MAX_REPLAY_EVENTS_PER_FRAME)
          .sort((a, b) => a.idx - b.idx)
          .map((item) => item.ev);

  // M2 只按轮抽帧，不丢同轮移动、范围内第九个目标或撤退等动作。
  const events: BattleReplayEvent[] = session.m1 ? structuredClone(selectedEvents) : selectedEvents.map((ev) => ({
    actorName: ev.actorName,
    side: ev.side,
    action: ev.action,
    skillId: ev.skillId,
    skillName: ev.skillName,
    from: ev.from ? { ...ev.from } : undefined,
    to: ev.to ? { ...ev.to } : undefined,
    areaCenter: ev.areaCenter ? { ...ev.areaCenter } : undefined,
    areaRadius: ev.areaRadius,
    targetPositions: ev.targetPositions ? ev.targetPositions.slice(0, 8).map((p) => ({ ...p })) : undefined,
    isCrit: ev.isCrit,
    isPierce: ev.isPierce,
    message: ev.message,
  }));

  const frame: BattleReplayFrame = {
    round: frameRound,
    attackerTroops,
    defenderTroops,
    units,
    events,
  };

  const frames = session.replayFrames;
  if (frames.length > 0 && frames[frames.length - 1].round === frameRound) {
    frames[frames.length - 1] = frame;
  } else {
    frames.push(frame);
  }

  // 超长拉锯战自动对中段早期帧做偶数抽稀，保留第 0 帧与末尾 24 帧决胜画面
  if (frames.length > MAX_REPLAY_FRAMES) {
    const head = frames[0];
    const tailKeep = 24;
    const mid = frames.slice(1, frames.length - tailKeep);
    const tail = frames.slice(frames.length - tailKeep);
    const thinnedMid = mid.filter((frame, i) => i % 2 === 0 ||
      (session.m1 && frame.events.some(ev => ev.action === 'retreat' || ev.action === 'enter')));
    session.replayFrames = [head, ...thinnedMid, ...tail];
  }
}

/** 仅保留最新 12 份战报的逐回合回放帧，裁剪早期归档战报的回放载荷以控制存档大小 */
export function pruneOldReportReplays(
  reports: BattleReportSummary[],
  maxKeep = MAX_REPORTS_WITH_REPLAY,
): BattleReportSummary[] {
  return reports.map((rep, idx) => {
    if (idx < maxKeep || !rep.replay) return rep;
    const { replay: _stripped, ...rest } = rep;
    return rest;
  });
}

export function appendEvents(session: CityBattleSession, newEvents: BattleTurnEvent[]): void {
  if (newEvents.length === 0) return;
  if (session.m1) {
    for (const event of newEvents) {
      // V2 附技、反击和被动护盾也会标技能来源，但不代表主动施放。
      const cast = session.m3Rules
        ? event.attemptedSkill && (event.action === 'skill' || event.action === 'heal')
        : event.skillId && (event.action === 'skill' || event.action === 'heal' || event.action === 'buff');
      if (cast) {
        // 施放次数在动作落账时累计；切轮、断粮继续和 Worker 提交均不重数。
        session.m1.skillCount = (session.m1.skillCount ?? 0) + 1;
      }
      if (!event.from && event.action !== 'enter' && event.action !== 'retreat') {
        // 同轮稍后可能溃散或撤退，末帧不一定还有出手者。
        const actor = session.units.find(u => u.uid === event.actorUid);
        if (actor && !actor.waitingToEnter) event.from = { ...actor.pos };
      }
    }
  }
  for(const event of newEvents) session.events.push(event);
  if (session.m3Rules) {
    session.recentEvents = session.events;
    return;
  }
  if (session.events.length > MAX_STORED_EVENTS) {
    session.events.splice(0, session.events.length - MAX_STORED_EVENTS);
  }
  session.recentEvents.push(...newEvents.slice(-MAX_RECENT_EVENTS));
  if (session.recentEvents.length > MAX_RECENT_EVENTS) {
    session.recentEvents.splice(0, session.recentEvents.length - MAX_RECENT_EVENTS);
  }
}

export function recomputeSessionTotals(session: CityBattleSession): void {
  let atkLost = 0;
  let defLost = 0;
  for (const u of session.units) {
    const delta = Math.max(0, recoverable(u) - u.count);
    if (u.side === 'attacker') atkLost += delta;
    else defLost += delta;
  }
  session.totalAttackerLost = atkLost;
  session.totalDefenderKilled = defLost;
}

function buildOccupiedSet(session: CityBattleSession): Set<string> {
  const occupied = new Set<string>();
  for (const u of session.units) {
    if (u.alive && !u.retreated && !u.waitingToEnter && u.count > 0) {
      occupied.add(posKey(u.pos));
    }
  }
  return occupied;
}

function generateCenterPositions(cols: number, rows: number, count: number): GridPos[] {
  const centerCol = Math.floor(cols / 2);
  const centerRow = Math.floor(rows / 2);
  const padCol = cols >= 20 ? 3 : 1;
  const padRow = rows >= 14 ? 2 : 1;

  const candidates: GridPos[] = [];
  for (let r = padRow; r < rows - padRow; r++) {
    for (let c = padCol; c < cols - padCol; c++) {
      candidates.push({ col: c, row: r });
    }
  }
  candidates.sort((a, b) => {
    const center = { col: centerCol, row: centerRow };
    const ca = chebyshevDist(a, center);
    const cb = chebyshevDist(b, center);
    if (ca !== cb) return ca - cb;
    const ma = manhattanDist(a, center);
    const mb = manhattanDist(b, center);
    if (ma !== mb) return ma - mb;
    if (a.row !== b.row) return a.row - b.row;
    return a.col - b.col;
  });

  if (candidates.length >= count) {
    return candidates.slice(0, count);
  }

  const seen = new Set(candidates.map(posKey));
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const p = { col: c, row: r };
      if (!seen.has(posKey(p))) {
        candidates.push(p);
      }
    }
  }
  return candidates.slice(0, count);
}

/**
 * 构建大地图野城纯数值野怪快照：
 * 严禁携带任何主动技能、被动闪避/反击/眩晕技能或神兽套装特效，仅保留纯三围面板与城防防御加成。
 */
function battleTroop(id: TroopTypeId, v?: Values) {
  return v ? campaignTroop(id, v) : TROOPS[id];
}

function buildDefenderSnapshot(
  team: GarrisonTeamState,
  category: BattleUnitState['category'],
  cityDefenseBonusPct: number, v?: Values,
): BattleGeneralSnapshot {
  return {
    id: `monster_${team.id}`,
    templateId: `monster_lv${team.monsterLevel}`,
    name: team.monsterName,
    level: team.monsterLevel,
    promotionTier: 0,
    generalClass: category,
    affinity: 'black_tortoise',
    leadership: 0,
    bravery: Math.max(v ? 0 : 1, Math.round(team.stats.bravery)),
    toughness: Math.max(v ? 0 : 1, Math.round(team.stats.toughness)),
    intellect: 0,
    agility: Math.max(v ? 0 : 1, Math.round(team.stats.agility)),
    skillId: null,
    skillLevel: 0,
    atkBonusPct: 0,
    defBonusPct: cityDefenseBonusPct / 100,
    hpBonusPct: 0,
    flatAtk: 0,
    flatDef: 0,
    flatHp: 0,
    bonusDmgPerTroopPower: 0,
    critChancePct: (v ? v['combat.defender.crit'] ?? 0 : 5) / 100,
    pierceChancePct: (v ? v['combat.defender.pierce'] ?? 0 : 5) / 100,
    dodgeChancePct: (v?.['combat.defender.dodge'] ?? 0) / 100,
    skillProcBonusPct: 0,
    dmgReducePct: 0,
    archerCritBonusPct: 0,
    strategyIgnoreDefPct: 0,
    firstTurnDmgPct: 0,
    postSkillCritPct: 0,
    killHealPct: 0,
    frontlineRegenPct: 0,
    counterDmgBonusPct: 0,
    battleGrainReducePct: 0,
  };
}

function buildDefenderUnits(
  city: CityState,
  cols: number,
  rows: number, v?: Values,
  assigned?: GridPos[],
): BattleUnitState[] {
  const teams = city.garrisonUnits.filter((t) => t.count > 0);
  if (teams.length === 0) return [];

  const positions = assigned ?? generateCenterPositions(cols, rows, teams.length);
  // 只缓存本场锁定规则下的兵种配置，逐队拷贝其标量，快照与状态各自独立。
  const troops = new Map<TroopTypeId, ReturnType<typeof battleTroop>>();
  function troopFor(id: TroopTypeId) {
    let troop = troops.get(id);
    if (!troop) {
      troop = battleTroop(id, v);
      troops.set(id, troop);
    }
    return troop;
  }
  // 弓兵内缩中心、骑兵中环、步兵外环部署
  const sortedTeams = assigned ? teams : teams.slice().sort((a, b) => {
    const rank = (id: TroopTypeId): number => {
      const cat = troopFor(id).category;
      if (cat === 'archer') return 0;
      if (cat === 'cavalry') return 1;
      return 2;
    };
    const ra = rank(a.troopTypeId);
    const rb = rank(b.troopTypeId);
    if (ra !== rb) return ra - rb;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });

  const units: BattleUnitState[] = [];
  for (let i = 0; i < sortedTeams.length; i++) {
    const team = sortedTeams[i];
    const troop = troopFor(team.troopTypeId);
    const stats = buildDefenderSnapshot(team, troop.category, city.cityDefenseBonusPct, v);
    // 04：地图已确定每队兵数与周目倍率，纯数值守军无装备固定值。
    const power = team.powerMultiplier ?? 1;
    const count = Math.max(0, Math.floor(team.count));
    const maxCount = Math.max(count, Math.floor(team.maxCount));
    if(v) {stats.baseline=maxCount; stats.capacity=maxCount;}
    units.push({
      uid: `def_${team.id}`,
      side: 'defender',
      garrisonTeamId: team.id,
      ...(v && team.xpSpent !== undefined && { xpSpentBefore: team.xpSpent }),
      generalId: stats.id,
      templateId: stats.templateId,
      name: v ? team.monsterName : `${team.monsterName} Lv.${team.monsterLevel}`,
      troopTypeId: team.troopTypeId,
      category: troop.category,
      ...(v && { initiativeFlat: 0, elite: team.elite }),
      tier: troop.tier,
      pos: positions[i],
      count,
      maxCount,
      initialCount: count,
      singleHp: troop.hp,
      baseAtk: v ? stats.bravery : troop.atk * power,
      baseDef: v ? stats.toughness : troop.def * power,
      gridMove: troop.gridMove,
      gridRange: troop.gridRange,
      battleGrainPerTroop: troop.battleGrainPerTroop,
      grainRemaining: DEFENDER_INFINITE_GRAIN,
      starved: false,
      enteredOnRound: 0,
      justEntered: false,
      waitingToEnter: false,
      targetPreference: 'nearest',
      originCityId: city.id,
      alive: count > 0,
      retreated: false,
      buffs: [],
      stats,
      totalDamageDealt: 0,
      totalDamageTaken: 0,
      totalKills: 0,
      lockedTargetUid: null,
    });
  }

  return units;
}

/**
 * 创建 24×16（皇城 32×22）全自动多路口大网格城战会话（单一全局敏捷序列逐次行动）。
 */
export function createCityBattleSession(params: CreateCityBattleSessionParams): CityBattleSession {
  const { id, city, neighbors, day, rngState } = params;
  const isLuoyang = city.kind === 'luoyang';
  const m3Rules = params.m3Rules && { ...params.m3Rules };
  const layout = m3Rules && fieldLayout(city,neighbors,m3Rules);
  const { cols, rows } = layout ?? getGridSize(isLuoyang);
  const entrances = layout?.entrances ?? buildCityEntrances(city, neighbors, cols, rows);
  const defenderUnits = buildDefenderUnits(city, cols, rows, m3Rules,layout?.positions);
  const totalDefenderInitial = defenderUnits.reduce((sum, u) => sum + u.initialCount, 0);

  return {
    id,
    ...(m3Rules && { m3Rules, m3Chosen: [...params.m3Chosen ?? []] }),
    cityId: city.id,
    cityName: city.name,
    biome: city.biome,
    isLuoyang,
    cols,
    rows,
    cityDefenseBonusPct: city.cityDefenseBonusPct,
    round: 0,
    roundPhase: 'idle',
    turnQueue: [],
    turnCursor: 0,
    activeUnitUid: null,
    roundAccumulatorDays: 0,
    entrances,
    units: defenderUnits,
    status: 'ongoing',
    rngState: rngState >>> 0,
    events: [],
    recentEvents: [],
    ...(!m3Rules && { replayFrames: [] }),
    startedDay: day,
    totalAttackerInitial: 0,
    totalDefenderInitial,
    totalAttackerLost: 0,
    totalAttackerWounded: 0,
    totalDefenderKilled: 0,
    starvedCount: 0,
  };
}

/** M3 入口规则：只在路口内找空格；全满时由 M3 旧规则进入候入队列。 */
function findFreeTileInEntrance(
  session: CityBattleSession,
  entrance: BattleEntranceZone,
  occupied: Set<string>
): GridPos | null {
  for (const tile of entrance.tiles) {
    if (isInside(tile, session.cols, session.rows) && !occupied.has(posKey(tile))) {
      return { ...tile };
    }
  }
  return null;
}

function findSafeTileOnBattlefield(session: CityBattleSession, entrance: BattleEntranceZone): GridPos | null {
  let best: GridPos | null = null;
  let bestDistance = Infinity;
  const defenders = new Set<string>();
  for (const u of session.units) {
    if (u.side === 'defender' && u.alive && !u.retreated && !u.waitingToEnter && u.count > 0) defenders.add(posKey(u.pos));
  }
  for (let row = 0; row < session.rows; row++) {
    for (let col = 0; col < session.cols; col++) {
      const tile = { col, row };
      if (defenders.has(posKey(tile))) continue;
      const distance = Math.min(...entrance.tiles.map(gate => chebyshevDist(tile, gate)));
      if (distance < bestDistance) { best = tile; bestDistance = distance; }
    }
  }
  return best;
}

/**
 * 将部队部署至对应邻城的边缘方向路口：
 * M1 整批确认后直接抵达：友军不占入口容量，敌军格仍不可落位。M3 保留既有入口排队规则。
 */
export function deployArmyToBattle(
  session: CityBattleSession,
  input: DeployArmyInput,
  fromNeighborCityId: string
): BattleUnitState {
  const entrance = session.entrances.find(e => e.fromCityId === fromNeighborCityId);
  if (!entrance || !entrance.tiles.length) {
    throw new Error('没有对应的进场路口');
  }
  const v = session.m3Rules;
  const troop = battleTroop(input.troopTypeId, v);
  const count = Math.max(0, Math.floor(input.count));
  const maxCount = Math.max(count, Math.floor(input.maxCount ?? count));
  const uid =
    input.uid ?? `atk_${input.armyId ?? input.general.id}_${session.units.length + 1}`;

  // M7.3 removes entrance admission only from M1 campaigns; keep M3 session rules unchanged.
  const isM1 = !!session.m1;
  // 单队入场只检查该入口，首队战备前仍按原排队规则；不为每次派遣创建全场字符串集合。
  const canEnter = isM1 || (session.roundPhase === 'idle' && session.round === 0 &&
    !session.units.some(u => u.waitingToEnter && u.alive && !u.retreated && u.entranceId === entrance.id));
  const gate = canEnter && entrance.tiles.find(tile => isInside(tile, session.cols, session.rows) &&
    !session.units.some(u => (!isM1 || u.side === 'defender') && u.alive && !u.retreated && !u.waitingToEnter &&
      u.count > 0 && samePos(u.pos, tile)));
  const freeTile = gate ? { ...gate } : isM1 ? findSafeTileOnBattlefield(session, entrance) : null;
  if (isM1 && !freeTile) throw new Error('战场没有可安全入场的空位');
  const waitingToEnter = freeTile === null;
  const pos: GridPos = freeTile ?? { col: -1, row: -1 };
  const enteredOnRound = isM1 ? session.round + 1 : waitingToEnter ? -1 : 1;

  const unit: BattleUnitState = {
    uid,
    side: 'attacker',
    armyId: input.armyId,
    generalId: input.general.id,
    templateId: input.general.templateId,
    name: input.general.name,
    troopTypeId: input.troopTypeId,
    category: troop.category,
    tier: troop.tier,
    pos,
    count,
    maxCount,
    initialCount: count,
    singleHp: troop.hp,
    baseAtk: troop.atk,
    baseDef: troop.def,
    gridMove: troop.gridMove,
    gridRange: troop.gridRange,
    battleGrainPerTroop: troop.battleGrainPerTroop,
    grainRemaining: Math.max(0, input.grainRemaining),
    starved: false,
    enteredOnRound,
    justEntered: !waitingToEnter,
    waitingToEnter,
    targetPreference: input.targetPreference ?? 'nearest',
    entranceId: entrance?.id,
    originCityId: input.originCityId ?? fromNeighborCityId,
    alive: count > 0,
    retreated: false,
    buffs: [],
    ...(v && { initiativeFlat: 0 }),
    stats: v ? {
      ...input.general,
      critChancePct: (v['combat.attacker.crit'] ?? 0) / 100,
      pierceChancePct: (v['combat.attacker.pierce'] ?? 0) / 100,
      dodgeChancePct: (v['combat.attacker.dodge'] ?? 0) / 100,
    } : input.general,
    totalDamageDealt: 0,
    totalDamageTaken: 0,
    totalKills: 0,
    lockedTargetUid: null,
  };

  session.units.push(unit);
  if (waitingToEnter) return unit;
  session.totalAttackerInitial += count;

  appendEvents(session, [
    {
      round: session.m3Rules ? session.round : Math.max(1, session.round),
      actorUid: unit.uid,
      actorName: unit.name,
      side: 'attacker',
      action: 'enter',
      to: { ...pos },
      message: `${unit.name} 自 ${entrance.label} 踏入战场`,
    },
  ]);

  return unit;
}

/** 预览与实际入场共用同一份 FIFO 规则，不能抢占其它方向的空位。 */
function planAdmissions(session: CityBattleSession) {
  const admissions: Array<{ unit: BattleUnitState; tile: GridPos; entrance: BattleEntranceZone }> = [];
  let occupied: Set<string> | undefined;

  for (const unit of session.units) {
    if (!unit.waitingToEnter || !unit.alive || unit.retreated || unit.count <= 0) continue;
    const entrance = session.entrances.find(e => e.id === unit.entranceId);
    if (!entrance) continue;
    occupied ??= buildOccupiedSet(session);
    const tile = findFreeTileInEntrance(session, entrance, occupied);
    if (!tile) continue;

    occupied.add(posKey(tile));
    admissions.push({ unit, tile, entrance });
  }
  return admissions;
}

function admitWaitingEntrants(session: CityBattleSession): BattleTurnEvent[] {
  const events: BattleTurnEvent[] = [];
  for (const { unit, tile, entrance } of planAdmissions(session)) {
    unit.pos = tile;
    unit.waitingToEnter = false;
    unit.justEntered = true;
    unit.enteredOnRound = session.round;
    session.totalAttackerInitial += unit.initialCount;

    events.push({
      round: session.round,
      actorUid: unit.uid,
      actorName: unit.name,
      side: unit.side,
      action: 'enter',
      to: { ...tile },
      message: `${unit.name} 自 ${entrance.label} 正式入场并编入第 ${session.round} 大回合全局敏捷序列`,
    });
  }

  return events;
}

/** 仅在真正换轮时调用。同步推进和主线程提交 Worker 增量都从原位名册取起点。 */
export function beginLiveRound(session: CityBattleSession): void {
  session.events = session.recentEvents = [];
  if (session.m1) delete session.m1.idleTrials;
  const start: NonNullable<CityBattleSession['liveStart']> = [];
  session.units.forEach((u, index) => {
    if (!u.alive || u.retreated || u.waitingToEnter || u.count <= 0) return;
    const shield = u.buffs.reduce((n, f) => n + (f.shieldHp ?? 0), 0);
    start.push({ index, ...u.pos, count:u.count, capacity:u.stats.capacity, ...(shield > 0 && { shield }), starved:u.starved,
      stunned:u.buffs.some(f => f.stunned), effectiveMove:getUnitEffectiveMove(u), range:getUnitEffectiveRange(u) });
  });
  session.liveStart = start;
}

/**
 * 大回合初始化（Round Start）：
 * 1. round += 1
 * 2. 吸纳入口待命区的新增援部队补入空位
 * 3. 将敌我全部在场存活部队混排进单一全局敏捷行动序列（turnQueue），置 turnCursor = 0
 */
export function beginBattleRound(session: CityBattleSession): BattleTurnEvent[] {
  if (session.status !== 'ongoing') return [];
  if (session.roundPhase === 'acting') return [];

  if (session.m3Rules) beginLiveRound(session);
  session.round += 1;
  const admitEvents = admitWaitingEntrants(session);

  const activeUnits = session.units
    .filter((u) => u.alive && !u.retreated && !u.waitingToEnter && u.count > 0);

  session.turnQueue = turnOrder(session,activeUnits,session.round);
  session.turnCursor = 0;
  session.roundPhase = 'acting';
  session.activeUnitUid = session.turnQueue[0] ?? null;

  appendEvents(session, admitEvents);
  if (!session.m3Rules && session.round === 1 && (session.m1 || !session.replayFrames?.length)) {
    captureBattleReplayFrame(session, 0);
  }
  return admitEvents;
}

function pickConfusedTarget(
  session: CityBattleSession,
  actor: BattleUnitState
): BattleUnitState | null {
  const sameSide = session.units
    .filter(
      (u) =>
        u.uid !== actor.uid &&
        u.side === actor.side &&
        u.alive &&
        !u.retreated &&
        !u.waitingToEnter &&
        u.count > 0
    )
    .sort((a, b) => {
      const da = chebyshevDist(actor.pos, a.pos);
      const db = chebyshevDist(actor.pos, b.pos);
      return da !== db ? da - db : compareUid(a, b);
    });
  if (sameSide.length > 0 && chebyshevDist(actor.pos, sameSide[0].pos) <= getUnitEffectiveRange(actor)) {
    return sameSide[0];
  }
  return selectTarget(session, actor);
}

function clearShields(unit: BattleUnitState) {
  for (const buff of unit.buffs) delete buff.shieldHp;
}

function checkImmediateBattleOutcome(session: CityBattleSession): void {
  if (session.status !== 'ongoing') return;
  const defenderRemaining = countSideTroops(session, 'defender');
  const attackerRemaining = countSideTroops(session, 'attacker', true);

  if (defenderRemaining <= 0 && (session.m3Rules || !session.m1 || attackerRemaining > 0)) {
    session.status = 'attacker_win';
  } else if (attackerRemaining <= 0) {
    session.status = 'defender_win';
  }
  if (session.m3Rules && session.status !== 'ongoing') session.units.forEach(clearShields);
}

function findNextAliveQueueIndex(
  session: CityBattleSession,
  unitByUid: Map<string, BattleUnitState>,
  startIndex: number
): number {
  for (let i = startIndex; i < session.turnQueue.length; i++) {
    const u = unitByUid.get(session.turnQueue[i]);
    if (u && u.alive && !u.retreated && !u.waitingToEnter && u.count > 0) {
      return i;
    }
  }
  return session.turnQueue.length;
}

/** 大回合收尾（Round End）：结算灼烧/中毒/玄武再生与 Buff 回合衰减，并判定胜负/回合上限 */
function endBattleRound(session: CityBattleSession, rng: SeededRNG, rules?: BattleRules): BattleTurnEvent[] {
  const endEvents = processRoundEndStatuses(session);
  rules?.endRound?.(endEvents);
  for (const unit of session.units) unit.justEntered = false;
  recomputeSessionTotals(session);
  session.rngState = rng.getState();
  session.roundPhase = 'idle';
  session.turnCursor = session.turnQueue.length;
  session.activeUnitUid = null;

  checkImmediateBattleOutcome(session);
  const trialExhausted = session.secretRealmId && !session.units.some(u =>
    u.side === 'attacker' && u.alive && !u.retreated &&
    u.grainRemaining >= grainPerRound(u.count, u.troopTypeId, u.stats.battleGrainReducePct));
  if (session.status === 'ongoing' && (trialExhausted || (!rules && session.round >= MAX_BATTLE_ROUNDS))) {
    session.status = 'defender_win';
  }

  appendEvents(session, endEvents);
  if (!session.m3Rules) captureBattleReplayFrame(session, session.round);
  return endEvents;
}

function performAction(session: CityBattleSession, unit: BattleUnitState, rng: SeededRNG, rules?: BattleRules) {
  rules?.startAction?.(unit);
  // 3. 实时扫描当前存活敌军并锁定目标
  const silenced = unit.buffs.some((b) => b.silenced);
  const confused = unit.buffs.some((b) => b.confused);
  const unitEvents: BattleTurnEvent[] = [];

  const target = confused ? pickConfusedTarget(session, unit) : selectTarget(session, unit);
  if (target) {
    unit.lockedTargetUid = target.uid;

    // 4. 移动至射程或原地交火
    const path: GridPos[] | undefined = session.m1 ? [] : undefined;
    const nextPos = planUnitMove(session, unit, target, path);
    const moved = !samePos(nextPos, unit.pos);
    if (moved) {
      const from = { ...unit.pos };
      unit.pos = { ...nextPos };
      if (path) rules?.onMove?.(unit, path.length - 1);
      unitEvents.push({
        round: session.round,
        actorUid: unit.uid,
        actorName: unit.name,
        side: unit.side,
        action: 'move',
        ...(path && { path, targetUids: [target.uid] }),
        from,
        to: { ...nextPos },
        message: `${unit.name} 移至 (${nextPos.col},${nextPos.row})`,
      });
    }

    const dist = chebyshevDist(unit.pos, target.pos);
    const effectiveRange = getUnitEffectiveRange(unit);
    const skill = unit.stats.skillId ? SKILLS[unit.stats.skillId] : undefined;
    const isActiveSkill = Boolean(skill && skill.kind === 'active' && isSkillUsableByUnit(unit));
    const tier = isActiveSkill && skill ? skill.tiers[unit.stats.promotionTier] : undefined;
    const isSupportSkill = Boolean(tier && (tier.damageKind === 'heal' || tier.damageKind === 'buff'));
    const actorMods = getBuffStatMods(unit);

    let castedSkill = false;
    // 未中或无正权目标时不伪造技能施放；诊断随本次普通行动持久化。
    const trial: Pick<BattleTurnEvent, 'procChance' | 'attemptedSkill' | 'targetDraw'> = {};
    if (
      !silenced &&
      !confused &&
      isActiveSkill &&
      skill &&
      tier &&
      (isSupportSkill || dist <= getUnitSkillRange(unit))
    ) {
      const primaryStat = getStatValue(unit, skill.primaryStat);
      const effectiveSkillLevel = unit.stats.skillLevel ?? unit.stats.promotionTier + 1;
      const procChance = calculateSkillProcChance(
        (session.m3Rules?.[`skill.${unit.stats.m4Hero?.skill.id ?? skill.id}.proc`] ?? skill.baseProcChance) / 100,
        primaryStat,
        effectiveSkillLevel,
        unit.stats.skillProcBonusPct + actorMods.skillProcModPct, session.m3Rules,
      );
      if (unit.stats.m4Hero) {
        trial.procChance = procChance;
        trial.attemptedSkill = unit.stats.m4Hero.skill.name;
      }
      if (rng.chance(procChance)) {
        const anchor = isSupportSkill ? selectBestAllySkillAnchor(session, unit) : target.pos;
        const skillEvents = resolveSkillCast(session, unit, anchor, rng, rules, moved, trial);
        if (skillEvents.length > 0) {
          unitEvents.push(...skillEvents);
          castedSkill = true;
        }
      }
    }

    // 治疗可在敌人尚远时尝试；未发动且无普攻时也须保留本次判定。
    if (!castedSkill && trial.attemptedSkill && dist > effectiveRange) {
      const move = unitEvents.find(e => e.action === 'move');
      if (move) Object.assign(move, trial);
      else if (session.m1) {
        const idle = session.m1.idleTrials ??= [];
        idle.push({ round: session.round, actorUid: unit.uid, actorName: unit.name, ...trial });
        if (idle.length > 5) idle.shift();
      }
    }
    // 5. 普攻即时结算（未施放主动技且在实时最大射程内）
    if (!castedSkill && dist <= effectiveRange) {
      if (checkPassiveDodge(target, rng, session.m3Rules)) {
        unitEvents.push({
          round: session.round,
          actorUid: unit.uid,
          actorName: unit.name,
          side: unit.side,
          action: 'dodge',
          ...trial,
          targetUids: [target.uid],
          targetPositions: [{ ...target.pos }],
          isDodge: true,
          message: `${target.name} 闪避了 ${unit.name} 的攻击！`,
        });
      } else {
        const { damage, isCrit, isPierce } = basicDamage(session, unit, target, rng);
        const { counter, applied } = resolveDirectDamage(
          unit, target, damage, rng, session.round, rules, 'attack', moved, 1,
        );
        const attack: BattleTurnEvent = {
          round: session.round,
          actorUid: unit.uid,
          actorName: unit.name,
          side: unit.side,
          action: 'attack',
          ...trial,
          targetUids: [target.uid],
          targetPositions: [{ ...target.pos }],
          damage: applied.damage,
          killed: applied.lostTroops,
          isCrit,
          isPierce,
          message: `${unit.name} 攻击 ${target.name}，造成 ${applied.damage} 伤害（斩杀 ${applied.lostTroops}）${isCrit ? '【暴击】' : ''}${isPierce ? '【破击】' : ''}`,
        };
        unitEvents.push(attack);
        rules?.directHit(unit, target, applied, unitEvents, attack);
        if (applied.destroyed) {
          unitEvents.push({
            round: session.round,
            actorUid: target.uid,
            actorName: target.name,
            side: target.side,
            action: 'destroy',
            targetPositions: [{ ...target.pos }],
            message: `${target.name} 兵力归零，部队溃散！`,
          });
        }

        if (counter.triggered && counter.counterEvent) {
          unitEvents.push(counter.counterEvent);
          if (counter.attackerDestroyed) {
            unitEvents.push({
              round: session.round,
              actorUid: unit.uid,
              actorName: unit.name,
              side: unit.side,
              action: 'destroy',
              targetPositions: [{ ...unit.pos }],
              message: `${unit.name} 在反击中溃散！`,
            });
          }
        }
      }
    }
  }

  return unitEvents;
}

/**
 * 单步逐次执行（Sequential Unit Step）：
 * 按全局敏捷行动序列指针 0 → N-1 每次仅执行 1 支有效部队，并将伤害、阵亡、眩晕、闪避、反击立即写回战场状态。
 * 若前序高敏部队已击杀或打晕后续部队，轮到该部队时立即跳过无法出手。
 */
export function stepCityBattleUnit(
  session: CityBattleSession,
  rng: SeededRNG,
  rules?: BattleRules,
): BattleTurnEvent[] {
  if (session.status !== 'ongoing') return [];

  const stepEvents: BattleTurnEvent[] = [];

  if (session.roundPhase === 'idle') {
    stepEvents.push(...beginBattleRound(session));
  }

  const unitByUid = new Map<string, BattleUnitState>();
  for (const u of session.units) {
    unitByUid.set(u.uid, u);
  }

  const nextIdx = findNextAliveQueueIndex(session, unitByUid, session.turnCursor);
  if (nextIdx >= session.turnQueue.length) {
    stepEvents.push(...endBattleRound(session, rng, rules));
    return stepEvents;
  }

  const unit = unitByUid.get(session.turnQueue[nextIdx])!;
  session.activeUnitUid = unit.uid;
  // 全局补给在行动位（含受控）结算。首警不消费行动、控制状态或随机数。
  const supply = unit.side === 'attacker' ? rules?.supply(unit) : undefined;
  if (supply === 'pause') {
    session.turnCursor = nextIdx;
    return stepEvents;
  }
  session.turnCursor = nextIdx + 1;
  if (supply === 'act' || supply === 'hold') unit.starved = false;

  // 1. 眩晕检定：若被本回合前序高敏部队（或上回合）打晕，清除眩晕并跳过本次行动
  const stunned = unit.buffs.some((b) => b.stunned);
  if (stunned) {
    unit.buffs = unit.buffs.filter(b => !b.stunned || (session.m3Rules && --b.turnsRemaining > 0));
    const stunEvt: BattleTurnEvent = {
      round: session.round,
      actorUid: unit.uid,
      actorName: unit.name,
      side: unit.side,
      action: 'stun',
      targetUids: [unit.uid],
      targetPositions: [{ ...unit.pos }],
      message: `${unit.name} 处于眩晕状态，本回合跳过行动`,
    };
    stepEvents.push(stunEvt);
    appendEvents(session, [stunEvt]);
  }

  // 2. 无全局规则时，仍只在未受控时检查随军粮。
  let shortage = typeof supply === 'object' ? supply : null;
  if (!rules && !stunned && unit.side === 'attacker') {
    const perRound = grainPerRound(unit.count, unit.troopTypeId, unit.stats.battleGrainReducePct);
    if (unit.grainRemaining < perRound) {
      shortage = { need: perRound, available: unit.grainRemaining };
    } else {
      unit.grainRemaining -= perRound;
      unit.starved = false;
    }
  }
  if (shortage) {
    if (!unit.starved) session.starvedCount += 1;
    unit.starved = true;
    const starveEvt: BattleTurnEvent = {
      round: session.round,
      actorUid: unit.uid,
      actorName: unit.name,
      side: unit.side,
      action: 'starve',
      targetUids: [unit.uid],
      targetPositions: [{ ...unit.pos }],
      message: `${unit.name} 剩余粮草不足 1 回合（需 ${shortage.need}，余 ${Math.floor(shortage.available)}），进入断粮状态跳过行动`,
    };
    stepEvents.push(starveEvt);
    appendEvents(session, [starveEvt]);
  }
  if (stunned || shortage || supply === 'hold') {
    session.rngState = rng.getState();
    if (findNextAliveQueueIndex(session, unitByUid, session.turnCursor) >= session.turnQueue.length) {
      stepEvents.push(...endBattleRound(session, rng, rules));
    }
    return stepEvents;
  }

  const unitEvents = performAction(session, unit, rng, rules);
  const pursue = rules?.finishAction?.(unit, unitEvents, false);
  // 写入时按当前格固化事件来源；不能等追击移动后再回填前一次行动及其衍生。
  appendEvents(session, unitEvents);
  stepEvents.push(...unitEvents);
  if (pursue) {
    // 追击只重复正常索敌与行动；不推进敏捷序、不重新扣粮、不清轮状态。
    const extra = performAction(session, unit, rng, rules);
    rules?.finishAction?.(unit, extra, true);
    appendEvents(session, extra);
    stepEvents.push(...extra);
  }

  recomputeSessionTotals(session);
  session.rngState = rng.getState();

  // 6. 即时胜负判定（高敏先手全歼时立刻结束本场战役）
  checkImmediateBattleOutcome(session);
  if (session.status !== 'ongoing') {
    session.roundPhase = 'idle';
    session.activeUnitUid = null;
    if (!session.m3Rules) captureBattleReplayFrame(session, Math.max(1, session.round));
    return stepEvents;
  }

  // 7. 若本大回合剩余序列已无存活在场部队，执行大回合收尾（DOT + Buff 衰减）
  const remainingIdx = findNextAliveQueueIndex(session, unitByUid, session.turnCursor);
  if (remainingIdx >= session.turnQueue.length) {
    stepEvents.push(...endBattleRound(session, rng, rules));
  }

  return stepEvents;
}

/**
 * 推进完成 1 个完整大回合（内部严格按全局敏捷序列逐次调用 stepCityBattleUnit，直至本大回合收尾或战局分晓）。
 */
export function stepCityBattleRound(
  session: CityBattleSession,
  rng: SeededRNG
): BattleTurnEvent[] {
  if (session.status !== 'ongoing') return [];

  const roundEvents: BattleTurnEvent[] = [];
  if (session.roundPhase === 'idle') {
    roundEvents.push(...beginBattleRound(session));
  }

  let guard = 0;
  const maxSteps = Math.max(16, session.turnQueue.length + 4);
  while (session.status === 'ongoing' && session.roundPhase === 'acting' && guard < maxSteps) {
    roundEvents.push(...stepCityBattleUnit(session, rng));
    guard += 1;
  }

  return roundEvents;
}

/** 撤退单支战场部队，保留其当前剩余兵力 */
export function retreatBattleUnit(session: CityBattleSession, uid: string): BattleUnitState | null {
  const unit = session.units.find((u) => u.uid === uid);
  if (!unit || !unit.alive || unit.retreated) return null;

  if (session.m3Rules) {
    clearShields(unit);
    unit.count=Math.min(unit.count,unit.stats.capacity??unit.maxCount);
  }
  unit.retreated = true;
  unit.justEntered = false;
  unit.lockedTargetUid = null;

  appendEvents(session, [
    {
      round: session.round,
      actorUid: unit.uid,
      actorName: unit.name,
      side: unit.side,
      action: 'retreat',
      from: unit.waitingToEnter ? undefined : { ...unit.pos },
      message: `${unit.name} ${unit.waitingToEnter ? '退出入口队列' : '撤出战场'}（保留 ${returnable(unit)} 兵力）`,
    },
  ]);

  recomputeSessionTotals(session);

  if (session.status === 'ongoing' && unit.side === 'attacker') {
    if (countSideTroops(session, 'attacker', true) <= 0) {
      session.status = 'defender_win';
      if (session.m3Rules) for(const target of session.units) {
        target.buffs=[];
        target.count=Math.min(target.count,target.stats.capacity??target.maxCount);
      }
      session.roundPhase = 'idle';
      session.activeUnitUid = null;
    }
    if (!session.m3Rules) {
      if (session.m1) captureBattleReplayFrame(session, session.round);
      else if (session.status === 'defender_win') captureBattleReplayFrame(session, Math.max(1, session.round));
    }
  }

  return unit;
}

/** 撤退全部存活且未撤退的攻方部队 */
export function retreatAllAttackers(session: CityBattleSession): BattleUnitState[] {
  const targets = session.units.filter((u) => u.side === 'attacker' && u.alive && !u.retreated);
  const out: BattleUnitState[] = [];
  for (const unit of targets) {
    const res = retreatBattleUnit(session, unit.uid);
    if (res) out.push(res);
  }
  return out;
}

/** 全自动快速结算至战斗结束或达到指定回合上限 */
export function autoFinishBattle(
  session: CityBattleSession,
  rng: SeededRNG,
  maxRounds = MAX_BATTLE_ROUNDS
): BattleTurnEvent[] {
  const allEvents: BattleTurnEvent[] = [];
  let ran = 0;
  while (session.status === 'ongoing' && ran < maxRounds) {
    const evts = stepCityBattleRound(session, rng);
    allEvents.push(...evts);
    ran += 1;
  }
  return allEvents;
}

/**
 * 构建战斗结束时的「最后一回合结束」完整战场状态快照（供野城情报持久化与回看）。
 */
export function buildLastBattleSnapshot(
  session: CityBattleSession,
  recordedDay: number
): CityBattleSnapshot {
  const survivingDefenders: SnapshotMonsterUnit[] = session.units
    .filter((u) => u.side === 'defender' && u.alive && !u.retreated && u.count > 0)
    .sort(compareUid)
    .map((u) => ({
      uid: u.uid,
      garrisonTeamId: u.garrisonTeamId ?? u.uid.replace(/^def_/, ''),
      name: u.stats.name,
      level: u.stats.level,
      troopTypeId: u.troopTypeId,
      category: u.category,
      tier: u.tier,
      pos: { ...u.pos },
      remainingCount: u.count,
      maxCount: u.maxCount,
      stats: {
        bravery: u.stats.bravery,
        toughness: u.stats.toughness,
        agility: u.stats.agility,
      },
    }));

  const totalRemainingTroops = survivingDefenders.reduce((sum, d) => sum + d.remainingCount, 0);
  const atkUnits = session.units.filter((u) => u.side === 'attacker');
  const allRetreated =
    session.status === 'defender_win' &&
    atkUnits.length > 0 &&
    atkUnits.some((u) => u.retreated) &&
    atkUnits.every((u) => u.retreated || !u.alive);

  const outcome: CityBattleSnapshot['outcome'] =
    session.status === 'attacker_win'
      ? 'attacker_win'
      : allRetreated
        ? 'retreated'
        : 'defender_win';

  return {
    cityId: session.cityId,
    cityName: session.cityName,
    biome: session.biome,
    cols: session.cols,
    rows: session.rows,
    cityDefenseBonusPct: session.cityDefenseBonusPct,
    recordedDay,
    totalRounds: session.round,
    outcome,
    entrances: session.entrances.map((e) => ({
      ...e,
      tiles: e.tiles.map((t) => ({ ...t })),
    })),
    survivingDefenders,
    totalRemainingTroops,
  };
}

/**
 * 构建战报汇总（woundedRatePct 为小数制，如 0.35 = 35%，封顶 0.75）。
 */
export function buildCityBattleReport(
  session: CityBattleSession,
  day: number,
  woundedRatePct: number
): BattleReportSummary {
  recomputeSessionTotals(session);

  const participants = session.units.filter(u => !u.waitingToEnter);
  const atkUnits = participants.filter((u) => u.side === 'attacker');
  const defUnits = participants.filter((u) => u.side === 'defender');

  const attackerInitial = atkUnits.reduce((sum, u) => sum + u.initialCount, 0);
  const defenderInitial = defUnits.reduce((sum, u) => sum + u.initialCount, 0);
  const attackerLost = session.totalAttackerLost;
  const defenderLost = session.totalDefenderKilled;
  const clampedWoundedRate = clamp(woundedRatePct, 0, 0.75);
  const attackerWounded = Math.min(attackerLost, Math.round(attackerLost * clampedWoundedRate));
  session.totalAttackerWounded = attackerWounded;

  const retreatedCount = atkUnits.filter((u) => u.retreated).length;
  const victory = session.status === 'attacker_win';

  const unitStats = participants
    .slice()
    .sort((a, b) => {
      if (a.side !== b.side) return a.side === 'attacker' ? -1 : 1;
      if (b.totalKills !== a.totalKills) return b.totalKills - a.totalKills;
      return compareUid(a, b);
    })
    .map((u) => ({
      uid: u.uid,
      ...(session.m3Rules && u.side === 'attacker' && {
        generalId: u.generalId,
        capacity: u.stats.capacity ?? u.maxCount,
      }),
      side: u.side,
      name: u.name,
      category: u.category,
      tier: u.tier,
      initialCount: u.initialCount,
      remainingCount: u.recruits ? returnable(u) : u.count,
      damageDealt: u.totalDamageDealt,
      damageTaken: u.totalDamageTaken,
      kills: u.totalKills,
      starved: u.starved,
      retreated: u.retreated,
    }));

  const highlights: string[] = [];
  highlights.push(
    victory
      ? `历时 ${session.round} 回合攻克 ${session.cityName}`
      : `激战 ${session.round} 回合后未能攻克 ${session.cityName}`
  );
  const mvp = atkUnits.slice().sort((a, b) => b.totalDamageDealt - a.totalDamageDealt)[0];
  if (mvp && mvp.totalDamageDealt > 0) {
    highlights.push(`输出 MVP：${mvp.name}（伤害 ${mvp.totalDamageDealt}，斩杀 ${mvp.totalKills}）`);
  }
  const skillCount = session.m1?.skillCount ?? (session.m3Rules ? 0 : session.events.filter(
    (e) => e.action === 'skill' || e.action === 'heal' || e.action === 'buff'
  ).length);
  if (skillCount > 0) {
    highlights.push(`累计施放绝技 ${skillCount} 次`);
  }
  if (session.starvedCount > 0) {
    highlights.push(`攻方累计出现断粮 ${session.starvedCount} 队次`);
  }
  if (session.m1?.timeout) {
    highlights.push(`会战超时，攻方累计撤退 ${retreatedCount} 队`);
  } else if (retreatedCount > 0) {
    highlights.push(`攻方主动撤退 ${retreatedCount} 队`);
  }

  const replay =
    !session.m3Rules && session.replayFrames && session.replayFrames.length > 0
      ? {
          ...(session.m1?.idleTrials && { idleTrials: session.m1.idleTrials.slice() }),
          cols: session.cols,
          rows: session.rows,
          isLuoyang: session.isLuoyang,
          cityDefenseBonusPct: session.cityDefenseBonusPct,
          entrances: session.entrances.map((e) => ({
            ...e,
            tiles: e.tiles.map((t) => ({ ...t })),
          })),
          frames: session.replayFrames.map((f) => ({
            ...f,
            units: f.units.map((u) => ({ ...u })),
            events: f.events.map((ev) => ({ ...ev })),
          })),
        }
      : undefined;

  return {
    id: `rpt_${session.id}`,
    day,
    title: `${session.cityName}会战${victory ? '胜利' : '失利'}`,
    cityId: session.cityId,
    victory,
    rounds: session.round,
    attackerTeams: atkUnits.length,
    defenderTeams: defUnits.length,
    attackerInitial,
    attackerLost,
    attackerWounded,
    defenderInitial,
    defenderLost,
    starvedCount: session.starvedCount,
    retreatedCount,
    unitStats,
    highlights,
    ...(!session.m3Rules && { replay }),
  };
}

export function restoreBattleRng(session: CityBattleSession): SeededRNG {
  return SeededRNG.fromState(session.rngState);
}

/** 统计指定阵营当前存活且未撤退的总兵力 */
export function countSideTroops(
  session: CityBattleSession,
  side: BattleSide,
  includeWaitingEntrants = false
): number {
  let total = 0;
  for (const u of session.units) {
    if (u.side !== side || !u.alive || u.retreated || u.count <= 0) continue;
    if (!includeWaitingEntrants && u.waitingToEnter) continue;
    total += u.count;
  }
  return total;
}
