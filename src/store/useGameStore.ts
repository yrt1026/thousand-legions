import { create } from 'zustand';
import {
  autoResolveCityBattle,
  createNewCampaign,
  executeGameCommand,
  retreatAllBattleUnitsCommand,
  retreatBattleUnitCommand,
  stepWatchedBattleRound,
  stepWatchedBattleUnit,
  tickWorldClock,
  type CreateNewCampaignOptions,
} from '../engine/gameController';
import {
  allocateVaultGeneralPoints,
  createDefaultMetaProfile,
  performManualReincarnation,
  upgradeMetaTalent,
} from '../engine/economy';
import {
  deleteSave,
  listSaveSlots,
  loadGame,
  saveGame,
  type SaveSlotId,
  type SaveSlotSummary,
} from '../storage/saveManager';
import { deserializeGameState, serializeGameState } from '../storage/serializer';
import type { BattleReportSummary } from '../types/combat';
import type { FourStats, MetaTalentId, SecretRealmId } from '../types/config';
import type { ActionResult, GameCommand } from '../types/events';
import type { ClockSpeed, GameState, MetaProfile } from '../types/state';
import { soundEngine } from '../ui/audio/soundEngine';
import {
  confirmDiscard, currentFrame, initialNav, pushRoute, selectRoot,
  type NavFrame, type NavRoute, type NavState, type RootPanel,
} from '../ui/navigation';

export type ActivePanelId = RootPanel;
export type DispatchModalMode = 'attack' | 'transfer' | 'grain';

export interface ToastState {
  kind: 'ok' | 'error' | 'info';
  text: string;
}

type Campaign = GameState & { chronicle?: MetaProfile['chronicle'] };

interface GameStoreState {
  game: Campaign | null;
  transitioning: boolean;
  meta: MetaProfile;
  screen: 'title' | 'playing';
  activePanel: ActivePanelId;
  nav: NavState;
  navigate: (route: NavRoute, source?: number) => void;
  goBack: (source?: number) => void;
  updateFrame: (id: number, change: Partial<Pick<NavFrame, 'label' | 'dirty'>>) => void;
  selectedCityId: string | null;
  selectedFiefId: string | null;
  selectedGeneralId: string | null;
  selectedRealmId: SecretRealmId | null;
  dispatchTargetCityId: string | null;
  dispatchModalMode: DispatchModalMode;
  toast: ToastState | null;
  muted: boolean;
  saveModalOpen: boolean;
  reincarnateModalOpen: boolean;
  activeReportModal: BattleReportSummary | null;
  snapshotModalCityId: string | null;
  saveSlots: Array<SaveSlotSummary | null>;
  metaLoaded: boolean;

  // 初始化 / 导航
  initStore: () => Promise<void>;
  refreshSaveSlots: () => Promise<void>;
  setActivePanel: (panel: ActivePanelId) => void;
  setSelectedCityId: (cityId: string | null) => void;
  setSelectedFiefId: (fiefId: string | null) => void;
  setSelectedGeneralId: (generalId: string | null) => void;
  setSelectedRealmId: (realmId: SecretRealmId | null) => void;
  openSecretRealm: (realmId: SecretRealmId) => void;
  openFiefForCity: (cityId: string) => void;
  openDispatchModal: (cityId: string | null, mode?: DispatchModalMode) => void;
  setSaveModalOpen: (open: boolean) => void;
  setReincarnateModalOpen: (open: boolean) => void;
  setActiveReportModal: (report: BattleReportSummary | null) => void;
  setSnapshotModalCityId: (cityId: string | null) => void;
  returnToTitle: () => Promise<void>;
  toggleMute: () => void;
  showToast: (kind: ToastState['kind'], text: string) => void;
  clearToast: () => void;

  // 战役与命令
  startNewCampaign: (opts?: CreateNewCampaignOptions) => Promise<void>;
  abandonCampaign: () => Promise<void>;
  runAction: (fn: (game: GameState) => ActionResult<unknown>, successMessage?: string) => ActionResult<unknown>;
  dispatchCommand: (cmd: GameCommand, successMessage?: string) => ActionResult<unknown>;
  setSpeed: (speed: ClockSpeed) => void;
  togglePause: () => void;

