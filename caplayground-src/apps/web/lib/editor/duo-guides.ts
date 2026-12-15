// iPhone Duo 双屏参考：三圈裁切框（虚线参考 + 锁屏预览共用同一份尺寸）。
// 来源：拆 WWDC 2022 云屿邮航包实测——画布 466×678（比例 0.687），
// 图画在比画布大得多的方形场上，手机竖屏裁上下、平板裁左右都有图填满。
// getDuoGuideFrames：三圈都以画布中心为中心，按长宽比在画布里取最大内接矩形。
// 这份是裁切语义，锁屏预览的裁切和“都要填满”判定都靠它，别改：
// - iPhone 竖屏：390×844 比例，466×678 画布上是 313×678；
// - 竖屏（手机竖屏 + iPad 竖屏 820×1180 比例）：466×678 画布上是 466×670，
//   离画布边只有 4px，所以用实线琥珀色画，别跟画布边缘的白色点线糊在一起；
// - 横屏（iPhone Duo + iPad 横屏 1180×820 比例）：466×678 画布上是 466×324。
// getDuoGuideDisplayFrames：只给编辑器里画参考框用。iPhone 那圈跟上面一样不动；
// iPad 竖屏、横屏那两圈按真实尺寸画（竖屏 820×1180、横屏 1180×820），
// 跟画布用同一个缩放（框在画布坐标里就是真实尺寸，画布的 transform 会带着它们一起缩），
// 框的中心跟画布中心对齐，超出画布就伸到外头去，不裁、不压、不挤进 iPhone 框里。
// 各套画布下的画法（2026-12-09 用户定）：
// - 手机、iPad 横屏：原来三圈不动（iPhone 绿虚线、竖屏琥珀色 3px 实线、横屏蓝虚线）；
// - iPad 竖屏：竖屏那圈（就是画布本身 820×1180）改成虚线，别的两圈不动；
// - Duo 外屏：只留 Duo 自己的那圈——竖屏框内接 466×670，几乎就是外屏画布本身，改成虚线，
//   iPhone、横屏那两圈不要；
// - Duo 内屏：只留 Duo 自己的那圈——横屏框内接 964×670，几乎就是内屏画布本身，
//   本来就是虚线，竖屏、iPhone 那两圈不要。
// Duo 那圈用内接尺寸（不是 iPad 真实尺寸），不然框会伸到画布外头去，就不是 Duo 自己的框了。

import type { VariantId } from "@/lib/dual-size-export";

export type DuoGuideMode = 'iphone' | 'portrait' | 'landscape';

export interface DuoGuideFrame {
  mode: DuoGuideMode;
  // 虚线框和预览模式共用同一个标签，切换时对得上。
  label: string;
  // 框在画布里的位置和大小（画布坐标，单位 px）。
  x: number;
  y: number;
  w: number;
  h: number;
  // 框的颜色；dash 为空字符串表示实线。
  color: string;
  dash: string;
}

// 三圈的长宽比（宽 / 高），按这个顺序画：先里圈、再中间圈、最后外圈。
const GUIDE_DEFS: { mode: DuoGuideMode; label: string; ratio: number; color: string; dash: string }[] = [
  { mode: 'iphone', label: 'iPhone 竖屏', ratio: 390 / 844, color: '#22c55e', dash: '7 5' },
  { mode: 'portrait', label: '竖屏', ratio: 820 / 1180, color: '#f59e0b', dash: '' },
  { mode: 'landscape', label: '横屏', ratio: 1180 / 820, color: '#3b82f6', dash: '2 5' },
];

export function getDuoGuideFrames(canvasW: number, canvasH: number): DuoGuideFrame[] {
  if (!Number.isFinite(canvasW) || !Number.isFinite(canvasH) || canvasW <= 0 || canvasH <= 0) return [];
  return GUIDE_DEFS.map((d) => {
    // 按长宽比在画布里取最大内接矩形，再居中。
    let w = Math.min(canvasW, canvasH * d.ratio);
    let h = w / d.ratio;
    if (h > canvasH) {
      h = canvasH;
      w = h * d.ratio;
    }
    w = Math.round(w);
    h = Math.round(h);
    return {
      mode: d.mode,
      label: d.label,
      x: Math.round((canvasW - w) / 2),
      y: Math.round((canvasH - h) / 2),
      w,
      h,
      color: d.color,
      dash: d.dash,
    };
  });
}

