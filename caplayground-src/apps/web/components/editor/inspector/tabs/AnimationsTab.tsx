"use client";

import React, { useRef, useState } from "react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Slider } from "@/components/ui/slider";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { ChevronDown, ChevronRight, Download, X } from "lucide-react";
import type { InspectorTabProps } from "../types";
import type { Animation, AnyLayer, GradientColor, GradientLayer, KeyPath, Size, Vec2, CalculationMode, TimingFunction } from "@/lib/ca/types";
import { BulkAnimationInput } from "./BulkAnimationInput";
import { useEditor } from "../../editor-context";
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from "@/components/ui/accordion";
import { Checkbox } from "@/components/ui/checkbox";
import { hasJumpAnimation, jumpSettingsOf, type JumpSettings } from "@/lib/jump";
import { idleStateOf } from "@/lib/idle";

const supportedAnimations = [
  "position",
  "position.x",
  "position.y",
  "transform.rotation.x",
  "transform.rotation.y",
  "transform.rotation.z",
  "opacity",
  "bounds",
  "backgroundColor",
]

// 动画属性路径只改显示文字，value 保持原英文路径不动
const keyPathLabels: Record<string, string> = {
  position: '位置',
  'position.x': '位置 X',
  'position.y': '位置 Y',
  'transform.rotation.x': '旋转 X',
  'transform.rotation.y': '旋转 Y',
  'transform.rotation.z': '旋转 Z',
  opacity: '不透明度',
  bounds: '尺寸',
  backgroundColor: '背景颜色',
  colors: '颜色',
};

const gradientOnlyAnimations = [
  "colors",
]

export function AnimationsTab({
  selected,
  selectedBase,
  updateLayer,
  getBuf,
  setBuf,
  clearBuf,
}: InspectorTabProps) {
  const addAnimation = (keyPath: KeyPath) => {
    const current = selectedBase?.animations || [];
    updateLayer(
      selectedBase!.id,
      {
        animations: [
          ...current,
          {
            keyPath,
            enabled: true,
            values: [],
            durationSeconds: 1,
            speed: 1,
            infinite: 1,
          }]
      });
  };

  return (
    <div className="space-y-2">
      <JumpSection selectedBase={selectedBase} />
      <IdleMotionSection selectedBase={selectedBase} />
      <MorphTimingSection selectedBase={selectedBase} />
      <Select
        value={''}
        onValueChange={addAnimation}
      >
        <SelectTrigger className="w-full">
          <SelectValue placeholder="添加动画" />
        </SelectTrigger>
        <SelectContent>
          {[...supportedAnimations, ...(selected?.type === 'gradient' ? gradientOnlyAnimations : [])]
            .filter((kp) => !selectedBase?.animations?.some((a) => a.keyPath === kp))
            .map((kp) => (
              <SelectItem key={kp} value={kp}>
                {keyPathLabels[kp] ?? kp}
              </SelectItem>
            ))}
        </SelectContent>
      </Select>
      <Accordion
        type="multiple"
      >
        {selectedBase?.animations?.map((animation, index) => (
          <AccordionItem key={animation.keyPath} value={animation.keyPath!!}>
            <AnimationItem
              key={animation.keyPath}
              animation={animation}
              selected={selected}
              selectedBase={selectedBase}
              getBuf={getBuf}
              setBuf={setBuf}
              clearBuf={clearBuf}
              index={index}
            />
          </AccordionItem>
        ))}
      </Accordion>

    </div>
  );
}


