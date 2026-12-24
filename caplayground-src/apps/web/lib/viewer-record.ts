// 查看器预览视频录制：把壁纸锁屏动画录成 MP4。
// 目录规格：540 宽（按壁纸比例算高）、H.264、无音频、约 1.5Mbps、30fps，体积小。
// 不上 60fps：WKWebView 里 MediaRecorder 录高帧率容易掉帧，
// 540 宽 30fps 与目录预览一致。图标/时钟/UI 都是矢量绘制，按画布分辨率缩放，不糊。
// 交互节奏（和屏幕播放同一套）：锁屏等 1 秒 → 1 秒上滑解锁 → 桌面等着，
// 整个过程长一点、明显一点。
// 录制分两种：自动录满 4 秒就停；手动点开始、再点停止（最多 30 秒）。
// 做法：用 2D canvas 按帧画出图层（背景 + 浮动层），再叠锁屏时钟，
// 陀螺仪视差用正弦波模拟一个左右晃动的倾斜，录下来就是壁纸的交互效果。
// 交互不只是视差：上滑解锁时壁纸会从 Locked 状态切到 Unlock 状态（换场景、换图、
// 移位置、改大小），录的时候要跟着解锁进度在两个状态之间插值，录出来才是
// “锁屏 → 上滑 → 解锁换场景”的完整过程；只画锁屏那一套图层，解锁时场景不会变，
// 录出来就是一张静态图加时钟淡出。

import { nsLoadBytesIfExists } from "@/lib/native-storage";
import type { AnyLayer, Animation } from "@/lib/ca/types";
import { applyOverrides } from "@/components/editor/canvas-preview/utils/layerApplication";
import { interpolateLayers } from "@/lib/editor/layer-utils";
import { findTransition, transitionDuration, applyTransitionAt } from "@/lib/viewer-transition";
import { viewerLiveState } from "@/lib/viewer-live-state";
import { HOME_DOCK_ICONS, homeScreenLayout, clamp01, type HomeIconDef } from "@/lib/home-screen";
import { docHasDepthGyro } from "@/lib/project-json";
import { GLASS_STOPS, rgbaOf, clockStyleById, clockDateString } from "@/lib/clock-glass";
// 玻璃字画法和屏幕预览同一套：字身低不透明透壁纸、边缘一圈亮高光、
// 上沿镜面亮、下沿回光。真折射在 WKWebView 里做不了，分层叠出来。

// 关键帧动画求值：图层在 .ca 里可以带 CAKeyframeAnimation（位置飘、透明度闪、旋转等，
// 比如佛像壁纸的火焰、云），真机锁屏上这些是一直在动的。
// 录制之前只画了状态插值（Locked→Unlock 换场景），动画那部分没算，
// 所以录出来解锁完就定住了、浮动层后边全是静帧。
// 这里按录制时间 t 把每层的动画值算出来、覆盖到图层属性上，
// 和 CA 一样：动画播的时候覆盖掉图层本身的值（包括状态插值算出来的值）。
// 动画值和图层模型同一单位：位置是设计坐标、旋转是角度、透明度 0-1，不用换算。
function easeTiming(p: number, fn: string): number {
  switch (fn) {
    case 'easeIn': return p * p;
    case 'easeOut': return 1 - (1 - p) * (1 - p);
    case 'easeInEaseOut': return p < 0.5 ? 2 * p * p : 1 - Math.pow(-2 * p + 2, 2) / 2;
    default: return p;
  }
}

function lerpAnimationValue(a: unknown, b: unknown, p: number): unknown {
  if (typeof a === 'number' && typeof b === 'number') return a + (b - a) * p;
  if (a && typeof a === 'object' && b && typeof b === 'object') {
    const ao = a as Record<string, number>;
    const bo = b as Record<string, number>;
    if ('x' in ao && 'y' in ao && 'x' in bo && 'y' in bo) {
      return { x: ao.x + (bo.x - ao.x) * p, y: ao.y + (bo.y - ao.y) * p };
    }
    if ('w' in ao && 'h' in ao && 'w' in bo && 'h' in bo) {
      return { w: ao.w + (bo.w - ao.w) * p, h: ao.h + (bo.h - ao.h) * p };
    }
  }
  // 颜色这类插不了的，取靠近的那个
  return p < 0.5 ? a : b;
}

// 一条动画在时刻 t 的值。u 是 0-1 的周期内进度。
// beginTime：在父图层时间里开始的那一刻（秒）。t 还没到 beginTime 时，
// fillMode 是 both/backwards 就显示首帧，否则动画还没生效、返回 undefined
//（调用方不改图层值，显示基准值）。有的包用它错开动画；
// 9138 的花苞是用 keyTimes 错开的，beginTime 都是 0。
function animationValueAt(anim: Animation, t: number): unknown {
  const values = anim.values ?? [];
  if (values.length === 0) return undefined;
  if (values.length === 1) return values[0];
  const begin = anim.beginTimeSeconds ?? 0;
  if (t < begin) {
    const fm = anim.fillMode ?? '';
    return fm === 'both' || fm === 'backwards' ? values[0] : undefined;
  }
  const duration = anim.durationSeconds && anim.durationSeconds > 0 ? anim.durationSeconds : 1;
  const speed = anim.speed && anim.speed > 0 ? anim.speed : 1;
  const scaledT = (t - begin) * speed;
  let u: number;
  if (anim.infinite) {
    if (anim.autoreverses) {
      const period = duration * 2;
      const ct = scaledT % period;
      u = ct < duration ? ct / duration : 1 - (ct - duration) / duration;
    } else {
      u = (scaledT % duration) / duration;
    }
  } else if (anim.repeatDurationSeconds && anim.repeatDurationSeconds > 0) {
    const total = anim.repeatDurationSeconds;
    if (scaledT >= total) return values[values.length - 1];
    if (anim.autoreverses) {
      const period = duration * 2;
      const ct = scaledT % period;
      u = ct < duration ? ct / duration : 1 - (ct - duration) / duration;
    } else {
      u = (scaledT % duration) / duration;
    }
  } else {
    if (scaledT >= duration) return values[values.length - 1];
    u = scaledT / duration;
  }
  // keyTimes：有就按它分段，没有就均分
  const keyTimes = anim.keyTimes ?? [];
  const times: number[] =
    keyTimes.length === values.length && values.length > 1
      ? keyTimes
      : values.map((_, i) => i / (values.length - 1));
  if (u <= times[0]) return values[0];
  if (u >= times[times.length - 1]) return values[values.length - 1];
  let seg = 0;
  for (let i = 0; i < times.length - 1; i++) {
    if (u >= times[i] && u <= times[i + 1]) { seg = i; break; }
  }
  const t0 = times[seg];
  const t1 = times[seg + 1];
  const span = t1 - t0;
  let p = span > 0 ? (u - t0) / span : 0;
  p = Math.min(Math.max(p, 0), 1);
  p = easeTiming(p, anim.timingFunction ?? 'linear');
  if (anim.calculationMode === 'discrete') return values[seg];
  return lerpAnimationValue(values[seg], values[seg + 1], p);
}

