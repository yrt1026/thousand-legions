import React, { useEffect, useState } from 'react';
import { Award, Film, Flag, ScrollText, Shield, Skull, Swords, Wheat, X } from 'lucide-react';
import type { BattleReportSummary } from '../../types/combat';
import { getCityNeighbors } from '../../engine/map';
import type { TrialReport } from '../../engine/economy/secretRealmEngine';
import { useGameStore } from '../../store/useGameStore';
import { useNav } from '../navigation';
import type { GameState } from '../../types/state';
import type { BattleRewards, DropLink, DropLinks } from '../../types/rewards';
import { useAssetUrl } from '../assets/AssetImage';
import { BG_ASSET_KEYS, TROOP_CATEGORY_META, UI_ASSET_KEYS } from '../assets/AssetRegistry';
import { BattleReplayViewer } from './BattleReplayViewer';

export interface BattleReportModalProps {
  report: BattleReportSummary;
  onClose: () => void;
}

function fmt(n: number): string {
  return Math.max(0, Math.round(n)).toLocaleString('zh-CN');
}

type LiveGame = GameState | null;

function Drop({ game, text, link }: { game: LiveGame; text: string; link?: DropLink }) {
  const { go } = useNav();
  if (!game || !link) return <>{text}</>;
  if (link.kind === 'equipment') {
    const { equipId } = link;
    const eq = game.equipment[equipId];
    if (!eq || eq.id !== equipId) return <span>{text}（已分解或不在本局，仅历史记录）</span>;
    const holder = eq.equippedByGeneralId && game.generals[eq.equippedByGeneralId];
    return <button type="button" className="gf-btn gf-btn-sm gf-btn-jade" data-equip-id={equipId}
      onClick={() => go({ panel: 'bag', tab: 'equipment', equipId })}>
      {text} · {holder ? `${holder.name}已穿` : '查看装备'}
    </button>;
  }
  if (link.kind === 'gems') {
    const { gemType, gemLevel } = link;
    const held = game.gems.some(g => g.type === gemType && g.level === gemLevel && g.count > 0);
    return held ? <button type="button" className="gf-btn gf-btn-sm"
      onClick={() => go({ panel: 'bag', tab: 'gems', gemType, gemLevel })}>{text}</button>
      : <span>{text}（背包暂无）</span>;
  }
  return <button type="button" className="gf-btn gf-btn-sm"
    onClick={() => go({ panel: 'bag', tab: 'items', item: link.item })}>{text}</button>;
}

function Drops({ game, list, links }: { game: LiveGame; list: string[]; links?: DropLinks }) {
  return <>{list.map((text, i) => <React.Fragment key={i}>
    {i > 0 && ' · '}<Drop game={game} text={text} link={links?.[i]} />
  </React.Fragment>)}{!links && <small>（旧战报，仅历史记录）</small>}</>;
}

function Participant({ game, id, name }: { game: LiveGame; id?: string; name: string }) {
  const { go } = useNav();
  if (!game || !id) return <>{name}</>;
  if (!game.generals[id] && !game.resting[id]) return <span>{name}（已离队）</span>;
  return <button type="button" className="gf-btn gf-btn-sm" onClick={() => go({ panel: 'generals', tab: 'equipment', generalId: id })}>
    {name}{game.resting[id] && ' · 休整'}
  </button>;
}