// 跳跃动画：选个图层点一下加上（图层面板顶栏也有按钮），这里调参数：
// 跳高、方向、落点、压扁、回弹、空中大小、旋转、空中透明度、时长、跟进度/循环。
// 滑杆拖动第一下记历史、中间值不记，撤销能回到拖之前。
function JumpSection({ selectedBase }: { selectedBase: AnyLayer }) {
  const { setJumpSettings, toggleJumpAnimation } = useEditor();
  const dragRef = useRef(false);
  if (!selectedBase || selectedBase.name === "FLOATING" || selectedBase.name === "BACKGROUND") return null;
  const has = hasJumpAnimation(selectedBase);
  const s = jumpSettingsOf(selectedBase);
  const change = (patch: Partial<JumpSettings>) => {
    setJumpSettings(patch, { transient: dragRef.current });
    dragRef.current = true;
  };
  const commit = () => { dragRef.current = false; };
  const sliderRow = (
    label: string,
    value: number,
    display: string,
    min: number,
    max: number,
    step: number,
    patch: (v: number) => Partial<JumpSettings>,
  ) => (
    <div className="flex items-center gap-2">
      <Label className="w-12 shrink-0 text-[11px]">{label}</Label>
      <Slider
        value={[value]}
        min={min}
        max={max}
        step={step}
        onValueChange={(v) => change(patch(v[0]))}
        onValueCommit={commit}
        className="w-full min-w-0"
      />
      <span className="w-8 shrink-0 text-right text-[11px] text-muted-foreground">{display}</span>
    </div>
  );
  const segRow = <T extends string>(
    label: string,
    value: T,
    options: Array<[T, string]>,
    patch: (v: T) => Partial<JumpSettings>,
  ) => (
    <div className="flex items-center gap-2">
      <Label className="w-12 shrink-0 text-[11px]">{label}</Label>
      <div className="flex min-w-0 flex-1 gap-1">
        {options.map(([v, text]) => (
          <Button
            key={v}
            size="sm"
            variant={value === v ? "default" : "outline"}
            className="h-7 min-w-0 flex-1 px-0.5 text-[11px]"
            onClick={() => setJumpSettings(patch(v))}
          >
            {text}
          </Button>
        ))}
      </div>
    </div>
  );
  return (
    <div className="w-full min-w-0 space-y-2 overflow-hidden rounded-md border p-2">
      <div className="flex items-center justify-between gap-1">
        <Label className="min-w-0 truncate">跳跃动画</Label>
        {has ? (
          <Button size="sm" variant="outline" className="h-7 px-2 text-xs text-destructive" onClick={() => toggleJumpAnimation()}>
            删除跳跃
          </Button>
        ) : (
          <Button size="sm" className="h-7 px-2 text-xs" onClick={() => setJumpSettings({})}>
            加上跳跃
          </Button>
        )}
      </div>
      {has && (
        <>
          {segRow("方式", s.mode, [["progress", "跟进度"], ["loop", "循环跳"]], (v) => ({ mode: v }))}
          {segRow("方向", s.direction, [["up", "原地"], ["left", "向左"], ["right", "向右"]], (v) => ({ direction: v }))}
          {sliderRow("跳高", s.height, `${s.height}`, 0, 240, 1, (v) => ({ height: v }))}
          {sliderRow("跳几下", s.count ?? 1, `${s.count ?? 1}下`, 1, 10, 1, (v) => ({ count: Math.round(v) }))}
          {sliderRow("落点左右", s.landX, `${s.landX}`, -500, 500, 1, (v) => ({ landX: v }))}
          {sliderRow("落点上下", s.landY, `${s.landY}`, -500, 500, 1, (v) => ({ landY: v }))}
          {sliderRow("压扁", s.squash, s.squash.toFixed(2), 0, 2, 0.05, (v) => ({ squash: v }))}
          {sliderRow("回弹", Math.round(s.rebound * 100), `${Math.round(s.rebound * 100)}%`, 0, 60, 1, (v) => ({ rebound: v / 100 }))}
          {sliderRow("空中大小", Math.round((s.size ?? 1) * 100), `${Math.round((s.size ?? 1) * 100)}%`, 50, 200, 5, (v) => ({ size: v / 100 }))}
          {sliderRow("旋转", s.rotation, `${s.rotation}°`, -30, 30, 0.5, (v) => ({ rotation: v }))}
          {sliderRow("透明度", Math.round(s.opacity * 100), `${Math.round(s.opacity * 100)}%`, 0, 100, 1, (v) => ({ opacity: v / 100 }))}
          {sliderRow("时长", s.duration, `${s.duration.toFixed(1)}s`, 0.6, 4, 0.1, (v) => ({ duration: Math.round(v * 10) / 10 }))}
          <p className="text-xs text-muted-foreground">
            {s.mode === "progress"
              ? "跟上滑进度：滑多少跳多少，停住定格，回滑倒退。锁屏拖图层定起点，切解锁拖图层定落点。"
              : "循环跳：自己一直跳，跳到落点再跳回来。锁屏拖图层定起点，切解锁拖图层定落点。"}
          </p>
        </>
      )}
    </div>
  );
}

