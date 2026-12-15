// 一键开花：树图 -> 白底抠图 -> 骨架测地 -> 撒苞 -> 时间轴/紫光/蓝天/黑遮罩。
// 结构照 9140 明文包（紫藤视频版）：Floating 里 trunkLayer + bloomTimeline
//（约 200 苞 scrub + lightGlow），Background 里 skyTimeline（bgLayer + darkMask）。
// 坐标一律先算画布 pt（y 从上往下），最后按项目 geometryFlipped 转模型坐标
//（0 = y 朝上，转一次；1 = y 朝下，原样）。
import type { AnyLayer, CAStateOverride, CAStateTransition } from "./ca/types";

// 打进编辑器自带资源的苞图（public/bloom/buds/）：12 紫 + 5 绿 + 3 淡，共 20 张，
// 200 苞重复使用时靠旋转/大小打散。
export const BLOOM_BUD_FILES = {
  purple: [
    "bud002.png", "bud010.png", "bud018.png", "bud025.png", "bud034.png", "bud043.png",
    "bud052.png", "bud063.png", "bud075.png", "bud090.png", "bud105.png", "bud121.png",
  ],
  green: ["bud022.png", "bud042.png", "bud088.png", "bud123.png", "bud177.png"],
  pale: ["bud053.png", "bud144.png", "bud194.png"],
};
export const BLOOM_BUD_TARGET_COUNT = 200;
// 9140：苞 43.333pt 对 440 宽画布；紫光 64pt 对 440 宽。
export const BLOOM_BUD_PT_AT_440 = 43.333;
export const BLOOM_GLOW_PT_AT_440 = 64;
// scrub 窗口（keyTime 单位，9140 原样：[start, start+0.075]，时长 2 秒）。
export const BLOOM_SCRUB_WINDOW = 0.075;
// 苞起始时间的秒数范围：0.30 秒（紫光爬完光秃树干）到 1.84 秒（末苞）。
export const BLOOM_FIRST_START_SEC = 0.3;
export const BLOOM_LAST_START_SEC = 1.84;
export const BLOOM_TIMELINE_SECONDS = 2;
// 回锁时长（9140 原样 1.6 秒）。
export const BLOOM_RELOCK_SECONDS = 1.6;

export const BLOOM_TRUNK_FILENAME = "bloom-trunk.png";
export const BLOOM_SKY_FILENAME = "bloom-sky.png";
export const BLOOM_GLOW_FILENAME = "bloom-glow-purple.png";
export const BLOOM_MASK_FILENAME = "bloom-black-mask.png";

// 开花生成的图层 id：重跑一键开花时先按这些 id 清掉上一轮，再重建。
export const BLOOM_FLOATING_IDS = ["trunkLayer", "bloomTimeline"];
export const BLOOM_BACKGROUND_IDS = ["skyTimeline"];
export const BLOOM_STATE_TARGET_IDS = ["trunkLayer", "bloomTimeline", "bgLayer", "skyTimeline", "darkMask"];

export type BloomPlan = {
  assets: Array<{ filename: string; data: Blob }>;
  floatingLayers: AnyLayer[];
  backgroundLayers: AnyLayer[];
  floatingOverrides: Record<string, CAStateOverride[]>;
  backgroundOverrides: Record<string, CAStateOverride[]>;
  stats: {
    budCount: number;
    firstStartSec: number;
    lastStartSec: number;
    lightKeys: number;
    isWhiteBg: boolean;
    treeW: number;
    treeH: number;
  };
};

export type BloomInput = {
  treeBlob: Blob;
  canvasWidth: number;
  canvasHeight: number;
  geometryFlipped: 0 | 1;
  // 取自带资源（默认 fetch 同源 /bloom/...）；探针/测试可注入。
  fetchAsset?: (path: string) => Promise<Blob>;
};

const defaultFetchAsset = async (path: string): Promise<Blob> => {
  const res = await fetch(path);
  if (!res.ok) throw new Error(`自带资源拉不到: ${path} (${res.status})`);
  return res.blob();
};

// ---- 白底去白 ----
// 白底判定：角上 8 个点里够白的点够多就是白底。
// 去白：d = 255 - 最暗通道；d<8 全透明，d>60 全不透明，中间羽化；
// 半透明像素按白底反推颜色，去掉白边（9140 那棵树就是这么抠的）。
function whiteAlpha(r: number, g: number, b: number): number {
  const d = 255 - Math.min(r, g, b);
  if (d < 8) return 0;
  if (d > 60) return 255;
  return Math.round(((d - 8) / 52) * 255);
}

