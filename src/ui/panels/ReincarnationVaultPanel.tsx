import React, { useEffect, useState } from 'react';
import { BIOMES, DESTINIES, EQUIP_QUALITY_META, GEMS, GENERAL_TEMPLATE_MAP, SKILLS } from '../../data';
import { getGeneralCapacity } from '../../engine/economy/generalEngine';
import {
  activateVaultAsset, confirmVaultSelection, getVaultAllowance, vaultPrice,
  type VaultKind, type VaultSelection,
} from '../../engine/economy/reincarnationEngine';
import { useGameStore } from '../../store/useGameStore';
import { getCityNeighbors } from '../../engine/map/pathfinding';
import { useNav } from '../navigation';
import type { GameState, GemItem, MetaProfile } from '../../types/state';
import type { EquipSlot, MetaTalentId } from '../../types/config';
import { QUALITY_META } from '../assets/AssetRegistry';
import './campaign.css';
import './ReincarnationVaultPanel.css';

export const MetaTalentTreeView: React.FC<{ meta: MetaProfile; onUpgrade: (id: MetaTalentId) => void }> = () => null;

export const ChronicleArchiveView: React.FC<{ meta: MetaProfile }> = ({ meta }) => (
  <details className="m5-archive">
    <summary>历代编年史 · {meta.chronicle.length} 次轮回</summary>
    {[...meta.chronicle].reverse().map(entry => <p key={entry.cycle}>
      第 {entry.cycle} 周目　{DESTINIES[entry.destinyId].name}国　{entry.daysUsed} 日　占城 {entry.citiesCaptured}/{entry.totalCities}　种子 {entry.seed}
    </p>)}
  </details>
);

const labels = { general: '武将', equipment: '装备', gem: '宝石' };
const kinds: VaultKind[] = ['general', 'equipment', 'gem'];
const toggle = (ids: string[], id: string) => ids.includes(id) ? ids.filter(i => i !== id) : [...ids, id];

const slots: Record<EquipSlot, string> = { weapon: '武器', armor: '铠甲', boots: '战靴', mount: '坐骑' };

// 按道路跳数而非行军耗时计算旧档纵深，不修改地图或随机序列。
function oldMapDepth(game: GameState, capital: string, emperor: string) {
  const seen = new Set([capital]);
  let layer = [capital];
  for (let depth = 0; layer.length; depth++) {
    if (layer.includes(emperor)) return depth;
    layer = layer.flatMap(id => getCityNeighbors(game.roads, id)).filter(id => {
      if (seen.has(id)) return false;
      seen.add(id);
      return true;
    });
  }
  return '未知';
}

// 只记启用凭据，绝不缓存物品状态或重放交易。返回后用当前背包重新判断去向。
interface Receipt { id: string; price: number; name: string; gem?: Pick<GemItem, 'type' | 'level'> }
function Activated({ game, receipt, kind }: { game: GameState; receipt: Receipt; kind: VaultKind }) {
  const { go } = useNav();
  const { id, name, price, gem } = receipt;
  const general = game.generals[id];
  const eq = game.equipment[id];
  const inBag = gem && game.gems.some(g => g.type === gem.type && g.level === gem.level && g.count > 0);
  return <div className="m5-row m53-receipt" role="status">
    <strong>已启用 · {name}　支付 {price} 金 · 余额 {game.gold} 金</strong>
    {kind === 'general' && (general
      ? <button className="gf-btn gf-btn-jade" onClick={() => go({ panel: 'generals', tab: 'equipment', generalId: id })}>查看武将 · {general.name}</button>
      : game.resting?.[id] ? <button className="gf-btn" onClick={() => go({ panel: 'generals', tab: 'collection', templateId: game.resting[id].templateId })}>正在休整 · 查看收藏</button>
      : <span>该将已不在麾下</span>)}
    {kind === 'equipment' && (eq
      ? <button className="gf-btn gf-btn-jade" onClick={() => go({ panel: 'bag', tab: 'equipment', equipId: id })}>查看装备 · {eq.name} +{eq.enhanceLevel}</button>
      : <span>该件装备已不在背包</span>)}
    {gem && (inBag ? <button className="gf-btn gf-btn-jade" onClick={() => go({ panel: 'bag', tab: 'gems', gemType: gem.type, gemLevel: gem.level })}>查看宝石 · {name}</button>
      : <span>背包中已无此类闲置宝石</span>)}
  </div>;
}