function ReportActions({ game, report }: { game: GameState; report: TrialReport }) {
  const { go } = useNav();
  const { cityId, secretRealmId: realmId, trialReward } = report;
  if (realmId) {
    const node = game.secretRealms[realmId];
    if (!node) return <span>试炼已失效</span>;
    return <>
      <button className="gf-btn gf-btn-jade" onClick={() => go({ panel: 'realms', realmId, report })}>
        {node.clearedCount ? '查看已通关试炼' : '返回试炼配队'}
      </button>
      {report.victory && node.trialGeneralId && <button className="gf-btn"
        onClick={() => go({ panel: 'generals', tab: 'collection', templateId: node.trialGeneralId })}>
        {trialReward ? trialReward.card ? '查看同名卡' : '查看招募资格' : '查看名将收藏'}
      </button>}
      {trialReward?.equipmentId && <Drop game={game} text="首通装备" link={{ kind: 'equipment', equipId: trialReward.equipmentId }} />}
    </>;
  }
  const city = game.cities[cityId];
  if (!city) return <span>战报城池已失效</span>;
  const owned = city.owner === 'player';
  const adjacent = getCityNeighbors(game.roads, cityId).some(id => game.cities[id]?.owner === 'player');
  return <>
    <button className="gf-btn" onClick={() => go({ panel: 'map', cityId })}>
      {owned ? '查看城池' : '定位城池'} · {city.name}
    </button>
    {!owned && (adjacent ? <button className="gf-btn gf-btn-jade"
      onClick={() => go({ panel: 'dispatch', cityId, mode: 'attack' })}>
      {game.activeBattles[cityId] ? '增援准备' : '再战准备'}
    </button> : <span>无相邻己方城，无法再战</span>)}
  </>;
}

function RewardLedger({ rewards, game }: { rewards: BattleRewards; game: LiveGame }) {
  const { go } = useNav();
  const { firstClear, generals, teams } = rewards;
  const defeated = teams.filter(t => t.defeated).length;
  const columns: React.CSSProperties = {
    display: 'grid', gridTemplateColumns: 'minmax(100px, 1fr) repeat(3, minmax(80px, 1fr)) minmax(145px, 1fr)',
    textAlign: 'right', alignItems: 'center', padding: '6px 0', gap: 10,
  };
  return (
    <section style={{ padding: '10px 14px', border: '1px solid rgba(200,162,83,.3)', borderRadius: 4, fontSize: 13 }}>
      {firstClear && (
        <div style={{ color: '#f2d388', marginBottom: 10, lineHeight: 1.7 }}>
          <strong>首破 T{rewards.tier}　</strong><Drops game={game} list={firstClear} links={rewards.firstClearLinks} />
        </div>
      )}
      <div style={{ overflowX: 'auto', fontVariantNumeric: 'tabular-nums' }}>
        <div style={{ ...columns, color: '#c8a253' }}>
          <strong style={{ textAlign: 'left' }}>武将</strong>
          <span>斩敌 K</span><span>有效伤害 D</span><span>战绩经验</span><span>溢出入池</span>
        </div>
        {generals.map(g => (
          <div key={g.generalId} style={{ ...columns, borderTop: '1px solid rgba(200,162,83,.13)' }}>
            <strong style={{ textAlign: 'left' }}><Participant game={game} id={g.generalId} name={g.name} /></strong><span>{fmt(g.kills)}</span><span>{fmt(g.damage)}</span>
            <span style={{ color: '#6fd1b1' }}>{fmt(g.exp)}</span><span>{fmt(g.overflow)}{game?.generals[g.generalId] && <button className="gf-btn gf-btn-sm"
              style={{ marginLeft: 5 }} onClick={() => go({ panel: 'generals', tab: 'cultivation', item: 'freeExp', generalId: g.generalId })}>
              自由经验
            </button>}</span>
          </div>
        ))}
      </div>
      <details open={teams.length <= 10 || defeated > 0} style={{ marginTop: 10 }}>
        <summary style={{ color: '#c8a253', cursor: 'pointer' }}>
          击破掉落 · {defeated}/{teams.length} 队　<span style={{ fontSize: 12 }}>开战兵力占比仅影响掉落概率</span>
        </summary>
        <ol style={{ margin: '8px 0 0', paddingLeft: 24, lineHeight: 1.8 }}>
          {teams.map(t => (
            <li key={t.uid} style={{ color: t.defeated ? '#e8dcc4' : '#ac9f85' }}>
              {t.name} · {t.initialCount}/{t.maxCount}（{Number((t.q * 100).toFixed(2))}%）　
              {!t.defeated ? '未击破' : t.drops.length
                ? <Drops game={game} list={t.drops} links={t.dropLinks} /> : '已击破，无掉落'}
            </li>
          ))}
        </ol>
      </details>
    </section>
  );
}

