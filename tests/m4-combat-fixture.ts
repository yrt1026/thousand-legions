import { createCityBattleSession, deployArmyToBattle } from '../src/engine/combat/battleSession';
import type { CityState } from '../src/types/state';
import type { SkillId, TroopTypeId } from '../src/types/config';
import { prepare } from '../src/m1/combat';
import { mods } from '../src/m1/gear';
import type { GearMods } from '../src/m1/types';
import type { HeroDef, Effect } from '../src/m1/roster';
import { params as combat } from '../src/m1/combat.params';
import { params as troops } from '../src/m1/troop.params';
import { params as strategy } from '../src/m1/strategy.params';

export const wallet = (grain = 30000) => ({ grain, gold: 0, troops: 0 });
export const base = Object.fromEntries([...combat, ...troops, ...strategy].map(p => [p.key, p.value]));
export function sample(effect: Effect, values: Record<string, number> = {}, id = 'TEST'): HeroDef {
  return { id, name: id, grade: '蓝', era: '测试', weights: [1,1,1,1,1], portrait: 'test',
    skill: { id: 'test_' + effect, name: '试·' + effect, effect, troop: 'all', values: {proc:100, ...values} } };
}
export const rulesFor = (d: HeroDef) => Object.fromEntries(Object.entries(d.skill.values).map(([k, x]) => [`skill.${d.skill.id}.${k}`, x]));
export function setup(d: HeroDef, troop: TroopTypeId = 'infantry_1', overrides: Record<string, number> = {},
  chosen: string[] = [], n = 1, seed = 42, gear: Partial<GearMods> = {}, wall = false, count = 100, kind = 'normal') {
  const city = { id:'A', name:'陈留', kind, x:0, y:0, cityDefenseBonusPct:20,
    garrisonUnits: Array.from({length:n}, (_, i) => ({ id:`d${i}`, monsterName:'守军', monsterLevel:1, troopTypeId:'infantry_1',
      count:100, maxCount:100, stats:{ bravery:18, toughness:18, agility:10 }, skillId:null })) } as CityState;
  const v = { ...base, ...rulesFor(d), ...overrides };
  const b = createCityBattleSession({ id:'m4-combat', city, day:1, rngState:seed, m3Rules:v, m3Chosen:chosen,
    neighbors:[{ id:'home', name:'国都', x:-1, y:0 }] });
  const enemies = b.units.slice(), enemy = enemies[0];
  function send(hero: HeroDef, type: TroopTypeId, soldiers = count, loadout: Partial<GearMods> = {}, hold = false) {
    const {effect} = hero.skill;
    const active = ['heaven_thunder','peerless','roar','green_sac','hundred_paces'].includes(effect);
    const unit = deployArmyToBattle(b, { general:{ ...enemy.stats, id:hero.id, name:hero.name, templateId:hero.id, m4Hero:hero,
      bravery:60, agility:90, toughness:70, intellect:110, defBonusPct:0, skillId:active ? effect as SkillId : null, skillLevel:1 },
      troopTypeId:type, count:soldiers, grainRemaining:0 }, 'home');
    prepare(b, unit, {wall:hold, mods:{...mods([]), ...loadout}});
    return unit;
  }
  const u = send(d, troop, count, gear, wall);
  enemy.pos = {col:10, row:8};
  u.pos = {col:9, row:8};
  return { b, u, v, enemies, enemy, send };
}
