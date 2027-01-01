import type {
  AscensionLevelConfig,
  BeastAffinity,
  BiomeId,
  BuildingId,
  CityNodeKind,
  CourtOfficeId,
  DestinyId,
  EquipQuality,
  EquipSlot,
  FamousAffixId,
  FourStats,
  GemType,
  GeneralClass,
  GeneralQuality,
  GovernorPolicyId,
  HeadquartersCampId,
  HeadquartersTechId,
  MapSizeId,
  MetaTalentId,
  ResourceBundle,
  SecretRealmId,
  SkillId,
  TargetPreference,
  TechId,
  TroopTypeId,
} from './config';
import type { BattleReportSummary, CityBattleSession, CityBattleSnapshot } from './combat';

export type ClockSpeed = 0 | 1 | 2 | 4 | 8;

export interface AutoPauseSettings {
  onArrivalBattle: boolean;
  onTechUnlock: boolean;
  onFamousCapture: boolean;
  onWarehouseFull: boolean;
}

/** 野城守军的 1 支纯数值野怪队伍（大网格战场占 1 格，无任何武将技能） */
export interface GarrisonTeamState {
  /** §16 该队历次结算已计入经验的实损兵数；吸血不返还额度。 */
  xpSpent?: number;
  elite?: '必中' | '破防' | '铁壁' | '反击';
  powerMultiplier?: number;
  id: string;
  monsterName: string;
  monsterLevel: number;
  troopTypeId: TroopTypeId;
  count: number;
  maxCount: number;
  stats: {
    bravery: number;
    toughness: number;
    agility: number;
  };
  critBonusPct?: number;
  pierceBonusPct?: number;
  skillId: null;
}

export interface CityState {
  id: string;
  name: string;
  kind: CityNodeKind;
  ring: 0 | 1 | 2 | 3;
  biome: BiomeId;
  zoneIndex: number; // -1 for capital/inner/luoyang, 0..passCount-1 for outer zones
  x: number; // 0..1000 map coords
  y: number; // 0..1000 map coords
  owner: 'player' | 'neutral';
  tier: number; // 0 for player capital, 1..10 for neutral
  production: {
    forestPct: number; // e.g. 125
    fertilityPct: number;
    orePct: number;
    tempFertilityBonusPct: number; // 0..30 from irrigation
  };
  domestic: {
    stability: number; // 0..1000
    traffic: number; // 0..1000
    defense: number; // 0..1000
  };
  governorGeneralId: string | null;
  governorPolicy: GovernorPolicyId | null;
  /** 城防防御加成（%）：野城直接转化为守军整体防御加成，已方城池由城防属性决定 */
  cityDefenseBonusPct: number;
  /** 野城守军队伍（纯数值野怪，占领后清空） */
  garrisonUnits: GarrisonTeamState[];
  /** 最近一次交战结束时留存的「最后一回合结束」战场快照；未出兵过的野城恒为 null */
  lastBattleSnapshot: CityBattleSnapshot | null;
  /** 城池军粮仓：驻守在此的所有武将部队出征携粮直接从此扣除 */
  grainStock: number;
  famousAffixId?: FamousAffixId;
  wildGeneralId?: string;
  revealed: boolean;
  firstCleared: boolean;
  fiefId: string | null;
  hasBattleAlert?: boolean;
  zoneAffixes?: string[];
}

export interface RoadEdge {
  id: string;
  from: string;
  to: string;
  baseDistance: number; // 基础行军天数参考 2..5
  isPassGate?: boolean;
}

export interface SecretRealmNodeState {
  trialGeneralId?: string;
  attempts?: number;
  rewardText?: string;
  id: SecretRealmId;
  name: string;
  adjacentCityId: string;
  x: number;
  y: number;
  tier: number;
  unlocked: boolean;
  remainingHighDrops: number;
  clearedCount: number;
}

export interface FiefPlot {
  index: number; // 0..23
  status: 'fixed' | 'open' | 'wasteland';
  buildingId: BuildingId | null;
  level: number;
  wastelandOrder?: number; // 1..6
}

