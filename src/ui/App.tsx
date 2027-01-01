import React, { Activity, useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft, Backpack, Castle, ChevronRight, Compass, Crown, Flame, Hammer, Landmark, Map as MapIcon,
  ScrollText, Sparkles, Store, Swords, Users, Wine, X, type LucideIcon,
} from 'lucide-react';
import type { GameState } from '../types';
import { useGameStore } from '../store/useGameStore';
import { BGM_ASSET_KEYS } from './assets/AssetRegistry';
import { soundEngine } from './audio/soundEngine';
import { BattleGridCanvas, BattleReportModal, LastBattleSnapshotModal, WorldMapCanvas } from './canvas';
import {
  CourtAndCityPanel, DispatchModal, FiefPanel, ForgeAndGemsPanel, GeneralsPanel, HeadquartersPanel,
  NewCampaignModal, ReincarnationModal, ReincarnationVaultPanel, ReportsAndLogsPanel, SaveLoadModal,
  SecretRealmsPanel, TopChronicleBar,
} from './panels';
import { BagPanel } from './panels/BagPanel';
import { ShopPanel } from './panels/ShopPanel';
import {
  currentFrame, NavContext, panelNames, rootFrame, useNav,
  type Navigation, type NavFrame, type RootPanel,
} from './navigation';
import './theme/shell.css';

const mainPanels: RootPanel[] = ['map', 'fief', 'generals', 'tavern', 'bag', 'forge', 'realms', 'reports'];
const dynasty: RootPanel[] = ['headquarters', 'court', 'vault'];
const icons: Record<RootPanel, LucideIcon> = {
  map: MapIcon, fief: Castle, generals: Users, tavern: Wine, bag: Backpack, forge: Hammer, realms: Compass,
  reports: ScrollText, headquarters: Flame, court: Crown, vault: Sparkles, shop: Store,
};

function MainMenu({ game }: { game: GameState }) {
  const current = useGameStore(s => s.activePanel);
  const select = useGameStore(s => s.setActivePanel);
  const [expanded, setExpanded] = useState(false);
  const badges: Partial<Record<RootPanel, string | number>> = {
    map: Object.keys(game.activeBattles).length,
    headquarters: game.headquarters.unlocked ? '开' : '',
    realms: Object.values(game.secretRealms).filter(r => r.unlocked && !r.clearedCount).length,
    vault: Object.keys(game.vault.generals).length + Object.keys(game.vault.equipment).length
      + game.vault.gems.reduce((n, g) => n + g.count, 0),
  };
  function item(panel: RootPanel) {
    const Icon = icons[panel];
    return <button key={panel} aria-label={panelNames[panel]} aria-current={current === panel ? 'page' : undefined}
      data-shop={panel === 'shop' || undefined} className={`gf-nav-btn ${current === panel ? 'active' : ''}`}
      onClick={() => { setExpanded(false); select(panel); }}>
      <Icon size={19} /><span>{panelNames[panel]}</span>
      {!!badges[panel] && <span className="gf-nav-badge">{badges[panel]}</span>}
    </button>;
  }
  return <nav className="wc53-rail" aria-label="主导航"
    onBlur={e => { if (!e.currentTarget.contains(e.relatedTarget)) setExpanded(false); }}
    onKeyDown={e => { if (e.key === 'Escape') setExpanded(false); }}>
    <div className="gf-sidebar">
      {mainPanels.map(item)}
      <button className={`gf-nav-btn ${dynasty.includes(current) ? 'active' : ''}`}
        aria-expanded={expanded} onClick={() => setExpanded(v => !v)}>
        <Landmark size={19} /><span>王朝<ChevronRight size={12} /></span>
      </button>
      {item('shop')}
    </div>
    {expanded && <div className="wc53-dynasty">{dynasty.map(item)}</div>}
  </nav>;
}

