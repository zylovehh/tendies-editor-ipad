import { useEffect, useState } from "react";
import { getFile } from "@/lib/storage";
import { useEditor } from "@/components/editor/editor-context";
import { CAEmitterCell } from "@/components/editor/emitter/emitter";

class AssetCache {
  private cache = new Map<string, string>();
  private cacheTint = new Map<string, HTMLCanvasElement>();
  private accessOrder: string[] = [];

  get(id: string): string | HTMLCanvasElement | null {
    const data = this.cache.get(id) || this.cacheTint.get(id);
    if (data) {
      this.accessOrder = this.accessOrder.filter((k) => k !== id);
      this.accessOrder.push(id);
    }
    return data || null;
  }
  
  set(id: string, value: string | HTMLCanvasElement) {
    if (value instanceof HTMLCanvasElement) {
      this.cacheTint.set(id, value);
    } else {
      this.cache.set(id, value);
    }
    this.accessOrder = this.accessOrder.filter((k) => k !== id);
    this.accessOrder.push(id);
  }

  has(id: string): boolean {
    return this.cache.has(id) || this.cacheTint.has(id);
  }

  clear() {
    this.cache.forEach((url) => URL.revokeObjectURL(url));
    this.cache.clear();
    this.cacheTint.clear();
    this.accessOrder = [];
  }
}

export const assetCache = new AssetCache();

function mimeForName(name: string): string {
  const ext = name.split('.').pop()?.toLowerCase() || '';
  if (ext === 'png') return 'image/png';
  if (ext === 'jpg' || ext === 'jpeg') return 'image/jpeg';
  if (ext === 'webp') return 'image/webp';
  if (ext === 'gif') return 'image/gif';
  if (ext === 'svg') return 'image/svg+xml';
  if (ext === 'bmp') return 'image/bmp';
  return '';
}


function buildAssetPaths(projectName: string, name: string): string[] {
  return [
    `${projectName}.ca/Floating.ca/assets/${name}`,
    `${projectName}.ca/Background.ca/assets/${name}`,
    `${projectName}.ca/Wallpaper.ca/assets/${name}`,
  ];
}

interface UseAssetUrlOptions {
  cacheKey: string;
  assetSrc?: string;
  skip?: boolean;
  skipNative?: boolean;
  nativeAttempt?: number;
  // 图层所属画布：background / floating / wallpaper，优先走这一画布的路径，不再固定先 Floating
  ca?: 'background' | 'floating' | 'wallpaper';
}

interface UseAssetUrlResult {
  src: string | null;
  loading: boolean;
  error: Error | null;
}

export function useAssetUrl({
  cacheKey,
  assetSrc,
  skip = false,
  skipNative = false,
  nativeAttempt = 0,
  ca,
}: UseAssetUrlOptions): UseAssetUrlResult {
  const { doc } = useEditor();
  // 缓存键必须带文件名：深景重生成图层 id 不变、文件名变，只按 id 缓存会拿到旧地址白图。
  cacheKey = `${cacheKey}:${assetSrc || ''}`;
  const projectId = doc?.meta.id ?? "";
  const projectName = doc?.meta.name ?? "";
  const [src, setSrc] = useState<string | null>(() => assetCache.get(cacheKey) as string | null);
  const [loading, setLoading] = useState(!assetCache.has(cacheKey) && !skip);
  const [error, setError] = useState<Error | null>(null);

  useEffect(() => {
    if (skip || !assetSrc) {
      setLoading(false);
      return;
    }

    const cached = assetCache.get(cacheKey);
    if (cached) {
      setSrc(cached as string);
      setLoading(false);
      return;
    }

    let cancelled = false;

    async function fetchAsset() {
      setLoading(true);
      setError(null);

      try {
        const name = assetSrc?.split("/").pop() || "";
        const nameNorm = decodeURIComponent(name);
        // 新存储：先找共享 assets/<文件名>，再找旧版按画布分文件夹的路径；用项目文件清单确认存在性再给地址，
        // 不靠 <img> onError 回退（老 WebKit 下 cap:// 404 不一定触发 onError，Background 图就永远卡在 Floating 路径上白图）。
        // 共享路径的 <img> 地址仍走 cap://app/local/...（方案处理器直接从项目文件夹取文件）。
        const caFolder = ca === 'background' ? 'Background.ca' : ca === 'wallpaper' ? 'Wallpaper.ca' : 'Floating.ca';
        const ordered = [
          `assets/${nameNorm}`,
          `${projectName}.ca/${caFolder}/assets/${nameNorm}`,
          ...buildAssetPaths(projectName, nameNorm).filter((x) => x !== `${projectName}.ca/${caFolder}/assets/${nameNorm}`),
        ];
        try {
          const { nativeLocalUrl } = await import("@/lib/local-storage-bridge");
          const { nsList } = await import("@/lib/native-storage");
          if (!skipNative) {
            let chosen = ordered[0];
            try {
              const files = new Set(await nsList(projectId));
              const hit = ordered.find((x) => files.has(x));
              if (hit) chosen = hit;
            } catch { /* 清单拿不到时仍给共享地址，让 <img> 自己去取，取不到再由调用方处理 */ }
            const url = nativeLocalUrl(projectId, chosen);
            if (!cancelled) {
              assetCache.set(cacheKey, url);
              setSrc(url);
              setLoading(false);
            }
            return;
          }
        } catch {}
        // 都走原生桥：无桥时不读 blob、不生成 blob URL，直接空图，避免白图掩盖问题
        setLoading(false);
        return;
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err : new Error(String(err)));
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    }

    fetchAsset();

    return () => {
      cancelled = true;
    };
  }, [cacheKey, projectId, projectName, assetSrc, skip, skipNative, nativeAttempt, ca]);

  return { src, loading, error };
}

