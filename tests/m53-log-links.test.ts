import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { createNewCampaign } from '../src/engine/gameController';
import { setCityGovernor, setCourtOffice } from '../src/engine/economy/domesticAndCourt';
import * as generals from '../src/engine/economy/generalEngine';
import {
  addEquipmentToInventory, addGemToInventory, decomposeEquipment, enhanceEquipment, forgeEquipment,
  inheritEnhancement, mergeGems,
} from '../src/engine/economy/equipAndGemEngine';
import { deserializeGameState, serializeGameState } from '../src/storage/serializer';
import { useGameStore } from '../src/store/useGameStore';
import type { GameState } from '../src/types/state';
import { NavContext } from '../src/ui/navigation';
import { ReportsAndLogsPanel } from '../src/ui/panels/ReportsAndLogsPanel';

function renderLog(game: GameState, log = game.logs.at(-1)!) {
  const initial = useGameStore.getInitialState(), previous = initial.game;
  initial.game = { ...game, logs: [log] };
  try {
    return renderToStaticMarkup(createElement(NavContext.Provider, { value: {
      route: { panel: 'reports', tab: 'logs' }, active: true, backLabel: '',
      label() {}, dirty() {}, go() {}, back() {},
    } }, createElement(ReportsAndLogsPanel))).split('九州编年日志')[1];
  } finally { initial.game = previous; }
}

it('07 打造记录最终入包 ID，强化和继承区分同名源、目标；旧日志不猜实物', () => {
  const game = createNewCampaign({ seed: 'LOG-FORGE' });
  game.items.darkIron = 50;
  const rng = game.rngState;
  const src = forgeEquipment(game, 'weapon').data!;
  game.rngState = rng;
  const dst = forgeEquipment(game, 'weapon').data!;
  expect(src.name).toBe(dst.name);
  expect(src.id).not.toBe(dst.id);
  const craft = game.logs.at(-1)!;
  expect.soft(craft.equipId).toBe(dst.id);
  expect.soft(renderLog(game)).toContain(`data-equip-id="${dst.id}"`);
  expect(renderLog(game, { ...craft, equipId: undefined })).not.toContain('data-equip-id');
  expect(enhanceEquipment(game, src.id).ok).toBe(true);
  expect.soft(game.logs.at(-1)?.equipId).toBe(src.id);
  expect(inheritEnhancement(game, src.id, dst.id, true).ok).toBe(true);
  const loaded = deserializeGameState(serializeGameState(game));
  expect.soft(loaded.logs.at(-1)).toMatchObject({ equipId: dst.id, sourceEquipId: src.id });
  const html = renderLog(loaded);
  expect.soft(html).toContain(`data-equip-id="${dst.id}">目标`);
  expect.soft(html).toContain(`data-equip-id="${src.id}">来源`);
});

it.each(['equipId', 'sourceEquipId'] as const)('仅日志 %s 仍引用的已分解装备不能因 ID 再分配而复活', key => {
  const game = createNewCampaign({ seed: 'LOG-ID' });
  game.items.darkIron = 20;
  const eq = forgeEquipment(game, 'weapon').data!;
  expect(decomposeEquipment(game, eq.id, true).ok).toBe(true);
  game.logs = [{ id: 'old', day: 1, kind: 'info', message: '旧实物', [key]: eq.id }];
  const next = addEquipmentToInventory(game, eq);
  expect(next.id).not.toBe(eq.id);
  expect(renderLog(game)).toContain('装备已分解');
  expect(renderLog(game)).not.toContain('data-equip-id');
});

it('开局、批量培养、任命与遣散：同名偏将按各自 ID 跳转，离队不改指另一人', () => {
  const game = createNewCampaign({ seed: 'LOG-GEN', destinyId: 'yu' });
  const [main, deputy] = Object.values(game.generals);
  const intro = game.logs.find(log => log.message.includes('开局迎得'))!;
  const link = (id: string) => `data-general-id="${id}"`;
  expect.soft(renderLog(game, intro)).toContain(link(main.id));
  expect.soft(renderLog(game, intro)).toContain(link(deputy.id));
  game.tavern[0].templateId = deputy.templateId;
  const other = generals.recruitFromTavern(game, game.tavern[0].id).data!;
  expect(other.name).toBe(deputy.name);
  expect.soft(game.logs.at(-1)?.generalId).toBe(other.id);
  game.items.expBooks = 2;
  expect(generals.trainGenerals(game, [deputy.id, other.id], { kind: 'books', value: 1 }, true).ok).toBe(true);
  const trainingIndex = game.logs.length - 1;
  expect.soft(renderLog(game)).toContain(link(deputy.id));
  expect.soft(renderLog(game)).toContain(link(other.id));
  expect(setCityGovernor(game, main.currentCityId, other.id, null).ok).toBe(true);
  expect.soft(game.logs.at(-1)).toMatchObject({ generalId: other.id, cityId: main.currentCityId });
  expect.soft(renderLog(game)).toContain('>太守</button>');
  expect(setCourtOffice(game, 'chancellor', other.id).ok).toBe(true);
  const office = game.logs.at(-1)!;
  expect.soft(office).toMatchObject({ generalId: other.id, officeId: 'chancellor' });
  expect.soft(renderLog(game, { ...office, message: '任命' })).toContain('>丞相</button>');
  expect(generals.dismissOfficer(game, deputy.id).ok).toBe(true);
  expect.soft(game.logs.at(-1)?.generalId).toBe(deputy.id);
  expect.soft(renderLog(game)).toContain('武将已离队');
  expect(renderLog(game)).not.toContain(link(other.id));
  const loaded = deserializeGameState(serializeGameState(game));
  const after = renderLog(loaded, loaded.logs[trainingIndex]);
  expect.soft(after).toContain('武将已离队');
  expect.soft(after).toContain(link(other.id));
});

