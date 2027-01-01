import { expect, it } from 'vitest';
import { autoResolveCityBattle, createNewCampaign, executeGameCommand, tickWorldClock } from '../src/engine/gameController';
import {
  collectedGeneral, dismantleCards, drawWithSouls, expToLevel, getGeneralCapacity,
  previewTraining, recruitFromTavern, refreshTavern, trainGenerals, upgradeStar,
} from '../src/engine/economy/generalEngine';
import { deserializeGameState, serializeGameState } from '../src/storage/serializer';
import type { GameCommand } from '../src/types/events';
import type { GameState } from '../src/types/state';

// Both scenarios are fixed-seed command runs. No inventory, qualification,
// level, garrison, city, clock, RNG, or combat result is assigned by a fixture.
function command(game: GameState, cmd: GameCommand) {
  const result = executeGameCommand(game, cmd);
  expect(result.ok, `${cmd.type}: ${result.error}`).toBe(true);
}
function wait(game: GameState, done: () => boolean) {
  for (let steps = 0; !done(); steps++) {
    if (steps >= 1200) throw Error(`等待超过300日：${game.seed}, D${game.day}`);
    if (game.activeAutoPauseAlert) command(game, { type: 'DISMISS_ALERT' });
    if (!game.clockSpeed) command(game, { type: 'SET_SPEED', speed: 8 });
    tickWorldClock(game, 93.75);
  }
}

it.each(['击破本人', '另一参战者', '未参战者'])('06.2 全灭后，实际掉落的同一本书可给%s；读档不重发', who => {
  const game = createNewCampaign({ seed: 'BOOK-94' });
  const [a, b, c] = Object.values(game.generals);
  const city = game.cities.city_inner_1;
  expect(city.lastBattleSnapshot).toBeNull();
  expect(game.items.expBooks).toBe(0);
  command(game, { type: 'AUTO_FILL_GENERAL', generalId: b.id, preferTroop: 'archer_1' });
  for (const { id: generalId } of [a, b]) {
    command(game, { type: 'SET_GENERAL_CONFIG', generalId, pills: { power: true, defense: true } });
    command(game, { type: 'DISPATCH_ARMY', generalId, targetCityId: city.id, mission: 'attack', carriedGrainTurns: 25 });
  }
  wait(game, () => !!game.activeBattles[city.id]);
  const battle = game.activeBattles[city.id];
  command(game, { type: 'OPEN_BATTLE_WATCH', cityId: city.id });
  const report = autoResolveCityBattle(game, city.id)!;
  expect(report.victory).toBe(false);
  expect(report.attackerLost).toBe(report.attackerInitial);
  expect(city.lastBattleSnapshot).toMatchObject({ outcome: 'defender_win', totalRounds: report.rounds,
    totalRemainingTroops: report.defenderInitial - report.defenderLost });
  const rewards = report.rewards!;
  expect(rewards.generals.map(g => g.generalId).sort()).toEqual([a.id, b.id].sort());
  const broken = rewards.teams.filter(t => t.defeated);
  expect(broken).toHaveLength(1);
  expect(rewards.teams.filter(t => !t.defeated).flatMap(t => t.drops)).toEqual([]);
  expect(broken[0].drops).toContain('经验书×1');
  expect(Object.values(broken[0].dropLinks!)).toContainEqual({ kind: 'items', item: 'expBooks' });
  // The book isn't bound to the last hitter. Resolve the actual hit by uid,
  // not by highest kills, participant order, or a shared monster name.
  const hit = battle.events.filter(e => e.side === 'attacker' && e.killed && e.targetUids?.includes(broken[0].uid)).at(-1)!;
  const killer = report.participants![hit.actorUid];
  expect([a.id, b.id]).toContain(killer);
  const other = killer === a.id ? b.id : a.id;
  const recipient = who === '击破本人' ? killer : who === '另一参战者' ? other : c.id;
  const saved = deserializeGameState(serializeGameState(game));
  expect(saved.items.expBooks).toBe(1);
  const before = Object.values(saved.generals).map(g => expToLevel(g));
  const request = { kind: 'books', value: 1 } as const;
  const plan = previewTraining(saved, [recipient], request);
  expect(plan.data?.rows[0]).toMatchObject({ id: recipient, cost: 1, expGained: 15000 });
  expect(trainGenerals(saved, [recipient], request).ok).toBe(false);
  expect(saved.items.expBooks).toBe(1);
  expect(trainGenerals(saved, [recipient], request, true)).toEqual(plan);
  const loaded = deserializeGameState(serializeGameState(saved));
  expect(autoResolveCityBattle(loaded, city.id)).toBeNull();
  expect(trainGenerals(loaded, [recipient], request, true).ok).toBe(false);
  expect(loaded.items.expBooks).toBe(0);
  expect(loaded.freeExp).toBe(0);
  expect(loaded.reports[0].rewards).toEqual(rewards);
  Object.values(loaded.generals).forEach((g, i) => expect(before[i] - expToLevel(g)).toBe(g.id === recipient ? 15000 : 0));
});

