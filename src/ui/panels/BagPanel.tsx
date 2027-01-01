import { useEffect, useState } from 'react';
import { EQUIP_QUALITY_META, FORGE_QUALITIES, GEMS, GEM_MERGE_PERCENT } from '../../data';
import { equipmentBaseStats, isGeneralGearBusy, isEquipmentBusy } from '../../engine/economy/equipAndGemEngine';
import { awakeningBlocker, previewTraining } from '../../engine/economy/generalEngine';
import { MYSTERY_PACKS, REGULAR_GOODS } from '../../engine/economy/shopEngine';
import { AssetImage } from '../assets/AssetImage';
import { GEM_ASSET_KEYS } from '../assets/AssetRegistry';
import { useGameStore } from '../../store/useGameStore';
import type { EquipSlot, GemType } from '../../types/config';
import type { EquipmentInstance, GameState, GeneralState, InventoryItems } from '../../types/state';
import { useNav } from '../navigation';
import {
  ALL_SLOTS, Comparison, GearCard, GearName, GearSources, Holder, Processing, SLOTS, btn, gold, statsText, gemText,
} from './GeneralEquipment';

export function GearList({game, id, select, disabled=false}: {
  game:GameState; id:string; select:(id:string)=>void; disabled?:boolean;
}) {
  const [slot,setSlot] = useState<EquipSlot | 'all'>('all');
  const [status,setStatus] = useState('all');
  const items = Object.values(game.equipment)
    .filter(e => slot === 'all' || e.slot === slot)
    .filter(e => status === 'all' || (status === 'idle' ? !e.equippedByGeneralId : !!e.equippedByGeneralId))
    .sort((a,b) => Number(!!a.equippedByGeneralId) - Number(!!b.equippedByGeneralId) ||
      FORGE_QUALITIES.indexOf(b.quality) - FORGE_QUALITIES.indexOf(a.quality) || b.levelReq - a.levelReq || b.enhanceLevel - a.enhanceLevel);
  return <fieldset className="gf-card fg-column" disabled={disabled}>
    <div className="gf-card-header fg-row">
      <b>装备 · {items.length}</b>
      <select className="gf-select" aria-label="筛选部位" value={slot} onChange={e => setSlot(e.target.value as typeof slot)}>
        <option value="all">全部部位</option>{ALL_SLOTS.map(key => <option key={key} value={key}>{SLOTS[key]}</option>)}
      </select>
      <select className="gf-select" aria-label="穿戴状态" value={status} onChange={e => setStatus(e.target.value)}>
        <option value="all">全部状态</option><option value="idle">闲置</option><option value="worn">已穿戴</option>
      </select>
    </div>
    <div className="fg-content fg-stack">
      {items.map(eq => <button key={eq.id} className="fg-choice" aria-pressed={id === eq.id} onClick={() => select(eq.id)}>
        <GearName eq={eq} />
        <div>{SLOTS[eq.slot]} · {EQUIP_QUALITY_META[eq.quality].label} · 底材 {eq.levelReq} · {eq.equippedByGeneralId ? game.generals[eq.equippedByGeneralId]?.name ?? '持有人失效' : '闲置'}</div>
        <div className="fg-hint">{statsText(equipmentBaseStats(eq))}</div>
      </button>)}
      {!items.length && <><div>本局暂无符合条件的装备。击破野城守军可获取。</div>
        <GearSources game={game} slot={slot === 'all' ? 'weapon' : slot} /></>}
    </div>
  </fieldset>;
}

function EquipmentDetail({game, eq, target, setTarget}: {
  game:GameState; eq:EquipmentInstance; target:string; setTarget:(id:string)=>void;
}) {
  const [choosing,setChoosing] = useState(false);
  const general = game.generals[target];
  const {go} = useNav();
  return <div className="fg-stack">
    <div className="fg-row">
      <Holder game={game} eq={eq} />
      <button className={gold} aria-expanded={choosing} onClick={() => setChoosing(!choosing)}>{choosing ? '收起选将' : target ? '重新选将' : '给武将穿戴'}</button>
      <Processing game={game} eq={eq} inBag />
    </div>
    {choosing && <div className="fg-pairs fg-candidates">
      {Object.values(game.generals).map(g => <button className="fg-choice" aria-pressed={target === g.id} key={g.id} onClick={() => {setTarget(g.id);setChoosing(false);}}>
        {g.name} · Lv.{g.level} · {game.cities[g.currentCityId]?.name} · {isGeneralGearBusy(game,g.id) ? '出战中，不可穿戴' : game.equipment[g.equipmentIds[eq.slot] ?? '']?.name ?? '空槽'}
      </button>)}
      {!Object.keys(game.generals).length && <span>没有已启用的武将</span>}
    </div>}
    {target && !general && <div className="fg-warning">原目标武将已休整或不在麾下，请重新选将。</div>}
    {general && general.equipmentIds[eq.slot] !== eq.id ? <Comparison game={game} general={general} eq={eq} /> : <GearCard eq={eq} />}
    <div className="fg-hint">底材不限制穿戴等级。锁定只防分解和继承。已穿装备须先由持有人卸下。</div>
    <button className={btn} onClick={() => go({panel:'vault',tab:'equipment',slot:eq.slot})}>查看轮回仓库 · {SLOTS[eq.slot]}</button>
  </div>;
}

