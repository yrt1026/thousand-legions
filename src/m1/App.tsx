import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ArtGlyph } from './ArtGlyph';
import titleForeground from './art/ui/title_foreground.webp';
import { troop, troopIds } from './troops';
import { exhausted, nextStrategy, strategyLevels, strategyProgress as progress, strategyRules } from './strategy';
import { params as strategyParams } from './strategy.params';
import { DebugPanel } from './DebugPanel';
import { Court, Selection, useArchive } from './Court';
export { Selection } from './Court';
import { getNeighborCities } from '../engine/map/pathfinding';
import { generateRandomSeedString } from '../engine/rng';
import { fieldLayout } from '../engine/combat/battleGrid';
import type { TargetPreference, TroopTypeId } from '../types/config';
import type { CityState, ClockSpeed } from '../types/state';
import { AssetImage } from '../ui/assets/AssetImage';
import { BGM_ASSET_KEYS } from '../ui/assets/AssetRegistry';
import { soundEngine } from '../ui/audio/soundEngine';
import { cost } from './combat';
import { checkDefeat, flags, recoveryHint } from './economy';
import { draftIssue, editDraft, fillTeam, muster, restoreDraft, toggleDraft, type Draft, type DraftBook, type MusterRow } from './dispatchDraft';
export { draftIssue, editDraft, initialDraft, selectAll, toggleDraft } from './dispatchDraft';
import { advance, startCampaign, finish, nextCycle } from './world';
import { saveRelease } from './profileStore';
import { beginCampaign, beginTrial, decode, encode, readSave, rewardPreview } from './saves';
import { saveInBackground } from './saveBridge';
import { requestRound, resetRoundWorker } from './roundWorker';
import { GearIcon, gearTitle, heroName, qualities, sequence } from './armoryInfo';
import { MiniFace, strategyLines } from './panelsShared';
import { Contributions, Panels } from './Panels';
import { MapView, useMapScene } from './CampaignMap';
import { frontierOrigins, type CampaignCity } from './worldMap';
import { WorldIntel, renderIntel } from './WorldIntel';
import type { Campaign, CampaignHero, Order } from './types';
import { createShell, inBattle, type Route } from './useCampaign';
import './shell.css';
import './court.css';

const useCampaign = createShell({ advance, check: checkDefeat, save: saveInBackground, background: {requestRound,resetRoundWorker} });
const { open, close, run, confirmDispatch, cycle: resolveCycle, speed, tick, transition, notify } = useCampaign.getState();
const cycle = (s: Campaign) => `第 ${s.cycle} 周目`;
const day = (s: Campaign) => `第 ${Math.floor(s.day)} 日`;
const owned = (s: Campaign) => Object.values(s.cities).filter(c => c.owner === 'player');
const troopName = (id: TroopTypeId) => troop(id).name;
const outcome = { victory: 'BOSS城大捷', defeat: '战败', abandon: '主动结束' };
const result = { win: '攻克', loss: '失利', retreat: '撤退', timeout: '超时撤退' };
const speeds: ClockSpeed[] = [0, 1, 2, 4, 8];

function AudioToggle() {
  const [muted, setMuted] = useState(soundEngine.isMuted());
  return <button aria-label={muted ? '开启声音' : '静音'} onClick={() => { soundEngine.setMuted(!muted); setMuted(!muted); }}>
    <ArtGlyph name={muted ? 'action_mute' : 'action_sound'} size={23}/>
  </button>;
}

function Dialog({title, wide, children}: {title: string; wide?: boolean; children: ReactNode}) {
  return <div className="sh-veil"><section className={'sh-dialog' + (wide ? ' wide' : '')} role="dialog" aria-modal="true" aria-label={title}>
    <header><h2>{title}</h2><button onClick={close}><ArtGlyph name="action_back"/>返回</button></header>{children}
  </section></div>;
}

function start(scheme?: Campaign['trialPlan']) {
  void transition(() => beginCampaign(startCampaign(generateRandomSeedString(),scheme)), 'registered');
}

const slotKind = (trial: boolean) => trial ? '试调档' : '正式档';
function resume(trial:boolean) {
  return transition(async () => {
    const latest = await readSave(0,trial);
    if (!latest) throw Error('未找到本局进度，请重新读取档案');
    return latest;
  });
}

function Title() {
  const [trial, change] = useState(useCampaign(state => state.lastTrial));
  const visible = useCampaign(state => !state.stack.length);
  return <main className="sh-title">
    <div className="sh-scroll" aria-hidden="true"><img className="sh-warrior" src={titleForeground} alt="" draggable={false}/></div>
    <section>
      <header><h1>千军百炼</h1><span>逐鹿洛阳</span></header>
      <div className="sh-timing" role="group" aria-label="选择档案">{[false,true].map(t => <button key={slotKind(t)} data-testid={t ? 'title-trial' : 'title-official'} aria-pressed={trial === t} onClick={() => change(t)}>{slotKind(t)}</button>)}</div>
      <ArchiveMenu key={slotKind(trial)} trial={trial} visible={visible}/>
    </section>
    <aside>
      <button onClick={() => open('saves',trial ? 'trial' : 'official')}><ArtGlyph name="archive_save" size={24}/>存读档</button>
      <button data-testid="settings" onClick={() => open('settings')}><ArtGlyph name="action_settings" size={22}/>设置</button>
      <AudioToggle/>
    </aside>
    <small className="sh-edition">V2-M{saveRelease}</small>
  </main>;
}

