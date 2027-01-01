import React, { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Castle, Check, Crosshair, Crown, Eye, Flag, Maximize2, Minus, Plus, Shield, Sparkles, Swords, Truck, Wheat, X } from 'lucide-react';
import { BIOMES, FAMOUS_AFFIXES } from '../../data/mapConfigs';
import { FIEF_UNLOCK_ROWS } from '../../data';
import { getFiefLimit } from '../../engine/economy';
import { useNav } from '../navigation';
import { buildCityEntrances, getGridSize } from '../../engine/combat/battleGrid';
import { getNeutralCityIntel } from '../../engine/gameController';
import { findRoadEdge, getNeighborCities } from '../../engine/map';
import type { CityNodeKind, SecretRealmId } from '../../types/config';
import type { CityState, GameState, SecretRealmNodeState } from '../../types/state';
import { CITY_ASSET_KEYS, isAssetManifestLoaded, resolveAssetUrl, subscribeAssetManifest } from '../assets/AssetRegistry';
import './WorldMapCanvas.css';

export interface WorldMapCanvasProps {
  game: GameState;
  selectedCityId: string | null;
  onSelectCity: (cityId: string | null) => void;
  onOpenFief: (cityId: string) => void;
  onCreateFief: (cityId: string) => void;
  onOpenDispatch: (targetCityId: string, mode?: 'attack' | 'transfer' | 'grain') => void;
  onWatchBattle: (cityId: string) => void;
  onOpenSnapshot: (cityId: string) => void;
  onDepositGrain: (cityId: string, amount: number) => void;
  onSelectRealm?: (realmId: SecretRealmId) => void;
}

const KIND: Record<CityNodeKind, string> = {
  capital: '国都', inner: '关内城', pass: '战略关隘', outer: '关外郡城', famous: '历史名城', luoyang: '皇城',
};
const OVERVIEW = { x: 500, y: 500, zoom: 1 };
const trialStatus = (r: SecretRealmNodeState) => r.clearedCount ? '已通关' : r.unlocked ? '可挑战' : '待占领';

/** 按公开道路向外寻找最近的己城，只用于显示前置路径，不作为行军许可。 */
function approach(game: GameState, goal: CityState) {
  const next = new Map<string, CityState>();
  const queue = [goal];
  for (const city of queue) {
    if (city.owner === 'player') {
      const path = [city];
      while (path.at(-1) !== goal) path.push(next.get(path.at(-1)!.id)!);
      return path;
    }
    for (const n of getNeighborCities(game.cities, game.roads, city.id)) {
      if (n === goal || next.has(n.id)) continue;
      next.set(n.id, city);
      queue.push(n);
    }
  }
  return [];
}

