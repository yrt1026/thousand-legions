import { afterEach, expect, it, vi } from 'vitest';
import { getCityNeighbors } from '../src/engine/map/pathfinding';
import { exportScheme, parseScheme, saveScheme, setNextScheme, trialFrom } from '../src/m1/debugSchemes';
import { dismissHero, previewDismiss } from '../src/m1/dismiss';
import { allocateXP, equip, previewXP } from '../src/m1/economy';
import { giveGear, hire, staffed } from './m79-fixture';
import { defaults } from '../src/m1/rules';
import { beginCampaign, beginTrial, decode, encode, readSave, writeSave } from '../src/m1/saves';
import { quoteTavern, recheckTavern, tavernOdds } from '../src/m1/tavern';
import type { Campaign } from '../src/m1/types';
import { dispatch, nextCycle, retreat, startCampaign } from '../src/m1/world';

const fresh = () => staffed('解雇',['G29','G31']);
const reload = (s: Campaign) => decode(encode(s));

it('§30.4 首购伤将：实际升级投入与余量原额入池；取消、装备或余额变化、重复确认零变动', () => {
  const s = staffed('预览',['G29','G31'],{name:'培养',values:{...defaults(),'growth.exp':17}});
  giveGear(s,'weapon');
  const g = s.heroes.G29, item = s.gear[0];
  equip(s,g.id,item.id);
  Object.assign(item,{locked:true,h:4,sockets:[{key:'hit',level:3}]});
  s.sharedXP = 58.27;
  allocateXP(s,previewXP(s,g.id,2));
  allocateXP(s,previewXP(s,g.id,'all'));
  expect(g).toMatchObject({level:3,levelXP:51,exp:7});
  // 预置不同曲线，检验退款不反算；不改变修改器的「新局」生效时点。
  s.rules['growth.exp'] = 200;
  Object.assign(g,{status:'injured',injuryDaysRemaining:1});
  const original = encode(s), plan = previewDismiss(s,g.id);
  expect(encode(s)).toBe(original);
  expect(plan).toMatchObject({name:'颜良 #1',level:3,refund:58,before:0.27,after:58.27,gear:[item]});
  item.sockets![0]!.level++;
  expect(() => dismissHero(s,plan)).toThrow();
  item.sockets![0]!.level--;
  s.sharedXP = 1;
  expect(() => dismissHero(s,plan)).toThrow();
  s.sharedXP = 0.27;
  expect(encode(s)).toBe(original);
  const restored = decode(original);
  dismissHero(restored,previewDismiss(restored,g.id));
  expect(() => dismissHero(restored,plan)).toThrow();
  expect(() => previewDismiss(restored,'G31')).toThrow(/最后/);
  expect(reload(restored)).toMatchObject({sharedXP:58.27,gear:[item],wallet:s.wallet,hired:['G29','G31']});
  allocateXP(restored,previewXP(restored,'G31','all'));
  expect(restored.heroes.G31.exp).toBe(58);
  expect(restored.sharedXP).toBe(0.27);
});

