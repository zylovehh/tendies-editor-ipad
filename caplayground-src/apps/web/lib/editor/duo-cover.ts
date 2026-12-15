// Duo 画布“都要填满”十字：盖不盖得住的算法（A/B/D 共用）。
// 十字 = iPhone 竖条（390×844 比例那圈）+ 横屏横带（1180×820 比例那圈）的并集，
// 两圈都按 lib/editor/duo-guides.ts 的算法在画布里取最大内接矩形、居中。
// 单个图层想盖住十字，当且仅当盖住整张画布（竖条顶满上下、横带顶满左右）；
// 多个图层合起来只要盖住两条臂就行，画布四个角可以空着。
import { getDuoGuideFrames } from "./duo-guides";

export const DUO_CANVAS_W = 466;
export const DUO_CANVAS_H = 678;

export function isDuoCanvas(w: number, h: number): boolean {
  return Math.round(w) === DUO_CANVAS_W && Math.round(h) === DUO_CANVAS_H;
}

export interface CanvasRect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

// 图层在画布上的矩形（画布坐标，左上原点）。
// position 是锚点位置；yUp 为 true 时 position.y 从画布下边算起（geometryFlipped=0 的默认情况，
// 跟 Core Animation 一致），false 时从上边算起。十字上下对称，盖不盖得住两种算法结果一样，
// 只是“上边/下边差多少”的说法会互换，所以按真实翻转算。
export function layerCanvasRect(
  layer: { position?: { x: number; y: number }; size?: { w: number; h: number }; anchorPoint?: { x: number; y: number } },
  canvasW: number,
  canvasH: number,
  yUp = true,
): CanvasRect {
  const x = layer.position?.x ?? 0;
  const y = layer.position?.y ?? 0;
  const w = layer.size?.w ?? 0;
  const h = layer.size?.h ?? 0;
  const ax = layer.anchorPoint?.x ?? 0.5;
  const ay = layer.anchorPoint?.y ?? 0.5;
  const left = x - ax * w;
  const top = yUp ? canvasH - (y + (1 - ay) * h) : y - ay * h;
  return { left, top, right: left + w, bottom: top + h };
}

// 十字两条臂在画布里的矩形（跟画布上画的三圈虚线同一组数字）。
export function duoCrossArms(canvasW: number, canvasH: number): { vertical: CanvasRect; horizontal: CanvasRect } | null {
  const frames = getDuoGuideFrames(canvasW, canvasH);
  const v = frames.find((f) => f.mode === "iphone");
  const h = frames.find((f) => f.mode === "landscape");
  if (!v || !h) return null;
  return {
    vertical: { left: v.x, top: 0, right: v.x + v.w, bottom: canvasH },
    horizontal: { left: 0, top: h.y, right: canvasW, bottom: h.y + h.h },
  };
}

export interface SingleLayerCover {
  covered: boolean;
  // 每边还差多少 pt（0 表示这边的边够到了）。
  gapLeft: number;
  gapRight: number;
  gapTop: number;
  gapBottom: number;
  // 按当前图层尺寸，等比放大到盖住画布要乘几倍（图层已够大时 ≤1）。
  scaleNeeded: number;
}

const TOL = 0.5; // 半个 pt 以内的缝算盖住了（四舍五入的虚线框本身就有这点误差）。

export function checkSingleLayerCover(
  layer: { position?: { x: number; y: number }; size?: { w: number; h: number }; anchorPoint?: { x: number; y: number } },
  canvasW: number,
  canvasH: number,
  yUp = true,
): SingleLayerCover {
  const r = layerCanvasRect(layer, canvasW, canvasH, yUp);
  const w = Math.max(0, r.right - r.left);
  const h = Math.max(0, r.bottom - r.top);
  // 每边“还差多少”= 图层的边离画布那条边的距离（边在画布里面才有差；
  // 边伸出画布外不算差，算盖住了）。之前这里写反了，算的是伸出多少，
  // 小图居中四边都在画布里，伸出量全是 0，就被误判成“已盖住十字”。
  const gapLeft = Math.max(0, r.left);
  const gapRight = Math.max(0, canvasW - r.right);
  const gapTop = Math.max(0, r.top);
  const gapBottom = Math.max(0, canvasH - r.bottom);
  const covered = gapLeft <= TOL && gapRight <= TOL && gapTop <= TOL && gapBottom <= TOL;
  const scaleNeeded = w > 0 && h > 0 ? Math.max(canvasW / w, canvasH / h) : Number.POSITIVE_INFINITY;
  return { covered, gapLeft, gapRight, gapTop, gapBottom, scaleNeeded };
}

function fmtPt(n: number): string {
  return String(Math.round(n));
}

