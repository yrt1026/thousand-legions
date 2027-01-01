import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { createDefaultMetaProfile } from '../src/engine/economy';
import { createNewCampaign } from '../src/engine/gameController';
import {
  deserializeGameState, deserializeMetaProfile, serializeGameState, serializeMetaProfile,
} from '../src/storage/serializer';
import { useGameStore } from '../src/store/useGameStore';
import { SaveLoadModal } from '../src/ui/panels/SaveLoadModal';

const game = createNewCampaign({ seed: 'V2-JSON', ascensionLevel: 7 });
const meta = { ...createDefaultMetaProfile(), totalCyclesCompleted: 6 };
const projectId = 'wangchao-bayu-v2';
const savedAtIso = '2026-01-01T00:00:00.000Z';

describe.each([
  { name: '战局', payload: game, read: deserializeGameState, write: (version = game.version) => serializeGameState({ ...game, version }) },
  { name: 'meta', payload: meta, read: deserializeMetaProfile, write: (version = meta.version) => serializeMetaProfile({ ...meta, version }) },
])('V2 JSON · $name', ({ payload, read, write }) => {
  const envelope = { projectId, formatVersion: 2, savedAtIso, payload };

  it('V2 外壳与底层版本独立，完整往返', () => {
    const json = write();
    expect(JSON.parse(json)).toMatchObject({ projectId, formatVersion: 2, savedAtIso: expect.any(String), payload: { version: 5 } });
    expect(read(json)).toEqual(payload);
  });

  it.each([
    ['合法 V1 M5 备份', { formatVersion: 5, savedAtIso, payload }],
    ['裸 payload', payload],
    ['缺 projectId', { formatVersion: 2, savedAtIso, payload }],
    ['错误 projectId', { ...envelope, projectId: 'wangchao-bayu-v1' }],
    ['缺 formatVersion', { projectId, savedAtIso, payload }],
    ['旧 formatVersion', { ...envelope, formatVersion: 5 }],
    ['字符串 formatVersion', { ...envelope, formatVersion: '2' }],
    ['缺 payload', { projectId, formatVersion: 2, savedAtIso }],
    ['错误 payload.version', { ...envelope, payload: { ...payload, version: 2 } }],
  ] as const)('拒绝%s', (_, backup) => {
    expect(() => read(JSON.stringify(backup))).toThrow(/V2/);
  });

  it('拒绝写出非 5 的 payload.version', () => {
    expect(() => write(2)).toThrow(/V2/);
  });
});

it('存档面板说明只接受 V2 备份', () => {
  const snapshot = useGameStore.getInitialState();
  const previous = snapshot.saveModalOpen;
  try {
    snapshot.saveModalOpen = true;
    const text = renderToStaticMarkup(createElement(SaveLoadModal)).replace(/<[^>]+>/g, '');
    expect(text).toContain('V2 独立存档与备份');
    expect(text).toContain('仅支持导入 V2');
    expect(text).not.toMatch(/M4|M5/);
  } finally {
    snapshot.saveModalOpen = previous;
  }
});
