// 状态切换动画的默认写法：烘焙关键帧（照真机不抖的原包），不用弹簧。
//
// 以前导出默认给每个状态覆盖加 CASpringAnimation（damping 50 / mass 2 /
// stiffness 300 / duration 0.8 / mica_autorecalculatesDuration=1）加通配
// */* 切换。上滑解锁时主管按手指进度 scrub 切换，弹簧的时长会被
// mica_autorecalculatesDuration 按距离反复重算，进度映射不单调，画面
// 就一抖一抖（2026-12-23 哥哥真机报上滑抖动，纠正说是导出默认弹簧
// 的问题、不是壁纸本身）。原包（伦敦雨夜拆包实证）用的是
// CAKeyframeAnimation：57 个烘焙值 + keyTimes、calculationMode=linear、
// removedOnCompletion=1、fillMode=backwards，曲线是 smoothstep
// （3u²-2u³，u=0.25 时值 0.15625 与原包逐位对上），显式状态对、
// 不用通配。scrub 时进度到值是确定映射，不抖。
export function bakedTransitionAnimation(keyPath: string, from: number, to: number, duration: number) {
  const N = 57;
  const values: number[] = [];
  const keyTimes: number[] = [];
  for (let i = 0; i < N; i++) {
    const u = i / (N - 1);
    const s = u * u * (3 - 2 * u);
    values.push(from + (to - from) * s);
    keyTimes.push(u);
  }
  return {
    type: "CAKeyframeAnimation",
    keyPath,
    duration,
    removedOnCompletion: 1 as const,
    fillMode: "backwards",
    calculationMode: "linear",
    values,
    keyTimes,
  };
}

// 切换时长与 timeOffset 时间轴对齐（解锁 2 秒、回锁 1.6 秒，见
// export-ca 的 timeOffset 切换）：同一条切换里各元素时长不一致时，
// 短的先播完、长的还在 scrub，画面会一截一截跳。息屏/唤醒照原包
// 量级：Sleep→Locked 1.2 秒淡入、Locked→Sleep 1.6 秒淡出。
export function transitionDurationFor(fromState: string, toState: string): number {
  const base = (s: string) => s.replace(/\s(Light|Dark)$/, "");
  const f = base(fromState);
  const t = base(toState);
  if (t === "Unlock") return 2;
  if (f === "Unlock") return 1.6;
  if (f === "Sleep" && t === "Locked") return 1.2;
  return 1.6;
}

// speed 专用切换：全程保持起始值、最后一下才翻到目标值，绝不能慢慢
// 插值。speed 是图层本地时间的倍率，本地时间=(父时间-开始)*speed+偏移，
// 上滑 scrub 时 speed 被从 1 慢慢推向 0，本地时间会倒退、浮动相位
// 来回跳，画面抖（2026-12-23 巨人包：只删 speed 切换元素、状态值
// 还在，真机仍抖——没有切换元素时状态控制器自己按进度插值 speed，
// 所以必须给一条保持型切换把插值挡住）。翻转点在切换末尾，此时
// 图层已到位/离场，浮动停下的一下不显眼。
export function holdThenFlipTransitionAnimation(keyPath: string, from: number, to: number, duration: number) {
  return {
    type: "CAKeyframeAnimation",
    keyPath,
    duration,
    removedOnCompletion: 1 as const,
    fillMode: "backwards",
    calculationMode: "linear",
    values: [from, from, to],
    keyTimes: [0, 0.999, 1],
  };
}
