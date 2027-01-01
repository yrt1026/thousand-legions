import { useEffect, useState } from 'react';
import { BookOpen, HeartPulse, MapPin, Shield, Swords, Users } from 'lucide-react';
import {
  BATTLE_PILL_BREW_COST, CAREER_MASTERY_BONUS_PCT, COURT_OFFICE_LIST, GENERAL_TEMPLATE_MAP,
  INJURY_HEAL_GOLD_PER_DAY, PILL_DEFENSE_DEF_PCT, PILL_POWER_ATK_PCT, PILL_VITALITY_TROOPS_PCT,
  SKILLS, TECHS, TROOP_LIST, TROOPS, getExpToNextLevel,
} from '../../data';
import { grainPerRound, requiredCarriedGrain } from '../../engine/combat/grain';
import {
  awakeningBlocker, buildBattleGeneralSnapshot, computeEmpireModifiers, GENERAL_LEVEL_CAP,
  getFiefBuildingLevel, getGeneralCapacity, getGeneralMaxTroops, getLocalFiefForGeneral,
  isGeneralGearBusy, previewAwakening, suggestedTroop,
} from '../../engine/economy';
import { getGeneralGrainReducePct } from '../../engine/gameController';
import type { EquipSlot, TargetPreference, TroopTypeId } from '../../types/config';
import type { GameState, GeneralState } from '../../types/state';
import { useGameStore } from '../../store/useGameStore';
import { AssetImage } from '../assets/AssetImage';
import { AFFINITY_META, QUALITY_META, TROOP_CATEGORY_META, getGeneralPortraitKey } from '../assets/AssetRegistry';
import { useNav } from '../navigation';
import { CollectionList, MysterySource, OfficerActions, ResumeAction, TavernList, TrainingControls } from './GeneralActions';
import { GeneralEquipment } from './GeneralEquipment';

const btn = 'gf-btn gf-btn-sm';
const gold = `${btn} gf-btn-gold`;
const fields = [['bravery', '勇武'], ['toughness', '坚韧'], ['intellect', '智谋'], ['agility', '敏捷']] as const;
const tabs = [['equipment', '装备', Shield], ['combat', '战备', Swords], ['cultivation', '培养', BookOpen]] as const;
type DetailTab = typeof tabs[number][0];
type Props = { game: GameState; g: GeneralState };

const STATUS_LABEL: Record<string, { text: string; cls: string }> = {
  idle: { text: '空闲', cls: 'gf-badge gf-badge-jade' },
  marching: { text: '行军', cls: 'gf-badge gf-badge-sky' },
  battling: { text: '交战', cls: 'gf-badge gf-badge-crimson' },
  in_realm: { text: '试炼', cls: 'gf-badge gf-badge-purple' },
  injured: { text: '重伤', cls: 'gf-badge gf-badge-orange' },
};

const EQUIP_SLOT_LABELS: Record<EquipSlot, string> = {
  weapon: '武器',
  armor: '铠甲',
  boots: '战靴',
  mount: '坐骑',
};

const TARGET_PREF_OPTIONS: Array<{
  id: TargetPreference;
  label: string;
  desc: string;
}> = [
  { id: 'nearest', label: '最近距离 [默认]', desc: '优先锁定距离最近的敌军单位' },
  { id: 'highest_troops', label: '最高生命（兵力）', desc: '优先锁定当前兵力最雄厚的敌方主力' },
  { id: 'lowest_troops', label: '最低生命（兵力）', desc: '优先集火当前兵力最少的残血敌军' },
  { id: 'highest_attack', label: '最高攻击', desc: '优先锁定单兵有效攻击最高的敌方高威胁单位' },
];

export function GeneralsPanel() {
  const game = useGameStore(s => s.game);
  const { route } = useNav();
  if (!game) return null;
  return route.panel === 'tavern' ? <TavernList game={game} /> : <Generals game={game} />;
}

