import { GeneralEquipment } from '../src/ui/panels/GeneralEquipment';
import { ForgeAndGemsPanel } from '../src/ui/panels/ForgeAndGemsPanel';
import { BagPanel } from '../src/ui/panels/BagPanel';
import { getGeneralMaxTroops } from '../src/engine/economy/generalEngine';
import { NavContext, type NavRoute } from '../src/ui/navigation';
import { describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createNewCampaign } from '../src/engine/gameController';
import { SeededRNG } from '../src/engine/rng';
import { addEquipmentToInventory, generateRandomEquipment, equipItem, unequipSlot } from '../src/engine/economy/equipAndGemEngine';
import { useGameStore } from '../src/store/useGameStore';

function fixture() {
  const game = createNewCampaign({seed:'m53-gear'});
  const [first, second] = Object.values(game.generals);
  const make = () => addEquipmentToInventory(game, generateRandomEquipment('purple', 40, new SeededRNG(9), undefined, 'weapon'));
  const a = make(), b = make();
  a.locked = true;
  return {game, first, second, a, b};
}

describe('07 §2 同名装备与对象变更', () => {
  it('比较后原槽变化，不卸错、不覆盖；锁定仍能穿换卸', () => {
    const {game, first, second, a, b} = fixture();
    expect(equipItem(game, second.id, a.id, null).ok).toBe(true);
    const before = structuredClone(game);
    expect(equipItem(game, second.id, b.id, null).ok).toBe(false);
    expect(unequipSlot(game, second.id, 'weapon', b.id).ok).toBe(false);
    expect(equipItem(game, first.id, a.id).ok).toBe(false);
    expect(game).toEqual(before);
    expect(equipItem(game, second.id, b.id, a.id).ok).toBe(true);
    expect(a.equippedByGeneralId).toBeNull();
    expect(a.locked).toBe(true);
    expect(unequipSlot(game, second.id, 'weapon', b.id).ok).toBe(true);
    expect(first).toEqual(before.generals[first.id]);
  });
});
function render(game: ReturnType<typeof fixture>['game'], route: NavRoute) {
  const component = route.panel === 'bag' ? createElement(BagPanel) : route.panel === 'forge' ? createElement(ForgeAndGemsPanel)
    : createElement(GeneralEquipment, {game, general:game.generals[route.generalId ?? ''], slot:route.slot});
  const initial = useGameStore.getInitialState(), prev = initial.game;
  initial.game = game;
  const noop = () => {};
  try {
    return renderToStaticMarkup(createElement(NavContext.Provider, {value:{route, active:true, backLabel:'', label:noop, dirty:noop, go:noop, back:noop}}, component));
  } finally { initial.game = prev; }
}

it('武将同槽候选与背包以物找人共用实物，不按名字推断或默认首将', () => {
  const {game, first, second, a, b} = fixture();
  equipItem(game, first.id, a.id);
  const before = structuredClone(game);
  const chooser = render(game, {panel:'generals', generalId:second.id, slot:'weapon'});
  expect(chooser).toContain(b.id);
  expect(chooser).not.toContain(`data-equip-id="${a.id}"`);
  expect(chooser).toContain('他人已穿');
  const bag = render(game, {panel:'bag', equipId:b.id});
  expect(bag).toContain('给武将穿戴');
  expect(bag).not.toContain(`给${first.name}穿戴`);
  const preview = render(game, {panel:'bag', equipId:b.id, generalId:second.id}).replace(/<[^>]*>/g,'');
  expect(preview).toContain(`给${second.name}穿戴`);
  expect(preview).toContain('带兵上限');
  expect(game).toEqual(before);
});