function ArchiveMenu({trial,visible}:{trial:boolean;visible:boolean}) {
  const {archive,error,retry} = useArchive(trial,visible);
  const auto = archive?.auto;
  const underway = !!auto && !auto.outcome;
  const target = trial ? 'trial' : 'official';
  const launch = <Selection trial={trial} auto={auto} disabled={!archive} start={start}/>;
  const resumeButton = <button data-testid={trial ? 'continue-trial' : 'continue-game'} disabled={!auto} className={underway ? 'primary' : ''}
    onClick={() => resume(trial)}>{auto?.outcome ? '重看结算' : trial ? '继续试调' : '继续征战'}</button>;
  return <>
    <div className="sh-archive-info" aria-live="polite">
      {error ? <div role="alert">{error} <button onClick={retry}>重新读取</button></div> :
        <span>{archive ? auto ? `${cycle(auto)} · ${day(auto)} · ${auto.outcome ? outcome[auto.outcome] : owned(auto).length+' 城'} · ${auto.seed}` : '暂无征战记录' : '正在读取档案…'}</span>}
      {trial && <small>试调档独立保存，不改正式档。{auto?.trial && `当前方案：${auto.trial}`}</small>}
    </div>
    {underway ? resumeButton : launch}
    <div className="sh-secondary">
      {underway ? launch : resumeButton}
      <button data-testid="records" disabled={!auto} onClick={() => open('records',target)}><ArtGlyph name="nav_records"/>征战战绩</button>
    </div>
    {underway && <small>结束本局后可开新局。</small>}
  </>;
}

const Clock = memo(function Clock({date,gold,troops,grain}: Campaign['wallet'] & {date:string}) {
  const rate = useCampaign(state => state.rate);
  return <header className="sh-bar">
    <h2>千军百炼</h2><strong>{date}</strong>
    <div className="sh-stores">
      <span><ArtGlyph name="resource_gold" size={32}/>黄金 <b>{gold}</b></span>
      <span><ArtGlyph name="resource_troops" size={32}/>预备兵 <b>{troops}</b></span>
      <span><ArtGlyph name="resource_grain" size={32}/>粮草 <b>{grain}</b></span>
    </div>
    <div className="sh-speed" role="group" aria-label="时间速度">{speeds.map(n => <button key={n} data-testid={`speed-${n}`} aria-pressed={rate === n} onClick={() => speed(n)}>
      {n ? `${n}×` : <><ArtGlyph name="action_pause" size={14}/>暂停</>}
    </button>)}</div>
    <AudioToggle/><button data-testid="campaign-menu" onClick={() => open('menu')}><ArtGlyph name="action_menu"/>菜单</button>
  </header>;
});

function heroStatus(s: Campaign, g: CampaignHero) {
  if (g.status === 'idle') return '在家待命';
  if (g.status === 'injured') return `伤退 ${g.injuryDaysRemaining.toFixed(1)} 日`;
  const battle = Object.values(s.battles).find(b => b.units.some(u => u.generalId === g.id && !u.retreated));
  const queued = battle?.units.some(u => u.generalId === g.id && u.waitingToEnter && !u.retreated);
  return `${battle?.cityName ?? ''} · ${queued ? '待入场' : '交战'}`;
}

const effects = new Map(strategyParams.map(p => [p.key,p]));
function renderStrategy(s:Campaign) {
  const next = nextStrategy(s);
  const { current, required } = progress(s);
  const progressText = next ? `${current}/${required} · 还差 ${next} 城` : exhausted(s) ? '军略池已空' : '暂无新的机会';
  const v = s.strategy.chosen.length ? strategyRules(s.strategy.chosen,s.rules) : s.rules;
  return <section className="sh-strategy">
    <div className="sh-row"><button onClick={() => open('tech')}><ArtGlyph name="nav_tech" size={24}/>军略 · 待选 {s.strategy.pending} 次</button><small>{progressText}</small></div>
    {next > 0 && <div role="progressbar" aria-label="军略进度（BOSS城除外）" aria-valuemin={0} aria-valuemax={required} aria-valuenow={current}>
      <i style={{width:`${100*current/required}%`}}/>
    </div>}
    <details><summary>军略详情 · 已选 {s.strategy.chosen.length}</summary>
    <p>首破进度不计 BOSS 城。</p>
    {s.strategy.chosen.length ? Array.from(strategyLevels(s.strategy.chosen), ([id,level]) => {
      const p = effects.get(`strategy.${id}`)!;
      return <p key={id} title={`${v[p.key]} ${p.unit}`}>{id} · {level} 级　{p.label.replace(id+'·','').replace('首级','')} {+v[p.key].toFixed(3)} {p.unit}</p>;
    }) : <p>尚未选择军略</p>}
    <p>等待不产军需。伤将可休养，敌城残兵不会恢复。</p>
    </details>
  </section>;
}

function renderNavigation(s:Campaign) {
  const items = [
    ['heroes','武将'], ['gear','背包',s.gear.length], ['tavern','酒馆'], ['exchange','调配'],
    ['trade','商店'], ['forge','铁匠铺'], ['records','战绩'], ['tech','军略',`待选 ${s.strategy.pending}`], ['reports','战报',s.reports.length],
  ] as const;
  return <nav className="sh-nav" aria-label="战役指令">
    {items.map(([id,label,count]) => {
      const available = id === 'tech' && s.strategy.pending > 0;
      return <button key={id} data-testid={`nav-${id}`}
        onClick={() => open(id,id === 'records' ? s.trial ? 'trial' : 'official' : '')}>
        <ArtGlyph name={`nav_${id}`} size={40}/>{label}
        {count != null && <small className={available ? 'available' : typeof count === 'number' ? 'sh-count' : undefined}>
          {count}{available && <ArtGlyph name="notice_dot" size={12}/>}
        </small>}
      </button>;
    })}
  </nav>;
}

