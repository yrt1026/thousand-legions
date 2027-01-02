import { expect, it, vi } from 'vitest';
import { type Event, type Unit, layout } from '../src/m1/m2Field';
import { drawUnits } from '../src/m1/m2Units';
import { type Art, loadArt, paintTerrain } from '../src/m1/m2Terrain';
import { ROSTER } from '../src/m1/roster';
import manifest from '../public/assets/manifest.json';

const field = { cols: 12, rows: 9, entrances: [], cityDefenseBonusPct: 0 };
const view = layout(field, 840, 600);
const hero:Unit = { uid:'a', side:'attacker', generalId:'G16#2', name:'典韦', col:2, row:4,
  category:'infantry', tier:1, count:80, maxCount:100 };
const targets:Unit[] = [4,5,6,7].map(col=>({...hero, col, generalId:undefined, side:'defender', uid:`d${col}`}));
const reaction:Event = { round:2, side:hero.side, actorUid:hero.uid, actorName:hero.name, from:hero,
  action:'counter', skillName:'反击', message:'反击', areaCenter:targets[1], areaSide:5,
  targetUids:targets.map(u=>u.uid), targetPositions:targets,
  targetResults:targets.map(({uid},i)=>({uid,...[{killed:7},{dodged:true},{blocked:true},{killed:12}][i]})) };
const image = () => ({width:128,height:128,src:''} as HTMLImageElement);
function pen() {
  const draws:{img:HTMLImageElement; rect:number[]}[] = [], text:string[] = [];
  const ctx = new Proxy({
    drawImage(img:HTMLImageElement,...rect:number[]){ draws.push({img,rect}); },
    measureText:(s:string)=>({width:s.length*12}), fillText:(s:string)=>text.push(s),
  },{get:(o,k)=>Reflect.get(o,k)??(()=>{})}) as unknown as CanvasRenderingContext2D;
  return { draws, text, ctx };
}
function show(event:Event, art:Art, actor=hero, t=.55) {
  const out=pen();
  drawUnits(out.ctx,view,{field,units:[actor,...targets],events:[event],rate:1,round:2,shot:{event,t}},art,[],1,undefined,ROSTER);
  return out;
}

it('反击按技能来源辨认，不按字样；一张专属图只在各命中格分别出现，闪避与未破防仍报数',()=>{
  const skill=image(), basic=image(), art={'skill:G16':skill,vfx_blade_crescent:basic};
  const e={...reaction,skillId:'evil_guard' as Event['skillId']};
  const {draws,text}=show(e,art);
  const hits=draws.filter(d=>d.img===skill);
  expect(hits).toHaveLength(2);
  expect(hits.map(({rect:[x,y,w,h]})=>{
    expect(w).toBeLessThanOrEqual(view.ch*1.25);
    expect(w).toBe(h);
    return x+w/2;
  })).toEqual([targets[0],targets[3]].map(u=>expect.closeTo(view.point(u).x)));
  expect(text).toEqual(expect.arrayContaining(['−7','闪避','未破防','−12']));
  const gear=show(reaction,art).draws;
  expect(gear.some(d=>d.img===skill)).toBe(false);
  expect(gear.filter(d=>d.img===basic)).toHaveLength(2);
  expect(show(e,art,hero,.15).draws.some(d=>d.img===skill)).toBe(false);
  expect(show({...reaction,action:'skill'},art).draws.filter(d=>d.img===skill)).toHaveLength(2);
});

