/// <reference types="vite/client" />
import { loadAssetManifest, resolveAssetUrl } from '../ui/assets/AssetRegistry';
import type { TroopCategory } from '../types/config';
import { templateId } from './heroIdentity';
import { faceUrl } from './portraitArt';
import type { Roster } from './roster';
import type { Field, View } from './m2Field';

export type Ctx = CanvasRenderingContext2D;
export type Art = Record<string, HTMLImageElement | undefined>;
export const serif = '"Noto Serif CJK SC",STSong,serif';
const files = import.meta.glob<string>([
  './art/map/tile_battle_*.webp', './art/troops/troop_*.webp', './art/vfx/vfx_*.webp',
  './art/ui/hud_*.webp', '!./art/ui/hud_flag_*.webp', './art/ui/status_*.webp',
], { eager:true, query:'?url&no-inline', import:'default' });
const common:Record<string,string> = {}, skills:Record<string,string> = {};
for(const [path,url] of Object.entries(files)) {
  const key=path.split('/').pop()!.split('.')[0];
  const id=/^vfx_(g\d+)_/.exec(key)?.[1];
  // 技能图按模板编号匹配，头像按名册画像键匹配；周瑜两者均为 G08。
  if(id) skills[id.toUpperCase()]=url;
  else common[key]=url;
}
export function enemyUrl(category:TroopCategory) {
  return common[`troop_${category}_enemy`] ?? common[`troop_${category}_single`];
}

// 同一资源在普通城、洛阳及多份名册间复用。仅保留小图；全幅回退由名册弱引用持有。
type Cache = Map<string,Promise<HTMLImageElement | undefined>>;
const sprites:Cache=new Map();
const campaigns = new WeakMap<Roster,Cache>();
function decode(cache:Cache,url:string) {
  const cached=cache.get(url);
  if(cached) return cached;
  const image=new Image();
  image.src=url;
  const task=image.decode().then(()=>image,()=>{cache.delete(url); return undefined;});
  cache.set(url,task);
  return task;
}

export async function loadArt(_imperial:boolean, roster:Roster={}, participants?:string[]): Promise<Art> {
  const art:Art={};
  const tasks:Promise<void>[]=[];
  const add=(name:string,url?:string|null,cache=sprites)=>{
    if(url) tasks.push(decode(cache,url).then(image=>{if(image) art[name]=image;}));
  };
  for(const [key,url] of Object.entries(common)) add(key,url);
  const portraits=campaigns.get(roster)??new Map();
  campaigns.set(roster,portraits);
  for(const id of new Set(participants?.map(templateId)??Object.keys(roster))) {
    add(`skill:${id}`,skills[id]);
    const portrait=roster[id]?.portrait;
    if(!portrait) continue;
    const face=participants && faceUrl(portrait);
    if(face) add(`face:${id}`,face);
    else {
      await loadAssetManifest();
      add(`hero:${id}`,resolveAssetUrl(portrait),portraits);
    }
  }
  await Promise.all(tasks);
  return art;
}
export function substitutes(art:Art) {
  return [['tile_battle_plain','地表'],['troop_infantry_single','步'],['troop_cavalry_single','骑'],['troop_archer_single','弓']]
    .filter(([k]) => !art[k]).map(([,name]) => name).join('');
}
export function line(c:Ctx, color:string, width:number, ...xy:number[]) {
  c.beginPath(); c.moveTo(xy[0],xy[1]);
  for(let i=2; i<xy.length; i+=2) c.lineTo(xy[i],xy[i+1]);
  c.lineWidth=width; c.strokeStyle=color; c.stroke();
}
export function disk(c:Ctx,x:number,y:number,r:number,color:string) {
  c.fillStyle=color; c.beginPath(); c.arc(x,y,r,0,Math.PI*2); c.fill();
}

