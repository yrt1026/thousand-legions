import React from 'react';
import { collectCampaignVault, getReincarnationBlocker, getVaultAllowance } from '../../engine/economy/reincarnationEngine';
import { useGameStore } from '../../store/useGameStore';
import './campaign.css';

export const ReincarnationModal: React.FC = () => {
  const game = useGameStore(s => s.game);
  const open = useGameStore(s => s.reincarnateModalOpen);
  const setOpen = useGameStore(s => s.setReincarnateModalOpen);
  const confirm = useGameStore(s => s.confirmReincarnation);
  const pending = useGameStore(s => s.transitioning);
  if (!game || !open) return null;
  const blocker = Object.values(game.activeBattles).some(b => b.secretRealmId) ? '请先结束试炼' : getReincarnationBlocker(game);
  const vault = collectCampaignVault(game);
  const next = game.ascensionLevel + 1;
  const free = getVaultAllowance(next);
  const emperor = Object.values(game.cities).find(c => c.kind === 'luoyang');
  return <div className="gf-modal-backdrop">
    <section role="dialog" aria-modal="true" aria-label="轮回预览" className="gf-modal m5-dialog">
      <div className="m5-eyebrow">皇城 · {emperor?.name}　／　第 {game.day} 日</div>
      <h2 className="gf-serif">轮回预览 · 进入第 {next} 周目</h2>
      <strong>自动保存 · 无需费用</strong>
      <p>历史武将 {Object.keys(vault.generals).length} 名（含休整、暂存、未启用，保留品质、星级和洗髓），武将卡 {Object.values(vault.cards).reduce((a, b) => a + b, 0)} 张，永久试炼资格 {vault.qualifications.length} 项。</p>
      <p>装备 {Object.keys(vault.equipment).length} 件，强化、属性、孔位完整保留。自动卸装、免费拆石，宝石共 {vault.gems.reduce((n, g) => n + g.count, 0)} 颗。已消耗或分解的资产不返还。</p>
      <strong>清空与重置</strong>
      <p>武将重置为 Lv.1，经验、转职、伤退、休整状态和本局启用资格清零。清空绿将、编组、在途军队、城池、科技、爵位、内政、兵粮、黄金及其他货币、自由经验、经验书、玄铁、将魂、金刚砂、保护券和全部消耗品。</p>
      <p>下一周目随机生成，开局可免费启用 {free.general} 将、{free.equipment} 件装备、{free.gem} 颗宝石。</p>
      {blocker && <strong role="alert">{blocker}</strong>}
      <div className="m5-row">
        <button className="gf-btn" autoFocus disabled={pending} onClick={() => setOpen(false)}>继续征战</button>
        <button className="gf-btn gf-btn-gold" disabled={pending || !!blocker} onClick={() => confirm()}>确认轮回</button>
      </div>
    </section>
  </div>;
};