function unwhite(r: number, g: number, b: number, a: number): [number, number, number] {
  if (a >= 255) return [r, g, b];
  if (a <= 0) return [0, 0, 0];
  const f = a / 255;
  const rec = (c: number) => Math.max(0, Math.min(255, Math.round((c - (255 - a)) / f)));
  return [rec(r), rec(g), rec(b)];
}

function isNearWhite(r: number, g: number, b: number): boolean {
  return r > 240 && g > 240 && b > 240;
}

export async function decodeToCanvas(blob: Blob): Promise<{ canvas: HTMLCanvasElement; w: number; h: number }> {
  const bmp = await createImageBitmap(blob);
  // 先把宽高记下来：bmp.close() 之后 width/height 就变 0 了（之前就是这么读出 0×0 的）。
  const w = bmp.width;
  const h = bmp.height;
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) throw new Error("canvas 拿不到 2d 上下文");
  ctx.drawImage(bmp, 0, 0);
  bmp.close();
  return { canvas, w, h };
}

export function canvasToBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("转 PNG 失败"))), "image/png");
  });
}

// ---- 骨架化（Zhang-Suen 细化）+ 最大连通块 + Dijkstra 测地距离 ----
function largestComponent(mask: Uint8Array, w: number, h: number): Uint8Array {
  const seen = new Uint8Array(w * h);
  let best: number[] = [];
  const stack: number[] = [];
  for (let i = 0; i < w * h; i++) {
    if (!mask[i] || seen[i]) continue;
    const comp: number[] = [];
    stack.length = 0;
    stack.push(i);
    seen[i] = 1;
    while (stack.length) {
      const p = stack.pop()!;
      comp.push(p);
      const x = p % w;
      const y = (p / w) | 0;
      if (x > 0 && mask[p - 1] && !seen[p - 1]) { seen[p - 1] = 1; stack.push(p - 1); }
      if (x < w - 1 && mask[p + 1] && !seen[p + 1]) { seen[p + 1] = 1; stack.push(p + 1); }
      if (y > 0 && mask[p - w] && !seen[p - w]) { seen[p - w] = 1; stack.push(p - w); }
      if (y < h - 1 && mask[p + w] && !seen[p + w]) { seen[p + w] = 1; stack.push(p + w); }
    }
    if (comp.length > best.length) best = comp;
  }
  const out = new Uint8Array(w * h);
  for (const p of best) out[p] = 1;
  return out;
}

function skeletonize(mask: Uint8Array, w: number, h: number): Uint8Array {
  const img = new Uint8Array(mask);
  const idx = (x: number, y: number) => y * w + x;
  let changed = true;
  while (changed) {
    changed = false;
    for (let pass = 0; pass < 2; pass++) {
      const remove: number[] = [];
      for (let y = 1; y < h - 1; y++) {
        for (let x = 1; x < w - 1; x++) {
          const p = idx(x, y);
          if (!img[p]) continue;
          // P2..P9 顺时针从正北开始
          const p2 = img[idx(x, y - 1)], p3 = img[idx(x + 1, y - 1)], p4 = img[idx(x + 1, y)];
          const p5 = img[idx(x + 1, y + 1)], p6 = img[idx(x, y + 1)], p7 = img[idx(x - 1, y + 1)];
          const p8 = img[idx(x - 1, y)], p9 = img[idx(x - 1, y - 1)];
          const nb = [p2, p3, p4, p5, p6, p7, p8, p9];
          const b = nb.reduce((a, v) => a + v, 0);
          if (b < 2 || b > 6) continue;
          let a = 0;
          for (let k = 0; k < 8; k++) {
            if (nb[k] === 0 && nb[(k + 1) % 8] === 1) a++;
          }
          if (a !== 1) continue;
          const m1 = pass === 0 ? p2 * p4 * p6 : p2 * p4 * p8;
          const m2 = pass === 0 ? p4 * p6 * p8 : p2 * p6 * p8;
          if (m1 !== 0 || m2 !== 0) continue;
          remove.push(p);
        }
      }
      if (remove.length) {
        changed = true;
        for (const p of remove) img[p] = 0;
      }
    }
  }
  return img;
}

