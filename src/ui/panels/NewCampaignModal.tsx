import React, { useState } from 'react';
import { FolderOpen, Swords, Volume2, VolumeX } from 'lucide-react';
import { DESTINIES } from '../../data';
import type { DestinyId } from '../../types/config';
import { useGameStore } from '../../store/useGameStore';
import { useAssetUrl } from '../assets/AssetImage';
import { BG_ASSET_KEYS } from '../assets/AssetRegistry';
import './campaign.css';

export const NewCampaignModal: React.FC = () => {
  const [confirm, setConfirm] = useState(false);
  const current = useGameStore(s => s.saveSlots[0]);
  const ready = useGameStore(s => s.metaLoaded && !s.transitioning);
  const start = useGameStore(s => s.startNewCampaign);
  const abandon = useGameStore(s => s.abandonCampaign);
  const openSaves = useGameStore(s => s.setSaveModalOpen);
  const muted = useGameStore(s => s.muted);
  const toggleMute = useGameStore(s => s.toggleMute);
  const bg = useAssetUrl(BG_ASSET_KEYS.titleScroll);
  return <main className="m5-title" style={bg ? { backgroundImage: `linear-gradient(90deg,#100e0bee,#100e0b55),url("${bg}")` } : undefined}>
    <section className="m5-title-content" inert={confirm}>
      <div className="m5-eyebrow">单机霸业　／　V2-M0（继承 M5.3）</div>
      <h1 className="gf-serif">千军百炼</h1>
      {current ? <>
        <h2 className="gf-serif">第 {current.ascensionLevel} 周目 · {DESTINIES[current.destinyId as DestinyId].name}国</h2>
        <p>第 {current.day} 日 · 占城 {current.ownedCities} / {current.totalCities} · 种子 {current.seed}</p>
        <p>续战保留当前进度。重新随机天命和地图需先弃局。</p>
      </> : <>
        <h2 className="gf-serif">九国天命，逐鹿皇城</h2>
        <p>每局随机生成 32～64 座城池与六场演义试炼。经营封地、招募名将，攻克皇城后可继续征战，或手动轮回。</p>
      </>}
      <div className="m5-row">
        <button className="gf-btn gf-btn-gold" disabled={!ready} onClick={() => start()}>
          <Swords size={16} />{current ? '继续本局' : '开启新局'}
        </button>
        <button className="gf-btn" disabled={!ready} onClick={() => openSaves(true)}><FolderOpen size={15} />存档与备份</button>
        <button className="gf-btn" onClick={toggleMute}>{muted ? <VolumeX size={15} /> : <Volume2 size={15} />}{muted ? '开启音效' : '静音'}</button>
        {current && <button className="gf-btn gf-btn-crimson" disabled={!ready} onClick={() => setConfirm(true)}>弃局重开</button>}
      </div>
    </section>
    {current && confirm && <div className="gf-modal-backdrop">
      <section role="alertdialog" aria-label="确认弃局" className="gf-modal m5-dialog">
        <h2>确认放弃第 {current.ascensionLevel} 周目本局？</h2>
        <p>本局进度将被覆盖，武将、觉醒、装备、宝石、升星、洗髓、武将卡和试炼资格均回滚至本轮开局前。已分解的旧物会恢复，新获得的资产全部失去。</p>
        <p>周目不变，重新随机天命与地图。手动备份不受影响。</p>
        <div className="m5-row">
          <button className="gf-btn" autoFocus onClick={() => setConfirm(false)}>取消，保留本局</button>
          <button className="gf-btn gf-btn-crimson" disabled={!ready} onClick={() => abandon()}>确认弃局并重开</button>
        </div>
      </section>
    </div>}
  </main>;
};