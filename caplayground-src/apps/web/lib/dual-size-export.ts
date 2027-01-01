// 多尺寸导出（V1.12.5 功能）：一个包，多套尺寸——手机版 390×844、iPad 竖屏 820×1180、
// iPad 横屏 1180×820、Duo 外屏 466×678、Duo 内屏 964×678（内屏是横屏，高跟外屏一样是 678，只宽一档）。
// 只做普通（分层）项目那条路，陀螺仪项目不走这里。
// 做法：每个图片图层上按套存图（layer.variantSrc，按尺寸 id 存文件名，
// 跟 src 一样存在共享 assets/ 里）；哪套填了图，导出就多出那套的 .wallpaper 文件夹，
// 各带自己的 Background/Floating .ca；只填一套时保持老行为，只出一套。
// 老的 ipadSrc 继续认，就是 iPad 竖屏那套。
// 描述符那份 Wallpaper.plist（深景版 XML 模板）里没有 productTypes 字段，
// 只有 logicalScreenClass + 三个 .ca 文件名——深景导出那步会按每个文件夹的后缀各写一份，
// 所以多套都写上，不用另外补字段。
// 注意：Duo 外屏有自己的尺寸类 466w-678h@3x~iphone（拆云屿邮航真机包实测），
// 导出时单独出一套；Duo 内屏 964×678（外屏 5.4 英寸 1398×2034、内屏 7.6 英寸 1878×2670，
// 用户 2026-12-09 给的准数：内屏高跟外屏一样是 678，宽按 2670/1878=1.422 算是 964），
// 尺寸类 964w-678h@3x~iphone。
import type JSZip from "jszip";
import { IPHONE_SIZE_SUFFIX, wallpaperSizeSuffix } from "@/lib/ca/wallpaper-size";
import { docForOrientation } from "@/lib/orientation-layout";

export const IPAD_EXPORT_W = 820;
export const IPAD_EXPORT_H = 1180;
export const IPAD_SIZE_SUFFIX = wallpaperSizeSuffix(IPAD_EXPORT_W, IPAD_EXPORT_H); // 820w-1180h@2x~ipad
export const IPHONE_EXPORT_W = 390;
export const IPHONE_EXPORT_H = 844;
// iPad 横屏：跟竖屏宽高对调。
export const IPAD_LANDSCAPE_EXPORT_W = 1180;
export const IPAD_LANDSCAPE_EXPORT_H = 820;
export const IPAD_LANDSCAPE_SIZE_SUFFIX = wallpaperSizeSuffix(IPAD_LANDSCAPE_EXPORT_W, IPAD_LANDSCAPE_EXPORT_H); // 1180w-820h@2x~ipad
// Duo 外屏：466×678（拆云屿邮航真机包实测，中间比例 0.687）。
export const DUO_OUTER_EXPORT_W = 466;
export const DUO_OUTER_EXPORT_H = 678;
export const DUO_OUTER_SIZE_SUFFIX = "466w-678h@3x~iphone";
// Duo 内屏：964×678（横屏，高跟外屏一样是 678，只宽一档；用户 2026-12-09 给的准数）。
export const DUO_INNER_EXPORT_W = 964;
export const DUO_INNER_EXPORT_H = 678;
export const DUO_INNER_SIZE_SUFFIX = "964w-678h@3x~iphone";

export type VariantId = "phone" | "ipadPortrait" | "ipadLandscape" | "duoOuter" | "duoInner";

export interface VariantDef {
  id: VariantId;
  label: string;
  width: number;
  height: number;
  suffix: string;
}

export const VARIANTS: VariantDef[] = [
  { id: "phone", label: "手机", width: IPHONE_EXPORT_W, height: IPHONE_EXPORT_H, suffix: IPHONE_SIZE_SUFFIX },
  { id: "ipadPortrait", label: "iPad 竖屏", width: IPAD_EXPORT_W, height: IPAD_EXPORT_H, suffix: IPAD_SIZE_SUFFIX },
  { id: "ipadLandscape", label: "iPad 横屏", width: IPAD_LANDSCAPE_EXPORT_W, height: IPAD_LANDSCAPE_EXPORT_H, suffix: IPAD_LANDSCAPE_SIZE_SUFFIX },
  { id: "duoOuter", label: "Duo 外屏", width: DUO_OUTER_EXPORT_W, height: DUO_OUTER_EXPORT_H, suffix: DUO_OUTER_SIZE_SUFFIX },
  { id: "duoInner", label: "Duo 内屏", width: DUO_INNER_EXPORT_W, height: DUO_INNER_EXPORT_H, suffix: DUO_INNER_SIZE_SUFFIX },
];