const watchCity = (id:string) => open('battle',id);
function describeCity(s:Campaign, city:CampaignCity, scene:ReturnType<typeof useMapScene>, select:(id:string) => void) {
  const {id,name} = city, mine = city.owner === 'player', battle = s.battles[id];
  const {frontier} = scene.graph;
  const origins = frontierOrigins(s,id).length;
  const priority = (c:CampaignCity) => s.battles[c.id] ? 0 : c.id === 'LY' ? 1 : c.gate ? 2 : 3;
  const neighbors = mine ? Array.from(frontier.keys(), key => s.cities[key]).sort((a,b) => priority(a)-priority(b))
    : getNeighborCities(s.cities,s.roads,id).filter(c => c.owner !== 'player');
  const current = scene.markers[scene.indices.get(id)!];
  const heading = <header className="sh-place">
    <AssetImage assetKey={current?.art} style={{objectFit:'contain'}}/>
    <div><h2>{name}{!mine && <small>({city.x+1}, {city.y+1})</small>}</h2>
      <strong>{mine ? `已占 ${scene.occupied} 城` : battle ? '交战中' : origins ? '可出征' : '尚未相邻'}</strong></div>
    {!mine && <button onClick={() => select('home')}><ArtGlyph name="action_back" size={16}/>家</button>}
  </header>;
  const actions = !mine && <div className="sh-orders-now">
    {battle && <button onClick={() => watchCity(id)}><ArtGlyph name="view_watch"/>观战 · 第 {battle.round} 轮</button>}
    {origins ? <button className="primary" data-testid="open-dispatch" onClick={() => open('dispatch',id)}>
      <ArtGlyph name={battle ? 'order_reinforce' : 'order_dispatch'} size={26}/>{battle ? '增援' : '出征'} · {origins} 路入口
    </button> : <span>须先攻克一座相邻城池。</span>}
  </div>;
  // 只使用地图已公开的前沿兵数，不从相邻列表探查未抵达的守军。
  function link({id,name,x,y}:CityState) {
    const count = mine ? scene.battles.find(b => b.cityId === id)?.count ?? scene.markers[scene.indices.get(id)!]?.count : undefined;
    return <button key={id} data-testid={`neighbor-${id}`} onClick={() => select(id)}>{name} · ({x+1},{y+1})
      {count != null && <small>{s.battles[id] ? '交战' : '守军'} {count} 兵</small>}
    </button>;
  }
  const details = <>
    {!mine && renderIntel(s,city)}
    {city.lastBattleSnapshot && <button className="sh-full" onClick={() => open('snapshot',id)}>上次交战 · 末轮快照</button>}
    {mine && <><h3>前沿 · {neighbors.length} 城</h3>
      <div className="sh-links">{neighbors.slice(0,4).map(link)}</div></>}
    {neighbors.length > (mine ? 4 : 0) && <details><summary>{mine ? `其余前沿 · ${neighbors.length-4} 城` : `邻城 · ${neighbors.length} 城`}</summary>
      <div className="sh-links">{neighbors.slice(mine ? 4 : 0).map(link)}</div>
    </details>}
  </>;
  return {heading,details,actions};
}

const MemoFace = memo(MiniFace);
const GeneralRow = memo(function GeneralRow({id,name,hero,level,status}: {
  id:string; name:string; hero:Campaign['roster'][string]; level:number; status:string;
}) {
  return <button className="sh-general" data-testid={`general-${id}`} onClick={() => open('heroes',id)}>
    <MemoFace hero={hero} name={name}/><b>{name}</b><small>Lv.{level}</small><span>{status}</span>
  </button>;
});

export function World({s,worldRevision}: {s:Campaign; worldRevision?:number}) {
  const [choice, select] = useState(() => Object.keys(s.battles)[0] ?? s.reports[0]?.city ?? 'home');
  const selected = s.cities[choice]?.owner === 'neutral' ? choice : 'home';
  const scene = useMapScene(s,worldRevision);
  const {heading,details,actions} = useMemo(() => describeCity(s,s.cities[selected],scene,select),[scene,selected,select]);
  // 休整期间仅日期、伤退天数和在家名单可变；不缓存战局本身或用旧战局执行命令。
  const {hint,nav,strategy,generals} = useMemo(() => {
    const generals = Object.values(s.heroes).map(({id,templateId}) => ({id,hero:s.roster[templateId],name:heroName(s.roster,id)}));
    return {hint:recoveryHint(s),nav:renderNavigation(s),strategy:renderStrategy(s),generals};
  },[scene]);
  const idle = generals.filter(({id}) => s.heroes[id].status === 'idle');
  const home = selected === 'home';
  const ready = idle.slice(0,3);
  const rest = generals.filter(g => !ready.includes(g));
  const row = (g:typeof generals[number]) => <GeneralRow key={g.id} {...g} level={s.heroes[g.id].level} status={heroStatus(s,s.heroes[g.id])}/>;
  const company = !generals.length ? <button className="primary sh-full" onClick={() => open('tavern')}><ArtGlyph name="nav_tavern" size={30}/>前往酒馆招募</button> : <>
    <p className="sh-ready">在家待命 · {idle.length} 人
      <span className="sh-faces">{ready.map(row)}</span></p>
    {rest.length > 0 && <details><summary>{ready.length ? '其余武将' : '麾下武将'} · {rest.length} 人</summary>
      {rest.map(row)}
    </details>}
  </>;
  return <main className="sh-world"><Clock date={`${cycle(s)} · ${day(s)}`} {...s.wallet}/>
    <div className="sh-board">
      <MapView scene={scene} selected={selected} select={select} watch={watchCity}/>
      <aside key={selected} className="sh-side" data-testid="inspector" data-city={selected}>
        {heading}
        <div className="sh-intel-scroll">
          {home && company}
          {hint && <div className="sh-relief" role="status"><ArtGlyph name="warn"/>{hint} <button onClick={() => open('trade')}>商店与出售</button></div>}
          {details}
          {!home && company}
          {strategy}
        </div>
        {actions}
      </aside>
    </div>
    {nav}
  </main>;
}

const DispatchIntel = memo(WorldIntel);

function grain(s: Campaign, target:string, o: Order, row?: MusterRow) {
  const battle = s.battles[target];
  return cost(o.count, o.troop, row?.bonus ?? flags(s,o.hero,!!o.wall).mods, !!o.wall,
    battle?.m3Rules ?? s.rules, battle?.m3Chosen ?? s.strategy.chosen);
}

type EditorProps = {
  s: Campaign; target: string; o: Order; row: MusterRow; routes: {from:string; label:string}[];
  lines: ReturnType<typeof strategyLines>; onEdit: (id:string,fields:Partial<Order>) => void;
};

