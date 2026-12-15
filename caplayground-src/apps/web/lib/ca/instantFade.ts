// 一滑就透明：图层开关，打开后这层及其子图层的不透明度 scrub 改成
// 时间轴一开始就掉完（keyTimes [0, 秒数/动画时长]、值 [1, 0]），
// 手指刚一动就透明，回锁到最后同样长的时间才重新出现。
// 9143 瞬间透明版同款做法（opacity keyTimes [0, 0.05]、值 [1, 0]，
// 所有块都一样，位移和缩放保持原样），编辑器里点一下就能设，不用手工打包。
// 实现是改数据本身（不改预览和导出）：预览 WAAPI 和导出序列化都直接读
// 图层上的 keyTimes/values，改完两边自动就是一滑就透明；关掉从存的
// 原始关键帧恢复。开关和时长跟着图层进 project.json。
//
// 不透明度按状态单独存（V1.12.11 修）：只改图层本身的 opacity 是全状态共用，
// 改一个等于改全部；只靠一条 timeOffset 驱动的 scrub 也分不出 Locked 和
// Sleep（它俩 timeOffset 都是 0，scrub 在 0 处只能读一个值 1），Sleep 的
// 不透明度覆盖写 0 也会被 scrub 盖成 1，休眠透明永远不生效。所以打开时
// 三态各写一份不透明度覆盖（Locked 1 / Unlock 0 / Sleep 0），并且 Sleep
// 的 timeOffset 写 2 不写 0——scrub 在 2 处读 0，跟 Sleep 的覆盖对得上，
// Locked 0 读 1、Unlock 2 读 0 也都对得上。跟开花 darkMask 一个路子。
// scrub 再加 infinite: 0（不循环）：不写它序列化默认 repeatCount="inf"，
// timeOffset 走到 2（= 动画时长）时 scrub 绕回起点、opacity 回到 1，人影弹回来。
// 关掉时不透明度覆盖按打开前抄的原件恢复（没有原件的删掉），别留我们写的 0/1。
import type { Animation, AnyLayer, CAStateTransition, LayerAction } from "./types";
import { BLOOM_RELOCK_SECONDS, BLOOM_TIMELINE_SECONDS } from "../bloom";

// 默认透明时长（秒）：9143 瞬间透明版同款。
export const INSTANT_FADE_DEFAULT_SECONDS = 0.1;
// 可调范围（秒）：最快 0 秒（手指刚一上滑就已经透明，一点延迟都没有）、最慢 1 秒。
export const INSTANT_FADE_MIN_SECONDS = 0;
export const INSTANT_FADE_MAX_SECONDS = 1;
// 一滑就透明的时间轴总长（秒）：跟变形时间轴一样是 2 秒，
// 透明时长换算 keyTimes 时除的就是它。
export const INSTANT_FADE_TIMELINE_SECONDS = BLOOM_TIMELINE_SECONDS;

export function clampInstantFadeSeconds(v: number): number {
  if (!Number.isFinite(v)) return INSTANT_FADE_DEFAULT_SECONDS;
  return Math.min(
    INSTANT_FADE_MAX_SECONDS,
    Math.max(INSTANT_FADE_MIN_SECONDS, Math.round(v * 100) / 100),
  );
}

// 透明时长换算成 scrub 的 keyTimes：[0, 秒数/动画时长]。
// 变形时间轴是 2 秒，0.1 秒就是 [0, 0.05]，0.5 秒就是 [0, 0.25]。
// 0 秒不能写 [0, 0]：两个关键帧同点时，锁屏 timeOffset=0 会取后一个值 0，
// 幽灵在锁屏上就直接没了（探针实测；真机 CA 对零长段也是取末值）。
// 所以 0 秒按 1 毫秒算（2 秒轴上是 0.0005）——不到一帧，人感觉不到延迟，
// 锁屏还是 1，手指一动就是 0。
export function instantFadeKeyTimes(seconds: number, durationSeconds?: number): [number, number] {
  const dur = durationSeconds && durationSeconds > 0 ? durationSeconds : INSTANT_FADE_TIMELINE_SECONDS;
  const kt = Math.min(1, Math.max(0.001 / dur, seconds / dur));
  return [0, Math.round(kt * 1000000) / 1000000];
}

// 一滑就透明补的不透明度 scrub：时间轴一开始就掉完。
// infinite: 0（不循环）：不写它序列化默认 repeatCount="inf"，timeOffset 走到
// 2（= 动画时长）时 scrub 绕回起点、opacity 回到 1，解锁完人影弹回来。
// 开花那套 scrub（darkMask）和手工做的 9143 瞬间透明版都是这个写法。
export function instantFadeOpacityAnim(seconds: number): Animation {
  const [k0, k1] = instantFadeKeyTimes(seconds, INSTANT_FADE_TIMELINE_SECONDS);
  return {
    enabled: true,
    keyPath: "opacity",
    values: [1, 0],
    keyTimes: [k0, k1],
    durationSeconds: INSTANT_FADE_TIMELINE_SECONDS,
    fillMode: "both",
    calculationMode: "linear",
    infinite: 0,
    repeatDurationSeconds: INSTANT_FADE_TIMELINE_SECONDS,
    instantFadeAdded: true,
  };
}

