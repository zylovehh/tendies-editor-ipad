// 切块变形方案（人物变形第一个方案）：两张透明 PNG -> 切块 -> 时间轴 scrub，
// 照 9140 枯柳花开做法。锁屏人物 A 一片片缩掉、解锁人物 B 一片片长出来；
// 背景不管（用户自己后期加），抠图也不管（用户直接导透明 PNG 进来）。
// 结构照一键开花的时间轴：Floating 里 morphTimeline（约 100-300 块 scrub），
// 态里只写 morphTimeline 的 timeOffset（Locked 0 / Unlock 2 / Sleep 0）。
// 坐标一律先算画布 pt（y 从上往下），最后按项目 geometryFlipped 转模型坐标
//（0 = y 朝上，转一次；1 = y 朝下，原样）。
// 注意：这个文件只 import 类型（编译时擦掉），运行时不依赖项目里的模块，
// 以后写新方案（比如粒子版）就照这个文件的样子写。
import type { AnyLayer, CAStateOverride } from "../../ca/types";
import type { MorphInput, MorphPlan, MorphScheme } from "../types";
import type { MorphHelpers } from "../helpers";

// 块边长（pt，约 50pt）；全透明的块跳过不建层。
const TILE_PT = 28; // 颗粒做小（哥哥 2026-12-12 定，原 50）
// 块与块的重叠（pt）：相邻的块拼成人时，块边缘做抗锯齿会透出底色，
// 人物上就出现网格缝（真机上也有，不只是预览）。块各向外扩 0.5pt、
// 互相盖住 1pt，缝就没了；图跟着撑大一点点，看不出来。
const TILE_OVERLAP_PT = 1;
// 变形时间轴一律叫 morphTimeline（主流程按这个 id 清上一轮、生成切换；
// 以后粒子版也用同一个 id，态里只认它）。
const TIMELINE_ID = "morphTimeline";

