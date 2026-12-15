import { useEffect, useMemo, useState } from "react";
import { useTimelineControls } from "@/context/TimelineContext";
import { Animation, Vec2, Size, CalculationMode, TimingFunction, GradientColor } from "@/lib/ca/types";
import { lerpColor } from "@/lib/editor/layer-utils";
import { isWaapiMappable } from "@/lib/editor/waapi";

type KeyframeValue = number | Vec2 | Size | string | GradientColor[];

function cubicBezier(p1x: number, p1y: number, p2x: number, p2y: number): (t: number) => number {
  const NEWTON_ITERATIONS = 4;
  const NEWTON_MIN_SLOPE = 0.001;
  const SUBDIVISION_PRECISION = 0.0000001;
  const SUBDIVISION_MAX_ITERATIONS = 10;

  const ax = 1.0 - 3.0 * p2x + 3.0 * p1x;
  const bx = 3.0 * p2x - 6.0 * p1x;
  const cx = 3.0 * p1x;

  const ay = 1.0 - 3.0 * p2y + 3.0 * p1y;
  const by = 3.0 * p2y - 6.0 * p1y;
  const cy = 3.0 * p1y;

  const sampleCurveX = (t: number) => ((ax * t + bx) * t + cx) * t;
  const sampleCurveY = (t: number) => ((ay * t + by) * t + cy) * t;
  const sampleCurveDerivativeX = (t: number) => (3.0 * ax * t + 2.0 * bx) * t + cx;

  const solveCurveX = (x: number): number => {
    let t2 = x;
    for (let i = 0; i < NEWTON_ITERATIONS; i++) {
      const slope = sampleCurveDerivativeX(t2);
      if (Math.abs(slope) < NEWTON_MIN_SLOPE) break;
      const currentX = sampleCurveX(t2) - x;
      t2 -= currentX / slope;
    }

    let t0 = 0.0;
    let t1 = 1.0;
    t2 = x;

    if (t2 < t0) return t0;
    if (t2 > t1) return t1;

    for (let i = 0; i < SUBDIVISION_MAX_ITERATIONS; i++) {
      const currentX = sampleCurveX(t2);
      if (Math.abs(currentX - x) < SUBDIVISION_PRECISION) return t2;
      if (x > currentX) {
        t0 = t2;
      } else {
        t1 = t2;
      }
      t2 = (t1 - t0) * 0.5 + t0;
    }

    return t2;
  };

  return (x: number) => {
    if (p1x === p1y && p2x === p2y) return x;
    if (x <= 0) return 0;
    if (x >= 1) return 1;
    return sampleCurveY(solveCurveX(x));
  };
}

const timingFunctions: Record<TimingFunction, (t: number) => number> = {
  linear: (t) => t,
  easeIn: cubicBezier(0.42, 0, 1.0, 1.0),
  easeOut: cubicBezier(0, 0, 0.58, 1.0),
  easeInEaseOut: cubicBezier(0.42, 0, 0.58, 1.0),
};

function buildKeyTimes(count: number, customKeyTimes?: number[], discrete: boolean = false): number[] {
  if (customKeyTimes && customKeyTimes.length === count) {
    return customKeyTimes;
  }
  if (discrete) {
    return Array.from({ length: count }, (_, i) => i / count);
  }
  return Array.from({ length: count }, (_, i) => i / (count - 1));
}