const ITEMS = {
  expBooks: ['经验书','每本 15,000 经验，满级溢出部分不入池。','击破野城敌队'],
  classBook1: ['初级转职书','Lv.20 未转武将可一转，消耗 1 本。','T3～6 敌队、T3 首破或初级试炼'],
  classBook2: ['高级转职书','Lv.40 已一转武将可二转，消耗 1 本。','T7～10 敌队、T7 首破或高阶试炼'],
  awakenScroll: ['名将觉醒帖','指定蓝将满级二转后消耗 1 张，永久升紫。',''],
  marrowPill: ['洗髓丹','消耗 1 颗，重新分配武将四维，可选择保留原方案。','击破野城敌队或 T4 首破'],
  socketLow: ['初级开孔符','开启装备第 2 孔。','击破 T1～3 敌队'],
  socketMid: ['中级开孔符','开启装备第 3 孔。','击破 T4～6 敌队或 T6 首破'],
  socketHigh: ['高级开孔符','开启装备第 4 孔。','击破 T7～10 敌队'],
  emery: ['金刚砂','用于强化，失败也消耗。','击破野城敌队或 T5 首破'],
  protectionTickets: ['强化保护券','从 +10 起勾选保护，只有本应降级的失败才耗 1 张。','击破野城敌队、T9/10 首破或中级、神级试炼'],
  darkIron: ['玄铁','每 20 份打造 1 件；每次完整继承消耗 1 份。','分解闲置装备'],
  recruitToken: ['招贤令','每枚可刷新酒馆普通招募一次。','T7/9 首破'],
  souls: ['将魂','每 10 份可在酒馆招募一次。','分解同名武将卡'],
  relocateCard: ['迁城卡','迁移所属封地，另需铜粮。迁城会销毁未编组预备兵。',''],
  battlePills: ['战前丹药','巨力丸物攻 +15%、强固丸防御 +15%、补体丸带兵上限 +10%，整场战役生效。','武将战备中炼制'],
} satisfies Partial<Record<keyof InventoryItems, string[]>>;
type Item = keyof typeof ITEMS;
const itemKeys = Object.keys(ITEMS) as Item[];
const pillLabels = { power:'巨力丸', defense:'强固丸', vitality:'补体丸' };
function stock(game:GameState, item:Item) {
  if (item !== 'battlePills') return game.items[item] ?? 0;
  return (Object.keys(pillLabels) as (keyof typeof pillLabels)[]).map(k => `${pillLabels[k]} ×${game.items.battlePills?.[k] ?? 0}`).join(' / ');
}

export function Acquire({game,item}: {game:GameState;item:Item}) {
  const {go} = useNav();
  const [name,,source] = ITEMS[item];
  const offer = game.mysteryShop.offers.find(o => o.item === item);
  return <div className="fg-row fg-hint">
    {source && <span>{name}来源：{source}</span>}
    {Object.hasOwn(REGULAR_GOODS,item) && <button className={btn} onClick={() => go({panel:'shop',tab:'regular',item})}>常备商店 · {name}</button>}
    {Object.hasOwn(MYSTERY_PACKS,item) && <button className={btn} onClick={() => go({panel:'shop',tab:'mystery',item})}>
      神秘商店 · {name} · 本批{!offer ? '无货' : offer.sold ? '售罄' : '在售'}
    </button>}
  </div>;
}

function qualification(game: GameState, g:GeneralState, item:Item): string | undefined {
  if (isGeneralGearBusy(game,g.id)) return '行军、战斗或试炼中';
  switch (item) {
    case 'expBooks': return previewTraining(game,[g.id],{kind:'books',value:1}).error;
    case 'classBook1': return g.promotionTier > 0 ? '已完成一转' : g.level < 20 ? '未到 Lv.20' : undefined;
    case 'classBook2': return g.promotionTier === 2 ? '已完成二转' : !g.promotionTier ? '需先一转' : g.level < 40 ? '未到 Lv.40' : undefined;
    case 'awakenScroll': return awakeningBlocker(game,g.id);
    case 'battlePills': return g.status !== 'idle' ? '仅闲置时可配置' : undefined;
  }
}

