// 深景引擎：坐标系与时钟带
//
// 设计坐标一律用“距顶”（编辑器里看到的样子）；写文件时按文档的 geometryFlipped 换算：
// - geometryFlipped=0（Background / Floating 类文档）：文件 y = 画布高 - 距顶（底-up，实测教训）
// - geometryFlipped=1（标准前景文档）：文件 y = 距顶（顶-down）
// 两类文档的换算方向相反，引擎内所有输入都先统一成距顶，再由各 builder 按文档翻转换算，
// 避免上一版测试那种“写到顶部却渲染到底部”的错误。

export const CANVAS_WIDTH = 390;
export const CANVAS_HEIGHT = 844;

export type GeometryFlipped = 0 | 1;

// 时钟数字在锁屏上实测占据的距顶范围（390×844 点，来自真机截图量测）。
export const CLOCK_BAND_FROM_TOP = { top: 110, bottom: 464, center: 287 };

export type VerticalBand = { top: number; bottom: number };

export function fromTopToFileY(fromTop: number, geometryFlipped: GeometryFlipped, canvasHeight: number = CANVAS_HEIGHT): number {
  const rounded = Math.round(fromTop);
  return geometryFlipped === 1 ? rounded : canvasHeight - rounded;
}

export function fileYToFromTop(fileY: number, geometryFlipped: GeometryFlipped, canvasHeight: number = CANVAS_HEIGHT): number {
  return geometryFlipped === 1 ? fileY : canvasHeight - fileY;
}

export function bandsOverlap(a: VerticalBand, b: VerticalBand): boolean {
  return Math.max(a.top, b.top) < Math.min(a.bottom, b.bottom);
}

export function overlapAmount(a: VerticalBand, b: VerticalBand): number {
  return Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));
}
