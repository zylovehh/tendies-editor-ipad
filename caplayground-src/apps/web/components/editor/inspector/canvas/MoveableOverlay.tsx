import Moveable, { MoveableManagerInterface, Renderer } from "react-moveable";
import { useEditor } from "../../editor-context";
import { useEffect, useMemo, useRef, useState } from "react";
import { AnyLayer } from "@/lib/ca/types";
import { findPathTo } from "../../canvas-preview/utils/layerTree";
import { useTimeline } from "@/context/TimelineContext";
import { shiftAnimationValues } from "@/lib/editor/shift-animations";
import { hasJumpAnimation } from "@/lib/jump";

const DimensionViewable = {
  name: "dimensionViewable",
  props: [],
  events: [],
  render(moveable: MoveableManagerInterface<any, any>, React: Renderer) {
    const rect = moveable.getRect();
    return <div key={"dimension-viewer"} className={"moveable-dimension"} style={{
      position: "absolute",
      left: `${rect.width / 2}px`,
      top: `${rect.height + 20}px`,
      background: "#4af",
      borderRadius: "2px",
      padding: "2px 4px",
      color: "white",
      fontSize: "13px",
      whiteSpace: "nowrap",
      fontWeight: "bold",
      willChange: "transform",
      transform: `translate(-50%, 0px)`,
    }}>
      {Math.round(rect.offsetWidth)} x {Math.round(rect.offsetHeight)}
    </div>;
  },
};

const throttle = (value: number, step: number) => {
  return Math.round(value / step) * step;
}

const getLayersIds = (layers: AnyLayer[]): string[] => {
  return layers.flatMap((l) => {
    if (l.children) {
      return [l.id, ...getLayersIds(l.children)];
    }
    return l.id;
  });
}

