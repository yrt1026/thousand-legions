import { useState } from 'react';
import { GearIcon, gearTitle, heroName, qualities, slotNames } from './armoryInfo';
import { dismissBlock, dismissHero, previewDismiss } from './dismiss';
import { modNames } from './gear';
import type { PanelProps } from './panelsShared';
import type { CampaignHero } from './types';

type Props = Pick<PanelProps,'s' | 'run'> & { g: CampaignHero };

export function DismissHero({ s, g, run }: Props) {
  const [plan, setPlan] = useState<ReturnType<typeof previewDismiss>>();
  const [error, setError] = useState('');
  const blocked = dismissBlock(s,g.id);
  function preview() {
    setError('');
    try { setPlan(previewDismiss(s,g.id)); }
    catch (e) { setError((e as Error).message); }
  }
  function confirm() {
    if (!plan) return;
    if (!run(draft => dismissHero(draft,plan))) setError('未解雇，请核对当前状态后重新预览。');
    setPlan(undefined);
  }
  return <section aria-label="解雇武将" className="hd-dismiss">
    {!plan ? <div className="mp-row">
      <button className="danger" data-dismiss={g.id} disabled={!!blocked} onClick={preview}>解雇武将</button>
      <small role="status">{blocked || error || '先预览返还经验与装备，再确认解雇。'}</small>
    </div> : <div role="group" aria-label="解雇确认">
      <b>{heroName(s.roster,plan.id)}　Lv.{plan.level}</b>　<span className="mp-bad">解雇不可撤销，不退招募费用。</span>
      <p>返还经验 <strong className="mp-good">{plan.refund}</strong>（升级已用 {plan.levelXP} + 当前余量 {plan.exp}）
        <br/>共享经验池 {plan.before} → {plan.after}，不再计算加成或共享提成。</p>
      {g.skillGrowth && <p className="mp-bad">个人永久成长与实损进度不返还、不转移。</p>}
      <b>装备原样回包{!plan.gear.length && '：无'}</b>
      {plan.gear.map(item => <div key={item.id} className="hd-return">
        <GearIcon slot={item.slot} quality={item.quality} size={34}/> {slotNames[item.slot]} · {gearTitle(item)} · {qualities[item.quality-1]}品 · 强化 +{item.h ?? 0}
        {item.sockets?.map((gem,i) => gem && <span key={i}> · {modNames[gem.key]}宝石 {gem.level} 级</span>)}
        <small>〔{item.id}〕{item.locked && '锁售'}</small></div>)}
      <div className="mp-row" style={{marginTop:8}}>
        <button autoFocus onClick={() => setPlan(undefined)}>取消</button>
        <button className="danger" disabled={!!blocked} onClick={confirm}>确认解雇</button>
        {blocked && <small role="status">{blocked}</small>}
      </div>
    </div>}
  </section>;
}
