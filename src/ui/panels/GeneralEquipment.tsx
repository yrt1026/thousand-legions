import { useRef, useState } from 'react';
import { Lock, Shield } from 'lucide-react';
import { BEAST_SET_LIST, EQUIP_QUALITY_META, GEMS, getGemValue } from '../../data';
import { buildBattleGeneralSnapshot } from '../../engine/economy/battleSnapshot';
import { computeEmpireModifiers } from '../../engine/economy/domesticAndCourt';
import { getGeneralMaxTroops } from '../../engine/economy/generalEngine';
import {
  equipmentBaseStats, equipItem, getEquipmentBonusSummary, isEquipmentBusy, isGeneralGearBusy,
  setEquipmentLocked, unequipSlot,
} from '../../engine/economy/equipAndGemEngine';
import { useGameStore } from '../../store/useGameStore';
import type { EquipSlot, GemType } from '../../types/config';
import type { ActionResult } from '../../types/events';
import type { EquipmentInstance, GameState, GeneralState } from '../../types/state';
import { AssetImage } from '../assets/AssetImage';
import { AFFINITY_META, EQUIP_ASSET_KEYS, SET_ASSET_KEYS } from '../assets/AssetRegistry';
import { useNav } from '../navigation';
import './ForgeAndGemsPanel.css';

export const SLOTS: Record<EquipSlot, string> = { weapon: '武器', armor: '铠甲', boots: '战靴', mount: '坐骑' };
export const ALL_SLOTS = Object.keys(SLOTS) as EquipSlot[];
const STAT_LABEL = {
  flatAtk: '攻击', flatDef: '防御', flatHp: '气血', bravery: '勇武', toughness: '坚韧',
  intellect: '智谋', agility: '敏捷', leadership: '统率',
};
export const btn = 'gf-btn gf-btn-sm';
export const gold = `${btn} gf-btn-gold`;
export const jade = `${btn} gf-btn-jade`;

export function act<T>(action: (s: GameState) => ActionResult<T>, message?: string) {
  return useGameStore.getState().runAction(action, message) as ActionResult<T>;
}

export function statsText(stats: ReturnType<typeof equipmentBaseStats>) {
  return (Object.keys(STAT_LABEL) as Array<keyof typeof STAT_LABEL>)
    .filter(k => stats[k]).map(k => `${STAT_LABEL[k]} +${stats[k]}`).join('　');
}

export function gemText(type: GemType, level: number) {
  return `Lv.${level} ${GEMS[type].name} +${getGemValue(type, level)}${GEMS[type].isPercent ? '%' : ''}`;
}

export const serial = (eq: EquipmentInstance) => eq.id.replace(/^eq_.*?_(weapon|armor|boots|mount)_/, '');

export function GearName({ eq }: { eq: EquipmentInstance }) {
  return <strong data-equip-id={eq.id} style={{ color: EQUIP_QUALITY_META[eq.quality].colorHex }}>
    {eq.locked && <Lock size={12} aria-label="已锁定" />} {eq.name} +{eq.enhanceLevel}
    <small className="fg-serial" title={eq.id}> #{serial(eq)}</small>
  </strong>;
}

type GearProps = { game: GameState; eq: EquipmentInstance };

export function GearCard({ eq, title }: {eq: EquipmentInstance; title?: string}) {
  return <div className="fg-box fg-stack fg-detail">
    <div className="fg-row">
      {title && <b>{title}</b>}
      <AssetImage className="fg-icon" assetKey={eq.setAffinity ? SET_ASSET_KEYS[eq.setAffinity] : EQUIP_ASSET_KEYS[eq.slot]} fallback={<Shield size={20} />} />
      <GearName eq={eq} />
    </div>
    <div>{SLOTS[eq.slot]} · {EQUIP_QUALITY_META[eq.quality].label} · 底材 {eq.levelReq} · {eq.setAffinity ? AFFINITY_META[eq.setAffinity].name + '套装' : '散件'}</div>
    <div className="fg-good">{statsText(equipmentBaseStats(eq))}</div>
    <div>词条：{eq.affixes.map(a => `${a.label} +${a.value}${a.isPercent ? '%' : ''}`).join(' / ') || '无'}</div>
    <div>宝石 {eq.openSockets}/{eq.maxSockets} 孔：{eq.socketedGems.slice(0,eq.openSockets).map(g => g ? gemText(g.type,g.level) : '空').join(' / ')}</div>
  </div>;
}

