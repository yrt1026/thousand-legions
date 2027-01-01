import { expect, it } from 'vitest';
import { SeededRNG } from '../src/engine/rng';
import originals from '../src/m1/roster.json';
import { readRoster, ROSTER, type Roster } from '../src/m1/roster';
import { defaults, PARAMETERS, parametersFor, validateRules } from '../src/m1/rules';
import { initTavern, onTavernClear, quoteTavern, recheckTavern, refreshBlock, refreshTavern,
  tavernOdds, tavernPool, toggleLock, validateTavern } from '../src/m1/tavern';
import { conditionalOdds } from '../src/m1/tavern.params';
import { currentCatalog, exportScheme, parseScheme, trialFrom } from '../src/m1/debugSchemes';
import { freezeRoster, startCampaign } from '../src/m1/world';
import { recruit } from '../src/m1/economy';
import type { Campaign } from '../src/m1/types';

const seed = '酒馆有放回';
const open = (values = defaults(), roster = ROSTER) => startCampaign(seed,{name:'酒馆试调',values},roster);
const ids = (s: Campaign) => s.tavern.slots.map(slot => slot.id);
function only(id: string) {
  const v = defaults();
  for (const key of Object.keys(ROSTER)) v[`tavern.weight.${key}`] = Number(key === id);
  return v;
}

it('29 个模板默认等权，无筹备或品质；拥有全体也不改变资格或生成额外参数', () => {
  expect(ROSTER).toEqual(readRoster(originals));
  const expected = Array.from({length:31},(_,i) => `G${String(i+1).padStart(2,'0')}`)
    .filter(id => id !== 'G18' && id !== 'G30');
  const pool = tavernPool(ROSTER,Object.keys(ROSTER));
  expect(pool.map(d => d.id).sort()).toEqual(expected);
  expect(pool.every(d => !('prep' in d) && !('grade' in d))).toBe(true);
  const weights = PARAMETERS.filter(p => p.key.startsWith('tavern.weight.'));
  expect(weights.map(p => p.key).sort()).toEqual(expected.map(id => `tavern.weight.${id}`));
  expect(weights.map(p => p.value)).toEqual(Array(29).fill(1));
  expect(PARAMETERS.some(p => /^(prep|talent)\./.test(p.key))).toBe(false);
  expect(new Set(PARAMETERS.map(p => p.key)).size).toBe(PARAMETERS.length);
  const qa = {...ROSTER.G29,id:'QA',skill:{...ROSTER.G29.skill,id:'new_charge',name:'试冲'}};
  expect(Object.keys(readRoster([...originals,qa]))).toHaveLength(30);
  expect(() => readRoster([...originals,{...qa,skill:{...qa.skill,id:'charge'}}])).toThrow(/重复技能编号/);
  expect(() => readRoster([...originals,{...qa,skill:{...qa.skill,name:'破阵'}}])).toThrow(/重复独有技能/);
});

it('试调权重复用冻结名册的参数行；可变原将草稿仍即时重算', () => {
  const r = freezeRoster(structuredClone(ROSTER));
  const v = {...defaults(r),'tavern.weight.G29':7};
  const a = parametersFor(r), b = parametersFor(r,v);
  for (const key of ['tavern.weight.G29','hero.G29.weight.agility','skill.charge.damage']) {
    const original = a.find(p => p.key === key);
    expect(original).toBeDefined();
    expect(b.find(p => p.key === key)).toBe(original);
  }
  expect(defaults(r)['tavern.weight.G29']).toBe(1);
  const draft = structuredClone(readRoster(originals));
  const before = defaults(draft);
  draft.G29.weights[0]++;
  expect(defaults(draft)['hero.G29.weight.bravery']).toBe(before['hero.G29.weight.bravery']+1);
});

it('§29.1 方案只记录模板，换序兼容，定义变化仍不可混用', () => {
  const values = defaults();
  values['tavern.weight.G08'] = 44;
  const json = exportScheme({name:'模板',values});
  expect(JSON.parse(JSON.parse(json).roster)).toEqual(ROSTER);
  const r = structuredClone(Object.fromEntries(Object.entries(ROSTER).reverse()));
  expect(currentCatalog(r)).toBe(true);
  expect(parseScheme(json,r).values).toEqual(values);
  r.G08.skill.stages![1].values.damage++;
  expect(currentCatalog(r)).toBe(false);
  expect(() => parseScheme(json,r)).toThrow(/不兼容/);
});

