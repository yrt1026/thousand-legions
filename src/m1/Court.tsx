import { useEffect, useState } from 'react';
import { ROSTER } from './roster';
import { ArtGlyph } from './ArtGlyph';
import { defaults, validateRules, type Scheme } from './rules';
import { readSave, rewardPreview } from './saves';
import { nextScheme } from './debugSchemes';
import type { Campaign } from './types';

const message = (e:unknown) => e instanceof Error ? e.message : '档案操作失败，请检查浏览器存储';
export type Archive = {auto:Campaign|null};
export function useArchive(trial:boolean, visible = true) {
  const [archive, set] = useState<Archive>();
  const [error, warn] = useState('');
  const [revision, refresh] = useState(0);
  useEffect(() => {
    let active = true;
    if (!visible) return;
    set(undefined); warn('');
    void readSave(0,trial).then(auto => {
      if (active) set({auto});
    }, failure => { if (active) warn(message(failure)); });
    return () => { active = false; };
  }, [trial, visible, revision]);
  return {archive, error, retry:() => refresh(n => n+1)};
}

type Source = 'configured' | 'previous';
export function trialPlan(auto:Campaign|null, source?:Source) {
  const next = source === 'previous' ? undefined : nextScheme();
  const prior = source === 'configured' ? undefined : auto?.trialPlan;
  const scheme = next ?? prior ?? {name:'默认试调', values:defaults()};
  const errors = validateRules(scheme.values,ROSTER);
  if (errors.length) throw Error('试调方案与新局不兼容，请返回设置调整。'+errors.join('；'));
  return scheme;
}

// 下局配置优先，仍可显式选用上次试调方案。正式开局不读取试调库。
type StartProps = {
  trial?: boolean; auto?: Campaign | null; disabled?: boolean; restart?: boolean;
  start?: (scheme?: Scheme) => void;
};
export function Selection({trial,auto=null,disabled,restart,start}: StartProps) {
  const [source, select] = useState<Source>();
  const underway = !!auto && !auto.outcome;
  let scheme: Scheme | undefined, error = '';
  if (trial && !underway && !disabled) {
    try { scheme = trialPlan(auto,source); } catch (e) { error = message(e); }
  }
  const previous = !!scheme && scheme === auto?.trialPlan;
  return <>
    {scheme && <small>下局试调 · {scheme.name}</small>}
    {error && <small role="alert">{error}</small>}
    <button data-testid={restart ? 'restart' : trial ? 'new-trial' : 'new-game'}
      disabled={disabled || underway || !start || !!error} className={underway ? '' : 'primary'}
      onClick={() => start?.(scheme)}>{trial ? '试调新局' : '开始新局'} · 前往酒馆</button>
    {trial && !underway && auto?.trialPlan && <button data-testid="trial-source"
      onClick={() => select(previous ? 'configured' : 'previous')}>{previous ? '改用下局配置' : '沿用上局方案'}</button>}
  </>;
}

export function Court({s,trial}:{s:Campaign|null;trial:boolean}) {
  const {archive,error,retry} = useArchive(trial,!s);
  if (s) return <CourtSession auto={s}/>;
  if (archive) return <CourtSession auto={archive.auto}/>;
  return error ? <p role="alert">{error} <button onClick={retry}>重新读取</button></p> : <p>正在读取战绩…</p>;
}

export function CourtSession({auto}:Archive) {
  if (!auto) return <p>暂无征战记录。</p>;
  return <div className="sh-record">
    <ArtGlyph name={auto.outcome === 'victory' || auto.outcome === 'defeat' ? `outcome_${auto.outcome}` : 'nav_records'} size={74}/>
    <div><strong>{auto.outcome === 'victory' ? 'BOSS城大捷' : auto.outcome === 'defeat' ? '战败' : auto.outcome === 'abandon' ? '主动结束' : auto.cyclePending ? 'BOSS城已破' : '征战中'}</strong>
      <small>第 {auto.cycle} 周目 · 第 {Math.floor(auto.day)} 日 · 种子 {auto.seed}</small>
    </div>
    <p>累计攻克 {auto.receipt?.cities ?? rewardPreview(auto).cities} 城 · 招募 {auto.hired.length} 人 · 会战 {auto.reports.length} 场</p>
  </div>;
}
