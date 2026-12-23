import React, { useState, useRef, useEffect } from "react";
import { useEditor } from "../editor-context";
import { applyOverrides } from "../canvas-preview/utils/layerApplication";
import LockScreen from "./LockScreen";
import HomeScreen from "./HomeScreen";
import { AnyLayer } from "@/lib/ca/types";
import { interpolateLayers } from "@/lib/editor/layer-utils";
import { Switch } from "@/components/ui/switch";
import { Moon, Sun } from "lucide-react";
import { Label } from "@/components/ui/label";
import { useLocalStorage } from "@/hooks/use-local-storage";
import { useTimeline } from "@/context/TimelineContext";
import { setViewerLiveUnlockProgress, setViewerLiveSleepProgress } from "@/lib/viewer-live-state";
import { findTransition, transitionDuration, applyTransitionAt, applySettledTimeOffsets } from "@/lib/viewer-transition";
import { getDuoGuideFrames, type DuoGuideMode } from "@/lib/editor/duo-guides";
import { docHasDepthGyro } from "@/lib/project-json";
import type { VariantId } from "@/lib/dual-size-export";

// Duo 开屏动画时长（毫秒）：合页转开 420ms，换尺寸，再转平 420ms。
// 跟 haowallpaper.com 切 Duo 那个动画一个路子：设备框拆成左右两半，
// 两半绕着中间那条缝转开（左半往左转、右半往右转，带 3D 透视），
// 转完拼成内屏；合回去再转回来。动画只在预览里播，不动原文档、不影响导出。
const DUO_FOLD_MS = 420;
// 合页张开的最大角度（度）：两半转到这个角度时换尺寸，再转回平。
const DUO_FOLD_ANGLE = 70;

// 横竖屏旋转动画时长（毫秒）：转出去 300ms，换尺寸，转回来 300ms。
// 竖屏↔横屏切尺寸时，设备框带着屏幕内容一起转（rotateZ），不是瞬间换长宽；
// 转到一半（框侧过来、缩到 0.55）换尺寸，再转回正。竖屏→横屏顺时针（+90°），横屏→竖屏逆时针（-90°）。
// 上层（画布下方尺寸切换器）管计时：转出去→换尺寸→转回来；这里只按传进来的 phase 转框。
export const ROTATE_MS = 300;
export type RotatePhase = "idle" | "rotating-out" | "rotating-in";

const PHONE_STATES = {
  LOCKED: "Locked",
  UNLOCK: "Unlock",
  SLEEP: "Sleep",
};

type Props = {
  children: React.ReactNode;
  showPreview: boolean;
  setPreviewLayers: (layers: AnyLayer[] | null) => void;
  scale: number;
  // 查看器只看模式：锁屏上任意位置往上滑都能解锁（不只 home 条那一小块）；
  // 锁屏状态变化时回报给上层（录视频时决定画不画时钟）。
  screenSwipeUnlock?: boolean;
  onPhoneStateChange?: (state: string) => void;
  // 点“保存预览视频”自动上滑解锁：值每次 +1 就触发一次程序化上滑，
  // 走和真手势同一套完成动画（锁屏滑上去 + 图层从 Locked 过渡到 Unlock）。
  autoUnlockSignal?: number;
  /** 录制自动息屏/点亮信号：每次 +1 执行一次，保证息屏段一定录进去。 */
  autoSleepSignal?: number;
  autoWakeSignal?: number;
  // 点“播放”重播解锁到桌面：值每次 +1 就回到锁屏（回到 Locked 状态），
  // 再点一次播放就重新上滑解锁，方便反复看解锁到桌面的交互过程。
  autoLockSignal?: number;
  // 横竖屏旋转动画（上层尺寸切换器传进来）：转出去 / 转回来 / 平时。
  // 转出去时框转 90°（方向由 rotateDir 定）+ 缩到 0.55，换完尺寸再转回正。
  // 查看器「解锁」态只看壁纸解锁后的样子，不带桌面 Dock；「主屏」态才带。
  hideHomeScreen?: boolean;
  rotatePhase?: RotatePhase;
  // 旋转方向：1 顺时针（竖屏→横屏），-1 逆时针（横屏→竖屏）。
  rotateDir?: 1 | -1;
}

