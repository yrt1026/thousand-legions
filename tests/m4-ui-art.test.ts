import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import { enemyUrl, loadArt } from '../src/m1/m2Terrain';
import { faceCrop, faceUrl } from '../src/m1/portraitArt';
import { getGeneralPortraitKey, resolveAssetUrl } from '../src/ui/assets/AssetRegistry';
import { Reports } from '../src/m1/panelsReports';
import type { Campaign } from '../src/m1/types';
import { ROSTER as roster } from '../src/m1/roster';
import rows from '../src/m1/roster.json';
import manifest from '../public/assets/manifest.json';

// 去掉 Vite 的 ?no-inline，按实际 WebP 宽高检查眼位（赵云为方图）。
function webp(url:string | null | undefined, key:string) {
  if (!url) throw new Error(`无资源：${key}`);
  const path = url.split('?')[0];
  expect(path).toMatch(/^\/src\/m1\/art\//);
  expect(path.endsWith(`/${key}.webp`)).toBe(true);
  const bytes = readFileSync(`.${path}`);
  expect(bytes.toString('ascii', 8, 12)).toBe('WEBP');
  const format = bytes.toString('ascii', 12, 16);
  if (format === 'VP8X') return [bytes.readUIntLE(24,3)+1, bytes.readUIntLE(27,3)+1];
  expect(format).toBe('VP8 ');
  return [bytes.readUInt16LE(26) & 0x3fff, bytes.readUInt16LE(28) & 0x3fff];
}

// 第 33 章 §1、§4：G08 用普通周瑜的文件；G18、G30 不再是模板。
const ids = Array.from({length:31}, (_, i) => `G${String(i+1).padStart(2,'0')}`)
  .filter(id => id !== 'G18' && id !== 'G30');

it('全名册按画像键加载真实原画与参战裁片，换局不能沿用前一局映射', async () => {
  expect(rows.map(hero => hero.id).sort()).toEqual(ids);
  expect(roster.G08).toMatchObject({name:'周瑜', portrait:'gen_g08_zhouyu',skill:{name:'业炎'}});
  expect(roster.G31.portrait).toBe('gen_g31_wenchou');
  class TestImage { src = ''; async decode() {} }
  vi.stubGlobal('Image', TestImage);
  vi.stubGlobal('fetch', async () => Response.json(manifest));
  try {
    const first = await loadArt(false, roster);
    const active = await loadArt(false, roster, ids);
    webp(first['hero:G08']?.src,'gen_g08_zhouyu');
    webp(active['face:G08']?.src,'gen_g08_zhouyu');
    webp(active['skill:G08']?.src,'vfx_g08_zhouyu');
    for (const {id, portrait} of rows) {
      expect(portrait, id).toMatch(new RegExp(`^gen_${id.toLowerCase()}_`));
      const url = resolveAssetUrl(portrait);
      expect(first[`hero:${id}`]?.src, id).toBe(url);
      expect(active[`hero:${id}`], id).toBeUndefined();
      expect(active[`face:${id}`]?.src, id).toBe(faceUrl(portrait));
      expect(faceUrl(portrait), id).not.toBe(url);
    }
    const next = await loadArt(false, {...roster, G31:{...roster.G31, portrait:roster.G29.portrait}});
    expect(next['hero:G31']?.src).toContain('gen_g29_yanliang');
    expect(first['hero:G31']?.src).toContain('gen_g31_wenchou');
  } finally { vi.unstubAllGlobals(); }
});

it('周瑜只注册 G08 原画与同源裁片，废弃键不再解析', () => {
  expect(getGeneralPortraitKey('G08')).toBe('gen_g08_zhouyu');
  expect(getGeneralPortraitKey('G18')).toBeNull();
  expect(faceCrop('gen_g08_zhouyu')).toEqual([132,70,80]);
  for (const key of ['gen_g18_zhouyu','gen_g08_god_zhouyu']) {
    expect(resolveAssetUrl(key)).toBeNull();
    expect(faceUrl(key)).toBeUndefined();
    expect(faceCrop(key)).toEqual(faceCrop('unknown_portrait'));
  }
});

it('每张画像的专用眼位都在原画内，预裁头像为小方图', () => {
  const fallback = faceCrop('unknown_portrait');
  const missing: string[] = [];
  for (const {id, portrait} of rows) {
    const [width,height] = webp(resolveAssetUrl(portrait),portrait);
    const [w,h] = webp(faceUrl(portrait),portrait);
    expect(w,id).toBe(h);
    expect(w,id).toBeGreaterThan(0);
    expect(w,id).toBeLessThanOrEqual(120);
    const crop = faceCrop(portrait);
    expect(crop, id).toHaveLength(3);
    expect(crop.every(Number.isFinite), id).toBe(true);
    const [x, y, span] = crop;
    expect(span, id).toBeGreaterThan(0);
    expect(x - span / 2, id).toBeGreaterThanOrEqual(0);
    expect(y - span * .45, id).toBeGreaterThanOrEqual(0);
    expect(x + span / 2, id).toBeLessThanOrEqual(300);
    expect(y + span * .55, id).toBeLessThanOrEqual(300*height/width);
    if (crop.every((value, i) => value === fallback[i])) missing.push(id);
  }
  expect(missing, '仍在使用通用裁框的武将').toEqual([]);
});

it('检视使用三兵种各自的敌军模板，不退回单兵图', () => {
  for (const kind of ['infantry','cavalry','archer'] as const) {
    webp(enemyUrl(kind),`troop_${kind}_enemy`);
  }
});

it('历史战报按模板取头像，同名、同将多实例和已解雇个体仍按原序号显示', () => {
  const historical:typeof roster = {...roster, G31:{...roster.G31,name:'周瑜'}};
  const lines = ['G08','G08#2','G31#3'].map(hero => ({hero,troop:'archer_1',sent:10,lost:1,kills:1,
    damage:1,xp:1,before:1,after:1,grain:1,reflected:0,seized:0,converted:0}));
  const s = {roster:historical,heroes:{},strategy:{pending:0},cities:{A:{name:'城'}},gear:[],reports:[{
    id:'r',city:'A',day:2,rounds:1,result:'win',lines,drops:[],exchanges:[],
    summary:{defenderTeams:1,defenderInitial:3,defenderLost:3,starvedCount:0},
  }]} as unknown as Campaign;
  const html = renderToStaticMarkup(createElement(Reports,{s,panel:'reports',target:'r',open(){},close(){},run:()=>false,speed(){},rate:0}));
  const body = html.split('<tbody>')[1].split('</tbody>')[0];
  const cells = [...body.matchAll(/<th[^>]*>(.*?)<\/th>/g)].map(m => m[1]);
  for (const [i,id] of ['G08','G08','G31'].entries()) {
    expect(cells[i]).toContain(`src="${faceUrl(historical[id].portrait)}"`);
    expect(cells[i]).toContain(`周瑜 #${i+1}〔${id}〕`);
  }
});
