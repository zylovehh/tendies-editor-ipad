import { Animation, KeyPath, Vec2, Size } from "@/lib/ca/types";

// 把编辑器里的关键帧动画转成浏览器自带的网页动画（WAAPI），
// 交给显卡算，不走 React 每帧重算。这是 V1.6 播放引擎的核心。
//
// 做法：动画值是绝对值（比如位置 x=274），而底层的静态 transform
// 已经带着基准值，所以 WAAPI 播的是“差值”：
//   位置/旋转 -> transform + composite 'add'（叠加在静态 transform 上）
//   透明度/背景色/宽高 -> 直接写绝对值，composite 'replace'
//
// 转不了的（渐变颜色、z 轴、离散模式）返回 null，走老路 JS 逐帧算。

type BaseValues = {
  x: number;
  y: number;
  rotation: number;
  rotationX: number;
  rotationY: number;
};

export type WaapiSpec = {
  // 一组动画对应一条 WAAPI 动画（bounds 拆成宽、高两条）
  property: string;
  keyframes: Keyframe[];
  options: KeyframeAnimationOptions;
  // 把时间轴时间（毫秒）换算成这条动画自己的 currentTime（毫秒）
  mapTime: (timelineMs: number) => number;
};

const EASINGS: Record<string, string> = {
  linear: "linear",
  easeIn: "cubic-bezier(0.42, 0, 1, 1)",
  easeOut: "cubic-bezier(0, 0, 0.58, 1)",
  easeInEaseOut: "cubic-bezier(0.42, 0, 0.58, 1)",
};

function offsetsFor(anim: Animation): number[] | undefined {
  const n = anim.values?.length ?? 0;
  if (n < 2) return undefined;
  if (anim.keyTimes && anim.keyTimes.length === n) return anim.keyTimes;
  return Array.from({ length: n }, (_, i) => i / (n - 1));
}

function cycleMs(anim: Animation): number {
  const dur = (anim.durationSeconds ?? 0) * 1000;
  return anim.autoreverses === 1 ? dur * 2 : dur;
}

function makeMapTime(anim: Animation, delayMs: number): (t: number) => number {
  const dur = (anim.durationSeconds ?? 0) * 1000;
  const speed = Number.isFinite(anim.speed) && (anim.speed ?? 0) > 0 ? (anim.speed as number) : 1;
  const cycle = cycleMs(anim);
  const repeatMs =
    anim.repeatDurationSeconds !== undefined ? anim.repeatDurationSeconds * 1000 : undefined;
  return (timelineMs: number) => {
    const local = (timelineMs - delayMs) * speed;
    if (local <= 0) return 0;
    if (anim.infinite === 1) return local % cycle;
    if (repeatMs !== undefined && repeatMs > 0) {
      if (local >= repeatMs) return cycle;
      return local % cycle;
    }
    if (local >= cycle) return cycle;
    return local;
  };
}

function makeOptions(anim: Animation, delayMs: number): KeyframeAnimationOptions {
  const dur = (anim.durationSeconds ?? 0) * 1000;
  const iterations =
    anim.infinite === 1
      ? Infinity
      : anim.repeatDurationSeconds !== undefined && dur > 0
        ? Math.max(1, anim.repeatDurationSeconds / (anim.durationSeconds ?? 1))
        : 1;
  return {
    duration: dur,
    delay: delayMs,
    iterations,
    direction: anim.autoreverses === 1 ? "alternate" : "normal",
    easing: EASINGS[anim.timingFunction ?? "linear"] ?? "linear",
    // 只向后填充：延迟期间显示第一帧；播完恢复基准值（和老路返回 null 一致）
    fill: "backwards",
  };
}

function keyframeList(
  values: number[],
  offsets: number[] | undefined,
  format: (v: number) => string,
  property: string
): Keyframe[] {
  return spanKeyframes(values.map((v, i) => ({
    [property]: format(v),
    ...(offsets ? { offset: offsets[i] } : {}),
  })));
}

// 关键帧要盖满 [0, 1]：浏览器对没盖满的关键帧会在 0 和 1 两端按“底层值”
// 补隐式关键帧——变形 scrub 的 keyTimes 是 [s, s+w1, s+w1+w2]（比如
// [0.1, 0.3, 0.4]），播到 1.0 时值会被拉回底层值 0，解锁态位移量出来是 0
// （实测：扫 currentTime 0→2000，值从 196.8 线性掉回 0；盖满 [0, 1] 的
// 那组全程稳在末值）。系统动画（Core Animation）是留住首尾值的，
// 所以这里把首尾值补到 0 和 1 两端，和真机行为一致。
function spanKeyframes(kfs: Keyframe[]): Keyframe[] {
  if (kfs.length < 2) return kfs;
  const first = kfs[0].offset;
  const last = kfs[kfs.length - 1].offset;
  if (first === undefined || last === undefined) return kfs; // 没写 offset 时浏览器自己均分，本来就盖满
  const out = [...kfs];
  if (first > 0) out.unshift({ ...kfs[0], offset: 0 });
  if (last < 1) out.push({ ...kfs[kfs.length - 1], offset: 1 });
  return out;
}

