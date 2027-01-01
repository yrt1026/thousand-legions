import { resolveAssetUrl } from './AssetRegistry';

type CacheEntry =
  | { status: 'loading'; url: string }
  | { status: 'ready'; url: string; img: HTMLImageElement }
  | { status: 'error'; url: string };

const cache = new Map<string, CacheEntry>();

const loadListeners = new Map<string, Set<() => void>>();

/**
 * 供 Canvas 2D 使用的零 404 异步图片缓存：
 * - 仅当 manifest.json 中存在该资产 key 时才发起加载
 * - 加载完成返回 HTMLImageElement，未就绪或缺失返回 null（调用方自动回退至矢量绘法）
 * - 可选传入 onLoad 回调，在非 60FPS 静态重绘画布中于图片就绪后自动触发重绘
 */
export function getCanvasAssetImage(
  assetKey: string | null | undefined,
  onLoad?: () => void,
): HTMLImageElement | null {
  const url = resolveAssetUrl(assetKey);
  if (!url || typeof Image === 'undefined') return null;

  const existing = cache.get(url);
  if (existing) {
    if (existing.status === 'ready') return existing.img;
    if (existing.status === 'loading' && onLoad) {
      let set = loadListeners.get(url);
      if (!set) {
        set = new Set();
        loadListeners.set(url, set);
      }
      set.add(onLoad);
    }
    return null;
  }

  const img = new Image();
  cache.set(url, { status: 'loading', url });
  if (onLoad) {
    loadListeners.set(url, new Set([onLoad]));
  }
  img.onload = () => {
    cache.set(url, { status: 'ready', url, img });
    const cbs = loadListeners.get(url);
    if (cbs) {
      loadListeners.delete(url);
      cbs.forEach((fn) => fn());
    }
  };
  img.onerror = () => {
    cache.set(url, { status: 'error', url });
    loadListeners.delete(url);
  };
  img.src = url;
  return null;
}
