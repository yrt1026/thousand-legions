import { create } from 'zustand';
import { holdingView } from './battleView';
import { clockRounds, type Background } from './clockRounds';
import { dispatch, type advance } from './world';
import { countSideTroops } from '../engine/combat/battleSession';
import type { ClockSpeed } from '../types/state';
import { liveModel, type Model } from './m2Field';
import type { Campaign, Order, Report } from './types';

declare module './types' {
  interface Campaign { watchPaused?: boolean }
}

export type Route = { panel: string; target: string };
export type Finale = {route: Route; model: Model & {attackerTroops:number; defenderTroops:number}};

// 引擎结算会从 battles 移除原对象。只在观战层暂留它的决胜轮，不把演出写进 Campaign。
export function finalFrame(report: Report, rate: ClockSpeed, battle?: Campaign['battles'][string]): Finale | undefined {
  if (!battle || report.result === 'retreat' || report.city !== battle.cityId || report.rounds !== battle.round) return;
  return {
    route: {panel:'battle', target:report.city},
    model: {...liveModel(battle,undefined,rate || 1), roster:report.summary.unitStats,
      attackerTroops:countSideTroops(battle,'attacker'), defenderTroops:countSideTroops(battle,'defender')},
  };
}

interface Services {
  save: (s: Campaign, idle?: boolean) => Promise<void>;
  advance: typeof advance;
  background?: Background;
  check: (s: Campaign) => void;
}
interface Shell {
  s: Campaign | null;
  stack: Route[];
  finale?: Finale;
  endFinale: (scene: Finale) => void;
  busy: boolean;
  settlementError: string;
  retrySettlement: () => Promise<void>;
  session: number;
  // 仅壳层使用；日历和伤病倒计时独立刷新，不把版本写入战局。
  worldRevision: number;
  lastTrial: boolean;
  rate: ClockSpeed;
  notice: string;
  notify: (notice: string) => void;
  open: (panel: string, target?: string) => void;
  close: () => void;
  speed: (rate: ClockSpeed) => void;
  confirmDispatch: (target: string, orders: Order[]) => Promise<boolean>;
  run: (action: (s: Campaign) => void) => boolean;
  cycle: (action: (s: Campaign) => void) => boolean;
  tick: (days: number) => void;
  // null 表示保存退出；异步选择返回 undefined 则用户取消，不切局、不写入。
  transition: (load: () => Campaign | Promise<Campaign | undefined> | null, mode?: 'registered') => Promise<void>;
}

const message = (error: unknown) => error instanceof Error ? error.message : '操作失败';
const watch = (target: string) => [{panel: 'battle', target}];
const idleSaveIntervalMs = 15_000;
// 仅更新面板草稿而未写战局的操作显式返回；普通命令的返回值不作判断。
export const unchangedCampaign = Symbol('unchangedCampaign');
// 自动强化/合成已成交：仅复用地图、路网和历史战报，仍逐笔判负、发布、验档。
export const autoForgeCommit = Symbol('autoForgeCommit');
// 关联本次发布的外层快照，不向存档写 Promise，也不因写盘结束额外触发全局渲染。
const actionSaves = new WeakMap<Campaign, Promise<void> | 'failed'>();
export function pendingActionSave(s: Campaign) {
  const task = actionSaves.get(s);
  return task === 'failed' ? undefined : task;
}

export function inBattle(s: Campaign) {
  return !!s.alert || Object.keys(s.battles).length > 0;
}

