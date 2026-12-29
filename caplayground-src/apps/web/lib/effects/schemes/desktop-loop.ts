// 桌面循环层（检查器「特效」里四件）：飘雪、粒子、呼吸光、光环。
// 做法来历：桌面（Unlock）不能循环播视频，锁屏靠视频/整图动，桌面就靠
// 这一层图层自己循环动——每件都是普通图层挂 infinite=1 的循环动画，
// 导出走环境循环那套写法（animationN、values 在 keyTimes 前、密集烘焙 181、
// beginTimeSeconds 导出转 timeOffset 错相），和雨滴同一条已验通的路。
// 三态：锁屏（Locked）和桌面（Unlock）都动，休眠（Sleep）隐藏——
// 根图层 opacity 覆盖由主流程按 desktopLoop 标记写（见 lib/effects/progress.ts）。
// 位置一律先算画布坐标（y 从上往下），最后按 geometryFlipped 转模型坐标，
// 和雨滴同一套。随机用固定种子：同一画布每次加出来长一样，不会越加越乱。
import type { AnyLayer, CAStateOverride } from "../../ca/types";
import type { EffectInput, EffectPlan, EffectScheme } from "../types";
import type { EffectHelpers } from "../helpers";
import { DESKTOP_DOT_PNG_B64, DESKTOP_RING_PNG_B64 } from "./desktop-loop-images";

function b64ToBlob(b64: string): Blob {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type: "image/png" });
}

// 固定种子随机（mulberry32）：错相/位置每次生成一致，探针也能复现。
function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type Ctx = {
  CW: number; CH: number;
  toModelY: (yTopDown: number) => number;
  s: number; // 元素大小倍率：手机 1，iPad 略放大但不夸张
};

function makeCtx(input: EffectInput): Ctx {
  const CW = input.canvasWidth;
  const CH = input.canvasHeight;
  return {
    CW, CH,
    toModelY: (y) => (input.geometryFlipped === 0 ? CH - y : y),
    s: Math.max(0.8, Math.min(1.6, Math.min(CW, CH) / 390)),
  };
}

const r1 = (n: number) => Math.round(n * 10) / 10;
const r3 = (n: number) => Math.round(n * 1000) / 1000;

// 一条循环动画：infinite=1 + beginTimeSeconds 错相，导出转 timeOffset。
function loopAnim(keyPath: string, values: number[], keyTimes: number[], duration: number, begin: number) {
  return {
    enabled: true,
    keyPath,
    values: values.map(r3),
    keyTimes,
    durationSeconds: r3(duration),
    fillMode: "both",
    infinite: 1 as const,
    speed: 1,
    calculationMode: "linear" as const,
    beginTimeSeconds: r3(begin),
  };
}

function dotLayer(
  ctx: Ctx, id: string, name: string, src: string,
  x: number, yTopDown: number, w: number, h: number,
  animations: ReturnType<typeof loopAnim>[],
): AnyLayer {
  return {
    id, name, type: "image", src,
    position: { x: r1(x), y: r1(ctx.toModelY(yTopDown)) },
    zPosition: 0,
    size: { w: r1(w), h: r1(h) },
    rotation: 0, rotationX: 0, rotationY: 0, cornerRadius: 0,
    // 模型透明度写 1，淡入淡出靠动画（和雨滴水珠同一写法）。
    opacity: 1, visible: true, speed: 1, geometryFlipped: 0,
    animations,
  } as AnyLayer;
}

function planFor(
  ctx: Ctx, rootId: string, rootName: string,
  assets: Array<{ filename: string; data: Blob }>,
  children: AnyLayer[],
): EffectPlan {
  const root: AnyLayer = {
    id: rootId, name: rootName, type: "basic",
    position: { x: ctx.CW / 2, y: ctx.CH / 2 },
    zPosition: 0, size: { w: ctx.CW, h: ctx.CH },
    rotation: 0, rotationX: 0, rotationY: 0, cornerRadius: 0,
    // 根模型透明度写 0，锁屏/桌面开关在态覆盖里写 1 放行，休眠写 0。
    opacity: 0, visible: true, speed: 1, geometryFlipped: 0,
    children,
  } as AnyLayer;
  const floatingOverrides: Record<string, CAStateOverride[]> = {
    Locked: [{ targetId: rootId, keyPath: "opacity", value: 1 }],
    Unlock: [{ targetId: rootId, keyPath: "opacity", value: 1 }],
    Sleep: [{ targetId: rootId, keyPath: "opacity", value: 0 }],
  };
  return {
    rootId, assets, floatingLayers: [root], floatingOverrides,
    stats: { dropletCount: children.length, fallSecondsMin: 0, fallSecondsMax: 0 },
  };
}