function Generals({ game }: { game: GameState }) {
  const { route, go, label, active } = useNav();
  const [collection, setCollection] = useState(route.tab === 'collection');
  const [tab, setTab] = useState<DetailTab>(route.tab === 'combat' || route.tab === 'cultivation' ? route.tab : 'equipment');
  const roster = Object.values(game.generals);
  const resting = Object.values(game.resting);
  const [id, choose] = useState(() => route.generalId ?? roster[0]?.id ?? resting[0]?.id);
  const g = game.generals[id] ?? game.resting[id];
  const mods = computeEmpireModifiers(game);
  const title = collection ? '名将收藏' : g?.name ?? '武将';
  useEffect(() => { if (active) label(title); }, [active, label, title]);
  return <div className="gf-panel ga-page general-actions">
    <div className="gf-tabs ga-main-tabs">
      <button className={`gf-tab ${!collection ? 'active' : ''}`} onClick={() => setCollection(false)}>
        <Users size={15} /> 麾下 {roster.length}/{getGeneralCapacity(game)}{resting.length > 0 && ` · 休整 ${resting.length}`}
      </button>
      <button className={`gf-tab ${collection ? 'active' : ''}`} onClick={() => setCollection(true)}>名将收藏</button>
      <button className={`${btn} ga-end`} onClick={() => go({ panel: 'tavern' })}>去酒馆</button>
    </div>
    {collection ? <CollectionList game={game} /> : <div className="ga-layout">
      <aside className="ga-list ga-roster" aria-label="麾下武将">
        {[...roster, ...resting].map(person => {
          const q = QUALITY_META[person.quality];
          const status = STATUS_LABEL[person.status];
          return <button className="ga-card ga-person" key={person.id} aria-pressed={id === person.id}
            data-general-id={person.id} onClick={() => choose(person.id)}>
            <AssetImage assetKey={getGeneralPortraitKey(person.templateId)} className="ga-portrait" fallback={<span>{person.name[0]}</span>} />
            <span>
              <span className="ga-row"><strong style={{ color: q.color }}>{person.name}</strong>Lv.{person.level}
                <span className={status.cls}>{game.resting[person.id] ? '休整' : status.text}</span>
              </span>
              {game.cities[person.currentCityId]?.name} · {person.troopTypeId ? TROOPS[person.troopTypeId].name : '未带兵'} {person.troopCount}/{getGeneralMaxTroops(game, person, mods)}
              <span className="ga-row ga-muted">{person.quality === 'green' ? '临时' : `${person.stars ?? 1}★`} · {person.promotionTier}转 · 携粮 {person.carriedGrainTurns} 回合</span>
            </span>
          </button>;
        })}
      </aside>
      {!g ? <div className="ga-card ga-error">{id ? '武将已失效，可能已被遣散。请重新选择。' : '暂无武将，请前往酒馆招募或从收藏启用。'}</div>
        : <section className="gf-card general-detail" key={id} data-general-id={id}>
          <Identity game={game} g={g} />
          {game.resting[id] ? <>
            <Slots game={game} g={g} />
            <div className="ga-card general-actions">
              <ResumeAction game={game} selected={g} />
              休整期间不能配兵、换装、任职、参战或培养。复出只恢复本人，不附兵粮。
              <div><button className={btn} onClick={() => go({ panel: 'generals', tab: 'collection', templateId: g.templateId })}>查看收藏与同名卡</button></div>
            </div>
          </> : <>
            <div className="gf-tabs general-nav">
              {tabs.map(([key, text, Icon]) => <button key={key} className={`gf-tab ${tab === key ? 'active' : ''}`} onClick={() => setTab(key)}>
                <Icon size={15} />{text}{key === 'cultivation' && g.pendingWashStats && ' · 洗髓待确认'}
              </button>)}
            </div>
            {tab !== 'equipment' && <Slots game={game} g={g} />}
            <div className="ga-list ga-detail-scroll" key={tab}>
              {tab === 'equipment' ? <GeneralEquipment game={game} general={g} slot={route.generalId === id ? route.slot : undefined} />
                : tab === 'combat' ? <Combat game={game} g={g} /> : <Cultivation game={game} g={g} item={route.item} />}
            </div>
          </>}
        </section>}
    </div>}
  </div>;
}

