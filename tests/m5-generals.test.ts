import { expect, it } from 'vitest';
import { GENERAL_TEMPLATES, GENERAL_TEMPLATE_MAP, getExpToNextLevel } from '../src/data';
import * as generals from '../src/engine/economy/generalEngine';
import { enterSecretRealm } from '../src/engine/economy/secretRealmEngine';
import { autoResolveCityBattle, createNewCampaign, dispatchArmy, tickWorldClock } from '../src/engine/gameController';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { getGeneralPortraitKey, resolveAssetUrl } from '../src/ui/assets/AssetRegistry';
import type { GameState } from '../src/types/state';

function offer(game: GameState, id: string) {
  const t = GENERAL_TEMPLATE_MAP[id];
  const costCopper = { green: 2500, blue: 9500, purple: 28000, orange: 65000, white: 0 }[t.quality];
  game.tavern = [{ id, templateId: id, name: t.name, quality: t.quality, generalClass: t.generalClass,
    leadership: t.leadership, costCopper, costGold: 0 }];
  return generals.recruitFromTavern(game, id);
}

it('雍双蓝将从库免费启用本人并满编主将，绿将临时，九天命均不赠专属将', () => {
  const vault = { generals: { G23: officer('G23', 40), G26: officer('G26') }, equipment: {}, gems: [], cards: { G23: 2 }, qualifications: [] };
  vault.generals.G23.stars = 3;
  const g = createNewCampaign({ seed: 'START', destinyId: 'yong', vault, choosingVault: true });
  expect(g.vault.generals).toEqual({});
  expect(g.baseline).toEqual(vault);
  expect(g.generals.gen_G23).toMatchObject({ stars: 3, level: 1, troopTypeId: 'infantry_1' });
  expect(g.generals.gen_G23.troopCount).toBe(generals.getGeneralMaxTroops(g, g.generals.gen_G23));
  expect(g.generals.gen_G26.level).toBe(1);
  expect(g.cards).toEqual({ G23: 2 });
  expect(g.gold).toBe(60);
  for (const destinyId of ['liang','yang','yi','yu','yong','qing','xu','you','ning'] as const) {
    const game = createNewCampaign({ seed: 'START', destinyId });
    const active = Object.values(game.generals);
    expect(active).toHaveLength(destinyId === 'yong' ? 3 : 2);
    expect(active.filter(a => a.quality === 'green')).toHaveLength(1);
    expect(active.every(a => a.level === 1 && !exclusive.includes(a.templateId))).toBe(true);
  }
});

const exclusive = ['G01','G02','G06','G08','G28','G31','G32','G33','G34','G35'];
it('五战国将各自从开放酒馆实际招得、独立满编并进入真实会战', () => {
  for (const id of ['G31', 'G32', 'G33', 'G34', 'G35']) {
    const game = createNewCampaign({ seed: `WAR-${id}`, destinyId: 'liang' });
    game.qualifications = [id];
    // 卸下开局骑兵给新将，不额外造兵。
    expect(generals.assignGeneralTroop(game, Object.keys(game.generals)[0], null, 0).ok).toBe(true);
    game.gold = 20000;
    game.resources.copper = 28000;
    for (let i = 0; i < 2000 && !game.tavern.some(c => c.templateId === id); i++) generals.refreshTavern(game, true);
    const candidate = game.tavern.find(c => c.templateId === id)!;
    const gen = generals.recruitFromTavern(game, candidate.id).data!;
    expect(game.resources.copper).toBe(0);
    expect(generals.autoFillGeneral(game, gen.id).ok).toBe(true);
    expect(gen.troopCount).toBe(generals.getGeneralMaxTroops(game, gen));
    const target = Object.values(game.cities).find(c => c.tier === 1 && c.kind !== 'capital')!;
    expect(dispatchArmy(game, gen.id, target.id, 'attack', 25).ok).toBe(true);
    for (let i = 0; i < 200 && !game.activeBattles[target.id]; i++) {
      game.clockSpeed = 8;
      tickWorldClock(game, 100);
    }
    const army = game.activeBattles[target.id].units.find(u => u.generalId === gen.id)!;
    expect([army.templateId, army.stats.skillId]).toEqual([id, gen.skillId]);
    expect(autoResolveCityBattle(game, target.id)).not.toBeNull();
    expect(army.totalDamageDealt).toBeGreaterThan(0);
  }
});

