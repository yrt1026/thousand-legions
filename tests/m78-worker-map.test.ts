import { createRequire } from 'node:module';
import { act, createElement as h } from 'react';
import { createRoot } from 'react-dom/client';
import { beforeAll, expect, it, vi } from 'vitest';
import * as economy from '../src/m1/economy';
import * as strategy from '../src/m1/strategy';
import { heroName } from '../src/m1/armoryInfo';
import { advance, createCampaign } from '../src/m1/world';
import * as campaign from '../src/m1/useCampaign';
import { saveInBackground } from '../src/m1/saveBridge';
import { requestRound, resetRoundWorker } from '../src/m1/roundWorker';
import { CampaignMap } from '../src/m1/CampaignMap';

let app: typeof import('../src/m1/App');
let store: ReturnType<typeof campaign.createShell>;
let services: Parameters<typeof campaign.createShell>[0];
beforeAll(async () => {
  const shell = vi.spyOn(campaign,'createShell');
  try {
    app = await import('../src/m1/App');
    services = shell.mock.calls[0][0];
    store = shell.mock.results[0].value;
  } finally { shell.mockRestore(); }
});

it('应用将战斗和存档后台入口交给同一个战局，保留同步推进与判负', () => {
  expect(services).toMatchObject({advance,check:economy.checkDefeat,save:saveInBackground,
    background:{requestRound,resetRoundWorker}});
});

