// 状态切换动画（LKStateTransition）求值：兰叶花开这种开花、长大就是靠切换动画。
// 一个切换描述从一个状态到另一个状态时，各图层属性怎么随时间变。
// 关键帧是 <values> 里的一串数字 + <keyTimes> 时间点（0-1）。
import type { CAStateTransition, CAStateTransitionAnim } from "@/lib/ca/types";
import type { AnyLayer } from "@/lib/ca/types";
import { findById } from "@/lib/editor/layer-utils";

// 在一组切换里找从 fromState 到 toState 的那条（名字可能带 Light/Dark 后缀）。
export function findTransition(
  transitions: CAStateTransition[] | undefined,
  fromState: string,
  toState: string
): CAStateTransition | undefined {
  if (!transitions) return undefined;
  const norm = (s: string) => s.replace(/\s(Light|Dark)$/, "");
  return transitions.find((t) => {
    const f = norm(t.fromState || "");
    const to = norm(t.toState || "");
    return f === norm(fromState) && to === norm(toState);
  });
}

// 切换的总时长（取各元素动画里最长的 duration，默认 1 秒）。
export function transitionDuration(t: CAStateTransition | undefined): number {
  if (!t) return 0;
  let max = 0;
  for (const el of t.elements || []) {
    const d = el.animation?.duration;
    if (typeof d === "number" && d > max) max = d;
  }
  return max > 0 ? max : 1;
}

// 求一个关键帧动画在时间 t（秒）的值。values 是数字串，keyTimes 是 0-1 的时间点。
// 没有 keyTimes 时按帧数均匀分。支持循环/来回（和 viewer-record 的 animationValueAt 同一套逻辑）。
// 基础动画（CABasicAnimation）没有 <values>，只有 fromValue/toValue：按时间线性插值。
function keyframeValueAt(anim: CAStateTransitionAnim, t: number): number {
  const values = (anim.values as number[]) || [];
  const duration = anim.duration || 1;
  if (values.length === 0) {
    if (typeof anim.fromValue === "number" && typeof anim.toValue === "number") {
      const u = duration > 0 ? Math.min(Math.max(t / duration, 0), 1) : 1;
      return anim.fromValue + (anim.toValue - anim.fromValue) * u;
    }
    return 0;
  }
  if (values.length === 1) return values[0];
  const keyTimes = (anim.keyTimes as number[]) || [];
  // 时间归一化到 0-1
  let u = duration > 0 ? t / duration : 0;
  if (u <= 0) return values[0];
  if (u >= 1) return values[values.length - 1];
  if (keyTimes.length === values.length) {
    // 按 keyTimes 找所在段，做线性插值
    for (let i = 0; i < keyTimes.length - 1; i++) {
      const t0 = keyTimes[i];
      const t1 = keyTimes[i + 1];
      if (u >= t0 && u <= t1) {
        const f = t1 > t0 ? (u - t0) / (t1 - t0) : 0;
        return values[i] + (values[i + 1] - values[i]) * f;
      }
    }
    return values[values.length - 1];
  }
  // 无 keyTimes：按帧数均匀分
  const pos = u * (values.length - 1);
  const i = Math.floor(pos);
  const f = pos - i;
  return values[i] + (values[Math.min(i + 1, values.length - 1)] - values[i]) * f;
}

