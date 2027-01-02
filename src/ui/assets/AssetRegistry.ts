/**
 * 王朝霸域 · 美术与音频资产注册表（严格映射 ASSET_SPEC.md）
 * V2 画像、地图以随包指纹资源优先，其余通过 /assets/manifest.json 解析：
 * - 清单内存在的资产：直接加载真实图片/音频
 * - 清单内缺失的资产：返回 null，绝不发起 404 请求，静默回退至程序化水墨暗金徽记与合成音效
 */

import type {
  BeastAffinity,
  BiomeId,
  BuildingId,
  CityNodeKind,
  EquipSlot,
  GemType,
  GeneralQuality,
  ResourceType,
  SecretRealmId,
  SkillId,
  TroopCategory,
} from '../../types/config';
import { portraitUrl } from '../../m1/portraitArt';

const cities = import.meta.glob<string>('../../m1/art/map/city_*.webp', {eager:true, query:'?url', import:'default'});

let manifestFiles: Record<string, string> = {};
let manifestLoaded = false;
let manifestPromise: Promise<void> | null = null;
const manifestListeners = new Set<() => void>();

export function subscribeAssetManifest(listener: () => void): () => void {
  manifestListeners.add(listener);
  return () => {
    manifestListeners.delete(listener);
  };
}

export function isAssetManifestLoaded(): boolean {
  return manifestLoaded;
}

/** 异步拉取 /assets/manifest.json（失败时静默保持空清单，零控制台红错） */
export function loadAssetManifest(): Promise<void> {
  if (manifestPromise) return manifestPromise;
  manifestPromise = (async () => {
    if (typeof fetch !== 'function') {
      manifestLoaded = true;
      return;
    }
    try {
      const res = await fetch('/assets/manifest.json', { cache: 'no-cache' });
      if (res.ok) {
        const data = (await res.json()) as { files?: Record<string, string> };
        if (data && data.files && typeof data.files === 'object') {
          manifestFiles = data.files;
        }
      }
    } catch {
      // 忽略网络/离线读取错误，回退程序化国风渲染
    } finally {
      manifestLoaded = true;
      manifestListeners.forEach((fn) => fn());
    }
  })();
  return manifestPromise;
}

/** 根据逻辑 key 解析可用资产 URL；不存在时返回 null（零 404） */
export function resolveAssetUrl(key: string | null | undefined): string | null {
  if (!key) return null;
  return portraitUrl(key) ?? cities[`../../m1/art/map/${key}.webp`] ?? manifestFiles[key] ?? generalSeals[key] ?? null;
}

export function getLoadedAssetCount(): number {
  return Object.keys(manifestFiles).length;
}

export const BG_ASSET_KEYS = {
  titleScroll: 'bg_title_scroll',
  fiefValley: 'bg_fief_valley',
  courtHall: 'bg_court_hall',
  luoyangVictory: 'bg_luoyang_victory',
  reincarnationAstrolabe: 'bg_reincarnation_astrolabe',
} as const;

export const BGM_ASSET_KEYS = {
  title: 'bgm_title_destiny',
  world: 'bgm_world_sandbox',
  battle: 'bgm_battle_siege',
  luoyang: 'bgm_luoyang_boss',
  victory: 'bgm_victory_reincarnation',
} as const;

export const BUILDING_ASSET_KEYS: Record<BuildingId | 'wasteland' | 'openPlot', string> = {
  mansion: 'bldg_mansion',
  builder: 'bldg_builder',
  farm: 'bldg_farm',
  lumber: 'bldg_lumber',
  mine: 'bldg_mine',
  house: 'bldg_house',
  barracks: 'bldg_barracks',
  rally_ground: 'bldg_rally_ground',
  academy: 'bldg_academy',
  warehouse: 'bldg_warehouse',
  market: 'bldg_market',
  wasteland: 'tile_wasteland_locked',
  openPlot: 'tile_open_plot',
};

export const CITY_ASSET_KEYS: Record<CityNodeKind, string> = {
  capital: 'city_capital',
  inner: 'city_inner',
  pass: 'city_pass',
  outer: 'city_outer',
  famous: 'city_famous',
  luoyang: 'city_luoyang_boss',
};

export const BIOME_ASSET_KEYS: Record<BiomeId, string> = {
  longyou: 'biome_longyou_ore',
  jiangdong: 'biome_jiangdong_water',
  nanzhong: 'biome_nanzhong_forest',
  zhongyuan: 'biome_zhongyuan_plains',
  sizhou: 'biome_sizhou_imperial',
};

