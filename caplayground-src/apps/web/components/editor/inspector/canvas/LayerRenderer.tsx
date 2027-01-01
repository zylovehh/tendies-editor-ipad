import { memo, useEffect, useRef } from 'react';
import { AnyLayer, ShapeLayer, Size, TransformLayer, Vec2 } from '@/lib/ca/types';
import { LayerContextMenu } from '../../layer-context-menu';
import { EmitterCanvas } from '../../emitter/EmitterCanvas';
import { blendModes } from '@/lib/blending';
import GradientRenderer from './GradientRenderer';
import TextRenderer from './TextRenderer';
import ImageRenderer from './ImageRenderer';
import VideoRenderer from './VideoRenderer';
import { useTransform } from './TransformRenderer';
import ReplicatorRenderer from './ReplicatorRenderer';
import { getAnchor } from '../../canvas-preview/utils/coordinates';
import Moveable from 'react-moveable';
import { useMoveablePointerDrag } from '../../hooks/use-moveable-pointer-drag';
import { useEditor } from '../../editor-context';
import useStateTransition from '@/hooks/use-state-transition';
import useLayerAnimations from '@/hooks/use-layer-animations';
import { useWaapiAnimations } from '@/hooks/use-waapi-animations';
import { useTimelineControls } from '@/context/TimelineContext';
import LiquidGlassRenderer from './LiquidGlassRenderer';
import { isIdleWrapper } from '@/lib/idle';

interface LayerRendererProps {
  layer: AnyLayer;
  ca?: 'background' | 'floating' | 'wallpaper';
  useYUp: boolean;
  siblings: AnyLayer[];
  disableHitTesting?: boolean;
  hiddenLayerIds: Set<string>;
  gyroX: number;
  gyroY: number;
  useGyroControls: boolean;
  moveableRef: React.RefObject<Moveable | null>;
  delayMs?: number;
  // 从祖先传下来的动画时间偏移（毫秒）：祖先层 timeOffset 定住时，
  // 这层及其子树的动画按这个时间点定格，不跟时间轴走。
  // 没传就是正常走时间轴（咱自己的壁纸都走这条，行为不变）。
  timeShiftMs?: number;
}

