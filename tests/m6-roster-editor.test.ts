import { expect, it } from 'vitest';
import { cpSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { heroParams, readRoster, skillAt } from '../src/m1/roster';

it('§16 真实命令在隔离名册内新增升档、重开、复制、改回固定档，错误不落盘', () => {
  const dir = mkdtempSync(join(tmpdir(),'m6-roster-'));
  const file = 'src/m1/roster.json';
  const before = readFileSync(file,'utf8');
  try {
    for (const src of [file,'src/m1/roster.ts','src/m1/growth.params.ts','src/ui/assets/manifest.json','scripts/roster.mjs','package.json',
      'public/assets/manifest.json','public/assets/generals']) cpSync(src,join(dir,src),{recursive:true});
    const contents = () => readFileSync(join(dir,file),'utf8');
    const run = (args: string, input?: unknown, ok = true) => {
      const res = spawnSync(process.execPath,['--experimental-strip-types','scripts/roster.mjs',...args.split(' ')],
        {cwd:dir, encoding:'utf8',input:JSON.stringify(input)});
      const log = res.stdout + res.stderr;
      expect(res.status,log).toBe(ok ? 0 : 1);
      return log;
    };
    // §33.1 火攻随 G18 退役；咆哮仍可独立录入线性倍率和方形突破。
    const custom = {id:'QA',name:'演武',era:'汉',portrait:'gen_g29_yanliang',core:'intellect',weights:[1,1,1,1,1],
      skill:{id:'ember',name:'余烬',effect:'roar',troop:'infantry',level:1,values:{proc:100,damage:40,side:1,roundLimit:1,shred:15,turns:2},
        stages:[{level:7,shape:'方形',values:{proc:80,damage:55,side:3,roundLimit:2,battleLimit:5,shred:20,turns:3},
          scaling:{side:{stat:'agility',first:50,factor:2,step:2},damage:{stat:'bravery',perPoint:0.5}}}]}};
    expect(run('add -',custom)).toMatch(/Lv\.7.*第 2 档.*每轮至多 2 次.*每战至多 5 次/s);
    expect(contents()).toBe(before);
    expect(run('add - --save',custom)).toContain('已保存');
    const preview = run('show QA 88 20,100,2,100,3');
    expect(preview).toMatch(/Lv\.88.*第 2 档.*7×7.*65%.*敏捷达 200.*还差 100/s);
    expect(run('show QA 88 20,100,2,,3',undefined,false)).toContain('五维');
    expect(run('copy QA - --save',{id:'QB',core:'bravery',skill:{id:'ember2',name:'余烬二'}})).toContain('已保存');
    const saved = contents();
    expect(run('edit QB - --save',{skill:{stages:[{level:1,values:{}}]}},false)).toMatch(/严格递增/);
    expect(contents()).toEqual(saved);
    expect(run('edit QB - --save',{skill:{stages:[],values:{damage:99}}})).toContain('已保存');
    expect(run('show QB 999')).toMatch(/Lv\.999.*第 1 档.*99%/s);
    expect(run('validate')).toContain('校验通过');
    const r = readRoster(JSON.parse(contents()));
    expect([r.QA.core,r.QB.core]).toEqual(['intellect','bravery']);
    const v = Object.fromEntries(heroParams(r).map(p => [p.key,p.value]));
    expect(v['skill.ember.stage2.damage.perPoint']).toBe(0.5);
    expect(v['skill.ember2.stage2.damage.perPoint']).toBeUndefined();
    expect(skillAt(r.QA,7,{...v,'skill.ember.stage2.damage.perPoint':0.25},
      {bravery:20,intellect:100,toughness:2,agility:100,leadership:3}).values.damage).toBe(60);
    expect(readFileSync(file,'utf8')).toBe(before);
  } finally {
    rmSync(dir,{recursive:true,force:true});
  }
},20000);
