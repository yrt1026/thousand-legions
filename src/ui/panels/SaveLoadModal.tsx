import React, { useRef } from 'react';
import { Download, FolderOpen, Save, Trash2, Upload, X } from 'lucide-react';
import { loadGame, SAVE_SLOTS, type SaveSlotId } from '../../storage/saveManager';
import { serializeGameState } from '../../storage/serializer';
import { useGameStore } from '../../store/useGameStore';

const SLOT_LABELS: Record<SaveSlotId, string> = {
  slot_auto: '本局进度',
  slot_1: '手动备份 一',
  slot_2: '手动备份 二',
  slot_3: '手动备份 三',
};

export const SaveLoadModal: React.FC = () => {
  const open = useGameStore((s) => s.saveModalOpen);
  const game = useGameStore((s) => s.game);
  const saveSlots = useGameStore((s) => s.saveSlots);
  const setSaveModalOpen = useGameStore((s) => s.setSaveModalOpen);
  const saveToSlot = useGameStore((s) => s.saveToSlot);
  const loadFromSlot = useGameStore((s) => s.loadFromSlot);
  const deleteSaveSlot = useGameStore((s) => s.deleteSaveSlot);
  const importSaveJson = useGameStore((s) => s.importSaveJson);
  const showToast = useGameStore((s) => s.showToast);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  if (!open) return null;

  const confirmRestore = () => !saveSlots[0] || window.confirm('将以这份备份完整替换本局进度、周目和仓库，不合并资产。其他手动备份不变。确定恢复？');
  const handleExport = async () => {
    const snapshot = game ?? await loadGame('slot_auto').catch(() => null);
    if (!snapshot) {
      showToast('error', '无法读取本局进度');
      return;
    }
    const json = serializeGameState(snapshot);
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `wangchao_v2_${snapshot.seed}_r${snapshot.ascensionLevel}_d${snapshot.day}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    showToast('ok', '已发起 V2 备份下载');
  };

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      if (confirmRestore()) await importSaveJson(text);
    } catch {
      showToast('error', '无法读取备份文件');
    } finally {
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  return (
    <div className="gf-modal-backdrop" onClick={() => setSaveModalOpen(false)}>
      <div
        className="gf-modal"
        style={{ width: 700, maxWidth: '94vw', overflow: 'auto' }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="gf-card-header">
          <span className="gf-card-title">
            <Save size={15} /> V2 独立存档与备份
          </span>
          <button className="gf-btn gf-btn-sm" aria-label="关闭存档管理" onClick={() => setSaveModalOpen(false)}>
            <X size={13} />
          </button>
        </div>

        <div style={{ padding: 14, display: 'flex', flexDirection: 'column', gap: 10 }}>
          <p>仅支持导入 V2 的 JSON 备份。恢复后，战局、周目和仓库以备份为准，不合并资产。V1 存档不受影响。</p>
          {SAVE_SLOTS.map((slotId, idx) => {
            const summary = saveSlots[idx];
            return (
              <div
                key={slotId}
                style={{
                  padding: '10px 12px',
                  borderRadius: 6,
                  border: '1px solid rgba(122,96,46,0.42)',
                  background: 'rgba(34,31,25,0.86)',
                  display: 'flex',
                  flexWrap: 'wrap',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  gap: 10,
                }}
              >
                <div style={{ minWidth: 0 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <strong style={{ color: 'var(--gold-bright)' }}>{SLOT_LABELS[slotId]}</strong>
                    {slotId === 'slot_auto' && <span className="gf-badge gf-badge-sky">自动</span>}
                  </div>
                  {summary ? (
                    <div style={{ fontSize: 11.5, color: 'var(--text-secondary)', marginTop: 3 }}>
                      第 {summary.ascensionLevel} 周目 · 第 {summary.day} 日 · 占城{' '}
                      <strong style={{ color: 'var(--text-primary)' }}>
                        {summary.ownedCities}/{summary.totalCities}
                      </strong>{' '}
                      · 种子 <code className="gf-mono">{summary.seed}</code> ·{' '}
                      {new Date(summary.savedAtIso).toLocaleString()}
                    </div>
                  ) : (
                    <div style={{ fontSize: 11.5, color: 'var(--text-muted)', marginTop: 3 }}>
                      （空槽位）
                    </div>
                  )}
                </div>

                <div style={{ display: 'flex', gap: 6, flexShrink: 0 }}>
                  {game && (
                    <button
                      className="gf-btn gf-btn-sm gf-btn-gold"
                      onClick={() => { if (!summary || slotId === 'slot_auto' || window.confirm('确认覆盖这份手动备份？')) void saveToSlot(slotId); }}
                    >
                      <Save size={12} /> 保存
                    </button>
                  )}
                  <button
                    className="gf-btn gf-btn-sm gf-btn-jade"
                    disabled={!summary}
                    onClick={() => { if (slotId === 'slot_auto' || confirmRestore()) void loadFromSlot(slotId); }}
                  >
                    <FolderOpen size={12} /> 读取
                  </button>
                  {slotId !== 'slot_auto' && <button
                    className="gf-btn gf-btn-sm gf-btn-crimson"
                    aria-label={`删除${SLOT_LABELS[slotId]}`}
                    disabled={!summary}
                    onClick={() => { if (window.confirm('确认删除这份手动备份？')) void deleteSaveSlot(slotId); }}
                  >
                    <Trash2 size={12} />
                  </button>}
                </div>
              </div>
            );
          })}

          <div
            style={{
              marginTop: 4,
              paddingTop: 10,
              borderTop: '1px solid rgba(122,96,46,0.32)',
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
            }}
          >
            <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>
              开局、操作、战斗结算、每 5 日及保存退出时自动存档
            </span>
            <div style={{ display: 'flex', gap: 8 }}>
              <input
                ref={fileInputRef}
                type="file"
                accept="application/json,.json"
                style={{ display: 'none' }}
                onChange={handleImportFile}
              />
              <button className="gf-btn gf-btn-sm" onClick={() => fileInputRef.current?.click()}>
                <Upload size={13} /> 导入 JSON
              </button>
              <button
                className="gf-btn gf-btn-sm gf-btn-gold"
                disabled={!game && !saveSlots[0]}
                onClick={handleExport}
              >
                <Download size={13} /> 导出 JSON
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