function applyAnimationsToLayer(layer: AnyLayer, t: number): AnyLayer {
  let out: AnyLayer = layer;
  if (layer.children?.length) {
    // 子树的时间：这层自己定了 timeOffset（秒）就按它定格（scrub 冻结），
    // 比如开花时间轴 timeOffset=0 时，底下所有花苞都按时间 0 算，不跟视频时间走；
    // 没定就继承传进来的时间。自己的动画按传进来的 t 算（父图层的时间）。
    const childT = (layer as any).timeOffset !== undefined ? (layer as any).timeOffset : t;
    const newChildren = layer.children.map((c) => applyAnimationsToLayer(c, childT));
    if (newChildren.some((c, i) => c !== layer.children![i])) {
      out = { ...out, children: newChildren };
    }
  }
  const animations = (out.animations ?? []).filter((a) => a.enabled !== false);
  if (animations.length === 0) return out;
  let next: any = out;
  let changed = false;
  const setProp = (patch: Record<string, unknown>) => {
    if (!changed) { next = { ...out }; changed = true; }
    Object.assign(next, patch);
  };
  for (const anim of animations) {
    const v = animationValueAt(anim, t);
    if (v === undefined) continue;
    switch (anim.keyPath) {
      case 'position.x': {
        if (typeof v === 'number') {
          const pos = { ...(next.position ?? { x: 0, y: 0 }) };
          if (pos.x !== v) { pos.x = v; setProp({ position: pos }); }
        }
        break;
      }
      case 'position.y': {
        if (typeof v === 'number') {
          const pos = { ...(next.position ?? { x: 0, y: 0 }) };
          if (pos.y !== v) { pos.y = v; setProp({ position: pos }); }
        }
        break;
      }
      case 'position': {
        if (v && typeof v === 'object' && 'x' in (v as any) && 'y' in (v as any)) {
          setProp({ position: { x: (v as any).x, y: (v as any).y } });
        }
        break;
      }
      case 'opacity': {
        if (typeof v === 'number') setProp({ opacity: v });
        break;
      }
      case 'transform.rotation.z': {
        if (typeof v === 'number') setProp({ rotation: v });
        break;
      }
      case 'transform.rotation.x': {
        if (typeof v === 'number') setProp({ rotationX: v });
        break;
      }
      case 'transform.rotation.y': {
        if (typeof v === 'number') setProp({ rotationY: v });
        break;
      }
      case 'bounds': {
        if (v && typeof v === 'object' && 'w' in (v as any) && 'h' in (v as any)) {
          setProp({ size: { w: (v as any).w, h: (v as any).h } });
        }
        break;
      }
      case 'transform.translation.x': {
        // 平移是加到位置上的偏移，动画值就是当时的偏移量
        if (typeof v === 'number') {
          const pos = { ...(next.position ?? { x: 0, y: 0 }) };
          pos.x = pos.x + v;
          setProp({ position: pos });
        }
        break;
      }
      case 'transform.translation.y': {
        if (typeof v === 'number') {
          const pos = { ...(next.position ?? { x: 0, y: 0 }) };
          pos.y = pos.y + v;
          setProp({ position: pos });
        }
        break;
      }
      case 'transform.scale':
      case 'transform.scale.xy': {
        // 缩放 scrub（花苞开花 0→1）：画的时候乘到尺寸上，见 drawLayer。
        if (typeof v === 'number') setProp({ scale: v });
        break;
      }
      case 'transform.scale.x': {
        if (typeof v === 'number') setProp({ scaleX: v } as any);
        break;
      }
      case 'transform.scale.y': {
        // 云回弹压扁就是 scale.y，录制不认的话预览视频里云不回弹。
        if (typeof v === 'number') setProp({ scaleY: v } as any);
        break;
      }
      default:
        break;
    }
  }
  return changed ? (next as AnyLayer) : out;
}

// 一组图层在时刻 t 的动画值（递归进子图层）。
export function applyLayerAnimations(layers: AnyLayer[], t: number): AnyLayer[] {
  return layers.map((l) => applyAnimationsToLayer(l, t));
}

export type ViewerRecordOptions = {
  doc: any; // CAProjectDoc（含 meta、docs.background/floating/wallpaper）
  durationSec?: number; // 自动录制默认 4 秒
  width?: number; // 默认 540（目录预览规格，按壁纸比例算高）
  videoBitsPerSecond?: number; // 默认 1_500_000（540 宽、H.264、无音频，压体积）
  fps?: number; // 默认 30
  unlocked?: boolean; // 已上滑解锁：录的时候不画锁屏时钟，只录壁纸本身
  // 点“保存预览视频”就自动上滑解锁：录的时候时钟跟着往上滑 + 淡出，
  // 录出来就是“锁屏 → 上滑 → 解锁”的完整过程，不用手去滑。
  autoUnlock?: boolean;
  // 手动录制：传一个 stopRef，点停止时把 stopRef.current 置 true，录完就停（最多 30 秒）。
  // 不传就是自动录制，录满 durationSec 就停。
  stopRef?: { current: boolean };
  // 跟着手动上滑录：录的时候不按时间自动解锁，而是读屏幕上锁屏的实时解锁进度——
  // 用户手指在锁屏上滑多少，录出来的视频就滑多少，手动解锁的操作画面也录进去。
  // 和 stopRef 一起用（手动开始、手动停止）。
  live?: boolean;
};

type LoadedImage = { img: HTMLImageElement; w: number; h: number };

// 导出给缩略图生成（lib/viewer-thumb）复用：同一套读图、画图层逻辑。
export async function loadLayerImages(
  layers: AnyLayer[],
  projectId: string
): Promise<Map<string, LoadedImage>> {
  const map = new Map<string, LoadedImage>();
  const queue: AnyLayer[] = [...layers];
  const seen = new Set<string>();
  while (queue.length > 0) {
    const l = queue.shift()!;
    if (l.children?.length) queue.push(...l.children);
    if (l.type === "image") {
      const src = (l as any).src || "";
      const name = src.split("/").pop() || "";
      if (!name || seen.has(name)) continue;
      seen.add(name);
      try {
        const buf = await nsLoadBytesIfExists(projectId, `assets/${name}`);
        if (!buf) continue;
        const blob = new Blob([buf]);
        const url = URL.createObjectURL(blob);
        const img = new Image();
        await new Promise<void>((resolve, reject) => {
          img.onload = () => resolve();
          img.onerror = () => reject(new Error(`load image failed: ${name}`));
          img.src = url;
        });
        map.set(name, { img, w: img.naturalWidth, h: img.naturalHeight });
      } catch {
        // 缺一张图不中断录制，那层画不出来而已。
      }
    }
  }
  return map;
}

