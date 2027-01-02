import type { Values } from '../m1/params';
import type { HeroDef } from '../m1/roster';
import type { GearMods } from '../m1/types';
import type {
  BeastAffinity,
  BiomeId,
  GeneralClass,
  SecretRealmId,
  SkillId,
  TargetPreference,
  TroopCategory,
  TroopTier,
  TroopTypeId,
} from './config';

/** M1.5：标准城战大网格 24 列 × 16 行；洛阳终极会战 32 × 22 */
export const STANDARD_GRID_COLS = 24;
export const STANDARD_GRID_ROWS = 16;
export const LUOYANG_GRID_COLS = 32;
export const LUOYANG_GRID_ROWS = 22;
/** 每 0.25 游戏日（1× 速度约 0.75 秒）自动推进 1 个战斗回合 */
export const BATTLE_ROUND_DAYS = 0.25;
/** 战场进场路口宽度（格） */
export const ENTRANCE_WIDTH = 3;
/** 战斗回合数安全上限（防止死循环；超时判攻方失败） */
export const MAX_BATTLE_ROUNDS = 400;

export interface GridPos {
  col: number;
  row: number;
}

export type BattleSide = 'attacker' | 'defender';

export type EntranceEdge = 'north' | 'south' | 'west' | 'east';

/** 战场边缘 3 格宽方向进场路口；一对一映射大地图上目标城池的一条相连道路 */
export interface BattleEntranceZone {
  /** 通用方向路口标识，如 west_1 / east_1 / south_1 / north_1 */
  id: string;
  label: string;
  /** 该路口对应的相连邻城 */
  fromCityId: string;
  fromCityName: string;
  edge: EntranceEdge;
  tiles: GridPos[];
}

export interface ActiveBuff {
  /** 技能盾按技能标识合并；战终盾不参与轮末倒计时。 */
  shieldSkill?: string;
  untilEnd?: boolean;
  /** 毒与火共用施放序号，按来源部队区分。 */
  poisonOrder?: number;
  sourceForce?: number;
  id: string;
  name: string;
  kind: 'buff' | 'debuff';
  turnsRemaining: number;
  atkModPct?: number;
  damageModPct?: number;
  defModPct?: number;
  dodgeModPct?: number;
  critModPct?: number;
  skillProcModPct?: number;
  shieldHp?: number;
  stunned?: boolean;
  silenced?: boolean;
  confused?: boolean;
  burnRatio?: number;
  burnIgnoreDefPct?: number;
  poisonPct?: number;
  /** 持续伤害来自战场队伍而非模板；阵亡、撤离、读档后仍按 uid 归属。 */
  sourceUid?: string;
  sourceAtk?: number;
  moveMod?: number;
  rangeMod?: number;
}

export type SkillGrowth = { points: number; remainder: number };

/** 部队所属武将的战斗属性快照（含科技/装备/大本营/天命/名城等预聚合加成，小数制：0.22 = +22%） */
export interface BattleGeneralSnapshot {
  skillGrowth?: SkillGrowth;
  /** 锁定成长属性的非技能平加总量与百分比，避免用取整后的面板反推。 */
  growthInput?: { flat: number; percent: number };
  baseline?: number;
  arrivedDay?: number;
  capacity?: number;
  m4Hero?: HeroDef;
  id: string;
  templateId: string;
  name: string;
  level: number;
  promotionTier: 0 | 1 | 2;
  generalClass: GeneralClass;
  affinity: BeastAffinity;
  leadership: number;
  bravery: number;
  toughness: number;
  intellect: number;
  agility: number;
  initiativePct?: number;
  /** 玩家和试炼名将共用技能；大地图野城纯数值野怪恒为 null */
  skillId: SkillId | null;
  skillLevel?: number;
  atkBonusPct: number;
  /** 普攻使用物攻面板；谋略、混伤和技能专属加成按本次出手取值。 */
  strategyAtkBonusPct?: number;
  skillAtkBonusPct?: number;
  /** 主动技能直伤加成，区别于技能攻击面板，不改变破防计算。 */
  skillDmgBonusPct?: number;
  critDmgBonusPct?: number;
  ignoreDefPct?: number;
  defBonusPct: number;
  hpBonusPct: number;
  flatAtk: number;
  flatDef: number;
  flatHp: number;
  bonusDmgPerTroopPower: number;
  critChancePct: number;
  pierceChancePct: number;
  dodgeChancePct: number;
  skillProcBonusPct: number;
  dmgReducePct: number;
  strategyReducePct?: number;
  archerCritBonusPct: number;
  strategyIgnoreDefPct: number;
  firstTurnDmgPct: number;
  postSkillCritPct: number;
  killHealPct: number;
  frontlineRegenPct: number;
  counterDmgBonusPct: number;
  counterChanceBonusPct?: number;
  /** 战场每回合耗粮总减免（小数：流水营 + 大司农 + 名城 + 坐骑） */
  battleGrainReducePct: number;
  isFirstBattle?: boolean;
  hasSet4Affinity?: BeastAffinity;
  /** 装备/坐骑/词缀提供的实时战场移动格修正 */
  moveBonus?: number;
  /** 装备/坐骑/词缀提供的实时最大射程修正 */
  rangeBonus?: number;
}