// Dijkstra（8 邻，斜边 sqrt2），顺带记父指针用于回溯光路径。
function geodesic(
  skel: Uint8Array,
  w: number,
  h: number,
  root: number,
): { dist: Map<number, number>; parent: Map<number, number | null> } {
  const SQRT2 = Math.SQRT2;
  const dist = new Map<number, number>();
  const parent = new Map<number, number | null>();
  dist.set(root, 0);
  parent.set(root, null);
  // 小顶堆（数组实现，骨架点只有几千个，够用）
  const heap: Array<[number, number]> = [[0, root]];
  const push = (d: number, p: number) => {
    heap.push([d, p]);
    let i = heap.length - 1;
    while (i > 0) {
      const par = (i - 1) >> 1;
      if (heap[par][0] <= heap[i][0]) break;
      [heap[par], heap[i]] = [heap[i], heap[par]];
      i = par;
    }
  };
  const pop = (): [number, number] | undefined => {
    if (!heap.length) return undefined;
    const top = heap[0];
    const last = heap.pop()!;
    if (heap.length) {
      heap[0] = last;
      let i = 0;
      for (;;) {
        const l = i * 2 + 1;
        const r = l + 1;
        let m = i;
        if (l < heap.length && heap[l][0] < heap[m][0]) m = l;
        if (r < heap.length && heap[r][0] < heap[m][0]) m = r;
        if (m === i) break;
        [heap[m], heap[i]] = [heap[i], heap[m]];
        i = m;
      }
    }
    return top;
  };
  const NB: Array<[number, number, number]> = [
    [-1, -1, SQRT2], [0, -1, 1], [1, -1, SQRT2],
    [-1, 0, 1], [1, 0, 1],
    [-1, 1, SQRT2], [0, 1, 1], [1, 1, SQRT2],
  ];
  while (heap.length) {
    const cur = pop();
    if (!cur) break;
    const [d, p] = cur;
    if (d > (dist.get(p) ?? Infinity) + 1e-9) continue;
    const x = p % w;
    const y = (p / w) | 0;
    for (const [dx, dy, wgt] of NB) {
      const nx = x + dx;
      const ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
      const q = ny * w + nx;
      if (!skel[q]) continue;
      const nd = d + wgt;
      if (nd < (dist.get(q) ?? Infinity) - 1e-9) {
        dist.set(q, nd);
        parent.set(q, p);
        push(nd, q);
      }
    }
  }
  return { dist, parent };
}