export interface BuildQueueItem {
  id: string;
  plotIndex: number;
  buildingId: BuildingId;
  targetLevel: number;
  remainingDays: number;
  totalDays: number;
}

export interface RecruitQueueItem {
  id: string;
  troopTypeId: TroopTypeId;
  remainingCount: number;
  totalCount: number;
  progressFraction: number;
}

export interface TechQueueItem {
  techId: TechId;
  targetLevel: number;
  remainingDays: number;
  totalDays: number;
}

export interface FiefState {
  id: string;
  cityId: string;
  name: string;
  plots: FiefPlot[];
  buildQueue: BuildQueueItem[];
  autoBuildTemplate: BuildingId[];
  recruitQueue: RecruitQueueItem[];
  /** 兵营征兵点（新兵）实时存量，上限 = 该封地兵营 10 日产出 */
  recruitPoints: number;
  reserveTroops: Partial<Record<TroopTypeId, number>>;
  woundedTroops: Partial<Record<TroopTypeId, number>>;
}

export interface EquipAffix {
  key: string;
  label: string;
  value: number;
  isPercent: boolean;
}

export interface GemItem {
  id: string;
  type: GemType;
  level: number; // 1..10
  count: number;
}

export interface EquipmentInstance {
  locked?: boolean;
  id: string;
  name: string;
  slot: EquipSlot;
  quality: EquipQuality;
  levelReq: 1 | 10 | 20 | 30 | 40;
  enhanceLevel: number;
  baseAtk: number;
  baseDef: number;
  baseHp: number;
  primaryStatBonus: Partial<FourStats & { leadership: number }>;
  affixes: EquipAffix[];
  openSockets: number; // 1..4
  maxSockets: number; // 1..4
  socketedGems: Array<{ type: GemType; level: number } | null>;
  setAffinity?: BeastAffinity;
  equippedByGeneralId: string | null;
  isReincarnated?: boolean;
  /** 累计实际消耗的金刚砂（用于分解按 70% 精确返还，防止高折扣套利） */
  spentEmery?: number;
}

/** 出征前丹药（整场会战生效） */
export interface GeneralPills {
  power: boolean; // 巨力丸：物攻 +15%
  defense: boolean; // 强固丸：防御 +15%
  vitality: boolean; // 补体丸：临时带兵上限 +10%
}

export interface GeneralState {
  stars?: number;
  id: string;
  templateId: string;
  name: string;
  quality: GeneralQuality;
  canPromotePurple?: boolean;
  awakenedPurple?: boolean;
  generalClass: GeneralClass;
  affinity: BeastAffinity;
  level: number;
  exp: number;
  leadership: number;
  stats: FourStats;
  /** 四维洗髓分配权重（之和=1） */
  washWeights: FourStats;
  pendingWashStats: FourStats | null;
  promotionTier: 0 | 1 | 2;
  skillId: SkillId;
  skillLevel: number;
  /** M1.5：1 名武将 = 1 种主力兵种（1~4 级步/骑/弓） */
  troopTypeId: TroopTypeId | null;
  troopCount: number;
  /** 随军携粮回合数（0 ~ 25，技法所​屏粮技法满级 35） */
  carriedGrainTurns: number;
  targetPreference: TargetPreference;
  pills: GeneralPills;
  equipmentIds: Record<EquipSlot, string | null>;
  fiefId: string | null;
  currentCityId: string;
  injuryDaysRemaining: number; // 0=健康, >0=重伤修养中(10日)
  status: 'idle' | 'marching' | 'battling' | 'in_realm' | 'injured';
  reincarnationStars: number; // 0..5
  bonusReincarnationPoints: number; // 待自由分配点数
  battlesFought: number;
}

export interface TavernCandidate {
  id: string;
  templateId: string;
  name: string;
  quality: GeneralQuality;
  generalClass: GeneralClass;
  leadership: number;
  costCopper: number;
  costGold: number;
}