// 这条动画能不能被一滑就透明改：只有 opacity scrub 才行，
// 循环播的（一闪一闪那种）不是解锁 scrub，别动它。
function isInstantFadeTarget(anim: Animation): boolean {
  return (
    anim.keyPath === "opacity" &&
    Array.isArray(anim.values) &&
    anim.values.length >= 2 &&
    (anim as any).infinite !== 1
  );
}

function applyInstantFadeToAnim(anim: Animation, on: boolean, seconds: number): Animation {
  if (!isInstantFadeTarget(anim)) return anim;
  if (on) {
    // 原始关键帧只存一次（已存过的不覆盖），再改成瞬间掉完。
    // 补的那条（instantFadeAdded）没有原件，关掉时整条删掉，不走这里恢复。
    // infinite 也一起存：改的时候把它钉成 0（不循环），不然 timeOffset 走到
    // 2（= 动画时长）时 scrub 绕回起点、opacity 回到 1，人影弹回来。
    const orig = (anim as any).instantFadeOrig ?? {
      keyTimes: anim.keyTimes ? [...anim.keyTimes] : undefined,
      values: [...(anim.values as any[])],
      infinite: (anim as any).infinite,
      repeatDurationSeconds: (anim as any).repeatDurationSeconds,
    };
    const [k0, k1] = instantFadeKeyTimes(seconds, (anim as any).durationSeconds);
    const dur = (anim as any).durationSeconds && (anim as any).durationSeconds > 0
      ? (anim as any).durationSeconds
      : INSTANT_FADE_TIMELINE_SECONDS;
    return { ...anim, keyTimes: [k0, k1], values: [1, 0], infinite: 0, repeatDurationSeconds: dur, instantFadeOrig: orig };
  }
  const orig = (anim as any).instantFadeOrig;
  if (!orig) return anim;
  const { instantFadeOrig: _drop, ...rest } = anim as any;
  const out: any = { ...rest, keyTimes: orig.keyTimes, values: orig.values };
  if (orig.infinite === undefined) delete out.infinite;
  else out.infinite = orig.infinite;
  if (orig.repeatDurationSeconds === undefined) delete out.repeatDurationSeconds;
  else out.repeatDurationSeconds = orig.repeatDurationSeconds;
  return out;
}

// 时间轴的默认动作（跟 morphTimeline 一模一样）：timeOffset 被改时 2 秒刷过去。
export function instantFadeTimeOffsetAction(): LayerAction {
  return {
    type: "CABasicAnimation",
    keyPath: "timeOffset",
    duration: INSTANT_FADE_TIMELINE_SECONDS,
    fillMode: "both",
    removedOnCompletion: 1,
  };
}

// 这层自己补时间轴时要写的状态覆盖：timeOffset + 不透明度，三态各自一份。
// 不透明度必须按状态单独存（只改图层本身的 opacity 是全状态共用，改一个等于改全部）。
// Sleep 的 timeOffset 是 2 不是 0：一条 timeOffset 驱动的 scrub 分不出 Locked 和
// Sleep（它俩 timeOffset 都是 0，scrub 在 0 处只能读一个值 1），Sleep 的不透明度
// 覆盖写 0 也会被 scrub 盖成 1，休眠透明永远不生效。Sleep 走 2，scrub 在 2 处读 0，
// 跟 Sleep 的不透明度覆盖 0 对得上；Locked 0 读 1、Unlock 2 读 0，也都对得上。
// 跟开花 darkMask 一个路子：scrub 在每个态的 timeOffset 处读到的值 = 该态的不透明度覆盖。
// 导出时 timeOffset 切换就是从这份覆盖派生的，预览里没切换时也靠它线性插值。
export function instantFadeTimelineOverrides(layerId: string): Record<string, Array<{ targetId: string; keyPath: string; value: number }>> {
  const at = (timeOffset: number, opacity: number) => [
    { targetId: layerId, keyPath: "timeOffset", value: timeOffset },
    { targetId: layerId, keyPath: "opacity", value: opacity },
  ];
  return { Locked: at(0, 1), Unlock: at(2, 0), Sleep: at(2, 0) };
}

// 一滑就透明自己那份不透明度覆盖值（关掉时认它：只删我们写的这几个值，
// 用户自己设过的不透明度不动）。跟 instantFadeTimelineOverrides 里写的同一份。
export const INSTANT_FADE_STATE_OPACITY: Record<string, number> = { Locked: 1, Unlock: 0, Sleep: 0 };