// ---- 主入口：树图 -> 开花计划 ----
export async function buildBloomPlan(input: BloomInput): Promise<BloomPlan> {
  const { canvasWidth: CW, canvasHeight: CH, geometryFlipped } = input;
  const fetchAsset = input.fetchAsset ?? defaultFetchAsset;
  const toModelY = (yTopDown: number) => (geometryFlipped === 0 ? CH - yTopDown : yTopDown);
  const toModelPt = (x: number, yTopDown: number) => ({ x, y: toModelY(yTopDown) });

  // 1) 解码 + 白底判定 + 全尺寸去白（树图层就用这张）
  const { canvas: fullCanvas, w: imgW, h: imgH } = await decodeToCanvas(input.treeBlob);
  const fullCtx = fullCanvas.getContext("2d", { willReadFrequently: true });
  if (!fullCtx) throw new Error("canvas 拿不到 2d 上下文");
  const fullImg = fullCtx.getImageData(0, 0, imgW, imgH);
  const fullPx = fullImg.data;
  let whiteHits = 0;
  let whiteTotal = 0;
  const cornerPts: Array<[number, number]> = [
    [4, 4], [imgW - 5, 4], [4, imgH - 5], [imgW - 5, imgH - 5],
    [Math.floor(imgW / 2), 4], [Math.floor(imgW / 2), imgH - 5],
    [4, Math.floor(imgH / 2)], [imgW - 5, Math.floor(imgH / 2)],
  ];
  for (const [cx, cy] of cornerPts) {
    const o = (cy * imgW + cx) * 4;
    whiteTotal++;
    if (isNearWhite(fullPx[o], fullPx[o + 1], fullPx[o + 2])) whiteHits++;
  }
  const isWhiteBg = whiteHits >= 6;
  let trunkBlob: Blob;
  if (isWhiteBg) {
    for (let i = 0; i < fullPx.length; i += 4) {
      const a = whiteAlpha(fullPx[i], fullPx[i + 1], fullPx[i + 2]);
      const [r, g, b] = unwhite(fullPx[i], fullPx[i + 1], fullPx[i + 2], a);
      fullPx[i] = r;
      fullPx[i + 1] = g;
      fullPx[i + 2] = b;
      fullPx[i + 3] = a;
    }
    fullCtx.putImageData(fullImg, 0, 0);
    trunkBlob = await canvasToBlob(fullCanvas);
  } else {
    trunkBlob = input.treeBlob;
  }

  // 2) 下采样 mask（画布一半尺寸）：树图 cover 画布画进去，逐像素算 alpha
  const GW = Math.max(40, Math.round(CW / 2));
  const GH = Math.max(40, Math.round(CH / 2));
  const gridCanvas = document.createElement("canvas");
  gridCanvas.width = GW;
  gridCanvas.height = GH;
  const gridCtx = gridCanvas.getContext("2d", { willReadFrequently: true });
  if (!gridCtx) throw new Error("canvas 拿不到 2d 上下文");
  const gScale = Math.max(GW / imgW, GH / imgH);
  const gDw = imgW * gScale;
  const gDh = imgH * gScale;
  gridCtx.drawImage(fullCanvas, (GW - gDw) / 2, (GH - gDh) / 2, gDw, gDh);
  const gridImg = gridCtx.getImageData(0, 0, GW, GH);
  const gridPx = gridImg.data;
  const maskRaw = new Uint8Array(GW * GH);
  for (let i = 0; i < GW * GH; i++) {
    const o = i * 4;
    if (isWhiteBg) {
      // 白底：去白后的 alpha > 80 算树
      maskRaw[i] = whiteAlpha(gridPx[o], gridPx[o + 1], gridPx[o + 2]) > 80 ? 1 : 0;
    } else {
      // 非白底：亮度 < 200 的算树（树比天暗）
      const lum = (gridPx[o] + gridPx[o + 1] + gridPx[o + 2]) / 3;
      maskRaw[i] = lum < 200 ? 1 : 0;
    }
  }
  const mask = largestComponent(maskRaw, GW, GH);
  const maskCount = mask.reduce((n, v) => n + v, 0);
  if (maskCount < 200) throw new Error("树没抠出来：画面里找不到够大的树（换张树占画面大一点的图试试）");

  // 3) 骨架 + 测地距离
  const skel = skeletonize(mask, GW, GH);
  const skelPts: number[] = [];
  for (let i = 0; i < GW * GH; i++) if (skel[i]) skelPts.push(i);
  if (skelPts.length < 50) throw new Error("树枝太细、骨架算不出来，换张枝条粗一点的树图试试");
  const skelSet = new Set(skelPts);
  // 根部：骨架最底点（y 最大），多个取 x 中位
  let ymax = -1;
  for (const p of skelPts) ymax = Math.max(ymax, (p / GW) | 0);
  const rootCands = skelPts.filter((p) => ((p / GW) | 0) === ymax).map((p) => p % GW).sort((a, b) => a - b);
  const rootX = rootCands[Math.floor(rootCands.length / 2)];
  const root = ymax * GW + rootX;
  const { dist, parent } = geodesic(skel, GW, GH, root);
  let maxGeo = 0;
  for (const d of dist.values()) maxGeo = Math.max(maxGeo, d);
  // 第一分叉：geo 最小的 >=3 邻居骨架点；树干段（根部到分叉）不撒苞
  const neighborCount = (p: number): number => {
    const x = p % GW;
    const y = (p / GW) | 0;
    let n = 0;
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        if (!dx && !dy) continue;
        const nx = x + dx;
        const ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= GW || ny >= GH) continue;
        if (skelSet.has(ny * GW + nx)) n++;
      }
    }
    return n;
  };
  let forkGeo = 0;
  for (const p of skelPts) {
    const d = dist.get(p);
    if (d === undefined) continue;
    if (neighborCount(p) >= 3 && (forkGeo === 0 || d < forkGeo)) forkGeo = d;
  }
  // 梢：骨架最高点（y 最小）里离树干中线最近的（中线取 60%~64% 高度处骨架 x 中位）
  let ymin = Infinity;
  for (const p of skelPts) ymin = Math.min(ymin, (p / GW) | 0);
  const bandX: number[] = [];
  for (const p of skelPts) {
    const y = (p / GW) | 0;
    if (y >= 0.6 * GH && y <= 0.64 * GH) bandX.push(p % GW);
  }
  bandX.sort((a, b) => a - b);
  const midX = bandX.length ? bandX[Math.floor(bandX.length / 2)] : GW / 2;
  let tip = -1;
  let tipBest = Infinity;
  for (const p of skelPts) {
    if (((p / GW) | 0) !== ymin) continue;
    const d = Math.abs((p % GW) - midX);
    if (d < tipBest) { tipBest = d; tip = p; }
  }
  if (tip < 0 || !dist.has(tip)) throw new Error("树梢找不着，换张图试试");

  // 4) 撒苞：沿骨架随机取点 + 垂直方向打散，最小间距防扎堆
  const budBase = (BLOOM_BUD_PT_AT_440 * CW) / 440;
  const gridPt = GW / CW; // 1pt = 多少格
  let minDist = 0.55 * budBase * gridPt;
  // 哈希格固定用第一轮间距（只变阈值、不变格子），不然放宽后邻格查不全、
  // 两苞可能贴到一起。farEnough 只看 3×3 邻格，格子 >= 阈值才查得全。
  const hashCell = minDist;
  const eligible = skelPts.filter((p) => (dist.get(p) ?? 0) >= forkGeo);
  const cellOf = (x: number, y: number) => `${Math.floor(x / hashCell)},${Math.floor(y / hashCell)}`;
  const nearMask = (x: number, y: number): boolean => {
    const cx = Math.round(x);
    const cy = Math.round(y);
    for (let dy = -2; dy <= 2; dy++) {
      for (let dx = -2; dx <= 2; dx++) {
        const nx = cx + dx;
        const ny = cy + dy;
        if (nx < 0 || ny < 0 || nx >= GW || ny >= GH) continue;
        if (mask[ny * GW + nx]) return true;
      }
    }
    return false;
  };
  type BudSeed = { gx: number; gy: number; geo: number };
  const chosen: BudSeed[] = [];
  const placed = new Map<string, Array<{ x: number; y: number }>>();
  const farEnough = (x: number, y: number, threshold: number): boolean => {
    const cx = Math.floor(x / hashCell);
    const cy = Math.floor(y / hashCell);
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        for (const q of placed.get(`${cx + dx},${cy + dy}`) ?? []) {
          const ddx = x - q.x;
          const ddy = y - q.y;
          if (ddx * ddx + ddy * ddy < threshold * threshold) return false;
        }
      }
    }
    return true;
  };
  const pickBud = (threshold: number, budget: number): void => {
    let tries = 0;
    while (chosen.length < BLOOM_BUD_TARGET_COUNT && tries < budget) {
      tries++;
      const p = eligible[Math.floor(Math.random() * eligible.length)];
      const px = p % GW;
      const py = (p / GW) | 0;
      const ang = Math.random() * Math.PI * 2;
      const r = Math.random() * 0.8 * (budBase / 2) * gridPt;
      const qx = px + r * Math.cos(ang);
      const qy = py + r * Math.sin(ang);
      if (qx < 0 || qy < 0 || qx >= GW || qy >= GH) continue;
      if (!nearMask(qx, qy)) continue;
      if (!farEnough(qx, qy, threshold)) continue;
      chosen.push({ gx: qx, gy: qy, geo: dist.get(p) ?? 0 });
      const key = cellOf(qx, qy);
      const arr = placed.get(key) ?? [];
      arr.push({ x: qx, y: qy });
      placed.set(key, arr);
    }
  };
  pickBud(minDist, 20000);
  // 撒不满就放宽间距再撒（最多 4 轮），还不满就按已有的来
  for (let round = 0; round < 4 && chosen.length < BLOOM_BUD_TARGET_COUNT; round++) {
    minDist *= 0.85;
    pickBud(minDist, 20000);
  }
  if (chosen.length < 50) throw new Error(`苞只撒出 ${chosen.length} 个，树冠太稀，换张枝条密一点的树图试试`);
  // 起始时间：按测地距离排，0.30 秒 -> 1.84 秒，换算成 keyTime（/2），严格递增
  const geos = chosen.map((c) => c.geo);
  const gmin = Math.min(...geos);
  const gmax = Math.max(...geos);
  const rawStarts = chosen.map((c) => (BLOOM_FIRST_START_SEC + (BLOOM_LAST_START_SEC - BLOOM_FIRST_START_SEC) * (c.geo - gmin) / Math.max(1e-9, gmax - gmin)) / BLOOM_TIMELINE_SECONDS);
  const order = chosen.map((_, i) => i).sort((a, b) => rawStarts[a] - rawStarts[b] || a - b);
  const startKt = new Array<number>(chosen.length).fill(0);
  let eps = 0.0001;
  let lastStart = 0;
  for (;;) {
    let prev = -1;
    for (const i of order) {
      const s = Math.max(rawStarts[i], prev + eps);
      startKt[i] = s;
      prev = s;
    }
    lastStart = prev;
    if (lastStart <= 0.92 || eps <= 0.00002) break;
    eps /= 2;
  }
  const firstStartSec = Math.min(...startKt) * BLOOM_TIMELINE_SECONDS;
  const lastStartSec = lastStart * BLOOM_TIMELINE_SECONDS;

  // 5) 紫光路径：根部 -> 梢的最短路，按测地距离取关键帧（和开花前沿同步）
  const path: number[] = [];
  let q: number | null | undefined = tip;
  while (q !== null && q !== undefined) {
    path.push(q);
    q = parent.get(q);
  }
  path.reverse();
  const cum: number[] = [0];
  for (let i = 1; i < path.length; i++) {
    const ax = path[i - 1] % GW;
    const ay = ((path[i - 1] / GW) | 0);
    const bx = path[i] % GW;
    const by = ((path[i] / GW) | 0);
    cum.push(cum[i - 1] + Math.hypot(bx - ax, by - ay));
  }
  const L = dist.get(tip) ?? cum[cum.length - 1];
  const pointAtGeo = (D: number): number => {
    let best = 0;
    let bestD = Infinity;
    for (let i = 0; i < cum.length; i++) {
      const d = Math.abs(cum[i] - D);
      if (d < bestD) { bestD = d; best = i; }
    }
    return path[best];
  };
  const lightKeys: Array<{ kt: number; gx: number; gy: number }> = [];
  const pushLightKey = (D: number, kt: number) => {
    const p = pointAtGeo(D);
    lightKeys.push({ kt, gx: p % GW, gy: (p / GW) | 0 });
  };
  pushLightKey(0, 0);
  pushLightKey(gmin / 2, 0.075);
  pushLightKey(gmin, 0.15);
  for (let k = 1; k <= 10; k++) {
    const D = gmin + (k / 10) * (L - gmin);
    const tSec = BLOOM_FIRST_START_SEC + (BLOOM_LAST_START_SEC - BLOOM_FIRST_START_SEC) * (D - gmin) / Math.max(1e-9, gmax - gmin);
    pushLightKey(D, tSec / BLOOM_TIMELINE_SECONDS);
  }
  const lightDedup = [lightKeys[0]];
  for (const k of lightKeys.slice(1)) {
    const last = lightDedup[lightDedup.length - 1];
    if (k.gx !== last.gx || k.gy !== last.gy) lightDedup.push(k);
  }
  const lastLightKt = lightDedup[lightDedup.length - 1].kt;
  const gridToPt = (gx: number, gy: number) => ({ x: (gx / GW) * CW, y: (gy / GH) * CH });

  // 6) 建层
  const coverScale = Math.max(CW / imgW, CH / imgH);
  const trunkW = imgW * coverScale;
  const trunkH = imgH * coverScale;
  const center = { x: CW / 2, y: CH / 2 };
  const pickBudFile = (): string => {
    const r = Math.random();
    if (r < 0.6) return BLOOM_BUD_FILES.purple[Math.floor(Math.random() * BLOOM_BUD_FILES.purple.length)];
    if (r < 0.85) return BLOOM_BUD_FILES.green[Math.floor(Math.random() * BLOOM_BUD_FILES.green.length)];
    return BLOOM_BUD_FILES.pale[Math.floor(Math.random() * BLOOM_BUD_FILES.pale.length)];
  };
  const timeOffsetAction = {
    type: "CABasicAnimation" as const,
    keyPath: "timeOffset" as const,
    duration: BLOOM_TIMELINE_SECONDS,
    fillMode: "both",
    removedOnCompletion: 1 as const,
  };
  const budLayers: AnyLayer[] = chosen.map((c, i) => {
    const pt = gridToPt(c.gx, c.gy);
    const pos = toModelPt(pt.x, pt.y);
    const size = budBase * (0.85 + Math.random() * 0.3);
    const start = startKt[i];
    return {
      id: `bud${i + 1}`,
      name: `花苞${i + 1}`,
      type: "image",
      src: `bloom-${pickBudFile()}`,
      position: { x: Math.round(pos.x * 1000) / 1000, y: Math.round(pos.y * 1000) / 1000 },
      zPosition: 0,
      size: { w: Math.round(size * 100) / 100, h: Math.round(size * 100) / 100 },
      rotation: Math.round((Math.random() - 0.5) * 50 * 10) / 10,
      rotationX: 0,
      rotationY: 0,
      cornerRadius: 0,
      opacity: 1,
      visible: true,
      speed: 1,
      geometryFlipped: 0,
      animations: [
        {
          enabled: true,
          keyPath: "transform.scale",
          values: [0, 1],
          keyTimes: [Math.round(start * 1000000) / 1000000, Math.round((start + BLOOM_SCRUB_WINDOW) * 1000000) / 1000000],
          durationSeconds: BLOOM_TIMELINE_SECONDS,
          fillMode: "both",
          infinite: 0,
          repeatDurationSeconds: BLOOM_TIMELINE_SECONDS,
          speed: 1,
          calculationMode: "linear",
        },
      ],
    } as AnyLayer;
  });
  const lightPts = lightDedup.map((k) => {
    const pt = gridToPt(k.gx, k.gy);
    const m = toModelPt(Math.round(pt.x), Math.round(pt.y));
    return { x: m.x, y: m.y, kt: k.kt };
  });
  const glowSize = (BLOOM_GLOW_PT_AT_440 * CW) / 440;
  const lightGlow: AnyLayer = {
    id: "lightGlow",
    name: "紫光",
    type: "image",
    src: BLOOM_GLOW_FILENAME,
    position: { x: lightPts[0].x, y: lightPts[0].y },
    zPosition: 1,
    size: { w: Math.round(glowSize * 100) / 100, h: Math.round(glowSize * 100) / 100 },
    rotation: 0,
    rotationX: 0,
    rotationY: 0,
    cornerRadius: 0,
    opacity: 1,
    visible: true,
    speed: 1,
    geometryFlipped: 0,
    animations: [
      {
        enabled: true,
        keyPath: "position",
        values: lightPts.map((p) => ({ x: p.x, y: p.y })),
        keyTimes: lightPts.map((p) => Math.round(p.kt * 1000000) / 1000000),
        durationSeconds: BLOOM_TIMELINE_SECONDS,
        fillMode: "both",
        infinite: 0,
        repeatDurationSeconds: BLOOM_TIMELINE_SECONDS,
        speed: 1,
        calculationMode: "linear",
      },
      {
        enabled: true,
        keyPath: "transform.scale",
        values: [0, 1, 1, 0],
        keyTimes: [0, 0.02, Math.round(lastLightKt * 1000000) / 1000000, 1],
        durationSeconds: BLOOM_TIMELINE_SECONDS,
        fillMode: "both",
        infinite: 0,
        repeatDurationSeconds: BLOOM_TIMELINE_SECONDS,
        speed: 1,
        calculationMode: "linear",
      },
    ],
  } as AnyLayer;
  const trunkLayer: AnyLayer = {
    id: "trunkLayer",
    name: "trunk",
    type: "image",
    src: BLOOM_TRUNK_FILENAME,
    position: { ...center },
    zPosition: 0,
    size: { w: Math.round(trunkW * 100) / 100, h: Math.round(trunkH * 100) / 100 },
    rotation: 0,
    rotationX: 0,
    rotationY: 0,
    cornerRadius: 0,
    opacity: 1,
    visible: true,
    speed: 1,
    geometryFlipped: 0,
    fit: "fill",
  } as AnyLayer;
  const bloomTimeline: AnyLayer = {
    id: "bloomTimeline",
    name: "bloomTimeline",
    type: "basic",
    position: { ...center },
    zPosition: 0,
    size: { w: CW, h: CH },
    rotation: 0,
    rotationX: 0,
    rotationY: 0,
    cornerRadius: 0,
    opacity: 1,
    visible: true,
    speed: 0,
    timeOffset: 0,
    actions: [{ ...timeOffsetAction }],
    geometryFlipped: 0,
    children: [...budLayers, lightGlow],
  } as AnyLayer;
  // 蓝天背景按画布 cover：天空图是 1041×2266，和树图同比例，cover 后铺满画布
  const skyScale = Math.max(CW / 1041, CH / 2266);
  const bgLayer: AnyLayer = {
    id: "bgLayer",
    name: "background",
    type: "image",
    src: BLOOM_SKY_FILENAME,
    position: { ...center },
    zPosition: 0,
    size: { w: Math.round(1041 * skyScale * 100) / 100, h: Math.round(2266 * skyScale * 100) / 100 },
    rotation: 0,
    rotationX: 0,
    rotationY: 0,
    cornerRadius: 0,
    opacity: 1,
    visible: true,
    speed: 1,
    geometryFlipped: 0,
    fit: "fill",
  } as AnyLayer;
  const darkMask: AnyLayer = {
    id: "darkMask",
    name: "darkMask",
    type: "image",
    src: BLOOM_MASK_FILENAME,
    position: { ...center },
    zPosition: 1,
    size: { w: CW, h: CH },
    rotation: 0,
    rotationX: 0,
    rotationY: 0,
    cornerRadius: 0,
    opacity: 1,
    visible: true,
    speed: 1,
    geometryFlipped: 0,
    fit: "fill",
    animations: [
      {
        enabled: true,
        keyPath: "opacity",
        values: [1, 0],
        keyTimes: [0, 1],
        durationSeconds: BLOOM_TIMELINE_SECONDS,
        fillMode: "both",
        infinite: 0,
        repeatDurationSeconds: BLOOM_TIMELINE_SECONDS,
        speed: 1,
        calculationMode: "linear",
      },
    ],
  } as AnyLayer;
  const skyTimeline: AnyLayer = {
    id: "skyTimeline",
    name: "skyTimeline",
    type: "basic",
    position: { ...center },
    zPosition: 0,
    size: { w: CW, h: CH },
    rotation: 0,
    rotationX: 0,
    rotationY: 0,
    cornerRadius: 0,
    opacity: 1,
    visible: true,
    speed: 0,
    timeOffset: 0,
    actions: [{ ...timeOffsetAction }],
    geometryFlipped: 0,
    children: [bgLayer, darkMask],
  } as AnyLayer;

  // 7) 态（只剩树不透明度 + timeOffset / 背景不透明度 + timeOffset + 遮罩不透明度）
  const floatingOverrides: Record<string, CAStateOverride[]> = {
    Locked: [
      { targetId: "trunkLayer", keyPath: "opacity", value: 1 },
      { targetId: "bloomTimeline", keyPath: "timeOffset", value: 0 },
    ],
    Unlock: [
      { targetId: "trunkLayer", keyPath: "opacity", value: 1 },
      { targetId: "bloomTimeline", keyPath: "timeOffset", value: 2 },
    ],
    Sleep: [
      { targetId: "trunkLayer", keyPath: "opacity", value: 1 },
      { targetId: "bloomTimeline", keyPath: "timeOffset", value: 0 },
    ],
  };
  const backgroundOverrides: Record<string, CAStateOverride[]> = {
    Locked: [
      { targetId: "bgLayer", keyPath: "opacity", value: 1 },
      { targetId: "skyTimeline", keyPath: "timeOffset", value: 0 },
      { targetId: "darkMask", keyPath: "opacity", value: 1 },
    ],
    Unlock: [
      { targetId: "bgLayer", keyPath: "opacity", value: 1 },
      { targetId: "skyTimeline", keyPath: "timeOffset", value: 2 },
      { targetId: "darkMask", keyPath: "opacity", value: 0 },
    ],
    Sleep: [
      { targetId: "bgLayer", keyPath: "opacity", value: 0.5 },
      { targetId: "skyTimeline", keyPath: "timeOffset", value: 0 },
      { targetId: "darkMask", keyPath: "opacity", value: 1 },
    ],
  };

  // 8) 自带资源：天空 + 紫光 + 黑遮罩 + 用到的苞图
  const usedBudFiles = [...new Set(budLayers.map((b: any) => String(b.src).replace(/^bloom-/, "")))];
  const assets: Array<{ filename: string; data: Blob }> = [{ filename: BLOOM_TRUNK_FILENAME, data: trunkBlob }];
  const fetchAll: Array<{ filename: string; path: string }> = [
    { filename: BLOOM_SKY_FILENAME, path: "/bloom/sky.png" },
    { filename: BLOOM_GLOW_FILENAME, path: "/bloom/glow-purple.png" },
    { filename: BLOOM_MASK_FILENAME, path: "/bloom/black-mask.png" },
    ...usedBudFiles.map((f) => ({ filename: `bloom-${f}`, path: `/bloom/buds/${f}` })),
  ];
  for (const item of fetchAll) {
    assets.push({ filename: item.filename, data: await fetchAsset(item.path) });
  }

  return {
    assets,
    floatingLayers: [trunkLayer, bloomTimeline],
    backgroundLayers: [skyTimeline],
    floatingOverrides,
    backgroundOverrides,
    stats: {
      budCount: budLayers.length,
      firstStartSec: Math.round(firstStartSec * 1000) / 1000,
      lastStartSec: Math.round(lastStartSec * 1000) / 1000,
      lightKeys: lightDedup.length,
      isWhiteBg,
      treeW: imgW,
      treeH: imgH,
    },
  };
}

