// 一键深景：选一张图，算深度、按远近切层、补上被挡住的背景，
// 每层一个变换层挂陀螺仪视差。模型按需下载（量化小模型，约 27MB），
// 下载一次缓存到本机，下次直接用。幅度默认照真机验过的分层包量级：
// 背景层（远/中）±15、浮动层（近）±30，再小真机上几乎看不出动。
import type { AnyLayer, GyroParallaxDictionary } from "./ca/types";

export type DepthMaskStroke = {
  mode: "behind" | "front"; // behind=时钟后(中景) front=盖时钟(近景)
  tool: "brush" | "lasso";
  points: Array<[number, number]>; // 归一化坐标 0~1（相对画布铺满裁切后的图）
  radius: number; // 画笔半径，相对图宽
};
export type DepthMask = { strokes: DepthMaskStroke[]; feather: number }; // feather 边缘虚化像素(原图坐标)

export type DepthSceneSettings = {
  depthMask?: DepthMask; // 手动涂抹/划线指定区域，生成后改，只挪涂的那块
  layers: number; // 2~5，默认 3
  nearAmp: number; // 近景左右幅度
  midAmp: number;
  farAmp: number;
  cut: number; // 切层位置 -20~20（百分位偏移）
  edge: number; // 边缘软硬 0~20
  stretch: number; // 深度拉伸 0.5~2
  fgPos: number; // 前景位置 -50靠上(盖时钟)~50靠下，分层前选
};

export const defaultDepthSettings = (): DepthSceneSettings => ({
  layers: 3, nearAmp: 30, midAmp: 15, farAmp: 15, cut: 0, edge: 6, stretch: 1, fgPos: -30,
});

export function normalizeDepthSettings(s: Partial<DepthSceneSettings>): DepthSceneSettings {
  const d = defaultDepthSettings();
  const c = (v: any, lo: number, hi: number, fb: number) =>
    Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : fb;
  return {
    layers: Math.round(c(s.layers, 2, 5, d.layers)),
    nearAmp: Math.round(c(s.nearAmp, 0, 30, d.nearAmp)),
    midAmp: Math.round(c(s.midAmp, 0, 30, d.midAmp)),
    farAmp: Math.round(c(s.farAmp, 0, 30, d.farAmp)),
    cut: Math.round(c(s.cut, -20, 20, d.cut)),
    edge: Math.round(c(s.edge, 0, 20, d.edge)),
    stretch: Math.round(c(s.stretch, 0.5, 2, d.stretch) * 100) / 100,
    fgPos: Math.round(c(s.fgPos, -50, 50, d.fgPos)),
    depthMask: s.depthMask && Array.isArray(s.depthMask.strokes)
      ? { strokes: s.depthMask.strokes.slice(0, 200), feather: Math.round(c(s.depthMask.feather, 0, 60, 18)) }
      : undefined,
  };
}

const MODEL_URL = "https://huggingface.co/onnx-community/depth-anything-v2-small/resolve/main/onnx/model_quantized.onnx";
const ORT_BASE = "https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.1/dist/";

type StatusFn = (msg: string) => void;

// 模型/运行时缓存：存本机 Documents/Projects/depth-cache/，下一次不用再下。
async function cacheLoad(name: string): Promise<ArrayBuffer | null> {
  try {
    const { nsLoadBytesIfExists } = await import("./native-storage");
    return await nsLoadBytesIfExists("depth-cache", name);
  } catch { return null; }
}
async function cacheSave(name: string, buf: ArrayBuffer) {
  try {
    const { nsSave } = await import("./native-storage");
    await nsSave("depth-cache", name, buf, { verify: false });
  } catch { /* 缓存存不上不挡生成，下次再下 */ }
}

async function fetchWithProgress(url: string, label: string, onStatus: StatusFn): Promise<ArrayBuffer> {
  const resp = await fetch(url);
  if (!resp.ok) throw new Error(`${label}下载失败（${resp.status}），检查网络再试`);
  const total = Number(resp.headers.get("content-length") || 0);
  if (!resp.body || !total) return resp.arrayBuffer();
  const reader = resp.body.getReader();
  const chunks: Uint8Array[] = [];
  let got = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value); got += value.length;
    onStatus(`${label}下载中 ${Math.round((got / total) * 100)}%（只下一次）`);
  }
  const out = new Uint8Array(got);
  let off = 0;
  for (const c of chunks) { out.set(c, off); off += c.length; }
  return out.buffer;
}

