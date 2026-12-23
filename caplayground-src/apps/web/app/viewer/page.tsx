"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import JSZip from "jszip";
import { LayoutGrid, List, Settings, Plus, ChevronRight, ChevronLeft, Images, LoaderCircle, TriangleAlert } from "lucide-react";
import { useLocalStorage } from "@/hooks/use-local-storage";
import { ensureUniqueProjectName, createProject, listProjects, deleteProject } from "@/lib/storage";
import { nsSave, nsSaveVerified, nsLoadBytesIfExists } from "@/lib/native-storage";
import { emptyProjectJsonDoc, normalizeLayerSrcTree, jsonToProjectDoc, mergeLayeredDepthDocs } from "@/lib/project-json";
import type { AnyLayer } from "@/lib/ca/types";
import type { ProjectJson, ProjectJsonDoc } from "@/lib/project-json";
import type { CAAsset } from "@/lib/ca/types";
import { viewerBuild, viewerVersionLabel } from "@/lib/viewer-version";

// 壁纸查看器：导入一个装满 .tendies / .tendiesx / .tendiex 的 zip，每张壁纸都能点开看交互效果。
// .tendiesx / .tendiex 和 .tendies 走同一套解包（zip 或加密包），只是扩展名不同。
// 导入后每张壁纸存成一个项目（和编辑器同一套项目系统），点开进编辑器的
// 只看模式（?view=1），只看不动手改。
//
// 图库性能（v2 重做，之前卡死黑屏的根因）：
// 1. 每张壁纸导入时画一张小图 thumb.jpg（约 240px 宽），图库只显示小图，
//    不再每张卡片都跑 ProjectThumb（整棵图层树 + 全尺寸原图 + ResizeObserver）。
// 2. 缩略图懒加载：只有滑到眼前的卡片才读图，滑走的不读。
// 3. 左滑删除不再每动一像素就 setState 重渲染整个图库，改走 ref 直接改卡片样式，
//    松手那一下才决定删不删。
type ViewerProject = { id: string; name: string; createdAt: string; width?: number; height?: number; sizeBytes?: number };

// 保存视频的目录（Documents 下的文件夹名，存在本地，下次打开还记得）。
export const VIEWER_SAVE_DIR_KEY = "caplay_viewer_save_dir";
export const DEFAULT_VIEWER_SAVE_DIR = "预览视频";
export function getViewerSaveDir(): string {
  try {
    return (localStorage.getItem(VIEWER_SAVE_DIR_KEY) || DEFAULT_VIEWER_SAVE_DIR).trim() || DEFAULT_VIEWER_SAVE_DIR;
  } catch {
    return DEFAULT_VIEWER_SAVE_DIR;
  }
}


// 日期统一成 2026/12/21 这种一眼能扫的写法。
function formatViewerDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return `${d.getFullYear()}/${d.getMonth() + 1}/${d.getDate()}`;
}
// 缩略图兜底渐变的色相：按名字算，同一张壁纸每次颜色一样。
function fallbackHue(name: string): number {
  let h = 0;
  for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) % 360;
  return h;
}