// 静止浮动：不上滑时上下/左右循环动，变形之后也能在这里改。
// 浮动动画挂在外壳图层上（lib/idle.ts），这里读外壳的设置；
// 旧项目直接挂图层的那条也认，改一次自动换成外壳。
// 滑杆拖动第一下记历史、中间值不记，撤销能回到拖之前。
function IdleMotionSection({ selectedBase }: { selectedBase: AnyLayer }) {
  const { doc, setLayerIdleMotion } = useEditor();
  const dragRef = useRef(false);
  if (!selectedBase || selectedBase.name === "FLOATING" || selectedBase.name === "BACKGROUND") return null;
  const activeDoc = doc?.docs?.[doc.activeCA];
  const idle = idleStateOf(activeDoc?.layers, selectedBase.id, activeDoc?.stateOverrides);
  const { motion, amplitude, duration, lockedFloat, homeFloat, targetId } = idle;
  const apply = (m: typeof motion, amp: number, dur: number, locked: boolean, home: boolean, transient = false) => {
    if (targetId) setLayerIdleMotion(targetId, m, amp, dur, locked, home, { transient });
  };
  const drag = (fn: () => void) => {
    fn();
    dragRef.current = true;
  };
  return (
    <div className="space-y-2 rounded-md border p-2">
      <Label>静止浮动（不上滑时循环动）</Label>
      <div className="flex gap-1">
        {([
          ["vertical", "上下"],
          ["horizontal", "左右"],
          ["none", "不浮动"],
        ] as const).map(([value, label]) => (
          <Button
            key={value}
            size="sm"
            variant={motion === value ? "default" : "outline"}
            className="flex-1"
            onClick={() => apply(value, amplitude, duration, lockedFloat, homeFloat)}
          >
            {label}
          </Button>
        ))}
      </div>
      {motion !== "none" && (
        <>
          <div className="flex items-center gap-2">
            <Label className="w-10 shrink-0 text-xs">幅度</Label>
            <Slider
              value={[amplitude]}
              min={1}
              max={24}
              step={1}
              onValueChange={(v) => drag(() => apply(motion, v[0], duration, lockedFloat, homeFloat, dragRef.current))}
              onValueCommit={() => { dragRef.current = false; }}
              className="w-full"
            />
            <span className="w-8 text-right text-xs text-muted-foreground">{amplitude}</span>
          </div>
          <div className="flex items-center gap-2">
            <Label className="w-10 shrink-0 text-xs">时长</Label>
            <Slider
              value={[duration]}
              min={1}
              max={8}
              step={0.1}
              onValueChange={(v) => drag(() => apply(motion, amplitude, Math.round(v[0] * 10) / 10, lockedFloat, homeFloat, dragRef.current))}
              onValueCommit={() => { dragRef.current = false; }}
              className="w-full"
            />
            <span className="w-8 text-right text-xs text-muted-foreground">{duration.toFixed(1)}s</span>
          </div>
          <div className="flex items-center justify-between">
            <Label className="text-xs">锁屏浮动</Label>
            <Switch
              checked={lockedFloat}
              onCheckedChange={(v) => apply(motion, amplitude, duration, !!v, homeFloat)}
            />
          </div>
          <div className="flex items-center justify-between">
            <Label className="text-xs">桌面浮动</Label>
            <Switch
              checked={homeFloat}
              onCheckedChange={(v) => apply(motion, amplitude, duration, lockedFloat, !!v)}
            />
          </div>
          <p className="text-xs text-muted-foreground">休眠时不动。图层摆哪就围着哪飘，拖动、跳跃落点都不受影响。</p>
        </>
      )}
    </div>
  );
}