export function getDuoGuideFrame(canvasW: number, canvasH: number, mode: DuoGuideMode): DuoGuideFrame | undefined {
  return getDuoGuideFrames(canvasW, canvasH).find((f) => f.mode === mode);
}

// 编辑器里画的三圈参考框（只画参考线，不参与预览裁切和“都要填满”判定）：
// iPhone 那圈跟 getDuoGuideFrames 一样（手机画布上就是整块画布）；
// iPad 竖屏、横屏那两圈按真实尺寸画——竖屏 820×1180、横屏 1180×820，
// 跟画布用同一个缩放（框在画布坐标里就是真实尺寸，画布的 transform 会带着它们一起缩），
// 框的中心跟画布中心对齐，超出画布就伸到外头去，不裁、不压、不挤进 iPhone 框里。
const GUIDE_TRUE_SIZE: Record<Exclude<DuoGuideMode, 'iphone'>, { w: number; h: number }> = {
  portrait: { w: 820, h: 1180 },
  landscape: { w: 1180, h: 820 },
};

export function getDuoGuideDisplayFrames(canvasW: number, canvasH: number, variantId?: VariantId | string): DuoGuideFrame[] {
  if (!Number.isFinite(canvasW) || !Number.isFinite(canvasH) || canvasW <= 0 || canvasH <= 0) return [];
  // Duo 画布只留 Duo 自己的那圈（内接、几乎就是画布本身），别的圈不要。
  // 外屏是竖屏，用竖屏框；内屏是横屏，用横屏框；那圈画虚线。
  if (variantId === 'duoOuter' || variantId === 'duoInner') {
    const ownMode: DuoGuideMode = variantId === 'duoOuter' ? 'portrait' : 'landscape';
    const own = getDuoGuideFrames(canvasW, canvasH).find((f) => f.mode === ownMode);
    if (!own) return [];
    return [{ ...own, dash: own.dash || '7 5' }];
  }
  const all = getDuoGuideFrames(canvasW, canvasH).map((f) => {
    if (f.mode === 'iphone') return f;
    const t = GUIDE_TRUE_SIZE[f.mode];
    return {
      ...f,
      x: Math.round((canvasW - t.w) / 2),
      y: Math.round((canvasH - t.h) / 2),
      w: t.w,
      h: t.h,
    };
  });
  // iPad 竖屏画布：竖屏那圈（就是画布本身）改成虚线，别的两圈不动。
  if (variantId === 'ipadPortrait') {
    return all.map((f) => (f.mode === 'portrait' ? { ...f, dash: '7 5' } : f));
  }
  return all;
}

// “都要填满”十字底纹：iPhone 竖条（iPhone 竖屏那圈）和横屏横带（横屏那圈）
// 叠起来的并集。做 iPhone 竖屏壁纸只填竖条的话，横带左右两头没图，
// iPad 横屏看就是黑边；只有把这块十字都填满，两边才都不露黑边。
// 返回 SVG 多边形的顶点（画布坐标，顺时针）。
export interface DuoFillCross {
  points: string;
}

export function getDuoFillCross(canvasW: number, canvasH: number): DuoFillCross | null {
  const frames = getDuoGuideFrames(canvasW, canvasH);
  const v = frames.find((f) => f.mode === 'iphone');
  const h = frames.find((f) => f.mode === 'landscape');
  if (!v || !h) return null;
  // 竖条左右边、横带上下边。
  const x1 = v.x;
  const x2 = v.x + v.w;
  const y1 = h.y;
  const y2 = h.y + h.h;
  // 十字形：从竖条顶边左上角顺时针绕一圈。
  const pts: [number, number][] = [
    [x1, 0],
    [x2, 0],
    [x2, y1],
    [canvasW, y1],
    [canvasW, y2],
    [x2, y2],
    [x2, canvasH],
    [x1, canvasH],
    [x1, y2],
    [0, y2],
    [0, y1],
    [x1, y1],
  ];
  return { points: pts.map(([x, y]) => `${x},${y}`).join(' ') };
}
