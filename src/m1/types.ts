import type { BattleReportSummary, CityBattleSession, SkillContributions, SkillGrowth } from '../types/combat';
import type { EquipSlot as LegacyEquipSlot, FourStats, TargetPreference, TroopTypeId } from '../types/config';
import type { GeneralState, RoadEdge } from '../types/state';
import type { CampaignCity } from './worldMap';
import type { StrategyState } from './strategy';
import type { Values } from './params';
import type { Roster } from './roster';
import type { TavernState } from './tavern';

/** 王朝 V2 的 boots 始终为饰品，鞋子独立追加，不扩展共享引擎的四槽。 */
export type EquipSlot = LegacyEquipSlot | 'shoes';

/** @deprecated 仅供历史调用签名，战局不保存。 */
export type Preparation = { heroes: string[]; items: LegacyEquipSlot[] };
export type Receipt = { cities: number };

export interface Wallet {
  gold: number;
  troops: number;
  grain: number;
}

export interface Order {
  hero: string;
  /** 家侧原路的己城 ID；仅单入口允许省略。 */
  from?: string;
  troop: TroopTypeId;
  count: number;
  lockedCap?: number;
  wall?: boolean;
  preference?: TargetPreference;
}

/** @deprecated 仅供历史测试类型检查；新局不生成此记录。 */
export interface March {
  id: string;
  from: string;
  to: string;
  days: number;
  total: number;
  natural?: number;
  /** 调将下令时锁定的逐段终点和耗时，首段从 from 出发。 */
  route?: { to: string; days: number }[];
  order: Order;
  transfer: boolean;
}

/** 五维和带兵上限平加；Pct 与概率按百分点，特殊效果为 1/0。 */
export interface GearMods extends FourStats {
  leadership?: number;
  braveryPct?: number;
  intellectPct?: number;
  toughnessPct?: number;
  agilityPct?: number;
  leadershipPct?: number;
  crit?: number;
  dodge?: number;
  hit?: number;
  drain?: number;
  riposte?: number;
  pierce?: number;
  critDamage?: number;
  reflect?: number;
  pursuit?: number;
  cleave?: number;
  blood?: number;
  frenzy?: number;
  breaker?: number;
  chain?: number;
  insight?: number;
  thorns?: number;
  capacity: number;
  grain: number;
  basic: number;
  guard: number;
  multi: number;
  moved: number;
  still: number;
  first: number;
  counter: number;
  spoils: number;
  heal: number;
  ration: number;
}

export interface Affix {
  key: keyof GearMods;
  value: number;
}

export type Gem = { key: string; level: number };

export interface Gear {
  id: string;
  h?: number;
  sockets?: (Gem | null)[];
  locked?: boolean;
  source?: string;
  soldGold?: number;
  slot: EquipSlot;
  name: string;
  city: string;
  material: number;
  quality: number;
  base: Affix;
  normal: Affix[];
  special: Affix[];
}

export interface Line extends SkillContributions {
  hero: string;
  healed?: number;
  actions?: number;
  decay?: number;
  drained?: number;
  skillStage?: number;
  troop: TroopTypeId;
  sent: number;
  lost: number;
  kills: number;
  damage: number;
  xp: number;
  before: number;
  after: number;
  grain: number;
  reflected: number;
  seized: number;
  converted: number;
  effects?: string[];
}

export interface Report {
  id: string;
  city: string;
  day: number;
  rounds: number;
  result: 'win' | 'loss' | 'retreat' | 'timeout';
  lines: Line[];
  reward: Wallet | null;
  drops: Gear[];
  goals?: string[];
  killGold?: number;
  firstGold?: number;
  supply?: number;
  sharedXP?: number;
  autoGold?: number;
  destroyed?: number;
  gems?: (Gem & { count: number })[];
  tickets?: number;
  startedDay?: number;
  reinforcements?: number;
  remainingTeams?: number;
  strategyLog?: string[];
  strategyGranted?: boolean;
  /** 本战实际新增的待选次数；旧布尔记录不按当前规则回算。 */
  strategyGrantCount?: number;
  /** 本战期间全局兑换流水（有符号差额，非战利品）。 */
  exchanges: Wallet[];
  summary: BattleReportSummary;
  /** 只保存精英说明用到的开战参数。 */
  eliteRules?: Pick<Values, 'guard.eliteMult' | 'guard.ironMult' | 'combat.eliteCounter'>;
}

export interface Alert {
  city: string;
  uid: string;
  need: number;
}

export type CampaignHero = Omit<GeneralState, 'quality' | 'equipmentIds'> & {
  equipmentIds: Record<EquipSlot, string | null>;
  skillGrowth?: SkillGrowth;
  /** 只记实际扣过的升级经验，不含 exp 中尚未消耗的余量。 */
  levelXP: number;
  /** 只记已穿且锁定的部位，与装备自身的锁售无关。 */
  slotLocks?: Partial<Record<EquipSlot, true>>;
};
export type Dismissal = Pick<CampaignHero, 'level' | 'levelXP' | 'exp'>;

export interface Campaign {
  runId: string;
  cycle: number;
  /** 历次世界的普通城首破总数，不含当前地图。 */
  clearedBefore: number;
  cyclePending: boolean;
  sharedXP?: number;
  market?: import('./market').Market;
  goals?: string[];
  view?: import('./battleView').ViewPrefs;
  receipt?: Receipt;
  trialPlan?: import('./rules').Scheme;
  seed: string;
  rng: number;
  day: number;
  wallet: Wallet;
  roster: Roster;
  tavern: TavernState;
  strategy: StrategyState;
  rules: Values;
  trial?: string;
  heroes: Record<string, CampaignHero>;
  /** 武将页和全员配装共用的在册个体顺序；未调序时沿用 heroes 的键序。 */
  heroOrder?: string[];
  /** 跨周目按获得顺序保留全部编号，含已解雇个体。 */
  hired: string[];
  /** 只保留解雇时的经验凭据，绝不在恢复或换图时重新入账。 */
  dismissed: Record<string, Dismissal>;
  gear: Gear[];
  cities: Record<string, CampaignCity>;
  roads: RoadEdge[];
  /** 全局出征序号，跨周目递增。 */
  marchSerial?: number;
  /** @deprecated 仅供历史测试类型检查，始终为空。 */
  marches: March[];
  battles: Record<string, CityBattleSession & { exchangeStart?: number }>;
  reports: Report[];
  exchanges: Wallet[];
  alert: Alert | null;
  outcome: null | 'victory' | 'defeat' | 'abandon';
  abandoned: string[];
}