export function Holder({game, eq}: GearProps) {
  const {go} = useNav();
  const id = eq.equippedByGeneralId;
  if (!id) return <span className="fg-good">闲置</span>;
  if (!game.generals[id]) return <span className="fg-warning">持有人已失效</span>;
  return <div className="fg-row">持有人
    <button className={btn} onClick={() => go({panel:'generals', tab:'equipment', generalId:id, slot:eq.slot})}>{game.generals[id].name} · 查看 / 卸下</button>
    {isEquipmentBusy(game,eq) && <span className="fg-warning">行军、战斗或试炼中，不能变更装备</span>}
  </div>;
}

export function LockButton({game, eq}: GearProps) {
  const locked = !!eq.locked;
  return <button className={btn} disabled={isEquipmentBusy(game, eq)} title="锁定只防分解和继承"
    onClick={() => act(s => setEquipmentLocked(s, eq.id, !locked))}>{locked ? '解锁' : '锁定'}</button>;
}

export function Processing({game, eq, inBag=false}: GearProps & {inBag?:boolean}) {
  const {go} = useNav();
  return <div className="fg-row">
    {([['enhance','强化'], ['gems',inBag ? '镶嵌宝石' : '宝石'], ['inherit','继承'], ['decompose','分解']] as const).map(([tab,name]) =>
      <button key={tab} className={btn} onClick={() => go({panel:'forge', tab, equipId:eq.id})}>{name}</button>)}
    <LockButton game={game} eq={eq} />
    {!inBag && <button className={btn} onClick={() => go({panel:'bag', tab:'equipment', equipId:eq.id})}>背包详情</button>}
  </div>;
}

// 比较只投影一份新的槽位表；战斗快照与带兵上限均走正式结算函数。
function panel(game: GameState, general: GeneralState, mods: ReturnType<typeof computeEmpireModifiers>) {
  const snap = buildBattleGeneralSnapshot(game, general, mods);
  const gear = getEquipmentBonusSummary(game, general);
  const pct = (v = 0) => +(v * 100).toFixed(2);
  return {
    勇武:snap.bravery, 坚韧:snap.toughness, 智谋:snap.intellect, 敏捷:snap.agility, 统率:snap.leadership,
    带兵上限:getGeneralMaxTroops(game, general, mods),
    装备攻击:snap.flatAtk, 装备防御:snap.flatDef, 装备气血:snap.flatHp, 额外伤害:snap.bonusDmgPerTroopPower,
    '暴击%':pct(snap.critChancePct), '破击%':pct(snap.pierceChancePct), '闪避%':pct(snap.dodgeChancePct),
    '物攻加成%':pct(snap.atkBonusPct), '谋攻加成%':pct(snap.strategyAtkBonusPct), '暴伤加成%':pct(snap.critDmgBonusPct),
    '物理减伤%':pct(snap.dmgReducePct), '谋略减伤%':pct(snap.strategyReducePct), '气血加成%':pct(snap.hpBonusPct),
    '技能伤害加成%':pct(snap.skillAtkBonusPct), '发动加成%':pct(snap.skillProcBonusPct), '先手加成%':pct(snap.initiativePct),
    '耗粮减免%':pct(snap.battleGrainReducePct), '装备行军加速%':+gear.marchSpeedPct.toFixed(2), '装备伤兵转化%':gear.woundedRatePct,
  };
}

