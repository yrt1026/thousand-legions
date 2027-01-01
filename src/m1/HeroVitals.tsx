import { ArtGlyph } from './ArtGlyph';
import { attributes, modNames } from './gear.params';
import './heroVitals.css';

type Axis = typeof attributes[number];

// 条长只比较此将的五项数值；没有固定上限，试调和永久成长也按实值显示。
export function HeroVitals({ stats }: { stats: Record<Axis, number> }) {
  const peak = Math.max(1, ...attributes.map(k => stats[k]));
  return <div className="hv-stats" role="group" aria-label="五维属性" title="条长按本将最高属性折算">
    {attributes.map(k => <div key={k} className="hv-stat" data-axis={k}>
      <ArtGlyph name={`stat_${k}`} size={26}/>
      <span>{modNames[k]} {stats[k]}</span>
      <i aria-hidden="true"><i style={{width:`${Math.max(0,stats[k]) / peak * 100}%`}}/></i>
    </div>)}
  </div>;
}
