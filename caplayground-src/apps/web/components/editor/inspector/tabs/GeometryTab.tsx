"use client";

import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Slider } from "@/components/ui/slider";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Fragment, useRef, useState } from "react";
import type { InspectorTabProps } from "../types";
import type { AnyLayer } from "@/lib/ca/types";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { AlignHorizontalJustifyStart, AlignHorizontalJustifyCenter, AlignHorizontalJustifyEnd, AlignVerticalJustifyStart, AlignVerticalJustifyCenter, AlignVerticalJustifyEnd, Plus, Minus } from "lucide-react";
import { RotationKnob } from "@/components/ui/rotation-knob";
import { useLocalStorage } from "@/hooks/use-local-storage";
import { useEditor } from "../../editor-context";
import { getParentAbsContextFor } from "../../canvas-preview/utils/coordinates";
import { clamp } from "@/lib/utils";
import { shiftAnimationValues } from "@/lib/editor/shift-animations";
import { hasJumpAnimation } from "@/lib/jump";

interface GeometryTabProps extends InspectorTabProps {
  disableRotX: boolean;
  disableRotY: boolean;
  disableRotZ: boolean;
  // 这层有没有位置/旋转关键帧动画（只用来显示提示，输入框不再因此禁用）。
  hasKeyframeAnim: boolean;
  activeState?: string;
}

