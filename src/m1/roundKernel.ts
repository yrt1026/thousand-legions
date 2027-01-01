import type { BattleUnitState as Unit, CityBattleSession as Battle } from '../types/combat';
import { fightRound } from './combat';
import type { Wallet } from './types';

export type RoundRequest = {
  seq: number;
  id: string;
  round: number;
  wallet: Wallet;
  battle?: Battle;
  guards?: PackedGuards;
};

// 仅识别 buildDefenderUnits 的开局形状：两层各 36 个字段（含下列可选项）。
// 一旦增加字段、旧档缺列或已有可变效果，保留完整对象走普通克隆。
function standard(u: Unit) {
  const s = u.stats;
  return u.side === 'defender' && !u.buffs.length && Object.keys(u).length === 36 &&
    typeof u.garrisonTeamId === 'string' && u.uid === `def_${u.garrisonTeamId}` && u.generalId === `monster_${u.garrisonTeamId}` &&
    'originCityId' in u && 'waitingToEnter' in u && 'initiativeFlat' in u && 'elite' in u &&
    Object.keys(s).length === 36 && 'skillLevel' in s && 'baseline' in s && 'capacity' in s &&
    Object.keys(u.pos).length === 2 && typeof u.pos.col === 'number' && typeof u.pos.row === 'number' &&
    typeof u.count === 'number' && typeof u.initialCount === 'number' && typeof u.maxCount === 'number' &&
    typeof u.baseAtk === 'number' && typeof u.baseDef === 'number' && typeof s.agility === 'number' &&
    s.id === u.generalId && s.name === u.name && s.templateId === u.templateId &&
    Object.is(s.bravery, u.baseAtk) && Object.is(s.toughness, u.baseDef) &&
    Object.is(s.baseline, u.maxCount) && Object.is(s.capacity, u.maxCount);
}

// 同兵种不保证同面板。逐项验证所有不在独立列中的标量，绝不从当前规则反推。
function sameTemplate(u: Unit, v: Unit) {
  const a = u.stats, b = v.stats;
  const eq = Object.is;
  return u.templateId === v.templateId && u.category === v.category && eq(u.initiativeFlat, v.initiativeFlat) &&
    eq(u.tier, v.tier) && eq(u.singleHp, v.singleHp) && eq(u.gridMove, v.gridMove) && eq(u.gridRange, v.gridRange) &&
    eq(u.battleGrainPerTroop, v.battleGrainPerTroop) && eq(u.grainRemaining, v.grainRemaining) &&
    u.starved === v.starved && eq(u.enteredOnRound, v.enteredOnRound) && u.justEntered === v.justEntered &&
    u.waitingToEnter === v.waitingToEnter && u.targetPreference === v.targetPreference && u.originCityId === v.originCityId &&
    u.alive === v.alive && u.retreated === v.retreated && eq(u.totalDamageDealt, v.totalDamageDealt) &&
    eq(u.totalDamageTaken, v.totalDamageTaken) && eq(u.totalKills, v.totalKills) && u.lockedTargetUid === v.lockedTargetUid &&
    eq(a.level, b.level) && eq(a.promotionTier, b.promotionTier) && a.generalClass === b.generalClass &&
    a.affinity === b.affinity && eq(a.leadership, b.leadership) && eq(a.intellect, b.intellect) &&
    a.skillId === b.skillId && eq(a.skillLevel, b.skillLevel) && eq(a.atkBonusPct, b.atkBonusPct) &&
    eq(a.defBonusPct, b.defBonusPct) && eq(a.hpBonusPct, b.hpBonusPct) && eq(a.flatAtk, b.flatAtk) &&
    eq(a.flatDef, b.flatDef) && eq(a.flatHp, b.flatHp) && eq(a.bonusDmgPerTroopPower, b.bonusDmgPerTroopPower) &&
    eq(a.critChancePct, b.critChancePct) && eq(a.pierceChancePct, b.pierceChancePct) && eq(a.dodgeChancePct, b.dodgeChancePct) &&
    eq(a.skillProcBonusPct, b.skillProcBonusPct) && eq(a.dmgReducePct, b.dmgReducePct) &&
    eq(a.archerCritBonusPct, b.archerCritBonusPct) && eq(a.strategyIgnoreDefPct, b.strategyIgnoreDefPct) &&
    eq(a.firstTurnDmgPct, b.firstTurnDmgPct) && eq(a.postSkillCritPct, b.postSkillCritPct) &&
    eq(a.killHealPct, b.killHealPct) && eq(a.frontlineRegenPct, b.frontlineRegenPct) &&
    eq(a.counterDmgBonusPct, b.counterDmgBonusPct) && eq(a.battleGrainReducePct, b.battleGrainReducePct);
}

