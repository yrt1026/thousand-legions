import React, { useEffect, useState } from 'react';
import { Flag, Shield, Swords, Truck } from 'lucide-react';
import { TROOPS } from '../../data';
import { buildCityEntrances, getGridSize } from '../../engine/combat/battleGrid';
import { estimateConvoyDays } from '../../engine/economy';
import { getNeutralCityIntel } from '../../engine/gameController';
import { getNeighborCities } from '../../engine/map';
import type { EquipSlot, GameState } from '../../types';
import { getGeneralPortraitKey, QUALITY_META } from '../assets/AssetRegistry';
import { AssetImage } from '../assets/AssetImage';
import { soundEngine } from '../audio/soundEngine';
import { useNav } from '../navigation';
import { useGameStore, type DispatchModalMode } from '../../store/useGameStore';
import { previewOrders, sendOrders, type MarchDraft } from './dispatchDraft';
import './DispatchModal.css';

const slots = { weapon: '武器', armor: '铠甲', boots: '战靴', mount: '坐骑' };
const titles = { attack: '出征准备', transfer: '调兵驻防', grain: '运粮囤积' };
const positive = (v: number) => Number.isSafeInteger(v) && v > 0;
const stock = (n: number) => Math.floor(n).toLocaleString();

export const DispatchModal: React.FC = () => {
  const game = useGameStore(s => s.game);
  const legacyId = useGameStore(s => s.dispatchTargetCityId);
  const legacyMode = useGameStore(s => s.dispatchModalMode);
  const { route, back, backLabel, active, go, label, dirty } = useNav();
  const framed = route.panel === 'dispatch';
  const [mode, setMode] = useState<DispatchModalMode>(framed ? route.mode ?? (route.tab === 'routes' ? 'grain' : 'attack') : legacyMode);
  const [targets, setTargets] = useState(() => {
    const id = (framed ? route.cityId : legacyId) ?? '';
    return { attack: mode === 'attack' ? id : '', transfer: mode === 'attack' ? '' : id, grain: mode === 'attack' ? '' : id };
  });
  const [team, setTeam] = useState<MarchDraft[]>(() => {
    const id = route.generalId;
    if (!id) return [];
    const g = game?.generals[id];
    return [{ generalId: id, fromCityId: route.fromCityId ?? g?.currentCityId ?? '', turns: g?.carriedGrainTurns ?? 0 }];
  });
  const [origin, setOrigin] = useState(route.fromCityId ?? '');
  const [grainOpened, setGrainOpened] = useState(mode === 'grain');
  const [edited, setEdited] = useState(false);
  const close = () => framed ? back() : useGameStore.getState().openDispatchModal(null);
  const cityId = targets[mode];
  const target = game?.cities[cityId];
  const pending = !!team.length || edited;
  useEffect(() => { if (active) dirty(pending); }, [active, dirty, pending]);
  useEffect(() => { if (active) label(titles[mode]); }, [active, label, mode]);
  if (!game || (!framed && !legacyId)) return null;

  const attack = mode === 'attack';
  const neighbors = getNeighborCities(game.cities, game.roads, cityId);
  const choices = Object.values(game.cities).filter(c => attack
    ? c.owner === 'neutral' && getNeighborCities(game.cities, game.roads, c.id).some(n => n.owner === 'player')
    : c.owner === 'player');
  const valid = target && choices.includes(target);
  const issue = !cityId ? '请选择目标城' : !target ? '目标城已不存在' : valid ? ''
    : !attack ? '目标已非己方城池' : target.owner === 'player' ? '目标已占领，不可再战' : '目标不再相邻，请先打通前路';
  const battle = game.activeBattles[cityId];
  const snapshot = getNeutralCityIntel(game, cityId)?.snapshot;
  const { cols, rows } = getGridSize(target?.kind === 'luoyang');
  // 被占领后仍以原道路标注草案路口，不再开放进攻操作。
  const zones = attack && target ? buildCityEntrances(target, neighbors, cols, rows) : [];
  const generals = Object.values(game.generals);
  const candidates = generals.filter(g => g.status === 'idle' && game.cities[g.currentCityId]?.owner === 'player'
    && (!cityId || (attack ? neighbors.some(n => n.id === g.currentCityId) : cityId !== g.currentCityId)));
  const plan = previewOrders(game, attack ? 'attack' : 'transfer', cityId, team);
  const remove = (id: string) => setTeam(team.filter(d => d.generalId !== id));
  const change = (id: string, patch: Partial<MarchDraft>) => setTeam(team.map(d => d.generalId === id ? { ...d, ...patch } : d));
  const launch = () => {
    if (!active || !valid || mode === 'grain' || !plan.ok) return;
    const result = useGameStore.getState().runAction(draft => sendOrders(draft, mode, cityId, team),
      `${team.length} 路部队已${attack ? '出征' : '调往'}【${target.name}】`);
    if (result.ok) { soundEngine.playMarchDrum(); close(); }
  };
  const toTransfer = (id: string) => go({ panel: 'dispatch', mode: 'transfer', cityId: id });
  return <div className="gf-modal-backdrop" onClick={close}>
    <div role="dialog" aria-label={titles[mode]} className="gf-modal march-modal" onClick={e => e.stopPropagation()}>
      <div className="gf-card-header">
        <span className="gf-card-title"><Flag size={15} />{titles[mode]}{target && ` · ${target.name}`}</span>
        <button className="gf-btn gf-btn-sm" onClick={close}>返回{backLabel || '沙盘'}</button>
      </div>
      <div className="gf-tabs">
        <button className={`gf-tab ${attack ? 'active' : ''}`} onClick={() => setMode('attack')}><Swords size={13} /> 出征攻城</button>
        <button className={`gf-tab ${mode === 'transfer' ? 'active' : ''}`} onClick={() => setMode('transfer')}><Shield size={13} /> 调兵驻防</button>
        <button className={`gf-tab ${mode === 'grain' ? 'active' : ''}`} onClick={() => { setGrainOpened(true); setMode('grain'); }}><Truck size={13} /> 运粮囤积</button>
      </div>
      <div className="march-scroll">
        <div className="march-line">
          <label>{attack ? '目标野城' : '目标城池'}　<select aria-label="目标城" className="gf-select" value={cityId}
            onChange={e => { setTargets({ ...targets, [mode]: e.target.value }); setEdited(true); }}>
            {!valid && <option value={cityId} disabled>{target?.name ?? (cityId || '请选择目标城')}</option>}
            {choices.map(c => <option key={c.id} value={c.id}>{c.name}{!attack && `（仓 ${stock(c.grainStock)}）`}</option>)}
          </select></label>
          {!choices.length && <span>暂无相邻野城</span>}
          {issue && <span className="march-warn">{issue}</span>}
          {target && <button className="gf-btn gf-btn-sm" onClick={() => go({ panel: 'map', cityId })}>查看城池</button>}
          {attack && battle && <button className="gf-btn gf-btn-sm" onClick={() => useGameStore.getState().watchBattle(cityId)}>正在交战 · 进入观战</button>}
          {attack && snapshot && <button className="gf-btn gf-btn-sm" onClick={() => useGameStore.getState().setSnapshotModalCityId(cityId)}>
            第 {snapshot.recordedDay} 日末回合快照 · 当时余 {snapshot.survivingDefenders.length} 队（非当前兵力）</button>}
          {attack && valid && !snapshot && !battle && <span>守军情报未知（尚未派兵交战）</span>}
        </div>
        {mode !== 'grain' && <>
          {valid && zones.length > 0 && <section className="dispatch-entries">
            <svg role="img" aria-label={`${target?.name}进场路口示意图`} viewBox={`-1 -1 ${cols + 2} ${rows + 2}`}>
              <rect width={cols} height={rows} stroke="#857658" strokeWidth=".2" fill="#141511" />
              {zones.map(z => <g key={z.id} fill={team.some(d => d.fromCityId === z.fromCityId) ? '#ffce67' : game.cities[z.fromCityId].owner === 'player' ? '#5cbfa7' : '#8b8274'}>
                <title>{`${z.fromCityName} · ${z.label}`}</title>
                {z.tiles.map(t => <rect key={`${t.col}:${t.row}`} data-entrance-tile={z.fromCityId} x={t.col} y={t.row} width=".92" height=".92" />)}
              </g>)}
              <text x="50%" y="50%" textAnchor="middle" dominantBaseline="middle" fontSize="2.1" fill="#ebddbe">{target?.name}</text>
            </svg>
            <div><strong>进场路口</strong>　点己城筛选驻将；多路可同时出征，每路宽 3 格，满员后依次候补。
              <div className="dispatch-origins">
                <button className="gf-btn gf-btn-sm" onClick={() => setOrigin('')}>全部</button>
                {zones.map(z => {
                  const owned = game.cities[z.fromCityId].owner === 'player';
                  const staffed = candidates.some(g => g.currentCityId === z.fromCityId && g.troopCount);
                  return <React.Fragment key={z.id}>
                    <button className={`gf-btn gf-btn-sm ${origin === z.fromCityId ? 'gf-btn-gold' : ''}`} disabled={!owned}
                      onClick={() => setOrigin(z.fromCityId)}>{z.fromCityName} · {z.label}{!owned && '（未占）'}</button>
                    {owned && !staffed && <button className="gf-btn gf-btn-sm" onClick={() => toTransfer(z.fromCityId)}>调防至{z.fromCityName}</button>}
                  </React.Fragment>;
                })}
              </div>
            </div>
          </section>}
          <strong>选择{attack ? '出征' : '调防'}武将 · 已选 {team.length} 将　勾选组队，点头像或部位换装</strong>
          {attack && origin && !zones.some(z => z.fromCityId === origin) && cityId && <div className="march-warn">原出发城不在该城路口，请重新选择。<button className="gf-btn gf-btn-sm" onClick={() => setOrigin('')}>查看全部</button></div>}
          {!candidates.length && <span>暂无可选驻将，请先调防或等待武将回城。</span>}
          {plan.rows.filter(r => !r.general).map(r => <div key={r.draft.generalId} className="march-warn">{r.error} · {r.draft.generalId}
            <button className="gf-btn gf-btn-sm" onClick={() => remove(r.draft.generalId)}>移除</button></div>)}
          {generals.map(g => {
            const row = plan.rows.find(r => r.draft.generalId === g.id);
            if (!row && (!candidates.includes(g) || (attack && origin && origin !== g.currentCityId))) return null;
            const from = game.cities[row?.draft.fromCityId ?? g.currentCityId];
            const zone = zones.find(z => z.fromCityId === from?.id);
            const troopId = g.troopTypeId ?? undefined;
            const fief = from?.fiefId ? game.fiefs[from.fiefId] : undefined;
            const equipment = (slot?: EquipSlot) => go({ panel: 'generals', tab: 'equipment', generalId: g.id, slot });
            return <section className="march-card" data-general-id={g.id} key={g.id} data-selected={!!row}>
              <div className="march-line">
                <label><input type="checkbox" aria-label={`选择${g.name}`} checked={!!row} onChange={() => row ? remove(g.id)
                  : setTeam([...team, { generalId: g.id, fromCityId: g.currentCityId, turns: g.carriedGrainTurns }])} />{row ? '已选' : '选入'}</label>
                <button className="gf-btn gf-btn-sm" onClick={() => equipment()} style={{ color: QUALITY_META[g.quality].color }}>
                  <AssetImage assetKey={getGeneralPortraitKey(g.templateId)} style={{ width: 25, height: 25 }} fallback={<Shield size={16} />}/>{g.name} Lv.{g.level}
                </button>
                <span>出发城：{from?.name ?? '已失效'}{zone && ` · ${zone.label}`}</span>
                <span>{troopId ? `${TROOPS[troopId].name} · 现有 ${g.troopCount} 兵` : '未带兵'}</span>
                <button className="gf-btn gf-btn-sm" onClick={() => go({ panel: 'generals', generalId: g.id, tab: 'combat' })}>战备配兵</button>
                {fief && from.owner === 'player' && from.id === g.currentCityId ? <button className="gf-btn gf-btn-sm" onClick={() => go({ panel: 'fief', cityId: from.id, fiefId: fief.id, tab: 'recruit', troopId })}>
                  去兵营{troopId && ` · 备 ${fief.reserveTroops[troopId] ?? 0}`}</button> : <span>无本城兵库，不能跨城补兵</span>}
                {!fief && from?.owner === 'player' && <>
                  <button className="gf-btn gf-btn-sm" onClick={() => toTransfer(from.id)}>调兵到此</button>
                  <button className="gf-btn gf-btn-sm" onClick={() => go({ panel: 'map', cityId: from.id })}>返回驻地</button>
                  {attack && g.currentCityId === from.id && g.troopCount > 0 && <button className="gf-btn gf-btn-sm"
                    onClick={() => go({ panel: 'dispatch', mode: 'transfer', generalId: g.id, fromCityId: from.id })}>调回封地</button>}
                </>}
              </div>
              <div className="march-slots">{(Object.keys(slots) as EquipSlot[]).map(slot => {
                const item = game.equipment[g.equipmentIds[slot] ?? ''];
                return <button className="gf-btn gf-btn-sm" key={slot} aria-label={`${g.name} · ${slots[slot]}`} onClick={() => equipment(slot)}>
                  {slots[slot]} · {item ? `${item.name} +${item.enhanceLevel}` : '空'}</button>;
              })}</div>
              {row && <div className="march-line">
                <label>草案兵数 <input className="gf-input" aria-label={`${g.name}兵数`} type="number" min={1} max={row.max} value={row.count}
                  disabled={!fief || !troopId} onChange={e => change(g.id, { count: Number(e.target.value), troopId })}/> / {row.max}</label>
                {row.draft.count !== undefined && <button className="gf-btn gf-btn-sm" onClick={() => change(g.id, { count: undefined, troopId: undefined })}>采用当前编组</button>}
                {attack && <label>携粮 <input className="gf-input" aria-label={`${g.name}携粮回合`} type="number" min={0} max={plan.maxTurns}
                  value={row.draft.turns} onChange={e => change(g.id, { turns: Number(e.target.value) })}/> / {plan.maxTurns} 回合</label>}
                {attack && row.draft.turns === 0 && <span className="march-warn">断粮无法行动</span>}
                {row.error && <span className="march-warn">{row.error}</span>}
                {row.estimate?.ok && <span>{row.estimate.path?.map(id => game.cities[id].name).join(' → ')} · {row.estimate.totalDays} 日 · 需 {row.estimate.requiredGrain} 粮</span>}
              </div>}
              {row && attack && <div className="march-line">
                <input type="range" aria-label={`${g.name}携粮微调`} min={0} max={plan.maxTurns} value={row.draft.turns}
                  onChange={e => change(g.id, { turns: Number(e.target.value) })}/>
                {[0, 10, 15, plan.maxTurns].map(n => <button key={n} className="gf-btn gf-btn-sm" aria-pressed={row.draft.turns === n}
                  onClick={() => change(g.id, { turns: n })}>{n}回合</button>)}
                {row.estimate?.ok && <span>每回合耗粮 {row.estimate.grainPerRoundCost}</span>}
              </div>}
            </section>;
          })}
          {plan.supply.map(({ city, need, deficit, paid }) => <div key={city.id} className="march-line">
            <b>{city.name}军粮仓</b> 需 {need} / 现有 {stock(city.grainStock)}（在途不计）
            {!attack && <span>不足补扣国库 {paid}</span>}
            {deficit > 0 && <span className="march-warn">军粮不足 · 差 {deficit}</span>}
            <button className="gf-btn gf-btn-sm" onClick={() => go({ panel: 'map', cityId: city.id, tab: 'grain' })}>去{city.name}军粮仓</button>
            <button className="gf-btn gf-btn-sm" onClick={() => go({ panel: 'dispatch', cityId: city.id, mode: 'grain' })}>运粮到{city.name}</button>
            {deficit > 0 && game.resources.food >= deficit && <button className="gf-btn gf-btn-sm" onClick={() => useGameStore.getState().dispatchCommand(
              { type: 'DEPOSIT_CITY_GRAIN', cityId: city.id, amount: deficit }, `已向${city.name}拨粮 ${deficit}`)}>国库拨粮 {deficit}</button>}
          </div>)}
        </>}
        {grainOpened && <div hidden={mode !== 'grain'}><GrainOrders game={game} cityId={targets.grain} edited={() => setEdited(true)} /></div>}
      </div>
      <div className="march-footer">
        {mode !== 'grain' && <span>{plan.error || `${team.length} 将 · 确认时按草案编组并${attack ? '出征' : '调防'}`}</span>}
        <button className="gf-btn" onClick={close}>{mode === 'grain' ? '完成' : '取消'}</button>
        {mode !== 'grain' && <button disabled={!plan.ok || !valid} className={`gf-btn ${attack ? 'gf-btn-crimson' : 'gf-btn-jade'}`} onClick={launch}>
          {attack ? battle ? '增派部队入战' : '拔营出征' : '调往驻防'}</button>}
      </div>
    </div>
  </div>;
};