export interface PrisonerRecord {
  id: string;
  templateId: string;
  name: string;
  quality: GeneralQuality;
  capturedCityId: string;
  recruitCostCopper: number;
  recruitChancePct: number;
}

export type ArmyMission = 'attack' | 'transfer';

export interface ArmyMarchState {
  id: string;
  generalId: string;
  mission: ArmyMission;
  fromCityId: string;
  targetCityId: string;
  /** 进入目标城池的最后一段道路的邻城（用于精确映射战场进场路口） */
  entryNeighborCityId: string;
  path: string[]; // 含起点与终点
  currentEdgeIdx: number;
  edgeProgressDays: number;
  edgeTotalDays: number;
  status: 'marching' | 'in_battle';
  x: number;
  y: number;
  /** 随军携带的总军粮（已从出发城市军粮仓扣除） */
  carriedGrain: number;
  carriedGrainTurns: number;
}

/** 运粮队：沿路网从后方城池向前线城池运送军粮 */
export interface GrainConvoyState {
  id: string;
  fromCityId: string;
  toCityId: string;
  amount: number;
  path: string[];
  currentEdgeIdx: number;
  edgeProgressDays: number;
  edgeTotalDays: number;
  x: number;
  y: number;
}

/** 自动定期运粮路线 */
export interface AutoGrainRouteState {
  id: string;
  fromCityId: string;
  toCityId: string;
  intervalDays: number;
  /** 每次运送出发城现存军粮的百分比（1~100） */
  sendPct: number;
  nextDispatchDay: number;
  enabled: boolean;
}

/** 大本营军府（四大营 + 技法所） */
export interface HeadquartersState {
  unlocked: boolean;
  camps: Record<HeadquartersCampId, number>;
  techniques: Record<HeadquartersTechId, number>;
  /** 技法所累计已消费的军功分（计入历史总功勋，避免研习技法拖慢爵位晋升） */
  spentMilitaryScore?: number;
}

export interface InventoryItems {
  darkIron: number;
  protectionTickets: number;
  souls: number;
  emery: number; // 金刚砂
  crystals: {
    white: number;
    green: number;
    blue: number;
    purple: number;
  };
  classBook1: number;
  classBook2: number;
  awakenScroll: number;
  marrowPill: number;
  socketLow: number;
  socketMid: number;
  socketHigh: number;
  /** 紫装升阶图纸（将 Lv.20/30 紫装无损升阶至 Lv.40） */
  upgradeBlueprint: number;
  /** 战前丹药库存（巨力丸 / 强固丸 / 补体丸） */
  battlePills: {
    power: number;
    defense: number;
    vitality: number;
  };
  relocateCard: number;
  recruitToken: number;
  reincarnatePill: number;
  reincarnateTalisman: number;
  expBooks: number;
}

export interface ReincarnatedGeneralRecord {
  id: string;
  templateId: string;
  name: string;
  quality: GeneralQuality;
  generalClass: GeneralClass;
  affinity: BeastAffinity;
  leadership: number;
  skillId: SkillId;
  reincarnationStars: number;
  unspentStarPoints: number;
  allocatedPoints: FourStats;
}

export interface ChronicleEntry {
  cycle: number;
  ascensionLevel: number;
  mapSize: MapSizeId;
  seed: string;
  destinyId: DestinyId;
  daysUsed: number;
  citiesCaptured: number;
  totalCities: number;
  famousCaptured: number;
  dynastyPointsEarned: number;
  completedAtIso: string;
}

export interface MetaProfile {
  version: number;
  dynastyPoints: number;
  unlockedAscension: number; // 1..10
  totalCyclesCompleted: number;
  talents: Record<MetaTalentId, number>;
  vaultGold: number;
  vaultGenerals: ReincarnatedGeneralRecord[];
  vaultEquipment: EquipmentInstance[];
  vaultGems: GemItem[];
  chronicle: ChronicleEntry[];
}

