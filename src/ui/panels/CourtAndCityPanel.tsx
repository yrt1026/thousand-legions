import React, { useEffect, useState } from 'react';
import { COURT_OFFICE_LIST, FAMOUS_AFFIXES, GOVERNOR_POLICIES, GOVERNOR_POLICY_LIST, NOBILITY_RANKS } from '../../data';
import { calculateMerit, computeEmpireModifiers, getCourtOfficeRequiredCities } from '../../engine/economy';
import { useGameStore } from '../../store/useGameStore';
import type { CourtOfficeConfig, GovernorPolicyId } from '../../types/config';
import type { GameState, GeneralState } from '../../types/state';
import { AssetImage, useAssetUrl } from '../assets/AssetImage';
import { BG_ASSET_KEYS, QUALITY_META, getGeneralPortraitKey } from '../assets/AssetRegistry';
import { useNav } from '../navigation';
import './CourtAndCityPanel.css';

const tabs = { offices: '官职', governor: '太守', nobility: '爵位' };
const stats = { bravery: '勇武', toughness: '坚韧', intellect: '智谋', agility: '敏捷', leadership: '统率' };
function stat(g: GeneralState, office: CourtOfficeConfig) {
  return office.primaryStat === 'leadership' ? g.leadership : g.stats[office.primaryStat];
}

function Nobility({ game }: { game: GameState }) {
  const rank = NOBILITY_RANKS[game.nobilityRank - 1];
  const next = NOBILITY_RANKS[game.nobilityRank];
  const merit = calculateMerit(game);
  const owned = Object.values(game.cities).filter(c => c.owner === 'player').length;
  return <>
    <section className="gf-card">
      <strong>{rank.name} · 功勋 {merit.toLocaleString()}</strong>
      {next ? ` · 距${next.name}还需 ${Math.max(0, next.requiredMerit - merit).toLocaleString()} 功勋` : ' · 已达最高爵位'}
      <p>发展分 {game.developmentScore} × 0.4 ＋ 军功分 {game.militaryScore} ＋ 占城 {owned} × 1500</p>
      <small>按功勋自动晋升。每 30 日自动发放季饷，仅粮、木、铁、铜，受仓容限制。</small>
    </section>
    <div className="dc-ranks">{NOBILITY_RANKS.map(r => {
      const salary = r.quarterlyReward;
      return <article key={r.rank} className="gf-card" aria-current={r.rank === rank.rank}>
        <strong>{r.name} · {r.requiredMerit.toLocaleString()} 功勋 {r.rank === rank.rank && '· 当前'}</strong>
        <p>全军攻防 +{r.atkDefBonusPct}% · 带兵 +{r.maxTroopsBonusPct}%</p>
        <small>季饷：粮 {salary.food} · 木 {salary.wood} · 铁 {salary.iron} · 铜 {salary.copper}</small>
      </article>;
    })}</div>
  </>;
}

function GeneralLinks({ game, general }: { game: GameState; general: GeneralState }) {
  const { go } = useNav();
  const city = game.cities[general.currentCityId];
  return <>
    <button className="gf-btn gf-btn-sm" style={{ color: QUALITY_META[general.quality].color }}
      onClick={() => go({ panel: 'generals', tab: 'equipment', generalId: general.id })}>
      <AssetImage assetKey={getGeneralPortraitKey(general.templateId)} className="dc-portrait" />{general.name}
    </button>
    {city ? <button className="gf-btn gf-btn-sm" onClick={() => go({ panel: 'map', cityId: city.id })}>驻地 · {city.name}</button>
      : <small>驻地已失效</small>}
  </>;
}

// 各席与各城独立保留待确认委任。旧任或方针变化后，不把原选择套在另一人身上。
interface Appointment {
  incumbent: string | null;
  policy: GovernorPolicyId | null;
  candidate: string | null;
  nextPolicy: GovernorPolicyId;
}

