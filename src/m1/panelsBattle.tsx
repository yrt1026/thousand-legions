import { useEffect, useLayoutEffect, useMemo, useState } from 'react';
import { ArtGlyph } from './ArtGlyph';
import { troop } from './troops';
import { computeEffectiveAgility } from '../engine/combat/battleSession';
import { getUnitEffectiveMove, getUnitEffectiveRange, getUnitSkillRange } from '../engine/combat/skillResolver';
import type { BattleUnitState, CityBattleSession } from '../types/combat';
import { enemyUrl } from './m2Terrain';
import { Battlefield, Chronicle, battleName, useBattleFrame } from './Battlefield';
import { liveModel, type Event } from './m2Field';
import { cost, stats } from './combat';
import { continueSupply, retreat } from './world';
import { MiniFace, Portrait, skillLedger, skillRangeText, type PanelProps } from './panelsShared';
import { skillAt, type Roster } from './roster';
import { GrowthProgress } from './HeroSkill';
import { eliteInfo, type ViewPrefs } from './battleView';
import type { Finale } from './useCampaign';
import { returnable } from './skillGrowth';

const live = (u: BattleUnitState) => u.alive && !u.retreated && u.count > 0;
const attacker = (u: BattleUnitState) => u.side === 'attacker';
const position = (u: BattleUnitState) => u.waitingToEnter ? '待入场' : `(${u.pos.col + 1}, ${u.pos.row + 1})`;
const amount = (units: BattleUnitState[]) => units.reduce((sum, u) => sum + u.count, 0);

type WatchProps = PanelProps & {finale?: Finale; endFinale?: (scene: Finale) => void};

export function BattleControls({ s, open, speed, rate, finale, endFinale }: WatchProps) {
  const active=finale?.model.rate??rate;
  const controls=<div className="mp-row mp-speed" role="group" aria-label={finale?'决胜轮播放速度':'世界速度'}>
    <button aria-pressed={!active} className={!active?'primary':''} onClick={()=>speed(0)}><ArtGlyph name="action_pause" size={17}/>暂停</button>
    <ArtGlyph name="view_speed" size={18}/>
    {([1,2,4,8] as const).map(n=><button key={n} aria-pressed={active===n} className={n===active?'primary':''} onClick={()=>speed(n)}>{n}×</button>)}
  </div>;
  if (finale) return <div className="mp-row mp-controls">
    <b>决胜轮</b>{controls}
    <button className="primary" onClick={() => endFinale?.(finale)}>{s.outcome ? '查看结算' : s.alert ? '处理断粮' : '查看战报'}</button>
  </div>;
  return <div className="mp-row mp-controls">
    <span><ArtGlyph name="resource_grain" size={23}/>全局粮草 <b>{s.wallet.grain}</b></span>
    {!s.alert && <><button onClick={() => open('exchange')}>调配</button>{controls}</>}
    <button onClick={() => open('tech')}><ArtGlyph name="nav_tech"/>军略</button>
    <button onClick={() => open('menu')}><ArtGlyph name="action_menu"/>菜单</button>
  </div>;
}

const eliteGlyph={必中:'hit',破防:'pierce',铁壁:'iron',反击:'counter'};

function UnitStates({u,pending}:{u:BattleUnitState;pending:boolean}) {
  const marks=[
    [pending||u.starved,'starved','断粮'],[u.buffs.some(f=>f.stunned),'stun','眩晕'],
    [u.buffs.some(f=>f.poisonOrder),'poison','中毒'],[u.buffs.some(f=>(f.atkModPct??0)<0),'atk_down','降攻'],
    [u.buffs.some(f=>(f.defModPct??0)<0),'def_down','降防'],
  ] as const;
  return <>{marks.map(([show,key,name])=>show && <span className="mv-status" key={key}><ArtGlyph name={`status_${key}`} size={18}/>{name}</span>)}</>;
}