  // 24×16（皇城 32×22）多路口大网格会战观战
  watchBattle: (cityId: string) => void;
  closeBattleWatch: () => void;
  stepWatchedBattleUnit: () => void;
  stepWatchedBattle: () => void;
  autoResolveWatchedBattle: () => void;
  retreatWatchedUnit: (unitUid: string) => void;
  retreatAllWatchedUnits: () => void;

  // 存档 / 读档 / JSON 导入导出
  saveToSlot: (slotId: SaveSlotId) => Promise<void>;
  loadFromSlot: (slotId: SaveSlotId) => Promise<void>;
  deleteSaveSlot: (slotId: SaveSlotId) => Promise<void>;
  exportSaveJson: () => string | null;
  importSaveJson: (json: string) => Promise<boolean>;

  // 轮回与局外霸业元成长
  upgradeMetaTalentAction: (talentId: MetaTalentId) => Promise<ActionResult>;
  saveVaultStarAllocation: (vaultGeneralId: string, allocatedPoints: FourStats) => Promise<ActionResult>;
  confirmReincarnation: (selectedGeneralIds?: string[], selectedEquipIds?: string[]) => Promise<void>;

  // 时钟循环控制
  startClockLoop: () => () => void;
}

let toastTimer: ReturnType<typeof setTimeout> | null = null;
let lastAutoSaveDay = 0;
let lastOwnedCityCount = 0;
let clockRafId: number | null = null;
let lastFrameTime = 0;
let lastUiCommitTime = 0;

function battleLocked(game: GameState) {
  return Boolean(game.watchingBattleCityId && game.activeBattles[game.watchingBattleCityId]) ||
    Object.values(game.activeBattles).some(b => b.secretRealmId);
}

function canNavigate(state: GameStoreState) {
  return state.screen === 'playing' && state.game && !state.game.choosingVault && !state.transitioning &&
    !battleLocked(state.game) && !state.saveModalOpen && !state.reincarnateModalOpen && !state.snapshotModalCityId;
}

// 旧弹层入口仍可用；当前面板与弹层状态统一从来路推导。
function navFields(nav: NavState) {
  const { route } = currentFrame(nav);
  const panel = nav.stack.map(f => f.route.panel).reverse().find(p => p !== 'report' && p !== 'dispatch');
  return {
    nav, activePanel: panel ?? nav.root,
    activeReportModal: route.panel === 'report' ? route.report ?? null : null,
    dispatchTargetCityId: route.panel === 'dispatch' ? route.cityId ?? null : null,
    dispatchModalMode: route.mode ?? 'attack' as const,
  };
}

function settled(game: GameState, report: BattleReportSummary) {
  const { nav } = useGameStore.getState();
  return { game, ...navFields(pushRoute(nav, { panel: 'report', report })) };
}

function allowReset(nav: NavState) {
  return confirmDiscard([...nav.roots, ...nav.stack]);
}

function countOwnedCities(game: GameState): number {
  let count = 0;
  for (const city of Object.values(game.cities)) {
    if (city.owner === 'player') count += 1;
  }
  return count;
}

function shallowCloneGame(game: GameState): GameState {
  const clonedBattles = { ...game.activeBattles };
  if (game.watchingBattleCityId && clonedBattles[game.watchingBattleCityId]) {
    clonedBattles[game.watchingBattleCityId] = {
      ...clonedBattles[game.watchingBattleCityId],
    };
  }
  return {
    ...game,
    resources: { ...game.resources },
    fiefs: { ...game.fiefs },
    armies: { ...game.armies },
    generals: { ...game.generals },
    cities: { ...game.cities },
    secretRealms: { ...game.secretRealms },
    court: { ...game.court },
    activeBattles: clonedBattles,
    grainConvoys: { ...game.grainConvoys },
    autoGrainRoutes: [...game.autoGrainRoutes],
    headquarters: {
      ...game.headquarters,
      camps: { ...game.headquarters.camps },
      techniques: { ...game.headquarters.techniques },
    },
    equipment: { ...game.equipment },
    gems: [...game.gems],
    items: {
      ...game.items,
      crystals: { ...game.items.crystals },
      battlePills: { ...(game.items.battlePills ?? { power: 0, defense: 0, vitality: 0 }) },
    },
    extractedVaultGeneralIds: [...game.extractedVaultGeneralIds],
    extractedVaultEquipIds: [...game.extractedVaultEquipIds],
    ...(game.activeMetaTalents ? { activeMetaTalents: { ...game.activeMetaTalents } } : {}),
    tavern: [...game.tavern],
    prisoners: [...game.prisoners],
    reports: [...game.reports],
    logs: [...game.logs],
  };
}

