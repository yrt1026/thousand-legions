import { createRequire } from 'node:module';
import { expect, it } from 'vitest';
import type { Campaign } from '../src/m1/types';

// NODE_PATH=<临时 playwright-core 的 node_modules> M78_SAVE_CHROME=1；只装载存档模块。
// Vite 的内存产物由全新上下文拦截提供，不启动应用、访问服务或接触现有浏览器档案。
it.runIf(process.env.M78_SAVE_CHROME === '1')('生产 Worker：历史增量与同步写盘等价；跨队列快照、恢复、失败、结算', async () => {
  const { chromium } = createRequire(import.meta.url)('playwright-core');
  const { build } = await import('vite');
  const out = await build({configFile:false, logLevel:'error', publicDir:false,
    plugins:[{name:'save-test-entry', resolveId(id) { if (id === 'save-test') return id; },
      load(id) { if (id === 'save-test') return `
        import * as saves from '/src/m1/saves.ts';
        import { saveInBackground } from '/src/m1/saveBridge.ts';
        import { startCampaign, dispatch, retreat } from '/src/m1/world.ts';
        import { hire } from '/tests/m79-fixture.ts';
        import { getCityNeighbors } from '/src/engine/map/pathfinding.ts';
        Object.assign(window,{...saves,saveInBackground,startCampaign,hire,dispatch,retreat,getCityNeighbors});
      `; }}],
    build:{write:false,rollupOptions:{input:'save-test',output:{entryFileNames:'entry.js'}}}});
  if (!('output' in out)) throw new Error('未生成测试入口');
  const browser = await chromium.launch({executablePath:process.env.CHROME_PATH || '/usr/bin/google-chrome',args:['--no-sandbox']});
  try {
    const page = await browser.newPage();
    await page.route('**/*',(route:any) => {
      const path = new URL(route.request().url()).pathname.slice(1);
      if (!path) return route.fulfill({contentType:'text/html',body:'<script type="module" src="/entry.js"></script>'});
      const file = out.output.find(f => f.fileName === path);
      if (!file) return route.abort();
      return route.fulfill({contentType:'text/javascript',body:file.type === 'chunk' ? file.code : file.source});
    });
    await page.goto('http://127.0.0.1/');
    const result = await page.evaluate(async () => {
      const api = window as any;
      const full:boolean[] = [], sizes:number[] = [], chunks:number[] = [];
      let parts = 0, size = 0;
      const send = MessagePort.prototype.postMessage, clone = structuredClone;
      let clonedHistory = false;
      api.structuredClone = (value:any) => {
        if (value?.reports?.length) clonedHistory = true;
        return clone(value);
      };
      MessagePort.prototype.postMessage = function(message:any) {
        if (Array.isArray(message)) {
          parts++;
          size += JSON.stringify(message).length;
        } else if (message?.runId) {
          full.push(!!message.reports || !!parts);
          chunks.push(parts);
          sizes.push(size + JSON.stringify(message).length);
          parts = size = 0;
        }
        send.call(this,message,{});
      };
      let s:Campaign = await api.beginCampaign(api.startCampaign('Worker 边界'));
      api.hire(s,'G31');
      const city = api.getCityNeighbors(s.roads,'home')[0];
      api.dispatch(s,city,[{hero:'G31',troop:'infantry_1',count:10}]);
      api.retreat(s,city);
      // 预置多份完整战报，放大每次都重传历史的回归信号。
      s = api.decode(api.encode(s));
      const report = s.reports[0];
      if ('replay' in report.summary) throw Error('战报不应带回放');
      for (let i=1;i<=128;i++) {
        const id = `${report.id}-${i}`;
        s.reports.push({...report,id,summary:{...report.summary,id}});
      }
      s.marchSerial = s.reports.length;
      report.killGold = undefined;
      const save = api.saveInBackground;
      const first = save(s,true), read = api.readSave(0);
      s.day = 5;
      s.heroes.G31.injuryDaysRemaining = 2;
      s.heroes.G31.status = 'injured';
      const second = save({...s,battles:{}},true), copy = api.readSave(0);
      const oldTitle = report.summary.title;
      report.summary.title = '两次调用之后才变更';
      s.day = 10;
      s.heroes.G31.status = 'idle';
      s.heroes.G31.injuryDaysRemaining = 0;
      await Promise.all([first,second]);
      const a = await read, b = await copy;
      report.summary.title = oldTitle;
      const snapshotOK = [a,b].every(v => v.reports[0].summary.title === oldTitle);
      s.view = {mode:'auto',ids:[]};
      await save(s,true);
      const same = api.encode(await api.readSave(0)) === api.encode(s);
      // 战报数组未换、编号也未换，但场次内容有变化，不能靠旧缓存掩盖坏数据。
      report.rounds++;
      let corrupt = '';
      try { await save(s,true); } catch (e) { corrupt = String(e); }
      report.rounds--;
      await save(s,true);
      const restored = api.decode(api.encode(s));
      restored.reports[0].summary.title = '同编号不同备份';
      await save(restored,true);
      const title = (await api.readSave(0)).reports[0].summary.title;
      restored.wallet.gold = -1;
      let invalid = '';
      try { await save(restored,true); } catch(e) { invalid = String(e); }
      restored.wallet.gold = 1;
      await save(restored,true);
      const invalidReport = restored.reports.at(-1)!;
      invalidReport.reward = NaN as unknown as typeof invalidReport.reward;
      let rejected = false;
      try { await save(restored); } catch (error) { rejected = String(error).includes('战报'); }
      invalidReport.reward = null;
      restored.outcome = 'abandon';
      await Promise.all([save(restored),save(restored)]);
      const settled = await api.readSave(0);
      return {chunks,clonedHistory,snapshotOK,rejected,full, sizes, same, corrupt, day:a.day, injury:b.heroes.G31.injuryDaysRemaining, secondDay:b.day,
        goals:settled.goals,history:'goalHistory' in settled,title,invalid,receipt:restored.receipt,
        persisted:settled.receipt,roundTrip:api.encode(settled) === api.encode(restored)};
    });
    expect(result.clonedHistory).toBe(false);
    expect(result.chunks[0]).toBeGreaterThan(1);
    expect(result.snapshotOK).toBe(true);
    expect(result.rejected).toBe(true);
    expect(result.corrupt).toContain('战报');
    expect(result.full).toEqual([true,false,false,true,true,true,false,true,true,true,true]);
    expect(result.sizes[1]).toBeLessThan(result.sizes[0]/2);
    expect(result).toMatchObject({same:true, day:1, injury:2, secondDay:5, goals:['recruit','dispatch'],history:false,
      title:'同编号不同备份',invalid:expect.stringContaining('战役'),roundTrip:true});
    expect(result.receipt).toEqual({cities:0});
    expect(result.persisted).toEqual(result.receipt);

    // Worker 启动/准备失败：在原队位改走主线程，不读取稍后已变更的战局。
    for (const failure of ['unsupported','prepare','inflight']) {
      await page.reload();
      const check = await page.evaluate(async (failure:string) => {
        const api = window as any;
        const s:Campaign = await api.beginCampaign(api.startCampaign('Worker 回退'));
        s.view = {mode:'auto',ids:[],round:0};
        await api.writeSave(0,s);
        s.view.round = 1;
        let puts = 0;
        const put = IDBObjectStore.prototype.put;
        IDBObjectStore.prototype.put = function(...args) { puts++; return put.apply(this,args); };
        api.Worker = class {
          onmessage!: (e:any)=>void;
          onerror!: (e:ErrorEvent)=>void;
          constructor() { queueMicrotask(() => this.onmessage({data:{ready:failure !== 'unsupported'}})); }
          postMessage(message:any) {
            if (failure === 'prepare') throw new Error('无法传输');
            if (message.commit) queueMicrotask(() => this.onerror(new ErrorEvent('error')));
          }
          terminate() {}
        };
        const saved = api.saveInBackground(s).then(() => true, () => false);
        const copy = api.readSave(0);
        s.view.round = 2;
        const ok = await saved, round = (await copy).view.round;
        await api.saveInBackground(s);
        const putsBeforeFinish = puts, retried = (await api.readSave(0)).view.round;
        s.outcome = 'abandon';
        await api.writeSave(0,s);
        return {ok,round,puts:putsBeforeFinish,retried};
      },failure);
      expect(check,failure).toEqual(failure === 'inflight' ? {ok:false,round:0,puts:1,retried:2}
        : {ok:true,round:1,puts:2,retried:2});
    }
  } finally { await browser.close(); }
},30000);