export function MoveableOverlay({
  moveableRef,
  selectedLayer,
  renderedLayers,
  showAnchorPoint,
  snapThreshold,
  snapLayersEnabled,
  snapEdgesEnabled,
  snapRotationEnabled,
  snapResizeEnabled,
  activeState,
  viewScale,
}: {
  moveableRef: React.RefObject<Moveable | null>;
  selectedLayer: AnyLayer | null | undefined;
  renderedLayers: AnyLayer[];
  showAnchorPoint: boolean;
  snapThreshold: number;
  snapLayersEnabled: boolean;
  snapEdgesEnabled: boolean;
  snapRotationEnabled: boolean;
  snapResizeEnabled: boolean;
  activeState?: string;
  // 画布坐标 → 当前尺寸坐标的缩放：画布上拖出来的是当前尺寸的坐标，
  // 写回原文档前要除以它换算回画布坐标（x 除 sx、y 除 sy）。
  viewScale?: { sx: number; sy: number };
}) {
  const {
    updateLayer,
    dragJumpLayer,
    viewDoc,
    doc,
  } = useEditor();
  const { isPlaying } = useTimeline();
  // 吸附参考线按显示的画布尺寸画（当前尺寸），不是原文档的画布尺寸。
  const canvasW = (viewDoc ?? doc)?.meta.width ?? 390;
  const canvasH = (viewDoc ?? doc)?.meta.height ?? 844;
  const resizeStartRef = useRef<{ displayW: number; displayH: number; baseW: number; baseH: number } | null>(null);
  const sx = viewScale?.sx ?? 1;
  const sy = viewScale?.sy ?? 1;

  const elementGuidelines = useMemo(() => {
    return getLayersIds(renderedLayers)
      .filter((id: string) => id !== selectedLayer?.id)
      .map((id: string) => {
        return `[id="${id}"]`;
      });
  }, [renderedLayers, selectedLayer]);

  const [targetRef, setTargetRef] = useState<HTMLElement | null>(null);
  const [keepRatio, setKeepRatio] = useState(false);
  const [currentRotation, setCurrentRotation] = useState(0);
  const [currentTranslation, setCurrentTranslation] = useState({
    x: 0,
    y: 0,
  });
  const [currentSize, setCurrentSize] = useState<{ w: number | null; h: number | null }>({
    w: null,
    h: null,
  });
  const [isResizingFromCenter, setIsResizingFromCenter] = useState(false);

  const path = findPathTo(renderedLayers, selectedLayer?.id ?? '');

  // 画布拖动/旋转/缩放提交时，关键帧动画跟着平移同样的差值（跟几何页
  // 输入框同一套）。以前这里只写图层位置，跳跃这类绝对值关键帧还记着
  // 老位置，松手就被动画拽回去，看着就是不能调图层位置。
  // 动画要从原文档 doc 里拿：selectedLayer 是当前尺寸的显示副本，
  // 非手机尺寸时它的动画值是缩放过的，写回原文档会把数值写错。
  // 原文档里的图层（selectedLayer 是当前尺寸的显示副本，坐标缩放过）。
  const findBaseLayer = (): AnyLayer | undefined => {
    if (!selectedLayer || !doc) return undefined;
    const findBase = (layers: AnyLayer[] | undefined): AnyLayer | undefined => {
      for (const l of layers || []) {
        if (l.id === selectedLayer.id) return l;
        const sub = findBase(l.children);
        if (sub) return sub;
      }
      return undefined;
    };
    return Object.values(doc.docs).map((d: any) => findBase(d.layers)).find(Boolean);
  };

  const commitWithAnimationShift = (
    patch: Partial<AnyLayer>,
    shifts: Array<{ keyPath: string; delta: number }>,
  ) => {
    if (!selectedLayer) return;
    const baseLayer = findBaseLayer();
    // 跳跃图层缩放时中心跟着挪的那截位置：走拖动定起点/落点那条路，
    // 不然位置写进状态覆盖、跟跳跃关键帧打架。尺寸照常写。
    // 基础状态 dragJumpLayer 不接，落回下面普通平移。
    if (
      hasJumpAnimation(baseLayer) &&
      (patch as any).position &&
      shifts.length > 0 &&
      shifts.every((s) => s.keyPath === 'position.x' || s.keyPath === 'position.y')
    ) {
      const dx = shifts.find((s) => s.keyPath === 'position.x')?.delta ?? 0;
      const dy = shifts.find((s) => s.keyPath === 'position.y')?.delta ?? 0;
      if (dragJumpLayer(selectedLayer.id, dx, dy)) {
        const { position: _pos, ...rest } = patch as any;
        if (Object.keys(rest).length > 0) updateLayer(selectedLayer.id, rest);
        return;
      }
    }
    const shifted = shiftAnimationValues(baseLayer?.animations, shifts);
    if (!shifted) {
      updateLayer(selectedLayer.id, patch);
      return;
    }
    const inState = !!activeState && activeState !== 'Base State' && activeState !== '基础状态';
    if (inState) {
      // 选了状态时：位置/旋转进状态覆盖，动画打在基础图层上，分两次提交。
      updateLayer(selectedLayer.id, patch);
      updateLayer(selectedLayer.id, { animations: shifted } as Partial<AnyLayer>);
    } else {
      updateLayer(selectedLayer.id, { ...patch, animations: shifted } as Partial<AnyLayer>);
    }
  };

  useEffect(() => {
    if (!selectedLayer) return;
    setTargetRef(document.getElementById(selectedLayer.id));
  }, [selectedLayer, path]);

  // 切状态/改动画后图层被动画挪到别处（比如解锁态跳跃落点），选中框
  // 默认还停在基础位置，跟图对不上，拖落点时手不知道抓哪。等状态
  // 过渡播完再量一次框，让框跟到图现在站的地方。
  const animSignature = selectedLayer ? JSON.stringify(selectedLayer.animations ?? []) : "";
  useEffect(() => {
    if (!selectedLayer) return;
    const raf = requestAnimationFrame(() => moveableRef.current?.updateRect());
    const timer = setTimeout(() => moveableRef.current?.updateRect(), 900);
    return () => {
      cancelAnimationFrame(raf);
      clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeState, animSignature, selectedLayer?.id, selectedLayer?.position?.x, selectedLayer?.position?.y]);

  if (!selectedLayer) return null;
  const isResizing = currentSize.w !== null || currentSize.h !== null;
  const isDisabled = selectedLayer.animations?.some(a => a.enabled) && isPlaying;
  return (
    <Moveable
      className="!z-10"
      ables={[DimensionViewable]}
      ref={moveableRef}
      target={targetRef}
      origin={showAnchorPoint}
      verticalGuidelines={snapEdgesEnabled ? [0, canvasW / 2, canvasW] : []}
      horizontalGuidelines={snapEdgesEnabled ? [0, canvasH / 2, canvasH] : []}
      elementGuidelines={snapLayersEnabled ? elementGuidelines : []}
      props={{ dimensionViewable: true }}

      snappable={!isResizing || (isResizing && snapResizeEnabled)}
      snapThreshold={snapThreshold}
      snapDirections={{
        center: true,
        middle: true,
        bottom: true,
        left: true,
        right: true,
        top: true,
      }}
      elementSnapDirections={{
        center: true,
        middle: true,
        bottom: true,
        left: true,
        right: true,
        top: true,
      }}

      draggable={!isDisabled}
      dragArea
      onDragStart={({ target, currentTarget }) => {
      }}
      onDrag={({
        target,
        dist,
        transform,
      }) => {
        const useYUp = targetRef?.getAttribute('data-y-up') === 'true';
        setCurrentTranslation({
          x: dist[0],
          y: useYUp ? -dist[1] : dist[1],
        });
        target!.style.transform = transform;
      }}
      onDragEnd={({
        target
      }) => {
        if (!selectedLayer || (!currentTranslation.x && !currentTranslation.y)) return;
        // 跳跃图层分状态拖：锁屏/休眠拖定起点、解锁拖定落点，
        // 处理了就不用普通平移（那会把起点落点一起挪）。
        if (dragJumpLayer(selectedLayer.id, currentTranslation.x / sx, currentTranslation.y / sy)) {
          setCurrentTranslation({ x: 0, y: 0 });
          return;
        }
        // 画布上拖出来的是当前尺寸的坐标，写回原文档前换算回画布坐标；
        // 关键帧按换算后的差值一起平移，动画路径跟着图层走。
        // 位置从原文档坐标加拖动量：显示坐标带画布中心偏移，直接除缩放
        // 会把位置算飞（数值乱跳的根子）。铺满图层显示位置更是特殊算法，
        // 同样只认原坐标 + 差值。
        const basePos = findBaseLayer()?.position ?? selectedLayer.position;
        commitWithAnimationShift(
          {
            position: {
              x: basePos.x + currentTranslation.x / sx,
              y: basePos.y + currentTranslation.y / sy,
            },
          },
          [
            { keyPath: 'position.x', delta: currentTranslation.x / sx },
            { keyPath: 'position.y', delta: currentTranslation.y / sy },
          ],
        );
        setCurrentTranslation({
          x: 0,
          y: 0,
        });
      }}

      rotatable={!isDisabled}
      snapRotationThreshold={6}
      snapRotationDegrees={snapRotationEnabled ? [0, 90, 180, 270] : []}
      onBeforeRotate={(e) => {
        if (e.inputEvent.shiftKey) {
          e.setRotation(throttle(e.rotation, 15));
        }
      }}
      onRotate={({
        target,
        transform,
        rotation,
      }) => {
        setCurrentRotation(rotation);
        target!.style.transform = transform;
      }}
      onRotateEnd={() => {
        if (!selectedLayer) return;
        const nextRotation = -currentRotation;
        commitWithAnimationShift(
          { rotation: nextRotation },
          [{ keyPath: 'transform.rotation.z', delta: nextRotation - (selectedLayer.rotation ?? 0) }],
        );
      }}

      resizable={!isDisabled}
      keepRatio={keepRatio}
      onResizeStart={({ target }) => {
        // 记住起始显示尺寸：铺满图层在别的尺寸预览里显示尺寸和原尺寸
        // 不是等比关系（宽高分别填满），结束时只能按拖动差值换算，
        // 不能拿显示尺寸直接除缩放，不然高度会算飞。
        resizeStartRef.current = {
          displayW: selectedLayer?.size.w ?? 0,
          displayH: selectedLayer?.size.h ?? 0,
          baseW: findBaseLayer()?.size.w ?? selectedLayer?.size.w ?? 0,
          baseH: findBaseLayer()?.size.h ?? selectedLayer?.size.h ?? 0,
        };
      }}
      onBeforeResize={(e) => {
        if (e.inputEvent.shiftKey) {
          setKeepRatio(true);
        } else {
          setKeepRatio(false);
        }
        if (e.inputEvent.altKey) {
          e.setFixedDirection([0, 0]);
          setIsResizingFromCenter(true);
        } else {
          e.setFixedDirection(e.startFixedDirection);
          setIsResizingFromCenter(false);
        }
      }}
      onResize={({
        target, width, height,
        dist, delta, direction,
        transform,
      }) => {
        delta[0] && (target!.style.width = `${width}px`);
        delta[1] && (target!.style.height = `${height}px`);
        const useYUp = targetRef?.getAttribute('data-y-up') === 'true';
        setCurrentSize({
          w: width,
          h: height,
        });
        setCurrentTranslation({
          x: dist[0] * direction[0],
          y: (useYUp ? -dist[1] : dist[1]) * direction[1],
        });
        target!.style.transform = transform;
      }}
      onResizeEnd={({ target }) => {
        if (!selectedLayer) return;
        if (currentSize.w === null || currentSize.h === null) return;

        if (isResizingFromCenter) {
          updateLayer(selectedLayer.id, {
            size: {
              w: Math.max(1, Math.round((resizeStartRef.current?.baseW ?? currentSize.w / sx) + (currentSize.w - (resizeStartRef.current?.displayW ?? currentSize.w)) / sx)),
              h: Math.max(1, Math.round((resizeStartRef.current?.baseH ?? currentSize.h / sy) + (currentSize.h - (resizeStartRef.current?.displayH ?? currentSize.h)) / sy)),
            },
          });
        } else {
          // 先把拖动量换算回画布坐标，再按图层旋转角转成世界坐标（旋转本身不缩放）。
          const dx = (currentTranslation.x ?? 0) / sx;
          const dy = (currentTranslation.y ?? 0) / sy;
          const rotDeg = selectedLayer.rotation ?? 0;
          const scale = selectedLayer.scale ?? 1;
          const theta = (rotDeg * Math.PI) / 180;
          const cosT = Math.cos(theta);
          const sinT = Math.sin(theta);
          const worldDx = cosT * dx - sinT * dy;
          const worldDy = sinT * dx + cosT * dy;
          const basePos = findBaseLayer()?.position ?? selectedLayer.position;
          commitWithAnimationShift(
            {
              size: {
                w: Math.max(1, Math.round((resizeStartRef.current?.baseW ?? currentSize.w / sx) + (currentSize.w - (resizeStartRef.current?.displayW ?? currentSize.w)) / sx)),
                h: Math.max(1, Math.round((resizeStartRef.current?.baseH ?? currentSize.h / sy) + (currentSize.h - (resizeStartRef.current?.displayH ?? currentSize.h)) / sy)),
              },
              position: {
                x: basePos.x + (worldDx * scale) / 2,
                y: basePos.y + (worldDy * scale) / 2,
              },
            },
            [
              { keyPath: 'position.x', delta: (worldDx * scale) / 2 },
              { keyPath: 'position.y', delta: (worldDy * scale) / 2 },
            ],
          );
        }

        setCurrentTranslation({
          x: 0,
          y: 0,
        });
        setCurrentSize({
          w: null,
          h: null,
        });
        setIsResizingFromCenter(false);
      }}
    />
  );
}