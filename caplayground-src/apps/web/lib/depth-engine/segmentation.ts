// 深景引擎：人物分割输入口
//
// 注意：本模块不内置 ML 分割模型。主体切图来自外部工具或编辑器已有透明图层；
// 本模块负责接收入口、校验（PNG + alpha 通道）、量测（alpha 包围盒 / 质心 / 覆盖率）。
// 这样引擎在静态网页 App 内就能跑，不依赖模型文件与外部服务。

export type CutoutInput = {
  filename: string;
  pixelWidth: number;
  pixelHeight: number;
  hasAlpha: boolean;
  // 图层在画布上的点尺寸（编辑器图层 bounds），与像素尺寸分开：视网膜图的像素尺寸应 >= 点尺寸。
  pointWidth: number;
  pointHeight: number;
};

export type AlphaBbox = { x: number; y: number; w: number; h: number };

export type AlphaMaskAnalysis = {
  bbox: AlphaBbox | null;
  centroid: { x: number; y: number } | null;
  coverage: number; // alpha 大于阈值的像素占比（0..1）
};

export type SubjectCutout = CutoutInput &
  AlphaMaskAnalysis & {
    warnings: string[];
  };

// 对已解码的 RGBA 缓冲做 alpha 量测（纯函数，浏览器与 Node 都能跑）。
// data 为 RGBA 排列，长度须为 width * height * 4；坐标为图片左上原点（距顶）。
export function analyzeAlphaMask(
  data: Uint8ClampedArray | Uint8Array,
  width: number,
  height: number,
  threshold = 10
): AlphaMaskAnalysis {
  if (width <= 0 || height <= 0 || data.length < width * height * 4) {
    return { bbox: null, centroid: null, coverage: 0 };
  }
  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;
  let sumX = 0;
  let sumY = 0;
  let count = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const a = data[(y * width + x) * 4 + 3];
      if (a > threshold) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
        sumX += x;
        sumY += y;
        count++;
      }
    }
  }
  if (count === 0) {
    return { bbox: null, centroid: null, coverage: 0 };
  }
  return {
    bbox: { x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1 },
    centroid: { x: sumX / count, y: sumY / count },
    coverage: count / (width * height),
  };
}

// 切图接收入口：校验 + 量测结果合并。校验失败抛错；量测缺失只记警告，不阻断。
export function acceptCutout(input: CutoutInput, mask?: AlphaMaskAnalysis): SubjectCutout {
  const warnings: string[] = [];
  if (!/\.png$/i.test(input.filename)) {
    throw new Error(`切图必须是 PNG：${input.filename}`);
  }
  if (!input.hasAlpha) {
    throw new Error(`切图必须带 alpha 通道（透明底）：${input.filename}`);
  }
  if (input.pixelWidth <= 0 || input.pixelHeight <= 0 || input.pointWidth <= 0 || input.pointHeight <= 0) {
    throw new Error(`切图尺寸非法：${input.filename}`);
  }
  if (input.pixelWidth < input.pointWidth || input.pixelHeight < input.pointHeight) {
    warnings.push(`像素尺寸小于点尺寸，非视网膜图，锁屏上可能发虚：${input.filename}`);
  }
  const analysis: AlphaMaskAnalysis = mask || { bbox: null, centroid: null, coverage: -1 };
  if (!mask) {
    warnings.push(`未提供 alpha 量测，包围盒与覆盖率未知：${input.filename}`);
  } else if (mask.coverage === 0) {
    warnings.push(`全透明，画面上看不到东西：${input.filename}`);
  } else if (mask.coverage >= 0.999) {
    warnings.push(`几乎全不透明，抠图可能没抠干净（背景 baked 进去了）：${input.filename}`);
  }
  return { ...input, ...analysis, warnings };
}

// 浏览器内跑的 PNG 解码：Image + canvas。仅在浏览器调用时才碰 DOM，模块加载时不执行。
export async function decodePngToRgba(blob: Blob): Promise<{ width: number; height: number; data: Uint8ClampedArray }> {
  const url = URL.createObjectURL(blob);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('图片解码失败'));
      el.src = url;
    });
    const canvas = document.createElement('canvas');
    canvas.width = img.naturalWidth;
    canvas.height = img.naturalHeight;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('canvas 2d 上下文不可用');
    ctx.drawImage(img, 0, 0);
    const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
    return { width: canvas.width, height: canvas.height, data: imageData.data };
  } finally {
    URL.revokeObjectURL(url);
  }
}