// 预览用的切换（和导出按状态覆盖生成的同一套，见 lib/export-ca.ts）：
// 解锁 2 秒刷过去、回锁 1.6 秒刷回来；播完摘掉（removedOnCompletion=1），
// 靠目标态的模型值 timeOffset 留住。floating 那份多两条空的 Locked↔Sleep，
// 和 9140 原包的 6 条对得上；background 那份只要 4 条（视频版原样）。
export function bloomTransitionsFor(targetId: string, withEmptyPair: boolean): CAStateTransition[] {
  const el = (from: number, to: number, dur: number) => ({
    targetId,
    keyPath: "timeOffset",
    animation: {
      type: "CABasicAnimation",
      keyPath: "timeOffset",
      duration: dur,
      fillMode: "both",
      removedOnCompletion: 1 as const,
      fromValue: from,
      toValue: to,
    },
  });
  const out: CAStateTransition[] = [
    { fromState: "Locked", toState: "Unlock", elements: [el(0, 2, BLOOM_TIMELINE_SECONDS)] },
    { fromState: "Sleep", toState: "Unlock", elements: [el(0, 2, BLOOM_TIMELINE_SECONDS)] },
    { fromState: "Unlock", toState: "Locked", elements: [el(2, 0, BLOOM_RELOCK_SECONDS)] },
    { fromState: "Unlock", toState: "Sleep", elements: [el(2, 0, BLOOM_RELOCK_SECONDS)] },
  ];
  if (withEmptyPair) {
    out.push({ fromState: "Locked", toState: "Sleep", elements: [] });
    out.push({ fromState: "Sleep", toState: "Locked", elements: [] });
  }
  return out;
}