function MapPage() {
  const { route, label, active } = useNav();
  const game = useGameStore(s => s.game)!;
  const [selected, select] = useState<string | null>(() => route.cityId ??
    Object.values(game.cities).find(c => c.kind === 'capital')?.id ?? null);
  const city = selected == null ? null : game.cities[selected];
  useEffect(() => { if (active) label(city ? `沙盘·${city.name}` : '沙盘'); }, [active, label, city?.name]);
  if (selected != null && !city) return <div className="gf-panel" role="alert">
    目标城池已不在本局地图中。<button className="gf-btn" onClick={() => select(null)}>查看全图</button>
  </div>;
  const state = useGameStore.getState();
  return <WorldMapCanvas game={game} selectedCityId={selected} onSelectCity={select}
    onOpenFief={state.openFiefForCity} onOpenDispatch={state.openDispatchModal}
    onWatchBattle={state.watchBattle} onOpenSnapshot={state.setSnapshotModalCityId}
    onSelectRealm={state.openSecretRealm}
    onCreateFief={cityId => state.dispatchCommand({ type: 'CREATE_FIEF', cityId }, '已建立新封地！')}
    onDepositGrain={(cityId, amount) => state.dispatchCommand(
      { type: 'DEPOSIT_CITY_GRAIN', cityId, amount }, `已拨粮 ${amount.toLocaleString()} 入仓！`,
    )} />;
}

function Page() {
  const { route, back } = useNav();
  switch (route.panel) {
    case 'map': return <MapPage />;
    case 'fief': return <FiefPanel />;
    case 'generals':
    case 'tavern': return <GeneralsPanel />;
    case 'bag': return <BagPanel />;
    case 'shop': return <ShopPanel />;
    case 'forge': return <ForgeAndGemsPanel />;
    case 'headquarters': return <HeadquartersPanel />;
    case 'court': return <CourtAndCityPanel />;
    case 'realms': return <SecretRealmsPanel />;
    case 'vault': return <ReincarnationVaultPanel />;
    case 'reports': return <ReportsAndLogsPanel />;
    case 'dispatch': return <DispatchModal />;
    case 'report': return route.report
      ? <BattleReportModal report={route.report} onClose={back} />
      : <button className="gf-btn" onClick={back}>战报不存在，返回上页</button>;
  }
}

function Frame({ frame, backLabel, active, visible }: {
  frame: NavFrame; backLabel: string; active: boolean; visible: boolean;
}) {
  const { id, route } = frame;
  const actions = useMemo(() => {
    const { navigate, goBack, updateFrame } = useGameStore.getState();
    return {
      go: (r: Navigation['route']) => navigate(r, id),
      back: () => goBack(id),
      label: (label: string) => updateFrame(id, { label }),
      dirty: (dirty: boolean) => updateFrame(id, { dirty }),
    };
  }, [id]);
  const value = useMemo<Navigation>(() => ({ ...actions, route, active, backLabel }), [actions, route, active, backLabel]);
  // 连续强化必须收到 active=false 才会终止，而不是被 Activity 暂停、返回时继续扣费。
  // 其余面板休眠并保留原 DOM、滚动和组件状态。
  return <Activity mode={visible || route.panel === 'forge' ? 'visible' : 'hidden'}>
    <div className="wc53-frame" data-panel={route.panel} hidden={!visible}>
      <NavContext.Provider value={value}><Page /></NavContext.Provider>
    </div>
  </Activity>;
}

function Campaign({ game, blocked }: { game: GameState; blocked: boolean }) {
  const nav = useGameStore(s => s.nav);
  const { dispatchCommand, watchBattle, goBack } = useGameStore.getState();
  const current = currentFrame(nav);
  const overlay = current.route.panel === 'dispatch' || current.route.panel === 'report';
  const root = rootFrame(nav);
  const previous = nav.stack.at(-2) ?? root;
  const alert = game.activeAutoPauseAlert;
  const obscured = blocked || overlay;
  return <>
    <div inert={obscured} style={{ display: 'contents' }}><TopChronicleBar /></div>
    <div className="gf-main-body">
      <div inert={obscured} style={{ display: 'contents' }}><MainMenu game={game} /></div>
      <main className="gf-viewport">
        {alert && <div inert={obscured} className={`gf-alert-banner ${
          alert.reason === 'LUOYANG_CONQUERED' || alert.reason === 'FAMOUS_CAPTURE' ? 'gold'
            : alert.reason === 'TECH_UNLOCK' ? 'jade' : ''}`}>
          <span><Swords size={15} /> {alert.message}</span>
          <div className="m5-row">
            {alert.reason === 'BATTLE_ARRIVAL' && alert.cityId && game.activeBattles[alert.cityId] &&
              <button className="gf-btn gf-btn-sm gf-btn-gold" onClick={() => {
                dispatchCommand({ type: 'DISMISS_ALERT' });
                watchBattle(alert.cityId!);
              }}>进入观战</button>}
            <button className="gf-btn gf-btn-sm" onClick={() => dispatchCommand({ type: 'DISMISS_ALERT' })}>
              <X size={12} /> 忽略
            </button>
          </div>
        </div>}
        {!!nav.stack.length && !overlay && <div className="wc53-return">
          <button className="gf-btn gf-btn-sm" onClick={() => goBack(current.id)}>
            <ArrowLeft size={14} /> 返回{previous.label}
          </button>
          <span>{current.label}</span>
        </div>}
        {[...nav.roots, ...nav.stack].map((frame, index) => {
          const depth = index - nav.roots.length;
          const parent = depth > 0 ? nav.stack[depth - 1] : depth === 0 ? root : null;
          const visible = frame.id === current.id;
          return <Frame key={frame.id} frame={frame} backLabel={parent?.label ?? ''}
            active={visible && !blocked} visible={visible} />;
        })}
      </main>
    </div>
  </>;
}

