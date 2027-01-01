import {expect,test} from 'vitest';
import {defaults} from '../src/m1/rules';
import {decode,encode} from '../src/m1/saves';
import {advance,dispatch,retreat,roundDays} from '../src/m1/world';
import {staffed} from './m79-fixture';

function trial() {
  const values={...defaults(),'guard.1.teams.max':1,'guard.1.base':250,'guard.1.bravery':140,'guard.1.toughness':1,
    'guard.1.agility':1,'combat.defender.drain':1000,'troop.archer.gridRange':30,'troop.infantry.gridRange':30,'troop.cavalry.gridRange':30};
  return staffed('跨战经验',['G29'],{name:'守军吸血重战',values});
}

test('§16 预置试调：守军吸血后全撤、存读、复攻，个人与共享经验不重开，实杀照记',()=>{
  let s=trial(), actual=0, credited=0;
  const ids=new Set<string>();
  for(let i=0;i<4;i++) {
    dispatch(s,'A',[{hero:'G29',troop:'archer_1',count:500}]);
    expect(s.battles.A).toMatchObject({round:0,startedDay:s.day});
    s=decode(encode(s));
    advance(s,roundDays(s.rules));
    const target=s.battles.A.units.find(u=>u.side==='defender')!;
    ids.add(target.garrisonTeamId!);
    expect(target.count).toBeGreaterThan(target.maxCount);
    expect(target.totalDamageTaken).toBeGreaterThan(0);
    s=decode(encode(s));
    retreat(s,'A');
    s=decode(encode(s));
    const team=s.cities.A.garrisonUnits.find(t=>t.id===target.garrisonTeamId)!;
    const line=s.reports[0].lines[0];
    expect(team.count).toBe(team.maxCount);
    expect(line.kills).toBe(target.totalDamageTaken);
    actual+=line.kills;
    credited+=line.xp;
    expect.soft(credited).toBe(Math.min(actual,team.maxCount));
    expect.soft(team.xpSpent).toBe(Math.min(actual,team.maxCount));
    expect.soft(s.sharedXP).toBeCloseTo(Math.min(actual,team.maxCount)/10);
  }
  expect(ids.size).toBe(1);
  expect(actual).toBeGreaterThan(s.cities.A.garrisonUnits[0].maxCount);
  expect(s.reports[0].lines[0].xp).toBe(0);
});

test('§16 存档拒绝非法的守军跨战已计经验兵数',()=>{
  const s=trial();
  dispatch(s,'A',[{hero:'G29',troop:'archer_1',count:500}]);
  expect(s.battles.A.round).toBe(0);
  retreat(s,'A');
  const team=s.cities.A.garrisonUnits[0];
  for(const invalid of [-1,0.5,team.maxCount+1]) {
    team.xpSpent=invalid;
    expect(()=>encode(s)).toThrow(/守军/);
  }
});
