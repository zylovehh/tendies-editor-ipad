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
import { SquareSlash, Box, Layers, Palette, Type, Image as ImageIcon, Play, PanelLeft, PanelTop, PanelRight, Video, Smartphone, Blend, Cog, Filter, Droplets } from "lucide-react";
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
  const { doc, setDoc, updateLayer, updateLayerTransient, updateLayerBase, replaceImageForLayer, setIpadImageForLayer, setVariantImageForLayer, removeVariantImageForLayer, addEmitterCellImage, animatedLayers, selectLayer } = useEditor();
  const { isPlaying } = useTimeline();
  const [sidebarPosition, setSidebarPosition] = useLocalStorage<'left' | 'top' | 'right'>('caplay_inspector_tab_position', 'left');
  const [uiDensity] = useLocalStorage<'default' | 'compact'>("caplay_settings_ui_density", 'default');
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
    if (doc?.meta.gyroEnabled && selected?.type === 'transform') {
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
  }, [selected?.type, doc?.meta.gyroEnabled]);

  useEffect(() => {
    if (selected?.type === 'text' && (['gradient', 'image', 'video', 'emitter', 'gyro'].includes(activeTab))) {
      setActiveTab('text');
    } else if (selected?.type === 'gradient' && (['text', 'image', 'video', 'emitter', 'gyro'].includes(activeTab))) {
      setActiveTab('gradient');
    } else if (selected?.type === 'image' && (['text', 'gradient', 'video', 'emitter', 'gyro'].includes(activeTab))) {
      setActiveTab('image');
    } else if (selected?.type === 'video' && (['animations', 'text', 'gradient', 'image', 'emitter', 'replicator', 'gyro'].includes(activeTab))) {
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
  }, [selected?.type, activeTab]);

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

  if (isRootSelected) {
    const widthVal = doc?.meta.width ?? 0;
    const heightVal = doc?.meta.height ?? 0;
    const gf = (doc?.meta as any)?.geometryFlipped ?? 0;
    return (
      <Card className="caplay-glass h-full flex flex-col overflow-hidden p-0 gap-0" data-tour-id="inspector">
        <div className={cn("px-3 py-2 border-b shrink-0 flex items-center justify-between", isCompact && "py-1 px-2")}>
          <div className="font-medium">检查器</div>
        </div>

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
          {gyroSection && <div className="mt-4">{gyroSection}</div>}
        </div>
      </Card>
    );
  }

  if (!selected) {
    return (
      <Card className="caplay-glass h-full flex flex-col overflow-hidden p-0 gap-0" data-tour-id="inspector">
        <div className={cn("px-3 py-2 border-b shrink-0 flex items-center justify-between", isCompact && "py-1 px-2")}>
          <div className="font-medium">检查器</div>
        </div>

        <div className="flex-1 flex flex-col overflow-y-auto px-4 py-3">
          {gyroSection}
          <div className="mt-2">
            <div className="text-sm font-semibold mb-2">特效</div>
            <EffectsSection />
          </div>
          <div className="flex-1 flex items-center justify-center">
            <div className="flex flex-col items-center text-center text-muted-foreground">
              <SquareSlash className="h-20 w-20 mb-3" />
              <div className="text-m">选择一个图层来编辑它的属性。</div>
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
    <Card className="caplay-glass h-full flex flex-col overflow-hidden p-0 gap-0" data-tour-id="inspector">
      <div className={cn("px-3 py-2 border-b shrink-0 flex items-center justify-between", isCompact && "py-1 px-2")}>
        <div className="flex items-center gap-3 min-w-0">
          <div className="font-medium shrink-0">检查器</div>
          {isCompact && (
            <div className="flex items-center gap-0.5 border-l pl-2 overflow-x-auto no-scrollbar">
              {tabs.map((tab) => {
                const Icon = tab.icon;
                return (
                  <Tooltip key={tab.id}>
                    <TooltipTrigger asChild>
                      <button
                        onClick={() => setActiveTab(tab.id)}
                        className={cn(
                          "caplay-pill flex items-center gap-1.5 px-3 shrink-0 text-sm",
                          activeTab === tab.id
                            ? "text-accent bg-accent/10"
                            : "hover:bg-accent/5"
                        )}
                      >
                        <Icon className="h-4 w-4 shrink-0" />
                        <span>{tab.label}</span>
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
        <div className="flex items-center gap-1">
          {selectedBase && !isCompact && (
            <Button
              variant="ghost"
              size="sm"
              className="h-7 px-2"
              onClick={() => selectLayer(null)}
              title="取消选择当前图层"
            >
              取消选择
            </Button>
          )}
          {!isCompact && (
            <>
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    variant="ghost"
                    size="icon"
                    className={cn("h-7 w-7", sidebarPosition === 'left' && "bg-accent")}
                    onClick={() => setSidebarPosition('left')}
                  >
                    <PanelLeft className="h-4 w-4" />
                  </Button>
                </TooltipTrigger>
                <TooltipContent>左侧边栏</TooltipContent>
              </Tooltip>
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    variant="ghost"
                    size="icon"
                    className={cn("h-7 w-7", sidebarPosition === 'top' && "bg-accent")}
                    onClick={() => setSidebarPosition('top')}
                  >
                    <PanelTop className="h-4 w-4" />
                  </Button>
                </TooltipTrigger>
                <TooltipContent>顶部边栏</TooltipContent>
              </Tooltip>
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    variant="ghost"
                    size="icon"
                    className={cn("h-7 w-7", sidebarPosition === 'right' && "bg-accent")}
                    onClick={() => setSidebarPosition('right')}
                  >
                    <PanelRight className="h-4 w-4" />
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
            sidebarPosition === 'left' ? "w-14 border-r flex-col items-center p-2 gap-2" : "h-14 border-b flex-row justify-start overflow-x-auto no-scrollbar flex-nowrap py-1.5 px-2 gap-2"
          )}>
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
                        "caplay-pill flex items-center text-sm",
                        sidebarPosition === 'top' ? "shrink-0 gap-1.5 px-3 justify-start" : "w-11 h-11 px-0 justify-center",
                        activeTab === tab.id
                          ? "text-green-600 dark:text-green-500"
                          : "hover:bg-accent/50"
                      )}
                    >
                      <Icon className={cn("h-5 w-5", "shrink-0")} />
                      {!iconOnly && <span className="truncate">{tab.label}</span>}
                    </button>
                  </TooltipTrigger>
                  <TooltipContent side={sidebarPosition === 'left' ? "right" : "bottom"}>
                    {tab.label}
                  </TooltipContent>
                </Tooltip>
              );
            })}
          </div>
        )}

        <div className="flex-1 overflow-y-auto px-4 py-3">
          {gyroSection && <div className="mb-4">{gyroSection}</div>}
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

          <div className="w-14 border-l flex flex-col items-center gap-2 p-2 shrink-0">
            {tabs.map((tab) => {
              const Icon = tab.icon;
              return (
                <Tooltip key={tab.id}>
                  <TooltipTrigger asChild>
                    <button
                      onClick={() => setActiveTab(tab.id)}
                      aria-label={tab.label}
                      className={cn(
                        "caplay-pill flex items-center justify-center w-11 h-11 px-0 text-sm",
                        activeTab === tab.id
                          ? "text-green-600 dark:text-green-500"
                          : "hover:bg-accent/50"
                      )}
                    >
                      <Icon className="h-5 w-5 shrink-0" />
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
