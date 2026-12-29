// 特效带上滑进度：特效根图层变时间轴（speed=0 定格 + timeOffset 覆盖），
// 手指上滑时主管喂连续解锁进度，切换动画把 timeOffset 从锁屏值刷到解锁值，
// 特效子图层的动画跟着进度走——滑多少动多少、停住不动、回滑倒退，
// 不自己循环播。跟开花/一滑就透明同一套时间轴写法，预览和导出都认：
// 预览靠 stateTransitions 里的 timeOffset 切换 scrub 子树（LayerRenderer
// 按祖先 timeOffset 定格），导出靠三态 timeOffset 覆盖派生切换
// （export-ca buildTransitions），两边不用另写。
import type { AnyLayer, CAStateTransition } from "../ca/types";

// 时间轴总长：取特效子图层动画里最长的一条时长，上滑全程走完这一趟。
// 没有动画的特效给 2 秒（跟开花时间轴一样）。
export function effectProgressDuration(root: AnyLayer): number {
  let max = 0;
  const walk = (l: AnyLayer) => {
    for (const a of l.animations || []) {
      const d = (a as any).durationSeconds;
      if (typeof d === "number" && d > max) max = d;
    }
    for (const c of l.children || []) walk(c);
  };
  walk(root);
  return max > 0 ? Math.round(max * 1000) / 1000 : 2;
}

// 解锁端 timeOffset：走满一趟但差一口气，不然循环动画在终点绕回起点、
// 特效弹回开头样子（一滑就透明踩过的坑）。
export function effectProgressEnd(duration: number): number {
  return Math.max(0, Math.round((duration - 0.01) * 1000) / 1000);
}

// 打开/关掉进度：只改根图层本身（speed/timeOffset/actions + 标记），
// 子图层动画一条不动。关掉恢复成正常循环播的样子。
export function applyEffectProgress(root: AnyLayer, on: boolean): AnyLayer {
  if (on) {
    return {
      ...root,
      fxProgress: true,
      speed: 0,
      timeOffset: 0,
      actions: [
        {
          type: "CABasicAnimation",
          keyPath: "timeOffset",
          duration: 2,
          fillMode: "both",
          removedOnCompletion: 1,
        },
      ],
    } as AnyLayer;
  }
  const next: any = { ...root, fxProgress: false, speed: 1 };
  delete next.timeOffset;
  delete next.actions;
  return next as AnyLayer;
}

export function effectProgressOn(root: AnyLayer | undefined): boolean {
  if (!root) return false;
  return (root as any).fxProgress === true || ((root as any).speed === 0 && (root as any).timeOffset !== undefined);
}

// 三态覆盖：opacity 管锁屏/桌面开关（九个状态名全写，分态项目也生效），
// 进度开时再加 timeOffset（Locked/Sleep 在起点、Unlock 走满）。
export function effectOverridesFor(
  rootId: string,
  locked: boolean,
  home: boolean,
  progress: boolean,
  duration: number,
  // 桌面循环层传 0：休眠隐藏，不跟锁屏开关走。不传保持老行为（休眠跟锁屏）。
  sleepOpacity?: number,
): Record<string, Array<{ targetId: string; keyPath: string; value: string | number }>> {
  const end = effectProgressEnd(duration);
  const at = (on: boolean, timeOffset: number) => atValue(on ? 1 : 0, timeOffset);
  const atValue = (opacity: number, timeOffset: number) => {
    const list: Array<{ targetId: string; keyPath: string; value: string | number }> = [
      { targetId: rootId, keyPath: "opacity", value: opacity },
    ];
    if (progress) list.push({ targetId: rootId, keyPath: "timeOffset", value: timeOffset });
    return list;
  };
  return {
    Locked: at(locked, 0),
    "Locked Light": at(locked, 0),
    "Locked Dark": at(locked, 0),
    Unlock: at(home, end),
    "Unlock Light": at(home, end),
    "Unlock Dark": at(home, end),
    Sleep: sleepOpacity === undefined ? at(locked, 0) : atValue(sleepOpacity, 0),
    "Sleep Light": sleepOpacity === undefined ? at(locked, 0) : atValue(sleepOpacity, 0),
    "Sleep Dark": sleepOpacity === undefined ? at(locked, 0) : atValue(sleepOpacity, 0),
  };
}

// 预览用的状态切换：上滑时 timeOffset 跟手指进度走（DevicePreview 按
// progress 求值），回锁刷回来。导出那边从覆盖派生同一套，不用这份。
export function effectProgressTransitionsFor(rootId: string, duration: number): CAStateTransition[] {
  const end = effectProgressEnd(duration);
  const el = (from: number, to: number, dur: number) => ({
    targetId: rootId,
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
  return [
    { fromState: "Locked", toState: "Unlock", elements: [el(0, end, 2)] },
    { fromState: "Sleep", toState: "Unlock", elements: [el(0, end, 2)] },
    { fromState: "Unlock", toState: "Locked", elements: [el(end, 0, 1.6)] },
    { fromState: "Unlock", toState: "Sleep", elements: [el(end, 0, 1.6)] },
    { fromState: "Locked", toState: "Sleep", elements: [] },
    { fromState: "Sleep", toState: "Locked", elements: [] },
  ] as CAStateTransition[];
}
