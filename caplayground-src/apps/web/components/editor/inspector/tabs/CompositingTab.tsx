"use client";

import { Input } from "@/components/ui/input";
import { Slider } from "@/components/ui/slider";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import type { InspectorTabProps } from "../types";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";

import type { TabId } from "../types";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { blendModes } from "@/lib/blending";
import type { AnyLayer } from "@/lib/ca/types";
import { useEditor } from "../../editor-context";
import {
  applyInstantFade,
  clampInstantFadeSeconds,
  INSTANT_FADE_DEFAULT_SECONDS,
  INSTANT_FADE_MAX_SECONDS,
  INSTANT_FADE_MIN_SECONDS,
} from "@/lib/ca/instantFade";

interface CompositingTabProps extends InspectorTabProps {
  setActiveTab: (tab: TabId) => void;
  activeState?: string;
}

export function CompositingTab({
  selected,
  updateLayer,
  updateLayerTransient,
  getBuf,
  setBuf,
  clearBuf,
  fmt0,
  setActiveTab,
  activeState,
}: CompositingTabProps) {
  const { setInstantFade: setInstantFadeCtx, updateLayerBase } = useEditor();
  const inState = !!activeState && activeState !== '基础状态';
  // 一滑就透明：打开后这层及其子图层的不透明度 scrub 改成时间轴一开始就掉完
  //（9143 瞬间透明版同款），手指刚一动就透明，回锁最后同样长的时间才出现。
  // 提交走 editor-context 的 setInstantFade：图层 + 状态覆盖 + 状态切换一次写好，
  // 单张静态图层也会补时间轴，不然解锁 scrub 没东西推它。
  const instantFadeOn = !!selected.instantFade;
  const instantFadeSecs = clampInstantFadeSeconds(
    typeof selected.instantFadeSeconds === 'number'
      ? selected.instantFadeSeconds
      : INSTANT_FADE_DEFAULT_SECONDS,
  );
  const setInstantFade = (on: boolean, seconds: number) => {
    setInstantFadeCtx(selected.id, on, seconds);
  };
  const setInstantFadeTransient = (on: boolean, seconds: number) => {
    const next = applyInstantFade(selected as AnyLayer, on, seconds);
    updateLayerTransient(selected.id, {
      instantFade: next.instantFade,
      instantFadeSeconds: next.instantFadeSeconds,
      animations: next.animations,
      children: next.children,
    } as any);
  };
  // “自定义”是混合模式下拉框里的一个选项（“正常”下边），不是真混合模式：
  // 选它就是一滑就透明（9143 瞬间透明版同款）；选回“正常”或其他混合模式，
  // 先关一滑就透明（恢复原始关键帧）再设混合模式。blendMode 本身一直存真值，
  // 渲染和导出都不认这个假选项。
  const CUSTOM_BLEND_VALUE = 'instantFade';
  const blendModeOptions = [
    { id: blendModes.normalBlendMode.id, name: blendModes.normalBlendMode.name },
    { id: CUSTOM_BLEND_VALUE, name: '自定义' },
    ...Object.values(blendModes).filter((mode) => mode.id !== blendModes.normalBlendMode.id),
  ];
  const onBlendModeChange = (v: string) => {
    if (v === CUSTOM_BLEND_VALUE) {
      setInstantFade(true, instantFadeSecs);
      return;
    }
    // 选回其他模式：先关一滑就透明（恢复原件、剥掉我们加的覆盖和切换），
    // 再把混合模式写到图层本身（不管切到哪个状态都写图层，不进状态覆盖）。
    setInstantFade(false, instantFadeSecs);
    updateLayerBase(selected.id, { blendMode: v as any });
  };
  return (
    <div className="grid grid-cols-2 gap-x-1.5 gap-y-3">
      <div className="space-y-1 col-span-2">
        <Label htmlFor="blendMode">混合模式</Label>
        <Select
          value={instantFadeOn ? CUSTOM_BLEND_VALUE : selected.blendMode}
          onValueChange={onBlendModeChange}
        >
          <SelectTrigger className="w-full">
            <SelectValue placeholder="选择混合模式" />
          </SelectTrigger>
          <SelectContent>
            {blendModeOptions.map((mode) => (
              <SelectItem
                key={mode.id}
                value={mode.id}
                // 半开修复：开关已是 true 时下拉框的值已经是“自定义”，再点它值不变、
                // 根组件的 onValueChange 不触发，setInstantFade(true) 根本没跑，只能
                // 先点“正常”清掉再点才生效（V1.12.7 遗留的半开状态：开关 true 但没
                // scrub/时间轴/覆盖）。onSelect 在 Radix 2.2.6 的 SelectItem 上根本
                // 没有（只是 div 的文本选中事件，点选不触发）；onClick 也不可靠，
                // 鼠标点选在 pointerup 时菜单就关了、节点可能先卸载。onPointerDown
                // 在选中/卸载之前就触发，鼠标触屏都走它，Radix 会把它和自己的
                // handler 拼在一起。已经是选中态时在这里强制重跑一次，把缺的补齐。
                // 还没选中时不动它（onValueChange 会跑那一次，避免一次点两份历史）。
                onPointerDown={
                  mode.id === CUSTOM_BLEND_VALUE && instantFadeOn
                    ? () => setInstantFade(true, instantFadeSecs)
                    : undefined
                }
              >
                {mode.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {instantFadeOn && (
          <div className="space-y-1">
            <Label htmlFor="instantFadeSeconds">透明时间</Label>
            <div className="flex items-center gap-2 w-full">
              <Slider
                id="instantFadeSeconds"
                value={[instantFadeSecs]}
                min={INSTANT_FADE_MIN_SECONDS}
                max={INSTANT_FADE_MAX_SECONDS}
                step={0.05}
                onValueChange={([v]) => setInstantFadeTransient(true, clampInstantFadeSeconds(Number(v)))}
                onValueCommit={([v]) => setInstantFade(true, clampInstantFadeSeconds(Number(v)))}
              />
              <Input
                className="w-20 h-8 text-right"
                type="number"
                min={INSTANT_FADE_MIN_SECONDS}
                max={INSTANT_FADE_MAX_SECONDS}
                step={0.05}
                value={getBuf('instantFadeSecs', String(Math.round(instantFadeSecs * 100) / 100))}
                onChange={(e) => {
                  setBuf('instantFadeSecs', e.target.value);
                  const v = e.target.value.trim();
                  if (v === "") return;
                  const num = Number(v);
                  if (Number.isFinite(num)) setInstantFadeTransient(true, clampInstantFadeSeconds(num));
                }}
                onKeyDown={(e) => { if (e.key === 'Enter') { (e.target as HTMLInputElement).blur(); e.preventDefault(); } }}
                onBlur={(e) => {
                  const v = e.target.value.trim();
                  const num = v === "" ? undefined : Number(v);
                  setInstantFade(true, typeof num === 'number' && Number.isFinite(num) ? clampInstantFadeSeconds(num) : instantFadeSecs);
                  clearBuf('instantFadeSecs');
                }}
              />
              <span className="text-xs text-muted-foreground">秒</span>
            </div>
            <p className="text-[11px] text-muted-foreground">选了“自定义”，上滑解锁时一下就透明，回锁最后才重新出现；回锁重新出现的时间跟着它走。</p>
          </div>
        )}
      </div>
      <div className="space-y-1 col-span-2">
        <Label htmlFor="opacity">不透明度</Label>
        <div className="flex items-center gap-2 w-full">
          <Slider
            id="opacity"
            value={[Math.round((typeof selected.opacity === 'number' ? selected.opacity : 1) * 100)]}
            min={0}
            max={100}
            step={1}
            onValueChange={([p]) => {
              const clamped = Math.max(0, Math.min(100, Math.round(Number(p))));
              const val = Math.round((clamped / 100) * 100) / 100;
              updateLayerTransient(selected.id, { opacity: val as any } as any);
            }}
            onValueCommit={([p]) => {
              const clamped = Math.max(0, Math.min(100, Math.round(Number(p))));
              const val = Math.round((clamped / 100) * 100) / 100;
              updateLayer(selected.id, { opacity: val as any } as any);
            }}
          />
          <Input
            id="opacityPct"
            className="w-24 h-8 text-right"
            type="number"
            min={0}
            max={100}
            step={1}
            value={getBuf('opacityPct', String(Math.round((typeof selected.opacity === 'number' ? selected.opacity : 1) * 100)))}
            onChange={(e) => {
              setBuf('opacityPct', e.target.value);
              const v = e.target.value.trim();
              if (v === "") return;
              const p = Math.max(0, Math.min(100, Math.round(Number(v))));
              const val = Math.round((p / 100) * 100) / 100;
              updateLayerTransient(selected.id, { opacity: val as any } as any);
            }}
            onKeyDown={(e) => { if (e.key === 'Enter') { (e.target as HTMLInputElement).blur(); e.preventDefault(); } }}
            onBlur={(e) => {
              const v = e.target.value.trim();
              const p = v === "" ? undefined : Math.max(0, Math.min(100, Math.round(Number(v))));
              const val = typeof p === 'number' ? Math.round((p / 100) * 100) / 100 : undefined;
              updateLayer(selected.id, { opacity: (typeof val === 'number') ? val as any : (undefined as any) } as any);
              clearBuf('opacityPct');
            }}
          />
          <span className="text-xs text-muted-foreground">%</span>
        </div>
        <div className="col-span-2 -mt-1">
          <p className="text-[11px] text-muted-foreground">
            不透明度会影响整个图层（内容、背景和子图层）。如果只想淡化
            内容后面的背景填充，请用
            {' '}
            <button
              type="button"
              className="underline underline-offset-2 hover:text-foreground"
              onClick={() => setActiveTab('content')}
            >
              内容 → 背景不透明度
            </button>.
          </p>
        </div>
      </div>
      <div className="space-y-1">
        <Label htmlFor="radius">圆角半径</Label>
        <Input
          id="radius"
          type="number"
          step="1"
          value={getBuf('cornerRadius', fmt0((selected as any).cornerRadius ?? (selected as any).radius))}
          onChange={(e) => {
            setBuf('cornerRadius', e.target.value);
            const v = e.target.value.trim();
            if (v === "") return;
            const num = Math.round(Number(v));
            if (Number.isFinite(num)) updateLayerTransient(selected.id, { cornerRadius: num as any } as any);
          }}
          onKeyDown={(e) => { if (e.key === 'Enter') { (e.target as HTMLInputElement).blur(); e.preventDefault(); } }}
          onBlur={(e) => {
            const v = e.target.value.trim();
            const num = v === "" ? 0 : Math.round(Number(v));
            updateLayer(selected.id, { cornerRadius: num as any } as any);
            clearBuf('cornerRadius');
          }}
        />
      </div>

      <div className="space-y-1 col-span-2">
        <Label>裁剪内容</Label>
        <div className="flex items-center gap-2 h-8">
          <Tooltip>
            <TooltipTrigger asChild>
              <div>
                <Switch
                  checked={(((selected as any).masksToBounds ?? 0) === 1)}
                  disabled={inState}
                  onCheckedChange={(checked) =>
                    updateLayer(selected.id, { masksToBounds: (checked ? 1 : 0) as any } as any)
                  }
                />
              </div>
            </TooltipTrigger>
            {inState && (
              <TooltipContent sideOffset={6}>状态切换时不支持</TooltipContent>
            )}
          </Tooltip>
          <span className="text-xs text-muted-foreground">将该图层子图层裁剪到它的边界内。</span>
        </div>
      </div>
    </div>
  );
}