function CityInspector(props: WorldMapCanvasProps & { city: CityState; visit: (city: CityState) => void }) {
  const { city, game, onOpenDispatch, visit } = props;
  const { go, route } = useNav();
  const [amount, setAmount] = useState(5000);
  const fiefCount = Object.keys(game.fiefs).length;
  const cost = FIEF_UNLOCK_ROWS[Math.min(fiefCount, FIEF_UNLOCK_ROWS.length - 1)];
  const limit = getFiefLimit(game);
  const governor = city.governorGeneralId && game.generals[city.governorGeneralId];
  const incoming = Object.values(game.grainConvoys).filter(c => c.toCityId === city.id).reduce((n, c) => n + c.amount, 0);
  const mine = city.owner === 'player';
  const neighbors = getNeighborCities(game.cities, game.roads, city.id);
  const canAttack = neighbors.some(c => c.owner === 'player');
  const { cols, rows } = getGridSize(city.kind === 'luoyang');
  const entries = buildCityEntrances(city, neighbors, cols, rows);
  const stationed = Object.values(game.generals).filter(g => g.currentCityId === city.id && g.status !== 'marching' && g.status !== 'battling');
  const trial = Object.values(game.secretRealms).find(r => r.adjacentCityId === city.id);
  const affix = city.famousAffixId && FAMOUS_AFFIXES[city.famousAffixId];
  const battle = game.activeBattles[city.id];
  const snapshot = getNeutralCityIntel(game, city.id)?.snapshot;
  const { production: p, domestic: d } = city;
  return (
    <aside className="wm-info" aria-label="城池详情">
      <header>
        <div><strong>{city.name}</strong>　{KIND[city.kind]} {mine && city.tier > 0 && `T${city.tier}`}
          <div>{mine ? '我方' : '野城'} · {BIOMES[city.biome].name}</div>
        </div>
        <button className="gf-btn gf-btn-icon" onClick={() => props.onSelectCity(null)} aria-label="关闭侦察"><X size={15} /></button>
      </header>
      {mine ? <>
        <section className={route.tab === 'grain' && route.cityId === city.id ? 'wm-granary' : ''}>
          <div className="wm-row"><b>军粮仓</b><strong>{Math.floor(city.grainStock).toLocaleString()}</strong></div>
          <div>在途 {incoming.toLocaleString()}（不计可用） · 国库 {Math.floor(game.resources.food).toLocaleString()}</div>
          <div className="wm-row">
            <input className="gf-input" aria-label={`${city.name}拨粮数量`} min={1} type="number" value={amount} onChange={e => setAmount(Number(e.target.value))}/>
            <button className="gf-btn gf-btn-sm" disabled={!Number.isSafeInteger(amount) || amount <= 0 || amount > game.resources.food}
              onClick={() => props.onDepositGrain(city.id, amount)}><Wheat size={14} />拨粮 +{amount.toLocaleString()}</button>
          </div>
          {amount > game.resources.food && <span>国库粮不足，请调低数量或运粮到此。</span>}
        </section>
        <section>
          <div className="wm-row"><span>驻防 {stationed.length} 将</span><span>{stationed.reduce((v, g) => v + g.troopCount, 0).toLocaleString()} 兵</span></div>
          <div className="wm-generals">{stationed.map(g => <button key={g.id} className="gf-btn gf-btn-sm" aria-label={`查看武将${g.name}`}
            onClick={() => go({ panel: 'generals', tab: 'equipment', generalId: g.id })}>{g.name} · {g.status === 'injured' ? '伤退' : `${g.troopCount}兵`}</button>)}</div>
        </section>
        <div className="wm-actions">
          <button className="gf-btn gf-btn-jade" disabled={!city.fiefId && fiefCount >= limit} onClick={() => city.fiefId ? props.onOpenFief(city.id) : props.onCreateFief(city.id)}>
            <Castle size={14} />{city.fiefId ? '进入封地' : '建立封地'}
          </button>
          <button className="gf-btn" onClick={() => go({ panel: 'court', tab: 'governor', cityId: city.id })}>太守 · {governor ? governor.name : '未委任'}</button>
          <button className="gf-btn" onClick={() => onOpenDispatch(city.id, 'transfer')}><Shield size={14} />调兵驻防到此</button>
          <button className="gf-btn" onClick={() => onOpenDispatch(city.id, 'grain')}><Truck size={14} />派运粮队到此</button>
        </div>
        {!city.fiefId && <div>{fiefCount >= limit ? `封地已达上限 ${limit}，请研发列土封疆或占领名城。` : `建封地需铜 ${cost.createCopper}、粮 ${cost.createFood}`}</div>}
      </> : <section>
        {route.tab === 'grain' && route.cityId === city.id && <b>此城已非我方，军粮仓不可用。</b>}
        {battle && <button className="gf-btn gf-btn-gold" onClick={() => props.onWatchBattle(city.id)}>
          <Eye size={15} />进入 {battle.cols}×{battle.rows} 观战 · 第 {battle.round} 回合
        </button>}
        {!battle && !snapshot && <div>守军情报未知 · 交战后可回看末回合快照</div>}
        {canAttack ? <button className="gf-btn gf-btn-crimson" onClick={() => onOpenDispatch(city.id, 'attack')}>
          <Swords size={15} />{battle ? '增派部队入战' : '调遣大军出征'}
        </button> : <b>尚无相邻己方城池，先打通前路。</b>}
        <div><b>前置路径</b> · 逐城攻克，点击定位</div>
        <div className="wm-generals">{approach(game, city).map((n, i) => <React.Fragment key={n.id}>
          {i > 0 && '→'}{n === city ? n.name : <button className="gf-btn gf-btn-sm" onClick={() => go({ panel: 'map', cityId: n.id })}>{n.name}</button>}
        </React.Fragment>)}</div>
      </section>}
      {snapshot && <section>
        <b>第 {snapshot.recordedDay} 日 · 第 {snapshot.totalRounds} 回合</b>
        <div>当时残余 {snapshot.survivingDefenders.length} 队 · {snapshot.totalRemainingTroops.toLocaleString()} 兵 · 城防 +{snapshot.cityDefenseBonusPct}%</div>
        {!mine && <div>脱战后每日每队恢复上限的 6%，含已灭队。快照不是当前兵力。</div>}
        <button className="gf-btn" onClick={() => props.onOpenSnapshot(city.id)}><Eye size={14} />查看末回合 {snapshot.cols}×{snapshot.rows} 阵型快照</button>
      </section>}
      {trial && <button className="gf-btn wm-trial-link" onClick={() => props.onSelectRealm?.(trial.id)}>
        <Sparkles size={15} /><span>{trial.name} · {trialStatus(trial)}<br />首通额外奖励：{trial.rewardText}</span>
      </button>}
      <section>
        <div className="wm-row"><b>相连道路</b><span>基础行程 · 点选邻城</span></div>
        {neighbors.map(n => {
          const road = findRoadEdge(game.roads, n.id, city.id)!;
          const entry = entries.find(e => e.fromCityId === n.id)!;
          return <button key={n.id} className="gf-btn wm-row" onClick={() => visit(n)}>
            <span className={n.owner === 'player' ? 'wm-mine' : ''}>{n.name} · {n.owner === 'player' ? `粮 ${Math.floor(n.grainStock).toLocaleString()}` : '野城'}</span>
            <span>{!mine && entry.label} {road.baseDistance} 日</span>
          </button>;
        })}
      </section>
      {mine && <section>
        <b>资源与内政</b>
        <div className="wm-row"><span>森林 {p.forestPct}%</span><span>肥沃 {p.fertilityPct + p.tempFertilityBonusPct}%</span><span>矿藏 {p.orePct}%</span></div>
        <div className="wm-row"><span>安定 {d.stability}</span><span>交通 {d.traffic}</span><span>防御 {d.defense}</span></div>
        <div>城防加成 +{city.cityDefenseBonusPct}%</div>
      </section>}
      {affix && <section><b>名城词缀 · {mine ? '本局已生效' : '占领后生效'}</b>{affix.globalEffectSummary}</section>}
    </aside>
  );
}