export const CourtAndCityPanel: React.FC = () => {
  const game = useGameStore(s => s.game);
  const dispatch = useGameStore(s => s.dispatchCommand);
  const bg = useAssetUrl(BG_ASSET_KEYS.courtHall);
  const { route, active, go, label, dirty } = useNav();
  const owned = game ? Object.values(game.cities).filter(c => c.owner === 'player') : [];
  const [tab, setTab] = useState<keyof typeof tabs>(route.tab === 'nobility' ? 'nobility' : route.tab === 'governor' || route.cityId ? 'governor' : 'offices');
  const [seat, setSeat] = useState(route.officeId ?? 'chancellor');
  const [cityId, setCity] = useState(route.cityId ?? owned.find(c => c.kind === 'capital')?.id ?? '');
  const [drafts, setDrafts] = useState<Record<string, Appointment>>({});
  const office = tab === 'offices' ? COURT_OFFICE_LIST.find(o => o.id === seat) : undefined;
  const city = tab === 'governor' ? game?.cities[cityId] : undefined;
  const title = office?.name ?? (city ? `${city.name}太守` : tabs[tab]);
  const pending = Object.keys(drafts).length > 0;
  useEffect(() => { if (active) label(`朝堂·${title}`); }, [active, label, title]);
  useEffect(() => { if (active) dirty(pending); }, [active, dirty, pending]);
  if (!game) return null;

  const mods = computeEmpireModifiers(game);
  const mult = 1 + mods.courtEffectPct / 100;
  const locked = !!office && office.slotIndex > mods.unlockedCourtSlots;
  const affix = city?.famousAffixId && FAMOUS_AFFIXES[city.famousAffixId];
  const incumbent = (office ? game.court[office.id] : city?.governorGeneralId) ?? null;
  const current = incumbent ? game.generals[incumbent] : null;
  const policy = city?.governorPolicy ?? null;
  const key = `${tab}:${office ? seat : cityId}`;
  const draft = drafts[key];
  const choice = draft ? draft.candidate : incumbent;
  const candidate = choice ? game.generals[choice] : null;
  const nextPolicy = draft?.nextPolicy ?? policy ?? 'commerce';
  const former = candidate && candidate.id !== incumbent && (office
    ? COURT_OFFICE_LIST.find(o => game.court[o.id] === candidate.id)?.name
    : owned.find(c => c.governorGeneralId === candidate.id)?.name);
  const invalid = !draft ? '' : draft.incumbent !== incumbent || draft.policy !== policy ? '任职或方针已变化，请重新选择'
    : choice && !candidate ? '候选已不在麾下，请重新选择' : city && candidate && candidate.status !== 'idle' ? '候选不再闲置，不能任命太守或更改方针' : '';
  const discard = () => setDrafts(prev => {
    const next = { ...prev };
    delete next[key];
    return next;
  });
  const stage = (id: string | null, next = nextPolicy) => {
    if (id === incumbent && (!city || next === policy)) return discard();
    setDrafts(prev => ({ ...prev, [key]: { incumbent, policy, candidate: id, nextPolicy: next } }));
  };
  const confirm = () => {
    if (!draft || invalid || locked || !active) return;
    const result = office ? dispatch({ type: 'SET_COURT_OFFICE', officeId: office.id, generalId: choice })
      : city && dispatch({ type: 'SET_GOVERNOR', cityId: city.id, generalId: choice, policy: choice ? nextPolicy : null });
    if (result?.ok) discard();
  };

  return <div className="gf-panel dynasty-court">
    <nav className="dynasty-line" aria-label="朝堂分区">
      {(Object.keys(tabs) as (keyof typeof tabs)[]).map(id => <button key={id} className="gf-btn" aria-pressed={tab === id}
        onClick={() => setTab(id)}>{tabs[id]}</button>)}
      <small>占城 {owned.length} · 解锁 {mods.unlockedCourtSlots}/{COURT_OFFICE_LIST.length} 席 · 官职效果 ×{mult.toFixed(2)}</small>
    </nav>
    {tab === 'nobility' ? <Nobility game={game} /> : <div className="dc-layout">
      <nav className="dc-list" aria-label={tabs[tab]}>
        {tab === 'offices' ? COURT_OFFICE_LIST.map(o => {
          const id = game.court[o.id];
          return <button className="gf-btn" key={o.id} aria-pressed={seat === o.id} onClick={() => setSeat(o.id)}>
            {o.name}{drafts[`offices:${o.id}`] && ' · 待确认'}
            <small>{o.slotIndex > mods.unlockedCourtSlots ? `需${getCourtOfficeRequiredCities(game, o.id)}城` : id ? game.generals[id]?.name ?? '已失效' : '空缺'}</small>
          </button>;
        }) : owned.map(c => <button className="gf-btn" key={c.id} aria-pressed={cityId === c.id} onClick={() => setCity(c.id)}>
          {c.name}{drafts[`governor:${c.id}`] && ' · 待确认'}
          <small>{c.governorGeneralId ? game.generals[c.governorGeneralId]?.name ?? '已失效' : '无太守'}</small>
        </button>)}
      </nav>
      {!office && city?.owner !== 'player' ? <p role="alert">{city ? `${city.name}不是我方城池，不能委任太守` : '指定任职位置已失效，请重新选择'}</p>
        : <section className="gf-card dc-detail" key={key} style={bg ? { background: `linear-gradient(#11100ede,#11100efa), url("${bg}") center/cover` } : undefined}>
          <div className="dc-summary">
            <div className="dynasty-line"><strong className="gf-card-title">{title}</strong>
              {city && <button className="gf-btn gf-btn-sm" onClick={() => go({ panel: 'map', cityId })}>定位城池 · {city.name}</button>}
              {office && <small>主属性：{stats[office.primaryStat]} · 任职不阻断出征</small>}
            </div>
            {office && <p>{office.effectSummary}</p>}
            {city && <>
              <small>{city.fiefId ? '有封地' : '无封地'} · 肥沃 {city.production.fertilityPct}% (+{city.production.tempFertilityBonusPct}%) · 森林 {city.production.forestPct}% · 矿藏 {city.production.orePct}%</small>
              {affix && <strong>名城词缀：{affix.globalEffectSummary}</strong>}
              <p>安定 {city.domestic.stability}/1000 · 交通 {city.domestic.traffic}/1000 · 防御 {city.domestic.defense}/1000 · 军粮仓 {Math.floor(city.grainStock).toLocaleString()}</p>
            </>}
            <div className="dynasty-line">现任：{current ? <GeneralLinks game={game} general={current} /> : incumbent ? '武将已失效' : '空缺'}
              {current && office && <strong>生效 {office.id === 'shaofu' ? '−' : '+'}{(stat(current, office) * office.ratePerStat * mult).toFixed(1)}%
                {office.id === 'chancellor' && ` · 全军智谋 +${mods.allIntellectFlat}`}
                {office.secondaryRatePerStat && ` · ${office.secondaryStatLabel} ${(stat(current, office) * office.secondaryRatePerStat * mult).toFixed(1)}%`}
              </strong>}
              {policy && <strong>现行：{GOVERNOR_POLICIES[policy].name}</strong>}
              {incumbent && !locked && <button className="gf-btn gf-btn-sm" onClick={() => stage(null)}>卸任</button>}
            </div>
            {city && <>
              <label>内政方针　<select className="gf-select" disabled={!candidate || candidate.status !== 'idle'} value={nextPolicy}
                onChange={e => stage(choice, e.target.value as GovernorPolicyId)}>
                {GOVERNOR_POLICY_LIST.map(p => <option key={p.id} value={p.id}>{p.name}（{p.dailyCopperCost ? `-${p.dailyCopperCost}铜/日` : '创收'}）</option>)}
              </select></label>
              <small>{GOVERNOR_POLICIES[nextPolicy].description} · {GOVERNOR_POLICIES[nextPolicy].fullEffectSummary} · 太守须闲置，不授经验</small>
            </>}
            {locked ? <p role="alert">需占领 {getCourtOfficeRequiredCities(game, seat)} 座城池后解锁</p> : <>
              <div className="dynasty-line">
                {draft ? <strong>{title}：{current?.name ?? '空缺'} → {candidate?.name ?? (choice ? '已失效' : '空缺')}
                  {former && `（同时卸任${former}${city ? '太守' : ''}）`}</strong> : '选择候选后再确认，点姓名只查看武将。'}
                <button className="gf-btn gf-btn-gold" disabled={!draft || !!invalid} onClick={confirm}>
                  {draft && !choice ? '确认卸任' : draft && choice === incumbent ? '确认方针' : '确认任命'}
                </button>
                {draft && <button className="gf-btn" onClick={discard}>取消变更</button>}
              </div>
              {invalid && <p role="alert">{invalid}</p>}
            </>}
          </div>
          {!locked && Object.values(game.generals).map(g => {
            const busy = !!city && g.status !== 'idle';
            return <div key={g.id} className="dynasty-line dc-candidate">
              <GeneralLinks game={game} general={g} />
              <small>{office ? `${stats[office.primaryStat]} ${stat(g, office)}` : `智谋 ${g.stats.intellect} · 坚韧 ${g.stats.toughness}`}</small>
              <button className="gf-btn gf-btn-sm" aria-pressed={choice === g.id} disabled={busy} onClick={() => stage(g.id)}>
                {busy ? '非闲置' : choice === g.id ? '已选' : '选择'} · {g.name}
              </button>
            </div>;
          })}
        </section>}
    </div>}
  </div>;
};
