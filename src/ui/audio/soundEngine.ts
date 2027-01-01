/**
 * 王朝霸域 · 音频引擎（真实循环 MP3 BGM + WebAudio 五声音阶古风 SFX 合成兜底）
 * - BGM 通过 AssetRegistry 的 manifest.json 解析，有真实音频即循环播放；缺失则静默跳过（零 404）。
 * - SFX 遵循 D 宫五声音阶（D / E / F# / A / B），首次用户手势自动解锁 AudioContext 与 BGM 播放。
 */

import { resolveAssetUrl } from '../assets/AssetRegistry';

class GuofengSoundEngine {
  private ctx: AudioContext | null = null;
  private muted = false;
  private bgmAudio: HTMLAudioElement | null = null;
  private currentBgmKey: string | null = null;
  private currentBgmUrl: string | null = null;
  private unlockBound = false;
  private lastSfxAt = new Map<string, number>();

  private canTriggerThrottled(tag: string, minIntervalMs = 85): boolean {
    if (this.muted) return false;
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const prev = this.lastSfxAt.get(tag) ?? 0;
    if (now - prev < minIntervalMs) return false;
    this.lastSfxAt.set(tag, now);
    return true;
  }

  private tryPlayExternalSfx(assetKey: string, volume = 0.42): boolean {
    if (this.muted || typeof Audio === 'undefined') return false;
    const url = resolveAssetUrl(assetKey);
    if (!url) return false;
    try {
      const a = new Audio(url);
      a.volume = volume;
      a.play().catch(() => {});
      return true;
    } catch {
      return false;
    }
  }

  private ensureBgmUnlockListener(): void {
    if (this.unlockBound || typeof window === 'undefined') return;
    this.unlockBound = true;
    const onGesture = () => {
      this.ensureCtx();
      this.tryResumeBgm();
    };
    window.addEventListener('pointerdown', onGesture, { passive: true });
    window.addEventListener('keydown', onGesture, { passive: true });
  }

  private tryResumeBgm(): void {
    if (this.muted || !this.bgmAudio || !this.currentBgmUrl) return;
    if (this.bgmAudio.paused) {
      this.bgmAudio.play().catch(() => {
        // 浏览器自动播放策略拦截时静默等待下次手势
      });
    }
  }

  private ensureCtx(): AudioContext | null {
    if (this.muted) return null;
    if (typeof window === 'undefined') return null;
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return null;
    if (!this.ctx) {
      try {
        this.ctx = new AudioCtx();
      } catch {
        return null;
      }
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  public unlock(): void {
    this.ensureBgmUnlockListener();
    this.ensureCtx();
    this.tryResumeBgm();
  }

  public setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.bgmAudio) {
      if (muted) {
        this.bgmAudio.pause();
      } else {
        this.tryResumeBgm();
      }
    }
  }

  public isMuted(): boolean {
    return this.muted;
  }

  /** 根据场景切换循环 BGM（遵循 manifest.json，缺失静默跳过） */
  public setBgmTrack(assetKey: string | null): void {
    if (typeof window === 'undefined' || typeof Audio === 'undefined') return;
    this.ensureBgmUnlockListener();
    this.currentBgmKey = assetKey;

    const url = resolveAssetUrl(assetKey);
    if (!url) {
      this.currentBgmUrl = null;
      if (this.bgmAudio) {
        this.bgmAudio.pause();
      }
      return;
    }

    if (!this.bgmAudio) {
      this.bgmAudio = new Audio();
      this.bgmAudio.loop = true;
      this.bgmAudio.volume = 0.28;
      this.bgmAudio.preload = 'auto';
    }

    if (this.currentBgmUrl !== url) {
      this.currentBgmUrl = url;
      this.bgmAudio.src = url;
      this.bgmAudio.currentTime = 0;
    }

    if (!this.muted) {
      this.tryResumeBgm();
    }
  }

  /** manifest.json 加载完成后重评估当前 BGM 轨 */
  public refreshBgm(): void {
    if (this.currentBgmKey) {
      this.setBgmTrack(this.currentBgmKey);
    }
  }