// 只勾选时仅更新卡片外框和复选框，跳过兵种、技能、军略和装备说明。
const OrderEditor = memo(function OrderEditor({ chosen, toggle, ...props }: EditorProps & {
  chosen:boolean; toggle:(id:string) => void;
}) {
  const {s,o,routes,row:{id,g,label}} = props;
  const origin = routes.length === 1 ? routes[0].from : o.from;
  const edit = (fields:Partial<Order>) => props.onEdit(id,fields);
  return <article data-origin={origin} className={chosen ? 'selected' : ''}>
    <div className="sh-row sh-order-head"><label><input type="checkbox" data-testid={`dispatch-${id}`} checked={chosen} onChange={() => toggle(id)}/>
      <MemoFace hero={s.roster[g.templateId]} name={label}/><b>{label}</b> Lv.{g.level}</label>
      <div className="sh-origin">入口 {routes.length === 1 ? routes[0].label :
      <select data-testid={`origin-${id}`} aria-label={`${label}战场入口`} value={origin ?? ''} onChange={e => edit({from:e.target.value})}>
        <option value="" disabled>选择入口</option>
        {routes.map(r => <option key={r.from} value={r.from}>{r.label}</option>)}
      </select>}
      </div>
      <button onClick={() => open('heroes', id)}>查看武将</button></div>
    <OrderSettings {...props}/>
  </article>;
});

const OrderSettings = memo(function OrderSettings({s,target,o,row,lines,onEdit}: EditorProps) {
  const {id,limit,suggestion,label} = row;
  const unit = troop(o.troop,s.rules);
  const skill = s.roster[row.g.templateId].skill;
  const mismatch = skill.troop !== 'all' && skill.troop !== unit.category;
  const edit = (fields:Partial<Order>) => onEdit(id,fields);
  const chooseTroop = (next:TroopTypeId) => edit({troop:next, wall:troop(next).category === 'infantry' && o.wall});
  return <>
    <div className="sh-orders">
      <select aria-label={`${label}兵种`} data-testid={`troop-${id}`} value={o.troop} onChange={e => chooseTroop(e.target.value as TroopTypeId)}>
        {troopIds.map(t => <option key={t} value={t}>{troopName(t)}</option>)}</select>
      <label>带兵 <input aria-label={`${label}带兵数`} data-testid={`count-${id}`} type="number" min="1" max={limit} value={o.count || ''} onChange={e => edit({count: Number(e.target.value)})}/> / {limit}</label>
      <button data-testid={`full-${id}`} onClick={() => edit({count:limit})}>满编</button>
      <label>索敌 <select data-testid={`preference-${id}`} aria-label={`${label}索敌`} value={o.preference} onChange={e => edit({preference:e.target.value as TargetPreference})}>
        <option value="nearest">最近</option><option value="highest_troops">兵力最高</option><option value="lowest_troops">兵力最低</option><option value="highest_attack">攻击最高</option>
      </select></label>
    </div>
    <div className="sh-row sh-order-note">
      <span className={mismatch ? 'sh-risk' : ''}>{mismatch && <><ArtGlyph name="warn" size={17}/>兵种不符 · </>}{skill.name}{mismatch && '不生效'}</span>
      {o.troop !== suggestion.troop && <button data-adopt={id} onClick={() => chooseTroop(suggestion.troop)}>采用推荐 · {troopName(suggestion.troop)}</button>}
      <strong>首轮粮耗 {grain(s,target,o,row)}</strong>
    </div>
    <details><summary>兵种、技能与装备</summary>
      <div className="sh-suggestion" data-recommend={id}>推荐{troopName(suggestion.troop)} · {suggestion.reason}</div>
      <small>攻 {unit.atk}　防 {unit.def}　生命 {unit.hp}　{o.wall ? '坚壁固守' : `移动 ${unit.gridMove}　基础射程 ${unit.gridRange}`}</small>
      <Contributions s={s} order={o} row={row} lines={lines}/>
    </details>
  </>;
});

function dispatchField(s: Campaign, target: string, origins = frontierOrigins(s,target)) {
  const battle = s.battles[target];
  const {cols,rows,entrances} = battle ?? fieldLayout(s.cities[target],getNeighborCities(s.cities,s.roads,target),s.rules);
  // 保留原路和实际入口标签，方向相同也能分辨。
  const routes = entrances.filter(e => e.tiles.length && origins.includes(e.fromCityId)).map(e => ({
    from:e.fromCityId, label:`${e.label} · 原路 ${e.fromCityId}`,
  }));
  const timing = battle ? '加入本场会战。' : inBattle(s) ? '并行出征沿用首战前的存档。' : '先保存战前进度，保存成功后出征。';
  return {timing, routes, cols, rows, entranceWidth:entrances[0]?.tiles.length ?? 0, latest:0};
}

function dispatchTotals(s: Campaign, target:string, orders:Order[], rows?: Map<string,MusterRow>) {
  let sent = 0, need = 0;
  // Keep the exact order dispatched by the UI; this is also the order used for entry allocation.
  const arrivals = orders.map(o => {
    const food = grain(s,target,o,rows?.get(o.hero));
    sent += o.count;
    need += food;
    return {o, days:0, cost:food};
  });
  // M7.3 同批确认即整批到场；友军可叠位，不存在入口容量或候入粮耗差异。
  const opening = !orders.length ? '' : (s.battles[target] ? '增援即刻加入 · 直接入场' : '确认后整批到场') +
    ` ${arrivals.length} 将 · 满兵粮耗约 ${need}`;
  return {arrivals, sent, need, opening};
}

export function dispatchPreview(s: Campaign, target: string, orders: Order[], _legacy?: boolean) {
  return {...dispatchField(s,target), ...dispatchTotals(s,target,orders)};
}