// 变形时间：选中变形时间轴时显示，变形之后也能改。
// 解锁/回锁总时长 + 锁屏图（A）解体结束时刻 + 桌面图（B）合体结束时刻。
function MorphTimingSection({ selectedBase }: { selectedBase: AnyLayer }) {
  const { doc, setMorphTiming } = useEditor();
  const activeDoc = doc?.docs?.[doc.activeCA];
  const findTimeline = (layers: AnyLayer[] | undefined): AnyLayer | undefined => {
    for (const l of layers || []) {
      if (l.id === "morphTimeline") return l;
      const hit = findTimeline(l.children);
      if (hit) return hit;
    }
    return undefined;
  };
  const timelineForCheck = findTimeline(activeDoc?.layers);
  const insideMorph = !!timelineForCheck && !!selectedBase &&
    (selectedBase.id === "morphTimeline" || selectedBase.id === "morphIdleRoot" ||
      (() => { const walk = (ls: AnyLayer[] | undefined): boolean =>
        (ls || []).some((l) => l.id === selectedBase.id || walk(l.children));
        return walk(timelineForCheck.children); })());
  if (!insideMorph) return null;
  const transitions = activeDoc?.stateTransitions || [];
  const durOf = (from: string, to: string, fallback: number) => {
    const t = transitions.find((x) => x.fromState === from && x.toState === to);
    const el = t?.elements?.find((e) => e.targetId === "morphTimeline" && e.keyPath === "timeOffset");
    return el?.animation?.duration ?? fallback;
  };
  const unlockSeconds = durOf("Locked", "Unlock", 2);
  const relockSeconds = durOf("Unlock", "Locked", 1.6);
  const findInTree = (layers: AnyLayer[] | undefined, id: string): AnyLayer | undefined => {
    for (const l of layers || []) {
      if (l.id === id) return l;
      const hit = findInTree(l.children, id);
      if (hit) return hit;
    }
    return undefined;
  };
  const timeline = findInTree(activeDoc?.layers, "morphTimeline");
  const maxKt = { A: 0, B: 0 };
  const walk = (layers: AnyLayer[] | undefined) => {
    for (const l of layers || []) {
      const m = (l.name || "").match(/^(?:变形|粒子|碎片)(A|B)/);
      if (m) {
        for (const a of l.animations || []) {
          if (a.infinite === 0 && a.keyTimes?.length) {
            const cls = m[1] as "A" | "B";
            maxKt[cls] = Math.max(maxKt[cls], ...a.keyTimes);
          }
        }
      }
      walk(l.children);
    }
  };
  walk(timeline?.children);
  const storedTiming = (doc?.docs?.[doc.activeCA] as any)?.morphTiming || {};
  const dissolveEnd = storedTiming.dissolveEndSeconds ?? (Math.round(maxKt.A * 2 * 10) / 10 || 1.3);
  const assembleEnd = storedTiming.assembleEndSeconds ?? (Math.round(maxKt.B * 2 * 10) / 10 || 2);
  const row = (
    label: string,
    value: number,
    min: number,
    max: number,
    onChange: (v: number) => void,
  ) => (
    <div className="flex items-center gap-2">
      <Label className="w-20 shrink-0 text-xs">{label}</Label>
      <Slider
        value={[value]}
        min={min}
        max={max}
        step={0.1}
        onValueChange={(v) => onChange(Math.round(v[0] * 10) / 10)}
        className="w-full"
      />
      <span className="w-10 text-right text-xs text-muted-foreground">{value.toFixed(1)}s</span>
    </div>
  );
  return (
    <div className="space-y-2 rounded-md border p-2">
      <Label>变形时间</Label>
      {row("解锁总时长", unlockSeconds, 0.5, 10, (v) => setMorphTiming({ unlockSeconds: v }))}
      {row("回锁总时长", relockSeconds, 0.5, 10, (v) => setMorphTiming({ relockSeconds: v }))}
      {row("解体结束", dissolveEnd, 0.3, 10, (v) => setMorphTiming({ dissolveEndSeconds: v }))}
      {row("合体结束", assembleEnd, 0.3, 10, (v) => setMorphTiming({ assembleEndSeconds: v }))}
      <p className="text-xs text-muted-foreground">解体结束是锁屏图散完的时刻，合体结束是桌面图拼完的时刻，都按上滑过程里的秒数算。</p>
    </div>
  );
}

interface AnimationsItemProps {
  selected: AnyLayer;
  selectedBase: AnyLayer;
  index: number;
  animation: Animation;
  getBuf: (key: string, fallback: string) => string;
  setBuf: (key: string, val: string) => void;
  clearBuf: (key: string) => void;
}

