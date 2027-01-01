import { useEffect, useRef, useState, type PropsWithChildren } from 'react';
import { Gem, Hammer, Lock } from 'lucide-react';
import { EQUIP_QUALITY_META, FORGE_COST, FORGE_LEVELS, FORGE_QUALITIES, GEM_MERGE_PERCENT, GEMS } from '../../data';
import { computeEmpireModifiers } from '../../engine/economy/domesticAndCourt';
import {
  bulkDecomposeEquipment, decomposeEquipment, enhancementBlocker, enhancementTerms, enhanceEquipment,
  equipmentBaseStats, forgeEquipment, formatProbability, getForgeLevel, inheritEnhancement,
  isBulkDecomposable, isEquipmentBusy, mergeGems, openEquipSocket, previewDecomposition, socketGem,
  startEnhancementBatch, stepEnhancementBatch, stopEnhancementBatch, unsocketGem, type EnhancementBatch,
} from '../../engine/economy/equipAndGemEngine';
import { useGameStore } from '../../store/useGameStore';
import type { EquipSlot, GemType } from '../../types/config';
import type { EquipmentInstance, GameState } from '../../types/state';
import { AssetImage } from '../assets/AssetImage';
import { GEM_ASSET_KEYS } from '../assets/AssetRegistry';
import { useNav } from '../navigation';
import { Acquire, GearList } from './BagPanel';
import {
  ALL_SLOTS, GearCard, GearName, Holder, LockButton, SLOTS, act, btn, gemText, gold, jade, serial, statsText,
} from './GeneralEquipment';
import './ForgeAndGemsPanel.css';

const red = `${btn} gf-btn-crimson`;
const tabs = {craft:'打造', enhance:'强化', inherit:'继承', decompose:'分解', gems:'宝石'};
type GearProps = {game:GameState;eq:EquipmentInstance};

function Confirm({ label, disabled, danger, children, onConfirm }: PropsWithChildren<{
  label: string; disabled: boolean; danger?: boolean; onConfirm: () => void;
}>) {
  const ref = useRef<HTMLDialogElement>(null);
  return <>
    <button className={danger ? red : gold} disabled={disabled} onClick={() => ref.current?.showModal()}>{label}</button>
    <dialog ref={ref} aria-label={label} className="gf-card">
      <div className="fg-stack">
        <strong className="gf-card-title">{label}</strong>
        {children}
        <div className="fg-row fg-end">
          <button className={btn} onClick={() => ref.current?.close()}>取消</button>
          <button className={danger ? red : gold} disabled={disabled} onClick={() => {
            ref.current?.close();
            onConfirm();
          }}>{danger ? '确认永久销毁' : '确认覆盖并继承'}</button>
        </div>
      </div>
    </dialog>
  </>;
}