function Identity({ game, g }: Props) {
  const { go } = useNav();
  const dispatch = useGameStore(s => s.dispatchCommand);
  const mods = computeEmpireModifiers(game);
  const stats = buildBattleGeneralSnapshot(game, g, mods);
  const skill = SKILLS[g.skillId];
  const city = game.cities[g.currentCityId];
  const q = QUALITY_META[g.quality];
  const healCost = INJURY_HEAL_GOLD_PER_DAY * g.injuryDaysRemaining;
  return <div className="ga-identity">
    <AssetImage assetKey={getGeneralPortraitKey(g.templateId)} alt={g.name} className="ga-hero" fallback={<strong>{g.name[0]}</strong>} />
    <div>
      <div className="ga-row">
        <strong className="gf-serif" style={{ color: q.color }}>{g.name}</strong>
        <span className={q.badgeClass}>{q.label}将 · {g.quality === 'green' ? '临时' : `${g.stars ?? 1}★`}</span>
        <span className="ga-hint">Lv.{g.level} · {g.promotionTier}转</span>
        <span className={STATUS_LABEL[g.status].cls}>{game.resting[g.id] ? '休整' : STATUS_LABEL[g.status].text}</span>
        {city && <button className={btn} onClick={() => go({ panel: 'map', cityId: city.id })}><MapPin size={12} />驻地 · {city.name}</button>}
        {COURT_OFFICE_LIST.filter(o => game.court[o.id] === g.id).map(o => <button className={btn} key={o.id}
          onClick={() => go({ panel: 'court', tab: 'offices', officeId: o.id })}>{o.name}</button>)}
        {Object.values(game.cities).filter(c => c.governorGeneralId === g.id).map(c => <button className={btn} key={c.id}
          onClick={() => go({ panel: 'court', tab: 'governor', cityId: c.id })}>{c.name}太守</button>)}
      </div>
      <div className="ga-row">
        <b>{g.troopTypeId ? TROOPS[g.troopTypeId].name : '未编组'} · 兵力 {g.troopCount}/{getGeneralMaxTroops(game, g, mods)}</b>
        统率 {stats.leadership} · {g.generalClass === 'all' ? '全兵种' : TROOP_CATEGORY_META[g.generalClass].label}精通 +{CAREER_MASTERY_BONUS_PCT[g.promotionTier]}% · 相性 {AFFINITY_META[g.affinity].name}
      </div>
      <div className="ga-row"><b className="ga-hint">{skill.name} Lv.{g.skillLevel}</b>{skill.tiers[g.promotionTier].description}</div>
      {g.injuryDaysRemaining > 0 && <div className="ga-row ga-error">
        伤退剩余 {g.injuryDaysRemaining} 日{game.gold < healCost && ' · 黄金不足'}
        <button className={btn} disabled={game.gold < healCost} onClick={() => dispatch({ type: 'HEAL_INJURED_GENERAL', generalId: g.id }, `${g.name} 伤愈`)}><HeartPulse size={13} />名医治愈 · {healCost} 金</button>
      </div>}
    </div>
  </div>;
}

function Slots({ game, g }: Props) {
  const { go } = useNav();
  return <div className="ga-slots">
    {(Object.keys(EQUIP_SLOT_LABELS) as EquipSlot[]).map(slot => {
      const item = game.equipment[g.equipmentIds[slot] ?? ''];
      return <button className={btn} key={slot} disabled={!!game.resting[g.id]}
        onClick={() => go({ panel: 'generals', tab: 'equipment', generalId: g.id, slot })}>
        {EQUIP_SLOT_LABELS[slot]}·{item ? `${item.name} +${item.enhanceLevel}` : '空'}
      </button>;
    })}
  </div>;
}

const pills = [
  ['power', '巨力丸', `物攻 +${PILL_POWER_ATK_PCT}%`],
  ['defense', '强固丸', `防御 +${PILL_DEFENSE_DEF_PCT}%`],
  ['vitality', '补体丸', `带兵上限 +${PILL_VITALITY_TROOPS_PCT}%`],
] as const;

