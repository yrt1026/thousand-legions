import React, { useEffect, useState } from 'react';
import {
  BUILDING_LIST, COURT_OFFICE_LIST, COURT_OFFICES, GEMS, GENERAL_TEMPLATE_MAP, GENERAL_TEMPLATES, TECH_LIST, TROOP_LIST,
} from '../../data';
import type { WorldLogRefs } from '../../engine/economy/domesticAndCourt';
import type { GameState, WorldEventLog } from '../../types/state';
import { useNav, type NavRoute } from '../navigation';
import { Film, ScrollText, Swords } from 'lucide-react';
import { useGameStore } from '../../store/useGameStore';

const LOG_KIND_COLOR: Record<string, string> = {
  info: 'var(--text-secondary)',
  battle: '#f08782',
  build: 'var(--jade-bright)',
  tech: '#c9a6f0',
  capture: 'var(--gold-bright)',
  warning: 'var(--orange)',
  season: 'var(--sky-bright)',
  reincarnation: '#ffd670',
};

type Link = { text: string; route: NavRoute };

// 旧日志和内政流水没有对象键。只解析有明确标记的唯一地名、固定配置；
// 姓名至多定位唯一历史模板，不用名称或日期猜测实例。
function staticTargets(game: GameState, log: WorldEventLog): Link[] {
  const links: Link[] = [];
  const message = log.message;
  const brackets = new Set(Array.from(message.matchAll(/【([^】]+)】/g), m => m[1]));
  const quotes = new Set(Array.from(message.matchAll(/「([^」]+)」/g), m => m[1]));
  const cities = Object.values(game.cities);
  for (const city of cities) {
    const cityId = city.id;
    const fief = quotes.has(`${city.name}封地`);
    if (!fief && !quotes.has(city.name) && !brackets.has(city.name)) continue;
    if (cities.some(other => other !== city && other.name === city.name)) continue;
    links.push({ text: city.name, route: { panel: 'map', cityId, tab: message.includes('军粮') ? 'grain' : undefined } });
    if (message.includes('太守')) links.push({ text: '太守', route: { panel: 'court', tab: 'governor', cityId } });
    if (city.fiefId && (fief || message.includes('座封地'))) {
      const troop = TROOP_LIST.find(t => brackets.has(t.name));
      const building = BUILDING_LIST.find(b => brackets.has(b.name));
      links.push({ text: troop?.name ?? building?.name ?? '封地', route: {
        panel: 'fief', cityId, tab: troop ? 'recruit' : 'build', troopId: troop?.id, item: building?.id,
      } });
    }
  }
  for (const tpl of GENERAL_TEMPLATES) {
    if (tpl.isPoolOfficer || !brackets.has(tpl.name)) continue;
    if (GENERAL_TEMPLATES.some(other => other !== tpl && other.name === tpl.name)) continue;
    links.push({ text: `${tpl.name} · 收藏`, route: { panel: 'generals', tab: 'collection', templateId: tpl.id } });
  }
  const tech = TECH_LIST.find(t => quotes.has(t.name));
  if (tech) links.push({ text: tech.name, route: { panel: 'fief', tab: 'tech', techId: tech.id } });
  const office = COURT_OFFICE_LIST.find(o => brackets.has(o.name));
  if (office) links.push({ text: office.name, route: { panel: 'court', tab: 'offices', officeId: office.id } });
  if (log.kind === 'season') links.push({ text: '爵位', route: { panel: 'court', tab: 'nobility' } });
  if (message.startsWith('技法所') || message.includes('大本营')) {
    links.push({ text: '军府', route: { panel: 'headquarters', tab: message.startsWith('技法所') ? 'tech' : 'camps' } });
  }
  return links;
}