it.each(['G31','G21','G08'])('%s 占满五格，锁一格、招另一格、补空再招，按持将数逐笔收费', id => {
  const v = only(id);
  v['start.gold'] = 200 + 400 + v['tavern.fee'];
  const s = open(v);
  expect(ids(s)).toEqual(Array(5).fill(id));
  expect(Object.keys(s.heroes)).toEqual([]);
  expect(s.hired).toEqual([]);
  const held = quoteTavern(s,id,0);
  toggleLock(s,0);
  expect(() => recheckTavern(s,held)).toThrow(/重新确认/);
  expect(refreshBlock(s)).toContain('不会改变');
  expect(() => recruit(s,id)).toThrow(/格/);
  const locked = quoteTavern(s,id,0), bill = quoteTavern(s,id,3);
  expect(bill).toMatchObject({index:3,price:200,nextPrice:400});
  recheckTavern(s,bill);
  recruit(s,id,bill.index);
  expect(() => recheckTavern(s,bill)).toThrow();
  expect(() => recheckTavern(s,locked)).toThrow(/重新确认/);
  expect(quoteTavern(s,id,0)).toMatchObject({price:400,nextPrice:400});
  expect(() => recruit(s,id,3)).toThrow();
  expect(ids(s)).toEqual([id,id,id,null,id]);
  expect(s.hired).toEqual([id]);
  expect(s.wallet.gold).toBe(400 + v['tavern.fee']);
  validateTavern(s);
  const rng = SeededRNG.fromState(s.tavern.rng);
  // 包括空格在内，四个未锁格各抽一次；唯一正权也消耗随机数。
  for (let i = 0; i < 4; i++) rng.next();
  const fee = quoteTavern(s,null);
  recheckTavern(s,fee);
  refreshTavern(s);
  expect(() => recheckTavern(s,fee)).toThrow();
  expect(s.tavern.rng).toBe(rng.getState());
  expect(ids(s)).toEqual(Array(5).fill(id));
  expect(s.tavern.slots[0]).toEqual({id,locked:true});
  expect(s.wallet.gold).toBe(400);
  toggleLock(s,3);
  recruit(s,id,3);
  expect(s.tavern.slots[3]).toEqual({id:null,locked:false});
  expect(() => recruit(s,id,1)).toThrow(/黄金不足/);
  expect(() => refreshTavern(s)).toThrow(/黄金不足/);
  expect(s.wallet.gold).toBe(0);
  expect(s.hired).toEqual([id,`${id}#2`]);
  expect(Object.keys(s.heroes)).toEqual([id,`${id}#2`]);
  for (const key of s.hired) expect(s.heroes[key]).toMatchObject({id:key,templateId:id,level:1,exp:0,
    currentCityId:'home',status:'idle',troopCount:0,injuryDaysRemaining:0});
  validateTavern(s);
  for (let n = 0; n < v['tavern.interval']; n++) onTavernClear(s);
  expect(ids(s)).toEqual(Array(5).fill(id));
  expect(s.tavern.slots[0]).toEqual({id,locked:true});
  expect(s.wallet.gold).toBe(0);
  expect(s.hired).toEqual([id,`${id}#2`]);
});

it('单格概率对全池归一；招募、锁定不降权，试调只改新抽选', () => {
  const s = open();
  const [summary,odds] = tavernOdds(s);
  expect(summary).toContain('29 名候选模板');
  expect(conditionalOdds(s.rules).join('')).toContain('独立有放回');
  for (const d of Object.values(ROSTER)) expect(odds).toContain(`${d.name} ${d.id} 3.44828%`);
  toggleLock(s,4);
  recruit(s,ids(s)[2]!,2);
  expect(tavernOdds(s)).toEqual([summary,odds,'第 5 格 · 已锁定，不参与抽取']);
  const before = structuredClone(s.tavern);
  const trial = trialFrom(s,{name:'改权',values:{...s.rules,'tavern.weight.G21':28}});
  expect(trial.tavern).toEqual(before);
  expect(tavernOdds(trial)[1]).toContain('黄忠 G21 50%');
  expect(tavernOdds(trial)[1]).toContain('文丑 G31 1.78571%');
  const rng = SeededRNG.fromState(before.rng);
  const tickets = Object.keys(ROSTER).flatMap(id => id === 'G21' ? Array(28).fill(id) : [id]);
  const expected = before.slots.map(slot => slot.locked ? slot.id : rng.pick(tickets));
  refreshTavern(trial);
  expect(ids(trial)).toEqual(expected);
  expect(trial.tavern.rng).toBe(rng.getState());
  expect(s.tavern).toEqual(before);
  expect(tavernOdds(s)[1]).toBe(odds);
});