function getInitialCapitalId(game: GameState): string | null {
  const cap =
    Object.values(game.cities).find((c) => c.kind === 'capital') ??
    Object.values(game.cities).find((c) => c.owner === 'player');
  return cap?.id ?? null;
}

function getFirstFiefId(game: GameState): string | null {
  return Object.keys(game.fiefs)[0] ?? null;
}

function maybeAutoSave(game: GameState, force = false): void {
  const ownedNow = countOwnedCities(game);
  const crossedFiveDays = Math.floor(game.day / 5) > Math.floor(lastAutoSaveDay / 5);
  const capturedNewCity = ownedNow > lastOwnedCityCount;
  if (force || crossedFiveDays || capturedNewCity) {
    lastAutoSaveDay = game.day;
    lastOwnedCityCount = ownedNow;
    saveGame('slot_auto', game).catch(() => useGameStore.getState().showToast('error', '自动存档失败，请导出备份'));
  }
}

// 每份存档都自带仓库、开局快照、编年史。先持久化再揭示，避免刷新重抽或并发重复提交。
async function transition(resolve: () => Promise<Campaign>, title = false): Promise<boolean> {
  const { getState: get, setState: set } = useGameStore;
  if (get().transitioning || !allowReset(get().nav)) return false;
  set({ transitioning: true });
  try {
    const game = await resolve();
    game.clockSpeed = 0;
    const trial = Object.values(game.activeBattles).find(b => b.secretRealmId);
    if (trial) game.watchingBattleCityId = trial.cityId;
    await saveGame('slot_auto', game);
    const meta = createDefaultMetaProfile();
    meta.chronicle = game.chronicle ?? [];
    meta.unlockedAscension = game.ascensionLevel;
    meta.totalCyclesCompleted = game.ascensionLevel - 1;
    lastAutoSaveDay = game.day;
    lastOwnedCityCount = countOwnedCities(game);
    const nav = initialNav(get().nav.nextId);
    set({
      game, meta, screen: title ? 'title' : 'playing',
      ...navFields(!title && trial ? pushRoute(nav, { panel: 'realms', realmId: trial.secretRealmId }) : nav),
      selectedCityId: getInitialCapitalId(game), selectedFiefId: getFirstFiefId(game),
      selectedGeneralId: Object.keys(game.generals)[0] ?? null,
      selectedRealmId: trial?.secretRealmId ?? 'julu',
      saveModalOpen: false, reincarnateModalOpen: false, snapshotModalCityId: null,
    });
    if (title) await get().refreshSaveSlots();
    else soundEngine.playVictoryChime();
    get().showToast('ok', title ? '已保存本局，随时可续战' : `第 ${game.ascensionLevel} 周目 · 种子 ${game.seed}`);
    return true;
  } catch (error) {
    get().showToast('error', (error as Error).message);
    return false;
  } finally {
    set({ transitioning: false });
  }
}