export default function DevicePreview({
  children,
  showPreview,
  setPreviewLayers,
  scale,
  screenSwipeUnlock = false,
  onPhoneStateChange,
  autoUnlockSignal = 0,
  autoSleepSignal = 0,
  autoWakeSignal = 0,
  autoLockSignal = 0,
  hideHomeScreen = false,
  rotatePhase = "idle",
  rotateDir = 1,
}: Props) {
  const { doc, viewDoc, activeVariant, setActiveVariant } = useEditor();
  const { play, pause } = useTimeline()
  // 锁屏预览跟当前选中的尺寸走：用当前尺寸的预览文档（原文档按画布比例缩过去、换上那套的图），
  // 变形 scrub 拖动预览也在这个尺寸下播。预览只看不改，编辑仍走原文档。
  const dispDoc = viewDoc ?? doc;
  const {
    floating,
    background,
    wallpaper,
  } = dispDoc?.docs || {}
  // 预览和导出用同一个深景判定：导出 gyroDepthExportDoc 看
  // meta.gyroEnabled 或深景层/视差表，预览只看 meta 时，有深景但
  // meta 没写上的项目预览读 floating 旧文档、导出读 wallpaper，
  // 两边位置大小对不上（2026-12-23 巨人包实证）。
  const gyroEnabled = !!(dispDoc?.meta.gyroEnabled) || docHasDepthGyro(dispDoc);
  const main = gyroEnabled ? wallpaper : floating
  const canvasWidth = dispDoc?.meta.width ?? 390;
  const canvasHeight = dispDoc?.meta.height ?? 844;

  const [storedDepth, setClockDepthEffect] = useLocalStorage<boolean>("caplay_preview_clock_depth", true);
  // 深景开关编辑器和查看器都听用户的（默认开）：以前查看器模式写死强制开，
  // 开关拨了不读存的值、点了没反应（2026-12-21 哥哥报失效，根子在这）。
  const clockDepthEffect = storedDepth;
  // 没有浮动层就没有深景可压：开关禁用并说明，不许点了没反应。
  const hasFloatingLayers = ((floating as any)?.layers?.length ?? 0) > 0
    || ((wallpaper as any)?.layers ?? []).some((l: any) => l?.name === "FLOATING");
  const guideFrames = getDuoGuideFrames(canvasWidth, canvasHeight);
  // 锁屏预览的裁切跟着当前尺寸走（底下尺寸切换器就是横竖屏切换，上面不用再切一遍）：
  // 手机看 iPhone 竖屏那圈（就是整张），iPad 竖屏看竖屏那圈（整张），
  // iPad 横屏看横屏那圈（整张）；Duo 外屏 466×678、Duo 内屏 964×678 都是整张画布本身，直接看整张，不裁。
  const variantCropMode: DuoGuideMode | null =
    activeVariant === "phone" ? "iphone"
    : activeVariant === "ipadPortrait" ? "portrait"
    : activeVariant === "ipadLandscape" ? "landscape"
    : null; // duoOuter / duoInner：整张
  const cropFrame = variantCropMode
    ? (guideFrames.find((f) => f.mode === variantCropMode) ?? guideFrames[1])
    : undefined;
  const previewWidth = cropFrame?.w ?? canvasWidth;
  const previewHeight = cropFrame?.h ?? canvasHeight;
  const cropX = cropFrame?.x ?? 0;
  const cropY = cropFrame?.y ?? 0;
  // 锁屏 UI 缩放比：以三圈框里最高那圈为基准（Duo 画布：iPhone 竖屏 1、竖屏 0.99、横屏 0.48；
  // 手机画布：iPhone 竖屏 1）。时钟/按钮/顶栏/横条都按这个比缩，横屏框矮才装得下；竖屏两档基本不变。
  const refFrameHeight = guideFrames.length > 0 ? Math.max(...guideFrames.map((f) => f.h)) : previewHeight;
  const uiScale = refFrameHeight > 0 ? previewHeight / refFrameHeight : 1;

  // Duo 开屏动画：只在 Duo 外屏 / Duo 内屏下能点。点一下，屏幕拆成左右两半
  // 绕中间缝转开（合页折），转到最大角度时换尺寸，再转平拼成另一块屏。
  // 动画只在预览里播，不动原文档、不影响导出。
  const [duoFoldPhase, setDuoFoldPhase] = useState<"idle" | "folding" | "unfolding">("idle");
  const duoFoldTimerRef = useRef<number | null>(null);
  useEffect(() => () => {
    if (duoFoldTimerRef.current) window.clearTimeout(duoFoldTimerRef.current);
  }, []);
  // 合页角度：平时 0°（两半拼平），折叠那 420ms 里转到 70°，展开再转回 0°。
  // 两半挂上那一下先是平的，下一帧再转过去，过渡动画才跑得起来，
  // 所以用双 rAF 推迟一拍再改角度，不能直接跟着 phase 一起改。
  const [duoFoldAngle, setDuoFoldAngle] = useState(0);
  useEffect(() => {
    let raf1 = 0;
    let raf2 = 0;
    if (duoFoldPhase === "folding" || duoFoldPhase === "unfolding") {
      const target = duoFoldPhase === "folding" ? DUO_FOLD_ANGLE : 0;
      raf1 = requestAnimationFrame(() => {
        raf2 = requestAnimationFrame(() => setDuoFoldAngle(target));
      });
    } else {
      setDuoFoldAngle(0);
    }
    return () => {
      cancelAnimationFrame(raf1);
      cancelAnimationFrame(raf2);
    };
  }, [duoFoldPhase]);
  const toggleDuoFold = () => {
    if (duoFoldPhase !== "idle") return;
    if (rotatePhase !== "idle") return;
    if (activeVariant !== "duoOuter" && activeVariant !== "duoInner") return;
    const target: VariantId = activeVariant === "duoOuter" ? "duoInner" : "duoOuter";
    setDuoFoldPhase("folding");
    duoFoldTimerRef.current = window.setTimeout(() => {
      setActiveVariant(target);
      setDuoFoldPhase("unfolding");
      duoFoldTimerRef.current = window.setTimeout(() => {
        setDuoFoldPhase("idle");
      }, DUO_FOLD_MS);
    }, DUO_FOLD_MS);
  };
  // 点设备框开屏/合屏：只认框本身（边框那圈），屏幕里的点按（上滑解锁、点亮、按钮）
  // 都不触发。按钮自己的点按也不触发（按钮自己处理）。
  const handleFrameClick = (e: React.MouseEvent) => {
    if (activeVariant !== "duoOuter" && activeVariant !== "duoInner") return;
    if (duoFoldPhase !== "idle") return;
    if (rotatePhase !== "idle") return;
    const target = e.target as HTMLElement | null;
    if (!target) return;
    if (target.closest("button")) return;
    if (phoneScreenRef.current?.contains(target)) return;
    toggleDuoFold();
  };
  const [phoneState, setPhoneState] = useState(PHONE_STATES.LOCKED);
  // 桌面入场用的解锁进度：跟着拖动/自动上滑/完成/取消动画逐帧更新，图标淡入落位跟手。
  const [unlockUiProgress, setUnlockUiProgress] = useState(0);
  const [sleepUiProgress, setSleepUiProgress] = useState(0);
  const [theme, setTheme] = useState<'Light' | 'Dark'>('Light');
  const [isDragging, setIsDragging] = useState(false);
  const [dragOffset, setDragOffset] = useState(0);
  const [isAnimatingToSleep, setIsAnimatingToSleep] = useState(false);
  const [isAnimatingFromSleep, setIsAnimatingFromSleep] = useState(false);
  const [isAnimatingDragCancel, setIsAnimatingDragCancel] = useState(false);
  const [isAnimatingDragComplete, setIsAnimatingDragComplete] = useState(false);
  const toSleepAnimationRef = useRef<number | null>(null);
  const fromSleepAnimationRef = useRef<number | null>(null);
  const dragCancelAnimationRef = useRef<number | null>(null);
  const dragCompleteAnimationRef = useRef<number | null>(null);
  const sleepAnimationStartRef = useRef<number | null>(null);
  const previousStateRef = useRef(PHONE_STATES.LOCKED);
  const wasSleepingRef = useRef(false);
  const dragCancelStartRef = useRef<number | null>(null);
  const dragCancelFromProgressRef = useRef<number>(0);
  const dragCompleteStartRef = useRef<number | null>(null);
  const dragCompleteFromProgressRef = useRef<number>(0);
  const dragCompleteTargetStateRef = useRef<string>(PHONE_STATES.UNLOCK);
  // 入场切换动画（兰叶花开开花）：打开壁纸时播 Sleep→Locked 的切换，播完停在锁屏。
  const entryAnimRef = useRef<number | null>(null);

  const hasAppearanceSplit = Boolean(main?.appearanceSplit || background?.appearanceSplit);

  // 锁屏状态变化时回报给上层（用 ref 存回调，避免父组件每次渲染都换函数导致反复触发）。
  const phoneStateChangeRef = useRef(onPhoneStateChange);
  useEffect(() => { phoneStateChangeRef.current = onPhoneStateChange; }, [onPhoneStateChange]);
  useEffect(() => {
    phoneStateChangeRef.current?.(phoneState);
  }, [phoneState]);

  // 程序化自动上滑解锁（点“保存预览视频”时用）：0.45 秒内把锁屏滑上去，
  // 同时把图层从 Locked 过渡到 Unlock，最后走同一套完成动画把状态切到 Unlock。
  // 只在锁屏状态下触发，解过一次的信号不再重复跑。
  const autoUnlockHandledRef = useRef(0);
  useEffect(() => {
    if (!autoUnlockSignal || autoUnlockSignal === autoUnlockHandledRef.current) return;
    autoUnlockHandledRef.current = autoUnlockSignal;
    if (phoneState !== PHONE_STATES.LOCKED) return;
    if (isDragging || isAnimatingDragComplete) return;
    const screen = phoneScreenRef.current;
    if (!screen) return;
    const screenHeight = screen.clientHeight;
    const start = performance.now();
    // 上滑解锁 1 秒滑完（和录屏同一节奏，过程长一点、明显一点）。
    const duration = 1000;
    let raf = 0;
    const tick = (now: number) => {
      const p = Math.min((now - start) / duration, 1);
      const eased = 1 - Math.pow(1 - p, 2);
      setDragOffset(-screenHeight * eased);
      updateLayersWithProgress(PHONE_STATES.UNLOCK, eased);
      if (p < 1) {
        raf = requestAnimationFrame(tick);
      } else {
        dragCompleteFromProgressRef.current = 1;
        dragCompleteTargetStateRef.current = PHONE_STATES.UNLOCK;
        setDragOffset(-screenHeight);
        setIsAnimatingDragComplete(true);
      }
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoUnlockSignal, phoneState]);

  // 程序化回到锁屏（点“播放”重播时用）：回到 Locked 状态，锁屏滑回来，
  // 图层回到锁屏那套，再点播放就重新上滑解锁。只在已解锁时触发。
  const autoLockHandledRef = useRef(0);
  useEffect(() => {
    if (!autoLockSignal || autoLockSignal === autoLockHandledRef.current) return;
    autoLockHandledRef.current = autoLockSignal;
    if (phoneState !== PHONE_STATES.UNLOCK) return;
    if (isDragging || isAnimatingDragComplete) return;
    setDragOffset(0);
    setPhoneState(PHONE_STATES.LOCKED);
    setUnlockUiProgress(0);
    setViewerLiveUnlockProgress(0, false);
    const lockedState = stateForOverrides(PHONE_STATES.LOCKED);
    const lockedLayers = getAppliedLayers(lockedState);
    setPreviewLayers([
      ...lockedLayers.background,
      ...lockedLayers.floating,
    ]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoLockSignal, phoneState]);
  
  // 录制自动息屏→点亮：点录制后先息屏黑一会儿再点亮到锁屏，屏幕和录制同步，
  // 保证息屏段一定录进去（以前只能点框外小侧边键，查看器里基本点不到、流程也不触发）。
  const autoSleepHandledRef = useRef(0);
  useEffect(() => {
    if (!autoSleepSignal || autoSleepSignal === autoSleepHandledRef.current) return;
    autoSleepHandledRef.current = autoSleepSignal;
    if (phoneState !== PHONE_STATES.SLEEP) setPhoneState(PHONE_STATES.SLEEP);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoSleepSignal]);
  const autoWakeHandledRef = useRef(0);
  useEffect(() => {
    if (!autoWakeSignal || autoWakeSignal === autoWakeHandledRef.current) return;
    autoWakeHandledRef.current = autoWakeSignal;
    if (phoneState === PHONE_STATES.SLEEP) {
      setPhoneState(PHONE_STATES.LOCKED);
      setDragOffset(0);
      setUnlockUiProgress(0);
      setViewerLiveUnlockProgress(0, false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoWakeSignal]);

  const stateForOverrides = (baseState: string) => {
    if (!hasAppearanceSplit) return baseState;
    return `${baseState} ${theme}`;
  };

  // 状态图层缓存：上滑每动一下都重新深拷贝整棵图层树（大图项目图层多、
  // 每帧 structuredClone 两遍），真机 WebView 容易被顶崩。同一套文档里
  // 每个状态只算一次，文档变了（main/background 换引用）才清缓存。
  const appliedCacheRef = useRef<{ main: unknown; background: unknown; map: Map<string, { floating: AnyLayer[]; background: AnyLayer[] }> }>({
    main: null, background: null, map: new Map(),
  });
  const getAppliedLayers = (state: string) => {
    const cache = appliedCacheRef.current;
    if (cache.main !== main || cache.background !== background) {
      cache.main = main;
      cache.background = background;
      cache.map.clear();
    }
    const hit = cache.map.get(state);
    if (hit) return hit;
    const floatingLayers = main?.layers || [];
    const backgroundLayers = background?.layers || [];
    const floatingOv = main?.stateOverrides || {};
    const backgroundOv = background?.stateOverrides || {};
    // 停稳在某状态时，该层子树的动画定格在稳态 timeOffset（比奇堡锁屏 1、解锁 2、息屏 0），
    // 不然切完一松手就弹回时间轴时间。没有 timeOffset 切换的壁纸（咱自己的）原样返回。
    const result = {
      floating: applySettledTimeOffsets(applyOverrides(floatingLayers, floatingOv, state), main?.stateTransitions, state),
      background: applySettledTimeOffsets(applyOverrides(backgroundLayers, backgroundOv, state), background?.stateTransitions, state),
    };
    cache.map.set(state, result);
    return result;
  };

  // 切尺寸时重算预览图层：预览图层只在打开预览那一下定格（下面 showPreview
  // 那个 effect），预览开着的时候切尺寸（Duo 点开屏折叠换内屏、切 iPad 横竖屏）
  // 不会自动重算，图层就还留在旧尺寸的大小/位置上——Duo 内屏上人物还是
  // 手机那套 120×120，深景压时钟的位置全错。只在没拖动、没播动画、
  // 没跑入场动画时重算，免得把进行中的解锁/息屏/入场动画打断；只回到
  // 当前手机状态那套图层，不动手机状态本身。
  const prevVariantForLayersRef = useRef(activeVariant);
  useEffect(() => {
    if (prevVariantForLayersRef.current === activeVariant) return;
    prevVariantForLayersRef.current = activeVariant;
    if (!showPreview) return;
    if (isDragging || isAnimatingDragComplete || isAnimatingToSleep || isAnimatingFromSleep || isAnimatingDragCancel) return;
    if (entryAnimRef.current) return;
    const currentState = stateForOverrides(phoneState);
    const layers = getAppliedLayers(currentState);
    setPreviewLayers([
      ...layers.background,
      ...layers.floating,
    ]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeVariant]);

  const updateLayersWithProgress = (targetState: string, progress: number) => {
    if (!showPreview) return;

    const currentState = stateForOverrides(phoneState);
    const targetStateWithTheme = stateForOverrides(targetState);

    const currentLayers = getAppliedLayers(currentState);
    const targetLayers = getAppliedLayers(targetStateWithTheme);

    // 状态切换动画：有切换（比如兰叶花开的开花）就按切换的关键帧播，
    // 没有切换才用老办法（两状态之间线性插值）。
    const floatingTransition = findTransition(main?.stateTransitions, phoneState, targetState);
    const bgTransition = findTransition(background?.stateTransitions, phoneState, targetState);
    let interpolatedFloating: AnyLayer[];
    let interpolatedBackground: AnyLayer[];
    if (floatingTransition || bgTransition) {
      const duration = Math.max(
        floatingTransition ? transitionDuration(floatingTransition) : 0,
        bgTransition ? transitionDuration(bgTransition) : 0,
        0.001
      );
      const t = progress * duration;
      // 先按上滑进度插值两状态的值（石洞放大+透明这种状态覆盖），
      // 再叠切换动画自己的关键帧。之前有切换就只播切换、状态值直接用
      // 解锁那套，上滑一动石洞就跳到放大透明、没有穿过过程。
      interpolatedFloating = floatingTransition
        ? applyTransitionAt(interpolateLayers(currentLayers.floating, targetLayers.floating, progress), floatingTransition, t)
        : interpolateLayers(currentLayers.floating, targetLayers.floating, progress);
      interpolatedBackground = bgTransition
        ? applyTransitionAt(interpolateLayers(currentLayers.background, targetLayers.background, progress), bgTransition, t)
        : interpolateLayers(currentLayers.background, targetLayers.background, progress);
    } else {
      interpolatedFloating = interpolateLayers(currentLayers.floating, targetLayers.floating, progress);
      interpolatedBackground = interpolateLayers(currentLayers.background, targetLayers.background, progress);
    }

    setPreviewLayers([
      ...interpolatedBackground,
      ...interpolatedFloating,
    ]);

    // 同步给录屏：录的时候跟着屏幕上的手动上滑走，手指滑多少录多少。
    // 往 Unlock 走：解锁进度就是 progress；往 Locked 走：解锁进度是 1 - progress。
    const unlockProgress = targetState === PHONE_STATES.UNLOCK ? progress : 1 - progress;
    setViewerLiveUnlockProgress(unlockProgress, unlockProgress >= 1);
    setUnlockUiProgress(unlockProgress);
  };

  useEffect(() => {
    if (!showPreview) {
      setPreviewLayers(null);
    } else {
      setPhoneState(PHONE_STATES.LOCKED);
      setDragOffset(0);
      setUnlockUiProgress(0);
      setSleepUiProgress(0);
      // 入口重置补全：拖动/动画标志一并复位并停掉在跑的动画帧，
      // 不然上次拖动完成动画卡住的标志会让这次点开停在主屏没时钟。
      setIsDragging(false);
      setIsAnimatingToSleep(false);
      setIsAnimatingFromSleep(false);
      setIsAnimatingDragCancel(false);
      setIsAnimatingDragComplete(false);
      for (const ref of [toSleepAnimationRef, fromSleepAnimationRef, dragCancelAnimationRef, dragCompleteAnimationRef]) {
        if (ref.current) { cancelAnimationFrame(ref.current); ref.current = null; }
      }
      wasSleepingRef.current = false;
      previousStateRef.current = PHONE_STATES.LOCKED;
      // 回到锁屏就把录屏共用的实时解锁进度也清零：不然上次解锁完的旧进度（=1）
      // 会留在那，下次录视频一开头就是解锁那套，锁屏那段全丢。
      setViewerLiveUnlockProgress(0, false);
      // 息屏进度也清零：打开预览就是亮屏锁屏，别让上次息屏的旧进度留着。
      setViewerLiveSleepProgress(0, false);
      const lockedState = stateForOverrides(PHONE_STATES.LOCKED);
      const lockedLayers = getAppliedLayers(lockedState);

      // 入场切换动画：打开壁纸时先播 Sleep→Locked 的切换（兰叶花开那种开花、长大），
      // 播完停在锁屏。没有切换的壁纸直接显示锁屏（老行为不变）。
      const entryTransition = findTransition(main?.stateTransitions, PHONE_STATES.SLEEP, PHONE_STATES.LOCKED);
      const entryDuration = entryTransition ? transitionDuration(entryTransition) : 0;
      if (entryTransition && entryDuration > 0) {
        if (entryAnimRef.current) cancelAnimationFrame(entryAnimRef.current);
        const start = performance.now();
        const tick = (now: number) => {
          const t = Math.min((now - start) / 1000, entryDuration);
          const floatingAt = applyTransitionAt(lockedLayers.floating, entryTransition, t);
          const bgTransition = findTransition(background?.stateTransitions, PHONE_STATES.SLEEP, PHONE_STATES.LOCKED);
          const backgroundAt = bgTransition ? applyTransitionAt(lockedLayers.background, bgTransition, t) : lockedLayers.background;
          setPreviewLayers([
            ...backgroundAt,
            ...floatingAt,
          ]);
          if (t < entryDuration) {
            entryAnimRef.current = requestAnimationFrame(tick);
          } else {
            entryAnimRef.current = null;
            setPreviewLayers([
              ...lockedLayers.background,
              ...lockedLayers.floating,
            ]);
          }
        };
        entryAnimRef.current = requestAnimationFrame(tick);
      } else {
        setPreviewLayers([
          ...lockedLayers.background,
          ...lockedLayers.floating,
        ]);
      }
    }
    return () => {
      if (entryAnimRef.current) {
        cancelAnimationFrame(entryAnimRef.current);
        entryAnimRef.current = null;
      }
    };
  }, [showPreview]);

  // 文档晚到补刷：预览先挂载、项目文档后加载时，上面那个 effect 算到的是空图层，
  // 锁屏就一直空着（上滑解锁才出图）。文档一到就按当前手机状态补算一遍；
  // 拖动/动画进行中不打断（和主题切换同一套守卫）。
  const docArrivedRef = useRef(false);
  useEffect(() => {
    if (!showPreview) { docArrivedRef.current = false; return; }
    const hasLayers = (main?.layers?.length ?? 0) + (background?.layers?.length ?? 0) > 0;
    if (!hasLayers || docArrivedRef.current) return;
    if (isDragging || isAnimatingDragComplete || isAnimatingToSleep || isAnimatingFromSleep || isAnimatingDragCancel || entryAnimRef.current) return;
    docArrivedRef.current = true;
    const currentLayers = getAppliedLayers(stateForOverrides(phoneState));
    setPreviewLayers([
      ...currentLayers.background,
      ...currentLayers.floating,
    ]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showPreview, main, background]);

  const prevThemeRef = useRef(theme);
  useEffect(() => {
    if (prevThemeRef.current === theme) return;
    prevThemeRef.current = theme;
    
    if (!showPreview) return;
    if (!hasAppearanceSplit) return;
    if (isAnimatingToSleep || isAnimatingFromSleep || isAnimatingDragCancel || isAnimatingDragComplete || isDragging) return;

    const currentState = stateForOverrides(phoneState);
    const currentLayers = getAppliedLayers(currentState);

    setPreviewLayers([
      ...currentLayers.background,
      ...currentLayers.floating,
    ]);
  }, [theme]);

  useEffect(() => {
    if (phoneState === PHONE_STATES.SLEEP && !isAnimatingToSleep && !wasSleepingRef.current) {
      const fromState = previousStateRef.current;
      setIsAnimatingToSleep(true);
      sleepAnimationStartRef.current = performance.now();
      wasSleepingRef.current = true;

      const fromStateWithTheme = stateForOverrides(fromState);
      const sleepStateWithTheme = stateForOverrides(PHONE_STATES.SLEEP);
      
      const fromLayers = getAppliedLayers(fromStateWithTheme);
      const targetLayers = getAppliedLayers(sleepStateWithTheme);

      const animate = (currentTime: number) => {
        if (!sleepAnimationStartRef.current) return;

        const elapsed = currentTime - sleepAnimationStartRef.current;
        const duration = 500;
        const progress = Math.min(elapsed / duration, 1);

        const interpolatedFloating = interpolateLayers(fromLayers.floating, targetLayers.floating, progress);
        const interpolatedBackground = interpolateLayers(fromLayers.background, targetLayers.background, progress);

        setPreviewLayers([
          ...interpolatedBackground,
          ...interpolatedFloating,
        ]);

        // 同步给录屏：息屏进度跟着这 0.5 秒的动画走，录出来的视频屏幕也跟着暗下去。
        setViewerLiveSleepProgress(progress, progress >= 1);
        setSleepUiProgress(progress);

        if (progress < 1) {
          toSleepAnimationRef.current = requestAnimationFrame(animate);
        } else {
          setIsAnimatingToSleep(false);
          sleepAnimationStartRef.current = null;
        }
      };

      toSleepAnimationRef.current = requestAnimationFrame(animate);

      return () => {
        if (toSleepAnimationRef.current) {
          cancelAnimationFrame(toSleepAnimationRef.current);
        }
        setIsAnimatingToSleep(false);
        sleepAnimationStartRef.current = null;
      };
    }

    if (phoneState !== PHONE_STATES.SLEEP) {
      previousStateRef.current = phoneState;
    }
  }, [phoneState]);

  useEffect(() => {
    if (phoneState !== PHONE_STATES.SLEEP && wasSleepingRef.current && !isAnimatingFromSleep) {
      const targetState = phoneState;
      setIsAnimatingFromSleep(true);
      sleepAnimationStartRef.current = performance.now();

      const sleepStateWithTheme = stateForOverrides(PHONE_STATES.SLEEP);
      const targetStateWithTheme = stateForOverrides(targetState);
      
      const fromLayers = getAppliedLayers(sleepStateWithTheme);
      const targetLayers = getAppliedLayers(targetStateWithTheme);

      const animate = (currentTime: number) => {
        if (!sleepAnimationStartRef.current) return;

        const elapsed = currentTime - sleepAnimationStartRef.current;
        const duration = 500;
        const progress = Math.min(elapsed / duration, 1);

        const interpolatedFloating = interpolateLayers(fromLayers.floating, targetLayers.floating, progress);
        const interpolatedBackground = interpolateLayers(fromLayers.background, targetLayers.background, progress);

        setPreviewLayers([
          ...interpolatedBackground,
          ...interpolatedFloating,
        ]);

        // 同步给录屏：点亮进度跟着这 0.5 秒的动画走，录出来的视频屏幕也跟着亮起来、时钟跟着出现。
        setViewerLiveSleepProgress(1 - progress, progress < 1);
        setSleepUiProgress(1 - progress);

        if (progress < 1) {
          fromSleepAnimationRef.current = requestAnimationFrame(animate);
        } else {
          setIsAnimatingFromSleep(false);
          sleepAnimationStartRef.current = null;
          wasSleepingRef.current = false;
        }
      };

      fromSleepAnimationRef.current = requestAnimationFrame(animate);

      return () => {
        if (fromSleepAnimationRef.current) {
          cancelAnimationFrame(fromSleepAnimationRef.current);
        }
        setIsAnimatingFromSleep(false);
        sleepAnimationStartRef.current = null;
        wasSleepingRef.current = false;
      };
    }
  }, [phoneState]);

  useEffect(() => {
    if (isAnimatingDragCancel) {
      const startProgress = dragCancelFromProgressRef.current;
      dragCancelStartRef.current = performance.now();
      const targetState = phoneState === PHONE_STATES.LOCKED ? PHONE_STATES.UNLOCK : PHONE_STATES.LOCKED;
      const currentState = stateForOverrides(phoneState);
      const currentLayers = getAppliedLayers(currentState);

      const animate = (currentTime: number) => {
        if (!dragCancelStartRef.current) return;

        const elapsed = currentTime - dragCancelStartRef.current;
        const duration = 300;
        const progress = Math.min(elapsed / duration, 1);

        const easeProgress = 1 - Math.pow(1 - progress, 3);

        const currentInterpolation = startProgress * (1 - easeProgress);

        updateLayersWithProgress(targetState, currentInterpolation);

        if (progress < 1) {
          dragCancelAnimationRef.current = requestAnimationFrame(animate);
        } else {
          setPreviewLayers([
            ...currentLayers.background,
            ...currentLayers.floating,
          ]);

          setIsAnimatingDragCancel(false);
          dragCancelStartRef.current = null;
          dragCancelFromProgressRef.current = 0;
        }
      };

      dragCancelAnimationRef.current = requestAnimationFrame(animate);

      return () => {
        if (dragCancelAnimationRef.current) {
          cancelAnimationFrame(dragCancelAnimationRef.current);
        }
      };
    }
  }, [isAnimatingDragCancel, phoneState]);

  useEffect(() => {
    if (isAnimatingDragComplete) {
      const startProgress = dragCompleteFromProgressRef.current;
      const targetState = dragCompleteTargetStateRef.current;
      dragCompleteStartRef.current = performance.now();

      const animate = (currentTime: number) => {
        if (!dragCompleteStartRef.current) return;

        const elapsed = currentTime - dragCompleteStartRef.current;
        const duration = 200;
        const progress = Math.min(elapsed / duration, 1);

        const easeProgress = 1 - Math.pow(1 - progress, 2);

        const currentInterpolation = startProgress + (1 - startProgress) * easeProgress;
        updateLayersWithProgress(targetState, currentInterpolation);

        if (progress < 1) {
          dragCompleteAnimationRef.current = requestAnimationFrame(animate);
        } else {
          setPhoneState(targetState);
          setIsAnimatingDragComplete(false);
          dragCompleteStartRef.current = null;
          dragCompleteFromProgressRef.current = 0;
        }
      };

      dragCompleteAnimationRef.current = requestAnimationFrame(animate);

      return () => {
        if (dragCompleteAnimationRef.current) {
          cancelAnimationFrame(dragCompleteAnimationRef.current);
        }
      };
    }
  }, [isAnimatingDragComplete]);

  useEffect(() => {
    if (!showPreview) return;
    if (phoneState === PHONE_STATES.SLEEP) {
      const timeout = setTimeout(() => {
        pause();
      }, 4000);
      return () => clearTimeout(timeout);
    } else {
      play();
    }
  }, [showPreview, phoneState])

  const dragStartYRef = useRef<number | null>(null);
  const dragDirectionRef = useRef<"up" | "down" | null>(null);
  const phoneScreenRef = useRef<HTMLDivElement | null>(null);
  const dragStartElementRef = useRef<"home-bar" | "status-bar" | null>(null);

  const handleSideButtonClick = () => {
    if (phoneState === PHONE_STATES.SLEEP) {
      setPhoneState(PHONE_STATES.LOCKED);
      setDragOffset(0);
      setUnlockUiProgress(0);
    } else {
      setPhoneState(PHONE_STATES.SLEEP);
    }
  };

  const handleScreenClick = () => {
    if (!isAnimatingToSleep && !isAnimatingFromSleep && phoneState === PHONE_STATES.SLEEP) {
      setPhoneState(PHONE_STATES.LOCKED);
      setDragOffset(0);
      setUnlockUiProgress(0);
    }
  };

  const onDragStart = (clientY: number, element: "home-bar" | "status-bar") => {
    if (phoneState === PHONE_STATES.LOCKED && element !== "home-bar") return;
    if (phoneState === PHONE_STATES.UNLOCK && element !== "status-bar") return;

    setIsDragging(true);
    dragStartYRef.current = clientY;
    dragStartElementRef.current = element;
    dragDirectionRef.current = null;
  };

  const onDragMove = (clientY: number) => {
    if (!isDragging || dragStartYRef.current == null || !phoneScreenRef.current) return;

    const screenHeight = phoneScreenRef.current.clientHeight;
    const delta = (clientY - dragStartYRef.current) / scale;

    if (!dragDirectionRef.current) {
      if (Math.abs(delta) > 5) {
        dragDirectionRef.current = delta < 0 ? "up" : "down";
      }
    }

    const progress = Math.min(Math.abs(delta) / screenHeight, 1);

    if (phoneState === PHONE_STATES.LOCKED && delta < 0) {
      setDragOffset(Math.max(delta, -screenHeight));
      updateLayersWithProgress(PHONE_STATES.UNLOCK, progress);
    } else if (phoneState === PHONE_STATES.UNLOCK && delta > 0) {
      setDragOffset(-screenHeight + Math.min(delta, screenHeight));
      updateLayersWithProgress(PHONE_STATES.LOCKED, progress);
    }
  };

  const onDragEnd = () => {
    if (!isDragging || !phoneScreenRef.current) return;

    const screenHeight = phoneScreenRef.current.clientHeight;

    let currentProgress = 0;
    if (phoneState === PHONE_STATES.LOCKED) {
      currentProgress = Math.min(Math.abs(dragOffset) / screenHeight, 1);
    } else if (phoneState === PHONE_STATES.UNLOCK) {
      currentProgress = Math.min((screenHeight + dragOffset) / screenHeight, 1);
    }

    const thresholdMet = currentProgress >= 0.5;

    if (
      phoneState === PHONE_STATES.LOCKED &&
      dragDirectionRef.current === "up" &&
      thresholdMet
    ) {
      // Threshold met - animate completion from current progress to 100%
      dragCompleteFromProgressRef.current = currentProgress;
      dragCompleteTargetStateRef.current = PHONE_STATES.UNLOCK;
      setIsAnimatingDragComplete(true);
      setDragOffset(-screenHeight);
    } else if (
      phoneState === PHONE_STATES.UNLOCK &&
      dragDirectionRef.current === "down" &&
      thresholdMet
    ) {
      dragCompleteFromProgressRef.current = currentProgress;
      dragCompleteTargetStateRef.current = PHONE_STATES.LOCKED;
      setIsAnimatingDragComplete(true);
      setDragOffset(0);
    } else if (currentProgress > 0) {
      dragCancelFromProgressRef.current = currentProgress;
      setIsAnimatingDragCancel(true);
      setDragOffset(phoneState === PHONE_STATES.UNLOCK ? -screenHeight : 0);
    }

    setIsDragging(false);
    dragStartYRef.current = null;
    dragDirectionRef.current = null;
  };

  const handleHomeBarMouseDown = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    onDragStart(e.clientY, "home-bar");
  };

  const handleHomeBarTouchStart = (e: React.TouchEvent) => {
    e.stopPropagation();
    const touch = e.touches[0];
    if (!touch) return;
    onDragStart(touch.clientY, "home-bar");
  };

  const handleStatusBarMouseDown = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    onDragStart(e.clientY, "status-bar");
  };

  const handleStatusBarTouchStart = (e: React.TouchEvent) => {
    e.stopPropagation();
    const touch = e.touches[0];
    if (!touch) return;
    onDragStart(touch.clientY, "status-bar");
  };

  const handleMouseMove = (e: React.MouseEvent) => {
    onDragMove(e.clientY);
  };

  const handleMouseUp = () => {
    onDragEnd();
  };

  const handleTouchMove = (e: React.TouchEvent) => {
    const touch = e.touches[0];
    if (!touch) return;
    onDragMove(touch.clientY);
  };

  const handleTouchEnd = () => {
    onDragEnd();
  };

  let homeBarTranslateY = 0;

  if (phoneState === PHONE_STATES.LOCKED) {
    homeBarTranslateY = dragOffset;
  } else if (phoneState === PHONE_STATES.UNLOCK) {
    homeBarTranslateY = dragOffset;
  }

  const isSleep = phoneState === PHONE_STATES.SLEEP;
  const isLocked = phoneState === PHONE_STATES.LOCKED;
  const isUnlocked = phoneState === PHONE_STATES.UNLOCK;
  // 解锁进度 0→1：拖动/自动上滑/完成/取消动画逐帧写进 unlockUiProgress，
  // 桌面 Dock 入场跟着走，手指滑多少、桌面就露多少，和真机一样；
  // 解锁停稳时钉死 1。
  const unlockProgress = isUnlocked && !isDragging && !isAnimatingDragCancel && !isAnimatingDragComplete
    ? 1
    : unlockUiProgress;

  // 屏幕内容（画布图层 + 锁屏 UI + 解锁 dock）：平时一整块，Duo 折叠动画里拆成
  // 左右两半的克隆。interactive=true 是平时那块（带 ref 和手势）；interactive=false
  // 是两半里的克隆（只看不点，圆角只留外侧那半，缝那边是直角，免得缝顶上多出
  // 两个圆角缺口）。克隆和平时那块是同一套内容，只是摆法不一样。
  const renderScreenPanel = (opts: {
    interactive: boolean;
    roundedClass: string;
    className: string;
    style?: React.CSSProperties;
  }) => {
    const { interactive, roundedClass, className, style } = opts;
    return (
      <div
        ref={interactive ? phoneScreenRef : undefined}
        className={`${className} ${roundedClass} overflow-hidden bg-black flex flex-col select-none shadow-[inset_0_0_0_1px_rgba(255,255,255,0.08)]`}
        style={interactive ? style : { pointerEvents: 'none', ...style }}
        onClick={interactive ? handleScreenClick : undefined}
        onTouchStart={interactive ? (e) => {
          // 查看器只看模式：锁屏上任意位置往上滑都能解锁，不只 home 条那一小块。
          // home 条自己的 touchstart 会 stopPropagation，不会重复触发这里。
          if (!screenSwipeUnlock || phoneState !== PHONE_STATES.LOCKED) return;
          const touch = e.touches[0];
          if (!touch) return;
          onDragStart(touch.clientY, "home-bar");
        } : undefined}
      >
        {/* 预览框只显示裁切模式对应的那圈范围：把整张画布平移，让那圈居中对上框。 */}
        <div className="absolute inset-0 overflow-hidden">
          <div style={{ position: 'absolute', left: 0, top: 0, transform: `translate(${-cropX}px, ${-cropY}px)` }}>
            {children}
          </div>
        </div>

        {/* 真机桌面：解锁进度 >0 就在锁屏下面露出来，Dock 随进度滑入落位；
            锁屏层在上面跟着手指滑走。息屏时不显示（和原来解锁 dock 的行为一致）。 */}
        {!isSleep && !hideHomeScreen && unlockProgress > 0 && (
          <HomeScreen width={previewWidth} height={previewHeight} uiScale={uiScale} unlockProgress={unlockProgress} />
        )}

        <LockScreen
          onHomeBarMouseDown={handleHomeBarMouseDown}
          onHomeBarTouchStart={handleHomeBarTouchStart}
          isDragging={isDragging}
          homeBarTranslateY={homeBarTranslateY}
          showTopBar={!isSleep}
          showBottomBar={!isSleep}
          showButtons={!isSleep}
          uiScale={uiScale}
          frameYOffset={cropY}
          depthEffect={clockDepthEffect && hasFloatingLayers}
        />

        {/* 息屏变暗遮罩：跟着息屏进度盖到明显变暗但壁纸还看得见（不黑），屏幕上看到的就是录到的息屏段。 */}
        {sleepUiProgress > 0 && (
          <div data-sleep-black className="absolute inset-0 bg-black pointer-events-none" style={{ opacity: sleepUiProgress * 0.55, zIndex: 60 }} />
        )}

        {isUnlocked && (
          // 解锁态顶部下拉回锁屏的手势区：只盖状态栏那一条，桌面本身不接手势。
          <div
            data-home-status-drag
            className="absolute top-0 left-0 right-0 cursor-grab select-none touch-none active:cursor-grabbing"
            style={{ height: Math.max(44, 54 * uiScale) }}
            onMouseDown={handleStatusBarMouseDown}
            onTouchStart={handleStatusBarTouchStart}
          />
        )}
      </div>
    );
  };

  if (!showPreview) return children;
  return (
    <div
      className={'relative w-full h-full select-none'}
      // 横竖屏旋转动画的 3D 透视放在这层：设备框转出去时绕 Z 轴转，有纵深感。
      // Duo 合页折的透视在两半的父层上（DevicePreview 里 data-duo-halves 那层）。
      // 预览底色：照用户给的参考图画的极光渐变——深色底，左边亮蓝、中间青绿、
      // 右下紫、底部青绿（取色自参考图：底 #050814、蓝芯 #1f47a6、青 #055674、
      // 紫 #2d2868、底青 #0c3c47；光晕中心略提亮，贴近原图观感）。
      style={{
        background:
          'radial-gradient(ellipse 55% 38% at 8% 25%, rgba(37, 99, 235, 0.9) 0%, rgba(31, 71, 166, 0.45) 45%, transparent 70%),'
          + ' radial-gradient(ellipse 45% 30% at 2% 52%, rgba(8, 145, 178, 0.75) 0%, transparent 70%),'
          + ' radial-gradient(ellipse 45% 32% at 93% 74%, rgba(109, 40, 217, 0.6) 0%, transparent 70%),'
          + ' radial-gradient(ellipse 60% 25% at 50% 96%, rgba(15, 118, 110, 0.55) 0%, transparent 70%),'
          + ' #050814',
        perspective: '1400px',
      }}
      onMouseMove={isDragging ? handleMouseMove : undefined}
      onMouseUp={isDragging ? handleMouseUp : undefined}
      onMouseLeave={isDragging ? handleMouseUp : undefined}
      onTouchMove={isDragging ? handleTouchMove : undefined}
      onTouchEnd={isDragging ? handleTouchEnd : undefined}
    >
      <div
        className="absolute rounded-[48px] p-2 flex shrink-0 items-stretch justify-center shadow-[0_0_0_3px_#000,0_20px_40px_rgba(0,0,0,0.7)]"
        data-duo-frame={(activeVariant === "duoOuter" || activeVariant === "duoInner") ? activeVariant : undefined}
        onClick={handleFrameClick}
        style={{
          background: 'linear-gradient(145deg, #444, #111)',
          width: `${previewWidth}px`,
          height: `${previewHeight}px`,
          boxSizing: 'content-box',
          left: '50%',
          top: '50%',
          // Duo 开屏动画：设备框本身不转，里面屏幕拆成左右两半绕中间缝转（合页折），
          // 框的宽在换尺寸那一下跟着过渡 466↔964，高一直是 678 不变，转完拼成另一块屏。
          // 横竖屏旋转动画：转出去时整个设备框绕 Z 轴转 90° + 缩到 0.55，
          // 转到一半换尺寸，再转回正。跟 Duo 折叠同一个路子：框带着屏幕内容一起转。
          // 变换函数列表固定写死（translate + scale + rotateZ + scale），
          // 转与不转只改数值，这样换尺寸时 scale 跟着变也能平滑插值，不会跳。
          // 只在动画那几百毫秒里加过渡，平时不加，免得平时切裁切模式、改尺寸也跟着慢慢晃。
          transform: `translate(-50%, -50%) scale(${scale}) rotateZ(${rotatePhase === "rotating-out" ? 90 * rotateDir : 0}deg) scale(${rotatePhase === "rotating-out" ? 0.55 : 1})`,
          transition: duoFoldPhase !== "idle"
            ? `transform ${DUO_FOLD_MS}ms ease-in-out, width ${DUO_FOLD_MS}ms ease-in-out`
            : rotatePhase !== "idle"
              ? `transform ${ROTATE_MS}ms ease-in-out`
              : undefined,
          cursor: (activeVariant === "duoOuter" || activeVariant === "duoInner") ? "pointer" : undefined,
        }}
      >
        <button
          className="absolute -right-3.5 top-[90px] w-3 h-[60px] rounded-[3px] bg-[#555] border-none cursor-pointer active:translate-x-px"
          onClick={handleSideButtonClick}
          disabled={isAnimatingDragCancel || isAnimatingDragComplete || isAnimatingToSleep || isAnimatingFromSleep}
        />
        <div className="absolute w-max bottom-[101%] left-1/2 -translate-x-1/2 z-50 flex items-center gap-2 text-xs">
          {/* 横竖屏切换在画布下方尺寸切换器里（手机 / iPad 竖屏 / iPad 横屏 / Duo 外屏 / Duo 内屏），
              上面这排不再放“iPhone 竖屏 / 竖屏 / 横屏”分段切换，只留深景开关。 */}
          {/* Duo 开屏/合屏：只在 Duo 外屏 / Duo 内屏下出现，点一下屏幕拆成左右两半
              绕中间缝转开、中间换尺寸、再转平拼成另一块屏；再点一下合回去。 */}
          {(activeVariant === "duoOuter" || activeVariant === "duoInner") && (
            <div className="flex shrink-0 items-center rounded-md bg-white/80 dark:bg-gray-900/70 border border-gray-200 dark:border-gray-700 px-1 py-1">
              <button
                type="button"
                data-duo-fold
                onClick={toggleDuoFold}
                disabled={duoFoldPhase !== "idle" || rotatePhase !== "idle"}
                className="px-2 py-0.5 rounded text-xs whitespace-nowrap bg-black text-white dark:bg-white dark:text-black disabled:opacity-50"
              >
                {activeVariant === "duoOuter" ? "开屏" : "合屏"}
              </button>
            </div>
          )}
          <div
            className={`flex shrink-0 items-center gap-2 rounded-md bg-white/80 dark:bg-gray-900/70 border border-gray-200 dark:border-gray-700 px-2 py-1 ${hasFloatingLayers ? "" : "opacity-55"}`}
            title={hasFloatingLayers ? "开：人物层压住时钟；关：时钟在最上" : "这张壁纸没有浮动层，没有深景效果"}
          >
            <Label>{hasFloatingLayers ? "深景效果" : "深景 · 无浮层"}</Label>
            <Switch
              aria-label="深景效果"
              checked={clockDepthEffect && hasFloatingLayers}
              onCheckedChange={setClockDepthEffect}
              disabled={!hasFloatingLayers || isAnimatingDragCancel || isAnimatingDragComplete || isAnimatingToSleep || isAnimatingFromSleep}
            />
          </div>
          {hasAppearanceSplit && (
            <div className="flex items-center gap-2 rounded-md bg-white/80 dark:bg-gray-900/70 border border-gray-200 dark:border-gray-700 px-2 py-1">
              <Label>浅色</Label>
              <Sun className="h-3 w-3" />
              <Switch
                checked={theme === 'Dark'}
                onCheckedChange={(checked) => setTheme(checked ? 'Dark' : 'Light')}
                disabled={isAnimatingDragCancel || isAnimatingDragComplete || isAnimatingToSleep || isAnimatingFromSleep}
              />
              <Moon className="h-3 w-3" />
              <Label>深色</Label>
            </div>
          )}
        </div>

        {duoFoldPhase !== "idle" && (activeVariant === "duoOuter" || activeVariant === "duoInner") ? (
          // Duo 合页折：屏幕拆成左右两半，绕中间那条缝转。左半绕右沿（缝）转、
          // 右半绕左沿（缝）转，带 3D 透视（父层 perspective），转完拼成另一块屏。
          // 只在折叠动画那 840ms 里这样，平时还是一整块屏。两半里是同一套屏幕内容
          // 的克隆（只看不点），壁纸跟着两半一起走，不拉伸、不撕裂。
          <div
            className="relative flex-1 flex flex-row"
            data-duo-halves
            style={{ perspective: '1400px', transformStyle: 'preserve-3d' }}
          >
            <div
              className="relative h-full w-1/2 overflow-hidden"
              data-duo-half="left"
              style={{
                transformOrigin: 'right center',
                transform: `rotateY(${duoFoldAngle}deg)`,
                transition: `transform ${DUO_FOLD_MS}ms ease-in-out`,
              }}
            >
              {renderScreenPanel({ interactive: false, roundedClass: 'rounded-l-[40px]', className: 'absolute top-0 left-0 h-full', style: { width: '200%' } })}
            </div>
            <div
              className="relative h-full w-1/2 overflow-hidden"
              data-duo-half="right"
              style={{
                transformOrigin: 'left center',
                transform: `rotateY(${-duoFoldAngle}deg)`,
                transition: `transform ${DUO_FOLD_MS}ms ease-in-out`,
              }}
            >
              {renderScreenPanel({ interactive: false, roundedClass: 'rounded-r-[40px]', className: 'absolute top-0 right-0 h-full', style: { width: '200%' } })}
            </div>
            {/* 中间缝：合页的位置，转的时候一条细线看得见 */}
            <div className="pointer-events-none absolute left-1/2 top-0 z-10 h-full w-[2px] -translate-x-1/2 bg-black/40" />
          </div>
        ) : (
          renderScreenPanel({ interactive: true, roundedClass: 'rounded-[40px]', className: 'relative flex-1' })
        )}
      </div>
    </div>
  );
}
