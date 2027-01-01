import React, { useEffect, useState } from 'react';
import { getCityNeighbors } from '../../engine/map/pathfinding';
import { useNav } from '../navigation';
import './CourtAndCityPanel.css';
import {
  Flame,
  Hammer,
  Lock,
  Shield,
  Sparkles,
  Swords,
  Unlock,
  Waves,
  Wind,
} from 'lucide-react';
import {
  HEADQUARTERS_CAMP_LIST,
  HEADQUARTERS_TECH_LIST,
  getHeadquartersCampUpgradeCost,
  getHeadquartersTechUpgradeCost,
} from '../../data';
import { calculateMerit, computeEmpireModifiers } from '../../engine/economy';
import type { HeadquartersCampConfig, HeadquartersCampId, HeadquartersTechConfig } from '../../types/config';
import { useGameStore } from '../../store/useGameStore';

const CAMP_VISUAL: Record<
  HeadquartersCampId,
  { color: string; bg: string; icon: React.ComponentType<{ size?: number; color?: string }>; role: string }
> = {
  earth: {
    color: '#c8a253',
    bg: 'rgba(200,162,83,0.12)',
    icon: Shield,
    role: '木材 / 铁矿 / 铜钱 吞吐',
  },
  fire: {
    color: '#e06c66',
    bg: 'rgba(224,108,102,0.12)',
    icon: Flame,
    role: '铁矿 / 铜钱 吞吐',
  },
  wind: {
    color: '#6ca8e6',
    bg: 'rgba(108,168,230,0.12)',
    icon: Wind,
    role: '粮食 / 铜钱 吞吐',
  },
  water: {
    color: '#58b89b',
    bg: 'rgba(88,184,155,0.12)',
    icon: Waves,
    role: '粮食 / 木材 吞吐',
  },
};

function formatCampEffect(camp: HeadquartersCampConfig, level: number): string {
  const p = camp.perLevel;
  const parts: string[] = [];
  if (p.defPct) parts.push(`全军防御 +${(p.defPct * level).toFixed(0)}%`);
  if (p.infantryHpPct) parts.push(`步兵气血 +${(p.infantryHpPct * level).toFixed(1)}%`);
  if (p.atkPct) parts.push(`全军攻击 +${(p.atkPct * level).toFixed(0)}%`);
  if (p.critPierceFlatPct) parts.push(`暴击/破击 +${(p.critPierceFlatPct * level).toFixed(1)}%`);
  if (p.marchSpeedPct) parts.push(`行军速度 +${(p.marchSpeedPct * level).toFixed(1)}%`);
  if (p.agilityFlat) parts.push(`全军敏捷 +${(p.agilityFlat * level).toFixed(1)}`);
  if (p.woundedRatePct) parts.push(`伤兵转化 +${(p.woundedRatePct * level).toFixed(0)}%`);
  if (p.battleGrainReducePct) parts.push(`战场耗粮 -${(p.battleGrainReducePct * level).toFixed(1)}%`);
  if (p.recruitPointProdPct) parts.push(`征兵点产出 +${(p.recruitPointProdPct * level).toFixed(0)}%`);
  return parts.join(' · ') || '尚未建设';
}

function formatTechEffect(tech: HeadquartersTechConfig, level: number): string {
  const p = tech.perLevel;
  if (p.physAtkPct) return `全军物攻 +${(p.physAtkPct * level).toFixed(0)}%（满级 +${p.physAtkPct * tech.maxLevel}%）`;
  if (p.strategyDmgPct) return `谋略技伤 +${(p.strategyDmgPct * level).toFixed(0)}%（满级 +${p.strategyDmgPct * tech.maxLevel}%）`;
  if (p.ignoreDefPct) return `无视防御 +${(p.ignoreDefPct * level).toFixed(1)}%（满级 +${(p.ignoreDefPct * tech.maxLevel).toFixed(0)}%）`;
  if (p.physReducePct) return `受物伤 -${(p.physReducePct * level).toFixed(1)}%（满级 -${(p.physReducePct * tech.maxLevel).toFixed(0)}%）`;
  if (p.strategyReducePct) return `受谋伤 -${(p.strategyReducePct * level).toFixed(1)}%（满级 -${(p.strategyReducePct * tech.maxLevel).toFixed(0)}%）`;
  if (p.dodgeCounterPct) return `闪避/反击 +${(p.dodgeCounterPct * level).toFixed(1)}%（满级 +${(p.dodgeCounterPct * tech.maxLevel).toFixed(0)}%）`;
  if (p.maxGrainTurnsFlat) {
    return `最大携粮回合 ${25 + p.maxGrainTurnsFlat * level} 回合（满级 35 回合）`;
  }
  if (p.convoyEfficiencyPct) return `城际运粮效率 +${(p.convoyEfficiencyPct * level).toFixed(0)}%（满级 +${p.convoyEfficiencyPct * tech.maxLevel}%）`;
  if (p.maxTroopsPct) return `全将带兵上限 +${(p.maxTroopsPct * level).toFixed(1)}%（满级 +${(p.maxTroopsPct * tech.maxLevel).toFixed(0)}%）`;
  return tech.description;
}