function Craft({game,select}: {game:GameState;select:(id:string)=>void}) {
  const {route,go} = useNav();
  const [slot,setSlot] = useState<EquipSlot>(route.slot ?? 'weapon');
  const [made,setMade] = useState('');
  const result = game.equipment[made];
  const general = game.generals[route.generalId ?? ''];
  const level = getForgeLevel(game);
  const row = FORGE_LEVELS[level-1];
  const famous = Object.values(game.cities).filter(c => c.owner === 'player' && c.kind === 'famous').length;
  return <div className="gf-card fg-stack fg-bar">
    <div className="fg-row">
      <select aria-label="打造部位" className="gf-select" value={slot} onChange={e => setSlot(e.target.value as EquipSlot)}>
        {ALL_SLOTS.map(k => <option key={k} value={k}>{SLOTS[k]}</option>)}
      </select>
      <button className={gold} disabled={game.items.darkIron < FORGE_COST} onClick={() => {
        const {data} = act(s => forgeEquipment(s,slot));
        if (data) {setMade(data.id);select(data.id);}
      }}>打造 · {FORGE_COST} 玄铁</button>
      {game.items.darkIron < FORGE_COST && <span className="fg-warning">玄铁不足，可分解闲置装备获得</span>}
      <span>底材 Lv.{row.base} · 独立随机</span>
    </div>
    <div className="fg-row">
      {FORGE_QUALITIES.map((q, i) => <span key={q} style={{ color: EQUIP_QUALITY_META[q].colorHex }}>
        {EQUIP_QUALITY_META[q].label} {row.chances[i]}%
      </span>)}
    </div>
    <span className="fg-hint">名城 {famous} · {FORGE_LEVELS[level] ? `下一级：${FORGE_LEVELS[level].condition}` : '铺级已满'}</span>
    {made && (result ? <>
      <GearCard title="本次打造" eq={result} />
      <div className="fg-row">
        <Holder game={game} eq={result} />
        {general && <button className={jade} onClick={() => go({panel:'bag',tab:'equipment',equipId:made,generalId:general.id})}>给{general.name}穿戴</button>}
        {route.generalId && !general && <span className="fg-warning">原目标已休整或不在麾下</span>}
        <button className={btn} onClick={() => go({panel:'bag',tab:'equipment',equipId:made})}>查看详情 · 给武将穿戴</button>
      </div>
    </> : <span className="fg-warning">打造结果已分解或不在本局</span>)}
  </div>;
}

function Decompose({ items, bulk = false }: { items: EquipmentInstance[]; bulk?: boolean }) {
  const { count, darkIron, gemsReturned } = previewDecomposition(items);
  const description = `获得 ${darkIron} 玄铁，退回 ${gemsReturned} 颗宝石`;
  // 确认期间若新战利品加入，关闭旧预览，不把未确认的装备纳入批量。
  return <div className="fg-row">
    <Confirm key={items.map(i => i.id).join(',')} label={bulk ? `批量分解白绿装 (${count})` : '分解装备'}
      disabled={!count || !!items[0]?.locked || !!items[0]?.equippedByGeneralId}
      danger onConfirm={() => act(s => bulk ? bulkDecomposeEquipment(s) : decomposeEquipment(s, items[0].id, true), description)}>
      <div className="fg-warning">永久销毁以下 {count} 件装备，不返还任何强化投入。</div>
      <div className="fg-list">{items.map(eq => <div key={eq.id}><GearName eq={eq} /> · {SLOTS[eq.slot]} · 底材 {eq.levelReq}</div>)}</div>
      <div>{description}</div>
    </Confirm>
    <span className="fg-hint">{description}</span>
  </div>;
}

