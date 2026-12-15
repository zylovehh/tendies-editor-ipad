// 粒子重组方案（人物变形第二个方案）：两张透明 PNG -> 切成小粒子 -> 时间轴 scrub，
// 照手做版 9141 粒子版，但漂移加大到 110–190pt（手做版 20–50pt 在预览里不明显，
// 哥哥说跟切块版没区别、只是颗粒小密一些；V1.12.2 的 40–80pt 真机上还是看不见飞散，
// 2026-12-06 用户报粒子也看不到飞散效果后又加大）。前半段 A 的粒子依次飞散、
// 后半段 B 的粒子依次飞回来聚成人；每段内部按 s = x/W − y/H 排名错开。
// 三层结构（2026-12-06 9995/9997/9996 测试包真机实证）：x 和 y 不能放同一层——
// 9995（外层只挂 translation.x）上滑红块往右移，x 单独认；9997（外层 x+y 一起）
// 只往下移、x 被吞；9996（121 块 x+y 一起）真机没左右飞。改成每块三层——
// 外层容器只挂 translation.x（只管左右飞），中层容器只挂 translation.y（只管上下飞），
// 内层图片只挂 scale（只管变），每层只管一样、互不抢。不挂旋转、不挂透明度。
// 顺序（哥哥 2026-12-06 纠正，以这句为准）：B 要拼得更早——刚一上滑 B 就开始拼了，
// 屏幕从头到尾都有东西、别空着。A 起 0.20–0.65 秒、最晚 1.25 秒全消失；
// B 起 0.00–1.65 秒、最晚 2.00 秒拼完，两段从头交叠着换。
// 每块三层、每层一条 scrub；不用 contentsRect，每块裁一张小图当资产，
// 保证导出的包能再导回编辑器。背景不管（用户自己后期加），抠图也不管（用户直接导透明 PNG）。
// 位移不用 position.x / position.y：那两条真机上不跟着时间轴走，锁屏态 A 块错位、
// B 块露出来。改成 transform.translation.x / transform.translation.y，值写成
// “散开点减家里”的位移差；y 按 geometryFlipped 转过模型坐标再相减（模型 y 朝上，
// 写进包的 translation.y = 家的屏幕 y − 散开点屏幕 y，9996 包真机验过方向是对的）。
// 时间两段错开：先飞（translation 动、缩放不动），再缩（translation 不动、缩放动），
// 别像以前那样移动和缩小同一时刻——块一边飞一边缩，飞散根本看不见。
// 飞的时间（2026-12-06 用户报“没有碎片飞溅效果”、粒子也看不到飞散后拉长）：
// 原来每块飞只 0.15 秒，解锁一划就过去了，块裂开就缩没、根本看不见飞。
// 现在 A 每块飞 0.40 秒、再在散开位置停 0.20 秒边缩边没，飞的动作看得见；
// B 飞回来 0.20 秒、再长大 0.15 秒。
// 结构照切块版：Floating 里 morphTimeline，态里只写 morphTimeline 的 timeOffset
//（Locked 0 / Unlock 2 / Sleep 0）。坐标一律先算画布 pt（y 从上往下），
// 最后按项目 geometryFlipped 转模型坐标（0 = y 朝上，转一次；1 = y 朝下，原样）。
// 注意：这个文件只 import 类型（编译时擦掉），运行时不依赖项目里的模块，
// 以后写新方案就照这个文件/切块版的样子写。
import type { AnyLayer, CAStateOverride } from "../../ca/types";
import type { MorphInput, MorphPlan, MorphScheme } from "../types";
import type { MorphHelpers } from "../helpers";

