import React, { useState, useSyncExternalStore } from 'react';
import { faceUrl } from '../../m1/portraitArt';
import { resolveAssetUrl, subscribeAssetManifest } from './AssetRegistry';

export interface AssetImageProps {
  assetKey: string | null | undefined;
  alt?: string;
  className?: string;
  thumbnail?: boolean;
  style?: React.CSSProperties;
  fallback?: React.ReactNode;
}

/** 订阅 manifest.json 的可用资产 URL，无资产时返回 null（零 404） */
export function useAssetUrl(assetKey: string | null | undefined): string | null {
  const read = () => resolveAssetUrl(assetKey);
  return useSyncExternalStore(subscribeAssetManifest, read, read);
}

/** 通用可选资产图片组件：有则展示实图，无则/加载失败则渲染 fallback */
export const AssetImage: React.FC<AssetImageProps> = ({
  assetKey,
  alt = '',
  className,
  thumbnail,
  style,
  fallback = null,
}) => {
  const full = useAssetUrl(assetKey);
  const url = thumbnail && assetKey ? faceUrl(assetKey) ?? full : full;
  const [failedUrl, setFailedUrl] = useState<string | null>(null);

  if (!url || failedUrl === url) {
    return <>{fallback}</>;
  }

  return (
    <img
      src={url}
      decoding="async"
      alt={alt}
      className={className}
      style={{ display: 'block', objectFit: 'cover', ...style }}
      onError={() => setFailedUrl(url)}
      draggable={false}
    />
  );
};
