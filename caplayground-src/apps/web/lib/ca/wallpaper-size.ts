// 壁纸尺寸后缀：画布宽高 → .tendies 包里文件夹/清单用的尺寸类。
// iPhone 最宽 440pt，iPad 最窄 744pt，700 是一刀切的分界；
// iPad 固定 @2x，iPhone 一律沿用老后缀 390w-844h@3x~iphone（iPhone 各机型导出行为不变）。
export const IPHONE_SIZE_SUFFIX = "390w-844h@3x~iphone";

export function wallpaperSizeSuffix(width: number, height: number): string {
  const w = Math.round(width);
  const h = Math.round(height);
  if (w >= 700) return `${w}w-${h}h@2x~ipad`;
  return IPHONE_SIZE_SUFFIX;
}
