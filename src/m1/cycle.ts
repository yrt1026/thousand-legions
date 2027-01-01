import type { Values } from './params';

/** 存档只存开局种子；生成地图、补全驻军与结算掉落各派生一次。 */
export function worldSeed(seed: string, cycle: number): string {
  return cycle === 1 ? seed : JSON.stringify(['world', seed, cycle]);
}

function effectiveTier(tier: number, cycle: number): number {
  return tier + 4 * (cycle - 1);
}

export function firstGearRow(tier: number, cycle: number): number {
  const e = effectiveTier(tier, cycle);
  return e === 1 ? 0 : e <= 3 ? 1 : e <= 5 ? 2 : 3;
}

export function dropId(cycle: number, id: string): string {
  return cycle === 1 ? id : `c${cycle}_${id}`;
}

/** 从原始试调表投影到显示城级键，不把延伸值写回原表。7 是独立 BOSS 行。 */
export function cycleRules(v: Values, cycle: number): Values {
  if (cycle === 1) return v;
  const result = { ...v };
  for (const key of Object.keys(v)) {
    const match = /^(guard|reward)\.([1-7])\.(.+)$/.exec(key);
    if (!match) continue;
    const [,group,display,field] = match;
    const tier = Number(display);
    const effective = effectiveTier(tier, cycle);
    const source = tier === 7 ? 7 : Math.min(6, effective);
    const steps = effective - source;
    const at = (t: number) => v[`${group}.${t}.${field}`];
    const value = at(source) + steps * (at(6) - at(5));
    if (field === 'elite') result[key] = Math.max(0, Math.min(100, value));
    else if (field.startsWith('gem.')) result[key] = Math.max(0, value); // 类型相对权重，不取整
    else {
      const min = field === 'defense' || field === 'draws' || field === 'gems' ? 0 : 1;
      result[key] = Math.max(min, Math.floor(value), Number(value > 0));
    }
  }
  for (let tier = 1; tier <= 7; tier++) {
    for (const [low, high] of [
      [`guard.${tier}.teams.min`, `guard.${tier}.teams.max`],
      [`reward.${tier}.goldMin`, `reward.${tier}.goldMax`],
    ]) {
      if (result[low] > result[high]) [result[low], result[high]] = [result[high], result[low]];
    }
  }
  return result;
}