function Enhancement({ game, eq, batch, setBatch }: GearProps & {
  batch: EnhancementBatch | null; setBatch: (b: EnhancementBatch | null) => void;
}) {
  const n = eq.enhanceLevel;
  const [protect, setProtect] = useState(false);
  const [target, setTarget] = useState(String(n + 5));
  const [limit, setLimit] = useState('10');
  const [result, setResult] = useState('');
  const running = !!batch && !batch.stopReason;
  const discount = computeEmpireModifiers(game).emeryCostReducePct;
  const terms = enhancementTerms(n, discount);
  const useTicket = terms.risk && protect;
  const blocker = enhancementBlocker(game, eq, useTicket, terms);
  const valid = Number.isSafeInteger(+target) && +target > n && Number.isSafeInteger(+limit) && +limit > 0;
  const failure = !terms.risk ? '失败保级' : useTicket ? '失败耗 1 券保级，成功不耗券' : `失败降至 +${n - 1}`;
  return <section className="fg-box fg-stack">
    <div className="fg-row">
      <strong className="gf-card-title">强化 +{n} → +{n + 1}</strong>
      <span className="gf-badge gf-badge-gold">成功率 {formatProbability(terms.probability)}</span>
      <span>基础增幅 +{n * 10}%</span>
    </div>
    <div>每次消耗：金刚砂 {terms.emery}{discount > 0 && `（减免 ${+discount.toFixed(2)}%）`} · 铜钱 {terms.copper}</div>
    <div className="fg-warning">{failure}。失败照扣砂与铜，不碎装。</div>
    <div className="fg-row">
      <label><input type="checkbox" checked={useTicket} disabled={running || !terms.risk}
        onChange={e => setProtect(e.target.checked)} /> 使用保护券（+10 起）</label>
      <button className={gold} disabled={!!blocker || running} onClick={() => {
        const { data } = act(s => enhanceEquipment(s, eq.id, useTicket));
        if (!data) return;
        setBatch(null);
        setResult(`强化${data.success ? '成功' : data.usedTicket ? '失败，耗 1 券保级' : data.downgraded ? '失败降级' : '失败保级'}：+${n} → +${data.level}`);
      }}>强化一次</button>
      {blocker && <span className="fg-warning">{blocker}</span>}
    </div>
    <div className="fg-row">
      <label>目标 +<input className="gf-input" type="number" min={n + 1} disabled={running} value={target} onChange={e => setTarget(e.target.value)} /></label>
      <label>次数上限 <input className="gf-input" type="number" min={1} disabled={running} value={limit} onChange={e => setLimit(e.target.value)} /></label>
      {running ? <button className={red} onClick={() => setBatch(stopEnhancementBatch(batch))}>停止强化</button> :
        <button className={btn} disabled={!valid || !!blocker} onClick={() => {
          setResult('');
          setBatch(startEnhancementBatch(+target, +limit, protect, eq.id));
        }}>连续强化</button>}
    </div>
    {!terms.risk && <label><input type="checkbox" checked={protect} disabled={running} onChange={e => setProtect(e.target.checked)} /> 连续强化进入 +10 后自动保护</label>}
    <div className="fg-hint">{!valid && !running && '目标须高于当前等级，次数须为正整数。'}目标或次数先到即停。+10 起{protect ? '无券即停' : '未保护，失败降 1 级'}。</div>
    <output>{batch ? `${batch.stopReason || '强化中'} · 尝试 ${batch.attempts} 次：成功 ${batch.successes}，失败 ${batch.failures}，降级 ${batch.downgrades}，用券 ${batch.ticketsUsed}` : result}</output>
    {!running && <><Acquire game={game} item="emery" /><Acquire game={game} item="protectionTickets" /></>}
  </section>;
}

