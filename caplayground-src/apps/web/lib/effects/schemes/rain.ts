// 雨滴特效（检查器「特效」第一个）：玻璃上的雨，照目录里「伦敦雨夜」那个包的做法。
// 伦敦雨夜的结构（实测，描述符 8FC1C97D…，Foreground 的 .ca 里）：
//   24 颗水珠（12 条路径 × 每条跑两遍，错开时间）：
//   FlowDrop 水珠本体：一张透镜图（glass-flow-lens.png），小小一颗，
//   从上往下滑约 260pt、边滑边往旁边漂、边滑边拉长一点（scale.y 1.06–1.13）、
//   淡入淡出，10 秒一趟、循环不停。
//   湿痕不要了（2026-12-09 用户让去掉）：原包水珠滑过会留一道湿痕
//   （wet-flow-trace-0..11.png），看着像玻璃上的划痕，用户不要，只留水珠。
// 图是伦敦雨夜原包的透镜图，以 base64 嵌进 rain-images.ts（生成脚本
// ~/workspace/rain-ref/gen-rain-images.py），运行时解回 Blob 存进共享 assets/，
// 不走网络、不读文件、不新加图片文件。
// 水珠放 Floating 画布（雨打在屏幕玻璃上的样子，压在锁屏时钟前面）；
// 锁定态就看得见，解锁态也还在（锁屏/桌面开关在态覆盖里，默认两个都开）。
// 铺满范围：默认全屏。想只下左半边，把下面 SCOPE 改成 "left" 就行（一行）。
// 关键：雨是循环的环境动画，不是解锁过渡——每颗水珠挂 position.y + position.x +
// transform.scale + opacity 四条循环动画（infinite=1、beginTime 错开），
// 导出时写 repeatCount="inf"，真机上一直下。
// 坐标一律先算画布 pt（y 从上往下），最后按项目 geometryFlipped 转模型坐标
//（0 = y 朝上，转一次；1 = y 朝下，原样），和粒子版同一套做法。
// 注意：这个文件 import 了 rain-images.ts（数据模块，打包时一起编进去）；
// 运行时导入的特效文件（.js）不要照这个样子 import 别的模块，只认内置这一种。
// 另：编辑器序列化不支持 transform.scale.y（只认 transform.scale /
// transform.scale.xy），所以水珠拉长用统一缩放（整体微微涨大）代替纵向拉长。
import type { AnyLayer, CAStateOverride } from "../../ca/types";
import type { EffectInput, EffectPlan, EffectScheme } from "../types";
import type { EffectHelpers } from "../helpers";
import { RAIN_IMAGES } from "./rain-images";

// 雨铺满的范围：'full' 全屏；改成 'left' 只下左半边。
const SCOPE: "full" | "left" = "full";
// 12 条路径 × 每条跑两遍 = 24 颗水珠，和伦敦雨夜一样（湿痕已去掉）。
const PATH_COUNT = 12;
const RUNS_PER_PATH = 2;
// 水珠一趟的时间（秒）：照伦敦雨夜固定 10 秒，错开靠 timeOffset 相位。
const DURATION_MIN_SEC = 10;
const DURATION_MAX_SEC = 10;
// 错开：每对晚 0–9 秒开始，雨一直不断档（伦敦雨夜 timeOffset 0.4–8.9）。
const STAGGER_MAX_SEC = 9;
// 水珠本体基准尺寸（伦敦雨夜 FlowDrop 约 11×15pt，按画布宽等比放）。
const DROP_W_PT = 11;
const DROP_H_PT = 15;
// 水珠一趟往下滑的距离（伦敦雨夜约 258pt ≈ 画布高的 0.306）。
const SLIDE_FRACTION = 0.306;

const ROOT_ID = "fx-rain";

// base64 解回 Blob（rain-images.ts 里是 PNG 的 base64）。
function b64ToBlob(b64: string): Blob {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type: "image/png" });
}

// 水珠下滑的节奏（一顿一顿往下滑，不是匀速）：
// 停 0–0.12 → 滑 0.12–0.24 → 停 0.24–0.42 → 滑 0.42–0.54 → 停 0.54–0.72 → 滑 0.72–1。
const SLIDE_KEY_TIMES = [0, 0.12, 0.24, 0.42, 0.54, 0.72, 1];
const SLIDE_FRACTIONS = [0, 0, 1 / 3, 1 / 3, 2 / 3, 2 / 3, 1];

