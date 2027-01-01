// 从 m2-sound 分离。保留真实事件的播放语义，不依赖旧种子第 2 轮指定武将出手。
import { afterEach, expect, it, vi } from 'vitest';
import type { Event } from '../src/m1/m2Field';
import { playBattleSounds } from '../src/m1/m2Sound';
import { soundEngine } from '../src/ui/audio/soundEngine';

afterEach(() => { vi.restoreAllMocks(); soundEngine.setMuted(false); });

it('静音丢弃事件；暂停和过期帧不出声；反击保留暴破，治疗仅施法发声', () => {
  const hit = vi.spyOn(soundEngine,'playBattleHit');
  const skill = vi.spyOn(soundEngine,'playSkillCast');
  const actor = {actorName:'曹操',side:'attacker',message:'反击'} as const;
  const events: Event[] = [{...actor,action:'counter',isCrit:true,isPierce:true},
    {...actor,action:'heal'}, {...actor,action:'heal',skillId:'green_sac'}];
  const heard = new Set<Event>();
  soundEngine.setMuted(true);
  playBattleSounds(events,heard,1,.5,false);
  soundEngine.setMuted(false);
  playBattleSounds(events,heard,1,.55,false);
  playBattleSounds(events,new Set(),0,.5,false);
  playBattleSounds(events,new Set(),1,1,false);
  expect(hit).not.toHaveBeenCalled();
  expect(skill).not.toHaveBeenCalled();
  for (const window of [new Set<Event>(), new Set<Event>()]) {
    vi.clearAllMocks();
    playBattleSounds(events,window,1,0,true);
    playBattleSounds(events,window,1,0,true);
    expect(hit.mock.calls).toEqual([[true,true]]);
    expect(skill.mock.calls).toEqual([['vfx_emerald_heal']]);
  }
});