// 飘雪：雪花从上往下落、左右轻晃、淡入淡出，每片时长和错相都不一样。
async function buildSnow(input: EffectInput, _h: EffectHelpers): Promise<EffectPlan> {
  void _h;
  const ctx = makeCtx(input);
  const rand = rng(20261229);
  const COUNT = 36;
  const children: AnyLayer[] = [];
  for (let i = 0; i < COUNT; i++) {
    const size = (5 + rand() * 11) * ctx.s;
    const x = rand() * ctx.CW;
    const sway = (14 + rand() * 30) * ctx.s * (rand() > 0.5 ? 1 : -1);
    const duration = 7 + rand() * 6;
    const begin = rand() * duration;
    const peak = 0.55 + rand() * 0.45;
    children.push(dotLayer(ctx, `fxSnow${i + 1}`, `雪花${i + 1}`, "fx-desktop-dot.png",
      x, -24, size, size, [
        loopAnim("position.x", [x, x + sway, x - sway * 0.6, x + sway * 0.4, x], [0, 0.3, 0.55, 0.8, 1], duration, begin),
        loopAnim("position.y", [ctx.toModelY(-24), ctx.toModelY(ctx.CH + 24)], [0, 1], duration, begin),
        loopAnim("transform.scale", [0.85, 1.1, 0.95, 1], [0, 0.35, 0.7, 1], duration, begin),
        loopAnim("opacity", [0, peak, peak, 0], [0, 0.08, 0.88, 1], duration, begin),
      ]));
  }
  return planFor(ctx, "fx-desktop-snow", "桌面飘雪",
    [{ filename: "fx-desktop-dot.png", data: b64ToBlob(DESKTOP_DOT_PNG_B64) }], children);
}

// 粒子：小光点慢慢往上飘、闪烁，错相让桌面一直有星星点点的动静。
async function buildParticles(input: EffectInput, _h: EffectHelpers): Promise<EffectPlan> {
  void _h;
  const ctx = makeCtx(input);
  const rand = rng(20261230);
  const COUNT = 28;
  const children: AnyLayer[] = [];
  for (let i = 0; i < COUNT; i++) {
    const size = (4 + rand() * 9) * ctx.s;
    const x = rand() * ctx.CW;
    const y = ctx.CH * (0.15 + rand() * 0.85);
    const rise = (60 + rand() * 140) * ctx.s;
    const sway = (10 + rand() * 26) * ctx.s * (rand() > 0.5 ? 1 : -1);
    const duration = 5 + rand() * 5;
    const begin = rand() * duration;
    const peak = 0.5 + rand() * 0.5;
    children.push(dotLayer(ctx, `fxParticle${i + 1}`, `粒子${i + 1}`, "fx-desktop-dot.png",
      x, y, size, size, [
        loopAnim("position.x", [x, x + sway, x], [0, 0.5, 1], duration, begin),
        loopAnim("position.y", [ctx.toModelY(y), ctx.toModelY(y - rise)], [0, 1], duration, begin),
        loopAnim("transform.scale", [0.7, 1.25, 0.7], [0, 0.5, 1], duration, begin),
        loopAnim("opacity", [0, peak, peak * 0.35, peak, 0], [0, 0.2, 0.5, 0.8, 1], duration, begin),
      ]));
  }
  return planFor(ctx, "fx-desktop-particles", "桌面粒子",
    [{ filename: "fx-desktop-dot.png", data: b64ToBlob(DESKTOP_DOT_PNG_B64) }], children);
}