function UnitInfo({ b, u, roster, liveCount, liveShield }: { b: CityBattleSession; u: BattleUnitState; roster:Roster; liveCount?:number; liveShield?:number }) {
  const line = stats(b, u.uid);
  const v=b.m3Rules;
  const skill=attacker(u) && v ? skillAt(roster[u.templateId],u.stats.level,v,u.stats) : undefined;
  const disabled=skill && skill.troop!=='all' && skill.troop!==u.category;
  const cast=skill && !disabled && skillRangeText(skill,getUnitSkillRange(u));
  const acting = b.roundPhase === 'acting' && b.turnQueue.indexOf(u.uid) >= b.turnCursor;
  const first = u.waitingToEnter || u.enteredOnRound === (acting ? b.round : b.round + 1);
  const shownCount = liveCount ?? u.count;
  const food = attacker(u) ? cost(shownCount, u.troopTypeId, b.m1?.units[u.uid]?.mods, line.wall, b.m3Rules, b.m3Chosen, first) : 0;
  const shield = liveShield ?? u.buffs.reduce((n, buff) => n + (buff.shieldHp ?? 0), 0);
  const gate = b.entrances.find(e=>e.id===u.entranceId);
  const capacity=u.stats.capacity??u.maxCount;
  return <div className="mp-inspect">
    {attacker(u) ? <Portrait hero={roster[u.templateId]}/> : <img className="m1-panel-face" src={enemyUrl(u.category)} alt="" style={{objectFit:'contain'}}/>}
    <div className="mv-card-title"><strong className={attacker(u) ? 'mp-good' : 'mp-bad'}>{battleName(u,roster)}　{troop(u.troopTypeId).name}</strong> <small>{position(u)}</small>
      <div>兵力 {shownCount} / {capacity}　实损敌兵 {u.totalKills}</div>
      <div className={`mv-line ${attacker(u)?'mp-good':'mp-bad'}`}><i style={{width:`${Math.min(100,shownCount*100/Math.max(1,capacity))}%`}}/></div>
      <UnitStates u={u} pending={b.m1?.pending?.uid===u.uid}/>
      {line.wall && <span className="mv-status"><ArtGlyph name="status_stance"/>坚壁</span>}
    </div>
    <div className="mv-card-stats">
      {attacker(u) && <div>出征上限 {capacity}　超额 +{Math.max(0,shownCount-capacity)}</div>}
      {u.elite && <div className="mp-bad"><ArtGlyph name={`status_elite_${eliteGlyph[u.elite]}`}/> {eliteInfo(u.elite,b.m3Rules)}</div>}
      <div>移动 {getUnitEffectiveMove(u)}　普攻射程 {getUnitEffectiveRange(u)}　敏捷 {+computeEffectiveAgility(u).toFixed(2)}</div>
      {!!u.basicRangeBonus && <div>强弓 · 普攻射程 +{u.basicRangeBonus} 格</div>}
      {cast && <div>{cast}</div>}
      {!!u.firstMoveBonus && <div>神行 · 首次移动 +{u.firstMoveBonus} 格</div>}
      {shield > 0 && <div className="mp-good" data-shield={u.uid}><ArtGlyph name="status_shield"/>护盾 {Math.round(shield)} 生命</div>}
    </div>
    {attacker(u) && <div className="mp-battle-account">
      <b>{u.generalId} · 武将技「{skill?.name??roster[u.templateId].skill.name}」</b>
      {disabled && <span className="mp-bad">兵种不符，本战不发动</span>}
      <div><ArtGlyph name="resource_grain" size={18}/>{first ? '入场首轮' : '下次行动'}预计耗粮 {food}　已耗 {line.grain}</div>
      <details className="mv-more"><summary>战绩与技能成长 · 出手 {line.actions??0} 次</summary>
      {v && <GrowthProgress id={u.templateId} v={v} stats={u.stats} progress={u.stats.skillGrowth} disabled={disabled}/>}
      {!disabled && skill?.values.segments && <div>{skill.effect === 'alternate'
        ? `物理式 ${skill.values.segments} 段，与智谋式交替`
        : skill.effect === 'ambush' ? `首次主动普攻 ${skill.values.segments} 段，后续移动后 ${skill.values.movedSegments} 段`
        : `下次主动普攻 ${skill.values.segments} 段`}</div>}
      {gate && <div className="mp-good">{gate.fromCityName} · {gate.label}　{u.waitingToEnter?'待入场':`第 ${u.enteredOnRound} 轮入场`}</div>}
      <div>伤害 {Math.round(u.totalDamageDealt)}　有效恢复 {line.healed??0}　吸血 {line.drained??0}　超额衰减 {line.decay??0}</div>
      反伤 {Math.round(line.reflected)}　{skillLedger(u.templateId,line)}
      </details>
      {!!line.effects.length && <details data-live-effects={u.generalId} key={u.uid}>
        <summary>武将技、装备与军略生效 · {line.effects.length} 条</summary>
        <div className="mp-effects">{line.effects.map((effect, i) => <div data-effect={i} key={i}>{effect}</div>)}</div>
      </details>}
    </div>}
  </div>;
}