const AnimationItem = ({
  animation,
  selected,
  selectedBase,
  index,
  getBuf,
  setBuf,
  clearBuf,
}: AnimationsItemProps) => {
  const {
    enabled,
    keyPath,
    autoreverses,
    durationSeconds,
    speed,
    repeatDurationSeconds,
    infinite,
    values = [],
    keyTimes = [],
    calculationMode = 'linear',
    timingFunction = 'linear',
  } = animation;
  const { updateLayer } = useEditor();
  const [useCustomKeyTimes, setUseCustomKeyTimes] = useState(() => keyTimes.length > 0);
  const [showAdvanced, setShowAdvanced] = useState(false);

  const updateAnimation = (updates: Partial<Animation>) => {
    const current = selectedBase?.animations || [];
    const newAnim = [...current];
    newAnim[index] = { ...animation, ...updates };
    updateLayer(selectedBase!.id, { animations: newAnim });
  };

  return (
    <div>
      <div className="flex w-full items-center gap-2">
        <Checkbox
          checked={enabled}
          onCheckedChange={(checked) => updateAnimation({ enabled: !!checked })}
          title="启用动画"
        />
        <AccordionTrigger className="w-full">
          {keyPathLabels[keyPath] ?? keyPath}
        </AccordionTrigger>
      </div>
      <AccordionContent>
        <div className={`space-y-3 ${enabled ? '' : 'opacity-50'}`}>
          <div className="grid grid-cols-2 gap-2">
            <div className="space-y-1 col-span-1">
              <Label htmlFor="anim-duration">时长（秒）</Label>
              <Input
                id="anim-duration"
                type="number"
                step="0.01"
                min="0"
                className="h-8"
                value={getBuf('anim-duration', (() => { const d = Number(durationSeconds); return Number.isFinite(d) && d > 0 ? String(d) : ''; })())}
                onChange={(e) => setBuf('anim-duration', e.target.value)}
                onBlur={(e) => {
                  const v = e.target.value.trim();
                  const n = v === '' ? 1 : Number(v);
                  const durationSeconds = Number.isFinite(n) && n > 0 ? n : 1;
                  updateAnimation({ durationSeconds });
                  clearBuf('anim-duration');
                }}
                disabled={!enabled}
              />
            </div>
            <div className="space-y-1 col-span-1">
              <Label>循环</Label>
              <div className="flex items-center gap-2 h-8">
                <Switch
                  checked={(infinite ?? 1) === 1}
                  onCheckedChange={(checked) => updateAnimation({ infinite: checked ? 1 : 0 })}
                  disabled={!enabled}
                />
                <span className="text-xs text-muted-foreground">无限循环</span>
              </div>
            </div>
            {((infinite ?? 1) !== 1) && (
              <div className="space-y-1 col-span-2">
                <Label htmlFor="anim-repeat">重复时长（秒）</Label>
                <Input
                  id="anim-repeat"
                  type="number"
                  step="0.01"
                  min="0"
                  className="h-8"
                  value={getBuf('anim-repeat', (() => { const d = Number(repeatDurationSeconds); return Number.isFinite(d) && d > 0 ? String(d) : ''; })())}
                  onChange={(e) => setBuf('anim-repeat', e.target.value)}
                  onBlur={(e) => {
                    const v = e.target.value.trim();
                    const n = v === '' ? Number(durationSeconds) || 1 : Number(v);
                    const total = Number.isFinite(n) && n > 0 ? n : (Number(durationSeconds) || 1);
                    updateAnimation({ repeatDurationSeconds: total });
                    clearBuf('anim-repeat');
                  }}
                  disabled={!enabled}
                />
              </div>
            )}
          </div>

          <div className="border-t border-border/40 pt-2">
            <button
              type="button"
              onClick={() => setShowAdvanced(!showAdvanced)}
              className="flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground transition-colors w-full"
              disabled={!enabled}
            >
              {showAdvanced ? <ChevronDown className="h-3 w-3" /> : <ChevronRight className="h-3 w-3" />}
              高级选项
            </button>

            {showAdvanced && (
              <div className="grid grid-cols-2 gap-2 mt-2">
                <div className="space-y-1 col-span-1">
                  <Label htmlFor="anim-speed">速度</Label>
                  <Input
                    id="anim-speed"
                    type="number"
                    step="0.01"
                    min="0"
                    className="h-8"
                    value={getBuf('anim-speed', (() => { const d = Number(speed); return Number.isFinite(d) && d > 0 ? String(d) : ''; })())}
                    onChange={(e) => setBuf('anim-speed', e.target.value)}
                    onBlur={(e) => {
                      const v = e.target.value.trim();
                      const n = v === '' ? 1 : Number(v);
                      const speed = Number.isFinite(n) && n > 0 ? n : 1;
                      updateAnimation({ speed });
                      clearBuf('anim-speed');
                    }}
                    disabled={!enabled}
                  />
                </div>
                <div className="space-y-1 col-span-1">
                  <Label>自动倒放</Label>
                  <div className="flex items-center gap-2 h-8">
                    <Switch
                      checked={(autoreverses ?? 0) === 1}
                      onCheckedChange={(checked) => updateAnimation({ autoreverses: checked ? 1 : 0 })}
                      disabled={!enabled}
                    />
                  </div>
                </div>
                <div className="space-y-1 col-span-1">
                  <Label>计算模式</Label>
                  <Select
                    value={calculationMode}
                    onValueChange={(value: CalculationMode) => updateAnimation({ calculationMode: value })}
                    disabled={!enabled}
                  >
                    <SelectTrigger className="h-8 w-full">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="linear">线性</SelectItem>
                      <SelectItem value="discrete">离散</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div className="flex flex-col justify-end space-y-1 col-span-1">
                  <Label>时间函数</Label>
                  <Select
                    value={timingFunction}
                    onValueChange={(value: TimingFunction) => updateAnimation({ timingFunction: value })}
                    disabled={!enabled}
                  >
                    <SelectTrigger className="h-8 w-full">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="linear">线性</SelectItem>
                      <SelectItem value="easeIn">缓入</SelectItem>
                      <SelectItem value="easeOut">缓出</SelectItem>
                      <SelectItem value="easeInEaseOut">缓入缓出</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-1 col-span-2">
                  <Label>自定义关键时间</Label>
                  <div className="flex items-center gap-2 h-8">
                    <Switch
                      checked={useCustomKeyTimes}
                      onCheckedChange={(checked) => {
                        setUseCustomKeyTimes(checked);
                        if (checked) {
                          const numValues = values.length;
                          const newKeyTimes = values.map((_, idx) =>
                            numValues > 1 ? idx / (numValues - 1) : 0
                          );
                          updateAnimation({ keyTimes: newKeyTimes });
                        } else {
                          updateAnimation({ keyTimes: undefined });
                        }
                      }}
                      disabled={!enabled}
                    />
                    <span className="text-xs text-muted-foreground">每关键帧自定义时间</span>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>

        <div className="space-y-2 mb-2 mt-3">
          <div className="flex items-center justify-between gap-2">
            <Label className="text-sm font-medium">关键帧</Label>
            <div className="flex gap-1">
              <Button
                type="button"
                size="sm"
                variant="secondary"
                onClick={() => {
                  const newValues = [...(animation.values || [])];
                  if (keyPath === 'position') {
                    newValues.push({ x: selected.position?.x ?? 0, y: selected.position?.y ?? 0 });
                  } else if (keyPath === 'position.x') {
                    newValues.push(selected.position?.x ?? 0);
                  } else if (keyPath === 'position.y') {
                    newValues.push(selected.position?.y ?? 0);
                  } else if (keyPath === 'transform.rotation.z') {
                    newValues.push(Number(selected?.rotation ?? 0));
                  } else if (keyPath === 'transform.rotation.x' || keyPath === 'transform.rotation.y') {
                    if (keyPath === 'transform.rotation.x') {
                      newValues.push(Number((selected as any).rotationX ?? 0));
                    } else {
                      newValues.push(Number((selected as any).rotationY ?? 0));
                    }
                  } else if (keyPath === 'opacity') {
                    newValues.push(Number(selected?.opacity ?? 1));
                  } else if (keyPath === 'bounds') {
                    newValues.push({ w: selected.size?.w ?? 0, h: selected.size?.h ?? 0 });
                  } else if (keyPath === 'colors') {
                    const stops = ((selected as GradientLayer).colors || []).map((c: GradientColor) => ({ ...c }));
                    newValues.push(stops.length > 0 ? stops : [{ color: '#ffffff', opacity: 1 }]);
                  } else if (keyPath === 'backgroundColor') {
                    newValues.push(selected.backgroundColor ?? '#ffffff');
                  }
                  if (useCustomKeyTimes) {
                    const newKeyTimes = [...(animation.keyTimes || [])];
                    const defaultKeyTime = newValues.length <= 1 ? 0 : 1;
                    newKeyTimes.push(defaultKeyTime);
                    updateAnimation({ values: newValues, keyTimes: newKeyTimes });
                  } else {
                    updateAnimation({ values: newValues });
                  }
                }}
                disabled={!enabled}
                className="h-7 px-2 text-xs"
              >
                + 添加
              </Button>
              {keyPath !== 'backgroundColor' && (
                <BulkAnimationInput
                  keyPath={keyPath as KeyPath}
                  currentValues={values as Array<Vec2 | Size | number>}
                  onValuesChange={(values) => updateAnimation({ values })}
                  disabled={!enabled}
                />
              )}
            </div>
          </div>

          {values.length > 0 ? (
            <div className={`border border-border/40 rounded-lg overflow-hidden ${enabled ? '' : 'opacity-50'}`}>
              <table className="w-full text-xs">
                <thead>
                  <tr className="bg-muted/30 border-b border-border/40">
                    <th className="pl-2 py-1.5 text-left font-medium text-muted-foreground w-6">#</th>
                    {(() => {
                      if (keyPath === 'colors') {
                        return <th className="px-2 py-1.5 text-left font-medium text-muted-foreground">颜色断点</th>;
                      }
                      const isTwoValue = keyPath === 'position' || keyPath === 'bounds';
                      const isPosition = keyPath === 'position';
                      const isOpacity = keyPath === 'opacity';
                      const isBackgroundColor = keyPath === 'backgroundColor';
                      if (isTwoValue) {
                        return (
                          <>
                            <th className="px-2 py-1.5 text-left font-medium text-muted-foreground">{isPosition ? 'X' : 'W'}</th>
                            <th className="px-2 py-1.5 text-left font-medium text-muted-foreground">{isPosition ? 'Y' : 'H'}</th>
                          </>
                        );
                      }
                      return (
                        <th className="px-2 py-1.5 text-left font-medium text-muted-foreground">
                          {keyPath === 'position.x' ? 'X' : keyPath === 'position.y' ? 'Y' : isOpacity ? '不透明度' : isBackgroundColor ? '颜色' : '度'}
                        </th>
                      );
                    })()}
                    {useCustomKeyTimes && <th className="px-2 py-1.5 text-left font-medium text-muted-foreground w-14">时间</th>}
                    <th className="px-1 py-1.5 w-6"></th>
                  </tr>
                </thead>
                <tbody>
                  {values.map((val, idx) => {
                    const isTwoValue = keyPath === 'position' || keyPath === 'bounds';
                    const isPosition = keyPath === 'position';
                    const isOpacity = keyPath === 'opacity';
                    const isColors = keyPath === 'colors';
                    const isBackgroundColor = keyPath === 'backgroundColor';
                    const currentKeyTime = keyTimes[idx] ?? (values.length > 1 ? idx / (values.length - 1) : 0);
                    const displayTime = idx === 0 ? 0 : Math.round(currentKeyTime * 100);
                    const minTime = idx === 0 ? 0 : Math.round((keyTimes[idx - 1] ?? 0) * 100) + 1;
                    const maxTime = idx === values.length - 1 ? 100 : Math.round((keyTimes[idx + 1] ?? 1) * 100) - 1;

                    return (
                      <tr key={idx} className="border-b border-border/20 last:border-0 hover:bg-muted/20">
                        <td className="pl-2 py-1 text-muted-foreground">{idx + 1}</td>
                        {isColors ? (
                          <td className="px-1 py-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                              {((val as any) as GradientColor[]).map((stop, stopIdx) => (
                                <div key={stopIdx} className="group relative flex items-center gap-0.5">
                                  <input
                                    type="color"
                                    className="w-5 h-5 rounded cursor-pointer border-0 p-0"
                                    value={stop.color}
                                    onChange={(e) => {
                                      const arr = [...values] as any[];
                                      const stops = [...(arr[idx] as GradientColor[])];
                                      stops[stopIdx] = { ...stops[stopIdx], color: e.target.value };
                                      arr[idx] = stops;
                                      updateAnimation({ values: arr });
                                    }}
                                    disabled={!enabled}
                                  />
                                </div>
                              ))}
                            </div>
                          </td>
                        ) : isTwoValue ? (
                          <>
                            <td className="px-1 py-1">
                              <Input
                                type="number"
                                step="1"
                                className="h-6 text-xs px-1.5 w-full [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                                value={isPosition
                                  ? (Number.isFinite((val as Vec2)?.x) ? String(Math.round((val as Vec2).x)) : '')
                                  : (Number.isFinite((val as Size)?.w) ? String(Math.round((val as Size).w)) : '')}
                                onChange={(e) => {
                                  const arr = [...values];
                                  const n = Number(e.target.value);
                                  if (isPosition) {
                                    arr[idx] = { x: Number.isFinite(n) ? n : 0, y: (arr[idx] as Vec2)?.y ?? 0 };
                                  } else {
                                    arr[idx] = { w: Number.isFinite(n) ? n : 0, h: (arr[idx] as Size)?.h ?? 0 };
                                  }
                                  updateAnimation({ values: arr });
                                }}
                                disabled={!enabled}
                              />
                            </td>
                            <td className="px-1 py-1">
                              <Input
                                type="number"
                                step="1"
                                className="h-6 text-xs px-1.5 w-full [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                                value={isPosition
                                  ? (Number.isFinite((val as Vec2)?.y) ? String(Math.round((val as Vec2).y)) : '')
                                  : (Number.isFinite((val as Size)?.h) ? String(Math.round((val as Size).h)) : '')}
                                onChange={(e) => {
                                  const arr = [...values];
                                  const n = Number(e.target.value);
                                  if (isPosition) {
                                    arr[idx] = { x: (arr[idx] as Vec2)?.x ?? 0, y: Number.isFinite(n) ? n : 0 };
                                  } else {
                                    arr[idx] = { w: (arr[idx] as Size)?.w ?? 0, h: Number.isFinite(n) ? n : 0 };
                                  }
                                  updateAnimation({ values: arr });
                                }}
                                disabled={!enabled}
                              />
                            </td>
                          </>
                        ) : isBackgroundColor ? (
                          <td className="px-1 py-1">
                            <Input
                              type="color"
                              className="h-6 w-full cursor-pointer"
                              value={typeof val === 'string' ? val : '#ffffff'}
                              onChange={(e) => {
                                const arr = [...values];
                                arr[idx] = e.target.value;
                                updateAnimation({ values: arr });
                              }}
                              disabled={!enabled}
                            />
                          </td>
                        ) : (
                          <td className="px-1 py-1">
                            <div className="flex items-center gap-1">
                              <Input
                                type="number"
                                step="1"
                                className="h-6 text-xs px-1.5 w-full [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                                value={isOpacity
                                  ? String(Math.round((typeof val === 'number' ? val : 1) * 100))
                                  : (Number.isFinite(Number(val)) ? String(Math.round(Number(val))) : '')}
                                onChange={(e) => {
                                  const arr = [...values];
                                  const n = Number(e.target.value);
                                  if (isOpacity) {
                                    const p = Math.max(0, Math.min(100, Math.round(n)));
                                    arr[idx] = Math.round(p) / 100;
                                  } else {
                                    arr[idx] = Number.isFinite(n) ? n : 0;
                                  }
                                  updateAnimation({ values: arr });
                                }}
                                disabled={!enabled}
                              />
                              {isOpacity && <span className="text-muted-foreground">%</span>}
                            </div>
                          </td>
                        )}
                        {useCustomKeyTimes && (
                          <td className="px-1 py-1">
                            <Popover>
                              <PopoverTrigger asChild>
                                <button
                                  type="button"
                                  disabled={!enabled || idx === 0}
                                  className={`px-1.5 py-0.5 text-[10px] font-mono rounded transition-colors ${idx === 0
                                    ? 'bg-muted text-muted-foreground cursor-default'
                                    : 'bg-primary/10 text-primary hover:bg-primary/20 cursor-pointer'
                                    }`}
                                >
                                  {displayTime}%
                                </button>
                              </PopoverTrigger>
                              <PopoverContent className="w-52 p-3" align="center" side="left">
                                <div className="space-y-3">
                                  <div className="flex items-center justify-between">
                                    <Label className="text-xs font-medium">关键帧时间</Label>
                                    <div className="flex items-center gap-0.5">
                                      <input
                                        type="number"
                                        step="1"
                                        min={minTime}
                                        max={maxTime}
                                        className="w-10 h-6 text-center text-sm font-mono bg-muted/50 rounded border border-border/50 focus:border-primary/50 focus:outline-none [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                                        value={displayTime}
                                        onChange={(e) => {
                                          const newKeyTimes = [...keyTimes];
                                          while (newKeyTimes.length < values.length) {
                                            const i = newKeyTimes.length;
                                            newKeyTimes.push(values.length > 1 ? i / (values.length - 1) : 0);
                                          }
                                          const n = Number(e.target.value);
                                          const clamped = Math.max(minTime, Math.min(maxTime, n));
                                          newKeyTimes[idx] = Number.isFinite(clamped) ? clamped / 100 : 0;
                                          updateAnimation({ keyTimes: newKeyTimes });
                                        }}
                                      />
                                      <span className="text-xs text-muted-foreground">%</span>
                                    </div>
                                  </div>
                                  <Slider
                                    value={[displayTime]}
                                    min={minTime}
                                    max={maxTime}
                                    step={1}
                                    onValueChange={(value) => {
                                      const newKeyTimes = [...keyTimes];
                                      while (newKeyTimes.length < values.length) {
                                        const i = newKeyTimes.length;
                                        newKeyTimes.push(values.length > 1 ? i / (values.length - 1) : 0);
                                      }
                                      newKeyTimes[idx] = value[0] / 100;
                                      updateAnimation({ keyTimes: newKeyTimes });
                                    }}
                                    className="w-full"
                                  />
                                  <p className="text-[10px] text-muted-foreground">
                                    Range: {minTime}% – {maxTime}%
                                  </p>
                                </div>
                              </PopoverContent>
                            </Popover>
                          </td>
                        )}
                        <td className="px-1 py-1">
                          <Button
                            type="button"
                            size="icon"
                            variant="ghost"
                            className="h-5 w-5"
                            onClick={() => {
                              const newValues = [...values];
                              newValues.splice(idx, 1);
                              if (useCustomKeyTimes) {
                                const newKeyTimes = [...keyTimes];
                                newKeyTimes.splice(idx, 1);
                                updateAnimation({ values: newValues, keyTimes: newKeyTimes });
                              } else {
                                updateAnimation({ values: newValues });
                              }
                            }}
                            disabled={!enabled}
                          >
                            <X className="h-3 w-3" />
                          </Button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="text-xs text-muted-foreground py-2">暂无关键帧，点击“+ 添加”创建。</div>
          )}
        </div>
        <div className="grid grid-cols-2 gap-2">
          {enabled && values.length > 0 && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => {
                const textValues = values.map(val => {
                  if (typeof val === 'string') {
                    return val;
                  } else if (typeof val === 'number') {
                    return keyPath === 'opacity' ? Math.round(val * 100).toString() : Math.round(val).toString();
                  } else if (typeof val === 'string' || Array.isArray(val)) {
                    return '';
                  } else if (typeof val === 'object' && val && 'x' in val) {
                    return `${Math.round(val.x)}, ${Math.round(val.y)}`;
                  } else if (typeof val === 'object' && val && 'w' in val) {
                    return `${Math.round(val.w)}, ${Math.round(val.h)}`;
                  }
                  return '';
                }).join('\n');

                const blob = new Blob([textValues], { type: 'text/plain' });
                const url = URL.createObjectURL(blob);
                const a = document.createElement('a');
                a.href = url;
                a.download = `animation-values-${keyPath}.txt`;
                document.body.appendChild(a);
                a.click();
                document.body.removeChild(a);
                URL.revokeObjectURL(url);
              }}
              disabled={!enabled}
              className="gap-2"
            >
              <Download className="w-4 h-4" />
              导出
            </Button>
          )}
          <Button
            type="button"
            size="sm"
            variant="destructive"
            onClick={() => {
              const animations = [...(selectedBase?.animations || [])];
              animations.splice(index, 1);
              updateLayer(selectedBase?.id, { animations });
            }}
          >
            删除
          </Button>
        </div>
      </AccordionContent>
    </div>
  );
}