function SetEffects({game, general, after}: {game:GameState; general:GeneralState; after?:GeneralState}) {
  return <div className="fg-stack fg-hint">
    <div>神兽套装 · 武将相性 {AFFINITY_META[general.affinity].name} · 同相性四件共鸣</div>
    {BEAST_SET_LIST.map(set => {
      const count = (g:GeneralState) => Object.values(g.equipmentIds).filter(id => id && game.equipment[id]?.setAffinity === set.affinity).length;
      const n = count(general), m = after ? count(after) : n;
      if (after && n === m) return null;
      return <div key={set.affinity}>
        <b style={{color:AFFINITY_META[set.affinity].color}}>{set.name} {n}/4{after && ` → ${m}/4`}</b>
        {([ [2, set.twoPieceSummary], [4, set.fourPieceSummary], [4, set.resonanceSummary] ] as const).map(([threshold,text],i) => {
          if (i === 2 && set.affinity !== general.affinity) return null;
          const was = n >= threshold, now = m >= threshold;
          if (after && was === now) return null;
          return <div className={now ? 'fg-good' : was ? 'fg-warning' : ''} key={i}>
            {now ? was ? '生效' : '激活' : was ? '失去' : '未激活'} · {i === 2 ? '共鸣' : `${threshold} 件`} · {text}
          </div>;
        })}
      </div>;
    })}
  </div>;
}

export function Comparison({game, eq, general, onDone}: GearProps & {general:GeneralState; onDone?:()=>void}) {
  const oldId = general.equipmentIds[eq.slot];
  const old = oldId && game.equipment[oldId];
  const next = {...general, equipmentIds:{...general.equipmentIds, [eq.slot]:eq.id}};
  const mods = computeEmpireModifiers(game);
  const before = panel(game,general,mods), after = panel(game,next,mods);
  const busy = isGeneralGearBusy(game,general.id);
  if (oldId === eq.id) return <div className="fg-good">{general.name} 已穿戴该件</div>;
  const issue = busy ? '武将行军、战斗或试炼中，不能换装' : eq.equippedByGeneralId ? '请先从原持有人卸下，返回后再确认穿戴' : oldId && !old ? '原件已失效，请重新选择' : '';
  return <section className="fg-stack fg-compare">
    <div className="fg-pairs">
      {old ? <GearCard eq={old} title="原件" /> : <div className="fg-box">原件 · {SLOTS[eq.slot]} · 空</div>}
      <GearCard eq={eq} title="新件" />
    </div>
    <div className="fg-row"><strong>{general.name} · 面板对比</strong>
      {(Object.keys(before) as (keyof typeof before)[]).map((k,i) => {
        const x = before[k], y = after[k];
        if (i >= 6 && x === y) return null;
        return <span key={k} className={x === y ? 'fg-hint' : x < y ? 'fg-good' : 'fg-warning'}>{k} {x} → {y}</span>;
      })}
    </div>
    {(old || undefined)?.setAffinity === eq.setAffinity ? <div className="fg-hint">套装效果不变</div> : <SetEffects game={game} general={general} after={next} />}
    <div className="fg-row">
      <button disabled={!!issue} className={jade} onClick={() => {
        if (act(s => equipItem(s,general.id,eq.id,oldId), `${general.name} 已穿戴 ${eq.name}${old ? '，原件已退回背包' : ''}`).ok) onDone?.();
      }}>给{general.name}穿戴</button>
      {issue ? <span className="fg-warning">{issue}</span> : old && <span className="fg-hint">确认更换后，原件退回背包</span>}
      {eq.equippedByGeneralId && onDone && <Holder game={game} eq={eq} />}
    </div>
  </section>;
}

export function GearSources({game, slot, generalId}: {game:GameState;slot:EquipSlot;generalId?:string}) {
  const {go} = useNav();
  return <div className="fg-row">
    <button className={btn} onClick={() => go({panel:'forge',tab:'craft',slot,generalId})}>去打造{SLOTS[slot]}</button>
    {Object.values(game.vault.equipment).some(e => e.slot === slot) && <button className={btn} onClick={() => go({panel:'vault',tab:'equipment',slot})}>查看仓库 · {SLOTS[slot]}</button>}
  </div>;
}

type Props = {game:GameState; general:GeneralState; slot?:EquipSlot};
export function GeneralEquipment(props:Props) {
  return <Loadout key={`${props.general.id}:${props.slot ?? ''}`} {...props} />;
}