// 网格固定 16 列 × 22 行（390×844 上块约 24×38pt，和手做版一致；块数有上限，
// 大画布上块变大、不变多，探针验过不卡）。全透明的块跳过不建层。
const COLS = 24; // 颗粒做小（哥哥 2026-12-12 定，原 16×22）
const ROWS = 34;
// 漂移幅度（pt）：110–190，块小但飞得看得见；散开的点离家别太远（别满屏乱飞），但要明显。
// 取 110–190 而不是 80–160：50% 进度时约 44% 的块已经缩没了（位移量出来是 0，拖低中位数），
// 漂移下限 110 才能让中位数稳稳过 80pt（100–180 时实测中位数 80.9，只比线高一点点）。
const DRIFT_MIN_PT = 110;
const DRIFT_MAX_PT = 190;
// 块与块的重叠（pt）：相邻的粒子拼成人时，块边缘做抗锯齿会透出底色，
// 人物上就出现网格缝（真机上也有，不只是预览）。块各向外扩 0.5pt、
// 互相盖住 1pt，缝就没了；图跟着撑大一点点，看不出来。
const TILE_OVERLAP_PT = 1;
// 散开点离画布边的最小距离。
const EDGE_MARGIN_PT = 8;
// 两段（窗口是时间轴份数，2 秒轴上 0.1 = 0.2 秒），跟碎片方案同一套时间：
// A 散开 0.20–0.65 秒起，每块飞 0.40 秒（FLY_WINDOW_A=0.20）、再缩没 0.20 秒
// （SHRINK_WINDOW_A=0.10），最晚 1.25 秒全消失；
// B 聚合 0.00–1.65 秒起（哥哥 2026-12-06 定：B 要拼得更早，刚一上滑 B 就开始拼了，
// 屏幕从头到尾都有东西），每块小粒子飞回来 0.20 秒（FLY_WINDOW_B=0.10）、
// 再长大 0.15 秒（GROW_WINDOW_B=0.075），最晚 2.00 秒收尾，正好卡在轴末尾。
// A 还没走完 B 就开始拼，两段交叠着换。
// 窗口只在本文件里本地定，别动 helpers.scrubWindow（0.075，那是开花/切块共用的）。
const SCATTER_START_SEC = 0.2;
const SCATTER_END_SEC = 0.65;
const GATHER_START_SEC = 0;
const GATHER_END_SEC = 1.65;
const FLY_WINDOW_A = 0.2;
const SHRINK_WINDOW_A = 0.1;
const FLY_WINDOW_B = 0.1;
const GROW_WINDOW_B = 0.075;
// B 飞回来时先只长到 0.25（小粒子），再长满 1。
const GATHER_MID_SCALE = 0.25;
// 变形时间轴一律叫 morphTimeline（主流程按这个 id 清上一轮、生成切换；
// 所有方案共用同一个 id，态里只认它）。
const TIMELINE_ID = "morphTimeline";