function Inheritance({ game, eq, select }: GearProps & {select:(id:string)=>void}) {
  const [id, setId] = useState('');
  const [source, setSource] = useState(eq.enhanceLevel > 0);
  const others = Object.values(game.equipment).filter(e => e.slot === eq.slot && e.id !== eq.id);
  const partner = others.find(e => e.id === id);
  const src = source ? eq : partner, dst = source ? partner : eq;
  const issue = !partner ? (id ? '另一件装备已分解或失效，请重选' : '请选择同部位的另一件装备') :
    eq.equippedByGeneralId || partner.equippedByGeneralId ? '请先卸下两件装备' :
    eq.locked || partner.locked ? '请先解锁两件装备' : src!.enhanceLevel <= dst!.enhanceLevel ? '来源强化等级必须高于目标' : game.items.darkIron < 1 ? '玄铁不足' : '';
  const preview = src && dst && <>
    {[src,dst].map(item => {
      const level = item === src ? 0 : src.enhanceLevel;
      return <div key={item.id}>
        {item === src ? '来源' : '目标'}：<GearName eq={item} /> → +{level}
        <div className="fg-hint">原：{statsText(equipmentBaseStats(item))}</div>
        <div className="fg-good">新：{statsText(equipmentBaseStats(item,level))}</div>
      </div>;
    })}
    <div className="fg-warning">花费 1 玄铁，永久覆盖目标原 +{dst.enhanceLevel}。只转强化，底材、词条、孔、宝石和套装各自保留。</div>
  </>;
  const role = source ? '目标' : '来源';
  return <section className="fg-box fg-stack">
    <strong className="gf-card-title">强化继承 · 1 玄铁</strong>
    <div className="fg-row">选中装备作{source ? '来源' : '目标'}
      <button className={btn} onClick={() => setSource(!source)}>改作{role}</button>
    </div>
    <div className="fg-hint">同部位，来源强化高于目标，双方先卸下并解锁。</div>
    <select aria-label={`继承${role}`} className="gf-select" value={partner?.id ?? ''} onChange={e => setId(e.target.value)}>
      <option value="">{others.length ? `选择继承${role}` : '暂无其他同部位装备'}</option>
      {others.map(item => <option key={item.id} value={item.id}>
        {item.name} +{item.enhanceLevel} · {EQUIP_QUALITY_META[item.quality].label} · 底材 {item.levelReq} #{serial(item)} {item.locked && '锁定'} {item.equippedByGeneralId && '已穿'}
      </option>)}
    </select>
    {partner && <div className="fg-row"><Holder game={game} eq={partner} /><LockButton game={game} eq={partner}/></div>}
    {preview}
    {issue && <span className="fg-warning">{issue}</span>}
    {src && dst && <div className="fg-row">
      <Confirm label="转移强化" disabled={!!issue} onConfirm={() => {
        if (act(s => inheritEnhancement(s,src.id,dst.id,true),'强化已继承').ok) {setId('');select(dst.id);}
      }}>{preview}</Confirm>
    </div>}
  </section>;
}

function Sockets({ game, eq, socket, choose }: GearProps & {socket:number; choose:(idx:number)=>void}) {
  const symbols = [null, ['初级','socketLow'], ['中级','socketMid'], ['高级','socketHigh']] as const;
  const busy = isEquipmentBusy(game,eq);
  return <section className="fg-box fg-stack">
    <strong className="gf-card-title">孔位 {eq.openSockets}/{eq.maxSockets} · 选孔后从宝石库镶嵌</strong>
    {eq.socketedGems.map((gem, i) => {
      const symbol = symbols[i];
      if (i >= eq.openSockets && symbol) return <div className="fg-row fg-hint" key={i}>
        <Lock size={12} /> 第 {i + 1} 孔 · 需 {symbol[0]}开孔符 ×1（余 {game.items[symbol[1]]}）
        {i === eq.openSockets && <>
          <button className={btn} disabled={busy || !game.items[symbol[1]]} onClick={() => {
            if (act(s => openEquipSocket(s, eq.id), '已开启新孔').ok) choose(i);
          }}>打孔</button>
          {!game.items[symbol[1]] && <Acquire game={game} item={symbol[1]} />}
        </>}
      </div>;
      return <div className="fg-row" key={i}>
        <button className="fg-choice fg-grow" aria-pressed={socket === i} onClick={() => choose(i)}>
          第 {i + 1} 孔 · {gem ? gemText(gem.type, gem.level) : '空槽'} {socket === i && ' ✓'}
        </button>
        {gem && <button className={btn} disabled={busy} onClick={() => act(s => unsocketGem(s, eq.id, i), '宝石已无损退回')}>拆卸</button>}
      </div>;
    })}
  </section>;
}

