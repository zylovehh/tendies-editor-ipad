// 视频导入统一走帧存：导入时把视频逐帧解成图片存起来，播放时只换图片，
// 不留实时解码的视频文件——手机一边滑桌面一边解码会抢 GPU、CPU，掉帧。
// 规则（2026-12-04 用户定）：
//   循环视频最多 400 帧，解锁同步视频最多 120 帧；
//   帧按画布像素存（超出画布的等比缩到画布内）；质量优先，不为压包降质量。

import { estimateVideoFps, capExtractionFps } from './video-fps';
import { coverCropRect } from './canvas-presets';
import type { AnyLayer, CAProjectBundle, CAStateOverrides, VideoLayer } from './ca/types';
import { SyncStateFrameMode } from './ca/types';

export const MAX_LOOP_FRAMES = 400;
export const MAX_UNLOCK_FRAMES = 120;
export const MAX_VIDEO_DURATION_SEC = 12;

export function maxFramesForVideo(isUnlockDriven: boolean): number {
  return isUnlockDriven ? MAX_UNLOCK_FRAMES : MAX_LOOP_FRAMES;
}

export function isVideoFilename(name: string): boolean {
  return /\.(mp4|mov|m4v)$/i.test((name || '').trim());
}

export interface FrameAsset {
  dataURL: string;
  filename: string;
}

export interface ExtractedFrames {
  assets: FrameAsset[];
  fps: number;
  frameCount: number;
  duration: number;
  width: number;
  height: number;
  // 视频太长、帧数撞到上限时为 true（只取了前 maxFrames 帧）。
  capped: boolean;
}

// 等比缩到画布内（已经比画布小的原样返回）。
export function fitWithin(w: number, h: number, maxW: number, maxH: number): { width: number; height: number } {
  if (!(w > 0) || !(h > 0) || !(maxW > 0) || !(maxH > 0)) {
    return { width: Math.max(0, Math.round(w)), height: Math.max(0, Math.round(h)) };
  }
  const scale = Math.min(1, maxW / w, maxH / h);
  return { width: Math.max(1, Math.round(w * scale)), height: Math.max(1, Math.round(h * scale)) };
}

async function dataURLToBlob(dataURL: string): Promise<Blob> {
  try {
    const res = await fetch(dataURL);
    return await res.blob();
  } catch {
    const [meta, data] = dataURL.split(',');
    const isBase64 = /;base64/i.test(meta);
    const mimeMatch = meta.match(/^data:([^;]+)(;base64)?/i);
    const mime = mimeMatch ? mimeMatch[1] : 'application/octet-stream';
    if (isBase64) {
      const byteString = atob(data);
      const ia = new Uint8Array(byteString.length);
      for (let i = 0; i < byteString.length; i++) ia[i] = byteString.charCodeAt(i);
      return new Blob([ia], { type: mime });
    }
    return new Blob([decodeURIComponent(data)], { type: mime });
  }
}