async function buildRainPlan(input: EffectInput, _helpers: EffectHelpers): Promise<EffectPlan> {
  void _helpers;
  const { canvasWidth: CW, canvasHeight: CH, geometryFlipped } = input;
  const toModelY = (yTopDown: number) => (geometryFlipped === 0 ? CH - yTopDown : yTopDown);
  const r1 = (n: number) => Math.round(n * 10) / 10;
  const r3 = (n: number) => Math.round(n * 1000) / 1000;

  // 1) 透镜图存进共享 assets/（伦敦雨夜原图，只留水珠本体这一张）。
  const assets: Array<{ filename: string; data: Blob }> = [
    { filename: "fx-rain-lens.png", data: b64ToBlob(RAIN_IMAGES["lens"].b64) },
  ];

  // 2) 12 条路径，每条跑两遍：24 颗水珠（透镜图），没有湿痕。
  const s = CW / 390; // 尺寸按画布宽等比放（基准是 390 宽的伦敦雨夜）。
  const xMax = SCOPE === "left" ? CW / 2 : CW;
  const children: AnyLayer[] = [];
  let durMin = DURATION_MAX_SEC;
  let durMax = DURATION_MIN_SEC;
  let pairIndex = 0;
  for (let p = 0; p < PATH_COUNT; p++) {
    // 这条路径的几何：起点 x、往下滑多远、漂多远、跑一趟几秒（两遍共用，只错开开始时间）。
    const startX = r1(24 + Math.random() * Math.max(1, xMax - 48));
    const startY = r1(12 + Math.random() * CH * 0.4);
    const slide = Math.round(CH * SLIDE_FRACTION);
    const endY = Math.min(startY + slide, CH + 30);
    const realSlide = endY - startY;
    // 漂：往旁边漂多远（30–120pt）。
    const drift = Math.round(30 + Math.random() * 90);
    const duration = r3(DURATION_MIN_SEC + Math.random() * (DURATION_MAX_SEC - DURATION_MIN_SEC));
    durMin = Math.min(durMin, duration);
    durMax = Math.max(durMax, duration);
    const baseBegin = Math.round(Math.random() * STAGGER_MAX_SEC * 100) / 100;
    const dropScale = 0.75 + Math.random() * 0.5;
    for (let run = 0; run < RUNS_PER_PATH; run++) {
      pairIndex++;
      const begin = Math.round(((run === 0 ? baseBegin : baseBegin + 5) % 10) * 100) / 100;
      const scale = run === 0 ? dropScale : dropScale * 0.78; // 第二遍小一圈（伦敦雨夜同路两遍就是一大一小）
      const dropW = r1(DROP_W_PT * s * scale);
      const dropH = r1(DROP_H_PT * s * scale);
      const yVals = SLIDE_FRACTIONS.map((f) => toModelY(startY + realSlide * f));
      const xVals = SLIDE_FRACTIONS.map((f) => r1(startX + drift * f));
      const loopAnim = (keyPath: string, values: number[], keyTimes: number[]) => ({
        enabled: true,
        keyPath,
        values: values.map((n) => r3(n)),
        keyTimes,
        durationSeconds: duration,
        fillMode: "both",
        infinite: 1 as const,
        speed: 1,
        calculationMode: "linear" as const,
        beginTimeSeconds: begin,
      });
      // 水珠：透镜图，一顿一顿往下滑、边滑边漂、边滑边微微涨大、淡入淡出。
      children.push({
        id: `fxRainDrop${pairIndex}`,
        name: `水珠${pairIndex}`,
        type: "image",
        src: "fx-rain-lens.png",
        position: { x: startX, y: toModelY(startY) },
        zPosition: 0,
        size: { w: dropW, h: dropH },
        rotation: 0,
        rotationX: 0,
        rotationY: 0,
        cornerRadius: 0,
        // 模型透明度照伦敦写 1（伦敦水珠不写 opacity、默认 1），淡入淡出靠动画。
        opacity: 1,
        visible: true,
        speed: 1,
        geometryFlipped: 0,
        animations: [
          // 往旁边漂：跟下滑同一节奏（停的时候也不漂）。顺序照伦敦 animation0/1/2/3。
          loopAnim("position.x", xVals, SLIDE_KEY_TIMES),
          // 往下滑：一顿一顿的（停-滑-停-滑-停-滑），不是匀速。
          loopAnim("position.y", yVals, SLIDE_KEY_TIMES),
          // 微微涨大：边滑边攒水、快到底最大（纵向拉长编辑器写不了，用整体缩放代替）。
          loopAnim("transform.scale", [1, 1.08, 1.12, 1.07, 1], [0, 0.3, 0.55, 0.8, 1]),
          // 淡入淡出：刚出现和快滑到底时都是透明的，中间最清楚。
          loopAnim("opacity", [0, 0.9, 0.9, 0], [0, 0.05, 0.85, 1]),
        ],
      } as AnyLayer);
    }
  }

  // 3) 根图层：水珠都挂在它下面；锁屏/桌面开关只改它一个 opacity。
  const rainRoot: AnyLayer = {
    id: ROOT_ID,
    name: "雨滴",
    type: "basic",
    position: { x: CW / 2, y: CH / 2 },
    zPosition: 0,
    size: { w: CW, h: CH },
    rotation: 0,
    rotationX: 0,
    rotationY: 0,
    cornerRadius: 0,
    // 根图层模型透明度照伦敦写 0，锁屏/桌面开关在态覆盖里写 1 放行。
    opacity: 0,
    visible: true,
    speed: 1,
    geometryFlipped: 0,
    children,
  } as AnyLayer;

  // 4) 态（只写根图层 opacity；默认两个开关都开，三态都是 1。
  //    锁屏开关只改 Locked/Sleep，桌面开关只改 Unlock，主流程按开关重写这里）。
  const floatingOverrides: Record<string, CAStateOverride[]> = {
    Locked: [{ targetId: ROOT_ID, keyPath: "opacity", value: 1 }],
    Unlock: [{ targetId: ROOT_ID, keyPath: "opacity", value: 1 }],
    Sleep: [{ targetId: ROOT_ID, keyPath: "opacity", value: 1 }],
  };

  return {
    rootId: ROOT_ID,
    assets,
    floatingLayers: [rainRoot],
    floatingOverrides,
    stats: {
      dropletCount: children.length,
      fallSecondsMin: durMin,
      fallSecondsMax: durMax,
    },
  };
}

export const rainScheme: EffectScheme = {
  id: "rain",
  label: "玻璃雨滴",
  description: "水珠贴在玻璃上往下滑、边滑边拉长，循环不停，锁屏上就看得见。",
  build: buildRainPlan,
};