it('06.3 满员后酒馆实抽同名卡 → 升星 → 分解 → 将魂再抽，全程不增加出战人数', () => {
  const game = createNewCampaign({ seed: 'GUANDU-251584' });
  const roster = () => Object.values(game.generals);
  const cap = getGeneralCapacity(game);
  const exclusives = ['G01', 'G02', 'G06', 'G08', 'G28', 'G31', 'G32', 'G33', 'G34', 'G35'];
  const blue = (id: string) => roster().find(g => g.templateId === id && g.quality === 'blue');
  expect(game.qualifications).toEqual([]);
  expect(game.cards).toEqual({});
  expect(game.items.souls).toBe(0);
  expect(drawWithSouls(game).ok).toBe(false);
  let starred: string | undefined;
  for (let batch = 0; batch < 300 && game.items.souls < 10; batch++) {
    if (batch) {
      if (!game.items.recruitToken && game.gold < 10) wait(game, () => game.resources.copper >= 1000);
      expect(refreshTavern(game, game.items.recruitToken ? 'token' : game.gold >= 10).ok).toBe(true);
    }
    for (const candidate of [...game.tavern]) {
      const { templateId: id, quality, costCopper } = candidate;
      expect(exclusives).not.toContain(id);
      const full = roster().length === cap;
      const current = blue(id);
      if (quality !== 'blue' || (full ? !current : current)) continue;
      wait(game, () => game.resources.copper >= costCopper);
      const before = game.resources.copper;
      const result = recruitFromTavern(game, candidate.id);
      expect(result.ok, result.error).toBe(true);
      expect(before - game.resources.copper).toBe(9500);
      if (!current) continue;
      expect(result.data).toBe(current);
      expect(roster().filter(g => g.templateId === id)).toEqual([current]);
      expect(game.cards[id]).toBe(1);
      if (!starred) {
        expect(upgradeStar(game, id).ok).toBe(true);
        expect(current.stars).toBe(2);
        starred = id;
      } else {
        expect(dismantleCards(game, id, 1).ok).toBe(false);
        expect(dismantleCards(game, id, 1, true).data).toBe(1);
      }
      expect(game.cards[id]).toBe(0);
      if (game.items.souls === 10) break;
    }
  }
  expect(roster()).toHaveLength(cap);
  expect(game.items.souls).toBe(10);
  const previous = new Set(roster().map(g => g.templateId));
  const drawn = drawWithSouls(game).data!;
  expect(exclusives).not.toContain(drawn.templateId);
  if (previous.has(drawn.templateId)) expect(game.cards[drawn.templateId]).toBe(1);
  else expect(game.benched[drawn.templateId]).toBe(drawn);
  expect(roster()).toHaveLength(cap);
  expect(collectedGeneral(game, starred!)?.stars).toBe(2);
  expect(game.items.souls).toBe(0);
  expect(drawWithSouls(game).ok).toBe(false);
});
