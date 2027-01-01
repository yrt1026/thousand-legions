import { poolAfter } from './economy';
import { equipped } from './gear';
import type { Campaign } from './types';

export function dismissBlock(s: Campaign, id: string): string {
  if (s.outcome) return '本局已结束，不可解雇';
  if (s.cyclePending) return '请先完成周目选择';
  if (!Object.hasOwn(s.heroes,id) || Object.hasOwn(s.dismissed,id)) return '该武将已不在册';
  const g = s.heroes[id];
  if (g.status !== 'idle' && g.status !== 'injured') return '正在参战或被占用，不可解雇';
  // 单撤只归还余兵。该将可能已回家，甚至再次出征又返回，但前场经验仍待结算。
  if (Object.values(s.battles).some(b => b.units.some(u => u.side === 'attacker' && u.generalId === id))) {
    return '仍有会战奖励待结算，不可解雇';
  }
  return Object.keys(s.heroes).length <= 1 ? '最后一名武将不可解雇' : '';
}

export function previewDismiss(s: Campaign, id: string) {
  const blocked = dismissBlock(s,id);
  if (blocked) throw new Error(blocked);
  const { name, templateId, level, levelXP, exp, status, injuryDaysRemaining, battlesFought } = s.heroes[id];
  const refund = levelXP + exp;
  const gear = structuredClone(equipped(s,id));
  return { runId:s.runId, cycle:s.cycle, trial:s.trial, id, name, templateId, level, levelXP, exp,
    status, injuryDaysRemaining, battlesFought, gear, refund, before:s.sharedXP ?? 0, after:poolAfter(s,refund * 100) };
}

export function dismissHero(s: Campaign, plan: ReturnType<typeof previewDismiss>) {
  const now = previewDismiss(s,plan.id);
  if (JSON.stringify(now) !== JSON.stringify(plan)) throw new Error('武将、经验或装备已变化，请重新预览解雇');
  const { id, level, levelXP, exp, after } = now;
  // 穿戴关系和部位锁只存在此人身上；删去个体即原件回包，不重建装备。
  s.dismissed[id] = { level, levelXP, exp };
  delete s.heroes[id];
  if (s.heroOrder) s.heroOrder = s.heroOrder.filter(other => other !== id);
  s.sharedXP = after;
  // 实时镜头移除旧人；逐战回放仍可追踪当年的参战者。
  if (s.view) s.view.ids = s.view.ids.filter(other => other !== id);
}