// 呼吸光：一团柔光在画面上半部慢慢涨缩、明暗呼吸，配两颗错相小光点。
async function buildBreathing(input: EffectInput, _h: EffectHelpers): Promise<EffectPlan> {
  void _h;
  const ctx = makeCtx(input);
  const cx = ctx.CW / 2;
  const cy = ctx.CH * 0.38;
  const glowW = Math.min(ctx.CW, ctx.CH) * 1.15;
  const children: AnyLayer[] = [
    dotLayer(ctx, "fxBreathGlow", "呼吸光", "fx-desktop-dot.png", cx, cy, glowW, glowW, [
      loopAnim("position.x", [cx, cx], [0, 1], 4.6, 0),
      loopAnim("position.y", [ctx.toModelY(cy), ctx.toModelY(cy - 10 * ctx.s), ctx.toModelY(cy)], [0, 0.5, 1], 4.6, 0),
      loopAnim("transform.scale", [1, 1.13, 1], [0, 0.5, 1], 4.6, 0),
      loopAnim("opacity", [0.32, 0.6, 0.32], [0, 0.5, 1], 4.6, 0),
    ]),
  ];
  const rand = rng(20261231);
  for (let i = 0; i < 6; i++) {
    const size = (6 + rand() * 8) * ctx.s;
    const x = ctx.CW * (0.15 + rand() * 0.7);
    const y = ctx.CH * (0.2 + rand() * 0.55);
    const duration = 3.6 + rand() * 2.4;
    children.push(dotLayer(ctx, `fxBreathDot${i + 1}`, `呼吸光点${i + 1}`, "fx-desktop-dot.png",
      x, y, size, size, [
        loopAnim("position.x", [x, x], [0, 1], duration, rand() * duration),
        loopAnim("position.y", [ctx.toModelY(y), ctx.toModelY(y - 16 * ctx.s), ctx.toModelY(y)], [0, 0.5, 1], duration, rand() * duration),
        loopAnim("transform.scale", [0.8, 1.3, 0.8], [0, 0.5, 1], duration, rand() * duration),
        loopAnim("opacity", [0.15, 0.85, 0.15], [0, 0.5, 1], duration, rand() * duration),
      ]));
  }
  return planFor(ctx, "fx-desktop-breathing", "桌面呼吸光",
    [{ filename: "fx-desktop-dot.png", data: b64ToBlob(DESKTOP_DOT_PNG_B64) }], children);
}

// 光环：虚线环慢慢转、轻轻呼吸涨缩，里圈反着转，错相半圈。
async function buildHalo(input: EffectInput, _h: EffectHelpers): Promise<EffectPlan> {
  void _h;
  const ctx = makeCtx(input);
  const cx = ctx.CW / 2;
  const cy = ctx.CH * 0.36;
  const outer = Math.min(ctx.CW, ctx.CH) * 0.72;
  const inner = outer * 0.68;
  const children: AnyLayer[] = [
    dotLayer(ctx, "fxHaloOuter", "光环外圈", "fx-desktop-ring.png", cx, cy, outer, outer, [
      loopAnim("transform.rotation.z", [0, 360], [0, 1], 28, 0),
      loopAnim("transform.scale", [1, 1.05, 1], [0, 0.5, 1], 5.2, 0),
      loopAnim("opacity", [0.75, 1, 0.75], [0, 0.5, 1], 5.2, 0),
    ]),
    dotLayer(ctx, "fxHaloInner", "光环内圈", "fx-desktop-ring.png", cx, cy, inner, inner, [
      loopAnim("transform.rotation.z", [360, 0], [0, 1], 20, 5),
      loopAnim("transform.scale", [1.04, 0.98, 1.04], [0, 0.5, 1], 4.4, 2.2),
      loopAnim("opacity", [0.55, 0.9, 0.55], [0, 0.5, 1], 4.4, 2.2),
    ]),
    dotLayer(ctx, "fxHaloGlow", "光环柔光", "fx-desktop-dot.png", cx, cy, outer * 1.25, outer * 1.25, [
      loopAnim("transform.scale", [1, 1.1, 1], [0, 0.5, 1], 5.2, 1.3),
      loopAnim("opacity", [0.28, 0.5, 0.28], [0, 0.5, 1], 5.2, 1.3),
    ]),
  ];
  return planFor(ctx, "fx-desktop-halo", "桌面光环",
    [
      { filename: "fx-desktop-ring.png", data: b64ToBlob(DESKTOP_RING_PNG_B64) },
      { filename: "fx-desktop-dot.png", data: b64ToBlob(DESKTOP_DOT_PNG_B64) },
    ], children);
}

export const desktopSnowScheme: EffectScheme = {
  id: "desktop-snow", label: "桌面飘雪",
  description: "雪花一直飘，锁屏和桌面都动，休眠时隐藏。桌面不能播视频时靠它动。",
  desktopLoop: true, build: buildSnow,
};
export const desktopParticlesScheme: EffectScheme = {
  id: "desktop-particles", label: "桌面粒子",
  description: "小光点往上飘、闪烁，锁屏和桌面都动，休眠时隐藏。",
  desktopLoop: true, build: buildParticles,
};
export const desktopBreathingScheme: EffectScheme = {
  id: "desktop-breathing", label: "桌面呼吸光",
  description: "一团柔光慢慢呼吸涨缩，锁屏和桌面都动，休眠时隐藏。",
  desktopLoop: true, build: buildBreathing,
};
export const desktopHaloScheme: EffectScheme = {
  id: "desktop-halo", label: "桌面光环",
  description: "虚线光环慢慢转、轻轻呼吸，锁屏和桌面都动，休眠时隐藏。",
  desktopLoop: true, build: buildHalo,
};
