import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Pause,
  Play,
  Shield,
  SkipBack,
  SkipForward,
  Sparkles,
  Swords,
} from 'lucide-react';
import type {
  BattleEntranceZone,
  BattleReplayEvent,
  BattleReplayUnitToken,
  BattleReportReplayData,
} from '../../types/combat';
import {
  getGeneralPortraitKey,
  getSkillVfxKey,
  TROOP_CATEGORY_META,
  VFX_ASSET_KEYS,
} from '../assets/AssetRegistry';
import { getCanvasAssetImage } from '../assets/CanvasImageCache';

export interface BattleReplayViewerProps {
  replay: BattleReportReplayData;
  title: string;
}

type ReplaySpeed = 1 | 2 | 4 | 8;

const REPLAY_SPEED_MS: Record<ReplaySpeed, number> = {
  1: 900,
  2: 450,
  4: 220,
  8: 110,
};

const ACTION_COLOR: Record<BattleReplayEvent['action'], string> = {
  enter: '#f5d284',
  move: '#8f8470',
  attack: '#d8cbb2',
  skill: '#ffd670',
  counter: '#e2a856',
  dodge: '#88e3ff',
  dot: '#ff9659',
  heal: '#6fd1b1',
  buff: '#7ad3c2',
  stun: '#d4a6ff',
  starve: '#ff6f69',
  destroy: '#ff524c',
  retreat: '#f0b26a',
};

function fmt(n: number): string {
  return Math.max(0, Math.round(n)).toLocaleString('zh-CN');
}

function fmtCompact(n: number): string {
  const val = Math.max(0, Math.round(n));
  if (val >= 1000) return `${(val / 1000).toFixed(1)}k`;
  return String(val);
}

function drawEntranceZone(
  ctx: CanvasRenderingContext2D,
  ent: BattleEntranceZone,
  ox: number,
  oy: number,
  cellW: number,
  cellH: number,
): void {
  if (ent.tiles.length === 0) return;
  let minC = Infinity;
  let maxC = -Infinity;
  let minR = Infinity;
  let maxR = -Infinity;
  for (const t of ent.tiles) {
    if (t.col < minC) minC = t.col;
    if (t.col > maxC) maxC = t.col;
    if (t.row < minR) minR = t.row;
    if (t.row > maxR) maxR = t.row;
  }
  const rx = ox + minC * cellW + 1;
  const ry = oy + minR * cellH + 1;
  const rw = (maxC - minC + 1) * cellW - 2;
  const rh = (maxR - minR + 1) * cellH - 2;

  ctx.save();
  ctx.fillStyle = 'rgba(232, 196, 116, 0.14)';
  ctx.fillRect(rx, ry, rw, rh);
  ctx.strokeStyle = 'rgba(242, 211, 136, 0.8)';
  ctx.lineWidth = 1.4;
  ctx.setLineDash([4, 3]);
  ctx.strokeRect(rx, ry, rw, rh);
  ctx.setLineDash([]);

  ctx.font = 'bold 9.5px "Noto Serif SC", system-ui, sans-serif';
  ctx.fillStyle = '#f5d98a';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(ent.label, rx + rw / 2, ry + rh / 2);
  ctx.restore();
}