/** 大网格战场上的 1 支武将部队（占 1 格） */
export interface BattleUnitState {
  action79?: Record<string, number>;
  /** 本次入场实际获得的技能补兵，不包括治疗和吸血。 */
  recruits?: number;
  elite?: '必中' | '破防' | '铁壁' | '反击';
  /** 各队军略状态随战斗读档；有轮次的状态不跨轮。 */
  tactics?: {
    /** null 表示本轮首次受损已记录且窗口已消费。 */
    legacySource?: string | null;
    halfShield?: true;
    gearPursuit?: { round: number; uses: number };
    casts?: { round: number; uses: number; total: number };
    firstBasicRound?: number;
    moved?: boolean;
    firstSkill?: boolean;
    moveRound?: number;
    pursued?: number;
    hitRound?: number;
    rangedHit?: boolean;
    emergency?: boolean;
    losses?: number;
    aided?: boolean;
    inspired?: boolean;
    attackers?: { round: number; ids: string[] };
    assist?: { round: number; uid: string };
    broken?: { round: number; uid: string };
  };
  uid: string;
  side: BattleSide;
  armyId?: string;
  /** 守城纯数值野怪对应的 CityState.garrisonUnits 条目 ID */
  garrisonTeamId?: string;
  generalId: string;
  templateId: string;
  name: string;
  troopTypeId: TroopTypeId;
  category: TroopCategory;
  tier: TroopTier;
  pos: GridPos;
  count: number;
  maxCount: number;
  initialCount: number;
  singleHp: number;
  baseAtk: number;
  baseDef: number;
  gridMove: number;
  gridRange: number;
  initiativeFlat?: number;
  basicRangeBonus?: number;
  firstMoveBonus?: number;
  /** 单兵每回合耗粮系数（含兵种表值，未乘减免） */
  battleGrainPerTroop: number;
  /** 剩余随军粮草（单位：粮食点） */
  grainRemaining: number;
  /** 断粮状态：剩余粮草 < 1 回合时跳过移动、普攻与主动技能 */
  starved: boolean;
  /** 实际入场回合；-1 尚未进场，0 初始守军，1 起为攻方实际落位回合。 */
  enteredOnRound: number;
  justEntered: boolean;
  /** 当前大回合进行中抵达边缘路口、或单路口 3 格占满等待下一大回合补入的入口外待命标记 */
  waitingToEnter?: boolean;
  targetPreference: TargetPreference;
  entranceId?: string;
  originCityId?: string;
  alive: boolean;
  retreated: boolean;
  buffs: ActiveBuff[];
  stats: BattleGeneralSnapshot;
  totalDamageDealt: number;
  totalDamageTaken: number;
  totalKills: number;
  /** §16 守军入战前已计入经验的兵数，本场另计 totalDamageTaken。 */
  xpSpentBefore?: number;
  /** 攻方本场可计经验的实杀，战绩和补给仍按 totalKills。 */
  xpKills?: number;
  /** 当前锁定的目标 uid（仅用于观战展示） */
  lockedTargetUid: string | null;
}

export interface BattleTargetResult extends Pick<ActiveBuff, 'stunned' | 'atkModPct' | 'defModPct' | 'shieldHp'> {
  critLayers?: number;
  absorbed?: number;
  dodged?: boolean;
  blocked?: boolean;
  uid: string;
  damage?: number;
  killed?: number;
  healed?: number;
}

export interface BattleTurnEvent {
  /** 本伤害段因永久统帅提升实际补入的兵数。 */
  recruits?: number;
  extra?: number;
  pursuit?: boolean;
  drained?: number;
  decay?: number;
  reflected?: boolean;
  areaSide?: number;
  derived?: boolean;
  destroyed?: number;
  /** 抽选前有效名单及实际抽序（先于闪避）；实况诊断不重掷。 */
  targetDraw?: { pool: { slot: number; uid: string; weight: number }[]; picks: number[] };
  procChance?: number;
  attemptedSkill?: string;
  round: number;
  actorUid: string;
  actorName: string;
  side: BattleSide;
  action:
    | 'enter'
    | 'move'
    | 'attack'
    | 'skill'
    | 'counter'
    | 'dodge'
    | 'dot'
    | 'heal'
    | 'buff'
    | 'stun'
    | 'starve'
    | 'destroy'
    | 'retreat';
  /** 实际走过的正交格（含起终点），非直线插值。 */
  path?: GridPos[];
  from?: GridPos;
  to?: GridPos;
  targetUids?: string[];
  targetPositions?: GridPos[];
  /** 技能作用的中心格与范围（用于画布绘制 3×3 / 5×5 特效） */
  areaCenter?: GridPos;
  areaRadius?: number;
  /** 可标记专属反击、附技等的真实武将技来源，不等于一次主动施放。 */
  skillId?: SkillId;
  skillName?: string;
  damage?: number;
  killed?: number;
  healed?: number;
  seized?: number;
  converted?: number;
  /** 逐目标实际结果，顺序对应 targetUids；不能将范围总量重复记给每队。 */
  targetResults?: BattleTargetResult[];
  isCrit?: boolean;
  isPierce?: boolean;
  isDodge?: boolean;
  message: string;
}

