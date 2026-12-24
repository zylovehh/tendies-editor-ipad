"use client";

import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { listMorphSchemes } from "@/lib/morph";
import type { MorphScheme } from "@/lib/morph";
import { Plus, MoreVertical, ChevronRight, ChevronDown, Copy, Trash2, Check, Eye, EyeOff, AlertTriangle, ArrowLeftRight, ChevronsUp, Layers } from "lucide-react";
import { hasJumpAnimation } from "@/lib/jump";
import { useEditor } from "./editor-context";
import { toast } from "@/hooks/use-toast";
import { useEffect, useRef, useState } from "react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import type { AnyLayer } from "@/lib/ca/types";
import { isChromiumBrowser } from "@/lib/browser";
import VideoLayerDialog from "./VideoLayerDialog";
import { findPathTo } from "./canvas-preview/utils/layerTree";
import { DepthMaskEditor } from "./depth-mask-editor";

export function LayersPanel({ bare = false }: { bare?: boolean }) {
  const {
    doc,
    selectLayer,
    addTextLayer,
    addImageLayerFromFile,
    addShapeLayer,
    addGradientLayer,
    deleteLayer,
    duplicateLayer,
    moveLayer,
    updateLayer,
    addEmitterLayer,
    addTransformLayer,
    addReplicatorLayer,
    addLiquidGlassLayer,
    bloomStatus,
    runMorph,
    toggleJumpAnimation,
    runDepthScene,
    loadDepthMaskSource,
    depthRunning,
    depthStatus,
    morphRunning,
    morphStatus,
    hiddenLayerIds,
    toggleLayerVisibility,
  } = useEditor();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const pendingImageGroupRef = useRef<'BACKGROUND' | 'FLOATING' | undefined>(undefined);
  const schemeFileInputRef = useRef<HTMLInputElement | null>(null);
  // 变形方案菜单：打开菜单时刷新一次（内置方案 + 之前导入的方案）。
  const [morphSchemes, setMorphSchemes] = useState<MorphScheme[]>([]);
  const [depthFgPos, setDepthFgPos] = useState(-30);
  const [depthOpen, setDepthOpen] = useState(false);
  const [maskSrc, setMaskSrc] = useState<{ url: string; mask?: any } | null>(null);
  useEffect(() => { setMorphSchemes(listMorphSchemes()); }, []);
  const key = doc?.activeCA ?? 'floating';
  const current = doc?.docs?.[key];
  const layers = current?.layers ?? [];
  const isGyro = doc?.meta?.gyroEnabled ?? false;
  const selectedId = current?.selectedId ?? null;
  const selectedLayer = selectedId ? findPathTo(layers, selectedId)?.at(-1) : undefined;
  const selectedHasJump = hasJumpAnimation(selectedLayer);
  const hasDepth = (() => {
    const find = (ls: AnyLayer[]): boolean => ls.some((l) => (l as any).depthSettings || (l.children ? find(l.children) : false));
    return find(doc?.docs?.wallpaper?.layers ?? []) || find(layers);
  })();

  const [dragOverId, setDragOverId] = useState<string | null>(null);
  const [dropPosition, setDropPosition] = useState<'before' | 'after' | 'into' | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingName, setEditingName] = useState<string>("");
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  // 视频图层的帧图片子图层默认收起，点开才展开看（帧数多，默认全展开会把面板撑满）。
  const [expandedVideo, setExpandedVideo] = useState<Set<string>>(new Set());
  const [rootCollapsed, setRootCollapsed] = useState(false);
  const [uploadStatus, setUploadStatus] = useState<string | null>(null);
  const [isSelectMode, setIsSelectMode] = useState(false);
  const [multiSelectedIds, setMultiSelectedIds] = useState<string[]>([]);
  const [isChromium, setIsChromium] = useState(true);
  const [videoLayerIsOpen, setVideoLayerIsOpen] = useState(false);

  useEffect(() => {
    setIsChromium(isChromiumBrowser());
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && isSelectMode) {
        setIsSelectMode(false);
        setMultiSelectedIds([]);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isSelectMode]);

  useEffect(() => {
    if (multiSelectedIds.length === 0) return;

    const existsInLayers = (id: string, layerList: AnyLayer[]): boolean => {
      for (const layer of layerList) {
        if (layer.id === id) return true;
        if (layer.children && existsInLayers(id, layer.children)) return true;
      }
      return false;
    };

    const validIds = multiSelectedIds.filter(id => existsInLayers(id, layers));
    if (validIds.length !== multiSelectedIds.length) {
      setMultiSelectedIds(validIds);
    }
  }, [layers, multiSelectedIds]);

  const toggleCollapse = (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    const path = findPathTo(layers, id);
    const target = path?.[path.length - 1];
    // 视频图层默认收起帧图片，点开才展开：走另一套展开记录。
    if (target?.type === 'video' && (target.children?.length ?? 0) > 0) {
      setExpandedVideo(prev => {
        const next = new Set(prev);
        if (next.has(id)) {
          next.delete(id);
        } else {
          next.add(id);
        }
        return next;
      });
      return;
    }
    setCollapsed(prev => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  };

  const startRename = (l: AnyLayer) => {
    setEditingId(l.id);
    setEditingName(l.name || "");
  };
  const cancelRename = () => {
    setEditingId(null);
    setEditingName("");
  };
  const commitRename = () => {
    if (!editingId) return;
    const name = editingName.trim();
    if (name) updateLayer(editingId, { name } as any);
    cancelRename();
  };

  const toggleMultiSelect = (id: string) => {
    setMultiSelectedIds((prev) => prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]);
  };

  // 人物变形认多选的头两张图：先勾的 = 锁屏 A，后勾的 = 解锁 B；浮动画布里的图片图层就行，
  // 不限根目录（连着导两张图时，第二张会嵌进第一张里当子图层，变形不认位置所以没关系）。
  const morphPair: [string, string] | null = (() => {
    if (!isSelectMode || multiSelectedIds.length !== 2) return null;
    const fl = doc?.docs?.floating?.layers ?? [];
    const [a, b] = multiSelectedIds;
    const la = findPathTo(fl, a)?.pop();
    const lb = findPathTo(fl, b)?.pop();
    if (!la || !lb || la.type !== 'image' || lb.type !== 'image' || a === b) return null;
    return [a, b];
  })();

  const renderItem = (l: AnyLayer, depth: number) => {
    const isProtected = l.name === 'FLOATING' || l.name === 'BACKGROUND';
    const hasChildren = (l.children?.length ?? 0) > 0;
    // 视频图层的帧图片默认收起，点开才展开看。
    const isCollapsed = l.type === 'video' && (l.children?.length ?? 0) > 0
      ? !expandedVideo.has(l.id)
      : collapsed.has(l.id);
    const isChecked = multiSelectedIds.includes(l.id);
    const isHidden = hiddenLayerIds.has(l.id);
    const pathToLayer = findPathTo(layers, l.id);
    const isOutside = isGyro && key === 'wallpaper' && pathToLayer != null && !pathToLayer.some((n) => n.name === 'FLOATING' || n.name === 'BACKGROUND');

    const showDropLineBefore = dragOverId === l.id && dropPosition === 'before';
    const showDropLineAfter = dragOverId === l.id && dropPosition === 'after';

    const row = (
      <div
        key={l.id}
        className="relative"
        // 200 多行图层时，屏幕外的行跳过渲染（省掉每行都算一遍的开销）
        style={{ contentVisibility: 'auto', containIntrinsicSize: 'auto 28px' }}
      >
        {showDropLineBefore && (
          <div
            className="absolute left-0 right-0 h-0.5 bg-accent z-10"
            style={{ top: 0, marginLeft: 8 + depth * 16, pointerEvents: 'none' }}
          />
        )}
        <div
          className={`py-0.5 flex items-center justify-between cursor-pointer ${selectedId === l.id && !dragOverId ? 'bg-accent/30' : 'hover:bg-muted/50'} ${dragOverId === l.id && dropPosition === 'into' ? 'bg-accent/30' : ''} ${isHidden ? 'opacity-50' : ''}`}
          onClick={(e) => {
            e.stopPropagation();
            if (isSelectMode) toggleMultiSelect(l.id);
            else selectLayer(l.id);
          }}
          onDoubleClick={() => startRename(l)}
          style={{ paddingLeft: 8 + depth * 16 }}
          draggable
          onDragStart={(e) => {
            e.stopPropagation();
            e.dataTransfer.setData('text/cap-layer-id', l.id);
            try { e.dataTransfer.effectAllowed = 'move'; } catch { }
          }}
          onDragOver={(e) => {
            e.preventDefault();
            e.dataTransfer.dropEffect = 'move';
            const rect = e.currentTarget.getBoundingClientRect();
            const mouseY = e.clientY;
            const relativeY = mouseY - rect.top;
            const isBefore = relativeY < rect.height / 4;
            const isAfter = relativeY > rect.height * 3 / 4;
            const position = isGyro && isProtected
              ? 'into'
              : isBefore ? 'before' : isAfter ? 'after' : 'into';
            setDragOverId(l.id);
            setDropPosition(position);
          }}
          onDragLeave={() => {
            setDragOverId((prev) => (prev === l.id ? null : prev));
            setDropPosition(null);
          }}
          onDrop={(e) => {
            e.preventDefault();
            e.stopPropagation();
            const src = e.dataTransfer.getData('text/cap-layer-id');
            const position = dropPosition;
            setDragOverId(null);
            setDropPosition(null);
            if (!src || src === l.id) return;
            if (position) moveLayer(src, l.id, position);
          }}
        >
          <div className="truncate flex-1 min-w-0 flex items-center gap-1">
            {isSelectMode && !isProtected ? (
              <button
                className={`shrink-0 h-4 w-4 rounded-full border ${isChecked ? 'bg-accent border-accent' : 'border-muted-foreground/50'} mr-1`}
                onClick={(e) => { e.stopPropagation(); toggleMultiSelect(l.id); }}
                aria-label={isChecked ? 'Deselect layer' : '选择 layer'}
                title={isChecked ? 'Deselect' : '选择'}
              />
            ) : (
              hasChildren ? (
                <button
                  onClick={(e) => toggleCollapse(l.id, e)}
                  className="shrink-0 hover:bg-accent/50 rounded p-0.5"
                >
                  {isCollapsed ? (
                    <ChevronRight className="h-3 w-3" />
                  ) : (
                    <ChevronDown className="h-3 w-3" />
                  )}
                </button>
              ) : (
                <div className="w-4 shrink-0" />
              )
            )}
            {editingId === l.id ? (
              <input
                className="w-full bg-transparent border border-muted rounded-sm px-1 py-0.5 text-sm"
                value={editingName}
                autoFocus
                onChange={(e) => setEditingName(e.target.value)}
                onBlur={() => commitRename()}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') commitRename();
                  else if (e.key === 'Escape') cancelRename();
                }}
                onClick={(e) => e.stopPropagation()}
              />
            ) : (
              <>
                {l.name}{' '}
                <span className="text-muted-foreground">
                  ({(((l as any)._displayType || l.type) === 'shape') ? 'basic' : ((l as any)._displayType || l.type)})
                </span>
              </>
            )}
          </div>
          <div className="flex items-center gap-1 pr-2">
            {isOutside && (
              <Popover>
                <PopoverTrigger className="text-amber-600 dark:text-amber-500" asChild>
                  <AlertTriangle className="h-3.5 w-3.5 ml-0.5" />
                </PopoverTrigger>
                <PopoverContent side="right" align="start" className="w-64 p-3 text-xs" onClick={(e) => e.stopPropagation()}>
                  <p className="font-semibold mb-1">不会渲染</p>
                  <p className="text-muted-foreground">
                    在陀螺仪壁纸里，只有 FLOATING 或 BACKGROUND 里的图层才会被渲染，请把该图层移到其中一个下面才能看到。
                  </p>
                </PopoverContent>
              </Popover>
            )}
            {l.type === 'liquidGlass' && !isChromium && (
              <Popover>
                <PopoverTrigger className="text-amber-600 dark:text-amber-500" asChild>
                  <AlertTriangle className="h-3.5 w-3.5 ml-0.5" />
                </PopoverTrigger>
                <PopoverContent side="right" align="start" className="w-64 p-3 text-xs" onClick={(e) => e.stopPropagation()}>
                  <p className="font-semibold mb-1">折射效果不可用</p>
                  <p className="text-muted-foreground">
                    折射效果只在基于 Chromium 的浏览器（Chrome、Edge、Opera）里能看到，当前浏览器只显示磨砂玻璃效果。导出的壁纸不受影响。
                  </p>
                </PopoverContent>
              </Popover>
            )}
            <Button
              variant="ghost"
              size="icon"
              className="h-6 w-6 text-muted-foreground"
              onClick={(e) => {
                e.stopPropagation();
                toggleLayerVisibility(l.id);
              }}
              aria-label={isHidden ? 'Show layer' : 'Hide layer'}
              title={isHidden ? 'Show layer' : 'Hide layer'}
            >
              {isHidden ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
            </Button>

            {!isProtected && (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="h-6 w-6 text-muted-foreground"
                    onClick={(e) => { e.stopPropagation(); }}
                    aria-label="更多操作"
                    title="更多操作"
                  >
                    <MoreVertical className="h-4 w-4" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" sideOffset={4} onClick={(e) => e.stopPropagation()}>
                  <DropdownMenuItem onSelect={() => startRename(l)}>重命名</DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => duplicateLayer(l.id)}>复制一份</DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => deleteLayer(l.id)} className="text-destructive focus:text-destructive">删除</DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => { setIsSelectMode(true); setMultiSelectedIds((prev) => prev.includes(l.id) ? prev : [...prev, l.id]); }}>选择</DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            )}
          </div>
        </div>
        {showDropLineAfter && (
          <div
            className="absolute left-0 right-0 h-0.5 bg-accent z-10"
            style={{ bottom: 0, marginLeft: 8 + depth * 16, pointerEvents: 'none' }}
          />
        )}
      </div>
    );
    if (hasChildren && !isCollapsed) {
      return (
        <div key={l.id}>
          {row}
          {l.children?.map((c) => renderItem(c, depth + 1))}
        </div>
      );
    }
    return row;
  };

  // 顶栏按钮的尺寸：所有视口都收窄成一排（用户定）。
  // 窄版：按钮 px-1、11px 字、图标 12px、无多余边距，三个 72px 一排正好放进 240 宽左栏（左栏拖拽下限就是 240）。
  const topBtn = "h-7 px-1 text-[11px] gap-1 has-[>svg]:px-1 shrink-0 whitespace-nowrap";
  const topIcon = "h-3 w-3";

  const inner = (
    <>
      {/* 状态提示（上传/开花/变形进行中）单独占一行，不跟按钮挤同一排。 */}
      {(uploadStatus || bloomStatus || morphStatus || depthStatus) && (
        <div className="border-b shrink-0 px-2 py-0.5">
          {uploadStatus && (
            <div className="text-xs text-muted-foreground animate-pulse">
              {uploadStatus}
            </div>
          )}
          {bloomStatus && (
            <div className="text-xs text-muted-foreground animate-pulse">
              {bloomStatus}
            </div>
          )}
          {morphStatus && (
            <div className="text-xs text-muted-foreground animate-pulse">
              {morphStatus}
            </div>
          )}
          {depthStatus && (
            <div className="text-xs text-muted-foreground animate-pulse">
              {depthStatus}
            </div>
          )}
        </div>
      )}
      {/* 顶栏按钮：所有视口都是一排（flex-nowrap，不换行）。 */}
      <div className="flex flex-nowrap items-center gap-0.5 px-1.5 py-0.5 border-b shrink-0 overflow-x-auto scrollbar-hide">
        {/* 人物变形（方案制）：菜单里是已注册的变形方案（切块版、以后粒子版等），
            点方案就对多选的两张透明 PNG 做变形（先勾锁屏 A、后勾解锁 B）；
            「导入方案」导一个 .js 方案文件进来，下次打开还在。 */}
        <DropdownMenu onOpenChange={(open) => { if (open) setMorphSchemes(listMorphSchemes()); }}>
          <DropdownMenuTrigger asChild>
            <Button
              size="sm"
              variant="ghost"
              className={topBtn}
              disabled={morphRunning}
              title="先多选两张图片图层（先选锁屏那张、再选解锁那张），再点人物变形选方案"
            >
              <ArrowLeftRight className={topIcon} /> 变形
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" sideOffset={4} className="w-[300px] caplay-morph-menu" onClick={(e) => e.stopPropagation()}>
            <DropdownMenuLabel>变形方案</DropdownMenuLabel>
            {morphSchemes.map((s) => (
              <DropdownMenuItem
                key={s.id}
                onSelect={async () => {
                  if (!morphPair) {
                    toast({ title: "先选两张图片", description: "在浮动画布里多选两张图片图层：右键图层 → 选择，先勾锁屏那张、再勾解锁那张。" });
                    return;
                  }
                  await runMorph(morphPair, s.id);
                  setIsSelectMode(false);
                  setMultiSelectedIds([]);
                }}
              >
                <span className="flex flex-col">
                  <span>{s.label}</span>
                  <span className="text-xs text-muted-foreground">{s.description}</span>
                </span>
              </DropdownMenuItem>
            ))}
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={() => schemeFileInputRef.current?.click()}>
              导入方案…
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        <input
          ref={schemeFileInputRef}
          type="file"
          accept=".js,.mjs"
          className="hidden"
          onChange={async (e) => {
            const f = e.target.files?.[0];
            if (schemeFileInputRef.current) schemeFileInputRef.current.value = "";
            if (!f) return;
            const { importSchemeFile } = await import("@/lib/morph");
            const r = await importSchemeFile(f);
            if (r.ok) {
              toast({ title: "方案已导入", description: `${r.scheme.label} 已加进变形方案，下次打开还在。` });
              setMorphSchemes(listMorphSchemes());
            } else {
              toast({ title: "方案导不进来", description: r.error });
            }
          }}
        />
        {/* 跳跃动画：选个图层点一下加上，跟上滑进度蹲蓄力、蹦、落地回弹；
            已经有跳跃的图层按钮亮着，再点一次去掉。 */}
        <Button
          size="sm"
          variant={selectedHasJump ? "default" : "ghost"}
          className={topBtn}
          onClick={() => toggleJumpAnimation()}
          title="先选个图层，点一下加上跳跃动画：上滑时蹲蓄力、蹦起来、落地回弹。再点一次去掉"
        >
          <ChevronsUp className={topIcon} /> 跳跃
        </Button>
        <Popover open={depthOpen} onOpenChange={setDepthOpen}>
          <PopoverTrigger asChild>
            <Button size="sm" variant={isGyro || depthRunning ? "default" : "ghost"} className={topBtn} disabled={depthRunning}
              title="先选一张图片，选前景靠上还是靠下，再生成深景。按钮亮着才表示这个项目已有深景/陀螺仪">
              <Layers className={topIcon} /> 深景
            </Button>
          </PopoverTrigger>
          <PopoverContent side="bottom" align="start" className="w-64 p-3 space-y-2">
            <div className="text-sm font-semibold">生成深景</div>
            <div className="text-[11px] text-muted-foreground">前景位置（分层前选）：靠上盖住时钟，靠下只在图片下边</div>
            <div className="grid grid-cols-3 gap-1">
              {([[-50,"靠上"],[0,"居中"],[50,"靠下"]] as const).map(([v,label])=>(
                <Button key={v} size="sm" variant={depthFgPos===v?"default":"ghost"} className="h-8 text-[12px]"
                  onClick={()=>setDepthFgPos(v)}>{label}</Button>
              ))}
            </div>
            <input type="range" min={-50} max={50} step={5} value={depthFgPos} className="w-full"
              onChange={(e)=>setDepthFgPos(Number(e.target.value))} />
            <div className="flex justify-between text-[10px] text-muted-foreground"><span>靠上·盖时钟</span><span>{depthFgPos}</span><span>靠下</span></div>
            {hasDepth && (
              <Button size="sm" variant="outline" className="w-full h-8" disabled={depthRunning}
                onClick={async () => {
                  setDepthOpen(false);
                  const s = await loadDepthMaskSource();
                  if (s) setMaskSrc(s);
                  else toast({ title: "先生成深景", description: "生成深景之后再点深景，就能涂抹指定哪块去时钟后、哪块盖时钟。" });
                }}>
                涂抹指定区域（时钟后 / 盖时钟）
              </Button>
            )}
            <Button size="sm" className="w-full h-8" disabled={depthRunning}
              onClick={()=>{ setDepthOpen(false); runDepthScene({ fgPos: depthFgPos }); }}>
              {depthRunning ? (depthStatus || "生成中…") : "生成深景"}
            </Button>
          </PopoverContent>
        </Popover>
        {selectedLayer?.type === 'emitter' ? (
          <Tooltip disableHoverableContent={true}>
            <TooltipTrigger asChild>
              <div>
                <Button
                  size="sm"
                  variant="ghost"
                  className={topBtn}
                  disabled={selectedLayer?.type === 'emitter'}
                >
                  <Plus className={topIcon} /> 添加
                </Button>
              </div>
            </TooltipTrigger>
            {selectedLayer?.type === 'emitter' &&
              <TooltipContent sideOffset={6}>
                粒子图层不支持子图层。
              </TooltipContent>
            }
          </Tooltip>
        ) :
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button size="sm" variant="ghost" className={topBtn}>
                <Plus className={topIcon} /> 添加
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onSelect={() => addTextLayer()}>文字图层</DropdownMenuItem>
              <DropdownMenuItem onSelect={() => addShapeLayer("rect")}>基础图层</DropdownMenuItem>
              <DropdownMenuItem onSelect={() => addGradientLayer()}>渐变图层</DropdownMenuItem>
              {isGyro ? (<>
                <DropdownMenuItem onSelect={() => { pendingImageGroupRef.current = 'BACKGROUND'; fileInputRef.current?.click(); }}>背景图片图层…</DropdownMenuItem>
                <DropdownMenuItem onSelect={() => { pendingImageGroupRef.current = 'FLOATING'; fileInputRef.current?.click(); }}>浮动图片图层（盖时钟）…</DropdownMenuItem>
              </>) : (
                <DropdownMenuItem onSelect={() => { pendingImageGroupRef.current = undefined; fileInputRef.current?.click(); }}>图片图层…</DropdownMenuItem>
              )}
              <DropdownMenuItem onSelect={() => {
                setTimeout(() => setVideoLayerIsOpen(true), 0);
              }}>视频图层…</DropdownMenuItem>
              <DropdownMenuItem onSelect={() => addEmitterLayer()}>发射器图层</DropdownMenuItem>
              <DropdownMenuItem onSelect={() => addReplicatorLayer()}>复制器图层</DropdownMenuItem>
              {isGyro && (
                <DropdownMenuItem onSelect={() => addTransformLayer()}>变换图层</DropdownMenuItem>
              )}
              <Tooltip>
                <TooltipTrigger asChild>
                  <DropdownMenuItem
                    onSelect={() => addLiquidGlassLayer()}
                    className={!isChromium ? "text-amber-600 dark:text-amber-500" : ""}
                  >
                    {!isChromium && <AlertTriangle className="h-3.5 w-3.5" />}
                    液态玻璃图层
                  </DropdownMenuItem>
                </TooltipTrigger>
                {!isChromium && (
                  <TooltipContent side="left" className="max-w-xs">
                    <p className="font-semibold mb-1">折射效果仅 Chromium 可见</p>
                    <p className="text-xs">
                      液态玻璃的折射效果只在基于 Chromium 的浏览器（Chrome、Edge、Opera）里能看到，
                      当前浏览器只显示磨砂玻璃效果。导出的壁纸不受影响。
                    </p>
                  </TooltipContent>
                )}
              </Tooltip>
            </DropdownMenuContent>
          </DropdownMenu>
        }
        <input
          ref={fileInputRef}
          type="file"
          accept="image/png,image/jpeg,image/jpg,image/webp,image/bmp,image/svg+xml"
          multiple
          className="hidden"
          onChange={async (e) => {
            const files = Array.from(e.target.files || []);
            if (!files.length) return;
            const hasGif = files.some(f => /image\/gif/i.test(f.type) || /\.gif$/i.test(f.name || ''));
            if (hasGif) {
              setUploadStatus('GIFs must be imported via Video Layer…');
              setTimeout(() => setUploadStatus(null), 2000);
            }
            const imageFiles = files.filter(f => !(/image\/gif/i.test(f.type) || /\.gif$/i.test(f.name || '')));
            if (imageFiles.length) setUploadStatus(imageFiles.length > 1 ? `Uploading ${imageFiles.length} images...` : 'Uploading image...');
            try {
              for (const file of imageFiles) {
                try { await addImageLayerFromFile(file, doc?.activeCA ?? 'floating', pendingImageGroupRef.current); } catch { }
              }
            } finally {
              setUploadStatus(null);
              pendingImageGroupRef.current = undefined;
              if (fileInputRef.current) fileInputRef.current.value = "";
            }
          }}
        />
      </div>

      <div className="flex-1 min-h-0 overflow-hidden px-1.5 pb-1 pt-0.5">
        <div className="text-sm caplay-glass-soft flex flex-col overflow-hidden min-h-0 h-full">
          <div
            className="flex-1 min-h-0 max-h-full overflow-y-auto overscroll-contain"
            onDragOver={(e) => { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; }}
            onDrop={(e) => {
              const src = e.dataTransfer.getData('text/cap-layer-id');
              setDragOverId(null);
              if (!src) return;
              moveLayer(src, null);
            }}
            onClick={() => selectLayer(null)}
          >
            <div
              className={`py-0.5 pl-2 pr-2 font-medium select-none cursor-pointer flex items-center gap-1 ${selectedId === '__root__' ? 'bg-accent/30' : 'hover:bg-muted/50'}`}
              onClick={(e) => { e.stopPropagation(); selectLayer('__root__' as any); }}
            >
              {layers.length > 0 ? (
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    setRootCollapsed(!rootCollapsed);
                  }}
                  className="shrink-0 hover:bg-accent/50 rounded p-0.5"
                >
                  {rootCollapsed ? (
                    <ChevronRight className="h-3 w-3" />
                  ) : (
                    <ChevronDown className="h-3 w-3" />
                  )}
                </button>
              ) : (
                <div className="w-4 shrink-0" />
              )}
              <span>根图层</span>
            </div>
            {!rootCollapsed && (
              <>
                {layers.length === 0 && (
                  <div className="py-1 text-muted-foreground" style={{ paddingLeft: 24 }}>暂无图层</div>
                )}
                {layers.map((l) => renderItem(l, 1))}
              </>
            )}
          </div>
        </div>
      </div>

      {isSelectMode && (
        <div className="border-t p-2 gap-2 flex flex-col">
          <div className="text-xs text-muted-foreground">
            {multiSelectedIds.length} selected
          </div>
          <div className="flex gap-2 items-center w-full">
            <Button
              variant="outline"
              size="icon"
              disabled={multiSelectedIds.length === 0}
              onClick={(e) => {
                e.stopPropagation();
                for (const id of multiSelectedIds) {
                  try { duplicateLayer(id); } catch { }
                }
              }}
              className="h-8 w-8"
              title="复制一份图层"
            >
              <Copy className="h-4 w-4" />
            </Button>
            <Button
              variant="outline"
              size="icon"
              disabled={multiSelectedIds.length === 0}
              onClick={(e) => {
                e.stopPropagation();
                for (const id of multiSelectedIds) {
                  try { deleteLayer(id); } catch { }
                }
                setMultiSelectedIds([]);
              }}
              className="h-8 w-8"
              title="删除图层"
            >
              <Trash2 className="h-4 w-4" />
            </Button>
            <Button
              size="sm"
              onClick={() => { setIsSelectMode(false); setMultiSelectedIds([]); }}
              className="flex-1 gap-1.5"
            >
              <Check className="h-4 w-4" />
              Done
            </Button>
          </div>
        </div>
      )}
      {maskSrc && (
        <DepthMaskEditor
          imageUrl={maskSrc.url}
          aspect={(doc?.meta.width || 390) / (doc?.meta.height || 844)}
          initial={maskSrc.mask}
          onClose={() => setMaskSrc(null)}
          onApply={(mask) => { setMaskSrc(null); runDepthScene({ depthMask: mask }); }}
        />
      )}
      <VideoLayerDialog open={videoLayerIsOpen} setVideoLayerIsOpen={setVideoLayerIsOpen} />
    </>
  );
  if (bare) {
    return (
      <div className="h-full min-h-0 flex flex-col overflow-hidden" data-tour-id="layers-panel">
        {inner}
      </div>
    );
  }
  return (
    <Card className="caplay-glass caplay-no-bottom-border caplay-no-right-border p-0 gap-0 h-full min-h-0 flex flex-col overflow-hidden" data-tour-id="layers-panel">
      {inner}
    </Card>
  );
}