// 导出包的 .wallpaper 文件夹名：用本次身份的家族名，不带旧布局痕迹。
// 单文件陀螺仪包若文件夹名带旧痕迹，安装器会判旧格式并弹转换，转换又丢视差；
// 能动包就是 <编号>.<家族名>-<尺寸>.wallpaper，清单与 userInfo 都指这个名字。
export function exportWallpaperFolderName(exportNumber: number, exportFamily: string, suffix: string): string {
  const family = (exportFamily || "Custom").replace(/[^a-z0-9]/gi, "") || "Custom";
  const safeFamily = /^(wwdc_?2022|wwdc22)$/i.test(family) ? "Custom" : family;
  return `${exportNumber}.${safeFamily}-${suffix}.wallpaper`;
}

export function exportCaFolderName(exportNumber: number, exportFamily: string, kind: "Background" | "Floating" | "Foreground", suffix: string): string {
  const family = (exportFamily || "Custom").replace(/[^a-z0-9]/gi, "") || "Custom";
  const safeFamily = /^(wwdc_?2022|wwdc22)$/i.test(family) ? "Custom" : family;
  return `${exportNumber}_${safeFamily}_${kind}-${suffix}.ca`;
}

export function variantDef(id: VariantId): VariantDef {
  return VARIANTS.find((v) => v.id === id) ?? VARIANTS[0];
}

export interface ExportVariant {
  id: VariantId;
  suffix: string;
  width: number;
  height: number;
}

function basename(p: string): string {
  return (p || "").split("/").pop() || "";
}

// 某张图片图层在某套尺寸下用的图：优先用那套填的图（variantSrc），
// iPad 竖屏那套没填 variantSrc 时退到老的 ipadSrc；都没填就用手机那张 src。
// 返回文件名（basename），没图时返回 null。
export function resolveVariantImageFilename(layer: any, variantId: VariantId): string | null {
  if (!layer || layer.type !== "image") return null;
  const vs = layer.variantSrc;
  if (vs && typeof vs === "object" && typeof vs[variantId] === "string" && basename(vs[variantId])) {
    return basename(vs[variantId]);
  }
  if (variantId === "ipadPortrait" && typeof layer.ipadSrc === "string" && basename(layer.ipadSrc)) {
    return basename(layer.ipadSrc);
  }
  if (typeof layer.src === "string" && basename(layer.src)) return basename(layer.src);
  return null;
}

// 某张图片图层有没有给某套单独填图（不是手机那张）：填了才算那套"有图"。
export function layerHasVariantImage(layer: any, variantId: VariantId): boolean {
  if (!layer || layer.type !== "image" || variantId === "phone") return false;
  const vs = layer.variantSrc;
  if (vs && typeof vs === "object" && typeof vs[variantId] === "string" && basename(vs[variantId])) return true;
  if (variantId === "ipadPortrait" && typeof layer.ipadSrc === "string" && basename(layer.ipadSrc)) return true;
  return false;
}

// 项目里哪些套填了图（手机那套除外）：先找背景画布，再找漂浮画布（顶层 + 子图层都找）。
export function findFilledVariantIds(docLike: {
  docs: { background: { layers: any[] }; floating: { layers: any[] }; wallpaper: { layers: any[] } };
}): VariantId[] {
  const filled = new Set<VariantId>();
  const walk = (list: any[]) => {
    for (const l of list || []) {
      for (const v of VARIANTS) {
        if (v.id !== "phone" && layerHasVariantImage(l, v.id)) filled.add(v.id);
      }
      if (Array.isArray(l?.children)) walk(l.children);
    }
  };
  walk(docLike.docs.background?.layers);
  walk(docLike.docs.floating?.layers);
  return VARIANTS.filter((v) => filled.has(v.id)).map((v) => v.id);
}

// 项目里有没有填 iPad 版图片：先找背景画布，再找漂浮画布（顶层 + 子图层都找）。
// （老接口，留着给别处用；新逻辑走 findFilledVariantIds。）
export function findIpadImageFilename(docLike: {
  docs: { background: { layers: any[] }; floating: { layers: any[] }; wallpaper: { layers: any[] } };
}): string | null {
  const walk = (list: any[]): string | null => {
    for (const l of list || []) {
      if (l?.type === "image" && typeof l.ipadSrc === "string" && basename(l.ipadSrc)) {
        return basename(l.ipadSrc);
      }
      if (Array.isArray(l?.children)) {
        const hit = walk(l.children);
        if (hit) return hit;
      }
    }
    return null;
  };
  return walk(docLike.docs.background?.layers) || walk(docLike.docs.floating?.layers) || null;
}

export function isDualSizeExport(docLike: {
  meta: { gyroEnabled?: boolean };
  docs: { background: { layers: any[] }; floating: { layers: any[] }; wallpaper: { layers: any[] } };
}): boolean {
  if (docLike.meta?.gyroEnabled) return false;
  return findIpadImageFilename(docLike) !== null;
}