/** 可选规则在推进时传入，不写入存档。未指定时沿用 M0 随军粮。 */
export interface BattleRules {
  values?: Values;
  supply(unit: BattleUnitState): 'pause' | 'act' | 'hold' | { need: number; available: number };
  counterWhenStarved?: boolean;
  startAction?(unit: BattleUnitState): void;
  onMove?(unit: BattleUnitState, distance: number): void;
  finishAction?(unit: BattleUnitState, events: BattleTurnEvent[], pursuit: boolean): boolean;
  endRound?(events: BattleTurnEvent[]): void;
  /** 仅用于判定多目标装备；复用已掷出的直伤，不写战绩或触发反应。 */
  previewSkill?(source: BattleUnitState, target: BattleUnitState, raw: number, moved: boolean, multi: boolean): number;
  directDamage?(source: BattleUnitState, target: BattleUnitState, damage: number,
    kind: 'attack' | 'skill', moved: boolean, hits: number): number;
  counterDamage?(unit: BattleUnitState, damage: number, target: BattleUnitState): number;
  healing?(caster: BattleUnitState, ally: BattleUnitState, missing: number, percent: number): number;
  /** 仅普攻、主动技直伤在实际扣血后逐目标回调，不递归处理反击或持续伤害。 */
  directHit(source: BattleUnitState, target: BattleUnitState, hit: { damage: number; lostTroops: number },
    events: BattleTurnEvent[], gains: Pick<BattleTurnEvent, 'seized' | 'converted'>, kind?: 'attack' | 'skill'): void;
}

export interface SkillContributions {
  /** 旧战不写，新战无成长也写 0。 */
  growthPoints?: number;
  growthLoss?: number;
  recruits?: number;
  segments?: number;
  pursuits?: number;
}

export interface BattleContributions extends SkillContributions {
  healed?: number;
  actions?: number;
  decay?: number;
  drained?: number;
  skillStage?: number;
  grain: number;
  seized: number;
  reflected: number;
  converted: number;
  wall: boolean;
  effects: string[];
}

/** 无移动、无普攻时没有可附带判定的动作。仅留概率诊断，不伪造回放动作。 */
export type IdleSkillTrial = Pick<BattleTurnEvent, 'actorUid' | 'actorName' | 'round' | 'attemptedSkill' | 'procChance'>;

/** 单城池大网格全自动会战实例（100% 自动演算，战中禁止任何手动走格/放技） */
export interface CityBattleSession {
  /** 已单独归队的批次 uid；同一个体可能已再次出征。 */
  released?: string[];
  /** 战斗开始时一次复制，含后来入场的增援。M0 无此快照。 */
  m3Rules?: Values;
  m3Chosen?: string[];
  /** M1 实际入场及增援按队记录；暂停和继续共用原 turnQueue、turnCursor。 */
  m1?: {
    dotOrder79?: number;
    fires79?: Record<string, {
      sourceUid: string; name: string; cell: number; order: number;
      sourceAtk: number; sourceForce: number; turnsRemaining: number;
    }>;
    warned: boolean;
    skillCount?: number;
    idleTrials?: IdleSkillTrial[];
    timeout?: boolean;
    pending: { city: string; uid: string; need: number } | null;
    units: Record<string, BattleContributions & {
      mods: GearMods;
      firstHitTaken?: boolean;
      directKills: number;
    }>;
  };
  id: string;
  cityId: string;
  cityName: string;
  /** 若为演义秘境会战，标识对应的秘境节点 ID */
  secretRealmId?: SecretRealmId;
  biome: BiomeId;
  isLuoyang: boolean;
  cols: number;
  rows: number;
  /** 城池防御加成（%），直接转化为守军整体防御加成 */
  cityDefenseBonusPct: number;
  round: number;
  /** 当前大回合执行阶段：idle=回合尚未开始/已结束，acting=正在按全局敏捷序列逐次执行 */
  roundPhase: 'idle' | 'acting';
  /** 当前大回合敌我混排的全局敏捷行动序列（uid 列表） */
  turnQueue: string[];
  /** 当前大回合逐次执行指针（0 .. turnQueue.length） */
  turnCursor: number;
  /** 当前/最近一次行动的部队 uid（用于观战序列条与棋盘高亮） */
  activeUnitUid: string | null;
  /** 世界时钟累积到下一次战斗回合的游戏日数 */
  roundAccumulatorDays: number;
  entrances: BattleEntranceZone[];
  units: BattleUnitState[];
  status: 'ongoing' | 'attacker_win' | 'defender_win';
  rngState: number;
  /** V2 仅当前轮。名册只追加，按序号保留动作开始前会变化的显示值。 */
  liveStart?: Array<GridPos & {
    index: number; count: number; capacity?: number; shield?: number; starved: boolean; stunned: boolean;
    effectiveMove: number; range: number;
  }>;
  /** V2 的两个入口引用同一份当轮实况；断粮继续时不换轮。 */
  events: BattleTurnEvent[];
  recentEvents: BattleTurnEvent[];
  /** 仅旧版引擎。 */
  replayFrames?: BattleReplayFrame[];
  startedDay: number;
  totalAttackerInitial: number;
  totalDefenderInitial: number;
  totalAttackerLost: number;
  totalAttackerWounded: number;
  totalDefenderKilled: number;
  starvedCount: number;
}