// NODE_PATH 指向临时安装 jsdom@26 的 node_modules，M78_MAP_DOM=1 启用同一挂载点更新检查。
const domTest = it.runIf(process.env.M78_MAP_DOM === '1');
function mount() {
  const { JSDOM } = createRequire(import.meta.url)('jsdom');
  const dom = new JSDOM('<main></main>');
  vi.stubGlobal('window',dom.window);
  vi.stubGlobal('document',dom.window.document);
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true);
  vi.stubGlobal('ResizeObserver',class { observe() {} disconnect() {} });
  dom.window.HTMLElement.prototype.scrollTo = function(x:number,y:number) { this.scrollLeft=x; this.scrollTop=y; };
  const root = createRoot(document.querySelector('main')!);
  return {
    render: (element:React.ReactNode) => act(() => root.render(element)),
    get: (id:string) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`),
    close() { act(() => root.unmount()); dom.window.close(); vi.unstubAllGlobals(); vi.restoreAllMocks(); },
  };
}

domTest('8× 休整浅拷贝只更新日期、伤退倒计时和到期归队，不重扫城市、道路、军略与装备', () => {
  const s = createCampaign('休整','G02','G06');
  const g = s.heroes.G02, name = heroName(s.roster,g.id);
  g.status = 'injured'; g.injuryDaysRemaining = 1;
  const cities = vi.fn(Reflect.ownKeys), roads = vi.fn(() => Array.prototype.values.call(s.roads));
  s.cities = new Proxy<typeof s.cities>(s.cities,{ownKeys:cities});
  s.roads[Symbol.iterator] = roads;
  const hint = vi.spyOn(economy,'recoveryHint'), progress = vi.spyOn(strategy,'nextStrategy');
  const {render,get,close} = mount();
  // 不运行真实时钟、不触发读写；按 Shell 的发布方式送入预置快照。
  Object.defineProperty(window,'setInterval',{value:()=>0});
  const draw = (worldRevision = 0) => act(() => store.setState({s:{...s,battles:{...s.battles}},worldRevision,rate:8}));
  const idle = () => get('inspector')!.querySelector('p')!.textContent;
  try {
    draw();
    render(h(app.App));
    expect(get('speed-8')!.getAttribute('aria-pressed')).toBe('true');
    expect(idle()).not.toContain(name);
    for (const scan of [cities,roads,hint,progress]) { expect(scan).toHaveBeenCalled(); scan.mockClear(); }
    s.day = 1.9; g.injuryDaysRemaining = 0.1;
    draw();
    expect(get('general-G02')!.textContent).toContain('伤退 0.1 日');
    s.day = 2; g.status = 'idle'; g.injuryDaysRemaining = 0;
    draw();
    expect(document.querySelector('.sh-bar')!.textContent).toContain('第 2 日');
    expect(get('general-G02')!.textContent).toContain('在家待命');
    expect(idle()).toContain(name);
    expect([cities,roads,hint,progress].map(scan => scan.mock.calls.length)).toEqual([0,0,0,0]);
    s.strategy.pending++; s.strategy.chosen.push('整军');
    draw(1);
    expect(get('nav-tech')!.textContent).toContain('待选 1');
    expect(get('inspector')!.textContent).toContain('整军 · 1 级');
    expect(hint).toHaveBeenCalled();
  } finally { close(); store.setState(store.getInitialState(),true); }
});

domTest('交战分别更新守军、断粮与轮次；攻克、换回调和独立重绘保持滚轮锚点与坐标正确', () => {
  const s = createCampaign('舆图','G02','G06');
  const {home,A,B,LY} = s.cities;
  s.cities = {home,A,B,LY};
  s.roads = [['home','A'],['A','B'],['B','LY']].map(([from,to])=>({id:from+to,from,to,baseDistance:2}));
  const quiet = vi.fn(() => 'BOSS城');
  Object.defineProperty(LY,'name',{get:quiet});
  const battle = (cityId:string,count:number) => ({cityId,cityName:cityId,round:1,units:[
    {side:'defender',count},{side:'attacker',alive:true,starved:false},
  ]} as unknown as typeof s.battles[string]);
  s.battles = {A:battle('A',75), B:battle('B',32)};
  const {render,get,close} = mount();
  const watch = vi.fn(), select = vi.fn();
  const draw = (worldRevision?:number, onWatch=watch) => render(h(CampaignMap,{s,selected:'A',worldRevision,select,watch:onWatch}));
  try {
    draw(1);
    const viewport = get('map-viewport')!, field = viewport.firstElementChild as HTMLElement;
    viewport.scrollTo(225,130);
    const anchor = () => [(viewport.scrollLeft+62)/parseFloat(field.style.width),(viewport.scrollTop+71)/parseFloat(field.style.height)];
    const before = anchor(), position = get('city-B')!.style.left;
    act(() => { viewport.dispatchEvent(new window.WheelEvent('wheel',{bubbles:true,deltaY:-1,clientX:62,clientY:71})); });
    expect(viewport.dataset.zoom).toBe('3');
    anchor().forEach((value,index)=>expect(value).toBeCloseTo(before[index]));
    expect(quiet).toHaveBeenCalled(); quiet.mockClear();
    s.battles.A.units[0].count=43; s.battles.A.units[1].starved=true; s.battles.A.round++;
    draw(2);
    expect(get('city-A')!.title).toContain('断粮 · 守军 43');
    expect(get('city-B')!.title).toContain('交战 · 守军 32');
    expect(get('watch-A')!.textContent).toContain('第 2 轮');
    expect(quiet).not.toHaveBeenCalled();
    const latest = vi.fn();
    draw(2,latest);
    act(() => get('watch-A')!.click());
    expect(latest).toHaveBeenCalledWith('A'); expect(watch).not.toHaveBeenCalled();
    delete s.battles.A; A.owner='player';
    draw(3);
    expect(get('city-A')).toBeNull(); expect(get('watch-A')).toBeNull();
    expect(get('city-home')!.getAttribute('aria-pressed')).toBe('true');
    expect(document.querySelector('[data-origin="A"][data-target="B"]')).not.toBeNull();
    expect(get('city-B')!.style.left).toBe(position);
    draw();
    B.x=LY.x+8; s.battles.B.units[0].count=11;
    draw();
    expect(get('city-B')!.title).toContain('守军 11');
    expect(get('city-B')!.style.left).not.toBe(position);
  } finally { close(); }
});