// 位移类动画（transform + composite 'add'）：播差值
function transformSpec(
  anim: Animation,
  values: number[],
  format: (v: number) => string,
  delayMs: number
): WaapiSpec {
  return {
    property: "transform",
    keyframes: keyframeList(values, offsetsFor(anim), format, "transform"),
    options: { ...makeOptions(anim, delayMs), composite: "add" },
    mapTime: makeMapTime(anim, delayMs),
  };
}

// 绝对值类动画（opacity / 颜色 / 宽高）：直接播绝对值
function replaceSpec(
  anim: Animation,
  keyframes: Keyframe[],
  delayMs: number
): WaapiSpec {
  return {
    property: "",
    keyframes,
    options: makeOptions(anim, delayMs),
    mapTime: makeMapTime(anim, delayMs),
  };
}

export function waapiSpecsFor(
  anim: Animation,
  base: BaseValues,
  useYUp: boolean,
  delayMs: number = 0
): WaapiSpec[] {
  if (!anim.enabled || !anim.values || anim.values.length < 2) return [];
  // 离散模式（一段跳变）WAAPI 不好表达，走老路
  if (anim.calculationMode === "discrete") return [];
  if ((anim.durationSeconds ?? 0) <= 0) return [];

  const nums = anim.values as number[];
  const flipY = useYUp ? -1 : 1;
  const flipRot = useYUp ? -1 : 1;
  const offsets = offsetsFor(anim);

  switch (anim.keyPath as KeyPath) {
    case "transform.rotation.z": {
      const baseRot = base.rotation;
      return [
        transformSpec(anim, nums, (v) => `rotate(${(v - baseRot) * flipRot}deg)`, delayMs),
      ];
    }
    case "transform.rotation.x": {
      // 静态 transform 里 rotationX 是取反的（rotateX(-x)），差值也要取反
      const baseRotX = base.rotationX;
      return [
        transformSpec(anim, nums, (v) => `rotateX(${-(v - baseRotX)}deg)`, delayMs),
      ];
    }
    case "transform.rotation.y": {
      const baseRotY = base.rotationY;
      return [
        transformSpec(anim, nums, (v) => `rotateY(${v - baseRotY}deg)`, delayMs),
      ];
    }
    case "position.x": {
      return [
        transformSpec(anim, nums, (v) => `translateX(${v - base.x}px)`, delayMs),
      ];
    }
    case "position.y": {
      return [
        transformSpec(anim, nums, (v) => `translateY(${(v - base.y) * flipY}px)`, delayMs),
      ];
    }
    case "position": {
      const vecs = anim.values as Vec2[];
      return [
        transformSpec(
          anim,
          vecs.map((_, i) => i),
          (i) => `translate(${vecs[i].x - base.x}px, ${(vecs[i].y - base.y) * flipY}px)`,
          delayMs
        ),
      ];
    }
    case "transform.translation.x": {
      // 本来就是位移差值，直接播
      return [
        transformSpec(anim, nums, (v) => `translateX(${v}px)`, delayMs),
      ];
    }
    case "transform.translation.y": {
      return [
        transformSpec(anim, nums, (v) => `translateY(${v * flipY}px)`, delayMs),
      ];
    }
    case "opacity": {
      return [
        replaceSpec(
          anim,
          keyframeList(nums, offsets, (v) => `${Math.max(0, Math.min(1, v))}`, "opacity"),
          delayMs
        ),
      ];
    }
    case "backgroundColor": {
      const strs = anim.values as string[];
      return [
        replaceSpec(
          anim,
          spanKeyframes(
            strs.map((v, i) => ({ backgroundColor: v, ...(offsets ? { offset: offsets[i] } : {}) }))
          ),
          delayMs
        ),
      ];
    }
    case "bounds": {
      const sizes = anim.values as Size[];
      return [
        replaceSpec(
          anim,
          spanKeyframes(
            sizes.map((v, i) => ({ width: `${v.w}px`, ...(offsets ? { offset: offsets[i] } : {}) }))
          ),
          delayMs
        ),
        replaceSpec(
          anim,
          spanKeyframes(
            sizes.map((v, i) => ({ height: `${v.h}px`, ...(offsets ? { offset: offsets[i] } : {}) }))
          ),
          delayMs
        ),
      ];
    }
    default:
      // colors（渐变）、zPosition、anchorPoint：走老路
      return [];
  }
}

// 这条动画能不能走 WAAPI；不能的留在老路 JS 逐帧算
export function isWaapiMappable(anim: Animation): boolean {
  if (!anim.enabled || !anim.values || anim.values.length < 2) return false;
  if (anim.calculationMode === "discrete") return false;
  if ((anim.durationSeconds ?? 0) <= 0) return false;
  switch (anim.keyPath as KeyPath) {
    case "transform.rotation.z":
    case "transform.rotation.x":
    case "transform.rotation.y":
    case "position":
    case "position.x":
    case "position.y":
    case "transform.translation.x":
    case "transform.translation.y":
    case "opacity":
    case "backgroundColor":
    case "bounds":
      return true;
    default:
      return false;
  }
}
