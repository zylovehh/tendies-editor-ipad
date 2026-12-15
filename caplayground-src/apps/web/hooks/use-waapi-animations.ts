import { useEffect, useRef } from "react";
import { AnyLayer, Animation } from "@/lib/ca/types";
import { useTimelineControls } from "@/context/TimelineContext";
import { waapiSpecsFor, WaapiSpec } from "@/lib/editor/waapi";

type LiveAnim = {
  wa: globalThis.Animation;
  mapTime: (t: number) => number;
};

// 把图层的关键帧动画交给浏览器自带的网页动画（WAAPI）播：
// 动画在显卡那边自己跑，React 不用每帧重算整棵图层树。
// 暂停、拖动时间轴时，用时间轴的时间把每条动画对齐到对应位置。
// timeShiftMs 有值时（祖先层 timeOffset 定住了）：动画定格在这个时间点，
// 不跟时间轴走、不播放——切锁屏/解锁时开箱动作就是靠它 scrub。
export function useWaapiAnimations(
  elRef: { readonly current: HTMLElement | null },
  layer: AnyLayer,
  useYUp: boolean,
  delayMs: number = 0,
  timeShiftMs?: number
) {
  const { isPlaying, currentTimeRef, seekVersion } = useTimelineControls();
  const liveRef = useRef<LiveAnim[]>([]);
  const playingRef = useRef(isPlaying);
  playingRef.current = isPlaying;
  const shiftRef = useRef(timeShiftMs);
  shiftRef.current = timeShiftMs;

  // 动画定义的“内容签名”：手机预览每帧都深拷贝整棵图层树再 setPreviewLayers，
  // 传下来的 layer 对象每帧都是新的。以前 effect 认对象身份，每帧就把这层全部
  // WAAPI 动画取消再重建（碎片 122 层 × 5 条 = 每帧 610 次 el.animate()，拖一次
  // 解锁就 1.5 万次），主线程和合成器被拖垮，WKWebView 进程被系统杀掉、编辑器
  // 白屏重载。改成按内容算签名：动画定义、基准位置/旋转、是否定格（定格影响 fill），
  // 内容一样就不重建；定格时间点变了只走下面那个同步 effect 去 seek，不重建。
  let animKey: string;
  try {
    animKey = JSON.stringify({
      a: layer.animations ?? [],
      x: layer.position?.x ?? 0,
      y: layer.position?.y ?? 0,
      r: layer.rotation ?? 0,
      rx: layer.rotationX ?? 0,
      ry: layer.rotationY ?? 0,
      s: timeShiftMs !== undefined ? 1 : 0,
    });
  } catch {
    // 序列化失败就每次重建（老行为），不让页面没动画
    animKey = `bad-${Math.random()}`;
  }

  // 动画定义变了（改了关键帧、换了图层）就重建 WAAPI 动画
  useEffect(() => {
    const el = elRef.current;
    if (!el) return;
    const base = {
      x: layer.position?.x ?? 0,
      y: layer.position?.y ?? 0,
      rotation: layer.rotation ?? 0,
      rotationX: layer.rotationX ?? 0,
      rotationY: layer.rotationY ?? 0,
    };
    const created: LiveAnim[] = [];
    for (const anim of (layer.animations ?? []) as Animation[]) {
      // beginTime：这条动画在父图层时间里的开始时间（秒），和老路保持一致，
      // 不然带 beginTime 的关键帧动画播放时会全挤在开头同时开。
      //（9138 的花苞是用 keyTimes 错开的，beginTime 都是 0。）
      const animDelayMs = delayMs + (anim.beginTimeSeconds ?? 0) * 1000;
      for (const spec of waapiSpecsFor(anim, base, useYUp, animDelayMs)) {
        try {
          const wa = el.animate(spec.keyframes as Keyframe[], spec.options);
          wa.pause();
          // 定格时末帧要留住：fill backwards 的动画播到头会掉回基准值，
          // getAnimations() 里也消失（实测 currentTime=duration 时列表为空）。
          // 只在 timeShiftMs 定格这一路改成 both，正常播放仍是 backwards、播完回基准值。
          if (shiftRef.current !== undefined) {
            try {
              (wa.effect as KeyframeEffect | null)?.updateTiming({ fill: "both" });
            } catch {
              // 老浏览器不支持 updateTiming 就保持原样
            }
          }
          created.push({ wa, mapTime: spec.mapTime });
        } catch {
          // 个别动画建不起来就跳过，不影响其他动画
        }
      }
    }
    liveRef.current = created;
    // 重建后按当前状态对齐一次：有时间偏移就定格在偏移点（不播放），没有就跟时间轴走
    const t = shiftRef.current ?? currentTimeRef.current;
    for (const { wa, mapTime } of created) {
      wa.currentTime = mapTime(t);
      if (shiftRef.current === undefined && playingRef.current) wa.play();
    }
    return () => {
      for (const { wa } of created) wa.cancel();
      liveRef.current = [];
    };
    // 只认内容签名，不认 layer 对象身份：预览每帧都传新对象，内容没变就不重建。
    // timeShiftMs 的数值变化只影响 seek（下面那个 effect 管），不触发重建；
    // 只有定格有/无（进出预览）才重建，签名里 s 那一位就是干这个的。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [animKey, useYUp, delayMs]);

  // 播放/暂停/跳转时同步
  useEffect(() => {
    // 有时间偏移：一直暂停、定格在偏移点
    if (shiftRef.current !== undefined) {
      for (const { wa, mapTime } of liveRef.current) {
        wa.pause();
        wa.currentTime = mapTime(shiftRef.current);
      }
      return;
    }
    const t = currentTimeRef.current;
    for (const { wa, mapTime } of liveRef.current) {
      if (isPlaying) {
        wa.currentTime = mapTime(t);
        wa.play();
      } else {
        wa.pause();
        wa.currentTime = mapTime(t);
      }
    }
    // seekVersion 变化 = 用户拖了时间轴或点了停止，要重新对齐
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isPlaying, seekVersion, timeShiftMs]);
}