// 视频逐帧解成图片：<video> 跳帧 + canvas 抓图，帧按画布像素存，帧数按上限截断。
export async function extractVideoFrames(
  file: File | Blob,
  opts: {
    selectedFps: number;
    maxFrames: number;
    canvasWidth: number;
    canvasHeight: number;
    framePrefix: string;
    frameExtension?: string;
    quality?: number;
    maxDurationSec?: number;
    resize?: boolean;
    // 铺满画布：按画布比例居中裁切（人物不变形），帧正好是画布尺寸。
    // 不开保持老行为：等比缩到画布内，不裁、不放大。
    coverCrop?: boolean;
    signal?: AbortSignal;
    onProgress?: (current: number, total: number) => void;
  },
): Promise<ExtractedFrames> {
  const frameExtension = opts.frameExtension || '.webp';
  const mime = frameExtension.toLowerCase() === '.jpg' || frameExtension.toLowerCase() === '.jpeg'
    ? 'image/jpeg'
    : 'image/webp';
  const quality = typeof opts.quality === 'number' ? opts.quality : 0.85;
  const maxDurationSec = typeof opts.maxDurationSec === 'number' ? opts.maxDurationSec : MAX_VIDEO_DURATION_SEC;

  const video = document.createElement('video');
  video.preload = 'auto';
  video.muted = true;
  video.playsInline = true;
  const videoURL = URL.createObjectURL(file);
  video.src = videoURL;
  try {
    await new Promise<void>((resolve, reject) => {
      video.onerror = () => reject(new Error('Failed to load video'));
      video.onloadedmetadata = () => { video.oncanplay = () => resolve(); };
      video.load();
    });

    // 原帧率低于所选档位就不硬升，避免重复帧撑大包。
    const fpsPromise = estimateVideoFps(video);
    try { await video.play(); } catch { /* 播不起来就按所选档位抽 */ }
    const nativeFps = await fpsPromise;
    try { video.pause(); } catch { /* ignore */ }
    const effectiveFps = capExtractionFps(opts.selectedFps, nativeFps);

    const duration = Math.min(video.duration || 0, maxDurationSec);
    const uncappedFrames = Math.floor(duration * effectiveFps);
    const totalFrames = Math.min(uncappedFrames, opts.maxFrames);
    const videoWidth = video.videoWidth || 0;
    const videoHeight = video.videoHeight || 0;
    if (videoWidth === 0 || videoHeight === 0) throw new Error('Failed to get video dimensions');

    const size = opts.coverCrop
      ? { width: Math.max(1, Math.round(opts.canvasWidth)), height: Math.max(1, Math.round(opts.canvasHeight)) }
      : opts.resize === false
        ? { width: videoWidth, height: videoHeight }
        : fitWithin(videoWidth, videoHeight, opts.canvasWidth, opts.canvasHeight);
    const crop = opts.coverCrop ? coverCropRect(videoWidth, videoHeight, size.width, size.height) : null;
    const canvas = document.createElement('canvas');
    canvas.width = size.width;
    canvas.height = size.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Failed to get canvas context');

    const waitSeeked = () => new Promise<void>((resolve) => {
      let done = false;
      const finish = () => { if (!done) { done = true; resolve(); } };
      video.onseeked = finish;
      // 同一时间点重复跳帧可能不触发 seeked，2 秒兜底，不卡死。
      setTimeout(finish, 2000);
    });

    const assets: FrameAsset[] = [];
    for (let i = 0; i < totalFrames; i++) {
      if (opts.signal?.aborted) break;
      video.currentTime = i / effectiveFps;
      await waitSeeked();
      // 等一帧画完再抓，避免抓到上一帧。
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
      if (opts.signal?.aborted) break;
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      if (crop) ctx.drawImage(video, crop.sx, crop.sy, crop.sw, crop.sh, 0, 0, canvas.width, canvas.height);
      else ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
      const dataURL = canvas.toDataURL(mime, quality);
      assets.push({ dataURL, filename: `${opts.framePrefix}${i}${frameExtension}` });
      opts.onProgress?.(i + 1, totalFrames);
    }
    const frameCount = assets.length;
    return {
      assets,
      fps: effectiveFps,
      frameCount,
      duration: frameCount > 0 ? frameCount / effectiveFps : 0,
      width: size.width,
      height: size.height,
      capped: uncappedFrames > opts.maxFrames,
    };
  } finally {
    video.src = '';
    URL.revokeObjectURL(videoURL);
  }
}