function Loadout({game,general,slot:initial}:Props) {
  const [slot,setSlot] = useState<EquipSlot>(initial ?? 'weapon');
  const [other,setOther] = useState(false);
  const [candidate,setCandidate] = useState('');
  const firstChoice = useRef<HTMLButtonElement>(null);
  const idleFilter = useRef<HTMLButtonElement>(null);
  const id = general.equipmentIds[slot];
  const current = id && game.equipment[id];
  const preview = candidate && game.equipment[candidate];
  const busy = isGeneralGearBusy(game,general.id);
  const all = Object.values(game.equipment).filter(e => e.slot === slot && e.id !== id);
  const choices = all.filter(e => !!e.equippedByGeneralId === other);
  const stats = panel(game,general,computeEmpireModifiers(game));
  function reset() { setCandidate(''); setOther(false); }
  return <div className="fg-workshop fg-stack fg-loadout">
    <div className="fg-slots">{ALL_SLOTS.map(k => {
      const worn = game.equipment[general.equipmentIds[k] ?? ''];
      return <button className="fg-choice" key={k} aria-pressed={k === slot} onClick={() => {setSlot(k); reset();}}>
        <AssetImage className="fg-icon" assetKey={EQUIP_ASSET_KEYS[k]} fallback={<Shield size={18} />} />
        {SLOTS[k]}·{worn ? <strong style={{color:EQUIP_QUALITY_META[worn.quality].colorHex}}>{worn.name} +{worn.enhanceLevel}</strong> : '空'}
      </button>;
    })}</div>
    <div className="fg-row"><strong>总属性</strong>{Object.entries(stats).slice(0,6).map(([k,v]) => <span key={k}>{k} {v}</span>)}
      {busy && <span className="fg-warning">行军、战斗或试炼中，不能换装</span>}
    </div>
    {current ? <>
      <div className="fg-row"><GearName eq={current} />
        <button className={btn} onClick={() => {
          reset();
          requestAnimationFrame(() => (firstChoice.current ?? idleFilter.current)?.focus());
        }}>更换</button>
        <button className={btn} disabled={busy} onClick={() => {
          if (act(s => unequipSlot(s,general.id,slot,current.id), `${current.name} 已卸下回包`).ok) reset();
        }}>卸下</button>
        <Processing game={game} eq={current} />
      </div>
      {!candidate && <GearCard eq={current} title="当前" />}
    </> : id && <div className="fg-warning">原装备已失效</div>}
    <div className="fg-row"><b>{SLOTS[slot]}候选</b>
      <button ref={idleFilter} className={other ? btn : gold} aria-pressed={!other} onClick={reset}>闲置 {all.filter(e => !e.equippedByGeneralId).length}</button>
      <button className={other ? gold : btn} aria-pressed={other} onClick={() => {setOther(true);setCandidate('');}}>他人已穿 {all.filter(e => e.equippedByGeneralId).length}</button>
      <GearSources game={game} slot={slot} generalId={general.id} />
    </div>
    {!choices.length && <span className="fg-hint">暂无{other ? '他人穿戴的' : '闲置'}{SLOTS[slot]}，击破野城守军可获得装备。</span>}
    {!!choices.length && <div className="fg-pairs fg-candidates">{choices.map((e,i) => <button ref={i===0 ? firstChoice : undefined} className="fg-choice" key={e.id} aria-pressed={candidate === e.id} onClick={() => setCandidate(e.id)}>
      <GearName eq={e} /> · {EQUIP_QUALITY_META[e.quality].label} · 底材 {e.levelReq}
      {e.equippedByGeneralId && ` · ${game.generals[e.equippedByGeneralId]?.name} 穿戴中`}
    </button>)}</div>}
    {preview && preview.slot === slot && preview.id !== id ? <Comparison game={game} general={general} eq={preview} onDone={reset} /> :
      candidate && !preview && <span className="fg-warning">候选装备已分解或失效，请重新选择</span>}
    <details className="fg-box"><summary>神兽套装与共鸣 · {AFFINITY_META[general.affinity].name}</summary><SetEffects game={game} general={general} /></details>
  </div>;
}