function ItemTargets({game,item}: {game:GameState;item:Item}) {
  const {go} = useNav();
  if (item === 'souls' || item === 'recruitToken') return <div className="fg-row">
    <button className={gold} onClick={() => go({panel:'tavern',item})}>前往酒馆 · {item === 'souls' ? '将魂招募' : '招募'}</button>
    {item === 'souls' && <button className={btn} onClick={() => go({panel:'generals',tab:'collection'})}>查看同名卡</button>}
  </div>;
  if (item === 'relocateCard') return <div className="fg-row">{Object.values(game.fiefs).map(f =>
    <button className={btn} key={f.id} onClick={() => go({panel:'fief',tab:'build',cityId:f.cityId,fiefId:f.id})}>{f.name} · 迁城</button>)}</div>;
  if (item === 'darkIron') return <div className="fg-row">{[['craft','打造'],['inherit','继承'],['decompose','分解']].map(([tab,name]) =>
    <button key={tab} className={btn} onClick={() => go({panel:'forge',tab})}>铁匠铺 · {name}</button>)}</div>;
  const sockets = {socketLow:1,socketMid:2,socketHigh:3};
  const holes = item in sockets ? sockets[item as keyof typeof sockets] : 0;
  if (holes || item === 'protectionTickets' || item === 'emery') {
    const matches = Object.values(game.equipment).filter(eq => !isEquipmentBusy(game,eq) && (holes ? eq.openSockets === holes && eq.maxSockets > holes : item === 'emery' || eq.enhanceLevel >= 10));
    const tab = holes ? 'gems' : 'enhance';
    return <><b>适用装备 · {matches.length}</b>
      {!matches.length && <div className="fg-hint">没有满足条件且不在出战的装备。{holes ? `需已开 ${holes} 孔且未满孔。` : item === 'protectionTickets' && '保护需强化达到 +10。'}</div>}
      <div className="fg-pairs">{matches.map(eq => <button key={eq.id} className="fg-choice" onClick={() => go({panel:'forge',tab,equipId:eq.id})}>
        <GearName eq={eq}/> · {holes ? '开孔' : '强化'}
      </button>)}</div>
      <div><button className={btn} onClick={() => go({panel:'forge',tab})}>前往铁匠铺</button></div>
    </>;
  }
  const pills = item === 'battlePills';
  const available = Object.values(game.generals).map(g => ({g, reason:qualification(game,g,item)}));
  const eligible = available.filter(x => !x.reason);
  return <>
    <b>可用武将 · {eligible.length}</b>
    {!eligible.length && <span className="fg-warning">暂无合格武将{!available.length && '，请先启用武将'}</span>}
    <div className="fg-pairs">{eligible.map(({g}) => <button className="fg-choice" key={g.id} onClick={() => go({panel:'generals',tab:pills ? 'combat' : 'cultivation',generalId:g.id,item})}>
      {g.name} · Lv.{g.level} · {pills ? '战备' : '培养'} → {ITEMS[item][0]}
    </button>)}</div>
    {available.filter(x => x.reason).map(({g, reason}) => <div key={g.id} className="fg-hint">{g.name}：{reason}</div>)}
  </>;
}

function Items({game,item,choose}: {game:GameState; item:string; choose:(s:string)=>void}) {
  const key = item as Item;
  return <>
    <div className="gf-card fg-column"><div className="fg-content fg-stack">{itemKeys.map(k =>
      <button key={k} className="fg-choice" aria-pressed={key===k} onClick={() => choose(k)}>{ITEMS[k][0]} · {stock(game,k)}</button>)}</div></div>
    <div className="gf-card fg-column"><div key={item} className="fg-content fg-stack">
      {Object.hasOwn(ITEMS,item) ? <>
        <b className="gf-card-title">{ITEMS[key][0]} · 库存 {stock(game,key)}</b>
        <div>{ITEMS[key][1]}</div>
        {stock(game,key) === 0 && <span className="fg-warning">库存不足，查看不会自动获取或使用。</span>}
        <Acquire game={game} item={key} />
        <ItemTargets game={game} item={key} />
      </> : <span className="fg-warning">此物品不可用，请重新选择。</span>}
    </div></div>
  </>;
}