// 本次导出要出的几套尺寸：只填一套图时就是画布本身那套（老行为）；
// 哪套填了图就多出那套（手机那套永远第一套；Duo 外屏有自己的尺寸类，填了图就单独出一套）。
// selectedIds 传了就只打勾选的那几套（导出对话框手动勾选）；没传或勾选后为空时保持老行为（全打）。
export function exportVariantsFor(docLike: {
  meta: { width: number; height: number; gyroEnabled?: boolean };
  docs: { background: { layers: any[] }; floating: { layers: any[] }; wallpaper: { layers: any[] } };
}, selectedIds?: Iterable<VariantId>): ExportVariant[] {
  // 先算出全部会打的套（老逻辑不动）。
  let full: ExportVariant[];
  if (docLike.meta?.gyroEnabled) {
    const w = docLike.meta?.width || IPHONE_EXPORT_W;
    const h = docLike.meta?.height || IPHONE_EXPORT_H;
    full = [{ id: "phone", suffix: wallpaperSizeSuffix(w, h), width: Math.round(w), height: Math.round(h) }];
  } else {
    const filled = findFilledVariantIds(docLike);
    if (filled.length === 0) {
      const w = docLike.meta?.width || IPHONE_EXPORT_W;
      const h = docLike.meta?.height || IPHONE_EXPORT_H;
      full = [{ id: "phone", suffix: wallpaperSizeSuffix(w, h), width: Math.round(w), height: Math.round(h) }];
    } else {
      const out: ExportVariant[] = [
        { id: "phone", suffix: IPHONE_SIZE_SUFFIX, width: IPHONE_EXPORT_W, height: IPHONE_EXPORT_H },
      ];
      const seenSuffix = new Set<string>([IPHONE_SIZE_SUFFIX]);
      for (const id of filled) {
        const def = variantDef(id);
        if (seenSuffix.has(def.suffix)) continue;
        seenSuffix.add(def.suffix);
        out.push({ id: def.id, suffix: def.suffix, width: def.width, height: def.height });
      }
      full = out;
    }
  }
  // 手动勾选：只打勾选的那几套；没传或勾选后为空时保持老行为（全打）。
  if (selectedIds) {
    const sel = new Set(selectedIds);
    const filtered = full.filter((v) => sel.has(v.id));
    if (filtered.length > 0) return filtered;
  }
  return full;
}

// cover 裁切矩形（contentsRect 用，单位坐标）：把原尺寸的图按比例裁切铺满目标尺寸，
// 不拉伸；居中裁，上下/左右对称。长宽比已经对得上时返回 null（不用裁）。
export function coverContentsRect(
  srcW: number, srcH: number, targetW: number, targetH: number,
): { x: number; y: number; w: number; h: number } | null {
  if (!srcW || !srcH || !targetW || !targetH) return null;
  const scale = Math.max(targetW / srcW, targetH / srcH);
  const rw = targetW / scale / srcW;
  const rh = targetH / scale / srcH;
  if (rw >= 0.999 && rh >= 0.999) return null;
  const round6 = (v: number) => Math.round(v * 1e6) / 1e6;
  return { x: round6((1 - rw) / 2), y: round6((1 - rh) / 2), w: round6(rw), h: round6(rh) };
}