async function cachedFetch(name: string, url: string, label: string, onStatus: StatusFn): Promise<ArrayBuffer> {
  const hit = await cacheLoad(name);
  if (hit && hit.byteLength > 1024) return hit;
  const buf = await fetchWithProgress(url, label, onStatus);
  await cacheSave(name, buf);
  return buf;
}

let ortPromise: Promise<any> | null = null;
async function loadOrt(onStatus: StatusFn): Promise<any> {
  if ((window as any).ort) return (window as any).ort;
  if (!ortPromise) {
    ortPromise = (async () => {
      const [jsBuf, wasmBuf, mjsBuf] = await Promise.all([
        cachedFetch("ort.js", ORT_BASE + "ort.wasm.min.js", "深度运行时", onStatus),
        cachedFetch("ort.wasm", ORT_BASE + "ort-wasm-simd-threaded.wasm", "深度运行时", onStatus),
        cachedFetch("ort.mjs", ORT_BASE + "ort-wasm-simd-threaded.mjs", "深度运行时", onStatus),
      ]);
      const jsUrl = URL.createObjectURL(new Blob([jsBuf], { type: "text/javascript" }));
      await new Promise<void>((resolve, reject) => {
        const s = document.createElement("script");
        s.src = jsUrl; s.onload = () => resolve(); s.onerror = () => reject(new Error("深度运行时加载失败"));
        document.head.appendChild(s);
      });
      const ort = (window as any).ort;
      if (!ort) throw new Error("深度运行时加载失败");
      ort.env.wasm.wasmPaths = {
        wasm: URL.createObjectURL(new Blob([wasmBuf], { type: "application/wasm" })),
        mjs: URL.createObjectURL(new Blob([mjsBuf], { type: "text/javascript" })),
      };
      ort.env.wasm.numThreads = 1;
      ort.env.wasm.proxy = false;
      return ort;
    })().catch((e) => { ortPromise = null; throw e; });
  }
  return ortPromise;
}

// 算深度：长边封顶 518，宽高取 14 的倍数。返回归一化深度（大=近）。
async function inferDepth(canvas: HTMLCanvasElement, onStatus: StatusFn): Promise<Float32Array> {
  const ort = await loadOrt(onStatus);
  const model = await cachedFetch("model-q8.onnx", MODEL_URL, "深度模型", onStatus);
  onStatus("正在算深度…");
  const scale = 518 / Math.max(canvas.width, canvas.height);
  const w = Math.max(14, Math.round((canvas.width * scale) / 14) * 14);
  const h = Math.max(14, Math.round((canvas.height * scale) / 14) * 14);
  const small = document.createElement("canvas"); small.width = w; small.height = h;
  const sctx = small.getContext("2d")!;
  sctx.drawImage(canvas, 0, 0, w, h);
  const px = sctx.getImageData(0, 0, w, h).data;
  const mean = [0.485, 0.456, 0.406], std = [0.229, 0.224, 0.225];
  const chw = new Float32Array(3 * w * h);
  for (let i = 0; i < w * h; i++) {
    for (let c = 0; c < 3; c++) chw[c * w * h + i] = (px[i * 4 + c] / 255 - mean[c]) / std[c];
  }
  const session = await ort.InferenceSession.create(model, {
    executionProviders: ["wasm"], graphOptimizationLevel: "all",
  });
  try {
    const out = await session.run({ pixel_values: new ort.Tensor("float32", chw, [1, 3, h, w]) });
    const raw: Float32Array = out.predicted_depth.data;
    // 放大回原图尺寸 + 归一化
    const dc = document.createElement("canvas"); dc.width = w; dc.height = h;
    const dctx = dc.getContext("2d")!;
    let mn = Infinity, mx = -Infinity;
    for (const v of raw) { if (v < mn) mn = v; if (v > mx) mx = v; }
    const img = dctx.createImageData(w, h);
    for (let i = 0; i < w * h; i++) {
      const g = Math.round(((raw[i] - mn) / (mx - mn + 1e-6)) * 255);
      img.data[i * 4] = img.data[i * 4 + 1] = img.data[i * 4 + 2] = g; img.data[i * 4 + 3] = 255;
    }
    dctx.putImageData(img, 0, 0);
    const big = document.createElement("canvas"); big.width = canvas.width; big.height = canvas.height;
    const bctx = big.getContext("2d")!;
    bctx.imageSmoothingEnabled = true;
    bctx.drawImage(dc, 0, 0, big.width, big.height);
    const bp = bctx.getImageData(0, 0, big.width, big.height).data;
    const depth = new Float32Array(big.width * big.height);
    for (let i = 0; i < depth.length; i++) depth[i] = bp[i * 4] / 255;
    return depth;
  } finally {
    try { await session.release(); } catch { /* ignore */ }
  }
}

