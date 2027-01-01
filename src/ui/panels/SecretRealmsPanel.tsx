import React, { useEffect, useState } from 'react';
import { ArrowDown, ArrowUp, Shield, Swords, Users, X } from 'lucide-react';
import { SKILLS, TROOPS, TRIAL_SLOTS } from '../../data';
import { computeEmpireModifiers } from '../../engine/economy/domesticAndCourt';
import {
  TRIAL_POSITIONS, TRIAL_TARGETS, checkTrialOrder, canJoinTrial, enterSecretRealm, getTrialTroops,
  prepareTrial, trialCollectionReward, trialDefaults, type TrialNode, type TrialOrder, type TrialReport,
} from '../../engine/economy/secretRealmEngine';
import { useGameStore } from '../../store/useGameStore';
import type { GridPos } from '../../types/combat';
import type { EquipSlot, SecretRealmId, TargetPreference, TroopTypeId } from '../../types/config';
import type { GameState } from '../../types/state';
import { AssetImage } from '../assets/AssetImage';
import { QUALITY_META, getGeneralPortraitKey } from '../assets/AssetRegistry';
import { useNav } from '../navigation';
import './SecretRealmsPanel.css';

const slots: Record<EquipSlot, string> = { weapon: '武器', armor: '铠甲', boots: '战靴', mount: '坐骑' };

function coordinates(pos: GridPos) {
  return `(${pos.col},${pos.row})`;
}

/** 仅显示双方列阵所在的四行，左侧保留尚未选将的阵位号。 */
function Formation({ positions, selected, enemy = false }: {
  positions: readonly GridPos[]; selected: number; enemy?: boolean;
}) {
  return <div className="trial-grid" aria-hidden="true">
    {Array.from({ length: 12 }, (_, i) => {
      const col = (enemy ? 15 : 0) + i % 3;
      const row = 6 + Math.floor(i / 3);
      const slot = positions.findIndex(p => p.col === col && p.row === row);
      const occupied = slot >= 0 && slot < selected;
      return <span key={i} className={occupied ? (enemy ? 'trial-enemy' : 'trial-ally') : ''}>
        {slot < 0 ? '' : enemy ? slot || '将' : slot + 1}
      </span>;
    })}
  </div>;
}

