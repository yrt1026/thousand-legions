import React, { useMemo } from 'react';
import { AlertTriangle, Calendar, Shield, Swords, X } from 'lucide-react';
import { BIOMES } from '../../data/mapConfigs';
import { TROOPS } from '../../data/troops';
import type { CityBattleSnapshot } from '../../types/combat';
import { TROOP_CATEGORY_META } from '../assets/AssetRegistry';

export interface LastBattleSnapshotModalProps {
  snapshot: CityBattleSnapshot;
  currentDay: number;
  onClose: () => void;
}

function fmt(n: number): string {
  return Math.max(0, Math.round(n)).toLocaleString('zh-CN');
}

function fmtCompact(n: number): string {
  const val = Math.max(0, Math.round(n));
  if (val >= 1000) return `${(val / 1000).toFixed(1)}k`;
  return String(val);
}

const OUTCOME_LABEL: Record<CityBattleSnapshot['outcome'], { text: string; color: string }> = {
  attacker_win: { text: '攻克城池', color: '#6fd1b1' },
  defender_win: { text: '攻城失利', color: '#e87872' },
  retreated: { text: '主动撤退', color: '#f0b84b' },
};

export const LastBattleSnapshotModal: React.FC<LastBattleSnapshotModalProps> = ({
  snapshot,
  currentDay,
  onClose,
}) => {
  const biome = BIOMES[snapshot.biome];
  const daysAgo = Math.max(0, currentDay - snapshot.recordedDay);
  const outcomeMeta = OUTCOME_LABEL[snapshot.outcome];

  const entranceTileMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const ent of snapshot.entrances) {
      for (const t of ent.tiles) {
        map.set(`${t.col},${t.row}`, ent.label);
      }
    }
    return map;
  }, [snapshot.entrances]);

  const monsterByPos = useMemo(() => {
    const map = new Map<string, CityBattleSnapshot['survivingDefenders'][number]>();
    for (const m of snapshot.survivingDefenders) {
      map.set(`${m.pos.col},${m.pos.row}`, m);
    }
    return map;
  }, [snapshot.survivingDefenders]);

  const cellSize = snapshot.cols >= 30 ? 18 : 24;

  return (
    <div
      className="gf-modal-backdrop"
      style={{ zIndex: 110 }}
      onClick={onClose}
    >
      <div
        className="gf-modal"
        style={{
          width: 980,
          maxWidth: '96vw',
          maxHeight: '92vh',
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* 标题栏 */}
        <div className="gf-card-header" style={{ padding: '11px 16px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <span className="gf-card-title">
              <Swords size={16} /> 【{snapshot.cityName}】末回合战场状态快照
            </span>
            <span
              style={{
                fontSize: 11,
                padding: '1px 7px',
                borderRadius: 3,
                background: 'rgba(200,162,83,0.14)',
                border: '1px solid rgba(200,162,83,0.4)',
                color: '#f2d388',
              }}
            >
              {snapshot.cols}×{snapshot.rows}
            </span>
            {biome && (
              <span
                style={{
                  fontSize: 11,
                  padding: '1px 7px',
                  borderRadius: 3,
                  border: `1px solid ${biome.colorHex}`,
                  color: '#e8dcc4',
                }}
              >
                {biome.name}
              </span>
            )}
            <span
              style={{
                fontSize: 11,
                padding: '1px 7px',
                borderRadius: 3,
                border: `1px solid ${outcomeMeta.color}`,
                color: outcomeMeta.color,
                fontWeight: 700,
              }}
            >
              {outcomeMeta.text}
            </span>
          </div>
          <button type="button" className="gf-btn gf-btn-sm" onClick={onClose}>
            <X size={14} />
          </button>
        </div>

        {/* 记录日期与 6% 每日恢复醒目提示条 */}
        <div
          style={{
            padding: '8px 16px',
            background: 'linear-gradient(90deg, rgba(200,140,42,0.2), rgba(166,44,43,0.12))',
            borderBottom: '1px solid rgba(200,162,83,0.32)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: 8,
            fontSize: 12,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, color: '#f5d98a', fontWeight: 700 }}>
            <Calendar size={14} />
            <span>
              记录于第 {snapshot.recordedDay} 游戏日（历经 {snapshot.totalRounds} 大回合 · 距今 {daysAgo} 日）
            </span>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, color: '#f2b872', fontSize: 11.5 }}>
            <AlertTriangle size={13} />
            <span>
              提示：野城战后残余守军每游戏日缓慢恢复 6% 兵力，再次派兵进入战场后本快照将刷新为最新末回合状态。
            </span>
          </div>
        </div>

        {/* 主体：左侧末回合网格阵型 + 右侧残余野怪清单 */}
        <div
          style={{
            flex: 1,
            minHeight: 0,
            display: 'grid',
            gridTemplateColumns: '1fr 300px',
            overflow: 'hidden',
          }}
        >
          {/* 左侧 24×16 / 32×22 末回合残敌网格 */}
          <div
            style={{
              padding: 14,
              overflow: 'auto',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'center',
              background: '#100f0d',
              gap: 10,
            }}
          >
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: `repeat(${snapshot.cols}, ${cellSize}px)`,
                gridTemplateRows: `repeat(${snapshot.rows}, ${cellSize}px)`,
                gap: 1,
                background: 'rgba(200,162,83,0.16)',
                padding: 2,
                border: '1px solid rgba(200,162,83,0.42)',
                borderRadius: 4,
              }}
            >
              {Array.from({ length: snapshot.rows }).map((_, r) =>
                Array.from({ length: snapshot.cols }).map((__, c) => {
                  const key = `${c},${r}`;
                  const monster = monsterByPos.get(key);
                  const entranceLabel = entranceTileMap.get(key);
                  const catMeta = monster ? TROOP_CATEGORY_META[monster.category] : null;
                  return (
                    <div
                      key={key}
                      title={
                        monster
                          ? `${monster.name} Lv.${monster.level} · ${TROOPS[monster.troopTypeId]?.name ?? monster.troopTypeId} · 残兵 ${fmt(monster.remainingCount)}/${fmt(monster.maxCount)} · 坐标(${c + 1},${r + 1})`
                          : entranceLabel
                            ? `进场路口：${entranceLabel} (${c + 1},${r + 1})`
                            : `(${c + 1},${r + 1})`
                      }
                      style={{
                        width: cellSize,
                        height: cellSize,
                        background: monster
                          ? 'linear-gradient(180deg, #5e2422, #311211)'
                          : entranceLabel
                            ? 'rgba(232,196,116,0.22)'
                            : '#171512',
                        border: monster
                          ? '1px solid #d96b64'
                          : entranceLabel
                            ? '1px dashed rgba(242,211,136,0.75)'
                            : 'none',
                        display: 'flex',
                        flexDirection: 'column',
                        alignItems: 'center',
                        justifyContent: 'center',
                        fontSize: snapshot.cols >= 30 ? 8 : 9,
                        lineHeight: 1,
                        color: '#ffe5d6',
                        overflow: 'hidden',
                        userSelect: 'none',
                      }}
                    >
                      {monster ? (
                        <>
                          <span style={{ fontWeight: 700, color: catMeta?.color ?? '#ffd5d0' }}>
                            {catMeta?.short ?? '怪'}
                            {monster.tier}
                          </span>
                          {cellSize >= 22 && (
                            <span style={{ fontSize: 7.5, color: '#f2d388', marginTop: 1 }}>
                              {fmtCompact(monster.remainingCount)}
                            </span>
                          )}
                        </>
                      ) : entranceLabel ? (
                        <span style={{ fontSize: 7.5, color: '#f5d98a' }}>口</span>
                      ) : null}
                    </div>
                  );
                }),
              )}
            </div>

            <div style={{ display: 'flex', gap: 14, fontSize: 11, color: '#a89a7e', flexWrap: 'wrap' }}>
              <span>
                <Shield size={11} style={{ verticalAlign: -1, marginRight: 3 }} />
                城防防御加成：+{snapshot.cityDefenseBonusPct}%
              </span>
              <span>
                方向进场口：{snapshot.entrances.map((e) => `${e.label}(${e.fromCityName})`).join(' / ')}
              </span>
            </div>
          </div>

          {/* 右侧残余野怪清单 */}
          <div
            style={{
              borderLeft: '1px solid rgba(200,162,83,0.28)',
              background: '#16130f',
              display: 'flex',
              flexDirection: 'column',
              overflow: 'hidden',
            }}
          >
            <div
              style={{
                padding: '10px 12px',
                borderBottom: '1px solid rgba(200,162,83,0.22)',
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                fontSize: 12,
              }}
            >
              <strong style={{ color: '#f2d388' }}>
                残余纯数值野怪 ({snapshot.survivingDefenders.length} 队)
              </strong>
              <span className="gf-mono" style={{ color: '#e87872', fontWeight: 700 }}>
                {fmt(snapshot.totalRemainingTroops)} 兵
              </span>
            </div>

            <div
              style={{
                flex: 1,
                overflowY: 'auto',
                padding: 10,
                display: 'flex',
                flexDirection: 'column',
                gap: 6,
              }}
            >
              {snapshot.survivingDefenders.length === 0 ? (
                <div style={{ textAlign: 'center', color: '#6fd1b1', padding: 24, fontSize: 12 }}>
                  末回合结束时城内守军已全部清空。
                </div>
              ) : (
                snapshot.survivingDefenders.map((m) => {
                  const troop = TROOPS[m.troopTypeId];
                  const pct = Math.min(100, (m.remainingCount / Math.max(1, m.maxCount)) * 100);
                  return (
                    <div
                      key={m.uid}
                      style={{
                        padding: '7px 9px',
                        borderRadius: 5,
                        background: 'rgba(26,22,18,0.9)',
                        border: '1px solid rgba(200,162,83,0.22)',
                        fontSize: 11.5,
                        display: 'flex',
                        flexDirection: 'column',
                        gap: 4,
                      }}
                    >
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                        <strong style={{ color: '#f3e1b9' }}>
                          {m.name} <span style={{ color: '#e2a856' }}>Lv.{m.level}</span>
                        </strong>
                        <span style={{ fontSize: 10.5, color: '#9c8f77' }}>
                          ({m.pos.col + 1},{m.pos.row + 1})
                        </span>
                      </div>
                      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11, color: '#cbbca0' }}>
                        <span>{troop?.name ?? m.troopTypeId} · 无技能</span>
                        <span className="gf-mono" style={{ color: '#f2d388' }}>
                          {fmt(m.remainingCount)} / {fmt(m.maxCount)}
                        </span>
                      </div>
                      <div style={{ height: 4, borderRadius: 2, background: 'rgba(255,255,255,0.08)', overflow: 'hidden' }}>
                        <div style={{ width: `${pct}%`, height: '100%', background: '#d95e57' }} />
                      </div>
                      <div style={{ fontSize: 10, color: '#8f8470' }}>
                        纯面板：勇 {m.stats.bravery} / 韧 {m.stats.toughness} / 敏 {m.stats.agility}
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
