import { useEffect, useState } from 'react';
import { EXP_BOOK_VALUE, GENERAL_TEMPLATE_MAP, GENERAL_TEMPLATES, GENERAL_TRIALS, SKILLS } from '../../data';
import {
  CARD_SOULS, GENERAL_LEVEL_CAP, activateBenched, canRecruit, collectedGeneral, createRecruitPool,
  dismantleCards, dismissOfficer, drawWithSouls, getGeneralCapacity, previewTraining, recruitFromTavern,
  releaseBlockers, restGeneral, resumeGeneral, refreshTavern, trainGenerals, upgradeStar, type TrainingRequest,
} from '../../engine/economy/generalEngine';
import { useNav } from '../navigation';
import { vaultPrice } from '../../engine/economy/reincarnationEngine';
import { isGeneralGearBusy } from '../../engine/economy/equipAndGemEngine';
import { useGameStore } from '../../store/useGameStore';
import type { GameState, GeneralState } from '../../types/state';
import { AssetImage } from '../assets/AssetImage';
import { getGeneralPortraitKey, QUALITY_META, TROOP_CATEGORY_META } from '../assets/AssetRegistry';
import './generalActions.css';

type GameProps = { game: GameState };
type OfficerProps = GameProps & { selected: GeneralState };
const btn = 'gf-btn gf-btn-sm';
const gold = `${btn} gf-btn-gold`;
const jade = `${btn} gf-btn-jade`;
const history = GENERAL_TEMPLATES.filter(t => !t.isPoolOfficer);

function Odds({ game, mode }: GameProps & { mode: 'normal' | 'gold' | 'souls' }) {
  const { odds } = createRecruitPool(game, mode);
  return <div className="ga-row ga-odds">
    {{ normal: '普通', gold: '高级', souls: '将魂' }[mode]}
    {odds.map(({ quality, probability }) => <span key={quality} style={{ color: QUALITY_META[quality].color }}>
      {QUALITY_META[quality].label} {(100 * probability).toFixed(2)}%
    </span>)}
  </div>;
}

function Portrait({ id }: { id: string }) {
  const t = GENERAL_TEMPLATE_MAP[id];
  return <AssetImage assetKey={getGeneralPortraitKey(id)} alt={t.name} className="ga-portrait"
    fallback={<span className={QUALITY_META[t.quality].badgeClass}>{t.name[0]}</span>} />;
}

function recruitLabel(game: GameState, id: string) {
  if (collectedGeneral(game, id)) return '同名卡 +1';
  if (Object.keys(game.generals).length < getGeneralCapacity(game)) return '招募入队';
  return GENERAL_TEMPLATE_MAP[id].isPoolOfficer ? '已满员' : '收藏暂存';
}

type Receipt = { templateId: string; id: string; name: string; outcome: string };

function RecruitmentResult({ game, receipt }: GameProps & { receipt: Receipt }) {
  const { go } = useNav();
  const { templateId, id, name, outcome } = receipt;
  const active = game.generals[id];
  const vault = game.vault.generals[templateId];
  return <div role="status" className="ga-confirm ga-row">
    <strong>招募结果 · {name} · {outcome}</strong>
    {outcome === '同名卡 +1' && <span>当前 {game.cards[templateId] ?? 0} 张</span>}
    {active && <>
      <button className={jade} onClick={() => go({ panel: 'generals', tab: 'equipment', generalId: id })}>{name} · 装备</button>
      <button className={btn} onClick={() => go({ panel: 'generals', tab: 'combat', generalId: id })}>{name} · 战备</button>
    </>}
    {vault && <button className={btn} onClick={() => go({ panel: 'vault', tab: 'general', templateId })}>仓库未启用 · 查看{name}</button>}
    {GENERAL_TEMPLATE_MAP[templateId].isPoolOfficer
      ? !active && '偏将已遣散'
      : <button className={btn} onClick={() => go({ panel: 'generals', tab: 'collection', templateId })}>{name} · 收藏与同名卡</button>}
  </div>;
}