function TrialDetail({ game, node, orders, setDraft }: {
  game: GameState; node: TrialNode; orders: TrialOrder[]; setDraft: (draft: TrialOrder[], submitted?: boolean) => void;
}) {
  const { go } = useNav();
  const runAction = useGameStore(s => s.runAction);
  const watch = useGameStore(s => s.watchBattle);
  const battle = Object.values(game.activeBattles).find(b => b.secretRealmId);
  const preview = prepareTrial(game, node);
  if (!preview || !node.trialGeneralId) return <p>试炼敌阵不可用</p>;
  const anchor = game.cities[node.adjacentCityId];
  const unlocked = node.unlocked && anchor.owner === 'player';
  const cleared = node.clearedCount > 0;
  const enemies = preview.units;
  const boss = enemies[0].stats;
  const mods = computeEmpireModifiers(game);
  const troops = getTrialTroops(game);
  const available = Object.values(game.generals).filter(canJoinTrial)
    .map(gen => ({ gen, defaults: trialDefaults(game, gen, mods, troops) }))
    .sort((a, b) => b.defaults.troopCount - a.defaults.troopCount);
  const checks = orders.map(o => checkTrialOrder(game, o, mods, troops));
  const remove = (id: string) => setDraft(orders.filter(o => o.generalId !== id));
  const edit = (index: number, change: Partial<TrialOrder>) =>
    setDraft(orders.map((o, i) => i === index ? { ...o, ...change } : o));
  const swap = (i: number, j: number) => {
    const next = [...orders];
    [next[i], next[j]] = [next[j], next[i]];
    setDraft(next);
  };
  const limit = TRIAL_POSITIONS.length;
  const previous: TrialReport | undefined = game.reports.find(r => r.secretRealmId === node.id);
  const reward = node.trialReward ?? previous?.trialReward;
  const itemId = reward?.equipmentId;
  const templateId = node.trialGeneralId;

  return <div className="trial-detail">
    <section className="gf-card">
      <header className="gf-card-header">
        <strong className="gf-card-title"><Shield size={15} /> {node.name}</strong>
        <span className="gf-badge gf-badge-crimson">敌军 {preview.totalDefenderInitial} 兵</span>
      </header>
      <div className="trial-pad">
        <p className="trial-reward">{cleared
          ? reward?.text || (previous?.victory && previous.highlights[0]) || `本局已通关 · ${node.rewardText}已领取`
          : <>本局首通 · {node.rewardText}<br />{trialCollectionReward(game, node.trialGeneralId).text}</>}
        </p>
        {!battle && <div className="trial-actions">
          <button className="gf-btn gf-btn-sm" onClick={() => go({ panel: 'map', cityId: anchor.id })}>定位前置城 · {anchor.name}</button>
          {previous && <button className="gf-btn gf-btn-sm" onClick={() => go({ panel: 'report', report: previous })}>上次试炼战报</button>}
        </div>}
        <div className="trial-field">
          <Formation positions={TRIAL_POSITIONS} selected={orders.length} />
          <small>我方 → 敌方<br />24 × 16<br />开场站位</small>
          <Formation positions={enemies.map(u => u.pos)} selected={enemies.length} enemy />
        </div>
        <p>{boss.name} · 1 星 · {boss.promotionTier} 转 · {boss.skillId && SKILLS[boss.skillId].name} Lv.1</p>
        <div className="trial-enemies">
          {enemies.map((u, i) => <div key={u.uid}>
            <span>{i || '将'} · {u.name}</span>
            <span>{TROOPS[u.troopTypeId].name} × {u.count} <small>{coordinates(u.pos)}</small></span>
          </div>)}
        </div>
        <p className="trial-note">敌军无限粮，无城防与周目加成。每次重试敌阵恢复满编，暴击等重新判定。</p>
      </div>
    </section>
    <section className="gf-card">
      <header className="gf-card-header">
        <strong className="gf-card-title"><Users size={15} /> 五将列阵 · {orders.length}/{limit}</strong>
        <span className="gf-badge">前置 T{node.tier} · {anchor.name}</span>
      </header>
      <div className="trial-pad">
        {battle ? <button className="gf-btn gf-btn-crimson" onClick={() => watch(battle.cityId)}>返回{battle.cityName} · 第 {battle.round} 回合</button>
          : cleared ? <>
            <p className="trial-cleared">本局已通关，试炼关闭。正常轮回保留招募资格与武将卡。</p>
            <div className="trial-actions">
              <button className="gf-btn gf-btn-gold" onClick={() => go({ panel: 'generals', tab: 'collection', templateId })}>
                查看{boss.name}{reward?.card ? '同名卡' : '收藏与招募资格'}
              </button>
              <button className="gf-btn" onClick={() => go({ panel: 'tavern', templateId })}>前往酒馆</button>
              {itemId && (game.equipment[itemId]
                ? <button className="gf-btn" onClick={() => go({ panel: 'bag', tab: 'equipment', equipId: itemId })}>查看首通装备 · {game.equipment[itemId].name}</button>
                : <small>首通装备已不在本局背包</small>)}
            </div>
          </> : !unlocked ? <p>请先攻克【{anchor.name}】解锁本试炼。</p>
          : <>
            <p className="trial-note">选择 1～5 名武将，按顺序落位，首轮全部入场。使用虚拟兵粮，保留装备和常驻加成，不用丹药。试炼期间世界暂停，不计伤退、经验、军功和击破掉落。</p>
            <div className="trial-actions">
              <button className="gf-btn gf-btn-jade" disabled={!available.length || !troops.length}
                onClick={() => setDraft(available.slice(0, limit).map(a => a.defaults))}>一键列阵</button>
              <button className="gf-btn" disabled={!orders.length} onClick={() => setDraft([])}>清空</button>
              <small>仅列出本局已启用、未行军、未参战且未伤退的武将</small>
            </div>
            {!available.length && <p>当前没有可以出阵的武将。</p>}
            {!troops.length && <p>请先在己方封地建造兵营。</p>}
            <div className="trial-roster">
              {available.map(({ gen, defaults }) => {
                const index = orders.findIndex(o => o.generalId === gen.id);
                return <button key={gen.id} className="gf-btn trial-general" aria-pressed={index >= 0}
                  disabled={!troops.length || (index < 0 && orders.length >= limit)}
                  onClick={() => index < 0 ? setDraft([...orders, defaults]) : remove(gen.id)}>
                  <AssetImage assetKey={getGeneralPortraitKey(gen.templateId)} className="trial-portrait" />
                  <span><strong style={{ color: QUALITY_META[gen.quality].color }}>{index >= 0 && `${index + 1} · `}{gen.name}</strong>
                    <small>Lv.{gen.level} {gen.stars && `· ${gen.stars}星`} · {defaults.troopCount} 兵</small></span>
                </button>;
              })}
            </div>
            {orders.map((o, i) => {
              const gen = game.generals[o.generalId];
              const defaults = gen && trialDefaults(game, gen, mods, troops);
              const name = gen?.name ?? game.resting?.[o.generalId]?.name ?? '失效武将';
              const error = checks[i].error;
              return <div className="trial-row" key={o.generalId}>
                <div>
                  {gen ? <button className="gf-btn gf-btn-sm" onClick={() => go({ panel: 'generals', tab: 'equipment', generalId: gen.id })}>
                    {i + 1} · {name}
                  </button> : <strong>{i + 1} · {name}</strong>}
                  <small>{coordinates(TRIAL_POSITIONS[i])} {gen && `· ${SKILLS[gen.skillId].name}`}</small>
                </div>
                <label>虚拟兵种<select className="gf-select" value={o.troopTypeId} disabled={!gen}
                  onChange={e => edit(i, { troopTypeId: e.target.value as TroopTypeId })}>
                  {o.troopTypeId && !troops.some(t => t.id === o.troopTypeId) && <option disabled value={o.troopTypeId}>{TROOPS[o.troopTypeId]?.name} · 不可用</option>}
                  {troops.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}
                </select></label>
                <label>虚拟兵力 / {defaults?.troopCount ?? '—'}<input className="gf-input" type="number" min={1} max={defaults?.troopCount}
                  value={o.troopCount} disabled={!gen} onChange={e => edit(i, { troopCount: Number(e.target.value) })} /></label>
                <label>虚拟粮 / {mods.maxCarriedGrainTurns} 回合<input className="gf-input" type="number" min={0} max={mods.maxCarriedGrainTurns}
                  value={o.carriedGrainTurns} disabled={!gen} onChange={e => edit(i, { carriedGrainTurns: Number(e.target.value) })} /></label>
                <label>索敌<select className="gf-select" value={o.targetPreference} disabled={!gen}
                  onChange={e => edit(i, { targetPreference: e.target.value as TargetPreference })}>
                  {Object.entries(TRIAL_TARGETS).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
                </select></label>
                <div className="trial-actions">
                  <button className="gf-btn gf-btn-sm" disabled={!defaults} onClick={() => edit(i, { troopCount: defaults.troopCount, carriedGrainTurns: defaults.carriedGrainTurns })}>满编满粮</button>
                  <button className="gf-btn gf-btn-icon" aria-label={`上移${name}`} disabled={!i} onClick={() => swap(i, i-1)}><ArrowUp size={14} /></button>
                  <button className="gf-btn gf-btn-icon" aria-label={`下移${name}`} disabled={i === orders.length - 1} onClick={() => swap(i, i+1)}><ArrowDown size={14} /></button>
                  <button className="gf-btn gf-btn-icon" aria-label={`移除${name}`} onClick={() => remove(o.generalId)}><X size={14} /></button>
                </div>
                {error && <p role="alert">{error}</p>}
                {gen && <div className="trial-actions trial-gear">
                  <small>实际装备</small>
                  {(Object.keys(slots) as EquipSlot[]).map(slot => {
                    const id = gen.equipmentIds[slot];
                    const eq = id && game.equipment[id];
                    return <button key={slot} className="gf-btn gf-btn-sm" aria-label={`${name}的${slots[slot]}`}
                      onClick={() => go({ panel: 'generals', tab: 'equipment', generalId: gen.id, slot })}>
                      {slots[slot]} · {eq ? `${eq.name} +${eq.enhanceLevel}` : id ? '失效' : '空'}
                    </button>;
                  })}
                </div>}
              </div>;
            })}
            <div className="trial-submit">
              <small>已尝试 {node.attempts ?? 0} 次 · 失败、撤退或全员断粮可立即重试</small>
              <button className="gf-btn gf-btn-gold" disabled={!orders.length || !troops.length || checks.some(c => c.error)}
                onClick={() => {
                  if (runAction(s => enterSecretRealm(s, node.id, orders)).ok) setDraft(orders, true);
                }}>
                <Swords size={15} /> {node.attempts ? '重新挑战' : '开始试炼'}
              </button>
            </div>
          </>}
      </div>
    </section>
  </div>;
}

export const SecretRealmsPanel: React.FC = () => {
  const game = useGameStore(s => s.game);
  const { route, label, dirty, active } = useNav();
  const legacy = useGameStore(s => s.selectedRealmId);
  const [selected, select] = useState<SecretRealmId>(() => route.realmId ?? (route.panel === 'realms' ? 'julu' : legacy ?? 'julu'));
  const [drafts, setDrafts] = useState<Partial<Record<SecretRealmId, { orders: TrialOrder[]; changed: boolean }>>>(() => {
    const report: TrialReport | undefined = route.report;
    if (report?.secretRealmId !== selected) return {};
    // 指定战次优先；老战报无确切配队时保持空白，不能借用别场的阵容。
    return { [selected]: { orders: report.trialOrders ?? [], changed: false } };
  });
  const battle = game && Object.values(game.activeBattles).find(b => b.secretRealmId);
  const node = game?.secretRealms[selected];
  const pending = Object.entries(drafts).some(([id, draft]) => draft.changed && !game?.secretRealms[id as SecretRealmId]?.clearedCount);
  useEffect(() => { if (active) label(node ? `试炼·${node.name}` : '试炼'); }, [active, label, node?.name]);
  useEffect(() => { if (active) dirty(pending); }, [active, dirty, pending]);
  if (!game) return null;
  const previous: TrialReport | undefined = game.reports.find(r => r.secretRealmId === selected);
  const orders = drafts[selected]?.orders ?? (previous?.victory ? [] : previous?.trialOrders ?? []);
  return <div className="gf-panel trial-panel">
    <nav className="trial-nav" aria-label="演义试炼">
      {TRIAL_SLOTS.map(({ id }) => {
        const trial = game.secretRealms[id];
        if (!trial) return null;
        const city = game.cities[trial.adjacentCityId];
        const open = trial.unlocked && city?.owner === 'player';
        return <button className="gf-btn trial-node" key={id} aria-pressed={id === selected} disabled={!!battle} onClick={() => select(id)}>
          <AssetImage assetKey={getGeneralPortraitKey(trial.trialGeneralId)} className="trial-portrait" />
          <span><strong>{trial.name}</strong>
            <small className={trial.clearedCount ? 'trial-cleared' : open ? 'trial-open' : ''}>
              {trial.clearedCount ? '已通关' : game.activeBattles[`realm_${id}`] ? '激战中' : open ? '可挑战' : `攻克${city?.name ?? '前置城'}解锁`}
            </small><small>T{trial.tier} · {trial.rewardText}</small>
          </span>
        </button>;
      })}
    </nav>
    {node ? <TrialDetail game={game} node={node} orders={orders}
      setDraft={(next, submitted) => {
        const updated = { ...drafts, [selected]: { orders: next, changed: !!next.length && !submitted } };
        setDrafts(updated);
        if (submitted) dirty(Object.values(updated).some(d => d.changed));
      }} />
      : <p role="alert">该试炼已不在本局地图中，请重新选择。</p>}
  </div>;
};