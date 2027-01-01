import { readFileSync } from 'node:fs';
import { createElement as h } from 'react';
import { renderToStaticMarkup as render } from 'react-dom/server';
import { expect, it } from 'vitest';
import { CampaignMap } from '../src/m1/CampaignMap';
import { MiniFace, Portrait } from '../src/m1/panelsShared';
import { ROSTER } from '../src/m1/roster';
import type { Campaign } from '../src/m1/types';
import { resolveAssetUrl } from '../src/ui/assets/AssetRegistry';

it('发行资源清单中的每个逻辑键都指向仓库内的非空文件', () => {
  const manifest = JSON.parse(readFileSync('public/assets/manifest.json','utf8')) as {files:Record<string,string>};
  expect(JSON.parse(readFileSync('src/ui/assets/manifest.json','utf8'))).toEqual(manifest);
  expect(Object.keys(manifest.files).length).toBeGreaterThan(0);
  for (const [key,url] of Object.entries(manifest.files)) {
    expect(url, key).toMatch(/^\/assets\/[\w./-]+$/);
    expect(readFileSync(`public${url}`,'utf8').length, key).toBeGreaterThan(0);
  }
  expect(ROSTER.G08.portrait).toBe('gen_g08_zhouyu');
  expect(readFileSync('src/m1/art/vfx/vfx_g08_zhouyu.webp').length).toBeGreaterThan(0);
});

it('名册武将的原画与小头像均能解析到随包资源', () => {
  for (const [id,hero] of Object.entries(ROSTER)) {
    const url = `/src/m1/art/generals/${hero.portrait}.webp`;
    expect(readFileSync(`src/m1/art/generals/${hero.portrait}.webp`).length, id).toBeGreaterThan(0);
    expect(readFileSync(`src/m1/art/generals/faces/${hero.portrait}.webp`).length, id).toBeGreaterThan(0);
    expect(resolveAssetUrl(hero.portrait), id).toBe(url);
    expect(render(h(Portrait,{hero,large:true}))).toContain(`src="${url}"`);
    for (const card of [h(Portrait,{hero}), h(MiniFace,{hero,name:hero.name})]) {
      const html = render(card);
      expect(html.match(/<img src="([^"?]+)/)?.[1], id).toBe(`/src/m1/art/generals/faces/${hero.portrait}.webp`);
      expect(html).not.toContain(url);
    }
  }
});

it('地图实际节点按身份、等级取图；关隘和普通四级城都是 inner，占领后不重复绘制', () => {
  const keys = ['capital','stockade','palisade','walled','county','prefecture','citadel','luoyang_boss','pass'];
  const cities = keys.map((name,x) => ({
    name, x, y:0, id:x === 0 ? 'home' : x === 7 ? 'LY' : name,
    kind:x === 0 ? 'capital' : x === 7 ? 'luoyang' : 'inner',
    tier:x === 8 ? 4 : x, gate:x === 8, strong:x === 6, owner:x ? 'neutral' : 'player',
  }));
  const s = {cities:Object.fromEntries(cities.map(c => [c.id,c])),roads:[],reports:[],battles:{}} as unknown as Campaign;
  const map = () => render(h(CampaignMap,{s,selected:'pass',select(){},watch(){}}));
  const html = map();
  for (const c of cities) {
    const node = html.split(`data-testid="city-${c.id}"`)[1].split('</button>')[0];
    expect(node).toContain(`src="/src/m1/art/map/city_${c.name}.webp"`);
  }
  expect(html).toContain('marker_strong.webp');
  expect(html).toContain('marker_road_grain.webp');
  s.cities.county.owner = 'player';
  expect(map()).not.toContain('city_county.webp');
});
