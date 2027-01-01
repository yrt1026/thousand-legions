/**
 * M1.5 多城后勤、征兵点、战场耗粮、丹药与转职精通核心常量
 */

/** 开局国都初始征兵点 */
export const STARTER_RECRUIT_POINTS = 600;

/** 开局国都城池军粮仓初始囤粮 */
export const STARTER_CAPITAL_GRAIN = 15000;

/** 部队基础最大携粮回合上限（技法所「屯粮技法」满级可扩至 35） */
export const BASE_MAX_CARRIED_GRAIN_TURNS = 25;

/** 部队携粮回合硬上限 */
export const MAX_CARRIED_GRAIN_TURNS_CAP = 35;

/** 出征默认携粮回合数 */
export const DEFAULT_CARRIED_GRAIN_TURNS = 15;

/** 单栋兵营征兵点存储上限折算天数（等于 N 日产出量） */
export const RECRUIT_POINT_STORAGE_DAYS = 10;

/** 纯静态野城每日剩余守军恢复比例（6%） */
export const NEUTRAL_RECOVERY_PCT_PER_DAY = 0.06;

/** 基础伤兵转化率（%） */
export const WOUNDED_BASE_RATE_PCT = 30;

/** 伤兵转化率封顶上限（%） */
export const WOUNDED_RATE_CAP_PCT = 75;

/** 武将阵亡伤退休养天数 */
export const INJURY_DAYS = 10;

/** 运粮队基础速度系数 */
export const CONVOY_BASE_SPEED = 1.0;

/** 02 §四：城到城整条运粮路线的耗时范围，不是单段道路的时限。 */
export const CONVOY_MIN_DAYS = 1;
export const CONVOY_MAX_DAYS = 4;

/** 自动定期运粮路线最小间隔（游戏日） */
export const AUTO_GRAIN_ROUTE_MIN_INTERVAL_DAYS = 1;

/** 战前增益丹药：巨力丸（物攻 +15%） */
export const PILL_POWER_ATK_PCT = 15;

/** 战前增益丹药：强固丸（防御 +15%） */
export const PILL_DEFENSE_DEF_PCT = 15;

/** 战前增益丹药：补体丸（临时带兵上限 +10%） */
export const PILL_VITALITY_TROOPS_PCT = 10;

/** 职业精通攻防加成（%）：0转 +10% / 1转 +22% / 2转 +38% */
export const CAREER_MASTERY_BONUS_PCT = {
  0: 10,
  1: 22,
  2: 38,
} as const;

/** 单本兵法经验书提供的经验值 */
export const EXP_BOOK_VALUE = 15000;

/** 名医快速治愈重伤武将：每剩余休养日消耗的黄金 */
export const INJURY_HEAL_GOLD_PER_DAY = 2;

/** 军需丹房单颗战前丹药炼制消耗 */
export const BATTLE_PILL_BREW_COST = {
  copper: 1200,
  food: 600,
} as const;
