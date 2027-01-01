import type {} from './combat';
import type { GemType } from './config';
import type { InventoryItems } from './state';

/** 下标与原文逐条对应，保留旧战报的纯文本结构。不靠名称猜测实例。 */
export type DropLink =
  | { kind: 'equipment'; equipId: string }
  | { kind: 'gems'; gemType: GemType; gemLevel: number }
  | { kind: 'items'; item: keyof InventoryItems };
export type DropLinks = Record<number, DropLink>;

export interface GeneralMerit {
  generalId: string;
  name: string;
  kills: number;
  damage: number;
  exp: number;
  overflow: number;
}

export interface TeamSpoils {
  uid: string;
  name: string;
  initialCount: number;
  maxCount: number;
  q: number;
  defeated: boolean;
  drops: string[];
  dropLinks?: DropLinks;
}

/** 保留领取时的战绩和物品名称，回放与读档不重掷、不依赖当前背包。 */
export interface BattleRewards {
  tier: number;
  generals: GeneralMerit[];
  teams: TeamSpoils[];
  firstClear?: string[];
  firstClearLinks?: DropLinks;
}

declare module './combat' {
  interface BattleReportSummary {
    /** 参战单位 uid 对应的本局武将实例。 */
    participants?: Record<string, string>;
    rewards?: BattleRewards;
  }
}