export const useGameStore = create<GameStoreState>((set, get) => ({
  transitioning: false,
  game: null,
  meta: createDefaultMetaProfile(),
  screen: 'title',
  activePanel: 'map',
  nav: initialNav(),
  selectedCityId: null,
  selectedFiefId: null,
  selectedGeneralId: null,
  selectedRealmId: 'julu',
  dispatchTargetCityId: null,
  dispatchModalMode: 'attack',
  toast: null,
  muted: false,
  saveModalOpen: false,
  reincarnateModalOpen: false,
  activeReportModal: null,
  snapshotModalCityId: null,
  saveSlots: [null, null, null, null],
  metaLoaded: false,

  initStore: async () => {
    try {
      await get().refreshSaveSlots();
    } catch {
      get().showToast('error', '无法读取本地存档，请检查浏览器存储权限');
    } finally {
      set({ metaLoaded: true });
    }
  },

  refreshSaveSlots: async () => {
    const slots = await listSaveSlots();
    set({ saveSlots: slots });
  },

  setActivePanel: (panel) => {
    const state = get();
    if (!canNavigate(state) || !confirmDiscard(state.nav.stack)) return;
    soundEngine.playClick();
    set(navFields(selectRoot(state.nav, panel)));
  },

  navigate: (route, source) => {
    const state = get();
    const { nav } = state;
    if (!canNavigate(state) || (source !== undefined && source !== currentFrame(nav).id)) return;
    if (nav.stack.length >= 16) {
      state.showToast('info', '已打开多层详情，请先逐级返回；原选择和草案仍保留');
      return;
    }
    soundEngine.playClick();
    set(navFields(pushRoute(nav, route)));
  },

  goBack: (source) => {
    const state = get();
    const { nav } = state;
    if (!canNavigate(state) || !nav.stack.length || (source !== undefined && source !== currentFrame(nav).id)) return;
    soundEngine.playClick();
    set(navFields({ ...nav, stack: nav.stack.slice(0, -1) }));
  },

  updateFrame: (id, change) => {
    const { nav } = get();
    const list = nav.stack.some(f => f.id === id) ? 'stack' : 'roots';
    const frame = nav[list].find(f => f.id === id);
    if (!frame || (frame !== currentFrame(nav) && !(frame.route.panel === 'forge' && change.dirty === false))) return;
    if (frame.label === (change.label ?? frame.label) && frame.dirty === (change.dirty ?? frame.dirty)) return;
    set({ nav: { ...nav, [list]: nav[list].map(f => f.id === id ? { ...f, ...change } : f) } });
  },

  setSelectedCityId: (cityId) => {
    set({ selectedCityId: cityId });
  },

  setSelectedFiefId: (fiefId) => {
    set({ selectedFiefId: fiefId });
  },

  setSelectedGeneralId: (generalId) => {
    set({ selectedGeneralId: generalId });
  },

  setSelectedRealmId: (realmId) => {
    set({ selectedRealmId: realmId });
  },

  openSecretRealm: (realmId) => {
    get().navigate({ panel: 'realms', realmId });
  },

  openFiefForCity: (cityId) => {
    const { game } = get();
    if (!game) return;
    const city = game.cities[cityId];
    if (!city?.fiefId || !game.fiefs[city.fiefId]) return get().showToast('error', '该城没有封地，请在沙盘确认后建立');
    get().navigate({ panel: 'fief', cityId, fiefId: city.fiefId, tab: 'build' });
  },

  openDispatchModal: (cityId, mode) => {
    if (!cityId) {
      if (currentFrame(get().nav).route.panel === 'dispatch') get().goBack();
      return;
    }
    const { game } = get();
    const inferredMode: DispatchModalMode =
      mode ?? (game?.cities[cityId]?.owner === 'player' ? 'transfer' : 'attack');
    get().navigate({ panel: 'dispatch', cityId, mode: inferredMode });
  },

  setSaveModalOpen: (open) => {
    if (open) {
      if (get().screen === 'playing' && !canNavigate(get())) return;
      soundEngine.playClick();
      get().refreshSaveSlots().catch(() => {});
    }
    set({ saveModalOpen: open });
  },

  setReincarnateModalOpen: (open) => {
    if (open && !canNavigate(get())) return;
    if (open) get().setSpeed(0);
    soundEngine.playClick();
    set({ reincarnateModalOpen: open });
  },

  setActiveReportModal: (report) => {
    if (report) get().navigate({ panel: 'report', report });
    else if (currentFrame(get().nav).route.panel === 'report') get().goBack();
  },

  setSnapshotModalCityId: (cityId) => {
    if (cityId && !canNavigate(get())) return;
    if (cityId && !get().game?.cities[cityId]?.lastBattleSnapshot) return get().showToast('info', '该城暂无末回合快照');
    if (cityId) soundEngine.playClick();
    set({ snapshotModalCityId: cityId });
  },

  returnToTitle: async () => {
    soundEngine.playClick();
    const { game } = get();
    if (game) await transition(async () => game, true);
  },

  toggleMute: () => {
    const next = !get().muted;
    soundEngine.setMuted(next);
    set({ muted: next });
    if (!next) soundEngine.playClick();
  },

  showToast: (kind, text) => {
    if (toastTimer) clearTimeout(toastTimer);
    set({ toast: { kind, text } });
    toastTimer = setTimeout(() => {
      set({ toast: null });
      toastTimer = null;
    }, 3200);
  },

  clearToast: () => {
    if (toastTimer) {
      clearTimeout(toastTimer);
      toastTimer = null;
    }
    set({ toast: null });
  },

  startNewCampaign: async (opts) => {
    soundEngine.unlock();
    await transition(async () => get().game ?? await loadGame('slot_auto') ??
      createNewCampaign({ ...opts, choosingVault: true }));
  },

  abandonCampaign: async () => {
    await transition(async () => {
      const game: Campaign | null = get().game ?? await loadGame('slot_auto');
      if (!game) throw new Error('当前没有进行中的战役');
      return {
        ...createNewCampaign({ ascensionLevel: game.ascensionLevel, vault: game.baseline, choosingVault: true }),
        chronicle: game.chronicle,
      };
    });
  },

  runAction: (fn, successMessage) => {
    const { game, showToast } = get();
    if (game && battleLocked(game)) return { ok: false, error: '请先结束观战或试炼' };
    if (get().transitioning || get().screen !== 'playing') {
      showToast('error', '当前不可操作');
      return { ok: false, error: '当前不可操作' };
    }
    const draft = game && structuredClone(game);
    const result = draft ? fn(draft) : { ok: false, error: '当前没有进行中的战役' };
    if (!draft || !result.ok) {
      soundEngine.playError();
      showToast('error', result.error ?? '操作失败');
      return result;
    }
    set({ game: draft });
    maybeAutoSave(draft, true);
    if (successMessage) showToast('ok', successMessage);
    return result;
  },

  dispatchCommand: (cmd, successMessage) => {
    const { game } = get();
    if (!game) return { ok: false, error: '当前没有进行中的战役' };
    if (get().transitioning || get().screen !== 'playing' || game.choosingVault) return { ok: false, error: '请先完成开局' };

    if (battleLocked(game) && !['SET_SPEED', 'DISMISS_ALERT', 'CLOSE_BATTLE_WATCH', 'RETREAT_BATTLE_UNIT', 'RETREAT_ALL_BATTLE_UNITS'].includes(cmd.type)) {
      return { ok: false, error: '请先结束观战或试炼' };
    }
    const prevFiefCount = Object.keys(game.fiefs).length;
    const res = executeGameCommand(game, cmd);

    if (!res.ok) {
      soundEngine.playError();
      get().showToast('error', res.error ?? '操作失败');
      return res;
    }

    if (
      cmd.type === 'DISPATCH_ARMY' ||
      cmd.type === 'DISPATCH_GRAIN_CONVOY' ||
      cmd.type === 'ENTER_SECRET_REALM'
    ) {
      soundEngine.playMarchDrum();
    } else if (
      cmd.type === 'RECRUIT_TROOPS' ||
      cmd.type === 'RECRUIT_FROM_TAVERN'
    ) {
      soundEngine.playRecruitHorn();
    } else if (
      cmd.type === 'BUILD_OR_UPGRADE' ||
      cmd.type === 'CREATE_FIEF' ||
      cmd.type === 'RESEARCH_TECH' ||
      cmd.type === 'UPGRADE_HQ_CAMP' ||
      cmd.type === 'UPGRADE_HQ_TECH' ||
      cmd.type === 'ENHANCE_EQUIP' ||
      cmd.type === 'PROMOTE_GENERAL_CLASS' ||
      cmd.type === 'AWAKEN_BLUE_GENERAL' ||
      cmd.type === 'MERGE_GEMS'
    ) {
      soundEngine.playBuildComplete();
    } else if (cmd.type === 'OPEN_BATTLE_WATCH') {
      soundEngine.playMarchDrum();
    } else if (cmd.type !== 'SET_SPEED') {
      soundEngine.playClick();
    }

    let nextSelectedFiefId = get().selectedFiefId;
    if (Object.keys(game.fiefs).length > prevFiefCount && cmd.type === 'CREATE_FIEF') {
      const created = game.cities[cmd.cityId]?.fiefId;
      if (created) nextSelectedFiefId = created;
    }

    const cloned = shallowCloneGame(game);
    set({
      game: cloned,
      selectedFiefId: nextSelectedFiefId,
    });

    if (cmd.type !== 'SET_SPEED') maybeAutoSave(cloned, true);

    if (successMessage) {
      get().showToast('ok', successMessage);
    }
    return res;
  },

  setSpeed: (speed) => {
    const { game } = get();
    if (!game || game.choosingVault || get().transitioning || get().reincarnateModalOpen) return;
    executeGameCommand(game, { type: 'SET_SPEED', speed });
    soundEngine.playClick();
    set({ game: shallowCloneGame(game) });
  },

  togglePause: () => {
    const { game } = get();
    if (!game) return;
    const nextSpeed: ClockSpeed = game.clockSpeed === 0 ? game.lastNonZeroSpeed : 0;
    get().setSpeed(nextSpeed);
  },

  watchBattle: (cityId) => {
    const { game } = get();
    if (!game || get().transitioning || game.choosingVault || get().screen !== 'playing') return;
    const res = executeGameCommand(game, { type: 'OPEN_BATTLE_WATCH', cityId });
    if (!res.ok) {
      soundEngine.playError();
      get().showToast('error', res.error ?? '当前无进行中的会战');
      return;
    }
    soundEngine.playMarchDrum();
    set({ game: shallowCloneGame(game) });
  },

  closeBattleWatch: () => {
    const { game } = get();
    if (!game) return;
    const previousReport = game.reports[0];
    executeGameCommand(game, { type: 'CLOSE_BATTLE_WATCH' });
    soundEngine.playClick();
    maybeAutoSave(game, true);
    const cloned = shallowCloneGame(game);
    set(game.reports[0] !== previousReport ? settled(cloned, game.reports[0]) : { game: cloned });
  },

  stepWatchedBattleUnit: () => {
    const { game } = get();
    const cid = game?.watchingBattleCityId;
    if (!game || !cid || !game.activeBattles[cid]) return;
    const battleTitle = game.activeBattles[cid]?.cityName ?? game.cities[cid]?.name ?? '目标战场';
    const report = stepWatchedBattleUnit(game, cid);
    const cloned = shallowCloneGame(game);
    if (report) {
      maybeAutoSave(cloned, true);
      if (report.victory) {
        soundEngine.playVictoryChime();
        get().showToast('ok', `攻克【${battleTitle}】！战报已归档`);
      } else {
        soundEngine.playClick();
        get().showToast('info', `【${battleTitle}】会战结束，战报已归档`);
      }
      set(settled(cloned, report));
    } else {
      set({ game: cloned });
    }
  },

  stepWatchedBattle: () => {
    const { game } = get();
    const cid = game?.watchingBattleCityId;
    if (!game || !cid || !game.activeBattles[cid]) return;
    const battleTitle = game.activeBattles[cid]?.cityName ?? game.cities[cid]?.name ?? '目标战场';
    const report = stepWatchedBattleRound(game, cid);
    const cloned = shallowCloneGame(game);
    if (report) {
      maybeAutoSave(cloned, true);
      if (report.victory) {
        soundEngine.playVictoryChime();
        get().showToast('ok', `攻克【${battleTitle}】！战报已归档`);
      } else {
        soundEngine.playClick();
        get().showToast('info', `【${battleTitle}】会战结束，未能竟功`);
      }
      set(settled(cloned, report));
    } else {
      soundEngine.playClick();
      set({ game: cloned });
    }
  },

  autoResolveWatchedBattle: () => {
    const { game } = get();
    const cid = game?.watchingBattleCityId;
    if (!game || !cid || !game.activeBattles[cid]) return;
    const battleTitle = game.activeBattles[cid]?.cityName ?? game.cities[cid]?.name ?? '目标战场';
    const report = autoResolveCityBattle(game, cid);
    const cloned = shallowCloneGame(game);
    if (report) {
      maybeAutoSave(cloned, true);
      if (report.victory) {
        soundEngine.playVictoryChime();
        get().showToast('ok', `攻克【${battleTitle}】！凯旋而归`);
      } else {
        soundEngine.playClick();
        get().showToast('info', `【${battleTitle}】会战结束，未能竟功`);
      }
      set(settled(cloned, report));
    } else {
      soundEngine.playMarchDrum();
      set({ game: cloned });
    }
  },

  retreatWatchedUnit: (unitUid) => {
    const { game } = get();
    const cid = game?.watchingBattleCityId;
    if (!game || !cid) return;
    const previousReport = game.reports[0];
    const res = retreatBattleUnitCommand(game, cid, unitUid);
    if (!res.ok) {
      soundEngine.playError();
      get().showToast('error', res.error ?? '无法撤回该部队');
      return;
    }
    const cloned = shallowCloneGame(game);
    soundEngine.playClick();
    maybeAutoSave(cloned, true);
    if (!cloned.activeBattles[cid] && cloned.reports[0] !== previousReport) {
      get().showToast('info', `最后部队已撤离战场，战报已生成`);
      set(settled(cloned, cloned.reports[0]));
    } else {
      get().showToast('info', '已下令该部队撤退归营');
      set({ game: cloned });
    }
  },

  retreatAllWatchedUnits: () => {
    const { game } = get();
    const cid = game?.watchingBattleCityId;
    if (!game || !cid) return;
    const previousReport = game.reports[0];
    const res = retreatAllBattleUnitsCommand(game, cid);
    if (!res.ok) {
      soundEngine.playError();
      get().showToast('error', res.error ?? '全军撤退失败');
      return;
    }
    const cloned = shallowCloneGame(game);
    soundEngine.playClick();
    maybeAutoSave(cloned, true);
    get().showToast('info', '已下令全军撤离战场');
    if (cloned.reports[0] !== previousReport) {
      set(settled(cloned, cloned.reports[0]));
    } else {
      set({ game: cloned });
    }
  },

  saveToSlot: async (slotId) => {
    const { game, nav } = get();
    if (!game || get().transitioning || !allowReset(nav)) return;
    try {
      await saveGame(slotId, game);
      await get().refreshSaveSlots();
      if (get().nav === nav) set(navFields(initialNav(nav.nextId)));
    } catch {
      get().showToast('error', '存档失败，请导出 JSON 备份');
      return;
    }
    soundEngine.playBuildComplete();
    get().showToast(
      'ok',
      `已保存至 ${slotId === 'slot_auto' ? '自动存档' : `槽位 ${slotId.replace('slot_', '')}`}`,
    );
  },

  loadFromSlot: async (slotId) => {
    await transition(async () => {
      const loaded = await loadGame(slotId);
      if (!loaded) throw new Error('该存档槽位为空');
      return loaded;
    });
  },

  deleteSaveSlot: async (slotId) => {
    if (slotId === 'slot_auto') return get().showToast('error', '本局进度受保护，请使用弃局重新开始');
    try {
      await deleteSave(slotId);
      await get().refreshSaveSlots();
    } catch {
      return get().showToast('error', '删除备份失败');
    }
    soundEngine.playClick();
    get().showToast('info', '存档已删除');
  },

  exportSaveJson: () => {
    const { game } = get();
    if (!game) return null;
    return serializeGameState(game);
  },

  importSaveJson: (json) => transition(async () => deserializeGameState(json)),
  upgradeMetaTalentAction: async (id) => upgradeMetaTalent(get().meta, id),
  saveVaultStarAllocation: async (id, points) => allocateVaultGeneralPoints(get().meta, id, points),

  confirmReincarnation: async () => {
    const { game, meta } = get();
    if (!game || get().screen !== 'playing') return;
    await transition(async () => {
      const result = performManualReincarnation(game, meta);
      if (!result.ok) throw new Error(result.error);
      return {
        ...createNewCampaign({ ascensionLevel: game.ascensionLevel + 1, vault: result.vault, choosingVault: true }),
        chronicle: result.newMeta.chronicle,
      };
    });
  },

  startClockLoop: () => {
    if (clockRafId !== null) {
      cancelAnimationFrame(clockRafId);
      clockRafId = null;
    }
    lastFrameTime = performance.now();
    lastUiCommitTime = lastFrameTime;

    const tick = (now: number) => {
      const dt = Math.min(100, Math.max(0, now - lastFrameTime));
      lastFrameTime = now;

      const { game, screen } = get();
      if (screen === 'playing' && game && !game.choosingVault && !get().transitioning && game.clockSpeed > 0) {
        const prevWatching = game.watchingBattleCityId;
        const previousReport = game.reports[0];
        const res = tickWorldClock(game, dt);
        const battleEnded = game.reports[0] !== previousReport;
        const watchedJustEnded = Boolean(prevWatching && !game.activeBattles[prevWatching]);

        const shouldCommit =
          res.autoPaused ||
          res.dayAdvanced ||
          res.quarterAdvanced ||
          res.newEventsCount > 0 ||
          battleEnded ||
          now - lastUiCommitTime >= 110;

        if (res.autoPaused) {
          if (res.pauseReason === 'BATTLE_ARRIVAL') {
            soundEngine.playMarchDrum();
          } else if (res.pauseReason === 'TECH_UNLOCK' || res.pauseReason === 'FAMOUS_CAPTURE') {
            soundEngine.playBuildComplete();
          }
          get().showToast('info', res.pauseMessage ?? '事件触发，已自动暂停');
        } else if (battleEnded) {
          const latestReport = game.reports[0];
          if (latestReport?.victory) {
            soundEngine.playVictoryChime();
            get().showToast('ok', `${latestReport.title} 大捷！`);
          } else if (latestReport) {
            get().showToast('info', `${latestReport.title} 会战结束`);
          }
        }

        if (shouldCommit) {
          lastUiCommitTime = now;
          const cloned = shallowCloneGame(game);
          set(watchedJustEnded && battleEnded ? settled(cloned, cloned.reports[0]) : { game: cloned });
          if (res.dayAdvanced || res.autoPaused || battleEnded) {
            maybeAutoSave(cloned, battleEnded || res.autoPaused);
          }
        }
      }

      clockRafId = requestAnimationFrame(tick);
    };

    clockRafId = requestAnimationFrame(tick);

    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName?.toUpperCase();
      if (
        tag === 'INPUT' ||
        tag === 'TEXTAREA' ||
        tag === 'SELECT' ||
        target?.isContentEditable
      ) {
        return;
      }
      const st = get();
      if (st.screen !== 'playing' || !st.game || st.game.choosingVault || st.transitioning || st.saveModalOpen || st.reincarnateModalOpen) return;

      if (e.code === 'Space') {
        e.preventDefault();
        st.togglePause();
      } else if (e.key === '1') {
        st.setSpeed(1);
      } else if (e.key === '2') {
        st.setSpeed(2);
      } else if (e.key === '3') {
        st.setSpeed(4);
      } else if (e.key === '4') {
        st.setSpeed(8);
      }
    };

    window.addEventListener('keydown', onKeyDown);

    return () => {
      if (clockRafId !== null) {
        cancelAnimationFrame(clockRafId);
        clockRafId = null;
      }
      window.removeEventListener('keydown', onKeyDown);
    };
  },
}));