export function BatchOrigin({s, target, draft, update, routes, pending, choose}: {
  s: Campaign; target: string; draft: Draft; update: (next:Draft) => void;
  routes: ReturnType<typeof dispatchPreview>['routes'];
  pending: string | null; choose: (from:string | null) => void;
}) {
  function issueFor(from:string, available?:typeof routes) {
    const city = s.cities[target], battle = s.battles[target];
    if (city?.owner !== 'neutral' || city.firstCleared || (battle && battle.status !== 'ongoing') || s.cyclePending || s.outcome)
      return `目标 ${city?.name ?? target} 已失效，请返回地图`;
    const current = available ?? dispatchField(s,target).routes;
    if (!current.some(r => r.from === from)) return `入口已失效：原路 ${from}`;
    if (current.length < 2) return `目标 ${city.name} 已无多个可选入口`;
    for (const id of draft.team) {
      const g = s.heroes[id];
      if (!g || g.status !== 'idle' || g.currentCityId !== 'home' || g.injuryDaysRemaining || !draft.orders[id])
        return `${heroName(s.roster,id)}不可出征，请取消勾选`;
    }
    return '';
  }
  const issue = pending && issueFor(pending,routes);
  if (routes.length < 2) return issue ? <span role="alert">{issue}</span> : null;
  if (pending === null) return <button data-testid="batch-origin" disabled={!draft.team.length} onClick={() => choose('')}>选择入口</button>;
  function apply() {
    if (!pending || !draft.team.length) return;
    // 预选不锁定入口或武将，点击应用时先按当前战场整批复核。
    const error = issueFor(pending);
    if (error) return notify(error);
    const orders = {...draft.orders};
    for (const id of draft.team) orders[id] = {...orders[id], from:pending};
    update({...draft, orders});
    choose(null);
  }
  return <div className="sh-row">
    <select data-testid="batch-origin-select" aria-label="已选武将战场入口" value={pending} onChange={e => choose(e.target.value)}>
      <option value="" disabled>选择入口</option>
      {routes.map(r => <option key={r.from} value={r.from}>{r.label}</option>)}
    </select>
    <button data-testid="batch-origin-apply" disabled={!pending || !draft.team.length || !!issue} onClick={apply}>应用到已选武将</button>
    <button className="sh-origin-cancel" data-testid="batch-origin-cancel" onClick={() => choose(null)}><ArtGlyph name="action_close" size={14}/>取消</button>
    {issue && <span role="alert">{issue}</span>}
  </div>;
}

export function Dispatch({s, target, book}: {s: Campaign; target: string; book?: DraftBook}) {
  const city = s.cities[target];
  // useCampaign 每次战局变更都会发布新的 s；局部勾选、配兵和预选入口共用同一份计算。
  const m = useMemo(() => muster(s,target),[s,target]);
  const lines = useMemo(() => strategyLines(m.combat,m.values),[m]);
  const field = useMemo(() => city && dispatchField(s,target,m.origins),[s,target,city,m]);
  // 预选不写入 DraftBook，随目标面板卸载丢弃；null 表示收起，空串表示尚未选择。
  const [pending, choose] = useState<string | null>(null);
  const [saved, setDraft] = useState(() => book?.last?.target === target ? book.last.draft : restoreDraft(m,undefined,book?.troops));
  // 详情层可解雇武将，下面的出征面板并不会卸载；恢复时也必须按最新个体编号核对。
  const draft = useMemo(() => restoreDraft(m,saved),[m,saved]);
  const current = useRef(draft);
  useLayoutEffect(() => { current.current = draft; },[draft]);
  const update = useCallback((next:Draft) => {
    if (next === current.current) return;
    current.current = next;
    if (!next.team.length) choose(null);
    if (book) book.last = {target,draft:next};
    setDraft(next);
  },[book,target]);
  const edit = useCallback((id:string, fields:Partial<Order>) => {
    if (fields.troop) book?.troops.set(id,fields.troop);
    update(editDraft(current.current,id,fields));
  },[book,update]);
  const toggle = useCallback((id:string) => update(toggleDraft(current.current,id)),[update]);
  if (!city) return <Dialog title="出征"><span role="alert">目标 {target} 已失效，请返回地图</span></Dialog>;
  const {team} = draft;
  const {ready, unavailable, byId} = m;
  const selected = new Set(team);
  const issue = draftIssue(s,target,draft,m);
  const invalid = team.some(id => !byId.has(id) || draft.orders[id]?.hero !== id);
  const orders = invalid ? [] : team.map(id => draft.orders[id]);
  const {routes, timing, cols, rows, entranceWidth} = field;
  const {arrivals, sent, need, opening} = dispatchTotals(s,target,orders,byId);
  async function submit() {
    if (!issue && await confirmDispatch(target,orders)) {
      if (book) delete book.last;
      soundEngine.playMarchDrum();
    }
  }
  return <Dialog wide title={`${s.battles[target] ? '增援' : '出征'} · ${city.name} (${city.x+1},${city.y+1})`}>
    <div className="sh-plan">
      <section aria-label="出征编队">
        <div className={m.rows.length ? 'sh-row sh-muster' : 'sh-recruit'}><button data-testid="select-all" disabled={!s.wallet.troops || !ready.length}
          onClick={() => update(fillTeam(m,draft))}>全选</button>
          <BatchOrigin s={s} target={target} draft={draft} update={update} routes={routes} pending={pending} choose={choose}/>
          {!m.rows.length ? <button className="primary" onClick={() => open('tavern')}><ArtGlyph name="nav_tavern" size={32}/>前往酒馆招募</button>
            : <span>{!s.wallet.troops ? '预备兵不足，请先调配' : !ready.length ? '家中暂无待命武将' : `待命 ${ready.length} 将 · 按带兵上限依次满编，末队取余兵`}</span>}
        </div>
        {team.filter(id => !s.heroes[id]).map(id => <div key={id} role="alert" className="sh-unavailable">
          {heroName(s.roster,id)} 已解雇，原编队失效。 <button onClick={() => toggle(id)}>移除失效勾选</button>
        </div>)}
        {ready.map(row => <OrderEditor key={row.id} row={row} s={m.combat} target={target} o={draft.orders[row.id]} lines={lines}
          chosen={selected.has(row.id)} routes={routes} toggle={toggle} onEdit={edit}/>)}
        {unavailable.map(g => <div className="sh-unavailable" key={g.id}>{heroName(s.roster,g.id)}　{heroStatus(s,g)} · 暂不可出征
          {selected.has(g.id) && <button onClick={() => toggle(g.id)}>取消勾选 · {draft.orders[g.id].count} 兵</button>}</div>)}
      </section>
      <aside>
        <h3>军需</h3>
        <div className="sh-row"><span><ArtGlyph name="resource_troops" size={26}/> 预备兵 {s.wallet.troops}</span><span><ArtGlyph name="resource_grain" size={26}/> 粮草 {s.wallet.grain}</span></div>
        <div className="sh-logistics">
          <button onClick={() => open('exchange')}><ArtGlyph name="nav_exchange"/>调配</button>
          <button onClick={() => open('tech')}><ArtGlyph name="nav_tech"/>军略</button>
          <button onClick={() => open('gear')}><ArtGlyph name="nav_gear"/>背包</button>
        </div>
        <h3>敌情</h3><DispatchIntel s={s} city={city}/>
        <small data-testid="dispatch-grid">{s.battles[target] ? '本战已锁定' : '预计战场'} {cols} × {rows} · 每路入口 {entranceWidth} 格</small>
        {arrivals.length > 0 && <details><summary>本批 · 家 · {arrivals.length} 将</summary>
          {arrivals.map(({o}) => <div key={o.hero} className="sh-row"><span>{byId.get(o.hero)!.label} · {o.count} 兵</span>
            <strong>{routes.find(r => r.from === o.from)?.label ?? '待选入口'}</strong></div>)}
        </details>}
      </aside>
    </div>
    <footer className="sh-command"><span data-testid="dispatch-totals">{invalid ? '有武将不可出征，须重新确认编队' : <>投入 <b>{sent}</b> 兵　余 {s.wallet.troops - sent}　各队首次行动合计 <b>{need}</b> 粮　共 {team.length} 将</>}
      <small>{timing}{opening && (!issue || !team.length) && <span data-testid="dispatch-opening">{opening}</span>}</small></span>
      <strong className={issue || need > s.wallet.grain ? 'sh-risk' : 'sh-good'}>
        {issue ? <><ArtGlyph name="invalid"/>{issue}</> : need > s.wallet.grain ? <><ArtGlyph name="warn"/>粮草不足，参战后可能断粮</> : <><ArtGlyph name="check_mark"/>已就绪</>}
      </strong>
      <button className="primary" data-testid="confirm-dispatch" disabled={!!issue} onClick={submit}>
        <ArtGlyph name={s.battles[target] ? 'order_reinforce' : 'order_dispatch'} size={26}/>{s.battles[target] ? '确认增援' : '确认出征'}
      </button></footer>
  </Dialog>;
}