function canvasBlob(c: HTMLCanvasElement, type = "image/png", q?: number): Promise<Blob> {
  return new Promise((resolve, reject) =>
    c.toBlob((b) => (b ? resolve(b) : reject(new Error("图片生成失败"))), type, q));
}

// 分离式盒式模糊（滑动窗口，O(N)），引导滤波用。
function boxBlur(src: Float32Array, w: number, h: number, r: number): Float32Array {
  const tmp = new Float32Array(w * h);
  const out = new Float32Array(w * h);
  const win = 2 * r + 1;
  for (let y = 0; y < h; y++) {
    const row = y * w;
    let acc = 0;
    for (let x = -r; x <= r; x++) acc += src[row + Math.min(w - 1, Math.max(0, x))];
    for (let x = 0; x < w; x++) {
      tmp[row + x] = acc / win;
      acc += src[row + Math.min(w - 1, x + r + 1)] - src[row + Math.max(0, x - r)];
    }
  }
  for (let x = 0; x < w; x++) {
    let acc = 0;
    for (let y = -r; y <= r; y++) acc += tmp[Math.min(h - 1, Math.max(0, y)) * w + x];
    for (let y = 0; y < h; y++) {
      out[y * w + x] = acc / win;
      acc += tmp[Math.min(h - 1, y + r + 1) * w + x] - tmp[Math.max(0, y - r) * w + x];
    }
  }
  return out;
}

// 引导滤波修深度边缘：模型深度图小、放大后轮廓发虚，直接切会带一圈
// 背景色毛边（头发丝、肩线最明显）。拿原图亮度当引导，把深度边缘吸到
// 原图真实轮廓上，人物/背景分离更准。平坦区（天空）不受影响。
function guidedRefineDepth(depth: Float32Array, src: HTMLCanvasElement): Float32Array {
  const { width: w, height: h } = src;
  const px = src.getContext("2d")!.getImageData(0, 0, w, h).data;
  const guide = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) {
    guide[i] = (0.299 * px[i * 4] + 0.587 * px[i * 4 + 1] + 0.114 * px[i * 4 + 2]) / 255;
  }
  const r = Math.max(2, Math.round(w / 160));
  const eps = 0.002;
  const meanI = boxBlur(guide, w, h, r);
  const meanP = boxBlur(depth, w, h, r);
  const ii = new Float32Array(w * h);
  const ip = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) { ii[i] = guide[i] * guide[i]; ip[i] = guide[i] * depth[i]; }
  const corrI = boxBlur(ii, w, h, r);
  const corrIp = boxBlur(ip, w, h, r);
  const a = new Float32Array(w * h);
  const b = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) {
    const varI = corrI[i] - meanI[i] * meanI[i];
    const covIp = corrIp[i] - meanI[i] * meanP[i];
    a[i] = covIp / (varI + eps);
    b[i] = meanP[i] - a[i] * meanI[i];
  }
  const meanA = boxBlur(a, w, h, r);
  const meanB = boxBlur(b, w, h, r);
  const out = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) {
    const q = meanA[i] * guide[i] + meanB[i];
    // 留 15% 原深度，防引导图纹理（衣服花纹）把深度切碎。
    out[i] = Math.min(1, Math.max(0, depth[i] * 0.15 + q * 0.85));
  }
  return out;
}

