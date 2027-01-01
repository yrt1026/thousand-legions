import { ArtGlyph } from './ArtGlyph';
import type { PanelProps } from './panelsShared';
import { Exchange, Tavern } from './panelsSupply';
import { Battle, BattleControls } from './panelsBattle';
import { GearBag, Heroes } from './panelsHeroes';
import { Tech } from './StrategyPanel';
import { Forge } from './Forge';
import { Trade } from './Trade';
import { Reports } from './panelsReports';
import './panels.css';
import './armory.css';

export { Contributions } from './panelsShared';

const routes: Record<string, [string, typeof Battle]> = {
  forge: ['铁匠铺', Forge], trade: ['商店与出售', Trade],
  heroes: ['武将', Heroes], gear: ['装备背包', GearBag], tavern: ['酒馆', Tavern],
  tech: ['军略', Tech], exchange: ['军需调配', Exchange], reports: ['战报', Reports], battle: ['会战', Battle],
};

export function Panels(props: PanelProps) {
  const { s, panel, target, close } = props;
  const watch = panel === 'battle';
  const locked = watch && Boolean(s.alert);
  if (!routes[panel]) return null;
  const [label, Content] = routes[panel];
  const slotPicker = panel === 'gear' && target.startsWith('slot:');
  const title = watch ? `${s.cities[target]?.name ?? ''}${label}` : slotPicker ? '武将换装' : label;
  const back = slotPicker ? '返回武将' : s.alert ? '返回战场' : panel === 'reports' && s.outcome ? '返回结算'
    : watch || panel === 'reports' ? '返回地图' : '返回';
  return <div className="m1-panel-cover" key={`${panel}:${target}`}>
    <section role="dialog" aria-modal="true" aria-label={title} className={`m1-panel m1-panel-${panel}`}>
      <header className="m1-panel-head">
        <h2><ArtGlyph name={watch ? 'view_watch' : `nav_${panel}`} size={32}/>{title}</h2>
        <span>第 {Math.floor(s.day)} 日</span>
        {watch && <BattleControls {...props}/>}
        {!locked && <button data-back={panel} onClick={close}><ArtGlyph name="action_back"/>{back}</button>}
      </header>
      <Content {...props}/>
    </section>
  </div>;
}