export function flattenLayers(layers: AnyLayer[]): AnyLayer[] {
  const out: AnyLayer[] = [];
  const walk = (arr: AnyLayer[]) => {
    for (const l of arr) {
      out.push(l);
      if (l.children?.length) walk(l.children);
    }
  };
  walk(layers);
  return out;
}

// 把图层画到 canvas。坐标是 CA 的 Y-up（原点在左下），canvas 是 Y-down，要翻一下。
export function drawLayer(
  ctx: CanvasRenderingContext2D,
  layer: AnyLayer,
  images: Map<string, LoadedImage>,
  canvasW: number,
  canvasH: number,
  docW: number,
  docH: number,
  gyroX: number,
  gyroY: number
) {
  const scaleX = canvasW / docW;
  const scaleY = canvasH / docH;
  const s = Math.min(scaleX, scaleY);
  const ox = (canvasW - docW * s) / 2;
  const oy = (canvasH - docH * s) / 2;

  const anchorX = (layer as any).anchorPoint?.x ?? 0.5;
  const anchorY = (layer as any).anchorPoint?.y ?? 0.5;
  const posX = (layer.position?.x ?? 0) * s + ox;
  // CA 的 Y 是从下往上，canvas 的 Y 是从上往下，翻转。
  const posY = canvasH - ((layer.position?.y ?? 0) * s + oy);
  // transform.scale：图层的缩放倍数（兰叶花开锁屏 0.681），画的时候乘到尺寸上。
  // 之前没乘，图层一直按原尺寸画，状态里的缩放不起作用。
  const layerScale = typeof (layer as any).scale === 'number' ? (layer as any).scale : 1;
  const layerScaleX = typeof (layer as any).scaleX === 'number' ? (layer as any).scaleX : layerScale;
  const layerScaleY = typeof (layer as any).scaleY === 'number' ? (layer as any).scaleY : layerScale;
  const w = (layer.size?.w ?? 0) * s * layerScaleX;
  const h = (layer.size?.h ?? 0) * s * layerScaleY;
  const opacity = (layer as any).opacity ?? 1;
  const rotation = -((layer as any).rotation ?? 0) * (Math.PI / 180);
  // 视差：浮动层按 gyro 偏移，背景层不动（和编辑器里的视差方向一致）。
  const isFloating = true; // 录制时浮动层和背景层都按同一套画，视差只加在浮动层上由调用方区分
  void isFloating;

  ctx.save();
  ctx.globalAlpha = opacity;
  ctx.translate(posX + gyroX * s, posY + gyroY * s);
  ctx.rotate(rotation);
  ctx.translate(-anchorX * w, -anchorY * h);

  if (layer.type === "image") {
    const name = ((layer as any).src || "").split("/").pop() || "";
    const entry = images.get(name);
    if (entry) {
      ctx.drawImage(entry.img, 0, 0, w, h);
    }
  } else if ((layer as any).backgroundColor) {
    ctx.fillStyle = (layer as any).backgroundColor;
    ctx.fillRect(0, 0, w, h);
  }
  ctx.restore();
}

// 读时钟自定义设置：useLocalStorage 存的时候 JSON.stringify 过，字符串存出来带一层双引号
// （比如颜色存的是 "\"#ff0000\""），直接拿 raw 值当颜色是非法值，canvas 会忽略、时钟颜色就跟不上。
// 所以先 JSON.parse 去掉引号，解析失败再退回 raw 值。数字存出来就是纯数字，Number 能直接读。
function readClockString(key: string, fallback: string): string {
  try {
    const raw = localStorage.getItem(key);
    if (raw == null || raw === "") return fallback;
    try {
      const parsed = JSON.parse(raw);
      return typeof parsed === "string" ? parsed : raw;
    } catch {
      return raw;
    }
  } catch {
    return fallback;
  }
}

function readClockNumber(key: string, fallback: number): number {
  try {
    const raw = localStorage.getItem(key);
    if (raw == null || raw === "") return fallback;
    let n: number;
    try {
      n = Number(JSON.parse(raw));
    } catch {
      n = Number(raw);
    }
    return Number.isFinite(n) ? n : fallback;
  } catch {
    return fallback;
  }
}