it('附技按事件标识提示技能名，不提前泄露吸血；护盾与军略同名时只在武将技目标处显示专属图',()=>{
  const skill=image(), shield=image(), art={'skill:G27':skill,status_shield:shield};
  const actor={...hero,generalId:'G27#2'};
  const event:Event={...reaction,action:'buff',skillName:undefined,skillId:'green_sac',drained:9,
    targetUids:[actor.uid],targetPositions:[actor],targetResults:[{uid:actor.uid,shieldHp:20}]};
  const early=show(event,art,actor,.1).text.join('');
  expect(early).toContain(ROSTER.G27.skill.name);
  expect(early).not.toContain('吸血');
  const hit=show(event,art,actor);
  expect(hit.draws.map(d=>d.img)).toEqual(expect.arrayContaining([skill,shield]));
  expect(hit.text.join('')).toContain('吸血 +9');
  expect(show({...event,skillId:undefined,skillName:ROSTER.G27.skill.name},art,actor).draws.some(d=>d.img===skill)).toBe(false);
});

it('已退场来源的火场仍在真实目标上命中，不向换防者借施法位置或命中位置',()=>{
  const fire=image(), actor={...hero,generalId:'G19',initialCount:100};
  const event:Event={...reaction,action:'dot',skillName:'火烧连营',targetUids:[targets[0].uid],
    targetPositions:[targets[0]],targetResults:[{uid:targets[0].uid,killed:3}]};
  function draw(target:Unit) {
    const out=pen();
    drawUnits(out.ctx,view,{field,units:[{...hero,uid:'b'},target],roster:[actor],rate:1,round:2,events:[event],
      shot:{event,t:.5}},{'skill:G19':fire},[],1,undefined,ROSTER);
    expect(out.text.join('')).not.toContain('火烧连营');
    return out.draws.filter(d=>d.img===fire);
  }
  expect(draw(targets[0])).toHaveLength(1);
  expect(draw({...targets[0],uid:'d12'})).toHaveLength(0);
});

it('按参战模板加载指纹图、复用解码；地格不叠加虚构守区，单兵组成方阵并切换动作',async()=>{
  const decoded:string[]=[];
  vi.stubGlobal('Image',class {src='';width=96;height=96;async decode(){decoded.push(this.src);}});
  vi.stubGlobal('fetch',async()=>Response.json(manifest));
  try {
    const art=await loadArt(false,ROSTER,['G16#2','G16','G08']);
    expect(art['skill:G16']?.src).toContain('vfx_g16_dianwei');
    expect(art['skill:G08']?.src).toContain('vfx_g08_zhouyu');
    expect(art['skill:G01']).toBeUndefined();
    expect(decoded.some(url=>/city_|biome_|gen_g01/.test(url))).toBe(false);
    const next=await loadArt(true,ROSTER,['G16']);
    expect(next['skill:G16']).toBe(art['skill:G16']);
    expect(new Set(decoded).size).toBe(decoded.length);
    const background=pen();
    paintTerrain(background.ctx,view,field,art);
    const tiles=background.draws.filter(d=>d.img.src.includes('tile_battle_'));
    expect(tiles.length).toBeGreaterThan(0);
    expect(new Set(tiles.map(d=>d.img)).size).toBe(3);
    expect(background.text.join('')).not.toMatch(/防 区|城 区/);
    const imperial=pen();
    paintTerrain(imperial.ctx,view,{...field,isLuoyang:true,cityDefenseBonusPct:40},art);
    expect(imperial.draws.some(d=>d.img.src.includes('tile_battle_imperial'))).toBe(true);
    const fortified=pen();
    paintTerrain(fortified.ctx,view,{...field,cityDefenseBonusPct:25},art);
    expect(fortified.draws.some(d=>d.img.src.includes('tile_battle_fortress'))).toBe(true);
    const count=(e:Event,suffix:string)=>show(e,art).draws.filter(d=>d.img.src.includes(`troop_infantry_${suffix}`)).length;
    expect(count(reaction,'attack')).toBeGreaterThanOrEqual(4);
    expect(count({...reaction,action:'move'},'move')).toBeGreaterThanOrEqual(4);
    expect(count(reaction,'enemy')).toBeGreaterThanOrEqual(4*targets.length);
  } finally { vi.unstubAllGlobals(); }
});
