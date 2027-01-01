import { byId, equipPool, inherit } from './autoEquipPool';
import { finalFive, gearBlock, prepareFive } from './economy';
import { activeTargets } from './strategy.params';
import { mods } from './gear';
import { attributes, slotNames, slots, special } from './gear.params';
import { gearSafetyIssue } from './gearSafety';
import { mark } from './goals';
import { orderedHeroIds, slotLocked } from './heroOrder';
import { coreAxes, skillAt } from './roster';
import type { Campaign, CampaignHero, Gear } from './types';

type Five = ReturnType<typeof finalFive>;
type Mods = ReturnType<typeof mods>;
type Mode = 'fill' | 'single' | 'all';
type Step = {
  slot: Gear['slot'];
  original?: Gear;
  incoming?: Gear;
  proposed?: Gear;
  outgoing?: Gear;
  finalOwner?: string;
  from?: number;
  to?: number;
  locked: boolean;
  reason?: string;
};
type Person = {
  g: CampaignHero;
  axes: readonly (keyof Five)[];
  worn: Gear[];
  next: Gear[];
  before: Five;
  after: Five;
  order: number;
  steps: Step[];
};

const stale = '配装预览已失效，未更改穿戴，请重新预览';
type Fit = ReturnType<typeof prepareFive>['evaluate'];

type Pick = { item:Gear; core:number; total:number; rank:number };
type Group = { people:Person[]; base:Mods; ranked:Pick[]; cursor:number; head:number };
const byGain = (a:Pick,b:Pick) => b.core - a.core || b.total - a.total;
const byItem = (a:Pick,b:Pick) => byGain(a,b) || a.rank - b.rank;

/** 同槽内穿上一件只会删除一人一件，不改变其他边的收益。相同试穿面板共用排名；
 * 最多有 N-1 件会先被抢走，所以只保留每组前 N 件，不展开整张人×物配对表。 */
function fillSlot(s:Campaign, people:Person[], items:Gear[], fit:Fit) {
  const n = people.length;
  if (!n || !items.length) return;
  const groups = new Map<string,Group>();
  for (const p of people) {
    const base = mods(p.next,0,s.rules);
    // 百分比收益依赖本人已获的原始永久点；未结算的实损余数不改变试穿值。
    const key = JSON.stringify([p.axes,p.g.stats,p.g.leadership,p.g.skillGrowth?.points??0,...attributes.map(k => [base[k],base[`${k}Pct`]])]);
    const group:Group = groups.get(key) ?? {people:[],base,ranked:[],head:0,cursor:0};
    group.people.push(p);
    groups.set(key,group);
  }
  for (const [rank,item] of items.entries()) {
    const extra = mods([item],0,s.rules);
    for (const {people:[p],base,ranked} of groups.values()) {
      const after = fit(p.g,base,extra), before = p.after;
      let core = 0, total = 0;
      for (const k of p.axes) core += after[k]-before[k];
      for (const k of attributes) total += after[k]-before[k];
      // 非正收益只给空槽，第二阶段仅按五维总增量排序（包括零）。
      const pick = {item,core:Math.max(0,core),total,rank};
      if (ranked.length >= n && byItem(pick,ranked[n-1]) >= 0) continue;
      ranked.push(pick);
      if (ranked.length === n || ranked.length >= 2*n) ranked.sort(byItem).length = n;
    }
  }
  const queues = [...groups.values()];
  for (const q of queues) q.ranked.sort(byItem).length = Math.min(n,q.ranked.length);
  const used = new Set<Gear>();
  while (used.size < Math.min(n,items.length)) {
    let winner:Group | undefined;
    for (const q of queues) {
      if (q.head >= q.people.length) continue;
      while (used.has(q.ranked[q.cursor]?.item)) q.cursor++;
      const pick = q.ranked[q.cursor];
      if (!pick) continue;
      if (!winner || (byGain(pick,winner.ranked[winner.cursor]) || q.people[q.head].order - winner.people[winner.head].order) < 0) winner = q;
    }
    if (!winner) break;
    const p = winner.people[winner.head++], {item} = winner.ranked[winner.cursor++];
    used.add(item);
    p.next = [...p.next,item];
    p.after = fit(p.g,winner.base,mods([item],0,s.rules));
  }
}