export function Battle({ s, target, open, run, speed, rate, finale, endFinale }: WatchProps) {
  const alert = finale ? null : s.alert;
  const b: CityBattleSession & {marchLog?: string[]} = s.battles[target];
  const [memory]=useState<ViewPrefs>(()=>{
    const old=s.view??{mode:'auto' as const,ids:[]};
    if(!b || old.scene===b.id) return old;
    const fields={...old.fields};
    if(old.scene) {
      const {selected,focus,round,progress,center,zoom}=old;
      fields[old.scene]={selected,focus,round,progress,center,zoom};
    }
    return {mode:old.mode,ids:[...old.ids],rate:old.rate,fields,
      scene:b.id,battle:target,...fields[b.id]};
  });
  useLayoutEffect(()=>{ if(b) s.view=memory; },[s,b,memory]);
  const [inspected, inspect] = useState<string | undefined>(memory.selected);
  const [query, search] = useState('');
  const [offset, setOffset]=useState(0);
  const [withdraw, ask]=useState<{uid?:string}>();
  const [focus,setFocus] = useState<Event>();
  const activeRate=finale?.model.rate??rate;
  useEffect(()=>{ if(activeRate){setFocus(undefined);delete memory.focus;ask(undefined);} },[activeRate,memory]);
  const board=useMemo(()=>{
    if(!b || finale) return;
    const units=b.units.filter(live), army=units.filter(attacker), guards=units.filter(u=>!attacker(u));
    const model=liveModel(b,undefined,rate);
    const numbers=new Map<string,number>();
    model.order?.forEach((id,i)=>{if(!numbers.has(id))numbers.set(id,i+1);});
    return {units,army,guards,model,numbers};
  },[b,finale,b?.round,b?.units.length,b?.events.at(-1),b?.turnCursor,b?.roundPhase,alert]);
  if (!board && !finale) return <p className="m1-panel-body">此处会战已结束。</p>;
  return <BattleStage s={s} target={target} open={open} run={run} speed={speed} rate={rate}
    finale={finale} endFinale={endFinale} b={b} board={board} memory={memory}
    inspected={inspected} inspect={inspect} query={query} search={search}
    offset={offset} setOffset={setOffset} withdraw={withdraw} ask={ask} focus={focus} setFocus={setFocus}/>;
}

