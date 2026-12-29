import React, { useEffect, useState } from "react";
import { api, toAssetUrl } from "../api";
import { isAnimatedImagePath } from "../types";

// Module-level bounded LRU cache (max 600 entries) & 25ms request batcher for ultra-fast thumbnail lookups
const MAX_THUMB_CACHE = 600;
const thumbUrlCache = new Map<string, string>();
const pendingCallbacks = new Map<string, Set<(url: string) => void>>();
let flushTimer: number | null = null;

function setThumbCache(key: string, value: string) {
  if (thumbUrlCache.has(key)) {
    thumbUrlCache.delete(key);
  } else if (thumbUrlCache.size >= MAX_THUMB_CACHE) {
    const oldest = thumbUrlCache.keys().next().value;
    if (oldest !== undefined) thumbUrlCache.delete(oldest);
  }
  thumbUrlCache.set(key, value);
}

function requestThumbnailUrl(filePath: string, cb: (url: string) => void): () => void {
  const cached = thumbUrlCache.get(filePath);
  if (cached) {
    cb(cached);
    return () => {};
  }

  let set = pendingCallbacks.get(filePath);
  if (!set) {
    set = new Set();
    pendingCallbacks.set(filePath, set);
  }
  set.add(cb);

  if (flushTimer === null) {
    flushTimer = window.setTimeout(() => {
      flushTimer = null;
      const batchPaths = Array.from(pendingCallbacks.keys());
      const callbacksSnapshot = new Map(pendingCallbacks);
      pendingCallbacks.clear();
      if (batchPaths.length === 0) return;

      void api
        .getImageThumbnails(batchPaths)
        .then((result) => {
          for (const origPath of batchPaths) {
            const thumbPath = result[origPath];
            const asset = toAssetUrl(thumbPath || origPath);
            if (!asset) continue;
            if (thumbPath) {
              setThumbCache(origPath, asset);
            }
            const listeners = callbacksSnapshot.get(origPath);
            if (listeners) {
              for (const fn of listeners) fn(asset);
            }
          }
        })
        .catch(() => {
          for (const origPath of batchPaths) {
            const asset = toAssetUrl(origPath);
            if (!asset) continue;
            const listeners = callbacksSnapshot.get(origPath);
            if (listeners) {
              for (const fn of listeners) fn(asset);
            }
          }
        });
    }, 25);
  }

  return () => {
    const cur = pendingCallbacks.get(filePath);
    if (cur) {
      cur.delete(cb);
      if (cur.size === 0) pendingCallbacks.delete(filePath);
    }
  };
}

interface ThumbImgProps extends Omit<React.ImgHTMLAttributes<HTMLImageElement>, "src"> {
  filePath: string | null | undefined;
}

/**
 * Renders a lightweight 420px JPEG thumbnail (~25KB vs 2.5MB PNG) for galleries & sidebars,
 * automatically falling back to the original asset URL for animated WebP/GIF or while generating.
 */
export const ThumbImg = React.memo<ThumbImgProps>(({ filePath, alt = "", ...rest }) => {
  const isAnim = isAnimatedImagePath(filePath);
  const [src, setSrc] = useState<string | null>(() => {
    if (!filePath) return null;
    if (isAnim) return toAssetUrl(filePath);
    return thumbUrlCache.get(filePath) ?? null;
  });

  useEffect(() => {
    if (!filePath) {
      setSrc(null);
      return;
    }
    if (isAnimatedImagePath(filePath)) {
      setSrc(toAssetUrl(filePath));
      return;
    }
    const cached = thumbUrlCache.get(filePath);
    if (cached) {
      setSrc(cached);
      return;
    }
    setSrc(null);
    return requestThumbnailUrl(filePath, (thumbUrl) => {
      setSrc(thumbUrl);
    });
  }, [filePath]);

  if (!src) return null;
  return <img src={src} alt={alt} loading="lazy" decoding="async" {...rest} />;
});