// 把一份文档等比缩放到目标尺寸：宽高只用一个缩放因子（取宽高比里小的那个），
// 位置按画布中心等比挪，宁可上下或左右留空，也不把图拉变形；
// 跟设置里切画布 setCanvasSize 同一套做法。
// 传了 variantId 时，填了那套图片的图层换用那套的图（没填的仍用手机那张）。
// 只动顶层图层的位置/尺寸和图片引用，状态切换、动画原样保留；
// 状态覆盖里的位置/尺寸也跟着按同一比例缩（锁屏/解锁/息屏三个态都缩）。
export function buildScaledExportDoc(
  docLike: {
    meta: { width: number; height: number; [k: string]: any };
    docs: { background: any; floating: any; wallpaper: any };
  },
  targetW: number,
  targetH: number,
  variantId?: VariantId | boolean | null,
  // fillFullBleed：铺满原画布的图片图层（壁纸底图）切到别的尺寸时也要铺满新画布
  // （位置按宽高各自的比例挪、尺寸直接改成新画布），不然手机竖图切到 iPad 横屏
  // 就剩中间一条竖条、看着像尺寸错了。编辑器的 viewDoc 和导出都传这个选项；
  // 导出时没换图的同时写 contentsRect 裁切（见 fullBleedContentsRect），
  // 真机按默认拉伸填满框也不会变形；换了那套的图不写，那张图就是按这套尺寸准备的。
  opts?: { fillFullBleed?: boolean; coverCrop?: boolean },
): { meta: any; docs: { background: any; floating: any; wallpaper: any } } {
  const srcW = docLike.meta?.width || IPHONE_EXPORT_W;
  const srcH = docLike.meta?.height || IPHONE_EXPORT_H;
  // coverCrop：导入包的根画布不是编辑器尺寸（比如根 440×956、或方根里
  // 套逻辑画布），真机是把根画布铺满屏幕、溢出裁掉。显示也照铺满裁切：
  // 缩放因子取宽高比里大的那个，整体居中，溢出部分靠画布裁剪。
  // 这种模式不再硬把铺满图层压成新画布尺寸——带放大构图的状态
  // （锁屏背景放大偏移）一压就露白边，铺满缩放本身已经盖满了。
  const coverCrop = !!opts?.coverCrop;
  const s = coverCrop
    ? Math.max(targetW / srcW, targetH / srcH)
    : Math.min(targetW / srcW, targetH / srcH);
  const fillFullBleed = !!opts?.fillFullBleed && !coverCrop;
  // 铺满比例：放大构图的状态覆盖按这个比例映射，框自己盖满新画布。
  const sCover = Math.max(targetW / srcW, targetH / srcH);
  // 每层的位置数值活在哪个坐标系：顶层、或父层尺寸正好是原画布的，
  // 位置是画布坐标，缩放时按画布中心挪；父层是场景/逻辑画布那种
  // 嵌套容器的，位置是父层内部坐标，父层已经缩过了，这里只能乘 s，
  // 再按画布中心挪就会把深层图层（列车、云、旅人）全挪跑偏。
  type LayerInfo = {
    canvasCoords: boolean;
    basePos?: { x: number; y: number };
    baseSize?: { w: number; h: number };
  };
  const layerInfo = new Map<string, LayerInfo>();
  const collectInfo = (layers: any[], parentSize: { w: number; h: number } | null) => {
    for (const l of layers || []) {
      if (!l) continue;
      const canvasCoords =
        !parentSize ||
        (Math.abs(parentSize.w - srcW) <= srcW * 0.02 &&
          Math.abs(parentSize.h - srcH) <= srcH * 0.02);
      if (l.id) {
        layerInfo.set(l.id, {
          canvasCoords,
          basePos: l.position ? { x: l.position.x ?? 0, y: l.position.y ?? 0 } : undefined,
          baseSize: l.size ? { w: l.size.w ?? 0, h: l.size.h ?? 0 } : undefined,
        });
      }
      if (Array.isArray(l.children)) {
        collectInfo(l.children, l.size ? { w: l.size.w ?? 0, h: l.size.h ?? 0 } : parentSize);
      }
    }
  };
  collectInfo(docLike.docs.background?.layers, null);
  collectInfo(docLike.docs.floating?.layers, null);
  collectInfo(docLike.docs.wallpaper?.layers, null);
  // 铺满原画布的图片图层才填满新画布（贴纸类小图层不算，照常等比缩）。
  // 图片和视频都算：视频图层以前被漏掉，手机竖视频切到 iPad 横屏只剩中间一条。
  // 铺满按缩放后的实际框算：bounds 不到画布、靠 transform.scale 放大
  // 铺满的背景图也算，只看 bounds 会漏掉它、切尺寸就露白边。
  const isFullBleedImage = (l: any): boolean =>
    fillFullBleed &&
    // 只认活在画布坐标系里的铺满图：嵌套场景里的底图（父层是
    // 场景容器）硬压成新画布尺寸会跟父层缩放叠加，位置尺寸全偏。
    (layerInfo.get(l?.id)?.canvasCoords ?? true) &&
    (l?.type === "image" || l?.type === "video") &&
    l.size && typeof l.size === "object" &&
    (l.size.w ?? 0) * Math.abs(l.scaleX ?? l.scale ?? 1) >= srcW * 0.99 &&
    (l.size.h ?? 0) * Math.abs(l.scaleY ?? l.scale ?? 1) >= srcH * 0.99;
  // 铺满图层对齐新画布：尺寸改成新画布，position 按 anchor 落到新画布
  // 对应边（框正好贴满画布），缩放清掉。以前 position 按原位置比例挪，
  // 原包背景框比画布大又偏移（视差留边）时，尺寸缩回画布、偏移还留着，
  // 就左偏、右露白、底露白。
  const anchorOf = (l: any) => ({
    x: Number(l?.anchorPoint?.x ?? 0.5),
    y: Number(l?.anchorPoint?.y ?? 0.5),
  });
  const fillPos = (l: any) => {
    const a = anchorOf(l);
    return { ...(l?.position || {}), x: a.x * targetW, y: a.y * targetH };
  };
  const fillSize = { w: targetW, h: targetH };
  // 铺满图层 id -> anchor：状态覆盖里也要按 anchor 对齐。
  const fullBleedAnchors = new Map<string, { x: number; y: number }>();
  const collectFullBleed = (layers: any[]) => {
    for (const l of layers || []) {
      if (isFullBleedImage(l)) fullBleedAnchors.set(l.id, anchorOf(l));
      if (Array.isArray(l.children)) collectFullBleed(l.children);
    }
  };
  collectFullBleed(docLike.docs.background?.layers);
  collectFullBleed(docLike.docs.floating?.layers);
  collectFullBleed(docLike.docs.wallpaper?.layers);
  // 老调用传 true 表示 iPad 那套（换 iPad 图）；新调用直接传尺寸 id。
  const vid: VariantId | null =
    variantId === true ? "ipadPortrait" : typeof variantId === "string" ? variantId : null;
  // 这套有没有给这张图层单独填图（换了图）：换了图就不写 contentsRect，
  // 那张图就是按这套尺寸准备的，默认长宽比对得上。
  const imageSwappedForVariant = (l: any): boolean => {
    if (!vid || !l || l.type !== "image") return false;
    const fn = resolveVariantImageFilename(l, vid);
    const orig = typeof l.src === "string" ? basename(l.src) : "";
    return !!fn && !!orig && basename(fn) !== orig;
  };
  // 铺满图层的裁切矩形：没换图时按原尺寸算，换了图不裁。
  const fullBleedContentsRect = (l: any): { x: number; y: number; w: number; h: number } | null => {
    if (!l || !l.size || typeof l.size !== "object") return null;
    if (imageSwappedForVariant(l)) return null;
    return coverContentsRect(l.size.w * Math.abs(l.scaleX ?? l.scale ?? 1), l.size.h * Math.abs(l.scaleY ?? l.scale ?? 1), targetW, targetH);
  };
  // 换图：填了那套图片的图层换用那套的图（没填的仍用手机那张）。
  const swapImage = (l: any): any => {
    if (vid && l.type === "image") {
      const fn = resolveVariantImageFilename(l, vid);
      if (fn) return { ...l, src: fn };
    }
    return l;
  };
  // 位置按画布中心等比挪，尺寸直接乘 s（只在有 position/size 对象时动）。
  const scalePosCentered = (pos: any) => ({
    ...pos,
    x: targetW / 2 + ((pos?.x ?? 0) - srcW / 2) * s,
    y: targetH / 2 + ((pos?.y ?? 0) - srcH / 2) * s,
  });
  const scaleSize = (size: any) => ({
    ...size,
    w: (size?.w ?? 0) * s,
    h: (size?.h ?? 0) * s,
  });
  // 动画数值跟图层一起缩：位置/尺寸类数值活在父层坐标系里，
  // 图层缩了、动画值不缩，播放时图层就跳回原坐标（看着跑偏或不动）。
  // 画布坐标的按中心挪，父层内部坐标的只乘 s；位移差永远只乘 s；
  // 旋转、透明度、缩放、裁切框原点是无量纲的，不动。
  const scaleAnimations = (l: any, canvasCoords: boolean): any => {
    if (!Array.isArray(l?.animations) || l.animations.length === 0) return l;
    const posX = (v: number) => (canvasCoords ? targetW / 2 + (v - srcW / 2) * s : v * s);
    const posY = (v: number) => (canvasCoords ? targetH / 2 + (v - srcH / 2) * s : v * s);
    return {
      ...l,
      animations: l.animations.map((a: any) => {
        if (!a || !Array.isArray(a.values)) return a;
        switch (a.keyPath) {
          case "position":
            return { ...a, values: a.values.map((v: any) => ({ ...v, x: posX(v?.x ?? 0), y: posY(v?.y ?? 0) })) };
          case "position.x":
            return { ...a, values: a.values.map((v: any) => posX(Number(v) || 0)) };
          case "position.y":
            return { ...a, values: a.values.map((v: any) => posY(Number(v) || 0)) };
          case "transform.translation.x":
          case "transform.translation.y":
          case "bounds.size.width":
          case "bounds.size.height":
            return { ...a, values: a.values.map((v: any) => (Number(v) || 0) * s) };
          case "bounds":
            return { ...a, values: a.values.map((v: any) => ({ ...v, w: (v?.w ?? 0) * s, h: (v?.h ?? 0) * s })) };
          default:
            return a;
        }
      }),
    };
  };
  const canvasCoordsOf = (l: any): boolean => layerInfo.get(l?.id)?.canvasCoords ?? true;
  // 深层图层（父级已等比缩放）：位置和尺寸直接乘 s。铺满图层改填满新画布。
  const scaleDeep = (layers: any[]): any[] =>
    (layers || []).map((l: any) => {
      const out: any = scaleAnimations(swapImage({ ...l }), canvasCoordsOf(l));
      if (l.position && typeof l.position === "object") {
        out.position = { ...l.position, x: (l.position.x ?? 0) * s, y: (l.position.y ?? 0) * s };
      }
      if (l.size && typeof l.size === "object") out.size = scaleSize(l.size);
      if (Array.isArray(l.children)) out.children = scaleDeep(l.children);
      if (isFullBleedImage(l)) {
        out.size = { ...fillSize };
        out.scale = 1; delete out.scaleX; delete out.scaleY;
        if (l.position && typeof l.position === "object") out.position = fillPos(l);
        const rect = fullBleedContentsRect(l);
        if (rect) out.contentsRect = rect;
      }
      return out;
    });
  // 画布直属图层：位置按画布中心等比挪（保持相对位置、整体居中），尺寸乘 s。
  const scaleRootLayers = (layers: any[]): any[] =>
    (layers || []).map((l: any) => {
      if (l && (l.id === "background" || l.id === "floating")) {
        // 根容器改成新画布尺寸并居中；它的子图层按画布中心等比挪。
        const next: any = swapImage({ ...l, position: { x: targetW / 2, y: targetH / 2 }, size: { w: targetW, h: targetH } });
        if (Array.isArray(l.children)) {
          next.children = l.children.map((c: any) => {
            const cn: any = scaleAnimations(swapImage({ ...c }), canvasCoordsOf(c));
            if (c.position && typeof c.position === "object") cn.position = scalePosCentered(c.position);
            if (c.size && typeof c.size === "object") cn.size = scaleSize(c.size);
            if (Array.isArray(c.children)) cn.children = scaleDeep(c.children);
            if (isFullBleedImage(c)) {
              cn.size = { ...fillSize };
              cn.scale = 1; delete cn.scaleX; delete cn.scaleY;
              if (c.position && typeof c.position === "object") cn.position = fillPos(c);
              const rect = fullBleedContentsRect(c);
              if (rect) cn.contentsRect = rect;
            }
            return cn;
          });
        }
        return next;
      }
      // 非根容器的顶层图层：同样按画布中心等比挪。铺满图层改填满新画布。
      const next: any = scaleAnimations(swapImage({ ...l }), true);
      if (l.position && typeof l.position === "object") next.position = scalePosCentered(l.position);
      if (l.size && typeof l.size === "object") next.size = scaleSize(l.size);
      if (Array.isArray(l.children)) next.children = scaleDeep(l.children);
      if (isFullBleedImage(l)) {
        next.size = { ...fillSize };
        next.scale = 1; delete next.scaleX; delete next.scaleY;
        if (l.position && typeof l.position === "object") next.position = fillPos(l);
        const rect = fullBleedContentsRect(l);
        if (rect) next.contentsRect = rect;
      }
      return next;
    });
  // 状态覆盖里的位置/尺寸跟图层一起缩（只动位置和尺寸，旋转和透明度不动）。
  // 位置数值按图层所在的坐标系缩：画布坐标按中心挪，嵌套场景里的
  // 内部坐标只乘 s——以前一律按画布中心挪，方根套逻辑画布那种包
  // （场景、列车、旅人的位置都在内部坐标里）一切尺寸就全跑偏。
  // 铺满图层的状态覆盖：只有跟基准构图差不多时才对齐填满新画布；
  // 某个状态把背景放大偏移构图（锁屏放大裁切）时，硬压成新画布尺寸
  // 又保留偏移就会露白边，这种照常等比缩，放大后的框自己盖满。
  const scaleOverrides = (
    so: Record<string, Array<{ targetId: string; keyPath: string; value: string | number }>> | undefined,
  ) => {
    if (!so) return so;
    const out: Record<string, Array<{ targetId: string; keyPath: string; value: string | number }>> = {};
    for (const [state, list] of Object.entries(so)) {
      // 先按目标图层看这个状态的构图有没有明显放大/偏移。
      const zoomed = new Set<string>();
      for (const o of list) {
        if (typeof o.value !== "number" || !fullBleedAnchors.has(o.targetId)) continue;
        const info = layerInfo.get(o.targetId);
        if (!info) continue;
        if (o.keyPath === "bounds.size.width" && info.baseSize && Math.abs(o.value - info.baseSize.w) > info.baseSize.w * 0.03) zoomed.add(o.targetId);
        if (o.keyPath === "bounds.size.height" && info.baseSize && Math.abs(o.value - info.baseSize.h) > info.baseSize.h * 0.03) zoomed.add(o.targetId);
        if (o.keyPath === "position.x" && info.basePos && Math.abs(o.value - info.basePos.x) > srcW * 0.03) zoomed.add(o.targetId);
        if (o.keyPath === "position.y" && info.basePos && Math.abs(o.value - info.basePos.y) > srcH * 0.03) zoomed.add(o.targetId);
      }
      out[state] = list.map((o) => {
        if (typeof o.value !== "number") return o;
        const fbAnchor = fullBleedAnchors.get(o.targetId);
        if (fbAnchor && !zoomed.has(o.targetId)) {
          if (o.keyPath === "position.x") return { ...o, value: fbAnchor.x * targetW };
          if (o.keyPath === "position.y") return { ...o, value: fbAnchor.y * targetH };
          if (o.keyPath === "bounds.size.width") return { ...o, value: targetW };
          if (o.keyPath === "bounds.size.height") return { ...o, value: targetH };
          if (o.keyPath === "transform.scale" || o.keyPath === "transform.scale.xy"
            || o.keyPath === "transform.scale.x" || o.keyPath === "transform.scale.y") {
            return { ...o, value: 1 };
          }
        }
        if (fbAnchor && zoomed.has(o.targetId)) {
          // 放大构图：按铺满比例映射位置和尺寸，构图不压扁、框盖满。
          if (o.keyPath === "position.x") return { ...o, value: targetW / 2 + (o.value - srcW / 2) * sCover };
          if (o.keyPath === "position.y") return { ...o, value: targetH / 2 + (o.value - srcH / 2) * sCover };
          if (o.keyPath === "bounds.size.width") return { ...o, value: o.value * sCover };
          if (o.keyPath === "bounds.size.height") return { ...o, value: o.value * sCover };
        }
        const canvasCoords = layerInfo.get(o.targetId)?.canvasCoords ?? true;
        if (o.keyPath === "position.x") {
          return { ...o, value: canvasCoords ? targetW / 2 + (o.value - srcW / 2) * s : o.value * s };
        }
        if (o.keyPath === "position.y") {
          return { ...o, value: canvasCoords ? targetH / 2 + (o.value - srcH / 2) * s : o.value * s };
        }
        if (o.keyPath === "bounds.size.width") return { ...o, value: o.value * s };
        if (o.keyPath === "bounds.size.height") return { ...o, value: o.value * s };
        if (o.keyPath === "transform.translation.x" || o.keyPath === "transform.translation.y") {
          return { ...o, value: o.value * s };
        }
        return o;
      });
    }
    return out;
  };
  const scaleDoc = (d: any) =>
    d ? { ...d, layers: scaleRootLayers(d.layers || []), stateOverrides: scaleOverrides(d.stateOverrides) } : d;
  return {
    meta: { ...docLike.meta, width: targetW, height: targetH },
    docs: {
      background: scaleDoc(docLike.docs.background),
      floating: scaleDoc(docLike.docs.floating),
      wallpaper: scaleDoc(docLike.docs.wallpaper),
    },
  };
}