export function MysterySource({ game, item }: GameProps & { item: 'classBook2' | 'awakenScroll' | 'recruitToken' }) {
  const { go } = useNav();
  const offer = game.mysteryShop?.offers.find(o => o.item === item);
  return offer && !offer.sold
    ? <button className={btn} onClick={() => go({ panel: 'shop', tab: 'mystery', item })}>神秘商店 · 本批有售</button>
    : <span className="ga-muted">神秘商店 · {offer ? '已售罄' : '本批无货'}</span>;
}

export function TavernList({ game }: GameProps) {
  const run = useGameStore(s => s.runAction);
  const { route, go, label, active } = useNav();
  const [souls, setSouls] = useState(route.tab === 'souls' || route.item === 'souls');
  const [receipt, setReceipt] = useState<Receipt>();
  const [preview, setPreview] = useState<string>();
  const target = route.templateId && GENERAL_TEMPLATE_MAP[route.templateId];
  const collection = (templateId?: string) => go({ panel: 'generals', tab: 'collection', templateId });
  useEffect(() => { if (active) label(souls ? '酒馆·将魂招募' : '酒馆'); }, [active, label, souls]);
  function recruit(id?: string) {
    const result = run(g => id ? recruitFromTavern(g, id) : drawWithSouls(g));
    if (!result.ok) return;
    const gen = result.data as GeneralState;
    setReceipt({ id: gen.id, templateId: gen.templateId, name: gen.name, outcome: recruitLabel(game, gen.templateId) });
    setPreview(undefined);
  }
  function refresh(method: boolean | 'token') {
    if (!run(g => refreshTavern(g, method), '已刷新本批候选').ok) return;
    setPreview(undefined); setReceipt(undefined);
  }
  return <div className="gf-panel general-actions ga-tavern">
    <div className="gf-tabs">
      <button className={`gf-tab ${!souls ? 'active' : ''}`} onClick={() => setSouls(false)}>招募</button>
      <button className={`gf-tab ${souls ? 'active' : ''}`} onClick={() => setSouls(true)}>将魂招募</button>
      <button className={`${btn} ga-end`} onClick={() => collection(route.templateId)}>名将收藏 · 查看资格</button>
    </div>
    <div className="ga-row">
      <strong className="ga-hint">麾下 {Object.keys(game.generals).length}/{getGeneralCapacity(game)}</strong>
      铜 {Math.floor(game.resources.copper).toLocaleString()} · 金 {game.gold} · 招贤令 {game.items.recruitToken} · 将魂 {game.items.souls}
    </div>
    {route.templateId && <div className="ga-row ga-card">{target
      ? `${target.name} · ${canRecruit(game, target.id) ? '已开放，随机抽取，不保证出现' : `未开放，需首通${GENERAL_TRIALS[target.id]}试炼`}`
      : '目标武将已失效'}</div>}
    {receipt && <RecruitmentResult game={game} receipt={receipt} />}
    {souls ? <section className="ga-card general-actions">
      <div className="ga-row">
        <button className={gold} disabled={game.items.souls < 10} onClick={() => recruit()}>将魂招募 · 10 将魂</button>
        {game.items.souls < 10 && <span className="ga-error">将魂不足</span>}
        <button className={btn} onClick={() => collection()}>去收藏分解同名卡</button>
      </div>
      <Odds game={game} mode="souls" />
      每次招募一名历史武将，可重复，不改变酒馆候选。将魂在本局结束时清零。
    </section> : <>
      <section className="ga-card general-actions">
        <div className="ga-row">
          <button className={btn} disabled={game.resources.copper < 1000} onClick={() => refresh(false)}>普通刷新 · 1000 铜</button>
          <button className={jade} disabled={!game.items.recruitToken} onClick={() => refresh('token')}>招贤令刷新 · 1 令</button>
          <button className={gold} disabled={game.gold < 10} onClick={() => refresh(true)}>高级刷新 · 10 金</button>
          {!game.items.recruitToken && <><span>招贤令可由 T7、T9 首破获得</span><MysterySource game={game} item="recruitToken" /></>}
        </div>
        <details><summary>抽取概率 · 每格独立，可重复。刷新将替换全部候选。</summary>
          <Odds game={game} mode="normal" /><Odds game={game} mode="gold" />
          同品质等概率，空品质已剔除。招贤令用于普通刷新。
        </details>
      </section>
      <div className="ga-tile-grid">
        {game.tavern.map(c => {
          const tpl = GENERAL_TEMPLATE_MAP[c.templateId];
          const q = QUALITY_META[c.quality];
          const outcome = recruitLabel(game, tpl.id);
          const reason = !canRecruit(game, tpl.id) ? '资格未开放' : outcome === '已满员' ? '已满员，偏将无法暂存'
            : game.resources.copper < c.costCopper ? '铜钱不足' : '';
          const stats = tpl.baseStatsLv1;
          return <article className="ga-card general-actions" key={c.id} style={{ background: q.bg, borderColor: q.border }}>
            <div className="ga-row"><Portrait id={tpl.id} /><strong className="ga-heading" style={{ color: q.color }}>{tpl.name} · {q.label}</strong>
              {tpl.generalClass === 'all' ? '全兵种' : TROOP_CATEGORY_META[tpl.generalClass].label} · 统率 {tpl.leadership} · {SKILLS[tpl.skillId].name}
            </div>
            <div className="ga-row">
              <button className={btn} aria-expanded={preview === c.id} onClick={() => setPreview(preview === c.id ? undefined : c.id)}>{preview === c.id ? '收起' : '预览'}</button>
              {!tpl.isPoolOfficer && <button className={btn} onClick={() => collection(tpl.id)}>资格与收藏</button>}
              <button className={`${gold} ga-end`} disabled={!!reason} onClick={() => recruit(c.id)}>{outcome} · {c.costCopper} 铜</button>
              {reason && <span className="ga-error">{reason}</span>}
            </div>
            {preview === c.id && <div>Lv.1 模板 · 勇武 {stats.bravery} / 坚韧 {stats.toughness} / 智谋 {stats.intellect} / 敏捷 {stats.agility}<br />{SKILLS[tpl.skillId].tiers[0].description}</div>}
          </article>;
        })}
      </div>
      {!game.tavern.length && <div className="ga-card">本批已招完，请刷新酒馆。</div>}
    </>}
    <div>重复只给同名卡，不会自动启用。满员时新名将可暂存；绿将仅本局有效，不能暂存或转卡。</div>
  </div>;
}