function Snapshot({city}: {city: CityState}) {
  const snap = city.lastBattleSnapshot!;
  return <Dialog title={`${city.name} · 末轮快照`}>
    <p>第 {Math.floor(snap.recordedDay)} 日 · 第 {snap.totalRounds} 轮结束时，守军剩余 {snap.totalRemainingTroops} 人。</p>
    {city.owner === 'neutral' && <p>残兵不会恢复，下一战重新布阵。</p>}
    <div className="sh-snapshot" style={{aspectRatio:`${snap.cols}/${snap.rows}`, gridTemplateColumns:`repeat(${snap.cols},1fr)`, gridTemplateRows:`repeat(${snap.rows},1fr)`, backgroundSize:`${100/snap.cols}% ${100/snap.rows}%`}}>
      {snap.survivingDefenders.map(u => <span key={u.uid} style={{gridColumn:u.pos.col+1,gridRow:u.pos.row+1}} title={`${troopName(u.troopTypeId)} ${u.remainingCount}人`}>{troopName(u.troopTypeId)[0]}</span>)}
    </div>
  </Dialog>;
}

export function CycleChoice({s,onEnd=()=>resolveCycle(finish),onNext=()=>resolveCycle(nextCycle)}:{s:Campaign;onEnd?:()=>unknown;onNext?:()=>unknown}) {
  const last=s.reports.find(r=>r.city==='LY' && r.result==='win');
  const sold=last?.drops.filter(item=>item.soldGold!==undefined).length ?? 0;
  return <main className="sh-end victory"><section data-testid="cycle-choice">
    <header className="sh-honor"><ArtGlyph name="outcome_victory" size={104}/>
      <div><small>{cycle(s)} · {day(s)} · 种子 {s.seed}</small><h1>BOSS城已破</h1></div>
    </header>
    <p>本局累计攻克 {rewardPreview(s).cities} 城；结算已入账。</p>
    {last && <><h3>本场最终结算 · BOSS城</h3><p>{result[last.result]} · {last.rounds} 轮 · 投入 {last.lines.reduce((n,l)=>n+l.sent,0)} 兵 · 损兵 {last.lines.reduce((n,l)=>n+l.lost,0)}</p>
      {last.reward && <p data-testid="boss-reward">黄金 {last.reward.gold>=0?'+':''}{last.reward.gold}　预备兵 {last.reward.troops>=0?'+':''}{last.reward.troops}　粮草 {last.reward.grain>=0?'+':''}{last.reward.grain}</p>}
      {!!last.drops.length && <p>本场装备掉落 {last.drops.length} 件，入包 {last.drops.length-sold} 件，自动售出 {sold} 件。</p>}
    </>}
    <p className="sh-choice">结束本局后不能再继续。进入下一周目将保留武将与成长，重置地图和战报，再攻 BOSS 城。{inBattle(s) && '其他会战将停止，不计未结奖励。'}</p>
    <footer><button className="danger" data-testid="end-cycle" onClick={onEnd}>结束本局</button>
      <button className="primary" data-testid="next-cycle" onClick={onNext}>继续下一周目</button></footer>
  </section></main>;
}

