"use client";


import { useEffect, useRef, useState } from "react";
import { useLocalStorage } from "@/hooks/use-local-storage";
import { useParams, useRouter } from "next/navigation";
import { EditorProvider, useEditor } from "@/components/editor/editor-context";
import { MenuBar } from "@/components/editor/menu-bar";
import { LayersPanel } from "@/components/editor/layers-panel";
import { StatesPanel } from "@/components/editor/states-panel";
import { Inspector } from "@/components/editor/inspector";
import { CanvasPreview } from "@/components/editor/canvas-preview";
import { ViewerPreview } from "@/components/editor/viewer-preview";
import { MobileBottomBar } from "@/components/editor/mobile-bottom-bar";
import EditorOnboarding from "@/components/editor/onboarding";
import { Toaster } from "@/components/ui/toaster";
import { getProject } from "@/lib/storage";
import { TimelineProvider } from "@/context/TimelineContext";
import { cn } from "@/lib/utils";
import { assetCache } from "@/hooks/use-asset-url";
import { viewerBuild } from "@/lib/viewer-version";

// 双击图层打开详情页的接线：监听 context 里的请求号，收到就按现有导航走——
// 手机竖屏切到检查器屏（和 MenuBar 右边按钮、检查器药丸按钮同一条路），
// 桌面端展开右侧检查器。只做导航，不碰图层选中（选中由画布 pointerdown 负责）。
function OpenLayerDetailListener({ onOpen }: { onOpen: () => void }) {
  const { openLayerDetailRequest } = useEditor();
  const onOpenRef = useRef(onOpen);
  onOpenRef.current = onOpen;
  const firstRun = useRef(true);
  useEffect(() => {
    if (firstRun.current) { firstRun.current = false; return; }
    if (openLayerDetailRequest > 0) onOpenRef.current();
  }, [openLayerDetailRequest]);
  return null;
}