it('名将页逐将显示归属、试炼缺席与未开原因；经验页可见批量与实际所得', async () => {
  const { CollectionList, TrainingControls } = await import('../src/ui/panels/GeneralActions');
  const game = createNewCampaign({ seed: 'UI', destinyId: 'liang' });
  game.items.expBooks = 1;
  game.vault.generals.G03 = officer('G03');
  const html = renderToStaticMarkup(createElement(CollectionList, { game }));
  for (const text of ['白起', '孙武', '未开放', '本局未出现', '仓库未启用', '将魂']) expect(html).toContain(text);
  const training = renderToStaticMarkup(createElement(TrainingControls, { game, selected: Object.values(game.generals)[0] }));
  for (const text of ['批量', '实际获得', '自由经验', '经验书', '指定等级', '升下级']) expect(training).toContain(text);
});
it('酒馆三种支付渠道，四格独立可重复，徐权重归一；两类招募均不绕过资格', () => {
  const g = createNewCampaign({ seed: 'XU', destinyId: 'xu' });
  expect(generals.refreshTavern(g).ok).toBe(true);
  expect([g.resources.copper, g.items.recruitToken]).toEqual([17000, 5]);
  expect(generals.refreshTavern(g, 'token').ok).toBe(true);
  expect([g.resources.copper, g.items.recruitToken]).toEqual([17000, 4]);
  expect(generals.refreshTavern(g, true).ok).toBe(true);
  expect(g.gold).toBe(50);
  g.resources.copper = 1e9;
  g.gold = 1e6;
  g.items.souls = 10000;
  let duplicate = false;
  let blue = 0;
  const ids = new Set<string>();
  for (let i = 0; i < 1000; i++) {
    const picks = generals.refreshTavern(g, true).data!;
    expect(picks).toHaveLength(4);
    expect(picks.every(c => c.costGold === 0)).toBe(true);
    if (new Set(picks.map(c => c.templateId)).size < 4) duplicate = true;
    for (const c of picks) {
      ids.add(c.templateId);
      if (c.quality === 'blue') blue++;
    }
    ids.add(generals.drawWithSouls(g).data!.templateId);
  }
  expect(duplicate).toBe(true);
  expect(blue / 4000).toBeCloseTo(84 / (40 + 84 + 28), 1);
  expect(exclusive.filter(id => ids.has(id))).toEqual([]);
  expect(g.items.souls).toBe(0);
  const before = g.resources.copper;
  for (const id of exclusive) expect(offer(g, id).ok).toBe(false);
  expect(g.resources.copper).toBe(before);
  expect(generals.drawWithSouls(g).ok).toBe(false);
});

it('未启用仓库和满员暂存只给同名卡；扩容后免费启用一次；两形态周瑜独立', () => {
  const g = createNewCampaign({ seed: 'FULL', destinyId: 'liang' });
  g.vault.generals.G03 = officer('G03');
  g.resources.copper = 1e6;
  g.qualifications = ['G08', 'G31'];
  expect(offer(g, 'G03').ok).toBe(true);
  expect(g.cards.G03).toBe(1);
  expect(g.vault.generals.G03).toBeDefined();
  for (const id of ['G18', 'G08', 'G04', 'G05', 'G31', 'G31', 'G08']) expect(offer(g, id).ok).toBe(true);
  expect(generals.recruitFromTavern(g, 'G08').ok).toBe(false);
  expect(Object.keys(g.generals)).toHaveLength(6);
  expect(g.cards).toEqual({ G03: 1, G31: 1, G08: 1 });
  expect(g.benched.G31.name).toBe('白起');
  expect(generals.activateBenched(g, 'G31').ok).toBe(false);
  Object.values(g.cities).find(c => c.kind === 'luoyang')!.owner = 'player';
  expect(generals.activateBenched(g, 'G31').ok).toBe(true);
  expect(generals.activateBenched(g, 'G31').ok).toBe(false);
  expect(g.benched).toEqual({});
  expect(Object.keys(g.generals)).toHaveLength(7);
  expect(g.gold).toBe(60);
});