it('背包物品分区直达：宝石指定类型等级，转职书准确资格，缺货不消费', () => {
  const {game, second} = fixture();
  game.items.classBook1 = 1;
  game.items.classBook2 = 1;
  second.level = 20;
  const before = structuredClone(game);
  const view = (r:Partial<NavRoute>) => render(game,{panel:'bag',...r}).replace(/<[^>]*>/g,'');
  const gems = view({tab:'gems',gemType:'attack',gemLevel:1});
  expect(gems).toContain('攻击宝石 +12');
  expect(gems).toContain('适用装备');
  expect(view({tab:'gems',gemType:'attack',gemLevel:10})).toContain('没有该等级');
  expect(view({tab:'items',item:'classBook1'})).toContain(`${second.name} · Lv.20`);
  expect(view({tab:'items',item:'classBook2'})).toContain('暂无合格武将');
  expect(view({tab:'items',item:'socketLow'})).toContain('常备商店');
  expect(view({tab:'items',item:'protectionTickets'})).toContain('本批');
  expect(view({tab:'equipment',equipId:'destroyed'})).toContain('已分解');
  expect(game).toEqual(before);
});

it('铁匠铺直达持有人实物，无配将副本，不为失效实物切换默认对象', () => {
  const {game, second, b} = fixture();
  b.enhanceLevel = 10;
  equipItem(game, second.id, b.id);
  game.items.socketLow = 0;
  const before = structuredClone(game);
  const view = (tab:string,equipId=b.id) => render(game,{panel:'forge',tab,equipId}).replace(/<[^>]*>/g,'');
  expect(view('enhance')).toContain('强化 +10 → +11');
  expect(view('enhance')).not.toContain('武将穿戴');
  expect(view('enhance')).toContain(`${second.name} · 查看 / 卸下`);
  expect(view('inherit')).toContain('先卸下');
  expect(view('gems')).toContain('常备商店 · 初级开孔符');
  expect(view('enhance','deleted')).toContain('已分解');
  expect(view('enhance','deleted')).not.toContain('强化一次');
  expect(game).toEqual(before);
});

it('四件套共鸣、镶嵌与坐骑上限预览吻合穿戴实算，当前装备不会被预览改变', () => {
  const {game, second} = fixture();
  second.affinity = 'azure_dragon';
  const make = (slot:'weapon'|'armor'|'boots'|'mount') => addEquipmentToInventory(game,
    generateRandomEquipment('set_orange',40,new SeededRNG(9),'azure_dragon',slot));
  for (const slot of ['weapon','armor','boots'] as const) equipItem(game,second.id,make(slot).id);
  const mount = make('mount');
  mount.socketedGems[0] = {type:'bravery',level:10};
  mount.enhanceLevel = 200;
  const before = getGeneralMaxTroops(game,second);
  const view = render(game,{panel:'bag',equipId:mount.id,generalId:second.id}).replace(/<[^>]*>/g,'');
  expect(second.equipmentIds.mount).toBeNull();
  expect(view).toContain('青龙套装 3/4 → 4/4');
  expect(view).toContain('激活 · 共鸣');
  expect(view).toContain('勇武宝石 +15');
  expect(equipItem(game,second.id,mount.id,null).ok).toBe(true);
  expect(view).toContain(`带兵上限 ${before} → ${getGeneralMaxTroops(game,second)}`);
});

it('历史战报仍引用的已分解编号不得分给后续同种子同名装备', () => {
  const {game, a} = fixture();
  game.reports.push({
    id:'r1',day:1,title:'首破',cityId:'city_inner_1',victory:true,rounds:1,attackerTeams:1,defenderTeams:1,
    attackerInitial:1,attackerLost:0,attackerWounded:0,defenderInitial:1,defenderLost:1,starvedCount:0,
    retreatedCount:0,unitStats:[],highlights:[],rewards:{tier:1,teams:[],generals:[],firstClear:[a.name],
      firstClearLinks:{0:{kind:'equipment',equipId:a.id}}},
  });
  delete game.equipment[a.id];
  const newItem = addEquipmentToInventory(game, a);
  expect(newItem.id).not.toBe(a.id);
  expect(game.equipment[a.id]).toBeUndefined();
});
