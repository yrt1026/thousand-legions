import { useState } from 'react';
import type { GarrisonTeamState } from '../types/state';
import type { Campaign } from './types';
import { intel, type CampaignCity } from './worldMap';
import { labels } from './world.params';
import { strategyRules } from './strategy';
import { cycleRules, firstGearRow } from './cycle';
import { grades } from './forge.params';
import { ArtGlyph } from './ArtGlyph';
import './campaignMap.css';

const range = (lo:number, hi:number) => lo === hi ? String(lo) : `${lo}～${hi}`;
const emblem = {必中:'hit',破防:'pierce',反击:'counter',铁壁:'iron'};

function EliteBook({teams,remaining,rules}:{teams:GarrisonTeamState[];remaining:Map<string,number>;rules:Campaign['rules']}) {
  const [page, flip] = useState(0);
  const pages = Math.ceil(teams.length/10);
  const text = {
    必中:'直接攻击忽略闪避', 破防:'视防御为零，仍可闪避',
    反击:`受直接攻击时 ${rules['combat.eliteCounter']}% 反击`, 铁壁:`防御再乘 ${rules['guard.ironMult']}`,
  };
  if (!pages) return <small>已查明：本城无精英</small>;
  return <details data-testid="elite-book">
    <summary><ArtGlyph name="hud_elite" size={18}/> 已发现精英 {teams.length} 队 · 兵攻防 ×{rules['guard.eliteMult']}</summary>
    <div className="intel-elites" key={page}>
      {teams.slice(page*10,page*10+10).map(g => {
        const n = remaining.get(g.id) ?? g.count;
        return <p key={g.id}>
          <strong><ArtGlyph name={`status_elite_${emblem[g.elite!]}`} size={18}/> {g.monsterName} · {g.elite}</strong>　{n ? `${n} / ${g.maxCount} 兵` : '已灭'}<br/>
          攻 {g.stats.bravery}　防 {g.stats.toughness}　敏 {g.stats.agility}<small>{text[g.elite!]}</small>
        </p>;
      })}
    </div>
    {pages > 1 && <div className="sh-row">
      <button disabled={!page} onClick={() => flip(page-1)}>上页</button>{page+1} / {pages}
      <button disabled={page+1 === pages} onClick={() => flip(page+1)}>下页</button>
    </div>}
  </details>;
}

export function WorldIntel({s,city}:{s:Campaign;city:CampaignCity}) {
  return renderIntel(s,city);
}

export function renderIntel(s:Campaign,city:CampaignCity) {
  const passage = city.gate && <p>攻克任一关隘即可沿路进入外圈。按普通四级城结算。</p>;
  if (!intel(s,city.id)) return <div className="atlas-intel"><p><ArtGlyph name="action_lock" size={17}/> 尚无驻军情报</p>
    <small>领土相邻后可查看守军、城防与首破军需。</small>{passage}</div>;
  const info = city.guards;
  if (!info) return <p>家 · 己方城池</p>;
  const battle = s.battles[city.id];
  const seen = !!battle || !!city.lastBattleSnapshot;
  const current = new Map<string,number>();
  for (const u of battle?.units ?? []) if (u.side === 'defender' && u.garrisonTeamId) current.set(u.garrisonTeamId,u.count);
  const groups = info.byType.map(n => ({teams:seen ? 0 : n,total:0}));
  const known:GarrisonTeamState[] = [];
  if (seen) for (const g of city.garrisonUnits) {
    if (g.elite) known.push(g);
    const n = current.get(g.id) ?? g.count;
    if (n <= 0) continue;
    const type = groups[g.troopTypeId === 'infantry_1' ? 0 : g.troopTypeId === 'cavalry_1' ? 1 : 2];
    type.teams++; type.total += n;
  }
  const alive = groups.reduce((sum,g) => sum+g.teams,0);
  const total = seen ? groups.reduce((sum,g) => sum+g.total,0) : info.total;
  const chosen = s.strategy.chosen;
  const v = cycleRules(strategyRules(chosen,s.rules),s.cycle), prefix = `reward.${city.tier}.`;
  const grade = grades[firstGearRow(city.tier,s.cycle)];
  const lo = v[prefix+'goldMin'], hi = v[prefix+'goldMax'];
  const amount = (n:number) => range(lo*n,hi*n);
  const higher = chosen.includes('破关') && !Object.values(s.cities).some(c => c.firstCleared && c.tier >= city.tier);
  return <div className="atlas-intel" data-testid="intel" key={city.id}>
    <div className="intel-force"><span><ArtGlyph name="hud_flag_defender"/> 守军 <b>{total}</b> 兵 · {alive} 队</span><span>城防 +{city.cityDefenseBonusPct}%</span></div>
    <div className="intel-types">{groups.map((g,i) => g.teams > 0 && <span key={i}>{labels[i]} × {g.teams} 队{seen && `　${g.total} 兵`}</span>)}</div>
    <div>基础攻 {range(info.minAtk,info.maxAtk)} · 防 {range(info.minDef,info.maxDef)} <small>（不含精英加成）</small></div>
    {seen ? <EliteBook key={city.id} rules={battle?.m3Rules ?? s.rules} teams={known} remaining={current}/> : <small>首次入场查明精英身份与技能</small>}
    {!city.firstCleared && <details>
      <summary><ArtGlyph name="resource_gold"/> 首破黄金 <strong>{amount(1)}</strong></summary>
      <p>预备兵 {amount(v['reward.troopsPerGold'])} · 粮 {amount(v['reward.grainPerGold'])}<br/>
        装备 {v[prefix+'draws']} 抽（{grade}档） · {v[prefix+'gemLevel']} 级宝石 {v[prefix+'gems']} 颗
        {city.strong && chosen.includes('取资') && <><br/>取资：另得 {Math.floor(v['strategy.取资'])} 金</>}
        {higher && <><br/>破关：结算时若为新高，另得 {Math.floor(v['strategy.破关'])} 兵</>}
        {chosen.includes('战利搜集') && <><br/>战利搜集：{v['strategy.战利搜集']}% 额外 {v['strategy.战利搜集.count']} 抽</>}
      </p>
    </details>}
    {passage}
  </div>;
}