function LogLinks({ game, log }: { game: GameState; log: WorldEventLog & WorldLogRefs }) {
  const { go } = useNav();
  const { cityId, fromCityId, generalId, realmId, reportId, templateId, officeId } = log;
  const { item, gemType, gemLevel } = log;
  const hasRefs = cityId || fromCityId || generalId || realmId || reportId || templateId || officeId
    || log.equipId || log.sourceEquipId || item || gemType;
  const links: Link[] = hasRefs ? [] : staticTargets(game, log);
  const stale: string[] = [];
  const report = reportId && game.reports.find(r => r.id === reportId);
  if (report) links.push({ text: '查看战报', route: { panel: 'report', report } });
  else if (reportId && !Object.values(game.activeBattles).some(b => `rpt_${b.id}` === reportId)) stale.push('战报已归档');
  for (const id of [fromCityId, cityId]) {
    if (!id) continue;
    const city = game.cities[id];
    if (city?.id !== id) { stale.push('城池已失效'); continue; }
    links.push({ text: city.name, route: { panel: 'map', cityId: id } });
    if (log.governor && id === cityId) links.push({ text: '太守', route: { panel: 'court', tab: 'governor', cityId } });
  }
  if (officeId) {
    const office = COURT_OFFICES[officeId];
    if (office?.id === officeId) links.push({ text: office.name, route: { panel: 'court', tab: 'offices', officeId } });
    else stale.push('官职已失效');
  }
  if (templateId) {
    const tpl = GENERAL_TEMPLATE_MAP[templateId];
    if (tpl?.id === templateId && !tpl.isPoolOfficer) links.push({ text: `${tpl.name} · 收藏`, route: { panel: 'generals', tab: 'collection', templateId } });
    else stale.push('名将已失效');
  }
  const ids = [generalId, ...(log.otherGeneralIds ?? [])];
  for (const [index, id] of ids.entries()) {
    if (!id) continue;
    const g = game.generals[id] ?? game.resting[id];
    const prefix = ids.length > 1 ? `${index + 1} · ` : '';
    if (g?.id === id) links.push({ text: prefix + g.name, route: { panel: 'generals', generalId: id } });
    else stale.push(prefix + '武将已离队');
  }
  if (realmId && game.secretRealms[realmId]) links.push({ text: game.secretRealms[realmId].name, route: { panel: 'realms', realmId } });
  if (item) links.push({ text: item === 'darkIron' ? '玄铁' : '战前丹药', route: { panel: 'bag', tab: 'items', item } });
  if (gemType && gemLevel) {
    if (game.gems.some(g => g.type === gemType && g.level === gemLevel && g.count > 0)) {
      links.push({ text: `Lv.${gemLevel} ${GEMS[gemType].name}`, route: { panel: 'bag', tab: 'gems', gemType, gemLevel } });
    } else stale.push('宝石已用完或已镶嵌');
  }
  for (const equipId of [log.equipId, log.sourceEquipId]) {
    if (!equipId) continue;
    const eq = game.equipment[equipId];
    const role = !log.sourceEquipId ? '' : equipId === log.sourceEquipId ? '来源 · ' : '目标 · ';
    if (eq?.id === equipId) links.push({ text: role + eq.name, route: { panel: 'bag', tab: 'equipment', equipId } });
    else stale.push(role + '装备已分解或不在本局');
  }
  return <>{links.map(({ text, route }, i) => <button className="gf-btn gf-btn-sm" key={i}
    data-general-id={route.generalId} data-template-id={route.templateId}
    data-report-id={route.report?.id} data-equip-id={route.equipId} onClick={() => go(route)}>{text}</button>)}
    {stale.length > 0 && <small>{stale.join(' · ')}</small>}</>;
}