function Combat({ game, g }: Props) {
  const { go, route, active, dirty } = useNav();
  const dispatch = useGameStore(s => s.dispatchCommand);
  const [draft, setDraft] = useState<{ troopId: TroopTypeId; count: string; cityId: string }>();
  const [preselected, setPreselected] = useState(route.generalId === g.id ? route.troopId : undefined);
  const fief = getLocalFiefForGeneral(game, g);
  const troopId = draft?.troopId ?? preselected ?? g.troopTypeId ?? (fief && suggestedTroop(fief, g)) ?? 'infantry_1';
  const count = draft?.count ?? String(g.troopTypeId === troopId && g.troopCount ? g.troopCount : 1);
  const troop = TROOPS[troopId];
  const mods = computeEmpireModifiers(game);
  const max = getGeneralMaxTroops(game, g, mods);
  const city = game.cities[g.currentCityId];
  const reserve = fief?.reserveTroops[troopId] ?? 0;
  const available = Math.min(max, reserve + (g.troopTypeId === troopId ? g.troopCount : 0));
  const idle = g.status === 'idle' && !isGeneralGearBusy(game, g.id);
  const moved = draft && draft.cityId !== g.currentCityId;
  const invalid = !Number.isSafeInteger(+count) || +count < 1 || +count > available;
  const maxTurns = mods.maxCarriedGrainTurns;
  const reduce = getGeneralGrainReducePct(game, g);
  const perRound = g.troopTypeId ? grainPerRound(g.troopCount, g.troopTypeId, reduce) : 0;
  const required = g.troopTypeId ? requiredCarriedGrain(g.troopCount, g.troopTypeId, g.carriedGrainTurns, reduce) : 0;
  const generalId = g.id;
  const cityId = g.currentCityId;
  const local = { panel: 'fief', cityId, fiefId: fief?.id, troopId } as const;
  const config = { type: 'SET_GENERAL_CONFIG', generalId } as const;
  useEffect(() => { if (active) dirty(!!draft); }, [active, dirty, draft]);
  useEffect(() => () => dirty(false), [dirty]);
  function assign(troopTypeId: TroopTypeId | null, n: number) {
    if (dispatch({ type: 'ASSIGN_GENERAL_TROOP', generalId, troopTypeId, count: n },
      troopTypeId ? `${g.name} 已编组 ${troop.name} ×${n}` : '已卸兵，退回驻地兵库').ok) {
      setDraft(undefined);
      setPreselected(undefined);
    }
  }
  return <div className="general-actions">
    <div className="ga-row">
      <button className={gold} disabled={!idle || !!draft} onClick={() => go({ panel: 'dispatch', mode: 'attack', generalId, fromCityId: cityId })}>出征准备</button>
      <button className={btn} disabled={!idle || !!draft} onClick={() => go({ panel: 'dispatch', mode: 'transfer', generalId, fromCityId: cityId })}>调兵驻防</button>
      <button className={btn} onClick={() => go({ panel: 'map', cityId })}>定位驻地 · {city.name}</button>
      {!idle ? <span className="ga-error">非闲置，不能配兵或出征</span> : draft ? <span>先确认或取消编组草案</span> : !g.troopCount && '尚未带兵，请先编组'}
    </div>
    <section className="ga-card general-actions">
      <div className="ga-row">
        <strong className="ga-hint">{city.name} · 选兵</strong>
        <select aria-label="兵种" className="gf-select" disabled={!idle} value={troopId}
          onChange={e => setDraft({ troopId: e.target.value as TroopTypeId, count: '1', cityId })}>
          {TROOP_LIST.map(t => <option key={t.id} value={t.id}>{t.name} · 备 {fief?.reserveTroops[t.id] ?? 0}</option>)}
        </select>
        <label>数量 <input className="gf-input" type="number" disabled={!idle} min={1} max={available} value={count}
          onChange={e => setDraft({ troopId, count: e.target.value, cityId })} /> / {max}</label>
        <button className={gold} disabled={!idle || !fief || invalid || moved} onClick={() => assign(troopId, Number(count))}>确认编组</button>
        <button className={btn} disabled={!idle || !fief || !available || moved} onClick={() => assign(troopId, available)}>满编 · {available}</button>
        <button className={btn} disabled={!idle || !fief || !g.troopCount} onClick={() => assign(null, 0)}>卸兵</button>
        {draft && <button className={btn} onClick={() => setDraft(undefined)}>取消草案</button>}
      </div>
      {moved && <span className="ga-error">驻地已变化，请重新核对兵库和数量</span>}
      {fief ? <div className="ga-row">
        {available < max && <span className="ga-error">兵力不足满编，最多编入 {available}</span>}
        {invalid && <span className="ga-error">请输入可用范围内的正整数</span>}
        <button className={btn} onClick={() => go({ ...local, tab: 'recruit' })}>去兵营 · {troop.name}</button>
        {getFiefBuildingLevel(fief, 'barracks') < troop.requiredBarracksLevel && <button className={btn} onClick={() => go({ ...local, tab: 'build', item: 'barracks' })}>缺兵营 Lv.{troop.requiredBarracksLevel} · 去建设</button>}
        {game.techs[troop.requiredTechId] < troop.requiredTechLevel && <button className={btn} onClick={() => go({ ...local, tab: 'tech', techId: troop.requiredTechId })}>缺{TECHS[troop.requiredTechId].name} Lv.{troop.requiredTechLevel} · 去书院</button>}
      </div> : <div className="ga-row ga-error">
        驻地无封地兵库，不能跨城补兵或卸兵。可调兵驻防至有封地的城，或
        <button className={btn} onClick={() => go({ panel: 'dispatch', mode: 'transfer', cityId })}>调兵到此</button>
      </div>}
      <div className="ga-muted">{troop.name} · 攻 {troop.atk} / 防 {troop.def} / 生命 {troop.hp} / 移动 {troop.gridMove} / 射程 {troop.gridRange} / 行军 ×{troop.marchSpeed} / 单兵耗粮 {troop.battleGrainPerTroop}。编组会将原兵退回本城，满编不超过可用兵力。</div>
    </section>
    <section className="ga-card general-actions">
      <div className="ga-row">
        <strong className="ga-hint">携粮 · {g.carriedGrainTurns}/{maxTurns} 回合</strong>
        <input type="range" aria-label="携粮回合" min={0} max={maxTurns} value={g.carriedGrainTurns} disabled={!idle}
          onChange={e => dispatch({ ...config, carriedGrainTurns: Number(e.target.value) })} />
        {[0, 10, maxTurns].map(n => <button key={n} className={btn} disabled={!idle} onClick={() => dispatch({ ...config, carriedGrainTurns: n })}>{n} 回合</button>)}
        {!g.carriedGrainTurns && <span className="ga-error">断粮将无法行动</span>}
      </div>
      <div className="ga-row">当前编组每回合耗粮 {perRound}（减免 {Math.round(reduce * 100)}%） · 出征携粮 {required}
        <button className={btn} onClick={() => go({ panel: 'map', cityId, tab: 'grain' })}>{city.name}军粮仓 · {Math.floor(city.grainStock)}</button>
        {required > city.grainStock && <span className="ga-error">军粮不足，请拨粮或运粮</span>}
        <button className={btn} onClick={() => go({ panel: 'dispatch', mode: 'grain', cityId })}>运粮到此</button>
      </div>
      <div className="ga-row"><strong className="ga-hint">索敌</strong>
        {TARGET_PREF_OPTIONS.map(t => <button key={t.id} className={g.targetPreference === t.id ? gold : btn}
          aria-pressed={g.targetPreference === t.id} disabled={!idle} title={t.desc} onClick={() => dispatch({ ...config, targetPreference: t.id })}>{t.label}</button>)}
      </div>
    </section>
    <section className={`ga-card general-actions ${route.item === 'battlePills' ? 'ga-priority ga-target' : ''}`}>
      <div><strong className="ga-hint">战前丹药</strong> · 勾选即装配，取消退库，实战后消耗。每颗炼制需 {BATTLE_PILL_BREW_COST.food} 粮、{BATTLE_PILL_BREW_COST.copper} 铜。</div>
      <div className="ga-row">{pills.map(([key, name, effect]) => {
        const stock = game.items.battlePills[key];
        return <div className="ga-row ga-pill" key={key}>
          <label><input type="checkbox" checked={g.pills[key]} disabled={!idle || (!g.pills[key] && !stock)}
            onChange={e => dispatch({ ...config, pills: { [key]: e.target.checked } })} /> {name} · {effect} · 存 {stock}</label>
          <button className={btn} onClick={() => dispatch({ type: 'BREW_BATTLE_PILL', pill: key, count: 1 }, `已炼制${name}`)}>炼制</button>
        </div>;
      })}</div>
    </section>
  </div>;
}

