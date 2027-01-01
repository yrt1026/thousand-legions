import { expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const hero = { id:'QA1', name:'试将', era:'汉', portrait:'qa', core:'toughness', weights:[1,2,3,4,5], tavern:true,
  skill:{ id:'qa_wall', name:'试守', effect:'wall', troop:'infantry', values:{toughnessRate:100} } };
// §33.1 隔离名册只须有酒馆来源，不能再写入品质或筹备资格。
const starter = { ...hero, id:'QA0', skill:{ ...hero.skill, id:'qa_first', name:'起将技' } };
const initial = JSON.stringify([starter]);

// 仅在子进程固定交错点：真实 rename 返回后、CLI 恢复执行前，下一写者排他占用同名路径。
const hook = `
  import fs from 'node:fs';
  import { syncBuiltinESMExports } from 'node:module';
  const rename = fs.renameSync;
  fs.renameSync = (from,to) => {
    if (process.env.QA_RENAME === 'fail') throw Error('模拟改名失败');
    rename(from,to);
    if (process.env.QA_RENAME === 'handoff') fs.writeFileSync(from,'下一写者',{flag:'wx'});
  };
  syncBuiltinESMExports();
`;

function save(mode:'busy'|'handoff'|'fail') {
  const dir = mkdtempSync(join(tmpdir(),'m4-roster-atomic-'));
  try {
    for (const path of ['scripts/roster.mjs','src/m1/roster.ts','src/m1/growth.params.ts','src/ui/assets/manifest.json']) cpSync(path,join(dir,path));
    const file = join(dir,'src/m1/roster.json'), tmp = file+'.tmp';
    writeFileSync(file,initial);
    if (mode==='busy') writeFileSync(tmp,'已有写者',{flag:'wx'});
    mkdirSync(join(dir,'public/assets/generals'),{recursive:true});
    writeFileSync(join(dir,'src/ui/assets/manifest.json'),JSON.stringify({files:{qa:'/assets/generals/qa.svg'}}));
    writeFileSync(join(dir,'public/assets/generals/qa.svg'),'<svg xmlns="http://www.w3.org/2000/svg"/>');
    writeFileSync(join(dir,'hook.mjs'),hook);
    const res = spawnSync(process.execPath,['--experimental-strip-types','--import','./hook.mjs','scripts/roster.mjs','add','-','--save'],
      {cwd:dir,env:{...process.env,QA_RENAME:mode},encoding:'utf8',input:JSON.stringify(hero)});
    if (res.error) throw res.error;
    return {status:res.status,stderr:res.stderr,contents:readFileSync(file,'utf8'),lock:existsSync(tmp)?readFileSync(tmp,'utf8'):null};
  } finally { rmSync(dir,{recursive:true,force:true}); }
}

it('同名锁忙时拒绝保存，不改名册或已有写者的文件', () => {
  expect(save('busy')).toEqual({status:1,stderr:expect.stringContaining('已有录入任务'),contents:initial,lock:'已有写者'});
});

it('原子替换成功后保留下一写者刚创建的同名文件', () => {
  const result = save('handoff');
  expect(result.status,result.stderr).toBe(0);
  expect(JSON.parse(result.contents)).toEqual([starter,hero]);
  expect(result.lock).toBe('下一写者');
});

it('改名失败时只清理自己创建的临时文件，原名册不变', () => {
  expect(save('fail')).toEqual({status:1,stderr:expect.stringContaining('模拟改名失败'),contents:initial,lock:null});
});