function GemBag({ game, eq, socket }: {game:GameState;eq?:EquipmentInstance;socket:number}) {
  const {route,go} = useNav();
  const [result,setResult] = useState('');
  const preferred = game.gems.find(g => g.type === route.gemType && g.level === route.gemLevel);
  function merge(type: GemType, level: number, all: boolean) {
    const { data } = act(s => mergeGems(s,type,level,all));
    if (data) setResult(`${GEMS[type].name} · 消耗 Lv.${level} ×${data.attempts * 3}，成功 ${data.mergedCount}，失败 ${data.failedCount}，获得 Lv.${data.targetLevel} ×${data.mergedCount}`);
  }
  return <section className="gf-card fg-column">
    <div className="gf-card-header"><span className="gf-card-title"><Gem size={15} /> 宝石库 · 免费三合一</span></div>
    <div className="fg-stack fg-content">
      <div className="fg-hint">单件同类互斥，替换、拆卸无损。每次合成使用 3 颗同类同级宝石，失败消耗全部 3 颗。批量只合本行，不连合。</div>
      <output>{result}</output>
      {route.gemType && !preferred && <span className="fg-warning">指定 Lv.{route.gemLevel} {GEMS[route.gemType].name} 已镶嵌或用完</span>}
      {!game.gems.length && <div className="fg-hint">暂无闲置宝石，击破野城守军有机会获得。</div>}
      {[...game.gems].sort((a,b) => Number(b===preferred)-Number(a===preferred) || b.level-a.level || a.type.localeCompare(b.type)).map(g => {
        const conflict = eq?.socketedGems.some((other,i) => i !== socket && other?.type === g.type);
        const times = Math.floor(g.count/3);
        return <div className="fg-box fg-stack" key={g.id}>
          <div className="fg-row">
            <AssetImage className="fg-icon" assetKey={GEM_ASSET_KEYS[g.type]} fallback={<Gem size={16} />} />
            <strong>{gemText(g.type,g.level)}</strong><span className="gf-badge gf-badge-gold">×{g.count}</span>{g===preferred && <b className="fg-good">已定位</b>}
          </div>
          <div className="fg-hint">{GEMS[g.type].roleHint}</div>
          {g.level < 10 ? <div>合成成功率 {GEM_MERGE_PERCENT[g.level-1]}% → {gemText(g.type,g.level+1)}{!times && ' · 不足 3 颗'}</div> : <div>已达最高等级</div>}
          <div className="fg-row">
            <button className={jade} disabled={!eq || !!conflict || isEquipmentBusy(game,eq)}
              onClick={() => eq && act(s => socketGem(s,eq.id,socket,g.type,g.level), `已镶嵌至第 ${socket+1} 孔`)}>
              {conflict ? '同类互斥' : `${eq?.socketedGems[socket] ? '替换' : '镶嵌'} #${socket+1}`}
            </button>
            {g.level < 10 && <>
              <button className={btn} disabled={!times} onClick={() => merge(g.type,g.level,false)}>3 合 1</button>
              <button className={btn} disabled={!times} onClick={() => merge(g.type,g.level,true)}>批量 ×{times}</button>
            </>}
          </div>
        </div>;
      })}
      <button className={btn} onClick={() => go({panel:'vault',tab:'gems'})}>查看轮回仓库 · 宝石</button>
    </div>
  </section>;
}