export const App: React.FC = () => {
  const game = useGameStore(s => s.game);
  const transitioning = useGameStore(s => s.transitioning);
  const screen = useGameStore(s => s.screen);
  const toast = useGameStore(s => s.toast);
  const reincarnateModalOpen = useGameStore(s => s.reincarnateModalOpen);
  const saveModalOpen = useGameStore(s => s.saveModalOpen);
  const snapshotCity = useGameStore(s => s.snapshotModalCityId);
  const snapshot = snapshotCity && game?.cities[snapshotCity]?.lastBattleSnapshot;
  const session = useGameStore(s => s.nav.roots[0].id);
  const {
    initStore, startClockLoop, closeBattleWatch, stepWatchedBattleUnit, stepWatchedBattle,
    autoResolveWatchedBattle, retreatWatchedUnit, retreatAllWatchedUnits, setSnapshotModalCityId, clearToast,
  } = useGameStore.getState();

  useEffect(() => {
    initStore().catch(() => {});
  }, [initStore]);

  useEffect(() => {
    return startClockLoop();
  }, [startClockLoop]);

  const watchingBattleCityId = game?.watchingBattleCityId ?? null;
  const watchedBattle =
    game && watchingBattleCityId ? game.activeBattles[watchingBattleCityId] ?? null : null;
  const gamePhase = game?.phase ?? null;

  useEffect(() => {
    if (screen === 'title' || !game) {
      soundEngine.setBgmTrack(BGM_ASSET_KEYS.title);
    } else if (watchedBattle) {
      soundEngine.setBgmTrack(
        watchedBattle.isLuoyang ? BGM_ASSET_KEYS.luoyang : BGM_ASSET_KEYS.battle,
      );
    } else if (gamePhase === 'luoyang_conquered' || reincarnateModalOpen) {
      soundEngine.setBgmTrack(BGM_ASSET_KEYS.victory);
    } else {
      soundEngine.setBgmTrack(BGM_ASSET_KEYS.world);
    }
  }, [
    screen,
    Boolean(game),
    watchedBattle?.id,
    watchedBattle?.isLuoyang,
    gamePhase,
    reincarnateModalOpen,
  ]);

  const title = screen === 'title' || !game;
  const blocked = saveModalOpen || reincarnateModalOpen || !!watchedBattle || !!snapshot;
  return <div className="gf-app-shell" inert={transitioning}>
    <div className="wc53-screen" inert={blocked} hidden={!title && !!watchedBattle} key={session}>
      {title ? <NewCampaignModal /> : game.choosingVault
        ? <ReincarnationVaultPanel /> : <Campaign game={game} blocked={blocked} />}
    </div>
    {!title && !game.choosingVault && <>
      {watchedBattle && <div className="wc53-watch" role="dialog" aria-modal aria-label="实时观战">
        <BattleGridCanvas key={watchedBattle.id} battle={watchedBattle}
          onStepUnit={stepWatchedBattleUnit} onStepRound={stepWatchedBattle}
          onAutoResolve={autoResolveWatchedBattle} onRetreatUnit={retreatWatchedUnit}
          onRetreatAll={retreatAllWatchedUnits} onCloseWatch={closeBattleWatch} />
      </div>}
      {snapshot && <LastBattleSnapshotModal snapshot={snapshot} currentDay={game.day}
        onClose={() => setSnapshotModalCityId(null)} />}
      <ReincarnationModal />
    </>}
    <SaveLoadModal />
    {toast && <div className={`gf-toast ${toast.kind}`} onClick={clearToast} role="status">{toast.text}</div>}
  </div>;
};

export default App;
