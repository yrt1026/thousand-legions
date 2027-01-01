import { createContext, useContext } from 'react';
import type {
  BattleReportSummary, CourtOfficeId, EquipSlot, GemType, SecretRealmId, TechId, TroopTypeId,
} from '../types';

export interface NavRoute {
  panel: 'map' | 'fief' | 'generals' | 'tavern' | 'bag' | 'forge' | 'realms' | 'headquarters'
    | 'court' | 'vault' | 'reports' | 'shop' | 'dispatch' | 'report';
  tab?: string;
  generalId?: string;
  templateId?: string;
  equipId?: string;
  slot?: EquipSlot;
  cityId?: string;
  fromCityId?: string;
  fiefId?: string;
  realmId?: SecretRealmId;
  troopId?: TroopTypeId;
  techId?: TechId;
  officeId?: CourtOfficeId;
  item?: string;
  gemType?: GemType;
  gemLevel?: number;
  mode?: 'attack' | 'transfer' | 'grain';
  report?: BattleReportSummary;
  label?: string;
}

export interface Navigation {
  route: NavRoute;
  go: (route: NavRoute) => void;
  back: () => void;
  backLabel: string;
  active: boolean;
  label: (text: string) => void;
  dirty: (pending: boolean) => void;
}

const noop = () => {};
export const NavContext = createContext<Navigation>({
  route: { panel: 'map' }, active: true, backLabel: '', go: noop, back: noop, label: noop, dirty: noop,
});

export function useNav(): Navigation {
  return useContext(NavContext);
}

export type RootPanel = Exclude<NavRoute['panel'], 'dispatch' | 'report'>;
export const panelNames: Record<NavRoute['panel'], string> = {
  map: '沙盘', fief: '封地', generals: '武将', tavern: '酒馆', bag: '背包', forge: '铁匠铺',
  realms: '试炼', headquarters: '军府', court: '朝堂', vault: '轮回仓库', reports: '战报',
  shop: '商店', dispatch: '出征准备', report: '战报详情',
};

export interface NavFrame {
  id: number;
  route: NavRoute;
  label: string;
  dirty: boolean;
}

// 仅保存界面实例和来路，不保存游戏快照。一级菜单彼此独立；快捷直达始终新建实例。
export interface NavState {
  roots: NavFrame[];
  root: RootPanel;
  stack: NavFrame[];
  nextId: number;
}

function frame(id: number, route: NavRoute): NavFrame {
  return { id, route, label: route.label || route.report?.title || panelNames[route.panel], dirty: false };
}

export function initialNav(id = 1): NavState {
  return { roots: [frame(id, { panel: 'map' })], root: 'map', stack: [], nextId: id + 1 };
}

export function rootFrame(nav: NavState): NavFrame {
  return nav.roots.find(f => f.route.panel === nav.root)!;
}

export function currentFrame(nav: NavState): NavFrame {
  return nav.stack.at(-1) ?? rootFrame(nav);
}

export function selectRoot(nav: NavState, root: RootPanel): NavState {
  const next = { ...nav, root, stack: [] };
  if (nav.roots.some(f => f.route.panel === root)) return next;
  return { ...next, roots: [...nav.roots, frame(nav.nextId, { panel: root })], nextId: nav.nextId + 1 };
}

export function pushRoute(nav: NavState, route: NavRoute): NavState {
  return { ...nav, stack: [...nav.stack, frame(nav.nextId, route)], nextId: nav.nextId + 1 };
}

export function confirmDiscard(frames: NavFrame[]) {
  const drafts = frames.filter(f => f.dirty).map(f => f.label);
  return !drafts.length || (typeof confirm === 'function' &&
    confirm(`将丢弃「${drafts.join('、')}」中尚未提交的配置。已生效的操作不受影响。确定继续？`));
}