/** 旧入口逐部位按实得增量分配。其余入口才按人逐槽，动态交还换下件。 */
function allocate(s:Campaign, mode:Mode, people:Person[], idle:Gear[], fit:Fit) {
  if (mode === 'fill') {
    for (const slot of slots) {
      const eligible = people.filter(p => !p.g.equipmentIds[slot]);
      if (eligible.length) fillSlot(s,eligible,idle.filter(e => e.slot === slot).sort(byId),fit);
    }
    for (const p of people) for (const step of p.steps) {
      if (step.original) step.reason = '已穿戴，仅补空位';
      else {
        step.incoming = step.proposed = p.next.find(e => e.slot === step.slot);
        if (!step.incoming) step.reason = '无可用闲置件';
      }
    }
    return;
  }
  const pool = equipPool(idle);
  for (const p of people) {
    for (const step of p.steps) {
      if (step.locked) continue;
      const {incoming,reason} = pool.take(step.slot,p.axes,step.original);
      if (!incoming) { step.reason = reason; continue; }
      step.incoming = incoming;
      if (step.original) {
        const {proposed,outgoing} = inherit(step.original,incoming);
        step.proposed = proposed;
        step.outgoing = outgoing;
        pool.put(outgoing);
      } else step.proposed = incoming;
    }
    p.next = p.steps.flatMap(step => step.proposed ?? []);
    p.after = fit(p.g,mods(p.next,0,s.rules));
  }
}

function actions(s:Campaign, agility:number) {
  // 常规行动与战斗队列使用相同的逐档乘法；不计增援首轮与临时行动。
  let count = 1;
  for (let gate = s.rules['combat.agilityFirst']; gate > 0 && gate <= agility; gate *= s.rules['combat.agilityFactor']) count++;
  return count;
}

function describe(s:Campaign, p:Person) {
  const {g,before,after,axes,worn,next} = p, d = s.roster[g.templateId];
  const oldSkill = skillAt(d,g.level,s.rules,before), skill = skillAt(d,g.level,s.rules,after);
  const skillChanges = Object.entries(skill.scaling ?? {}).flatMap(([key,scale]) => {
    const a = oldSkill.values[key], b = skill.values[key];
    return a === b ? [] : [{key,axis:scale.stat,threshold:!('perPoint' in scale),before:a,after:b}];
  });
  if (oldSkill.values.attackBonus !== skill.values.attackBonus) {
    skillChanges.push({key:'attackBonus',axis:skill.effect==='seize'?'agility':'leadership',threshold:false,before:oldSkill.values.attackBonus,after:skill.values.attackBonus});
  }
  function toughnessChange(key:string, rate:number) {
    if (rate && before.toughness!==after.toughness) skillChanges.push({key,axis:'toughness',threshold:false,
      before:before.toughness*rate/100,after:after.toughness*rate/100});
  }
  switch (skill.effect) {
    case 'wall': toughnessChange('reflectBase',skill.values.toughnessRate); break;
    case 'last_stand': toughnessChange('普攻额外攻击值',skill.values.toughnessRate); break;
    case 'evil_guard': case 'arrow_pull': toughnessChange('反击额外攻击值',skill.values.toughnessRate); break;
    case 'hold':
      toughnessChange('主目标坚韧加攻',skill.values.toughnessRate);
      toughnessChange('次目标坚韧加攻',skill.values.flankRate);
      break;
  }
  // 以适用兵种的下次出征为准。只看整套去重后的可用特效，不逐件计增减。
  function effects(items:Gear[], current:typeof skill) {
    const m = mods(items,0,s.rules);
    return special.filter(k => {
      if (!m[k] || !s.rules[`combat.${k}`]) return false;
      if (k === 'chain') return !!activeTargets(s.rules,current) && !!s.rules['combat.chainDamage'];
      if (k === 'pursuit') return current.effect !== 'hold';
      if (k === 'frenzy') return !!s.rules['combat.frenzyThreshold'];
      return true;
    });
  }
  const oldEffects = effects(worn,oldSkill), newEffects = effects(next,skill);
  return {id:g.id,level:g.level,axes:[...axes],before,after,slots:structuredClone(p.steps),
    skill:skill.name,skillChanges,nextGate:skill.next,actionsBefore:actions(s,before.agility),actionsAfter:actions(s,after.agility),
    added:newEffects.filter(k => !oldEffects.includes(k)), lost:oldEffects.filter(k => !newEffects.includes(k))};
}