export default function EditorPage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  // 静态导出只有 demo 一页，useParams 在离线包里会一直返回 demo，
  // 拿 demo 去读存储当然读不到图层。网址最后一段才是真实项目号，优先用它。
  const projectId = (typeof window !== "undefined"
    ? window.location.pathname.split("/").filter(Boolean).pop()
    : undefined) || params?.id;
  const [meta, setMeta] = useState<{ id: string; name: string; width: number; height: number; background?: string } | null>(null);
  const [uiDensity] = useLocalStorage<'default' | 'compact'>("caplay_settings_ui_density", 'compact');
  const [leftWidth, setLeftWidth] = useLocalStorage<number>("caplay_panel_left_width_v2", 224);
  const [rightWidth, setRightWidth] = useLocalStorage<number>("caplay_panel_right_width_v2", 256);
  const [autoClosePanels] = useLocalStorage<boolean>("caplay_settings_auto_close_panels", true);
  const leftPaneRef = useRef<HTMLDivElement | null>(null);
  const [showLeft, setShowLeft] = useState(true);
  const [showRight, setShowRight] = useState(true);

  const [isViewMode, setIsViewMode] = useState(false);
  // 预览从哪来：projects=壁纸坊项目页，editor=壁纸坊编辑页，
  // viewer-projects=壁纸坊里打开的查看器图库；没有就是查看器 App 本身。
  // 返回键按来源回原处，不把壁纸坊用户扔进查看器图库回不来。
  const [viewFrom, setViewFrom] = useState<string | null>(null);
  // 只看模式：从查看器点进来（?view=1）时不显示编辑面板，只看画布。
  // 用 window.location.search 读参数，不用 useSearchParams（静态导出下它会挂起）。
  useEffect(() => {
    try {
      const q = new URLSearchParams(window.location.search);
      setIsViewMode(q.get("view") === "1");
      setViewFrom(q.get("from"));
    } catch {}
  }, []);

  const containerRef = useRef<HTMLDivElement | null>(null);

  // Mobile portrait detection
  const [isMobilePortrait, setIsMobilePortrait] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia('(max-width: 768px) and (orientation: portrait)');
    const apply = () => setIsMobilePortrait(mq.matches);
    apply();
    mq.addEventListener?.('change', apply);
    return () => mq.removeEventListener?.('change', apply);
  }, []);

  // 横屏下面板收窄（左 240、右 260，拖拽下限，再窄就没法用了）：
  // iPad 横屏 1000-1399 是一档；手机横屏（<1000 横屏）也一样——视口窄、两边面板再不收
  // 就把画布挤没了，右栏直接出屏（932 宽视口实测右栏右沿到 1032，超出 100px）。
  // 已存的老宽度（左 320/右 400）也会被压到这个上限，不用清缓存；1400 以上大屏仍用存的宽度。
  // 窄竖屏也走这条：iPad 竖屏 820×1180 原来沿用全宽面板（左 260+右 320），
  // 画布只剩约 110px 一条瘦缝、底栏按钮也被截断（2026-12-09 用户问“画布那么瘦”）。
  // 1000 以下竖屏同样压到左 240、右 260，画布回到约 272px、看得全；
  // 1000 以上竖屏（1024×1366 全宽面板也能剩 396px 画布）不动。
  // 手机竖屏（≤768）用全屏切换布局，不走这里。
  const [isNarrowWide, setIsNarrowWide] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia('(max-width: 1399px) and (orientation: landscape), (max-width: 999px) and (orientation: portrait)');
    const apply = () => setIsNarrowWide(mq.matches);
    apply();
    mq.addEventListener?.('change', apply);
    return () => mq.removeEventListener?.('change', apply);
  }, []);
  const effLeftWidth = Math.max(180, Math.min(leftWidth, 380));
  const effRightWidth = Math.max(200, Math.min(rightWidth, 400));

  // 左栏顶栏三个按钮所有视口都收窄成一排（用户定），不用再按手机横屏双面板判断。

  const [isWideDesktop, setIsWideDesktop] = useState(false);
  useEffect(() => {
    // 大哥定：iPad 上两边面板都要默认开着、手动才能关。iPad 横屏宽约 1180-1366，原 1250 阈值会把 11 寸 iPad 挡在外面，降到 1000 就能让 iPad 横屏也两边全开，手机横屏（<1000）不受影响
    const mq = window.matchMedia('(min-width: 1000px)');
    const apply = () => {
      const matches = mq.matches;
      setIsWideDesktop(matches);
      if (autoClosePanels) {
        if (matches) {
          setShowLeft(true);
          setShowRight(true);
        } else if (isMobilePortrait) {
          setShowRight(false);
        } else {
          setShowLeft(true);
          setShowRight(true);
        }
      } else if (matches) {
        setShowLeft(true);
        setShowRight(true);
      }
    };
    apply();
    mq.addEventListener?.('change', apply);
    return () => mq.removeEventListener?.('change', apply);
  }, [autoClosePanels, isMobilePortrait]);

  type PanelKey = 'layers_states' | 'inspector';
  const [mobilePanelScreen, setMobilePanelScreen] = useState<PanelKey>('layers_states');
  const [mobileView, setMobileView] = useState<'canvas' | 'panels'>('canvas');

  useEffect(() => {
    const hasOpenDialog = () => document.querySelector('[role="dialog"]') !== null;

    if (isMobilePortrait && mobileView === 'canvas' && !hasOpenDialog()) {
      document.body.style.overflow = 'hidden';
      document.body.style.position = 'fixed';
      document.body.style.width = '100%';
      document.body.style.height = '100%';
    } else {
      document.body.style.overflow = '';
      document.body.style.position = '';
      document.body.style.width = '';
      document.body.style.height = '';
    }

    const observer = new MutationObserver(() => {
      if (isMobilePortrait && mobileView === 'canvas') {
        if (hasOpenDialog()) {
          document.body.style.overflow = '';
          document.body.style.position = '';
          document.body.style.width = '';
          document.body.style.height = '';
        } else {
          document.body.style.overflow = 'hidden';
          document.body.style.position = 'fixed';
          document.body.style.width = '100%';
          document.body.style.height = '100%';
        }
      }
    });

    observer.observe(document.body, { childList: true, subtree: true });

    return () => {
      observer.disconnect();
      document.body.style.overflow = '';
      document.body.style.position = '';
      document.body.style.width = '';
      document.body.style.height = '';
    };
  }, [isMobilePortrait, mobileView]);
  const mobileContainerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!projectId) return;
    assetCache.clear();
    (async () => {
      try {
        // 离线包里静态路由只有一个 demo 页，真实项目号可能和路由参数对不上：
        // 先按号查，查不到就用本机已有的项目兜底（只有一个项目时一定是它），
        // 实在一个项目都没有才回列表，不再一查不到就静默弹回。
        const { listProjects } = await import("@/lib/storage");
        let p = await getProject(projectId);
        if (!p) {
          const all = await listProjects();
          const byPath = window.location.pathname.split("/").filter(Boolean).pop();
          p = all.find((x: any) => x.id === byPath) || all.find((x: any) => x.id === projectId) || (all.length === 1 ? all[0] : undefined);
        }
        if (!p) {
          router.replace("/projects");
          return;
        }
        setMeta({ id: p.id, name: p.name, width: p.width ?? 390, height: p.height ?? 844 });
      } catch {
        router.replace("/projects");
      }
    })();
  }, [projectId]);

  if (!projectId || !meta) return null;

  // 只看模式：锁屏预览 + 大播放/暂停 + 可调时钟 + 保存预览视频（见 ViewerPreview）。
  if (isViewMode) {
    return (
      <EditorProvider projectId={projectId} initialMeta={meta}>
        <TimelineProvider>
          <ViewerPreview
            projectName={meta?.name ?? "壁纸"}
            inEditor={viewFrom === "projects" || viewFrom === "editor" || viewFrom === "viewer-projects"}
            onBack={() => {
              if (viewFrom === "projects") window.location.href = "/projects.html";
              else if (viewFrom === "editor") window.location.href = `/editor/${projectId}`;
              else if (viewFrom === "viewer-projects") window.location.href = "/viewer.html?from=projects";
              else window.location.href = `/viewer?v=${viewerBuild()}`;
            }}
          />
        </TimelineProvider>
      </EditorProvider>
    );
  }

  return (
    <EditorProvider projectId={projectId} initialMeta={meta}>
      <TimelineProvider>
        <div
          className={cn("flex flex-col", uiDensity === "compact" && "ui-compact")}
          style={{ height: `calc(100dvh - var(--unofficial-banner-height, 0px))` }}
          ref={containerRef}
        >
          <OpenLayerDetailListener
            onOpen={() => {
              if (isMobilePortrait) { setMobilePanelScreen('inspector'); setMobileView('panels'); }
              else { setShowRight(true); }
            }}
          />
          <MenuBar
            projectId={projectId}
            showLeft={showLeft}
            showRight={showRight}
            toggleLeft={() => {
              if (isMobilePortrait) { setMobilePanelScreen('layers_states'); setMobileView('panels'); return; }
              setShowLeft((v) => !v);
            }}
            toggleRight={() => {
              if (isMobilePortrait) { setMobilePanelScreen('inspector'); setMobileView('panels'); return; }
              setShowRight((v) => !v);
            }}
            leftWidth={leftWidth}
            rightWidth={rightWidth}
            setLeftWidth={setLeftWidth}
            setRightWidth={setRightWidth}
          />
          <div className="flex-1 min-h-0 px-1.5 py-1.5 overflow-hidden">
            {isMobilePortrait ? (
              // Mobile portrait layout -  toggle between full canvas or full panel screen
              <div className="h-full w-full flex flex-col" ref={mobileContainerRef}>
                {mobileView === 'canvas' ? (
                  <div className="min-h-0 flex-1 pb-16">
                    <CanvasPreview />
                  </div>
                ) : (
                  <div className="min-h-0 flex-1 overflow-hidden pb-16">
                    <div className="flex items-center justify-center gap-2 mb-2">
                      <button
                        className={`caplay-pill px-3 py-1 text-sm border ${mobilePanelScreen === 'layers_states' ? 'bg-accent text-accent-foreground' : 'bg-background'}`}
                        onClick={() => setMobilePanelScreen('layers_states')}
                      >图层/状态</button>
                      <button
                        className={`caplay-pill px-3 py-1 text-sm border ${mobilePanelScreen === 'inspector' ? 'bg-accent text-accent-foreground' : 'bg-background'}`}
                        onClick={() => setMobilePanelScreen('inspector')}
                      >检查器</button>
                    </div>
                    <div className="h-full overflow-auto">
                      {mobilePanelScreen === 'layers_states' ? (
                        <div className="caplay-glass min-h-0 flex flex-col overflow-hidden">
                          <div className="flex-1 min-h-0 overflow-hidden">
                            <LayersPanel bare />
                          </div>
                          <div className="h-px shrink-0 bg-border/60 mx-3" />
                          <div className="shrink-0 overflow-hidden" style={{ height: 240 }}>
                            <StatesPanel bare />
                          </div>
                        </div>
                      ) : (
                        <Inspector />
                      )}
                    </div>
                  </div>
                )}
                <MobileBottomBar mobileView={mobileView} setMobileView={setMobileView} />
              </div>
            ) : (
              // Desktop/tablet layout: original side panels
              <div className="h-full min-h-0 w-full flex gap-1 p-0.5" data-both-panels={showLeft && showRight ? "true" : "false"}>
                {showLeft && (
                  <>
                    {/* 左栏：图层 + 状态合并成一个液态玻璃卡片，中间一条分隔线，不再分两张卡片、不用分隔条拖拽 */}
                    <div data-layers-pane className="caplay-glass caplay-no-right-border h-full max-h-full min-h-0 flex-shrink-0 overflow-hidden" style={{ width: effLeftWidth }}>
                      <div ref={leftPaneRef} className="h-full max-h-full min-h-0 flex flex-col overflow-hidden">
                        <div className="flex-1 min-h-0 overflow-hidden">
                          <LayersPanel bare />
                        </div>
                        <div className="h-px shrink-0 bg-border/60 mx-3" />
                        <div className="shrink-0 overflow-hidden" style={{ height: 216, maxHeight: '30dvh' }}>
                          <StatesPanel bare />
                        </div>
                      </div>
                    </div>
                    <div
                      className="relative w-2 mx-0 h-full self-stretch cursor-col-resize flex-shrink-0 border-0 bg-transparent"
                      onMouseDown={(e) => {
                        e.preventDefault();
                        const startX = e.clientX;
                        const start = leftWidth;
                        const onMove = (ev: MouseEvent) => {
                          const dx = ev.clientX - startX;
                          const next = Math.max(180, Math.min(380, start + dx));
                          setLeftWidth(next);
                        };
                        const onUp = () => {
                          window.removeEventListener('mousemove', onMove);
                          window.removeEventListener('mouseup', onUp);
                        };
                        window.addEventListener('mousemove', onMove);
                        window.addEventListener('mouseup', onUp);
                      }}
                      aria-label="调整左栏宽度"
                    />
                  </>
                )}

                {/* 中间画布列必须能缩到内容最小宽以下（min-w-0），不然横屏窄视口下
                    画布列顶着最小宽不让位，整排宽度超视口、右栏被推出屏外。 */}
                <div className="min-h-0 min-w-0 flex-1">
                  <CanvasPreview />
                </div>

                {showRight && (
                  <>
                    <div
                      className="relative w-2 mx-0 h-full self-stretch cursor-col-resize flex-shrink-0"
                      onMouseDown={(e) => {
                        e.preventDefault();
                        const startX = e.clientX;
                        const start = rightWidth;
                        const onMove = (ev: MouseEvent) => {
                          const dx = startX - ev.clientX;
                          const next = Math.max(200, Math.min(400, start + dx));
                          setRightWidth(next);
                        };
                        const onUp = () => {
                          window.removeEventListener('mousemove', onMove);
                          window.removeEventListener('mouseup', onUp);
                        };
                        window.addEventListener('mousemove', onMove);
                        window.addEventListener('mouseup', onUp);
                      }}
                      aria-label="调整右栏宽度"
                    />

                    <div data-inspector-pane className="caplay-glass relative h-full max-h-full min-h-0 flex-shrink-0 self-stretch overflow-hidden" style={{ width: effRightWidth }}>
                      <Inspector />
                    </div>
                  </>
                )}
              </div>
            )}
          </div>
          {/* Onboarding overlay (portal) */}
          <EditorOnboarding showLeft={showLeft} showRight={showRight} />
          {/* 编辑器里的 toast（导入盖不住提示、导出失败等）靠它显示：根布局里没挂，列表页只挂了自己那份。 */}
          <Toaster />
        </div>
      </TimelineProvider>
    </EditorProvider>
  );
}
