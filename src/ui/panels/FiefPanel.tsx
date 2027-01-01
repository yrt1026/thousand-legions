import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeftRight,
  BookOpen,
  CheckCircle2,
  Coins,
  Hammer,
  MapPin,
  Pickaxe,
  Plus,
  ShieldPlus,
  Users,
  X,
} from 'lucide-react';
import {
  BUILDING_LIST,
  BUILDINGS,
  FIEF_UNLOCK_ROWS,
  TECH_LIST,
  TECHS,
  TROOP_LIST,
  TROOPS,
  WASTELAND_GOLD_COSTS,
  getBuildingLevelRow,
} from '../../data';
import {
  calculateFiefDailyProduction,
  computeEmpireModifiers,
  countFiefReserveTroops,
  getBuildTimeDays,
  getDailyRecruitCapacity,
  getExchangeQuote,
  getFiefBuildingLevel,
  getFiefDailyRecruitPoints,
  getFiefLimit,
  getFiefMaxRecruitPoints,
  getHighestBuildingLevel,
  getMarketFeePct,
  getRecruitCost,
  getResearchSpeedPct,
  getSharedWarehouseCap,
} from '../../engine/economy';
import type { BuildingId, ResourceType, TroopTypeId } from '../../types/config';
import { AssetImage, useAssetUrl } from '../assets/AssetImage';
import {
  BG_ASSET_KEYS,
  BUILDING_ASSET_KEYS,
  BUILDING_VISUAL_META,
  ITEM_ASSET_KEYS,
  RESOURCE_META,
  TROOP_CATEGORY_META,
} from '../assets/AssetRegistry';
import { useGameStore } from '../../store/useGameStore';
import { useNav } from '../navigation';
import './FiefPanel.css';

type RightTab = 'recruit' | 'tech' | 'market';
const tabs: Partial<Record<BuildingId, RightTab>> = { barracks: 'recruit', academy: 'tech', market: 'market' };