// GIF 用 ImageDecoder 逐帧解（浏览器原生支持），帧同样按画布像素存、按上限截断。
export async function extractGifFrames(
  file: File | Blob,
  opts: {
    maxFrames: number;
    canvasWidth: number;
    canvasHeight: number;
    framePrefix: string;
    frameExtension?: string;
    quality?: number;
    assumedFps?: number;
    maxDurationSec?: number;
    resize?: boolean;
    coverCrop?: boolean;
    signal?: AbortSignal;
    onProgress?: (current: number, total: number) => void;
  },
): Promise<ExtractedFrames> {
  const AnyWin: any = window as any;
  if (!AnyWin.ImageDecoder) {
    throw new Error('Importing GIFs as video requires a browser with ImageDecoder (WebCodecs) support.');
  }
  const frameExtension = opts.frameExtension || '.png';
  const mime = frameExtension.toLowerCase() === '.webp' ? 'image/webp' : 'image/png';
  const quality = typeof opts.quality === 'number' ? opts.quality : 1;
  const assumedFps = opts.assumedFps || 15;
  const maxDurationSec = typeof opts.maxDurationSec === 'number' ? opts.maxDurationSec : MAX_VIDEO_DURATION_SEC;

  const buf = await file.arrayBuffer();
  const decoder: any = new AnyWin.ImageDecoder({ data: new Uint8Array(buf), type: 'image/gif' });
  let track: any = null;
  try { track = decoder.tracks?.selectedTrack || decoder.tracks?.[0] || null; } catch { /* ignore */ }
  let gifFrameCount: number = Number(track?.frameCount ?? 0);
  if (!Number.isFinite(gifFrameCount) || gifFrameCount <= 0) {
    gifFrameCount = 0;
    for (let i = 0; i < 300; i++) {
      try { await decoder.decode({ frameIndex: i }); gifFrameCount++; } catch { break; }
    }
  }
  const first = await decoder.decode({ frameIndex: 0 });
  const firstImage: any = first.image;
  const width = Number(firstImage?.displayWidth ?? firstImage?.codedWidth ?? firstImage?.width ?? 0);
  const height = Number(firstImage?.displayHeight ?? firstImage?.codedHeight ?? firstImage?.height ?? 0);
  try { firstImage.close?.(); } catch { /* ignore */ }
  if (!width || !height) throw new Error('Failed to get GIF dimensions');
  const size = opts.coverCrop
    ? { width: Math.max(1, Math.round(opts.canvasWidth)), height: Math.max(1, Math.round(opts.canvasHeight)) }
    : opts.resize === false
      ? { width, height }
      : fitWithin(width, height, opts.canvasWidth, opts.canvasHeight);
  const crop = opts.coverCrop ? coverCropRect(width, height, size.width, size.height) : null;
  const canvas = document.createElement('canvas');
  canvas.width = size.width;
  canvas.height = size.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Failed to get canvas context');
  const uncappedFrames = Math.min(gifFrameCount || 300, Math.floor(maxDurationSec * assumedFps));
  const totalFrames = Math.min(uncappedFrames, opts.maxFrames);
  const assets: FrameAsset[] = [];
  for (let i = 0; i < totalFrames; i++) {
    if (opts.signal?.aborted) break;
    try {
      const res = await decoder.decode({ frameIndex: i });
      const img: any = res.image;
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      if (crop) ctx.drawImage(img, crop.sx, crop.sy, crop.sw, crop.sh, 0, 0, canvas.width, canvas.height);
      else ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      const dataURL = canvas.toDataURL(mime, quality);
      assets.push({ dataURL, filename: `${opts.framePrefix}${i}${frameExtension}` });
      try { img.close?.(); } catch { /* ignore */ }
      opts.onProgress?.(i + 1, totalFrames);
    } catch { break; }
  }
  const frameCount = assets.length;
  return {
    assets,
    fps: assumedFps,
    frameCount,
    duration: frameCount > 0 ? frameCount / assumedFps : 0,
    width: size.width,
    height: size.height,
    capped: uncappedFrames > opts.maxFrames,
  };
}

// 把一张图片缩到画布内（已经比画布小的原样返回同一份 blob）。
// 导入的包里视频帧常是 3 倍图（1170×2532），直接存着手机解码吃力；缩到画布像素再存。
// 格式按文件名后缀定（zip 里读出的 blob 常没 mime 类型，只看 blob.type 会把 PNG 误存成 JPEG）。
export async function downscaleImageBlob(blob: Blob, maxWidth: number, maxHeight: number, filename?: string): Promise<Blob> {
  try {
    const bmp = await createImageBitmap(blob);
    try {
      const size = fitWithin(bmp.width, bmp.height, maxWidth, maxHeight);
      if (size.width >= bmp.width && size.height >= bmp.height) return blob;
      const canvas = document.createElement('canvas');
      canvas.width = size.width;
      canvas.height = size.height;
      const ctx = canvas.getContext('2d');
      if (!ctx) return blob;
      ctx.drawImage(bmp, 0, 0, size.width, size.height);
      const lower = `${filename || ''} ${(blob.type || '')}`.toLowerCase();
      const outMime = lower.includes('.png') || lower.includes('image/png')
        ? 'image/png'
        : lower.includes('.webp') || lower.includes('image/webp')
          ? 'image/webp'
          : 'image/jpeg';
      const out = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, outMime, 0.85));
      return out && out.size > 0 ? out : blob;
    } finally {
      try { bmp.close(); } catch { /* ignore */ }
    }
  } catch {
    return blob;
  }
}

