"use client";

import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { Slider } from "@/components/ui/slider";
import { useEditor } from "../editor-context";
import { useEffect, useMemo, useState } from "react";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { SquareSlash, Box, Layers, Palette, Type, Image as ImageIcon, Play, PanelTop, PanelRight, Video, Smartphone, TabletSmartphone, Blend, Cog, Filter, Droplets } from "lucide-react";
import type { VariantId } from "@/lib/dual-size-export";
import { cn } from "@/lib/utils";
import { useLocalStorage } from "@/hooks/use-local-storage";
import { round2, fmt2, fmt0, type TabId } from "./types";
import { GeometryTab } from "./tabs/GeometryTab";
import { CompositingTab } from "./tabs/CompositingTab";
import { ContentTab } from "./tabs/ContentTab";
import { TextTab } from "./tabs/TextTab";
import { GradientTab } from "./tabs/GradientTab";
import { ImageTab } from "./tabs/ImageTab";
import { VideoTab } from "./tabs/VideoTab";
import { AnimationsTab } from "./tabs/AnimationsTab";
import { GyroTab } from "./tabs/GyroTab";
import { EmitterTab } from "./tabs/EmitterTab";
import { ReplicatorTab } from "./tabs/ReplicatorTab";
import { FiltersTab } from "./tabs/FiltersTab";
import { EffectsSection } from "./tabs/EffectsTab";
import { findById } from "@/lib/editor/layer-utils";
import { useTimeline } from "@/context/TimelineContext";