it('历史将休整、复出、升星和转职用实例，卡片与暂存用模板，不依赖文案', () => {
  const game = createNewCampaign({ seed: 'LOG-REST', destinyId: 'yu' });
  const [hero] = Object.values(game.generals);
  expect(generals.assignGeneralTroop(game, hero.id, null, 0).ok).toBe(true);
  expect(generals.restGeneral(game, hero.id).ok).toBe(true);
  expect.soft(game.logs.at(-1)).toMatchObject({ generalId: hero.id, cityId: hero.currentCityId });
  expect.soft(renderLog(game)).toContain(`data-general-id="${hero.id}"`);
  expect(generals.resumeGeneral(game, hero.id).ok).toBe(true);
  expect.soft(game.logs.at(-1)?.generalId).toBe(hero.id);
  game.resources.copper = 100000;
  const candidate = game.tavern[0];
  const recruit = (templateId: string) => {
    game.tavern = [{ ...candidate, id: templateId, templateId }];
    expect(generals.recruitFromTavern(game, templateId).ok).toBe(true);
  };
  recruit('G18');
  const cardLog = game.logs.at(-1)!;
  expect.soft(renderLog(game, { ...cardLog, message: '获得卡' })).toContain('data-template-id="G18"');
  recruit('G18');
  expect(generals.dismantleCards(game, 'G18', 1, true).ok).toBe(true);
  expect.soft(game.logs.at(-1)).toMatchObject({ templateId: hero.templateId });
  expect(generals.upgradeStar(game, 'G18').ok).toBe(true);
  expect.soft(game.logs.at(-1)?.generalId).toBe(hero.id);
  generals.grantGeneralExp(hero, 2913602);
  game.items.classBook1 = game.items.classBook2 = game.items.awakenScroll = 1;
  for (const action of [generals.promoteGeneralClass, generals.promoteGeneralClass, generals.awakenBlueToPurple]) {
    expect(action(game, hero.id).ok).toBe(true);
    expect.soft(game.logs.at(-1)?.generalId).toBe(hero.id);
  }
  for (const id of ['G17', 'G19', 'G20', 'G21', 'G22']) recruit(id);
  expect(game.benched.G22).toBeDefined();
  expect.soft(renderLog(game)).toContain('data-template-id="G22"');
  expect(generals.restGeneral(game, hero.id).ok).toBe(true);
  const id = game.benched.G22.id;
  expect(generals.activateBenched(game, 'G22').ok).toBe(true);
  expect.soft(game.logs.at(-1)?.generalId).toBe(id);
  game.generals[id].injuryDaysRemaining = 1;
  expect(generals.tickInjuredGenerals(game)).toBe(1);
  expect.soft(game.logs.at(-1)?.generalId).toBe(id);
  game.generals[id].injuryDaysRemaining = 1;
  expect(generals.healInjuredGeneralWithGold(game, id).ok).toBe(true);
  expect.soft(game.logs.at(-1)?.generalId).toBe(id);
});

it('没有实例键的旧记录不按姓名补配武将；同名城池不猜测对象', () => {
  const game = createNewCampaign({ seed: 'LOG-OLD' });
  const [a, b] = Object.values(game.cities);
  b.name = a.name;
  const message = `【${Object.values(game.generals)[0].name}】已调防抵达「${a.name}」原地驻防待命。`;
  const html = renderLog(game, { id: 'old', kind: 'info', day: 1, message });
  expect(html).not.toContain('data-general-id');
  expect(html).not.toContain(`>${a.name}</button>`);
});

it('分解、炼制、宝石合成日志定位背包产物，已用完不改选其他等级', () => {
  const game = createNewCampaign({ seed: 'LOG-ITEM' });
  const equipId = Object.keys(game.equipment)[0];
  expect(decomposeEquipment(game, equipId, true).ok).toBe(true);
  expect.soft(renderLog(game)).toContain('>玄铁</button>');
  expect(renderLog(game)).not.toContain('data-equip-id');
  expect(generals.brewBattlePill(game, 'power').ok).toBe(true);
  expect.soft(renderLog(game)).toContain('>战前丹药</button>');
  addGemToInventory(game, 'bravery', 1, 3);
  expect(mergeGems(game, 'bravery', 1).ok).toBe(true);
  expect.soft(game.logs.at(-1)).toMatchObject({ gemType: 'bravery', gemLevel: 2 });
  expect.soft(renderLog(game)).toContain('>Lv.2 勇武宝石</button>');
  game.gems = game.gems.filter(g => g.level !== 2);
  expect.soft(renderLog(game)).toContain('宝石已用完或已镶嵌');
  expect(renderLog(game)).not.toContain('>Lv.1 勇武宝石</button>');
  addGemToInventory(game, 'bravery', 9, 4);
  game.rngState = 2;
  expect(mergeGems(game, 'bravery', 9).data?.failedCount).toBe(1);
  expect(renderLog(game)).toContain('>Lv.9 勇武宝石</button>');
});
