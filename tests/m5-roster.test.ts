import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { expect, it } from 'vitest';
import { ROSTER, describeSkill, heroParams, readRoster, validateRoster } from '../src/m1/roster';

it('§33.1/4 仅29个酒馆模板，无筹备或品质；重做技能、条件、数值注册一致', () => {
  const all = Object.values(ROSTER);
  const expected = Array.from({length:31},(_,i)=>`G${String(i+1).padStart(2,'0')}`).filter(id=>!['G18','G30'].includes(id));
  expect(all.map(d=>d.id).sort()).toEqual(expected);
  expect(all.filter(d=>'prep' in d || 'grade' in d || d.tavern===false)).toEqual([]);
  const params = heroParams(ROSTER);
  for (const [id,name,troop,weights,skill,values,condition] of [
    ['G22','太史慈','archer',[4,2,2,5,2],'双戟连珠',{segments:2,distance:2,damage:35,rangeBonus:0},/距离.*2 格/],
    ['G23','许褚','infantry',[5,1,5,1,3],'虎痴',{toughnessRate:50,threshold:50,damage:150,side:3,shield:25},/入场.*50%/],
    ['G25','甘宁','cavalry',[4,1,3,5,2],'百骑劫营',{segments:4,movedSegments:2},/首.*4 段.*移动.*2 段/],
  ] as const) {
    const d = ROSTER[id];
    expect(d).toMatchObject({name,weights,skill:{name:skill,troop}});
    expect(d.skill.values).toEqual(values);
    expect(describeSkill(d,{})).toMatch(condition);
    const prefix = `skill.${d.skill.id}.`;
    const fields = params.filter(p => p.key.startsWith(prefix) && !p.key.slice(prefix.length).includes('.'));
    expect(fields.every(p => p.when === '新战斗')).toBe(true);
    expect(Object.fromEntries(fields.map(p => [p.key.slice(prefix.length), p.value]))).toEqual(values);
  }
});

it('§29 模板编号不含 #，旧编号样式也须单独录入并校验独有技能', () => {
  const d = { ...ROSTER.G31, id:'G31_001', name:ROSTER.G31.name + '001', tavern:true };
  expect(() => readRoster([ROSTER.G31,d])).toThrow(/重复独有技能/);
  const own = { ...d, skill:{...d.skill,id:'variant',name:'新技能'} };
  expect(readRoster([ROSTER.G31,own])[own.id]).toEqual(own);
  expect(() => readRoster([ROSTER.G31,{...own,id:'G31#2'}])).toThrow(/编号非法/);
});

it('拒绝空表、无酒馆来源、旧资格与品质、重名技能和非法阈值', () => {
  const r = structuredClone(ROSTER);
  r.G21.tavern = false;
  r.G01.prep = true;
  r.G04.grade = '红';
  r.G09.skill.name = r.G27.skill.name;
  const errors = validateRoster(r).join('；');
  expect(() => readRoster([])).toThrow(/空/);
  for (const id of ['G21','G01','G04']) expect(errors).toContain(id);
  expect(errors).toMatch(/重复独有技能/);
  expect(() => readRoster([{...ROSTER.G02,tavern:1}])).toThrow(/酒馆|tavern/);
  for (const [id,key,x] of [['G22','distance',-1],['G23','threshold',101]] as const) {
    const data = structuredClone(ROSTER);
    data[id].skill.values[key] = x;
    expect(validateRoster(data).join('；')).toContain(key);
  }
});

it('开发 CLI 实际复制、保存、重开、编辑；旧字段及无效来源不落盘', () => {
  // 只在测试专属临时副本验证写入，不触碰开发名册。
  const dir = mkdtempSync(join(tmpdir(),'m5-roster-cli-'));
  try {
    for (const path of ['src/m1','src/ui/assets','scripts']) mkdirSync(join(dir,path),{recursive:true});
    for (const path of ['scripts/roster.mjs','src/m1/roster.ts','src/m1/roster.json','src/m1/growth.params.ts','src/ui/assets/manifest.json']) copyFileSync(path,join(dir,path));
    symlinkSync(join(process.cwd(),'public'),join(dir,'public'),'dir');
    const cli = (args:string[], input?:object) => spawnSync(process.execPath,['--experimental-strip-types','scripts/roster.mjs',...args],
      {cwd:dir,encoding:'utf8',input:JSON.stringify(input)});
    const file = join(dir,'src/m1/roster.json');
    const copy = cli(['copy','G31','-','--save'],{id:'NEW',core:ROSTER.G31.core,skill:{id:'new_skill',name:'试守'}});
    expect(copy.status,copy.stderr).toBe(0);
    const preview = cli(['show','NEW']).stdout;
    expect(preview).toContain('试守');
    expect(preview).not.toMatch(/品质|筹备|grade|prep|undefined/);
    // 开发源表与运行时各增加一个模板。
    expect(JSON.parse(readFileSync(file,'utf8'))).toHaveLength(30);
    const runtime = spawnSync(process.execPath,['--experimental-strip-types','--input-type=module','-e',
      `import { ROSTER,validateRoster } from './src/m1/roster.ts';
       console.log(JSON.stringify([Object.keys(ROSTER).length,ROSTER.NEW.skill.id,validateRoster(ROSTER)]))`],
      {cwd:dir,encoding:'utf8'});
    expect(runtime.status,runtime.stderr).toBe(0);
    expect(JSON.parse(runtime.stdout)).toEqual([30,'new_skill',[]]);
    expect(cli(['edit','NEW','-','--save'],{name:'试将',skill:{values:{damage:230}}}).status).toBe(0);
    const list = cli(['list']).stdout;
    expect(list).toMatch(/NEW 试将.*试守/);
    expect(list).not.toMatch(/筹备|品质|undefined|神周瑜|^G(?:18|30) /m);
    const before = readFileSync(file,'utf8');
    const saved = readRoster(JSON.parse(before));
    expect(saved.NEW.skill.values).toEqual({...ROSTER.G31.skill.values,damage:230});
    expect(saved.G31).toEqual(ROSTER.G31);
    for (const bad of [{prep:false},{grade:'蓝'},{tavern:false}]) {
      expect(cli(['edit','NEW','-','--save'],bad).status).toBe(1);
      expect(readFileSync(file,'utf8')).toBe(before);
    }
    expect(cli(['validate']).status).toBe(0);
  } finally { rmSync(dir,{recursive:true,force:true}); }
});