export const ReportsAndLogsPanel: React.FC = () => {
  const game = useGameStore(s => s.game);
  const { route, go, label, active } = useNav();
  const [logs, setLogs] = useState(route.tab === 'logs');
  const [filter, setFilter] = useState(route.cityId ?? '');
  const [selected, setSelected] = useState(route.report?.id);
  useEffect(() => { if (active) label(logs ? '编年日志' : '战报'); }, [active, logs, label]);
  if (!game) return null;
  const logsDesc = logs ? [...game.logs].reverse() : [];
  const titles = new Map(game.reports.map(r => [r.cityId, r.secretRealmId
    ? game.secretRealms[r.secretRealmId]?.name : game.cities[r.cityId]?.name]));
  const reports = game.reports.filter(r => !filter || filter === r.cityId);
  const sequence = new Map<string, number>();
  const numbers = new Map<string, number>();
  for (const r of [...reports].reverse()) {
    const key = `${r.cityId}:${r.day}`;
    const n = (sequence.get(key) ?? 0) + 1;
    sequence.set(key, n);
    numbers.set(r.id, n);
  }
  return (
    <div className="gf-panel">
      <nav className="gf-tabs">
        <button className={`gf-tab ${!logs ? 'active' : ''}`} onClick={() => setLogs(false)}>战报</button>
        <button className={`gf-tab ${logs ? 'active' : ''}`} onClick={() => setLogs(true)}>编年日志</button>
      </nav>
      <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gridTemplateRows: 'minmax(0, 1fr)', flex: 1, minHeight: 0 }}>
        <section className="gf-card" style={{ display: logs ? 'none' : 'flex', flexDirection: 'column', minHeight: 0, overflow: 'hidden' }}>
          <div className="gf-card-header">
            <span className="gf-card-title">
              <Swords size={15} /> 最近战报（攻城胜 {game.totalBattlesWon} / 负 {game.totalBattlesLost}）
            </span>
            <select className="gf-select" aria-label="按城池或试炼筛选" value={filter} onChange={e => setFilter(e.target.value)}>
              <option value="">全部城池与试炼</option>
              {filter && !titles.has(filter) && <option value={filter}>原目标已无战报</option>}
              {Array.from(titles, ([id, name]) => <option key={id} value={id}>{name ?? '目标已失效'}</option>)}
            </select>
          </div>
          <div style={{ flex: 1, overflow: 'auto', padding: 10, display: 'flex', flexDirection: 'column', gap: 7 }}>
            {reports.length === 0 ? (
              <div style={{ textAlign: 'center', color: 'var(--text-muted)', padding: 28 }}>
                尚无战报记录，点击大地图城池拔营征讨吧！
              </div>
            ) : (
              reports.map((rep) => (
                <button
                  key={rep.id}
                  type="button"
                  aria-current={selected === rep.id || undefined}
                  data-report-id={rep.id}
                  onClick={() => { setSelected(rep.id); go({ panel: 'report', report: rep }); }}
                  style={{
                    textAlign: 'left',
                    flexShrink: 0,
                    padding: '9px 11px',
                    borderRadius: 6,
                    cursor: 'pointer',
                    border: `1px solid ${rep.victory ? 'rgba(61,139,116,0.5)' : 'rgba(184,58,54,0.5)'}`,
                    background: selected === rep.id ? 'rgba(200,162,83,.14)' : 'rgba(34,31,25,0.85)',
                    color: 'var(--text-primary)',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 4,
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                      <span className={rep.victory ? 'gf-badge gf-badge-jade' : 'gf-badge gf-badge-crimson'}>
                        {rep.victory ? '大捷' : '失利'}
                      </span>
                      <strong>{rep.title}</strong>
                      {rep.replay && rep.replay.frames.length > 0 && (
                        <span
                          className="gf-badge gf-badge-gold"
                          style={{ display: 'inline-flex', alignItems: 'center', gap: 3, fontSize: 10 }}
                        >
                          <Film size={10} /> 可回放
                        </span>
                      )}
                    </div>
                    <span className="gf-mono" style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                      第{rep.day}日 · 同地第{numbers.get(rep.id)}战 · {rep.rounds}回合
                    </span>
                  </div>
                  <div style={{ fontSize: 11, color: 'var(--text-secondary)' }}>
                    攻 {rep.attackerTeams}队（{rep.attackerInitial.toLocaleString()}兵）vs 守 {rep.defenderTeams}队（{rep.defenderInitial.toLocaleString()}兵）·
                    己损 {rep.attackerLost.toLocaleString()}（伤 {rep.attackerWounded.toLocaleString()}）·
                    歼敌 {rep.defenderLost.toLocaleString()}
                    {rep.starvedCount > 0 ? ` · 断粮 ${rep.starvedCount}` : ''}
                    {rep.retreatedCount > 0 ? ` · 撤退 ${rep.retreatedCount}` : ''}
                  </div>
                  {rep.rewards && (
                    <div style={{ fontSize: 12, color: 'var(--gold-bright)' }}>
                      {rep.rewards.firstClear && `首破 T${rep.rewards.tier} · `}
                      战绩经验 {rep.rewards.generals.reduce((n, g) => n + g.exp, 0).toLocaleString()} ·
                      溢出入池 {rep.rewards.generals.reduce((n, g) => n + g.overflow, 0).toLocaleString()} ·
                      击破 {rep.rewards.teams.filter(t => t.defeated).length} 队 ·
                      掉落 {rep.rewards.teams.reduce((n, t) => n + t.drops.length, 0)} 项
                    </div>
                  )}
                  {rep.secretRealmId && <div style={{ fontSize: 12, color: 'var(--jade-bright)' }}>试炼 · 虚拟兵粮</div>}
                </button>
              ))
            )}
          </div>
        </section>

        <section className="gf-card" style={{ display: logs ? 'flex' : 'none', flexDirection: 'column', minHeight: 0, overflow: 'hidden' }}>
          <div className="gf-card-header">
            <span className="gf-card-title">
              <ScrollText size={15} /> 九州编年日志（{logsDesc.length}）
            </span>
          </div>
          <div style={{ flex: 1, overflow: 'auto', padding: 10, display: 'flex', flexDirection: 'column', gap: 5 }}>
            {logsDesc.map((log, index) => (
              <div
                key={`${log.id}:${index}`}
                style={{
                  padding: '6px 9px',
                  borderRadius: 4,
                  background: 'rgba(17,16,14,0.62)',
                  borderLeft: `3px solid ${LOG_KIND_COLOR[log.kind] ?? 'var(--gold-dim)'}`,
                  fontSize: 12, flexWrap: 'wrap', alignItems: 'center',
                  display: 'flex',
                  gap: 8,
                }}
              >
                <span className="gf-mono" style={{ color: 'var(--text-muted)', flexShrink: 0 }}>
                  D{log.day}
                </span>
                <span style={{ color: LOG_KIND_COLOR[log.kind] ?? 'var(--text-primary)' }}>
                  {log.message}
                </span>
                <LogLinks game={game} log={log} />
              </div>
            ))}
          </div>
        </section>
      </div>
    </div>
  );
};