function BattleStage({ s, target, open, run, speed, rate, finale, endFinale, b, board, memory,
  inspected, inspect, query, search, offset, setOffset, withdraw, ask, focus, setFocus }:
  Pick<WatchProps,'s'|'target'|'open'|'run'|'speed'|'rate'|'finale'|'endFinale'> & {
    b: CityBattleSession & {marchLog?: string[]};
    board?: {units:BattleUnitState[]; army:BattleUnitState[]; guards:BattleUnitState[]; model:ReturnType<typeof liveModel>; numbers:Map<string,number>};
    memory: ViewPrefs; inspected?: string; inspect: (u?:string)=>void; query: string; search: (q:string)=>void;
    offset: number; setOffset: (n:number)=>void; withdraw?: {uid?:string}; ask: (w?:{uid?:string})=>void;
    focus?: Event; setFocus: (e?:Event)=>void;
  }) {
  const alert = finale ? null : s.alert;
  const activeRate=finale?.model.rate??rate;
  const units=board?.units??[],army=board?.army??[],guards=board?.guards??[];
  const starving=army.filter(u=>u.starved);
  const gap=alert?Math.max(0,alert.need-s.wallet.grain):0;
  const pending=army.find(u=>u.uid===alert?.uid);
  const selected=units.find(u=>u.uid===inspected)??pending??army[0];
  const model=finale ? {...finale.model,selected:inspected} : {...board!.model,rate,
    selected:selected?.uid,locked:selected?.lockedTargetUid,numbers:board!.numbers};
  const {field}=model;
  const report=finale?s.reports.find(r=>r.city===finale.route.target && r.rounds===model.round):undefined;
  const save=()=>{ if(!finale)run(d=>{d.view=memory;}); };
  const choose=(uid:string)=>{
    memory.selected=uid;delete memory.focus;inspect(uid);setFocus(undefined);
    if(activeRate) speed(0); else save();
  };
  const focused=!activeRate?(focus && model.events.includes(focus)?focus:memory.round===model.round?model.events[memory.focus??-1]:undefined):undefined;
  const frame=useBattleFrame(model,memory,focused,finale?()=>endFinale?.(finale):undefined);
  const liveByUid=useMemo(()=>frame.animate?new Map(frame.snapshot.units.map(u=>[u.uid,u])):undefined,[frame.animate,frame.snapshot]);
  const locate=(e:Event)=>{
    const mark=focused===e?undefined:e;
    memory.focus=mark?model.events.indexOf(mark):undefined;
    if(mark) memory.mode='free';
    // 在通知棋盘之前定位；否则上一次绘制写回的镜头会盖掉检视坐标。
    if(mark) {
      const positions=mark.targetPositions??[];
      const start=(mark.action!=='dot' && mark.from) || mark.to || positions[0];
      if(start) {
        let left=start.col,right=start.col,top=start.row,bottom=start.row;
        for(const p of mark.to?[...positions,mark.to]:positions) {
          left=Math.min(left,p.col);right=Math.max(right,p.col);
          top=Math.min(top,p.row);bottom=Math.max(bottom,p.row);
        }
        memory.center={col:(left+right)/2,row:(top+bottom)/2};
      }
    }
    memory.selected=e.actorUid;inspect(e.actorUid);setFocus(mark);
    if(activeRate) speed(0);else save();
  };
  const matches=(u:BattleUnitState)=>!query || `${battleName(u,s.roster)}${u.elite??''}${troop(u.troopTypeId).name}`.includes(query.trim());
  const rosterUnits=useMemo(()=>{
    if(!b) return {ally:[] as BattleUnitState[], guard:[] as BattleUnitState[]};
    if(!liveByUid) return {ally:army, guard:guards};
    const shown=b.units.filter(u=>(liveByUid.get(u.uid)?.count??0)>0 || (u.waitingToEnter && u.alive && !u.retreated && u.count>0));
    return {ally:shown.filter(attacker), guard:shown.filter(u=>!attacker(u))};
  },[b,liveByUid,army,guards]);
  const results=[...rosterUnits.ally.filter(matches),...rosterUnits.guard.filter(matches)];
  const pageSize=24, page=Math.max(0,Math.min(offset,Math.ceil(results.length/pageSize)-1));
  const visible=results.slice(page*pageSize,(page+1)*pageSize);
  const leave=(uid?:string)=>{ speed(0); ask({uid}); };
  const withdrawing=withdraw?.uid?army.filter(u=>u.uid===withdraw.uid):army;
  // 动画播放期间，顶部兵力与队数随当前帧同步扣减，避免未出手前就提前归零。
  const waitingAllies=finale?[]:(model.waiting??[]).filter(u=>u.side==='attacker' && u.count>0);
  const waitingFoes=finale?[]:(model.waiting??[]).filter(u=>u.side==='defender' && u.count>0);
  const snapAllies=frame.animate?frame.snapshot.units.filter(u=>u.side==='attacker' && u.count>0):undefined;
  const snapFoes=frame.animate?frame.snapshot.units.filter(u=>u.side==='defender' && u.count>0):undefined;
  const allies=snapAllies?snapAllies.reduce((n,u)=>n+u.count,0)+waitingAllies.reduce((n,u)=>n+u.count,0):finale?.model.attackerTroops??amount(army);
  const foes=snapFoes?snapFoes.reduce((n,u)=>n+u.count,0)+waitingFoes.reduce((n,u)=>n+u.count,0):finale?.model.defenderTroops??amount(guards);
  const allyTeams=snapAllies?snapAllies.length+waitingAllies.length:army.length;
  const foeTeams=snapFoes?snapFoes.length+waitingFoes.length:guards.length;
  const resume = () => {
    const last = s.reports[0];
    if (run(continueSupply) && !s.alert && !s.outcome && last === s.reports[0]) speed(1);
  };
  return <div className="mp-watch m2-watch">
    <div className="mp-front">
      <div className="mv-round"><b>第 {model.round}{!finale && ` / ${b.m3Rules?.['combat.roundLimit'] ?? 100}`} 轮</b>
        <small>城防 +{field.cityDefenseBonusPct}%　{field.cols} × {field.rows}</small></div>
      <div className="mv-strength" role="group" aria-label="兵力对比">
        <ArtGlyph name="hud_flag_ally" size={41}/>
        <strong className="mp-good">我军 {allies} {(!finale || frame.animate) && <small>{allyTeams} 队</small>}</strong>
        <strong className="mp-bad">守军 {foes} {(!finale || frame.animate) && <small>{foeTeams} 队</small>}</strong>
        <ArtGlyph name="hud_flag_defender" size={41}/>
        <div className="mv-scale" aria-hidden="true"><i style={{flex:allies}}/><i style={{flex:foes}}/></div>
      </div>
      {!alert && !finale && <button className="danger" onClick={() => leave()}>全军撤退</button>}
    </div>
    <div className="mp-arena">
      <Battlefield title={`${s.cities[target].name}会战棋盘`} model={model} heroes={s.roster} owners={Object.keys(s.heroes)}
        memory={memory} rules={b?.m3Rules??s.rules} inspect={choose} focus={focused} locate={locate} save={save}
        frame={frame}/>
      {!finale && withdraw && withdrawing.length>0 ? <div className="mp-warning mp-row" role="alert">
        <div><strong>{withdraw.uid?battleName(withdrawing[0],s.roster):'全军'}撤退</strong>　可带回 {withdrawing.reduce((n,u)=>n+returnable(u),0)} 兵
          <div>{withdrawing.length===army.length?'本场会战将以撤退结算。':'该队回城，其他部队继续作战。'}已耗粮草不退。</div></div>
        <button onClick={()=>ask(undefined)}>取消</button>
        <button className="danger" onClick={()=>{ask(undefined);run(draft=>retreat(draft,target,withdraw.uid));}}>确认撤退</button>
      </div> : alert && <div className="mp-warning mp-row" role="alert">
        <div><strong><ArtGlyph name="status_starved"/>断粮预警 · {pending && battleName(pending,s.roster)}</strong>　行动前暂停，需粮 {alert.need}，{gap ? `缺口 ${gap}` : '已补足'}。
          <div>继续时复核；仍不足则原地停动，可受击、触发被动。此战不再自动暂停。</div></div>
        <button onClick={() => open('exchange')}>调配</button>
        <button className="primary" onClick={resume}>继续</button>
        <button className="danger" onClick={() => leave()}>撤退</button>
      </div>}
    </div>
    <aside className="mp-sidebar" data-finale={!!finale}>
      {b && <div className="mp-roster">
        <div className="mp-row mp-apart"><b>部队检视</b>
          <input type="search" aria-label="查找部队" value={query} onChange={e=>{search(e.target.value);setOffset(0);}} placeholder="队名、兵种或精英能力"/>
        </div>
        {!!starving.length && <strong className="mp-bad" role="status"><ArtGlyph name="status_starved"/>断粮 · {starving.map(u => battleName(u,s.roster)).join('、')}</strong>}
        {results.length>pageSize && <nav className="mv-pages">
          <button disabled={!page} onClick={()=>setOffset(page-1)}>上页</button>{page+1} / {Math.ceil(results.length/pageSize)}
          <button disabled={(page+1)*pageSize>=results.length} onClick={()=>setOffset(page+1)}>下页</button>
        </nav>}
        {!visible.length && <p>未找到匹配部队</p>}
        {visible.map(u=>{
          const uid=u.uid, name=battleName(u,s.roster);
          return <button key={uid} aria-pressed={selected?.uid===uid} onClick={()=>{
            if(!u.waitingToEnter) memory.center={...u.pos};choose(uid);
          }}>
            <small>{board?.numbers.get(uid)??'候'}</small>
            {attacker(u)?<MiniFace hero={s.roster[u.templateId]} name={name}/>:<img src={enemyUrl(u.category)} alt="" style={{objectFit:'contain'}}/>}
            <strong className={attacker(u)?'mp-good':'mp-bad'}>{name}</strong>
            <span>{u.starved||uid===alert?.uid?'断粮':u.waitingToEnter?'待入场':u.elite?<><ArtGlyph name="hud_elite" size={16}/>精英·{u.elite}</>:troop(u.troopTypeId).name}</span><span>{liveByUid?.get(uid)?.count ?? u.count}</span>
          </button>;
        })}
      </div>}
      {selected && <div key={selected.uid} className="mv-card"><UnitInfo b={b} u={selected} roster={s.roster}
        liveCount={liveByUid?.get(selected.uid)?.count} liveShield={liveByUid?.get(selected.uid)?.shield}/>
        {attacker(selected) && (!alert || army.length > 1) && <button onClick={() => leave(selected.uid)}>撤回{battleName(selected,s.roster)}一队</button>}
      </div>}
      <details className="mv-journal" open={!!finale}>
        <summary>战况记录　<small>第 {model.round} 轮 · {model.events.length} 项</small></summary>
        <Chronicle events={model.events} focus={focused} round={model.round}
          lines={report?.lines ?? Object.values(b?.m1?.units ?? {})}
          strategyLog={report?.strategyLog ?? b?.marchLog} onFocus={locate}/>
      </details>
    </aside>
  </div>;
}