/** 道路和标记共用一套投影。控制栏与侦察面板参与布局，不盖住地图边缘。 */
export const WorldMapCanvas: React.FC<WorldMapCanvasProps> = props => {
  const { game, selectedCityId, onSelectCity } = props;
  const { route, go } = useNav();
  const cities = Object.values(game.cities);
  const trials = Object.values(game.secretRealms);
  const capital = cities.find(c => c.kind === 'capital')!;
  const palace = cities.find(c => c.kind === 'luoyang')!;
  const selected = selectedCityId ? game.cities[selectedCityId] : undefined;
  const viewport = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 960, h: 640 });
  const [camera, setCamera] = useState(() => route.cityId && selected
    ? { x: selected.x, y: selected.y, zoom: 1.8 } : OVERVIEW);
  const [hint, setHint] = useState('');
  const drag = useRef<{ x: number; y: number; start: typeof camera; moved: boolean } | null>(null);
  useSyncExternalStore(subscribeAssetManifest, isAssetManifestLoaded, () => false);
  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      if (width && height) setSize({ w: width, h: height });
    });
    observer.observe(viewport.current!);
    return () => observer.disconnect();
  }, []);

  const span = Math.max(...cities.map(c => Math.abs(c.y - 500))) * 2 + 100;
  const sx = size.w / 1000 * camera.zoom;
  const sy = size.h / span * camera.zoom;
  const point = (c: { x: number; y: number }) => ({
    x: (c.x - camera.x) * sx + size.w / 2, y: (c.y - camera.y) * sy + size.h / 2,
  });
  const position = (c: { x: number; y: number }) => ({ left: point(c).x, top: point(c).y });
  // 每列独立控制密度，不能因一列拥挤把整张图的字都缩小。挂点横移 31 地图单位。
  const columns = new Map<number, CityState[]>();
  for (const c of cities) {
    if (!columns.has(c.x)) columns.set(c.x, []);
    columns.get(c.x)!.push(c);
  }
  const markerScale = Math.min(1.3, sx, 1.35 * sy);
  const cityScales = new Map<number, number>();
  for (const [x, column] of columns) {
    column.sort((a, b) => a.y - b.y);
    const gap = Math.min(...column.slice(1).map((c, i) => c.y - column[i].y));
    cityScales.set(x, Math.min(markerScale, gap * sy / 54));
  }
  const zoneWidth = (Math.min(...cities.filter(c => c.kind === 'inner').map(c => c.x)) - capital.x) * sx;
  // 密集同层的纵向短路绕过上方城名；行军轨迹、命中区和可见道路使用同一曲线。
  const roadCurve = (a: CityState, b: CityState, t = 0) => {
    const from = point(a), to = point(b);
    const scale = cityScales.get(a.x)!;
    const vertical = a.x === b.x && Math.abs(from.y - to.y) < 85 * scale;
    const trial = vertical && trials.find(r => r.adjacentCityId === (a.y < b.y ? a.id : b.id));
    const offset = vertical ? (trial && trial.x < a.x ? 44 : -44) * scale : 0;
    return {
      d: `M${from.x},${from.y} Q${(from.x + to.x) / 2 + offset},${(from.y + to.y) / 2} ${to.x},${to.y}`,
      x: from.x + (to.x - from.x) * t + 2 * t * (1 - t) * offset,
      y: from.y + (to.y - from.y) * t,
    };
  };
  const zoom = (factor: number, x = 0, y = 0) => {
    const next = Math.max(1, Math.min(6, camera.zoom * factor));
    const shift = 1 - camera.zoom / next;
    setCamera(next === 1 ? OVERVIEW : { zoom: next, x: camera.x + x * shift / sx, y: camera.y + y * shift / sy });
  };
  const visit = (city: CityState, focus = false) => {
    setHint('');
    onSelectCity(city.id);
    const { x, y } = point(city);
    if (focus || x < 30 || x > size.w - 30 || y < 35 || y > size.h - 35) {
      setCamera({ x: city.x, y: city.y, zoom: Math.max(camera.zoom, focus ? 1.8 : 1.25) });
    }
  };
  const armies = Object.values(game.armies).filter(a => a.status === 'marching');
  const convoys = Object.values(game.grainConvoys);
  const marching = [...armies, ...convoys];
  return <div className="wm-root">
    <div className="wm-main">
      <div className="wm-tools">
        <b>天下图　{cities.filter(c => c.owner === 'player').length} / {cities.length} 城</b>
        <button className="gf-btn" onClick={() => go({ panel: 'dispatch', mode: 'attack', cityId: selected?.owner === 'neutral' ? selected.id : undefined })}><Flag size={14} />军令</button>
        <button className="gf-btn" onClick={() => visit(capital, true)}><Crosshair size={14} />国都</button>
        <button className="gf-btn" onClick={() => visit(palace, true)}><Crown size={14} />皇城 · {palace.name}</button>
        <button className="gf-btn gf-btn-icon" aria-label="缩小" onClick={() => zoom(0.8)}><Minus size={15} /></button>
        <button className="gf-btn gf-btn-icon" aria-label="放大" onClick={() => zoom(1.25)}><Plus size={15} /></button>
        <button className="gf-btn" onClick={() => { setCamera(OVERVIEW); onSelectCity(null); }}><Maximize2 size={14} />全览</button>
      </div>
      <div ref={viewport} className="wm-map" onWheel={e => {
        const rect = e.currentTarget.getBoundingClientRect();
        zoom(e.deltaY < 0 ? 1.15 : 1 / 1.15, e.clientX - rect.left - size.w / 2, e.clientY - rect.top - size.h / 2);
      }} onPointerDown={e => {
        if (e.button !== 0) return;
        drag.current = { x: e.clientX, y: e.clientY, start: camera, moved: false };
      }} onPointerMove={e => {
        const start = drag.current;
        if (!start || !e.buttons) return;
        const dx = e.clientX - start.x, dy = e.clientY - start.y;
        if (Math.hypot(dx, dy) < 5 && !start.moved) return;
        start.moved = true;
        e.currentTarget.setPointerCapture(e.pointerId);
        setCamera({ ...start.start,
          x: Math.max(0, Math.min(1000, start.start.x - dx / sx)),
          y: Math.max(0, Math.min(1000, start.start.y - dy / sy)),
        });
      }} onPointerCancel={() => { drag.current = null; }} onClickCapture={e => {
        if (drag.current?.moved && e.detail) e.stopPropagation();
        drag.current = null;
      }} onPointerLeave={() => setHint('')}>
        <svg className="wm-roads" width="100%" height="100%" onClick={e => { if (e.target === e.currentTarget) onSelectCity(null); }}>
          <g pointerEvents="none" fillOpacity=".16">
            {[...columns.values()].flatMap(column => column.map((city, i) => {
              if (city.zoneIndex < 0) return null;
              const above = column[i - 1], below = column[i + 1];
              const center = point(city);
              const top = above ? (center.y + point(above).y) / 2 : center.y - 65 * sy;
              const bottom = below ? (center.y + point(below).y) / 2 : center.y + 65 * sy;
              return <rect key={city.id} x={center.x - zoneWidth / 2} y={top} width={zoneWidth}
                height={bottom - top} fill={BIOMES[city.biome].colorHex} />;
            }))}
          </g>
          {game.roads.map(road => {
            const a = game.cities[road.from], b = game.cities[road.to];
            const { d } = roadCurve(a, b);
            const active = selected === a || selected === b;
            const target = selected === b || (!active && b.owner === 'player' && a.owner === 'neutral') ? a : b;
            const text = `${a.name} ↔ ${b.name} · 基础行程 ${road.baseDistance} 日 · 点击查看${target.name}`;
            const stroke = active ? '#f4cf80' : a.owner !== b.owner ? '#d09342'
              : a.owner === 'player' ? '#62b99a' : road.isPassGate ? '#d47c61' : '#aa9a80';
            return <g key={road.id} data-road-id={road.id} className="wm-road" fill="none"
              onPointerEnter={() => setHint(text)} onPointerLeave={() => setHint('')} onClick={() => visit(target)}>
              <title>{text}</title>
              <path d={d} stroke={stroke} strokeWidth={active ? 2.6 : 1.5} />
              <path d={d} stroke="transparent" strokeWidth={Math.min(12, 42 * sy)} />
            </g>;
          })}
          {trials.map(r => {
            const from = point(game.cities[r.adjacentCityId]), to = point(r);
            return <line key={r.id} x1={from.x} y1={from.y} x2={to.x} y2={to.y} strokeDasharray="2 3" stroke="#cfb6ee" pointerEvents="none" />;
          })}
          {marching.map(m => {
            const prev = game.cities[m.path[m.currentEdgeIdx]], next = game.cities[m.path[m.currentEdgeIdx + 1]];
            if (!prev || !next) return null;
            const t = Math.max(0, Math.min(1, m.edgeProgressDays / m.edgeTotalDays));
            const { d, x, y } = roadCurve(prev, next, t);
            const color = 'amount' in m ? '#ffda69' : m.mission === 'attack' ? '#ff786a' : '#76edbb';
            return <g key={m.id} pointerEvents="none">
              <path d={d} fill="none" stroke={color} strokeWidth={3} strokeDasharray="5 3" />
              <circle cx={x} cy={y} r={5} fill={color} stroke="#17110a" />
            </g>;
          })}
        </svg>
        {cities.map(city => {
          const biome = BIOMES[city.biome];
          const battle = game.activeBattles[city.id];
          const asset = resolveAssetUrl(CITY_ASSET_KEYS[city.kind]);
          const mine = city.owner === 'player';
          const text = `${city.name} · ${KIND[city.kind]} · ${biome.name}${mine ? ` · 粮 ${Math.floor(city.grainStock)}` : ''}${battle ? ` · 交战第 ${battle.round} 回合` : ''}`;
          return <button key={city.id} data-city-id={city.id} data-kind={city.kind} aria-pressed={city === selected}
            className={`wm-city${mine ? ' wm-mine' : ''}${battle ? ' wm-battle' : ''}`}
            style={{ ...position(city), '--biome': biome.colorHex, '--node-scale': cityScales.get(city.x) } as React.CSSProperties}
            title={text} aria-label={text} onClick={() => visit(city)}
            onPointerEnter={() => setHint(text)} onPointerLeave={() => setHint('')}>
            <span className="wm-emblem">{battle ? <Swords /> : asset ? <img alt="" src={asset} draggable={false} /> : city.kind === 'luoyang' ? '皇' : city.kind === 'capital' ? '都' : city.kind === 'pass' ? '关' : city.kind === 'famous' ? '名' : <Castle />}</span>
            <span className="wm-name">{city.name}</span>
            {(city.fiefId || (!mine && city.lastBattleSnapshot && !battle)) && <i>{city.fiefId ? '封' : '报'}</i>}
          </button>;
        })}
        {trials.map(r => {
          const text = `${r.name} · ${trialStatus(r)} · 前置 ${game.cities[r.adjacentCityId].name} · ${r.rewardText}`;
          return <button key={r.id} className={`wm-trial${r.unlocked ? ' unlocked' : ''}`} data-trial-id={r.id}
            style={{ ...position(r), '--node-scale': markerScale } as React.CSSProperties} title={text} aria-label={text}
            onPointerEnter={() => setHint(text)} onPointerLeave={() => setHint('')} onClick={() => props.onSelectRealm?.(r.id)}>
            {r.clearedCount ? <Check /> : <Sparkles />}
          </button>;
        })}
      </div>
      {marching.length > 0 && <div className="wm-march">
        {marching.map(m => {
          const grain = 'amount' in m;
          const target = game.cities[grain ? m.toCityId : m.targetCityId];
          return <button key={m.id} className="gf-btn gf-btn-sm" onClick={() => visit(target)}>
            {grain ? <Truck size={13} /> : <Flag size={13} color={m.mission === 'attack' ? '#ff786a' : '#76edbb'} />}
            {grain ? `粮 ${m.amount}` : game.generals[m.generalId]?.name} · {game.cities[m.fromCityId].name} → {target.name}
          </button>;
        })}
      </div>}
      <div className="wm-legend">{hint || <>
        <span className="wm-mine">我方</span>　金线 相邻道路　✧ 试炼　·　点路选城，滚轮缩放，拖拽移图
        {cities.filter(c => c.kind === 'pass').map(c => <span key={c.id} className="wm-zone">
          <i style={{ background: BIOMES[c.biome].colorHex }} />{BIOMES[c.biome].name}
        </span>)}
      </>}</div>
    </div>
    {selected && <CityInspector {...props} key={selected.id} city={selected} visit={visit} />}
    {selectedCityId && !selected && <aside className="wm-info">原目标城已不存在，请重新选择。</aside>}
  </div>;
};