// 补背景：被前面层挡住的地方用模糊色场填，倾斜露出缝时不空洞。
function filledCanvas(src: HTMLCanvasElement, mask: Float32Array): HTMLCanvasElement {
  const { width: w, height: h } = src;
  const blur = document.createElement("canvas");
  blur.width = Math.max(2, w >> 4); blur.height = Math.max(2, h >> 4);
  blur.getContext("2d")!.drawImage(src, 0, 0, blur.width, blur.height);
  const out = document.createElement("canvas"); out.width = w; out.height = h;
  const ctx = out.getContext("2d")!;
  ctx.imageSmoothingEnabled = true;
  ctx.drawImage(blur, 0, 0, w, h);
  ctx.drawImage(src, 0, 0);
  const img = ctx.getImageData(0, 0, w, h);
  const blurImg = (() => {
    const t = document.createElement("canvas"); t.width = w; t.height = h;
    const tc = t.getContext("2d")!; tc.imageSmoothingEnabled = true;
    tc.drawImage(blur, 0, 0, w, h);
    return tc.getImageData(0, 0, w, h);
  })();
  for (let i = 0; i < w * h; i++) {
    const a = Math.min(1, mask[i] * 1.4);
    for (let c = 0; c < 3; c++) {
      img.data[i * 4 + c] = Math.round(blurImg.data[i * 4 + c] * a + img.data[i * 4 + c] * (1 - a));
    }
  }
  ctx.putImageData(img, 0, 0);
  return out;
}

export type DepthPlan = {
  assets: Array<{ filename: string; data: Blob }>;
  backgroundLayers: AnyLayer[];
  floatingLayers: AnyLayer[];
  dicts: GyroParallaxDictionary[];
  depthFilename: string;
};