export function drawClock(
  ctx: CanvasRenderingContext2D,
  canvasW: number,
  canvasH: number,
  clockY: number,
  // 解锁进度 0→1：时钟跟着往上滑出屏幕 + 淡出，1 就是完全解开、不画了。
  unlockProgress = 0,
  // 息屏进度 0→1：时钟跟着点亮淡入，息屏时完全不画（屏幕暗着没时钟）。
  sleepProgress = 0
) {
  const now = new Date();
  const dateStr = clockDateString(now);
  const timeStr = `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;
  const cx = canvasW / 2;
  // 时钟的自定义设置（和锁屏预览共用同一套本地存储）：颜色、粗细、透明度、拉长拉短。
  let clockColor = "#ffffff";
  let clockWeight = 600;
  let clockOpacity = 1;
  let clockStretch = 1;
  let clockStyleId = "default";
  let clockMode = "glass";
  try {
    clockColor = readClockString("caplay_viewer_clock_color", "#ffffff");
    clockWeight = readClockNumber("caplay_viewer_clock_weight", 600);
    clockOpacity = readClockNumber("caplay_viewer_clock_opacity", 1);
    clockStretch = readClockNumber("caplay_viewer_clock_stretch", 1);
    clockStyleId = readClockString("caplay_viewer_clock_style", "default");
    clockMode = readClockString("caplay_viewer_clock_mode", "glass");
  } catch { /* 读不到就用默认 */ }
  clockOpacity = Math.min(Math.max(clockOpacity, 0.3), 1);
  clockStretch = Math.min(Math.max(clockStretch, 0.7), 3.2);
  const clockFont = clockStyleById(clockStyleId).fontFamily;
  // 时钟放在上部，位置跟锁屏预览里的可调时钟走同一套值；大小永远是正常大小（放大已去掉）。
  // 解锁时整个时钟往上滑（滑出半个屏幕高）同时淡出。
  const dateSize = Math.round(17 * (canvasW / 390));
  const timeSize = Math.round(114 * (canvasW / 390));
  // 位置照真机：日期字顶距屏顶 68pt（画布 60），和屏幕预览同一套。
  const topY = 60 * (canvasH / 844) - dateSize * 0.24 + clockY * (canvasH / 844) - unlockProgress * canvasH * 0.45;
  ctx.save();
  ctx.globalAlpha = Math.max(0, clockOpacity * (1 - unlockProgress) * (1 - sleepProgress));
  ctx.textAlign = "center";
  ctx.translate(cx, topY);
  // 液态玻璃字（和屏幕预览同一套）：折射错位层 + 玻璃渐变字身 +
  // 高光描边 + 顶部镜面高光。颜色/粗细走用户可调值。
  const glassText = (text: string, font: string, y: number, size: number, forceSolid = false) => {
    ctx.font = font;
    if (clockMode === "solid" || forceSolid) {
      ctx.save();
      ctx.shadowColor = "rgba(0,0,0,0.3)"; ctx.shadowBlur = size * 0.08; ctx.shadowOffsetY = size * 0.02;
      ctx.fillStyle = clockColor; ctx.fillText(text, 0, y); ctx.restore();
      return;
    }
    // 折射暗边：往下错位的暗色字影，玻璃厚度感
    ctx.save();
    ctx.shadowColor = "rgba(10,16,28,0.38)";
    ctx.shadowBlur = size * 0.03;
    ctx.shadowOffsetY = size * 0.022;
    ctx.fillStyle = "rgba(10,16,28,0.38)";
    ctx.fillText(text, 0, y);
    ctx.restore();
    // 磨砂折射层：模糊的银白字形垫底，模拟玻璃糊开身后壁纸的光
    ctx.save();
    ctx.shadowColor = "rgba(255,255,255,0.35)";
    ctx.shadowBlur = size * 0.06;
    ctx.fillStyle = "rgba(255,255,255,0.16)";
    ctx.fillText(text, 0, y);
    ctx.restore();
    // 玻璃字身渐变：实心磨砂银白，壁纸透进来被糊住，上沿下沿回光
    const grad = ctx.createLinearGradient(0, y - size, 0, y);
    for (const [pos, a] of GLASS_STOPS) grad.addColorStop(pos, rgbaOf(clockColor, a));
    ctx.fillStyle = grad;
    ctx.fillText(text, 0, y);
    // 边缘高光描边：上下亮、中间淡的渐变描边
    ctx.save();
    const rim = ctx.createLinearGradient(0, y - size, 0, y);
    rim.addColorStop(0, "rgba(255,255,255,0.65)");
    rim.addColorStop(0.35, "rgba(255,255,255,0.35)");
    rim.addColorStop(0.7, "rgba(255,255,255,0.3)");
    rim.addColorStop(1, "rgba(255,255,255,0.6)");
    ctx.strokeStyle = rim;
    ctx.lineWidth = Math.max(1, size * 0.01);
    ctx.strokeText(text, 0, y);
    ctx.restore();
    // 顶部镜面高光：只亮上沿
    const hl = ctx.createLinearGradient(0, y - size, 0, y);
    hl.addColorStop(0, "rgba(255,255,255,0.75)");
    hl.addColorStop(0.14, "rgba(255,255,255,0.28)");
    hl.addColorStop(0.32, "rgba(255,255,255,0)");
    ctx.fillStyle = hl;
    ctx.fillText(text, 0, y);
    // 底部回光：只亮下沿
    const bt = ctx.createLinearGradient(0, y - size, 0, y);
    bt.addColorStop(0.78, "rgba(255,255,255,0)");
    bt.addColorStop(0.92, "rgba(255,255,255,0.18)");
    bt.addColorStop(1, "rgba(255,255,255,0.5)");
    ctx.fillStyle = bt;
    ctx.fillText(text, 0, y);
  };
  // 日期固定：不跟拉伸，位置大小形状全不动；真机日期是实字，不套玻璃。
  glassText(dateStr, `600 ${dateSize}px ${clockFont}`, dateSize, dateSize, true);
  // 时钟数字单独竖向拉长：宽不变、顶不动（日期下方开始拉）。
  ctx.save();
  ctx.translate(0, dateSize * 1.8);
  ctx.scale(1, clockStretch);
  glassText(timeStr, `${clockWeight} ${timeSize}px ${clockFont}`, timeSize * 0.82, timeSize);
  ctx.restore();
  ctx.restore();
}


// ---- 真机 UI（和屏幕预览同一套）：锁屏状态栏/手电筒/相机/横条，
// 解锁后的桌面只留状态栏 + Dock（不摆图标网格，壁纸露全）。录出来要像真机录屏。
// 尺寸都按文档坐标算（homeScreenLayout），再乘 k 缩到录制画布，
// 手机 390 宽录 720、iPad 横屏 1180 宽录 720 都不溢出。

function roundRectPath(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  const rr = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}

// Dock 图标符号照真机样子自己画：电话绿底白实心话筒、信息绿底白实心气泡带尾巴、
// 浏览器白底蓝圈刻度+红蓝指针斜指东北、音乐白底红音符。不用 emoji、不贴商标图。
// cx/cy 是图标中心，size 是图标边长，符号占中间约六成。
function drawGlyph(ctx: CanvasRenderingContext2D, def: HomeIconDef, cx: number, cy: number, size: number) {
  const u = size / 60; // 以 60 边长为基准缩放
  ctx.save();
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  switch (def.glyph) {
    case "phone": {
      // 白色实心话筒，斜放
      const k = (38 * u) / 24;
      ctx.translate(cx - 19 * u, cy - 19 * u);
      ctx.scale(k, k);
      const path = new Path2D("M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6A19.79 19.79 0 0 1 2.12 4.18 2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.13.96.36 1.9.7 2.81a2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.91.34 1.85.57 2.81.7A2 2 0 0 1 22 16.92z");
      ctx.fillStyle = "#ffffff";
      ctx.strokeStyle = "#ffffff";
      ctx.lineWidth = 1.3;
      ctx.fill(path);
      ctx.stroke(path);
      break;
    }
    case "wechat": {
      // 绿底双气泡带眼睛（照用户桌面截图自己画）
      ctx.fillStyle = "#ffffff";
      ctx.beginPath(); ctx.ellipse(cx - 6 * u, cy - 5 * u, 17 * u, 13.5 * u, 0, 0, Math.PI * 2); ctx.fill();
      ctx.beginPath(); ctx.moveTo(cx - 17 * u, cy + 5 * u); ctx.lineTo(cx - 20 * u, cy + 15 * u); ctx.lineTo(cx - 8 * u, cy + 8 * u); ctx.closePath(); ctx.fill();
      ctx.beginPath(); ctx.ellipse(cx + 10 * u, cy + 9 * u, 13.5 * u, 10.5 * u, 0, 0, Math.PI * 2); ctx.fill();
      ctx.beginPath(); ctx.moveTo(cx + 18 * u, cy + 16 * u); ctx.lineTo(cx + 21 * u, cy + 24 * u); ctx.lineTo(cx + 11 * u, cy + 18 * u); ctx.closePath(); ctx.fill();
      ctx.fillStyle = "#07c160";
      for (const [ex, ey, r] of [[-12, -6, 2.3], [-1, -6, 2.3], [5, 8, 2], [14, 8, 2]] as const) {
        ctx.beginPath(); ctx.arc(cx + ex * u, cy + ey * u, r * u, 0, Math.PI * 2); ctx.fill();
      }
      break;
    }
    case "compass": {
      // 蓝色实心指南针盘 + 白刻度 + 红白指针（照截图）
      const grad = ctx.createRadialGradient(cx - 8 * u, cy - 10 * u, 4 * u, cx, cy, 24 * u);
      grad.addColorStop(0, "#4db2ff"); grad.addColorStop(1, "#0a63e8");
      ctx.fillStyle = grad;
      ctx.beginPath(); ctx.arc(cx, cy, 23 * u, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = "#ffffff";
      for (let i = 0; i < 24; i++) {
        const a = (i / 24) * Math.PI * 2;
        const long = i % 6 === 0;
        const r1 = (long ? 16.5 : 18.5) * u;
        ctx.globalAlpha = long ? 1 : 0.75;
        ctx.lineWidth = (long ? 1.5 : 0.9) * u;
        ctx.beginPath();
        ctx.moveTo(cx + Math.cos(a) * r1, cy + Math.sin(a) * r1);
        ctx.lineTo(cx + Math.cos(a) * 21 * u, cy + Math.sin(a) * 21 * u);
        ctx.stroke();
      }
      ctx.globalAlpha = 1;
      ctx.fillStyle = "#fc3c44";
      ctx.beginPath();
      ctx.moveTo(cx + 14 * u, cy - 14 * u); ctx.lineTo(cx + 3.5 * u, cy + 3.5 * u); ctx.lineTo(cx - 3.5 * u, cy - 3.5 * u);
      ctx.closePath(); ctx.fill();
      ctx.fillStyle = "#ffffff";
      ctx.beginPath();
      ctx.moveTo(cx - 14 * u, cy + 14 * u); ctx.lineTo(cx - 3.5 * u, cy - 3.5 * u); ctx.lineTo(cx + 3.5 * u, cy + 3.5 * u);
      ctx.closePath(); ctx.fill();
      ctx.beginPath(); ctx.arc(cx, cy, 2.2 * u, 0, Math.PI * 2); ctx.fill();
      break;
    }
    case "folder": {
      // 深色框里 3+2 小图标（照截图文件夹）
      const mini = 12.5 * u, gap = 3.2 * u;
      const cols = ["#ffffff", "#2f9df4", "#fc3c44", "#8e8e93", "#ffd60a"];
      const x0 = cx - (mini * 3 + gap * 2) / 2, y0 = cy - (mini * 2 + gap) / 2;
      cols.forEach((c, i) => {
        const x = x0 + (i % 3) * (mini + gap), y = y0 + Math.floor(i / 3) * (mini + gap);
        roundRectPath(ctx, x, y, mini, mini, mini * 0.26);
        ctx.fillStyle = c; ctx.fill();
        if (i === 4) {
          const g = ctx.createConicGradient ? ctx.createConicGradient(0, x + mini / 2, y + mini / 2) : null;
          if (g) { g.addColorStop(0, "#ff5e8a"); g.addColorStop(0.33, "#ffd60a"); g.addColorStop(0.55, "#34c759"); g.addColorStop(0.78, "#0a84ff"); g.addColorStop(1, "#ff5e8a"); ctx.fillStyle = g; }
          else ctx.fillStyle = "#ff5e8a";
          ctx.beginPath(); ctx.arc(x + mini / 2, y + mini / 2, mini * 0.3, 0, Math.PI * 2); ctx.fill();
        } else if (i === 2) {
          ctx.fillStyle = "#ffffff"; ctx.font = `700 ${mini * 0.72}px -apple-system, sans-serif`;
          ctx.textAlign = "center"; ctx.textBaseline = "middle";
          ctx.fillText("♪", x + mini / 2, y + mini / 2 + 1);
        } else if (i === 1) {
          roundRectPath(ctx, x + mini * 0.2, y + mini * 0.28, mini * 0.6, mini * 0.44, 1.5 * u);
          ctx.fillStyle = "#bfe3ff"; ctx.fill();
        } else if (i === 3) {
          ctx.strokeStyle = "#ffffff"; ctx.lineWidth = 1.6 * u;
          ctx.beginPath(); ctx.arc(x + mini / 2, y + mini / 2, mini * 0.27, 0, Math.PI * 2); ctx.stroke();
        } else {
          ctx.fillStyle = "#0a84ff";
          for (const [dx, dy] of [[-0.16, -0.16], [0.16, -0.16], [-0.16, 0.16], [0.16, 0.16]] as const) {
            ctx.beginPath(); ctx.arc(x + mini / 2 + dx * mini, y + mini / 2 + dy * mini, mini * 0.11, 0, Math.PI * 2); ctx.fill();
          }
        }
      });
      break;
    }
  }
  ctx.restore();
}

function drawAppIcon(
  ctx: CanvasRenderingContext2D, def: HomeIconDef,
  x: number, y: number, size: number, alpha: number, scale: number
) {
  if (alpha <= 0) return;
  ctx.save();
  ctx.globalAlpha = clamp01(alpha);
  ctx.translate(x + size / 2, y + size / 2);
  ctx.scale(scale, scale);
  ctx.translate(-size / 2, -size / 2);
  const grad = ctx.createLinearGradient(0, 0, 0, size);
  grad.addColorStop(0, def.from);
  grad.addColorStop(1, def.to);
  ctx.shadowColor = "rgba(0,0,0,0.28)";
  ctx.shadowBlur = size * 0.06;
  ctx.shadowOffsetY = size * 0.02;
  roundRectPath(ctx, 0, 0, size, size, size * 0.235);
  ctx.fillStyle = grad;
  ctx.fill();
  ctx.shadowColor = "transparent";
  ctx.shadowBlur = 0;
  ctx.shadowOffsetY = 0;
  drawGlyph(ctx, def, size / 2, size / 2, size);
  if (def.badge != null) {
    const bh = size * 0.36;
    const label = String(def.badge);
    ctx.font = `600 ${size * 0.24}px -apple-system, sans-serif`;
    const bw = Math.max(bh, ctx.measureText(label).width + size * 0.14);
    const bx = size - bw + size * 0.14, by = -size * 0.14;
    ctx.shadowColor = "rgba(0,0,0,0.3)"; ctx.shadowBlur = size * 0.05; ctx.shadowOffsetY = size * 0.02;
    roundRectPath(ctx, bx, by, bw, bh, bh / 2);
    ctx.fillStyle = "#ff3b30"; ctx.fill();
    ctx.shadowColor = "transparent"; ctx.shadowBlur = 0; ctx.shadowOffsetY = 0;
    ctx.fillStyle = "#ffffff"; ctx.textAlign = "center"; ctx.textBaseline = "middle";
    ctx.fillText(label, bx + bw / 2, by + bh / 2 + size * 0.01);
  }
  ctx.restore();
}

// 状态栏：左边时间（锁屏时是运营商字样，和屏幕预览一致），右边信号/WiFi/电池。
function drawStatusBar(
  ctx: CanvasRenderingContext2D, canvasW: number, k: number,
  alpha: number, carrier: boolean, yOffset: number
) {
  if (alpha <= 0) return;
  const now = new Date();
  const timeStr = `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;
  ctx.save();
  ctx.globalAlpha = clamp01(alpha);
  ctx.translate(0, yOffset);
  ctx.fillStyle = "#ffffff";
  ctx.shadowColor = "rgba(0,0,0,0.35)";
  ctx.shadowBlur = 4 * k;
  ctx.font = `600 ${14 * k}px -apple-system, sans-serif`;
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  ctx.fillText(carrier ? "CAPG" : timeStr, 28 * k, 26 * k);
  // 信号格
  const rightX = canvasW - 28 * k;
  const barW = 3 * k;
  const barsW = 4 * barW + 3 * 2 * k;
  const wifiW = 16 * k;
  const battW = 25 * k;
  const gap = 6 * k;
  let x = rightX - battW - gap - wifiW - gap - barsW;
  for (let i = 0; i < 4; i++) {
    const h = (4 + i * 2) * k;
    roundRectPath(ctx, x + i * (barW + 2 * k), 26 * k + 5 * k - h, barW, h, 1 * k);
    ctx.fill();
  }
  x += barsW + gap;
  // WiFi 扇形
  ctx.strokeStyle = "#ffffff";
  ctx.lineWidth = 2.2 * k;
  ctx.lineCap = "round";
  for (const r of [4, 7.5, 11]) {
    ctx.beginPath();
    ctx.arc(x + wifiW / 2, 31 * k, r * k, Math.PI * 1.25, Math.PI * 1.75);
    ctx.stroke();
  }
  ctx.beginPath(); ctx.arc(x + wifiW / 2, 30 * k, 1.6 * k, 0, Math.PI * 2); ctx.fill();
  x += wifiW + gap;
  // 电池
  roundRectPath(ctx, x, 26 * k - 6.5 * k, 24 * k, 13 * k, 3.5 * k);
  ctx.fill();
  roundRectPath(ctx, x + 25 * k, 26 * k - 2.5 * k, 2 * k, 5 * k, 1 * k);
  ctx.fill();
  ctx.shadowColor = "transparent";
  ctx.fillStyle = "#8e8e93";
  ctx.font = `600 ${9 * k}px -apple-system, sans-serif`;
  ctx.textAlign = "center";
  ctx.fillText("100", x + 12 * k, 26 * k + 0.5 * k);
  ctx.restore();
}

