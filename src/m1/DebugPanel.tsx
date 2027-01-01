import { useEffect, useMemo, useRef, useState } from 'react';
import { ArtGlyph } from './ArtGlyph';
import type { Campaign } from './types';
import { readSave } from './saves';
import type { Param, Values } from './params';
import { ROSTER, type Roster } from './roster';
import { conditionalOdds, currentParameter, defaults, GROUPS, legalRange, newGameOnly, parameterSearch, timing, validateRules, weightOdds, type Scheme } from './rules';
import {
  compareTable, projectTrial, restoreGroup,
  currentCatalog, DEFAULT_NAME, exportScheme, nextScheme, parseScheme, removeScheme, savedSchemes, saveScheme, setNextScheme, trialFrom,
} from './debugSchemes';
import './debug.css';

export { nextScheme };
type Props = { s: Campaign | null; close: () => void; apply: (next: Campaign) => void };
type Action = 'current' | 'next' | 'save';
const message = (e: unknown) => e instanceof Error ? e.message : '方案操作失败';
const size = 50;
const reviewSize = 100;
const defaultTrial = '默认试调';
function load(r: Roster) {
  const errors: string[] = [];
  let bank: Scheme[] = [], next: Scheme | undefined;
  try { bank = savedSchemes(r); } catch (e) { errors.push(`方案库：${message(e)}`); }
  try { next = nextScheme(); } catch (e) { errors.push(`下局：${message(e)}`); }
  return { bank, next, errors };
}
function download(a: Scheme, r: Roster) {
  const url = URL.createObjectURL(new Blob([exportScheme(a, r)], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = `M7-方案-${a.name}.json`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
function preview(p: Param, action: Action, existing: boolean) {
  if (action === 'save') return '仅预存，不应用';
  if (action === 'next') return `试调下局 · ${timing(p)}`;
  return newGameOnly(p) || !existing ? '仅试调新局，本局不变' : `试调 · ${timing(p)}`;
}

const pct = (n?: number) => n === undefined ? '无效' : `${Number(n.toPrecision(6))}%`;

function Categories({ group, differs, select }: { group: string; differs: Param[]; select: (group: string) => void }) {
  const [compact, setCompact] = useState(false);
  useEffect(() => {
    const narrow = window.matchMedia('(max-width: 1000px), (max-height: 580px)');
    const update = () => setCompact(narrow.matches);
    update();
    narrow.addEventListener('change', update);
    return () => narrow.removeEventListener('change', update);
  }, []);
  const counts = new Map<string, number>();
  for (const p of differs) counts.set(p.group, (counts.get(p.group) ?? 0) + 1);
  return <nav className="dbg-categories" aria-label="参数分区">
    <b><ArtGlyph name="action_filter"/>参数分类</b>
    <select aria-label="参数分类" data-testid="debug-group" size={compact ? 1 : GROUPS.length + 1} value={group} onChange={e => select(e.target.value)}>
      <option value="">全部分类</option>
      {GROUPS.map(g => <option key={g} value={g}>{g}{counts.has(g) && ` · ${counts.get(g)} 项改动`}</option>)}
    </select>
  </nav>;
}

function Odds({ s, current, values, back }: { s: Campaign | null; current: Values; values: Values; back: () => void }) {
  const [proposed, choose] = useState(true);
  const [domain, show] = useState('tavern');
  const rows = useMemo(() => {
    if (!proposed || !s) return conditionalOdds(proposed ? values : current, s ?? undefined);
    return conditionalOdds(values, s, projectTrial(s, values).values);
  }, [s, current, values, proposed]);
  const active = rows.find(row => row.id === domain) ?? rows[0];
  return <>
    <h3>实际条件概率 · {proposed ? '拟修改值预览' : s ? '当前局内值' : '当前下局配置'}</h3>
    <p>参数表列基础分布。此处按合格池逐抽折算；已生成结果不变，不推进随机序列。{s ? '沿用本局进度及锁定状态，新局地图仅作生成示例。' : '尚未选将，局内排除结果请开局后查看。'}</p>
    <div className="dbg-tools">
      {rows.map(row => <button key={row.id} data-testid={`odds-${row.id}`} aria-pressed={row === active} onClick={() => show(row.id)}>{row.title}</button>)}
    </div>
    <div className="dbg-scroll dbg-odds" data-testid="debug-odds-lines" key={`${domain}-${proposed}`}>
      {active?.lines.map((line, i) => <p key={i}>{line}</p>)}
    </div>
    <footer>
      <button data-testid="debug-odds-toggle" onClick={() => choose(!proposed)}><ArtGlyph name="action_swap"/>{proposed ? '查看当前值' : '查看拟修改值'}</button>
      <button data-testid="debug-odds-back" onClick={back}><ArtGlyph name="action_back"/>返回编辑</button>
    </footer>
  </>;
}

export function DebugPanel({ s, close, apply }: Props) {
  const roster = s?.roster ?? ROSTER;
  const compatible = useMemo(() => currentCatalog(roster), [roster]);
  const standard = useMemo(() => defaults(roster), [roster]);
  const [{ bank, next: selectedNext, errors }, reload] = useState(() => load(roster));
  // 未指定下局时，沿用此前试调档的完整数值方案，不写入正式配置。
  const [inherited, inherit] = useState<Scheme>();
  const next = selectedNext ?? (compatible ? s?.trialPlan ?? inherited : undefined);
  useEffect(() => {
    if (next || !compatible) return;
    let live = true;
    readSave(0, true).then(auto => {
      if (!live || !auto) return;
      if (currentCatalog(auto.roster)) inherit(auto.trialPlan ?? { name: auto.trial!, values: auto.rules });
      else tell('试调档名册已变化，请指定新的试调下局配置。');
    }, e => { if (live) tell(`未能读取上次试调方案：${message(e)}`); });
    return () => { live = false; };
  }, [compatible, next]);
  const current = s?.rules ?? next?.values ?? standard;
  const [editedName, setName] = useState<string>();
  const name = editedName ?? (s ? s.trial ?? '' : next?.name ?? '');
  const [draft, setValues] = useState<Values>();
  const values = draft ?? s?.trialPlan?.values ?? current;
  const table = useMemo(() => compareTable(roster).filter(currentParameter), [roster]);
  const [query, search] = useState('');
  const [group, selectGroup] = useState('');
  const [when, selectWhen] = useState('');
  const times = useMemo(() => [...new Set(table.map(timing))], [table]);
  const [only, filter] = useState(false);
  const [offset, page] = useState(0);
  const [reviewStart, reviewPage] = useState(0);
  const [notice, tell] = useState('');
  const [action, review] = useState<Action>();
  const [odds, showOdds] = useState(false);
  const file = useRef<HTMLInputElement>(null);
  const changed = (p: Param) => values[p.key] !== current[p.key];
  const differs = useMemo(() => table.filter(changed), [table, values, current]);
  const againstDefault = useMemo(() => Object.keys(values).length !== Object.keys(standard).length ||
    table.some(p => values[p.key] !== standard[p.key]), [table, values, standard]);
  const scheme = { name: name.trim() || '自定试调', values };
  const nextDefault = !againstDefault && !name.trim();
  const violations = useMemo(() => validateRules(values, roster), [values, roster]);
  const baseOdds = useMemo(() => weightOdds(table, current), [table, current]);
  const editedOdds = useMemo(() => values === current ? baseOdds : weightOdds(table, values), [table, values, current, baseOdds]);
  const find = useMemo(() => parameterSearch(table), [table]);
  const matches = useMemo(() => find(query, group, when), [find, query, group, when]);
  const list = only ? matches.filter(changed) : matches;
  const start = offset < list.length ? offset : 0;
  const baseline = action === 'next' ? next?.values ?? standard : current;
  const diff = useMemo(() => {
    if (!action) return [];
    const changedRows = baseline === current ? differs : compareTable(roster, baseline, values).filter(p => currentParameter(p) && values[p.key] !== baseline[p.key]);
    return GROUPS.flatMap(g => changedRows.filter(p => p.group === g));
  }, [action, current, baseline, differs, roster, values]);
  const visibleDiff = diff.slice(reviewStart, reviewStart + reviewSize);
  const conflicts = useMemo(() => s && action === 'current' ? projectTrial(s, values).errors : [], [s, action, values]);
  const blocked = conflicts.length > 0;

  function attempt(task: () => void) {
    try { task(); } catch (error) { tell(message(error)); }
  }
  function edit(a: Scheme, msg: string) {
    setValues(a.values); setName(a.name); search(''); selectGroup(''); selectWhen(''); filter(false); page(0); tell(msg);
  }
  function choose(key: string) {
    if (key === 'default') edit({ name: '', values: standard }, '默认方案只读，当前编辑的是副本');
    if (key === 'current' && s) edit({ name: s.trial ?? '', values: s.rules }, '已载入本局实际值');
    if (key === 'trial' && s?.trialPlan) edit(s.trialPlan, '已载入本局完整试调方案，含新局项');
    if (key === 'next') edit(next ?? { name: '', values: standard }, '已载入下局配置');
    if (key.startsWith('bank-')) edit(bank[Number(key.slice(5))], '已载入预存方案，未应用');
  }
  function begin(target: Action) {
    if (target === 'save' && !name.trim()) { tell('请填写另存方案名'); return; }
    tell(''); reviewPage(0); review(target);
  }
  function confirm() {
    if (violations.length || blocked) return;
    if (action === 'current' && s) { apply(trialFrom(s, scheme)); return; }
    if (action === 'next') {
      // 显式恢复默认也要覆盖旧试调档的后备方案，不能因删除键而重新启用旧值。
      const plan = nextDefault ? { name: defaultTrial, values: standard } : scheme;
      setNextScheme(plan);
      tell(`试调下局配置「${plan.name}」，已有进度和正式档不变`);
    } else {
      saveScheme(scheme, roster);
      tell(`已另存「${scheme.name}」· 预存未用，本局与下局均未改变`);
    }
    reload(load(roster)); review(undefined);
  }
  function change(p: Param, n: number) { setValues({ ...values, [p.key]: n }); tell(''); }
  const selected = bank.find(a => a.name === name.trim());
  const actual = (a: Scheme, proposal?: string, rules?: Values) => a.name === proposal && rules &&
    Object.keys(rules).length === Object.keys(a.values).length && Object.keys(rules).every(k => rules[k] === a.values[k]);
  return <div className="sh-veil"><section className="sh-dialog wide dbg" role="dialog" aria-modal="true" aria-label="数值调试" data-testid="debug-panel">
    <header><h2><ArtGlyph name="action_settings" size={26}/>数值调试</h2>
      <span data-testid="debug-active">{s ? <>本局{ s.trial ? '试调' : '正式' } · <b>{s.trial ?? DEFAULT_NAME}</b>　</> : '正式档使用默认方案　'}试调下局配置 · <b>{next?.name ?? (errors.some(e => e.startsWith('下局')) ? '读取失败' : DEFAULT_NAME)}</b></span>
      <button data-testid="debug-close" onClick={() => odds ? showOdds(false) : action ? review(undefined) : close()}><ArtGlyph name="action_back"/>返回</button>
    </header>
    {errors.length > 0 && <div className="dbg-error" role="alert"><ArtGlyph name="warn"/>{errors.join('\n')}</div>}
    {notice && <div className="dbg-note" role="status" data-testid="debug-message">{notice}</div>}
    {!compatible && <div className="dbg-note">本局名册与新局不同；方案、重置与试调使用本局名册。请到主菜单设置下局参数。</div>}
    {odds ? <Odds s={s} current={current} values={values} back={() => showOdds(false)}/> : action ? <>
      <h3 data-testid="debug-review">{action === 'save' ? '另存方案' : action === 'current' ? (s?.trial ? '同档续调' : '从当前进度试调') : '试调下局使用'} · {action === 'next' && nextDefault ? defaultTrial : scheme.name}</h3>
      <p>{action === 'save' ? '仅存副本，不影响本局或下局。' : action === 'next' ? '仅替换试调下局配置，不覆盖已有进度。' : <>{s?.trial ? '继续使用此试调档。' : '复制暂停位置；有未结束的试调局时请先结束。'}试调档与正式档隔离。已开战含增援仍用原战斗规则，未结算收益用新值。已展示的商品不换货、不改价；军略和酒馆候选不重抽。伤退、守军和已有装备不重算。{selectedNext && `已指定的试调下局配置「${selectedNext.name}」优先。`}</>}</p>
      {conflicts.length > 0 && <div className="dbg-error" role="alert"><ArtGlyph name="invalid"/>本局锁定值与方案冲突，未应用：{'\n'}{conflicts.join('\n')}</div>}
      <div className="dbg-scroll" key={reviewStart} data-testid="debug-diff">
        <div className="dbg-head">{action === 'next' ? '相对下局配置' : s ? '相对本局实际值' : '相对当前配置'} · {diff.length} 项差异</div>
        {GROUPS.map(g => {
          const rows = visibleDiff.filter(p => p.group === g);
          return rows.length ? <section key={g}><h3>{g}</h3>{rows.map(p => <div className="dbg-diff" key={p.key} data-diff={p.key}>
            <span>{p.label}<small>{p.key}</small></span><b>{baseline[p.key] ?? '新增'} → {values[p.key] ?? '删除'} {p.unit}</b><span>{preview(p, action, Object.hasOwn(current, p.key) && Object.hasOwn(values, p.key))}</span>
          </div>)}</section> : null;
        })}
      </div>
      <footer>
        {diff.length > reviewSize && <>
          <span>{reviewStart + 1}–{reviewStart + visibleDiff.length} / {diff.length} 项</span>
          <button disabled={!reviewStart} onClick={() => reviewPage(reviewStart - reviewSize)}><ArtGlyph name="action_page_prev"/>上一页</button>
          <button data-testid="debug-diff-next" disabled={reviewStart + reviewSize >= diff.length} onClick={() => reviewPage(reviewStart + reviewSize)}>下一页<ArtGlyph name="action_page_next"/></button>
        </>}
        <button data-testid="debug-cancel" onClick={() => { review(undefined); tell(''); }}><ArtGlyph name="action_cancel"/>返回编辑</button>
        <button className="primary" data-testid="debug-confirm" disabled={blocked} onClick={() => attempt(confirm)}><ArtGlyph name="action_confirm"/>确认{action === 'save' ? '另存' : '应用'}</button>
      </footer>
    </> : <>
      <div className="dbg-tools dbg-schemes" role="group" aria-label="试调方案">
        <b><ArtGlyph name="archive_read" size={24}/>方案库</b>
        <select aria-label="载入方案" data-testid="debug-schemes" value="" onChange={e => choose(e.target.value)}>
          <option disabled value="">载入方案 · {bank.length} 份预存</option>
          <option value="default">默认方案 · 只读</option>{s && <option value="current">本局实际值</option>}{s?.trialPlan && <option value="trial">本局完整试调方案</option>}<option disabled={!compatible} value="next">试调下局配置</option>
          {bank.map((a, i) => <option key={a.name} value={`bank-${i}`}>{a.name} · {actual(a, s?.trial, s?.rules) ? '本局生效' : compatible && actual(a, next?.name, next?.values) ? '下局生效' : '预存未用'}</option>)}
        </select>
        <input data-testid="debug-name" aria-label="方案名" placeholder="另存方案名" value={name} onChange={e => { setName(e.target.value); tell(''); }}/>
        <button data-testid="debug-save" disabled={!!violations.length} onClick={() => begin('save')}><ArtGlyph name="archive_save"/>另存</button>
        <button data-testid="debug-copy" onClick={() => { setName(`${name.trim() || (againstDefault ? scheme.name : DEFAULT_NAME)} · 副本`); tell('已复制到编辑区，另存后保留'); }}>复制</button>
        <button data-testid="debug-import" onClick={() => file.current?.click()}><ArtGlyph name="archive_import"/>导入</button>
        <input type="file" hidden ref={file} data-testid="debug-file" accept=".json,application/json" onChange={async e => {
          const input = e.currentTarget, data = input.files?.[0]; input.value = '';
          if (!data) return;
          try { edit(parseScheme(await data.text(), roster), '已导入编辑区，未保存、未应用'); } catch (error) { tell(message(error)); }
        }}/>
        <button data-testid="debug-export" disabled={!!violations.length} onClick={() => attempt(() => download(scheme, roster))}><ArtGlyph name="archive_export"/>导出</button>
        {selected && <button className="danger" data-testid="debug-delete" onClick={() => attempt(() => {
          if (!window.confirm(`删除预存「${selected.name}」？不会改变已应用的参数。`)) return;
          removeScheme(selected.name, roster); reload(load(roster)); tell('只删除了预存方案');
        })}><ArtGlyph name="action_delete"/>删除预存</button>}
      </div>
      <div className="dbg-workspace">
        <Categories group={group} differs={differs} select={g => { selectGroup(g); page(0); }}/>
        <div className="dbg-tools dbg-filters" role="search" aria-label="参数筛选">
          <label className="dbg-find"><ArtGlyph name="action_search"/>
            <input type="search" data-testid="debug-search" aria-label="搜索参数" placeholder="武将 / 技能 / 军略 / 参数名（空格组合）" value={query} onChange={e => { search(e.target.value); page(0); }}/>
          </label>
          <select aria-label="生效时机" data-testid="debug-timing" value={when} onChange={e => { selectWhen(e.target.value); page(0); }}>
            <option value="">全部时点</option>{times.map(t => <option key={t}>{t}</option>)}
          </select>
          <label><input type="checkbox" data-testid="debug-only" checked={only} onChange={e => { filter(e.target.checked); page(0); }}/>只看改动 · {differs.length}</label>
          {(query || group || when || only) && <button onClick={() => { search(''); selectGroup(''); selectWhen(''); filter(false); page(0); }}>清除筛选</button>}
          <button data-testid="debug-odds" disabled={!!violations.length} onClick={() => { tell(''); showOdds(true); }}>实际条件概率</button>
        </div>
        {violations.length > 0 && <div className="dbg-error" role="alert" data-testid="debug-errors"><ArtGlyph name="invalid"/>{violations.join('\n')}</div>}
        <div className="dbg-scroll" key={`${query}-${group}-${when}-${only}-${start}`}>
          <div className="dbg-line dbg-head"><span>参数 / 单位</span><span>默认值</span><span>当前值</span><span>拟修改值</span><span>合法范围</span><span>生效时机</span><span>重置</span></div>
          {list.slice(start, start + size).map(p => <div className="dbg-line" data-changed={changed(p)} key={p.key}>
            <div>{p.label} · {p.unit}<small>{p.group} · {p.key}{p.sum && ` · 基础分布 ${p.sum} 合计100%`}</small>
              {p.weightGroup && <small className="dbg-rate" data-testid={`odds-base-${p.key}`}>{p.weightGroup} · 基础概率 {Object.hasOwn(current, p.key) ? pct(baseOdds.get(p.key)) : '未配置'} → 拟 {Object.hasOwn(values, p.key) ? pct(editedOdds.get(p.key)) : '删除'}</small>}
              {s && p.when === '新战斗' && Object.values(s.battles).map(b => b.m3Rules && Object.hasOwn(b.m3Rules,p.key) && b.m3Rules[p.key] !== current[p.key] &&
                <small className="dbg-snapshot" key={b.cityId}>{s.cities[b.cityId].name}战中及增援：{b.m3Rules[p.key]} {p.unit}</small>)}
              {s && compatible && (next?.values ?? standard)[p.key] !== current[p.key] && !errors.length &&
                <small className="dbg-snapshot">试调下局配置：{(next?.values ?? standard)[p.key] ?? '未配置'} {p.unit}</small>}
            </div>
            <span>{standard[p.key] ?? `模板 ${p.value}`}</span><span>{current[p.key] ?? '未配置'}</span>
            {Object.hasOwn(values, p.key) ? <input type="number" step={p.integer === false ? 'any' : 1} min={p.min} max={p.max} data-testid={`param-${p.key}`} aria-label={`${p.label}拟修改值`}
              value={Number.isFinite(values[p.key]) ? values[p.key] : ''} onChange={e => change(p, e.currentTarget.valueAsNumber)}/> : <b>待删除</b>}
            <span>{legalRange(p)}</span><span>{timing(p)}</span>
            <button aria-label={`恢复${p.label}默认值`} title="恢复默认值" data-testid={`reset-${p.key}`} disabled={!Object.hasOwn(values, p.key) || values[p.key] === p.value} onClick={() => change(p, p.value)}><ArtGlyph name="action_reset" size={17}/>恢复</button>
          </div>)}
          {!list.length && <p>没有匹配的参数，请检查分类、搜索词或改动筛选。</p>}
        </div>
      </div>
      <div className="dbg-tools dbg-batch">
        <small>编辑区恢复默认值</small>
        <button data-testid="debug-reset-group" disabled={!group} onClick={() => {
          setValues(restoreGroup(roster, values, group)); search(''); page(0); tell(`已恢复「${group}」默认值，仅改编辑区`);
        }}><ArtGlyph name="action_reset"/>分类恢复</button>
        <button data-testid="debug-reset" onClick={() => edit({ name: '', values: standard }, '整套恢复默认，仅改编辑区；正式档始终使用默认方案')}>整套恢复</button>
        <div className="dbg-pages">
          <span>{list.length ? `${start + 1}–${Math.min(start + size, list.length)} / ` : ''}{list.length} 项</span>
          {list.length > size && <><button disabled={!start} onClick={() => page(start - size)}><ArtGlyph name="action_page_prev"/>上一页</button><button disabled={start + size >= list.length} onClick={() => page(start + size)}>下一页<ArtGlyph name="action_page_next"/></button></>}
        </div>
      </div>
      <footer>
        <span><strong role="status" className={violations.length ? 'dbg-fail' : 'dbg-pass'}>
          {violations.length ? <><ArtGlyph name="warn"/>{violations.length} 项校验未通过</> : <><ArtGlyph name="check_mark"/>校验通过</>}
        </strong>{s ? '当前值为本局规则' : '当前值为下局配置'} · 编辑与预存不应用</span>
        <button className={!s || s.outcome ? 'primary' : undefined} data-testid="debug-apply-next" disabled={!compatible || !!violations.length} onClick={() => begin('next')}>试调下局使用</button>
        {s && !s.outcome && <button className="primary" data-testid="debug-apply-current" disabled={!!violations.length} onClick={() => begin('current')}>{s.trial ? '同档续调 · 从当前进度试调' : '从当前进度试调'}</button>}
      </footer>
    </>}
  </section></div>;
}
