import type { GameState, MetaProfile } from '../types/state';
import { createDefaultMetaProfile } from '../engine/economy/reincarnationEngine';
import {
  deserializeGameState,
  deserializeMetaProfile,
  serializeGameState,
  serializeMetaProfile,
} from './serializer';

export type SaveSlotId = 'slot_auto' | 'slot_1' | 'slot_2' | 'slot_3';
export type StorageKey = SaveSlotId | 'meta_profile';

export const SAVE_SLOTS: SaveSlotId[] = ['slot_auto', 'slot_1', 'slot_2', 'slot_3'];

export interface SaveSlotSummary {
  slotId: SaveSlotId;
  savedAtIso: string;
  campaignId: string;
  seed: string;
  day: number;
  year: number;
  quarter: number;
  destinyId: string;
  ascensionLevel: number;
  ownedCities: number;
  totalCities: number;
  nobilityRank: number;
}

const DB_NAME = 'wangchao_bayu_v2_db';
const DB_VERSION = 1;
const STORE_NAME = 'saves';
const LS_PREFIX = 'wcby_v2_';

// Node / 无浏览器存储环境降级内存池
const memoryFallback = new Map<string, string>();

function hasIndexedDB(): boolean {
  return typeof globalThis !== 'undefined' && typeof globalThis.indexedDB !== 'undefined';
}

function hasLocalStorage(): boolean {
  try {
    return (typeof window !== 'undefined' || !!Object.getOwnPropertyDescriptor(globalThis, 'localStorage')?.value)
      && !!globalThis.localStorage;
  } catch {
    return false;
  }
}

let dbPromise: Promise<IDBDatabase> | null = null;

function openDB(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
    const req = globalThis.indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => {
      dbPromise = null;
      reject(req.error ?? new Error('IndexedDB 打开失败'));
    };
  });
  return dbPromise;
}

async function rawSet(key: string, value: string): Promise<void> {
  if (hasIndexedDB()) {
    const db = await openDB();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(value, key);
      tx.oncomplete = () => resolve();
      tx.onabort = tx.onerror = () => reject(tx.error ?? new Error('IndexedDB 写入失败'));
    });
    return;
  }
  if (hasLocalStorage()) {
    globalThis.localStorage.setItem(LS_PREFIX + key, value);
    return;
  }
  if (typeof window !== 'undefined') throw new Error('浏览器未允许本地存储');
  memoryFallback.set(key, value);
}

async function rawGet(key: string): Promise<string | null> {
  if (hasIndexedDB()) {
    const db = await openDB();
    return new Promise<string | null>((resolve, reject) => {
      const req = db.transaction(STORE_NAME, 'readonly').objectStore(STORE_NAME).get(key);
      req.onsuccess = () => resolve(typeof req.result === 'string' ? req.result : null);
      req.onerror = () => reject(req.error ?? new Error('IndexedDB 读取失败'));
    });
  }
  if (hasLocalStorage()) {
    return globalThis.localStorage.getItem(LS_PREFIX + key);
  }
  return memoryFallback.get(key) ?? null;
}

async function rawDelete(key: string): Promise<void> {
  if (hasIndexedDB()) {
    const db = await openDB();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(key);
      tx.oncomplete = () => resolve();
      tx.onabort = tx.onerror = () => reject(tx.error ?? new Error('IndexedDB 删除失败'));
    });
    return;
  }
  if (hasLocalStorage()) globalThis.localStorage.removeItem(LS_PREFIX + key);
  memoryFallback.delete(key);
}

function buildSummary(slotId: SaveSlotId, json: string): SaveSlotSummary | null {
  try {
    const envelope = JSON.parse(json) as { savedAtIso?: string };
    const state = deserializeGameState(json);
    const cities = Object.values(state.cities);
    const ownedCities = cities.filter((c) => c.owner === 'player').length;
    return {
      slotId,
      savedAtIso: envelope.savedAtIso ?? new Date().toISOString(),
      campaignId: state.campaignId,
      seed: state.seed,
      day: state.day,
      year: state.year,
      quarter: state.quarter,
      destinyId: state.destinyId,
      ascensionLevel: state.ascensionLevel,
      ownedCities,
      totalCities: cities.length,
      nobilityRank: state.nobilityRank,
    };
  } catch {
    return null;
  }
}

export async function saveGame(slotId: SaveSlotId, state: GameState): Promise<void> {
  const json = serializeGameState(state);
  await rawSet(slotId, json);
}

export async function loadGame(slotId: SaveSlotId): Promise<GameState | null> {
  const json = await rawGet(slotId);
  if (!json) return null;
  return deserializeGameState(json);
}

export async function deleteSave(slotId: SaveSlotId): Promise<void> {
  await rawDelete(slotId);
}

export async function listSaveSlots(): Promise<Array<SaveSlotSummary | null>> {
  const results: Array<SaveSlotSummary | null> = [];
  for (const slotId of SAVE_SLOTS) {
    const json = await rawGet(slotId);
    results.push(json ? buildSummary(slotId, json) : null);
  }
  return results;
}

export async function saveMetaProfile(meta: MetaProfile): Promise<void> {
  const json = serializeMetaProfile(meta);
  await rawSet('meta_profile', json);
}

export async function loadMetaProfile(): Promise<MetaProfile> {
  const json = await rawGet('meta_profile');
  if (!json) return createDefaultMetaProfile();
  try {
    return deserializeMetaProfile(json);
  } catch {
    return createDefaultMetaProfile();
  }
}

export async function clearAllSaves(): Promise<void> {
  for (const slotId of SAVE_SLOTS) {
    await rawDelete(slotId);
  }
  await rawDelete('meta_profile');
}