export const BattleReplayViewer: React.FC<BattleReplayViewerProps> = ({ replay, title }) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const [frameIdx, setFrameIdx] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState<ReplaySpeed>(1);
  const [selectedUid, setSelectedUid] = useState<string | null>(null);
  const [size, setSize] = useState<{ w: number; h: number }>({ w: 680, h: 430 });
  const [assetTick, setAssetTick] = useState(0);

  const totalFrames = replay.frames.length;
  const clampedIdx = Math.max(0, Math.min(totalFrames - 1, frameIdx));
  const currentFrame = replay.frames[clampedIdx];
  const initialFrame = replay.frames[0];

  useEffect(() => {
    setFrameIdx(0);
    setPlaying(false);
    setSelectedUid(null);
  }, [replay]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const ro = new ResizeObserver((entries) => {
      const r = entries[0]?.contentRect;
      if (r && r.width > 0 && r.height > 0) {
        setSize({ w: Math.floor(r.width), h: Math.floor(r.height) });
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // 自动逐回合播放
  useEffect(() => {
    if (!playing) return;
    if (clampedIdx >= totalFrames - 1) {
      setPlaying(false);
      return;
    }
    const timer = window.setInterval(() => {
      setFrameIdx((prev) => {
        if (prev >= totalFrames - 1) {
          setPlaying(false);
          return prev;
        }
        return prev + 1;
      });
    }, REPLAY_SPEED_MS[speed]);
    return () => window.clearInterval(timer);
  }, [playing, speed, clampedIdx, totalFrames]);

  const computeGridRect = useCallback(
    (w: number, h: number, cols: number, rows: number) => {
      const padX = 24;
      const padY = 20;
      const cell = Math.max(8, Math.min((w - padX * 2) / cols, (h - padY * 2) / rows));
      const boardW = cell * cols;
      const boardH = cell * rows;
      return {
        ox: (w - boardW) / 2,
        oy: (h - boardH) / 2,
        cellW: cell,
        cellH: cell,
        boardW,
        boardH,
      };
    },
    [],
  );

  // 绘制当前回放帧（棋盘 + 进场路口 + 部队 + 本回合技能 VFX 与攻击连线）
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !currentFrame) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const { w, h } = size;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    if (canvas.width !== Math.floor(w * dpr) || canvas.height !== Math.floor(h * dpr)) {
      canvas.width = Math.floor(w * dpr);
      canvas.height = Math.floor(h * dpr);
    }

    const { cols, rows } = replay;
    const { ox, oy, cellW, cellH, boardW, boardH } = computeGridRect(w, h, cols, rows);

    ctx.save();
    ctx.scale(dpr, dpr);
    ctx.fillStyle = '#0f100d';
    ctx.fillRect(0, 0, w, h);

    // 棋盘外框
    ctx.fillStyle = '#141512';
    ctx.strokeStyle = replay.isLuoyang ? 'rgba(232, 196, 116, 0.72)' : 'rgba(200, 162, 83, 0.45)';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.roundRect(ox - 3, oy - 3, boardW + 6, boardH + 6, 4);
    ctx.fill();
    ctx.stroke();

    // 格子底纹
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        ctx.fillStyle = (c + r) % 2 === 0 ? '#191c18' : '#141714';
        ctx.fillRect(ox + c * cellW, oy + r * cellH, cellW, cellH);
        ctx.strokeStyle = 'rgba(200, 162, 83, 0.08)';
        ctx.lineWidth = 0.7;
        ctx.strokeRect(ox + c * cellW, oy + r * cellH, cellW, cellH);
      }
    }

    // 中心城区暗纹
    const coreHalfC = replay.isLuoyang ? 5 : 4;
    const coreHalfR = replay.isLuoyang ? 4 : 3;
    const cc = Math.floor(cols / 2);
    const cr = Math.floor(rows / 2);
    const coreX = ox + Math.max(1, cc - coreHalfC) * cellW;
    const coreY = oy + Math.max(1, cr - coreHalfR) * cellH;
    const coreW = Math.min(cols - 2, coreHalfC * 2 + 1) * cellW;
    const coreH = Math.min(rows - 2, coreHalfR * 2 + 1) * cellH;
    ctx.fillStyle = replay.isLuoyang ? 'rgba(184, 58, 54, 0.14)' : 'rgba(166, 44, 43, 0.10)';
    ctx.fillRect(coreX, coreY, coreW, coreH);
    ctx.strokeStyle = 'rgba(200, 148, 96, 0.28)';
    ctx.lineWidth = 1.2;
    ctx.strokeRect(coreX, coreY, coreW, coreH);

    ctx.font = 'bold 10px "Noto Serif SC", serif';
    ctx.fillStyle = 'rgba(242, 211, 136, 0.42)';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(
      `${replay.isLuoyang ? '皇城防区' : '守军防区'} · +${replay.cityDefenseBonusPct}% 防`,
      ox + boardW / 2,
      coreY + 11,
    );

    // 方向进场路口
    for (const ent of replay.entrances) {
      drawEntranceZone(ctx, ent, ox, oy, cellW, cellH);
    }

    // 本回合技能 AOE 底层高亮
    const skillEvents = currentFrame.events.filter((ev) => ev.action === 'skill' || ev.action === 'heal' || ev.action === 'buff');
    for (const ev of skillEvents) {
      const center = ev.areaCenter ?? ev.targetPositions?.[0];
      if (!center) continue;
      const radius = ev.areaRadius ?? 1;
      const minC = Math.max(0, center.col - radius);
      const maxC = Math.min(cols - 1, center.col + radius);
      const minR = Math.max(0, center.row - radius);
      const maxR = Math.min(rows - 1, center.row + radius);
      const vfxKey = getSkillVfxKey(ev.skillId);
      const isAlly = vfxKey === VFX_ASSET_KEYS.heal || vfxKey === VFX_ASSET_KEYS.shield;
      ctx.save();
      ctx.fillStyle = isAlly ? 'rgba(76, 201, 155, 0.18)' : 'rgba(232, 118, 62, 0.18)';
      ctx.fillRect(
        ox + minC * cellW,
        oy + minR * cellH,
        (maxC - minC + 1) * cellW,
        (maxR - minR + 1) * cellH,
      );
      ctx.strokeStyle = isAlly ? 'rgba(111, 209, 177, 0.78)' : 'rgba(255, 202, 108, 0.78)';
      ctx.lineWidth = 1.6;
      ctx.strokeRect(
        ox + minC * cellW + 1,
        oy + minR * cellH + 1,
        (maxC - minC + 1) * cellW - 2,
        (maxR - minR + 1) * cellH - 2,
      );
      ctx.restore();
    }

    // 部队格绘制
    for (const u of currentFrame.units) {
      const tx = ox + u.col * cellW;
      const ty = oy + u.row * cellH;
      const pad = Math.max(1, cellW * 0.06);
      const ux = tx + pad;
      const uy = ty + pad;
      const uw = Math.max(6, cellW - pad * 2);
      const uh = Math.max(6, cellH - pad * 2);
      const isAtk = u.side === 'attacker';
      const isSel = u.uid === selectedUid;

      ctx.save();
      ctx.fillStyle = isAtk
        ? u.starved
          ? '#4f2a22'
          : '#214a3e'
        : '#522220';
      ctx.beginPath();
      ctx.roundRect(ux, uy, uw, uh, Math.min(3.5, uw * 0.15));
      ctx.fill();

      ctx.strokeStyle = isSel
        ? '#ffe28a'
        : u.starved
          ? '#ff6b66'
          : isAtk
            ? 'rgba(104, 212, 178, 0.85)'
            : 'rgba(232, 118, 112, 0.85)';
      ctx.lineWidth = isSel ? 2.2 : 1.1;
      ctx.stroke();

      // 武将立绘微缩（若有）
      const portraitKey = u.templateId ? getGeneralPortraitKey(u.templateId) : null;
      const pImg = portraitKey
        ? getCanvasAssetImage(portraitKey, () => setAssetTick((n) => n + 1))
        : null;
      if (pImg && uw >= 16) {
        ctx.save();
        ctx.beginPath();
        ctx.roundRect(ux + 1, uy + 1, uw - 2, uh - 4, 2);
        ctx.clip();
        ctx.globalAlpha = 0.42;
        ctx.drawImage(pImg, ux + 1, uy + 1, uw - 2, uh - 4);
        ctx.restore();
      }

      // 兵科简称 + 残兵
      const catShort = TROOP_CATEGORY_META[u.category]?.short ?? u.category.slice(0, 1);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = '#f5e9d0';
      if (uw >= 22) {
        ctx.font = `bold ${Math.max(8, Math.min(10, uw * 0.34))}px "Noto Serif SC", sans-serif`;
        ctx.fillText(`${catShort}${u.tier}`, ux + uw / 2, uy + uh * 0.34);
        ctx.font = `600 ${Math.max(7.5, Math.min(9.5, uw * 0.3))}px system-ui, sans-serif`;
        ctx.fillStyle = '#ffe59c';
        ctx.fillText(fmtCompact(u.count), ux + uw / 2, uy + uh * 0.68);
      } else {
        ctx.font = `bold ${Math.max(7, uw * 0.5)}px sans-serif`;
        ctx.fillText(catShort, ux + uw / 2, uy + uh * 0.46);
      }

      // 兵力占比底条
      const ratio = u.maxCount > 0 ? Math.max(0, Math.min(1, u.count / u.maxCount)) : 0;
      const barH = Math.max(2, uh * 0.12);
      ctx.fillStyle = 'rgba(0,0,0,0.65)';
      ctx.fillRect(ux + 1, uy + uh - barH - 1, uw - 2, barH);
      ctx.fillStyle = isAtk ? '#58cf9f' : '#e05f5a';
      ctx.fillRect(ux + 1, uy + uh - barH - 1, (uw - 2) * ratio, barH);

      if (u.starved) {
        ctx.fillStyle = '#ff5752';
        ctx.fillRect(ux, uy, Math.min(8, uw * 0.35), Math.min(8, uh * 0.35));
      } else if (u.stunned) {
        ctx.fillStyle = '#c084fc';
        ctx.fillRect(ux, uy, Math.min(8, uw * 0.35), Math.min(8, uh * 0.35));
      }
      ctx.restore();
    }

    // 本回合技能透明 WebP VFX 叠层
    for (const ev of skillEvents.slice(0, 6)) {
      const center = ev.areaCenter ?? ev.targetPositions?.[0];
      if (!center) continue;
      const vfxKey = getSkillVfxKey(ev.skillId);
      const img = getCanvasAssetImage(vfxKey, () => setAssetTick((n) => n + 1));
      if (!img) continue;
      const radius = ev.areaRadius ?? 1;
      const cx = ox + (center.col + 0.5) * cellW;
      const cy = oy + (center.row + 0.5) * cellH;
      const span = (radius * 2 + 1.1) * cellW;
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ctx.globalAlpha = 0.65;
      ctx.drawImage(img, cx - span / 2, cy - span / 2, span, span);
      ctx.restore();
    }

    ctx.restore();
  }, [replay, currentFrame, size, selectedUid, computeGridRect, assetTick]);

  const handleCanvasClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (!currentFrame) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;
    const { ox, oy, cellW, cellH } = computeGridRect(size.w, size.h, replay.cols, replay.rows);
    const col = Math.floor((sx - ox) / cellW);
    const row = Math.floor((sy - oy) / cellH);
    const hit = currentFrame.units.find((u) => u.col === col && u.row === row);
    setSelectedUid(hit ? hit.uid : null);
  };

  const selectedUnit: BattleReplayUnitToken | null = useMemo(() => {
    if (!selectedUid || !currentFrame) return null;
    return currentFrame.units.find((u) => u.uid === selectedUid) ?? null;
  }, [selectedUid, currentFrame]);

  if (!currentFrame) {
    return (
      <div style={{ padding: 28, textAlign: 'center', color: '#9c8f77', fontSize: 13 }}>
        该战报未包含逐回合回放帧数据。
      </div>
    );
  }

  const maxAtk = Math.max(1, initialFrame?.attackerTroops ?? currentFrame.attackerTroops);
  const maxDef = Math.max(1, initialFrame?.defenderTroops ?? currentFrame.defenderTroops);
  const atkPct = Math.min(100, Math.round((currentFrame.attackerTroops / maxAtk) * 100));
  const defPct = Math.min(100, Math.round((currentFrame.defenderTroops / maxDef) * 100));

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10, height: '100%', minHeight: 0 }}>
      {/* 主体：左棋盘 + 右回合事件与部队快照 */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'minmax(0, 1fr) 290px',
          gap: 12,
          flex: 1,
          minHeight: 380,
        }}
      >
        <div
          ref={containerRef}
          style={{
            position: 'relative',
            borderRadius: 6,
            border: '1px solid rgba(200, 162, 83, 0.4)',
            background: '#0f100d',
            overflow: 'hidden',
            minHeight: 380,
          }}
        >
          <canvas
            ref={canvasRef}
            onClick={handleCanvasClick}
            style={{ width: '100%', height: '100%', display: 'block', cursor: 'pointer' }}
            aria-label={`${title} 逐回合棋盘回放`}
          />
          <div
            style={{
              position: 'absolute',
              top: 8,
              left: 10,
              padding: '3px 9px',
              borderRadius: 4,
              background: 'rgba(18, 15, 11, 0.86)',
              border: '1px solid rgba(200, 162, 83, 0.45)',
              fontSize: 11,
              color: '#f2d388',
              pointerEvents: 'none',
            }}
          >
            {currentFrame.round === 0
              ? '开战初始列阵（R0）'
              : `第 ${currentFrame.round} 大回合战况`}
            {' · '}
            {replay.cols}×{replay.rows}
          </div>
        </div>

        {/* 右侧：实时兵力对比 + 选中部队 + 本回合事件 */}
        <div
          style={{
            display: 'flex',
            flexDirection: 'column',
            gap: 8,
            minHeight: 0,
            maxHeight: 460,
          }}
        >
          <div
            style={{
              padding: '9px 11px',
              borderRadius: 5,
              border: '1px solid rgba(200, 162, 83, 0.32)',
              background: 'rgba(17, 16, 14, 0.78)',
              display: 'flex',
              flexDirection: 'column',
              gap: 6,
              fontSize: 11.5,
            }}
          >
            <div>
              <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 3 }}>
                <span style={{ color: '#6fd1b1', fontWeight: 700, display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                  <Swords size={12} /> 攻方在场
                </span>
                <span className="gf-mono" style={{ color: '#e8dcc4' }}>
                  {fmt(currentFrame.attackerTroops)} ({atkPct}%)
                </span>
              </div>
              <div style={{ height: 6, borderRadius: 3, background: 'rgba(255,255,255,0.08)', overflow: 'hidden' }}>
                <div style={{ width: `${atkPct}%`, height: '100%', background: '#4cb994', transition: 'width 0.2s' }} />
              </div>
            </div>

            <div>
              <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 3 }}>
                <span style={{ color: '#e47a77', fontWeight: 700, display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                  <Shield size={12} /> 守方在场
                </span>
                <span className="gf-mono" style={{ color: '#e8dcc4' }}>
                  {fmt(currentFrame.defenderTroops)} ({defPct}%)
                </span>
              </div>
              <div style={{ height: 6, borderRadius: 3, background: 'rgba(255,255,255,0.08)', overflow: 'hidden' }}>
                <div style={{ width: `${defPct}%`, height: '100%', background: '#d95b57', transition: 'width 0.2s' }} />
              </div>
            </div>
          </div>

          {selectedUnit && (
            <div
              style={{
                padding: '8px 10px',
                borderRadius: 5,
                border: '1px solid rgba(242, 211, 136, 0.5)',
                background: 'rgba(34, 29, 21, 0.9)',
                fontSize: 11.5,
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <strong style={{ color: selectedUnit.side === 'attacker' ? '#6fd1b1' : '#f08782' }}>
                  {selectedUnit.name}
                </strong>
                <span className="gf-mono" style={{ fontSize: 10.5, color: '#a89a7e' }}>
                  ({selectedUnit.col + 1}, {selectedUnit.row + 1})
                </span>
              </div>
              <div style={{ marginTop: 4, color: '#d8cbb2', fontSize: 11 }}>
                {TROOP_CATEGORY_META[selectedUnit.category]?.label ?? selectedUnit.category} T{selectedUnit.tier} · 残兵{' '}
                <strong style={{ color: '#f2d388' }}>{fmt(selectedUnit.count)}</strong> / {fmt(selectedUnit.maxCount)}
                {selectedUnit.starved ? ' · 【断粮】' : ''}
                {selectedUnit.stunned ? ' · 【眩晕】' : ''}
                {selectedUnit.effectiveMove != null && ` · 移动 ${selectedUnit.effectiveMove}`}
                {selectedUnit.effectiveRange != null && ` · 射程 ${selectedUnit.effectiveRange}`}
              </div>
            </div>
          )}

          {/* 本回合战况日志 */}
          <div
            style={{
              flex: 1,
              minHeight: 0,
              display: 'flex',
              flexDirection: 'column',
              borderRadius: 5,
              border: '1px solid rgba(200, 162, 83, 0.26)',
              background: 'rgba(15, 13, 10, 0.8)',
              overflow: 'hidden',
            }}
          >
            <div
              style={{
                padding: '6px 10px',
                borderBottom: '1px solid rgba(200, 162, 83, 0.2)',
                fontSize: 11.5,
                fontWeight: 700,
                color: '#c8a253',
                display: 'flex',
                alignItems: 'center',
                gap: 5,
              }}
            >
              <Sparkles size={12} /> 本回合关键战况（{currentFrame.events.length}）
            </div>
            <div style={{ flex: 1, overflowY: 'auto', padding: '7px 9px', display: 'flex', flexDirection: 'column', gap: 5 }}>
              {currentFrame.events.length === 0 ? (
                <div style={{ fontSize: 11, color: '#8f836c', textAlign: 'center', padding: 14 }}>
                  本回合以接敌行进为主，无重大交锋记录。
                </div>
              ) : (
                currentFrame.events.map((ev, i) => (
                  <div
                    key={i}
                    style={{
                      fontSize: 11,
                      lineHeight: 1.42,
                      padding: '4px 6px',
                      borderRadius: 3,
                      background: 'rgba(28, 25, 20, 0.65)',
                      borderLeft: `2.5px solid ${ACTION_COLOR[ev.action] ?? '#c8a253'}`,
                      color: ACTION_COLOR[ev.action] ?? '#d8cbb2',
                    }}
                  >
                    {ev.message}
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      </div>

      {/* 底部时间轴与播放控制条 */}
      <div
        style={{
          padding: '10px 14px',
          borderRadius: 6,
          border: '1px solid rgba(200, 162, 83, 0.34)',
          background: 'rgba(17, 16, 14, 0.88)',
          display: 'flex',
          alignItems: 'center',
          gap: 10,
          flexWrap: 'wrap',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
          <button
            type="button"
            className="gf-btn gf-btn-sm"
            onClick={() => {
              setPlaying(false);
              setFrameIdx(0);
            }}
            disabled={clampedIdx <= 0}
            title="回到开局列阵"
          >
            <SkipBack size={13} />
          </button>
          <button
            type="button"
            className="gf-btn gf-btn-sm"
            onClick={() => {
              setPlaying(false);
              setFrameIdx((i) => Math.max(0, i - 1));
            }}
            disabled={clampedIdx <= 0}
            title="上一回合"
          >
            <ChevronLeft size={14} />
          </button>
          <button
            type="button"
            className={`gf-btn gf-btn-sm ${playing ? 'gf-btn-crimson' : 'gf-btn-gold'}`}
            onClick={() => {
              if (!playing && clampedIdx >= totalFrames - 1) {
                setFrameIdx(0);
              }
              setPlaying((p) => !p);
            }}
          >
            {playing ? <Pause size={13} /> : <Play size={13} />}
            {playing ? '暂停' : '回放'}
          </button>
          <button
            type="button"
            className="gf-btn gf-btn-sm"
            onClick={() => {
              setPlaying(false);
              setFrameIdx((i) => Math.min(totalFrames - 1, i + 1));
            }}
            disabled={clampedIdx >= totalFrames - 1}
            title="下一回合"
          >
            <ChevronRight size={14} />
          </button>
          <button
            type="button"
            className="gf-btn gf-btn-sm"
            onClick={() => {
              setPlaying(false);
              setFrameIdx(totalFrames - 1);
            }}
            disabled={clampedIdx >= totalFrames - 1}
            title="跳至终局"
          >
            <SkipForward size={13} />
          </button>
        </div>

        <input
          type="range"
          min={0}
          max={Math.max(0, totalFrames - 1)}
          value={clampedIdx}
          onChange={(e) => {
            setPlaying(false);
            setFrameIdx(Number(e.target.value));
          }}
          style={{ flex: 1, minWidth: 140, accentColor: '#c8a253', cursor: 'pointer' }}
          aria-label="战报回放回合进度"
        />

        <span className="gf-mono" style={{ fontSize: 11.5, color: '#f2d388', minWidth: 92, textAlign: 'right' }}>
          {currentFrame.round === 0 ? 'R0 开局' : `R${currentFrame.round}`}（{clampedIdx + 1}/{totalFrames}）
        </span>

        <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
          {([1, 2, 4, 8] as ReplaySpeed[]).map((sp) => (
            <button
              key={sp}
              type="button"
              className={`gf-btn gf-btn-sm ${speed === sp ? 'gf-btn-gold' : ''}`}
              onClick={() => setSpeed(sp)}
            >
              {sp}×
            </button>
          ))}
        </div>
      </div>
    </div>
  );
};