// 仅传新分配的缓冲区，不分离实况数据。每个原序号一行，模板号 0 代表普通克隆。
const stride = 9;
type PackedGuards = { bases: Unit[]; data: Float64Array<ArrayBuffer>; names: (string | undefined)[] };

export function packGuards(b: Battle): PackedGuards {
  const groups = new Map<string, number>();
  const bases: Unit[] = [], names: (string | undefined)[] = [];
  const data = new Float64Array(b.units.length * stride);
  const rest: Unit[] = [];
  for (let index = 0; index < b.units.length; index++) {
    const u = b.units[index];
    if (!standard(u)) { rest.push(u); continue; }
    let group = groups.get(u.troopTypeId);
    if (!group) {
      group = bases.push(u);
      groups.set(u.troopTypeId, group);
    }
    if (!sameTemplate(u, bases[group - 1])) {
      rest.push(u);
      continue;
    }
    const p = index * stride;
    data[p] = group;
    data[p + 1] = u.pos.col; data[p + 2] = u.pos.row;
    data[p + 3] = u.count; data[p + 4] = u.maxCount; data[p + 5] = u.initialCount;
    data[p + 6] = u.baseAtk; data[p + 7] = u.baseDef; data[p + 8] = u.stats.agility;
    names.push(u.garrisonTeamId, u.name, u.elite);
  }
  b.units = rest;
  return { bases, data, names };
}

export function unpackGuards({ battle, guards }: RoundRequest) {
  if (!guards) return battle!.units;
  const { bases, data, names } = guards;
  const units: Unit[] = [];
  let next = 0, i = 0;
  for (let p = 0; p < data.length; p += stride) {
    if (!data[p]) { units.push(battle!.units[next++]); continue; }
    const base = bases[data[p] - 1];
    const garrisonTeamId = names[i++]!, name = names[i++]!;
    const uid = `def_${garrisonTeamId}`, generalId = `monster_${garrisonTeamId}`;
    const elite = names[i++] as Unit['elite'];
    const maxCount = data[p + 4], baseAtk = data[p + 6], baseDef = data[p + 7];
    units.push({ ...base, uid, garrisonTeamId, generalId, name, elite, pos: { col: data[p + 1], row: data[p + 2] },
      count: data[p + 3], maxCount, initialCount: data[p + 5], baseAtk, baseDef, buffs: [],
      stats: { ...base.stats, id: generalId, name, bravery: baseAtk, toughness: baseDef, agility: data[p + 8],
        capacity: maxCount, baseline: maxCount } });
  }
  return units;
}

// fightRound 不增删或重排队伍。面板只会因当轮成长改变，战备、名册不回传。
function cloneState<T>(value: T): T {
  return value && typeof value === 'object' ? structuredClone(value) : value;
}

function sameState(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false;
  const left = Object.keys(a), right = Object.keys(b);
  return left.length === right.length && left.every(key =>
    Object.hasOwn(b, key) && sameState((a as Record<string, unknown>)[key], (b as Record<string, unknown>)[key]));
}

