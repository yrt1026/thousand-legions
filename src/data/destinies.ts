import type { DestinyConfig, DestinyId } from '../types/config';

export const DESTINIES: Record<DestinyId, DestinyConfig> = {
  liang: {
    id: 'liang',
    name: '凉',
    title: '西凉铁骑流',
    description: '骑兵攻击 +15%，骑兵行军速度 +20%。起家必带 1 座 ≥140% 矿藏城。',
    starterSummary: '起家必带 ≥140% 矿藏城',
    buildAdvice: '速攻骑兵切后排、高机动闪击流',
    modifiers: {
      cavalryAtkPct: 15,
      cavalryMarchSpeedPct: 20,
    },
    starterGrant: {
      guaranteedMinMinePct: 140,
    },
  },
  yang: {
    id: 'yang',
    name: '扬',
    title: '江东弓财流',
    description: '弓兵攻击 +12%，民居铜钱产量 +25%。开局额外赠送 20,000 铜钱。',
    starterSummary: '开局赠 20,000 铜钱',
    buildAdvice: '弓兵远程轰炸、铜钱速拉满 20 级科技',
    modifiers: {
      archerAtkPct: 12,
      copperProdPct: 25,
    },
    starterGrant: {
      copper: 20000,
    },
  },
  yi: {
    id: 'yi',
    name: '益',
    title: '天府粮仓流',
    description: '农田产粮 +30%，全封地初始免费已开垦 2 格荒地。起家必带 1 座 ≥145% 肥沃城。',
    starterSummary: '全封地免费开垦 2 格荒地 · 起家必带 ≥145% 肥沃城',
    buildAdvice: '极致囤粮持久战、无限大军团压垮皇城',
    modifiers: {
      foodProdPct: 30,
      freeWastelandPlots: 2,
    },
    starterGrant: {
      guaranteedMinFertilityPct: 145,
    },
  },
  yu: {
    id: 'yu',
    name: '豫',
    title: '中原王道流',
    description: '书院科技研发提速 +25%，朝堂 13 内阁增益效果 +20%。开局直接解锁 4 个额外朝堂席位。',
    starterSummary: '开局解锁 4 个额外朝堂席位',
    buildAdvice: '科技碾压、4 级兵速成型流',
    modifiers: {
      techSpeedPct: 25,
      courtEffectPct: 20,
      extraCourtSlots: 4,
    },
    starterGrant: {},
  },
  yong: {
    id: 'yong',
    name: '雍',
    title: '关中重步流',
    description: '步兵防御 +18%，全封地兵营征兵点产出 +20%。初始赠 1 名蓝将步兵统领。',
    starterSummary: '初始赠 1 名蓝将步兵统领',
    buildAdvice: '稳健重步抗线、厚土营铁壁推图',
    modifiers: {
      infantryDefPct: 18,
      recruitPointProdPct: 20,
    },
    starterGrant: {
      bonusBlueInfantryGeneral: true,
    },
  },
  qing: {
    id: 'qing',
    name: '青',
    title: '齐鲁商贸流',
    description: '市场资源兑换零手续费（1:1 互通），仅首破黄金收益 +20%。市场初始 Lv.3。',
    starterSummary: '市场初始 Lv.3',
    buildAdvice: '资源零卡点、早期全荒地黄金开垦流',
    modifiers: {
      marketZeroFee: true,
      goldRewardPct: 20,
    },
    starterGrant: {
      marketInitialLevel: 3,
    },
  },
  xu: {
    id: 'xu',
    name: '徐',
    title: '淮泗招贤流',
    description: '酒馆蓝、紫将抽取权重翻倍后重新归一。开局赠 5 个招贤令。',
    starterSummary: '开局赠 5 个招贤令',
    buildAdvice: '收集党首选、速组豪华紫将全明星',
    modifiers: {
      tavernHighQualityMult: 2,
    },
    starterGrant: {
      recruitTokens: 5,
    },
  },
  you: {
    id: 'you',
    name: '幽',
    title: '燕云奇袭流',
    description: '全军敏捷 +8，首次交战暴击率 +10%，大本营疾风营成本 -20%。起家初始多 1,000 征兵点。',
    starterSummary: '起家初始多 1,000 征兵点',
    buildAdvice: '高敏先手秒杀、极限闪避貂蝉/吕布核',
    modifiers: {
      allAgilityFlat: 8,
      firstBattleCritPct: 10,
      windCampCostReducePct: 20,
    },
    starterGrant: {
      initialRecruitPoints: 1000,
    },
  },
  ning: {
    id: 'ning',
    name: '宁',
    title: '南中奇谋流',
    description: '武将主动技能触发概率 +6%，伤兵转化率 +15%。开局赠 10 个洗髓丹。',
    starterSummary: '开局赠 10 个洗髓丹',
    buildAdvice: '谋略技能洗地流（诸葛/周瑜/司马懿）',
    modifiers: {
      activeSkillProcBonus: 6,
      woundedRateBonus: 15,
    },
    starterGrant: {
      marrowPills: 10,
    },
  },
};

export const DESTINY_LIST: DestinyConfig[] = [
  DESTINIES.liang,
  DESTINIES.yang,
  DESTINIES.yi,
  DESTINIES.yu,
  DESTINIES.yong,
  DESTINIES.qing,
  DESTINIES.xu,
  DESTINIES.you,
  DESTINIES.ning,
];