it('同模板偏将反复生成不转卡，拒绝遣散任职、编兵、装备与非空闲将', () => {
  const g = createNewCampaign({ seed: 'GREEN', destinyId: 'liang' });
  const first = offer(g, 'G30_1').data!;
  const second = offer(g, 'G30_1').data!;
  expect(first.id).not.toBe(second.id);
  expect(g.cards).toEqual({});
  expect(generals.upgradeStar(g, first.templateId).ok).toBe(false);
  g.court.sikong = first.id;
  expect(generals.dismissOfficer(g, first.id).ok).toBe(false);
  delete g.court.sikong;
  const city = g.cities[first.currentCityId];
  city.governorGeneralId = first.id;
  expect(generals.dismissOfficer(g, first.id).ok).toBe(false);
  city.governorGeneralId = null;
  first.equipmentIds.weapon = 'equipped';
  expect(generals.dismissOfficer(g, first.id).ok).toBe(false);
  first.equipmentIds.weapon = null;
  first.status = 'marching';
  expect(generals.dismissOfficer(g, first.id).ok).toBe(false);
  first.status = 'idle';
  first.troopCount = 5;
  expect(generals.dismissOfficer(g, first.id).ok).toBe(false);
  first.troopCount = 0;
  expect(generals.dismissOfficer(g, first.id).ok).toBe(true);
  expect(g.generals[second.id]).toBe(second);
  expect(g.resources.copper).toBe(13000);
});

it('星级逐阶消耗，洗髓、升级与轮回不吞星，满星继续招卡，确认分解不删将', () => {
  const g = createNewCampaign({ seed: 'STAR', destinyId: 'liang' });
  const hero = Object.values(g.generals)[0];
  const id = hero.templateId;
  g.cards = { [id]: 10, G03: 2, G08: 1 };
  for (let i = 1; i <= 4; i++) {
    const cards = g.cards[id];
    expect(generals.upgradeStar(g, id).ok).toBe(true);
    expect(g.cards[id]).toBe(cards - i);
    expect(hero.stars).toBe(i + 1);
  }
  expect(offer(g, id).ok).toBe(true);
  expect(generals.upgradeStar(g, id).ok).toBe(false);
  expect(hero.leadership).toBe(88);
  const normal = officer(id);
  const seed = g.rngState;
  for (const gen of [normal, hero]) {
    g.rngState = seed;
    generals.washGeneralStats(gen, g);
    generals.commitWashStats(gen, true);
    generals.grantGeneralExp(gen, 2913602);
  }
  for (const key of ['bravery','toughness','intellect','agility'] as const) {
    expect(hero.stats[key]).toBe(normal.stats[key] + 12);
    expect(generals.resetHistoricalGeneral(hero, 'home', null).stats[key]).toBe(generals.resetHistoricalGeneral(normal, 'home', null).stats[key] + 12);
  }
  expect(generals.dismantleCards(g, id, 1, false).ok).toBe(false);
  expect(generals.dismantleCards(g, id, 2, true).ok).toBe(false);
  expect(generals.dismantleCards(g, id, 1, true).ok).toBe(true);
  expect(generals.dismantleCards(g, 'G03', 2, true).ok).toBe(true);
  expect(generals.dismantleCards(g, 'G08', 1, true).ok).toBe(true);
  expect(g.items.souls).toBe(15);
  expect(g.generals[hero.id]).toBe(hero);
});

it('试炼以快照参战的绿将仍在战斗，不能遣散、读书或领池', () => {
  const game = createNewCampaign({ seed: 'TRIAL-BUSY', destinyId: 'liang' });
  const green = Object.values(game.generals).find(g => g.quality === 'green')!;
  const node = Object.values(game.secretRealms)[0];
  node.unlocked = true;
  game.cities[node.adjacentCityId].owner = 'player';
  game.items.expBooks = 1;
  game.freeExp = 120;
  expect(enterSecretRealm(game, node.id, [green.id]).ok).toBe(true);
  expect(generals.previewTraining(game, [green.id], { kind: 'next' }).ok).toBe(false);
  expect(generals.useExpBookOnGeneral(game, green.id, 1, true).ok).toBe(false);
  expect(generals.dismissOfficer(game, green.id).ok).toBe(false);
  expect(game.items.expBooks).toBe(1);
});