// 锁屏那套 UI（时钟之外）：状态栏 + 手电筒/相机圆钮 + home 横条。
// 解锁时整套跟着往上滑出 + 淡出（和屏幕预览里锁屏层平移一致）；息屏时跟着暗下去。
export function drawLockChrome(
  ctx: CanvasRenderingContext2D, canvasW: number, canvasH: number,
  docW: number, unlockProgress: number, sleepProgress: number
) {
  const k = canvasW / docW;
  const alpha = (1 - unlockProgress) * (1 - sleepProgress);
  if (alpha <= 0) return;
  const slideY = -unlockProgress * canvasH;
  drawStatusBar(ctx, canvasW, k, alpha, true, slideY);
  ctx.save();
  ctx.globalAlpha = clamp01(alpha);
  ctx.translate(0, slideY);
  // 手电筒 / 相机圆钮：毛玻璃感用半透明白底，符号简单画。
  // 圆钮照真机：直径 58pt→51.4，圆心距边 83pt→73.6、距底 106pt→93.7（390 画布单位）。
  const btnR = 25.7 * k;
  const btnY = canvasH - 93.7 * k;
  for (const [cx, kind] of [[73.6 * k, "flash"], [canvasW - 73.6 * k, "camera"]] as const) {
    ctx.beginPath(); ctx.arc(cx, btnY, btnR, 0, Math.PI * 2);
    ctx.fillStyle = "rgba(255,255,255,0.10)";
    ctx.fill();
    ctx.strokeStyle = "rgba(255,255,255,0.35)";
    ctx.lineWidth = 1 * k;
    ctx.stroke();
    ctx.fillStyle = "#ffffff";
    if (kind === "flash") {
      // 实心手电筒：梯形灯头 + 筒身，细长照真机
      ctx.beginPath();
      ctx.moveTo(cx - 6.5 * k, btnY - 20 * k); ctx.lineTo(cx + 6.5 * k, btnY - 20 * k);
      ctx.lineTo(cx + 3.4 * k, btnY - 12.5 * k); ctx.lineTo(cx - 3.4 * k, btnY - 12.5 * k);
      ctx.closePath(); ctx.fill();
      roundRectPath(ctx, cx - 3.1 * k, btnY - 11.4 * k, 6.2 * k, 29 * k, 3.1 * k);
      ctx.fill();
    } else {
      // 实心相机：机身 + 顶部凸起 + 镜头
      roundRectPath(ctx, cx - 18.5 * k, btnY - 11.8 * k, 37 * k, 26.8 * k, 5 * k);
      ctx.fill();
      ctx.beginPath();
      ctx.moveTo(cx - 6 * k, btnY - 11.8 * k); ctx.lineTo(cx - 3.5 * k, btnY - 15 * k);
      ctx.lineTo(cx + 3.5 * k, btnY - 15 * k); ctx.lineTo(cx + 6 * k, btnY - 11.8 * k);
      ctx.closePath(); ctx.fill();
      ctx.beginPath(); ctx.arc(cx, btnY + 1.5 * k, 6.4 * k, 0, Math.PI * 2);
      ctx.fillStyle = "rgba(20,24,32,0.55)"; ctx.fill();
      ctx.beginPath(); ctx.arc(cx, btnY + 1.5 * k, 3.4 * k, 0, Math.PI * 2);
      ctx.fillStyle = "rgba(255,255,255,0.85)"; ctx.fill();
    }
  }
  // home 横条：157×5pt 纯白、距底 27pt → 139×4.4、距底 24（画布单位）
  roundRectPath(ctx, canvasW / 2 - 69.5 * k, canvasH - 28.4 * k, 139 * k, 4.4 * k, 2.2 * k);
  ctx.fillStyle = "#ffffff";
  ctx.fill();
  ctx.restore();
}