// 把一条切换在时间 t 的效果应用到图层树上（返回新树，不改原树）。
// keyPath 支持：transform.scale（乘尺寸）、transform.rotation.z（弧度转角度）、position.x/y、opacity，
// 还有 timeOffset（秒）：切状态时 scrub 子树动画的时间点，比奇堡的开箱就靠它。
export function applyTransitionAt(
  layers: AnyLayer[],
  transition: CAStateTransition | undefined,
  t: number
): AnyLayer[] {
  if (!transition) return layers;
  const rootCopy = structuredClone(layers);
  for (const el of transition.elements || []) {
    const anim = el.animation;
    // 关键帧动画要有 values，基础动画要有 from/to 值，两样都没有才跳过。
    const hasValues = !!anim?.values && (anim.values as number[]).length > 0;
    const hasBasic = typeof anim?.fromValue === "number" && typeof anim?.toValue === "number";
    if (!anim || (!hasValues && !hasBasic)) continue;
    const target = findById(rootCopy, el.targetId);
    if (!target) continue;
    const v = keyframeValueAt(anim, t);
    const kp = (el.keyPath || "").toLowerCase();
    if (kp === "transform.scale") {
      (target as any).scale = v;
    } else if (kp === "transform.scale.xy") {
      (target as any).scale = v;
    } else if (kp === "transform.scale.x") {
      (target as any).scaleX = v;
    } else if (kp === "transform.scale.y") {
      (target as any).scaleY = v;
    } else if (kp === "transform.rotation" || kp === "transform.rotation.z") {
      // 切换里的旋转是弧度，图层模型里是角度
      (target as any).rotation = (v * 180) / Math.PI;
    } else if (kp === "position.x") {
      (target as any).position = { ...(target as any).position, x: v };
    } else if (kp === "position.y") {
      (target as any).position = { ...(target as any).position, y: v };
    } else if (kp === "opacity") {
      (target as any).opacity = v;
    } else if (kp === "timeoffset") {
      // 图层自己的 timeOffset：渲染时子树动画按这个时间点定格/ scrub。
      (target as any).timeOffset = v;
    } else if (kp === "zposition") {
      // 同步视频的帧切换：zPosition 决定哪帧在最上（初值第 0 帧在最上、终值末帧在最上），
      // 拖动求值时跟着 progress 插值，视频才停在中间帧；以前这里没认这条，
      // 拖一步 zPosition 就留在目标态的终值，视频直接跳末帧。
      (target as any).zPosition = v;
    }
  }
  return rootCopy;
}

// 从切换的 toValue 反推每个状态的稳态 timeOffset：切到某状态停稳后，
// 该层 timeOffset 就该是这个值（比奇堡：Locked=1、Unlock=2、Sleep=0）。
// 只有所有进这个状态的切换 toValue 一致时才认，不一致就不认（不瞎猜）。
export function settledTimeOffsets(
  transitions: CAStateTransition[] | undefined
): Record<string, Record<string, number>> {
  const collected: Record<string, Record<string, number[]>> = {};
  for (const t of transitions || []) {
    const toBase = (t.toState || "").replace(/\s(Light|Dark)$/, "");
    if (!toBase) continue;
    for (const el of t.elements || []) {
      if ((el.keyPath || "").toLowerCase() !== "timeoffset") continue;
      // toValue 没有就用关键帧末值：关键帧写法的切换同样定稳态。
      const vals = el.animation?.values as number[] | undefined;
      const v = typeof el.animation?.toValue === "number"
        ? el.animation.toValue
        : (vals && vals.length ? vals[vals.length - 1] : undefined);
      if (typeof v !== "number") continue;
      const byTarget = (collected[el.targetId] ??= {});
      (byTarget[toBase] ??= []).push(v);
    }
  }
  const out: Record<string, Record<string, number>> = {};
  for (const [targetId, byState] of Object.entries(collected)) {
    for (const [state, vs] of Object.entries(byState)) {
      if (vs.every((v) => v === vs[0])) {
        (out[targetId] ??= {})[state] = vs[0];
      }
    }
  }
  return out;
}

// 把稳态 timeOffset 写进图层树（返回新树，不改原树）：停在某状态时，
// 该层子树的动画就定格在这个时间点，不会弹回时间轴时间。
export function applySettledTimeOffsets(
  layers: AnyLayer[],
  transitions: CAStateTransition[] | undefined,
  state: string
): AnyLayer[] {
  const settled = settledTimeOffsets(transitions);
  const targetIds = Object.keys(settled);
  if (targetIds.length === 0) return layers;
  const base = (state || "").replace(/\s(Light|Dark)$/, "");
  const rootCopy = structuredClone(layers);
  for (const targetId of targetIds) {
    const v = settled[targetId][base];
    if (typeof v !== "number") continue;
    const target = findById(rootCopy, targetId);
    if (!target) continue;
    (target as any).timeOffset = v;
  }
  return rootCopy;
}