it('觉醒保留既有消耗，洗髓后的四项分别提升，星级平加不参与乘算；预览与结果一致', () => {
  const g = createNewCampaign({ seed: 'AWAKE', destinyId: 'xu' });
  const hero = Object.values(g.generals)[0];
  generals.grantGeneralExp(hero, 2913602);
  hero.promotionTier = 2;
  g.cards.G20 = 10;
  for (let i = 0; i < 4; i++) generals.upgradeStar(g, 'G20');
  expect(g.items.awakenScroll).toBe(0);
  expect(generals.awakenBlueToPurple(g, hero.id).ok).toBe(false);
  // 只为验证消耗注入，不表示存在获取渠道。
  g.items.awakenScroll = 1;
  generals.washGeneralStats(hero, g);
  generals.commitWashStats(hero, true);
  const before = { ...hero.stats };
  const preview = generals.previewAwakening(hero);
  expect(hero.stats).toEqual(before);
  expect(generals.awakenBlueToPurple(g, hero.id).ok).toBe(true);
  expect([hero.quality, g.items.awakenScroll]).toEqual(['purple', 0]);
  // 03 §4.2、§八 + 05：G20 Lv.40 原模板 52/66/116/134，洗髓不含五星的每项 +12。
  const total = 57 + 73 + 128 + 147;
  const share = (points: number) => Math.round(total * (points - 12) / 368);
  const t = share(before.toughness), i = share(before.intellect), a = share(before.agility);
  expect(hero.stats).toEqual({ bravery: total - t - i - a + 12, toughness: t + 12, intellect: i + 12, agility: a + 12 });
  expect(hero.stats).toEqual(preview);
});

it('战国五将未加载清单时均有本人的印章，无文丑错图或网络请求', () => {
  for (const [i, name] of ['白起', '李牧', '廉颇', '王翦', '孙武'].entries()) {
    const url = resolveAssetUrl(getGeneralPortraitKey(`G${31 + i}`));
    expect(url).toMatch(/^data:image\/svg\+xml,/);
    expect(decodeURIComponent(url!)).toContain(name[0]);
  }
});

function officer(id: string, level = 1) {
  return generals.createGeneralFromTemplate(GENERAL_TEMPLATE_MAP[id], level, 'old', null, `gen_${id}`);
}

it('经验书逐人预览，须确认，最后一本截断；满级、在途、交战、未启用拒绝，伤退可用', () => {
  const g = createNewCampaign({ seed: 'BOOK', destinyId: 'liang' });
  const [hero, deputy] = Object.values(g.generals);
  g.items.expBooks = 4;
  g.freeExp = 700;
  generals.applyCombatExp(g, hero, 2913602 - 8000);
  hero.status = 'injured';
  const request = { kind: 'books', value: 2 } as const;
  const ids = [hero.id, deputy.id];
  const preview = generals.previewTraining(g, ids, request).data!;
  expect(preview.rows.map(r => r.expGained)).toEqual([8000, 30000]);
  expect(preview.spent).toBe(3);
  expect(generals.trainGenerals(g, ids, request, false).ok).toBe(false);
  expect(generals.useExpBookOnGeneral(g, hero.id).ok).toBe(false);
  expect(g.items.expBooks).toBe(4);
  expect(generals.trainGenerals(g, ids, request, true).ok).toBe(true);
  expect(g.items.expBooks).toBe(1);
  expect(hero.level).toBe(40);
  expect(g.freeExp).toBe(700);
  expect(generals.useExpBookOnGeneral(g, hero.id, 1, true).ok).toBe(false);
  for (const status of ['marching', 'battling', 'in_realm'] as const) {
    deputy.status = status;
    expect(generals.useExpBookOnGeneral(g, deputy.id, 1, true).ok).toBe(false);
    expect(generals.trainGenerals(g, [deputy.id], { kind: 'next' }).ok).toBe(false);
  }
  g.vault.generals.G03 = officer('G03');
  expect(generals.useExpBookOnGeneral(g, 'gen_G03', 1, true).ok).toBe(false);
  expect(g.items.expBooks).toBe(1);
  expect(g.freeExp).toBe(700);
});

it('自由经验按正整数、下级、目标等级精确分配，不足有提示且不二次加成', () => {
  const g = createNewCampaign({ seed: 'POOL', destinyId: 'liang' });
  const [a, b] = Object.values(g.generals);
  g.freeExp = 338300;
  g.court.censor = b.id;
  for (const value of [NaN, 0, -1, 1.1, Infinity]) {
    expect(generals.trainGenerals(g, [a.id], { kind: 'amount', value }).ok).toBe(false);
  }
  expect(generals.trainGenerals(g, [a.id], { kind: 'amount', value: 10 }).ok).toBe(true);
  expect(a.exp).toBe(10);
  expect(generals.trainGenerals(g, [a.id], { kind: 'next' }).data?.spent).toBe(110);
  expect(generals.trainGenerals(g, [a.id], { kind: 'level', value: 20 }).data?.spent).toBe(338213 - 120);
  expect([a.level, a.exp]).toEqual([20, 0]);
  const result = generals.trainGenerals(g, [b.id], { kind: 'next' });
  expect(result.data).toMatchObject({ spent: 87, insufficient: true });
  expect([b.exp, g.freeExp]).toEqual([87, 0]);
  expect(generals.promoteGeneralClass(g, a.id).ok).toBe(true);
  expect(g.items.classBook1).toBe(0);
  g.items.classBook2 = 1;
  expect(generals.promoteGeneralClass(g, a.id).ok).toBe(false);
  generals.applyCombatExp(g, a, 2913602 - 338213);
  expect(generals.promoteGeneralClass(g, a.id).ok).toBe(true);
  expect([a.promotionTier, g.items.classBook2]).toEqual([2, 0]);
});