// 解锁桌面那套 UI：状态栏（时间）+ Dock，桌面不摆图标。
// Dock 随解锁进度从底部滑上来淡入落位；息屏时整套跟着暗下去/消失。
export function drawHomeChrome(
  ctx: CanvasRenderingContext2D, canvasW: number, canvasH: number,
  docW: number, docH: number, unlockProgress: number, sleepProgress: number
) {
  const p = clamp01(unlockProgress);
  if (p <= 0 || sleepProgress >= 1) return;
  const k = canvasW / docW;
  const dim = 1 - sleepProgress;
  const L = homeScreenLayout(docW, docH);
  drawStatusBar(ctx, canvasW, k, clamp01(p * 1.6) * dim, false, 0);
  // Dock：进度后半段滑入落位。
  const dockP = clamp01((p - 0.25) / 0.75);
  const dockEase = 1 - Math.pow(1 - dockP, 3);
  if (dockEase <= 0) return;
  const dockIconPx = L.dockIcon * k;
  const dockGap = L.dockGap * k;
  const dockPadPx = L.dockPadX * k;
  const dockPadYPx = L.dockPadY * k;
  const dockW = dockIconPx * 4 + dockGap * 3 + dockPadPx * 2;
  const dockHpx = L.dockH * k;
  const dockX = (canvasW - dockW) / 2;
  const dockY = canvasH - L.bottomPad * k - dockHpx + (1 - dockEase) * (dockHpx + L.bottomPad * k + 16 * k);
  ctx.save();
  ctx.globalAlpha = clamp01(dockEase * dim);
  roundRectPath(ctx, dockX, dockY, dockW, dockHpx, L.dockH * 0.38 * k);
  const dockGrad = ctx.createLinearGradient(0, dockY, 0, dockY + dockHpx);
  // 液态玻璃浮条（和屏幕预览同一套）：很透透壁纸，边缘亮高光上沿最亮。
  dockGrad.addColorStop(0, "rgba(255,255,255,0.16)");
  dockGrad.addColorStop(0.38, "rgba(255,255,255,0.05)");
  dockGrad.addColorStop(0.72, "rgba(24,28,38,0.16)");
  dockGrad.addColorStop(1, "rgba(14,18,26,0.28)");
  ctx.fillStyle = dockGrad;
  ctx.fill();
  const rimGrad = ctx.createLinearGradient(0, dockY, 0, dockY + dockHpx);
  rimGrad.addColorStop(0, "rgba(255,255,255,0.9)");
  rimGrad.addColorStop(0.5, "rgba(255,255,255,0.35)");
  rimGrad.addColorStop(1, "rgba(255,255,255,0.55)");
  ctx.strokeStyle = rimGrad;
  ctx.lineWidth = Math.max(1.2, 1.4 * k);
  ctx.stroke();
  // 顶部镜面亮线
  ctx.save();
  roundRectPath(ctx, dockX, dockY, dockW, dockHpx, L.dockH * 0.38 * k);
  ctx.clip();
  const sheen = ctx.createLinearGradient(dockX, dockY, dockX + dockW, dockY + dockHpx);
  sheen.addColorStop(0, "rgba(255,255,255,0.20)");
  sheen.addColorStop(0.4, "rgba(255,255,255,0)");
  ctx.fillStyle = sheen;
  ctx.fillRect(dockX, dockY, dockW, dockHpx);
  ctx.restore();
  ctx.restore();
  HOME_DOCK_ICONS.forEach((def, i) => {
    const x = dockX + dockPadPx + i * (dockIconPx + dockGap);
    drawAppIcon(ctx, def, x, dockY + dockPadYPx, dockIconPx, dockEase * dim, 1);
  });
  // 分页点 + 主屏横条，和屏幕预览同一套。
  ctx.save();
  ctx.globalAlpha = clamp01(dockEase * dim);
  const dotsY = dockY - 37.5 * k;
  for (let i = 0; i < 5; i++) {
    ctx.beginPath();
    ctx.arc(canvasW / 2 + (i - 2) * 15 * k, dotsY, 3.5 * k, 0, Math.PI * 2);
    ctx.fillStyle = i === 2 ? "#ffffff" : "rgba(255,255,255,0.45)";
    ctx.fill();
  }
  roundRectPath(ctx, canvasW / 2 - 69.5 * k, canvasH - 28.4 * k, 139 * k, 4.4 * k, 2.2 * k);
  ctx.fillStyle = "#ffffff";
  ctx.fill();
  ctx.restore();
}