function Cultivation({ game, g, item }: Props & { item?: string }) {
  const dispatch = useGameStore(s => s.dispatchCommand);
  const { go } = useNav();
  const generalId = g.id;
  const tier = g.promotionTier;
  const awakenError = awakeningBlocker(game, generalId);
  const canAwaken = GENERAL_TEMPLATE_MAP[g.templateId].canPromotePurple;
  const preview = canAwaken && !g.awakenedPurple ? previewAwakening(g) : undefined;
  const skill = SKILLS[g.skillId];
  const priority = item === 'freeExp' || item === 'expBooks' ? 'exp' : item === 'classBook1' || item === 'classBook2' ? 'career' : item;
  const block = (key: string) => `ga-card general-actions ${priority === key ? 'ga-priority ga-target' : ''}`;
  const shop = (key: string, name: string) => <button className={btn} onClick={() => go({ panel: 'shop', tab: 'regular', item: key })}>常备商店 · {name}</button>;
  return <div className="general-actions">
    <section className={block('exp')}>
      <strong className="ga-hint">Lv.{g.level} · {g.level >= GENERAL_LEVEL_CAP ? '已满级' : `经验 ${g.exp.toLocaleString()} / ${getExpToNextLevel(g.level).toLocaleString()}`}</strong>
      <TrainingControls game={game} selected={g} item={item} />
    </section>
    <section className={block('career')}>
      <strong className="ga-hint">转职 · {skill.name} · {tier === 2 ? '已完成二转' : `当前 ${tier} 转`}</strong>
      {([1, 2] as const).map(n => {
        const key = n === 1 ? 'classBook1' : 'classBook2';
        const name = n === 1 ? '初级转职书' : '高级转职书';
        const lv = n === 1 ? 20 : 40;
        const reason = tier >= n ? '已完成' : tier !== n - 1 ? '需先一转' : g.level < lv ? '等级不足' : !game.items[key] ? `缺${name}` : '';
        return <div key={key} className={`general-actions ${item === key ? 'ga-confirm' : ''}`}>
          <div className="ga-row">
            <button className={gold} disabled={!!reason} onClick={() => dispatch({ type: 'PROMOTE_GENERAL_CLASS', generalId }, `${g.name} 已完成${n}转`)}>
              {n === 1 ? '一转' : '二转'} · Lv.{lv} · {name} ×1
            </button>
            存 {game.items[key]} · 精通 +{CAREER_MASTERY_BONUS_PCT[n]}% {reason}
            {tier < n && !game.items[key] && <>
              {shop(key, name)}
              {n === 2 && <MysterySource game={game} item="classBook2" />}
              <span className="ga-muted">{n === 1 ? 'T3 首破、T3～6 击破或巨鹿试炼' : 'T7 首破、T7～10 击破或虎牢／邯郸试炼'}</span>
            </>}
          </div>
          {skill.tiers[n].description}
        </div>;
      })}
    </section>
    <section className={block('awakenScroll')}>
      <div className="ga-row"><strong className="ga-hint">觉醒 · 蓝升紫</strong>{awakenError}
        {preview && <>
          <button className={gold} disabled={!!awakenError} onClick={() => dispatch({ type: 'AWAKEN_BLUE_GENERAL', generalId }, `${g.name} 已觉醒升紫`)}>觉醒升紫 · 名将觉醒帖 ×1</button>
          存 {game.items.awakenScroll}
          {!game.items.awakenScroll && <>{shop('awakenScroll', '名将觉醒帖')}<MysterySource game={game} item="awakenScroll" /></>}
        </>}
      </div>
      {canAwaken && <span>满 Lv.40 且二转后必成，永久仅一次。模板裸四维各 +10% 再按洗髓分配，星级另加。仓库按紫将收费，抽取与同名卡仍按蓝将。</span>}
      {preview && <div className="ga-row">按当前等级预览（不含装备）{fields.map(([key, name]) => <b key={key}>{name} {g.stats[key]} → {preview[key]}</b>)}</div>}
    </section>
    <section className={block('marrowPill')}>
      <div className="ga-row"><strong className="ga-hint">四维洗髓 · 洗髓丹 {game.items.marrowPill}</strong>
        <button className={gold} disabled={!game.items.marrowPill} onClick={() => dispatch({ type: 'WASH_GENERAL_STATS', generalId })}>
          {g.pendingWashStats ? '再次洗髓（替换待选）' : '洗髓'} · 耗 1 丹
        </button>
        {!game.items.marrowPill && <>{shop('marrowPill', '洗髓丹')}<span>野城击破或 T4 首破可得</span></>}
      </div>
      <div>总和 {Object.values(g.stats).reduce((sum, n) => sum + n, 0)} 不变，统率不可洗。采纳后改变后续成长比例，放弃不退丹。</div>
      <div className="ga-row">{fields.map(([key, name]) => <span key={key}>{name}（{Math.round(100 * g.washWeights[key])}%） <b>{g.stats[key]}{g.pendingWashStats && ` → ${g.pendingWashStats[key]}`}</b></span>)}</div>
      {g.pendingWashStats && <div className="ga-row">
        <button className={gold} onClick={() => dispatch({ type: 'COMMIT_WASH_STATS', generalId, accept: true }, '已采纳新属性')}>保留新属性</button>
        <button className={btn} onClick={() => dispatch({ type: 'COMMIT_WASH_STATS', generalId, accept: false }, '维持原属性')}>放弃方案</button>
      </div>}
    </section>
    <section className={block('cards')}><OfficerActions game={game} selected={g} /></section>
  </div>;
}