const hexToRgba = (hex?: string, alpha?: number): string | undefined => {
  if (!hex) return undefined;
  const m = hex.trim().match(/^#?([0-9a-f]{6}|[0-9a-f]{8})$/i);
  if (!m) return hex;
  const h = m[1].length === 6 ? m[1] : m[1].slice(0, 6);
  const r = parseInt(h.slice(0, 2), 16);
  const g = parseInt(h.slice(2, 4), 16);
  const b = parseInt(h.slice(4, 6), 16);
  const a = (typeof alpha === 'number') ? Math.max(0, Math.min(1, alpha)) : 1;
  if (a >= 1) return `rgb(${r}, ${g}, ${b})`;
  return `rgba(${r}, ${g}, ${b}, ${a})`;
};

const bgStyleFor = (layer: AnyLayer): React.CSSProperties => {
  const hex = layer.backgroundColor as string | undefined;
  const a = layer.backgroundOpacity as number | undefined;
  const css = hexToRgba(hex, a);
  return css ? { background: css } : {};
};

function LayerRendererInner({
  layer: initialLayer,
  ca,
  useYUp,
  siblings,
  disableHitTesting = false,
  hiddenLayerIds,
  gyroX,
  gyroY,
  useGyroControls,
  moveableRef,
  delayMs,
  timeShiftMs
}: LayerRendererProps) {

  const { doc } = useEditor();
  const currentKey = doc?.activeCA ?? 'floating';
  const current = doc?.docs?.[currentKey];
  const layerTransition = useStateTransition(initialLayer);
  const layer = {
    ...initialLayer,
    ...layerTransition
  }
  const {
    transformString,
    transformedX,
    transformedY,
    transformedAnchorX,
    transformedAnchorY,
  } = useTransform({
    layer: layer as TransformLayer,
    useGyroControls,
    gyroX,
    gyroY,
  });
  // 这层自己有 timeOffset（秒）就按它定格子树动画的时间点，
  // 没有就继承祖先传下来的；都没有就走时间轴（老行为）。
  // speed=0（静止浮动在这个状态关了）定格在动画起点：浮动正弦起点
  // 正好在正中，关掉就停在摆好的位置，不偏在一边。
  const ownShiftMs = layer.timeOffset !== undefined
    ? layer.timeOffset * 1000
    : (layer as any).speed === 0 ? 0 : timeShiftMs;
  // 能走 WAAPI 的动画交给显卡播（不经过 React 重渲染）；转不了的走老路
  const elRef = useRef<HTMLDivElement | null>(null);
  useWaapiAnimations(elRef, layer, useYUp, delayMs, ownShiftMs);
  const animationOverrides = useLayerAnimations(layer.animations, delayMs, ownShiftMs);

  const x = transformedX ?? animationOverrides['position.x'] ?? layer.position.x;
  const y = transformedY ?? animationOverrides['position.y'] ?? layer.position.y;
  const z = animationOverrides['zPosition'] ?? layer.zPosition;
  const rotation = animationOverrides['transform.rotation.z'] ?? layer.rotation;
  const rotationX = animationOverrides['transform.rotation.x'] ?? layer.rotationX;
  const rotationY = animationOverrides['transform.rotation.y'] ?? layer.rotationY;
  const width = animationOverrides['bounds.size.width'] ?? layer.size.w;
  const height = animationOverrides['bounds.size.height'] ?? layer.size.h;
  const opacity = animationOverrides['opacity'] ?? layer.opacity;
  const backgroundColor = animationOverrides['backgroundColor'] ?? layer.backgroundColor;
  // 缩放动画（花苞 scrub 的 0→1）走老路算，不走 WAAPI：这里不读它，
  // 锁屏预览就一直是基准缩放 1，花全开着。transform.scale.xy 是同一路。
  const scale = animationOverrides['transform.scale'] ?? animationOverrides['transform.scale.xy'] ?? layer.scale;
  // 非等比缩放（云回弹 scale.y 压扁）：动画值优先，其次模型 scaleX/scaleY，最后统一缩放。
  const scaleX = animationOverrides['transform.scale.x'] ?? (layer as any).scaleX ?? scale ?? 1;
  const scaleY = animationOverrides['transform.scale.y'] ?? (layer as any).scaleY ?? scale ?? 1;

  const isSelected = layer.id === current?.selectedId;
  const { isPlaying, seekVersion } = useTimelineControls();
  useEffect(() => {
    if (!isSelected) return;
    // 暂停/跳转时对齐一次；播放时 250ms 对齐一次，不再每帧算选中框
    const raf = requestAnimationFrame(() => {
      moveableRef?.current?.updateRect();
    });
    let id: number | undefined;
    if (isPlaying) {
      id = window.setInterval(() => {
        moveableRef?.current?.updateRect();
      }, 250);
    }
    return () => {
      cancelAnimationFrame(raf);
      if (id !== undefined) window.clearInterval(id);
    };
  }, [isSelected, isPlaying, seekVersion, x, y, z, rotation, rotationX, rotationY, width, height, scale]);

  const baseAnchor = getAnchor(layer);
  const anchor = {
    x: transformedAnchorX ?? baseAnchor.x,
    y: transformedAnchorY ?? baseAnchor.y,
  };
  const transformOriginY = useYUp ? (1 - anchor.y) * 100 : anchor.y * 100;

  const renderChildren = (layer: AnyLayer, nextUseYUp: boolean) => {
    return layer.children?.map((c) => {
      return (
        <LayerRenderer
          key={c.id}
          layer={c}
          useYUp={nextUseYUp}
          siblings={layer.children || []}
          hiddenLayerIds={hiddenLayerIds}
          gyroX={gyroX}
          gyroY={gyroY}
          useGyroControls={useGyroControls}
          moveableRef={moveableRef}
          delayMs={delayMs}
          disableHitTesting={disableHitTesting}
          timeShiftMs={ownShiftMs}
        />
      );
    });
  };

  const nextUseYUp = (typeof layer.geometryFlipped === 'number' && layer.geometryFlipped === 1)
    ? !useYUp
    : useYUp;

  const borderStyle: React.CSSProperties = (typeof layer.borderWidth === 'number' && layer.borderWidth > 0)
    ? { border: `${layer.borderWidth}px solid ${layer.borderColor || '#000000'}` }
    : {};

  const translateX = x - (anchor.x * width);
  const translateY = useYUp
    ? -y - ((1 - anchor.y) * height)
    : y - (anchor.y * height);
  const translateZ = z;
  const transforms = [
    `translateX(${translateX}px)`,
    `translateY(${translateY}px)`,
    `translateZ(${translateZ}px)`,
    `rotate(${(rotation ?? 0) * (nextUseYUp ? -1 : 1)}deg)`,
    `rotateY(${(rotationY ?? 0)}deg)`,
    `rotateX(${-(rotationX ?? 0)}deg)`,
    `scale(${scaleX}, ${scaleY})`,
  ];
  const common: React.CSSProperties = {
    position: "absolute",
    left: 0,
    top: useYUp ? '100%' : 0,
    width,
    height,
    transform: transforms.join(' '),
    transformOrigin: `${anchor.x * 100}% ${transformOriginY}%`,
    backfaceVisibility: "visible",
    display: (layer.visible === false || hiddenLayerIds.has(layer.id)) ? "none" : undefined,
    opacity: typeof opacity === 'number' ? Math.max(0, Math.min(1, opacity)) : undefined,
    cursor: "move",
    // 静止浮动外壳铺满父层，不拦截点击：不然画布上点哪都选中外壳，
    // 拖动/缩放把几何写进外壳，装机和人物叠着算两次（2026-12-23
    // 巨人包实证）。里面的人物层照常可点（子层 auto 盖过父层 none）。
    pointerEvents: disableHitTesting || isIdleWrapper(layer) ? 'none' : 'auto',
    ...borderStyle,
    ...(typeof layer.cornerRadius === 'number' ? { borderRadius: layer.cornerRadius } : {}),
    overflow: layer.masksToBounds ? 'hidden' : 'visible',
    mixBlendMode: blendModes[layer.blendMode || 'normalBlendMode']?.css ?? 'normal',
    zIndex: layer.name === 'BACKGROUND' ? -1 : 0,
  };

  if (layer.filters) {
    let filterString = '';
    const currentFilters = layer.filters.filter(f => f.enabled);
    for (const filter of currentFilters) {
      if (filter.type === 'gaussianBlur') {
        filterString += `blur(${filter.value}px) `;
      }
      if (filter.type === 'colorContrast') {
        filterString += `contrast(${filter.value}) `;
      }
      if (filter.type === 'colorHueRotate') {
        filterString += `hue-rotate(${filter.value}deg) `;
      }
      if (filter.type === 'colorInvert') {
        filterString += 'invert(100%) ';
      }
      if (filter.type === 'colorSaturate') {
        filterString += `saturate(${filter.value}) `;
      }
      if (filter.type === 'CISepiaTone') {
        filterString += `sepia(${filter.value}) `;
      }
    }
    common.filter = filterString.trim();
  }

  let style: React.CSSProperties = {
    ...common,
    ...bgStyleFor({
      ...layer,
      backgroundColor,
    }),
  };

  if (layer.type === "shape") {
    const s = layer as ShapeLayer;
    const corner = layer.cornerRadius as number | undefined;
    const legacy = s.radius;
    const borderRadius = s.shape === "circle" ? 9999 : ((corner ?? legacy ?? 0));
    style = backgroundColor
      ? { ...style, borderRadius }
      : { ...style, background: s.fill, borderRadius };
  }
  if (layer.type === "transform") {
    style = {
      ...style,
      transform: [style.transform, transformString].filter(Boolean).join(' '),
      transformStyle: 'preserve-3d',
      perspective: layer.perspective ? `${layer.perspective}px` : '',
      perspectiveOrigin: `${anchor.x * 100}% ${transformOriginY}%`
    };
  }
  if (layer.type === "replicator") {
    style = {
      ...style,
      transformStyle: 'preserve-3d',
      perspective: layer.perspective ? `${layer.perspective}px` : '',
      perspectiveOrigin: `${anchor.x * 100}% ${transformOriginY}%`
    };
  }
  const { onPointerDown, onPointerMove, onPointerUp } = useMoveablePointerDrag({
    layerId: layer.id,
    moveableRef,
  });

  return (
    <LayerContextMenu layer={layer} siblings={siblings}>
      <div
        ref={elRef}
        id={`${layer.id}${disableHitTesting ? '-disabled' : ''}`}
        style={style}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        data-y-up={useYUp}
      >
        {layer.type === "liquidGlass" && (
          <LiquidGlassRenderer
            width={layer.size.w}
            height={layer.size.h}
            radius={layer.cornerRadius || 0}
          />
        )}
        {layer.type === "text" && (
          <TextRenderer layer={layer} />
        )}
        {layer.type === "image" && (
          <ImageRenderer
            layer={
              // 图集换帧：裁切框原点动画值盖过静态 contentsRect，
              // 不然导入的图集层只停在第一格、看着像不动。
              animationOverrides['contentsRect.origin.x'] !== undefined ||
              animationOverrides['contentsRect.origin.y'] !== undefined
                ? {
                    ...layer,
                    contentsRect: {
                      x: animationOverrides['contentsRect.origin.x'] ?? (layer as any).contentsRect?.x ?? 0,
                      y: animationOverrides['contentsRect.origin.y'] ?? (layer as any).contentsRect?.y ?? 0,
                      w: (layer as any).contentsRect?.w ?? 1,
                      h: (layer as any).contentsRect?.h ?? 1,
                    },
                  }
                : layer
            }
            ca={ca}
          />
        )}
        {layer.type === "video" && (
          <VideoRenderer layer={layer} />
        )}
        {layer.type === "gradient" && (
          <GradientRenderer layer={layer} animatedColors={animationOverrides['colors']} />
        )}
        {layer.type === "emitter" && (
          <EmitterCanvas layer={layer} useYUp={nextUseYUp} />
        )}
        {layer.type !== "replicator" && layer.type !== "video" && renderChildren(layer, nextUseYUp)}
        {layer.type === "replicator" && (
          <ReplicatorRenderer
            layer={layer}
            gyroX={gyroX}
            gyroY={gyroY}
            nextUseYUp={nextUseYUp}
            hiddenLayerIds={hiddenLayerIds}
            useGyroControls={useGyroControls}
            transformOriginY={transformOriginY}
            anchor={anchor}
            moveableRef={moveableRef}
            disableHitTesting={disableHitTesting}
            timeShiftMs={ownShiftMs}
          />
        )}
      </div>
    </LayerContextMenu>
  )
}

// 播放时时间轴每帧变，但图层 props 不变就不用跟着重渲染（动画在显卡那边跑）。
// 编辑时文档一变，props 就换，照常重渲染。
export const LayerRenderer = memo(LayerRendererInner);