// 导入 .tendies/.ca 包时，把视频图层收成帧存：
//   ① 帧数按上限截断（循环 400、解锁同步 120），多余的帧文件不存进工程；
//   ② 超出画布的帧缩到画布像素再存；
//   ⓪ 翻帧式 zPosition 翻帧组收成解锁同步视频图层（见 collapseFlipFrameGroups）。
//   ③ 包里的视频文件（mp4/mov）不存进工程——编辑器播不了视频文件，
//      打包再带上只是死重；单个视频配单个空视频图层时，现场解成帧接上去。

// 翻帧式 zPosition 翻帧组收成解锁同步视频图层：
// 别家导出的解锁同步视频不是一个视频图层，而是一个组（名叫 Chip）里塞 N 张
// 静态帧图层（frame_0…frame_N-1，src 是 assets/0.jpg…），靠三态 zPosition
// 覆盖翻帧（Locked 第 0 帧在最上、Unlock 末帧在最上；z 值用的就是
// lib/video-sync.ts 里 syncVideoFrameZValues 那套数）。
// 咱们编辑器只认 caplayKind=video 或 contents 关键帧动画的视频图层，
// 这种组会原样导成 N 个图片图层，画布上 N 张 <img> 同时解码（37 帧
// 720×1280 约 130MB 位图），真机上容易把 WebView 内存顶爆、直接崩。
// 这里在导入时把它收成一个解锁同步视频图层（syncWWithState），渲染时
// 只显示当前顶帧，跟咱们自己导的同步视频同一套路；三态覆盖继续指
// 原来的子图层 id，不用改。收完再走下面 ①② 的帧数截断和缩图。
const FRAME_NAME_RE = /^(.*?)(\d+)(\.[a-z0-9]+)$/i;

function tryCollapseFlipGroup(
  group: AnyLayer,
  children: AnyLayer[],
  overrides: CAStateOverrides | undefined,
): AnyLayer | null {
  if (!overrides || children.length < 2) return null;
  type FrameInfo = { layer: AnyLayer; index: number; prefix: string; ext: string };
  const frames: FrameInfo[] = [];
  for (const child of children) {
    const c = child as unknown as { type?: string; src?: string };
    if (c.type !== 'image' || typeof c.src !== 'string') return null;
    const fileName = c.src.split('/').pop() || '';
    const m = fileName.match(FRAME_NAME_RE);
    if (!m) return null;
    frames.push({ layer: child, index: Number(m[2]), prefix: m[1], ext: m[3] });
  }
  const prefix = frames[0].prefix;
  const ext = frames[0].ext;
  if (!frames.every((f) => f.prefix === prefix && f.ext === ext)) return null;
  const sorted = [...frames].sort((a, b) => a.index - b.index);
  for (let k = 0; k < sorted.length; k++) {
    if (sorted[k].index !== sorted[0].index + k) return null;
  }
  const sizeOf = (l: AnyLayer) => (l as unknown as { size?: { w: number; h: number } }).size;
  const w = sizeOf(sorted[0].layer)?.w;
  const h = sizeOf(sorted[0].layer)?.h;
  if (!(typeof w === 'number' && w > 0 && typeof h === 'number' && h > 0)) return null;
  if (!sorted.every((f) => sizeOf(f.layer)?.w === w && sizeOf(f.layer)?.h === h)) return null;
  // 翻帧签名：至少两个子图层有 zPosition 覆盖，且 Locked/Unlock 顶帧不同。
  // 静态拼贴（没覆盖、或各态顶帧相同）不收，行为不变。
  const childIds = new Set(sorted.map((f) => f.layer.id));
  const indexById = new Map(sorted.map((f) => [f.layer.id, f.index] as const));
  const covered = new Set<string>();
  const topIndexForState = (state: string): number | null => {
    const list = overrides[state];
    if (!list) return null;
    let best: number | null = null;
    let bestZ = -Infinity;
    for (const o of list) {
      if (o.keyPath !== 'zPosition' || !childIds.has(o.targetId)) continue;
      covered.add(o.targetId);
      const v = typeof o.value === 'number' ? o.value : Number(o.value);
      if (!Number.isFinite(v)) continue;
      if (v > bestZ) { bestZ = v; best = indexById.get(o.targetId) ?? null; }
    }
    return best;
  };
  const lockedTop = topIndexForState('Locked');
  const unlockTop = topIndexForState('Unlock');
  if (lockedTop === null || unlockTop === null || lockedTop === unlockTop) return null;
  if (covered.size < 2) return null;

  const frameCount = sorted.length;
  const firstLayer = sorted[0].layer as any;
  // 组的位置要折进视频图层：子图层位置是组内坐标，视频图层挂在根下，
  // 位置得是根坐标（组在原点、锚点 0,0 时数值不变，通用公式照算）。
  const g = group as any;
  const absX = (g.position?.x ?? 0) - (g.anchorPoint?.x ?? 0.5) * (g.size?.w ?? 0) + (firstLayer.position?.x ?? w / 2);
  const absY = (g.position?.y ?? 0) - (g.anchorPoint?.y ?? 0.5) * (g.size?.h ?? 0) + (firstLayer.position?.y ?? h / 2);
  // 子图层按咱们同步视频的规矩归一化（尺寸=视频尺寸、位置=中心、fit fill），
  // id/src/zPosition 留着，三态覆盖继续指这些 id；重导时跟自家同步视频一个写法。
  const videoChildren = sorted.map((f) => ({
    ...(f.layer as any),
    size: { w, h },
    position: { x: w / 2, y: h / 2 },
    fit: 'fill',
  }) as AnyLayer);
  const video = {
    ...(firstLayer as object),
    id: group.id,
    name: group.name || '视频',
    type: 'video',
    position: { x: absX, y: absY },
    size: { w, h },
    frameCount,
    fps: 30,
    duration: frameCount / 30,
    autoReverses: false,
    framePrefix: prefix,
    frameExtension: ext,
    calculationMode: 'discrete',
    syncWWithState: true,
    syncStateFrameMode: {
      Locked: SyncStateFrameMode.BEGINNING,
      Unlock: SyncStateFrameMode.END,
      Sleep: SyncStateFrameMode.BEGINNING,
    },
    children: videoChildren,
  } as unknown as AnyLayer;
  // 视频图层不走静态 src，别把首帧的 src 留下来。
  delete (video as any).src;
  return video;
}

