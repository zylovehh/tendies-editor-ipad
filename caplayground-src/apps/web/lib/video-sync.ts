// 与状态切换同步的视频（解锁同步播）：帧图片子图层 + 三态 zPosition 覆盖。
// 子图层按 zPosition 叠放：Locked/Sleep 用初值（第 0 帧在最上），Unlock 用终值
//（末帧在最上），切状态时 zPosition 一换、露出来的帧就跟着变，视频就跟着
// 解锁同步播。检查器里的开关和视频导入对话框的同步选项共用这一套，
// 别各写一份（两边数字对不上，同步就播劈叉）。
import type { AnyLayer, SyncStateFrameMode } from "./ca/types";
import { SyncStateFrameMode } from "./ca/types";

export const DEFAULT_SYNC_STATE_FRAME_MODE: Record<"Locked" | "Unlock" | "Sleep", SyncStateFrameMode> = {
  Locked: SyncStateFrameMode.BEGINNING,
  Unlock: SyncStateFrameMode.END,
  Sleep: SyncStateFrameMode.BEGINNING,
};

// 帧子图层的 zPosition：初值第 0 帧在最上、终值末帧在最上。
export function syncVideoFrameZValues(frameCount: number): { initial: number[]; final: number[] } {
  const initial: number[] = [];
  const final: number[] = [];
  for (let i = 0; i < frameCount; i++) {
    initial.push(-i * (i + 1) / 2);
    final.push(i * (2 * frameCount - 1 - i) / 2);
  }
  return { initial, final };
}

// 帧图片子图层：id 一律 `${videoId}_frame_${i}`，src 指共享 assets 里的帧文件。
export function buildSyncVideoChildren(opts: {
  videoId: string;
  frameCount: number;
  framePrefix: string;
  frameExtension: string;
  frameFiles?: string[];
  width: number;
  height: number;
  // 帧图像素倍率：1 倍帧写 1、3 倍帧写 3，导出时写进子图层 contentsScale。
  contentsScale?: number;
}): AnyLayer[] {
  const { initial } = syncVideoFrameZValues(opts.frameCount);
  const children: AnyLayer[] = [];
  for (let i = 0; i < opts.frameCount; i++) {
    const childId = `${opts.videoId}_frame_${i}`;
    children.push({
      id: childId,
      name: `帧${i + 1}`,
      type: "image",
      src: `assets/${opts.frameFiles?.[i] ? String(opts.frameFiles[i]).split("/").pop() : `${opts.framePrefix}${i}${opts.frameExtension}`}`,
      size: { w: opts.width, h: opts.height },
      position: { x: opts.width / 2, y: opts.height / 2 },
      zPosition: initial[i],
      fit: "fill",
      visible: true,
      ...(opts.contentsScale !== undefined ? { contentsScale: opts.contentsScale } : {}),
    } as AnyLayer);
  }
  return children;
}

// 自动抽帧转图层（桌面循环）：帧子图层和锁屏同步同一套（id/src/尺寸一样），
// 区别是每帧挂一条循环透明度动画，按帧率轮流显示：自己那一格亮、其余灭，
// 导出走环境循环那套写法（animationN、values 在前、密集烘焙）。
// 锁屏和桌面都循环，休眠由容器图层透明度变暗（主流程写覆盖）。
export const MAX_FRAME_LOOP_FRAMES = 60;
export const FRAME_LOOP_MAX_FPS = 15;

export function buildFrameLoopChildren(opts: {
  videoId: string;
  frameCount: number;
  fps: number;
  framePrefix: string;
  frameExtension: string;
  frameFiles?: string[];
  width: number;
  height: number;
  contentsScale?: number;
}): AnyLayer[] {
  const count = Math.max(1, Math.floor(opts.frameCount));
  const fps = Math.max(1, opts.fps || 15);
  const duration = count / fps;
  const slice = 1 / count;
  const eps = Math.min(0.001, slice / 10);
  const children: AnyLayer[] = [];
  for (let i = 0; i < count; i++) {
    const childId = `${opts.videoId}_frame_${i}`;
    children.push({
      id: childId,
      name: `帧${i + 1}`,
      type: "image",
      src: `assets/${opts.frameFiles?.[i] ? String(opts.frameFiles[i]).split("/").pop() : `${opts.framePrefix}${i}${opts.frameExtension}`}`,
      size: { w: opts.width, h: opts.height },
      position: { x: opts.width / 2, y: opts.height / 2 },
      zPosition: i,
      fit: "fill",
      visible: true,
      opacity: i === 0 ? 1 : 0,
      ...(opts.contentsScale !== undefined ? { contentsScale: opts.contentsScale } : {}),
      animations: [{
        enabled: true,
        keyPath: "opacity",
        // 自己那一格亮、其余灭。格子位置直接写进 keyTimes（不用 beginTime
        // 错相：导出转 timeOffset 后相位方向会反，帧序就倒了）。
        values: i === 0 ? [1, 1, 0, 0] : [0, 1, 1, 0],
        keyTimes: i === 0
          ? [0, slice - eps, slice, 1]
          : [0, i * slice, (i + 1) * slice - eps, Math.min(1, (i + 1) * slice)],
        durationSeconds: Math.round(duration * 1000) / 1000,
        fillMode: "both",
        infinite: 1,
        speed: 1,
        calculationMode: "discrete",
        beginTimeSeconds: 0,
      }],
    } as AnyLayer);
  }
  return children;
}