/** 末回合战场快照中的单支残余纯数值野怪 */
export interface SnapshotMonsterUnit {
  uid: string;
  garrisonTeamId: string;
  name: string;
  level: number;
  troopTypeId: TroopTypeId;
  category: TroopCategory;
  tier: TroopTier;
  pos: GridPos;
  remainingCount: number;
  maxCount: number;
  stats: {
    bravery: number;
    toughness: number;
    agility: number;
  };
}

/** 野城最近一次交战「最后一回合结束时」的完整战场状态快照 */
export interface CityBattleSnapshot {
  cityId: string;
  cityName: string;
  biome: BiomeId;
  cols: number;
  rows: number;
  cityDefenseBonusPct: number;
  recordedDay: number;
  totalRounds: number;
  outcome: 'attacker_win' | 'defender_win' | 'retreated';
  entrances: BattleEntranceZone[];
  survivingDefenders: SnapshotMonsterUnit[];
  totalRemainingTroops: number;
}

export interface BattleReportSummary {
  id: string;
  day: number;
  title: string;
  cityId: string;
  secretRealmId?: SecretRealmId;
  victory: boolean;
  rounds: number;
  attackerTeams: number;
  defenderTeams: number;
  attackerInitial: number;
  attackerLost: number;
  attackerWounded: number;
  defenderInitial: number;
  defenderLost: number;
  starvedCount: number;
  retreatedCount: number;
  unitStats: Array<{
    uid: string;
    /** M6 将领可能在两次轮末快照之间入场并阵亡。 */
    generalId?: string;
    capacity?: number;
    side: BattleSide;
    name: string;
    category: TroopCategory;
    tier: number;
    initialCount: number;
    remainingCount: number;
    damageDealt: number;
    damageTaken: number;
    kills: number;
    starved: boolean;
    retreated: boolean;
  }>;
  highlights: string[];
  /** 可选逐回合棋盘回放数据（最新 12 份战报自动保留，早期归档自动裁剪以控制存档体积） */
  replay?: BattleReportReplayData;
}

export interface BattleUnitToken {
  elite?: BattleUnitState['elite'];
  capacity?: number;
  uid: string;
  generalId?: string;
  wall?: boolean;
  range?: number;
  effectiveRange?: number;
  effectiveMove?: number;
  side: BattleSide;
  name: string;
  templateId?: string;
  category: TroopCategory;
  tier: number;
  col: number;
  row: number;
  count: number;
  maxCount: number;
  shield?: number;
  starved?: boolean;
  stunned?: boolean;
}

/** 旧版回放未写序号与行动者 ID。 */
export interface BattleDisplayEvent extends Omit<BattleTurnEvent, 'round' | 'actorUid'> {
  round?: number;
  actorUid?: string;
}

export type BattleReplayUnitToken = BattleUnitToken;
export type BattleReplayEvent = BattleDisplayEvent;

export interface BattleReplayFrame {
  /** 0 = 开战初始列阵帧；1..N = 第 R 大回合结算帧 */
  round: number;
  attackerTroops: number;
  defenderTroops: number;
  units: BattleReplayUnitToken[];
  events: BattleReplayEvent[];
}

export interface BattleReportReplayData {
  idleTrials?: IdleSkillTrial[];
  cols: number;
  rows: number;
  isLuoyang?: boolean;
  cityDefenseBonusPct: number;
  entrances: BattleEntranceZone[];
  frames: BattleReplayFrame[];
}