it('付费刷新保留首购金；免费刷新出原样也使旧购买、刷新单失效', () => {
  for (const fee of [50,0]) {
    const v = only('G31');
    v['tavern.slots'] = 1;
    v['tavern.weight.G31'] = 10000;
    v['tavern.weight.G29'] = 1;
    v['tavern.fee'] = fee;
    v['start.gold'] = 200 + fee;
    const s = open(v);
    const bill = quoteTavern(s,'G31'), refresh = quoteTavern(s,null);
    refreshTavern(s);
    expect(ids(s)).toEqual(['G31']);
    expect(s.wallet.gold).toBe(200);
    expect(() => recheckTavern(s,bill)).toThrow(/重新确认/);
    expect(() => recheckTavern(s,refresh)).toThrow();
    expect(s.hired).toEqual([]);
    if (fee) {
      const before = structuredClone(s);
      expect(refreshBlock(s)).toContain('首购');
      expect(() => refreshTavern(s)).toThrow(/首购/);
      expect(s).toEqual(before);
    }
    recruit(s,'G31');
    expect(s.wallet.gold).toBe(0);
    expect(() => recruit(s,'G31',0)).toThrow();
    expect(s.hired).toEqual(['G31']);
    if (!fee) {
      refreshTavern(s);
      expect(ids(s)).toEqual(['G31']);
      expect(() => recheckTavern(s,bill)).toThrow();
      expect(s.hired).toEqual(['G31']);
    }
  }
});

it('自定义池跳过零权模板，按剩余权重直接抽人；等权与均匀单抽消耗相同', () => {
  const r: Roster = {G31:ROSTER.G31,G29:ROSTER.G29,G27:ROSTER.G27};
  const v = defaults(r);
  v['tavern.weight.G31'] = 3;
  v['tavern.weight.G29'] = 0;
  expect(validateRules(v,r)).toEqual([]);
  const s = open(v,r);
  expect(tavernOdds(s)[1]).toBe('单格概率：文丑 G31 75%、颜良 G29 0%、华佗 G27 25%');
  const rng = new SeededRNG(`tavern:${seed}`);
  expect(ids(s)).toEqual(Array.from({length:5},() => rng.next() < 0.75 ? 'G31' : 'G27'));
  expect(s.tavern.rng).toBe(rng.getState());
  const uniform = open(defaults(r),r);
  const control = new SeededRNG(`tavern:${seed}`);
  expect(ids(uniform)).toEqual(Array.from({length:5},() => control.pick(Object.keys(r))));
  expect(uniform.tavern.rng).toBe(control.getState());
  expect(tavernOdds(uniform)[1]).toBe('单格概率：文丑 G31 33.3333%、颜良 G29 33.3333%、华佗 G27 33.3333%');
});

it('整组零权在方案、试调与抽选层均拒绝，不暗中兜底', () => {
  const r = {G31:ROSTER.G31,G29:ROSTER.G29};
  const v = defaults(r);
  v['tavern.weight.G31'] = v['tavern.weight.G29'] = 0;
  expect(() => open(v,r)).toThrow(/相对权重至少一项须为正/);
  const s = open(defaults(r),r);
  const before = structuredClone(s.tavern);
  expect(conditionalOdds(v,s)[1]).toBe('单格概率：无有效分布');
  expect(() => trialFrom(s,{name:'零权',values:v})).toThrow(/相对权重至少一项须为正/);
  expect(s.tavern).toEqual(before);
  expect(() => initTavern(seed,r,[],v)).toThrow(/无可用抽取权重/);
});
