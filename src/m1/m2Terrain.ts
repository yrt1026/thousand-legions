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
  './art/map/tile_battle_*.webp', './art/map/decal_battle_*.webp',
  './art/troops/troop_*.webp', './art/vfx/vfx_*.webp',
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

// 确定性空间哈希与二维平滑噪声：拖动、缩放绝不重排，也不消耗战斗 RNG。
function hash2(x:number, y:number, salt:number) {
  let n = Math.imul(x + 374761393, 668265263) ^ Math.imul(y + 1274126177, 2246822519) ^ Math.imul(salt + 1, 3266489917);
  n = Math.imul(n ^ (n >>> 13), 1274126177);
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
}
function smoothNoise(x:number, y:number, salt:number) {
  const xi = Math.floor(x), yi = Math.floor(y);
  const xf = x - xi, yf = y - yi;
  const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
  const a = hash2(xi, yi, salt), b = hash2(xi + 1, yi, salt);
  const c = hash2(xi, yi + 1, salt), d = hash2(xi + 1, yi + 1, salt);
  return (a + (b - a) * u) + ((c + (d - c) * u) - (a + (b - a) * u)) * v;
}
function fbm(x:number, y:number, salt:number) {
  return smoothNoise(x, y, salt) * .68 + smoothNoise(x * 2.15 + 7.3, y * 2.15 - 4.1, salt + 19) * .32;
}

// 柔边水墨笔刷印章缓存：把无缝地砖裁成边缘柔和羽化的圆形笔触，彻底消除格块硬切边。
const featheredCache = new WeakMap<HTMLImageElement, HTMLCanvasElement[]>();
function getFeatheredStamps(img:HTMLImageElement): HTMLCanvasElement[] | undefined {
  if (typeof document === 'undefined' || !img.width || !img.height) return undefined;
  const existing = featheredCache.get(img);
  if (existing) return existing;
  const size = Math.min(384, img.width, img.height);
  const stamps: HTMLCanvasElement[] = [];
  const offsets: [number, number][] = [[0, 0], [0.5, 0.25], [0.25, 0.5]];
  for (const [ox, oy] of offsets) {
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const g = canvas.getContext('2d');
    if (!g) return undefined;
    const sx = Math.round(ox * size), sy = Math.round(oy * size);
    // 无缝偏移平铺采样，保证每枚水墨晕染印章纹路互不雷同
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      g.drawImage(img, dx * size - sx, dy * size - sy, size, size);
    }
    g.globalCompositeOperation = 'destination-in';
    const r = size / 2;
    const mask = g.createRadialGradient(r, r, size * 0.14, r, r, r);
    mask.addColorStop(0, 'rgba(0,0,0,1)');
    mask.addColorStop(0.45, 'rgba(0,0,0,0.84)');
    mask.addColorStop(0.75, 'rgba(0,0,0,0.34)');
    mask.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = mask;
    g.fillRect(0, 0, size, size);
    stamps.push(canvas);
  }
  featheredCache.set(img, stamps);
  return stamps;
}

function drawFeatheredPatch(
  c:Ctx, img:HTMLImageElement, cx:number, cy:number, rx:number, ry:number,
  angle:number, alpha:number, variant:number
) {
  const stamps = getFeatheredStamps(img);
  c.save();
  c.globalAlpha = alpha;
  c.translate(cx, cy);
  if (angle) c.rotate(angle);
  if (stamps && stamps.length) {
    const stamp = stamps[variant % stamps.length];
    c.drawImage(stamp, -rx, -ry, rx * 2, ry * 2);
  } else {
    c.beginPath();
    c.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
    c.clip();
    c.drawImage(img, -rx, -ry, rx * 2, ry * 2);
  }
  c.restore();
}