interface UseVideoFramesOptions {
  videoId: string;
  frameCount: number;
  framePrefix: string;
  frameExtension: string;
  frameFiles?: string[];
  skip?: boolean;
}

interface UseVideoFramesResult {
  frames: Map<number, string>;
  loading: boolean;
}

export function useVideoFrames({
  videoId,
  frameCount,
  framePrefix,
  frameExtension,
  frameFiles,
  skip = false,
}: UseVideoFramesOptions): UseVideoFramesResult {
  const { doc } = useEditor();
  const projectId = doc?.meta.id ?? "";
  const projectName = doc?.meta.name ?? "";
  const [frames, setFrames] = useState<Map<number, string>>(() => {
    const cached = new Map<number, string>();
    for (let i = 0; i < frameCount; i++) {
      // 缓存键和下面写入时一模一样（带帧文件名）：只拼序号的旧键永远捞不到，
      // 重新挂载时帧表是空的、画布先白一截（2026-12-30 FWMN 白屏同根）。
      const frameName = frameFiles?.[i]
        ? String(frameFiles[i]).split("/").pop() as string
        : `${framePrefix}${i}${frameExtension}`;
      const url = assetCache.get(`${videoId}_frame_${i}_${frameName}`);
      if (url) cached.set(i, url as string);
    }
    return cached;
  });
  const [loading, setLoading] = useState(!skip && frames.size < frameCount);

  useEffect(() => {
    if (skip || frameCount <= 0) {
      setLoading(false);
      return;
    }

    let cancelled = false;

    async function loadAllFrames() {
      setLoading(true);
      const loadedFrames = new Map<number, string>();

      for (let i = 0; i < frameCount; i++) {
        if (cancelled) return;

        const frameName = frameFiles?.[i]
          ? String(frameFiles[i]).split("/").pop() as string
          : `${framePrefix}${i}${frameExtension}`;
        const frameAssetId = `${videoId}_frame_${i}_${frameName}`;

        const cached = assetCache.get(frameAssetId);
        if (cached) {
          loadedFrames.set(i, cached as string);
          continue;
        }

        try {
          const paths = [
            `${projectName}.ca/Floating.ca/assets/${frameName}`,
            `${projectName}.ca/Background.ca/assets/${frameName}`,
            `${projectName}.ca/Wallpaper.ca/assets/${frameName}`,
          ];

          let buf: ArrayBuffer | undefined;
          try {
            const { nsLoadBytesIfExists } = await import("@/lib/native-storage");
            buf = await nsLoadBytesIfExists(projectId, `assets/${frameName}`) ?? undefined;
          } catch { /* 共享读不到时走旧路径 */ }
          if (!buf) {
            for (const path of paths) {
              const file = await getFile(projectId, path);
              if (file?.data && file.data instanceof ArrayBuffer) {
                buf = file.data;
                break;
              }
            }
          }

          if (buf) {
            const blob = new Blob([buf], mimeForName(frameName) ? { type: mimeForName(frameName) } : undefined);
            const url = URL.createObjectURL(blob);
            loadedFrames.set(i, url);
            assetCache.set(frameAssetId, url);
          }
        } catch (err) {
          console.error(`Failed to load frame ${i}:`, err);
        }
      }

      if (!cancelled) {
        setFrames(loadedFrames);
        setLoading(false);
      }
    }

    loadAllFrames();

    return () => {
      cancelled = true;
    };
  }, [videoId, frameCount, framePrefix, frameExtension, frameFiles, projectId, projectName, skip]);

  return { frames, loading };
}

