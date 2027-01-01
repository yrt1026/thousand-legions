import { expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { Dispatch, initialDraft, Summary } from '../src/m1/App';
import { Contributions } from '../src/m1/panelsShared';
import { creditGrowth } from '../src/m1/skillGrowth';
import { suitable } from '../src/m1/strategy.params';
import { dispatch, finish, retreat } from '../src/m1/world';
import { frontierOrigins } from '../src/m1/worldMap';
import { staffed } from './m79-fixture';

it('§33 借力保底看坚壁的坚韧系数，不受遗留发动率和反弹率影响', () => {
  const s = staffed('借力保底',['G04','G31']);
  const current = s.rules;
  expect(current['skill.wall.proc']).toBeUndefined();
  expect(current['skill.wall.reflect']).toBeUndefined();
  expect(current['skill.wall.reflect.perPoint']).toBeUndefined();
  s.rules = {...current, 'skill.wall.reflect':0, 'skill.wall.reflect.perPoint':0};
  expect(suitable(s,'借力')).toBe(true);
  s.rules['skill.wall.proc'] = 0;
  expect(suitable(s,'借力')).toBe(true);
  s.rules = {...current, 'skill.G04.toughnessRate':0};
  expect(suitable(s,'借力')).toBe(false);
  s.rules['skill.wall.proc'] = 100;
  s.rules['skill.wall.reflect'] = 100;
  s.rules['skill.wall.reflect.perPoint'] = 1;
  expect(suitable(s,'借力')).toBe(false);
});

it('§32.3 主动结束时，未结会战损兵含已损新兵；超额兵不抵消其他队损兵', () => {
  const s = staffed('中止损兵',['G09','G31']);
  const city = Object.keys(s.cities).find(id => frontierOrigins(s,id).includes('home'))!;
  s.rules['growth.perLeadership'] = 10;
  dispatch(s,city,['G09','G31'].map(hero => ({hero,troop:'infantry_1',count:100})));
  const b = s.battles[city], liu = b.units.find(u => u.generalId === 'G09')!;
  creditGrowth(b,liu,100);
  expect(liu).toMatchObject({initialCount:100,recruits:10,count:110});
  liu.count -= 3;
  b.units.find(u => u.generalId === 'G31')!.count += 5;
  finish(s);
  expect(s.abandoned).toEqual([city]);
  expect(renderToStaticMarkup(createElement(Summary,{s}))).toContain('损兵 <b>3</b>');
});

it('§33 增援和新战均按常规军略预览、移动与耗粮，遗留坚壁开关无效', () => {
  const s = staffed('坚壁增援',['G31','G04']);
  const target = Object.keys(s.cities).find(id => frontierOrigins(s,id).includes('home'))!;
  s.strategy.chosen = ['神行'];
  dispatch(s,target,[{hero:'G31',troop:'infantry_1',count:50}]);
  const draft = initialDraft(s,target), order = draft.orders.G04;
  order.count = 100;
  order.wall = true;
  draft.team = [order.hero];
  const book = {last:{target,draft},troops:new Map()};
  const preview = renderToStaticMarkup(createElement(Dispatch,{s,target,book}));
  expect(preview).not.toContain('wall-G04');
  expect(preview).not.toContain('坚壁，本队不生效');
  expect(preview).toContain('首轮粮耗 30');
  expect(preview).toContain('data-ready-effect="神行"');
  dispatch(s,target,[order]);
  const battle = s.battles[target], cao = battle.units.find(u => u.generalId === order.hero)!;
  expect(battle.m1!.units[cao.uid].wall).toBe(false);
  expect(cao).toMatchObject({gridMove:2,firstMoveBonus:1});
  retreat(s,target);
  const next = renderToStaticMarkup(createElement(Contributions,{s,order}));
  expect(next).toContain('正常行动和耗粮');
  expect(next).not.toContain('坚壁，本队不生效');
});