// 连续无缝大尺度平铺：以世界格坐标锁定，平移缩放纹路静止不漂移。
function tileSeamless(c:Ctx, img:HTMLImageElement, v:View, cellsPerTile:number, alpha=1) {
  const tileW = cellsPerTile * v.cw;
  const tileH = cellsPerTile * v.ch;
  if (tileW < 2 || tileH < 2) return;
  const visLeft = Math.max(v.left, 0), visTop = Math.max(v.top, 0);
  const visRight = Math.min(v.right, v.w), visBottom = Math.min(v.bottom, v.h);
  const tx0 = Math.floor((visLeft - v.left) / tileW);
  const tx1 = Math.ceil((visRight - v.left) / tileW);
  const ty0 = Math.floor((visTop - v.top) / tileH);
  const ty1 = Math.ceil((visBottom - v.top) / tileH);
  c.save();
  if (alpha < 1) c.globalAlpha = alpha;
  for (let ty = ty0; ty < ty1; ty++) {
    for (let tx = tx0; tx < tx1; tx++) {
      c.drawImage(img, v.left + tx * tileW, v.top + ty * tileH, tileW + 0.75, tileH + 0.75);
    }
  }
  c.restore();
}

function entryAxis(edge:Field['entrances'][number]['edge']): [number, number, number] {
  if (edge === 'west') return [1, 0, 0];
  if (edge === 'east') return [-1, 0, Math.PI];
  if (edge === 'north') return [0, 1, Math.PI / 2];
  return [0, -1, -Math.PI / 2];
}

