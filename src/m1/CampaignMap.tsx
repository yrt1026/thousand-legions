import { memo, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { AssetImage } from '../ui/assets/AssetImage';
import roadGrain from './art/map/marker_road_grain.webp?no-inline';
import strongMark from './art/map/marker_strong.webp';
import fire from './art/map/marker_siege_fire.webp';
import flag from './art/map/marker_goal_flag.webp?no-inline';
import { ArtGlyph } from './ArtGlyph';
import type { Campaign } from './types';
import type { CampaignCity } from './worldMap';
import './campaignMap.css';

type Point = { x: number; y: number };
type Positions = Record<string, Point>;
const position = ({x,y}: Point) => ({left:`${x * 100}%`, top:`${y * 100}%`});
const maxZoom = 5;
export function mapBounds(columns:number, rows:number, frame:{w:number;h:number}, zoom:number, openingRows = 6) {
  // 初始横向以家和前三层为主；纵向纳入全部首城（包括中间空行）。
  const normal = Math.max(150,frame.w / (frame.w < 560 ? 2 : frame.w < 825 ? 3 : 4));
  const basePitch = Math.min(163,Math.max(43,frame.h/(openingRows+.35)));
  const column = [0, 96, normal, normal*1.25, normal*1.52, normal*1.84][zoom];
  const row = [0,Math.min(50,basePitch*.8),basePitch,Math.max(142,basePitch*1.3),Math.max(190,basePitch*1.6),Math.max(255,basePitch*1.92)][zoom];
  const width = zoom ? Math.max(frame.w * (1 + zoom * .14),column * columns) : frame.w;
  const cell = width / columns;
  const height = Math.max(frame.h, row * (rows + .4));
  const pitch = height / (rows + .4);
  const size = Math.min(cell * .79, pitch * .96, 238);
  const density = !zoom ? 'mini' : zoom === 1 ? 'far' : 'near';
  return {width,height,cell,pitch,size,density};
}

// 使用整张原图的坐标系；攻城后不移动其他目标。
function atlas(all: CampaignCity[]) {
  const columns = 1+Math.max(...all.map(c => c.x)), rows = 1+Math.max(...all.map(c => c.y));
  const points: Positions = {};
  for (const c of all) points[c.id] = {x:(c.x+.5)/columns,y:(c.y+.7)/(rows+.4)};
  const first = all.filter(c => c.x<=3).map(c=>c.y);
  const top = Math.min(...first), bottom = Math.max(...first);
  const opening = { x:0, y:((top+bottom)/2+.7)/(rows+.4) };
  return {points, columns, rows, opening, openingRows:Math.max(4,bottom-top+1)};
}

// 只投影端点，战场仍从原始道路取入口。双向边统一按家 → 目标排列。
export function mapRoads(s: Campaign) {
  const remote: Campaign['roads'] = [];
  const frontier = new Map<string, Campaign['roads']>();
  for (const road of s.roads) {
    const a = s.cities[road.from].owner === 'player', b = s.cities[road.to].owner === 'player';
    if (a && b) continue;
    if (!a && !b) { remote.push(road); continue; }
    const to = a ? road.to : road.from;
    if (!frontier.has(to)) frontier.set(to, []);
    frontier.get(to)!.push(a ? road : {...road, from:road.to, to});
  }
  return {remote,frontier};
}

const Roads = memo(function Roads({graph,points,selected,columns,rows}: Pick<ReturnType<typeof atlas>,'points'|'columns'|'rows'> & {graph:ReturnType<typeof mapRoads>; selected:string}) {
  const {remote,frontier} = graph;
  const grain = useId();
  function line(from:string,to:string,bend=0) {
    const a = points[from], b = points[to];
    const dx = b.x-a.x, dy = b.y-a.y;
    // 内圈同级城排在同一列，长路向两侧弯出半格，不伪装成数段短路。
    if (!bend && dx===0 && Math.abs(dy)*(rows+.4)>1.5) bend=1000/columns;
    const offset = bend / Math.hypot(dx,dy);
    // 跨列陡路从城侧出入，避免经过同列其他城牌；同列仍走外弧。
    const steep = Math.abs(dy)*(rows+.4)>1.5 && Math.abs(dx)*columns<1.5;
    const control = bend ? `Q${(a.x+b.x)*500-dy*offset} ${(a.y+b.y)*500+dx*offset}`
      : steep ? `C${(a.x+dx*.6)*1000} ${a.y*1000} ${(b.x-dx*.6)*1000} ${b.y*1000}` : 'L';
    return `M${a.x*1000} ${a.y*1000} ${control} ${b.x*1000} ${b.y*1000}`;
  }
  // 大图中未攻城之间的路合并绘制，选中邻路另行描亮。
  const network = useMemo(() => remote.map(r => line(r.from,r.to)).join(''),[points,remote,columns,rows]);
  const active = remote.filter(r => r.from === selected || r.to === selected).map(r => line(r.from,r.to)).join('');
  const spacing = Math.min(12, 320 / Math.sqrt(Object.keys(points).length));
  return <svg data-wide-front={frontier.size > 8 || undefined} viewBox="0 0 1000 1000" preserveAspectRatio="none" aria-hidden="true">
    <defs><pattern id={grain} patternUnits="userSpaceOnUse" width="36" height="8.5">
      <image href={roadGrain} width="36" height="8.5"/>
    </pattern></defs>
    <g><path d={network}/><path d={network} style={{stroke:`url(#${grain}) #ffe8b0`}}/></g>
    {Array.from(frontier).sort(([a],[b]) => Number(a===selected)-Number(b===selected)).map(([target,roads]) => roads.map(({id,from},i) => {
      const d = line('home',target,(i-(roads.length-1)/2)*spacing);
      return <g key={id} data-primary={selected === target || undefined} data-road={id} data-origin={from} data-target={target}
        className={selected === target || selected === 'home' ? 'active' : 'frontier'}><path d={d}/><path d={d}/></g>;
    }))}
    <g className="active"><path d={active}/><path d={active}/></g>
  </svg>;
});

const ordinary = ['city_inner','city_stockade','city_palisade','city_walled','city_county','city_prefecture','city_citadel'];
function cityArt({kind,gate,tier}:CampaignCity) {
  if (kind === 'capital') return 'city_capital';
  if (kind === 'luoyang') return 'city_luoyang_boss';
  // worldMap 的关隘也是 inner，必须先于普通四级城处理。
  if (gate || kind === 'pass') return 'city_pass';
  return ordinary[tier] ?? 'city_inner';
}

const City = memo(function City({id, name, art, strong, tier, point, mine, selected, select, battle, count, linked, frontier, coordinates}: {
  id:string; name:string; art:string; strong:boolean; tier:number; point:Point;
  mine:boolean; selected:boolean; select:(id:string) => void; battle?:string; count?:number;
  linked:boolean; frontier:boolean; coordinates:string;
}) {
  const title = [name,strong && '强敌',mine ? '己方' : battle,count != null && `守军 ${count}`].filter(Boolean).join(' · ');
  const description = [coordinates,frontier && '前沿',linked && '与所选城直连'].filter(Boolean).join(' · ');
  return <button data-testid={`city-${id}`} data-owner={mine ? 'player' : 'neutral'} data-tier={tier}
    data-linked={linked} data-frontier={frontier} data-battle={battle} data-gate={art==='city_pass' || undefined}
    data-edge={point.x<.1 ? 'left' : point.x>.9 ? 'right' : undefined} data-north={point.y<.14 || undefined}
    aria-label={title} aria-description={description} title={`${title} · ${description}`}
    className={`sh-city ${mine ? 'mine' : ''} ${id === 'LY' ? 'boss' : ''}`}
    style={position(point)} aria-pressed={selected} onClick={() => select(id)}>
    <AssetImage className="atlas-city" assetKey={art} fallback={<AssetImage className="atlas-city" assetKey="city_inner"/>}/>
    {strong && <img src={strongMark} alt="" className="sh-strong" draggable={false}/>}
    {battle && <img src={fire} alt="" className="sh-fire" draggable={false}/>}
    <span className="atlas-label">{name}<small>{battle || (count != null ? `${count} 兵` : '')}</small></span>
  </button>;
});

type Controls = {selected:string; select:(id:string) => void; watch:(id:string) => void};

// 静态底图、领土投影、交战标记分别更新。只保留显示值，不让地图事件持有旧战局。
export function useMapScene(s:Campaign, worldRevision?:number) {
  // 独立调用方可能原地修改任意字段；没有发布版本时每次重新读取。
  const uncached = worldRevision === undefined ? {} : null;
  const cities = useMemo(() => Object.values(s.cities),[s.cities,uncached]);
  const layout = useMemo(() => atlas(cities),[cities]);
  const occupied = useMemo(() => cities.filter(c => c.owner === 'player').length,[cities,worldRevision]);
  // 同一世界只增不减；占领原地改写 owner，不能只看 cities 的引用。
  const graph = useMemo(() => mapRoads(s),[s.roads,cities,occupied]);
  // 战后写入战报和快照（包括失利与撤退）；轮内人数只来自当前战场。
  const {markers,indices} = useMemo(() => {
    const indices = new Map<string,number>();
    const markers = cities.flatMap(c => {
      const {id,name,tier,strong} = c, mine = c.owner === 'player';
      if (mine && id !== 'home') return [];
      const count = mine ? undefined : c.lastBattleSnapshot ? c.garrisonUnits.reduce((sum,u)=>sum+u.count,0)
        : graph.frontier.has(id) ? c.guards?.total : undefined;
      indices.set(id,indices.size);
      return [{id,name,art:cityArt(c),strong,tier,mine,count,frontier:graph.frontier.has(id),coordinates:`(${c.x+1},${c.y+1})`}];
    });
    return {markers,indices};
  },[cities,graph,s.reports[0]]);
  return useMemo(() => {
    const battles = Object.values(s.battles).map(({cityId,cityName,round,units}) => {
      const starved = units.some(u => u.side === 'attacker' && u.alive && u.starved && !u.retreated);
      const count = units.reduce((sum,u) => sum+(u.side === 'defender' ? u.count : 0),0);
      return {cityId,cityName,round,count,battle:starved ? '断粮' : '交战'};
    });
    return {layout,graph,occupied,total:cities.length,markers,indices,battles,seed:s.seed};
  },[layout,graph,occupied,cities,markers,indices,worldRevision]);
}

export function CampaignMap({s,worldRevision,selected,select,watch}: Controls & {s:Campaign; worldRevision?:number}) {
  const scene = useMapScene(s,worldRevision);
  return <MapView scene={scene} selected={s.cities[selected]?.owner === 'neutral' ? selected : 'home'} select={select} watch={watch}/>;
}

export const MapView = memo(function MapView({scene,selected,select,watch}: Controls & {scene:ReturnType<typeof useMapScene>}) {
  const viewport = useRef<HTMLDivElement>(null);
  const drag = useRef<{x:number;y:number;left:number;top:number;active:boolean} | null>(null);
  const anchor = useRef<{point:Point; px:number; py:number} | null>(null);
  const {layout:{points,columns,rows,opening,openingRows},occupied,total,graph,markers,indices,battles,seed} = scene;
  const [frame, resize] = useState({w:1024,h:640});
  const [zoom, setZoom] = useState(2);
  const {width,height,cell,pitch,size,density} = mapBounds(columns,rows,frame,zoom,openingRows);
  const linked = useMemo(() => {
    if (selected === 'home') return new Set(graph.frontier.keys());
    const adjacent = new Set<string>();
    if (graph.frontier.has(selected)) adjacent.add('home');
    for (const {from,to} of graph.remote) {
      if (from === selected) adjacent.add(to);
      if (to === selected) adjacent.add(from);
    }
    return adjacent;
  },[graph,selected]);
  const tiles = useMemo(() => markers.map(c => <City key={c.id} {...c} selected={selected === c.id} select={select}
    point={points[c.id]} linked={linked.has(c.id)}/>),[markers,selected,select,points,linked]);
  // 只覆盖交战城，保持其他节点的顺序和位置，不修改缓存的静态数组。
  const cityTiles = battles.length ? tiles.slice() : tiles;
  for (const {cityId,battle,count} of battles) {
    const index = indices.get(cityId);
    if (index !== undefined) cityTiles[index] = <City key={cityId} {...markers[index]} selected={selected === cityId}
      select={select} point={points[cityId]} linked={linked.has(cityId)} battle={battle} count={count}/>;
  }
  const style = {width,height,'--city':`${size}px`,'--cell':`${cell}px`,'--pitch':`${pitch}px`,
    '--pin':`${Math.min(20,pitch*.86,cell*.86)}px`} as CSSProperties;
  useLayoutEffect(() => {
    const observer = new ResizeObserver(([entry]) => {
      const {width:w,height:h} = entry.contentRect;
      if (w && h) resize({w,h});
    });
    observer.observe(viewport.current!);
    return () => observer.disconnect();
  },[]);
  const focus = selected === 'home' && zoom===2 ? opening : points[selected];
  useLayoutEffect(() => {
    const node = viewport.current!;
    if (anchor.current) {
      const {point,px,py} = anchor.current;
      node.scrollTo(point.x * width - px,point.y * height - py);
      anchor.current = null;
    } else {
      node.scrollTo(focus.x*width-frame.w/2,focus.y*height-frame.h/2);
    }
  },[width,height,zoom,frame.w,frame.h,seed]);
  // 已完整显示的城不跳动；侧栏切到屏外或边缘时，留足城牌位置。
  useLayoutEffect(() => {
    const node = viewport.current!, p = points[selected];
    const x = p.x*width-node.scrollLeft, y = p.y*height-node.scrollTop;
    const halfWidth = Math.max(54,size*.55), halfHeight = size*.53;
    const bottom = Math.max(halfHeight,size*.29+21);
    if (zoom && (x < halfWidth || x > frame.w-halfWidth || y < halfHeight || y > frame.h-bottom)) {
      node.scrollTo(focus.x*width-frame.w/2,focus.y*height-frame.h/2);
    }
  },[selected,points[selected].x,points[selected].y]);
  function locate(id:string, reset=false) {
    select(id);
    const point = reset ? opening : points[id], px = frame.w/2, py = frame.h/2;
    const detail = reset ? 2 : Math.max(3,zoom);
    if (zoom !== detail) { anchor.current = {point,px,py}; setZoom(detail); }
    else viewport.current!.scrollTo(point.x*width - px,point.y*height - py);
  }
  function magnify(delta:number, px?:number, py?:number) {
    const node = viewport.current!;
    const next = Math.max(0, Math.min(zoom + delta,maxZoom));
    if (zoom === next) return;
    // 滚轮锚定指针；按钮以所选城（移出视野后以画面中心）为锚。
    const p = points[selected];
    const visible = Math.abs(p.x*width - node.scrollLeft - frame.w/2) < frame.w/2 && Math.abs(p.y*height - node.scrollTop - frame.h/2) < frame.h/2;
    anchor.current = px == null && visible ? {point:p,px:frame.w/2,py:frame.h/2} : {
      point:{x:(node.scrollLeft + (px ?? frame.w/2))/width,y:(node.scrollTop + (py ?? frame.h/2))/height},
      px:px ?? frame.w/2, py:py ?? frame.h/2,
    };
    setZoom(next);
  }
  return <div className="sh-map atlas">
    <div className="sh-tools">
      <div className="sh-goal"><img src={flag} alt="" width={26} height={29}/><b>攻克BOSS城</b> 已占 {occupied} / {total} 城</div>
      <div role="group" aria-label="舆图视野">
        <button data-testid="map-minus" aria-label="缩小" disabled={!zoom} onClick={() => magnify(-1)}><ArtGlyph name="action_minus" size={18}/></button>
        <button data-testid="map-plus" aria-label="放大" disabled={zoom === maxZoom} onClick={() => magnify(1)}><ArtGlyph name="action_plus" size={18}/></button>
        <button data-testid="map-fit" aria-pressed={!zoom} onClick={() => setZoom(0)}><ArtGlyph name="action_fit" size={18}/>全览</button>
        <button data-testid="map-home" title="回到家与前沿" onClick={() => locate('home',true)}>家</button>
        <button data-testid="map-focus" onClick={() => locate(selected)}><ArtGlyph name="action_locate" size={18}/>所选</button>
        <button data-testid="map-battle" disabled={!battles.length} title="定位下一座交战城" onClick={() => locate(battles[(battles.findIndex(b => b.cityId === selected)+1) % battles.length].cityId)}>交战{battles.length ? ` ${battles.length}` : ''}</button>
        <button data-testid="map-ly" onClick={() => locate('LY')}>BOSS城</button>
      </div>
    </div>
    <div ref={viewport} className="sh-viewport" data-testid="map-viewport" data-zoom={zoom}
      onClick={e => { if (!zoom && (e.target as Element).closest('.sh-city')) setZoom(3); }}
      onWheel={e => {
        if (e.ctrlKey || !e.deltaY) return;
        const r = e.currentTarget.getBoundingClientRect();
        magnify(e.deltaY < 0 ? 1 : -1,e.clientX-r.left,e.clientY-r.top);
      }}
      onPointerDown={e => {
        if (e.button || !e.isPrimary) return;
        drag.current = {x:e.clientX,y:e.clientY,left:e.currentTarget.scrollLeft,top:e.currentTarget.scrollTop,active:false};
      }}
      onPointerMove={e => {
        const start = drag.current;
        if (!start || !e.isPrimary || !e.buttons) return;
        const dx = start.x-e.clientX, dy = start.y-e.clientY;
        if (!start.active && Math.hypot(dx,dy) < 5) return;
        if (!start.active) { start.active = true; e.currentTarget.setPointerCapture(e.pointerId); }
        e.currentTarget.scrollTo(start.left+dx,start.top+dy);
      }} onPointerCancel={() => {drag.current = null;}} onPointerUp={() => {drag.current = null;}}>
      <div className={`sh-field ${density}`} style={style} data-pin-only={Math.min(cell,pitch)<32 || undefined} data-tight={pitch<71 || undefined}>
        <Roads graph={graph} points={points} selected={selected} columns={columns} rows={rows}/>
        {cityTiles}
      </div>
    </div>
    <div className="sh-caption">
      {battles.length ? <div className="sh-watch">{battles.map(b => <button key={b.cityId} data-testid={`watch-${b.cityId}`} className="danger" onClick={() => watch(b.cityId)}>
        <ArtGlyph name="view_watch"/>{b.cityName} {markers[indices.get(b.cityId)!]?.coordinates} 观战 · 第 {b.round} 轮{b.battle==='断粮' && ' · 断粮'}
      </button>)}</div> : <small className="atlas-key"><i/>所选直连<i/>前沿<span>{zoom ? '拖动平移 · 滚轮缩放' : '点城聚焦'}</span></small>}
      <small className="sh-seed">种子 {seed}</small>
    </div>
  </div>;
});
