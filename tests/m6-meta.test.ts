import { expect, test } from 'vitest';
import { goals, mark } from '../src/m1/goals';
import { giveGear, staffed } from './m79-fixture';
import { beginCampaign, beginTrial, encode, decode, readSave, rewardPreview, writeSave } from '../src/m1/saves';
import { defaults, validateRules } from '../src/m1/rules';
import { startCampaign, finish } from '../src/m1/world';
import { trialFrom } from '../src/m1/debugSchemes';
import { initMarket } from '../src/m1/market';
import { makeGear } from '../src/m1/gear';
import { SeededRNG } from '../src/engine/rng';

test('十二项里程碑无顺序；只按本局已有记录去重', () => {
  const s = startCampaign('milestones');
  expect(mark(s,'capture')).toBe(true);
  const keys = ['dispatch','capture','strategy','recruit','xp','equip','exchange','shop','refresh','craft','enhance','socket'];
  expect(goals.map(g => g.key)).toEqual(keys);
  expect(mark(s, 'fake')).toBe(false);
  for (const key of keys.reverse()) {
    expect(mark(s, key)).toBe(key !== 'capture');
    expect(mark(s, key)).toBe(false);
  }
  expect(s.goals).toEqual(['capture',...keys.filter(k => k !== 'capture')]);
});

test('新局无筹备与六轨局外成长，方案和存档拒收旧参数', () => {
  const v = defaults();
  expect(Object.keys(v).filter(k=>/^(meta|prep)\./.test(k))).toEqual([]);
  expect(validateRules(v)).toEqual([]);
  for(const key of ['meta.goal','meta.budget.2.cost','prep.weapon.pct']) {
    expect(validateRules({...v,[key]:5})).toContain(`未知参数：${key}`);
  }
  const s=startCampaign('no-meta');
  for(const key of ['levels','bonus','preparation','growth','goalHistory']) {
    expect(s).not.toHaveProperty(key);
    expect(()=>encode({...s,[key]:{}})).toThrow(/版本字段/);
  }
});

test('里程碑入档去重，试调独立，重复结算幂等，新局不继承', async () => {
  const seed = 'm6-meta';
  const create = () => startCampaign(seed);
  const first = await beginCampaign(create());
  const backup = encode(first);
  await expect(writeSave(1,first)).rejects.toThrow(/自动存档/);
  expect(mark(first,'exchange')).toBe(true);
  await Promise.all([writeSave(0,first),writeSave(0,first)]);
  expect((await readSave(0))?.goals).toEqual(['exchange']);
  const file=JSON.parse(backup);
  expect(file).toMatchObject({projectId:'wangchao-bayu-v2-m7.10',formatVersion:1,release:'7.10',trial:false});
  for (const version of [5,6,7,7.9]) {
    const projectId=`wangchao-bayu-v2-m${version}`;
    expect(() => decode(JSON.stringify({...file,projectId}))).toThrow(/M7/);
    expect(() => decode(JSON.stringify({...file,projectId,formatVersion:version}))).toThrow(/M7/);
  }
  expect(() => decode(JSON.stringify({...file,formatVersion:6}))).toThrow(/M7/);
  const old = decode(backup);
  expect(old.goals).toEqual([]);
  await writeSave(0,old);
  expect(mark(old,'exchange')).toBe(true);
  await writeSave(0,old);
  expect(mark((await readSave(0))!,'exchange')).toBe(false);
  await expect(readSave(1)).rejects.toThrow(/自动存档/);
  const trial = await beginTrial(trialFrom(old,{name:'交易试调',values:{...defaults(),'tavern.fee':60}}),old);
  expect(trial.runId).not.toBe(old.runId);
  expect(mark(trial,'exchange')).toBe(false);
  expect(mark(trial,'craft')).toBe(true);
  await writeSave(0,trial);
  expect((await readSave(0,true))?.goals).toEqual(['exchange','craft']);
  expect((await readSave(0,true))?.rules['tavern.fee']).toBe(60);
  expect(await readSave(0)).toEqual(old);
  expect(rewardPreview(old)).toEqual({cities:0});
  finish(old);
  await writeSave(0,old);
  await writeSave(0,old);
  expect(old.receipt).toEqual({cities:0});
  expect(await readSave(0)).toEqual(old);
  const next = await beginCampaign(create());
  expect(next.wallet).toEqual({gold:600,troops:2000,grain:30000});
  expect(next.heroes).toEqual({});
  expect(next.goals).toEqual([]);
  expect(mark(next,'exchange')).toBe(true);
  for (const {key} of goals) mark(next,key);
  await writeSave(0,next);
  expect((await readSave(0))?.goals?.slice().sort()).toEqual(goals.map(g=>g.key).sort());
  expect(await readSave(0,true)).toEqual(trial);
  await expect(writeSave(0,old)).rejects.toThrow(/当前/);
});

test('M7 备份保留新物品、锁价、重复普通词条、自动出售策略及经验零头，拒绝非法库存', () => {
  const v = defaults();
  const s = staffed('market-meta',['G31']);
  giveGear(s,'weapon');
  s.sharedXP=0.32;
  s.market=initMarket(s.seed,v);
  s.market.slots[0]=null;
  s.market.gems['hit:8']=5;
  s.market.policy={battle:true,forge:false,keep:[{min:20}],sell:[{quality:[1,2]}]};
  s.gear[0].sockets![0]={key:'crit',level:9};
  s.gear[0].h=45;
  const item=makeGear(new SeededRNG('gear-meta'),v,3,'forged-1','大师打造');
  item.normal=item.normal.map(() => ({key:'crit',value:8}));
  s.gear.push(item);
  s.view={mode:'watch',ids:['G31'],rate:4,zoom:2};
  expect(decode(encode(s))).toEqual(s);
  s.gear.shift();
  expect(decode(encode(s)).gear).toEqual([item]);
  s.market.tickets=-1;
  expect(() => encode(s)).toThrow(/库存|商店/);
  s.market.tickets=2;
  item.sockets![0]={key:'crit',level:0};
  expect(() => encode(s)).toThrow(/装备/);
});