// 只画视窗内的水墨沙盘。外观由格位与城防类型确定性决定，拖动、缩放不重排。
export function paintTerrain(c:Ctx,v:View,f:Field,art:Art) {
  const {w,h,cw,ch,left,top,right,bottom,point}=v;
  const bw = right - left, bh = bottom - top;
  const imperial = !!f.isLuoyang;
  const fortified = !imperial && (f.cityDefenseBonusPct ?? 0) > 0;
  const salt = f.cols * 97 + f.rows * 389 + (imperial ? 131 : fortified ? 59 : 17);

  c.save();
  c.textAlign='center'; c.textBaseline='middle'; c.lineJoin='round';

  // 1. 深青玉桌面底色（带极柔和的中心承托光）
  c.fillStyle = '#0f1e24';
  c.fillRect(0, 0, w, h);
  const bgGlow = c.createRadialGradient?.(w * 0.5, h * 0.5, Math.min(w, h) * 0.1, w * 0.5, h * 0.5, Math.max(w, h) * 0.72);
  if (bgGlow) {
    bgGlow.addColorStop(0, '#183038');
    bgGlow.addColorStop(1, '#0b161b');
    c.fillStyle = bgGlow;
    c.fillRect(0, 0, w, h);
  }

  // 沙盘画卷外投影（让战场像铺在案几上的古舆图）
  c.save();
  c.shadowColor = 'rgba(4, 10, 13, 0.78)';
  c.shadowBlur = 24;
  c.shadowOffsetY = 6;
  c.fillStyle = imperial ? '#7e7968' : fortified ? '#878170' : '#a8997c';
  c.fillRect(left, top, bw, bh);
  c.restore();

  const plain = art.tile_battle_plain;
  const grass = art.tile_battle_grass;
  const gravel = art.tile_battle_gravel;
  const fortress = art.tile_battle_fortress;
  const palace = art.tile_battle_imperial;
  const baseTile = imperial ? (palace ?? fortress ?? plain)
    : fortified ? (fortress ?? plain)
    : (plain ?? grass ?? gravel);

  // 2. 棋盘内部连续水墨地形层
  c.save();
  c.beginPath();
  c.rect(left, top, bw, bh);
  c.clip();

  if (baseTile) {
    // 大尺度无缝平铺：平地约 4.4 格一周期，城砖/宫砖对齐 4 格节律避免与战格产生莫尔纹
    const period = imperial ? 4.0 : fortified ? 4.0 : 4.4;
    tileSeamless(c, baseTile, v, period, 1);

    // 柔和地貌晕染：普通野战以连续青绿草坡、淡灰碎石自然铺展；高防城仅保留微弱风化；洛阳保持宫砖庄重完整
    if (!imperial) {
      const step = 2;
      const gx0 = Math.max(-1, Math.floor((Math.max(left, 0) - left) / (cw * step)) - 1);
      const gx1 = Math.min(Math.ceil(f.cols / step) + 1, Math.ceil((Math.min(right, w) - left) / (cw * step)) + 1);
      const gy0 = Math.max(-1, Math.floor((Math.max(top, 0) - top) / (ch * step)) - 1);
      const gy1 = Math.min(Math.ceil(f.rows / step) + 1, Math.ceil((Math.min(bottom, h) - top) / (ch * step)) + 1);

      for (let gy = gy0; gy <= gy1; gy++) {
        for (let gx = gx0; gx <= gx1; gx++) {
          const jx = (hash2(gx, gy, salt + 3) - 0.5) * 1.1;
          const jy = (hash2(gx, gy, salt + 7) - 0.5) * 1.1;
          const col = gx * step + 0.5 + jx;
          const row = gy * step + 0.5 + jy;
          const cx = left + col * cw;
          const cy = top + row * ch;
          const nGrass = fbm(col * 0.24, row * 0.24, salt + 11);
          const nGravel = fbm(col * 0.27 + 13.7, row * 0.27 - 9.2, salt + 29);
          const rot = hash2(gx, gy, salt + 41) * Math.PI * 2;
          const variant = Math.floor(hash2(gx, gy, salt + 53) * 3);

          if (grass && nGrass > (fortified ? 0.66 : 0.45)) {
            const strength = Math.min(1, (nGrass - (fortified ? 0.66 : 0.45)) / 0.28);
            const r = 2.2 + hash2(gx, gy, salt + 61) * 1.5;
            drawFeatheredPatch(
              c, grass, cx, cy, r * cw, r * ch, rot,
              (fortified ? 0.16 : 0.82) * strength, variant
            );
          }
          if (gravel && nGravel > (fortified ? 0.64 : 0.50)) {
            const strength = Math.min(1, (nGravel - (fortified ? 0.64 : 0.50)) / 0.26);
            const r = 1.9 + hash2(gx, gy, salt + 71) * 1.3;
            drawFeatheredPatch(
              c, gravel, cx, cy, r * cw, r * ch, rot * 0.7,
              (fortified ? 0.18 : 0.66) * strength, variant + 1
            );
          }
        }
      }
    }

    // 3. 入口行军土道：从每处入口向战场腹地柔和延伸一条磨损古道
    for (const e of f.entrances) {
      if (!e.tiles.length) continue;
      const first = point(e.tiles[0]), last = point(e.tiles.at(-1)!);
      const ex = (first.x + last.x) / 2, ey = (first.y + last.y) / 2;
      const [dx, dy, angle] = entryAxis(e.edge);
      const roadSteps = Math.min(5, Math.max(3, Math.round(Math.min(f.cols, f.rows) * 0.4)));
      for (let s = 0; s < roadSteps; s++) {
        const dist = (s + 0.45) * 0.85;
        const px = ex + dx * dist * cw;
        const py = ey + dy * dist * ch;
        const fade = 1 - s / (roadSteps + 0.5);
        if (gravel && !imperial && !fortified) {
          drawFeatheredPatch(c, gravel, px, py, cw * 1.55, ch * 1.45, angle, 0.46 * fade, s);
        }
        const grad = c.createRadialGradient?.(px, py, 0, px, py, Math.max(cw, ch) * 1.4);
        if (grad) {
          grad.addColorStop(0, `rgba(54, 36, 18, ${(imperial ? 0.12 : 0.18) * fade})`);
          grad.addColorStop(1, 'rgba(54, 36, 18, 0)');
          c.fillStyle = grad;
          c.beginPath();
          c.ellipse(px, py, cw * 1.4, ch * 1.25, 0, 0, Math.PI * 2);
          c.fill();
        }
      }
      // 车辙水墨贴花沿行军方向轻印在入口前方
      const ruts = [art.decal_battle_ruts_1, art.decal_battle_ruts_2].filter(Boolean) as HTMLImageElement[];
      if (ruts.length && ch >= 16) {
        const rut = ruts[Math.floor(hash2(e.tiles[0].col, e.tiles[0].row, salt + 83) * ruts.length)];
        const px = ex + dx * cw * 1.55, py = ey + dy * ch * 1.55;
        const rw = cw * 1.5, rh = rw * (rut.height / rut.width);
        c.save();
        c.translate(px, py);
        // 原图车辙呈约 45° 斜向，校准到入口行军方向
        c.rotate(angle + Math.PI * 0.25);
        c.globalAlpha = imperial ? 0.22 : 0.52;
        c.drawImage(rut, -rw / 2, -rh / 2, rw, rh);
        c.restore();
      }
    }

    // 4. 跨格水墨点景贴花（草丛、碎石、焦痕、断旗、水墨云烟）
    if (ch >= 14) {
      const grassDecals = [art.decal_battle_grass_1, art.decal_battle_grass_2].filter(Boolean) as HTMLImageElement[];
      const pebbleDecals = [art.decal_battle_pebbles_1, art.decal_battle_pebbles_2].filter(Boolean) as HTMLImageElement[];
      const scorchDecals = [art.decal_battle_scorch_1, art.decal_battle_scorch_2].filter(Boolean) as HTMLImageElement[];
      const bannerDecals = [art.decal_battle_banner_1, art.decal_battle_banner_2].filter(Boolean) as HTMLImageElement[];
      const mistDecals = [art.decal_battle_mist_1, art.decal_battle_mist_2].filter(Boolean) as HTMLImageElement[];

      const entrySet = new Set(f.entrances.flatMap(e => e.tiles.map(t => `${t.col},${t.row}`)));
      const dx0 = Math.max(0, Math.floor((Math.max(left, 0) - left) / cw) - 1);
      const dx1 = Math.min(f.cols, Math.ceil((Math.min(right, w) - left) / cw) + 1);
      const dy0 = Math.max(0, Math.floor((Math.max(top, 0) - top) / ch) - 1);
      const dy1 = Math.min(f.rows, Math.ceil((Math.min(bottom, h) - top) / ch) + 1);

      for (let j = dy0; j < dy1; j++) {
        for (let i = dx0; i < dx1; i++) {
          if (entrySet.has(`${i},${j}`)) continue;
          const roll = hash2(i, j, salt + 101);
          const pick = hash2(i, j, salt + 107);
          const ox = (hash2(i, j, salt + 113) - 0.5) * 0.55;
          const oy = (hash2(i, j, salt + 127) - 0.5) * 0.55;
          const px = left + (i + 0.5 + ox) * cw;
          const py = top + (j + 0.5 + oy) * ch;
          const edgeDist = Math.min(i, j, f.cols - 1 - i, f.rows - 1 - j);
          const nGrass = fbm((i + 0.5) * 0.24, (j + 0.5) * 0.24, salt + 11);
          const nGravel = fbm((i + 0.5) * 0.27 + 13.7, (j + 0.5) * 0.27 - 9.2, salt + 29);

          let img: HTMLImageElement | undefined;
          let scale = 1.0, alpha = 0.5, rot = 0, flip = pick > 0.5 ? -1 : 1;

          if (!imperial && grassDecals.length && nGrass > 0.54 && roll < (fortified ? 0.045 : 0.11)) {
            img = grassDecals[Math.floor(pick * grassDecals.length)];
            scale = 0.85 + hash2(i, j, salt + 131) * 0.45;
            alpha = fortified ? 0.34 : 0.54;
          } else if (pebbleDecals.length && nGravel > 0.55 && roll >= 0.11 && roll < (imperial ? 0.14 : 0.19)) {
            img = pebbleDecals[Math.floor(pick * pebbleDecals.length)];
            scale = 0.72 + hash2(i, j, salt + 137) * 0.38;
            alpha = imperial ? 0.26 : 0.48;
            rot = (hash2(i, j, salt + 139) - 0.5) * 1.4;
          } else if (scorchDecals.length && edgeDist >= 2 && roll >= 0.86 && roll < 0.895) {
            img = scorchDecals[Math.floor(pick * scorchDecals.length)];
            scale = 1.05 + hash2(i, j, salt + 149) * 0.45;
            alpha = imperial ? 0.36 : 0.46;
            rot = hash2(i, j, salt + 151) * Math.PI * 2;
          } else if (bannerDecals.length && edgeDist >= 1 && roll >= 0.968 && roll < 0.986) {
            img = bannerDecals[Math.floor(pick * bannerDecals.length)];
            scale = 0.78 + hash2(i, j, salt + 157) * 0.24;
            alpha = 0.56;
            rot = (hash2(i, j, salt + 163) - 0.5) * 0.5;
          } else if (mistDecals.length && edgeDist <= 1 && roll >= 0.74 && roll < 0.85) {
            img = mistDecals[Math.floor(pick * mistDecals.length)];
            scale = 2.1 + hash2(i, j, salt + 167) * 1.25;
            alpha = imperial ? 0.24 : 0.28;
            rot = (hash2(i, j, salt + 173) - 0.5) * 0.8;
          }

          if (img) {
            const dw = cw * scale;
            const dh = dw * (img.height / Math.max(1, img.width));
            c.save();
            c.translate(px, py);
            if (rot) c.rotate(rot);
            if (flip < 0) c.scale(-1, 1);
            c.globalAlpha = alpha;
            c.drawImage(img, -dw / 2, -dh / 2, dw, dh);
            c.restore();
          }
        }
      }
    }
  }

  // 5. 古宣纸沉稳色温压暗与四边水墨暗角（让战场融入玄青玉外框，同时突出青/红兵牌）
  c.fillStyle = imperial ? 'rgba(20, 26, 28, 0.14)' : fortified ? 'rgba(26, 24, 20, 0.13)' : 'rgba(38, 28, 16, 0.15)';
  c.fillRect(left, top, bw, bh);

  const cx = left + bw * 0.5, cy = top + bh * 0.5;
  const maxR = Math.hypot(bw, bh) * 0.55;
  const vig = c.createRadialGradient?.(cx, cy, maxR * 0.36, cx, cy, maxR);
  if (vig) {
    vig.addColorStop(0, 'rgba(255, 244, 214, 0.04)');
    vig.addColorStop(0.62, 'rgba(24, 18, 12, 0.06)');
    vig.addColorStop(1, 'rgba(12, 18, 20, 0.44)');
    c.fillStyle = vig;
    c.fillRect(left, top, bw, bh);
  }

  // 6. 轻量化水墨舆图格线：平时隐而不抢，十字交点星标清晰可读
  const x0 = Math.max(0, Math.floor(-left / cw)), x1 = Math.min(f.cols, Math.ceil((w - left) / cw));
  const y0 = Math.max(0, Math.floor(-top / ch)), y1 = Math.min(f.rows, Math.ceil((h - top) / ch));
  if (ch >= 6) {
    c.beginPath();
    for (let i = x0; i <= x1; i++) { c.moveTo(left + cw * i, top); c.lineTo(left + cw * i, bottom); }
    for (let j = y0; j <= y1; j++) { c.moveTo(left, top + ch * j); c.lineTo(right, top + ch * j); }
    c.strokeStyle = imperial ? 'rgba(232, 210, 162, 0.15)' : 'rgba(42, 30, 18, 0.15)';
    c.lineWidth = 0.75;
    c.stroke();

    // 交点淡墨十字星标（ch >= 22 时出现，提供精准战棋定位感而不割裂地形）
    if (ch >= 22) {
      const arm = Math.min(4.5, ch * 0.085);
      c.beginPath();
      for (let j = Math.max(1, y0); j < Math.min(f.rows, y1); j++) {
        const y = top + ch * j;
        for (let i = Math.max(1, x0); i < Math.min(f.cols, x1); i++) {
          const x = left + cw * i;
          c.moveTo(x - arm, y); c.lineTo(x + arm, y);
          c.moveTo(x, y - arm); c.lineTo(x, y + arm);
        }
      }
      c.strokeStyle = imperial ? 'rgba(244, 218, 158, 0.34)' : 'rgba(48, 34, 20, 0.32)';
      c.lineWidth = 1;
      c.stroke();
    }
  }

  // 四边极柔和内阴影（画卷贴边深度）
  const edgeShade = Math.min(22, Math.min(bw, bh) * 0.08);
  const topG = c.createLinearGradient?.(left, top, left, top + edgeShade);
  if (topG) {
    topG.addColorStop(0, 'rgba(10, 16, 18, 0.34)');
    topG.addColorStop(1, 'rgba(10, 16, 18, 0)');
    c.fillStyle = topG; c.fillRect(left, top, bw, edgeShade);
  }
  const botG = c.createLinearGradient?.(left, bottom, left, bottom - edgeShade);
  if (botG) {
    botG.addColorStop(0, 'rgba(10, 16, 18, 0.34)');
    botG.addColorStop(1, 'rgba(10, 16, 18, 0)');
    c.fillStyle = botG; c.fillRect(left, bottom - edgeShade, bw, edgeShade);
  }
  c.restore(); // 结束棋盘内裁剪

  // 7. 古铜双线画卷装裱边框 + 四角压角
  c.strokeStyle = 'rgba(26, 20, 14, 0.85)';
  c.lineWidth = 3;
  c.strokeRect(left - 1, top - 1, bw + 2, bh + 2);
  c.strokeStyle = imperial ? 'rgba(245, 208, 128, 0.88)' : 'rgba(218, 182, 118, 0.72)';
  c.lineWidth = 1.25;
  c.strokeRect(left, top, bw, bh);
  const corner = Math.min(14, bw * 0.06, bh * 0.06);
  c.strokeStyle = imperial ? '#ffe5a3' : '#e6c584';
  c.lineWidth = 1.8;
  for (const [cx0, sx] of [[left, 1], [right, -1]] as const) {
    for (const [cy0, sy] of [[top, 1], [bottom, -1]] as const) {
      c.beginPath();
      c.moveTo(cx0, cy0 + sy * corner);
      c.lineTo(cx0, cy0);
      c.lineTo(cx0 + sx * corner, cy0);
      c.stroke();
    }
  }

  // 8. 入口营门界区（柔和琥珀金光渐隐 + 虚线出阵界 + 门匾旌旗）
  for (const e of f.entrances) {
    if (!e.tiles.length) continue;
    const first = point(e.tiles[0]), last = point(e.tiles.at(-1)!);
    const side = e.edge === 'east' || e.edge === 'west';
    const dx = side ? cw : e.tiles.length * cw, dy = side ? e.tiles.length * ch : ch;
    const x = (first.x + last.x) / 2, y = (first.y + last.y) / 2;
    const sign = e.edge === 'north' || e.edge === 'west' ? -1 : 1;
    const rx = x - dx / 2, ry = y - dy / 2;

    // 渐变入口微光（靠边浓、向内柔化，不再生硬实色块）
    const gx0 = side ? (e.edge === 'west' ? rx : rx + dx) : x;
    const gy0 = side ? y : (e.edge === 'north' ? ry : ry + dy);
    const gx1 = side ? (e.edge === 'west' ? rx + dx : rx) : x;
    const gy1 = side ? y : (e.edge === 'north' ? ry + dy : ry);
    const eg = c.createLinearGradient?.(gx0, gy0, gx1, gy1);
    if (eg) {
      eg.addColorStop(0, 'rgba(182, 122, 48, 0.42)');
      eg.addColorStop(1, 'rgba(182, 122, 48, 0.14)');
      c.fillStyle = eg;
    } else {
      c.fillStyle = 'rgba(182, 122, 48, 0.28)';
    }
    c.fillRect(rx, ry, dx, dy);

    c.save();
    c.strokeStyle = 'rgba(248, 214, 142, 0.85)';
    c.lineWidth = 1.4;
    c.setLineDash?.([5, 3]);
    c.strokeRect(rx + 0.5, ry + 0.5, dx - 1, dy - 1);
    c.setLineDash?.([]);
    c.restore();

    c.save(); c.translate(x, y);
    if (art.hud_entry) {
      const size = ch * 0.62;
      c.globalAlpha = 0.82;
      c.rotate({ west: Math.PI / 2, east: -Math.PI / 2, north: Math.PI, south: 0 }[e.edge]);
      c.drawImage(art.hud_entry, -size / 2, -size / 2, size, size);
    }
    c.restore();

    const text = `${e.label}·${e.fromCityName}`;
    const size = Math.max(9, Math.min(14, (side ? ch * 3.6 : cw * 4.3) / text.length));
    const length = size * text.length + 18;
    const ax = side ? x + sign * (cw / 2 + 17) : x, ay = side ? y : y + sign * (ch / 2 + 15);
    c.save(); c.translate(ax, ay);
    c.save(); if (side) c.rotate(Math.PI / 2);
    if (art.hud_gate_sign) c.drawImage(art.hud_gate_sign, -length / 2, -12, length, 24);
    else { c.fillStyle = '#101f27'; c.fillRect(-length / 2, -12, length, 24); }
    c.restore();
    if (art.hud_gate_flag) c.drawImage(art.hud_gate_flag, side ? -12 : -length / 2 - 22, side ? -length / 2 - 22 : -12, 22, 23);
    c.font = `bold ${size}px ${serif}`; c.fillStyle = '#fff4d5'; c.shadowColor = '#140e08'; c.shadowBlur = 3;
    if (side) [...text].forEach((t, i) => c.fillText(t, 0, (i - (text.length - 1) / 2) * size));
    else c.fillText(text, 0, 0);
    c.restore();
  }
  c.restore();
}