function unitChanges(b: Battle) {
  const before = b.units.map(u => ({
    unit: Object.fromEntries(Object.entries(u).map(([key, value]) => [key, key === 'stats' ? value : cloneState(value)])) as Unit,
    growth: cloneState(u.stats.skillGrowth),
  }));
  return () => {
    const changed: { index: number; fields: Partial<Unit>; removed?: (keyof Unit)[]; growth?: Partial<Unit['stats']> }[] = [];
    b.units.forEach((u, index) => {
      const { unit: prev, growth: previousGrowth } = before[index];
      const fields: Partial<Unit> = {};
      let dirty = false;
      let removed: (keyof Unit)[] | undefined;
      function copy<K extends keyof Unit>(key: K) {
        fields[key] = u[key];
        dirty = true;
      }
      const keys = Object.keys(prev) as (keyof Unit)[];
      for (const key of keys) {
        const value = u[key];
        if (value === undefined && !Object.hasOwn(u, key)) {
          (removed ??= []).push(key);
        } else if (key !== 'stats' && !sameState(value, prev[key])) {
          copy(key);
        }
      }
      const current = Object.keys(u) as (keyof Unit)[];
      if (removed || current.length !== keys.length) {
        for (const key of current) if (!Object.hasOwn(prev, key)) copy(key);
      }
      if (!sameState(u.stats.skillGrowth, previousGrowth)) {
        const { skillGrowth, leadership, bravery, agility } = u.stats;
        const growth: Partial<Unit['stats']> = { skillGrowth, leadership, bravery, agility };
        if ('capacity' in u.stats) growth.capacity = u.stats.capacity;
        changed.push({ index, fields, removed, growth });
      } else if (removed) changed.push({ index, fields, removed });
      else if (dirty) changed.push({ index, fields });
    });
    return changed;
  };
}

// 逐轮战绩只交给主线程；镜像只需要保留 combat.note 去重用的一次性提示。
export const onceOnly = (text: string) => !/^第\d+轮 /.test(text);

function simulate(b: Battle, { seq, wallet }: RoundRequest) {
  const state = b.m1!;
  const previousFlags = Object.fromEntries(Object.entries(state)
    .filter(([key]) => key !== 'units' && key !== 'idleTrials')
    .map(([key, value]) => [key, cloneState(value)]));
  const units = unitChanges(b);
  const lines = Object.entries(state.units).map(([uid, line]) => ({ uid, line, start: line.effects.length }));
  fightRound(b, wallet);
  const events = b.events, trials = state.idleTrials;
  b.events = b.recentEvents = [];
  delete b.liveStart;
  delete state.idleTrials;
  const { round, roundPhase, turnQueue, turnCursor, activeUnitUid, status, rngState,
    totalAttackerInitial, totalAttackerLost, totalDefenderKilled, starvedCount } = b;
  const flags = Object.fromEntries(Object.entries(state).filter(([key]) => key !== 'units' && key !== 'idleTrials'));
  const changedFlags: Record<string, unknown> = {};
  const removedFlags: string[] = [];
  for (const key of Object.keys(previousFlags)) {
    if (!Object.hasOwn(flags, key)) removedFlags.push(key);
    else if (!sameState(flags[key], previousFlags[key])) {
      changedFlags[key] = flags[key];
    }
  }
  for (const key of Object.keys(flags)) if (!Object.hasOwn(previousFlags, key)) changedFlags[key] = flags[key];
  return {
    seq, grain: wallet.grain,
    battle: { round, roundPhase, turnQueue, turnCursor, activeUnitUid, status, rngState,
      totalAttackerInitial, totalAttackerLost, totalDefenderKilled, starvedCount },
    units: units(), flags: { values: changedFlags, removed: removedFlags }, events, trials,
    lines: lines.map(({ uid, line, start }) => {
      const { mods, effects, ...values } = line;
      if (effects.length > start) line.effects = effects.filter(onceOnly);
      return { uid, values, effects: effects.slice(start) };
    }),
  };
}

export type RoundReply = ReturnType<typeof simulate>;

export function createRoundKernel() {
  const mirrors = new Map<string, Battle>();
  return (request: RoundRequest): RoundReply => {
    const { id, battle, round } = request;
    const b = battle ?? mirrors.get(id);
    if (!b?.m3Rules || b.id !== id || b.round !== round) throw new Error('战场镜像已过期');
    if (battle) b.units = unpackGuards(request);
    const result = simulate(b, request);
    if (b.status === 'ongoing' && !b.m1!.pending) mirrors.set(id, b);
    else mirrors.delete(id);
    return result;
  };
}