export const BattleReportModal: React.FC<BattleReportModalProps> = ({ report, onClose }) => {
  const game = useGameStore(s => s.game);
  const { active, label, backLabel } = useNav();
  useEffect(() => { if (active) label(`战报·${report.title}`); }, [active, label, report.title]);
  const [viewMode, setViewMode] = useState<'summary' | 'replay'>('summary');
  const luoyangBgUrl = useAssetUrl(BG_ASSET_KEYS.luoyangVictory);
  const frameGoldUrl = useAssetUrl(UI_ASSET_KEYS.panelFrameGold);
  const hasReplay = Boolean(report.replay && report.replay.frames.length > 0);
  const isLuoyangVictory = Boolean(
    report.victory && (report.replay?.isLuoyang || report.rewards?.tier === 10),
  );

  const attackerPermanentDead = Math.max(0, report.attackerLost - report.attackerWounded);
  const attackerRemain = Math.max(0, report.attackerInitial - report.attackerLost);
  const defenderRemain = Math.max(0, report.defenderInitial - report.defenderLost);
  const maxDamage = Math.max(1, ...report.unitStats.map((u) => u.damageDealt));
  const killRatePct =
    report.defenderInitial > 0
      ? Math.min(100, Math.round((report.defenderLost / report.defenderInitial) * 100))
      : 100;

  const isVictory = report.victory;

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 1200,
        background: 'rgba(8, 7, 6, 0.78)',
        backdropFilter: 'blur(4px)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: 20,
      }}
      role="dialog" aria-label="战报详情" onClick={onClose}
    >
      <div
        style={{
          width: viewMode === 'replay' ? 'min(1140px, 96vw)' : 'min(960px, 100%)',
          maxHeight: '92vh',
          display: 'flex',
          flexDirection: 'column',
          background: 'linear-gradient(180deg, #1b1712 0%, #12100d 100%)',
          border: '1px solid rgba(200, 162, 83, 0.65)',
          boxShadow: '0 24px 64px rgba(0, 0, 0, 0.85), inset 0 0 0 1px rgba(232, 220, 196, 0.08)',
          borderRadius: 6,
          color: '#e8dcc4',
          overflow: 'hidden',
          fontFamily: '"Noto Serif SC", "Songti SC", "STSong", Georgia, serif',
          transition: 'width 0.18s ease',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* 头部标题与胜负印章 */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 12,
            padding: '16px 22px', flexWrap: 'wrap',
            borderBottom: '1px solid rgba(200, 162, 83, 0.3)',
            background: isLuoyangVictory && luoyangBgUrl
              ? `linear-gradient(90deg, rgba(24,18,11,0.88) 0%, rgba(126,88,24,0.45) 55%, rgba(17,16,14,0.86) 100%), url("${luoyangBgUrl}") center/cover no-repeat`
              : isVictory
                ? frameGoldUrl
                  ? `linear-gradient(90deg, rgba(32,54,44,0.86) 0%, rgba(36,30,20,0.86) 60%, rgba(17,16,14,0.92) 100%), url("${frameGoldUrl}") center/cover no-repeat`
                  : 'linear-gradient(90deg, rgba(61,139,116,0.22) 0%, rgba(200,162,83,0.12) 50%, rgba(17,16,14,0.2) 100%)'
                : 'linear-gradient(90deg, rgba(166,44,43,0.26) 0%, rgba(200,162,83,0.08) 50%, rgba(17,16,14,0.2) 100%)',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 16 }}>
            <div
              style={{
                width: 54,
                height: 54,
                borderRadius: 6,
                border: `2px solid ${isVictory ? '#c8a253' : '#d94f4d'}`,
                background: isVictory ? 'rgba(61, 139, 116, 0.25)' : 'rgba(166, 44, 43, 0.35)',
                boxShadow: isVictory
                  ? '0 0 18px rgba(200, 162, 83, 0.35), inset 0 0 10px rgba(61,139,116,0.4)'
                  : '0 0 18px rgba(166, 44, 43, 0.45)',
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                justifyContent: 'center',
                transform: 'rotate(-5deg)',
                flexShrink: 0,
              }}
            >
              <span
                style={{
                  fontSize: 22,
                  fontWeight: 900,
                  lineHeight: 1,
                  color: isVictory ? '#f2d388' : '#ff7b78',
                  letterSpacing: 2,
                }}
              >
                {isVictory ? '胜' : '败'}
              </span>
              <span style={{ fontSize: 9, color: '#e8dcc4', opacity: 0.85, marginTop: 2 }}>
                {isVictory ? '大捷' : '失利'}
              </span>
            </div>
            <div>
              <div style={{ fontSize: 20, fontWeight: 700, color: '#f0dfbd', letterSpacing: 1 }}>
                {report.title}
              </div>
              <div
                style={{
                  fontSize: 12,
                  color: '#a89a7e',
                  marginTop: 4,
                  display: 'flex',
                  gap: 14,
                  flexWrap: 'wrap',
                }}
              >
                <span>战历：第 {report.day} 日</span>
                <span>总回合：{report.rounds} 回合</span>
                <span>
                  攻方 {report.attackerTeams} 队 <span style={{ color: '#c8a253' }}>VS</span> 守方{' '}
                  {report.defenderTeams} 队
                </span>
              </div>
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0 }}>
            {hasReplay && (
              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <button
                  type="button"
                  className={`gf-btn gf-btn-sm ${viewMode === 'summary' ? 'gf-btn-gold' : ''}`}
                  onClick={() => setViewMode('summary')}
                >
                  <ScrollText size={13} /> 战功总览
                </button>
                <button
                  type="button"
                  className={`gf-btn gf-btn-sm ${viewMode === 'replay' ? 'gf-btn-gold' : 'gf-btn-jade'}`}
                  onClick={() => setViewMode('replay')}
                >
                  <Film size={13} /> 逐回合回放（{report.replay!.frames.length}帧）
                </button>
              </div>
            )}
            <button
              type="button"
              onClick={onClose}
              style={{
                width: 34,
                height: 34,
                borderRadius: 4,
                border: '1px solid rgba(200,162,83,0.4)',
                background: 'rgba(17,16,14,0.75)',
                color: '#e8dcc4',
                cursor: 'pointer',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
              }}
              aria-label="关闭战报"
            >
              <X size={18} />
            </button>
          </div>
        </div>

        {/* 内容区：战功总览 或 逐回合棋盘回放 */}
        {viewMode === 'replay' && report.replay ? (
          <div style={{ flex: 1, minHeight: 0, padding: '14px 18px', overflow: 'auto' }}>
            <BattleReplayViewer replay={report.replay} title={report.title} />
          </div>
        ) : (
        <div
          style={{
            flex: 1,
            overflowY: 'auto',
            padding: '18px 22px',
            display: 'grid',
            gridAutoRows: 'max-content',
            gridTemplateColumns: 'minmax(0, 1fr)',
            gap: 16,
          }}
        >
          {/* 攻守兵力对比 */}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: 12 }}>
            <div
              style={{
                padding: '12px 14px',
                borderRadius: 4,
                border: '1px solid rgba(61, 139, 116, 0.45)',
                background: 'rgba(61, 139, 116, 0.08)',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
                <span
                  style={{
                    fontSize: 13,
                    fontWeight: 700,
                    color: '#6fd1b1',
                    display: 'flex',
                    alignItems: 'center',
                    gap: 6,
                  }}
                >
                  <Swords size={14} /> 攻方军团 · {report.attackerTeams} 队
                </span>
                <span style={{ fontSize: 12, color: '#c8a253' }}>余兵 {fmt(attackerRemain)}</span>
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 8, fontSize: 12 }}>
                <div>
                  <div style={{ color: '#8f836c', fontSize: 11 }}>参战</div>
                  <div style={{ fontWeight: 700, fontSize: 14 }}>{fmt(report.attackerInitial)}</div>
                </div>
                <div>
                  <div style={{ color: '#8f836c', fontSize: 11 }}>总损</div>
                  <div style={{ fontWeight: 700, fontSize: 14, color: '#e2a856' }}>{fmt(report.attackerLost)}</div>
                </div>
                <div>
                  <div style={{ color: '#8f836c', fontSize: 11 }}>伤兵救治</div>
                  <div style={{ fontWeight: 700, fontSize: 14, color: '#5cc09f' }}>{fmt(report.attackerWounded)}</div>
                </div>
                <div>
                  <div style={{ color: '#8f836c', fontSize: 11 }}>{report.secretRealmId ? '虚拟损兵' : '永久阵亡'}</div>
                  <div style={{ fontWeight: 700, fontSize: 14, color: '#d9615e' }}>{fmt(attackerPermanentDead)}</div>
                </div>
              </div>
            </div>

            <div
              style={{
                padding: '12px 14px',
                borderRadius: 4,
                border: '1px solid rgba(166, 44, 43, 0.5)',
                background: 'rgba(166, 44, 43, 0.09)',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
                <span
                  style={{
                    fontSize: 13,
                    fontWeight: 700,
                    color: '#e47a77',
                    display: 'flex',
                    alignItems: 'center',
                    gap: 6,
                  }}
                >
                  <Shield size={14} /> 守方军团 · {report.defenderTeams} 队
                </span>
                <span style={{ fontSize: 12, color: '#c8a253' }}>余兵 {fmt(defenderRemain)}</span>
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 8, fontSize: 12 }}>
                <div>
                  <div style={{ color: '#8f836c', fontSize: 11 }}>守军兵力</div>
                  <div style={{ fontWeight: 700, fontSize: 14 }}>{fmt(report.defenderInitial)}</div>
                </div>
                <div>
                  <div style={{ color: '#8f836c', fontSize: 11 }}>阵亡溃散</div>
                  <div style={{ fontWeight: 700, fontSize: 14, color: '#f2d388' }}>{fmt(report.defenderLost)}</div>
                </div>
                <div>
                  <div style={{ color: '#8f836c', fontSize: 11 }}>歼敌率</div>
                  <div style={{ fontWeight: 700, fontSize: 14, color: '#6fd1b1' }}>{killRatePct}%</div>
                </div>
              </div>
            </div>
          </div>

          {report.rewards && <RewardLedger game={game} rewards={report.rewards} />}
          {report.secretRealmId && <div style={{ color: '#6fd1b1', fontSize: 13 }}>演义试炼使用虚拟兵粮，不消耗真实兵力，不计战绩经验与击破掉落。</div>}

          {/* 战场关键指标条 */}
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))',
              gap: 10,
              padding: '10px 14px',
              borderRadius: 4,
              border: '1px solid rgba(200,162,83,0.28)',
              background: 'rgba(200,162,83,0.06)',
              fontSize: 12,
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <Award size={15} color="#c8a253" />
              <div>
                <div style={{ color: '#9c8f77', fontSize: 11 }}>战斗总回合</div>
                <div style={{ fontWeight: 700, color: '#f2d388' }}>{report.rounds} 回合</div>
              </div>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <Skull size={15} color="#e47a77" />
              <div>
                <div style={{ color: '#9c8f77', fontSize: 11 }}>交战规模</div>
                <div style={{ fontWeight: 700 }}>
                  {report.attackerTeams} 攻 / {report.defenderTeams} 守
                </div>
              </div>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <Wheat size={15} color={report.starvedCount > 0 ? '#e05651' : '#a89a7e'} />
              <div>
                <div style={{ color: '#9c8f77', fontSize: 11 }}>断粮队次</div>
                <div
                  style={{
                    fontWeight: 700,
                    color: report.starvedCount > 0 ? '#ff7b78' : '#d8cbb2',
                  }}
                >
                  {report.starvedCount} 队
                </div>
              </div>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <Flag size={15} color={report.retreatedCount > 0 ? '#e2a856' : '#a89a7e'} />
              <div>
                <div style={{ color: '#9c8f77', fontSize: 11 }}>撤退队次</div>
                <div
                  style={{
                    fontWeight: 700,
                    color: report.retreatedCount > 0 ? '#f0b26a' : '#d8cbb2',
                  }}
                >
                  {report.retreatedCount} 队
                </div>
              </div>
            </div>
          </div>

          {/* 关键亮点摘要 */}
          {report.highlights.length > 0 && (
            <div
              style={{
                padding: '10px 14px',
                borderRadius: 4,
                border: '1px solid rgba(200,162,83,0.22)',
                background: 'rgba(17,16,14,0.6)',
              }}
            >
              <div
                style={{
                  fontSize: 12,
                  fontWeight: 700,
                  color: '#c8a253',
                  marginBottom: 6,
                  letterSpacing: 1,
                }}
              >
                战况要略
              </div>
              <ul
                style={{
                  margin: 0,
                  paddingLeft: 18,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 4,
                  fontSize: 12,
                  color: '#d8cbb2',
                }}
              >
                {report.highlights.map((line, i) => (
                  <li key={i}>{line}</li>
                ))}
              </ul>
            </div>
          )}

          {/* 各部队战功明细表 */}
          <div
            style={{
              borderRadius: 4,
              border: '1px solid rgba(200,162,83,0.26)',
              overflow: 'hidden',
              background: 'rgba(17,16,14,0.55)',
            }}
          >
            <div
              style={{
                padding: '8px 14px',
                borderBottom: '1px solid rgba(200,162,83,0.2)',
                fontSize: 12,
                fontWeight: 700,
                color: '#c8a253',
                background: 'rgba(200,162,83,0.08)',
                letterSpacing: 1,
              }}
            >
              多部队战功明细（共 {report.unitStats.length} 队）
            </div>
            <div style={{ overflowX: 'auto' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }}>
                <thead>
                  <tr
                    style={{
                      color: '#9c8f77',
                      borderBottom: '1px solid rgba(200,162,83,0.16)',
                      textAlign: 'left',
                    }}
                  >
                    <th style={{ padding: '8px 12px', fontWeight: 600 }}>部队名称</th>
                    <th style={{ padding: '8px 8px', fontWeight: 600 }}>阵营</th>
                    <th style={{ padding: '8px 8px', fontWeight: 600 }}>兵种</th>
                    <th style={{ padding: '8px 8px', fontWeight: 600, textAlign: 'right' }}>初/余兵力</th>
                    <th style={{ padding: '8px 10px', fontWeight: 600, width: 170 }}>输出伤害</th>
                    <th style={{ padding: '8px 8px', fontWeight: 600, textAlign: 'right' }}>承伤</th>
                    <th style={{ padding: '8px 8px', fontWeight: 600, textAlign: 'right' }}>斩敌</th>
                    <th style={{ padding: '8px 12px', fontWeight: 600, textAlign: 'center' }}>状态</th>
                  </tr>
                </thead>
                <tbody>
                  {report.unitStats.map((u) => {
                    const isAtk = u.side === 'attacker';
                    const dmgPct = Math.min(100, (u.damageDealt / maxDamage) * 100);
                    const catMeta = TROOP_CATEGORY_META[u.category];
                    return (
                      <tr
                        key={u.uid}
                        style={{
                          borderBottom: '1px solid rgba(200,162,83,0.09)',
                          background: isAtk ? 'rgba(61,139,116,0.04)' : 'rgba(166,44,43,0.04)',
                        }}
                      >
                        <td style={{ padding: '8px 12px', fontWeight: 600, color: '#e8dcc4' }}>
                          {isAtk ? <Participant game={game} id={report.participants?.[u.uid]} name={u.name} /> : u.name}
                        </td>
                        <td style={{ padding: '8px 8px' }}>
                          <span
                            style={{
                              padding: '1px 6px',
                              borderRadius: 3,
                              fontSize: 11,
                              color: isAtk ? '#6fd1b1' : '#e47a77',
                              border: `1px solid ${isAtk ? 'rgba(61,139,116,0.5)' : 'rgba(166,44,43,0.5)'}`,
                            }}
                          >
                            {isAtk ? '攻方' : '守方'}
                          </span>
                        </td>
                        <td style={{ padding: '8px 8px', color: catMeta?.color ?? '#c8a253' }}>
                          {catMeta?.short ?? u.category}
                          {u.tier > 0 ? `·T${u.tier}` : ''}
                        </td>
                        <td style={{ padding: '8px 8px', textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>
                          <span style={{ color: '#a89a7e' }}>{fmt(u.initialCount)}</span>
                          <span style={{ margin: '0 4px', color: '#6b6150' }}>/</span>
                          <span style={{ color: u.remainingCount > 0 ? '#e8dcc4' : '#d9615e' }}>
                            {fmt(u.remainingCount)}
                          </span>
                        </td>
                        <td style={{ padding: '8px 10px' }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                            <div
                              style={{
                                flex: 1,
                                height: 6,
                                borderRadius: 3,
                                background: 'rgba(255,255,255,0.07)',
                                overflow: 'hidden',
                              }}
                            >
                              <div
                                style={{
                                  width: `${dmgPct}%`,
                                  height: '100%',
                                  background: isAtk
                                    ? 'linear-gradient(90deg, #3d8b74, #c8a253)'
                                    : 'linear-gradient(90deg, #a62c2b, #d49b3e)',
                                }}
                              />
                            </div>
                            <span style={{ width: 56, textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>
                              {fmt(u.damageDealt)}
                            </span>
                          </div>
                        </td>
                        <td
                          style={{
                            padding: '8px 8px',
                            textAlign: 'right',
                            fontVariantNumeric: 'tabular-nums',
                            color: '#b8aa92',
                          }}
                        >
                          {fmt(u.damageTaken)}
                        </td>
                        <td
                          style={{
                            padding: '8px 8px',
                            textAlign: 'right',
                            fontVariantNumeric: 'tabular-nums',
                            color: '#f2d388',
                            fontWeight: 700,
                          }}
                        >
                          {fmt(u.kills)}
                        </td>
                        <td style={{ padding: '8px 12px', textAlign: 'center' }}>
                          <div style={{ display: 'flex', justifyContent: 'center', gap: 4, flexWrap: 'wrap' }}>
                            {u.starved && (
                              <span
                                style={{
                                  fontSize: 10,
                                  padding: '1px 5px',
                                  borderRadius: 3,
                                  background: 'rgba(184, 54, 48, 0.35)',
                                  border: '1px solid #d94f4d',
                                  color: '#ffaba8',
                                }}
                              >
                                断粮
                              </span>
                            )}
                            {u.retreated && (
                              <span
                                style={{
                                  fontSize: 10,
                                  padding: '1px 5px',
                                  borderRadius: 3,
                                  background: 'rgba(200, 148, 52, 0.28)',
                                  border: '1px solid #d49b3e',
                                  color: '#f5d284',
                                }}
                              >
                                撤退
                              </span>
                            )}
                            {!u.starved && !u.retreated && (
                              <span style={{ fontSize: 10, color: u.remainingCount > 0 ? '#6fd1b1' : '#8f836c' }}>
                                {u.remainingCount > 0 ? '存续' : '溃灭'}
                              </span>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </div>
        )}

        {/* 底部按钮 */}
        <div
          style={{
            padding: '12px 22px',
            borderTop: '1px solid rgba(200,162,83,0.28)',
            background: '#14110e',
            display: 'flex',
            justifyContent: 'flex-end', alignItems: 'center', gap: 10, flexWrap: 'wrap', fontSize: 12,
          }}
        >
          {game && viewMode === 'summary' && <ReportActions game={game} report={report} />}
          <button
            type="button"
            onClick={onClose}
            style={{
              padding: '8px 24px',
              borderRadius: 4,
              border: '1px solid #c8a253',
              background: 'linear-gradient(180deg, rgba(200,162,83,0.28) 0%, rgba(138,104,40,0.38) 100%)',
              color: '#f5e6c4',
              fontSize: 13,
              fontWeight: 700,
              letterSpacing: 2,
              cursor: 'pointer',
            }}
          >
            {backLabel ? `返回${backLabel}` : '收拢军报'}
          </button>
        </div>
      </div>
    </div>
  );
};