function CardActions({ game, selected }: OfficerProps) {
  const run = useGameStore(s => s.runAction);
  const [count, setCount] = useState('1');
  const [confirm, setConfirm] = useState(false);
  const id = selected.templateId;
  const stars = selected.stars ?? 1;
  const cards = game.cards[id] ?? 0;
  const n = Number(count);
  const valid = Number.isSafeInteger(n) && n >= 1 && n <= cards;
  const souls = n * CARD_SOULS[GENERAL_TEMPLATE_MAP[id].quality];
  return <div className="general-actions ga-actions">
    <div className="ga-row">
      <span className="ga-hint">{stars}★ · 同名卡 {cards} 张</span>
      {stars < 5 ? <button className={`${gold} ga-end`} disabled={cards < stars || !!game.resting[selected.id]}
        title="每星裸四维各 +3，不加统率" onClick={() => run(g => upgradeStar(g, id), `${selected.name} 升至 ${stars + 1} 星，四维各 +3`)}>
        升星 · {stars} 张 / 四维 +3{game.resting[selected.id] ? "（先复出）" : ""}
      </button> : <span className="ga-end">已满星</span>}
    </div>
    {cards > 0 && <div className="ga-row">
      <input className="gf-input" aria-label={`${selected.name}卡分解数量`} type="number" min={1} max={cards} value={count}
        onChange={e => { setCount(e.target.value); setConfirm(false); }} />
      <button className={btn} onClick={() => { setCount(String(cards)); setConfirm(false); }}>全部</button>
      <button className={btn} disabled={!valid} onClick={() => setConfirm(true)}>分解{valid && ` → ${souls} 将魂`}</button>
    </div>}
    {valid && confirm && <div className="ga-confirm">
      永久消耗 {selected.name}卡 ×{n}，获得 {souls} 将魂；武将本人保留。将魂在本局结束时清零。
      <div className="ga-row ga-actions"><button className={btn} onClick={() => setConfirm(false)}>取消</button>
        <button className={gold} onClick={() => {
          if (run(g => dismantleCards(g, id, n, true), `已分解，获得 ${souls} 将魂`).ok) {
            setConfirm(false); setCount('1');
          }
        }}>确认分解</button>
      </div>
    </div>}
  </div>;
}