type GemSelection = {type: GemType; level:number};
function Gems({game, gem, choose}: {game:GameState;gem?:GemSelection;choose:(gem:GemSelection)=>void}) {
  const {go} = useNav();
  const current = game.gems.find(g => g.type === gem?.type && g.level === gem.level);
  const open = (equipId?:string) => go({panel:'forge',tab:'gems',equipId,gemType:gem?.type,gemLevel:gem?.level});
  const gear = Object.values(game.equipment);
  return <>
    <div className="gf-card fg-column"><div className="fg-content fg-stack">
      {!game.gems.length && <div>暂无闲置宝石，击破野城敌队可获得。</div>}
      {game.gems.map(g => <button className="fg-choice fg-row" key={g.id} aria-pressed={current === g} onClick={() => choose({type:g.type,level:g.level})}>
        <AssetImage className="fg-icon" assetKey={GEM_ASSET_KEYS[g.type]} />{gemText(g.type,g.level)} ×{g.count}
      </button>)}
    </div></div>
    <div className="gf-card fg-column"><div className="fg-content fg-stack" key={`${gem?.type}:${gem?.level}`}>
      <div className="fg-row">
        <button className={btn} onClick={() => go({panel:'vault',tab:'gems',gemType:gem?.type,gemLevel:gem?.level})}>查看轮回仓库 · 宝石</button>
        <button className={btn} onClick={() => go({panel:'forge',tab:'gems'})}>前往拆卸 / 开孔</button>
      </div>
      {current ? <>
        <b className="gf-card-title">{gemText(current.type,current.level)} ×{current.count} · {GEMS[current.type].roleHint}</b>
        {current.level >= 10 ? '已满级，不能合成' : <div className="fg-row">
          <button className={gold} onClick={() => open()}>前往合成</button>
          三合一 · 成功率 {GEM_MERGE_PERCENT[current.level - 1]}% · 失败消耗三颗{current.count < 3 && ' · 数量不足'}
        </div>}
        <b>适用装备 · 同类互斥，替换时原宝石退回背包</b>
        {!gear.length && <span>本局暂无装备</span>}
        {gear.map(eq => {
          const same = eq.socketedGems.some(g => g?.type === current.type);
          const full = eq.socketedGems.slice(0,eq.openSockets).every(Boolean);
          return <button className="fg-choice" key={eq.id} disabled={isEquipmentBusy(game,eq)} onClick={() => open(eq.id)}>
            <GearName eq={eq} /> · {eq.equippedByGeneralId ? game.generals[eq.equippedByGeneralId]?.name : '闲置'} · {isEquipmentBusy(game,eq) ? '出战中不可镶嵌' : same ? '仅替换同类' : full ? '替换宝石' : '前往镶嵌'}
          </button>;
        })}
      </> : gem && <div className="fg-warning">没有该等级的闲置{GEMS[gem.type].name}（Lv.{gem.level}），可能已合成或镶嵌。</div>}
    </div></div>
  </>;
}

function Bag({game}: {game:GameState}) {
  const {route, label, active} = useNav();
  const [tab,setTab] = useState(route.tab ?? 'equipment');
  const [item,setItem] = useState(route.item ?? 'expBooks');
  const [gem,setGem] = useState<GemSelection | undefined>(() => route.gemType !== undefined
    ? {type:route.gemType,level:route.gemLevel ?? 1} : game.gems[0]);
  const [id,setId] = useState(() => route.equipId ?? Object.keys(game.equipment)[0] ?? '');
  const [target,setTarget] = useState(route.generalId ?? '');
  const eq = game.equipment[id];
  const title = `背包 · ${tab === 'items' ? ITEMS[item as Item]?.[0] ?? '消耗品' : tab === 'gems' ? gem ? GEMS[gem.type].name : '宝石' : eq?.name ?? '装备'}`;
  useEffect(() => {if (active) label(title);}, [active,label,title]);
  return <div className="gf-panel fg-workshop">
    <div className="fg-row">
      <strong className="gf-card-title">背包</strong>
      {[['equipment','装备'],['gems','宝石'],['items','消耗品']].map(([key,name]) =>
        <button key={key} className={tab===key ? gold : btn} aria-pressed={tab===key} onClick={() => setTab(key)}>{name}</button>)}
      <span className="fg-hint">仅本局可用物品 · 未启用资产请到轮回仓库查看</span>
    </div>
    <div className="fg-grid fg-dual" hidden={tab!=='equipment'}>
      <GearList game={game} id={id} select={next => {if (id !== next) {setId(next);setTarget('');}}} />
      <div className="gf-card fg-column"><div key={id} className="fg-content">
        {eq ? <EquipmentDetail game={game} eq={eq} target={target} setTarget={setTarget} /> :
          <div className="fg-warning">{id ? '原装备已分解或不在本局，请另选实物。' : '请选择要查看的装备。'}</div>}
      </div></div>
    </div>
    <div className="fg-grid fg-dual" hidden={tab!=='gems'}><Gems game={game} gem={gem} choose={setGem} /></div>
    <div className="fg-grid fg-dual" hidden={tab!=='items'}><Items game={game} item={item} choose={setItem} /></div>
  </div>;
}

export function BagPanel() {
  const game = useGameStore(s => s.game);
  return game && !game.choosingVault ? <Bag game={game} key={game.campaignId} /> : null;
}
