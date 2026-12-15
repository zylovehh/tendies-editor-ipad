// 深景引擎：深度分析（定层级与遮挡关系）
//
// 层级（从后到前）：背景层 → 时钟 → 前景主体层。
// - 背景层：不透明，铺满画布，在时钟后面。
// - 前景主体层：透明切图（人物/主体），必须与时钟带相交，目标是压在时钟数字前面。
// - 漂浮层：透明氛围层（云、光等），不负责遮挡时钟。
// 注意：层级是“目标”，该安装路径下层是否真能压到时钟前面，仍需装机验证（见测试包报告）。

import { CLOCK_BAND_FROM_TOP, bandsOverlap, overlapAmount, type VerticalBand } from './coordinates';

export type DepthRole = 'background' | 'foreground' | 'floating';

export type DepthLayerInput = {
  id: string;
  name: string;
  filename: string;
  role: DepthRole;
  pointWidth: number;
  pointHeight: number;
  centerX: number;
  // 设计坐标：距顶（编辑器里看到的样子），引擎内部统一用距顶算遮挡。
  centerFromTop: number;
  hasAlpha: boolean;
  opacity?: number;
};

export type DepthCheck = {
  rule: string;
  ok: boolean;
  level: 'error' | 'warning' | 'info';
  detail: string;
};

export type DepthPlan = {
  canvasWidth: number;
  canvasHeight: number;
  clockBand: VerticalBand;
  background: DepthLayerInput[];
  foreground: DepthLayerInput[];
  floating: DepthLayerInput[];
  occlusionOrder: ['background', 'clock', 'foreground'];
  checks: DepthCheck[];
};

function verticalRange(layer: DepthLayerInput): VerticalBand {
  return {
    top: layer.centerFromTop - layer.pointHeight / 2,
    bottom: layer.centerFromTop + layer.pointHeight / 2,
  };
}

export function analyzeDepth(
  layers: DepthLayerInput[],
  canvasWidth = 390,
  canvasHeight = 844
): DepthPlan {
  const background = layers.filter((l) => l.role === 'background');
  const foreground = layers.filter((l) => l.role === 'foreground');
  const floating = layers.filter((l) => l.role === 'floating');
  const checks: DepthCheck[] = [];
  const clockBand: VerticalBand = { top: CLOCK_BAND_FROM_TOP.top, bottom: CLOCK_BAND_FROM_TOP.bottom };

  if (background.length === 0) {
    checks.push({ rule: '必须有背景层', ok: false, level: 'error', detail: '没有背景层，锁屏底图是空的' });
  }
  for (const bg of background) {
    if (bg.pointWidth < canvasWidth || bg.pointHeight < canvasHeight) {
      checks.push({
        rule: '背景层铺满画布',
        ok: false,
        level: 'warning',
        detail: `${bg.filename} 只有 ${bg.pointWidth}×${bg.pointHeight}，小于画布 ${canvasWidth}×${canvasHeight}，边缘会露底`,
      });
    }
  }
  if (foreground.length === 0) {
    checks.push({ rule: '必须有前景主体层', ok: false, level: 'error', detail: '没有前景主体层，深景无从谈起' });
  }
  for (const fg of foreground) {
    if (!fg.hasAlpha) {
      checks.push({ rule: '前景主体必须透明底', ok: false, level: 'error', detail: `${fg.filename} 没有 alpha 通道，盖上去会是一块方图` });
    }
    if ((fg.opacity ?? 1) <= 0) {
      checks.push({ rule: '前景主体必须可见', ok: false, level: 'error', detail: `${fg.filename} 透明度为 0，锁屏上看不到` });
    }
    const range = verticalRange(fg);
    const overlap = overlapAmount(range, clockBand);
    if (!bandsOverlap(range, clockBand)) {
      checks.push({
        rule: '前景主体必须压住时钟带',
        ok: false,
        level: 'error',
        detail: `${fg.filename} 竖直范围 ${Math.round(range.top)}~${Math.round(range.bottom)}（距顶），与时钟带 ${clockBand.top}~${clockBand.bottom} 不相交`,
      });
    } else {
      checks.push({
        rule: '前景主体必须压住时钟带',
        ok: true,
        level: 'info',
        detail: `${fg.filename} 与时钟带重叠 ${Math.round(overlap)} 点`,
      });
    }
  }
  for (const fl of floating) {
    const range = verticalRange(fl);
    if (bandsOverlap(range, clockBand)) {
      checks.push({
        rule: '漂浮层不负责遮挡时钟',
        ok: true,
        level: 'info',
        detail: `${fl.filename} 与时钟带相交（该安装路径下层在时钟后，不阻断；如装机后它盖住数字，再把它移出时钟带）`,
      });
    }
  }

  return {
    canvasWidth,
    canvasHeight,
    clockBand,
    background,
    foreground,
    floating,
    occlusionOrder: ['background', 'clock', 'foreground'],
    checks,
  };
}