export function OfficerActions({ game, selected }: OfficerProps) {
  const run = useGameStore(s => s.runAction);
  const { go } = useNav();
  const [confirm, setConfirm] = useState(false);
  const temporary = selected.quality === 'green';
  const reasons = releaseBlockers(game, selected.id);
  const route = { panel: 'generals', generalId: selected.id } as const;
  return <div className="general-actions">
    <div className="ga-row">
      <strong className="ga-hint">{temporary ? '临时偏将 · 遣散不返还资源' : '休整释放一个名额，保留驻地和养成，本局可免费复出'}</strong>
      {temporary ? !confirm ? <button className={btn} disabled={!!reasons.length} onClick={() => setConfirm(true)}>遣散绿将</button> : <>
        <button className={btn} onClick={() => setConfirm(false)}>取消</button>
        <button className={gold} disabled={!!reasons.length} onClick={() => run(g => dismissOfficer(g, selected.id), `已遣散${selected.name}`)}>确认遣散{selected.name}</button>
      </> : <button className={btn} disabled={!!reasons.length} onClick={() => run(g => restGeneral(g, selected.id), `${selected.name} 已休整`)}>休整</button>}
      {!!reasons.length && <span className="ga-error">{reasons.join('、')}</span>}
      {selected.troopCount > 0 && <button className={btn} onClick={() => go({ ...route, tab: 'combat' })}>去战备卸兵</button>}
      {Object.values(selected.equipmentIds).some(Boolean) && <button className={btn} onClick={() => go({ ...route, tab: 'equipment' })}>去卸装备</button>}
    </div>
    {!temporary && <CardActions game={game} selected={selected} />}
  </div>;
}

export function ResumeAction({ game, selected }: OfficerProps) {
  const run = useGameStore(s => s.runAction);
  const full = Object.keys(game.generals).length >= getGeneralCapacity(game);
  return <div className="ga-row">
    <span>休整中 · 原驻地 {game.cities[selected.currentCityId]?.name} · Lv.{selected.level} · {selected.promotionTier}转</span>
    <button className={jade} disabled={full} onClick={() => run(g => resumeGeneral(g, selected.id), `${selected.name} 已在原驻地复出`)}>免费复出</button>
    {full && <span className="ga-error">武将容量已满，需先腾出空位</span>}
  </div>;
}

