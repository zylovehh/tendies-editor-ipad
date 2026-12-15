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
      name: childId,
      type: "image",
      src: `assets/${opts.framePrefix}${i}${opts.frameExtension}`,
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
