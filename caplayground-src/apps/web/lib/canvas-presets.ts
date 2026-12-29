// 画布三档：新建项目和导入视频共用同一份，免得两处写得不一样。
// 手机 390×844（最兼容的默认档）、iPad 竖屏 820×1180、iPad 横屏 1180×820。
// 尺寸是逻辑点数；导出高清靠帧清晰度倍率（iPad 2 倍正好是真机像素）。

export type CanvasPresetId = "phone" | "ipadPortrait" | "ipadLandscape";

export interface CanvasPreset {
  id: CanvasPresetId;
  label: string;
  hint: string;
  width: number;
  height: number;
  // 选这一档时默认的帧清晰度倍率：手机保持老默认 1 倍（包小），
  // iPad 默认 2 倍高清（820×2=1640，正好 iPad 真机像素，不糊）。
  defaultFrameScale: number;
}

export const CANVAS_PRESETS: CanvasPreset[] = [
  { id: "phone", label: "手机", hint: "竖屏壁纸", width: 390, height: 844, defaultFrameScale: 1 },
  { id: "ipadPortrait", label: "iPad 竖屏", hint: "竖着拿", width: 820, height: 1180, defaultFrameScale: 2 },
  { id: "ipadLandscape", label: "iPad 横屏", hint: "横着拿", width: 1180, height: 820, defaultFrameScale: 2 },
];

export function canvasPresetById(id: string): CanvasPreset {
  return CANVAS_PRESETS.find((p) => p.id === id) ?? CANVAS_PRESETS[0];
}

// 当前画布尺寸正好是哪一档；哪档都不是（自定义尺寸）返回 null。
export function canvasPresetForSize(width: number, height: number): CanvasPreset | null {
  return CANVAS_PRESETS.find((p) => p.width === Math.round(width) && p.height === Math.round(height)) ?? null;
}

// 铺满裁切：把原图/视频按目标画布比例居中裁一块出来，人物不变形、
// 不拉伸，裁掉的是上下或左右多出来的边。返回原图坐标里的裁切框。
export function coverCropRect(
  srcWidth: number,
  srcHeight: number,
  targetWidth: number,
  targetHeight: number,
): { sx: number; sy: number; sw: number; sh: number } {
  const sw0 = Math.max(1, srcWidth);
  const sh0 = Math.max(1, srcHeight);
  const targetRatio = Math.max(1, targetWidth) / Math.max(1, targetHeight);
  const srcRatio = sw0 / sh0;
  if (srcRatio > targetRatio) {
    // 原图更宽：左右各裁一点
    const sw = Math.round(sh0 * targetRatio);
    return { sx: Math.round((sw0 - sw) / 2), sy: 0, sw, sh: sh0 };
  }
  // 原图更高：上下各裁一点
  const sh = Math.round(sw0 / targetRatio);
  return { sx: 0, sy: Math.round((sh0 - sh) / 2), sw: sw0, sh };
}