export function CollectionList({ game }: GameProps) {
  const run = useGameStore(s => s.runAction);
  const { route, go } = useNav();
  const [filter, setFilter] = useState('全部');
  const [query, setQuery] = useState('');
  const capacity = getGeneralCapacity(game);
  const size = Object.keys(game.generals).length;
  const target = route.templateId;
  const list = history.filter(t => {
    if (!`${t.id}${t.name}${GENERAL_TRIALS[t.id] ?? ''}${SKILLS[t.skillId].name}`.includes(query.trim().toUpperCase())) return false;
    const owned = collectedGeneral(game, t.id);
    switch (filter) {
      case '有卡': return (game.cards[t.id] ?? 0) > 0;
      case '已收藏未启用': return owned && !game.generals[owned.id];
      case '已启用': return owned && game.generals[owned.id];
      case '未拥有': return !owned;
      case '休整': return owned && game.resting[owned.id];
      case '试炼': return !!GENERAL_TRIALS[t.id];
      default: return true;
    }
  }).sort((a, b) => Number(b.id === target) - Number(a.id === target));
  return <div className="general-actions ga-collection">
    <div className="ga-row">
      <input className="gf-input" aria-label="搜索名将" placeholder="姓名 / 编号 / 试炼 / 技能" value={query} onChange={e => setQuery(e.target.value)} />
      <select className="gf-select" aria-label="名将筛选" value={filter} onChange={e => setFilter(e.target.value)}>
        {['全部', '已启用', '已收藏未启用', '未拥有', '休整', '试炼', '有卡'].map(key => <option key={key}>{key}</option>)}
      </select>
      启用 {size}/{capacity} · 暂存 {Object.keys(game.benched).length} · 休整 {Object.keys(game.resting).length} · 将魂 {game.items.souls}
      <button className={`${btn} ga-end`} onClick={() => go({ panel: 'tavern', tab: 'souls' })}>去酒馆 · 将魂招募</button>
    </div>
    <div>试炼首胜只开放招募资格，已拥有则得同名卡。专属试炼不一定每局出现。</div>
    {target && !history.some(t => t.id === target) && <span className="ga-error">目标名将已失效</span>}
    {!list.length && <span>暂无符合条件的名将。</span>}
    <div className="ga-tile-grid ga-list">
      {list.map(t => {
        const owned = collectedGeneral(game, t.id);
        const trial = GENERAL_TRIALS[t.id];
        const node = Object.values(game.secretRealms).find(r => r.trialGeneralId === t.id);
        const q = QUALITY_META[owned?.quality ?? t.quality];
        const vault = game.vault.generals[t.id];
        const benched = game.benched[t.id];
        const resting = owned && game.resting[owned.id];
        return <article key={t.id} className={`ga-card ${t.id === target ? 'ga-target' : ''}`}>
          <div className="ga-row">
            <Portrait id={t.id} />
            <div>
              <strong style={{ color: q.color }}>{t.id} {t.name} · {q.label}</strong> · {SKILLS[t.skillId].name}
              <div>{t.generalClass === 'all' ? '全兵种' : TROOP_CATEGORY_META[t.generalClass].label} · 统 {t.leadership} · {vault ? '已拥有 · 仓库未启用' : benched ? '已拥有 · 本局暂存' : resting ? '已拥有 · 休整' : owned ? '已拥有 · 已启用' : '未拥有'}</div>
            </div>
            {owned && game.generals[owned.id] && <button className={`${btn} ga-end`} onClick={() => go({ panel: 'generals', generalId: owned.id, tab: 'equipment' })}>查看{owned.name}</button>}
          </div>
          <div className="ga-row ga-actions">
            {trial ? <>
              {canRecruit(game, t.id) ? '已开放' : '未开放 · 需首通'} {trial}试炼
              {node ? <button className={btn} onClick={() => go({ panel: 'realms', realmId: node.id })}>
                查看试炼 · {game.cities[node.adjacentCityId]?.name} {node.clearedCount ? '已通关' : ''}
              </button> : <span className="ga-muted">本局未出现</span>}
            </> : '常规招募 · 已开放'}
            {canRecruit(game, t.id) && <button className={`${btn} ga-end`} onClick={() => go({ panel: 'tavern', templateId: t.id })}>去酒馆</button>}
          </div>
          {vault && <button className={btn} onClick={() => go({ panel: 'vault', tab: 'general', templateId: t.id })}>查看轮回仓库 · 启用需 {vaultPrice(game.vault, 'general', t.id)} 金</button>}
          {benched && <div className="ga-row ga-actions">
            <button className={jade} disabled={size >= capacity} onClick={() => run(g => activateBenched(g, t.id), `${t.name} 已在国都待命`)}>免费启用</button>
            {size >= capacity && <span className="ga-error">已满员，需先腾出空位</span>}
          </div>}
          {resting && <ResumeAction game={game} selected={resting} />}
          {owned && <CardActions game={game} selected={owned} />}
        </article>;
      })}
    </div>
  </div>;
}

