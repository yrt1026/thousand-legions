import React, { useEffect, useMemo, useState } from 'react';
import {
  ChevronDown,
  Crown,
  Pause,
  Play,
  RotateCcw,
  Save,
  Sparkles,
  Swords,
  Truck,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { DESTINIES, NOBILITY_RANKS } from '../../data';
import {
  calculateFiefDailyProduction,
  computeEmpireModifiers,
  getSharedWarehouseCap,
} from '../../engine/economy';
import type { ResourceBundle } from '../../types/config';
import type { ClockSpeed } from '../../types/state';
import { AssetImage } from '../assets/AssetImage';
import { formatCompactNumber, RESOURCE_META, UI_ASSET_KEYS } from '../assets/AssetRegistry';
import { useGameStore } from '../../store/useGameStore';

const SPEED_OPTIONS: Array<{ speed: ClockSpeed; label: string; keyHint: string }> = [
  { speed: 0, label: '暂停', keyHint: 'Space' },
  { speed: 1, label: '1×', keyHint: '1' },
  { speed: 2, label: '2×', keyHint: '2' },
  { speed: 4, label: '4×', keyHint: '3' },
  { speed: 8, label: '8×', keyHint: '4' },
];

export const TopChronicleBar: React.FC = () => {
  const game = useGameStore((s) => s.game);
  const muted = useGameStore((s) => s.muted);
  const setSpeed = useGameStore((s) => s.setSpeed);
  const dispatchCommand = useGameStore((s) => s.dispatchCommand);
  const toggleMute = useGameStore((s) => s.toggleMute);
  const setSaveModalOpen = useGameStore((s) => s.setSaveModalOpen);
  const setReincarnateModalOpen = useGameStore((s) => s.setReincarnateModalOpen);
  const returnToTitle = useGameStore((s) => s.returnToTitle);
  const watchBattle = useGameStore((s) => s.watchBattle);
  const navigate = useGameStore((s) => s.navigate);
  const [menu, setMenu] = useState<'pause' | 'battle' | 'resources' | null>(null);
  useEffect(() => {
    if (!menu) return;
    const outside = (e: PointerEvent) => {
      if (!(e.target as Element).closest('[data-chronicle-menu]')) setMenu(null);
    };
    const escape = (e: KeyboardEvent) => { if (e.key === 'Escape') setMenu(null); };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('keydown', escape);
    };
  }, [menu]);

  const stats = useMemo(() => {
    if (!game) return null;
    const mods = computeEmpireModifiers(game);
    const cap = getSharedWarehouseCap(game);
    const daily: ResourceBundle = { food: 0, wood: 0, iron: 0, copper: 0 };
    for (const fief of Object.values(game.fiefs)) {
      const p = calculateFiefDailyProduction(game, fief, mods);
      daily.food += p.food;
      daily.wood += p.wood;
      daily.iron += p.iron;
      daily.copper += p.copper;
    }
    const rank = NOBILITY_RANKS.find((r) => r.rank === game.nobilityRank) ?? NOBILITY_RANKS[0];
    return { mods, cap, daily, rank };
  }, [game]);

  if (!game || !stats) return null;

  const seasonInYear = ((game.quarter - 1) % 4) + 1;
  const dayInSeason = ((game.day - 1) % 30) + 1;
  const seasonLabel = ['春', '夏', '秋', '冬'][seasonInYear - 1] ?? '春';
  const battles = Object.values(game.activeBattles).filter(b => !b.secretRealmId);
  const activeConvoyCount = Object.keys(game.grainConvoys).length;

  return (
    <header className="gf-topbar">
      {/* 左侧：徽章 + 纪年 + 倍速控制 + 自动暂停下拉 */}
      <div className="gf-topbar-left">
        <div className="gf-seal-badge" title={DESTINIES[game.destinyId].description}>{DESTINIES[game.destinyId].name}</div>
        <div className="gf-brand">
          <span className="gf-brand-title">第 {game.ascensionLevel} 周目</span>
          <span className="gf-brand-sub">
            {stats.mods.ownedCitiesCount}/{stats.mods.totalCitiesCount} 城 · 皇城 {Object.values(game.cities).find(c => c.kind === 'luoyang')?.name}
          </span>
        </div>

        <div className="gf-chronicle-date gf-mono" title={`累计第 ${game.day} 游戏日`}>
          <span style={{ color: 'var(--gold-bright)', fontWeight: 700 }}>
            第{game.year}年
          </span>
          <span style={{ color: 'var(--text-secondary)' }}>·</span>
          <span>
            第{seasonInYear}季({seasonLabel})
          </span>
          <span style={{ color: 'var(--text-secondary)' }}>·</span>
          <span>第{dayInSeason}日</span>
        </div>

        <div className="gf-speed-group" aria-label="世界时钟倍速">
          {SPEED_OPTIONS.map((opt) => {
            const active = game.clockSpeed === opt.speed;
            return (
              <button
                key={opt.speed}
                className={`gf-speed-btn ${active ? 'active' : ''} ${opt.speed === 0 ? 'paused' : ''}`}
                onClick={() => setSpeed(opt.speed)}
                title={`快捷键: ${opt.keyHint}`}
              >
                {opt.speed === 0 ? <Pause size={11} /> : opt.speed === 1 ? <Play size={10} /> : null}
                {opt.label}
              </button>
            );
          })}
        </div>

        {/* 自动暂停下拉 */}
        <div data-chronicle-menu style={{ position: 'relative' }}>
          <button
            className="gf-btn gf-btn-sm"
            aria-expanded={menu === 'pause'}
            onClick={() => setMenu(menu === 'pause' ? null : 'pause')}
            title="自动暂停设置"
          >
            自停 <ChevronDown size={12} />
          </button>
          {menu === 'pause' && (
            <div className="gf-popover" style={{ left: 0, right: 'auto' }}>
              <div
                style={{
                  fontSize: 11,
                  fontWeight: 700,
                  color: 'var(--gold-bright)',
                  marginBottom: 6,
                  display: 'flex',
                  justifyContent: 'space-between',
                }}
              >
                <span>事件自动暂停</span>
                <button
                  style={{
                    background: 'none',
                    border: 'none',
                    color: 'var(--text-secondary)',
                    cursor: 'pointer',
                    fontSize: 11,
                  }}
                  onClick={() => setMenu(null)}
                >
                  关闭
                </button>
              </div>
              {(
                [
                  { key: 'onArrivalBattle', label: '部队抵城待战时暂停' },
                  { key: 'onTechUnlock', label: '科技研发完成时暂停' },
                  { key: 'onFamousCapture', label: '攻克历史名城时暂停' },
                  { key: 'onWarehouseFull', label: '国库达到 95% 预警暂停' },
                ] as const
              ).map((item) => (
                <label
                  key={item.key}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 7,
                    padding: '4px 2px',
                    fontSize: 11.5,
                    cursor: 'pointer',
                    color: 'var(--text-primary)',
                  }}
                >
                  <input
                    type="checkbox"
                    checked={game.autoPause[item.key]}
                    onChange={(e) =>
                      dispatchCommand({
                        type: 'UPDATE_AUTO_PAUSE',
                        settings: { [item.key]: e.target.checked },
                      })
                    }
                  />
                  <span>{item.label}</span>
                </label>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* 中部：四大资源 + 黄金 + 爵位 */}
      <div className="gf-topbar-center">
        {(['food', 'wood', 'iron', 'copper'] as const).map((key) => {
          const rm = RESOURCE_META[key];
          const val = game.resources[key];
          const rate = stats.daily[key];
          const pct = stats.cap > 0 ? Math.min(100, Math.round((val / stats.cap) * 100)) : 0;
          return (
            <div
              key={key}
              className="gf-res-pill"
              title={`${rm.label}：${Math.round(val).toLocaleString()} / 仓库上限 ${stats.cap.toLocaleString()}（日产 +${rate.toLocaleString()}）`}
            >
              <div className="gf-res-pill-top">
                <span style={{ color: rm.color, fontWeight: 700 }}>{rm.short}</span>
                <span className="gf-res-val">{formatCompactNumber(val)}</span>
                <span className="gf-res-rate">+{formatCompactNumber(rate)}</span>
              </div>
              <div className="gf-res-bar">
                <div
                  className="gf-res-bar-fill"
                  style={{
                    width: `${pct}%`,
                    background: pct >= 95 ? 'var(--crimson-bright)' : rm.barColor,
                  }}
                />
              </div>
            </div>
          );
        })}

        <div className="gf-gold-pill" title="黄金（开垦荒地 / 高级酒馆 / 仓库启用 / 商店），轮回时清空">
          <span>金</span>
          <span>{game.gold.toLocaleString()}</span>
        </div>

        <div data-chronicle-menu className="wc53-menu">
          <button className="gf-btn gf-btn-sm" aria-expanded={menu === 'resources'}
            onClick={() => setMenu(menu === 'resources' ? null : 'resources')}>资源详情 <ChevronDown size={12} /></button>
          {menu === 'resources' && <section className="gf-popover wc53-resources">
            <strong>国库 · 仓库上限 {stats.cap.toLocaleString()}</strong>
            {(['food', 'wood', 'iron', 'copper'] as const).map(key => <div key={key}>
              <span style={{ color: RESOURCE_META[key].color }}>{RESOURCE_META[key].label}</span>
              <span>{Math.floor(game.resources[key]).toLocaleString()}</span>
              <span>日产 +{stats.daily[key].toLocaleString()}</span>
            </div>)}
            <div>黄金 <b>{game.gold.toLocaleString()}</b> 轮回清空</div>
          </section>}
        </div>
        <button
          className="gf-badge gf-badge-gold"
          style={{ padding: '4px 8px', fontSize: 11, cursor: 'pointer' }}
          onClick={() => navigate({ panel: 'court', tab: 'nobility' })}
          title={`爵位加成：全军攻防 +${stats.rank.atkDefBonusPct}%，带兵 +${stats.rank.maxTroopsBonusPct}%`}
        >
          <Crown size={12} /> 爵位 · {stats.rank.name}
        </button>
      </div>

      {/* 右侧：活跃会战 / 运粮队 / 手动轮回 / 静音 / 存档 / 主菜单 */}
      <div className="gf-topbar-right">
        <div data-chronicle-menu className="wc53-menu">
          <button className={`gf-btn gf-btn-sm ${battles.length ? 'gf-btn-crimson' : ''}`}
            disabled={!battles.length && menu !== 'battle'} aria-expanded={menu === 'battle'}
            onClick={() => {
              if (menu === 'battle') setMenu(null);
              else if (battles.length === 1) watchBattle(battles[0].cityId);
              else setMenu('battle');
            }} title={battles.length ? '进入实时战场观战' : '暂无交战中的城池'}>
            <Swords size={12} /> 交战 {battles.length}{battles.length > 1 && <ChevronDown size={12} />}
          </button>
          {menu === 'battle' && <section className="gf-popover wc53-battles">
            <strong>选择实时战场</strong>
            {!battles.length && <span>会战已结束，请查看战报。</span>}
            {battles.map(b => <button key={b.id} className="gf-btn gf-btn-sm"
              onClick={() => { setMenu(null); watchBattle(b.cityId); }}>
              {b.cityName} · 第 {b.round} 回合
            </button>)}
          </section>}
        </div>
        <button className="gf-btn gf-btn-sm" title="管理运粮队与自动运粮路线"
          onClick={() => navigate({ panel: 'dispatch', mode: 'grain', tab: 'routes' })}>
          <Truck size={12} /> 运粮 {activeConvoyCount}
        </button>
        {game.phase === 'luoyang_conquered' && (
          <button
            className="gf-btn gf-reincarnate-btn"
            onClick={() => setReincarnateModalOpen(true)}
            title="皇城已克，可继续征战或手动轮回"
          >
            <AssetImage
              assetKey={UI_ASSET_KEYS.luoyangReincarnateBtn}
              alt="王朝轮回徽记"
              style={{ width: 16, height: 16, borderRadius: 3 }}
              fallback={<Sparkles size={13} />}
            />
            开启王朝轮回
          </button>
        )}
        <button
          className="gf-btn gf-btn-icon"
          onClick={toggleMute}
          title={muted ? '开启音效' : '静音'}
        >
          {muted ? <VolumeX size={14} /> : <Volume2 size={14} />}
        </button>
        <button className="gf-btn gf-btn-sm" onClick={() => setSaveModalOpen(true)}>
          <Save size={13} /> 存档
        </button>
        <button className="gf-btn gf-btn-sm" onClick={returnToTitle} title="保存进度并返回主菜单，弃局需另行确认">
          <RotateCcw size={13} /> 保存退出
        </button>
      </div>
    </header>
  );
};
