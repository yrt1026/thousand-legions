import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Crosshair,
  FastForward,
  Flag,
  Pause,
  Play,
  Shield,
  SkipForward,
  Swords,
  Wheat,
} from 'lucide-react';
import { BIOMES } from '../../data/mapConfigs';
import { TROOPS } from '../../data/troops';
import { SKILLS } from '../../data/skills';
import { getUnitEffectiveMove, getUnitEffectiveRange, isSkillUsableByUnit } from '../../engine/combat/skillResolver';
import {
  computeEffectiveAgility,
  previewGlobalTurnQueue,
} from '../../engine/combat/battleSession';
import { grainPerRound } from '../../engine/combat/grain';
import type {
  BattleEntranceZone,
  BattleTurnEvent,
  BattleUnitState,
  CityBattleSession,
  GridPos,
} from '../../types/combat';
import { AssetImage } from '../assets/AssetImage';
import {
  getGeneralPortraitKey,
  getSkillVfxKey,
  getTroopAssetKey,
  TROOP_CATEGORY_META,
  VFX_ASSET_KEYS,
} from '../assets/AssetRegistry';
import { getCanvasAssetImage } from '../assets/CanvasImageCache';
import { soundEngine } from '../audio/soundEngine';

interface WatchControls {
  onStepUnit: () => void;
  onStepRound: () => void;
  onAutoResolve: () => void;
  onRetreatUnit: (unitUid: string) => void;
  onRetreatAll: () => void;
  onCloseWatch: () => void;
}

/** M1 只借用棋盘与特效；观战时钟、检视和全局供粮由外层管理。 */
export type BattleGridCanvasProps = {
  battle: CityBattleSession;
  inspectedUid?: string | null;
  onInspect?: (uid: string | null) => void;
} & (({ boardOnly: true } & Partial<WatchControls>) | ({ boardOnly?: false } & WatchControls));

type WatchSpeed = 0 | 1 | 2 | 4 | 8;

interface FloatingText {
  id: number;
  col: number;
  row: number;
  text: string;
  color: string;
  age: number;
  life: number;
}

interface LinkVfx {
  id: number;
  kind: 'arrow' | 'slash' | 'beam' | 'thunder';
  fromCol: number;
  fromRow: number;
  toCol: number;
  toRow: number;
  color: string;
  age: number;
  life: number;
}

interface AreaVfx {
  id: number;
  centerCol: number;
  centerRow: number;
  radius: number;
  vfxKey: string;
  skillName?: string;
  color: string;
  fillColor: string;
  age: number;
  life: number;
}

interface SpriteVfx {
  id: number;
  col: number;
  row: number;
  vfxKey: string;
  scale: number;
  age: number;
  life: number;
}

const SPEED_OPTIONS: Array<{ value: WatchSpeed; label: string; intervalMs: number }> = [
  { value: 0, label: '暂停', intervalMs: 0 },
  { value: 1, label: '1×', intervalMs: 650 },
  { value: 2, label: '2×', intervalMs: 320 },
  { value: 4, label: '4×', intervalMs: 160 },
  { value: 8, label: '8×', intervalMs: 80 },
];