function preview(s:Campaign, mode:Mode, target?:string) {
  if (target !== undefined && !Object.hasOwn(s.heroes,target)) throw Error(stale);
  const roster = Object.values(s.heroes);
  const order = mode === 'all' ? orderedHeroIds(s) : target !== undefined ? [target] : roster.sort(byId).map(g => g.id);
  if (mode === 'all' && (order.length !== roster.length || new Set(order).size !== roster.length)) throw Error(stale);
  const occupied = new Map<string,string>();
  for (const g of roster) for (const id of Object.values(g.equipmentIds)) if (id) {
    if (occupied.has(id)) throw Error(stale);
    occupied.set(id,g.id);
  }
  const positions = new Map<string,number>(), inventory:string[] = [];
  const idle:Gear[] = [];
  s.gear.forEach((e,i) => {
    if (positions.has(e.id)) throw Error(stale);
    positions.set(e.id,i+1);
    const owner = occupied.get(e.id);
    if (!owner && e.soldGold === undefined) idle.push(e);
    // 未入选的候选也要复核培养；只存脱离活对象的逐件快照，避免重复序列化整个背包。
    if (target === undefined || !owner || owner === target) inventory.push(JSON.stringify(e));
  });
  const fit = prepareFive(s).evaluate, people:Person[] = [];
  const reasons = new Map<string,string>();
  const participants = order.map((id,index) => {
    const g = s.heroes[id];
    if (!g || g.id !== id) throw Error(stale);
    const locks = slots.filter(slot => slotLocked(s,id,slot));
    const reason = gearBlock(s,g);
    if (reason) reasons.set(id,s.outcome || s.cyclePending ? reason : '战斗占用，不可换装');
    else {
      const steps = slots.map((slot):Step => {
        const item = g.equipmentIds[slot], locked = locks.includes(slot);
        const from = item ? positions.get(item) : undefined;
        const original = from ? s.gear[from-1] : undefined;
        if (item && (!original || original.slot !== slot || original.soldGold !== undefined)) throw Error(stale);
        return {slot,original,proposed:original,from,to:from,locked,reason:locked ? '部位已锁定' : undefined};
      });
      const worn = steps.flatMap(step => step.original ?? []);
      const before = fit(g,mods(worn,0,s.rules));
      people.push({g,order:index,steps,worn,next:worn,before,after:before,axes:coreAxes(s.roster[g.templateId])});
    }
    return {id,status:g.status,equipment:{...g.equipmentIds},locks};
  });
  allocate(s,mode,people,idle,fit);
  let filled = 0, replaced = 0;
  const owners = new Map<string,string>();
  for (const p of people) for (const step of p.steps) if (step.incoming) {
    step.to = positions.get(step.incoming.id);
    owners.set(step.incoming.id,p.g.id);
    if (step.outgoing) replaced++;
    else filled++;
  }
  const changes = people.flatMap(p => {
    if (!p.steps.some(step => step.incoming)) {
      const reason = mode === 'fill' ? (p.worn.length === slots.length ? '装备已齐' : '无可用闲置件') :
        p.steps.every(step => step.reason === p.steps[0].reason) ? `全部位：${p.steps[0].reason}` :
          p.steps.map(step => `${slotNames[step.slot]}：${step.reason}`).join('；');
      reasons.set(p.g.id,reason);
      return [];
    }
    for (const step of p.steps) if (step.outgoing) step.finalOwner = owners.get(step.outgoing.id);
    return [describe(s,p)];
  });
  const skipped = order.flatMap(id => reasons.has(id) ? [{id,reason:reasons.get(id)!}] : []);
  return {runId:s.runId,cycle:s.cycle,mode,target,order,participants,idle:idle.map(e => e.id),inventory,
    changes,skipped,filled,replaced,count:filled+replaced};
}
export type AutoEquipPlan = ReturnType<typeof preview>;

/** 未传目标仍是全军补空，不能把按手动名次处理的全员配装混入旧入口。 */
export function previewAutoEquip(s:Campaign, target?:string):AutoEquipPlan {
  return preview(s,target === undefined ? 'fill' : 'single',target);
}
export function previewAllEquip(s:Campaign):AutoEquipPlan {
  return preview(s,'all');
}

/** 运行器直接传入活动存档。只使用重算的副本入账，不把用户持有的预览对象写回。 */
export function confirmAutoEquip(s:Campaign, plan:AutoEquipPlan) {
  if (!plan.count) throw Error('没有可提交的配装变化');
  const {inventory,...expected} = plan;
  const {inventory:current,...checked} = plan.mode === 'all' ? previewAllEquip(s) : previewAutoEquip(s,plan.target);
  if (!Array.isArray(inventory) || current.length !== inventory.length || current.some((entry,i) => entry !== inventory[i]) ||
      JSON.stringify(checked) !== JSON.stringify(expected)) throw Error(stale);

  // 按处理顺序覆盖同一件的暂存状态：前排换下的快照可能不是后排穿入后的最终培养。
  const gear = checked.replaced ? s.gear.slice() : s.gear;
  const assignments = checked.changes.map(row => {
    const hero = s.heroes[row.id], ids = {...hero.equipmentIds};
    for (const step of row.slots) if (step.incoming && step.proposed) {
      ids[step.slot] = step.proposed.id;
      if (step.outgoing) {
        gear[step.from!-1] = step.outgoing;
        gear[step.to!-1] = step.proposed;
      }
    }
    return {hero,ids};
  });
  if (checked.replaced) {
    const issue = gearSafetyIssue(s.rules,gear);
    if (issue) throw Error(`整批配装未生效：${issue}`);
  }
  s.gear = gear;
  for (const {hero,ids} of assignments) hero.equipmentIds = ids;
  mark(s,'equip');
}