// 只画视窗内的格子。外观只由格位决定，拖动、缩放不会重排或消耗战斗 RNG。
export function paintTerrain(c:Ctx,v:View,f:Field,art:Art) {
  const {w,h,cw,ch,left,top,right,bottom,point}=v;
  let seed=0;
  const rand=() => ((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296);
  c.save(); c.textAlign='center'; c.textBaseline='middle'; c.lineJoin='round';
  c.fillStyle='#14262c'; c.fillRect(0,0,w,h);
  c.fillStyle='#bba379'; c.fillRect(left,top,right-left,bottom-top);
  const x0=Math.max(0,Math.floor(-left/cw)), x1=Math.min(f.cols,Math.ceil((w-left)/cw));
  const y0=Math.max(0,Math.floor(-top/ch)), y1=Math.min(f.rows,Math.ceil((h-top)/ch));
  const plain=art.tile_battle_plain, grass=art.tile_battle_grass, gravel=art.tile_battle_gravel;
  if(plain || grass || gravel) {
    c.save(); c.beginPath(); c.rect(left,top,right-left,bottom-top); c.clip();
    for(let j=y0;j<y1;j++) for(let i=x0;i<x1;i++) {
      seed=Math.imul(i+1,73856093)^Math.imul(j+1,19349663);
      const p=rand(), tile=(p<.15?grass:p<.27?gravel:plain)??plain??grass??gravel;
      if(tile) {
        const x=left+i*cw,y=top+j*ch;
        // 同一套方形地格按视窗比例居中裁取，避免横向拉扯纹理。
        const span=tile.width*ch/cw;
        c.drawImage(tile,0,(tile.height-span)/2,tile.width,span,x,y,cw+.5,ch+.5);
        if(art.hud_grid && ch>=32) {
          c.globalAlpha=.25;
          c.drawImage(art.hud_grid,x,y,cw,ch);
          c.globalAlpha=1;
        }
      }
    }
    c.restore();
  }
  c.fillStyle='#e7d4a538'; c.fillRect(left,top,right-left,bottom-top);
  if(ch>=5) {
    c.beginPath();
    for(let i=x0;i<=x1;i++) {c.moveTo(left+cw*i,top);c.lineTo(left+cw*i,bottom);}
    for(let j=y0;j<=y1;j++) {c.moveTo(left,top+ch*j);c.lineTo(right,top+ch*j);}
    c.strokeStyle='#34281870'; c.lineWidth=.85; c.stroke();
  }
  c.lineWidth=1; c.strokeStyle='#f5d28dbc'; c.strokeRect(left,top,right-left,bottom-top);
  for(const e of f.entrances) {
    if(!e.tiles.length) continue;
    const first=point(e.tiles[0]), last=point(e.tiles.at(-1)!);
    const side=e.edge==='east'||e.edge==='west';
    const dx=side?cw:e.tiles.length*cw, dy=side?e.tiles.length*ch:ch;
    const x=(first.x+last.x)/2, y=(first.y+last.y)/2;
    const sign=e.edge==='north'||e.edge==='west'?-1:1;
    c.fillStyle='#ab6d2c66'; c.fillRect(x-dx/2,y-dy/2,dx,dy);
    c.strokeStyle='#ffdfa0'; c.lineWidth=1.6; c.strokeRect(x-dx/2,y-dy/2,dx,dy);
    c.save(); c.translate(x,y);
    if(art.hud_entry) {
      const size=ch*.7;
      c.rotate({west:Math.PI/2,east:-Math.PI/2,north:Math.PI,south:0}[e.edge]);
      c.drawImage(art.hud_entry,-size/2,-size/2,size,size);
    }
    c.restore();
    const text=`${e.label}·${e.fromCityName}`;
    const size=Math.max(9,Math.min(14,(side?ch*3.6:cw*4.3)/text.length));
    const length=size*text.length+18;
    const ax=side?x+sign*(cw/2+17):x, ay=side?y:y+sign*(ch/2+15);
    c.save(); c.translate(ax,ay);
    c.save(); if(side) c.rotate(Math.PI/2);
    if(art.hud_gate_sign) c.drawImage(art.hud_gate_sign,-length/2,-12,length,24);
    else {c.fillStyle='#101f27';c.fillRect(-length/2,-12,length,24);}
    c.restore();
    if(art.hud_gate_flag) c.drawImage(art.hud_gate_flag,side?-12:-length/2-22,side?-length/2-22:-12,22,23);
    c.font=`bold ${size}px ${serif}`; c.fillStyle='#fff4d5'; c.shadowColor='#140e08'; c.shadowBlur=3;
    if(side) [...text].forEach((t,i)=>c.fillText(t,0,(i-(text.length-1)/2)*size));
    else c.fillText(text,0,0);
    c.restore();
  }
  c.restore();
}
