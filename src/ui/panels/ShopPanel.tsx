import { useEffect, useState } from 'react';
import { Coins, RefreshCw, ShoppingBag } from 'lucide-react';
import {
  buyMystery, buyRegular, MYSTERY_PACKS, REFRESH_PRICE, refreshMystery,
  REGULAR_GOODS, regularQuote, tradeBlocker, type RegularItem,
} from '../../engine/economy/shopEngine';
import type { MysteryItem } from '../../types/state';
import { useGameStore } from '../../store/useGameStore';
import { useNav } from '../navigation';

type ShopItem = RegularItem | MysteryItem;
const goods: Record<ShopItem, [string, string]> = {
  marrowPill: ['洗髓丹', '洗髓，重新分配武将四维'],
  classBook1: ['初级转职书', '武将一转 · 需 Lv.20'],
  socketLow: ['初级开孔符', '开启装备第 2 孔'],
  socketMid: ['中级开孔符', '开启装备第 3 孔'],
  classBook2: ['高级转职书', '武将二转 · 需 Lv.40 且已一转'],
  socketHigh: ['高级开孔符', '开启装备第 4 孔'],
  awakenScroll: ['名将觉醒帖', '指定蓝将升紫 · 需 Lv.40 且已二转'],
  protectionTickets: ['强化保护券', '强化 +10 起，失败时免于降级'],
  emery: ['金刚砂', '铁匠铺强化装备'],
  recruitToken: ['招贤令', '酒馆普通刷新'],
};
const regularKeys = Object.keys(REGULAR_GOODS) as RegularItem[];
const row = { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' } as const;

export function ShopPanel() {
  const game = useGameStore(s => s.game);
  const run = useGameStore(s => s.runAction);
  const { route, go, active, label } = useNav();
  const [mystery, setMystery] = useState(route.tab === 'mystery');
  const [amounts, setAmounts] = useState<Partial<Record<RegularItem, string>>>({});
  const target = route.item && Object.hasOwn(goods, route.item) ? route.item as ShopItem : undefined;
  const title = mystery ? '神秘商店' : '常备商店';
  useEffect(() => { if (active) label(title); }, [active, label, title]);
  if (!game) return null;
  const { offers, batch } = game.mysteryShop;
  const blocked = tradeBlocker(game);
  const pack = offers.find(o => o.item === target);
  const status = mystery ? !pack ? '本批无货' : pack.sold ? '已售罄' : '本批有售'
    : target && Object.hasOwn(REGULAR_GOODS, target) ? '常备有售' : '常备不售';
  function heading(item: ShopItem) {
    return <header className="gf-card-header">
      <strong className="gf-card-title">{goods[item][0]}</strong>
      <button className="gf-btn gf-btn-sm" onClick={() => go({ panel: 'bag', tab: 'items', item })}>
        <ShoppingBag size={13} /> 背包 · 持有 {game!.items[item]}
      </button>
    </header>;
  }
  const focusStyle = (item: ShopItem) => item === target ? { order: -1, borderColor: 'var(--gold-bright)' } : {};

  return <div className="gf-panel" style={{ fontSize: 13 }}>
    <div style={{ ...row, justifyContent: 'space-between' }}>
      <div className="gf-tabs">
        <button className={`gf-tab ${!mystery ? 'active' : ''}`} onClick={() => setMystery(false)}>常备商店</button>
        <button className={`gf-tab ${mystery ? 'active' : ''}`} onClick={() => setMystery(true)}>神秘商店</button>
      </div>
      <strong className="gf-card-title"><Coins size={16} /> 余额 {Math.floor(game.resources.copper).toLocaleString()} 铜 · {game.gold} 金</strong>
    </div>
    {blocked && <div role="alert">{blocked}</div>}
    {route.item && <div style={{ ...row, color: 'var(--gold-bright)' }}>
      {target ? `${goods[target][0]} · ${status}` : '商店不出售此物品'}
      {target && mystery && Object.hasOwn(REGULAR_GOODS, target) && <button className="gf-btn gf-btn-sm" onClick={() => setMystery(false)}>查看常备单价</button>}
      {target && !mystery && Object.hasOwn(MYSTERY_PACKS, target) && <button className="gf-btn gf-btn-sm" onClick={() => setMystery(true)}>神秘商店 · {!pack ? '本批无货' : pack.sold ? '已售罄' : '本批有售'}</button>}
    </div>}
    {mystery ? <div className="gf-card-header" style={{ flexWrap: 'wrap' }}>
      <span>第 {batch} 批 · 每包限购一次。刷新将替换整批，未购商品不保留。</span>
      <button className="gf-btn" disabled={!!blocked || game.gold < REFRESH_PRICE}
        onClick={() => run(g => refreshMystery(g, batch), '已更换整批商品，未购买任何物品')}>
        <RefreshCw size={14} /> 刷新整批 · {REFRESH_PRICE} 金{game.gold < REFRESH_PRICE ? '（余额不足）' : ''}
      </button>
    </div> : <div style={{ color: 'var(--text-secondary)' }}>常备不限购，按件计价。购买后存入背包，轮回时清空。</div>}
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(320px, 100%), 1fr))', gap: 12 }}>
      {mystery ? offers.map(({ item, sold }) => {
        const [name, use] = goods[item];
        const { price, quantity } = MYSTERY_PACKS[item];
        return <article className="gf-card" key={`${batch}:${item}`} aria-current={target === item || undefined} style={focusStyle(item)}>
          {heading(item)}
          <div style={{ padding: 14, display: 'grid', gap: 12 }}>
            <span style={{ color: 'var(--text-secondary)' }}>{use}</span>
            <div style={{ ...row, justifyContent: 'space-between' }}>
              <strong>{name} ×{quantity} · {price} 金</strong>
              <button className="gf-btn gf-btn-gold" disabled={!!blocked || sold || game.gold < price}
                onClick={() => run(g => buyMystery(g, item, batch), `已购 ${name} ×${quantity}，支付 ${price} 金`)}>
                {sold ? '已售罄' : game.gold < price ? '黄金不足' : '整包购买'}
              </button>
            </div>
          </div>
        </article>;
      }) : regularKeys.map(item => {
        const [name, use] = goods[item];
        const text = amounts[item] ?? '1';
        const count = /^\d+$/.test(text) ? Number(text) : NaN;
        const { price, currency, total, error } = regularQuote(game, item, count);
        return <article className="gf-card" key={item} aria-current={target === item || undefined} style={focusStyle(item)}>
          {heading(item)}
          <div style={{ padding: 14, display: 'grid', gap: 12 }}>
            <span style={{ color: 'var(--text-secondary)' }}>{use}</span>
            <div style={row}>
              <span>单价 {price} {currency}</span>
              <label>数量 <input className="gf-input" inputMode="numeric" aria-label={`${name}数量`} value={text}
                style={{ width: 70 }} onChange={e => setAmounts({ ...amounts, [item]: e.target.value })} /></label>
              <strong style={{ marginLeft: 'auto' }}>总价 {total ?? '—'} {currency}</strong>
            </div>
            <button className="gf-btn gf-btn-gold" disabled={!!error}
              onClick={() => run(g => buyRegular(g, item, count), `已购 ${name} ×${count}，支付 ${total} ${currency}`)}>
              {error || `购买${name} ×${count}`}
            </button>
          </div>
        </article>;
      })}
    </div>
  </div>;
}
