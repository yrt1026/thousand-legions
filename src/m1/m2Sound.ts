import { getSkillVfxKey } from '../ui/assets/AssetRegistry';
import { soundEngine } from '../ui/audio/soundEngine';
import { activity, type Event } from './m2Field';

// 每个播放窗口独立记账。静音或被引擎限频的事件也消耗掉，后续帧不重试。
export function playBattleSounds(events: Event[], heard: Set<Event>, rate: number, phase: number, reduced: boolean) {
  if (!rate || phase >= 1) return;
  const visible = reduced ? events : activity(events, rate, phase).map(a => a.event);
  for (const e of visible) {
    if (heard.has(e)) continue;
    heard.add(e);
    if (soundEngine.isMuted()) continue;
    if (e.action === 'attack' || e.action === 'counter') {
      soundEngine.playBattleHit(!!e.isCrit || !!e.targetResults?.some(r=>r.critLayers), !!e.isPierce);
    } else if (e.action === 'skill' || (e.skillId && (e.action === 'heal' || e.action === 'buff'))) {
      soundEngine.playSkillCast(getSkillVfxKey(e.skillId));
    } else if (e.action === 'destroy') {
      soundEngine.playUnitDefeat();
    }
  }
}