export function Summary({s}: {s: Campaign}) {
  const error = useCampaign(state => state.settlementError);
  const receipt = s.receipt;
  const territory = owned(s);
  const last = s.outcome === 'victory' ? s.reports.find(r => r.city === 'LY' && r.result === 'win') : s.reports[0];
  const target = s.trial ? 'trial' : 'official';
  const lines = s.reports.flatMap(r => r.lines);
  const lost = lines.reduce((sum,l) => sum + l.lost, s.abandonedCosts?.lost ?? 0);
  const used = lines.reduce((sum,l) => sum + l.grain, s.abandonedCosts?.grain ?? 0);
  return <main className={`sh-end ${s.outcome}`}><section>
    <header className="sh-honor">
      <ArtGlyph name={s.outcome === 'abandon' ? 'nav_records' : `outcome_${s.outcome}`} size={104}/>
      <div><small>{cycle(s)} · {day(s)} · 种子 {s.seed}</small><h1>{outcome[s.outcome!]}</h1></div>
    </header>
    <p>{s.outcome === 'victory' ? 'BOSS城已克，本局征战结束。' : s.outcome === 'defeat' ? '军需耗尽，调配后仍无法出战。' : '本局已主动结束。'}</p>
    <div className="sh-receipt" aria-live="polite">
      {receipt ? <div data-testid="receipt">
        <strong>{s.trial ? '试调' : '正式'} · 战绩已保存 · 累计攻克 {receipt.cities} 城</strong>
      </div> : error ? <div role="alert">结局未保存，请勿关闭页面。{error}　<button data-testid="retry-settlement" onClick={useCampaign.getState().retrySettlement}>重试保存</button></div>
        : '正在保存结算，请勿关闭页面…'}
    </div>
    <div className="sh-account">
      <p>损兵 <b>{lost}</b>　粮耗 <b>{used}</b>　招募 {s.hired.length} 人</p>
      <details><summary>领地与名册 · {territory.length} 城</summary>
        <p>{territory.map(c => c.name).join('、')}</p>
        <p>招募：{s.hired.map(id => heroName(s.roster,id)).join('、') || '无'}</p>
      </details>
      <div className="sh-review">
        <button data-testid="nav-tech" onClick={() => open('tech')}><ArtGlyph name="nav_tech"/>军略 · 只读 · 已选 {s.strategy.chosen.length}</button>
        <button data-testid="nav-tavern" onClick={() => open('tavern')}><ArtGlyph name="nav_tavern"/>酒馆 · 只读</button>
        <button data-testid="nav-gear" onClick={() => open('gear')}><ArtGlyph name="nav_gear"/>背包 · {s.gear.length}</button>
        {last && <button data-testid="last-report" onClick={() => open('reports',last.id)}><ArtGlyph name="nav_reports"/>末战战报 · {s.cities[last.city].name}</button>}
      </div>
      {s.abandoned.length > 0 && <p>{s.abandoned.map(id => s.cities[id].name).join('、')} 会战已停止，已计损耗，未结奖励不计。</p>}
      {!!last?.drops.length && <>
        <h3>{last.city==='LY'?'BOSS城':s.cities[last.city].name}战利品 · 只读</h3>
        <div className="sh-loot">{last.drops.map(item => <button key={item.id} data-gear={item.id} onClick={() => s.gear.some(g => g.id === item.id) ? open('gear',item.id) : open('reports',last.id)}>
          <GearIcon slot={item.slot} size={36}/><span>{gearTitle(item)} · {qualities[item.quality-1]}品<br/><small>{sequence(s,item)} · 查看详情</small></span>
        </button>)}</div>
      </>}
      {!!s.reports.length && <details><summary>全部战报 · {s.reports.length} 场</summary>
        <div className="sh-history">{s.reports.map(r => <button key={r.id} onClick={() => open('reports',r.id)}>
          第 {Math.floor(r.day)} 日　{s.cities[r.city].name} · {result[r.result]}<span>查看战报</span>
        </button>)}</div>
      </details>}
    </div>
    {receipt && <footer><button data-testid="summary-home" onClick={() => transition(() => null)}><ArtGlyph name="action_back"/>返回主菜单</button>
      <button onClick={() => open('saves')}><ArtGlyph name="archive_save"/>存读档</button>
      <button data-testid="summary-records" onClick={() => open('records',target)}><ArtGlyph name="nav_records"/>查看战绩</button>
      <Selection restart trial={!!s.trial} auto={s} start={start}/></footer>}
  </section></main>;
}

export function restoreBackup(text: string, trial: boolean) {
  const loaded = decode(text);
  if (inBattle(loaded)) throw new Error('不能载入交战中的备份。');
  if (!!loaded.trial !== trial) throw new Error(`这是${slotKind(!trial)}备份，请切换到${slotKind(!trial)}再导入。`);
  return loaded;
}

export function Saves({s,initialTrial}: {s: Campaign | null; initialTrial?:boolean}) {
  const trial = s ? !!s.trial : !!initialTrial;
  if (s && inBattle(s)) return <Dialog title="本局备份">交战期间不能存读档。</Dialog>;
  return <Dialog title="本局备份">
    <SaveSlots s={s} trial={trial}/>
    <small className="sh-policy">V2-M{saveRelease} · 每局一份自动存档。出征前保存，所有会战结束并返回地图后再保存。仅可导入同一局的备份，导入后将替换当前局进度。</small>
  </Dialog>;
}

function SaveSlots({s,trial}:{s:Campaign|null;trial:boolean}) {
  const [slot,setSlot]=useState<Campaign|null|'error'>(s);
  const input=useRef<HTMLInputElement>(null);
  useEffect(()=>{let active=true;void readSave(0,trial).catch(()=>'error' as const).then(value=>{if(active)setSlot(value);});return()=>{active=false;};},[trial]);
  const current=s??slot;
  function download() {
    if(!current||current==='error'||inBattle(current))return;
    try {const file=new Blob([encode(current)],{type:'application/json'});const a=document.createElement('a');
      a.href=URL.createObjectURL(file);a.download=`wangchao_m${saveRelease.replace('.','')}_${trial?'trial':'official'}_${current.seed}_${Math.floor(current.day)}.json`;
      a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000);
    } catch {notify('无法导出本局备份。');}
  }
  return <>
    <div className="sh-slot">
      <ArtGlyph name="archive_save" size={62}/>
      <div><b>{slotKind(trial)} · 当前局 · 自动</b><small>{!slot?'暂无当前局':slot==='error'?'无法读取':`${slot.trial?`试调 · ${slot.trial} · `:''}${cycle(slot)} · ${day(slot)} · ${slot.outcome?outcome[slot.outcome]:owned(slot).length+' 城'} · ${slot.seed}`}</small></div>
    </div>
    <footer><button className="primary" disabled={!slot||slot==='error'} onClick={()=>void transition(async()=>await readSave(0,trial) ?? undefined)}><ArtGlyph name="archive_read" size={24}/>读取当前局</button>
      <button disabled={!current||current==='error'||inBattle(current)} onClick={download}><ArtGlyph name="archive_export"/>导出备份</button>
      <button disabled={!slot||slot==='error'} onClick={()=>input.current?.click()}><ArtGlyph name="archive_import"/>导入备份</button>
      <input hidden ref={input} type="file" accept=".json,application/json" onChange={e=>{
        const file=e.target.files?.[0];e.target.value='';
        if(file)void transition(async()=>{const loaded=restoreBackup(await file.text(),trial);
          if(current&&current!=='error'&&!window.confirm('完整替换当前局进度？'))return undefined;return loaded;});
      }}/>
    </footer>
  </>;
}