function collapseFlipFrameGroups(bundle: Omit<CAProjectBundle, 'project'>): void {
  const overrides = bundle.stateOverrides;
  const walkList = (list: AnyLayer[] | undefined): void => {
    if (!list) return;
    for (let i = 0; i < list.length; i++) {
      const layer = list[i];
      const children = (layer as unknown as { children?: AnyLayer[] }).children;
      // 已经是视频图层的不用再收（自家同步视频就是视频图层 + 帧子图层，
      // 再收一遍会把 fps/时长/同步模式重置回默认值）。
      if (children && children.length >= 2 && layer.type !== 'video') {
        const collapsed = tryCollapseFlipGroup(layer, children, overrides);
        if (collapsed) {
          list[i] = collapsed;
          continue;
        }
      }
      if (children?.length) walkList(children);
    }
  };
  const rootChildren = (bundle.root as unknown as { children?: AnyLayer[] })?.children;
  if (rootChildren?.length) walkList(rootChildren);
}

export async function normalizeImportedVideoLayers(
  bundle: Omit<CAProjectBundle, 'project'>,
  canvasWidth: number,
  canvasHeight: number,
): Promise<void> {
  if (!bundle.assets) bundle.assets = {};
  const assets = bundle.assets;
  // 先把 翻帧式翻帧组收成视频图层，再走下面 ①②③（截断、缩图、视频文件处理）。
  collapseFlipFrameGroups(bundle);
  const videoLayers: VideoLayer[] = [];
  const walk = (layers: AnyLayer[] | undefined) => {
    for (const layer of layers || []) {
      if ((layer as AnyLayer).type === 'video') videoLayers.push(layer as VideoLayer);
      const children = (layer as unknown as { children?: AnyLayer[] }).children;
      if (children?.length) walk(children);
    }
  };
  const rootChildren = (bundle.root as unknown as { children?: AnyLayer[] })?.children;
  if ((bundle.root as AnyLayer)?.type === 'video') videoLayers.push(bundle.root as VideoLayer);
  if (rootChildren?.length) walk(rootChildren);

  for (const layer of videoLayers) {
    const maxFrames = maxFramesForVideo(!!layer.syncWWithState);
    // 前缀可能是空串（别家的帧就叫 0.jpg、1.jpg…），空串是合法前缀，
    // 不能用 || 吞掉——只在没写时才补默认。
    const prefix = layer.framePrefix ?? `${layer.id}_frame_`;
    let ext = layer.frameExtension || '.jpg';
    if (!ext.startsWith('.')) ext = `.${ext}`;
    const frameCount = Math.max(0, Math.floor(layer.frameCount || 0));
    const fps = typeof layer.fps === 'number' && layer.fps > 0
      ? layer.fps
      : (typeof layer.duration === 'number' && layer.duration > 0 && frameCount > 0
        ? frameCount / layer.duration
        : 30);
    // 帧文件名：有显式清单（合并过重复帧）按清单，没有才按前缀+序号拼。
    // 只拼序号会拼到被合并掉的不存在文件，缩图漏掉、截断删错。
    const frameNameAt = (i: number) => (Array.isArray(layer.frameFiles) && layer.frameFiles[i]
      ? String(layer.frameFiles[i]).split('/').pop() as string
      : `${prefix}${i}${ext}`);
    // ① 截断：多余的帧文件不存。清单跟着截到同长，不然长度和帧数对不上、
    // 后面所有按清单取帧的地方都会把清单整份丢掉退回拼序号。
    if (frameCount > maxFrames) {
      const keptNames = new Set<string>();
      for (let i = 0; i < maxFrames; i++) keptNames.add(frameNameAt(i));
      for (let i = maxFrames; i < frameCount; i++) {
        const name = frameNameAt(i);
        // 重复帧和保留帧共用同一份文件时不能删，删了保留帧也白掉。
        if (!keptNames.has(name)) delete assets[name];
      }
      if (Array.isArray(layer.frameFiles)) layer.frameFiles = layer.frameFiles.slice(0, maxFrames);
      layer.frameCount = maxFrames;
      layer.duration = maxFrames / fps;
    }
    // ② 超出画布的帧缩到画布像素。重复帧共用文件只缩一次。
    const kept = Math.max(0, Math.floor(layer.frameCount || 0));
    const downscaledNames = new Set<string>();
    for (let i = 0; i < kept; i++) {
      const name = frameNameAt(i);
      if (downscaledNames.has(name)) continue;
      downscaledNames.add(name);
      const asset = assets[name];
      if (!asset) continue;
      const data = asset.data instanceof Blob ? asset.data : new Blob([asset.data as ArrayBuffer]);
      const smaller = await downscaleImageBlob(data, canvasWidth, canvasHeight, name);
      if (smaller !== data) assets[name] = { path: `assets/${name}`, data: smaller };
    }
  }

  // ③ 包里的视频文件：单个视频配单个空视频图层时现场解成帧；其余不存进工程。
  const videoNames = Object.keys(assets).filter((n) => isVideoFilename(n));
  for (const name of videoNames) {
    const asset = assets[name];
    delete assets[name];
    const emptyLayers = videoLayers.filter((l) => Math.max(0, Math.floor(l.frameCount || 0)) === 0);
    if (asset && videoNames.length === 1 && emptyLayers.length === 1) {
      try {
        const data = asset.data instanceof Blob ? asset.data : new Blob([asset.data as ArrayBuffer]);
        const layer = emptyLayers[0];
        const prefix = layer.framePrefix ?? `${layer.id}_frame_`;
        const ext = '.jpg';
        const res = await extractVideoFrames(data, {
          selectedFps: 30,
          maxFrames: maxFramesForVideo(!!layer.syncWWithState),
          canvasWidth,
          canvasHeight,
          framePrefix: prefix,
          frameExtension: ext,
          quality: 0.85,
        });
        for (const frame of res.assets) {
          assets[frame.filename] = { path: `assets/${frame.filename}`, data: await dataURLToBlob(frame.dataURL) };
        }
        layer.frameCount = res.frameCount;
        layer.fps = res.fps;
        layer.duration = res.duration;
        layer.framePrefix = prefix;
        layer.frameExtension = ext;
        continue;
      } catch (err) {
        try { console.warn(`[import] 视频文件 ${name} 解帧失败，已跳过`, err); } catch { /* ignore */ }
      }
    }
    try { console.warn(`[import] 包里的视频文件 ${name} 已跳过：编辑器只存帧，不存视频文件`); } catch { /* ignore */ }
  }
}