it('G29 双雄仅一将；五位战国将独立使用指定技能；所有模板逐级成长到表定裸四维', () => {
  expect(GENERAL_TEMPLATE_MAP.G29.name).toBe('颜良/文丑');
  expect(GENERAL_TEMPLATES.filter(t => !t.isPoolOfficer)).toHaveLength(34);
  for (const [id, name, source] of [
    ['G31', '白起', 'G12'], ['G32', '李牧', 'G06'], ['G33', '廉颇', 'G16'],
    ['G34', '王翦', 'G11'], ['G35', '孙武', 'G05'],
  ]) {
    expect(officer(id)).toMatchObject({ name, quality: 'purple', skillId: officer(source).skillId, templateId: id });
  }
  for (const t of GENERAL_TEMPLATES) {
    const g = officer(t.id);
    expect(g.stats).toEqual(t.baseStatsLv1);
    generals.grantGeneralExp(g, 338213);
    expect([g.level, g.exp, g.promotionTier]).toEqual([20, 0, 0]);
    generals.grantGeneralExp(g, 2913602 - 338213);
    expect([g.level, g.exp, g.promotionTier, g.stats]).toEqual([40, 0, 0, t.statsLv40]);
    generals.grantGeneralExp(g, 1e9, 90);
    expect(g.level).toBe(40);
  }
});

it('满级越线与再次参战的全部溢出进入本轮经验池', () => {
  const state = createNewCampaign({ seed: 'GROW' });
  state.freeExp = 0;
  const g = officer('G03', 39);
  g.exp = getExpToNextLevel(39) - 8000;
  expect(generals.applyCombatExp(state, g, 20000)).toBe(12000);
  expect(g.level).toBe(40);
  expect(g.exp).toBe(0);
  expect(generals.applyCombatExp(state, g, 400)).toBe(400);
  expect(state.freeExp).toBe(12400);
});

it('容量按已占非初始城占比增长，皇城直接满额', () => {
  const game = createNewCampaign({ seed: 'CAP' });
  const cities = Object.values(game.cities);
  expect(generals.getGeneralCapacity(game)).toBe(6);
  for (const city of cities.filter(c => !['capital', 'luoyang'].includes(c.kind)).slice(0, 5)) city.owner = 'player';
  expect(generals.getGeneralCapacity(game)).toBe(6 + Math.floor(29 * 5 / (cities.length - 1)));
  cities.find(c => c.kind === 'luoyang')!.owner = 'player';
  expect(generals.getGeneralCapacity(game)).toBe(35);
});

it('轮回重新计算新一级，保留品质、星级与洗髓比例，不携带转职、装备和编组', () => {
  const g = officer('G17', 40);
  Object.assign(g, { quality: 'purple', awakenedPurple: true, stars: 3, promotionTier: 2, troopCount: 50, status: 'injured' });
  g.washWeights = { bravery: 0.4, toughness: 0.2, intellect: 0.2, agility: 0.2 };
  g.equipmentIds.weapon = 'old';
  const reset = generals.resetHistoricalGeneral(g, 'capital', 'fief');
  expect(reset).toMatchObject({ id: g.id, level: 1, currentCityId: 'capital', fiefId: 'fief', promotionTier: 0,
    stars: 3, awakenedPurple: true, quality: 'purple', washWeights: g.washWeights, exp: 0, skillLevel: 1,
    status: 'idle', troopCount: 0, equipmentIds: { weapon: null } });
  expect(reset.washWeights).not.toBe(g.washWeights);
  expect(reset.stats.bravery).toBeGreaterThan(reset.stats.agility);
  expect(g.level).toBe(40);
});
