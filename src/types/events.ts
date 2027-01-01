import type {
  BuildingId,
  CourtOfficeId,
  EquipSlot,
  FourStats,
  GemType,
  GovernorPolicyId,
  HeadquartersCampId,
  HeadquartersTechId,
  ResourceType,
  SecretRealmId,
  TargetPreference,
  TechId,
  TroopTypeId,
} from './config';
import type {
  ArmyMission,
  AutoPauseSettings,
  ClockSpeed,
  GeneralPills,
  MetaProfile,
} from './state';

export type AutoPauseReason =
  | 'BATTLE_ARRIVAL'
  | 'TECH_UNLOCK'
  | 'FAMOUS_CAPTURE'
  | 'WAREHOUSE_FULL'
  | 'LUOYANG_CONQUERED';

export interface EngineStepResult {
  autoPaused: boolean;
  pauseReason?: AutoPauseReason;
  pauseMessage?: string;
  pauseCityId?: string;
  dayAdvanced: boolean;
  quarterAdvanced: boolean;
  newEventsCount: number;
}

export interface ActionResult<T = void> {
  ok: boolean;
  error?: string;
  data?: T;
}

export type GameCommand =
  | { type: 'SET_SPEED'; speed: ClockSpeed }
  | { type: 'UPDATE_AUTO_PAUSE'; settings: Partial<AutoPauseSettings> }
  | { type: 'DISMISS_ALERT' }
  | { type: 'CREATE_FIEF'; cityId: string }
  | { type: 'BUILD_OR_UPGRADE'; fiefId: string; plotIndex: number; buildingId: BuildingId }
  | { type: 'OPEN_WASTELAND'; fiefId: string; plotIndex: number }
  | { type: 'SET_AUTO_BUILD_TEMPLATE'; fiefId: string; template: BuildingId[] }
  | { type: 'RECRUIT_TROOPS'; fiefId: string; troopTypeId: TroopTypeId; count: number }
  | { type: 'RESEARCH_TECH'; techId: TechId }
  | { type: 'EXCHANGE_RESOURCE'; from: ResourceType; to: ResourceType; amount: number }
  | { type: 'RELOCATE_FIEF'; fiefId: string; targetCityId: string; confirmDiscardReserve?: boolean }
  | { type: 'AUTO_ASSIGN_RESERVE'; fiefId: string }
  | { type: 'REFRESH_TAVERN'; useGold?: boolean }
  | { type: 'RECRUIT_FROM_TAVERN'; candidateId: string }
  | { type: 'RECRUIT_PRISONER'; prisonerId: string }
  /** 1 将选定 1 种主力兵种并从所在封地预备兵拨入 */
  | { type: 'ASSIGN_GENERAL_TROOP'; generalId: string; troopTypeId: TroopTypeId | null; count: number }
  | { type: 'AUTO_FILL_GENERAL'; generalId: string; preferTroop?: TroopTypeId }
  | {
      type: 'SET_GENERAL_CONFIG';
      generalId: string;
      carriedGrainTurns?: number;
      targetPreference?: TargetPreference;
      pills?: Partial<GeneralPills>;
    }
  | { type: 'SET_GOVERNOR'; cityId: string; generalId: string | null; policy: GovernorPolicyId | null }
  | { type: 'SET_COURT_OFFICE'; officeId: CourtOfficeId; generalId: string | null }
  /** 无队伍数上限：attack = 出征攻城；transfer = 调兵驻防 */
  | {
      type: 'DISPATCH_ARMY';
      generalId: string;
      targetCityId: string;
      mission: ArmyMission;
      carriedGrainTurns?: number;
    }
  | { type: 'RECALL_ARMY'; armyId: string }
  /** 国库拨粮入城池军粮仓 */
  | { type: 'DEPOSIT_CITY_GRAIN'; cityId: string; amount: number }
  | { type: 'DISPATCH_GRAIN_CONVOY'; fromCityId: string; toCityId: string; amount: number }
  | {
      type: 'SET_AUTO_GRAIN_ROUTE';
      fromCityId: string;
      toCityId: string;
      intervalDays: number;
      sendPct: number;
    }
  | { type: 'DELETE_AUTO_GRAIN_ROUTE'; routeId: string }
  | { type: 'OPEN_BATTLE_WATCH'; cityId: string }
  | { type: 'CLOSE_BATTLE_WATCH' }
  | { type: 'RETREAT_BATTLE_UNIT'; cityId: string; unitUid: string }
  | { type: 'RETREAT_ALL_BATTLE_UNITS'; cityId: string }
  | { type: 'ENTER_SECRET_REALM'; realmId: SecretRealmId; generalIds: string[] }
  | { type: 'EQUIP_ITEM'; generalId: string; equipId: string }
  | { type: 'UNEQUIP_SLOT'; generalId: string; slot: EquipSlot }
  | { type: 'ENHANCE_EQUIP'; equipId: string }
  | { type: 'DECOMPOSE_EQUIP'; equipId: string }
  | { type: 'UPGRADE_EQUIP_LEVEL'; equipId: string }
  | { type: 'OPEN_EQUIP_SOCKET'; equipId: string }
  | { type: 'SOCKET_GEM'; equipId: string; socketIndex: number; gemType: GemType; gemLevel: number }
  | { type: 'UNSOCKET_GEM'; equipId: string; socketIndex: number }
  | { type: 'MERGE_GEMS'; gemType: GemType; level: number; all?: boolean }
  /** M2 武将深度养成、战前丹药炼制与名医治愈 */
  | { type: 'USE_EXP_BOOK'; generalId: string; count?: number }
  | { type: 'HEAL_INJURED_GENERAL'; generalId: string }
  | { type: 'WASH_GENERAL_STATS'; generalId: string }
  | { type: 'COMMIT_WASH_STATS'; generalId: string; accept: boolean }
  | { type: 'PROMOTE_GENERAL_CLASS'; generalId: string }
  | { type: 'AWAKEN_BLUE_GENERAL'; generalId: string }
  | { type: 'BREW_BATTLE_PILL'; pill: keyof GeneralPills; count?: number }
  /** M2 大本营军府 */
  | { type: 'UPGRADE_HQ_CAMP'; campId: HeadquartersCampId }
  | { type: 'UPGRADE_HQ_TECH'; techId: HeadquartersTechId }
  /** M3 轮回宝石防误毁与分阶段解封宝库提取 */
  | { type: 'STRIP_NON_KEPT_GEMS'; keepEquipIds: string[] }
  | {
      type: 'EXTRACT_VAULT_GENERAL';
      vaultGeneralId: string;
      allocatedPoints?: FourStats;
      meta: MetaProfile;
    }
  | { type: 'EXTRACT_VAULT_EQUIP'; vaultEquipId: string; meta: MetaProfile };