export default function ViewerPage() {
  const [projects, setProjects] = useState<ViewerProject[]>([]);
  // 每张卡片的缩略图地址（thumb.jpg 的 object URL），只有滑到眼前才读。
  const [thumbUrls, setThumbUrls] = useState<Record<string, string>>({});
  const [importing, setImporting] = useState(false);
  const [importStatus, setImportStatus] = useState("");
  const [error, setError] = useState("");
  const zipInputRef = useRef<HTMLInputElement | null>(null);
  // 保存视频目录设置。
  const [saveDir, setSaveDir] = useState(DEFAULT_VIEWER_SAVE_DIR);
  // 网格 / 列表两种看法，记住上次选的（和时钟设置同一族本地存储键）。
  const [layout, setLayout] = useLocalStorage<string>("caplay_viewer_layout", "grid");
  // 缩略图读不到/坏了的壁纸：显示渐变底 + 名字首字，不出黑块白块。
  const [thumbFailed, setThumbFailed] = useState<Record<string, boolean>>({});
  const [showSettings, setShowSettings] = useState(false);
  // 顶栏显示版本号：装的是哪一版一眼确认（build18 跑旧网页时界面没号、只能猜）。
  const [versionLabel, setVersionLabel] = useState("");
  // 从壁纸坊项目页进来（?from=projects）：顶上出“项目”返回键，
  // 查看器版本号藏掉（那是查看器 App 的号，壁纸坊里显示会混）。
  // 查看器 App 自己打开没有这个参数，界面和原来一模一样。
  const [fromProjects, setFromProjects] = useState(false);
  useEffect(() => {
    try {
      const from = new URLSearchParams(window.location.search).get("from");
      if (from === "projects") { setFromProjects(true); return; }
    } catch {}
    setVersionLabel(viewerVersionLabel());
  }, []);
  // 左滑删除：只用 ref 跟手，不走 React 状态，滚动时不重渲染图库。
  const cardRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const swipeRef = useRef<{ id: string; startX: number; dx: number; moved: boolean } | null>(null);
  const justSwipedIdRef = useRef<string | null>(null);
  const thumbLoadingRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    setSaveDir(getViewerSaveDir());
  }, []);

  const saveSaveDir = (v: string) => {
    const clean = v.trim() || DEFAULT_VIEWER_SAVE_DIR;
    setSaveDir(clean);
    try {
      localStorage.setItem(VIEWER_SAVE_DIR_KEY, clean);
    } catch { /* 存不上就用这次填的 */ }
  };

  // 删壁纸：删的是导入后存在手机里的那份（项目 + 图片），删了手机里就没有了。
  // 重新导入 zip 还能再回来。
  const handleDeleteProject = useCallback(async (id: string, name: string) => {
    try {
      await deleteProject(id);
      setProjects((prev) => prev.filter((p) => p.id !== id));
      setThumbUrls((prev) => {
        const next = { ...prev };
        if (next[id]) URL.revokeObjectURL(next[id]);
        delete next[id];
        return next;
      });
      setImportStatus(`已删除「${name}」。`);
    } catch (e) {
      console.error("delete failed", e);
      setError(`删除「${name}」失败，请重试。`);
    }
  }, []);

  const refreshProjects = useCallback(async () => {
    const list = await listProjects();
    const sorted = [...list].sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
    setProjects(sorted.map(p => ({ id: p.id, name: p.name, createdAt: p.createdAt, width: p.width, height: p.height, sizeBytes: p.sizeBytes })));
  }, []);

  useEffect(() => { refreshProjects(); }, [refreshProjects]);

  // 读一张卡片的缩略图：有 thumb.jpg 就直接用；老项目没有就现画一张存下来再用。
  const loadThumb = useCallback(async (project: ViewerProject) => {
    if (thumbUrls[project.id] || thumbLoadingRef.current.has(project.id)) return;
    thumbLoadingRef.current.add(project.id);
    try {
      let buf = await nsLoadBytesIfExists(project.id, "thumb.jpg");
      if (!buf) {
        // 老项目没小图：读 project.json 现画一张（只画一次，存下来以后直接用）。
        const { nsLoadTextIfExists } = await import("@/lib/native-storage");
        const pjText = await nsLoadTextIfExists(project.id, "project.json");
        if (pjText) {
          const parsed = jsonToProjectDoc(JSON.parse(pjText), { id: project.id, name: project.name, width: project.width || 390, height: project.height || 844 } as any);
          const { generateViewerThumb } = await import("@/lib/viewer-thumb");
          const blob = await generateViewerThumb(parsed, project.id);
          await nsSave(project.id, "thumb.jpg", blob, { verify: false });
          buf = await blob.arrayBuffer();
        }
      }
      if (buf) {
        const url = URL.createObjectURL(new Blob([buf], { type: "image/jpeg" }));
        setThumbUrls((prev) => ({ ...prev, [project.id]: url }));
      } else {
        // 这张实在没小图：走渐变兜底，不留黑块白块。
        setThumbFailed((prev) => ({ ...prev, [project.id]: true }));
      }
    } catch {
      setThumbFailed((prev) => ({ ...prev, [project.id]: true }));
    }
    finally {
      thumbLoadingRef.current.delete(project.id);
    }
  }, [thumbUrls]);

  // 懒加载：只有进入视口的卡片才读缩略图。
  const observerRef = useRef<IntersectionObserver | null>(null);
  const observeCard = useCallback((el: HTMLDivElement | null, project: ViewerProject) => {
    if (!el) return;
    cardRefs.current[project.id] = el;
    if (!observerRef.current) {
      observerRef.current = new IntersectionObserver((entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          const id = (entry.target as HTMLElement).dataset.projectId;
          const p = projects.find((x) => x.id === id);
          if (p) loadThumb(p);
        }
      }, { rootMargin: "200px" });
    }
    observerRef.current.observe(el);
  }, [loadThumb, projects]);

  useEffect(() => () => {
    observerRef.current?.disconnect();
    Object.values(thumbUrls).forEach((u) => URL.revokeObjectURL(u));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 和编辑器导入同一套逻辑：.tendies 解包 → 建项目 → 存图 → 存 project.json → 画小图。
  const importTendiesBlob = useCallback(async (blob: Blob, filename: string) => {
    const { unpackTendies } = await import('@/lib/ca/ca-file');
    const tendies = await unpackTendies(blob);
    const id = Date.now().toString() + Math.floor(Math.random() * 1000).toString();
    const fileName = filename.replace(/\.(ca|tendies|tendiesx|tendiex)$/i, '');
    const name = await ensureUniqueProjectName(fileName);
    const width = Math.round(tendies.project.width);
    const height = Math.round(tendies.project.height);
    const gyroEnabled = !!tendies.wallpaper || !!tendies.depthSignal;
    await createProject({ id, name, createdAt: new Date().toISOString(), width, height, gyroEnabled, sizeBytes: blob.size });

    const toDoc = (bundle: { root: AnyLayer; assets?: Record<string, CAAsset>; states?: string[]; stateOverrides?: any; stateTransitions?: any; wallpaperParallaxGroups?: any } | undefined): ProjectJsonDoc => {
      if (!bundle) return emptyProjectJsonDoc();
      const root = bundle.root as any;
      const layers = Array.isArray(root.children) ? root.children : (root ? [root] : []);
      return {
        layers: normalizeLayerSrcTree(layers),
        selectedId: null,
        states: bundle.states?.length ? bundle.states : ["Locked", "Unlock", "Sleep"],
        stateOverrides: bundle.stateOverrides || {},
        activeState: "Base State",
        appearanceSplit: false,
        appearanceMode: "light",
        wallpaperParallaxGroups: bundle.wallpaperParallaxGroups,
        stateTransitions: bundle.stateTransitions,
      };
    };
    const bgRoot = (tendies.background?.root || tendies.floating?.root) as any;
    const background = bgRoot?.backgroundColor ?? "#0b0e14";
    const { docs } = mergeLayeredDepthDocs(
      { background: toDoc(tendies.background), floating: toDoc(tendies.floating), wallpaper: toDoc(tendies.wallpaper) },
      { width, height, background, force: !!tendies.depthSignal && !tendies.wallpaper }
    );
    const json: ProjectJson = {
      version: 1,
      meta: { id, name, width, height, background, geometryFlipped: tendies.project.geometryFlipped, gyroEnabled },
      activeCA: gyroEnabled ? "wallpaper" : "floating",
      docs,
    };
    const written = new Set<string>();
    const bundles = [tendies.floating, tendies.background, tendies.wallpaper];
    const assetJobs: Array<{ filename: string; data: Blob }> = [];
    for (const bundle of bundles) {
      const assets = (bundle?.assets || {}) as Record<string, CAAsset>;
      for (const [filename, asset] of Object.entries(assets)) {
        if (written.has(filename)) continue;
        written.add(filename);
        assetJobs.push({ filename, data: asset.data instanceof Blob ? asset.data : new Blob([asset.data as ArrayBuffer]) });
      }
    }
    // 素材并行写（6 路），不再一个等一个；原包同时开始写，不排在素材后面。
    const originalPromise = nsSave(id, "original.tendies", blob, { verify: false }).catch(() => null);
    let assetCursor = 0;
    await Promise.all(Array.from({ length: Math.min(6, assetJobs.length) }, async () => {
      while (assetCursor < assetJobs.length) {
        const job = assetJobs[assetCursor++];
        await nsSave(id, `assets/${job.filename}`, job.data, { verify: false });
      }
    }));
    await nsSaveVerified(id, "project.json", JSON.stringify(json));
    // 分享用：把原包原样存一份，分享时直接发这个原包，UUID 和内容都不变，
    // 安装器那边才能按包比对去重（只看名字会误判）。
    await originalPromise; /* 原包存不下不影响导入，只是分享时拿不到原包 */
    // 导入时顺手画一张小图，图库打开直接显示，不用再现算。
    try {
      const { generateViewerThumb } = await import("@/lib/viewer-thumb");
      const thumb = await generateViewerThumb(json as any, id);
      await nsSave(id, "thumb.jpg", thumb, { verify: false });
    } catch { /* 小图画不出来不影响导入，图库里那张先空着 */ }
    return { id, name };
  }, []);

  // 原生分享桥：用户在“文件”里把 zip 分享到查看器时，App 把 base64 发过来。
  // 和上面文件选择框走同一套导入逻辑（zip → 每个 .tendies 成一个项目）。
  // 分批导入：每导完一张让出主线程一次，界面不卡、进度一直动。
  const importZipBlob = useCallback(async (blob: Blob) => {
    const zip = await JSZip.loadAsync(blob);
    const tendiesNames = Object.keys(zip.files).filter(n => /\.(tendiesx?|tendiex)$/i.test(n) && !zip.files[n].dir);
    if (tendiesNames.length === 0) {
      setError("这个 zip 里没有 .tendies / .tendiesx / .tendiex 壁纸包。");
      return 0;
    }
    let ok = 0;
    let fail = 0;
    for (let i = 0; i < tendiesNames.length; i++) {
      const name = tendiesNames[i];
      setImportStatus(`正在导入 ${i + 1}/${tendiesNames.length}：${name}`);
      try {
        const b = await zip.files[name].async("blob");
        await importTendiesBlob(b, name.split("/").pop() || name);
        ok++;
      } catch (err) {
        console.error("import failed", name, err);
        fail++;
      }
      // 让出主线程，导入多张时界面不卡死。
      await new Promise((r) => setTimeout(r, 0));
    }
    setImportStatus(`导入完成：成功 ${ok} 个${fail ? `，失败 ${fail} 个` : ""}。`);
    await refreshProjects();
    return ok;
  }, [importTendiesBlob, refreshProjects]);

  useEffect(() => {
    (window as any).__nativeImportZip = async (base64: string, filename: string) => {
      setError("");
      setImporting(true);
      try {
        const bin = atob(base64);
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        const blob = new Blob([bytes], { type: "application/zip" });
        // 单个 .tendies 也能直接分享进来，不一定是 zip。
        if (/\.(tendiesx?|tendiex)$/i.test(filename)) {
          await importTendiesBlob(blob, filename);
          setImportStatus("导入完成：成功 1 个。");
          await refreshProjects();
        } else {
          await importZipBlob(blob);
        }
      } catch (err) {
        console.error("native zip import failed", err);
        setError("这个文件打不开，请确认它是装满 .tendies 的 zip。");
      } finally {
        setImporting(false);
      }
    };
    return () => { delete (window as any).__nativeImportZip; };
  }, [importZipBlob, importTendiesBlob, refreshProjects]);

  const handleZipChange: React.ChangeEventHandler<HTMLInputElement> = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setError("");
    setImporting(true);
    try {
      // 单个 .tendies 也能直接选进来。
      if (/\.(tendiesx?|tendiex)$/i.test(file.name)) {
        await importTendiesBlob(file, file.name);
        setImportStatus("导入完成：成功 1 个。");
        await refreshProjects();
      } else {
        await importZipBlob(file);
      }
    } catch (err) {
      console.error("zip import failed", err);
      setError("这个文件打不开，请确认它是装满 .tendies 的 zip。");
    } finally {
      setImporting(false);
      if (zipInputRef.current) zipInputRef.current.value = "";
    }
  };

  // 左滑删除的手势：只用 ref 跟手，滚动时不触发 React 重渲染。
  // 只有手指明确往左滑（横向为主、超过 10px）才跟手；上下滑、轻点都不跟。
  const onCardTouchStart = (e: React.TouchEvent, project: ViewerProject) => {
    const t = e.touches[0];
    swipeRef.current = { id: project.id, startX: t.clientX, dx: 0, moved: false };
    justSwipedIdRef.current = null;
  };
  const onCardTouchMove = (e: React.TouchEvent, project: ViewerProject) => {
    const s = swipeRef.current;
    if (!s || s.id !== project.id) return;
    const t = e.touches[0];
    const dx = t.clientX - s.startX;
    if (dx < -10) {
      s.moved = true;
      s.dx = dx;
      justSwipedIdRef.current = project.id;
      const el = cardRefs.current[project.id];
      if (el) {
        el.style.transform = `translateX(${dx}px)`;
        el.style.opacity = String(Math.max(0.25, 1 + dx / 160));
        el.style.transition = "none";
      }
    }
  };
  const onCardTouchEnd = (project: ViewerProject) => {
    const s = swipeRef.current;
    swipeRef.current = null;
    const el = cardRefs.current[project.id];
    if (el) {
      el.style.transition = "transform 0.2s ease, opacity 0.2s ease";
      el.style.transform = "";
      el.style.opacity = "";
    }
    if (s && s.id === project.id && s.moved && s.dx <= -80) {
      handleDeleteProject(project.id, project.name);
    }
  };

  const isList = layout === "list";
  const openProject = (project: ViewerProject) => {
    // 左滑刚结束别当成点开（只拦被滑过的那张）。
    if (justSwipedIdRef.current === project.id) { justSwipedIdRef.current = null; return; }
    // 跳转带版本号：第二跳也绕开旧网页缓存，不然点开的还是旧界面。
    // 从壁纸坊进来时带 from=viewer-projects，预览返回回到这个图库。
    window.location.href = fromProjects
      ? `/editor/${project.id}?view=1&from=viewer-projects`
      : `/editor/${project.id}?view=1&v=${viewerBuild()}`;
  };
  const swipeProps = (project: ViewerProject) => ({
    "data-project-id": project.id,
    style: { touchAction: "pan-y" as const },
    onTouchStart: (e: React.TouchEvent) => onCardTouchStart(e, project),
    onTouchMove: (e: React.TouchEvent) => onCardTouchMove(e, project),
    onTouchEnd: () => onCardTouchEnd(project),
    onClick: () => openProject(project),
  });
  const thumbView = (project: ViewerProject, big: boolean) => {
    const url = thumbUrls[project.id];
    if (url && !thumbFailed[project.id]) {
      return (
        <img
          src={url}
          alt={project.name}
          draggable={false}
          loading="lazy"
          className="absolute inset-0 h-full w-full object-cover"
          onError={() => setThumbFailed((prev) => ({ ...prev, [project.id]: true }))}
        />
      );
    }
    if (thumbFailed[project.id]) {
      // 缩略图生成失败兜底：按名字取一个色相的渐变底 + 首字，不出黑块白块。
      const hue = fallbackHue(project.name);
      return (
        <div
          className="absolute inset-0 flex items-center justify-center"
          style={{ background: `linear-gradient(160deg, hsl(${hue} 55% 32%), hsl(${(hue + 50) % 360} 60% 14%))` }}
        >
          <span style={{ fontSize: big ? 56 : 20, fontWeight: 600, color: "rgba(255,255,255,0.85)" }}>
            {project.name.trim().charAt(0) || "壁"}
          </span>
        </div>
      );
    }
    return <div className="viewer-shimmer absolute inset-0" />;
  };

  return (
    <div className="viewer-shell min-h-[100dvh]">
      {/* 顶栏：标题 + 张数，右边收进网格/列表切换、设置、导入，全部液态玻璃。 */}
      <header className="viewer-header sticky top-0 z-40">
        <div
          className="mx-auto flex w-full max-w-[1180px] items-center gap-1 px-2.5 pb-1 sm:gap-1.5 sm:px-4"
          style={{ paddingTop: "max(4px, env(safe-area-inset-top))" }}
        >
          {fromProjects && (
            <button
              className="viewer-icon-btn shrink-0"
              onClick={() => { window.location.href = "/projects.html"; }}
              aria-label="返回项目"
            >
              <ChevronLeft className="h-[18px] w-[18px]" />
            </button>
          )}
          <div className="min-w-0 flex-1">
            <h1 className="viewer-title truncate text-[15px] font-semibold leading-tight tracking-tight sm:text-[16px]">壁纸查看器</h1>
            <p className="text-[11px] leading-tight" style={{ color: "var(--v-muted)" }}>
              {projects.length > 0 ? `${projects.length} 张壁纸` : "还没有壁纸"}
              {versionLabel && <span data-viewer-build> · {versionLabel}</span>}
            </p>
          </div>
          <div className="viewer-seg" role="group" aria-label="显示方式">
            <button data-on={!isList} onClick={() => setLayout("grid")} aria-label="网格显示" aria-pressed={!isList}>
              <LayoutGrid className="h-4 w-4" />
            </button>
            <button data-on={isList} onClick={() => setLayout("list")} aria-label="列表显示" aria-pressed={isList}>
              <List className="h-4 w-4" />
            </button>
          </div>
          <button
            className="viewer-icon-btn"
            data-on={showSettings}
            onClick={() => setShowSettings((v) => !v)}
            aria-label="设置"
            aria-expanded={showSettings}
          >
            <Settings className="h-[18px] w-[18px]" />
          </button>
          <button className="viewer-import-btn" onClick={() => zipInputRef.current?.click()} disabled={importing}>
            {importing ? <LoaderCircle className="h-[18px] w-[18px] animate-spin" /> : <Plus className="h-4 w-4" strokeWidth={2.6} />}
            {importing ? "导入中" : "导入"}
          </button>
          <input
            ref={zipInputRef}
            type="file"
            accept=".zip,.tendies,.tendiesx,.tendiex"
            className="hidden"
            onChange={handleZipChange}
          />
        </div>
      </header>

      <main
        className="mx-auto w-full max-w-[1180px] px-2.5 pt-1.5 sm:px-4"
        style={{ paddingBottom: "calc(18px + env(safe-area-inset-bottom))" }}
      >
        {showSettings && (
          <section className="viewer-glass mb-2 rounded-[14px] p-2" aria-label="设置">
            <label className="flex items-center gap-2">
              <span className="shrink-0 text-[12px] font-medium">保存视频目录</span>
              <input
                type="text"
                value={saveDir}
                onChange={(e) => saveSaveDir(e.target.value)}
                className="viewer-input min-w-0 flex-1 rounded-full px-2.5 py-1 text-[12px]"
                placeholder="预览视频"
              />
            </label>
            <p className="mt-1 text-[10px] leading-relaxed" style={{ color: "var(--v-muted)" }}>
              {fromProjects ? "保存预览视频时直接存到手机“文件”→“我的 iPhone”→“壁纸坊”→这个文件夹里，不再每次弹分享单。改个名字就是换个文件夹。" : "保存预览视频时直接存到手机“文件”→“我的 iPhone”→“壁纸查看器”→这个文件夹里，不再每次弹分享单。改个名字就是换个文件夹。"}
            </p>
          </section>
        )}

        {(importing || importStatus) && (
          <div className="viewer-glass mb-2 flex items-center gap-1.5 rounded-full px-2.5 py-1" role="status">
            {importing && <LoaderCircle className="h-4 w-4 shrink-0 animate-spin" style={{ color: "var(--v-accent)" }} />}
            <p className="min-w-0 truncate text-[13px]">{importStatus || "正在导入…"}</p>
          </div>
        )}
        {error && (
          <div
            className="mb-2 flex items-center gap-1.5 rounded-full px-2.5 py-1"
            role="alert"
            style={{ background: "rgba(255,69,58,0.14)", border: "1px solid rgba(255,69,58,0.35)" }}
          >
            <TriangleAlert className="h-4 w-4 shrink-0" style={{ color: "#ff9d97" }} />
            <p className="min-w-0 text-[13px]" style={{ color: "#ffd7d4" }}>{error}</p>
          </div>
        )}

        {projects.length === 0 ? (
          <div className="flex flex-col items-center px-6 py-12 text-center">
            <div className="viewer-glass flex h-[60px] w-[60px] items-center justify-center rounded-[18px]">
              <Images className="h-7 w-7" style={{ color: "var(--v-accent)" }} strokeWidth={1.6} />
            </div>
            <p className="mt-3.5 text-[16px] font-semibold">还没有壁纸</p>
            <p className="mt-1.5 max-w-[300px] text-[13px] leading-relaxed" style={{ color: "var(--v-muted)" }}>
              点右上角“导入”，选一个装满壁纸包的 zip，导入后点任意一张就能看它的锁屏效果。
            </p>
            <button className="viewer-import-btn mt-4" onClick={() => zipInputRef.current?.click()} disabled={importing}>
              <Plus className="h-4 w-4" strokeWidth={2.6} />
              导入壁纸包
            </button>
          </div>
        ) : isList ? (
          /* 列表：文件名第一、日期第二，一行紧凑扫得清；小竖图只作辅助识别。 */
          <div
            className="mx-auto w-full max-w-[760px] overflow-hidden rounded-[16px]"
            style={{ background: "rgba(255,255,255,0.035)", border: "1px solid var(--v-line)" }}
          >
            {projects.map((project, i) => (
              <div
                key={project.id}
                ref={(el) => observeCard(el, project)}
                {...swipeProps(project)}
                className="viewer-row relative flex h-[46px] cursor-pointer select-none items-center gap-2 px-2"
                style={{
                  touchAction: "pan-y",
                  animationDelay: `${Math.min(i, 12) * 28}ms`,
                  borderTop: i === 0 ? undefined : "1px solid rgba(255,255,255,0.06)",
                }}
              >
                <div className="relative h-[38px] w-[22px] shrink-0 overflow-hidden rounded-[7px]" style={{ boxShadow: "inset 0 0 0 1px rgba(255,255,255,0.14)" }}>
                  {thumbView(project, false)}
                </div>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[12px] font-medium leading-snug" title={project.name}>{project.name}</p>
                  <p className="text-[11px] leading-snug" style={{ color: "var(--v-muted)" }}>{formatViewerDate(project.createdAt)}</p>
                </div>
                <ChevronRight className="h-[18px] w-[18px] shrink-0" style={{ color: "var(--v-faint)" }} />
              </div>
            ))}
          </div>
        ) : (
          /* 网格：竖版手机比例大卡，整张壁纸看得全，名字压在图底渐变上。 */
          <div className="grid grid-cols-2 gap-2 min-[640px]:grid-cols-3 min-[820px]:grid-cols-4 min-[1100px]:grid-cols-5 sm:gap-2.5">
            {projects.map((project, i) => (
              <div
                key={project.id}
                ref={(el) => observeCard(el, project)}
                {...swipeProps(project)}
                className="viewer-card relative aspect-[9/16] cursor-pointer select-none overflow-hidden bg-[#12161f]"
                style={{ touchAction: "pan-y", animationDelay: `${Math.min(i, 12) * 36}ms` }}
              >
                {thumbView(project, true)}
                <div
                  className="pointer-events-none absolute inset-x-0 bottom-0 px-2 pb-1.5 pt-5"
                  style={{ background: "linear-gradient(180deg, transparent, rgba(4,7,12,0.72))" }}
                >
                  <p className="truncate text-[13px] font-medium leading-snug text-white" title={project.name} style={{ textShadow: "0 1px 8px rgba(0,0,0,0.55)" }}>
                    {project.name}
                  </p>
                  <p className="text-[10px] leading-snug" style={{ color: "rgba(235,242,250,0.72)" }}>
                    {formatViewerDate(project.createdAt)}
                  </p>
                </div>
              </div>
            ))}
          </div>
        )}
      </main>
    </div>
  );
}