export const REALM_ASSET_KEYS: Record<SecretRealmId, string> = {
  julu: 'realm_julu',
  hulao: 'realm_hulao',
  guandu: 'realm_guandu',
  changban: 'realm_changban',
  chibi: 'realm_chibi',
  bazhentu: 'realm_bazhentu',
};

export const GENERAL_PORTRAIT_KEYS: Record<string, string> = {
  G01: 'gen_g01_zhugeliang',
  G02: 'gen_g02_lvbu',
  G03: 'gen_g03_guanyu',
  G04: 'gen_g04_caocao',
  G05: 'gen_g05_simayi',
  G06: 'gen_g06_zhaoyun',
  G07: 'gen_g07_zhangfei',
  G08: 'gen_g08_zhouyu',
  G09: 'gen_g09_liubei',
  G10: 'gen_g10_machao',
  G11: 'gen_g11_zhangliao',
  G12: 'gen_g12_jiangwei',
  G13: 'gen_g13_guojia',
  G14: 'gen_g14_pangtong',
  G15: 'gen_g15_jiaxu',
  G16: 'gen_g16_dianwei',
  G17: 'gen_g17_sunquan',
  G19: 'gen_g19_luxun',
  G20: 'gen_g20_diaochan',
  G21: 'gen_g21_huangzhong',
  G22: 'gen_g22_taishici',
  G23: 'gen_g23_xuchu',
  G24: 'gen_g24_xiahoudun',
  G25: 'gen_g25_ganning',
  G26: 'gen_g26_lvmeng',
  G27: 'gen_g27_huatuo',
  G28: 'gen_g28_zhangjiao',
  G29: 'gen_g29_yanliang',
  G30: 'gen_g30_green_officer',
  G31: 'gen_g31_baiqi',
  G32: 'gen_g32_limu',
  G33: 'gen_g33_lianpo',
  G34: 'gen_g34_wangjian',
  G35: 'gen_g35_sunwu',
};