const TECH_GROUPS: Array<{
  id: 'attack' | 'defense' | 'general';
  label: string;
  color: string;
}> = [
  { id: 'attack', label: '攻击系技法（破敌攻坚）', color: '#e06c66' },
  { id: 'defense', label: '防御系技法（固守减伤）', color: '#63b88d' },
  { id: 'general', label: '通用后勤技法（携粮 / 运粮 / 统兵）', color: '#f2cf7e' },
];

export const HeadquartersPanel: React.FC = () => {
  const game = useGameStore((s) => s.game);
  const dispatchCommand = useGameStore((s) => s.dispatchCommand);

  const { route, go, label, active } = useNav();
  const [tech, setTech] = useState(route.tab === 'tech');
  useEffect(() => { if (active) label(tech ? '军府·技法所' : '军府·四大营'); }, [active, label, tech]);
  if (!game) return null;

  const mods = computeEmpireModifiers(game);
  const hq = game.headquarters;
  const unlocked = Boolean(hq?.unlocked);
  const totalMerit = calculateMerit(game);
  const targets = unlocked ? [] : Object.values(game.cities).filter(city => city.kind === 'inner' && city.owner === 'neutral'
    && getCityNeighbors(game.roads, city.id).some(id => game.cities[id]?.owner === 'player'));

  return (
    <div className="gf-panel dynasty-hq">
      {/* 顶部大本营军府总览栏 */}
      <div
        className="gf-card"
        style={{
          padding: '10px 14px',
          display: 'flex',
          flexDirection: 'column',
          gap: 8,
          flexShrink: 0,
          borderColor: unlocked ? 'rgba(200,162,83,0.55)' : 'rgba(184,58,54,0.55)',
        }}
      >
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: 10,
          }}
        >
          <div className="dynasty-line">
            <span className="gf-card-title" style={{ fontSize: 16 }}>
              {unlocked ? <Unlock size={16} color="var(--jade-bright)" /> : <Lock size={16} color="var(--crimson-bright)" />}
              国都大本营军府（四大强化营 · 技法所）
            </span>
            <span className={`gf-badge ${unlocked ? 'gf-badge-jade' : 'gf-badge-crimson'}`}>
              {unlocked ? '已开启 · 全局生效' : '未开启 · 预览模式'}
            </span>
            {mods.campsCostReducePct > 0 && (
              <span className="gf-badge gf-badge-gold">邺城词缀：四大营耗材 -{mods.campsCostReducePct}%</span>
            )}
            {mods.windCampCostReducePct > 0 && (
              <span className="gf-badge gf-badge-sky">幽天命：疾风营耗材 -{mods.windCampCostReducePct}%</span>
            )}
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', fontSize: 12 }}>
            <span className="gf-badge gf-badge-gold">
              累计军功分：<strong className="gf-mono">{game.militaryScore.toLocaleString()}</strong>
            </span>
            <span style={{ fontSize: 11, color: 'var(--jade-bright)' }}>
              研习技法不扣军功 · 铜钱 {Math.floor(game.resources.copper).toLocaleString()}
              <button className="gf-btn gf-btn-sm" onClick={() => go({ panel: 'court', tab: 'nobility' })}>爵位功勋 {totalMerit.toLocaleString()}</button>
            </span>
          </div>
        </div>

        {!unlocked ? (
          <div
            style={{
              padding: '8px 11px',
              borderRadius: 6,
              background: 'rgba(184,58,54,0.14)',
              border: '1px solid rgba(184,58,54,0.45)',
              fontSize: 12,
              color: '#f5b5b2',
            }}
          >
            <strong>开启条件：</strong>攻克首座关内城后自动开启国都大本营军府。下方可预先浏览四大营与 9 项军团技法。
            <div className="dynasty-line">
              {targets.map(c => <span key={c.id}>
                <button className="gf-btn gf-btn-sm" onClick={() => go({ panel: 'map', cityId: c.id })}>定位{c.name}</button>
                <button className="gf-btn gf-btn-sm gf-btn-gold" onClick={() => go({ panel: 'dispatch', mode: 'attack', cityId: c.id })}>
                  {game.activeBattles[c.id] ? '增援准备' : '攻城准备'} · {c.name}
                </button>
              </span>)}
              {!targets.length && <span>暂无相邻可攻的关内城</span>}
            </div>
          </div>
        ) : (
          <div
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              gap: 8,
              fontSize: 11.5,
              color: 'var(--text-secondary)',
            }}
          >
            <span className="gf-badge">全军攻 +{mods.campAtkPct}% / 防 +{mods.campDefPct}%</span>
            <span className="gf-badge">步兵血 +{mods.campInfantryHpPct.toFixed(1)}%</span>
            <span className="gf-badge">暴击/破击 +{mods.campCritPierceFlatPct.toFixed(1)}%</span>
            <span className="gf-badge">行军 +{mods.campMarchSpeedPct.toFixed(1)}% · 敏捷 +{mods.campAgilityFlat.toFixed(1)}</span>
            <span className="gf-badge">伤兵 +{mods.campWoundedRatePct}% · 征兵点 +{mods.recruitPointProdPct.toFixed(0)}%</span>
            <span className="gf-badge gf-badge-gold">
              最大携粮上限 {mods.maxCarriedGrainTurns} 回合 · 运粮效率 +{mods.convoySpeedPct}% · 统兵 +{mods.hqMaxTroopsPct.toFixed(1)}%
            </span>
          </div>
        )}
      </div>

      <nav className="dynasty-line" aria-label="军府分区">
        <button className="gf-btn" aria-pressed={!tech} onClick={() => setTech(false)}>四大营</button>
        <button className="gf-btn" aria-pressed={tech} onClick={() => setTech(true)}>技法所</button>
      </nav>
      <div className="dynasty-hq-body">
        {/* 四大营 */}
        <div
          className="gf-card"
          style={{
            display: tech ? 'none' : 'flex',
            flexDirection: 'column',
          }}
        >
          <div className="gf-card-header">
            <span className="gf-card-title">
              <Hammer size={15} /> 四大强化营（Lv.1 ~ Lv.20 · 本局全军生效）
            </span>
            <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>
              粮 {Math.floor(game.resources.food).toLocaleString()} · 木 {Math.floor(game.resources.wood).toLocaleString()} ·
              铁 {Math.floor(game.resources.iron).toLocaleString()} · 铜 {Math.floor(game.resources.copper).toLocaleString()}
            </span>
          </div>

          <div
            style={{
              flex: 1,
              overflow: 'auto',
              padding: 12,
              display: 'flex',
              flexDirection: 'column',
              gap: 10,
            }}
          >
            {HEADQUARTERS_CAMP_LIST.map((camp) => {
              const vis = CAMP_VISUAL[camp.id];
              const Icon = vis.icon;
              const lv = hq?.camps[camp.id] ?? 0;
              const isMax = lv >= camp.maxLevel;
              const nextLv = Math.min(camp.maxLevel, lv + 1);
              const totalReducePct = Math.min(
                60,
                Math.max(
                  0,
                  mods.campsCostReducePct + (camp.id === 'wind' ? mods.windCampCostReducePct : 0),
                ),
              );
              const discountMult = 1 - totalReducePct / 100;
              const rawCost = getHeadquartersCampUpgradeCost(camp.id, nextLv);
              const cost = {
                food: Math.round(rawCost.food * discountMult),
                wood: Math.round(rawCost.wood * discountMult),
                iron: Math.round(rawCost.iron * discountMult),
                copper: Math.round(rawCost.copper * discountMult),
              };
              const affordable =
                game.resources.food >= cost.food &&
                game.resources.wood >= cost.wood &&
                game.resources.iron >= cost.iron &&
                game.resources.copper >= cost.copper;
              const pct = Math.round((lv / camp.maxLevel) * 100);

              return (
                <div
                  key={camp.id}
                  style={{
                    padding: 12,
                    borderRadius: 8,
                    border: `1px solid ${lv > 0 ? vis.color : 'rgba(122,96,46,0.35)'}`,
                    background: `linear-gradient(135deg, ${vis.bg}, rgba(20,18,14,0.9))`,
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 8,
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      <Icon size={18} color={vis.color} />
                      <strong className="gf-serif" style={{ fontSize: 16, color: vis.color }}>
                        {camp.name}
                      </strong>
                      <span className="gf-badge gf-badge-gold">
                        Lv.{lv} / {camp.maxLevel}
                      </span>
                      <span style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>{vis.role}</span>
                    </div>

                    {isMax ? (
                      <span className="gf-badge gf-badge-jade">已满级</span>
                    ) : (
                      <button
                        className="gf-btn gf-btn-sm gf-btn-gold"
                        disabled={!unlocked || !affordable}
                        onClick={() =>
                          dispatchCommand(
                            { type: 'UPGRADE_HQ_CAMP', campId: camp.id },
                            `【${camp.name}】扩建至 Lv.${nextLv}！`,
                          )
                        }
                      >
                        {unlocked && !affordable ? '资源不足' : `扩建 Lv.${nextLv}`}
                      </button>
                    )}
                  </div>

                  <div className="gf-progress" style={{ height: 6 }}>
                    <div
                      className="gf-progress-fill"
                      style={{ width: `${pct}%`, background: vis.color }}
                    />
                  </div>

                  <div style={{ fontSize: 11.5, color: 'var(--text-secondary)', lineHeight: 1.5 }}>
                    <div>
                      当前增益：
                      <strong style={{ color: 'var(--text-primary)' }}>
                        {lv > 0 ? formatCampEffect(camp, lv) : '未建设（0 级）'}
                      </strong>
                    </div>
                    {!isMax && (
                      <div>
                        下级预览：
                        <strong style={{ color: 'var(--jade-bright)' }}>
                          {formatCampEffect(camp, nextLv)}
                        </strong>
                      </div>
                    )}
                  </div>

                  {!isMax && (
                    <div
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        flexWrap: 'wrap',
                        gap: 6,
                        fontSize: 11,
                        paddingTop: 6,
                        borderTop: '1px solid rgba(122,96,46,0.22)',
                      }}
                    >
                      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                        {cost.food > 0 && (
                          <span style={{ color: game.resources.food >= cost.food ? 'var(--text-primary)' : 'var(--crimson-bright)' }}>
                            粮 {cost.food.toLocaleString()}
                          </span>
                        )}
                        {cost.wood > 0 && (
                          <span style={{ color: game.resources.wood >= cost.wood ? 'var(--text-primary)' : 'var(--crimson-bright)' }}>
                            木 {cost.wood.toLocaleString()}
                          </span>
                        )}
                        {cost.iron > 0 && (
                          <span style={{ color: game.resources.iron >= cost.iron ? 'var(--text-primary)' : 'var(--crimson-bright)' }}>
                            铁 {cost.iron.toLocaleString()}
                          </span>
                        )}
                        {cost.copper > 0 && (
                          <span style={{ color: game.resources.copper >= cost.copper ? 'var(--text-primary)' : 'var(--crimson-bright)' }}>
                            铜 {cost.copper.toLocaleString()}
                          </span>
                        )}
                      </div>
                      {totalReducePct > 0 && (
                        <span className="gf-badge gf-badge-jade" style={{ fontSize: 10 }}>
                          已享折扣 -{totalReducePct}%
                        </span>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>

        {/* 技法所 */}
        <div
          className="gf-card"
          style={{
            display: tech ? 'flex' : 'none',
            flexDirection: 'column',
          }}
        >
          <div className="gf-card-header">
            <span className="gf-card-title">
              <Swords size={15} /> 军府技法所（9 项高级技法 · Lv.1 ~ Lv.10）
            </span>
            <span className="gf-badge gf-badge-purple">
              <Sparkles size={11} /> 军功达标，仅耗铜钱
            </span>
          </div>

          <div
            style={{
              flex: 1,
              overflow: 'auto',
              padding: 12,
              display: 'flex',
              flexDirection: 'column',
              gap: 12,
            }}
          >
            {TECH_GROUPS.map((grp) => {
              const items = HEADQUARTERS_TECH_LIST.filter((t) => t.group === grp.id);
              return (
                <div key={grp.id} style={{ display: 'flex', flexDirection: 'column', gap: 7 }}>
                  <div
                    style={{
                      fontSize: 12,
                      fontWeight: 700,
                      color: grp.color,
                      borderBottom: `1px solid ${grp.color}44`,
                      paddingBottom: 4,
                    }}
                  >
                    {grp.label}
                  </div>
                  {items.map((tech) => {
                    const lv = hq?.techniques[tech.id] ?? 0;
                    const isMax = lv >= tech.maxLevel;
                    const nextLv = Math.min(tech.maxLevel, lv + 1);
                    const cost = getHeadquartersTechUpgradeCost(tech.id, nextLv);
                    const hasMerit = game.militaryScore >= cost.merit;
                    const hasCopper = game.resources.copper >= cost.copper;
                    const isStoreGrain = tech.id === 'store_grain';

                    return (
                      <div
                        key={tech.id}
                        style={{
                          padding: '9px 11px',
                          borderRadius: 6,
                          border: `1px solid ${isStoreGrain ? 'rgba(242,207,126,0.55)' : 'rgba(122,96,46,0.35)'}`,
                          background: isStoreGrain
                            ? 'rgba(200,162,83,0.1)'
                            : 'rgba(28,25,20,0.82)',
                          display: 'flex',
                          justifyContent: 'space-between',
                          alignItems: 'center',
                          gap: 10,
                        }}
                      >
                        <div style={{ minWidth: 0, flex: 1 }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                            <strong style={{ fontSize: 13, color: 'var(--text-primary)' }}>
                              {tech.name}
                            </strong>
                            <span className="gf-badge gf-badge-purple">
                              Lv.{lv} / {tech.maxLevel}
                            </span>
                            {isStoreGrain && (
                              <span className="gf-badge gf-badge-gold" style={{ fontSize: 9.5 }}>
                                25→35 回合携粮核心
                              </span>
                            )}
                          </div>
                          <div style={{ fontSize: 11.5, color: 'var(--jade-bright)', marginTop: 3 }}>
                            {formatTechEffect(tech, lv)}
                          </div>
                          {!isMax && (
                            <div style={{ fontSize: 10.5, color: 'var(--text-secondary)', marginTop: 3 }}>
                              下级：
                              <span style={{ color: hasMerit ? 'var(--gold-bright)' : 'var(--crimson-bright)' }}>
                                累计军功 ≥ {cost.merit.toLocaleString()}
                              </span>
                              {' · '}
                              <span style={{ color: hasCopper ? 'var(--text-primary)' : 'var(--crimson-bright)' }}>
                                耗铜 {cost.copper.toLocaleString()}
                              </span>
                            </div>
                          )}
                        </div>

                        {isMax ? (
                          <span className="gf-badge gf-badge-jade">已圆满</span>
                        ) : (
                          <button
                            className="gf-btn gf-btn-sm gf-btn-gold"
                            disabled={!unlocked || !hasMerit || !hasCopper}
                            onClick={() =>
                              dispatchCommand(
                                { type: 'UPGRADE_HQ_TECH', techId: tech.id },
                                `【${tech.name}】研习至 Lv.${nextLv}！`,
                              )
                            }
                          >
                            {unlocked && !hasMerit ? '军功不足' : unlocked && !hasCopper ? '铜钱不足' : `研习 Lv.${nextLv}`}
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
};