it('§30.4 单撤仍待结算；同名再招、历史战报与镜头、跨周目存读不复用或重发', () => {
  const s = fresh(), city = getCityNeighbors(s.roads,'home')[0];
  s.wallet.gold = 1200;
  hire(s,'G29');
  const old = previewDismiss(s,'G29');
  dispatch(s,city,['G29','G29#2'].map(hero => ({hero,count:30,troop:'infantry_1'})));
  expect(() => dismissHero(s,old)).toThrow(/参战|占用/);
  const u = s.battles[city].units.find(u => u.generalId === 'G29')!;
  // 预置本场实杀，仍经原结算路径发放个人和共享经验。
  u.xpKills = 123;
  retreat(s,city,u.uid);
  expect(s.heroes.G29.status).toBe('idle');
  expect(() => previewDismiss(reload(s),'G29')).toThrow(/结算/);
  retreat(s,city);
  const report = structuredClone(s.reports[0]);
  s.view = {mode:'watch',ids:['G29']};
  const odds = tavernOdds(s), candidates = structuredClone(s.tavern);
  const index = s.tavern.slots.findIndex(slot => slot.id !== null);
  const bill = quoteTavern(s,s.tavern.slots[index].id!,index);
  expect(bill).toMatchObject({gold:800,price:800});
  expect(s.sharedXP).toBe(12.3);
  dismissHero(s,previewDismiss(s,'G29'));
  expect(s.sharedXP).toBe(135.3);
  expect(s.tavern).toEqual(candidates);
  expect(tavernOdds(s)).toEqual(odds);
  const loaded = reload(s);
  expect(() => recheckTavern(loaded,bill)).toThrow(/重新确认/);
  expect(quoteTavern(loaded,bill.id,index)).toMatchObject({gold:800,price:400,nextPrice:800});
  expect(loaded.reports[0]).toEqual(report);
  expect(loaded.view?.ids).toEqual([]);
  expect(loaded.view).not.toHaveProperty('replays');
  expect(loaded.reports[0].lines.map(l => l.hero)).toEqual(['G29','G29#2']);
  expect(loaded.heroes['G29#2']).toEqual(s.heroes['G29#2']);
  expect(() => encode({...loaded,dismissed:{}})).toThrow();
  expect(() => encode({...loaded,heroes:{...loaded.heroes,G29:fresh().heroes.G29}})).toThrow();
  dismissHero(loaded,previewDismiss(loaded,'G29#2'));
  const next = reload(loaded);
  // 预置跨图边界：除洛阳外还需一次普通城首破，计入酒馆和出征序号。
  Object.assign(next.cities[city],{owner:'player',firstCleared:true});
  next.tavern.clears = 1;
  next.marchSerial = (next.marchSerial ?? 0) + 2;
  next.cyclePending = next.cities.LY.firstCleared = true;
  next.cities.LY.owner = 'player';
  nextCycle(next);
  hire(next,'G29');
  const final = reload(next);
  expect(final.reports).toEqual([]);
  expect(final.view).toBeUndefined();
  expect(final.sharedXP).toBe(135.3);
  expect(final.wallet.gold).toBe(400);
  expect(final.hired).toEqual(['G29','G31','G29#2','G29#3']);
  expect(Object.keys(final.heroes)).toEqual(['G31','G29#3']);
  expect(final.heroes['G29#3']).toMatchObject({level:1,exp:0,levelXP:0,battlesFought:0});
  final.outcome = 'abandon';
  expect(() => previewDismiss(final,'G31')).toThrow(/结束/);
});

afterEach(() => vi.unstubAllGlobals());
it('§30.6 正式、复制试调及旧版本隔离；同局早期快照不可复活已解雇者', async () => {
  const rows = new Map([['wcbyM7:7.5:0','旧档']]), reads: string[] = [];
  vi.stubGlobal('indexedDB',undefined);
  vi.stubGlobal('localStorage',{
    getItem(key:string) { reads.push(key); return rows.get(key) ?? null; },
    setItem(key:string,value:string) { rows.set(key,value); },
  });
  const s = await beginCampaign(startCampaign('解雇')), scheme = { name:'试调', values:defaults() };
  hire(s,'G29','G31');
  await writeSave(0,s);
  const t = await beginTrial(trialFrom(s,scheme),s), before = encode(t);
  dismissHero(t,previewDismiss(t,'G29'));
  await writeSave(0,t);
  await expect(writeSave(0,decode(before))).rejects.toThrow(/解雇/);
  expect((await readSave(0,true))!.heroes.G29).toBeUndefined();
  expect((await readSave(0))!.heroes.G29).toEqual(s.heroes.G29);
  saveScheme(scheme);
  setNextScheme(scheme);
  expect(reads.every(key => /^wcbyM7:7\.10:(?:(?:trial:)?0$|(?:schemes|next):)/.test(key))).toBe(true);
  expect(rows.has('wcbyM7:7.10:trial:0')).toBe(true);
  expect([...rows.keys()].filter(key => !key.startsWith('wcbyM7:7.10:'))).toEqual(['wcbyM7:7.5:0']);
  expect(rows.get('wcbyM7:7.5:0')).toBe('旧档');
  for (const [file,read] of [[before,decode],[exportScheme(scheme),parseScheme]] as const) {
    const legacy = JSON.parse(file);
    delete legacy.release;
    expect(() => read(JSON.stringify(legacy))).toThrow(/M7\.10/);
    for (const release of ['7.8','7.9']) {
      expect(() => read(JSON.stringify({...legacy,release}))).toThrow(/M7\.10/);
    }
  }
});
