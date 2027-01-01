import { readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import manifest from '../public/assets/manifest.json' with { type: 'json' };
import { coreChoices, coreName, describeSkill, five, heroParams, readRoster, recommend, templates } from '../src/m1/roster.ts';
import { params } from '../src/m1/growth.params.ts';

const file = fileURLToPath(new URL('../src/m1/roster.json',import.meta.url));
const usage = `Thousand Legions 武将名册编辑器（开发侧）
npm run roster -- list | templates | validate
npm run roster -- show 编号 [等级 [勇武,智谋,坚韧,敏捷,统帅]]
npm run roster -- add 文件 [--save]
npm run roster -- copy 原编号 修改文件 [--save]
npm run roster -- edit 编号 修改文件 [--save]
文件为 JSON 对象，- 表示标准输入。未指定 --save 仅校验和预览。
名册内所有武将均可招募。
新增、复制须指定配装核心属性 core：${coreChoices.join(' / ')}。双属性等权，不影响推荐兵种。

skill 本身为第 1 档，level 省略或填 1；固定档不填 stages 或设 []。
升档用 skill.stages 依次列出后续档；每档须填严格递增的 level 和完整 values。
时机 timing、条件 condition、目标 target、范围形状 shape、兵种 troop 只能用 templates 中的组合，
首档须指定兵种，其余省略时沿用模板。values 必填 fields 中各项，可选项见 optional。
每档 scaling 按模板 scalable 中的效果字段独立指定五维：bravery / intellect / toughness / agility / leadership。
线性例：{"damage":{"stat":"toughness","perPoint":0.1}}；突破例：{"side":{"stat":"intellect","first":600,"factor":4,"step":2}}。
仅天雷的眩晕概率支持智谋突破，必须给上限，基础概率不得超过上限：
{"stun":{"stat":"intellect","first":250,"factor":4,"step":5,"cap":40}}。
编辑时首档 values 按字段合并，scaling、stages 整体替换。换机制不继承原档。
示例：npm run roster -- show G08 15 100,250,80,120,150（指定最终五维，不写入）`;

const eligibility = d => `配装核心属性：${coreName(d)}`;

function portraits(roster) {
  const errors = [];
  for (const d of Object.values(roster)) {
    const path = manifest.files[d.portrait];
    const stat = statSync(new URL(`../public${path}`,import.meta.url),{throwIfNoEntry:false});
    if (!stat?.isFile() || !stat.size) errors.push(`${d.id}：头像资源缺失或为空 ${d.portrait} ${path}`);
  }
  if (errors.length) throw Error(errors.join('\n'));
}

function preview(d,roster,at,points) {
  const values = Object.fromEntries([...params,...heroParams(roster)].map(p => [p.key,p.value]));
  const selected = at === undefined ? undefined : Number(at);
  if (at !== undefined && (!/^\d+$/.test(at) || !Number.isSafeInteger(selected) || selected < 1)) throw Error('预览等级须为正整数');
  let custom;
  if (points !== undefined) {
    const nums = points.split(',');
    if (nums.length !== 5 || nums.some(x => !/^\d+$/.test(x) || !Number.isSafeInteger(Number(x)))) {
      throw Error('最终五维请按勇武,智谋,坚韧,敏捷,统帅输入五个非负整数');
    }
    const [bravery,intellect,toughness,agility,leadership] = nums.map(Number);
    custom = {bravery,intellect,toughness,agility,leadership};
  }
  console.log(JSON.stringify(d,null,2));
  console.log(eligibility(d));
  const levels = new Set([1,2,40,...(d.skill.stages ?? []).map(row => row.level)]);
  if (selected) levels.add(selected);
  for (const level of [...levels].sort((a,b) => a-b)) {
    const a = custom ?? five(d,level,values), rec = recommend(d,a,values);
    const troop = {cavalry_1:'骑兵',infantry_1:'步兵',archer_1:'弓兵'}[rec.troop];
    console.log(`${level === selected ? '当前 · ' : ''}Lv.${level} ${custom ? '指定五维' : '裸值'} · 勇武 ${a.bravery} 智谋 ${a.intellect} 坚韧 ${a.toughness} 敏捷 ${a.agility} 统帅 ${a.leadership} · 默认${troop} · ${rec.reason}`);
    console.log(`${d.name} · ${d.skill.name}：${describeSkill(d,values,level,a)}`);
  }
}

const object = x => !!x && typeof x === 'object' && !Array.isArray(x);
function merge(base,patch) {
  const d = {...base,...patch};
  if (object(patch.skill)) {
    const s = patch.skill;
    if ('effect' in s && s.effect !== base.skill.effect) {
      // 换机制时不继承旧时机、兵种、条件或数值。
      d.skill = {id:base.skill.id,name:base.skill.name,...s};
    } else {
      d.skill = {...base.skill,...s};
      if (object(s.values)) d.skill.values = {...base.skill.values,...s.values};
    }
  }
  return d;
}

function save(before,roster) {
  const tmp = `${file}.tmp`;
  const next = `[\n  ${Object.values(roster).map(d => JSON.stringify(d)).join(',\n  ')}\n]\n`;
  // 同目录排他新建，锁定后再核对原文，避免并行编辑相互覆盖。
  try { writeFileSync(tmp,'',{flag:'wx'}); }
  catch (err) { if (err.code === 'EEXIST') throw Error(`已有录入任务或残留临时文件 ${tmp}`); throw err; }
  try {
    writeFileSync(tmp,next,{flush:true});
    if (readFileSync(file,'utf8') !== before) throw Error('名册已被修改，请重新打开');
    renameSync(tmp,file);
  } catch (err) {
    // 改名成功后，同名路径可能已由下一写者占用；仅失败时清理。
    rmSync(tmp,{force:true});
    throw err;
  }
  console.log('已保存；重载开发页面或重建后仅用于新局。');
}

function main(args) {
  if (!args.length || args[0] === '--help') return console.log(usage);
  const before = readFileSync(file,'utf8');
  const rows = JSON.parse(before), roster = readRoster(rows);
  const persist = args.at(-1) === '--save';
  if (persist) args.pop();
  const [cmd,id] = args;
  const length = {list:1,templates:1,validate:1,add:2,copy:3,edit:3};
  const validLength = cmd === 'show' ? args.length >= 2 && args.length <= 4 : length[cmd] === args.length;
  if (!validLength || (persist && !['add','edit','copy'].includes(cmd))) throw Error(usage);
  if (cmd === 'templates') return console.log(JSON.stringify(templates,null,2));
  if (cmd === 'list') {
    for (const d of rows) console.log(`${d.id} ${d.name}（${d.era}）${d.skill.name} ${d.portrait} · ${eligibility(d)}`);
    return;
  }
  if (cmd === 'validate') {
    portraits(roster);
    return console.log(`校验通过：${rows.length} 将`);
  }
  if (cmd !== 'add' && !Object.hasOwn(roster,id)) throw Error(`未知武将编号 ${id}`);
  if (cmd === 'show') {
    portraits(roster);
    return preview(roster[id],roster,args[2],args[3]);
  }
  const src = args.at(-1);
  const input = JSON.parse(readFileSync(src === '-' ? 0 : src,'utf8'));
  if (!object(input)) throw Error('录入文件须为一个 JSON 对象');
  if (cmd !== 'edit' && !Object.hasOwn(input,'core')) throw Error(`新增、复制须指定核心属性 core：${coreChoices.join('、')}`);
  const d = cmd === 'add' ? input : merge(roster[id],input);
  if (d.skill?.effect === 'auto') {
    const fields = ['troop','timing','condition','target'];
    const matches = Object.entries(templates).filter(([,t]) => fields.every(k => d.skill[k] === t[k]));
    if (matches.length !== 1) throw Error(`不支持的组合：${fields.map(k => `${k}=${d.skill[k] ?? '缺项'}`).join('、')}；请查 templates`);
    d.skill.effect = matches[0][0];
  }
  if (cmd === 'edit') {
    if (d.id !== id) throw Error('编辑不可改变武将编号，新版本请复制');
    rows[rows.findIndex(row => row.id === id)] = d;
  } else rows.push(d);
  const next = readRoster(rows);
  portraits(next);
  preview(d,next);
  if (persist) save(before,next);
  else console.log('仅预览，未保存。');
}
try { main(process.argv.slice(2)); }
catch (err) { console.error(err.message); process.exitCode = 1; }