function Workshop({ game }: { game: GameState }) {
  const {route,label,active,go,dirty} = useNav();
  const [tab,setTab] = useState(route.tab ?? 'craft');
  const [id,setId] = useState(() => route.equipId ?? (route.gemType ? '' : Object.keys(game.equipment)[0] ?? ''));
  const [socket,setSocket] = useState(() => {
    const gems = game.equipment[id]?.socketedGems ?? [];
    const same = gems.findIndex(g => g && g.type === route.gemType);
    return same >= 0 ? same : Math.max(0,gems.slice(0,game.equipment[id]?.openSockets).indexOf(null));
  });
  const [batch,setBatch] = useState<EnhancementBatch | null>(null);
  const running = !!batch && !batch.stopReason;
  const eq = game.equipment[id];
  const {darkIron,protectionTickets,emery,socketLow,socketMid,socketHigh} = game.items;
  const title = `铁匠铺 · ${tabs[tab as keyof typeof tabs]}${eq && tab !== 'craft' ? ' · '+eq.name : ''}`;
  useEffect(() => { if (active) label(title); }, [active,label,title]);
  useEffect(() => { dirty(running); }, [dirty,running]);
  useEffect(() => {
    if (!batch || batch.stopReason) return;
    if (!active || !eq || tab !== 'enhance') {setBatch(stopEnhancementBatch(batch,'已离开强化，自动停止'));return;}
    const timer = window.setTimeout(() => {
      const step = act(s => stepEnhancementBatch(s,id,batch));
      setBatch(step.data ?? stopEnhancementBatch(batch,step.error || '已中止'));
    },250);
    return () => window.clearTimeout(timer);
  }, [active,batch,id,tab,!!eq]);
  function select(next:string) {
    setId(next);
    setSocket(0);
    setBatch(null);
  }
  return <div className="gf-panel fg-workshop">
    <header className="gf-card fg-stack fg-bar">
      <div className="fg-row">
        <span className="gf-card-title"><Hammer size={17} /> 铁匠铺 Lv.{getForgeLevel(game)}</span>
        <span className="gf-badge gf-badge-gold">玄铁 {darkIron}</span>
        <span className="gf-badge">金刚砂 {emery}</span>
        <span className="gf-badge gf-badge-sky">强化保护券 {protectionTickets}</span>
        <span>铜钱 {Math.floor(game.resources.copper).toLocaleString()}</span>
        <span>开孔符　初 {socketLow} / 中 {socketMid} / 高 {socketHigh}</span>
      </div>
      <fieldset className="fg-row" disabled={running}>
        {Object.entries(tabs).map(([k,name]) => <button key={k} className={tab===k ? gold : btn} aria-pressed={tab===k} onClick={() => setTab(k)}>{name}</button>)}
      </fieldset>
    </header>
    <div hidden={tab!=='craft'}><Craft game={game} select={select} /></div>
    <div hidden={tab==='craft'} className={`fg-grid ${tab!=='gems' ? 'fg-dual' : ''}`}>
      <GearList game={game} id={id} select={select} disabled={running}/>
      <section className="gf-card fg-column">
        <div key={id} className="fg-content fg-stack">
          {eq ? <>
            <fieldset className="fg-row" disabled={running}>
              <Holder game={game} eq={eq} />
              <LockButton game={game} eq={eq} />
              <button className={btn} onClick={() => go({panel:'bag',tab:'equipment',equipId:id})}>背包详情</button>
              <span className="fg-hint">锁定防分解、继承</span>
            </fieldset>
            <GearCard eq={eq} />
            <div hidden={tab!=='enhance'}><Enhancement game={game} eq={eq} batch={batch} setBatch={setBatch}/></div>
            {(tab==='inherit' || tab==='decompose') && <div className="fg-warning">
              {eq.equippedByGeneralId && '请先点持有人到武将页卸下。'}{eq.locked && '该装备已锁定，请先解锁。'}
            </div>}
            <div hidden={tab!=='inherit'}><Inheritance game={game} eq={eq} select={select}/></div>
            <div hidden={tab!=='gems'}><Sockets game={game} eq={eq} socket={socket} choose={setSocket}/></div>
            <div hidden={tab!=='decompose'}><Decompose items={[eq]} /></div>
          </> : <div className="fg-warning">{id ? '原装备已分解或不在本局，请另选实物。' : '请从列表选择装备，或先打造。宝石合成无需选装备。'}</div>}
          <div className="fg-box fg-stack" hidden={tab!=='decompose'}>
            批量仅处理所有部位未锁定、未强化的闲置白绿装，不受筛选影响。
            <Decompose bulk items={Object.values(game.equipment).filter(isBulkDecomposable)} />
          </div>
        </div>
      </section>
      <div className="fg-column" hidden={tab!=='gems'}><GemBag game={game} eq={eq} socket={socket}/></div>
    </div>
  </div>;
}

export function ForgeAndGemsPanel() {
  const game = useGameStore(s => s.game);
  return game && !game.choosingVault ? <Workshop key={game.campaignId} game={game} /> : null;
}