const EVENT_COLOR: Record<BattleTurnEvent['action'], string> = {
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

function eventSignature(ev: BattleTurnEvent): string {
  return `${ev.round}|${ev.actorUid}|${ev.action}|${ev.message}`;
}

function drawEntranceBadge(
  ctx: CanvasRenderingContext2D,
  ent: BattleEntranceZone,
  ox: number,
  oy: number,
  cellW: number,
  cellH: number,
  boardW: number,
  boardH: number,
): void {
  if (ent.tiles.length === 0) return;
  let minC = Infinity;
  let maxC = -Infinity;
  let minR = Infinity;
  let maxR = -Infinity;
  for (const tile of ent.tiles) {
    if (tile.col < minC) minC = tile.col;
    if (tile.col > maxC) maxC = tile.col;
    if (tile.row < minR) minR = tile.row;
    if (tile.row > maxR) maxR = tile.row;
  }

  const rx = ox + minC * cellW + 1;
  const ry = oy + minR * cellH + 1;
  const rw = (maxC - minC + 1) * cellW - 2;
  const rh = (maxR - minR + 1) * cellH - 2;

  ctx.save();
  ctx.fillStyle = 'rgba(232, 196, 116, 0.16)';
  ctx.fillRect(rx, ry, rw, rh);
  ctx.strokeStyle = 'rgba(242, 211, 136, 0.92)';
  ctx.lineWidth = 1.8;
  ctx.setLineDash([5, 3]);
  ctx.strokeRect(rx, ry, rw, rh);
  ctx.setLineDash([]);

  const tag = `${ent.label}·${ent.fromCityName}`;
  ctx.font = 'bold 10px "Noto Serif SC", system-ui, sans-serif';
  const tw = ctx.measureText(tag).width + 10;
  const th = 16;

  let lx = rx + rw / 2;
  let ly = ry - th / 2 - 4;

  if (ent.edge === 'north') {
    ly = Math.max(th / 2 + 2, ry - th / 2 - 14);
  } else if (ent.edge === 'south') {
    ly = Math.min(oy + boardH + th / 2 + 16, ry + rh + th / 2 + 14);
  } else if (ent.edge === 'west') {
    lx = Math.max(tw / 2 + 2, ox - tw / 2 - 6);
    ly = ry + rh / 2;
  } else {
    lx = Math.min(ox + boardW + tw / 2 + 14, ox + boardW + tw / 2 + 6);
    ly = ry + rh / 2;
  }

  ctx.fillStyle = 'rgba(24, 19, 13, 0.94)';
  ctx.strokeStyle = 'rgba(232, 196, 116, 0.72)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.roundRect(lx - tw / 2, ly - th / 2, tw, th, 4);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = '#f5d98a';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(tag, lx, ly + 0.5);
  ctx.restore();
}

export const BattleGridCanvas: React.FC<BattleGridCanvasProps> = ({
  battle,
  boardOnly,
  inspectedUid,
  onInspect,
  onStepUnit,
  onStepRound,
  onAutoResolve,
  onRetreatUnit,
  onRetreatAll,
  onCloseWatch,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const battleRef = useRef(battle);
  const hoverTileRef = useRef<GridPos | null>(null);
  const selectedUidRef = useRef<string | null>(null);
  const lastBattleIdRef = useRef<string | null>(null);
  const lastEventSigRef = useRef<string | null>(null);
  const grainBaselineRef = useRef<Map<string, number>>(new Map());
  const vfxIdRef = useRef(1);
  const floatTextsRef = useRef<FloatingText[]>([]);
  const linkVfxRef = useRef<LinkVfx[]>([]);
  const areaVfxRef = useRef<AreaVfx[]>([]);
  const spriteVfxRef = useRef<SpriteVfx[]>([]);
  const shakeRef = useRef(0);

  const [size, setSize] = useState<{ w: number; h: number }>({ w: 960, h: 560 });
  const [watchSpeed, setWatchSpeed] = useState<WatchSpeed>(0);
  const [localSelection, setSelectedUnitUid] = useState<string | null>(null);
  const selectedUnitUid = inspectedUid === undefined ? localSelection : inspectedUid;
  const [hideEndBanner, setHideEndBanner] = useState(false);

  useEffect(() => {
    battleRef.current = battle;
  }, [battle]);

  useEffect(() => {
    selectedUidRef.current = selectedUnitUid;
  }, [selectedUnitUid]);

  // 切换战役时清理缓存与选择
  useEffect(() => {
    if (lastBattleIdRef.current !== battle.id) {
      lastBattleIdRef.current = battle.id;
      lastEventSigRef.current = null;
      grainBaselineRef.current.clear();
      floatTextsRef.current = [];
      linkVfxRef.current = [];
      areaVfxRef.current = [];
      spriteVfxRef.current = [];
      shakeRef.current = 0;
      setSelectedUnitUid(null);
      setHideEndBanner(false);
    }
    if (boardOnly) return;
    for (const u of battle.units) {
      if (u.side !== 'attacker') continue;
      const prevMax = grainBaselineRef.current.get(u.uid) ?? 0;
      if (u.grainRemaining > prevMax) {
        grainBaselineRef.current.set(u.uid, u.grainRemaining);
      }
    }
  }, [battle, boardOnly]);

  // 容器尺寸自适应
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const ro = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect;
      if (rect && rect.width > 0 && rect.height > 0) {
        setSize({ w: Math.floor(rect.width), h: Math.floor(rect.height) });
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // 自动观战逐次倍速定时器（按全局敏捷行动序列逐支推进 1× / 2× / 4× / 8×）
  useEffect(() => {
    if (boardOnly || watchSpeed === 0) return;
    if (battle.status !== 'ongoing') {
      setWatchSpeed(0);
      return;
    }
    const opt = SPEED_OPTIONS.find((s) => s.value === watchSpeed);
    if (!opt || opt.intervalMs <= 0) return;
    const timer = window.setInterval(() => {
      onStepUnit();
    }, opt.intervalMs);
    return () => window.clearInterval(timer);
  }, [watchSpeed, battle.status, onStepUnit, boardOnly]);

  // 将新增战斗事件转化为 Canvas 飘字 / 攻击连线 / 3×3·5×5 技能波纹
  useEffect(() => {
    const recent = battle.recentEvents;
    if (recent.length === 0) return;

    if (lastEventSigRef.current === null) {
      lastEventSigRef.current = eventSignature(recent[recent.length - 1]);
      return;
    }

    let startIdx = 0;
    for (let i = recent.length - 1; i >= 0; i--) {
      if (eventSignature(recent[i]) === lastEventSigRef.current) {
        startIdx = i + 1;
        break;
      }
    }

    if (startIdx >= recent.length) return;
    const newEvents = recent.slice(startIdx).slice(-40);
    lastEventSigRef.current = eventSignature(recent[recent.length - 1]);

    for (const ev of newEvents) {
      const actor = battle.units.find((u) => u.uid === ev.actorUid);
      const fromPos = ev.from ?? actor?.pos ?? { col: 0, row: 0 };
      const targets = ev.targetPositions ?? [];

      if (ev.action === 'attack' || ev.action === 'counter') {
        const tgt = targets[0];
        if (tgt) {
          const isArcher = actor?.category === 'archer';
          linkVfxRef.current.push({
            id: vfxIdRef.current++,
            kind: isArcher ? 'arrow' : ev.isCrit ? 'beam' : 'slash',
            fromCol: fromPos.col,
            fromRow: fromPos.row,
            toCol: tgt.col,
            toRow: tgt.row,
            color: ev.isCrit
              ? '#ffd86b'
              : ev.side === 'attacker'
                ? '#6fd1b1'
                : '#e87872',
            age: 0,
            life: isArcher ? 0.36 : 0.42,
          });
          if (ev.damage) {
            const prefix = ev.isCrit ? '暴!' : ev.isPierce ? '破!' : '';
            floatTextsRef.current.push({
              id: vfxIdRef.current++,
              col: tgt.col,
              row: tgt.row,
              text: `${prefix}-${fmtCompact(ev.damage)}`,
              color: ev.isCrit ? '#ffd76b' : ev.isPierce ? '#ff9d5c' : '#f2dfbd',
              age: 0,
              life: 0.95,
            });
            if (ev.isCrit) shakeRef.current = Math.max(shakeRef.current, 3.5);
          }
          if (ev.isPierce) {
            spriteVfxRef.current.push({
              id: vfxIdRef.current++,
              col: tgt.col,
              row: tgt.row,
              vfxKey: VFX_ASSET_KEYS.pierce,
              scale: 1.45,
              age: 0,
              life: 0.48,
            });
          } else if (ev.isCrit) {
            spriteVfxRef.current.push({
              id: vfxIdRef.current++,
              col: tgt.col,
              row: tgt.row,
              vfxKey: VFX_ASSET_KEYS.blade,
              scale: 1.5,
              age: 0,
              life: 0.45,
            });
          }
          soundEngine.playBattleHit(Boolean(ev.isCrit), Boolean(ev.isPierce));
        }
      } else if (ev.action === 'skill') {
        const center = ev.areaCenter ?? targets[0] ?? fromPos;
        const radius = ev.areaRadius ?? 1;
        const vfxKey = getSkillVfxKey(ev.skillId);
        const isThunder = vfxKey === VFX_ASSET_KEYS.thunder;
        const isAlly = vfxKey === VFX_ASSET_KEYS.heal || vfxKey === VFX_ASSET_KEYS.shield;
        const isPoison = vfxKey === VFX_ASSET_KEYS.poison;
        const isIce = vfxKey === VFX_ASSET_KEYS.iceRain;

        areaVfxRef.current.push({
          id: vfxIdRef.current++,
          centerCol: center.col,
          centerRow: center.row,
          radius,
          vfxKey,
          skillName: ev.skillName,
          color: isAlly
            ? '#6fd1b1'
            : isThunder
              ? '#ffe38a'
              : isPoison
                ? '#b37dff'
                : isIce
                  ? '#7fd3ff'
                  : '#ff7b57',
          fillColor: isAlly
            ? 'rgba(76, 201, 155, 0.2)'
            : isThunder
              ? 'rgba(255, 224, 122, 0.22)'
              : isPoison
                ? 'rgba(155, 92, 232, 0.22)'
                : isIce
                  ? 'rgba(92, 180, 240, 0.20)'
                  : 'rgba(232, 92, 62, 0.22)',
          age: 0,
          life: 0.92,
        });
        soundEngine.playSkillCast(vfxKey);

        if (isThunder) {
          for (const tp of targets.slice(0, 6)) {
            linkVfxRef.current.push({
              id: vfxIdRef.current++,
              kind: 'thunder',
              fromCol: tp.col,
              fromRow: tp.row,
              toCol: tp.col,
              toRow: tp.row,
              color: '#ffe38a',
              age: 0,
              life: 0.55,
            });
          }
        } else if (targets[0]) {
          linkVfxRef.current.push({
            id: vfxIdRef.current++,
            kind: 'beam',
            fromCol: fromPos.col,
            fromRow: fromPos.row,
            toCol: targets[0].col,
            toRow: targets[0].row,
            color: isAlly ? '#6fd1b1' : '#ff895c',
            age: 0,
            life: 0.55,
          });
        }

        if (ev.damage) {
          floatTextsRef.current.push({
            id: vfxIdRef.current++,
            col: center.col,
            row: center.row,
            text: `${ev.skillName ?? '绝技'} -${fmtCompact(ev.damage)}`,
            color: '#ffd76b',
            age: 0,
            life: 1.25,
          });
          shakeRef.current = Math.max(shakeRef.current, radius >= 2 ? 5.5 : 3.5);
        } else if (ev.healed) {
          floatTextsRef.current.push({
            id: vfxIdRef.current++,
            col: center.col,
            row: center.row,
            text: `${ev.skillName ?? '救治'} +${fmtCompact(ev.healed)}`,
            color: '#6fd1b1',
            age: 0,
            life: 1.15,
          });
        }
      } else if (ev.action === 'dodge') {
        const tgt = targets[0] ?? actor?.pos;
        if (tgt) {
          floatTextsRef.current.push({
            id: vfxIdRef.current++,
            col: tgt.col,
            row: tgt.row,
            text: '闪避',
            color: '#88e3ff',
            age: 0,
            life: 0.85,
          });
        }
      } else if (ev.action === 'heal' && ev.healed) {
        const tgt = actor?.pos ?? targets[0];
        if (tgt) {
          spriteVfxRef.current.push({
            id: vfxIdRef.current++,
            col: tgt.col,
            row: tgt.row,
            vfxKey: VFX_ASSET_KEYS.heal,
            scale: 1.45,
            age: 0,
            life: 0.65,
          });
          floatTextsRef.current.push({
            id: vfxIdRef.current++,
            col: tgt.col,
            row: tgt.row,
            text: `+${fmtCompact(ev.healed)}`,
            color: '#6fd1b1',
            age: 0,
            life: 0.9,
          });
        }
      } else if (ev.action === 'dot' && ev.damage) {
        const tgt = targets[0];
        if (tgt) {
          spriteVfxRef.current.push({
            id: vfxIdRef.current++,
            col: tgt.col,
            row: tgt.row,
            vfxKey: ev.message.includes('毒') ? VFX_ASSET_KEYS.poison : VFX_ASSET_KEYS.fire,
            scale: 1.35,
            age: 0,
            life: 0.55,
          });
          floatTextsRef.current.push({
            id: vfxIdRef.current++,
            col: tgt.col,
            row: tgt.row,
            text: `${ev.message.includes('毒') ? '毒' : '灼'}-${fmtCompact(ev.damage)}`,
            color: '#ff9659',
            age: 0,
            life: 0.85,
          });
        }
      } else if (ev.action === 'stun') {
        const tgt = actor?.pos;
        if (tgt) {
          floatTextsRef.current.push({
            id: vfxIdRef.current++,
            col: tgt.col,
            row: tgt.row,
            text: '眩晕',
            color: '#d4a6ff',
            age: 0,
            life: 0.9,
          });
        }
      } else if (ev.action === 'starve') {
        const tgt = actor?.pos;
        if (tgt) {
          floatTextsRef.current.push({
            id: vfxIdRef.current++,
            col: tgt.col,
            row: tgt.row,
            text: '断粮!',
            color: '#ff6f69',
            age: 0,
            life: 1.35,
          });
        }
      } else if (ev.action === 'retreat') {
        const tgt = ev.from;
        if (tgt) {
          floatTextsRef.current.push({
            id: vfxIdRef.current++,
            col: tgt.col,
            row: tgt.row,
            text: '撤退',
            color: '#f0b26a',
            age: 0,
            life: 1.0,
          });
        }
      } else if (ev.action === 'destroy') {
        const tgt = targets[0] ?? actor?.pos;
        soundEngine.playUnitDefeat();
        if (tgt) {
          floatTextsRef.current.push({
            id: vfxIdRef.current++,
            col: tgt.col,
            row: tgt.row,
            text: '溃灭',
            color: '#ff625c',
            age: 0,
            life: 1.1,
          });
        }
      }
    }
  }, [battle]);

  // 动态计算适配 24×16 与 32×22 的网格几何（为边缘进场路口标签预留安全边）
  const computeGridRect = useCallback(
    (w: number, h: number, cols: number, rows: number) => {
      const padX = Math.max(76, Math.min(106, w * 0.085));
      const padY = Math.max(46, Math.min(62, h * 0.09));
      const availW = Math.max(180, w - padX * 2);
      const availH = Math.max(140, h - padY * 2);
      const cell = Math.max(10, Math.min(availW / cols, availH / rows));
      const boardW = cell * cols;
      const boardH = cell * rows;
      const ox = (w - boardW) / 2;
      const oy = (h - boardH) / 2;
      return { ox, oy, cellW: cell, cellH: cell, boardW, boardH };
    },
    [],
  );

  // 60 FPS Canvas 主渲染循环
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let rafId = 0;
    let lastTs = performance.now();

    const render = (ts: number) => {
      const dt = Math.min(0.05, Math.max(0.001, (ts - lastTs) * 0.001));
      lastTs = ts;
      const t = ts * 0.001;

      const cur = battleRef.current;
      const cols = cur.cols;
      const rows = cur.rows;
      const { w, h } = size;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);

      if (canvas.width !== Math.floor(w * dpr) || canvas.height !== Math.floor(h * dpr)) {
        canvas.width = Math.floor(w * dpr);
        canvas.height = Math.floor(h * dpr);
      }

      // 更新特效寿命
      floatTextsRef.current = floatTextsRef.current
        .map((f) => ({ ...f, age: f.age + dt }))
        .filter((f) => f.age < f.life);
      linkVfxRef.current = linkVfxRef.current
        .map((s) => ({ ...s, age: s.age + dt }))
        .filter((s) => s.age < s.life);
      areaVfxRef.current = areaVfxRef.current
        .map((a) => ({ ...a, age: a.age + dt }))
        .filter((a) => a.age < a.life);
      spriteVfxRef.current = spriteVfxRef.current
        .map((sp) => ({ ...sp, age: sp.age + dt }))
        .filter((sp) => sp.age < sp.life);
      shakeRef.current = Math.max(0, shakeRef.current - dt * 22);

      const shakeX = shakeRef.current > 0 ? Math.sin(t * 78) * shakeRef.current : 0;
      const shakeY = shakeRef.current > 0 ? Math.cos(t * 92) * shakeRef.current * 0.65 : 0;

      ctx.save();
      ctx.scale(dpr, dpr);

      // 背景宣纸玄墨底色
      const bg = ctx.createRadialGradient(w * 0.5, h * 0.5, 40, w * 0.5, h * 0.5, Math.max(w, h) * 0.72);
      bg.addColorStop(0, '#1c1813');
      bg.addColorStop(1, '#0c0b09');
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, w, h);

      ctx.save();
      ctx.translate(shakeX, shakeY);

      const { ox, oy, cellW, cellH, boardW, boardH } = computeGridRect(w, h, cols, rows);

      // 棋盘外框
      ctx.fillStyle = '#141512';
      ctx.strokeStyle = cur.isLuoyang ? 'rgba(232, 196, 116, 0.75)' : 'rgba(200, 162, 83, 0.52)';
      ctx.lineWidth = cur.isLuoyang ? 2.4 : 1.8;
      ctx.beginPath();
      ctx.roundRect(ox - 4, oy - 4, boardW + 8, boardH + 8, 4);
      ctx.fill();
      ctx.stroke();

      // 1. 棋盘格子底纹
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          const tx = ox + c * cellW;
          const ty = oy + r * cellH;
          const isAlt = (c + r) % 2 === 0;
          ctx.fillStyle = isAlt ? '#1a1d19' : '#151816';
          ctx.fillRect(tx, ty, cellW, cellH);
          ctx.strokeStyle = 'rgba(200, 162, 83, 0.09)';
          ctx.lineWidth = 0.75;
          ctx.strokeRect(tx, ty, cellW, cellH);
        }
      }

      // 2. 中心守军城区暗纹
      const padC = cols >= 20 ? 3 : 1;
      const padR = rows >= 14 ? 2 : 1;
      const innerX = ox + padC * cellW;
      const innerY = oy + padR * cellH;
      const innerW = (cols - padC * 2) * cellW;
      const innerH = (rows - padR * 2) * cellH;

      const centerCol = Math.floor(cols / 2);
      const centerRow = Math.floor(rows / 2);
      const coreHalfC = cur.isLuoyang ? 5 : 4;
      const coreHalfR = cur.isLuoyang ? 4 : 3;
      const coreX = ox + Math.max(padC, centerCol - coreHalfC) * cellW;
      const coreY = oy + Math.max(padR, centerRow - coreHalfR) * cellH;
      const coreW = Math.min(cols - padC * 2, coreHalfC * 2 + 1) * cellW;
      const coreH = Math.min(rows - padR * 2, coreHalfR * 2 + 1) * cellH;

      ctx.save();
      // 外圈守军防区浅绯暗纹
      ctx.fillStyle = 'rgba(166, 44, 43, 0.05)';
      ctx.fillRect(innerX, innerY, innerW, innerH);
      ctx.strokeStyle = 'rgba(200, 112, 92, 0.18)';
      ctx.lineWidth = 1;
      ctx.setLineDash([4, 6]);
      ctx.strokeRect(innerX + 1, innerY + 1, innerW - 2, innerH - 2);
      ctx.setLineDash([]);

      // 核心城区暗纹块
      const coreGrad = ctx.createRadialGradient(
        ox + boardW / 2,
        oy + boardH / 2,
        cellW,
        ox + boardW / 2,
        oy + boardH / 2,
        Math.max(coreW, coreH) * 0.72,
      );
      coreGrad.addColorStop(0, cur.isLuoyang ? 'rgba(184, 58, 54, 0.22)' : 'rgba(166, 44, 43, 0.16)');
      coreGrad.addColorStop(1, 'rgba(166, 44, 43, 0.03)');
      ctx.fillStyle = coreGrad;
      ctx.fillRect(coreX, coreY, coreW, coreH);

      ctx.strokeStyle = cur.isLuoyang ? 'rgba(232, 196, 116, 0.34)' : 'rgba(200, 128, 96, 0.28)';
      ctx.lineWidth = 1.6;
      ctx.strokeRect(coreX + 1, coreY + 1, coreW - 2, coreH - 2);

      // 四隅装饰角标
      const cornerLen = Math.min(18, cellW * 0.8);
      ctx.strokeStyle = cur.isLuoyang ? 'rgba(242, 211, 136, 0.5)' : 'rgba(200, 162, 83, 0.36)';
      ctx.lineWidth = 2;
      const corners = [
        [coreX, coreY, 1, 1],
        [coreX + coreW, coreY, -1, 1],
        [coreX, coreY + coreH, 1, -1],
        [coreX + coreW, coreY + coreH, -1, -1],
      ];
      for (const [cx, cy, dx, dy] of corners) {
        ctx.beginPath();
        ctx.moveTo(cx, cy + dy * cornerLen);
        ctx.lineTo(cx, cy);
        ctx.lineTo(cx + dx * cornerLen, cy);
        ctx.stroke();
      }

      // 十字中轴暗线
      ctx.strokeStyle = 'rgba(200, 162, 83, 0.09)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(ox + boardW / 2, coreY);
      ctx.lineTo(ox + boardW / 2, coreY + coreH);
      ctx.moveTo(coreX, oy + boardH / 2);
      ctx.lineTo(coreX + coreW, oy + boardH / 2);
      ctx.stroke();

      // 城区水印大字
      ctx.font = `bold ${Math.max(24, Math.min(54, Math.floor(coreH * 0.38)))}px "Noto Serif SC", serif`;
      ctx.fillStyle = cur.isLuoyang ? 'rgba(242, 211, 136, 0.11)' : 'rgba(220, 145, 118, 0.10)';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(cur.isLuoyang ? '皇城' : cur.cityName.slice(0, 2), ox + boardW / 2, oy + boardH / 2);

      if (cellH >= 16) {
        ctx.font = 'bold 10px "Noto Serif SC", system-ui, sans-serif';
        ctx.fillStyle = 'rgba(242, 211, 136, 0.42)';
        ctx.fillText(`守军城区 · +${cur.cityDefenseBonusPct}% 防`, ox + boardW / 2, coreY + 12);
      }
      ctx.restore();

      // 3. 边缘 3 格宽方向进场路口（淡金虚线边框 + 方向·城名 标签）
      for (const ent of cur.entrances) {
        drawEntranceBadge(ctx, ent, ox, oy, cellW, cellH, boardW, boardH);
      }

      // 4. 坐标标尺（按格子大小自适应步进，避免 32 列拥挤）
      const colStep = cellW < 24 ? 2 : 1;
      const rowStep = cellH < 22 ? 2 : 1;
      ctx.font = '9px system-ui, sans-serif';
      ctx.fillStyle = 'rgba(200, 162, 83, 0.46)';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      for (let c = 0; c < cols; c += colStep) {
        ctx.fillText(String(c + 1), ox + (c + 0.5) * cellW, oy - 8);
      }
      ctx.textAlign = 'right';
      for (let r = 0; r < rows; r += rowStep) {
        ctx.fillText(String(r + 1), ox - 6, oy + (r + 0.5) * cellH);
      }

      // 5. 悬停格框
      const hoverPos = hoverTileRef.current;
      if (hoverPos && hoverPos.col >= 0 && hoverPos.col < cols && hoverPos.row >= 0 && hoverPos.row < rows) {
        ctx.strokeStyle = 'rgba(242, 211, 136, 0.5)';
        ctx.lineWidth = 1.2;
        ctx.strokeRect(ox + hoverPos.col * cellW + 1, oy + hoverPos.row * cellH + 1, cellW - 2, cellH - 2);
      }

      // 6. 技能 3×3 / 5×5 光环波纹底层
      for (const a of areaVfxRef.current) {
        const p = a.age / a.life;
        const alpha = Math.max(0, 1 - p);
        const minC = Math.max(0, a.centerCol - a.radius);
        const maxC = Math.min(cols - 1, a.centerCol + a.radius);
        const minR = Math.max(0, a.centerRow - a.radius);
        const maxR = Math.min(rows - 1, a.centerRow + a.radius);
        const ax = ox + minC * cellW;
        const ay = oy + minR * cellH;
        const aw = (maxC - minC + 1) * cellW;
        const ah = (maxR - minR + 1) * cellH;

        ctx.save();
        ctx.globalAlpha = alpha;
        ctx.fillStyle = a.fillColor;
        ctx.fillRect(ax, ay, aw, ah);
        ctx.strokeStyle = a.color;
        ctx.lineWidth = 2.2 * alpha + 0.6;
        ctx.strokeRect(ax + 1, ay + 1, aw - 2, ah - 2);

        const cx = ox + (a.centerCol + 0.5) * cellW;
        const cy = oy + (a.centerRow + 0.5) * cellH;
        const maxRpx = (a.radius + 0.6) * cellW;
        ctx.beginPath();
        ctx.arc(cx, cy, Math.max(4, p * maxRpx * 1.15), 0, Math.PI * 2);
        ctx.strokeStyle = a.color;
        ctx.lineWidth = 2.5 * alpha;
        ctx.stroke();
        ctx.restore();
      }

      // 7. 选中部队锁定目标连线
      const selUid = selectedUidRef.current;
      // 世界时钟按整轮推进，保留本轮位移的起止点，暂停时仍能读出接敌方向。
      if (boardOnly) {
        for (const e of cur.recentEvents) {
          if (e.action !== 'move' || e.round !== cur.round || !e.from || !e.to) continue;
          const dx = (e.to.col - e.from.col) * cellW;
          const dy = (e.to.row - e.from.row) * cellH;
          const end = Math.hypot(dx, dy) - cellW * 0.6;
          ctx.save();
          ctx.translate(ox + (e.from.col + .5) * cellW, oy + (e.from.row + .5) * cellH);
          ctx.rotate(Math.atan2(dy, dx));
          ctx.strokeStyle = e.side === 'attacker' ? '#7de9be' : '#ef8b7a';
          ctx.globalAlpha = e.actorUid === selUid ? .9 : .48;
          ctx.lineWidth = e.actorUid === selUid ? 2 : 1.5;
          ctx.beginPath();
          ctx.moveTo(0, 0); ctx.lineTo(end, 0);
          ctx.moveTo(end - 5, -4); ctx.lineTo(end, 0); ctx.lineTo(end - 5, 4);
          ctx.stroke();
          ctx.restore();
        }
      }
      const selUnit = selUid
        ? cur.units.find((u) => u.uid === selUid && u.alive && !u.retreated && u.count > 0)
        : undefined;
      if (selUnit && selUnit.lockedTargetUid) {
        const tgt = cur.units.find(
          (u) => u.uid === selUnit.lockedTargetUid && u.alive && !u.retreated && u.count > 0,
        );
        if (tgt) {
          ctx.save();
          ctx.strokeStyle =
            selUnit.side === 'attacker' ? 'rgba(111, 209, 177, 0.72)' : 'rgba(232, 120, 114, 0.72)';
          ctx.lineWidth = 1.6;
          ctx.setLineDash([5, 4]);
          ctx.lineDashOffset = -t * 22;
          ctx.beginPath();
          ctx.moveTo(ox + (selUnit.pos.col + 0.5) * cellW, oy + (selUnit.pos.row + 0.5) * cellH);
          ctx.lineTo(ox + (tgt.pos.col + 0.5) * cellW, oy + (tgt.pos.row + 0.5) * cellH);
          ctx.stroke();
          ctx.restore();
        }
      }

      // 8. 绘制存活在场部队（每支占 1 格，过滤入口外排队待入场部队）
      const pulse = 0.5 + 0.5 * Math.sin(t * 7);
      const highlightActiveUid =
        cur.activeUnitUid ??
        (cur.roundPhase === 'acting' ? cur.turnQueue[cur.turnCursor] ?? null : null);
      for (const u of cur.units) {
        if (!u.alive || u.retreated || u.waitingToEnter || u.count <= 0) continue;
        const tx = ox + u.pos.col * cellW;
        const ty = oy + u.pos.row * cellH;
        const pad = Math.max(1, Math.min(2.5, cellW * 0.06));
        const ux = tx + pad;
        const uy = ty + pad;
        const uw = Math.max(8, cellW - pad * 2);
        const uh = Math.max(8, cellH - pad * 2);
        const isAtk = u.side === 'attacker';
        const isSelected = selUid === u.uid;
        const isActingNow = highlightActiveUid === u.uid;

        ctx.save();

        // 当前全局敏捷序列行动部队脉冲外圈
        if (isActingNow) {
          ctx.save();
          ctx.strokeStyle = `rgba(255, 224, 118, ${0.55 + 0.45 * pulse})`;
          ctx.lineWidth = 2.6;
          ctx.beginPath();
          ctx.roundRect(ux - 2, uy - 2, uw + 4, uh + 4, Math.min(5, uw * 0.16));
          ctx.stroke();
          ctx.restore();
        }

        // 部队底板
        const cardGrad = ctx.createLinearGradient(ux, uy, ux, uy + uh);
        if (isAtk) {
          cardGrad.addColorStop(0, u.starved ? '#4f2a22' : '#245245');
          cardGrad.addColorStop(1, u.starved ? '#2b1310' : '#122821');
        } else {
          cardGrad.addColorStop(0, '#552422');
          cardGrad.addColorStop(1, '#291110');
        }
        ctx.fillStyle = cardGrad;
        ctx.beginPath();
        ctx.roundRect(ux, uy, uw, uh, Math.min(4, uw * 0.14));
        ctx.fill();

        // 边框（选中金亮 / 断粮红闪 / 新入场琥珀虚线）
        if (isSelected) {
          ctx.strokeStyle = '#ffe28a';
          ctx.lineWidth = 2.2;
          ctx.stroke();
        } else if (u.starved) {
          ctx.strokeStyle = `rgba(255, 86, 78, ${0.55 + 0.45 * pulse})`;
          ctx.lineWidth = 1.9;
          ctx.stroke();
        } else if (u.justEntered) {
          ctx.strokeStyle = '#f0b84b';
          ctx.lineWidth = 1.6;
          ctx.setLineDash([3, 2]);
          ctx.stroke();
          ctx.setLineDash([]);
        } else {
          ctx.strokeStyle = isAtk ? '#d9b45b' : '#cf605a';
          ctx.lineWidth = 1.1;
          ctx.stroke();
        }

        // 兵种实图（缺失回退步/骑/弓字徽）
        const troopImg = getCanvasAssetImage(getTroopAssetKey(u.category, u.tier));
        const bottomBarsH = isAtk && !boardOnly ? (uh >= 28 ? 8 : 5) : uh >= 28 ? 5 : 3;
        const innerH = Math.max(4, uh - bottomBarsH);
        const catMeta = TROOP_CATEGORY_META[u.category];

        if (troopImg) {
          const imgSize = Math.min(uw * 0.72, innerH * 0.78);
          ctx.drawImage(
            troopImg,
            ux + (uw - imgSize) / 2,
            uy + Math.max(1, (innerH - imgSize) * 0.35),
            imgSize,
            imgSize,
          );
        } else {
          const glyphFont = Math.max(8, Math.min(16, Math.floor(innerH * 0.52)));
          ctx.font = `bold ${glyphFont}px "Noto Serif SC", serif`;
          ctx.fillStyle = catMeta?.color ?? (isAtk ? '#f4e0a8' : '#ffd5d0');
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(catMeta?.short ?? '兵', ux + uw * 0.5, uy + innerH * (uh >= 28 ? 0.38 : 0.5));
        }

        // 阶位标（1~4）
        if (u.tier > 0 && uw >= 18) {
          const br = Math.max(4.5, Math.min(6.5, uw * 0.16));
          const bx = ux + uw - br - 1;
          const by = uy + br + 1;
          ctx.fillStyle = '#c8a253';
          ctx.beginPath();
          ctx.arc(bx, by, br, 0, Math.PI * 2);
          ctx.fill();
          ctx.font = `bold ${Math.max(7, Math.floor(br * 1.35))}px system-ui, sans-serif`;
          ctx.fillStyle = '#11100e';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(String(u.tier), bx, by + 0.5);
        }

        // 兵力数字
        if (uh >= (boardOnly ? 19 : 26)) {
          ctx.font = `bold ${Math.max(7.5, Math.min(boardOnly ? 12 : 9.5, Math.floor(uw * (boardOnly ? .36 : .25))))}px system-ui, sans-serif`;
          ctx.fillStyle = '#f2e8d4';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'bottom';
          if (boardOnly) {
            ctx.strokeStyle = '#080c0d';
            ctx.lineWidth = 2.5;
            ctx.strokeText(fmtCompact(u.count), ux + uw / 2, uy + uh - bottomBarsH - 1);
          }
          ctx.fillText(fmtCompact(u.count), ux + uw / 2, uy + uh - bottomBarsH - 1);
        }

        // 血条
        const bw = Math.max(4, uw - 4);
        const hpPct = Math.max(0, Math.min(1, u.count / Math.max(1, u.maxCount)));
        const hpY = uy + uh - bottomBarsH + 1;
        const hpH = isAtk ? (uh >= 28 ? 3 : 2) : uh >= 28 ? 3.2 : 2;
        ctx.fillStyle = 'rgba(0,0,0,0.72)';
        ctx.fillRect(ux + 2, hpY, bw, hpH);
        ctx.fillStyle = isAtk ? '#4cc99b' : '#df5d56';
        ctx.fillRect(ux + 2, hpY, bw * hpPct, hpH);

        // 攻方金色随军粮草条
        if (isAtk && !boardOnly) {
          const baseGrain = Math.max(1, grainBaselineRef.current.get(u.uid) ?? u.grainRemaining);
          const grainPct = u.starved ? 0 : Math.max(0, Math.min(1, u.grainRemaining / baseGrain));
          const gy = hpY + hpH + 1;
          const gh = uh >= 28 ? 2.6 : 1.8;
          ctx.fillStyle = 'rgba(0,0,0,0.72)';
          ctx.fillRect(ux + 2, gy, bw, gh);
          ctx.fillStyle = grainPct <= 0.2 ? '#ff6f69' : '#f0c351';
          ctx.fillRect(ux + 2, gy, bw * grainPct, gh);
        }

        // 醒目【断粮】红角标 或 【新入】琥珀角标
        if (u.starved) {
          const label = uw >= 28 ? '断粮' : '断';
          const lw = uw >= 28 ? 22 : 11;
          const lh = uw >= 28 ? 11 : 10;
          ctx.fillStyle = '#c4322e';
          ctx.beginPath();
          ctx.roundRect(ux - 1, uy - 2, lw, lh, 2);
          ctx.fill();
          ctx.font = `bold ${uw >= 28 ? 8 : 7.5}px system-ui, sans-serif`;
          ctx.fillStyle = '#fff3d6';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(label, ux - 1 + lw / 2, uy - 2 + lh / 2 + 0.3);
        } else if (u.justEntered) {
          const label = uw >= 28 ? '新入' : '新';
          const lw = uw >= 28 ? 22 : 11;
          const lh = uw >= 28 ? 11 : 10;
          ctx.fillStyle = '#c78922';
          ctx.beginPath();
          ctx.roundRect(ux - 1, uy - 2, lw, lh, 2);
          ctx.fill();
          ctx.font = `bold ${uw >= 28 ? 8 : 7.5}px system-ui, sans-serif`;
          ctx.fillStyle = '#18130c';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(label, ux - 1 + lw / 2, uy - 2 + lh / 2 + 0.3);
        }

        ctx.restore();
      }

      // 9. 攻击连线 / 箭矢 / 雷击
      for (const s of linkVfxRef.current) {
        const p = s.age / s.life;
        const alpha = Math.max(0, 1 - p);
        const fx = ox + (s.fromCol + 0.5) * cellW;
        const fy = oy + (s.fromRow + 0.5) * cellH;
        const tx = ox + (s.toCol + 0.5) * cellW;
        const ty = oy + (s.toRow + 0.5) * cellH;

        ctx.save();
        ctx.globalAlpha = alpha;
        if (s.kind === 'arrow' || s.kind === 'beam') {
          ctx.strokeStyle = s.color;
          ctx.lineWidth = s.kind === 'beam' ? 2.4 : 1.8;
          ctx.beginPath();
          ctx.moveTo(fx, fy);
          ctx.lineTo(tx, ty);
          ctx.stroke();

          const headX = fx + (tx - fx) * Math.min(1, p * 1.4);
          const headY = fy + (ty - fy) * Math.min(1, p * 1.4);
          ctx.fillStyle = s.color;
          ctx.beginPath();
          ctx.arc(headX, headY, s.kind === 'beam' ? 3.2 : 2.2, 0, Math.PI * 2);
          ctx.fill();
        } else if (s.kind === 'slash') {
          ctx.strokeStyle = s.color;
          ctx.lineWidth = 3 * alpha + 0.8;
          ctx.beginPath();
          ctx.arc(tx, ty, cellW * (0.4 + p * 0.35), -Math.PI * 0.8, Math.PI * 0.25);
          ctx.stroke();
        } else {
          ctx.strokeStyle = s.color;
          ctx.lineWidth = 3 * alpha + 0.6;
          ctx.beginPath();
          ctx.moveTo(tx + 5, ty - cellH * 2.2);
          ctx.lineTo(tx - 6, ty - cellH * 1.1);
          ctx.lineTo(tx + 4, ty - cellH * 0.4);
          ctx.lineTo(tx, ty);
          ctx.stroke();
        }
        ctx.restore();
      }

      // 9.5 真实透明 WebP 技能贴图与单格受击特效层（位于部队层之上、飘字层之下）
      for (const a of areaVfxRef.current) {
        const img = getCanvasAssetImage(a.vfxKey);
        if (!img) continue;
        const p = a.age / a.life;
        const alpha = Math.max(0, Math.sin(Math.min(1, p) * Math.PI)) * 0.82;
        if (alpha <= 0.02) continue;
        const cx = ox + (a.centerCol + 0.5) * cellW;
        const cy = oy + (a.centerRow + 0.5) * cellH;
        const span = (a.radius * 2 + 1.35) * cellW * (0.78 + 0.3 * Math.sin(p * Math.PI * 0.5));
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        ctx.globalAlpha = alpha;
        ctx.drawImage(img, cx - span / 2, cy - span / 2, span, span);
        ctx.restore();
      }

      for (const sp of spriteVfxRef.current) {
        const img = getCanvasAssetImage(sp.vfxKey);
        if (!img) continue;
        const p = sp.age / sp.life;
        const alpha = Math.max(0, 1 - p) * 0.85;
        if (alpha <= 0.02) continue;
        const cx = ox + (sp.col + 0.5) * cellW;
        const cy = oy + (sp.row + 0.5) * cellH;
        const sz = cellW * sp.scale * (0.85 + 0.35 * p);
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        ctx.globalAlpha = alpha;
        ctx.drawImage(img, cx - sz / 2, cy - sz / 2, sz, sz);
        ctx.restore();
      }

      // 10. 飘字层
      const stacks = new Map<number, number>();
      for (const f of floatTextsRef.current) {
        const p = f.age / f.life;
        const x = ox + (f.col + 0.5) * cellW;
        const tile = f.row * cols + f.col;
        const stack = stacks.get(tile) ?? 0;
        if (boardOnly) stacks.set(tile, stack + 1);
        const y = oy + (f.row + 0.2) * cellH - p * 26 - 14 * stack;
        ctx.save();
        ctx.globalAlpha = Math.max(0, 1 - Math.pow(p, 1.7));
        ctx.font = 'bold 11.5px "Noto Serif SC", system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.lineWidth = 3;
        ctx.strokeStyle = 'rgba(0,0,0,0.88)';
        ctx.strokeText(f.text, x, y);
        ctx.fillStyle = f.color;
        ctx.fillText(f.text, x, y);
        ctx.restore();
      }

      ctx.restore(); // shake
      ctx.restore(); // dpr
      rafId = window.requestAnimationFrame(render);
    };

    rafId = window.requestAnimationFrame(render);
    return () => window.cancelAnimationFrame(rafId);
  }, [size, computeGridRect, boardOnly]);

  const pointToTile = useCallback(
    (e: React.MouseEvent<HTMLCanvasElement>): GridPos | null => {
      const rect = e.currentTarget.getBoundingClientRect();
      const sx = e.clientX - rect.left;
      const sy = e.clientY - rect.top;
      const { ox, oy, cellW, cellH } = computeGridRect(size.w, size.h, battle.cols, battle.rows);
      const col = Math.floor((sx - ox) / cellW);
      const row = Math.floor((sy - oy) / cellH);
      if (col < 0 || col >= battle.cols || row < 0 || row >= battle.rows) return null;
      return { col, row };
    },
    [computeGridRect, size.w, size.h, battle.cols, battle.rows],
  );

  // 点击棋盘仅作只读检视部队
  const handleCanvasClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const pos = pointToTile(e);
    const select = onInspect ?? setSelectedUnitUid;
    if (!pos) {
      select(null);
      return;
    }
    const unit = battle.units.find(
      (u) =>
        u.alive &&
        !u.retreated &&
        !u.waitingToEnter &&
        u.count > 0 &&
        u.pos.col === pos.col &&
        u.pos.row === pos.row,
    );
    select(unit ? unit.uid : null);
  };

  // store 只浅复制会战；units、recentEvents 等在引擎内原地更新，按会战对象刷新。
  const stats = useMemo(() => {
    let atkTeams = 0;
    let atkTroops = 0;
    let defTeams = 0;
    let defTroops = 0;
    let starvedLive = 0;
    let waitingEntrants = 0;
    for (const u of battle.units) {
      if (!u.alive || u.retreated || u.count <= 0) continue;
      if (u.side === 'attacker') {
        if (u.waitingToEnter) {
          waitingEntrants += 1;
          continue;
        }
        atkTeams += 1;
        atkTroops += u.count;
        if (u.starved) starvedLive += 1;
      } else {
        defTeams += 1;
        defTroops += u.count;
      }
    }
    return { atkTeams, atkTroops, defTeams, defTroops, starvedLive, waitingEntrants };
  }, [battle]);

  // 全局敏捷行动序列条数据（当前大回合混排序列，或 idle 时预览下一大回合序列）
  const sequenceItems = useMemo(() => {
    const unitMap = new Map(battle.units.map((u) => [u.uid, u]));
    const queueUids =
      battle.roundPhase === 'acting' && battle.turnQueue.length > 0
        ? battle.turnQueue
        : previewGlobalTurnQueue(battle);
    const nextIdx =
      battle.roundPhase === 'acting'
        ? queueUids.findIndex((uid, idx) => {
            if (idx < battle.turnCursor) return false;
            const u = unitMap.get(uid);
            return Boolean(u && u.alive && !u.retreated && !u.waitingToEnter && u.count > 0);
          })
        : 0;
    return {
      total: queueUids.length,
      cursor: battle.roundPhase === 'acting' ? Math.min(battle.turnCursor, queueUids.length) : 0,
      nextIdx,
      items: queueUids
        .map((uid, idx) => {
          const unit = unitMap.get(uid);
          if (!unit) return null;
          const effAgi = Number(computeEffectiveAgility(unit).toFixed(3));
          const isCurrent = battle.activeUnitUid === uid;
          const isNext = idx === nextIdx && battle.status === 'ongoing';
          const acted = battle.roundPhase === 'acting' && idx < battle.turnCursor && !isCurrent;
          const dead = !unit.alive || unit.count <= 0;
          const stunned = unit.buffs.some((b) => b.stunned);
          return { uid, idx, unit, effAgi, isCurrent, isNext, acted, dead, stunned };
        })
        .filter((x): x is NonNullable<typeof x> => x !== null),
    };
  }, [battle]);

  const selectedUnit: BattleUnitState | null = useMemo(() => {
    if (!selectedUnitUid) return null;
    return battle.units.find((u) => u.uid === selectedUnitUid) ?? null;
  }, [battle, selectedUnitUid]);

  const lockedTargetUnit: BattleUnitState | null = useMemo(() => {
    if (!selectedUnit?.lockedTargetUid) return null;
    return battle.units.find((u) => u.uid === selectedUnit.lockedTargetUid) ?? null;
  }, [battle, selectedUnit]);

  const quickUnits = useMemo(() => {
    const alive = battle.units.filter((u) => u.alive && !u.retreated && u.count > 0);
    const waiting = alive.filter(u => u.waitingToEnter);
    return waiting.concat(alive.filter(u => !u.waitingToEnter)
      .sort((a, b) => {
        if (a.starved !== b.starved) return a.starved ? -1 : 1;
        if (a.side !== b.side) return a.side === 'attacker' ? -1 : 1;
        return b.count - a.count;
      })
      .slice(0, 8));
  }, [battle]);

  const biome = BIOMES[battle.biome];
  const recentLogs = useMemo(() => battle.recentEvents.slice(-50).reverse(), [battle]);
  const isFinished = battle.status !== 'ongoing';
  const canRetreat = !isFinished && stats.atkTeams + stats.waitingEntrants > 0;
  const entranceLabel = (u: BattleUnitState) => battle.entrances.find(e => e.id === u.entranceId)?.label ?? '入口';

  const selectedUnitGrainInfo = useMemo(() => {
    if (boardOnly || !selectedUnit || selectedUnit.side !== 'attacker') return null;
    const perRound = grainPerRound(
      selectedUnit.count,
      selectedUnit.troopTypeId,
      selectedUnit.stats.battleGrainReducePct,
    );
    const roundsLeft = perRound > 0 ? Math.floor(selectedUnit.grainRemaining / perRound) : 99;
    const baseline = Math.max(1, grainBaselineRef.current.get(selectedUnit.uid) ?? selectedUnit.grainRemaining);
    return { perRound, roundsLeft, baseline };
  }, [battle, selectedUnit, boardOnly]);

  const board = (
    <canvas
      ref={canvasRef}
      aria-label={`${battle.cityName}会战棋盘`}
      style={{ display: 'block', width: '100%', height: '100%', cursor: 'pointer' }}
      onMouseMove={(e) => { hoverTileRef.current = pointToTile(e); }}
      onMouseLeave={() => { hoverTileRef.current = null; }}
      onClick={handleCanvasClick}
    />
  );
  if (boardOnly) return <div ref={containerRef} style={{ width: '100%', height: '100%' }}>{board}</div>;

  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        width: '100%',
        height: '100%',
        background: '#11100e',
        border: '1px solid rgba(200, 162, 83, 0.5)',
        color: '#e8dcc4',
        fontFamily: '"Noto Serif SC", "Songti SC", Georgia, serif',
        overflow: 'hidden',
      }}
    >
      {/* 顶部战况栏 */}
      <div
        style={{
          padding: '9px 14px',
          borderBottom: '1px solid rgba(200, 162, 83, 0.35)',
          background: 'linear-gradient(180deg, #1f1a14 0%, #15120e 100%)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          flexWrap: 'wrap',
          gap: 10,
        }}
      >
        {/* 左侧城名、地貌、城防、兵力对比 */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
            <span style={{ fontSize: 16, fontWeight: 700, color: '#f3e1b9', letterSpacing: 1 }}>
              {battle.cityName}会战
            </span>
            <span
              style={{
                fontSize: 10,
                padding: '1px 6px',
                borderRadius: 3,
                background: 'rgba(200,162,83,0.14)',
                border: '1px solid rgba(200,162,83,0.42)',
                color: '#e2c06e',
              }}
            >
              {battle.cols}×{battle.rows}
            </span>
            {biome && !battle.secretRealmId && (
              <span
                style={{
                  fontSize: 10,
                  padding: '1px 6px',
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
                background: 'rgba(166,44,43,0.22)',
                border: '1px solid rgba(217,97,94,0.55)',
                color: '#ffb5b0',
                display: 'flex',
                alignItems: 'center',
                gap: 3,
              }}
            >
              <Shield size={11} /> {battle.secretRealmId ? '虚拟兵粮 · 世界暂停' : `+${battle.cityDefenseBonusPct}% 防`}
            </span>
          </div>

          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 10,
              fontSize: 12,
              padding: '3px 10px',
              borderRadius: 4,
              background: 'rgba(17,16,14,0.68)',
              border: '1px solid rgba(200,162,83,0.22)',
            }}
          >
            <span style={{ color: '#6fd1b1', fontWeight: 700 }}>
              攻 {stats.atkTeams}队 · {fmt(stats.atkTroops)}
            </span>
            <span style={{ color: '#c8a253' }}>VS</span>
            <span style={{ color: '#e47a77', fontWeight: 700 }}>
              守 {stats.defTeams}队 · {fmt(stats.defTroops)}
            </span>
            {stats.starvedLive > 0 && (
              <span style={{ color: '#ff6f69', fontSize: 11, display: 'flex', alignItems: 'center', gap: 2 }}>
                <Wheat size={11} /> 断粮 {stats.starvedLive}
              </span>
            )}
          </div>
        </div>

        {/* 右侧回合数、倍速控制与观战按钮 */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <div
            style={{
              padding: '4px 10px',
              borderRadius: 4,
              border: '1px solid rgba(200,162,83,0.42)',
              background: 'rgba(17,16,14,0.78)',
              fontSize: 12,
              fontWeight: 700,
              color: '#f2d388',
            }}
          >
            第 {battle.round} 回合
          </div>

          {/* 观战倍速 */}
          <div
            style={{
              display: 'flex',
              borderRadius: 4,
              overflow: 'hidden',
              border: '1px solid rgba(200,162,83,0.4)',
            }}
          >
            {SPEED_OPTIONS.map((opt, idx) => {
              const active = watchSpeed === opt.value;
              return (
                <button
                  key={opt.label}
                  type="button"
                  disabled={isFinished && opt.value !== 0}
                  onClick={() => setWatchSpeed(opt.value)}
                  style={{
                    padding: '5px 8px',
                    border: 'none',
                    borderRight: idx < SPEED_OPTIONS.length - 1 ? '1px solid rgba(200,162,83,0.2)' : 'none',
                    background: active ? '#c8a253' : 'rgba(20,18,14,0.88)',
                    color: active ? '#11100e' : isFinished && opt.value !== 0 ? '#6e6452' : '#e8dcc4',
                    fontSize: 11.5,
                    fontWeight: active ? 700 : 400,
                    cursor: isFinished && opt.value !== 0 ? 'not-allowed' : 'pointer',
                    display: 'flex',
                    alignItems: 'center',
                    gap: 2,
                  }}
                >
                  {opt.value === 0 ? (
                    <Pause size={11} />
                  ) : opt.value <= 1 ? (
                    <Play size={11} />
                  ) : (
                    <FastForward size={11} />
                  )}
                  {opt.label}
                </button>
              );
            })}
          </div>

          <button
            type="button"
            disabled={isFinished}
            onClick={onStepUnit}
            title="按全局敏捷序列逐次推进 1 支部队行动"
            style={{
              padding: '5px 10px',
              borderRadius: 4,
              border: '1px solid rgba(242,211,136,0.55)',
              background: isFinished ? 'rgba(20,18,14,0.5)' : 'rgba(200,162,83,0.18)',
              color: isFinished ? '#6e6452' : '#f5e2b5',
              fontSize: 12,
              fontWeight: 700,
              cursor: isFinished ? 'not-allowed' : 'pointer',
              display: 'flex',
              alignItems: 'center',
              gap: 4,
            }}
          >
            <SkipForward size={13} /> 单步(1队)
          </button>

          <button
            type="button"
            disabled={isFinished}
            onClick={onStepRound}
            title="推进完成当前完整 1 个大回合"
            style={{
              padding: '5px 9px',
              borderRadius: 4,
              border: '1px solid rgba(200,162,83,0.38)',
              background: isFinished ? 'rgba(20,18,14,0.5)' : 'rgba(200,162,83,0.1)',
              color: isFinished ? '#6e6452' : '#d8cbb2',
              fontSize: 11.5,
              cursor: isFinished ? 'not-allowed' : 'pointer',
              display: 'flex',
              alignItems: 'center',
              gap: 4,
            }}
          >
            本回合完结
          </button>

          <button
            type="button"
            disabled={isFinished}
            onClick={onAutoResolve}
            style={{
              padding: '5px 11px',
              borderRadius: 4,
              border: '1px solid #d49b3e',
              background: isFinished
                ? 'rgba(40,34,26,0.5)'
                : 'linear-gradient(180deg, rgba(200,162,83,0.34), rgba(138,104,40,0.52))',
              color: isFinished ? '#6e6452' : '#fff0cf',
              fontSize: 12,
              fontWeight: 700,
              cursor: isFinished ? 'not-allowed' : 'pointer',
              display: 'flex',
              alignItems: 'center',
              gap: 4,
            }}
          >
            <Swords size={13} /> 跳过直出战报
          </button>

          <button
            type="button"
            disabled={!canRetreat}
            onClick={onRetreatAll}
            style={{
              padding: '5px 10px',
              borderRadius: 4,
              border: '1px solid rgba(184,58,54,0.65)',
              background: !canRetreat ? 'rgba(40,22,22,0.4)' : 'rgba(166,44,43,0.24)',
              color: !canRetreat ? '#785d5b' : '#ffb0a8',
              fontSize: 12,
              cursor: !canRetreat ? 'not-allowed' : 'pointer',
              display: 'flex',
              alignItems: 'center',
              gap: 4,
            }}
          >
            <Flag size={12} /> 全军撤退
          </button>

          <button
            type="button"
            onClick={onCloseWatch}
            title={battle.secretRealmId ? '离开观战将立即自动结算试炼' : '退出观战，后台会战随世界时间推进'}
            style={{
              padding: '5px 11px',
              borderRadius: 4,
              border: '1px solid rgba(111,209,177,0.5)',
              background: 'rgba(61,139,116,0.2)',
              color: '#a8f0d8',
              fontSize: 12,
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
              gap: 4,
            }}
          >
            <ArrowLeft size={13} /> {isFinished ? '返回大地图' : battle.secretRealmId ? '结算试炼并返回' : '返回大地图（后台继续演算）'}
          </button>
        </div>
      </div>

      {/* 全局敏捷行动序列条（敌我按有效敏捷降序混排逐次行动） */}
      <div
        style={{
          padding: '6px 12px',
          borderBottom: '1px solid rgba(200, 162, 83, 0.28)',
          background: 'linear-gradient(180deg, #17140f 0%, #12100c 100%)',
          display: 'flex',
          alignItems: 'center',
          gap: 10,
          flexShrink: 0,
        }}
      >
        <div
          style={{
            display: 'flex',
            flexDirection: 'column',
            gap: 2,
            flexShrink: 0,
            paddingRight: 8,
            borderRight: '1px solid rgba(200,162,83,0.25)',
          }}
        >
          <span style={{ fontSize: 11, fontWeight: 700, color: '#f2d388', whiteSpace: 'nowrap' }}>
            全局敏捷行动序列
          </span>
          <span style={{ fontSize: 10, color: '#a89a7e', whiteSpace: 'nowrap' }}>
            指针 {sequenceItems.cursor}/{sequenceItems.total}
            {stats.waitingEntrants > 0 ? ` · 入口待命 ${stats.waitingEntrants} 队` : ''}
          </span>
        </div>

        <div
          style={{
            flex: 1,
            minWidth: 0,
            display: 'flex',
            alignItems: 'center',
            gap: 6,
            overflowX: 'auto',
            paddingBottom: 2,
          }}
        >
          {sequenceItems.items.map((item) => {
            const isAtk = item.unit.side === 'attacker';
            const catMeta = TROOP_CATEGORY_META[item.unit.category];
            const borderColor = item.isCurrent
              ? '#ffe27a'
              : item.isNext
                ? '#f0b84b'
                : isAtk
                  ? 'rgba(111,209,177,0.45)'
                  : 'rgba(228,122,119,0.45)';
            const bg = item.isCurrent
              ? 'linear-gradient(180deg, rgba(200,162,83,0.34), rgba(120,88,28,0.42))'
              : isAtk
                ? 'rgba(24,52,44,0.68)'
                : 'rgba(64,26,24,0.68)';
            return (
              <button
                key={`${item.uid}_${item.idx}`}
                type="button"
                onClick={() => setSelectedUnitUid(item.uid)}
                title={`${item.unit.name} · 有效敏捷 ${item.effAgi} · ${TROOPS[item.unit.troopTypeId]?.name ?? ''} (${fmt(item.unit.count)}兵) · 移动 ${getUnitEffectiveMove(item.unit)} · 射程 ${getUnitEffectiveRange(item.unit)}`}
                style={{
                  flexShrink: 0,
                  padding: '4px 8px',
                  borderRadius: 4,
                  border: `1.5px solid ${borderColor}`,
                  background: bg,
                  opacity: item.dead ? 0.36 : item.acted ? 0.55 : 1,
                  color: '#f2e4c9',
                  cursor: 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  gap: 5,
                  boxShadow: item.isCurrent ? '0 0 12px rgba(255, 224, 118, 0.45)' : 'none',
                }}
              >
                <span style={{ fontSize: 9.5, color: '#cbbca0', fontWeight: 700 }}>
                  #{item.idx + 1}
                </span>
                <span
                  style={{
                    fontSize: 9.5,
                    padding: '0 3px',
                    borderRadius: 2,
                    background: isAtk ? 'rgba(61,139,116,0.45)' : 'rgba(166,44,43,0.45)',
                    color: isAtk ? '#a8f0d8' : '#ffc2be',
                    fontWeight: 700,
                  }}
                >
                  {isAtk ? '攻' : '守'}
                </span>
                <span
                  style={{
                    fontSize: 11,
                    fontWeight: item.isCurrent || item.isNext ? 700 : 500,
                    textDecoration: item.dead ? 'line-through' : 'none',
                    maxWidth: 82,
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap',
                  }}
                >
                  {item.unit.name}
                </span>
                <span style={{ fontSize: 10, color: catMeta?.color ?? '#f2d388', fontWeight: 700 }}>
                  敏{item.effAgi}
                </span>
                {item.isCurrent && (
                  <span
                    style={{
                      fontSize: 9,
                      padding: '0 4px',
                      borderRadius: 2,
                      background: '#ffe27a',
                      color: '#14110e',
                      fontWeight: 800,
                    }}
                  >
                    行动中
                  </span>
                )}
                {!item.isCurrent && item.isNext && (
                  <span
                    style={{
                      fontSize: 9,
                      padding: '0 4px',
                      borderRadius: 2,
                      background: 'rgba(240,184,75,0.28)',
                      color: '#ffe27a',
                    }}
                  >
                    下位
                  </span>
                )}
                {item.dead && (
                  <span style={{ fontSize: 9, color: '#ff7b78' }}>阵亡</span>
                )}
                {item.unit.retreated && <span style={{ fontSize: 9 }}>已撤退</span>}
                {item.unit.waitingToEnter && <span style={{ fontSize: 9 }}>待入场</span>}
                {!item.dead && item.stunned && (
                  <span style={{ fontSize: 9, color: '#d4a6ff' }}>眩晕</span>
                )}
                {!item.dead && !item.stunned && item.unit.starved && (
                  <span style={{ fontSize: 9, color: '#ff8a82' }}>断粮</span>
                )}
              </button>
            );
          })}
        </div>
      </div>

      {/* 主体：左侧中央大网格画布 + 右侧只读部队检视与事件日志 */}
      <div style={{ flex: 1, minHeight: 0, display: 'flex', overflow: 'hidden' }}>
        {/* 中央大网格 Canvas */}
        <div
          ref={containerRef}
          style={{ position: 'relative', flex: 1, minWidth: 0, overflow: 'hidden' }}
        >
          {board}

          {/* 左下角极简图例 */}
          <div
            style={{
              position: 'absolute',
              left: 10,
              bottom: 8,
              display: 'flex',
              flexWrap: 'wrap',
              gap: 10,
              padding: '4px 9px',
              borderRadius: 4,
              background: 'rgba(14,12,10,0.82)',
              border: '1px solid rgba(200,162,83,0.25)',
              fontSize: 10.5,
              color: '#b8aa92',
              pointerEvents: 'none',
            }}
          >
            <span>
              <span
                style={{
                  display: 'inline-block',
                  width: 9,
                  height: 9,
                  border: '1px dashed #e8c474',
                  marginRight: 4,
                  verticalAlign: -1,
                }}
              />
              {battle.secretRealmId ? '试炼固定阵位' : '宽3格进场路口'}
            </span>
            <span>
              <span
                style={{
                  display: 'inline-block',
                  width: 9,
                  height: 4,
                  background: '#f0c351',
                  marginRight: 4,
                  verticalAlign: 1,
                }}
              />
              攻方随军粮条
            </span>
            <span style={{ color: '#ff8a82' }}>【断粮】瘫痪</span>
            {!battle.secretRealmId && <span style={{ color: '#f0b84b' }}>入口待命 · 回合开始按序补空位</span>}
            <span style={{ color: '#9c8f77' }}>全自动演算 · 点击部队只读检视</span>
          </div>

          {/* 战斗结束浮层 */}
          {isFinished && !hideEndBanner && (
            <div
              style={{
                position: 'absolute',
                inset: 0,
                background: 'rgba(10, 9, 7, 0.56)',
                backdropFilter: 'blur(2px)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <div
                style={{
                  padding: '24px 36px',
                  borderRadius: 8,
                  background: 'linear-gradient(180deg, #1f1b14, #14110e)',
                  border: `2px solid ${battle.status === 'attacker_win' ? '#c8a253' : '#a62c2b'}`,
                  boxShadow: '0 20px 60px rgba(0,0,0,0.85)',
                  textAlign: 'center',
                  maxWidth: 420,
                }}
              >
                <div
                  style={{
                    fontSize: 28,
                    fontWeight: 900,
                    letterSpacing: 6,
                    color: battle.status === 'attacker_win' ? '#f2d388' : '#e87872',
                    marginBottom: 10,
                  }}
                >
                  {battle.status === 'attacker_win' ? '破城大捷' : '攻城失利'}
                </div>
                <div style={{ fontSize: 13, color: '#cbbca0', marginBottom: 16, lineHeight: 1.75 }}>
                  历时 <b style={{ color: '#f2d388' }}>{battle.round}</b> 回合 · 歼灭守军{' '}
                  <b style={{ color: '#f2d388' }}>{fmt(battle.totalDefenderKilled)}</b> 人
                  <br />
                  我军战损 <b style={{ color: '#e2a856' }}>{fmt(battle.totalAttackerLost)}</b>（伤兵救治{' '}
                  <b style={{ color: '#5cc09f' }}>{fmt(battle.totalAttackerWounded)}</b>） · 断粮{' '}
                  <b style={{ color: '#ff7b78' }}>{battle.starvedCount}</b> 队次
                </div>
                <div style={{ display: 'flex', justifyContent: 'center', gap: 10 }}>
                  <button
                    type="button"
                    onClick={() => setHideEndBanner(true)}
                    style={{
                      padding: '8px 14px',
                      borderRadius: 4,
                      border: '1px solid rgba(200,162,83,0.4)',
                      background: 'rgba(200,162,83,0.12)',
                      color: '#e8dcc4',
                      fontSize: 12,
                      cursor: 'pointer',
                    }}
                  >
                    回看棋盘
                  </button>
                  <button
                    type="button"
                    onClick={onCloseWatch}
                    style={{
                      padding: '8px 20px',
                      borderRadius: 4,
                      border: '1px solid #f2d388',
                      background: 'linear-gradient(180deg, rgba(61,139,116,0.75), rgba(33,82,67,0.9))',
                      color: '#fff4d6',
                      fontSize: 13,
                      fontWeight: 700,
                      cursor: 'pointer',
                    }}
                  >
                    返回大地图结算
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* 右侧精简只读部队检视与事件日志栏 */}
        <aside
          style={{
            width: 288,
            flexShrink: 0,
            borderLeft: '1px solid rgba(200, 162, 83, 0.32)',
            background: 'linear-gradient(180deg, #171410 0%, #12100d 100%)',
            display: 'flex',
            flexDirection: 'column',
            overflow: 'hidden',
          }}
        >
          {/* 上半：部队只读检视 */}
          <div
            style={{
              padding: '10px 12px',
              borderBottom: '1px solid rgba(200, 162, 83, 0.25)',
              display: 'flex',
              flexDirection: 'column',
              gap: 8,
              maxHeight: '56%',
              overflowY: 'auto',
            }}
          >
            <div style={{ fontSize: 12, fontWeight: 700, color: '#c8a253', letterSpacing: 1 }}>
              部队检视（只读）
            </div>

            {selectedUnit ? (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8, fontSize: 12 }}>
                <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
                  <AssetImage
                    assetKey={getGeneralPortraitKey(selectedUnit.templateId)}
                    alt={selectedUnit.name}
                    style={{
                      width: 48,
                      height: 58,
                      borderRadius: 4,
                      border: `1px solid ${selectedUnit.side === 'attacker' ? '#6fd1b1' : '#e47a77'}`,
                      objectPosition: 'top center',
                      flexShrink: 0,
                    }}
                    fallback={
                      <div
                        style={{
                          width: 48,
                          height: 58,
                          borderRadius: 4,
                          border: `1px solid ${selectedUnit.side === 'attacker' ? '#6fd1b1' : '#e47a77'}`,
                          background: selectedUnit.side === 'attacker' ? '#1c3b32' : '#401e1c',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          fontSize: 18,
                          fontWeight: 700,
                          color: '#f2d388',
                          flexShrink: 0,
                        }}
                      >
                        {selectedUnit.name.slice(0, 1)}
                      </div>
                    }
                  />
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 5, flexWrap: 'wrap' }}>
                      <span style={{ fontSize: 14, fontWeight: 700, color: '#f3e1b9' }}>
                        {selectedUnit.name}
                      </span>
                      <span
                        style={{
                          fontSize: 10,
                          padding: '0px 5px',
                          borderRadius: 3,
                          color: selectedUnit.side === 'attacker' ? '#6fd1b1' : '#e47a77',
                          border: `1px solid ${selectedUnit.side === 'attacker' ? 'rgba(111,209,177,0.5)' : 'rgba(228,122,119,0.5)'}`,
                        }}
                      >
                        {selectedUnit.side === 'attacker' ? '攻方' : '守方'}
                      </span>
                    </div>
                    <div style={{ fontSize: 11, color: '#cbbca0', marginTop: 2 }}>
                      {TROOPS[selectedUnit.troopTypeId]?.name ?? selectedUnit.troopTypeId}（
                      {TROOP_CATEGORY_META[selectedUnit.category]?.label} · T{selectedUnit.tier}）·{' '}
                      <strong style={{ color: '#f2d388' }}>
                        有效敏捷 {Number(computeEffectiveAgility(selectedUnit).toFixed(3))}
                      </strong>
                    </div>
                    <div style={{ fontSize: 10.5, color: selectedUnit.stats.skillId ? '#6fd1b1' : '#a89a7e', marginTop: 2 }}>
                      {selectedUnit.stats.skillId
                        ? `${SKILLS[selectedUnit.stats.skillId].name} · ${selectedUnit.stats.promotionTier}转${isSkillUsableByUnit(selectedUnit) ? '' : '（兵种不符）'}`
                        : '纯数值野怪（无武将技能）'}
                      {' · '}移动 {getUnitEffectiveMove(selectedUnit)} · 射程 {getUnitEffectiveRange(selectedUnit)}
                    </div>
                    <div style={{ display: 'flex', gap: 4, marginTop: 3, flexWrap: 'wrap' }}>
                      <span style={{ fontSize: 10, color: '#9c8f77' }}>
                        {selectedUnit.waitingToEnter ? `${entranceLabel(selectedUnit)} · 未入场` : `坐标 (${selectedUnit.pos.col + 1}, ${selectedUnit.pos.row + 1})`}
                      </span>
                      {selectedUnit.starved && (
                        <span
                          style={{
                            fontSize: 10,
                            padding: '0 4px',
                            borderRadius: 2,
                            background: '#b83630',
                            color: '#fff',
                          }}
                        >
                          断粮瘫痪
                        </span>
                      )}
                      {selectedUnit.justEntered && (
                        <span
                          style={{
                            fontSize: 10,
                            padding: '0 4px',
                            borderRadius: 2,
                            background: '#c78922',
                            color: '#14110e',
                          }}
                        >
                          新入场
                        </span>
                      )}
                      {selectedUnit.retreated && (
                        <span
                          style={{
                            fontSize: 10,
                            padding: '0 4px',
                            borderRadius: 2,
                            background: 'rgba(200,162,83,0.28)',
                            color: '#f2d388',
                          }}
                        >
                          已撤退
                        </span>
                      )}
                    </div>
                  </div>
                </div>

                {/* 实时兵力条 */}
                <div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11, marginBottom: 2 }}>
                    <span style={{ color: '#a89a7e' }}>实时兵力</span>
                    <span style={{ fontVariantNumeric: 'tabular-nums' }}>
                      {fmt(selectedUnit.count)} / {fmt(selectedUnit.maxCount)}
                    </span>
                  </div>
                  <div style={{ height: 6, borderRadius: 3, background: 'rgba(255,255,255,0.08)', overflow: 'hidden' }}>
                    <div
                      style={{
                        width: `${Math.min(100, (selectedUnit.count / Math.max(1, selectedUnit.maxCount)) * 100)}%`,
                        height: '100%',
                        background: selectedUnit.side === 'attacker' ? '#4cc99b' : '#df5d56',
                      }}
                    />
                  </div>
                </div>

                {/* 随军粮草 */}
                {selectedUnit.side === 'attacker' && selectedUnitGrainInfo ? (
                  <div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11, marginBottom: 2 }}>
                      <span style={{ color: selectedUnit.starved ? '#ff7b78' : '#e5be66' }}>
                        随军粮草（约 {selectedUnitGrainInfo.roundsLeft} 回合）
                      </span>
                      <span style={{ fontVariantNumeric: 'tabular-nums' }}>
                        {fmt(selectedUnit.grainRemaining)}
                      </span>
                    </div>
                    <div style={{ height: 5, borderRadius: 3, background: 'rgba(255,255,255,0.08)', overflow: 'hidden' }}>
                      <div
                        style={{
                          width: `${
                            selectedUnit.starved
                              ? 0
                              : Math.min(100, (selectedUnit.grainRemaining / selectedUnitGrainInfo.baseline) * 100)
                          }%`,
                          height: '100%',
                          background: selectedUnit.starved || selectedUnitGrainInfo.roundsLeft <= 3 ? '#e05651' : '#f0c351',
                        }}
                      />
                    </div>
                    <div style={{ fontSize: 10, color: '#9c8f77', marginTop: 2 }}>
                      每回合耗粮约 {fmt(selectedUnitGrainInfo.perRound)} 粮
                    </div>
                  </div>
                ) : (
                  <div style={{ fontSize: 11, color: '#a89a7e' }}>{battle.secretRealmId ? '试炼敌军：无限粮草' : '守军供给：城内府库保障'}</div>
                )}

                {/* 锁定目标 */}
                <div
                  style={{
                    padding: '6px 8px',
                    borderRadius: 4,
                    background: 'rgba(200,162,83,0.07)',
                    border: '1px solid rgba(200,162,83,0.2)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    fontSize: 11,
                  }}
                >
                  <span style={{ color: '#a89a7e', display: 'flex', alignItems: 'center', gap: 4 }}>
                    <Crosshair size={12} color="#c8a253" /> 锁定目标
                  </span>
                  {lockedTargetUnit && lockedTargetUnit.alive ? (
                    <button
                      type="button"
                      onClick={() => setSelectedUnitUid(lockedTargetUnit.uid)}
                      style={{
                        border: 'none',
                        background: 'transparent',
                        color: lockedTargetUnit.side === 'attacker' ? '#6fd1b1' : '#ffb0a8',
                        cursor: 'pointer',
                        fontSize: 11,
                        fontWeight: 700,
                      }}
                    >
                      {lockedTargetUnit.name}（{fmtCompact(lockedTargetUnit.count)}）
                    </button>
                  ) : (
                    <span style={{ color: '#7a705f' }}>暂未锁定</span>
                  )}
                </div>

                {/* 战绩简报 */}
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 4, fontSize: 10.5, textAlign: 'center' }}>
                  <div style={{ padding: '4px', borderRadius: 3, background: 'rgba(255,255,255,0.04)' }}>
                    <div style={{ color: '#8f836c' }}>输出</div>
                    <div style={{ fontWeight: 700, color: '#f2d388' }}>{fmtCompact(selectedUnit.totalDamageDealt)}</div>
                  </div>
                  <div style={{ padding: '4px', borderRadius: 3, background: 'rgba(255,255,255,0.04)' }}>
                    <div style={{ color: '#8f836c' }}>承伤</div>
                    <div style={{ fontWeight: 700 }}>{fmtCompact(selectedUnit.totalDamageTaken)}</div>
                  </div>
                  <div style={{ padding: '4px', borderRadius: 3, background: 'rgba(255,255,255,0.04)' }}>
                    <div style={{ color: '#8f836c' }}>斩敌</div>
                    <div style={{ fontWeight: 700, color: '#e47a77' }}>{fmtCompact(selectedUnit.totalKills)}</div>
                  </div>
                </div>

                {/* Buff 状态 */}
                <div>
                  <div style={{ fontSize: 10.5, color: '#9c8f77', marginBottom: 4 }}>
                    状态与增益（{selectedUnit.buffs.length}）
                  </div>
                  {selectedUnit.buffs.length === 0 ? (
                    <div style={{ fontSize: 10.5, color: '#6e6452' }}>无持续状态</div>
                  ) : (
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
                      {selectedUnit.buffs.map((b) => (
                        <span
                          key={b.id}
                          style={{
                            fontSize: 10,
                            padding: '1px 5px',
                            borderRadius: 3,
                            background: b.kind === 'buff' ? 'rgba(61,139,116,0.28)' : 'rgba(166,44,43,0.32)',
                            border: `1px solid ${b.kind === 'buff' ? 'rgba(111,209,177,0.5)' : 'rgba(228,122,119,0.5)'}`,
                            color: b.kind === 'buff' ? '#a8f0d8' : '#ffb8b2',
                          }}
                        >
                          {b.name} {b.turnsRemaining}R
                        </span>
                      ))}
                    </div>
                  )}
                </div>

                {/* 己方存活部队撤退 */}
                {selectedUnit.side === 'attacker' &&
                  selectedUnit.alive &&
                  !selectedUnit.retreated &&
                  !isFinished && (
                    <button
                      type="button"
                      onClick={() => onRetreatUnit(selectedUnit.uid)}
                      style={{
                        width: '100%',
                        padding: '6px 10px',
                        borderRadius: 4,
                        border: '1px solid rgba(184,58,54,0.7)',
                        background: 'rgba(166,44,43,0.28)',
                        color: '#ffbbb5',
                        fontSize: 12,
                        fontWeight: 700,
                        cursor: 'pointer',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        gap: 5,
                      }}
                    >
                      <Flag size={13} /> 该队撤退
                    </button>
                  )}
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                <div style={{ fontSize: 11, color: '#9c8f77', lineHeight: 1.5 }}>
                  点击棋盘上任意部队只读检视主将头像、兵种阶位、随军粮草、锁定目标与 Buff。
                </div>
                {quickUnits.length > 0 && (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
                    <div style={{ fontSize: 10.5, color: '#c8a253', marginTop: 2 }}>战场焦点部队</div>
                    {quickUnits.map((u) => (
                      <button
                        key={u.uid}
                        type="button"
                        onClick={() => setSelectedUnitUid(u.uid)}
                        style={{
                          width: '100%',
                          padding: '4px 7px',
                          borderRadius: 3,
                          border: '1px solid rgba(200,162,83,0.16)',
                          background: u.side === 'attacker' ? 'rgba(61,139,116,0.1)' : 'rgba(166,44,43,0.1)',
                          color: '#e8dcc4',
                          fontSize: 11,
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          cursor: 'pointer',
                          textAlign: 'left',
                        }}
                      >
                        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {u.waitingToEnter ? `${entranceLabel(u)}待命 · ` : u.starved ? '⚠ ' : ''}
                          {u.name} · {TROOP_CATEGORY_META[u.category]?.short}
                          {u.tier}
                        </span>
                        <span
                          style={{
                            fontSize: 10.5,
                            color: u.side === 'attacker' ? '#6fd1b1' : '#e47a77',
                            fontVariantNumeric: 'tabular-nums',
                          }}
                        >
                          {fmtCompact(u.count)}
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* 下半：滚动战斗日志 */}
          <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
            <div
              style={{
                padding: '7px 12px',
                fontSize: 11.5,
                fontWeight: 700,
                color: '#c8a253',
                borderBottom: '1px solid rgba(200,162,83,0.16)',
                letterSpacing: 1,
              }}
            >
              实时战斗日志
            </div>
            <div
              style={{
                flex: 1,
                overflowY: 'auto',
                padding: '8px 12px',
                display: 'flex',
                flexDirection: 'column',
                gap: 5,
                fontSize: 11,
                lineHeight: 1.45,
              }}
            >
              {recentLogs.length === 0 ? (
                <div style={{ color: '#6e6452' }}>暂无交战记录，等待回合推进。</div>
              ) : (
                recentLogs.map((ev, i) => (
                  <div
                    key={`${ev.round}-${i}-${ev.actorUid}`}
                    style={{
                      color: EVENT_COLOR[ev.action] ?? '#cbbca0',
                      borderBottom: '1px dashed rgba(200,162,83,0.08)',
                      paddingBottom: 4,
                    }}
                  >
                    <span style={{ color: '#8f836c', marginRight: 5 }}>[R{ev.round}]</span>
                    {ev.message}
                  </div>
                ))
              )}
            </div>
          </div>
        </aside>
      </div>
    </div>
  );
};
