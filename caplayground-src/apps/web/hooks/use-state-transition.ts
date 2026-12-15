import { useEffect, useMemo, useRef, useState } from "react";
import { AnyLayer } from "@/lib/ca/types";
import { useEditor } from "@/components/editor/editor-context";
import { lerp, lerpColor } from "@/lib/editor/layer-utils";

interface TransitionValue {
  position: { x: number; y: number };
  zPosition: number;
  scale: number;
  rotation: number;
  rotationX: number;
  rotationY: number;
  cornerRadius: number;
  opacity: number;
  size: { w: number; h: number };
  backgroundColor?: string;
  // 子树动画定格的时间点（秒）：有值的状态切页签时跟着 800ms 一起插值，
  // 没值的包这里一直是 undefined，行为不变。
  timeOffset?: number;
}

const TRANSITION_DURATION = 800;

// 手机上点状态时画布被图层面板盖住、图层组件卸载，切回画布重新挂载
// 直接就是新状态终值，看着图不动/直接跳。记住每层上次的值和状态，
// 重新挂载时状态变了就从上次的值接着播过渡。
const lastByLayer = new Map<string, { value: TransitionValue; state: string }>();

export default function useStateTransition(layer: AnyLayer): TransitionValue {
  const { doc } = useEditor();
  const currentKey = doc?.activeCA ?? 'floating';
  const current = doc?.docs?.[currentKey];
  const activeState = current?.activeState ?? 'Base';

  const layerX = layer.position.x;
  const layerY = layer.position.y;
  const layerW = layer.size.w;
  const layerH = layer.size.h;
  const layerZ = layer.zPosition ?? 0;
  const layerScale = layer.scale ?? 1;
  const layerRotation = layer.rotation ?? 0;
  const layerRotationX = layer.rotationX ?? 0;
  const layerRotationY = layer.rotationY ?? 0;
  const layerCornerRadius = layer.cornerRadius ?? 0;
  const layerOpacity = layer.opacity ?? 1;
  const layerBgColor = layer.backgroundColor ?? "";
  const layerTimeOffset = layer.timeOffset;

  const [value, setValue] = useState<TransitionValue>(() => {
    const last = lastByLayer.get(layer.id);
    if (last && last.state !== activeState) return last.value;
    return {
      position: { x: layerX, y: layerY },
      zPosition: layerZ,
      scale: layerScale,
      rotation: layerRotation,
      rotationX: layerRotationX,
      rotationY: layerRotationY,
      cornerRadius: layerCornerRadius,
      opacity: layerOpacity,
      size: { w: layerW, h: layerH },
      backgroundColor: layerBgColor,
      timeOffset: layerTimeOffset,
    };
  });

  const isTransitioningRef = useRef(false);
  const startValueRef = useRef<TransitionValue>(value);
  const startTimeRef = useRef<number>(0);
  const animationRef = useRef<number | null>(null);
  const previousStateRef = useRef(lastByLayer.get(layer.id)?.state ?? activeState);

  const target = useMemo<TransitionValue>(() => ({
    position: { x: layerX, y: layerY },
    zPosition: layerZ,
    scale: layerScale,
    rotation: layerRotation,
    rotationX: layerRotationX,
    rotationY: layerRotationY,
    cornerRadius: layerCornerRadius,
    opacity: layerOpacity,
    size: { w: layerW, h: layerH },
    backgroundColor: layerBgColor,
    timeOffset: layerTimeOffset,
  }), [
    layerX,
    layerY,
    layerZ,
    layerScale,
    layerRotation,
    layerRotationX,
    layerRotationY,
    layerCornerRadius,
    layerOpacity,
    layerW,
    layerH,
    layerBgColor,
    layerTimeOffset,
  ]);

  // 目标值放 ref：切状态动画播的过程中目标再变（比如预览上滑逐帧改值），
  // 不取消正在播的动画；之前 effect 依赖 target，每帧 cleanup 取消动画、
  // isTransitioning 又一直是 true 不复位，图层就卡死不动，预览上滑也跟着卡。
  const targetRef = useRef(target);
  targetRef.current = target;
  const valueRef = useRef(value);
  valueRef.current = value;

  useEffect(() => {
    if (activeState === previousStateRef.current) return;
    previousStateRef.current = activeState;
    isTransitioningRef.current = true;
    startValueRef.current = valueRef.current;
    startTimeRef.current = performance.now();

    const animate = (now: number) => {
      const elapsed = now - startTimeRef.current;
      const progress = Math.min(elapsed / TRANSITION_DURATION, 1);
      const start = startValueRef.current;
      const target = targetRef.current;

      const startBg = start.backgroundColor;
      const targetBg = target.backgroundColor;
      let interpolatedBg = targetBg;
      if (startBg && targetBg && startBg !== targetBg) {
        interpolatedBg = lerpColor(startBg, targetBg, progress);
      }

      const startOff = start.timeOffset;
      const targetOff = target.timeOffset;
      let interpolatedOff: number | undefined;
      if (startOff === undefined && targetOff === undefined) interpolatedOff = undefined;
      else if (startOff === undefined) interpolatedOff = targetOff;
      else if (targetOff === undefined) interpolatedOff = startOff;
      else interpolatedOff = lerp(startOff, targetOff, progress);

      setValue({
        position: {
          x: lerp(start.position.x, target.position.x, progress),
          y: lerp(start.position.y, target.position.y, progress),
        },
        zPosition: lerp(start.zPosition, target.zPosition, progress),
        scale: lerp(start.scale, target.scale, progress),
        rotation: lerp(start.rotation, target.rotation, progress),
        rotationX: lerp(start.rotationX, target.rotationX, progress),
        rotationY: lerp(start.rotationY, target.rotationY, progress),
        cornerRadius: lerp(start.cornerRadius, target.cornerRadius, progress),
        opacity: lerp(start.opacity, target.opacity, progress),
        size: {
          w: lerp(start.size.w, target.size.w, progress),
          h: lerp(start.size.h, target.size.h, progress),
        },
        backgroundColor: interpolatedBg,
        timeOffset: interpolatedOff,
      });

      if (progress < 1) {
        animationRef.current = requestAnimationFrame(animate);
      } else {
        isTransitioningRef.current = false;
        animationRef.current = null;
      }
    };

    animationRef.current = requestAnimationFrame(animate);
    return () => {
      if (animationRef.current) {
        cancelAnimationFrame(animationRef.current);
        animationRef.current = null;
      }
      // 动画被打断也要复位，不然之后目标怎么变都不更新、图卡死。
      isTransitioningRef.current = false;
    };
  }, [activeState]);

  useEffect(() => {
    if (!isTransitioningRef.current) {
      setValue(target);
    }
  }, [target]);

  useEffect(() => {
    lastByLayer.set(layer.id, { value, state: activeState });
  }, [layer.id, value, activeState]);

  return value;
}