  private playTone(
    freq: number,
    duration: number,
    type: OscillatorType = 'triangle',
    gainPeak = 0.08,
    delay = 0,
    freqEnd?: number,
  ): void {
    const ctx = this.ensureCtx();
    if (!ctx) return;
    const now = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    if (freqEnd !== undefined) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(20, freqEnd), now + duration);
    }
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(gainPeak, now + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + duration + 0.02);
  }

  /** 玉石清脆点击 */
  public playClick(): void {
    this.playTone(880, 0.09, 'sine', 0.055, 0, 740);
    this.playTone(1318.5, 0.06, 'triangle', 0.025, 0.01);
  }

  /** 筑城 / 科技完成（双音编钟） */
  public playBuildComplete(): void {
    this.playTone(293.66, 0.42, 'triangle', 0.075, 0);
    this.playTone(440, 0.52, 'sine', 0.06, 0.1);
    this.playTone(587.33, 0.65, 'sine', 0.045, 0.22);
  }

  /** 号角募兵 / 招贤 */
  public playRecruitHorn(): void {
    this.playTone(196, 0.45, 'sawtooth', 0.032, 0, 293.66);
    this.playTone(293.66, 0.55, 'triangle', 0.065, 0.08, 293.66);
    this.playTone(440, 0.45, 'triangle', 0.05, 0.24);
  }

  /** 出征三通战鼓 */
  public playMarchDrum(): void {
    this.playTone(115, 0.22, 'sine', 0.14, 0, 52);
    this.playTone(115, 0.22, 'sine', 0.14, 0.2, 52);
    this.playTone(132, 0.36, 'sine', 0.17, 0.4, 48);
  }

  /** 捷报编磬 / 破城 / 轮回 */
  public playVictoryChime(): void {
    const notes = [293.66, 369.99, 440, 587.33, 739.99];
    notes.forEach((freq, idx) => {
      this.playTone(freq, 0.72, 'sine', 0.055, idx * 0.09);
      this.playTone(freq * 2, 0.36, 'triangle', 0.018, idx * 0.09);
    });
  }

  /** 错误/警报低钟 */
  public playError(): void {
    this.playTone(220, 0.16, 'triangle', 0.065, 0, 165);
  }

  /** 战场普攻 / 暴击 / 破击（带 85ms 节流防 8× 倍速爆音，外部 sfx_ 存在优先） */
  public playBattleHit(isCrit = false, isPierce = false): void {
    if (!this.canTriggerThrottled('battle_hit', 85)) return;
    if (this.tryPlayExternalSfx(isCrit ? 'sfx_crit_hit' : 'sfx_blade_hit', 0.32)) return;
    if (isCrit) {
      this.playTone(587.33, 0.14, 'sawtooth', 0.045, 0, 293.66);
      this.playTone(880, 0.18, 'triangle', 0.05, 0.02, 440);
    } else if (isPierce) {
      this.playTone(440, 0.16, 'square', 0.032, 0, 185);
      this.playTone(659.25, 0.12, 'triangle', 0.04, 0.015, 329.63);
    } else {
      this.playTone(329.63, 0.09, 'triangle', 0.038, 0, 185);
    }
  }

  /** 战场绝技释放（按雷/火/治疗/护盾/刀剑差异化古琴与编钟合成） */
  public playSkillCast(vfxKey?: string): void {
    if (!this.canTriggerThrottled('skill_cast', 110)) return;
    if (this.tryPlayExternalSfx('sfx_skill_cast', 0.4)) return;
    if (vfxKey === 'vfx_thunder_strike') {
      this.playTone(185, 0.28, 'sawtooth', 0.06, 0, 62);
      this.playTone(739.99, 0.22, 'triangle', 0.05, 0.02, 293.66);
    } else if (vfxKey === 'vfx_crimson_fire') {
      this.playTone(246.94, 0.3, 'sawtooth', 0.048, 0, 146.83);
      this.playTone(440, 0.26, 'triangle', 0.045, 0.04, 587.33);
    } else if (vfxKey === 'vfx_emerald_heal' || vfxKey === 'vfx_golden_shield') {
      this.playTone(440, 0.28, 'sine', 0.055, 0);
      this.playTone(587.33, 0.34, 'sine', 0.05, 0.07);
      this.playTone(739.99, 0.38, 'triangle', 0.035, 0.14);
    } else {
      this.playTone(369.99, 0.2, 'triangle', 0.055, 0, 587.33);
      this.playTone(587.33, 0.24, 'sine', 0.045, 0.05, 440);
    }
  }

  /** 战场单支部队溃散低沉战鼓 */
  public playUnitDefeat(): void {
    if (!this.canTriggerThrottled('unit_defeat', 130)) return;
    if (this.tryPlayExternalSfx('sfx_unit_destroy', 0.38)) return;
    this.playTone(130.81, 0.26, 'sine', 0.11, 0, 55);
    this.playTone(196, 0.2, 'triangle', 0.045, 0.04, 98);
  }

  /** 战败苍凉降调磬音 */
  public playDefeatChime(): void {
    if (this.muted) return;
    if (this.tryPlayExternalSfx('sfx_battle_defeat', 0.45)) return;
    const notes = [440, 369.99, 329.63, 293.66];
    notes.forEach((freq, idx) => {
      this.playTone(freq, 0.55, 'triangle', 0.05, idx * 0.12);
    });
  }
}

export const soundEngine = new GuofengSoundEngine();