export function GeometryTab({
  selected,
  selectedBase,
  updateLayer,
  updateLayerTransient,
  getBuf,
  setBuf,
  clearBuf,
  round2,
  fmt2,
  fmt0,
  disableRotX,
  disableRotY,
  disableRotZ,
  hasKeyframeAnim,
  activeState,
}: GeometryTabProps) {
  const inState = !!activeState && activeState !== '基础状态';
  const selAx = (selected as any).anchorPoint?.x ?? 0.5;
  const selAy = (selected as any).anchorPoint?.y ?? 0.5;

  const standardValues = [0, 0.5, 1];
  const isStandardAnchor = standardValues.includes(selAx) && standardValues.includes(selAy);

  const [useCustomAnchor, setUseCustomAnchor] = useState(!isStandardAnchor);
  const [resizePercentage, setResizePercentage] = useState(10);
  const [showGeometryResize] = useLocalStorage<boolean>("caplay_settings_show_geometry_resize", false);
  const [showAlignButtons] = useLocalStorage<boolean>("caplay_settings_show_align_buttons", false);
  const [alignTarget, setAlignTarget] = useLocalStorage<'root' | 'parent'>("caplay_settings_align_target", 'parent');
  const { doc, viewScale, dragJumpLayer } = useEditor();
  // 显示坐标和 viewDoc 同一套：等比缩放 + 按画布中心挪。
  // 以前只乘 sx/sy（宽高各算各的），切 iPad 横屏时数值和画面对不上、乱跳。
  const vs = viewScale?.s ?? viewScale?.sx ?? 1;
  const toViewX = (x: number) => (viewScale ? viewScale.targetW / 2 + (x - viewScale.baseW / 2) * vs : x);
  const toViewY = (y: number) => (viewScale ? viewScale.targetH / 2 + (y - viewScale.baseH / 2) * vs : y);
  const fromViewX = (x: number) => (viewScale ? viewScale.baseW / 2 + (x - viewScale.targetW / 2) / vs : x);
  const fromViewY = (y: number) => (viewScale ? viewScale.baseH / 2 + (y - viewScale.targetH / 2) / vs : y);
  // 当前尺寸的坐标缩放：几何页签显示的是当前尺寸的数值（画布上看到的），
  // 填进去的数写回原文档前要除以它换算回画布坐标（X/宽除 sx、Y/高除 sy）；
  // 旋转、缩放、透明度这些不按尺寸变，不用换算。

  // 改位置/旋转/缩放时关键帧动画跟着平移：输入框不再因关键帧动画禁用，
  // 提交时把这条 keyPath 上已启用的关键帧值整体平移同样的差值，
  // 动画路径跟着图层走，播的时候不会跳回老位置。
  // baseline：一次编辑开始前的值（第一次 onChange 的闭包里还是旧值），用来算差值；
  // 打字过程中只 transient、不平移，提交那一下才平移一次。
  const editBaselineRef = useRef<Record<string, number>>({});
  const captureBaseline = (key: string, currentValue: number) => {
    if (editBaselineRef.current[key] === undefined) editBaselineRef.current[key] = currentValue;
  };
  const takeBaseline = (key: string, fallback: number) => {
    const v = editBaselineRef.current[key];
    delete editBaselineRef.current[key];
    return typeof v === 'number' ? v : fallback;
  };
  const shiftAnimations = (shifts: Array<{ keyPath: string; delta: number }>): any[] | null =>
    shiftAnimationValues((selectedBase as any)?.animations, shifts);
  const commitGeometry = (patch: Partial<AnyLayer>, shifts: Array<{ keyPath: string; delta: number }>) => {
    // 跳跃图层在状态里改位置（微调/输入框/对齐）：走拖动定起点/落点
    // 那条路，不然位置写进状态覆盖、跟跳跃关键帧打架，松手弹回老地方。
    // shifts 里的差值就是文档坐标的挪动量；基础状态 dragJumpLayer
    // 不接，落回下面普通平移。
    if (
      hasJumpAnimation(selectedBase) &&
      shifts.length > 0 &&
      shifts.every((s) => s.keyPath === 'position.x' || s.keyPath === 'position.y')
    ) {
      const dx = shifts.find((s) => s.keyPath === 'position.x')?.delta ?? 0;
      const dy = shifts.find((s) => s.keyPath === 'position.y')?.delta ?? 0;
      if (dragJumpLayer(selected.id, dx, dy)) return;
    }
    const shifted = shiftAnimations(shifts);
    if (shifted) {
      if (inState) {
        // 选了状态时：位置/旋转进状态覆盖，动画打在基础图层上，分两次提交。
        updateLayer(selected.id, patch as any);
        updateLayer(selected.id, { animations: shifted } as any);
      } else {
        updateLayer(selected.id, { ...patch, animations: shifted } as any);
      }
    } else {
      updateLayer(selected.id, patch as any);
    }
  };

  // X/Y/Z 微调：点一下挪 1pt（Z 是层级，点一下加减 1），
  // 走 commitGeometry，关键帧动画跟着一起平移，不会跳回老位置。
  // X/Y 挪的是画布上看到的 1pt，写回原文档前按当前尺寸换算（X 除 sx、Y 除 sy）。
  const nudge = (axis: 'x' | 'y' | 'z', delta: number) => {
    if (axis === 'x') {
      const newX = round2(selected.position.x + delta / (viewScale?.sx ?? 1));
      commitGeometry({ position: { ...selected.position, x: newX } as any }, [{ keyPath: 'position.x', delta: round2(newX - selected.position.x) }]);
    } else if (axis === 'y') {
      const newY = round2(selected.position.y + delta / (viewScale?.sy ?? 1));
      commitGeometry({ position: { ...selected.position, y: newY } as any }, [{ keyPath: 'position.y', delta: round2(newY - selected.position.y) }]);
    } else {
      const newZ = round2((selected.zPosition ?? 0) + delta);
      commitGeometry({ zPosition: newZ }, [{ keyPath: 'zPosition', delta: round2(newZ - (selected.zPosition ?? 0)) }]);
    }
  };
  const stepButtons = (axis: 'x' | 'y' | 'z') => (
    <div className="caplay-step-btn flex items-center gap-1">
      <Button variant="outline" size="icon" className="h-6 w-8 shrink-0 px-0" onClick={() => nudge(axis, -1)} title="减 1">
        <Minus className="h-3 w-3" />
      </Button>
      <Button variant="outline" size="icon" className="h-6 w-8 shrink-0 px-0" onClick={() => nudge(axis, 1)} title="加 1">
        <Plus className="h-3 w-3" />
      </Button>
    </div>
  );

  // 宽度/高度微调：点一下加减 1（画布上看到的尺寸，写回前按当前尺寸换算），最小 1。
  const nudgeSize = (axis: 'w' | 'h', delta: number) => {
    const s = axis === 'w' ? (viewScale?.sx ?? 1) : (viewScale?.sy ?? 1);
    const next = Math.max(1 / s, round2(selected.size[axis] + delta / s));
    updateLayer(selected.id, { size: { ...selected.size, [axis]: next } as any });
  };
  const sizeStepButtons = (axis: 'w' | 'h', disabled: boolean) => (
    <div className="caplay-step-btn flex items-center gap-1">
      <Button variant="outline" size="icon" className="h-6 w-8 shrink-0 px-0" disabled={disabled} onClick={() => nudgeSize(axis, -1)} title="减 1">
        <Minus className="h-3 w-3" />
      </Button>
      <Button variant="outline" size="icon" className="h-6 w-8 shrink-0 px-0" disabled={disabled} onClick={() => nudgeSize(axis, 1)} title="加 1">
        <Plus className="h-3 w-3" />
      </Button>
    </div>
  );
  // 缩放微调：点一下加减 1%，关键帧动画跟着平移。
  const nudgeScale = (deltaPercent: number) => {
    const current = typeof selected.scale === 'number' ? selected.scale : 1;
    const next = clamp(Math.round(current * 100) + deltaPercent, 0, 400) / 100;
    commitGeometry({ scale: next }, [
      { keyPath: 'transform.scale', delta: next - current },
      { keyPath: 'transform.scale.xy', delta: next - current },
    ]);
  };

  const alignLayer = (horizontalAlign?: 'left' | 'center' | 'right', verticalAlign?: 'top' | 'center' | 'bottom') => {
    const key = doc?.activeCA ?? 'floating';
    const current = doc?.docs?.[key];
    if (!current) return;

    const layerWidth = selected.size.w;
    const layerHeight = selected.size.h;

    const parentContext = getParentAbsContextFor(
      selected.id,
      current.layers,
      doc?.meta.height ?? 0,
      doc?.meta.geometryFlipped
    );

    const findParentLayer = (layers: any[], targetId: string, parent: any = null): any => {
      for (const layer of layers) {
        if (layer.id === targetId) return parent;
        if (layer.children) {
          const found = findParentLayer(layer.children, targetId, layer);
          if (found !== null) return found;
        }
      }
      return null;
    };

    const parentLayer = findParentLayer(current.layers, selected.id);
    const targetWidth = (alignTarget === 'root' || !parentLayer) ? (doc?.meta.width ?? 0) : parentLayer.size.w;
    const targetHeight = (alignTarget === 'root' || !parentLayer) ? (doc?.meta.height ?? 0) : parentContext.containerH;

    let targetCssLeft = 0;
    let targetCssTop = 0;

    if (horizontalAlign === 'left') {
      targetCssLeft = 0;
    } else if (horizontalAlign === 'center') {
      targetCssLeft = (targetWidth - layerWidth) / 2;
    } else if (horizontalAlign === 'right') {
      targetCssLeft = targetWidth - layerWidth;
    }

    if (verticalAlign === 'top') {
      targetCssTop = 0;
    } else if (verticalAlign === 'center') {
      targetCssTop = (targetHeight - layerHeight) / 2;
    } else if (verticalAlign === 'bottom') {
      targetCssTop = targetHeight - layerHeight;
    }

    const parentOffsetLeft = alignTarget === 'root' ? parentContext.left : 0;
    const parentOffsetTop = alignTarget === 'root' ? parentContext.top : 0;

    const relativeCssLeft = horizontalAlign ? targetCssLeft - parentOffsetLeft :
      selected.position.x - selAx * layerWidth;
    const relativeCssTop = verticalAlign ? targetCssTop - parentOffsetTop :
      (parentContext.useYUp ?
        (parentContext.containerH - (selected.position.y + (1 - selAy) * layerHeight)) :
        (selected.position.y - selAy * layerHeight));

    const newX = relativeCssLeft + selAx * layerWidth;
    const newY = parentContext.useYUp ?
      ((parentContext.containerH - relativeCssTop) - (1 - selAy) * layerHeight) :
      (relativeCssTop + selAy * layerHeight);

    commitGeometry({ position: { x: round2(newX), y: round2(newY) } as any }, [
      { keyPath: 'position.x', delta: round2(newX - selected.position.x) },
      { keyPath: 'position.y', delta: round2(newY - selected.position.y) },
    ]);
  };
  return (
    <div>
      {(hasKeyframeAnim || disableRotX || disableRotY) && (
        <Alert className="mb-3">
          <AlertDescription className="text-xs flex flex-col gap-1">
            {hasKeyframeAnim && <span>该图层启用了关键帧动画，改位置/旋转会整体移动整条动画路径。</span>}
            {(disableRotX || disableRotY) && <span>发射器图层的 X/Y 旋转不可调。</span>}
          </AlertDescription>
        </Alert>
      )}
      <div className="grid grid-cols-2 gap-x-1.5 gap-y-2">
        <div className="col-span-2 grid grid-cols-3 gap-x-1 gap-y-1">
        <div className="space-y-0.5 min-w-0">
          <Label htmlFor="pos-x" className="text-[11px] leading-3">X</Label>
          <Input id="pos-x" type="number" step="0.01" className="h-7 px-1 text-[11px] [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none" value={getBuf('pos-x', fmt2(toViewX(selected.position.x)))}
            onChange={(e) => {
              captureBaseline('pos-x', toViewX(selected.position.x));
              setBuf('pos-x', e.target.value);
              const v = e.target.value.trim();
              if (v === "") return;
              const num = round2(Number(v));
              if (Number.isFinite(num)) {
                updateLayerTransient(selected.id, { position: { ...selected.position, x: fromViewX(num) } as any });
              }
            }}
            onKeyDown={(e) => { if (e.key === 'Enter') { (e.target as HTMLInputElement).blur(); e.preventDefault(); } }}
            onBlur={(e) => {
              const v = e.target.value.trim();
              const num = v === "" ? 0 : round2(Number(v));
              const baseline = takeBaseline('pos-x', num);
              commitGeometry({ position: { ...selected.position, x: fromViewX(num) } as any }, [{ keyPath: 'position.x', delta: round2((num - baseline) / (viewScale?.sx ?? 1)) }]);
              clearBuf('pos-x');
            }} />
          {stepButtons('x')}
        </div>
        <div className="space-y-0.5 min-w-0">
          <Label htmlFor="pos-y" className="text-[11px] leading-3">Y</Label>
          <Input id="pos-y" type="number" step="0.01" className="h-7 px-1 text-[11px] [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none" value={getBuf('pos-y', fmt2(toViewY(selected.position.y)))}
            onChange={(e) => {
              captureBaseline('pos-y', toViewY(selected.position.y));
              setBuf('pos-y', e.target.value);
              const v = e.target.value.trim();
              if (v === "") return;
              const num = round2(Number(v));
              if (Number.isFinite(num)) {
                updateLayerTransient(selected.id, { position: { ...selected.position, y: fromViewY(num) } as any });
              }
            }}
            onKeyDown={(e) => { if (e.key === 'Enter') { (e.target as HTMLInputElement).blur(); e.preventDefault(); } }}
            onBlur={(e) => {
              const v = e.target.value.trim();
              const num = v === "" ? 0 : round2(Number(v));
              const baseline = takeBaseline('pos-y', num);
              commitGeometry({ position: { ...selected.position, y: fromViewY(num) } as any }, [{ keyPath: 'position.y', delta: round2((num - baseline) / (viewScale?.sy ?? 1)) }]);
              clearBuf('pos-y');
            }} />
          {stepButtons('y')}
        </div>
        <div className="space-y-0.5 min-w-0">
          <Label htmlFor="pos-z" className="text-[11px] leading-3">Z</Label>
          <Input id="pos-z" type="number" step="0.01" className="h-7 px-1 text-[11px] [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none" value={getBuf('pos-z', fmt2(selected.zPosition))}
            onChange={(e) => {
              captureBaseline('pos-z', selected.zPosition ?? 0);
              setBuf('pos-z', e.target.value);
              const v = e.target.value.trim();
              if (v === "") return;
              const num = round2(Number(v));
              if (Number.isFinite(num)) {
                updateLayerTransient(selected.id, { zPosition: num });
              }
            }}
            onKeyDown={(e) => { if (e.key === 'Enter') { (e.target as HTMLInputElement).blur(); e.preventDefault(); } }}
            onBlur={(e) => {
              const v = e.target.value.trim();
              const num = v === "" ? 0 : round2(Number(v));
              const baseline = takeBaseline('pos-z', num);
              commitGeometry({ zPosition: num }, [{ keyPath: 'zPosition', delta: round2(num - baseline) }]);
              clearBuf('pos-z');
            }} />
          {stepButtons('z')}
        </div>
        </div>
        {showAlignButtons && (
          <div className="space-y-1 col-span-2">
            <div className="flex items-center justify-between mb-1">
              <Label>对齐</Label>
              <Select value={alignTarget} onValueChange={(value: 'root' | 'parent') => setAlignTarget(value)}>
                <SelectTrigger className="caplay-align-target h-7 w-[110px] text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="root">到画布</SelectItem>
                  <SelectItem value="parent">到父图层</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="flex gap-1 overflow-x-auto scrollbar-hide" data-align-scroll>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="shrink-0"
                onClick={() => alignLayer('left', undefined)}
                title="靠左对齐"
              >
                <AlignHorizontalJustifyStart className="h-4 w-4" />
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="shrink-0"
                onClick={() => alignLayer('center', undefined)}
                title="水平居中"
              >
                <AlignHorizontalJustifyCenter className="h-4 w-4" />
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="shrink-0"
                onClick={() => alignLayer('right', undefined)}
                title="靠右对齐"
              >
                <AlignHorizontalJustifyEnd className="h-4 w-4" />
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="shrink-0"
                onClick={() => alignLayer(undefined, 'top')}
                title="靠上对齐"
              >
                <AlignVerticalJustifyStart className="h-4 w-4" />
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="shrink-0"
                onClick={() => alignLayer(undefined, 'center')}
                title="垂直居中"
              >
                <AlignVerticalJustifyCenter className="h-4 w-4" />
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="shrink-0"
                onClick={() => alignLayer(undefined, 'bottom')}
                title="靠下对齐"
              >
                <AlignVerticalJustifyEnd className="h-4 w-4" />
              </Button>
            </div>
          </div>
        )}
        <div className="space-y-1">
          <Label htmlFor="w">宽度</Label>
          <Input id="w" type="number" step="0.01" value={getBuf('w', fmt2(selected.size.w * (viewScale?.sx ?? 1)))}
            disabled={selected.type === 'text' && (((selected as any).wrapped ?? 1) as number) !== 1}
            onChange={(e) => {
              setBuf('w', e.target.value);
              const v = e.target.value.trim();
              if (v === "") return;
              const num = round2(Number(v));
              if (Number.isFinite(num)) {
                updateLayerTransient(selected.id, { size: { ...selected.size, w: num / (viewScale?.sx ?? 1) } as any });
              }
            }}
            onKeyDown={(e) => { if (e.key === 'Enter') { (e.target as HTMLInputElement).blur(); e.preventDefault(); } }}
            onBlur={(e) => {
              const v = e.target.value.trim();
              const num = v === "" ? 50 : round2(Number(v));
              updateLayer(selected.id, { size: { ...selected.size, w: num / (viewScale?.sx ?? 1) } as any });
              clearBuf('w');
            }} />
          {sizeStepButtons('w', selected.type === 'text' && (((selected as any).wrapped ?? 1) as number) !== 1)}
          <div className="flex items-center gap-1">
            {showGeometryResize && (
              <>
                <Button
                  variant="outline"
                  size="icon"
                  className="h-6 flex-1"
                  disabled={selected.type === 'text' && (((selected as any).wrapped ?? 1) as number) !== 1}
                  onClick={() => {
                    const factor = 1 - (resizePercentage / 100);
                    const newW = Math.max(0, round2(selected.size.w * factor));
                    updateLayer(selected.id, { size: { ...selected.size, w: newW } as any });
                  }}
                >
                  <Minus className="h-3 w-3" />
                </Button>
                <div className="relative flex items-center justify-center w-12">
                  <Input
                    className="h-6 px-1 text-center text-xs pr-3"
                    value={resizePercentage}
                    onChange={(e) => {
                      const val = Number(e.target.value);
                      if (!Number.isNaN(val) && val >= 0) setResizePercentage(val);
                    }}
                  />
                  <span className="absolute right-1 text-[10px] text-muted-foreground pointer-events-none">%</span>
                </div>
                <Button
                  variant="outline"
                  size="icon"
                  className="h-6 flex-1"
                  disabled={selected.type === 'text' && (((selected as any).wrapped ?? 1) as number) !== 1}
                  onClick={() => {
                    const factor = 1 + (resizePercentage / 100);
                    const newW = round2(selected.size.w * factor);
                    updateLayer(selected.id, { size: { ...selected.size, w: newW } as any });
                  }}
                >
                  <Plus className="h-3 w-3" />
                </Button>
              </>
            )}
          </div>
        </div>
        <div className="space-y-1">
          <Label htmlFor="h">高度</Label>
          <Input id="h" type="number" step="0.01" value={getBuf('h', fmt2(selected.size.h * (viewScale?.sy ?? 1)))}
            disabled={selected.type === 'text'}
            onChange={(e) => {
              setBuf('h', e.target.value);
              const v = e.target.value.trim();
              if (v === "") return;
              const num = round2(Number(v));
              if (Number.isFinite(num)) {
                updateLayerTransient(selected.id, { size: { ...selected.size, h: num / (viewScale?.sy ?? 1) } as any });
              }
            }}
            onKeyDown={(e) => { if (e.key === 'Enter') { (e.target as HTMLInputElement).blur(); e.preventDefault(); } }}
            onBlur={(e) => {
              const v = e.target.value.trim();
              const num = v === "" ? 50 : round2(Number(v));
              updateLayer(selected.id, { size: { ...selected.size, h: num / (viewScale?.sy ?? 1) } as any });
              clearBuf('h');
            }} />
          {sizeStepButtons('h', selected.type === 'text')}
          <div className="flex items-center gap-1">
            {showGeometryResize && (
              <>
                <Button
                  variant="outline"
                  size="icon"
                  className="h-6 flex-1"
                  disabled={selected.type === 'text'}
                  onClick={() => {
                    const factor = 1 - (resizePercentage / 100);
                    const newH = Math.max(0, round2(selected.size.h * factor));
                    updateLayer(selected.id, { size: { ...selected.size, h: newH } as any });
                  }}
                >
                  <Minus className="h-3 w-3" />
                </Button>
                <div className="relative flex items-center justify-center w-12">
                  <Input
                    className="h-6 px-1 text-center text-xs pr-3"
                    value={resizePercentage}
                    onChange={(e) => {
                      const val = Number(e.target.value);
                      if (!Number.isNaN(val) && val >= 0) setResizePercentage(val);
                    }}
                  />
                  <span className="absolute right-1 text-[10px] text-muted-foreground pointer-events-none">%</span>
                </div>
                <Button
                  variant="outline"
                  size="icon"
                  className="h-6 flex-1"
                  disabled={selected.type === 'text'}
                  onClick={() => {
                    const factor = 1 + (resizePercentage / 100);
                    const newH = round2(selected.size.h * factor);
                    updateLayer(selected.id, { size: { ...selected.size, h: newH } as any });
                  }}
                >
                  <Plus className="h-3 w-3" />
                </Button>
              </>
            )}
          </div>
        </div>
        <div className="space-y-1 col-span-2">
          <Label>缩放</Label>
          <div className="flex items-center gap-2 w-full">
            <Slider
              value={[Math.round((typeof selected.scale === 'number' ? selected.scale : 1) * 100)]}
              min={0}
              max={400}
              step={1}
              onValueChange={([p]) => {
                captureBaseline('scale', typeof selected.scale === 'number' ? selected.scale : 1);
                const clamped = clamp(Math.round(Number(p)), 0, 400);
                updateLayerTransient(selected.id, { scale: clamped / 100 });
              }}
              onValueCommit={([p]) => {
                const clamped = clamp(Math.round(Number(p)), 0, 400);
                const baseline = takeBaseline('scale', clamped / 100);
                const delta = clamped / 100 - baseline;
                commitGeometry({ scale: clamped / 100 }, [
                  { keyPath: 'transform.scale', delta },
                  { keyPath: 'transform.scale.xy', delta },
                ]);
              }}
            />
            <Input
              className="w-14 shrink-0 h-8 text-right px-1"
              type="number"
              min={0}
              step={1}
              value={getBuf('scale', String(Math.round((typeof selected.scale === 'number' ? selected.scale : 1) * 100)))}
              onChange={(e) => {
                captureBaseline('scale', typeof selected.scale === 'number' ? selected.scale : 1);
                setBuf('scale', e.target.value);
                const v = e.target.value.trim();
                if (v === "") return;
                const p = Math.max(0, Math.round(Number(v)));
                updateLayerTransient(selected.id, { scale: p / 100 });
              }}
              onKeyDown={(e) => { if (e.key === 'Enter') { (e.target as HTMLInputElement).blur(); e.preventDefault(); } }}
              onBlur={(e) => {
                const v = e.target.value.trim();
                const p = v === "" ? 100 : Math.max(0, Math.round(Number(v)));
                const baseline = takeBaseline('scale', p / 100);
                const delta = p / 100 - baseline;
                commitGeometry({ scale: p / 100 }, [
                  { keyPath: 'transform.scale', delta },
                  { keyPath: 'transform.scale.xy', delta },
                ]);
                clearBuf('scale');
              }}
            />
            <span className="text-xs text-muted-foreground">%</span>
            <div className="caplay-step-btn flex items-center gap-1 shrink-0">
              <Button variant="outline" size="icon" className="h-6 w-8 shrink-0 px-0" onClick={() => nudgeScale(-1)} title="缩放减 1%">
                <Minus className="h-3 w-3" />
              </Button>
              <Button variant="outline" size="icon" className="h-6 w-8 shrink-0 px-0" onClick={() => nudgeScale(1)} title="缩放加 1%">
                <Plus className="h-3 w-3" />
              </Button>
            </div>
          </div>
        </div>
        <div className="space-y-1 col-span-2">
          <Label>旋转（度）</Label>
          <div className="flex justify-around items-center py-1">
            <RotationKnob size={60}
              label="X"
              value={Number(fmt0((selected as any).rotationX)) || 0}
              disabled={disableRotX}
              onChange={(v) => { captureBaseline('rot-x', (selected as any).rotationX ?? 0); updateLayerTransient(selected.id, { rotationX: v as any } as any); }}
              onChangeEnd={(v) => { const nv = Number(v) || 0; const baseline = takeBaseline('rot-x', nv); commitGeometry({ rotationX: nv as any } as any, [{ keyPath: 'transform.rotation.x', delta: round2(nv - baseline) }]); }}
            />
            <RotationKnob size={60}
              label="Y"
              value={Number(fmt0((selected as any).rotationY)) || 0}
              disabled={disableRotY}
              onChange={(v) => { captureBaseline('rot-y', (selected as any).rotationY ?? 0); updateLayerTransient(selected.id, { rotationY: v as any } as any); }}
              onChangeEnd={(v) => { const nv = Number(v) || 0; const baseline = takeBaseline('rot-y', nv); commitGeometry({ rotationY: nv as any } as any, [{ keyPath: 'transform.rotation.y', delta: round2(nv - baseline) }]); }}
            />
            <RotationKnob size={60}
              label="Z"
              value={Number(fmt0(selected.rotation)) || 0}
              disabled={disableRotZ}
              onChange={(v) => { captureBaseline('rot-z', selected.rotation ?? 0); updateLayerTransient(selected.id, { rotation: v as any }); }}
              onChangeEnd={(v) => { const nv = Number(v) || 0; const baseline = takeBaseline('rot-z', nv); commitGeometry({ rotation: nv as any }, [{ keyPath: 'transform.rotation.z', delta: round2(nv - baseline) }]); }}
            />
          </div>
        </div>
        {selected.type !== 'emitter' && (
          <div className="space-y-1 col-span-2">
            <Label>锚点</Label>
            <Tooltip>
              <TooltipTrigger asChild>
                <div className={inState ? 'opacity-50 pointer-events-none' : ''}>
                  {!useCustomAnchor ? (
                    <div className="grid grid-cols-3 gap-1">
                      {([1, 0.5, 0] as number[]).map((ay, rowIdx) => (
                        <Fragment key={`row-${rowIdx}`}>
                          {([0, 0.5, 1] as number[]).map((ax, colIdx) => {
                            const isActive = Math.abs(selAx - ax) < 1e-6 && Math.abs(selAy - ay) < 1e-6;
                            return (
                              <Button key={`ap-${rowIdx}-${colIdx}`} type="button" variant={isActive ? 'default' : 'outline'} size="sm"
                                disabled={inState}
                                onClick={() => updateLayer(selected.id, { anchorPoint: { x: ax, y: ay } as any })}>
                                {ax},{ay}
                              </Button>
                            );
                          })}
                        </Fragment>
                      ))}
                    </div>
                  ) : (
                    <div className="space-y-3">
                      <div className="space-y-2">
                        <div className="flex items-center justify-between">
                          <Label htmlFor="anchor-x" className="text-xs">X ({Math.round(selAx * 100)}%)</Label>
                        </div>
                        <Slider
                          id="anchor-x"
                          min={0}
                          max={100}
                          step={1}
                          disabled={inState}
                          value={[Math.round(selAx * 100)]}
                          onValueChange={([val]) => {
                            const newX = val / 100;
                            updateLayerTransient(selected.id, { anchorPoint: { x: newX, y: selAy } as any });
                          }}
                          onValueCommit={([val]) => {
                            const newX = val / 100;
                            updateLayer(selected.id, { anchorPoint: { x: newX, y: selAy } as any });
                          }}
                        />
                      </div>
                      <div className="space-y-2">
                        <div className="flex items-center justify-between">
                          <Label htmlFor="anchor-y" className="text-xs">Y ({Math.round(selAy * 100)}%)</Label>
                        </div>
                        <Slider
                          id="anchor-y"
                          min={0}
                          max={100}
                          step={1}
                          disabled={inState}
                          value={[Math.round(selAy * 100)]}
                          onValueChange={([val]) => {
                            const newY = val / 100;
                            updateLayerTransient(selected.id, { anchorPoint: { x: selAx, y: newY } as any });
                          }}
                          onValueCommit={([val]) => {
                            const newY = val / 100;
                            updateLayer(selected.id, { anchorPoint: { x: selAx, y: newY } as any });
                          }}
                        />
                      </div>
                    </div>
                  )}
                  <div className="flex items-center gap-2 mt-2">
                    <Switch
                      id="custom-anchor"
                      checked={useCustomAnchor}
                      disabled={inState}
                      onCheckedChange={(checked) => {
                        setUseCustomAnchor(checked);
                        if (!checked) {
                          const nearestX = standardValues.reduce((prev, curr) =>
                            Math.abs(curr - selAx) < Math.abs(prev - selAx) ? curr : prev
                          );
                          const nearestY = standardValues.reduce((prev, curr) =>
                            Math.abs(curr - selAy) < Math.abs(prev - selAy) ? curr : prev
                          );
                          updateLayer(selected.id, { anchorPoint: { x: nearestX, y: nearestY } as any });
                        }
                      }}
                    />
                    <Label htmlFor="custom-anchor" className="text-xs text-muted-foreground cursor-pointer">
                      使用自定义锚点
                    </Label>
                  </div>
                </div>
              </TooltipTrigger>
              {inState && <TooltipContent sideOffset={6}>状态切换时不支持</TooltipContent>}
            </Tooltip>
          </div>
        )}
        <div className="space-y-1 col-span-2">
          <Label>翻转几何</Label>
          <div className="flex items-center gap-2 h-8">
            <Tooltip>
              <TooltipTrigger asChild>
                <div>
                  <Switch checked={(((selected as any).geometryFlipped ?? 0) === 1)}
                    disabled={inState}
                    onCheckedChange={(checked) => updateLayer(selected.id, { geometryFlipped: (checked ? 1 : 0) as any })} />
                </div>
              </TooltipTrigger>
              {inState && <TooltipContent sideOffset={6}>状态切换时不支持</TooltipContent>}
            </Tooltip>
            <span className="text-xs text-muted-foreground">影响该图层子图层的坐标系。</span>
          </div>
        </div>
        {(selected.type === 'transform' || selected.type === 'replicator') &&
          <div className="space-y-1 col-span-2">
            <Label htmlFor="perspective">透视</Label>
            <Input id="perspective" type="number" step="1" value={getBuf('perspective', fmt0(selected.perspective))}
              disabled={inState}
              onChange={(e) => {
                setBuf('perspective', e.target.value);
                const v = e.target.value.trim();
                if (v === "") return;
                const num = Math.round(Number(v));
                if (Number.isFinite(num)) {
                  updateLayerTransient(selected.id, { perspective: num });
                }
              }}
              onKeyDown={(e) => { if (e.key === 'Enter') { (e.target as HTMLInputElement).blur(); e.preventDefault(); } }}
              onBlur={(e) => {
                const v = e.target.value.trim();
                const num = v === "" ? undefined : Math.round(Number(v));
                updateLayer(selected.id, { perspective: num });
                clearBuf('perspective');
              }} />
            <p className="text-xs text-muted-foreground">
              控制图层在三维空间里的投影方式。
            </p>
          </div>
        }
      </div>
    </div>
  );
}