// 单个图层的大白话状态行（检查器里直接显示）。
export function describeSingleLayerCover(check: SingleLayerCover): string {
  if (check.covered) return "已盖住十字";
  const parts: string[] = [];
  const lr = [check.gapLeft, check.gapRight];
  const tb = [check.gapTop, check.gapBottom];
  if (lr[0] > TOL && Math.abs(lr[0] - lr[1]) <= 1) parts.push(`左右各差 ${fmtPt(lr[0])}pt`);
  else {
    if (lr[0] > TOL) parts.push(`左边差 ${fmtPt(lr[0])}pt`);
    if (lr[1] > TOL) parts.push(`右边差 ${fmtPt(lr[1])}pt`);
  }
  if (tb[0] > TOL && Math.abs(tb[0] - tb[1]) <= 1) parts.push(`上下各差 ${fmtPt(tb[0])}pt`);
  else {
    if (tb[0] > TOL) parts.push(`上边差 ${fmtPt(tb[0])}pt`);
    if (tb[1] > TOL) parts.push(`下边差 ${fmtPt(tb[1])}pt`);
  }
  if (Number.isFinite(check.scaleNeeded) && check.scaleNeeded > 1.01) {
    parts.push(`需放大 ${check.scaleNeeded.toFixed(2)} 倍，放大会糊一点`);
  } else if (parts.length > 0) {
    parts.push("移一下位置就能盖住");
  }
  return parts.join("，") || "没盖住十字";
}

// “铺满十字”要改成的尺寸和位置：等比 cover（不拉伸），居中。
// 返回的 position 是锚点位置（跟图层本身的 anchorPoint 对齐），
// yUp 跟 layerCanvasRect 同一个意思。
export function coverRectForLayer(
  layer: { position?: { x: number; y: number }; size?: { w: number; h: number }; anchorPoint?: { x: number; y: number } },
  canvasW: number,
  canvasH: number,
  yUp = true,
): { size: { w: number; h: number }; position: { x: number; y: number } } | null {
  const w = layer.size?.w ?? 0;
  const h = layer.size?.h ?? 0;
  if (!(w > 0 && h > 0)) return null;
  const s = Math.max(canvasW / w, canvasH / h);
  const newW = w * s;
  const newH = h * s;
  const ax = layer.anchorPoint?.x ?? 0.5;
  const ay = layer.anchorPoint?.y ?? 0.5;
  const left = (canvasW - newW) / 2;
  const top = (canvasH - newH) / 2;
  return {
    size: { w: newW, h: newH },
    position: { x: left + ax * newW, y: yUp ? canvasH - (top + (1 - ay) * newH) : top + ay * newH },
  };
}

export interface UnionCover {
  covered: boolean;
  // 大白话：哪条臂的哪边会露黑边，例如“我竖屏左边会露黑边”。
  exposed: string[];
}

// 多个图层合起来盖不盖得住十字（导出前检查用）：只看顶层可见图层，
// 旋转按外接矩形算。算法：按所有矩形的边切格子，
// 每个格子只要中心点落在任一图层矩形里就算盖住了。
export function checkLayersUnionCover(
  layers: Array<{ position?: { x: number; y: number }; size?: { w: number; h: number }; anchorPoint?: { x: number; y: number }; visible?: boolean }>,
  canvasW: number,
  canvasH: number,
  yUp = true,
): UnionCover {
  const arms = duoCrossArms(canvasW, canvasH);
  if (!arms) return { covered: true, exposed: [] };
  const rects = layers
    .filter((l) => l.visible !== false)
    .map((l) => layerCanvasRect(l, canvasW, canvasH, yUp))
    .filter((r) => r.right > r.left && r.bottom > r.top);
  const exposed: string[] = [];
  const checkArm = (arm: CanvasRect, label: string) => {
    const xs = new Set([arm.left, arm.right]);
    const ys = new Set([arm.top, arm.bottom]);
    for (const r of rects) {
      if (r.right <= arm.left || r.left >= arm.right || r.bottom <= arm.top || r.top >= arm.bottom) continue;
      xs.add(Math.max(arm.left, r.left));
      xs.add(Math.min(arm.right, r.right));
      ys.add(Math.max(arm.top, r.top));
      ys.add(Math.min(arm.bottom, r.bottom));
    }
    const xArr = [...xs].sort((a, b) => a - b);
    const yArr = [...ys].sort((a, b) => a - b);
    const sides = new Set<string>();
    let middleHole = false;
    for (let i = 0; i + 1 < xArr.length; i++) {
      for (let j = 0; j + 1 < yArr.length; j++) {
        const cx = (xArr[i] + xArr[i + 1]) / 2;
        const cy = (yArr[j] + yArr[j + 1]) / 2;
        const hit = rects.some((r) => cx >= r.left && cx <= r.right && cy >= r.top && cy <= r.bottom);
        if (hit) continue;
        const touches =
          Math.abs(xArr[i] - arm.left) < 0.01 ||
          Math.abs(xArr[i + 1] - arm.right) < 0.01 ||
          Math.abs(yArr[j] - arm.top) < 0.01 ||
          Math.abs(yArr[j + 1] - arm.bottom) < 0.01;
        if (!touches) {
          middleHole = true;
          continue;
        }
        if (Math.abs(xArr[i] - arm.left) < 0.01) sides.add("左边");
        if (Math.abs(xArr[i + 1] - arm.right) < 0.01) sides.add("右边");
        if (Math.abs(yArr[j] - arm.top) < 0.01) sides.add("上边");
        if (Math.abs(yArr[j + 1] - arm.bottom) < 0.01) sides.add("下边");
      }
    }
    if (middleHole) sides.add("中间");
    for (const s of sides) exposed.push(`${label}${s}`);
  };
  checkArm(arms.vertical, "iPhone 竖屏");
  checkArm(arms.horizontal, "横屏");
  return { covered: exposed.length === 0, exposed };
}
