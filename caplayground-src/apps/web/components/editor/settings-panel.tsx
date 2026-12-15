"use client";

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import { Slider } from "@/components/ui/slider";
import { ArrowLeft, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { useLocalStorage } from "@/hooks/use-local-storage";
import { useEditor } from "./editor-context";
import { isUpdateBridgeAvailable, requestLocalVersion, requestUpdateCheck } from "@/lib/update-check-bridge";

export type SettingsPanelProps = {
  open: boolean;
  onClose: () => void;
  latestVersion: string | null;
  leftWidth?: number;
  rightWidth?: number;
  setLeftWidth?: (n: number) => void;
  setRightWidth?: (n: number) => void;
  showLeft?: boolean;
  showRight?: boolean;
};

export function SettingsPanel({
  open,
  onClose,
  latestVersion,
  leftWidth,
  rightWidth,
  setLeftWidth,
  setRightWidth,
  showLeft,
  showRight,
}: SettingsPanelProps) {
  const [mounted, setMounted] = useState(false);
  const [entering, setEntering] = useState(false);
  const [isClosing, setIsClosing] = useState(false);
  const [shouldRender, setShouldRender] = useState(false);
  const [snapEdgesEnabled, setSnapEdgesEnabled] = useLocalStorage<boolean>("caplay_settings_snap_edges", true);
  const [snapLayersEnabled, setSnapLayersEnabled] = useLocalStorage<boolean>("caplay_settings_snap_layers", true);
  const [snapResizeEnabled, setSnapResizeEnabled] = useLocalStorage<boolean>("caplay_settings_snap_resize", true);
  const [snapRotationEnabled, setSnapRotationEnabled] = useLocalStorage<boolean>("caplay_settings_snap_rotation", true);
  const [SNAP_THRESHOLD, setSnapThreshold] = useLocalStorage<number>("caplay_settings_snap_threshold", 12);
  const [showAnchorPoint, setShowAnchorPoint] = useLocalStorage<boolean>("caplay_preview_anchor_point", false);
  const [autoClosePanels, setAutoClosePanels] = useLocalStorage<boolean>("caplay_settings_auto_close_panels", true);
  const [pinchZoomSensitivity, setPinchZoomSensitivity] = useLocalStorage<number>("caplay_settings_pinch_zoom_sensitivity", 1);
  const [showGeometryResize, setShowGeometryResize] = useLocalStorage<boolean>("caplay_settings_show_geometry_resize", false);
  const [showAlignButtons, setShowAlignButtons] = useLocalStorage<boolean>("caplay_settings_show_align_buttons", false);
  const [uiDensity, setUiDensity] = useLocalStorage<'default' | 'compact'>("caplay_settings_ui_density", 'default');
  const [dragSensitivity, setDragSensitivity] = useLocalStorage<number>("caplay_settings_drag_sensitivity", 3);
  const { doc, setCanvasSize } = useEditor();
  const [canvasW, setCanvasW] = useState<string>('');
  const [canvasH, setCanvasH] = useState<string>('');
  // 检查更新：App 里本版号问原生要（桥没接上时留空，走下面原来的 Version 行）。
  const [appVersion, setAppVersion] = useState<string | null>(null);
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [updateCheckMessage, setUpdateCheckMessage] = useState<string | null>(null);

  useEffect(() => {
    if (open && doc) {
      setCanvasW(String(doc.meta.width ?? 390));
      setCanvasH(String(doc.meta.height ?? 844));
    }
    // 只在打开面板时同步一次，避免输入中被重置
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // 面板打开时问原生要本版号（设置页里“当前版本”显示用）；没桥时不问，留空。
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    if (isUpdateBridgeAvailable()) {
      requestLocalVersion().then((tag) => {
        if (!cancelled && tag) setAppVersion(tag);
      });
    }
    return () => { cancelled = true; };
  }, [open]);

  // 手动查更新：走原生桥（和启动自动查同一套）；有新版时原生直接弹居中弹窗，
  // 这里只留一行状态：没新版显示“已经是最新版了。”、没连上显示“没连上，稍后再试。”。
  const handleCheckUpdate = async () => {
    if (!isUpdateBridgeAvailable()) {
      setUpdateCheckMessage("在 App 里才能检查更新。");
      return;
    }
    setCheckingUpdate(true);
    try {
      const reply = await requestUpdateCheck();
      if (!reply) {
        setUpdateCheckMessage("没连上，稍后再试。");
      } else if (reply.status === "available") {
        setUpdateCheckMessage(`发现新版本 ${reply.remoteTag ?? ""}。`);
      } else if (reply.status === "upToDate") {
        setUpdateCheckMessage("已经是最新版了。");
      } else {
        setUpdateCheckMessage("没连上，稍后再试。");
      }
    } finally {
      setCheckingUpdate(false);
    }
  };

  useEffect(() => setMounted(true), []);

  useEffect(() => {
    if (open) {
      setShouldRender(true);
      setIsClosing(false);
      setEntering(false);
      const id = requestAnimationFrame(() => setEntering(true));
      return () => cancelAnimationFrame(id);
    } else if (shouldRender) {
      setEntering(false);
      setIsClosing(true);
      const timeout = setTimeout(() => {
        setShouldRender(false);
        setIsClosing(false);
      }, 300);
      return () => clearTimeout(timeout);
    }
  }, [open, shouldRender]);

  useEffect(() => {
    if (!mounted) return;
    if (!shouldRender) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, [shouldRender, mounted]);

  useEffect(() => {
    if (!shouldRender) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [shouldRender, onClose]);

  if (!mounted || !shouldRender || typeof document === 'undefined') return null;

  return createPortal(
    <>
      <div
        aria-hidden
        className={cn(
          "fixed inset-0 z-[1000] bg-black/50 transition-opacity duration-300 ease-in-out",
          entering && !isClosing ? "opacity-100" : "opacity-0"
        )}
        onClick={onClose}
      />
      <div
        className={cn(
          "fixed top-0 right-0 h-full z-[1001] caplay-glass caplay-glass-edge-right border-l",
          "w-full md:w-[500px] lg:w-[600px]",
          "transform transition-transform duration-300 ease-out",
          entering ? "translate-x-0" : "translate-x-full",
          "flex flex-col"
        )}
        role="dialog"
        aria-modal="true"
        aria-label="设置"
      >
        <div className="flex items-center justify-between gap-2 px-4 pb-4 border-b caplay-safe-top">
          <div className="flex items-center gap-2 min-w-0">
            <Button variant="ghost" size="icon" className="h-8 w-8 shrink-0" aria-label="返回" onClick={onClose}>
              <ArrowLeft className="h-4 w-4" />
            </Button>
            <h2 className="text-lg font-semibold">编辑器设置</h2>
          </div>
          <Button variant="ghost" size="icon" className="h-8 w-8" aria-label="关闭设置" onClick={onClose}>
            <X className="h-4 w-4" />
          </Button>
        </div>

        <div className="flex-1 overflow-y-auto p-4 space-y-6">
          {/* 画布尺寸 */}
          <div className="space-y-4">
            <h3 className="text-sm font-semibold text-muted-foreground uppercase tracking-wider">画布尺寸</h3>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-2">
                <Label htmlFor="canvas-width">宽度（像素）</Label>
                <Input
                  id="canvas-width"
                  type="number"
                  min={1}
                  value={canvasW}
                  onChange={(e) => setCanvasW(e.target.value)}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="canvas-height">高度（像素）</Label>
                <Input
                  id="canvas-height"
                  type="number"
                  min={1}
                  value={canvasH}
                  onChange={(e) => setCanvasH(e.target.value)}
                />
              </div>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" size="sm" onClick={() => { setCanvasW('390'); setCanvasH('844'); }}>iPhone 390×844</Button>
              <Button variant="outline" size="sm" onClick={() => { setCanvasW('466'); setCanvasH('678'); }}>iPhone Duo 466×678</Button>
              <Button variant="outline" size="sm" onClick={() => { setCanvasW('844'); setCanvasH('390'); }}>iPhone 横屏 844×390</Button>
              <Button variant="outline" size="sm" onClick={() => { setCanvasW('1024'); setCanvasH('1366'); }}>iPad 竖屏 1024×1366</Button>
              <Button variant="outline" size="sm" onClick={() => { setCanvasW('1366'); setCanvasH('1024'); }}>iPad 横屏 1366×1024</Button>
            </div>
            <Button
              onClick={() => {
                const w = Number(canvasW);
                const h = Number(canvasH);
                if (Number.isFinite(w) && Number.isFinite(h) && w > 0 && h > 0) setCanvasSize(w, h);
              }}
              disabled={!Number.isFinite(Number(canvasW)) || !Number.isFinite(Number(canvasH)) || Number(canvasW) <= 0 || Number(canvasH) <= 0}
            >
              应用画布尺寸
            </Button>
            <p className="text-xs text-muted-foreground">改完画布后，图层会自动等比缩放并居中，导出即用新尺寸；个别图层想微调再手动拖。</p>
          </div>
          {/* Interface Density */}
          <div className="space-y-4">
            <h3 className="text-sm font-semibold text-muted-foreground uppercase tracking-wider">界面密度</h3>
            <div className="grid grid-cols-2 gap-4">
              <div
                className={cn(
                  "group cursor-pointer space-y-2",
                  "transition-all duration-200"
                )}
                onClick={() => setUiDensity('default')}
              >
                <div className={cn(
                  "aspect-[4/3] rounded-lg border-2 bg-muted/50 p-2 overflow-hidden flex flex-col gap-1.5",
                  uiDensity === 'default' ? "border-primary ring-2 ring-primary/20" : "border-transparent group-hover:border-muted-foreground/25"
                )}>
                  <div className="h-2 w-1/2 bg-muted-foreground/20 rounded-full mb-1" />
                  <div className="flex gap-1.5 flex-1 min-h-0">
                    <div className="w-1/3 flex flex-col gap-1.5">
                      <div className="h-3 w-full bg-muted-foreground/10 rounded-sm" />
                      <div className="h-3 w-full bg-muted-foreground/10 rounded-sm" />
                      <div className="h-3 w-full bg-muted-foreground/10 rounded-sm" />
                    </div>
                    <div className="flex-1 bg-muted-foreground/5 rounded-md" />
                  </div>
                </div>
                <div className="text-center">
                  <div className="text-xs font-medium">默认</div>
                  <div className="text-[10px] text-muted-foreground">标准间距和尺寸</div>
                </div>
              </div>

              <div
                className={cn(
                  "group cursor-pointer space-y-2",
                  "transition-all duration-200"
                )}
                onClick={() => setUiDensity('compact')}
              >
                <div className={cn(
                  "aspect-[4/3] rounded-lg border-2 bg-muted/50 p-1.5 overflow-hidden flex flex-col gap-1",
                  uiDensity === 'compact' ? "border-primary ring-2 ring-primary/20" : "border-transparent group-hover:border-muted-foreground/25"
                )}>
                  <div className="h-1.5 w-1/3 bg-muted-foreground/20 rounded-full mb-0.5" />
                  <div className="flex gap-1 flex-1 min-h-0">
                    <div className="w-1/4 flex flex-col gap-1">
                      <div className="h-2 w-full bg-muted-foreground/10 rounded-[1px]" />
                      <div className="h-2 w-full bg-muted-foreground/10 rounded-[1px]" />
                      <div className="h-2 w-full bg-muted-foreground/10 rounded-[1px]" />
                      <div className="h-2 w-full bg-muted-foreground/10 rounded-[1px]" />
                    </div>
                    <div className="flex-1 bg-muted-foreground/5 rounded-sm" />
                  </div>
                </div>
                <div className="text-center">
                  <div className="text-xs font-medium">紧凑</div>
                  <div className="text-[10px] text-muted-foreground">最大化屏幕利用率</div>
                </div>
              </div>
            </div>
          </div>

          {/* Snapping */}

          {/* Snapping */}
          <div className="space-y-4">
            <h3 className="text-sm font-semibold text-muted-foreground uppercase tracking-wider">吸附</h3>
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-3">
                <Label htmlFor="snap-edges" className="text-sm">吸附到画布边缘</Label>
                <Switch id="snap-edges" checked={!!snapEdgesEnabled} onCheckedChange={(c) => setSnapEdgesEnabled(!!c)} />
              </div>
              <div className="flex items-center justify-between gap-3">
                <Label htmlFor="snap-layers" className="text-sm">吸附到其他图层</Label>
                <Switch id="snap-layers" checked={!!snapLayersEnabled} onCheckedChange={(c) => setSnapLayersEnabled(!!c)} />
              </div>
              <div className="flex items-center justify-between gap-3">
                <Label htmlFor="snap-resize" className="text-sm">调整大小时吸附</Label>
                <Switch id="snap-resize" checked={!!snapResizeEnabled} onCheckedChange={(c) => setSnapResizeEnabled(!!c)} />
              </div>
              <div className="flex items-center justify-between gap-3">
                <Label htmlFor="snap-rotation" className="text-sm">旋转吸附（0°、90°、180°、270°）</Label>
                <Switch id="snap-rotation" checked={!!snapRotationEnabled} onCheckedChange={(c) => setSnapRotationEnabled(!!c)} />
              </div>
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-3">
                  <Label htmlFor="snap-threshold" className="text-sm">灵敏度</Label>
                  <Button variant="outline" size="sm" onClick={() => { setSnapThreshold(12) }}>重置</Button>
                </div>
                <Slider id="snap-threshold" value={[SNAP_THRESHOLD]} min={3} max={25} onValueChange={([c]) => setSnapThreshold(c)} />
              </div>
            </div>
          </div>

          {/* Layer Controls */}
          <div className="space-y-4">
            <h3 className="text-sm font-semibold text-muted-foreground uppercase tracking-wider">图层控制</h3>
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-3">
                <Label htmlFor="show-geometry-resize" className="text-sm">显示几何调整大小按钮</Label>
                <Switch id="show-geometry-resize" checked={!!showGeometryResize} onCheckedChange={(c) => setShowGeometryResize(!!c)} />
              </div>
              <div className="flex items-center justify-between gap-3">
                <Label htmlFor="show-align-buttons" className="text-sm">显示对齐按钮</Label>
                <Switch id="show-align-buttons" checked={!!showAlignButtons} onCheckedChange={(c) => setShowAlignButtons(!!c)} />
              </div>
              <div className="space-y-2 pt-1">
                <div className="flex items-center justify-between gap-3">
                  <Label htmlFor="drag-sensitivity" className="text-sm">拖动改值灵敏度</Label>
                  <Button variant="outline" size="sm" onClick={() => { setDragSensitivity(3) }}>重置</Button>
                </div>
                <Slider id="drag-sensitivity" value={[dragSensitivity]} min={0.5} max={10} step={0.5} onValueChange={([c]) => setDragSensitivity(c)} />
                <p className="text-[11px] text-muted-foreground">调整在检查器里拖动数字字段时数值变化的速度。</p>
              </div>
            </div>
          </div>

          {/* Preview */}
          <div className="space-y-4">
            <h3 className="text-sm font-semibold text-muted-foreground uppercase tracking-wider">预览</h3>
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-3">
                <Label htmlFor="show-anchor-point" className="text-sm">显示锚点</Label>
                <Switch id="show-anchor-point" checked={!!showAnchorPoint} onCheckedChange={(c) => setShowAnchorPoint(!!c)} />
              </div>
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-3">
                  <Label htmlFor="pinch-zoom-sensitivity" className="text-sm">双指缩放灵敏度</Label>
                  <Button variant="outline" size="sm" onClick={() => { setPinchZoomSensitivity(1) }}>重置</Button>
                </div>
                <Slider id="pinch-zoom-sensitivity" value={[pinchZoomSensitivity]} min={0.5} max={2} step={0.1} onValueChange={([c]) => setPinchZoomSensitivity(c)} />
              </div>
            </div>
          </div>

          {/* Keyboard Shortcuts */}
          <div className="space-y-4">
            <h3 className="text-sm font-semibold text-muted-foreground uppercase tracking-wider">键盘快捷键</h3>
            <div className="space-y-2 text-sm">
              <div className="flex items-center justify-between"><span>撤销</span><span className="font-mono text-muted-foreground text-xs">{typeof navigator !== 'undefined' && navigator.platform.includes('Mac') ? '⌘' : 'Ctrl'} + Z</span></div>
              <div className="flex items-center justify-between"><span>重做</span><span className="font-mono text-muted-foreground text-xs">{typeof navigator !== 'undefined' && navigator.platform.includes('Mac') ? '⌘' : 'Ctrl'} + Shift + Z</span></div>
              <div className="flex items-center justify-between"><span>放大</span><span className="font-mono text-muted-foreground text-xs">{typeof navigator !== 'undefined' && navigator.platform.includes('Mac') ? '⌘' : 'Ctrl'} + +</span></div>
              <div className="flex items-center justify-between"><span>缩小</span><span className="font-mono text-muted-foreground text-xs">{typeof navigator !== 'undefined' && navigator.platform.includes('Mac') ? '⌘' : 'Ctrl'} + -</span></div>
              <div className="flex items-center justify-between"><span>重置缩放</span><span className="font-mono text-muted-foreground text-xs">{typeof navigator !== 'undefined' && navigator.platform.includes('Mac') ? '⌘' : 'Ctrl'} + 0</span></div>
              <div className="flex items-center justify-between"><span>导出</span><span className="font-mono text-muted-foreground text-xs">{typeof navigator !== 'undefined' && navigator.platform.includes('Mac') ? '⌘' : 'Ctrl'} + E</span></div>
              <div className="flex items-center justify-between"><span>平移</span><span className="font-mono text-muted-foreground text-xs">Shift + 拖动 或 中键点击</span></div>
              <div className="flex items-center justify-between"><span>切换左侧面板</span><span className="font-mono text-muted-foreground text-xs">{typeof navigator !== 'undefined' && navigator.platform.includes('Mac') ? '⌘' : 'Ctrl'} + Shift + L</span></div>
              <div className="flex items-center justify-between"><span>切换右侧面板</span><span className="font-mono text-muted-foreground text-xs">{typeof navigator !== 'undefined' && navigator.platform.includes('Mac') ? '⌘' : 'Ctrl'} + Shift + I</span></div>
              <div className="flex items-center justify-between"><span>前移一层</span><span className="font-mono text-muted-foreground text-xs">{typeof navigator !== 'undefined' && navigator.platform.includes('Mac') ? '⌘' : 'Ctrl'} + ]</span></div>
              <div className="flex items-center justify-between"><span>后移一层</span><span className="font-mono text-muted-foreground text-xs">{typeof navigator !== 'undefined' && navigator.platform.includes('Mac') ? '⌘' : 'Ctrl'} + [</span></div>
              <div className="flex items-center justify-between"><span>置于顶层</span><span className="font-mono text-muted-foreground text-xs">{typeof navigator !== 'undefined' && navigator.platform.includes('Mac') ? '⌘' : 'Ctrl'} + Shift + ]</span></div>
              <div className="flex items-center justify-between"><span>置于底层</span><span className="font-mono text-muted-foreground text-xs">{typeof navigator !== 'undefined' && navigator.platform.includes('Mac') ? '⌘' : 'Ctrl'} + Shift + [</span></div>
              <div className="flex items-center justify-between"><span>删除图层</span><span className="font-mono text-muted-foreground text-xs">删除</span></div>
              <div className="flex items-center justify-between"><span>从中心调整大小</span><span className="font-mono text-muted-foreground text-xs">Alt + 拖动控制点</span></div>
              <div className="flex items-center justify-between"><span>保持宽高比</span><span className="font-mono text-muted-foreground text-xs">Shift + 拖动控制点</span></div>
            </div>
          </div>

          {/* Panels */}
          <div className="space-y-4">
            <h3 className="text-sm font-semibold text-muted-foreground uppercase tracking-wider">面板</h3>
            <div className="space-y-3 text-sm">
              <div className="flex items-center justify-between gap-3">
                <Label htmlFor="auto-close-panels" className="text-sm">窄屏时自动关闭右侧面板</Label>
                <Switch id="auto-close-panels" checked={!!autoClosePanels} onCheckedChange={(c) => setAutoClosePanels(!!c)} />
              </div>
              <div className="flex items-center justify-between">
                <span>左侧面板宽度</span>
                <span className="font-mono text-muted-foreground text-xs">{leftWidth ?? '—'} px</span>
              </div>
              <div className="flex items-center justify-between">
                <span>右侧面板宽度</span>
                <span className="font-mono text-muted-foreground text-xs">{rightWidth ?? '—'} px</span>
              </div>
              <div className="pt-2">
                <Button
                  variant="outline"
                  size="sm"
                  className="w-full"
                  onClick={() => {
                    setLeftWidth?.(320);
                    setRightWidth?.(400);
                  }}
                >
                  恢复默认
                </Button>
              </div>
            </div>
          </div>

          {/* Other */}
          <div className="space-y-4">
            <Button
              variant="outline"
              className="w-full"
              onClick={() => {
                if (typeof window !== 'undefined') {
                  window.dispatchEvent(new Event('caplay:start-onboarding' as any));
                }
                onClose();
              }}
              disabled={!showLeft || !showRight}
            >
              显示新手引导
            </Button>
          </div>

          {/* Version info */}
          <div className="pt-4 border-t space-y-3">
            <div className="text-xs text-muted-foreground text-center">
              {appVersion ? `当前版本：壁纸坊 ${appVersion}` : `Version: ${latestVersion ?? '...'}`}
            </div>
            <Button
              variant="outline"
              className="w-full"
              onClick={handleCheckUpdate}
              disabled={checkingUpdate}
            >
              {checkingUpdate ? "正在检查…" : "检查更新"}
            </Button>
            {updateCheckMessage && (
              <div className="text-xs text-muted-foreground text-center">
                {updateCheckMessage}
              </div>
            )}
          </div>
        </div>
      </div>
    </>,
    document.body
  );
}