export async function recordWallpaperPreview(opts: ViewerRecordOptions): Promise<Blob> {
  const { doc } = opts;
  const durationSec = opts.durationSec ?? 4;
  const fps = opts.fps ?? 30;
  const width = opts.width ?? 540;
  const videoBitsPerSecond = opts.videoBitsPerSecond ?? 1_500_000;

  const projectId: string = doc?.meta?.id;
  const docW: number = doc?.meta?.width || 390;
  const docH: number = doc?.meta?.height || 844;
  const height = Math.max(2, Math.round((width * docH) / docW / 2) * 2); // H.264 高度取偶数
  const background: string = doc?.meta?.background || "#000000";

  // 和导出/设备预览同一判定（meta 或深景层/视差表），不然录制读
  // floating 旧文档、导出读 wallpaper，位置大小对不上。
  const isGyro = !!doc?.meta?.gyroEnabled || docHasDepthGyro(doc);
  const bgLayers: AnyLayer[] = doc?.docs?.background?.layers || [];
  const floatLayers: AnyLayer[] = isGyro
    ? doc?.docs?.wallpaper?.layers || []
    : doc?.docs?.floating?.layers || [];
  const allLayers = [...bgLayers, ...floatLayers];
  const images = await loadLayerImages(allLayers, projectId);

  // 锁屏 / 解锁两套图层：上滑解锁时壁纸的状态从 Locked 切到 Unlock，
  // 图层的位置、大小、透明度都会跟着变（换场景就靠这个），
  // 录的时候按解锁进度在两套之间插值，场景才会跟着动。
  // 已解锁就直接用 Unlock 那套；没有 Unlock 状态的壁纸，插值等于没变化。
  const bgOv = (doc?.docs?.background as any)?.stateOverrides;
  const floatOv = (isGyro ? (doc?.docs?.wallpaper as any) : (doc?.docs?.floating as any))?.stateOverrides;
  const bgLocked = applyOverrides(bgLayers, bgOv, "Locked");
  const bgUnlock = applyOverrides(bgLayers, bgOv, "Unlock");
  const flLocked = applyOverrides(floatLayers, floatOv, "Locked");
  const flUnlock = applyOverrides(floatLayers, floatOv, "Unlock");
  // 息屏那套：Sleep 状态的图层（深景包睡眠态是锁屏那套变暗；没有 Sleep 状态的壁纸退回原图层，再靠黑遮罩变暗）。
  const bgSleep = applyOverrides(bgLayers, bgOv, "Sleep");
  const flSleep = applyOverrides(floatLayers, floatOv, "Sleep");
  // 状态切换动画（兰叶花开的开花）：解锁时按切换的关键帧播，不用线性插值。
  const bgTransitions = (doc?.docs?.background as any)?.stateTransitions;
  const floatTransitions = (isGyro ? (doc?.docs?.wallpaper as any) : (doc?.docs?.floating as any))?.stateTransitions;
  const flUnlockTransition = findTransition(floatTransitions, "Locked", "Unlock");
  const bgUnlockTransition = findTransition(bgTransitions, "Locked", "Unlock");
  const unlockTransitionDuration = Math.max(
    flUnlockTransition ? transitionDuration(flUnlockTransition) : 0,
    bgUnlockTransition ? transitionDuration(bgUnlockTransition) : 0,
    0.001
  );

  // 时钟的可调值（和锁屏预览共用同一套本地存储）。
  let clockY = 0;
  try {
    clockY = readClockNumber("caplay_viewer_clock_y", 0);
  } catch { /* 读不到就用默认 */ }

  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("canvas 2d 不可用");

  const stream = (canvas as any).captureStream(fps) as MediaStream;
  // Safari / WKWebView 优先用 MP4（H.264），不支持再退回默认（WebM）。
  const mimeCandidates = [
    "video/mp4;codecs=avc1.42E01E",
    "video/mp4",
    "video/webm;codecs=vp9",
    "video/webm",
  ];
  let mimeType = "";
  for (const m of mimeCandidates) {
    try {
      if ((window as any).MediaRecorder && (window as any).MediaRecorder.isTypeSupported(m)) {
        mimeType = m;
        break;
      }
    } catch { /* 忽略 */ }
  }
  const recorder = new (window as any).MediaRecorder(stream, {
    ...(mimeType ? { mimeType } : {}),
    videoBitsPerSecond,
  });
  const chunks: Blob[] = [];
  const done = new Promise<Blob>((resolve, reject) => {
    recorder.ondataavailable = (e: any) => {
      if (e.data && e.data.size > 0) chunks.push(e.data);
    };
    recorder.onstop = () => {
      const type = mimeType.includes("mp4") ? "video/mp4" : chunks[0]?.type || "video/mp4";
      resolve(new Blob(chunks, { type }));
    };
    recorder.onerror = (e: any) => reject(e?.error || new Error("录制失败"));
  });

  // 逐帧画：解锁到桌面的交互就是图层从 Locked 切到 Unlock（换场景、换图、
  // 移位置、改大小），按解锁进度插值画出来。左右晃（视差）不录——
  // 播放键要的是解锁到桌面的过程，不是左右移动。
  // 交互节奏（和屏幕播放同一套）：锁屏等 1 秒 → 1 秒上滑解锁 → 桌面等着，
  // 整个过程长一点、明显一点。
  // 跟着手动上滑录（live）：不按时间自动解锁，读屏幕上锁屏的实时解锁进度，
  // 用户手指滑多少录多少。
  const totalFrames = Math.round(durationSec * fps);
  const autoUnlock = !!opts.autoUnlock && !opts.unlocked && !opts.live;
  const unlockStart = 1.0;
  const unlockDur = 1.0;
  // 手动录制：一直录到点停止（最多 30 秒）；自动录制：录满 durationSec 就停。
  const maxFrames = Math.round(30 * fps);
  recorder.start();
  let frame = 0;
  while (true) {
    if (opts.stopRef) {
      if (opts.stopRef.current) break;
      if (frame >= maxFrames) break;
    } else if (frame >= totalFrames) {
      break;
    }
    const t = frame / fps;
    const unlockProgress = opts.live
      ? viewerLiveState.unlockProgress
      : autoUnlock
        ? Math.min(Math.max((t - unlockStart) / unlockDur, 0), 1)
        : 0;
    // 解锁进度：0 = 锁屏那套，1 = 解锁那套，中间按进度插值，场景跟着上滑走。
    // 已解锁的直接画解锁那套（只对自动录制）。
    // 手动录制（live）直接读屏幕上的实时进度：开始录时是什么状态就从什么状态录，
    // 中途上滑/下滑都跟着走，不能用开始那一下的 unlocked 快照——
    // 上次解锁完没清掉的旧状态会让整段视频都画成解锁那套，锁屏那段全丢了。
    // 关键帧动画也要按时间 t 算：火焰、云这些图层一直在动，不算的话解锁完就定住、
    // 浮动层后边全是静帧。动画覆盖在状态插值之上（和 CA 一样）。
    const stateProgress = opts.live ? unlockProgress : (opts.unlocked ? 1 : unlockProgress);
    // 息屏进度：手动录制时读屏幕上的实时息屏进度（0 = 亮屏，1 = 息屏）；
    // 自动录制一直是亮屏（0）。息屏那段要跟着手走：按侧边键暗下去、点亮回锁屏。
    const sleepProgress = opts.live ? viewerLiveState.sleepProgress : 0;
    // 有切换动画就按切换的关键帧播（兰叶花开解锁时也按切换长大），没有才线性插值。
    const transT = stateProgress * unlockTransitionDuration;
    // 先按解锁进度算亮屏那套（锁屏↔解锁），再按息屏进度往 Sleep 那套插：
    // sleepProgress=1 全是 Sleep 那套，0 全是亮屏那套，中间跟着 0.5 秒的息屏/点亮动画走。
    const bgAwakeBase = bgUnlockTransition
      ? applyTransitionAt(bgUnlock, bgUnlockTransition, transT)
      : interpolateLayers(bgLocked, bgUnlock, stateProgress);
    const flAwakeBase = flUnlockTransition
      ? applyTransitionAt(flUnlock, flUnlockTransition, transT)
      : interpolateLayers(flLocked, flUnlock, stateProgress);
    const bgNow = applyLayerAnimations(
      interpolateLayers(bgAwakeBase, bgSleep, sleepProgress),
      t
    );
    const flNow = applyLayerAnimations(
      interpolateLayers(flAwakeBase, flSleep, sleepProgress),
      t
    );
    // 背景
    ctx.fillStyle = background;
    ctx.fillRect(0, 0, width, height);
    for (const layer of flattenLayers(bgNow)) {
      drawLayer(ctx, layer, images, width, height, docW, docH, 0, 0);
    }
    // 深景：时钟画在背景层和浮动层之间，人物浮动层盖住时钟下半截（和真机一样）。
    // 以前时钟画在所有图层之后，录出来永远压在人物上面、没有深景。
    if (stateProgress < 1 && sleepProgress < 1) drawClock(ctx, width, height, clockY, stateProgress, sleepProgress);
    // 浮动层
    for (const layer of flattenLayers(flNow)) {
      drawLayer(ctx, layer, images, width, height, docW, docH, 0, 0);
    }
    // 息屏不黑：照真机息屏壁纸变暗还能看得见，黑遮罩按息屏进度盖到 0.55；
    // 点亮时遮罩退掉、时钟和锁屏 UI 跟着淡入（drawClock/drawLockChrome 里
    // 都乘了 (1-sleepProgress)），息屏→点亮→解锁→桌面每一步都录得到。
    if (sleepProgress > 0) {
      ctx.save();
      ctx.globalAlpha = sleepProgress * 0.55;
      ctx.fillStyle = "#000000";
      ctx.fillRect(0, 0, width, height);
      ctx.restore();
    }
    // 真机 UI：锁屏状态栏/手电筒/相机/横条跟着解锁滑走，桌面 Dock 随进度淡入落位；
    // 息屏时两套都跟着暗下去。先画桌面、再画锁屏那套（锁屏在上面滑走，和屏幕预览一致）。
    drawHomeChrome(ctx, width, height, docW, docH, stateProgress, sleepProgress);
    drawLockChrome(ctx, width, height, docW, stateProgress, sleepProgress);
    // 等一帧的时间，让 MediaRecorder 采到这一帧。
    await new Promise((r) => setTimeout(r, Math.round(1000 / fps)));
    frame++;
  }
  recorder.stop();
  return done;
}