export const ReincarnationVaultPanel: React.FC = () => {
  const game = useGameStore(s => s.game);
  const meta = useGameStore(s => s.meta);
  const run = useGameStore(s => s.runAction);
  const exit = useGameStore(s => s.returnToTitle);
  const [pick, setPick] = useState<VaultSelection>({ generals: [], equipment: [], gems: {} });
  const pending = useGameStore(s => s.transitioning);
  const { route, active: visible, label, go } = useNav();
  const [tab, setTab] = useState<VaultKind>(() => route.tab === 'gems' ? 'gem' : route.tab === 'equipment' || route.slot ? 'equipment' : 'general');
  const [slot, setSlot] = useState(route.slot);
  const [focus, setFocus] = useState(route.templateId);
  const [gemFocus, setGemFocus] = useState(route.gemType && { type: route.gemType, level: route.gemLevel });
  const [receipts, setReceipts] = useState<Partial<Record<VaultKind, Receipt>>>({});
  useEffect(() => { if (visible && !game?.choosingVault) label(`轮回仓库·${labels[tab]}`); }, [visible, label, tab, game?.choosingVault]);
  if (!game) return null;
  const { vault, choosingVault: choosing, gold, ascensionLevel } = game;
  const capital = Object.values(game.cities).find(c => c.kind === 'capital')!;
  const emperor = Object.values(game.cities).find(c => c.kind === 'luoyang')!;
  const destiny = DESTINIES[game.destinyId];
  const capacity = getGeneralCapacity(game);
  const active = Object.keys(game.generals).length;
  const limits = getVaultAllowance(ascensionLevel);
  const totals = {
    general: Object.keys(vault.generals).length,
    equipment: Object.keys(vault.equipment).length,
    gem: vault.gems.reduce((n, g) => n + g.count, 0),
  };
  const selected = {
    general: pick.generals.length, equipment: pick.equipment.length,
    gem: Object.values(pick.gems).reduce((a, b) => a + b, 0),
  };
  const hasSelection = kinds.some(kind => selected[kind]);
  const empty = !kinds.some(kind => totals[kind]);
  const generals = Object.values(vault.generals).filter(g => !focus || g.templateId === focus);
  const gems = vault.gems.filter(g => !gemFocus || (g.type === gemFocus.type && (gemFocus.level == null || g.level === gemFocus.level)));
  const equipment = Object.values(vault.equipment).filter(e => !slot || e.slot === slot).sort((a, b) => b.enhanceLevel - a.enhanceLevel);
  const receipt = receipts[tab];
  const fighting = !!game.watchingBattleCityId || Object.values(game.activeBattles).some(b => b.secretRealmId);
  function pay(kind: VaultKind, id: string, price: number) {
    if (!visible || pending || choosing || fighting) return;
    const gem = vault.gems.find(g => g.id === id);
    const name = kind === 'general' ? vault.generals[id].name : kind === 'equipment' ? vault.equipment[id].name
      : gem ? `${GEMS[gem.type].name} Lv.${gem.level}` : '';
    const result = run(g => {
      if (g.watchingBattleCityId || Object.values(g.activeBattles).some(b => b.secretRealmId)) return { ok: false, error: '作战观战中不能启用' };
      if (vaultPrice(g.vault, kind, id) !== price) return { ok: false, error: '价格或库存已变化，请重新确认' };
      return activateVaultAsset(g, kind, id);
    }, `已启用 · ${name} · 支付 ${price} 金`);
    if (!result.ok) return;
    const actual = useGameStore.getState().game!;
    const target = kind === 'general' ? Object.values(actual.generals).find(g => g.templateId === id)!.id : id;
    setReceipts(prev => ({ ...prev, [kind]: { id: target, price, name, gem: kind === 'gem' && gem ? { type: gem.type, level: gem.level } : undefined } }));
  }
  function controls(kind: VaultKind, id: string, count = 1) {
    const full = kind === 'general' && active + selected.general >= capacity;
    if (!choosing) {
      const price = vaultPrice(vault, kind, id);
      if (!price || count <= 0) return <small>库存无效</small>;
      return <button className="gf-btn gf-btn-sm gf-btn-gold" disabled={pending || fighting || gold < price || full}
        onClick={() => pay(kind, id, price)}>
        {full ? '容量已满' : gold < price ? '余额不足' : kind === 'gem' ? '启用一颗' : '启用'} · {price} 金
      </button>;
    }
    const capped = selected[kind] >= limits[kind] || full;
    if (kind === 'gem') {
      const n = pick.gems[id] ?? 0;
      const adjust = (delta: number) => setPick({ ...pick, gems: { ...pick.gems, [id]: n + delta } });
      return <div className="m5-row">
        <button className="gf-btn gf-btn-sm" disabled={!n} onClick={() => adjust(-1)}>−</button>{n}
        <button className="gf-btn gf-btn-sm" disabled={capped || n >= count} onClick={() => adjust(1)}>＋</button>
      </div>;
    }
    const key = kind === 'general' ? 'generals' : 'equipment';
    const chosen = pick[key].includes(id);
    return <button className={`gf-btn gf-btn-sm ${chosen ? 'gf-btn-jade' : ''}`} aria-pressed={chosen}
      disabled={!chosen && capped} onClick={() => setPick({ ...pick, [key]: toggle(pick[key], id) })}>
      {chosen ? '已选 · 取消' : full ? '容量已满' : capped ? '额度已满' : '免费选择'}
    </button>;
  }
  return <div className={`m5-vault ${choosing ? 'm5-setup' : ''}`}>
    <section className="m5-vault-inner">
      <div className="m5-row m5-between">
        <h2 className="gf-serif">第 {ascensionLevel} 周目 · {choosing ? '天命初揭' : '轮回仓库'}</h2>
        {choosing && <button className="gf-btn gf-btn-sm" disabled={pending} onClick={() => {
          if (!hasSelection || window.confirm('本次未确认的免费选择将丢弃，下次继续仍可重新选择。保存退出？')) void exit();
        }}>保存退出</button>}
      </div>
      <div className="m5-reveal">
        <span className="gf-seal-badge">{destiny.name}</span>
        <div><strong>{destiny.title}　·　{Object.keys(game.cities).length} 城　·　国都 {capital.name}（{BIOMES[capital.biome].name}）　·　皇城 {emperor.name}</strong>
          <p>地图倾向：{game.mapTendency ?? '原有地图'} · 纵深 {game.mapDepth ?? oldMapDepth(game, capital.id, emperor.id)} 跳</p>
          <p>{destiny.description}</p>
          {choosing && <p>起家武将：{Object.values(game.generals).map(g => `${g.name} ${g.stars ?? 1}★`).join('、')}　·　种子 {game.seed}</p>}
        </div>
      </div>
      <div className="m5-row">
        <strong>黄金 {gold}</strong><strong>武将容量 {active + selected.general}/{capacity}</strong>
        <span>自动可用：武将卡 {Object.values(game.cards).reduce((a, b) => a + b, 0)} 张 · 试炼资格 {game.qualifications.length} 项</span>
      </div>
      <p>{choosing ? '起家赠将不占免费额度。可少选或跳过，确认后未用额度失效。' : '仅列出本局尚未启用的收藏。按件支付一次，启用后本局可自由换装。'}武将启用后在国都待命，不附士兵。</p>
      {(!choosing || !empty) && <div className="m5-row">
        {kinds.map(kind => <button key={kind} aria-pressed={kind === tab} className={`gf-btn ${kind === tab ? 'gf-btn-gold' : ''}`} onClick={() => setTab(kind)}>
          {labels[kind]} {totals[kind]} {choosing && `· 已选 ${selected[kind]}/${limits[kind]}`}
        </button>)}
      </div>}
      {!choosing && receipt && <Activated game={game} kind={tab} receipt={receipt} />}
      {!choosing && fighting && <p role="alert">请先结束观战或试炼</p>}
      {tab === 'general' && focus && <div className="m5-row">
        <strong>指定武将 · {GENERAL_TEMPLATE_MAP[focus]?.name ?? focus}</strong>
        {!generals.length && !receipt && <span role="alert">该将不在待启用区，请到收藏查看当前状态。</span>}
        <button className="gf-btn gf-btn-sm" onClick={() => setFocus(undefined)}>查看全部武将</button>
      </div>}
      {tab === 'general' && !choosing && active >= capacity && <div className="m5-row">
        本局武将容量已满，需先腾出空位。
        <button className="gf-btn gf-btn-sm" onClick={() => go({ panel: 'generals', tab: 'collection' })}>查看名将收藏</button>
      </div>}
      {tab === 'equipment' && <div className="m5-row">
        <button className="gf-btn gf-btn-sm" aria-pressed={!slot} onClick={() => setSlot(undefined)}>全部部位</button>
        {(Object.keys(slots) as EquipSlot[]).map(s => <button key={s} className="gf-btn gf-btn-sm" aria-pressed={slot === s} onClick={() => setSlot(s)}>{slots[s]}</button>)}
      </div>}
      {tab === 'gem' && gemFocus && <div className="m5-row">
        <strong>{GEMS[gemFocus.type]?.name} {gemFocus.level != null && `Lv.${gemFocus.level}`}</strong>
        {!gems.length && !receipt && <span role="alert">该等级宝石不在待启用区</span>}
        <button className="gf-btn gf-btn-sm" onClick={() => setGemFocus(undefined)}>查看全部宝石</button>
      </div>}
      {empty ? <div className="m5-empty">{ascensionLevel === 1 ? '首局暂无收藏。攻克皇城后手动轮回，历史武将、装备与宝石将自动入库。' : '仓库中没有待启用的收藏。'}</div>
        : !(tab === 'equipment' ? equipment.length : tab === 'general' ? generals.length : gems.length)
          ? <div className="m5-empty">暂无待启用的{tab === 'equipment' && slot ? slots[slot] : labels[tab]}</div>
        : <div className="m5-items">
          {tab === 'general' && generals.map(g => <article key={g.templateId}>
            <div><strong style={{ color: QUALITY_META[g.quality].color }}>{g.name}　{QUALITY_META[g.quality].label} · {g.stars ?? 1}★</strong>
              <small>统率 {g.leadership} · {SKILLS[g.skillId]?.name}</small></div>
            {controls('general', g.templateId)}
          </article>)}
          {tab === 'equipment' && equipment.map(eq => <article key={eq.id}>
            <div><strong style={{ color: EQUIP_QUALITY_META[eq.quality].colorHex }}>{eq.name} +{eq.enhanceLevel}</strong>
              <small>{slots[eq.slot]} · {EQUIP_QUALITY_META[eq.quality].label} · 底材 {eq.levelReq} · 孔 {eq.openSockets}/{eq.maxSockets}</small>
              <small>编号 {eq.id}</small>
              <small>{eq.affixes.map(a => `${a.label} ${a.value}${a.isPercent ? '%' : ''}`).join(' / ')}</small></div>
            {controls('equipment', eq.id)}
          </article>)}
          {tab === 'gem' && gems.map(gem => <article key={gem.id}>
            <div><strong>{GEMS[gem.type].name} Lv.{gem.level}</strong><small>库存 {gem.count} 颗</small></div>
            {controls('gem', gem.id, gem.count)}
          </article>)}
        </div>}
      {choosing ? <footer className="m5-row m5-between">
        <span>{kinds.map(k => `${labels[k]} ${selected[k]}/${limits[k]}`).join('　')}</span>
        <div className="m5-row">
          {!empty && <button className="gf-btn" disabled={pending} onClick={() => {
            if (!hasSelection || window.confirm('放弃已选项目和剩余免费额度，直接开局？')) run(g => confirmVaultSelection(g), '已跳过免费选择');
          }}>跳过</button>}
          <button className="gf-btn gf-btn-gold" disabled={pending || (!empty && !hasSelection)} onClick={() => run(g => confirmVaultSelection(g, pick), '本局已开启')}>确认开局</button>
        </div>
      </footer> : <ChronicleArchiveView meta={meta} />}
    </section>
  </div>;
};