async function buildTilesPlan(input: MorphInput, helpers: MorphHelpers): Promise<MorphPlan> {
  const { decodeToCanvas, canvasToBlob } = helpers;
  const { canvasWidth: CW, canvasHeight: CH, geometryFlipped } = input;
  const toModelY = (yTopDown: number) => (geometryFlipped === 0 ? CH - yTopDown : yTopDown);
  const toModelPt = (x: number, yTopDown: number) => ({ x, y: toModelY(yTopDown) });

  // 1) 解码两张图，整张放进 3 倍画布（contain，不裁头脚）：
  //    以前是 cover 铺满，图比画布瘦长时顶（头）和底（脚）会被裁掉——
  //    蜘蛛侠就是这么没头的。两张图用同一个缩放、都居中放，网格对得上，
  //    同一位置 A 缩掉的同时 B 长出来；再留一圈空（FIT_SCALE 0.85），
  //    手机上放大显示也不裁头脚。
  const SCALE = 3;
  const W3 = CW * SCALE;
  const H3 = CH * SCALE;
  const FIT_SCALE = 0.85;
  const srcA = await decodeToCanvas(input.blobA);
  const srcB = await decodeToCanvas(input.blobB);
  const s = Math.min(W3 / srcA.w, H3 / srcA.h, W3 / srcB.w, H3 / srcB.h) * FIT_SCALE;
  const fitDraw = (src: { canvas: HTMLCanvasElement; w: number; h: number }) => {
    const c = document.createElement("canvas");
    c.width = W3;
    c.height = H3;
    const ctx = c.getContext("2d", { willReadFrequently: true });
    if (!ctx) throw new Error("canvas 拿不到 2d 上下文");
    const dw = src.w * s;
    const dh = src.h * s;
    ctx.drawImage(src.canvas, (W3 - dw) / 2, (H3 - dh) / 2, dw, dh);
    const img = ctx.getImageData(0, 0, W3, H3);
    return { canvas: c, ctx, img, imgW: src.w, imgH: src.h };
  };
  const a = fitDraw(srcA);
  const b = fitDraw(srcB);

  // 2) 按 50pt 网格切块：块里有半个不透明像素就算有内容；两边都没内容的块跳过。
  const cols = Math.ceil(CW / TILE_PT);
  const rows = Math.ceil(CH / TILE_PT);
  const hasContent = (img: ImageData, col: number, row: number): boolean => {
    const x0 = col * TILE_PT * SCALE;
    const y0 = row * TILE_PT * SCALE;
    const x1 = Math.min(W3, (col + 1) * TILE_PT * SCALE);
    const y1 = Math.min(H3, (row + 1) * TILE_PT * SCALE);
    const d = img.data;
    for (let y = y0; y < y1; y += 3) {
      for (let x = x0; x < x1; x += 3) {
        if (d[(y * W3 + x) * 4 + 3] > 12) return true;
      }
    }
    return false;
  };
  type Cell = { col: number; row: number; hasA: boolean; hasB: boolean; s: number };
  const cells: Cell[] = [];
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      const hasA = hasContent(a.img, col, row);
      const hasB = hasContent(b.img, col, row);
      if (!hasA && !hasB) continue;
      // 块中心（画布 pt，y 从上往下）：s = x/W − y/H，左下先、右上后。
      const cx = (col + 0.5) * TILE_PT;
      const cy = (row + 0.5) * TILE_PT;
      cells.push({ col, row, hasA, hasB, s: cx / CW - cy / CH });
    }
  }
  if (!cells.length) throw new Error("两张图都是全透明的，切不出块来");
  const anyA = cells.some((c) => c.hasA);
  const anyB = cells.some((c) => c.hasB);
  if (!anyA) throw new Error("锁屏那张图是全透明的，换一张有内容的图试试");
  if (!anyB) throw new Error("解锁那张图是全透明的，换一张有内容的图试试");

  // 3) 起始时间：按 s 排名，0.30 秒 -> 1.84 秒，换算成 keyTime（/2），严格递增
  //    （同一斜线上的块 s 相同，eps 错开，和开花撒苞同一套做法）。
  const sMin = Math.min(...cells.map((c) => c.s));
  const sMax = Math.max(...cells.map((c) => c.s));
  const rawStarts = cells.map(
    (c) =>
      (helpers.firstStartSec +
        (helpers.lastStartSec - helpers.firstStartSec) * ((c.s - sMin) / Math.max(1e-9, sMax - sMin))) /
      helpers.timelineSeconds,
  );
  const { startKt, firstStartSec, lastStartSec } = helpers.orderStarts(rawStarts);

  // 4) 切块出 PNG（3 倍像素，块边长约 150px），建层
  const cropTile = async (src: HTMLCanvasElement, col: number, row: number): Promise<Blob> => {
    const x0 = col * TILE_PT * SCALE;
    const y0 = row * TILE_PT * SCALE;
    const w = Math.min(W3 - x0, TILE_PT * SCALE);
    const h = Math.min(H3 - y0, TILE_PT * SCALE);
    const t = document.createElement("canvas");
    t.width = w;
    t.height = h;
    const tctx = t.getContext("2d");
    if (!tctx) throw new Error("canvas 拿不到 2d 上下文");
    tctx.drawImage(src, x0, y0, w, h, 0, 0, w, h);
    return canvasToBlob(t);
  };
  const timeOffsetAction = {
    type: "CABasicAnimation" as const,
    keyPath: "timeOffset" as const,
    duration: helpers.timelineSeconds,
    fillMode: "both",
    removedOnCompletion: 1 as const,
  };
  const center = { x: CW / 2, y: CH / 2 };
  const assets: Array<{ filename: string; data: Blob }> = [];
  const aTiles: AnyLayer[] = [];
  const bTiles: AnyLayer[] = [];
  let n = 0;
  for (let i = 0; i < cells.length; i++) {
    const cell = cells[i];
    const start = startKt[i];
    // 块中心（画布 pt）与块尺寸（末行/末列可能窄一点，按实际尺寸算）
    const cxPt = (cell.col + 0.5) * TILE_PT;
    const cyPt = (cell.row + 0.5) * TILE_PT;
    const wPt = Math.min(TILE_PT, CW - cell.col * TILE_PT) + TILE_OVERLAP_PT;
    const hPt = Math.min(TILE_PT, CH - cell.row * TILE_PT) + TILE_OVERLAP_PT;
    const pos = toModelPt(Math.round(cxPt * 1000) / 1000, Math.round(cyPt * 1000) / 1000);
    const scrub = (from: number, to: number) => [
      {
        enabled: true,
        keyPath: "transform.scale",
        values: [from, to],
        keyTimes: [Math.round(start * 1000000) / 1000000, Math.round((start + helpers.scrubWindow) * 1000000) / 1000000],
        durationSeconds: helpers.timelineSeconds,
        fillMode: "both",
        infinite: 0,
        repeatDurationSeconds: helpers.timelineSeconds,
        speed: 1,
        calculationMode: "linear",
      },
    ];
    n++;
    if (cell.hasA) {
      const filename = `morph-a-${n}.png`;
      assets.push({ filename, data: await cropTile(a.canvas, cell.col, cell.row) });
      aTiles.push({
        id: `morphA${n}`,
        name: `变形A${n}`,
        type: "image",
        src: filename,
        position: { ...pos },
        zPosition: 0,
        size: { w: Math.round(wPt * 100) / 100, h: Math.round(hPt * 100) / 100 },
        rotation: 0,
        rotationX: 0,
        rotationY: 0,
        cornerRadius: 0,
        opacity: 1,
        visible: true,
        speed: 1,
        geometryFlipped: 0,
        animations: scrub(1, 0),
      } as AnyLayer);
    }
    if (cell.hasB) {
      const filename = `morph-b-${n}.png`;
      assets.push({ filename, data: await cropTile(b.canvas, cell.col, cell.row) });
      // B 块 zPosition 也是 0（和 9140 的苞一样，靠子图层顺序压在 A 上面；
      // 写 1 会让画布走 3D 合成，白白多一层开销）。
      bTiles.push({
        id: `morphB${n}`,
        name: `变形B${n}`,
        type: "image",
        src: filename,
        position: { ...pos },
        zPosition: 0,
        size: { w: Math.round(wPt * 100) / 100, h: Math.round(hPt * 100) / 100 },
        rotation: 0,
        rotationX: 0,
        rotationY: 0,
        cornerRadius: 0,
        opacity: 1,
        visible: true,
        speed: 1,
        geometryFlipped: 0,
        animations: scrub(0, 1),
      } as AnyLayer);
    }
  }
  const morphTimeline: AnyLayer = {
    id: TIMELINE_ID,
    name: "morphTimeline",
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
    children: [...aTiles, ...bTiles],
  } as AnyLayer;

  // 5) 态（只写时间轴 timeOffset；各块不写任何值，靠缩放 scrub + fillMode 留住）
  const floatingOverrides: Record<string, CAStateOverride[]> = {
    Locked: [{ targetId: TIMELINE_ID, keyPath: "timeOffset", value: 0 }],
    Unlock: [{ targetId: TIMELINE_ID, keyPath: "timeOffset", value: 2 }],
    Sleep: [{ targetId: TIMELINE_ID, keyPath: "timeOffset", value: 0 }],
  };

  return {
    assets,
    floatingLayers: [morphTimeline],
    floatingOverrides,
    stats: {
      cellCount: cells.length,
      tileCountA: aTiles.length,
      tileCountB: bTiles.length,
      firstStartSec: Math.round(firstStartSec * 1000) / 1000,
      lastStartSec: Math.round(lastStartSec * 1000) / 1000,
      imgAW: a.imgW,
      imgAH: a.imgH,
      imgBW: b.imgW,
      imgBH: b.imgH,
    },
  };
}

export const tilesScheme: MorphScheme = {
  id: "tiles",
  label: "切块变形",
  description: "两张图切小块，锁屏缩掉、解锁长出来。",
  build: buildTilesPlan,
};
