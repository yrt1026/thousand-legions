import { useState } from 'react';
import { ArtGlyph } from './ArtGlyph';
import { allocateXP, levelCost, previewXP } from './economy';
import { heroName } from './armoryInfo';
import { attributes, modNames } from './gear.params';
import type { PanelProps } from './panelsShared';
import type { CampaignHero } from './types';

type Props = Pick<PanelProps, 's' | 'run'> & { g: CampaignHero };

export function SharedXP({ s, g, run }: Props) {
  const [target, setTarget] = useState('');
  const [plan, setPlan] = useState<ReturnType<typeof previewXP>>();
  const [notice, setNotice] = useState('');
  const pool = s.sharedXP ?? 0, usable = Math.floor(pool);
  const readOnly = s.outcome ? '本局已结束，仅供查看' : s.cyclePending ? '请先完成周目选择' : Object.keys(s.battles).length ? '会战结束后可分配' : '';
  function preview(level: number | 'all') {
    setNotice('');
    try {
      setPlan(previewXP(s, g.id, level));
    } catch (e) {
      setPlan(undefined);
      setNotice((e as Error).message);
    }
  }
  function confirm() {
    if (!plan) return;
    if (run(draft => allocateXP(draft, plan))) {
      setNotice(`${heroName(s.roster,g.id)} 获得 ${plan.cost} 经验，现为 ${plan.level} 级`);
      setTarget('');
    }
    setPlan(undefined);
  }
  return <section aria-label="共享经验" className="hd-shared">
    <div className="mp-row mp-apart">
      <h3><ArtGlyph name="resource_shared_xp" size={32}/> 共享经验　{pool} 点</h3>
      <span>可用 <b>{usable}</b> 点 · 战后额外入池 {s.rules['xp.shared']}%，零头保留</span>
    </div>
    {readOnly ? <small>{readOnly}</small> : <>
      <div className="mp-row hd-levels">
        <button onClick={() => preview(g.level + 1)}>升 1 级</button>
        <button onClick={() => preview(g.level + 10)}>升 10 级</button>
        <button onClick={() => preview('all')}>使用全部</button>
        <input aria-label="目标等级" placeholder="目标等级" type="number" step="1" min={g.level + 1} value={target}
          style={{width:'8em', minWidth:0}} onChange={e => {setTarget(e.target.value); setPlan(undefined); setNotice('');}}/>
        <button onClick={() => preview(Number(target))}>升至指定等级</button>
      </div>
      <div aria-live="polite">
        {notice && <p>{notice}</p>}
        {plan && <div className="hd-xp-plan">
          <b>{heroName(s.roster,g.id)}　Lv.{plan.from} → Lv.{plan.level}</b>　经验 {plan.current} → {plan.exp} / {levelCost(s.rules, plan.level)}
          <div className="hd-xp-gain">{attributes.map(k => <div key={k}><ArtGlyph name={`stat_${k}`} size={24}/> {modNames[k]}
            <div>{plan.before[k]} → <strong className={plan.after[k] > plan.before[k] ? 'mp-good' : ''}>{plan.after[k]}</strong></div>
          </div>)}</div>
          <div className="mp-row">
            {plan.cost > usable || !plan.cost
              ? <span className="mp-bad">共享经验不足，还差 {Math.max(1, plan.cost - usable)} 点</span>
              : <><span>扣除 {plan.cost} 点，池中剩余 {Math.round(pool*100-plan.cost*100)/100} 点</span>
                <button className="primary" onClick={confirm}>确认分配</button></>}
            <button onClick={() => setPlan(undefined)}>取消</button>
          </div>
        </div>}
      </div>
    </>}
  </section>;
}
