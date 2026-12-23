"use client";

import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { Minus, Plus, Crosshair, Square, Crop, Rotate3D, TabletSmartphone, ChevronDown, ChevronUp } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useLocalStorage } from "@/hooks/use-local-storage";
import { useCanvasSize } from "@/hooks/use-canvas-size";
import { useCanvasZoom } from "@/hooks/use-canvas-zoom";
import { useCanvasPan } from "@/hooks/use-canvas-pan";
import { useClipboard } from "@/hooks/use-clipboard";
import { useKeyboardShortcuts } from "@/hooks/use-keyboard-shortcuts";
import { useTouchGestures } from "@/hooks/use-touch-gestures";
import { useEditor } from "./editor-context";
import type { AnyLayer } from "@/lib/ca/types";
import { getRootFlip } from "./canvas-preview/utils/coordinates";
import { getDuoGuideDisplayFrames, getDuoFillCross } from "@/lib/editor/duo-guides";
import { applyOverrides } from "./canvas-preview/utils/layerApplication";
import { applySettledTimeOffsets } from "@/lib/viewer-transition";
import GyroControls from "./gyro/GyroControls";
import { LayerRenderer } from "./inspector/canvas/LayerRenderer";
import { findById } from "@/lib/editor/layer-utils";
import { MoveableOverlay } from "./inspector/canvas/MoveableOverlay";
import Moveable from "react-moveable";
import { useTimeline } from "@/context/TimelineContext";
import DevicePreview, { ROTATE_MS, type RotatePhase } from "./device-preview/DevicePreview";
import TimelineControls from "./timeline/TimelineControls";
import { type VariantId } from "@/lib/dual-size-export";