export const FiefPanel: React.FC = () => {
  const game = useGameStore((s) => s.game);
  const { route, active, label, dirty, go } = useNav();
  const [selection, setSelection] = useState(() => {
    const id = route.fiefId ?? (route.cityId ? game?.cities[route.cityId]?.fiefId : game && Object.keys(game.fiefs)[0]);
    return { id, cityId: route.cityId ?? (id ? game?.fiefs[id]?.cityId : undefined) };
  });
  const fief = selection.id && game?.fiefs[selection.id];
  const dispatchCommand = useGameStore((s) => s.dispatchCommand);

  const [selectedPlotIdx, setSelectedPlotIdx] = useState(() => {
    if (!fief || !route.item) return 0;
    return fief.plots.filter(p => p.buildingId === route.item).sort((a, b) => b.level - a.level)[0]?.index
      ?? fief.buildQueue.find(q => q.buildingId === route.item)?.plotIndex
      ?? fief.plots.find(p => p.status === 'open' && !p.buildingId && !fief.buildQueue.some(q => q.plotIndex === p.index))?.index
      ?? fief.plots.find(p => p.status === 'wasteland')?.index ?? 0;
  });
  const [rightTab, setRightTab] = useState<RightTab>(route.tab === 'tech' || route.tab === 'market' ? route.tab : 'recruit');
  const [selectedTroop, setSelectedTroop] = useState(route.troopId);
  const [selectedTech, setSelectedTech] = useState(route.techId);
  const [buildingFocus, setBuildingFocus] = useState(route.tab === 'build' && !!route.item);
  const detail = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const pendingFocus = useRef(true);
  const [recruitCounts, setRecruitCounts] = useState<Record<string, number>>({});
  const [swapFrom, setSwapFrom] = useState<ResourceType>('food');
  const [swapTo, setSwapTo] = useState<ResourceType>('copper');
  const [swapAmount, setSwapAmount] = useState<number>(1000);
  const [createCityId, setCreateCityId] = useState('');
  const [relocateOpen, setRelocateOpen] = useState<boolean>(false);
  const [relocateTargetCityId, setRelocateTargetCityId] = useState<string>('');
  const [confirmDiscardReserve, setConfirmDiscardReserve] = useState<boolean>(false);
  const fiefBgUrl = useAssetUrl(BG_ASSET_KEYS.fiefValley);

  const fiefList = useMemo(() => (game ? Object.values(game.fiefs) : []), [game]);
  const title = buildingFocus ? '封地建设' : rightTab === 'recruit' ? `兵营${selectedTroop ? ` · ${TROOPS[selectedTroop]?.name ?? '兵种失效'}` : ''}`
    : rightTab === 'tech' ? `书院${selectedTech ? ` · ${TECHS[selectedTech]?.name ?? '科技失效'}` : ''}` : '市场';
  useEffect(() => { if (active) label(title); }, [active, label, title]);
  useEffect(() => { if (active) dirty(relocateOpen); }, [active, dirty, relocateOpen]);
  useEffect(() => {
    if (!active || !pendingFocus.current) return;
    pendingFocus.current = false;
    if (buildingFocus) detail.current?.scrollIntoView({ block: 'nearest' });
    else list.current?.querySelector('[aria-current="true"]')?.scrollIntoView({ block: 'nearest' });
  }, [active, rightTab, buildingFocus, selectedPlotIdx]);
  const switchTab = (tab: RightTab) => {
    pendingFocus.current = true;
    setBuildingFocus(false);
    setRightTab(tab);
  };

  if (!game || !fief || fief.cityId !== selection.cityId || game.cities[fief.cityId]?.owner !== 'player' || game.cities[fief.cityId].fiefId !== fief.id) {
    return (
      <div className="gf-panel" style={{ alignItems: 'center', justifyContent: 'center' }}>
        <div style={{ color: 'var(--text-secondary)' }}>原城无可用封地（未建立、已迁出或不再归我方），不能跨城发兵。</div>
        {selection.cityId && <button className="gf-btn" onClick={() => go({ panel: 'map', cityId: selection.cityId })}>返回驻地</button>}
        {selection.cityId && game?.cities[selection.cityId]?.owner === 'player' && <button className="gf-btn" onClick={() => go({ panel: 'dispatch', cityId: selection.cityId, mode: 'transfer' })}>调兵到此</button>}
        {fiefList.map(f => <button className="gf-btn" key={f.id} onClick={() => setSelection({ id: f.id, cityId: f.cityId })}>{f.name}</button>)}
      </div>
    );
  }

  const mods = computeEmpireModifiers(game);
  const fiefLimit = getFiefLimit(game);
  const warehouseCap = getSharedWarehouseCap(game);
  const dailyProd = calculateFiefDailyProduction(game, fief, mods);
  const city = game.cities[fief.cityId];
  const mansionLv = getFiefBuildingLevel(fief, 'mansion') || 1;
  const barracksLv = getFiefBuildingLevel(fief, 'barracks');
  const maxAcademyLv = getHighestBuildingLevel(game, 'academy');
  const researchSpeedPct = getResearchSpeedPct(maxAcademyLv, mods);
  const marketFeePct = getMarketFeePct(game, mods);
  const marketOpen = mods.marketZeroFee || getHighestBuildingLevel(game, 'market') > 0;
  const quote = getExchangeQuote(swapAmount, marketFeePct, warehouseCap - game.resources[swapTo]);

  const selectedPlot = fief.plots[selectedPlotIdx] ?? fief.plots[0];
  const useTab = selectedPlot.buildingId && tabs[selectedPlot.buildingId];
  const place = { panel: 'fief', cityId: city.id, fiefId: fief.id } as const;
  const alreadyOpenWastelands = fief.plots.slice(18).filter((p) => p.status !== 'wasteland').length;
  const nextWastelandCost =
    WASTELAND_GOLD_COSTS[alreadyOpenWastelands] ??
    WASTELAND_GOLD_COSTS[WASTELAND_GOLD_COSTS.length - 1];

  const availableEmptyCities = Object.values(game.cities).filter(
    (c) => c.owner === 'player' && !c.fiefId,
  );
  const reserveTroopsTotal = countFiefReserveTroops(fief);
  const createCity = createCityId ? availableEmptyCities.find(c => c.id === createCityId) : availableEmptyCities[0];
  const createCost = FIEF_UNLOCK_ROWS[Math.min(fiefList.length, FIEF_UNLOCK_ROWS.length - 1)];
  const fiefOrder = Math.max(1, Object.keys(game.fiefs).indexOf(fief.id) + 1);
  const relocateRow =
    FIEF_UNLOCK_ROWS.find((r) => r.fiefIndex === fiefOrder) ??
    FIEF_UNLOCK_ROWS[FIEF_UNLOCK_ROWS.length - 1];
  const effectiveRelocateTargetId =
    availableEmptyCities.some((c) => c.id === relocateTargetCityId)
      ? relocateTargetCityId
      : '';
  const relocateTargetCity = effectiveRelocateTargetId
    ? game.cities[effectiveRelocateTargetId]
    : null;

  const autoTemplateOptions: Array<{ id: BuildingId; label: string }> = [
    { id: 'farm', label: '农' },
    { id: 'lumber', label: '林' },
    { id: 'mine', label: '矿' },
    { id: 'house', label: '民' },
    { id: 'barracks', label: '兵' },
    { id: 'warehouse', label: '仓' },
    { id: 'academy', label: '书' },
    { id: 'mansion', label: '邸' },
  ];

  const toggleAutoTemplate = (id: BuildingId) => {
    const cur = fief.autoBuildTemplate;
    const next = cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id];
    dispatchCommand({ type: 'SET_AUTO_BUILD_TEMPLATE', fiefId: fief.id, template: next });
  };

  const renderPlotCard = (plotIndex: number) => {
    const plot = fief.plots[plotIndex];
    if (!plot) return null;
    const queueItem = fief.buildQueue.find((q) => q.plotIndex === plotIndex);
    const isSelected = selectedPlot.index === plotIndex;
    const isWasteland = plot.status === 'wasteland';
    const isFixed = plot.status === 'fixed';
    const bCfg = plot.buildingId ? BUILDINGS[plot.buildingId] : null;
    const bVis = plot.buildingId ? BUILDING_VISUAL_META[plot.buildingId] : null;
    const pct =
      queueItem && queueItem.totalDays > 0
        ? Math.min(100, Math.round(((queueItem.totalDays - queueItem.remainingDays) / queueItem.totalDays) * 100))
        : 0;

    return (
      <button
        key={plotIndex}
        onClick={() => {
          setSelectedPlotIdx(plotIndex);
          setBuildingFocus(true);
          detail.current?.scrollIntoView({ block: 'nearest' });
        }}
        className={`gf-plot-tile ${isSelected ? 'selected' : ''} ${isFixed ? 'fixed' : ''} ${isWasteland ? 'wasteland' : ''} ${queueItem ? 'building' : ''}`}
      >
        <div
          style={{
            width: '100%',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            fontSize: 9.5,
            color: 'var(--text-muted)',
          }}
        >
          <span>#{plotIndex}</span>
          {plot.level > 0 && (
            <span className="gf-badge gf-badge-gold" style={{ padding: '0 4px', fontSize: 9 }}>
              Lv.{plot.level}
            </span>
          )}
          {isWasteland && (
            <span className="gf-badge gf-badge-orange" style={{ padding: '0 4px', fontSize: 9 }}>
              荒
            </span>
          )}
        </div>

        {bCfg && bVis ? (
          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 2 }}>
            <AssetImage
              assetKey={plot.buildingId ? BUILDING_ASSET_KEYS[plot.buildingId] : null}
              alt={bCfg.name}
              style={{ width: 38, height: 38, objectFit: 'contain' }}
              fallback={
                <div
                  style={{
                    width: 34,
                    height: 34,
                    borderRadius: '50%',
                    background: `radial-gradient(circle, ${bVis.accent} 0%, #171510 100%)`,
                    border: `1.5px solid ${bVis.color}`,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    fontFamily: 'var(--font-serif)',
                    fontSize: 17,
                    fontWeight: 800,
                    color: bVis.color,
                  }}
                >
                  {bVis.glyph}
                </div>
              }
            />
            <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--text-primary)' }}>
              {bCfg.name}
            </div>
          </div>
        ) : isWasteland ? (
          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 2 }}>
            <AssetImage
              assetKey={BUILDING_ASSET_KEYS.wasteland}
              alt="荒地"
              style={{ width: 36, height: 36, objectFit: 'contain' }}
              fallback={<Pickaxe size={18} color="var(--gold-main)" />}
            />
            <div style={{ fontSize: 10.5, color: 'var(--gold-bright)', fontWeight: 700 }}>
              开垦 {nextWastelandCost}金
            </div>
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 2, opacity: 0.72 }}>
            <AssetImage
              assetKey={BUILDING_ASSET_KEYS.openPlot}
              alt="空地"
              style={{ width: 34, height: 34, objectFit: 'contain', opacity: 0.85 }}
              fallback={<Plus size={18} color="var(--text-secondary)" />}
            />
            <div style={{ fontSize: 10.5, color: 'var(--text-secondary)' }}>空闲地块</div>
          </div>
        )}

        {queueItem ? (
          <div style={{ width: '100%' }}>
            <div className="gf-progress" style={{ height: 4 }}>
              <div className="gf-progress-fill jade" style={{ width: `${pct}%` }} />
            </div>
            <div style={{ fontSize: 9, color: 'var(--jade-bright)', marginTop: 1 }}>
              剩 {queueItem.remainingDays.toFixed(1)}日
            </div>
          </div>
        ) : (
          <div style={{ fontSize: 9.5, color: 'var(--text-muted)' }}>
            {isFixed ? '核心固定' : isWasteland ? `黄金荒地` : plot.buildingId ? '点击升级' : '点击建造'}
          </div>
        )}
      </button>
    );
  };

  const reserveEntries = (Object.entries(fief.reserveTroops) as Array<[TroopTypeId, number]>).filter(
    ([, n]) => n > 0,
  );
  const woundedEntries = (Object.entries(fief.woundedTroops) as Array<[TroopTypeId, number]>).filter(
    ([, n]) => n > 0,
  );

  return (
    <div className="gf-panel fief-frame">
      {/* 多封地切换页签与日产概览 */}
      <div
        className="gf-card"
        style={{
          padding: '8px 12px',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          flexWrap: 'wrap',
          gap: 10,
          flexShrink: 0,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
          {fiefList.map((f) => {
            const active = f.id === fief.id;
            return (
              <button
                key={f.id}
                className={`gf-btn gf-btn-sm ${active ? 'gf-btn-gold' : ''}`}
                onClick={() => setSelection({ id: f.id, cityId: f.cityId })}
              >
                {f.name}
              </button>
            );
          })}
          <button className="gf-btn gf-btn-sm" onClick={() => go({ panel: 'map', cityId: city.id })}><MapPin size={12} />定位沙盘 · {city.name}</button>
          {!!availableEmptyCities.length && fiefList.length < fiefLimit && (
            <>
              <select className="gf-select" aria-label="新封地城池" value={createCity?.id ?? ''}
                onChange={e => setCreateCityId(e.target.value)}>
                {!createCity && <option value="" disabled>原城已失效，请重选</option>}
                {availableEmptyCities.map(c => (
                  <option key={c.id} value={c.id}>
                    {c.name} · 肥{c.production.fertilityPct + c.production.tempFertilityBonusPct}% 林{c.production.forestPct}% 矿{c.production.orePct}%
                  </option>
                ))}
              </select>
              <button className="gf-btn gf-btn-sm gf-btn-jade"
                disabled={!createCity} onClick={() => {
                  if (!createCity) return;
                  const res = dispatchCommand({ type: 'CREATE_FIEF', cityId: createCity.id }, `已在【${createCity.name}】建立新封地！`);
                  if (res.ok) { setSelection({ id: createCity.fiefId, cityId: createCity.id }); setCreateCityId(''); }
                }}>
                <Plus size={12} /> 建封地 · 铜{createCost.createCopper} 粮{createCost.createFood}
              </button>
            </>
          )}
          <span className="gf-badge">
            封地 {fiefList.length}/{fiefLimit}
          </span>
          <button
            className="gf-btn gf-btn-sm"
            onClick={() => {
              setConfirmDiscardReserve(false);
              setRelocateTargetCityId(availableEmptyCities[0]?.id ?? '');
              setRelocateOpen(true);
            }}
          >
            <MapPin size={12} /> 封地迁城（卡 {game.items.relocateCard}）
          </button>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 10, fontSize: 11.5 }}>
          <span style={{ color: 'var(--text-secondary)' }}>
            肥沃 <strong style={{ color: 'var(--gold-bright)' }}>{(city?.production.fertilityPct ?? 100) + (city?.production.tempFertilityBonusPct ?? 0)}%</strong> ·
            林地 <strong style={{ color: 'var(--jade-bright)' }}>{city?.production.forestPct ?? 100}%</strong> ·
            矿藏 <strong style={{ color: 'var(--sky-bright)' }}>{city?.production.orePct ?? 100}%</strong>
          </span>
          <span className="gf-badge gf-badge-gold">
            日产 粮+{dailyProd.food} 木+{dailyProd.wood} 铁+{dailyProd.iron} 铜+{dailyProd.copper}
          </span>
        </div>
      </div>

      {/* 主体双栏 */}
      <div className="fief-columns">
        {/* 左侧：24 格封地网格 + 队列 + 选中地块操作 */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10, minHeight: 0, overflow: 'auto' }}>
          <div
            className="gf-card"
            style={{
              padding: 12,
              background: fiefBgUrl
                ? `linear-gradient(180deg, rgba(17,16,14,0.82), rgba(17,16,14,0.92)), url("${fiefBgUrl}") center/cover no-repeat`
                : undefined,
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
              <span className="gf-card-title">
                <Hammer size={15} /> {fief.name} · 24 格规划（共享仓上限 {warehouseCap.toLocaleString()}）
              </span>
              <span style={{ fontSize: 11, color: 'var(--text-secondary)' }}>
                官邸 Lv.{mansionLv}（建筑上限）· 双并发队列 {fief.buildQueue.length}/2
              </span>
            </div>

            <div className="gf-fief-grid">
              {fief.plots.map((p) => renderPlotCard(p.index))}
            </div>

            {/* 并发建造队列 + 自动排队模板 */}
            <div
              style={{
                marginTop: 10,
                paddingTop: 10,
                borderTop: '1px solid rgba(122,96,46,0.32)',
                display: 'grid',
                gridTemplateColumns: '1fr 1fr',
                gap: 10,
              }}
            >
              <div>
                <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--gold-bright)', marginBottom: 4 }}>
                  施工队列（{fief.buildQueue.length}/2）
                </div>
                {fief.buildQueue.length === 0 ? (
                  <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>当前无在建工程，点击上方地块开工</div>
                ) : (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
                    {fief.buildQueue.map((q) => {
                      const pct = Math.min(
                        100,
                        Math.round(((q.totalDays - q.remainingDays) / Math.max(0.01, q.totalDays)) * 100),
                      );
                      return (
                        <div key={q.id}>
                          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11 }}>
                            <span>
                              #{q.plotIndex} {BUILDINGS[q.buildingId]?.name} → Lv.{q.targetLevel}
                            </span>
                            <span className="gf-mono" style={{ color: 'var(--jade-bright)' }}>
                              {q.remainingDays.toFixed(1)}日
                            </span>
                          </div>
                          <div className="gf-progress" style={{ height: 5, marginTop: 2 }}>
                            <div className="gf-progress-fill jade" style={{ width: `${pct}%` }} />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              <div>
                <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--gold-bright)', marginBottom: 4 }}>
                  自动续建模板（点击开关）
                </div>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
                  {autoTemplateOptions.map((opt) => {
                    const active = fief.autoBuildTemplate.includes(opt.id);
                    return (
                      <button
                        key={opt.id}
                        className={`gf-btn gf-btn-sm ${active ? 'gf-btn-jade' : ''}`}
                        onClick={() => toggleAutoTemplate(opt.id)}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          </div>

          {/* 选中地块详情与建造/升级按钮 */}
          <div ref={detail}
            className="gf-card"
            style={{
              padding: 12,
              background: fiefBgUrl
                ? `linear-gradient(180deg, rgba(17,16,14,0.82), rgba(17,16,14,0.92)), url("${fiefBgUrl}") center/cover no-repeat`
                : undefined,
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
              <span className="gf-card-title">
                地块 #{selectedPlot.index} ·{' '}
                {selectedPlot.status === 'wasteland'
                  ? '黄金荒地'
                  : selectedPlot.buildingId
                    ? `${BUILDINGS[selectedPlot.buildingId].name} (Lv.${selectedPlot.level})`
                    : '空闲可建地块'}
              </span>
              {useTab && selectedPlot.buildingId && <button className="gf-btn gf-btn-sm gf-btn-jade" onClick={() => go({ ...place, tab: useTab })}>
                使用{BUILDINGS[selectedPlot.buildingId].name}</button>}
            </div>
            {buildingFocus && route.item && !fief.plots.some(p => p.buildingId === route.item) && <div className="fief-note">
              本城尚无{BUILDING_LIST.find(b => b.id === route.item)?.name}，请先在空地建造；没有空地时可开垦荒地。
            </div>}

            {selectedPlot.status === 'wasteland' ? (
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
                <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                  开垦后可自由兴建任意资源或功能建筑。当前拥有黄金{' '}
                  <strong style={{ color: 'var(--gold-bright)' }}>{game.gold}</strong>。
                </div>
                <button
                  className="gf-btn gf-btn-gold"
                  disabled={game.gold < nextWastelandCost}
                  onClick={() =>
                    dispatchCommand(
                      { type: 'OPEN_WASTELAND', fiefId: fief.id, plotIndex: selectedPlot.index },
                      `已开垦地块 #${selectedPlot.index}`,
                    )
                  }
                >
                  <Coins size={13} /> 耗 {nextWastelandCost} 黄金开垦
                </button>
              </div>
            ) : fief.buildQueue.some(q => q.plotIndex === selectedPlot.index) ? (
              <span className="gf-badge gf-badge-jade">施工中 · 进度见施工队列</span>
            ) : selectedPlot.buildingId ? (
              (() => {
                const cfg = BUILDINGS[selectedPlot.buildingId];
                const curRow = getBuildingLevelRow(cfg.id, selectedPlot.level);
                const nextLv = selectedPlot.level + 1;
                const nextRow = nextLv <= cfg.maxLevel ? getBuildingLevelRow(cfg.id, nextLv) : null;
                const needsMansion = cfg.id !== 'mansion' && nextLv > mansionLv;
                return (
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
                    <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                      <div style={{ color: 'var(--text-primary)', marginBottom: 3 }}>{cfg.description}</div>
                      {needsMansion && nextRow && <button className="gf-btn gf-btn-sm" onClick={() => setSelectedPlotIdx(0)}>需官邸 Lv.{nextLv} · 去官邸</button>}
                      <div>
                        当前效果：<strong style={{ color: 'var(--gold-bright)' }}>{curRow.effectValue.toLocaleString()}</strong>
                        {nextRow && (
                          <>
                            {' '}→ 下级 <strong style={{ color: 'var(--jade-bright)' }}>{nextRow.effectValue.toLocaleString()}</strong>
                            {' '}（木 {nextRow.costWood} / 铁 {nextRow.costIron} / 铜 {nextRow.costCopper} / 约 {getBuildTimeDays(fief, nextRow.buildDays, mods).toFixed(2)}日）
                          </>
                        )}
                      </div>
                    </div>
                    {nextRow ? (
                      <button
                        className="gf-btn gf-btn-gold"
                        disabled={needsMansion}
                        onClick={() =>
                          dispatchCommand(
                            {
                              type: 'BUILD_OR_UPGRADE',
                              fiefId: fief.id,
                              plotIndex: selectedPlot.index,
                              buildingId: cfg.id,
                            },
                            `已加入施工队列：${cfg.name} → Lv.${nextLv}`,
                          )
                        }
                      >
                        升级 Lv.{nextLv}
                      </button>
                    ) : (
                      <span className="gf-badge gf-badge-gold">已满级</span>
                    )}
                  </div>
                );
              })()
            ) : (
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 7 }}>
                {BUILDING_LIST.filter((b) => b.fixedPlotIndex === undefined).map((b) => {
                  const row = getBuildingLevelRow(b.id, 1);
                  const vis = BUILDING_VISUAL_META[b.id];
                  return (
                    <button
                      key={b.id}
                      className="gf-btn"
                      style={{
                        flexDirection: 'column',
                        alignItems: 'flex-start',
                        padding: '7px 9px',
                        gap: 2,
                      }}
                      onClick={() =>
                        dispatchCommand(
                          {
                            type: 'BUILD_OR_UPGRADE',
                            fiefId: fief.id,
                            plotIndex: selectedPlot.index,
                            buildingId: b.id,
                          },
                          `已开始兴建【${b.name}】`,
                        )
                      }
                    >
                      <div style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
                        <span style={{ color: vis.color, fontFamily: 'var(--font-serif)', fontWeight: 800 }}>
                          {vis.glyph}
                        </span>
                        <span>{b.name}</span>
                      </div>
                      <span style={{ fontSize: 9.5, color: 'var(--text-muted)' }}>
                        木{row.costWood} 铁{row.costIron} 铜{row.costCopper} · {getBuildTimeDays(fief, row.buildDays, mods).toFixed(2)}日
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        {/* 右侧：兵营募兵 / 书院科技 / 市场兑换 */}
        <div className="gf-card" style={{ display: 'flex', flexDirection: 'column', minHeight: 0, overflow: 'hidden' }}>
          <div className="gf-tabs">
            <button
              className={`gf-tab ${rightTab === 'recruit' ? 'active' : ''}`}
              onClick={() => switchTab('recruit')}
            >
              <ShieldPlus size={13} /> 兵营募兵
            </button>
            <button
              className={`gf-tab ${rightTab === 'tech' ? 'active' : ''}`}
              onClick={() => switchTab('tech')}
            >
              <BookOpen size={13} /> 书院科技
            </button>
            <button
              className={`gf-tab ${rightTab === 'market' ? 'active' : ''}`}
              onClick={() => switchTab('market')}
            >
              <ArrowLeftRight size={13} /> 市场兑换
            </button>
          </div>

          <div ref={list} style={{ flex: 1, overflow: 'auto', padding: 12, display: 'flex', flexDirection: 'column', gap: 10 }}>
            {rightTab === 'recruit' && (() => {
              const dailyPts = getFiefDailyRecruitPoints(game, fief, mods);
              const maxPts = getFiefMaxRecruitPoints(game, fief, mods);
              const curPts = Math.floor(fief.recruitPoints ?? 0);
              const basePts = fief.plots.reduce((sum, plot) => {
                if (plot.buildingId === 'barracks' && plot.level > 0) {
                  return sum + (getBuildingLevelRow('barracks', plot.level)?.effectValue ?? 0);
                }
                return sum;
              }, 0);
              const ptsPct = maxPts > 0 ? Math.min(100, Math.round((curPts / maxPts) * 100)) : 0;

              return (
              <>
                <div
                  style={{
                    padding: '9px 11px',
                    borderRadius: 6,
                    background: 'rgba(17,16,14,0.75)',
                    border: '1px solid rgba(200,162,83,0.45)',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 6,
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 12 }}>
                    <strong style={{ color: 'var(--gold-bright)' }}>
                      兵营征兵点：{curPts.toLocaleString()} / {maxPts.toLocaleString()}（10 日上限）
                    </strong>
                    <span className="gf-badge gf-badge-jade">
                      {maxPts > 0 && curPts >= maxPts ? '已满 · 暂停产出' : `日产 +${dailyPts.toLocaleString()}`}
                      {mods.recruitPointProdPct > 0
                        ? `（基础 ${basePts} · 加成 +${mods.recruitPointProdPct.toFixed(0)}%）`
                        : ''}
                    </span>
                  </div>
                  <div className="gf-progress" style={{ height: 7 }}>
                    <div
                      className="gf-progress-fill"
                      style={{
                        width: `${ptsPct}%`,
                        background: ptsPct >= 95 ? 'var(--orange)' : 'var(--gold-main)',
                      }}
                    />
                  </div>
                  <div style={{ fontSize: 11, color: 'var(--text-secondary)' }}>
                    兵营最高 <strong style={{ color: 'var(--gold-bright)' }}>Lv.{barracksLv}</strong> ·
                    日训步/骑 <strong style={{ color: 'var(--jade-bright)' }}>{getDailyRecruitCapacity(fief, 'infantry', mods)}</strong> ·
                    弓 <strong style={{ color: 'var(--sky-bright)' }}>{getDailyRecruitCapacity(fief, 'archer', mods)}</strong>
                  </div>
                </div>

                {/* 预备兵与伤兵概览 */}
                <div className="fief-links"><button className="gf-btn gf-btn-sm" disabled={!reserveEntries.length}
                  onClick={() => dispatchCommand({ type: 'AUTO_ASSIGN_RESERVE', fiefId: fief.id }, '已将预备兵一键编入闲置武将！')}>
                  <Users size={12} /> 预备兵一键编组</button>
                  {!reserveEntries.length && '暂无预备兵'}
                  {Object.values(game.generals).filter(g => g.currentCityId === city.id && g.status === 'idle').map(g => <button className="gf-btn gf-btn-sm" key={g.id}
                    onClick={() => go({ panel: 'generals', tab: 'combat', generalId: g.id, troopId: selectedTroop })}>{g.name} · 编组</button>)}
                </div>
                {(reserveEntries.length > 0 || woundedEntries.length > 0) && (
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5 }}>
                    {reserveEntries.map(([tid, cnt]) => (
                      <span key={tid} className="gf-badge gf-badge-jade">
                        {TROOPS[tid]?.name ?? tid} ×{cnt}
                      </span>
                    ))}
                    {woundedEntries.map(([tid, cnt]) => (
                      <span key={`w_${tid}`} className="gf-badge gf-badge-crimson">
                        伤:{TROOPS[tid]?.name ?? tid} ×{cnt}
                      </span>
                    ))}
                  </div>
                )}

                {/* 募兵队列 */}
                {fief.recruitQueue.length > 0 && (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
                    <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--gold-bright)' }}>
                      正在募兵（{fief.recruitQueue.length} 批）
                    </div>
                    {fief.recruitQueue.slice(0, 3).map((rq) => {
                      const pct = Math.min(100, Math.round(((rq.totalCount - rq.remainingCount) / rq.totalCount) * 100));
                      return (
                        <div key={rq.id}>
                          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11 }}>
                            <span>{TROOPS[rq.troopTypeId]?.name}</span>
                            <span className="gf-mono">余 {rq.remainingCount}/{rq.totalCount}</span>
                          </div>
                          <div className="gf-progress" style={{ height: 5 }}>
                            <div className="gf-progress-fill sky" style={{ width: `${pct}%` }} />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}

                {/* 12 类兵种列表（步/骑/弓 × 1~4 级） */}
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  {TROOP_LIST.map((tr) => {
                    const locked =
                      barracksLv < tr.requiredBarracksLevel ||
                      (game.techs[tr.requiredTechId] ?? 0) < tr.requiredTechLevel;
                    const catMeta = TROOP_CATEGORY_META[tr.category];
                    const qty = recruitCounts[tr.id] ?? 100;
                    const { neededPoints: needPts, totalCost } = getRecruitCost(tr.id, qty, mods);
                    const lackPts = curPts < needPts;
                    const lackResources = (['wood', 'iron', 'copper', 'food'] as const).some(k => game.resources[k] < totalCost[k]);
                    return (
                      <div
                        key={tr.id}
                        data-troop={tr.id} aria-current={selectedTroop === tr.id}
                        onClick={() => setSelectedTroop(tr.id)}
                        style={{
                          padding: '7px 9px',
                          borderRadius: 6,
                          border: '1px solid rgba(122,96,46,0.35)',
                          background: locked ? 'rgba(17,16,14,0.45)' : 'rgba(34,31,25,0.8)',
                          flexWrap: 'wrap',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: 8,
                        }}
                      >
                        <div style={{ minWidth: 0 }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 5, flexWrap: 'wrap' }}>
                            <span className="gf-badge" style={{ color: catMeta.color, borderColor: catMeta.color }}>
                              {catMeta.short}
                            </span>
                            <button className="gf-btn gf-btn-sm" onClick={() => setSelectedTroop(tr.id)}>{tr.name}</button>
                            <span>预备 {fief.reserveTroops[tr.id] ?? 0}</span>
                            <span className="gf-badge gf-badge-gold" style={{ fontSize: 9.5, padding: '0 4px' }}>
                              征兵点 {tr.recruitPointCost}
                            </span>
                            <span className="gf-badge" style={{ fontSize: 9.5, padding: '0 4px' }}>
                              战耗 {tr.battleGrainPerTroop}/回合
                            </span>
                          </div>
                          <div style={{ fontSize: 10.5, color: 'var(--text-muted)', marginTop: 2 }}>
                            攻{tr.atk} 防{tr.def} 血{tr.hp} · 移{tr.gridMove} 射{tr.gridRange} ·
                            本批粮{totalCost.food} 木{totalCost.wood} 铁{totalCost.iron} 铜{totalCost.copper}
                            {tr.tier >= 3 && mods.highTierCostReducePct > 0 && `（已减${mods.highTierCostReducePct}%）`}
                          </div>
                          <div style={{ fontSize: 10, color: locked ? 'var(--crimson-bright)' : 'var(--text-secondary)' }}>
                            解锁：兵营 Lv.{tr.requiredBarracksLevel} · {TECHS[tr.requiredTechId]?.name} Lv.{tr.requiredTechLevel}
                            {!locked && (
                              <span style={{ color: lackPts ? 'var(--orange)' : 'var(--jade-bright)' }}>
                                {' '}· 需点 {needPts.toLocaleString()}
                              </span>
                            )}
                          </div>
                        </div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 4, flexShrink: 0 }}>
                          <input
                            type="number"
                            min={1}
                            step={1}
                            className="gf-input gf-mono"
                            style={{ width: 62, padding: '3px 5px', fontSize: 11 }}
                            value={qty}
                            onFocus={() => setSelectedTroop(tr.id)}
                            onChange={(e) =>
                              setRecruitCounts((prev) => ({
                                ...prev,
                                [tr.id]: Math.max(1, Math.floor(Number(e.target.value) || 0)),
                              }))
                            }
                            disabled={locked}
                          />
                          <button
                            className="gf-btn gf-btn-sm gf-btn-jade"
                            disabled={locked || lackPts || lackResources}
                            onClick={() =>
                              dispatchCommand(
                                { type: 'RECRUIT_TROOPS', fiefId: fief.id, troopTypeId: tr.id, count: qty },
                                `已下达征募令：${tr.name} ×${qty}`,
                              )
                            }
                          >
                            征募
                          </button>
                          {!locked && (lackPts || lackResources) && <span className="fief-note">{lackPts ? '征兵点不足' : '资源不足'}</span>}
                        </div>
                        {locked && <div className="fief-links">
                          {barracksLv < tr.requiredBarracksLevel && <button className="gf-btn gf-btn-sm" onClick={() => go({ ...place, tab: 'build', item: 'barracks', troopId: tr.id })}>
                            去兵营地块 · Lv.{barracksLv} / {tr.requiredBarracksLevel}</button>}
                          {(game.techs[tr.requiredTechId] ?? 0) < tr.requiredTechLevel && <button className="gf-btn gf-btn-sm" onClick={() => go({ ...place, tab: 'tech', techId: tr.requiredTechId, troopId: tr.id })}>
                            去书院 · {TECHS[tr.requiredTechId].name} Lv.{game.techs[tr.requiredTechId] ?? 0} / {tr.requiredTechLevel}</button>}
                        </div>}
                      </div>
                    );
                  })}
                </div>
              </>
              );
            })()}

            {rightTab === 'tech' && (
              <>
                <div
                  style={{
                    padding: '7px 9px',
                    borderRadius: 5,
                    background: 'rgba(17,16,14,0.6)',
                    border: '1px solid rgba(122,96,46,0.3)',
                    fontSize: 11.5,
                    color: 'var(--text-secondary)',
                  }}
                >
                  最高书院 <strong style={{ color: 'var(--gold-bright)' }}>Lv.{maxAcademyLv}</strong> ·
                  研发提速 <strong style={{ color: 'var(--jade-bright)' }}>+{researchSpeedPct.toFixed(1)}%</strong>
                </div>

                {game.activeTechQueue && (
                  <div
                    style={{
                      padding: 9,
                      borderRadius: 6,
                      border: '1px solid var(--jade)',
                      background: 'rgba(61,139,116,0.14)',
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12 }}>
                      <strong style={{ color: 'var(--jade-bright)' }}>
                        研发中：{TECHS[game.activeTechQueue.techId]?.name} → Lv.{game.activeTechQueue.targetLevel}
                      </strong>
                      <span className="gf-mono">剩 {game.activeTechQueue.remainingDays.toFixed(1)}日</span>
                    </div>
                    <div className="gf-progress" style={{ marginTop: 5 }}>
                      <div
                        className="gf-progress-fill jade"
                        style={{
                          width: `${Math.min(
                            100,
                            Math.round(
                              ((game.activeTechQueue.totalDays - game.activeTechQueue.remainingDays) /
                                Math.max(0.01, game.activeTechQueue.totalDays)) *
                                100,
                            ),
                          )}%`,
                        }}
                      />
                    </div>
                  </div>
                )}

                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  {TECH_LIST.map((t) => {
                    const lv = game.techs[t.id] ?? 0;
                    const nextLv = lv + 1;
                    const row = t.levels.find((r) => r.level === nextLv);
                    const isResearching = game.activeTechQueue?.techId === t.id;
                    const lockedByAcademy = maxAcademyLv < nextLv;
                    return (
                      <div
                        key={t.id}
                        data-tech={t.id} aria-current={selectedTech === t.id}
                        onClick={() => setSelectedTech(t.id)}
                        style={{
                          padding: '8px 10px',
                          borderRadius: 6,
                          border: `1px solid ${isResearching ? 'var(--jade-bright)' : 'rgba(122,96,46,0.35)'}`,
                          background: 'rgba(34,31,25,0.8)',
                          display: 'flex',
                          justifyContent: 'space-between',
                          alignItems: 'center',
                          gap: 8,
                        }}
                      >
                        <div style={{ minWidth: 0 }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                            <strong style={{ fontSize: 12.5 }}>{t.name}</strong>
                            <span className="gf-badge gf-badge-purple">
                              Lv.{lv}/{t.maxLevel}
                            </span>
                            {(t.id === 'infantry_tech' || t.id === 'cavalry_tech' || t.id === 'archer_tech') && (
                              <span className="gf-badge gf-badge-gold" style={{ fontSize: 9.5, padding: '0 4px' }}>
                                Lv.5/10/15 解锁 2/3/4 级兵
                              </span>
                            )}
                          </div>
                          <div style={{ fontSize: 10.5, color: 'var(--text-secondary)', marginTop: 2 }}>
                            {t.description}
                          </div>
                          {row && (
                            <div style={{ fontSize: 10, color: 'var(--text-muted)', marginTop: 2 }}>
                              下级耗：铜{row.cost.copper.toLocaleString()}
                              {row.cost.food > 0 ? ` 粮${row.cost.food.toLocaleString()}` : ''}
                              {row.cost.wood > 0 ? ` 木${row.cost.wood.toLocaleString()}` : ''}
                              {row.cost.iron > 0 ? ` 铁${row.cost.iron.toLocaleString()}` : ''} · 约 {Math.max(0.2, row.days / (1 + researchSpeedPct / 100)).toFixed(2)}日
                              {lockedByAcademy ? `（需书院 Lv.${nextLv}）` : ''}
                              {lockedByAcademy && <button className="gf-btn gf-btn-sm" onClick={() => go({ ...place, tab: 'build', item: 'academy' })}>去书院地块</button>}
                            </div>
                          )}
                        </div>
                        {row ? (
                          <button
                            className="gf-btn gf-btn-sm gf-btn-gold"
                            disabled={Boolean(game.activeTechQueue) || lockedByAcademy}
                            onClick={() =>
                              dispatchCommand(
                                { type: 'RESEARCH_TECH', techId: t.id },
                                `开始研发【${t.name}】Lv.${nextLv}`,
                              )
                            }
                          >
                            研发
                          </button>
                        ) : (
                          <span className="gf-badge gf-badge-gold">满级</span>
                        )}
                      </div>
                    );
                  })}
                </div>
              </>
            )}

            {rightTab === 'market' && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                <div
                  style={{
                    padding: 10,
                    borderRadius: 6,
                    border: '1px solid rgba(200,162,83,0.35)',
                    background: 'rgba(17,16,14,0.65)',
                    fontSize: 12,
                  }}
                >
                  {marketOpen ? <div>
                    当前市场损耗率：{' '}
                    <strong style={{ color: marketFeePct === 0 ? 'var(--jade-bright)' : 'var(--gold-bright)' }}>
                      {marketFeePct}%
                    </strong>
                    {marketFeePct === 0 && '（1:1 无损互通！）'}
                  </div> : <div>请先在任一封地建造市场。<button className="gf-btn gf-btn-sm" onClick={() => go({ ...place, tab: 'build', item: 'market' })}>去市场地块</button></div>}
                  <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 3 }}>
                    升级市场可降低四资源互换损耗率；「青」天命开局即享 1:1 零手续费。
                  </div>
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: '1fr auto 1fr', gap: 8, alignItems: 'center' }}>
                  <div>
                    <div style={{ fontSize: 11, color: 'var(--text-secondary)', marginBottom: 3 }}>卖出资源</div>
                    <select
                      className="gf-select"
                      style={{ width: '100%' }}
                      value={swapFrom}
                      onChange={(e) => setSwapFrom(e.target.value as ResourceType)}
                    >
                      {(['food', 'wood', 'iron', 'copper'] as const).map((r) => (
                        <option key={r} value={r}>
                          {RESOURCE_META[r].label}（存 {Math.round(game.resources[r]).toLocaleString()}）
                        </option>
                      ))}
                    </select>
                  </div>
                  <button
                    className="gf-btn gf-btn-sm"
                    style={{ marginTop: 18 }}
                    onClick={() => {
                      const prev = swapFrom;
                      setSwapFrom(swapTo);
                      setSwapTo(prev);
                    }}
                  >
                    <ArrowLeftRight size={13} />
                  </button>
                  <div>
                    <div style={{ fontSize: 11, color: 'var(--text-secondary)', marginBottom: 3 }}>换入资源</div>
                    <select
                      className="gf-select"
                      style={{ width: '100%' }}
                      value={swapTo}
                      onChange={(e) => setSwapTo(e.target.value as ResourceType)}
                    >
                      {(['food', 'wood', 'iron', 'copper'] as const).map((r) => (
                        <option key={r} value={r}>
                          {RESOURCE_META[r].label}（存 {Math.round(game.resources[r]).toLocaleString()}）
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11, marginBottom: 4 }}>
                    <span style={{ color: 'var(--text-secondary)' }}>兑换数量</span>
                    <div style={{ display: 'flex', gap: 4 }}>
                      {[1000, 5000, 20000].map((preset) => (
                        <button
                          key={preset}
                          className="gf-btn gf-btn-sm"
                          onClick={() => setSwapAmount(preset)}
                        >
                          {preset.toLocaleString()}
                        </button>
                      ))}
                    </div>
                  </div>
                  <input
                    type="number"
                    min={1}
                    step={1}
                    className="gf-input gf-mono"
                    style={{ width: '100%' }}
                    value={swapAmount}
                    onChange={(e) => setSwapAmount(Math.max(0, Math.floor(Number(e.target.value) || 0)))}
                  />
                </div>

                <div
                  style={{
                    padding: 10,
                    borderRadius: 6,
                    background: 'rgba(61,139,116,0.14)',
                    border: '1px solid rgba(61,139,116,0.45)',
                    fontSize: 12,
                  }}
                >
                  预计获得{' '}
                  <strong style={{ color: 'var(--jade-bright)' }}>
                    {marketOpen ? quote.received.toLocaleString() : '—'}
                  </strong>{' '}
                  {RESOURCE_META[swapTo].label}
                  {marketOpen && quote.overflow > 0 && <div style={{ color: 'var(--crimson-bright)' }}>仓容不足，溢出 {quote.overflow} 将丢失。</div>}
                </div>

                <button
                  className="gf-btn gf-btn-gold"
                  style={{ width: '100%', padding: '9px 12px' }}
                  disabled={!marketOpen || swapFrom === swapTo || quote.received <= 0 || game.resources[swapFrom] < swapAmount}
                  onClick={() =>
                    dispatchCommand(
                      { type: 'EXCHANGE_RESOURCE', from: swapFrom, to: swapTo, amount: swapAmount },
                      '资源兑换成功！',
                    )
                  }
                >
                  确认兑换
                </button>
              </div>
            )}
          </div>
        </div>
      </div>
      {/* 封地迁城保护弹窗（同城唯一锁 + 未编组散兵防误删保护） */}
      {relocateOpen && (
        <div className="gf-modal-backdrop" onClick={() => setRelocateOpen(false)}>
          <div
            className="gf-modal"
            style={{ width: 540, maxWidth: '94vw' }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="gf-card-header">
              <span className="gf-card-title">
                <AssetImage
                  assetKey={ITEM_ASSET_KEYS.relocateCard}
                  alt="迁城卡"
                  style={{ width: 16, height: 16 }}
                  fallback={<MapPin size={15} />}
                />
                封地迁城 · {fief.name}（同城限 1 封地）
              </span>
              <button className="gf-btn gf-btn-sm" onClick={() => setRelocateOpen(false)}>
                <X size={13} />
              </button>
            </div>

            <div style={{ padding: 15, display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div style={{ fontSize: 12, color: 'var(--text-secondary)', lineHeight: 1.5 }}>
                将当前封地全部 24 格建筑与已开垦荒地整体迁往目标己方空城（保留封地内闲置武将并随迁）。
              </div>

              {availableEmptyCities.length === 0 ? (
                <div
                  style={{
                    padding: 12,
                    borderRadius: 6,
                    background: 'rgba(184,58,54,0.14)',
                    border: '1px solid rgba(184,58,54,0.45)',
                    fontSize: 12,
                    color: '#f5b5b2',
                  }}
                >
                  当前没有尚未建封地的己方城池可供迁入（每座城池严格限制最多 1 座封地）。请先攻克新的野城！
                </div>
              ) : (
                <>
                  <div>
                    <div style={{ fontSize: 11.5, color: 'var(--text-secondary)', marginBottom: 4 }}>
                      选择迁入目标城池（仅显示无现有封地的己方城池）
                    </div>
                    <select
                      className="gf-select"
                      style={{ width: '100%' }}
                      value={effectiveRelocateTargetId}
                      onChange={(e) => { setRelocateTargetCityId(e.target.value); setConfirmDiscardReserve(false); }}
                    >
                      {!effectiveRelocateTargetId && <option value="" disabled>原城已失效，请重选</option>}
                      {availableEmptyCities.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}（肥沃 {c.production.fertilityPct}% · 林地 {c.production.forestPct}% · 矿藏 {c.production.orePct}%）
                        </option>
                      ))}
                    </select>
                  </div>

                  {/* 肥沃 / 林地 / 矿藏对比 */}
                  {city && relocateTargetCity && (
                    <div
                      style={{
                        display: 'grid',
                        gridTemplateColumns: '1fr auto 1fr',
                        gap: 8,
                        alignItems: 'center',
                        padding: 10,
                        borderRadius: 6,
                        background: 'rgba(17,16,14,0.72)',
                        border: '1px solid rgba(122,96,46,0.35)',
                        fontSize: 11.5,
                      }}
                    >
                      <div>
                        <div style={{ fontWeight: 700, color: 'var(--text-primary)' }}>
                          当前：{city.name}
                        </div>
                        <div style={{ color: 'var(--text-secondary)', marginTop: 3 }}>
                          肥沃 {city.production.fertilityPct}% · 林地 {city.production.forestPct}% · 矿藏 {city.production.orePct}%
                        </div>
                      </div>
                      <ArrowLeftRight size={15} color="var(--gold-bright)" />
                      <div>
                        <div style={{ fontWeight: 700, color: 'var(--gold-bright)' }}>
                          目标：{relocateTargetCity.name}
                        </div>
                        <div style={{ color: 'var(--jade-bright)', marginTop: 3 }}>
                          肥沃 {relocateTargetCity.production.fertilityPct}% · 林地 {relocateTargetCity.production.forestPct}% · 矿藏 {relocateTargetCity.production.orePct}%
                        </div>
                      </div>
                    </div>
                  )}

                  {/* 迁城费用 */}
                  <div
                    style={{
                      padding: '8px 10px',
                      borderRadius: 6,
                      background: 'rgba(28,25,20,0.85)',
                      border: '1px solid rgba(122,96,46,0.35)',
                      fontSize: 12,
                      display: 'flex',
                      justifyContent: 'space-between',
                      flexWrap: 'wrap',
                      gap: 8,
                    }}
                  >
                    <span>
                      迁城卡：
                      <strong style={{ color: game.items.relocateCard >= 1 ? 'var(--gold-bright)' : 'var(--crimson-bright)' }}>
                        1（存 {game.items.relocateCard}）
                      </strong>
                    </span>
                    <span>
                      铜钱：
                      <strong style={{ color: game.resources.copper >= relocateRow.relocateCopper ? 'var(--text-primary)' : 'var(--crimson-bright)' }}>
                        {relocateRow.relocateCopper.toLocaleString()}
                      </strong>
                    </span>
                    <span>
                      粮食：
                      <strong style={{ color: game.resources.food >= relocateRow.relocateFood ? 'var(--text-primary)' : 'var(--crimson-bright)' }}>
                        {relocateRow.relocateFood.toLocaleString()}
                      </strong>
                    </span>
                  </div>

                  {/* 未编组散兵销毁保护防呆 */}
                  {reserveTroopsTotal > 0 ? (
                    <div
                      style={{
                        padding: 11,
                        borderRadius: 6,
                        background: 'rgba(184,58,54,0.16)',
                        border: '1.5px solid rgba(224,108,102,0.65)',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: 8,
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', gap: 7, color: '#ff9b97', fontWeight: 700, fontSize: 12.5 }}>
                        <AlertTriangle size={16} />
                        高危提醒：当前封地仍有 {reserveTroopsTotal.toLocaleString()} 名未编组预备散兵！
                      </div>
                      <div style={{ fontSize: 11.5, color: '#f5c7c4', lineHeight: 1.5 }}>
                        迁城会直接销毁留在封地预备库中的未编组散兵（已编入武将麾下的兵力会随武将安全迁移）。建议先一键编组给本城闲置武将！
                      </div>
                      <div>
                        <button
                          className="gf-btn gf-btn-sm gf-btn-jade"
                          onClick={() =>
                            dispatchCommand(
                              { type: 'AUTO_ASSIGN_RESERVE', fiefId: fief.id },
                              '已将预备散兵一键编组给本城闲置武将！',
                            )
                          }
                        >
                          <Users size={12} /> 一键全部编组给本城闲置武将
                        </button>
                      </div>
                      <label
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          gap: 7,
                          fontSize: 11.5,
                          color: 'var(--text-primary)',
                          cursor: 'pointer',
                          paddingTop: 4,
                          borderTop: '1px solid rgba(224,108,102,0.28)',
                        }}
                      >
                        <input
                          type="checkbox"
                          checked={confirmDiscardReserve}
                          onChange={(e) => setConfirmDiscardReserve(e.target.checked)}
                        />
                        <span>我确认放弃剩余 {reserveTroopsTotal.toLocaleString()} 名未编组散兵并执行迁城</span>
                      </label>
                    </div>
                  ) : (
                    <div
                      style={{
                        padding: '9px 11px',
                        borderRadius: 6,
                        background: 'rgba(61,139,116,0.15)',
                        border: '1px solid rgba(88,184,155,0.5)',
                        display: 'flex',
                        alignItems: 'center',
                        gap: 7,
                        fontSize: 12,
                        color: 'var(--jade-bright)',
                      }}
                    >
                      <CheckCircle2 size={15} />
                      当前封地无未编组预备散兵，可无损安全迁城！
                    </div>
                  )}
                </>
              )}

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 4 }}>
                <button className="gf-btn" onClick={() => setRelocateOpen(false)}>
                  取消
                </button>
                <button
                  className="gf-btn gf-btn-gold"
                  disabled={
                    !effectiveRelocateTargetId ||
                    game.items.relocateCard < 1 ||
                    game.resources.copper < relocateRow.relocateCopper ||
                    game.resources.food < relocateRow.relocateFood ||
                    (reserveTroopsTotal > 0 && !confirmDiscardReserve)
                  }
                  onClick={() => {
                    const res = dispatchCommand(
                      {
                        type: 'RELOCATE_FIEF',
                        fiefId: fief.id,
                        targetCityId: effectiveRelocateTargetId,
                        confirmDiscardReserve: reserveTroopsTotal > 0 ? confirmDiscardReserve : false,
                      },
                      `封地已成功迁往【${relocateTargetCity?.name ?? '目标城池'}】！`,
                    );
                    if (res.ok) {
                      setSelection({ id: fief.id, cityId: effectiveRelocateTargetId });
                      setRelocateOpen(false);
                      setConfirmDiscardReserve(false);
                    }
                  }}
                >
                  确认迁城
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