function GrainOrders({ game, cityId, edited }: { game: GameState; cityId: string; edited: () => void }) {
  const { route } = useNav();
  const command = useGameStore(s => s.dispatchCommand);
  const target = game.cities[cityId];
  const sources = Object.values(game.cities).filter(c => c.owner === 'player' && c.id !== cityId);
  const [from, setFrom] = useState(() => (route.mode === 'grain' ? route.fromCityId : undefined) ?? (sources.length === 1 ? sources[0].id : ''));
  const [deposit, setDeposit] = useState(5000);
  const [amount, setAmount] = useState(3000);
  const [interval, setIntervalDays] = useState(5);
  const [pct, setPct] = useState(30);
  const [routes, setRoutes] = useState(route.tab === 'routes');
  const valid = target?.owner === 'player';
  const source = sources.find(c => c.id === from);
  const eta = source && valid ? estimateConvoyDays(game, from, cityId) : null;
  const incoming = Object.values(game.grainConvoys).filter(c => c.toCityId === cityId);
  return <div className="march-grain" onChange={edited}>
    <div className="march-line">
      <button className={`gf-btn ${!routes ? 'gf-btn-gold' : ''}`} onClick={() => setRoutes(false)}>拨粮 / 运粮队</button>
      <button className={`gf-btn ${routes ? 'gf-btn-gold' : ''}`} onClick={() => setRoutes(true)}>自动定期运粮路线</button>
    </div>
    {valid && <div>【{target.name}】军粮仓 {stock(target.grainStock)} · 在途 {incoming.length} 支，共 {stock(incoming.reduce((s, c) => s + c.amount, 0))} 粮（未入仓） · 国库粮 {stock(game.resources.food)}</div>}
    {!routes && valid && <section className="march-card">
      <strong>国库直接拨粮入城仓</strong>
      <div className="march-line">
        {[1000, 5000, 20000].map(n => <button className="gf-btn gf-btn-sm" key={n} onClick={() => { setDeposit(n); edited(); }}>{stock(n)}</button>)}
        <button className="gf-btn gf-btn-sm" onClick={() => { setDeposit(Math.floor(game.resources.food)); edited(); }}>全部</button>
        <input className="gf-input" type="number" aria-label="拨粮数量" min={1} value={deposit} onChange={e => setDeposit(Number(e.target.value))}/>
        <button className="gf-btn gf-btn-gold" disabled={!positive(deposit) || game.resources.food < deposit}
          onClick={() => command({ type: 'DEPOSIT_CITY_GRAIN', cityId, amount: deposit }, `已向【${target.name}】拨粮 ${deposit}！`)}>国库拨粮</button>
        {game.resources.food < deposit && <span className="march-warn">国库粮不足</span>}
      </div>
    </section>}
    {!sources.length && <span>需有另一座己方城池才能运粮。</span>}
    {sources.length > 0 && <div className="march-line">
      运粮出发城 <select className="gf-select" aria-label="运粮出发城" value={from} onChange={e => setFrom(e.target.value)}>
        {!source && <option value={from} disabled>{from ? '原出发城无效，请重选' : '请选择出发城'}</option>}
        {sources.map(c => <option key={c.id} value={c.id}>{c.name}（仓 {stock(c.grainStock)}）</option>)}
      </select> → {target?.name ?? '请选择目标城'} {eta ? `· 约 ${eta} 日` : source && valid && '两城无己方通路'}
    </div>}
    {routes ? <section className="march-card">
      <div className="march-line">每 <input type="number" className="gf-input" aria-label="运粮间隔" min={1} max={60} value={interval} onChange={e => setIntervalDays(Number(e.target.value))}/>
        日运送存粮 <input type="number" className="gf-input" aria-label="运粮比例" min={1} max={100} value={pct} onChange={e => setPct(Number(e.target.value))}/> %
        <button className="gf-btn gf-btn-gold" disabled={!eta || !positive(interval) || interval > 60 || !positive(pct) || pct > 100}
          onClick={() => command({ type: 'SET_AUTO_GRAIN_ROUTE', fromCityId: from, toCityId: cityId, intervalDays: interval, sendPct: pct }, '已设立自动定期运粮路线！')}>设立/更新路线</button>
      </div>
      {!game.autoGrainRoutes.length && '暂无自动运粮路线'}
      {game.autoGrainRoutes.map(rt => <div className="march-line" key={rt.id}>
        {game.cities[rt.fromCityId]?.name} → {game.cities[rt.toCityId]?.name} · 每 {rt.intervalDays} 日送 {rt.sendPct}%（下次第 {rt.nextDispatchDay} 日）
        <button className="gf-btn gf-btn-sm gf-btn-crimson" onClick={() => command({ type: 'DELETE_AUTO_GRAIN_ROUTE', routeId: rt.id }, '已删除自动运粮路线')}>删除</button>
      </div>)}
    </section> : !!sources.length && <div className="march-line">
      <input className="gf-input" type="number" aria-label="运粮数量" min={1} value={amount} onChange={e => setAmount(Number(e.target.value))}/>
      <button className="gf-btn gf-btn-sm" disabled={!source} onClick={() => { setAmount(Math.floor(source!.grainStock / 2)); edited(); }}>50%</button>
      <button className="gf-btn gf-btn-jade" disabled={!eta || !source || !positive(amount) || source.grainStock < amount}
        onClick={() => command({ type: 'DISPATCH_GRAIN_CONVOY', fromCityId: from, toCityId: cityId, amount }, `运粮队已启程前往【${target.name}】！`)}>派发运粮队</button>
      {source && source.grainStock < amount && <span className="march-warn">出发城存粮不足</span>}
    </div>}
  </div>;
}