export function CanvasPreview({ defaultShowPreview = false, hideChrome = false, swayPlaying = false, screenSwipeUnlock = false, onPhoneStateChange, autoUnlockSignal = 0, autoLockSignal = 0, autoSleepSignal = 0, autoWakeSignal = 0, hideHomeScreen = false, tiltParallax = false }: {
  defaultShowPreview?: boolean;
  hideChrome?: boolean;
  // 查看器只看模式：swayPlaying 为真时壁纸左右晃（视差动起来），锁屏不动；
  // screenSwipeUnlock 为真时锁屏上任意位置往上滑都能解锁；
  // autoUnlockSignal 每次 +1 就自动上滑解锁一次（点“播放”或“保存预览视频”时用）；
  // autoLockSignal 每次 +1 就回到锁屏一次（点“播放”重播时用）。
  swayPlaying?: boolean;
  screenSwipeUnlock?: boolean;
  onPhoneStateChange?: (state: string) => void;
  autoUnlockSignal?: number;
  autoLockSignal?: number;
  autoSleepSignal?: number;
  autoWakeSignal?: number;
  // 查看器四态：解锁态隐藏桌面层，主屏态显示。
  hideHomeScreen?: boolean;
  // 查看器倾斜视差：左右倾斜手机，壁纸前后层错开（真陀螺仪，不是自动晃）。
  tiltParallax?: boolean;
} = {}) {
  const ref = useRef<HTMLDivElement | null>(null);
  const {
    doc,
    viewDoc,
    activeVariant,
    setActiveVariant,
    viewScale,
    selectLayer,
    addImageLayerFromFile,
    hiddenLayerIds,
  } = useEditor();
  // 显示用的文档：当前尺寸的预览文档（原文档按画布比例缩过去、换上那套的图）；
  // 编辑操作（选图层、加图层、改图层）仍走原文档 doc。
  const dispDoc = viewDoc ?? doc;
  const docRef = useRef<typeof doc>(doc);
  useEffect(() => { docRef.current = doc; }, [doc]);

  const size = useCanvasSize(ref);
  const { userScale, setUserScale } = useCanvasZoom(ref);
  const { pan, setPan, isPanning, setIsPanning, panDragRef } = useCanvasPan();
  const [useGyroControls, setUseGyroControls] = useState(false);
  // 晃动时陀螺仪视差也要开（陀螺仪壁纸靠视差组动，非陀螺仪壁纸靠下面容器位移）。
  const gyroActive = useGyroControls || swayPlaying || tiltParallax;
  // 晃动：非陀螺仪壁纸直接位移背景/浮动两层容器（不走 React 重渲染，60fps 也不卡）。
  const bgSwayRef = useRef<HTMLDivElement | null>(null);
  const floatSwayRef = useRef<HTMLDivElement | null>(null);
  const swayStartRef = useRef<number | null>(null);
  const swayLastUpdateRef = useRef(0);

  useEffect(() => {
    if (!swayPlaying) {
      if (bgSwayRef.current) bgSwayRef.current.style.transform = "";
      if (floatSwayRef.current) floatSwayRef.current.style.transform = "";
      setGyroX(0);
      setGyroY(0);
      swayStartRef.current = null;
      return;
    }
    let raf: number;
    const tick = (t: number) => {
      if (swayStartRef.current == null) swayStartRef.current = t;
      const elapsed = (t - swayStartRef.current) / 1000;
      const phase = (elapsed / 3) * Math.PI * 2; // 3 秒一个来回，和录视频一致
      const sx = Math.sin(phase);
      const sy = Math.cos(phase);
      if (doc?.meta.gyroEnabled) {
        // 陀螺仪壁纸：走视差组，30fps 更新就够顺滑，免得整棵图层树 60fps 重渲染。
        if (t - swayLastUpdateRef.current >= 33) {
          swayLastUpdateRef.current = t;
          setGyroX(sx);
          setGyroY(sy * 0.5);
        }
      } else {
        if (bgSwayRef.current) bgSwayRef.current.style.transform = `translate(${sx * 15}px, 0px)`;
        if (floatSwayRef.current) floatSwayRef.current.style.transform = `translate(${sx * 30}px, ${sy * 8}px)`;
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(raf);
      swayStartRef.current = null;
    };
  }, [swayPlaying, doc?.meta.gyroEnabled]);
  // 倾斜视差：听手机姿态，左右倾（gamma）为主、前后倾（beta）为辅，
  // 陀螺仪壁纸走视差组，普通壁纸直接位移前后两层容器（和自动晃同一套位移量）。
  useEffect(() => {
    if (!tiltParallax) return;
    let raf = 0;
    let pending: { x: number; y: number } | null = null;
    const apply = () => {
      raf = 0;
      if (!pending) return;
      const { x, y } = pending;
      if (doc?.meta.gyroEnabled) {
        setGyroX(x);
        setGyroY(y * 0.5);
      } else {
        if (bgSwayRef.current) bgSwayRef.current.style.transform = `translate(${x * 15}px, 0px)`;
        if (floatSwayRef.current) floatSwayRef.current.style.transform = `translate(${x * 30}px, ${y * 8}px)`;
      }
    };
    const onOrient = (e: DeviceOrientationEvent) => {
      if (e.gamma == null && e.beta == null) return;
      const clamp = (v: number) => Math.max(-1, Math.min(1, v));
      pending = { x: clamp((e.gamma ?? 0) / 22), y: clamp(((e.beta ?? 45) - 45) / 22) };
      if (!raf) raf = requestAnimationFrame(apply);
    };
    window.addEventListener("deviceorientation", onOrient);
    return () => {
      window.removeEventListener("deviceorientation", onOrient);
      if (raf) cancelAnimationFrame(raf);
      if (bgSwayRef.current) bgSwayRef.current.style.transform = "";
      if (floatSwayRef.current) floatSwayRef.current.style.transform = "";
      setGyroX(0);
      setGyroY(0);
    };
  }, [tiltParallax, doc?.meta.gyroEnabled]);
  // 查看器只看模式（?view=1）默认进锁屏预览（DevicePreview），直接看锁屏效果。
  const [showPreview, setShowPreview] = useState(defaultShowPreview);
  // 横竖屏旋转动画：切尺寸在竖屏和横屏之间换时，设备框先转出去（旧框转 90°+缩到 0.55），
  // 转到一半换尺寸，再转回来（新框转回正），像真拿着 iPad 转一下，不是瞬间换长宽。
  // 同方向换尺寸（竖屏↔竖屏、横屏↔横屏）不转，直接换。Duo 外屏↔内屏都是竖屏，走折叠动画，不走这里。
  const [rotatePhase, setRotatePhase] = useState<RotatePhase>("idle");
  const [rotateDir, setRotateDir] = useState<1 | -1>(1);
  const rotateTimerRef = useRef<number | null>(null);
  useEffect(() => () => {
    if (rotateTimerRef.current) window.clearTimeout(rotateTimerRef.current);
  }, []);
  const handleVariantClick = (target: VariantId) => {
    if (target === activeVariant) return;
    if (rotatePhase !== "idle") return;
    // 横屏的两套：iPad 横屏 1180×820、Duo 内屏 964×678；其余三套（手机、iPad 竖屏、Duo 外屏 466×678）都是竖屏。
    const isLandscape = (v: VariantId) => v === "ipadLandscape" || v === "duoInner";
    // Duo 外屏↔内屏是开合关系，不转屏：直接换，折叠动画走 DevicePreview 里那个开屏/合屏按钮。
    const isDuoPair = (a: VariantId, b: VariantId) =>
      (a === "duoOuter" && b === "duoInner") || (a === "duoInner" && b === "duoOuter");
    if (isDuoPair(target, activeVariant) || isLandscape(target) === isLandscape(activeVariant)) {
      setActiveVariant(target);
      return;
    }
    // 竖屏→横屏顺时针转（+90°），横屏→竖屏逆时针转（-90°）。
    setRotateDir(isLandscape(target) ? 1 : -1);
    setRotatePhase("rotating-out");
    rotateTimerRef.current = window.setTimeout(() => {
      setActiveVariant(target);
      setRotatePhase("rotating-in");
      rotateTimerRef.current = window.setTimeout(() => {
        setRotatePhase("idle");
      }, ROTATE_MS);
    }, ROTATE_MS);
  };
  // 设备尺寸 dock 只在检查器左边竖列（用户 2026-12-23 定，画布下边横排
  // 已移除）。检查器 dock 点尺寸喊 caplay:variant-switch，这里接住走
  // 同一套转屏动画，并回 handled，免得检查器再直接切一遍。
  const handleVariantClickRef = useRef(handleVariantClick);
  handleVariantClickRef.current = handleVariantClick;
  useEffect(() => {
    const onSwitch = (e: Event) => {
      const detail = (e as CustomEvent<{ id: VariantId; handled: boolean }>).detail;
      if (!detail) return;
      detail.handled = true;
      handleVariantClickRef.current(detail.id);
    };
    window.addEventListener("caplay:variant-switch", onSwitch as EventListener);
    return () => {
      window.removeEventListener("caplay:variant-switch", onSwitch as EventListener);
    };
  }, []);
  const [gyroY, setGyroY] = useState(0);
  const [gyroX, setGyroX] = useState(0);
  const [SNAP_THRESHOLD] = useLocalStorage<number>("caplay_settings_snap_threshold", 12);
  const [snapEdgesEnabled] = useLocalStorage<boolean>("caplay_settings_snap_edges", true);
  const [snapLayersEnabled] = useLocalStorage<boolean>("caplay_settings_snap_layers", true);
  const [snapResizeEnabled] = useLocalStorage<boolean>("caplay_settings_snap_resize", true);
  const [snapRotationEnabled] = useLocalStorage<boolean>("caplay_settings_snap_rotation", true);
  const [showEdgeGuide, setShowEdgeGuide] = useLocalStorage<boolean>("caplay_preview_edge_guide", false);
  const [clipToCanvas, setClipToCanvas] = useLocalStorage<boolean>("caplay_preview_clip", false);
  const [showBackground] = useLocalStorage<boolean>("caplay_preview_show_background", true);
  const [showAnchorPoint] = useLocalStorage<boolean>("caplay_preview_anchor_point", false);
  const [pinchZoomSensitivity] = useLocalStorage<number>("caplay_settings_pinch_zoom_sensitivity", 1);

  useClipboard();
  const {
    isPlaying,
    play,
    pause,
    stop,
  } = useTimeline();

  useEffect(() => {
    if (showPreview) {
      play();
      setUserScale(.9);
    } else {
      pause();
      setUserScale(1);
      setPan({ x: 0, y: 0 });
    }
  }, [showPreview]);

  // 切尺寸时缩放按新那套重新算，不沿用上一套的：手动缩放回到 1、平移回到 0，
  // fitScale 按新那套的尺寸重新算，画布按新那套居中舒展开，不挤在一起。
  const prevVariantRef = useRef(activeVariant);
  useEffect(() => {
    if (prevVariantRef.current === activeVariant) return;
    prevVariantRef.current = activeVariant;
    setUserScale(1);
    setPan({ x: 0, y: 0 });
  }, [activeVariant]);

  const { fitScale, baseOffsetX, baseOffsetY } = useMemo(() => {
    const w = dispDoc?.meta.width ?? 390;
    const h = dispDoc?.meta.height ?? 844;
    // 编辑画布按容器大小等比缩小显示（宽高一起按同一个比例缩，缩到整块画布
    // 都放得下、看得全、能编辑）：手机 390×844 本来就放得下，不缩；
    // iPad 竖屏 820×1180、横屏 1180×820、Duo 内屏 964×678 这些放不下的，
    // 等比缩到放得下为止。尺寸本身还是真实的（画布样式宽高就是真实尺寸，
    // 顶栏数字和检查器里的数不变），只是显示的时候等比缩了一下；
    // 用户点加减号还能再放大缩小。居中偏移按缩完的尺寸算，不然缩完画布偏一边。
    const pad = 16;
    const maxW = size.w - pad * 2;
    const maxH = size.h - pad * 2;
    const s = Math.min(1, maxW / w, maxH / h);
    const fit = s > 0 && Number.isFinite(s) ? s : 1;
    const ox = (size.w - w * fit) / 2;
    const oy = (size.h - h * fit) / 2;
    return { fitScale: fit, baseOffsetX: ox, baseOffsetY: oy };
  }, [size.w, size.h, dispDoc?.meta.width, dispDoc?.meta.height]);

  // 预览里设备框要整块看得见（锁屏时钟、dock 都在），不能只露中间一截：
  // 预览单独算一个放得下的缩放，编辑态画布按上面那套适配缩放显示。
  const previewFitScale = useMemo(() => {
    const w = dispDoc?.meta.width ?? 390;
    const h = dispDoc?.meta.height ?? 844;
    const pad = 16;
    const maxW = size.w - pad * 2;
    const maxH = size.h - pad * 2;
    const s = Math.min(maxW / w, maxH / h);
    return s > 0 && Number.isFinite(s) ? s : 1;
  }, [size.w, size.h, dispDoc?.meta.width, dispDoc?.meta.height]);

  // iPhone Duo 三圈裁切参考框（画布坐标）：只在编辑器里画的参考线，
  // 不是图层，不进 project.json、也不进导出的 .tendies。
  // 显示用真实尺寸：iPad 竖屏、横屏那两圈按 820×1180、1180×820 画，
  // 中心跟画布中心对齐，超出画布伸到外头去，不挤进 iPhone 框里。
  // 各套画布画法不一样（2026-12-09 用户定）：iPad 竖屏画布上竖屏那圈改虚线；
  // Duo 外屏/内屏只留 Duo 自己的那圈虚线（竖屏/横屏内接框，几乎就是画布本身），别的圈不要；
  // 手机、iPad 横屏还是原来三圈。
  const duoGuideFrames = useMemo(() => {
    const w = dispDoc?.meta.width ?? 390;
    const h = dispDoc?.meta.height ?? 844;
    return getDuoGuideDisplayFrames(w, h, activeVariant);
  }, [dispDoc?.meta.width, dispDoc?.meta.height, activeVariant]);

  // “都要填满”十字底纹（画布坐标）：iPhone 竖条 + 横屏横带叠起来的区域，
  // 跟三圈框同一套算法、同一个开关，只是编辑器里的 DOM 覆盖层，
  // 不进图层树、不进 project.json、不进导出的 .tendies。
  const duoFillCross = useMemo(() => {
    const w = dispDoc?.meta.width ?? 390;
    const h = dispDoc?.meta.height ?? 844;
    return getDuoFillCross(w, h);
  }, [dispDoc?.meta.width, dispDoc?.meta.height]);

  const scale = fitScale * userScale;
  const offsetX = baseOffsetX + pan.x;
  const offsetY = baseOffsetY + pan.y;

  const currentKey = dispDoc?.activeCA ?? 'floating';
  const current = dispDoc?.docs?.[currentKey];
  const otherKey = currentKey === 'floating' ? 'background' : 'floating';
  const other = dispDoc?.docs?.[otherKey];

  // 基础状态在真机上不存在，真机一开屏就是锁屏：稳态 timeOffset 按 Locked 查，
  // 画布一打开就是壁纸锁屏的真实样子，而不是没定格的基准姿势。
  // 有 Locked 切换的包才有值，没有的包原样返回，行为不变。
  const settledStateFor = (s?: string) =>
    (!s || s === 'Base State' || s === '基础状态') ? 'Locked' : s;

  const appliedLayers = useMemo(() => {
    if (!current) return [] as AnyLayer[];
    return applySettledTimeOffsets(
      applyOverrides(current.layers, current.stateOverrides, current.activeState),
      current.stateTransitions,
      settledStateFor(current.activeState)
    );
  }, [current?.layers, current?.stateOverrides, current?.activeState, current?.stateTransitions]);

  const backgroundLayers = useMemo(() => {
    if (!other || currentKey !== 'floating' || !showBackground) return [] as AnyLayer[];
    const src = current?.activeState;
    let effective: string | undefined = other.activeState;
    if (src && src !== '基础状态') {
      const isVariant = /\s(Light|Dark)$/.test(String(src));
      const base = String(src).replace(/\s(Light|Dark)$/, '');
      const otherStates = Array.isArray(other.states) ? other.states : [];
      const split = !!other.appearanceSplit;
      const mode: 'light' | 'dark' = (other.appearanceMode === 'dark') ? 'dark' : 'light';
      if (isVariant) {
        if (otherStates.includes(src)) {
          effective = src;
        } else if (split) {
          const light = `${base} Light`;
          const dark = `${base} Dark`;
          effective = otherStates.includes(light) ? light : (otherStates.includes(dark) ? dark : base);
        } else {
          effective = base;
        }
      } else {
        if (split) {
          const suffix = mode === 'dark' ? 'Dark' : 'Light';
          const candidate = `${base} ${suffix}`;
          effective = otherStates.includes(candidate) ? candidate : base;
        } else {
          effective = base;
        }
      }
    }
    return applySettledTimeOffsets(
      applyOverrides(other.layers, other.stateOverrides, effective),
      other.stateTransitions,
      settledStateFor(effective)
    );
  }, [other?.layers, other?.stateOverrides, other?.activeState, other?.states, other?.appearanceSplit, other?.appearanceMode, other?.stateTransitions, current?.activeState, currentKey, showBackground]);
  const [previewLayers, setPreviewLayers] = useState<AnyLayer[] | null>(null);

  const targetLayers = useMemo(() => {
    if (previewLayers) return previewLayers;
    if (currentKey === 'floating' && showBackground && backgroundLayers.length > 0) {
      return [...backgroundLayers, ...appliedLayers];
    }
    return appliedLayers;
  }, [appliedLayers, backgroundLayers, currentKey, showBackground, previewLayers]);

  // 切状态过渡只由图层渲染那套（useStateTransition，800ms）播。
  // 之前这里又加了一套画布级插值，两套打架：画布每帧改图层值，
  // 图层那套的动画被每帧取消、还卡在“过渡中”不更新，点锁屏/解锁/休眠
  // 图直接跳或干脆不动，之后预览上滑也被卡住。画布直接给目标图层，
  // 中间过程交给图层那套。
  const renderedLayers = targetLayers;

  const hasAnyEnabledAnimation = useMemo(() => {
    const hasAnimation = (layer: AnyLayer): boolean => {
      if (layer.animations?.some(a => a.enabled)) return true;
      if (layer.type === 'video' || layer.type === 'emitter') return true;
      if (layer.type === 'replicator' && (layer.instanceDelay ?? 0) > 0) return true;
      return layer.children?.some(hasAnimation) ?? false;
    };
    return renderedLayers?.some(hasAnimation) ?? false;
  }, [renderedLayers]);

  useEffect(() => {
    if (!hasAnyEnabledAnimation && isPlaying) {
      stop();
    }
  }, [hasAnyEnabledAnimation, isPlaying]);

  useKeyboardShortcuts({
    canvasRef: ref,
    baseOffsetX,
    baseOffsetY,
    fitScale,
    pan,
    scale,
    userScale,
    setUserScale,
    setPan,
  });

  const {
    handleWheel,
    handleTouchStart,
    handleTouchMove,
    handleTouchEnd,
    handleTouchCancel,
  } = useTouchGestures({
    canvasRef: ref,
    baseOffsetX,
    baseOffsetY,
    fitScale,
    pan,
    scale,
    userScale,
    setUserScale,
    setPan,
    pinchZoomSensitivity,
  });

  const selectedLayer = !showPreview ? findById(renderedLayers, current?.selectedId) : null;
  const moveableRef = useRef<Moveable>(null);

  // 双击图层出右键菜单（置于顶层/上移一层/重命名/复制/删除），详情页不弹：
  // 双击判定放在画布卡片这一层（捕获阶段），因为第一次点按选中图层后，
  // 选中框（Moveable 控制框）会盖在图层上面，第二次点按落到控制框、到不了
  // 图层本身，图层自己的双击判定接不到。放画布这一层，两次点按都看得到。
  // 单击什么都不出，只选中（选中逻辑一点没动）。
  // 手指双击比鼠标慢、落点也更飘：时间窗 500ms、移动容忍 12px。
  // 点在选中框的手柄上也算点在当前选中的图层上（控制框只属于它），
  // 真正的缩放/旋转是拖动手势，移动超 12px 就由 move 判定取消双击，不会误开菜单。
  // 双击到了就发一个合成 contextmenu 给图层 div，图层右键菜单那边认合成事件、
  // 直接开在点按的位置。
  const lastTapRef = useRef<{ id: string; time: number; x: number; y: number } | null>(null);
  const layerIdsRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    const ids = new Set<string>();
    const collect = (layers: AnyLayer[]) => {
      for (const l of layers) {
        ids.add(l.id);
        if (l.children) collect(l.children);
      }
    };
    collect(renderedLayers);
    layerIdsRef.current = ids;
  }, [renderedLayers]);
  const handleCanvasPointerDownCapture = (e: React.PointerEvent) => {
    if (showPreview) return;
    const target = e.target as HTMLElement | null;
    const controlBox = target?.closest?.('.moveable-control-box');
    // 从点按目标往上找图层（图层 div 的 id 就是图层 id）
    let id: string | null = null;
    let el: HTMLElement | null = target;
    while (el) {
      if (el.id && layerIdsRef.current.has(el.id)) { id = el.id; break; }
      el = el.parentElement;
    }
    // 点在选中框上（含手柄/拖拽区）：控制框只属于当前选中的图层，算点在它身上
    if (!id && controlBox) id = current?.selectedId ?? null;
    if (!id) { lastTapRef.current = null; return; }
    const now = performance.now();
    const prev = lastTapRef.current;
    if (prev && prev.id === id && now - prev.time <= 500) {
      lastTapRef.current = null;
      const layerEl = document.getElementById(id) || document.getElementById(id + '-disabled');
      if (!layerEl) return;
      layerEl.dispatchEvent(new MouseEvent('contextmenu', {
        bubbles: true,
        cancelable: true,
        view: window,
        button: 0,
        clientX: e.clientX,
        clientY: e.clientY,
      }));
      return;
    }
    lastTapRef.current = { id, time: now, x: e.clientX, y: e.clientY };
  };
  const handleCanvasPointerMoveCapture = (e: React.PointerEvent) => {
    const prev = lastTapRef.current;
    if (!prev) return;
    if (Math.hypot(e.clientX - prev.x, e.clientY - prev.y) > 12) lastTapRef.current = null;
  };

  useEffect(() => {
    moveableRef.current?.updateRect();
  }, [scale, offsetX, offsetY]);

  return (
    <div className="flex h-full w-full flex-col">
    <Card
      ref={ref}
      className={`relative w-full flex-1 min-h-0 overflow-hidden p-0 border-0 rounded-none shadow-none bg-transparent ${isPanning ? 'cursor-grabbing' : ''}`}
      data-tour-id="canvas"
      onDragOver={(e) => {
        e.preventDefault();
      }}
      onDrop={async (e) => {
        if (!e.dataTransfer) return;
        e.preventDefault();
        const files = Array.from(e.dataTransfer.files || []);
        for (const file of files) {
          if (/^image\//i.test(file.type)) {
            await addImageLayerFromFile(file, currentKey);
          }
        }
      }}
      onWheel={handleWheel}
      onPointerDownCapture={handleCanvasPointerDownCapture}
      onPointerMoveCapture={handleCanvasPointerMoveCapture}
      onTouchStart={handleTouchStart}
      onTouchMove={handleTouchMove}
      onTouchEnd={handleTouchEnd}
      onTouchCancel={handleTouchCancel}
      onMouseDown={(e) => {
        // Middle mouse button or Shift + drag to pan around
        if (!ref.current) return;
        if (e.shiftKey || e.button === 1) {
          e.preventDefault();
          const startClientX = e.clientX;
          const startClientY = e.clientY;
          panDragRef.current = {
            startClientX,
            startClientY,
            startPanX: pan.x,
            startPanY: pan.y,
          };
          setIsPanning(true);
          const onMove = (ev: MouseEvent) => {
            const d = panDragRef.current;
            if (!d) return;
            const dx = ev.clientX - d.startClientX;
            const dy = ev.clientY - d.startClientY;
            setPan({ x: d.startPanX + dx, y: d.startPanY + dy });
          };
          const onUp = () => {
            panDragRef.current = null;
            setIsPanning(false);
            window.removeEventListener('mousemove', onMove);
            window.removeEventListener('mouseup', onUp);
          };
          window.addEventListener('mousemove', onMove);
          window.addEventListener('mouseup', onUp);
          return;
        }
      }}
      onKeyDown={() => { }}
    >
      <MoveableOverlay
        moveableRef={moveableRef}
        selectedLayer={selectedLayer}
        renderedLayers={renderedLayers}
        showAnchorPoint={showAnchorPoint}
        snapThreshold={SNAP_THRESHOLD}
        snapEdgesEnabled={snapEdgesEnabled}
        snapRotationEnabled={snapRotationEnabled}
        snapLayersEnabled={snapLayersEnabled}
        snapResizeEnabled={snapResizeEnabled}
        activeState={current?.activeState}
        viewScale={viewScale}
      />
      <div
        className="absolute inset-0 dark:hidden cursor-[inherit]"
        style={{ background: "repeating-conic-gradient(#f8fafc 0% 25%, #e5e7eb 0% 50%) 50% / 20px 20px" }}
        onClick={() => selectLayer(null)}
      />
      <div
        className="absolute inset-0 hidden dark:block cursor-[inherit]"
        style={{ background: "repeating-conic-gradient(#0a0f1a 0% 25%, #121a2a 0% 50%) 50% / 20px 20px" }}
        onClick={() => selectLayer(null)}
      />
      <DevicePreview showPreview={showPreview} setPreviewLayers={setPreviewLayers} scale={showPreview ? previewFitScale * userScale : scale} screenSwipeUnlock={screenSwipeUnlock} onPhoneStateChange={onPhoneStateChange} autoUnlockSignal={autoUnlockSignal} autoLockSignal={autoLockSignal} autoSleepSignal={autoSleepSignal} autoWakeSignal={autoWakeSignal} hideHomeScreen={hideHomeScreen} rotatePhase={rotatePhase} rotateDir={rotateDir}>
        {/* 编辑态不画设备框：画布就是网格线底上的画布，方便对齐图层；
            设备框只在锁屏预览（DevicePreview）里出。尺寸切换器照样切尺寸，
            只是编辑态下画布是网格线、预览态下才是设备框。 */}
        <div
          id="root-canvas"
          className="absolute"
          style={{
            width: dispDoc?.meta.width,
            height: dispDoc?.meta.height,
            background: dispDoc?.meta.background ?? "#f3f4f6",
            transform: showPreview ? `scale(1)` : `translate(${offsetX}px, ${offsetY}px) scale(${scale})`,
            transformOrigin: "top left",
            borderRadius: 0,
            overflow: clipToCanvas || showPreview ? "hidden" : "visible",
            boxShadow: "0 0 0 1px rgba(0,0,0,0.05), 0 10px 30px rgba(0,0,0,0.08)",
            pointerEvents: showPreview ? "none" : "auto",
          }}
        >
          {currentKey === 'floating' && showBackground ? (
            <div ref={bgSwayRef} style={{ position: 'absolute', inset: 0, zIndex: 0 }}>
              {renderedLayers.slice(0, backgroundLayers.length).map((layer) =>
                <LayerRenderer
                  key={layer.id}
                  ca="background"
                  layer={layer}
                  useYUp={getRootFlip(dispDoc?.meta.geometryFlipped) === 0}
                  siblings={renderedLayers}
                  gyroX={gyroX}
                  gyroY={gyroY}
                  useGyroControls={gyroActive}
                  hiddenLayerIds={hiddenLayerIds}
                  moveableRef={moveableRef}
                  disableHitTesting
                />
              )}
            </div>
          ) : currentKey === 'background' ? (
            <div style={{ position: 'absolute', inset: 0, zIndex: 0 }}>
              {renderedLayers.map((layer) => (
                <LayerRenderer
                  key={layer.id}
                  ca={currentKey === 'background' ? 'background' : 'floating'}
                  layer={layer}
                  useYUp={getRootFlip(dispDoc?.meta.geometryFlipped) === 0}
                  siblings={renderedLayers}
                  gyroX={gyroX}
                  gyroY={gyroY}
                  useGyroControls={gyroActive}
                  hiddenLayerIds={hiddenLayerIds}
                  moveableRef={moveableRef}
                />
              ))}
            </div>
          ) : currentKey === 'wallpaper' ? (
            <div style={{ position: 'absolute', inset: 0, zIndex: 0 }}>
              {showPreview && <div id="lock-screen-clock" className="pt-[35px]" />}
              {renderedLayers
                .filter((layer) => ['FLOATING', 'BACKGROUND'].includes(layer.name))
                .map((layer) => (
                  <LayerRenderer
                    key={layer.id}
                    layer={layer}
                    useYUp={getRootFlip(dispDoc?.meta.geometryFlipped) === 0}
                    siblings={renderedLayers}
                    gyroX={gyroX}
                    gyroY={gyroY}
                    useGyroControls={gyroActive}
                    hiddenLayerIds={hiddenLayerIds}
                    moveableRef={moveableRef}
                  />
                ))}
            </div>
          ) : null}
          {currentKey === 'floating' && (
            <div ref={floatSwayRef} style={{ position: 'absolute', inset: 0, zIndex: 100 }}>
              {showPreview && <div id="lock-screen-clock" className="pt-[35px]" />}
              {showBackground
                ? renderedLayers.slice(backgroundLayers.length).map((layer) => (
                  <LayerRenderer
                    key={layer.id}
                    layer={layer}
                    useYUp={getRootFlip(dispDoc?.meta.geometryFlipped) === 0}
                    siblings={renderedLayers}
                    gyroX={gyroX}
                    gyroY={gyroY}
                    useGyroControls={gyroActive}
                    hiddenLayerIds={hiddenLayerIds}
                    moveableRef={moveableRef}
                  />
                ))
                : renderedLayers.map((layer) => (
                  <LayerRenderer
                    key={layer.id}
                    layer={layer}
                    useYUp={getRootFlip(dispDoc?.meta.geometryFlipped) === 0}
                    siblings={renderedLayers}
                    gyroX={gyroX}
                    gyroY={gyroY}
                    useGyroControls={gyroActive}
                    hiddenLayerIds={hiddenLayerIds}
                    moveableRef={moveableRef}
                  />
                ))
              }
            </div>
          )}
          {/* Edge guide overlay */}
          {showEdgeGuide && (
            <div
              style={{
                position: 'absolute',
                inset: 0,
                pointerEvents: 'none',
                border: '3px dotted #ffffff',
                borderRadius: 0,
                mixBlendMode: 'difference',
                zIndex: 2000,
              }}
            />
          )}
          {/* “都要填满”标签：只留虚线框和标签，框里的淡紫色填充已去掉——
              填充会把壁纸本来的颜色盖住。跟三圈框同一个开关（边缘参考线），
              锁屏预览里不画。标签放竖条底部正中（bottom: 8，躲开“竖屏”圈底边那条实线），
              躲开左侧工具栏。Duo 画布上不画（只留 Duo 自己的虚线框）。 */}
          {showEdgeGuide && !showPreview && duoFillCross && activeVariant !== "duoOuter" && activeVariant !== "duoInner" && (
            <div
              data-duo-fill-cross
              style={{
                position: 'absolute',
                left: 0,
                top: 0,
                width: dispDoc?.meta.width ?? 390,
                height: dispDoc?.meta.height ?? 844,
                pointerEvents: 'none',
                zIndex: 2000,
              }}
            >
              <span
                data-duo-fill-cross-label
                style={{
                  position: 'absolute',
                  left: '50%',
                  bottom: 8,
                  transform: 'translateX(-50%)',
                  background: '#a855f7',
                  color: '#ffffff',
                  fontSize: 12,
                  lineHeight: 1.4,
                  fontWeight: 600,
                  padding: '1px 6px',
                  borderRadius: 999,
                  whiteSpace: 'nowrap',
                }}
              >
                都要填满
              </span>
            </div>
          )}
          {/* iPhone Duo 三圈裁切参考框：跟边缘参考线同一个开关，锁屏预览里不画
              （预览有自己的三种裁切模式）。竖屏、横屏那两圈按真实尺寸画，
              中心跟画布中心对齐，超出画布伸到外头去。手机、iPad 横屏画布上
              中间“竖屏”那圈用 3px 实线琥珀色，跟画布边缘的白色点线分得开；
              iPad 竖屏画布上竖屏那圈改虚线；Duo 外屏/内屏只留 Duo 自己的那圈虚线。 */}
          {showEdgeGuide && !showPreview && duoGuideFrames.map((f) => (
            <div
              key={f.mode}
              data-duo-guide={f.mode}
              style={{
                position: 'absolute',
                left: f.x,
                top: f.y,
                width: f.w,
                height: f.h,
                pointerEvents: 'none',
                border: f.dash ? `2px dashed ${f.color}` : `3px solid ${f.color}`,
                borderRadius: 0,
                zIndex: 2001,
              }}
            >
              <span
                data-duo-guide-label={f.mode}
                style={{
                  position: 'absolute',
                  // “竖屏”那圈的标签放顶边正中，左上角会被左侧工具栏盖住。
                  left: f.mode === 'portrait' ? '50%' : 4,
                  top: 4,
                  transform: f.mode === 'portrait' ? 'translateX(-50%)' : undefined,
                  background: f.color,
                  color: '#ffffff',
                  fontSize: 12,
                  lineHeight: 1.4,
                  fontWeight: 600,
                  padding: '1px 6px',
                  borderRadius: 999,
                  whiteSpace: 'nowrap',
                }}
              >
                {f.label}
              </span>
            </div>
          ))}
        </div>
      </DevicePreview>

      {useGyroControls && (
        <GyroControls
          value={{ x: gyroX, y: gyroY }}
          onChange={(xy) => {
            setGyroX(xy.x);
            setGyroY(xy.y);
          }}
        />
      )}
      {/* Preview toggles (bottom-right) — 只看模式不显示，界面要干净只剩锁屏。 */}
      {!hideChrome && (
      <div data-canvas-preview-toggles className="absolute flex flex-col left-2 top-2 z-10 gap-2">
        {currentKey === 'wallpaper' && (
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                type="button"
                size="icon"
                variant={useGyroControls ? "default" : "outline"}
                aria-pressed={useGyroControls}
                aria-label="切换陀螺仪"
                onClick={() => setUseGyroControls((v: boolean) => !v)}
                className={`h-8 w-8 ${useGyroControls ? '' : 'hover:text-primary hover:border-primary/50 hover:bg-primary/10'}`}
              >
                <Rotate3D className="h-4 w-4" />
              </Button>
            </TooltipTrigger>
            <TooltipContent side="left">陀螺仪</TooltipContent>
          </Tooltip>
        )}
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              type="button"
              size="icon"
              variant={showPreview ? "default" : "outline"}
              aria-pressed={showPreview}
              aria-label="切换预览"
              onClick={() => setShowPreview((v: boolean) => !v)}
              className={`h-8 w-8 ${showPreview ? '' : 'hover:text-primary hover:border-primary/50 hover:bg-primary/10'}`}
            >
              <TabletSmartphone className="h-4 w-4" />
            </Button>
          </TooltipTrigger>
          <TooltipContent side="left">显示预览</TooltipContent>
        </Tooltip>
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              type="button"
              size="icon"
              variant={showEdgeGuide ? "default" : "outline"}
              aria-pressed={showEdgeGuide}
              aria-label="切换边缘参考线"
              onClick={() => setShowEdgeGuide((v: boolean) => !v)}
              className={`h-8 w-8 ${showEdgeGuide ? '' : 'hover:text-primary hover:border-primary/50 hover:bg-primary/10'}`}
            >
              <Square className="h-4 w-4" />
            </Button>
          </TooltipTrigger>
          <TooltipContent side="left">边缘参考线</TooltipContent>
        </Tooltip>
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              type="button"
              size="icon"
              variant={clipToCanvas ? "default" : "outline"}
              aria-pressed={clipToCanvas}
              aria-label="切换裁剪到画布"
              onClick={() => setClipToCanvas((v: boolean) => !v)}
              className={`h-8 w-8 ${clipToCanvas ? '' : 'hover:text-primary hover:border-primary/50 hover:bg-primary/10'}`}
            >
              <Crop className="h-4 w-4" />
            </Button>
          </TooltipTrigger>
          <TooltipContent side="left">裁剪到画布</TooltipContent>
        </Tooltip>
      </div>
      )}

      {/* Zoom controls — 只看模式不显示 */}
      {!hideChrome && (
      <div data-canvas-zoom className="absolute top-2 right-2 z-10 flex flex-col gap-2">
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              size="icon"
              variant="outline"
              aria-label="放大"
              className={showPreview ? "caplay-zoom-btn-preview" : undefined}
              onClick={() => {
                if (!ref.current) return;
                const rect = ref.current.getBoundingClientRect();
                const clientX = rect.width / 2;
                const clientY = rect.height / 2;
                const worldX = (clientX - (baseOffsetX + pan.x)) / scale;
                const worldY = (clientY - (baseOffsetY + pan.y)) / scale;
                const nextUserScale = Math.min(5, userScale * 1.1);
                const nextScale = fitScale * nextUserScale;
                const nextPanX = clientX - worldX * nextScale - baseOffsetX;
                const nextPanY = clientY - worldY * nextScale - baseOffsetY;
                setUserScale(nextUserScale);
                setPan({ x: nextPanX, y: nextPanY });
              }}
            >
              <Plus className="h-4 w-4" />
            </Button>
          </TooltipTrigger>
          <TooltipContent side="left">放大</TooltipContent>
        </Tooltip>
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              size="icon"
              variant="outline"
              aria-label="缩小"
              className={showPreview ? "caplay-zoom-btn-preview" : undefined}
              onClick={() => {
                if (!ref.current) return;
                const rect = ref.current.getBoundingClientRect();
                const clientX = rect.width / 2;
                const clientY = rect.height / 2;
                const worldX = (clientX - (baseOffsetX + pan.x)) / scale;
                const worldY = (clientY - (baseOffsetY + pan.y)) / scale;
                const nextUserScale = Math.max(0.2, userScale / 1.1);
                const nextScale = fitScale * nextUserScale;
                const nextPanX = clientX - worldX * nextScale - baseOffsetX;
                const nextPanY = clientY - worldY * nextScale - baseOffsetY;
                setUserScale(nextUserScale);
                setPan({ x: nextPanX, y: nextPanY });
              }}
            >
              <Minus className="h-4 w-4" />
            </Button>
          </TooltipTrigger>
          <TooltipContent side="left">缩小</TooltipContent>
        </Tooltip>
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              size="icon"
              variant="outline"
              aria-label="居中显示"
              className={showPreview ? "caplay-zoom-btn-preview" : undefined}
              onClick={() => {
                setUserScale(1);
                setPan({ x: 0, y: 0 });
              }}
            >
              <Crosshair className="h-4 w-4" />
            </Button>
          </TooltipTrigger>
          <TooltipContent side="left">居中显示</TooltipContent>
        </Tooltip>
      </div>
      )}

      {/* Playback controls - visible only if any animation is enabled */}
      {hasAnyEnabledAnimation && !showPreview && (
        <TimelineControls />
      )}
    </Card>

    </div>
  );
}