export function TrainingControls({ game, selected, item }: OfficerProps & { item?: string }) {
  const run = useGameStore(s => s.runAction);
  const [ids, setIds] = useState([selected.id]);
  const [kind, setKind] = useState<TrainingRequest['kind']>(item === 'freeExp' ? 'amount' : 'books');
  const [value, setValue] = useState(item === 'freeExp' ? '1000' : '1');
  const [confirmation, setConfirmation] = useState('');
  const request: TrainingRequest = kind === 'next' ? { kind } : { kind, value: Number(value) };
  const { data: plan, error } = previewTraining(game, ids, request);
  const books = kind === 'books';
  const cost = plan && `${plan.spent.toLocaleString()}${books ? ' 本经验书' : ' 自由经验'}`;
  const fingerprint = JSON.stringify([ids, request, plan]);
  const confirming = books && confirmation === fingerprint;
  return <div className="general-actions">
    <div className="ga-row">
      <span className="ga-hint">经验书 {game.items.expBooks} 本 · 自由经验 {game.freeExp.toLocaleString()}</span>
      <select aria-label="分配方式" className="gf-select" value={kind} onChange={e => {
        const next = e.target.value as TrainingRequest['kind'];
        setKind(next); setValue(next === 'level' ? '40' : next === 'books' ? '1' : '1000'); setConfirmation('');
      }}>
        <option value="books">经验书 · 每人本数</option><option value="amount">自由经验 · 每人点数</option>
        <option value="next">升下级</option><option value="level">升至指定等级</option>
      </select>
      {kind !== 'next' && <input className="gf-input" type="number" min={1} max={kind === 'level' ? 40 : undefined} aria-label="每人数量或目标等级"
        value={value} onChange={e => { setValue(e.target.value); setConfirmation(''); }} />}
      {books && [1, 5].map(n => <button className={btn} key={n} onClick={() => { setValue(String(n)); setConfirmation(''); }}>{n} 本</button>)}
    </div>
    <details><summary>批量分配 · 已选 {ids.length} 人，按勾选顺序投入</summary>
      <div className="ga-batch ga-actions">
        {Object.values(game.generals).map(g => <label key={g.id}>
          <input type="checkbox" checked={ids.includes(g.id)} disabled={!ids.includes(g.id) && (g.level >= GENERAL_LEVEL_CAP || isGeneralGearBusy(game, g.id))}
            onChange={e => { setIds(e.target.checked ? [...ids, g.id] : ids.filter(id => id !== g.id)); setConfirmation(''); }} />
          {g.name} Lv.{g.level}
        </label>)}
      </div>
    </details>
    {books && <div className="ga-muted">真实攻城击破敌队可掉落经验书。每本 {EXP_BOOK_VALUE.toLocaleString()} 经验，最后一本超出满级的部分不转入自由经验。</div>}
    {ids.filter(id => !game.generals[id]).map(id => <button key={id} className={btn} onClick={() => setIds(ids.filter(g => g !== id))}>武将已失效 · 移除 {id}</button>)}
    {plan ? <div className={confirming ? 'ga-confirm' : ''}>
      <div className="ga-scroll">
        {plan.rows.map(r => <div key={r.id}>{r.name} · 实际获得 {r.expGained.toLocaleString()} 经验 → Lv.{r.newLevel}{books && `（${r.cost} 本）`}</div>)}
      </div>
      {plan.insufficient && <div className="ga-error">余额不足，只投入剩余{books ? '经验书' : '自由经验'}。</div>}
      <div className="ga-row ga-actions">
        共消耗 {cost}
        {confirming && <button className={`${btn} ga-end`} onClick={() => setConfirmation('')}>取消</button>}
        <button className={`${gold} ${confirming ? '' : 'ga-end'}`} onClick={() => {
          if (books && !confirming) { setConfirmation(fingerprint); return; }
          run(g => trainGenerals(g, ids, request, confirming), `${plan.insufficient ? '余额不足，' : ''}实际使用 ${cost}`);
          setConfirmation('');
        }}>{confirming ? '确认消耗经验书' : books ? '研读经验书' : '分配自由经验'}</button>
      </div>
    </div> : <div className="ga-error">{error}</div>}
  </div>;
}