export const createShell = (services: Services) => create<Shell>((set, get) => {
  let idleSaveAt = 0;
  // 末战已移出 battles 时，战报及其子面板仍属于同一段战斗。直到退回地图才解锁。
  let awaitingMap = false;
  // 仅暂停可复用同一次纯时钟发布；下一步推进、指令或视图写入都使它失效。
  let idleCheckpoint: Campaign | undefined;
  function persist(s: Campaign, published?: Campaign, idle = false) {
    if (awaitingMap || inBattle(s) || s.outcome) return;
    const session = get().session;
    idleSaveAt = performance.now() + idleSaveIntervalMs;
    const task = (idle ? services.save(s, true) : services.save(s)).catch(error => {
      if (published) actionSaves.set(published, 'failed');
      if (session !== get().session) return;
      if (idleCheckpoint === s) {
        idleCheckpoint = undefined;
        // 暂停时检查点尚在写入，失败后补回那次暂停保存。
        if (!get().rate && !get().busy && get().s === s) persistView(s);
      }
      set({notice: `自动存档失败，请导出备份。${message(error)}`});
    });
    if (published) actionSaves.set(published, task);
  }

  function persistView(s: Campaign) {
    idleCheckpoint = undefined;
    persist(s, undefined, true);
  }

  // 本局战绩和结局在同一笔事务中保存。
  // 直到整个写入成功才向界面发布回执；失败后重试不再执行终局指令。
  async function settle(s: Campaign) {
    const snapshot = {...s};
    try {
      if (inBattle(snapshot)) throw Error('仍有未清理的战场，不能写入终局档');
      await services.save(snapshot);
      if (!snapshot.receipt) throw new Error('未收到终局记录');
      set({s:snapshot, busy:false, settlementError:'', worldRevision:get().worldRevision + 1});
    } catch (error) {
      set({busy:false, settlementError:message(error)});
    }
  }

  // 操作和时钟走同一条发布路径。先处理同刻结算，再让面板响应；告警不能被战报遮蔽。
  function publish(action: (s: Campaign) => unknown, isClock = false) {
    const { s, busy, stack, rate, finale } = get();
    if (!s || busy || s.outcome || s.cyclePending || finale) return false;
    idleCheckpoint = undefined;
    if (!isClock) clock?.reset();
    const report = s.reports[0], alert = s.alert;
    const panel = stack.at(-1);
    const watched = panel?.panel === 'battle' ? s.battles[panel.target] : undefined;
    const before = s.reports.length;
    const battles = Object.keys(s.battles);
    let result: unknown;
    try {
      result = action(s);
      if (!isClock) services.check(s);
      // 停单仍判负；上一笔写盘失败时，也保留原有补写机会。
      if (result === unchangedCampaign && !s.outcome && actionSaves.get(s) !== 'failed') return true;
    } catch (error) {
      if (isClock) clock?.reset();
      set({notice: message(error), rate: 0});
      return false;
    }
    const arrived = Object.keys(s.battles).find(id => !battles.includes(id));
    // 同一时刻前一城可能已经结算；告警处理完（包括读档后）再打开该战报。
    const changed = report !== s.reports[0] || (!!alert && !s.alert && report?.day === s.day);
    const peaceful = !battles.length && !arrived && !alert && !s.alert && !changed && !s.outcome && !s.cyclePending;
    if (isClock && (s.alert || changed || s.outcome || s.cyclePending || arrived)) clock?.reset();
    if (battles.length && !inBattle(s)) {
      // 只保留观战偏好，不携带旧场次、焦点、播放进度或暂停状态回到地图。
      delete s.watchPaused;
      if (s.view) {
        const {mode,ids,rate} = s.view;
        s.view = {mode,ids,rate};
      }
    }
    const next: Partial<Shell> = {s: {...s, battles: {...s.battles}}};
    if (!isClock || !peaceful) next.worldRevision = get().worldRevision + 1;
    // 多城同刻按城序结算，最新一条未必是正在看的城。只在本次新增记录中找。
    const ended = watched && !s.battles[watched.cityId]
      ? s.reports.slice(0, s.reports.length - before).find(r => r.city === watched.cityId)
      : undefined;
    if (ended) next.finale = finalFrame(ended, rate, watched);
    if (s.outcome || s.alert || changed) next.rate = 0;
    if (s.cyclePending) {
      awaitingMap = false;
      // 仅保留本次观战的决胜帧；播放完成后空栈直接显示周目选择。
      set({...next, rate:0, stack:[], notice:''});
      persist(s);
      return true;
    }
    if (s.outcome) {
      awaitingMap = false;
      set({...next, busy:true, stack:[], notice:''});
      void settle(next.s!);
      return true;
    }
    else if (s.alert && s.alert !== alert) next.stack = watch(s.alert.city);
    else if (changed && !s.alert) {
      awaitingMap = true;
      next.stack = [{panel: 'reports', target: (ended ?? s.reports[0]).id}];
    }
    else if (arrived && !stack.length) next.stack = watch(arrived);
    if (arrived && !stack.length && !s.alert && !changed) {
      s.view ??= {mode:'auto',ids:[]};
      s.view.battle = arrived;
      if (rate) s.view.rate = rate;
      next.s!.view = s.view;
      next.s!.watchPaused = s.watchPaused = !rate;
    }
    if (!isClock) persist(s, next.s!, result === autoForgeCommit && peaceful && actionSaves.get(s) !== 'failed');
    else if (peaceful) {
      if (performance.now() >= idleSaveAt) {
        idleCheckpoint = next.s!;
        persist(idleCheckpoint, undefined, true);
      }
    }
    set(next);
    return true;
  }

  function running() {
    const {s, rate, stack, busy, finale} = get();
    if (!s || !rate || busy || finale || s.outcome || s.cyclePending || s.alert) return;
    if (typeof document !== 'undefined' && document.hidden) return;
    // 常速结果阅读窗口由实战画面持有，丢弃这段墙钟时间，不累积快进债务。
    if (rate <= 2 && stack.at(-1)?.panel === 'battle' && holdingView(s)) return;
    return s;
  }
  const clock = services.background && clockRounds(services.background, running, (days, consume) => {
    publish(s => services.advance(s, days, consume), true);
  });

  return {
    s: null, stack: [], busy: false, session: 0, worldRevision: 0, lastTrial:false, rate: 0, notice: '', settlementError:'',
    async retrySettlement() {
      const {s, busy, settlementError} = get();
      if (busy || !s?.outcome || !settlementError) return;
      set({busy:true, settlementError:''});
      await settle(s);
    },
    endFinale(scene) {
      if (get().finale === scene) set({finale: undefined});
    },
    notify: notice => set({notice}),
    open(panel, target = '') {
      const { rate, busy, stack, s, finale } = get();
      if (busy || finale || s?.cyclePending) return;
      if (s && (inBattle(s) || awaitingMap) && ['saves','settings','debug'].includes(panel)) return;
      clock?.reset();
      if (rate && s) persistView(s);
      set({rate: 0, stack: [...stack, {panel, target}]});
    },
    close() {
      const { busy, stack, s } = get();
      if (busy || (s?.alert && stack.length <= 1)) return;
      clock?.reset();
      const returned = awaitingMap && stack.length === 1;
      if (returned) awaitingMap = false;
      set({stack: stack.slice(0, -1), finale: undefined});
      if (returned && s) persist(s);
    },
    speed(rate) {
      const { s, busy, stack, finale } = get();
      if (finale) {
        if (rate !== finale.model.rate) set({finale: {...finale, model: {...finale.model, rate}}});
        return;
      }
      if (!s || busy || s.outcome || s.cyclePending || s.alert || (stack.length && stack.at(-1)?.panel !== 'battle')) return;
      clock?.reset();
      const scene = stack.at(-1);
      if (scene?.panel === 'battle' && s.battles[scene.target]) {
        s.view ??= {mode:'auto',ids:[]};
        s.view.battle = scene.target;
        if (rate) s.view.rate = rate;
        s.watchPaused = !rate;
      }
      if (!get().rate && rate) idleSaveAt = performance.now() + idleSaveIntervalMs;
      if (get().rate && !rate && idleCheckpoint !== s) persistView(s);
      set({rate});
    },
    async confirmDispatch(target, orders) {
      const {s,busy,finale,stack} = get();
      const panel = stack.at(-1);
      if (!s || busy || finale || awaitingMap || s.alert || s.outcome || s.cyclePending ||
          panel?.panel !== 'dispatch' || panel.target !== target) return false;
      if (!inBattle(s)) {
        // 不能走吞掉存档异常的 persist。队列按序等到事务完成，期间禁止时钟、换局和重复提交。
        idleCheckpoint = undefined;
        set({busy:true,rate:0,notice:'正在保存战前进度…'});
        try {
          await services.save(s);
        } catch (error) {
          set({busy:false,notice:`战前存档失败，未出征。${message(error)}`});
          return false;
        }
        set({busy:false,notice:''});
      }
      if (!publish(d => dispatch(d,target,orders))) return false;
      set({stack:watch(target)});
      get().speed(1);
      return true;
    },
    run: action => publish(action),
    cycle(action) {
      const {s,busy,finale} = get();
      if (!s || busy || finale || !s.cyclePending) return false;
      clock?.reset();
      try {
        action(s);
        const snapshot={...s,battles:{...s.battles}};
        const worldRevision = get().worldRevision + 1;
        if (s.outcome) {
          set({s:snapshot,worldRevision,busy:true,rate:0,stack:[],finale:undefined,notice:''});
          void settle(snapshot);
        } else {
          set({s:snapshot,worldRevision,rate:0,stack:[],finale:undefined,notice:''});
          persist(snapshot);
        }
        return true;
      } catch(error) { set({notice:message(error),rate:0}); return false; }
    },
    tick(days) {
      if (clock) clock.tick(days);
      else if (running()) publish(draft => services.advance(draft, days), true);
    },
    async transition(load, mode) {
      const { busy, s, session } = get();
      if (busy || get().settlementError || get().finale || awaitingMap || s?.cyclePending || (s && inBattle(s))) return;
      clock?.reset();
      idleCheckpoint = undefined;
      idleSaveAt = 0;
      set({busy: true, rate: 0, finale: undefined});
      try {
        const next = await load();
        if (next === undefined) return;
        const snapshot = next ?? (s?.outcome ? null : s);
        // beginCampaign / beginTrial 已完成原子注册，普通读档与导入则必须经过准入校验。
        if (snapshot && inBattle(snapshot)) throw Error('不能载入交战中的进度');
        if (snapshot && mode !== 'registered') await services.save(snapshot);
        const firstHire = next && !next.outcome && !next.cyclePending && !next.hired.length;
        set({s: next, rate:0, session: session + 1, worldRevision:get().worldRevision + 1,
          lastTrial: !!(next ?? s)?.trial, stack: firstHire ? [{panel:'tavern', target:''}] : [], notice: ''});
      } catch (error) {
        set({notice: `无法切换战局：${message(error)}`});
      } finally {
        set({busy: false});
      }
    },
  };
});