// 给某套尺寸建导出用的文档：手机那套就是原文档按手机尺寸缩（Duo 画布 466×678 → 390×844 时要缩）；
// 其他套按自己的尺寸缩、换上那套的图。单套导出时直接返回原文档（老行为，不动）。
export function buildVariantDoc(
  docLike: {
    meta: { width: number; height: number; [k: string]: any };
    docs: { background: any; floating: any; wallpaper: any };
  },
  variant: ExportVariant,
): { meta: any; docs: { background: any; floating: any; wallpaper: any } } {
  // 导出也铺满：跟编辑器 viewDoc 一样传 fillFullBleed，铺满图层尺寸改成新画布、
  // 没换图的同时写 contentsRect 裁切，真机按默认拉伸填满框也不会变形。
  // 单套导出不走这里，老行为不动。
  const oriented = docForOrientation(docLike, variant.width > variant.height ? "landscape" : "portrait");
  return buildScaledExportDoc(oriented, variant.width, variant.height, variant.id, { fillFullBleed: true });
}

// 等长字节替换：跟两处导出里已有的那份一模一样（NSKeyedArchiver 二进制 plist 用）。
export function replaceBytesEqualLength(data: Uint8Array, oldStr: string, newStr: string): Uint8Array {
  const oldBytes = new TextEncoder().encode(oldStr);
  const newBytes = new TextEncoder().encode(newStr);
  if (oldBytes.length !== newBytes.length) return data;
  const out = new Uint8Array(data);
  for (let i = 0; i + oldBytes.length <= out.length; i++) {
    let match = true;
    for (let j = 0; j < oldBytes.length; j++) {
      if (out[i + j] !== oldBytes[j]) {
        match = false;
        break;
      }
    }
    if (match) {
      out.set(newBytes, i);
      break;
    }
  }
  return out;
}

