/// <reference types="vite/client" />

// 只收集图标 URL；底板、框、条由使用处静态引用，不把整套小图内联进脚本。
const icons = import.meta.glob<string>([
  './art/ui/{action,archive,nav,order,outcome,resource,stat,status,ui_strategy,view}_*.webp',
  './art/ui/{check_box,check_mark,chevron,invalid,notice_dot,warn,gear_empty,shop_*_socket}.webp',
  './art/ui/hud_{ally,defender,elite,entry,flag_*,gate_flag}.webp',
  '!./art/ui/action_{first,last,previous,next}.webp',
], { eager: true, query: '?url&no-inline', import: 'default' });

/** 装饰图，控件名称由外部文字或 aria-label 提供。 */
export function ArtGlyph({ name, size = 20, className }: { name: string; size?: number; className?: string }) {
  const src = icons[`./art/ui/${name}.webp`];
  if (!src) return null;
  return <img src={src} width={size} height={size} className={className} alt="" aria-hidden="true"
    draggable={false} style={{ objectFit: 'contain', flexShrink: 0, verticalAlign: 'middle' }}/>;
}