/** 无对应立绘的战国将统一用本地姓氏印，战场与名册共用。 */
const generalSeals: Record<string, string> = Object.fromEntries(
  ['白', '李', '廉', '王', '孙'].map((surname, i) => {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 72 96">
      <rect width="72" height="96" fill="#211917"/>
      <rect x="6" y="18" width="60" height="60" rx="7" fill="#753029" stroke="#c8a253" stroke-width="2"/>
      <rect x="10" y="22" width="52" height="52" rx="4" fill="none" stroke="#c8a253"/>
      <text x="36" y="62" fill="#ffe3a4" font-family="KaiTi,serif" font-size="40" font-weight="bold" text-anchor="middle">${surname}</text>
    </svg>`;
    return [GENERAL_PORTRAIT_KEYS[`G${31 + i}`], `data:image/svg+xml,${encodeURIComponent(svg)}`];
  }),
);

export function getGeneralPortraitKey(templateId: string | null | undefined): string | null {
  if (!templateId) return null;
  if (GENERAL_PORTRAIT_KEYS[templateId]) return GENERAL_PORTRAIT_KEYS[templateId];
  if (templateId.startsWith('G30')) return 'gen_g30_green_officer';
  return null;
}

export function getTroopAssetKey(
  category: TroopCategory,
  tier: number,
): string | null {
  const elite = tier >= 3;
  if (category === 'infantry') return elite ? 'troop_infantry_elite' : 'troop_infantry_low';
  if (category === 'cavalry') return elite ? 'troop_cavalry_elite' : 'troop_cavalry_low';
  if (category === 'archer') return elite ? 'troop_archer_elite' : 'troop_archer_low';
  return null;
}

export const GEM_ASSET_KEYS: Record<GemType, string> = {
  bravery: 'gem_bravery',
  intellect: 'gem_intellect',
  toughness: 'gem_toughness',
  agility: 'gem_agility',
  attack: 'gem_attack',
  damage: 'gem_damage',
  defense: 'gem_defense',
  hp: 'gem_hp',
  crit: 'gem_crit',
  pierce: 'gem_pierce',
};

export const SET_ASSET_KEYS: Record<BeastAffinity, string> = {
  azure_dragon: 'set_azure_dragon',
  white_tiger: 'set_white_tiger',
  vermilion_bird: 'set_vermilion_bird',
  black_tortoise: 'set_black_tortoise',
};

export const EQUIP_ASSET_KEYS: Record<EquipSlot, string> = {
  weapon: 'equip_weapon',
  armor: 'equip_armor',
  boots: 'equip_boots',
  mount: 'equip_mount',
};

export const ITEM_ASSET_KEYS = {
  emery: 'item_emery',
  enhanceTicket: 'item_enhance_ticket',
  crystal: 'item_crystal',
  classBook1: 'item_class_book_1',
  classBook2: 'item_class_book_2',
  awakenScroll: 'item_awaken_scroll',
  marrowPill: 'item_marrow_pill',
  socketTalisman: 'item_socket_talisman',
  relocateCard: 'item_relocate_card',
  reincarnatePill: 'item_reincarnate_pill',
  reincarnateTalisman: 'item_reincarnate_talisman',
} as const;

export const VFX_ASSET_KEYS = {
  thunder: 'vfx_thunder_strike',
  fire: 'vfx_crimson_fire',
  blade: 'vfx_blade_crescent',
  iceRain: 'vfx_ice_rain',
  shield: 'vfx_golden_shield',
  heal: 'vfx_emerald_heal',
  poison: 'vfx_poison_mist',
  pierce: 'vfx_pierce_shatter',
} as const;

export const UI_ASSET_KEYS = {
  luoyangReincarnateBtn: 'ui_luoyang_reincarnate_btn',
  nineDestinySeal: 'ui_nine_destiny_seal',
  panelFrameGold: 'ui_panel_frame_gold',
  reincarnationStar: 'ui_reincarnation_star',
} as const;

const SKILL_VFX_MAP: Record<SkillId, string> = {
  // 雷霆系
  heaven_thunder: VFX_ASSET_KEYS.thunder,
  legacy_thunder: VFX_ASSET_KEYS.thunder,
  yellow_sorcery: VFX_ASSET_KEYS.thunder,
  // 烈火系
  spirit_fire: VFX_ASSET_KEYS.fire,
  chibi_fire: VFX_ASSET_KEYS.fire,
  linked_burn: VFX_ASSET_KEYS.fire,
  chain_fire: VFX_ASSET_KEYS.fire,
  brocade_raid: VFX_ASSET_KEYS.fire,
  // 冰雨 / 箭雨 / 谋略波纹系
  heaven_rain: VFX_ASSET_KEYS.iceRain,
  hundred_paces: VFX_ASSET_KEYS.iceRain,
  divine_shot: VFX_ASSET_KEYS.iceRain,
  white_crossing: VFX_ASSET_KEYS.iceRain,
  rumor: VFX_ASSET_KEYS.iceRain,
  // 毒雾 / 魅惑系
  chaos_poison: VFX_ASSET_KEYS.poison,
  charm: VFX_ASSET_KEYS.poison,
  // 翡翠治愈 / 辅政系
  benevolence: VFX_ASSET_KEYS.heal,
  green_sac: VFX_ASSET_KEYS.heal,
  balance_art: VFX_ASSET_KEYS.heal,
  // 鎏金护盾 / 守御阵法系
  counter_strike: VFX_ASSET_KEYS.shield,
  joint_defense: VFX_ASSET_KEYS.shield,
  sword_array: VFX_ASSET_KEYS.shield,
  roar: VFX_ASSET_KEYS.shield,
  // 破甲碎裂系
  tiger_smash: VFX_ASSET_KEYS.pierce,
  ancient_evil: VFX_ASSET_KEYS.pierce,
  fierce_assault: VFX_ASSET_KEYS.pierce,
  staunch_charge: VFX_ASSET_KEYS.pierce,
  // 月牙斩击 / 枪骑冲锋系
  peerless: VFX_ASSET_KEYS.blade,
  sweeping_slash: VFX_ASSET_KEYS.blade,
  dragon_might: VFX_ASSET_KEYS.blade,
  charge_cavalry: VFX_ASSET_KEYS.blade,
  twin_heroes: VFX_ASSET_KEYS.blade,
  basic_slash: VFX_ASSET_KEYS.blade,
};

/** 将 32 个历史名将与偏将技能精确映射到 8 大透明 WebP 战场特效贴图 */
export function getSkillVfxKey(skillId?: SkillId | null): string {
  if (!skillId) return VFX_ASSET_KEYS.blade;
  return SKILL_VFX_MAP[skillId] ?? VFX_ASSET_KEYS.blade;
}

export const ASSET_PATHS = {
  bg: {
    titleScroll: '/assets/bg/bg_title_scroll.webp',
    fiefValley: '/assets/bg/bg_fief_valley.webp',
    courtHall: '/assets/bg/bg_court_hall.webp',
    luoyangVictory: '/assets/bg/bg_luoyang_victory.webp',
    reincarnationAstrolabe: '/assets/bg/bg_reincarnation_astrolabe.webp',
  },
  buildings: {
    mansion: '/assets/buildings/bldg_mansion.png',
    builder: '/assets/buildings/bldg_builder.png',
    farm: '/assets/buildings/bldg_farm.png',
    lumber: '/assets/buildings/bldg_lumber.png',
    mine: '/assets/buildings/bldg_mine.png',
    house: '/assets/buildings/bldg_house.png',
    barracks: '/assets/buildings/bldg_barracks.png',
    rally_ground: '/assets/buildings/bldg_rally_ground.png',
    academy: '/assets/buildings/bldg_academy.png',
    warehouse: '/assets/buildings/bldg_warehouse.png',
    market: '/assets/buildings/bldg_market.png',
    wasteland: '/assets/buildings/tile_wasteland_locked.png',
    openPlot: '/assets/buildings/tile_open_plot.png',
  } as Record<BuildingId | 'wasteland' | 'openPlot', string>,
  cities: {
    capital: '/assets/map/city_capital.png',
    inner: '/assets/map/city_inner.png',
    pass: '/assets/map/city_pass.png',
    outer: '/assets/map/city_outer.png',
    famous: '/assets/map/city_famous.png',
    luoyang: '/assets/map/city_luoyang_boss.png',
  } as Record<CityNodeKind, string>,
  sets: {
    azure_dragon: '/assets/items/set_azure_dragon.png',
    white_tiger: '/assets/items/set_white_tiger.png',
    vermilion_bird: '/assets/items/set_vermilion_bird.png',
    black_tortoise: '/assets/items/set_black_tortoise.png',
  } as Record<BeastAffinity, string>,
  equip: {
    weapon: '/assets/items/equip_weapon.png',
    armor: '/assets/items/equip_armor.png',
    boots: '/assets/items/equip_boots.png',
    mount: '/assets/items/equip_mount.png',
  } as Record<EquipSlot, string>,
} as const;

export const QUALITY_META: Record<
  GeneralQuality,
  { label: string; color: string; bg: string; border: string; badgeClass: string }
> = {
  white: {
    label: '白',
    color: '#d7d0c0',
    bg: 'rgba(215, 208, 192, 0.12)',
    border: 'rgba(215, 208, 192, 0.45)',
    badgeClass: 'gf-badge',
  },
  green: {
    label: '绿',
    color: '#58b89b',
    bg: 'rgba(61, 139, 116, 0.18)',
    border: '#3d8b74',
    badgeClass: 'gf-badge gf-badge-jade',
  },
  blue: {
    label: '蓝',
    color: '#6ca8e6',
    bg: 'rgba(77, 136, 196, 0.2)',
    border: '#4d88c4',
    badgeClass: 'gf-badge gf-badge-sky',
  },
  purple: {
    label: '紫',
    color: '#cc9ee8',
    bg: 'rgba(162, 104, 201, 0.22)',
    border: '#a268c9',
    badgeClass: 'gf-badge gf-badge-purple',
  },
  orange: {
    label: '橙·神',
    color: '#ffba6b',
    bg: 'rgba(232, 148, 49, 0.25)',
    border: '#e89431',
    badgeClass: 'gf-badge gf-badge-orange',
  },
};

export const AFFINITY_META: Record<
  BeastAffinity,
  { name: string; short: string; color: string; bg: string }
> = {
  azure_dragon: {
    name: '青龙',
    short: '龙',
    color: '#58b89b',
    bg: 'rgba(61, 139, 116, 0.24)',
  },
  white_tiger: {
    name: '白虎',
    short: '虎',
    color: '#e2dcd0',
    bg: 'rgba(226, 220, 208, 0.18)',
  },
  vermilion_bird: {
    name: '朱雀',
    short: '雀',
    color: '#e05651',
    bg: 'rgba(184, 58, 54, 0.24)',
  },
  black_tortoise: {
    name: '玄武',
    short: '武',
    color: '#6ca8e6',
    bg: 'rgba(77, 136, 196, 0.24)',
  },
};

export const RESOURCE_META: Record<
  ResourceType,
  { label: string; short: string; color: string; barColor: string }
> = {
  food: { label: '粮草', short: '粮', color: '#e5be66', barColor: '#c8a253' },
  wood: { label: '木材', short: '木', color: '#63b88d', barColor: '#3d8b74' },
  iron: { label: '铁矿', short: '铁', color: '#8ab4e0', barColor: '#4d88c4' },
  copper: { label: '铜钱', short: '铜', color: '#e89a56', barColor: '#d07d35' },
};

export const TROOP_CATEGORY_META: Record<
  TroopCategory,
  { label: string; short: string; color: string; bg: string }
> = {
  infantry: { label: '步兵', short: '步', color: '#63b88d', bg: 'rgba(61, 139, 116, 0.2)' },
  cavalry: { label: '骑兵', short: '骑', color: '#e06c66', bg: 'rgba(184, 58, 54, 0.22)' },
  archer: { label: '弓兵', short: '弓', color: '#6ca8e6', bg: 'rgba(77, 136, 196, 0.22)' },
};

export const BUILDING_VISUAL_META: Record<
  BuildingId,
  { glyph: string; color: string; accent: string }
> = {
  mansion: { glyph: '邸', color: '#f2cf7e', accent: '#7a541a' },
  builder: { glyph: '匠', color: '#d6a468', accent: '#5a3d1f' },
  farm: { glyph: '农', color: '#e2c15d', accent: '#5f531a' },
  lumber: { glyph: '林', color: '#58b89b', accent: '#1f5241' },
  mine: { glyph: '矿', color: '#7ab3e8', accent: '#234261' },
  house: { glyph: '民', color: '#e89a56', accent: '#61391c' },
  barracks: { glyph: '兵', color: '#e05b56', accent: '#5e1f1c' },
  rally_ground: { glyph: '校', color: '#d97a5a', accent: '#5e2c1d' },
  academy: { glyph: '书', color: '#a884d6', accent: '#422963' },
  warehouse: { glyph: '仓', color: '#b4a483', accent: '#423a2c' },
  market: { glyph: '市', color: '#f0b84b', accent: '#614414' },
};

/** 程序化生成内联 SVG Data URI：兵种徽记 */
export function getTroopIconSvg(category: TroopCategory, colorOverride?: string): string {
  const meta = TROOP_CATEGORY_META[category];
  const stroke = colorOverride ?? meta.color;
  const shape =
    category === 'infantry'
      ? `<path d="M16 5L25 9v7c0 6-4 9-9 11-5-2-9-5-9-11V9l9-4z" fill="rgba(61,139,116,0.2)" stroke="${stroke}" stroke-width="2"/><path d="M16 9v14M11 16h10" stroke="${stroke}" stroke-width="1.8"/>`
      : category === 'cavalry'
        ? `<path d="M7 22l5-11 7-4 5 5-4 4 4 6H7z" fill="rgba(184,58,54,0.2)" stroke="${stroke}" stroke-width="2"/><circle cx="17" cy="11" r="1.4" fill="${stroke}"/>`
        : `<path d="M11 6c7 4 7 16 0 20" fill="none" stroke="${stroke}" stroke-width="2.2"/><line x1="11" y1="6" x2="11" y2="26" stroke="${stroke}" stroke-width="1.2"/><line x1="7" y1="16" x2="25" y2="16" stroke="${stroke}" stroke-width="2"/><path d="M21 12l5 4-5 4" fill="none" stroke="${stroke}" stroke-width="2"/>`;
  return `data:image/svg+xml;utf8,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32">${shape}</svg>`)}`;
}

/** 程序化生成内联 SVG Data URI：神兽相性纹章 */
export function getAffinitySealSvg(affinity: BeastAffinity): string {
  const meta = AFFINITY_META[affinity];
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 36 36">
    <circle cx="18" cy="18" r="16" fill="#171510" stroke="${meta.color}" stroke-width="2"/>
    <circle cx="18" cy="18" r="12.5" fill="none" stroke="${meta.color}" stroke-width="0.9" stroke-dasharray="3 2" opacity="0.7"/>
    <text x="18" y="23.5" text-anchor="middle" fill="${meta.color}" font-family="serif" font-weight="700" font-size="16">${meta.short}</text>
  </svg>`;
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}

/** 格式化数字（大数缩写） */
export function formatCompactNumber(value: number): string {
  const abs = Math.abs(value);
  if (abs >= 1_000_000) return `${(value / 1_000_000).toFixed(2)}M`;
  if (abs >= 100_000) return `${(value / 10_000).toFixed(1)}万`;
  return Math.round(value).toLocaleString();
}