// 模板拷贝：把 tendies.zip 模板按本次导出的身份写进输出包。
// 带 iPhone 后缀的路径按 variants 各出一份（多尺寸就多份，单套就一份）；
// 不带后缀的文件（描述符、userInfo、快照等）只出一份，userInfo 里指向第一套（手机版）。
// 前景空壳 main.caml 的根尺寸按每套自己的画布写；陀螺仪模板那份清单只在陀螺仪时重写。
export async function copyTemplateIntoOutput(
  templateZip: JSZip,
  outputZip: JSZip,
  opts: {
    exportUuid: string;
    exportNumber: number;
    exportFamily: string;
    nameSafe: string;
    isGyro: boolean;
    variants: ExportVariant[];
  },
): Promise<void> {
  const { exportUuid, exportNumber, exportFamily, nameSafe, isGyro, variants } = opts;
  const primary = variants[0];
  for (const [relativePath, file] of Object.entries(templateZip.files)) {
    if (file.dir) continue;
    // 模板里的 macOS 垃圾不进包：能动包没有 __MACOSX/.DS_Store。
    if (relativePath.startsWith("__MACOSX/") || relativePath.endsWith(".DS_Store") || relativePath.includes("/._")) continue;
    const raw = await file.async("uint8array");
    // 这条路径带尺寸后缀 → 每套各一份；不带 → 只一份。
    const sized = relativePath.includes(IPHONE_SIZE_SUFFIX);
    const emissions = sized ? variants : [null];
    for (const variant of emissions) {
      const suffix = variant ? variant.suffix : primary.suffix;
      let outPath = relativePath
        .replaceAll(IPHONE_SIZE_SUFFIX, suffix)
        .replaceAll("09E9B685-7456-4856-9C10-47DF26B76C33", exportUuid)
        .replaceAll("99990000-0000-0000-0000-000000000000", exportUuid)
        .replaceAll(`7400.WWDC_2022-${suffix}.wallpaper`, exportWallpaperFolderName(exportNumber, exportFamily, suffix))
        .replaceAll(`7400.WWDC_2022_Background-${suffix}.ca`, exportCaFolderName(exportNumber, exportFamily, "Background", suffix))
        .replaceAll(`7400.WWDC_2022_Floating-${suffix}.ca`, exportCaFolderName(exportNumber, exportFamily, "Floating", suffix))
        .replaceAll(`7400.WWDC_2022_Foreground-${suffix}.ca`, exportCaFolderName(exportNumber, exportFamily, "Foreground", suffix));
      let content: Uint8Array = raw;
      if (outPath.endsWith("/com.apple.posterkit.provider.descriptor.identifier")) {
        content = new TextEncoder().encode(String(exportNumber));
      } else if (outPath.endsWith("/com.apple.posterkit.provider.contents.userInfo")) {
        const userInfoXml = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>wallpaperRepresentingIdentifier</key>
  <string>${exportNumber}</string>
  <key>wallpaperRepresentingFileName</key>
  <string>${exportWallpaperFolderName(exportNumber, exportFamily, primary.suffix)}</string>
  <key>posterEnvironmentOverrides</key>
  <data>e30=</data>
</dict>
</plist>`;
        content = new TextEncoder().encode(userInfoXml);
      } else if (outPath.endsWith("/com.apple.posterkit.provider.identifierURL.suggestionMetadata.plist")) {
        content = replaceBytesEqualLength(content, "327BA8A0-00D9-445D-A8AB-7E64CED0914E", exportUuid);
        content = replaceBytesEqualLength(content, "7400.DYNAMIC", `${exportNumber}.DYNAMIC`);
      } else if (isGyro && outPath.endsWith("/Wallpaper.plist")) {
        const gyroPlistXml = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>appearanceAware</key>
  <false/>
  <key>assets</key>
  <dict>
    <key>lockAndHome</key>
    <dict>
      <key>default</key>
      <dict>
        <key>assetFileName</key>
        <string>wallpaper.ca</string>
        <key>identifier</key>
        <integer>${exportNumber}</integer>
        <key>name</key>
        <string>${nameSafe}</string>
        <key>type</key>
        <string>ParameterizedCA</string>
      </dict>
    </dict>
  </dict>
  <key>contentVersion</key>
  <real>1.07</real>
  <key>family</key>
  <string>${exportFamily}</string>
  <key>identifier</key>
  <integer>${exportNumber}</integer>
  <key>logicalScreenClass</key>
  <string>any</string>
  <key>name</key>
  <string>${nameSafe}</string>
  <key>preferredProminentColor</key>
  <dict>
    <key>default</key>
    <string>#FFFFFF</string>
  </dict>
  <key>preferredTitleColor</key>
  <array>
    <string>#FFFFFF02</string>
  </array>
  <key>productTypes</key>
  <array>
    <string>iPhone18,3</string>
  </array>
  <key>version</key>
  <integer>6</integer>
  <key>wantsDeviceMotion</key>
  <true/>
</dict>
</plist>`;
        content = new TextEncoder().encode(gyroPlistXml);
      }
      // 前景是模板留下的空壳，根图层尺寸跟着每套自己的画布走。
      if (variant && outPath.endsWith(`/${exportCaFolderName(exportNumber, exportFamily, "Foreground", suffix)}/main.caml`)) {
        const text = new TextDecoder().decode(content)
          .replace('bounds="0 0 390 844"', `bounds="0 0 ${Math.round(variant.width)} ${Math.round(variant.height)}"`)
          .replace('position="195 422"', `position="${Math.round(variant.width / 2)} ${Math.round(variant.height / 2)}"`);
        content = new TextEncoder().encode(text);
      }
      outputZip.file(outPath, content);
    }
  }
}