interface UseEmitterCellImagesOptions {
  cells: CAEmitterCell[];
  skip?: boolean;
}

interface UseEmitterCellImagesResult {
  cellImages: Map<string, HTMLImageElement>;
  loading: boolean;
}

const loadImage = (src: string): Promise<HTMLImageElement> =>
  new Promise((resolve, reject) => {
    const img = new Image();
    img.decoding = "async";
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = src;
  });

export function useEmitterCellImages({
  cells,
  skip = false,
}: UseEmitterCellImagesOptions): UseEmitterCellImagesResult {
  const { doc } = useEditor();
  const projectId = doc?.meta.id ?? "";
  const projectName = doc?.meta.name ?? "";

  const [cellImages, setCellImages] = useState<Map<string, HTMLImageElement>>(
    () => new Map()
  );
  const [loading, setLoading] = useState(!skip && cells.length > 0);

  useEffect(() => {
    if (skip || cells.length === 0) {
      setLoading(false);
      return;
    }

    let cancelled = false;

    async function loadAllCellImages() {
      setLoading(true);
      const loadedImages = new Map<string, HTMLImageElement>();

      for (const cell of cells) {
        if (cancelled) return;

        const cached = assetCache.get(cell.id);
        if (cached) {
          try {
            const img = await loadImage(cached as string);
            loadedImages.set(cell.id, img);
          } catch (err) {
            console.error(`Failed to load cached image for cell ${cell.id}:`, err);
          }
          continue;
        }

        if (cell.src) {
          try {
            const paths = [
              `${projectName}.ca/Floating.ca/${cell.src}`,
              `${projectName}.ca/Background.ca/${cell.src}`,
              `${projectName}.ca/Wallpaper.ca/${cell.src}`,
            ];

            let buf: ArrayBuffer | undefined;
            try {
              const { nsLoadBytesIfExists } = await import("@/lib/native-storage");
              const sharedName = cell.src ? cell.src.split("/").pop() || "" : "";
              if (sharedName) buf = await nsLoadBytesIfExists(projectId, `assets/${sharedName}`) ?? undefined;
            } catch { /* 共享读不到时走旧路径 */ }
            if (!buf) {
              for (const path of paths) {
                const file = await getFile(projectId, path);
                if (file?.data && file.data instanceof ArrayBuffer) {
                  buf = file.data;
                  break;
                }
              }
            }

            if (buf) {
              const blob = new Blob([buf], mimeForName(cell.src) ? { type: mimeForName(cell.src) } : undefined);
              const url = URL.createObjectURL(blob);
              const img = await loadImage(url);
              loadedImages.set(cell.id, img);
              assetCache.set(cell.id, url);
            }
          } catch (err) {
            console.error(`Failed to load cell image ${cell.id}:`, err);
          }
        }
      }

      if (!cancelled) {
        setCellImages(loadedImages);
        setLoading(false);
      }
    }

    loadAllCellImages();

    return () => {
      cancelled = true;
    };
  }, [JSON.stringify(cells.map((c) => ({ id: c.id, src: c.src }))), projectId, projectName, skip]);

  return { cellImages, loading };
}

export function getTintedSprite(
  img: HTMLImageElement,
  tint: { r: number; g: number; b: number }
) {
  if (tint.r === 1 && tint.g === 1 && tint.b === 1) return img;
  const qr = Math.round(tint.r * 20) / 20;
  const qg = Math.round(tint.g * 20) / 20;
  const qb = Math.round(tint.b * 20) / 20;
  const key = `${img.src}|${qr},${qg},${qb}`;
  
  if (assetCache.has(key)) return assetCache.get(key);
  const canvas = document.createElement("canvas");
  canvas.width = img.naturalWidth || img.width || 1;
  canvas.height = img.naturalHeight || img.height || 1;
  const ctx = canvas.getContext("2d");
  if (!ctx) return canvas;

  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(img, 0, 0);

  ctx.globalCompositeOperation = "multiply";
  ctx.fillStyle = `rgb(${Math.floor(qr * 255)},${Math.floor(qg * 255)},${Math.floor(qb * 255)})`;
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  ctx.globalCompositeOperation = "destination-in";
  ctx.drawImage(img, 0, 0);

  assetCache.set(key, canvas);
  
  return canvas;
}