// 一滑就透明的状态切换（timeOffset 专用）：Sleep 的 timeOffset 是 2，不是开花
// 那套的 0，所以切换不能再用 bloomTransitionsFor（它写的是 Sleep 0→2 / 2→0，
// 播起来会先闪一下再透明/再出现）。Sleep↔Unlock 是 2→2（不用动，写出来只是
// 占位）；Locked↔Sleep 是空的（进出休眠直接跳，和导出 buildTransitions 写死的
// 那两条空 Locked↔Sleep、9140 原包一致）。播完都摘掉（removedOnCompletion=1），
// 靠目标态的模型值（timeOffset + 不透明度覆盖）留住，跟开花那套一个路子。
export function instantFadeTransitionsFor(layerId: string): CAStateTransition[] {
  const el = (from: number, to: number, dur: number) => ({
    targetId: layerId,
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
    { fromState: "Locked", toState: "Unlock", elements: [el(0, 2, INSTANT_FADE_TIMELINE_SECONDS)] },
    { fromState: "Sleep", toState: "Unlock", elements: [el(2, 2, INSTANT_FADE_TIMELINE_SECONDS)] },
    { fromState: "Unlock", toState: "Locked", elements: [el(2, 0, BLOOM_RELOCK_SECONDS)] },
    { fromState: "Unlock", toState: "Sleep", elements: [el(2, 2, BLOOM_RELOCK_SECONDS)] },
    { fromState: "Locked", toState: "Sleep", elements: [] },
    { fromState: "Sleep", toState: "Locked", elements: [] },
  ];
}

export type InstantFadeOptions = {
  // 这层不在任何时间轴里时才传 true：把这层自己补成时间轴
  //（speed 0 + timeOffset 0 + actions），解锁 scrub 才推得动它。
  // 已经在 morphTimeline 里面的层不要传——祖先的 timeOffset 已经在推它了，
  // 再补一个自己的 timeOffset 会盖掉祖先的，别的 scrub 全乱掉。
  addTimeline?: boolean;
};

// 把一层及其子图层的不透明度 scrub 改成/恢复一滑就透明。不改输入，返回新子树。
// 打开时：已有 opacity scrub 的改关键帧；没有的补一条；顶层按需补时间轴。
// 关掉时：补的那条删掉，改过的恢复原件，补的时间轴按原件恢复。
export function applyInstantFade(
  layer: AnyLayer,
  on: boolean,
  seconds: number,
  opts?: InstantFadeOptions,
): AnyLayer {
  const secs = clampInstantFadeSeconds(seconds);
  const walk = (l: AnyLayer): AnyLayer => {
    let animations = l.animations?.map((a) => applyInstantFadeToAnim(a, on, secs));
    if (on) {
      // 没有能改的 opacity scrub 就补一条，不然开关开了也白开。
      const hasTarget = (animations ?? []).some((a) => isInstantFadeTarget(a));
      if (!hasTarget) {
        animations = [...(animations ?? []), instantFadeOpacityAnim(secs)];
      }
    } else {
      // 关掉：补的那条整条删掉（只删补的这一条，不动原来就有的）。
      animations = (animations ?? []).filter((a) => !(a as any).instantFadeAdded);
    }
    return {
      ...l,
      animations,
      children: l.children?.map(walk),
    };
  };
  const next = walk(layer);
  // 顶层时间轴：只在打开、调用方说要补、且这层自己还不是时间轴时才加。
  if (on && opts?.addTimeline && (layer as any).speed !== 0) {
    return {
      ...next,
      instantFade: on,
      instantFadeSeconds: secs,
      speed: 0,
      timeOffset: 0,
      actions: [instantFadeTimeOffsetAction()],
      instantFadeTimelineAdded: true,
      instantFadeOrigTimeline: {
        speed: (layer as any).speed,
        timeOffset: (layer as any).timeOffset,
        actions: (layer as any).actions ? [...(layer as any).actions] : undefined,
      },
    };
  }
  if (!on && (layer as any).instantFadeTimelineAdded) {
    const orig = (layer as any).instantFadeOrigTimeline ?? {};
    const restored: AnyLayer = { ...next, instantFade: on, instantFadeSeconds: secs, instantFadeTimelineAdded: false };
    if (orig.speed === undefined) delete (restored as any).speed;
    else (restored as any).speed = orig.speed;
    if (orig.timeOffset === undefined) delete (restored as any).timeOffset;
    else (restored as any).timeOffset = orig.timeOffset;
    if (orig.actions === undefined) delete (restored as any).actions;
    else (restored as any).actions = orig.actions;
    delete (restored as any).instantFadeOrigTimeline;
    return restored;
  }
  return { ...next, instantFade: on, instantFadeSeconds: secs };
}