async function buildParticlesPlan(input: MorphInput, helpers: MorphHelpers): Promise<MorphPlan> {
  const { decodeToCanvas, canvasToBlob } = helpers;
  const { canvasWidth: CW, canvasHeight: CH, geometryFlipped } = input;
  const toModelY = (yTopDown: number) => (geometryFlipped === 0 ? CH - yTopDown : yTopDown);
  const toModelPt = (x: number, yTopDown: number) => ({ x, y: toModelY(yTopDown) });

  // 1) 解码两张图，整张放进 3 倍画布（contain，不裁头脚）：
  //    以前是 cover 铺满，图比画布瘦长时顶（头）和底（脚）会被裁掉——
  //    蜘蛛侠就是这么没头的。两张图用同一个缩放、都居中放，网格对得上，
  //    同一位置 A 飞散的同时 B 飞回来；再留一圈空（FIT_SCALE 0.85），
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

  // 2) 按 16×22 网格切粒子：块里有半个不透明像素就算有内容；两边都没内容的块跳过。
  const cellW = CW / COLS;
  const cellH = CH / ROWS;
  const hasContent = (img: ImageData, col: number, row: number): boolean => {
    const x0 = Math.floor(col * cellW * SCALE);
    const y0 = Math.floor(row * cellH * SCALE);
    const x1 = Math.min(W3, Math.ceil((col + 1) * cellW * SCALE));
    const y1 = Math.min(H3, Math.ceil((row + 1) * cellH * SCALE));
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
  for (let row = 0; row < ROWS; row++) {
    for (let col = 0; col < COLS; col++) {
      const hasA = hasContent(a.img, col, row);
      const hasB = hasContent(b.img, col, row);
      if (!hasA && !hasB) continue;
      // 块中心（画布 pt，y 从上往下）：s = x/W − y/H，左下先、右上后。
      const cx = (col + 0.5) * cellW;
      const cy = (row + 0.5) * cellH;
      cells.push({ col, row, hasA, hasB, s: cx / CW - cy / CH });
    }
  }
  if (!cells.length) throw new Error("两张图都是全透明的，切不出粒子来");
  const anyA = cells.some((c) => c.hasA);
  const anyB = cells.some((c) => c.hasB);
  if (!anyA) throw new Error("锁屏那张图是全透明的，换一张有内容的图试试");
  if (!anyB) throw new Error("解锁那张图是全透明的，换一张有内容的图试试");

  // 3) 散开点：随机方向漂 110–190pt；8 个方向都出界（贴边的块）就夹住，保底漂 5pt。
  const scatterPoint = (cx: number, cy: number): { x: number; y: number; dist: number } => {
    const dist = DRIFT_MIN_PT + Math.random() * (DRIFT_MAX_PT - DRIFT_MIN_PT);
    const baseAng = Math.random() * Math.PI * 2;
    for (let k = 0; k < 8; k++) {
      const ang = baseAng + (k * Math.PI) / 4;
      const sx = cx + dist * Math.cos(ang);
      const sy = cy + dist * Math.sin(ang);
      if (sx >= EDGE_MARGIN_PT && sx <= CW - EDGE_MARGIN_PT && sy >= EDGE_MARGIN_PT && sy <= CH - EDGE_MARGIN_PT) {
        return { x: sx, y: sy, dist };
      }
    }
    const sx = Math.min(Math.max(cx + dist * Math.cos(baseAng), EDGE_MARGIN_PT), CW - EDGE_MARGIN_PT);
    const sy = Math.min(Math.max(cy + dist * Math.sin(baseAng), EDGE_MARGIN_PT), CH - EDGE_MARGIN_PT);
    return { x: sx, y: sy, dist: Math.hypot(sx - cx, sy - cy) };
  };

  // 4) 起始时间：两段走，每段内部按 s 排名，换算成 keyTime（/2），严格递增
  //    （同一斜线上的块 s 相同，eps 错开，和切块版同一套做法）。
  const rankStarts = (group: Cell[], fromSec: number, toSec: number): number[] => {
    const sMin = Math.min(...group.map((c) => c.s));
    const sMax = Math.max(...group.map((c) => c.s));
    return group.map(
      (c) => (fromSec + (toSec - fromSec) * ((c.s - sMin) / Math.max(1e-9, sMax - sMin))) / helpers.timelineSeconds,
    );
  };
  const cellsA = cells.filter((c) => c.hasA);
  const cellsB = cells.filter((c) => c.hasB);
  const rawStarts = [
    ...rankStarts(cellsA, SCATTER_START_SEC, SCATTER_END_SEC),
    ...rankStarts(cellsB, GATHER_START_SEC, GATHER_END_SEC),
  ];
  const { startKt, firstStartSec, lastStartSec } = helpers.orderStarts(rawStarts);
  const startOfA = new Map<Cell, number>();
  const startOfB = new Map<Cell, number>();
  cellsA.forEach((c, i) => startOfA.set(c, startKt[i]));
  cellsB.forEach((c, i) => startOfB.set(c, startKt[cellsA.length + i]));

  // 5) 切块出 PNG（3 倍像素），建层：每块三层——外层容器只挂 translation.x（只管左右飞），
  //    中层容器只挂 translation.y（只管上下飞），内层图片只挂 scale（只管变）。
  //    每条 scrub 3 个关键帧、两个窗口
  //    （A：飞 0.20 + 缩 0.10；B：飞回 0.10 + 长大 0.075）。
  //    A：窗口 1 外层+中层飞出去（translation 0→差值，0.40 秒），窗口 2 内层缩到 0（0.20 秒）；
  //    B：窗口 1 外层+中层小粒子飞回来（translation 差值→0，0.20 秒）、内层长到 0.25，
  //    窗口 2 内层长满 1（0.15 秒）。
  //    注意：同一 keyPath 只写一条动画（3 个关键帧），别写两条——真机上同 keyPath
  //    两条动画会互相顶掉，锁屏态 B 的小粒子会露出来。中层容器的 position 是外层
  //    正中心（宽/2，高/2），内层图片的 position 是中层正中心，和 9996 测试包同一写法。
  const cropTile = async (src: HTMLCanvasElement, col: number, row: number): Promise<Blob> => {
    const x0 = Math.floor(col * cellW * SCALE);
    const y0 = Math.floor(row * cellH * SCALE);
    const w = Math.min(W3 - x0, Math.ceil(cellW * SCALE));
    const h = Math.min(H3 - y0, Math.ceil(cellH * SCALE));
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
  // 三关键帧 scrub：values [v0, v1, v2]，keyTimes [s, s+w1, s+w1+w2]。
  // w1、w2 是本文件的本地窗口（时间轴份数），不用 helpers.scrubWindow：
  // A 用飞 0.20 + 缩 0.10，B 用飞回 0.10 + 长大 0.075。
  // 窗口 1 只动 translation（飞）、窗口 2 只动缩放（缩/长），两段错开。
  const scrub3 = (keyPath: string, v0: number, v1: number, v2: number, start: number, w1: number, w2: number) => ({
    enabled: true,
    keyPath,
    values: [Math.round(v0 * 1000) / 1000, Math.round(v1 * 1000) / 1000, Math.round(v2 * 1000) / 1000],
    keyTimes: [
      Math.round(start * 1000000) / 1000000,
      Math.round((start + w1) * 1000000) / 1000000,
      Math.round((start + w1 + w2) * 1000000) / 1000000,
    ],
    durationSeconds: helpers.timelineSeconds,
    fillMode: "both",
    infinite: 0,
    repeatDurationSeconds: helpers.timelineSeconds,
    speed: 1,
    calculationMode: "linear",
  });
  let n = 0;
  for (const cell of cells) {
    // 块中心（画布 pt）与块尺寸（末行/末列可能窄一点，按实际尺寸算）
    const cxPt = (cell.col + 0.5) * cellW;
    const cyPt = (cell.row + 0.5) * cellH;
    const wPt = Math.min(cellW, CW - cell.col * cellW) + TILE_OVERLAP_PT;
    const hPt = Math.min(cellH, CH - cell.row * cellH) + TILE_OVERLAP_PT;
    const home = toModelPt(Math.round(cxPt * 1000) / 1000, Math.round(cyPt * 1000) / 1000);
    const scat = scatterPoint(cxPt, cyPt);
    const scatModel = toModelPt(Math.round(scat.x * 1000) / 1000, Math.round(scat.y * 1000) / 1000);
    // 位移差（模型坐标下散开点减家里）：translation 本来就是相对家里的偏移，
    // 锁屏态 0、散开后是这个差值；y 已经按 geometryFlipped 转过模型坐标再相减。
    const dx = Math.round((scatModel.x - home.x) * 1000) / 1000;
    const dy = Math.round((scatModel.y - home.y) * 1000) / 1000;
    const tileW = Math.round(wPt * 100) / 100;
    const tileH = Math.round(hPt * 100) / 100;
    // 内层图片的家：外层容器正中心（宽/2，高/2），和 9996 测试包同一写法。
    const innerHome = { x: Math.round((tileW / 2) * 100) / 100, y: Math.round((tileH / 2) * 100) / 100 };
    n++;
    if (cell.hasA) {
      const start = startOfA.get(cell)!;
      const filename = `morph-a-${n}.png`;
      assets.push({ filename, data: await cropTile(a.canvas, cell.col, cell.row) });
      // A 外层容器：只挂 translation.x，窗口 1 飞出去（translation 0→差值，0.40 秒），窗口 2 停在散开点。
      // A 中层容器：只挂 translation.y，窗口和外层同一套。
      // A 内层图片：只挂缩放，窗口 1 保持 1，窗口 2 在散开位置缩到 0（0.20 秒），一个不留。
      aTiles.push({
        id: `morphA${n}`,
        name: `粒子A${n}`,
        type: "basic",
        position: { ...home },
        zPosition: 0,
        size: { w: tileW, h: tileH },
        rotation: 0,
        rotationX: 0,
        rotationY: 0,
        cornerRadius: 0,
        opacity: 1,
        visible: true,
        speed: 1,
        geometryFlipped: 0,
        animations: [
          scrub3("transform.translation.x", 0, dx, dx, start, FLY_WINDOW_A, SHRINK_WINDOW_A),
        ],
        children: [
          {
            id: `morphA${n}Mid`,
            name: `粒子A${n}中`,
            type: "basic",
            position: { ...innerHome },
            zPosition: 0,
            size: { w: tileW, h: tileH },
            rotation: 0,
            rotationX: 0,
            rotationY: 0,
            cornerRadius: 0,
            opacity: 1,
            visible: true,
            speed: 1,
            geometryFlipped: 0,
            animations: [
              scrub3("transform.translation.y", 0, dy, dy, start, FLY_WINDOW_A, SHRINK_WINDOW_A),
            ],
            children: [
          {
            id: `morphA${n}Img`,
            name: `粒子A${n}图`,
            type: "image",
            src: filename,
            position: { ...innerHome },
            zPosition: 0,
            size: { w: tileW, h: tileH },
            rotation: 0,
            rotationX: 0,
            rotationY: 0,
            cornerRadius: 0,
            opacity: 1,
            visible: true,
            speed: 1,
            geometryFlipped: 0,
            animations: [
              scrub3("transform.scale", 1, 1, 0, start, FLY_WINDOW_A, SHRINK_WINDOW_A),
            ],
          } as AnyLayer,
            ],
          } as AnyLayer,
        ],
      } as AnyLayer);
    }
    if (cell.hasB) {
      const start = startOfB.get(cell)!;
      const filename = `morph-b-${n}.png`;
      assets.push({ filename, data: await cropTile(b.canvas, cell.col, cell.row) });
      // B 外层容器：只挂 translation.x，窗口 1 小粒子飞回来（translation 差值→0，0.20 秒），窗口 2 停在家里。
      // B 中层容器：只挂 translation.y，窗口和外层同一套。
      // B 内层图片：只挂缩放，窗口 1 长到 0.25，窗口 2 长满 1（0.15 秒），拼成人。
      // 锁屏态缩放 0，一个不露。
      bTiles.push({
        id: `morphB${n}`,
        name: `粒子B${n}`,
        type: "basic",
        position: { ...home },
        zPosition: 0,
        size: { w: tileW, h: tileH },
        rotation: 0,
        rotationX: 0,
        rotationY: 0,
        cornerRadius: 0,
        opacity: 1,
        visible: true,
        speed: 1,
        geometryFlipped: 0,
        animations: [
          scrub3("transform.translation.x", dx, 0, 0, start, FLY_WINDOW_B, GROW_WINDOW_B),
        ],
        children: [
          {
            id: `morphB${n}Mid`,
            name: `粒子B${n}中`,
            type: "basic",
            position: { ...innerHome },
            zPosition: 0,
            size: { w: tileW, h: tileH },
            rotation: 0,
            rotationX: 0,
            rotationY: 0,
            cornerRadius: 0,
            opacity: 1,
            visible: true,
            speed: 1,
            geometryFlipped: 0,
            animations: [
              scrub3("transform.translation.y", dy, 0, 0, start, FLY_WINDOW_B, GROW_WINDOW_B),
            ],
            children: [
          {
            id: `morphB${n}Img`,
            name: `粒子B${n}图`,
            type: "image",
            src: filename,
            position: { ...innerHome },
            zPosition: 0,
            size: { w: tileW, h: tileH },
            rotation: 0,
            rotationX: 0,
            rotationY: 0,
            cornerRadius: 0,
            opacity: 1,
            visible: true,
            speed: 1,
            geometryFlipped: 0,
            animations: [
              scrub3("transform.scale", 0, GATHER_MID_SCALE, 1, start, FLY_WINDOW_B, GROW_WINDOW_B),
            ],
          } as AnyLayer,
            ],
          } as AnyLayer,
        ],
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

  // 6) 态（只写时间轴 timeOffset；各块不写任何值，靠缩放 + 位移 scrub + fillMode 留住）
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

export const particlesScheme: MorphScheme = {
  id: "particles",
  label: "粒子重组",
  description: "两张图切小粒子，锁屏飞散、解锁聚成人。",
  build: buildParticlesPlan,
};