// 生成深景层。depthOverride 有值时不跑模型（滑杆重生成用存好的深度图）。
export async function buildDepthPlan(opts: {
  blob: Blob;
  canvasW: number; canvasH: number;
  settings: DepthSceneSettings;
  sourceFilename: string;
  depthBlob?: Blob | null;
  onStatus: StatusFn;
}): Promise<DepthPlan> {
  const s = normalizeDepthSettings(opts.settings);
  const bmp = await createImageBitmap(opts.blob);
  // 铺满画布比例裁切，长边封顶 1600 保清晰又不太大；图层放大 1.19 倍防倾斜露边
  //（幅度涨到 ±15/±30 后 1.1 倍不够盖，1.19 在真机验过量级附近、不再往大）。
  const W = Math.min(1170, Math.round(opts.canvasW * 3));
  const H = Math.round((W * opts.canvasH) / opts.canvasW);
  const src = document.createElement("canvas"); src.width = W; src.height = H;
  const sctx = src.getContext("2d")!;
  const cover = Math.max(W / bmp.width, H / bmp.height);
  const dw = bmp.width * cover, dh = bmp.height * cover;
  sctx.drawImage(bmp, (W - dw) / 2, (H - dh) / 2, dw, dh);

  let depth: Float32Array;
  let depthBlob: Blob;
  if (opts.depthBlob) {
    opts.onStatus("正在按新参数切层…");
    const db = await createImageBitmap(opts.depthBlob);
    const dc = document.createElement("canvas"); dc.width = W; dc.height = H;
    const dctx = dc.getContext("2d")!;
    dctx.drawImage(db, 0, 0, W, H);
    const px = dctx.getImageData(0, 0, W, H).data;
    depth = new Float32Array(W * H);
    for (let i = 0; i < depth.length; i++) depth[i] = px[i * 4] / 255;
    depthBlob = opts.depthBlob;
  } else {
    depth = await inferDepth(src, opts.onStatus);
    const dc = document.createElement("canvas"); dc.width = W; dc.height = H;
    const dctx = dc.getContext("2d")!;
    const img = dctx.createImageData(W, H);
    for (let i = 0; i < depth.length; i++) {
      const g = Math.round(depth[i] * 255);
      img.data[i * 4] = img.data[i * 4 + 1] = img.data[i * 4 + 2] = g; img.data[i * 4 + 3] = 255;
    }
    dctx.putImageData(img, 0, 0);
    depthBlob = await canvasBlob(dc);
  }
  // 深度拉伸
  if (s.stretch !== 1) {
    for (let i = 0; i < depth.length; i++) depth[i] = Math.pow(depth[i], 1 / s.stretch);
  }
  // 边缘吸到原图轮廓上再切层（存的深度图不改，滑杆重生成每次都修一遍）。
  depth = guidedRefineDepth(depth, src);

  opts.onStatus("正在切层补背景…");
  const sorted = Float32Array.from(depth).sort();
  const pct = (p: number) => sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))];
  const n = s.layers;
  // 切层百分位：3 层用离线验过的 45/72，其余均分；cut 整体偏移。
  const cutPcts: number[] = [];
  for (let i = 1; i < n; i++) {
    const base = n === 3 ? [45, 72][i - 1] : (i / n) * 100;
    cutPcts.push(Math.min(95, Math.max(5, base + s.cut)));
  }
  // 近景必须够到时钟区：默认切法只取最近 28% 时，主体上半截（头/肩）
  // 深度不够近、全落在中景（背景组、时钟后面），近景只剩图片最下边，
  // 时钟又拉不下去，盖不住。生成时量一下近景在时钟区的覆盖，不够就
  // 把最后一刀往远处放（连带前面几刀等比下移，免得中景被挤成薄片），
  // 直到时钟区有主体盖住或放到下限为止。下限防把天空也切进近景：
  // 主体本来就不在时钟区的图放到下限就停，不硬凑。
  // 时钟区按图层放大 1.19 倍居中换算到原图坐标：画布日期+时钟数字
  // y 6%~20% ≈ 原图 13%~25%。量宽了会把主体下巴算进时钟区、误判够了。
  {
    const zx0 = Math.floor(W * 0.1), zx1 = Math.ceil(W * 0.9);
    const zy0 = Math.floor(H * 0.13), zy1 = Math.ceil(H * 0.25);
    const clockCoverage = (thr: number) => {
      let hit = 0, total = 0;
      for (let y = zy0; y < zy1; y += 4) {
        for (let x = zx0; x < zx1; x += 4) {
          total++;
          if (depth[y * W + x] >= thr) hit++;
        }
      }
      return total ? hit / total : 0;
    };
    const lastBase = cutPcts[cutPcts.length - 1];
    const floor = Math.max(20, lastBase - 28 + Math.round(s.fgPos * 0.5));
    let last = lastBase;
    // 目标 18%：前景不许太靠下，近景要实实在在覆盖时钟区，
    // 只擦到时钟下边不算盖住。
    const target = Math.min(0.38, Math.max(0, 0.18 - s.fgPos * 0.004));
    while (last > floor && clockCoverage(pct(last)) < target) last -= 2;
    if (last < lastBase) {
      const k = last / lastBase;
      for (let i = 0; i < cutPcts.length - 1; i++) cutPcts[i] = Math.max(5, cutPcts[i] * k);
      cutPcts[cutPcts.length - 1] = last;
    }
  }
  const cuts = cutPcts.map((p) => pct(p));
  const soft = Math.max(0.004, s.edge / 400);
  const alphaOf = (i: number, lo: number, hi: number) => {
    const d = depth[i];
    const aLo = lo <= 0 ? 1 : Math.min(1, Math.max(0, (d - (lo - soft)) / (2 * soft)));
    const aHi = hi >= 1 ? 1 : Math.min(1, Math.max(0, ((hi + soft) - d) / (2 * soft)));
    return Math.min(aLo, aHi);
  };

  // 手动指定区域：涂蓝(behind)整块挪到中景(时钟后)，涂绿(front)挪到近景
  // (盖时钟)，没涂的地方照旧自动切，整体不重切。遮罩先按笔顺画，后画的
  // 盖先画的；边缘虚化用盒式模糊，免得硬切生硬。behind 目标层是最近的
  // 背景层(n-2)，2 层时就是远景；front 目标层是近景(n-1)。
  let maskVal: Float32Array | null = null; // >0 front 强度，<0 behind 强度
  if (s.depthMask?.strokes?.length) {
    const mc = document.createElement("canvas"); mc.width = W; mc.height = H;
    const mctx = mc.getContext("2d")!;
    mctx.fillStyle = "rgb(128,128,128)"; mctx.fillRect(0, 0, W, H);
    mctx.lineCap = "round"; mctx.lineJoin = "round";
    for (const st of s.depthMask.strokes) {
      if (!st.points?.length) continue;
      const col = st.mode === "front" ? "rgb(255,255,255)" : "rgb(0,0,0)";
      mctx.strokeStyle = col; mctx.fillStyle = col;
      if (st.tool === "lasso") {
        mctx.beginPath();
        st.points.forEach(([x, y], i) => i ? mctx.lineTo(x * W, y * H) : mctx.moveTo(x * W, y * H));
        mctx.closePath(); mctx.fill();
      } else {
        mctx.lineWidth = Math.max(2, (st.radius || 0.05) * 2 * W);
        mctx.beginPath();
        st.points.forEach(([x, y], i) => i ? mctx.lineTo(x * W, y * H) : mctx.moveTo(x * W, y * H));
        if (st.points.length === 1) mctx.lineTo(st.points[0][0] * W + 0.1, st.points[0][1] * H);
        mctx.stroke();
      }
    }
    const px = mctx.getImageData(0, 0, W, H).data;
    maskVal = new Float32Array(W * H);
    for (let i = 0; i < W * H; i++) maskVal[i] = (px[i * 4] - 128) / 127;
    const fr = Math.round((s.depthMask.feather || 0) * (W / 1170));
    if (fr > 0) { maskVal = boxBlur(maskVal, W, H, fr); maskVal = boxBlur(maskVal, W, H, fr); }
  }
  const stamp = Date.now().toString(36);
  // 2 层就是远+近（最近一层进 Floating 盖时钟），不叫中景，免得看图层名
  // 以为两层都在背景、Floating 没近层。
  const names = n === 2 ? ["远景", "近景"] : ["远景", "中景", "近景", "更近景", "最近景"];
  // 幅度按所在画布分：背景层在 far~mid 之间插值（默认都是 15），近景层用 nearAmp（默认 30）。
  // 层数 4/5 时背景层也不许串到近景量级，不然层级分离、背景盖不住边。
  const ampOf = (li: number) => li === n - 1 ? s.nearAmp : (n <= 2 ? s.farAmp : s.farAmp + (s.midAmp - s.farAmp) * (li / (n - 2)));
  const assets: DepthPlan["assets"] = [];
  const bgLayers: AnyLayer[] = [];
  const flLayers: AnyLayer[] = [];
  const dicts: GyroParallaxDictionary[] = [];
  const cx = opts.canvasW / 2, cy = opts.canvasH / 2;

  for (let li = 0; li < n; li++) {
    const lo = li === 0 ? 0 : cuts[li - 1];
    const hi = li === n - 1 ? 1 : cuts[li];
    // 前面所有层的遮罩（补背景用）
    const frontMask = new Float32Array(W * H);
    if (li < n - 1) {
      for (let i = 0; i < W * H; i++) frontMask[i] = depth[i] >= hi ? 1 : 0;
    }
    const base = li === n - 1 ? src : filledCanvas(src, frontMask);
    let filename: string; let data: Blob;
    if (li === 0) {
      filename = `depth-${stamp}-far.jpg`;
      data = await canvasBlob(base, "image/jpeg", 0.92);
    } else {
      const out = document.createElement("canvas"); out.width = W; out.height = H;
      const ctx = out.getContext("2d")!;
      ctx.drawImage(base, 0, 0);
      const img = ctx.getImageData(0, 0, W, H);
      const alpha = new Float32Array(W * H);
      for (let i = 0; i < W * H; i++) alpha[i] = alphaOf(i, lo, hi);
      if (maskVal) {
        const behindLi = Math.max(0, n - 2), frontLi = n - 1;
        // 中景底图在近景遮挡处是模糊补色，涂蓝挪过来的云要原图颜色，
        // 不然云挪到时钟后变成一团糊。按涂抹强度把原图颜色混回来。
        const srcPx = li === behindLi && behindLi > 0
          ? src.getContext("2d")!.getImageData(0, 0, W, H).data : null;
        for (let i = 0; i < W * H; i++) {
          const m = maskVal[i];
          if (Math.abs(m) < 0.01) continue;
          const target = m > 0 ? (li === frontLi ? 1 : 0) : (li === behindLi ? 1 : 0);
          const k = Math.min(1, Math.abs(m));
          alpha[i] = alpha[i] * (1 - k) + target * k;
          if (srcPx && m < 0) {
            for (let c = 0; c < 3; c++) {
              img.data[i * 4 + c] = Math.round(srcPx[i * 4 + c] * k + img.data[i * 4 + c] * (1 - k));
            }
          }
        }
      }
      // 清碎点：孤立的实心像素（深度噪点切进来的背景碎块）去掉，
      // 倾斜时不会有小点跟着近景飘。
      {
        const solid = new Float32Array(W * H);
        for (let i = 0; i < W * H; i++) solid[i] = alpha[i] > 0.5 ? 1 : 0;
        const cnt = boxBlur(solid, W, H, 1);
        for (let i = 0; i < W * H; i++) {
          if (alpha[i] > 0.5 && cnt[i] * 9 <= 2) alpha[i] = 0;
        }
      }
      const isNear = li === n - 1;
      for (let i = 0; i < W * H; i++) {
        // 近景边缘收紧去毛边：半透明带往里收一点，带进来的背景色
        // （蓝天边、白边）倾斜时最显眼；中景不收，免得层间露缝。
        const av = isNear ? Math.min(1, Math.max(0, alpha[i] * 1.18 - 0.09)) : alpha[i];
        const a = Math.round(av * 255);
        img.data[i * 4 + 3] = a;
        // 全透明处把颜色清零：看不见的原图颜色留着会让 PNG 大好几 MB。
        if (a === 0) { img.data[i * 4] = 0; img.data[i * 4 + 1] = 0; img.data[i * 4 + 2] = 0; }
      }
      ctx.putImageData(img, 0, 0);
      filename = `depth-${stamp}-${li}.png`;
      data = await canvasBlob(out);
    }
    assets.push({ filename, data });
    const amp = Math.round(ampOf(li));
    const tName = `Transform Layer ${li + 1}`;
    const layer: AnyLayer = {
      id: `depthTransform${li + 1}`,
      name: tName,
      type: "transform",
      position: { x: cx, y: cy },
      size: { w: opts.canvasW, h: opts.canvasH },
      depthSettings: s,
      depthSource: opts.sourceFilename,
      depthMap: `depth-${stamp}-map.png`,
      children: [{
        id: `depthLayer${li + 1}`,
        name: names[Math.min(li, names.length - 1)],
        type: "image",
        src: `assets/${filename}`,
        position: { x: cx, y: cy },
        size: { w: opts.canvasW * 1.19, h: opts.canvasH * 1.19 },
        contentsScale: 3,
      } as AnyLayer],
    } as AnyLayer;
    // 近景进浮动层（压时钟），其余进背景层，跟离线包一致。
    if (li === n - 1) flLayers.push(layer); else bgLayers.push(layer);
    const view = li === n - 1 ? "Floating" : "Background";
    dicts.push(
      { axis: "x", image: "null", keyPath: "position.x", layerName: tName, mapMaxTo: cx + amp, mapMinTo: cx - amp, title: "New Gyro Effect", view } as GyroParallaxDictionary,
      { axis: "y", image: "null", keyPath: "position.y", layerName: tName, mapMaxTo: cy + amp, mapMinTo: cy - amp, title: "New Gyro Effect", view } as GyroParallaxDictionary,
    );
  }
  const depthFilename = `depth-${stamp}-map.png`;
  assets.push({ filename: depthFilename, data: depthBlob });
  return { assets, backgroundLayers: bgLayers, floatingLayers: flLayers, dicts, depthFilename };
}