export function CampaignMenu({s, stack}: {s: Campaign; stack: Route[]}) {
  const locked = inBattle(s) || stack.some(route => route.panel === 'reports');
  return <Dialog title="菜单"><div className="sh-menu">
    <p>{slotKind(!!s.trial)} · {cycle(s)} · {day(s)} · 种子 {s.seed}　时间已暂停</p>
    <button data-testid="settings" disabled={locked} onClick={() => open('settings')}><ArtGlyph name="action_settings"/>设置</button>
    <button onClick={() => open('records',s.trial ? 'trial' : 'official')}><ArtGlyph name="nav_records"/>本局战绩</button>
    <button disabled={locked} onClick={() => open('saves')}><ArtGlyph name="archive_save"/>存读档</button>
    <button data-testid="save-exit" disabled={locked} onClick={() => transition(() => null)}><ArtGlyph name="archive_exit"/>保存退出</button>
    {locked && <small><ArtGlyph name="action_lock"/> 所有会战结束并返回地图后，才能存读档、保存退出或试调。现在关闭页面将回到首战前。</small>}
    <button className="danger" data-testid="end-game" onClick={() => open('finish')}>结束本局</button>
  </div></Dialog>;
}

export function Settings() {
  return <Dialog title="设置"><div className="sh-menu">
    <button data-testid="open-debug" onClick={() => open('debug')}><ArtGlyph name="action_settings" size={24}/>数值调试</button>
    <small>试调档独立保存，不改正式档。</small>
  </div></Dialog>;
}

function Layers({stack}: {stack:Route[]}) {
  const [book] = useState<DraftBook>(() => ({troops:new Map()}));
  return stack.map((route,i) => <div key={`${i}-${route.panel}-${route.target}`} data-layer={route.panel} hidden={i !== stack.length - 1} inert={i !== stack.length - 1}><Layer {...route} book={book}/></div>);
}

function Layer({panel,target,book}: Route & {book:DraftBook}) {
  const {s, rate, stack, finale, endFinale} = useCampaign();
  if (panel === 'records') return <Dialog title={`${slotKind(target === 'trial')} · 战绩`}>
    <Court s={s} trial={target === 'trial'}/>
  </Dialog>;
  if (panel === 'settings') return <Settings/>;
  // 试调面板在 apply 之前就会复制战局，不能只在写入阶段检查。
  if (panel === 'debug') return s && inBattle(s) ? null :
    <DebugPanel s={s} close={close} apply={next => { if (s) void transition(() => beginTrial(next,s),'registered'); }}/>;
  if (panel === 'saves') return <Saves s={s} initialTrial={target ? target === 'trial' : undefined}/>;
  if (!s) return null;
  if (panel === 'dispatch') return <Dispatch s={s} target={target} book={book}/>;
  if (panel === 'snapshot') return <Snapshot city={s.cities[target]}/>;
  if (panel === 'menu') return <CampaignMenu s={s} stack={stack}/>;
  if (panel === 'finish') return <FinishDialog s={s}/>;
  return <Panels {...{s,panel,target,open,close,run,speed,rate,finale,endFinale}}/>;
}

export function FinishDialog({s}:{s:Campaign}) {
  const {cities} = rewardPreview(s);
  return <Dialog title="结束本局？">
    <div data-testid="reward-preview"><ArtGlyph name="warn" size={30}/> 本局战绩 · 累计攻克 {cities} 城</div>
    <p>时间已暂停。确认后不能再继续本局，未完成的攻城不计奖励。{inBattle(s) ? '如需保留进度，请先结束会战并返回地图。' : '若要稍后继续，请改用保存退出。'}</p>
    <footer><button data-testid="cancel-end" onClick={close}><ArtGlyph name="action_cancel"/>取消</button><button className="danger" data-testid="confirm-end" onClick={() => run(finish)}><ArtGlyph name="action_confirm"/>确认结束</button></footer>
  </Dialog>;
}

export function App() {
  const { s, session, worldRevision, busy, stack: destination, rate, notice, finale } = useCampaign();
  // 结算和目标页已就绪；决胜轮期间只渲染原战场，战报/终局及其配乐一起切换。
  const stack = finale ? [finale.route] : destination;
  const panel = stack.at(-1);
  const battle = finale?.route ?? stack.find(route => route.panel === 'battle' && s?.battles[route.target]);
  const track = !s ? 'title' : !finale && s.outcome === 'victory' ? 'victory' : battle ? (battle.target === 'LY' ? 'luoyang' : 'battle') : 'world';
  useEffect(() => { soundEngine.setBgmTrack(BGM_ASSET_KEYS[track]); }, [track]);
  useEffect(() => {
    if (!rate) return;
    // M0：一倍速三秒一日；以 0.05 日为步长，丢弃后台挂起时间。
    let last = performance.now(), remaining = 0;
    const timer = window.setInterval(() => {
      const now = performance.now();
      remaining += Math.min(100, now-last) * rate;
      last = now;
      const steps = Math.floor(remaining / 150);
      if (steps) { remaining -= steps * 150; tick(steps * 0.05); }
    }, 40);
    const pause = () => { if (document.hidden) speed(0); };
    document.addEventListener('visibilitychange',pause);
    return () => { clearInterval(timer); document.removeEventListener('visibilitychange',pause); };
  }, [rate]);
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => notify(''), 4400);
    return () => clearTimeout(timer);
  }, [notice]);
  return <div className="m1" key={session} inert={busy} onClickCapture={e => { if ((e.target as Element).closest('button')) soundEngine.playClick(); }}>
    <div className="sh-base" inert={!!panel} aria-hidden={!!panel} style={finale ? {visibility:'hidden'} : undefined}>
      {!s ? <Title/> : !finale && s.outcome ? <Summary s={s}/> : !finale && s.cyclePending ? <CycleChoice s={s}/> : <World s={s} worldRevision={worldRevision}/>}
    </div>
    <Layers key={`${session}-${s?.cycle ?? 0}`} stack={stack}/>
    {s?.trial && <div className="sh-trial" data-testid="trial-badge" title={s.trial}>试调 · {s.trial}</div>}
    {notice && <div role="status" className="sh-toast">{notice}</div>}
  </div>;
}