function interpolateKeyframe(
  keyframes: KeyframeValue[],
  autoreverses: boolean,
  durationMs: number,
  speed: number,
  delayMs: number,
  currentTime: number,
  infinite: boolean,
  repeatDurationMs: number | undefined,
  calculationMode: CalculationMode = 'linear',
  timingFunction: TimingFunction = 'linear',
  keyTimes?: number[],
  // 定格时末帧要留住：播到头返回 null 会掉回基准值（和 WAAPI fill backwards 一个毛病）。
  // 只有 timeShiftMs 定格这一路传 true，正常播放仍返回 null、播完回基准值。
  holdEnd: boolean = false
): KeyframeValue | null {
  if (!keyframes || keyframes.length < 2) {
    return (keyframes[0] as KeyframeValue) ?? 0;
  }

  const isDiscrete = calculationMode === 'discrete';
  const forwardKeyTimes = buildKeyTimes(keyframes.length, keyTimes, isDiscrete);

  if (currentTime < delayMs) {
    return keyframes[0];
  }

  const cycleMs = autoreverses ? durationMs * 2 : durationMs;
  const effectiveSpeed = Number.isFinite(speed) && speed > 0 ? speed : 1;
  const tGlobal = (currentTime - delayMs) * effectiveSpeed;

  let adjustedTime: number;
  if (infinite) {
    adjustedTime = tGlobal % cycleMs;
  } else if (repeatDurationMs !== undefined && repeatDurationMs > 0) {
    if (tGlobal >= repeatDurationMs) {
      if (!holdEnd) return null;
      // 定格：停在重复总时长那一刻对应的周期内位置
      const clamped = repeatDurationMs % cycleMs;
      adjustedTime = clamped === 0 ? cycleMs : clamped;
    } else {
      adjustedTime = tGlobal % cycleMs;
    }
  } else {
    if (tGlobal >= cycleMs) {
      // 定格：停在周期末尾（末帧），不掉回基准值
      if (!holdEnd) return null;
      adjustedTime = cycleMs;
    } else {
      adjustedTime = tGlobal;
    }
  }

  const easing = timingFunctions[timingFunction] || timingFunctions.linear;

  let easedKeyTime: number;
  let path: KeyframeValue[];
  let pathKeyTimes: number[];

  if (!autoreverses) {
    const normalizedTime = adjustedTime / durationMs;
    easedKeyTime = easing(Math.max(0, Math.min(1, normalizedTime)));
    path = keyframes;
    pathKeyTimes = forwardKeyTimes;
  } else {
    const inForwardHalf = adjustedTime < durationMs;

    if (inForwardHalf) {
      const localTime = adjustedTime / durationMs;
      easedKeyTime = easing(Math.max(0, Math.min(1, localTime)));
    } else {
      const localTime = (adjustedTime - durationMs) / durationMs;
      easedKeyTime = easing(Math.max(0, Math.min(1, 1 - localTime)));
    }
    path = keyframes;
    pathKeyTimes = forwardKeyTimes;
  }

  if (calculationMode === 'discrete') {
    let discreteIndex = path.length - 1;
    for (let i = path.length - 1; i >= 0; i--) {
      if (easedKeyTime >= pathKeyTimes[i]) {
        discreteIndex = i;
        break;
      }
    }
    return path[discreteIndex];
  }

  let segIndex = 0;
  while (segIndex < pathKeyTimes.length - 1 && easedKeyTime >= pathKeyTimes[segIndex + 1]) {
    segIndex++;
  }
  segIndex = Math.min(segIndex, path.length - 2);

  const a = path[segIndex];
  const b = path[segIndex + 1];

  const segStart = pathKeyTimes[segIndex];
  const segEnd = pathKeyTimes[segIndex + 1];
  const segDuration = segEnd - segStart;
  const segProgress = segDuration > 0 ? (easedKeyTime - segStart) / segDuration : 0;

  const u = Math.max(0, Math.min(1, segProgress));

  if (Array.isArray(a) && Array.isArray(b)) {
    if ((calculationMode as string) === 'discrete') return u < 0.5 ? a : b;
    const stopsA = a as GradientColor[];
    const stopsB = b as GradientColor[];
    const count = Math.min(stopsA.length, stopsB.length);
    return Array.from({ length: count }, (_, i) => {
      const sa = stopsA[i]; const sb = stopsB[i];
      const hex = lerpColor(sa.color, sb.color, u);
      const opacity = sa.opacity + (sb.opacity - sa.opacity) * u;
      return { color: hex, opacity };
    }) as GradientColor[];
  } else if (typeof a === "string" || typeof b === "string") {
    if (typeof a === "string" && typeof b === "string") {
      return lerpColor(a, b, u);
    }
    return u < 0.5 ? a : b;
  } else if (typeof a === "number" && typeof b === "number") {
    return a + (b - a) * u;
  } else if (typeof a === "object" && a && typeof b === "object" && b && "x" in a && "x" in b) {
    const va = a as Vec2;
    const vb = b as Vec2;
    return {
      x: va.x + (vb.x - va.x) * u,
      y: va.y + (vb.y - va.y) * u,
    };
  } else {
    const va = a as Size;
    const vb = b as Size;
    return {
      w: va.w + (vb.w - va.w) * u,
      h: va.h + (vb.h - va.h) * u,
    };
  }
}