export interface WorldEventLog {
  cityId?: string;
  fromCityId?: string;
  generalId?: string;
  reportId?: string;
  realmId?: SecretRealmId;
  equipId?: string;
  sourceEquipId?: string;
  id: string;
  day: number;
  kind: 'info' | 'battle' | 'build' | 'tech' | 'capture' | 'warning' | 'season' | 'reincarnation';
  message: string;
}

export interface CampaignVault {
  generals: Record<string, GeneralState>;
  equipment: Record<string, EquipmentInstance>;
  gems: GemItem[];
  cards: Record<string, number>;
  qualifications: string[];
}

export type MysteryItem = 'protectionTickets' | 'emery' | 'socketHigh' | 'classBook2' | 'awakenScroll' | 'recruitToken';

export interface MysteryShop {
  batch: number;
  offers: Array<{ item: MysteryItem; sold: boolean }>;
}

export interface GameState {
  mysteryShop: MysteryShop;
  /** 已付过启用资格的休整将，按实例而非模板编号索引。 */
  resting: Record<string, GeneralState>;
  /** M5.0 原图没有倾向，纵深由已有路网求得。 */
  mapTendency?: '紧凑' | '均衡' | '纵深';
  mapDepth?: number;
  freeExp: number;
  cards: Record<string, number>;
  qualifications: string[];
  benched: Record<string, GeneralState>;
  vault: CampaignVault;
  baseline: CampaignVault;
  choosingVault: boolean;
  version: number;
  campaignId: string;
  seed: string;
  rngState: number;
  mapSize: MapSizeId;
  destinyId: DestinyId;
  ascensionLevel: number;
  phase: 'active' | 'luoyang_conquered' | 'reincarnating';
  dayFloat: number; // 连续游戏日 (Day 1 = 0.0 -> 1.0)
  day: number; // 1-indexed current day
  quarter: number; // 1-indexed
  year: number; // 1-indexed
  clockSpeed: ClockSpeed;
  lastNonZeroSpeed: 1 | 2 | 4 | 8;
  autoPause: AutoPauseSettings;
  resources: ResourceBundle;
  gold: number;
  developmentScore: number;
  militaryScore: number;
  nobilityRank: number; // 1..8
  cities: Record<string, CityState>;
  roads: RoadEdge[];
  secretRealms: Record<SecretRealmId, SecretRealmNodeState>;
  fiefs: Record<string, FiefState>;
  techs: Record<TechId, number>;
  activeTechQueue: TechQueueItem | null;
  court: Partial<Record<CourtOfficeId, string>>; // office -> generalId
  generals: Record<string, GeneralState>;
  armies: Record<string, ArmyMarchState>;
  /** 多座城池可同时处于大网格会战中（后台自动演算） */
  activeBattles: Record<string, CityBattleSession>;
  /** 玩家当前正在观战的城池（null = 不观战，后台照常演算） */
  watchingBattleCityId: string | null;
  grainConvoys: Record<string, GrainConvoyState>;
  autoGrainRoutes: AutoGrainRouteState[];
  headquarters: HeadquartersState;
  tavern: TavernCandidate[];
  prisoners: PrisonerRecord[];
  equipment: Record<string, EquipmentInstance>;
  gems: GemItem[];
  items: InventoryItems;
  reports: BattleReportSummary[];
  logs: WorldEventLog[];
  // 解封进度旗标（跨周目防割草）
  unsealedFlags: {
    innerCityCaptured: boolean;
    passCaptured: boolean;
    famousCaptured: boolean;
    luoyangCaptured: boolean;
  };
  luoyangCapturedDay: number | null;
  activeAutoPauseAlert: {
    reason: string;
    message: string;
    cityId?: string;
  } | null;
  /** 本周目已从轮回库提取的名将与装备计数 */
  extractedVaultGeneralIds: string[];
  extractedVaultEquipIds: string[];
  /** 当前周目生效的局外永久霸业天赋等级快照 */
  activeMetaTalents?: Record<MetaTalentId, number>;
  totalBattlesWon: number;
  totalBattlesLost: number;
}