export function Inspector() {
  const { doc, setDoc, updateLayer, updateLayerTransient, updateLayerBase, replaceImageForLayer, setIpadImageForLayer, setVariantImageForLayer, removeVariantImageForLayer, addEmitterCellImage, animatedLayers, selectLayer, runDepthScene, depthRunning, depthStatus, activeVariant, setActiveVariant } = useEditor();
  const { isPlaying } = useTimeline();
  const [sidebarPosition, setSidebarPosition] = useLocalStorage<'left' | 'top' | 'right'>('caplay_inspector_tab_position', 'left');
  // 设备尺寸 dock（手机 / iPad 竖屏 / iPad 横屏 / Duo 外屏 / Duo 内屏）：
  // 点检查器顶上左边那个按钮（左侧边栏），dock 竖排显示在检查器左边
  // 图标列里（用户 2026-12-23 红圈按钮、橙色区域）；再点一次收起。
  // 画布下边横排 dock 已移除（用户 2026-12-23 定），尺寸切换只走这里，
  // 所以 dock 打开就显示，不再要求选中图层，免得没入口。
  const [deviceDockOpen, setDeviceDockOpen] = useLocalStorage<boolean>('caplay_inspector_device_dock', false);
  const [uiDensity] = useLocalStorage<'default' | 'compact'>("caplay_settings_ui_density", 'compact');
  const isCompact = uiDensity === 'compact';


  const key = doc?.activeCA ?? 'floating';
  const current = doc?.docs?.[key];
  const isRootSelected = current?.selectedId === '__root__';
  const selectedBase = current ? (isRootSelected ? undefined : findById(current.layers, current.selectedId)) : undefined;

  const selectedAnimated = useMemo(() => {
    if (!isPlaying || !animatedLayers.length || !current?.selectedId) return null;
    return findById(animatedLayers, current.selectedId);
  }, [isPlaying, animatedLayers, current?.selectedId]);

  const [inputs, setInputs] = useState<Record<string, string>>({});
  const selKey = selectedBase ? selectedBase.id : "__none__";

  useEffect(() => {
    setInputs({});
  }, [selKey]);

  const getBuf = (key: string, fallback: string): string => {
    const bufKey = `${selKey}:${key}`;
    return inputs[bufKey] !== undefined ? inputs[bufKey] : fallback;
  };

  const setBuf = (key: string, val: string) => {
    const bufKey = `${selKey}:${key}`;
    setInputs((prev) => ({ ...prev, [bufKey]: val }));
  };

  const clearBuf = (key: string) => {
    const bufKey = `${selKey}:${key}`;
    setInputs((prev) => {
      const next = { ...prev } as any;
      delete next[bufKey];
      return next;
    });
  };

  const selected = (() => {
    if (!current || !selectedBase) return selectedBase;

    if (selectedAnimated) return selectedAnimated;

    const state = current.activeState;
    if (!state || state === '基础状态') return selectedBase;
    const eff: any = structuredClone(selectedBase);
    const ovs = (current.stateOverrides || {})[state] || [];
    const me = ovs.filter(o => o.targetId === eff.id);
    for (const o of me) {
      const kp = (o.keyPath || '').toLowerCase();
      const v = o.value as number | string;
      if (kp === 'position.x' && typeof v === 'number') eff.position.x = v;
      else if (kp === 'position.y' && typeof v === 'number') eff.position.y = v;
      else if (kp === 'zposition' && typeof v === 'number') eff.zPosition = v;
      else if (kp === 'bounds.size.width' && typeof v === 'number') eff.size.w = v;
      else if (kp === 'bounds.size.height' && typeof v === 'number') eff.size.h = v;
      else if (kp === 'transform.scale.xy' && typeof v === 'number') eff.scale = v;
      else if (kp === 'transform.rotation.z' && typeof v === 'number') eff.rotation = v as number;
      else if (kp === 'transform.rotation.x' && typeof v === 'number') eff.rotationX = v as number;
      else if (kp === 'transform.rotation.y' && typeof v === 'number') eff.rotationY = v as number;
      else if (kp === 'opacity' && typeof v === 'number') eff.opacity = v as number;
      else if (kp === 'cornerradius' && typeof v === 'number') eff.cornerRadius = v as number;
      else if (kp === 'backgroundcolor' && typeof v === 'string') eff.backgroundColor = v;
    }
    return eff;
  })();

  // 关键帧动画不再禁用位置/旋转输入：改数值时整条动画路径跟着平移（见 GeometryTab）。
  // 这里只算两件事：①发射器图层的 X/Y 旋转本来就不可调（保持禁用）；
  // ②这层有没有位置/旋转关键帧动画（给检查器显示提示用）。
  // 注意 animations 是数组：旧代码把它当单个对象读，enabled/keyPath 永远读不到，
  // 所以关键帧禁用其实从来没生效过，提示却一直在误报。
  const {
    disableRotX,
    disableRotY,
    disableRotZ,
    hasKeyframeAnim,
  } = useMemo(() => {
    const raw: any = (selectedBase as any)?.animations;
    const anims: any[] = Array.isArray(raw) ? raw : (raw && typeof raw === 'object' ? [raw] : []);
    const hasValues = (a: any) => !!a?.enabled && Array.isArray(a.values) && a.values.length > 0;
    const on = (kp: string) => anims.some((a) => hasValues(a) && (a.keyPath === kp || (kp === 'position.x' && a.keyPath === 'position') || (kp === 'position.y' && a.keyPath === 'position')));
    const isEmitter = selectedBase?.type === 'emitter';
    const hasKeyframeAnim = ['position', 'position.x', 'position.y', 'zPosition', 'transform.rotation.x', 'transform.rotation.y', 'transform.rotation.z'].some((kp) => on(kp));
    return {
      disableRotX: !!isEmitter,
      disableRotY: !!isEmitter,
      disableRotZ: false,
      hasKeyframeAnim,
    };
  }, [selectedBase]);

  const [activeTab, setActiveTab] = useState<TabId>('geometry');

  const tabs = useMemo(() => {
    let baseTabs = [
      { id: 'geometry' as TabId, icon: Box, label: '几何' },
      { id: 'compositing' as TabId, icon: Layers, label: '合成' },
      { id: 'content' as TabId, icon: Palette, label: '内容' },
      { id: 'effects' as TabId, icon: Droplets, label: '特效' },
    ];
    if (selected?.type === 'text') {
      baseTabs.push({ id: 'text' as TabId, icon: Type, label: '文字' });
    }
    if (selected?.type === 'gradient') {
      baseTabs.push({ id: 'gradient' as TabId, icon: Blend, label: '渐变' });
    }
    if (selected?.type === 'image') {
      baseTabs.push({ id: 'image' as TabId, icon: ImageIcon, label: '图片' });
    }
    if (selected?.type === 'video') {
      baseTabs.push({ id: 'video' as TabId, icon: Video, label: '视频' });
    }
    if (selected?.type !== 'video') {
      baseTabs.push({ id: 'animations' as TabId, icon: Play, label: '动画' });
    }
    if (doc?.meta.gyroEnabled || (selectedBase as any)?.depthSettings) {
      baseTabs.push({ id: 'gyro' as TabId, icon: Smartphone, label: '陀螺仪（视差）' });
    }
    if (selected?.type === 'emitter') {
      baseTabs = [
        { id: 'geometry' as TabId, icon: Box, label: '几何' },
        { id: 'compositing' as TabId, icon: Layers, label: '合成' },
        { id: 'effects' as TabId, icon: Droplets, label: '特效' },
        { id: 'emitter' as TabId, icon: Cog, label: '发射器' },
      ]
    }
    if (selected?.type === 'replicator') {
      baseTabs = [
        { id: 'geometry' as TabId, icon: Box, label: '几何' },
        { id: 'compositing' as TabId, icon: Layers, label: '合成' },
        { id: 'effects' as TabId, icon: Droplets, label: '特效' },
        { id: 'replicator' as TabId, icon: Cog, label: '复制器' },
        { id: 'animations' as TabId, icon: Play, label: '动画' },
      ]
    }
    if (selected?.type !== 'transform') {
      baseTabs.push({ id: 'filters' as TabId, icon: Filter, label: '滤镜' });
    }
    return baseTabs;
  }, [selected?.type, selectedBase, doc?.meta.gyroEnabled]);

  useEffect(() => {
    if (activeTab === 'gyro' && !doc?.meta.gyroEnabled && !(selectedBase as any)?.depthSettings) {
      setActiveTab('geometry');
    } else if (selected?.type === 'text' && (['gradient', 'image', 'video', 'emitter'].includes(activeTab))) {
      setActiveTab('text');
    } else if (selected?.type === 'gradient' && (['text', 'image', 'video', 'emitter'].includes(activeTab))) {
      setActiveTab('gradient');
    } else if (selected?.type === 'image' && (['text', 'gradient', 'video', 'emitter'].includes(activeTab))) {
      setActiveTab('image');
    } else if (selected?.type === 'video' && (['animations', 'text', 'gradient', 'image', 'emitter', 'replicator'].includes(activeTab))) {
      setActiveTab('video');
    } else if (!['text', 'emitter', 'replicator', 'gradient', 'image', 'video', 'transform'].includes(selected?.type) && ['text', 'gradient', 'image', 'video', 'emitter', 'replicator', 'gyro'].includes(activeTab)) {
      setActiveTab('geometry');
    } else if (selected?.type === 'emitter' && (['animations', 'text', 'gradient', 'image', 'video', 'content', 'replicator', 'gyro'].includes(activeTab))) {
      setActiveTab('emitter');
    } else if (selected?.type === 'replicator' && (['text', 'gradient', 'image', 'video', 'content', 'emitter', 'gyro'].includes(activeTab))) {
      setActiveTab('replicator');
    } else if (selected?.type === 'transform' && (['text', 'gradient', 'image', 'video', 'emitter', 'replicator', 'filters'].includes(activeTab))) {
      setActiveTab('gyro');
    }
  }, [selected?.type, activeTab, doc?.meta.gyroEnabled, selectedBase]);

  // 陀螺仪幅度（V1.5：三处共用——项目面板、图层面板、空状态）：读/写当前 doc 的视差组。
  // 读：从 wallpaperParallaxGroups 里找 BACKGROUND / FLOATING 对应轴的条目，取 |mapMaxTo|，找不到用默认值（背景 20 / 前景 50）。
  const gyroGroups = current?.wallpaperParallaxGroups ?? [];
  const gyroAmp = (layerName: string, axis: 'x' | 'y', fallback: number): number => {
    const d = gyroGroups.find((g) => g.layerName === layerName && g.axis === axis);
    return d ? Math.abs(d.mapMaxTo) : fallback;
  };
  const bgAmpX = gyroAmp('BACKGROUND', 'x', 20);
  const bgAmpY = gyroAmp('BACKGROUND', 'y', 20);
  const fgAmpX = gyroAmp('FLOATING', 'x', 50);
  const fgAmpY = gyroAmp('FLOATING', 'y', 50);
  // 写：mapMaxTo=+v、mapMinTo=-v；没有这条就新建一条，其他条不动。
  const setGyroAmp = (layerName: string, axis: 'x' | 'y', title: string, view: string, v: number) => {
    setDoc((prev: any) => {
      if (!prev) return prev;
      const k = prev.activeCA;
      const list = [...(prev.docs[k].wallpaperParallaxGroups || [])];
      const idx = list.findIndex((d: any) => d.layerName === layerName && d.axis === axis);
      const keyPath = axis === 'x' ? 'position.x' : 'position.y';
      if (idx >= 0) {
        list[idx] = { ...list[idx], mapMaxTo: v, mapMinTo: -v };
      } else {
        list.push({ axis, image: 'null', keyPath, layerName, mapMaxTo: v, mapMinTo: -v, title, view });
      }
      return {
        ...prev,
        docs: {
          ...prev.docs,
          [k]: { ...prev.docs[k], wallpaperParallaxGroups: list },
        },
      };
    });
  };

  // 深景调参：选中深景层时出滑杆，松手按新参数重新切层（深度图存好了，不重跑模型）。
  const depthSettings = (selectedBase as any)?.depthSettings;
  const [depthDraft, setDepthDraft] = useState<any>(null);
  const depthVal = { ...(depthSettings || {}), ...(depthDraft || {}) };
  const depthSection = depthSettings ? (
    <div className="space-y-2">
      <div className="text-sm font-semibold">深景</div>
      {([
        ["layers", "层数", 2, 5, 1],
        ["nearAmp", "近景幅度", 0, 30, 1],
        ["midAmp", "中景幅度", 0, 30, 1],
        ["farAmp", "远景幅度", 0, 30, 1],
        ["cut", "切层位置", -20, 20, 1],
        ["edge", "边缘软硬", 0, 20, 1],
        ["stretch", "深度拉伸", 0.5, 2, 0.05],
        ["fgPos", "前景位置（靠上↔靠下）", -50, 50, 5],
      ] as const).map(([k, label, min, max, step]) => (
        <div key={k} className="space-y-0.5">
          <div className="flex items-center justify-between">
            <Label className="text-[11px]">{label}</Label>
            <span className="text-[11px] text-muted-foreground">{depthVal[k]}</span>
          </div>
          <Slider value={[depthVal[k] ?? min]} min={min} max={max} step={step}
            onValueChange={(v) => setDepthDraft((d: any) => ({ ...(d || {}), [k]: v[0] }))}
            onValueCommit={(v) => { const next = { ...depthVal, [k]: v[0] }; setDepthDraft(null); runDepthScene(next); }}
            className="w-full" />
        </div>
      ))}
      <Button size="sm" className="w-full h-7 text-[12px]" disabled={depthRunning}
        onClick={() => runDepthScene(depthVal)}>
        {depthRunning ? (depthStatus || "生成中…") : "重新生成深景"}
      </Button>
      {(selectedBase as any)?.depthRecovered && (
        <p className="text-[10px] text-muted-foreground">这组参数是导入旧包时按视差表反推的：幅度是包里的，切层/边缘/拉伸是默认值、不是原值。旧包没带原图时重新生成要先选原图。</p>
      )}
      <p className="text-[10px] text-muted-foreground">幅度只影响编辑器里的预览：分层深景装到真机后，倾斜幅度由系统深景自己定，滑杆调的数值不进包、改不了真机幅度，预览和真机幅度对不上是正常的。层数、切层位置、边缘软硬、深度拉伸照常生效。</p>
    </div>
  ) : null;

  const gyroSection = doc?.meta.gyroEnabled ? (
    <div className="space-y-3">
      <div className="text-sm font-semibold">陀螺仪幅度</div>
      <p className="text-xs text-muted-foreground">拖动滑块调整背景与前景跟随设备倾斜移动的幅度（像素）。</p>
      <div className="space-y-1.5">
        <div className="flex items-center justify-between">
          <Label>背景左右</Label>
          <span className="text-xs text-muted-foreground">{bgAmpX}</span>
        </div>
        <Slider value={[bgAmpX]} min={0} max={60} step={1}
          onValueChange={(v) => setGyroAmp('BACKGROUND', 'x', 'Background', 'Background', v[0])}
          className="w-full" />
      </div>
      <div className="space-y-1.5">
        <div className="flex items-center justify-between">
          <Label>背景上下</Label>
          <span className="text-xs text-muted-foreground">{bgAmpY}</span>
        </div>
        <Slider value={[bgAmpY]} min={0} max={60} step={1}
          onValueChange={(v) => setGyroAmp('BACKGROUND', 'y', 'Background', 'Background', v[0])}
          className="w-full" />
      </div>
      <div className="space-y-1.5">
        <div className="flex items-center justify-between">
          <Label>前景左右</Label>
          <span className="text-xs text-muted-foreground">{fgAmpX}</span>
        </div>
        <Slider value={[fgAmpX]} min={0} max={100} step={1}
          onValueChange={(v) => setGyroAmp('FLOATING', 'x', 'Floating', 'Floating', v[0])}
          className="w-full" />
      </div>
      <div className="space-y-1.5">
        <div className="flex items-center justify-between">
          <Label>前景上下</Label>
          <span className="text-xs text-muted-foreground">{fgAmpY}</span>
        </div>
        <Slider value={[fgAmpY]} min={0} max={100} step={1}
          onValueChange={(v) => setGyroAmp('FLOATING', 'y', 'Floating', 'Floating', v[0])}
          className="w-full" />
      </div>
    </div>
  ) : null;

  const deviceDockVisible = deviceDockOpen && sidebarPosition === 'left';
  // 从检查器 dock 切尺寸：先喊画布一声走它那套转屏动画；画布不在
  // （手机竖屏检查器全屏时画布没挂）就直接切，不会点了没反应。
  const switchVariant = (id: VariantId) => {
    const detail: { id: VariantId; handled: boolean } = { id, handled: false };
    window.dispatchEvent(new CustomEvent("caplay:variant-switch", { detail }));
    if (!detail.handled) setActiveVariant(id);
  };
  // 设备切换只用图标不要字（哥哥 2026-12-24 定）：五种设备画五种形状，
  // 手机窄高、iPad 竖宽一点、iPad 横躺下、Duo 外屏带折痕、Duo 内屏
  // 展开两半；名字只留 aria-label 和长按提示，点按面积不缩小。
  const deviceDockItems: { id: VariantId; label: string }[] = [
    { id: 'phone', label: '手机' },
    { id: 'ipadPortrait', label: 'iPad 竖屏' },
    { id: 'ipadLandscape', label: 'iPad 横屏' },
    { id: 'duoOuter', label: 'Duo 外屏' },
    { id: 'duoInner', label: 'Duo 内屏' },
  ];
  const deviceIcon = (id: VariantId) => {
    const common = {
      fill: 'none', stroke: 'currentColor', strokeWidth: 1.8,
      strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const,
      viewBox: '0 0 24 24', className: 'h-5 w-5 shrink-0', 'aria-hidden': true,
    };
    switch (id) {
      case 'phone':
        return (<svg {...common}><rect x="7" y="2.5" width="10" height="19" rx="2" /><line x1="10.5" y1="18.5" x2="13.5" y2="18.5" /></svg>);
      case 'ipadPortrait':
        return (<svg {...common}><rect x="4.5" y="2.5" width="15" height="19" rx="2" /><line x1="10.5" y1="18.5" x2="13.5" y2="18.5" /></svg>);
      case 'ipadLandscape':
        return (<svg {...common}><rect x="2.5" y="4.5" width="19" height="15" rx="2" /><line x1="18.5" y1="10.5" x2="18.5" y2="13.5" /></svg>);
      case 'duoOuter':
        return (<svg {...common}><rect x="6" y="2.5" width="12" height="19" rx="2" /><line x1="12" y1="2.5" x2="12" y2="21.5" strokeDasharray="2.5 2.5" /></svg>);
      case 'duoInner':
        return (<svg {...common}><rect x="2.5" y="4" width="8.5" height="16" rx="1.5" /><rect x="13" y="4" width="8.5" height="16" rx="1.5" /></svg>);
    }
  };

  // 底部横排 dock 已移除，尺寸切换只走这里：按钮和竖列抽出来，
  // 选中图层/根图层/没选中三套检查器界面共用，哪种情况都有入口。
  const deviceDockToggle = (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          data-device-dock-toggle
          aria-pressed={deviceDockVisible}
          aria-label="设备尺寸"
          className={cn("h-6 w-6", sidebarPosition === 'left' && "bg-accent", deviceDockVisible && "text-green-600 dark:text-green-500")}
          onClick={() => {
            if (sidebarPosition !== 'left') {
              setSidebarPosition('left');
              setDeviceDockOpen(true);
            } else {
              setDeviceDockOpen(!deviceDockOpen);
            }
          }}
        >
          <TabletSmartphone className="h-3.5 w-3.5" />
        </Button>
      </TooltipTrigger>
      <TooltipContent>{deviceDockVisible ? '收起设备尺寸' : '设备尺寸（手机 / iPad / Duo）'}</TooltipContent>
    </Tooltip>
  );
  const deviceDockColumn = deviceDockVisible ? (
    <div data-inspector-device-dock className="flex shrink-0 flex-col items-center gap-1">
      {deviceDockItems.map((item) => {
        const label = item.label;
        return (
          <Tooltip key={item.id}>
            <TooltipTrigger asChild>
              <button
                type="button"
                data-device-dock-item={item.id}
                onClick={() => switchVariant(item.id)}
                aria-label={label}
                aria-pressed={activeVariant === item.id}
                className={cn(
                  "caplay-pill flex min-h-[44px] w-9 shrink-0 items-center justify-center px-0 py-1",
                  activeVariant === item.id
                    ? "bg-accent text-green-600 shadow-sm dark:text-green-500"
                    : "text-muted-foreground hover:text-foreground"
                )}
              >
                {deviceIcon(item.id)}
              </button>
            </TooltipTrigger>
            <TooltipContent side="right">{label}</TooltipContent>
          </Tooltip>
        );
      })}
    </div>
  ) : null;

  if (isRootSelected) {
    const widthVal = doc?.meta.width ?? 0;
    const heightVal = doc?.meta.height ?? 0;
    const gf = (doc?.meta as any)?.geometryFlipped ?? 0;
    return (
      <Card className="caplay-glass h-full w-full min-w-0 max-w-full flex flex-col overflow-hidden p-0 gap-0" data-tour-id="inspector">
        <div className={cn("px-3 py-2 border-b shrink-0 flex items-center justify-between", isCompact && "py-1 px-2")}>
          <div className="font-medium">检查器</div>
          {deviceDockToggle}
        </div>

        <div className="flex-1 flex overflow-hidden">
        {deviceDockVisible && (
          <div className="flex w-11 shrink-0 flex-col items-center border-r p-1.5 overflow-y-auto">{deviceDockColumn}</div>
        )}
        <div
          className="flex-1 overflow-y-auto px-4 py-3"
          onClick={(e) => {
            if (e.target === e.currentTarget) selectLayer(null);
          }}
        >
          <div className="grid grid-cols-2 gap-1.5">
            <div className="space-y-1">
              <Label htmlFor="root-w">宽度</Label>
              <Input id="root-w" type="number" step="1" value={String(widthVal)}
                onChange={(e) => {
                  const n = Number(e.target.value);
                  if (!Number.isFinite(n)) return;
                  setDoc((prev) => prev ? ({ ...prev, meta: { ...prev.meta, width: Math.max(0, Math.round(n)) } }) : prev);
                }} />
            </div>
            <div className="space-y-1">
              <Label htmlFor="root-h">高度</Label>
              <Input id="root-h" type="number" step="1" value={String(heightVal)}
                onChange={(e) => {
                  const n = Number(e.target.value);
                  if (!Number.isFinite(n)) return;
                  setDoc((prev) => prev ? ({ ...prev, meta: { ...prev.meta, height: Math.max(0, Math.round(n)) } }) : prev);
                }} />
            </div>
            <div className="space-y-1 col-span-2">
              <Label>翻转几何</Label>
              <div className="flex items-center gap-2 h-8">
                <Switch checked={gf === 1}
                  onCheckedChange={(checked) => setDoc((prev) => prev ? ({ ...prev, meta: { ...prev.meta, geometryFlipped: checked ? 1 : 0 } }) : prev)} />
                <span className="text-xs text-muted-foreground">开启后，原点在左上角，Y 向下增大。</span>
              </div>
            </div>
          </div>
          <div className="mt-4">
            <div className="text-sm font-semibold mb-2">特效</div>
            <EffectsSection />
          </div>
        </div>
        </div>
      </Card>
    );
  }

  if (!selected) {
    return (
      <Card className="caplay-glass h-full w-full min-w-0 max-w-full flex flex-col overflow-hidden p-0 gap-0" data-tour-id="inspector">
        <div className={cn("px-3 py-2 border-b shrink-0 flex items-center justify-between", isCompact && "py-1 px-2")}>
          <div className="font-medium">检查器</div>
          {deviceDockToggle}
        </div>

        <div className="flex-1 flex overflow-hidden">
        {deviceDockVisible && (
          <div className="flex w-11 shrink-0 flex-col items-center border-r p-1.5 overflow-y-auto">{deviceDockColumn}</div>
        )}
        <div className="flex-1 flex flex-col overflow-y-auto px-4 py-3">
          <div className="mt-2">
            <div className="text-sm font-semibold mb-2">特效</div>
            <EffectsSection />
          </div>
          <div className="flex-1 flex items-center justify-center">
            <div className="flex flex-col items-center text-center text-muted-foreground">
              <SquareSlash className="h-12 w-12 mb-2" />
              <div className="text-[13px]">选择一个图层来编辑它的属性。</div>
            </div>
          </div>
        </div>
        </div>
      </Card>
    );
  }

  const tabProps = {
    selected,
    selectedBase: selectedBase!,
    updateLayer,
    updateLayerTransient,
    getBuf,
    setBuf,
    clearBuf,
    round2,
    fmt2,
    fmt0,
  };

  return (
    <Card className="caplay-glass h-full w-full min-w-0 max-w-full flex flex-col overflow-hidden p-0 gap-0" data-tour-id="inspector">
      <div className={cn("px-3 py-2 border-b shrink-0 flex items-center justify-between", isCompact && "py-1 px-2")}>
        <div className="flex flex-1 items-center gap-1.5 min-w-0 overflow-hidden">
          <div className="font-medium shrink-0">检查器</div>
          {isCompact && (
            <div className="inspector-tab-row min-w-0 flex-1 items-center gap-1 border-l pl-2">
              {tabs.map((tab) => {
                const Icon = tab.icon;
                return (
                  <Tooltip key={tab.id}>
                    <TooltipTrigger asChild>
                      <button
                        onClick={() => setActiveTab(tab.id)}
                        className={cn(
                          "caplay-pill inspector-tab-pill flex items-center gap-1 shrink-0",
                          activeTab === tab.id
                            ? "text-accent bg-accent/10"
                            : "hover:bg-accent/5"
                        )}
                      >
                        <Icon className="h-3.5 w-3.5 shrink-0" />
                        <span className="whitespace-nowrap">{tab.label}</span>
                      </button>
                    </TooltipTrigger>
                    <TooltipContent side="bottom" className="text-[10px] p-1 px-2">
                      {tab.label}
                    </TooltipContent>
                  </Tooltip>
                );
              })}
            </div>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {selectedBase && !isCompact && (
            <Button
              variant="ghost"
              size="sm"
              className="h-6 px-2 text-xs"
              onClick={() => selectLayer(null)}
              title="取消选择当前图层"
            >
              取消选择
            </Button>
          )}
          {deviceDockToggle}
          {!isCompact && (
            <>
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    variant="ghost"
                    size="icon"
                    className={cn("h-6 w-6", sidebarPosition === 'top' && "bg-accent")}
                    onClick={() => { setSidebarPosition('top'); setDeviceDockOpen(false); }}
                  >
                    <PanelTop className="h-3.5 w-3.5" />
                  </Button>
                </TooltipTrigger>
                <TooltipContent>顶部边栏</TooltipContent>
              </Tooltip>
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    variant="ghost"
                    size="icon"
                    className={cn("h-6 w-6", sidebarPosition === 'right' && "bg-accent")}
                    onClick={() => { setSidebarPosition('right'); setDeviceDockOpen(false); }}
                  >
                    <PanelRight className="h-3.5 w-3.5" />
                  </Button>
                </TooltipTrigger>
                <TooltipContent>右侧边栏</TooltipContent>
              </Tooltip>
            </>
          )}
        </div>
      </div>
      <div className={cn("flex-1 flex overflow-hidden", (sidebarPosition === 'top' && !isCompact) ? "flex-col" : "flex-row")}>
        {sidebarPosition !== 'right' && !isCompact && (

          <div className={cn(
            "flex gap-2 shrink-0",
            sidebarPosition === 'left' ? "w-11 min-h-0 border-r flex-col items-center p-1.5 gap-1.5 overflow-hidden" : "inspector-tab-row h-9 border-b flex-row justify-start items-center py-1 px-1.5 gap-1.5"
          )}>
            <div className={sidebarPosition === 'left' ? "flex min-h-0 flex-1 flex-col items-center gap-1.5 overflow-y-auto overflow-x-hidden" : "flex flex-row items-center gap-1.5"}>
            {tabs.map((tab) => {
              const Icon = tab.icon;
              const iconOnly = sidebarPosition === 'left';
              return (
                <Tooltip key={tab.id}>
                  <TooltipTrigger asChild>
                    <button
                      onClick={() => setActiveTab(tab.id)}
                      aria-label={tab.label}
                      className={cn(
                        "caplay-pill flex items-center text-xs",
                        sidebarPosition === 'top' ? "inspector-tab-pill shrink-0 gap-1 justify-start" : "w-8 h-8 px-0 justify-center",
                        activeTab === tab.id
                          ? "text-green-600 dark:text-green-500"
                          : "hover:bg-accent/50"
                      )}
                    >
                      <Icon className={cn(iconOnly ? "h-4 w-4" : "h-3.5 w-3.5", "shrink-0")} />
                      {!iconOnly && <span className="whitespace-nowrap">{tab.label}</span>}
                    </button>
                  </TooltipTrigger>
                  <TooltipContent side={sidebarPosition === 'left' ? "right" : "bottom"}>
                    {tab.label}
                  </TooltipContent>
                </Tooltip>
              );
            })}
            </div>
            {/* 设备尺寸 dock：点顶上左边按钮打开，竖排在这一列（橙色区域），
                页签图标照旧在上面；再点顶上按钮收起。 */}
            {deviceDockVisible && (
              <>
                <div className="w-6 shrink-0 border-t border-border/70" />
                {deviceDockColumn}
              </>
            )}
          </div>
        )}

        {isCompact && deviceDockVisible && (
          <div className="flex w-11 shrink-0 flex-col items-center border-r p-1.5 overflow-y-auto">{deviceDockColumn}</div>
        )}
        <div className="flex-1 overflow-y-auto px-4 py-3">
          <div className="text-sm font-bold mb-3">{tabs.find((tab) => tab.id === activeTab)?.label ?? activeTab}</div>
          {activeTab === 'geometry' && (
            <GeometryTab
              {...tabProps}
              disableRotX={disableRotX}
              disableRotY={disableRotY}
              disableRotZ={disableRotZ}
              hasKeyframeAnim={hasKeyframeAnim}
              activeState={current?.activeState}
            />
          )}

          {activeTab === 'compositing' && (
            <CompositingTab {...tabProps} setActiveTab={setActiveTab} activeState={current?.activeState} />
          )}

          {activeTab === 'content' && (
            <ContentTab {...tabProps} setActiveTab={setActiveTab} activeState={current?.activeState} />
          )}

          {activeTab === 'text' && selected.type === "text" && (
            <TextTab {...tabProps} activeState={current?.activeState} />
          )}

          {activeTab === 'gradient' && selected.type === "gradient" && (
            <GradientTab {...tabProps} />
          )}

          {activeTab === 'image' && selected.type === "image" && (
            <ImageTab
              selected={selected}
              updateLayer={updateLayer}
              updateLayerBase={updateLayerBase}
              replaceImageForLayer={replaceImageForLayer}
              setIpadImageForLayer={setIpadImageForLayer}
              setVariantImageForLayer={setVariantImageForLayer}
              removeVariantImageForLayer={removeVariantImageForLayer}
              activeState={current?.activeState}
              canvasWidth={doc?.meta.width ?? 0}
              canvasHeight={doc?.meta.height ?? 0}
              geometryFlipped={doc?.meta.geometryFlipped ?? 0}
              isGyro={doc?.meta.gyroEnabled ?? false}
            />
          )}

          {activeTab === 'video' && selected.type === "video" && (
            <VideoTab {...tabProps} />
          )}

          {activeTab === 'emitter' && selected.type === "emitter" && (
            <EmitterTab
              {...tabProps}
              addEmitterCellImage={addEmitterCellImage}
              activeState={current?.activeState}
            />
          )}

          {activeTab === 'replicator' && selected.type === "replicator" && (
            <ReplicatorTab {...tabProps} />
          )}

          {activeTab === 'animations' && (
            <AnimationsTab {...tabProps} />
          )}

          {activeTab === 'effects' && (
            <EffectsSection />
          )}

          {activeTab === 'gyro' && depthSection && (
            <div className="mb-4">{depthSection}</div>
          )}

          {activeTab === 'gyro' && gyroSection && (
            <div className="mb-4">{gyroSection}</div>
          )}

          {activeTab === 'gyro' && (
            <GyroTab
              selected={selected}
              wallpaperParallaxGroups={current?.wallpaperParallaxGroups || []}
              setDoc={setDoc}
            />
          )}
          {activeTab === 'filters' && (
            <FiltersTab {...tabProps} />
          )}
        </div>

        {sidebarPosition === 'right' && !isCompact && (

          <div className="w-11 border-l flex flex-col items-center gap-1.5 p-1.5 shrink-0">
            {tabs.map((tab) => {
              const Icon = tab.icon;
              return (
                <Tooltip key={tab.id}>
                  <TooltipTrigger asChild>
                    <button
                      onClick={() => setActiveTab(tab.id)}
                      aria-label={tab.label}
                      className={cn(
                        "caplay-pill flex items-center justify-center w-8 h-8 px-0 text-xs",
                        activeTab === tab.id
                          ? "text-green-600 dark:text-green-500"
                          : "hover:bg-accent/50"
                      )}
                    >
                      <Icon className="h-4 w-4 shrink-0" />
                    </button>
                  </TooltipTrigger>
                  <TooltipContent side="left">
                    {tab.label}
                  </TooltipContent>
                </Tooltip>
              );
            })}
          </div>
        )}
      </div>
    </Card>
  );
}