// 只算 WAAPI 转不了的老路动画（渐变颜色、z 轴、离散模式等）。
// 能走 WAAPI 的动画由 use-waapi-animations 交给显卡播，不经过这里，
// 所以这个 hook 不再订阅每帧都变的时间轴状态，图层树播放时不重渲染。
// 只有带老路动画的图层自己用本地 rAF 驱动重渲染。
// timeShiftMs 有值时（祖先层 timeOffset 定住了）：动画定格在这个时间点，
// 不跟时间轴走——切锁屏/解锁时开箱动作就是靠它 scrub。
export default function useLayerAnimations(
  animations: Animation[] | undefined,
  delayMs: number = 0,
  timeShiftMs?: number
): Record<string, any> {
  const { isPlaying, currentTimeRef, seekVersion } = useTimelineControls();
  const [tickTime, setTickTime] = useState(0);

  const fallback = useMemo(
    () =>
      (animations ?? []).filter(
        (a) => a?.enabled && a?.keyPath && a?.values && a.values.length > 0 && !isWaapiMappable(a)
      ),
    [animations]
  );

  useEffect(() => {
    if (timeShiftMs !== undefined) return;
    if (!isPlaying || fallback.length === 0) return;
    let raf = 0;
    const loop = () => {
      setTickTime(currentTimeRef.current);
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [isPlaying, fallback.length, currentTimeRef, timeShiftMs]);

  // 有时间偏移就定格在偏移点；播放时用本地 tick，暂停时读时间轴当前时间（跳转会推 seekVersion 触发重算）
  const currentTime = timeShiftMs !== undefined ? timeShiftMs : isPlaying ? tickTime : currentTimeRef.current;

  const animationOverrides = useMemo(() => {
    const overrides: Record<string, number | string | GradientColor[]> = {};

    if (fallback.length === 0) {
      return overrides;
    }

    fallback.forEach((anim) => {
      if (!anim.enabled || !anim.keyPath || !anim.values || anim.values.length === 0) {
        return;
      }

      // beginTime：这条动画在父图层时间里的开始时间（秒）。有的包用它错开动画，
      // 不加它这类动画会全挤在开头同时开。（9138 的花苞是用 keyTimes 错开的，beginTime 都是 0。）
      const animDelayMs = delayMs + (anim.beginTimeSeconds ?? 0) * 1000;
      const animation = interpolateKeyframe(
        anim.values,
        anim.autoreverses === 1,
        (anim.durationSeconds ?? 0) * 1000,
        anim.speed ?? 1,
        animDelayMs,
        currentTime,
        anim.infinite === 1,
        anim.repeatDurationSeconds !== undefined ? anim.repeatDurationSeconds * 1000 : undefined,
        anim.calculationMode ?? 'linear',
        anim.timingFunction ?? 'linear',
        anim.keyTimes,
        timeShiftMs !== undefined
      );

      if (animation === null) {
        return;
      }

      if (anim.keyPath === 'position') {
        overrides['position.x'] = (animation as Vec2).x;
        overrides['position.y'] = (animation as Vec2).y;
      } else if (anim.keyPath === 'bounds') {
        overrides['bounds.size.width'] = (animation as Size).w;
        overrides['bounds.size.height'] = (animation as Size).h;
      } else if (anim.keyPath === 'colors') {
        overrides['colors'] = animation as GradientColor[];
      } else if (anim.keyPath === 'backgroundColor') {
        overrides['backgroundColor'] = animation as string;
      } else {
        overrides[anim.keyPath] = animation as number;
      }
    });

    return overrides;
  }, [fallback, currentTime, delayMs, seekVersion]);

  return animationOverrides;
}
