"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import JSZip from "jszip";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { AspectRatio } from "@/components/ui/aspect-ratio";
import { ensureUniqueProjectName, createProject, listProjects, deleteProject } from "@/lib/storage";
import { nsSave, nsSaveVerified, nsLoadBytesIfExists } from "@/lib/native-storage";
import { emptyProjectJsonDoc, normalizeLayerSrcTree, jsonToProjectDoc } from "@/lib/project-json";
import type { AnyLayer } from "@/lib/ca/types";
import type { ProjectJson, ProjectJsonDoc } from "@/lib/project-json";
import type { CAAsset } from "@/lib/ca/types";

// 壁纸查看器：导入一个装满 .tendies / .tendiesx / .tendiex 的 zip，每张壁纸都能点开看交互效果。
// .tendiesx / .tendiex 和 .tendies 走同一套解包（zip 或 WALLIVE1 加密），只是扩展名不同。
// 导入后每张壁纸存成一个项目（和编辑器同一套项目系统），点开进编辑器的
// 只看模式（?view=1），只看不动手改。
//
// 图库性能（v2 重做，之前卡死黑屏的根因）：
// 1. 每张壁纸导入时画一张小图 thumb.jpg（约 240px 宽），图库只显示小图，
//    不再每张卡片都跑 ProjectThumb（整棵图层树 + 全尺寸原图 + ResizeObserver）。
// 2. 缩略图懒加载：只有滑到眼前的卡片才读图，滑走的不读。
// 3. 左滑删除不再每动一像素就 setState 重渲染整个图库，改走 ref 直接改卡片样式，
//    松手那一下才决定删不删。
type ViewerProject = { id: string; name: string; createdAt: string; width?: number; height?: number };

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
  const [showSettings, setShowSettings] = useState(false);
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
    setProjects(sorted.map(p => ({ id: p.id, name: p.name, createdAt: p.createdAt, width: p.width, height: p.height })));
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
          await nsSave(project.id, "thumb.jpg", blob);
          buf = await blob.arrayBuffer();
        }
      }
      if (buf) {
        const url = URL.createObjectURL(new Blob([buf], { type: "image/jpeg" }));
        setThumbUrls((prev) => ({ ...prev, [project.id]: url }));
      }
    } catch { /* 这张没图就先空着，不卡住别的卡片 */ }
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
    const gyroEnabled = !!tendies.wallpaper;
    await createProject({ id, name, createdAt: new Date().toISOString(), width, height, gyroEnabled });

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
    const background = bgRoot?.backgroundColor ?? "#e5e7eb";
    const json: ProjectJson = {
      version: 1,
      meta: { id, name, width, height, background, geometryFlipped: tendies.project.geometryFlipped, gyroEnabled },
      activeCA: gyroEnabled ? "wallpaper" : "floating",
      docs: {
        background: toDoc(tendies.background),
        floating: toDoc(tendies.floating),
        wallpaper: toDoc(tendies.wallpaper),
      },
    };
    const written = new Set<string>();
    const bundles = [tendies.floating, tendies.background, tendies.wallpaper];
    for (const bundle of bundles) {
      const assets = (bundle?.assets || {}) as Record<string, CAAsset>;
      for (const [filename, asset] of Object.entries(assets)) {
        if (written.has(filename)) continue;
        written.add(filename);
        const data = asset.data instanceof Blob ? asset.data : new Blob([asset.data as ArrayBuffer]);
        await nsSave(id, `assets/${filename}`, data);
      }
    }
    await nsSaveVerified(id, "project.json", JSON.stringify(json));
    // 分享用：把原包原样存一份，分享时直接发这个原包，UUID 和内容都不变，
    // 安装器那边才能按包比对去重（只看名字会误判）。
    try {
      await nsSave(id, "original.tendies", blob);
    } catch { /* 原包存不下不影响导入，只是分享时拿不到原包 */ }
    // 导入时顺手画一张小图，图库打开直接显示，不用再现算。
    try {
      const { generateViewerThumb } = await import("@/lib/viewer-thumb");
      const thumb = await generateViewerThumb(json as any, id);
      await nsSave(id, "thumb.jpg", thumb);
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

  return (
    <div className="min-h-screen max-w-6xl mx-auto px-4 pb-[calc(1rem+env(safe-area-inset-bottom))] pt-[calc(1rem+env(safe-area-inset-top))]">
      <div className="flex items-center justify-between mb-4 gap-2">
        <h1 className="text-xl font-bold shrink-0">壁纸查看器</h1>
        <div className="flex items-center gap-2">
          <Button variant="outline" onClick={() => setShowSettings((v) => !v)}>
            设置
          </Button>
          <Button onClick={() => zipInputRef.current?.click()} disabled={importing}>
            {importing ? "导入中…" : "导入壁纸包 ZIP"}
          </Button>
        </div>
        <input
          ref={zipInputRef}
          type="file"
          accept=".zip,.tendies,.tendiesx,.tendiex"
          className="hidden"
          onChange={handleZipChange}
        />
      </div>
      {showSettings && (
        <div className="border rounded-lg p-3 mb-4 flex flex-col gap-1.5">
          <label className="flex items-center gap-3 text-sm">
            <span className="shrink-0">保存视频目录</span>
            <input
              type="text"
              value={saveDir}
              onChange={(e) => saveSaveDir(e.target.value)}
              className="flex-1 min-w-0 border rounded-md px-2 py-1.5 text-sm bg-background"
              placeholder="预览视频"
            />
          </label>
          <p className="text-xs text-muted-foreground">
            保存预览视频时直接存到手机“文件”→“我的 iPhone”→“壁纸查看器”→这个文件夹里，不再每次弹分享单。改个名字就是换个文件夹。
          </p>
        </div>
      )}
      <p className="text-sm text-muted-foreground mb-4">
        导入一个装满 .tendies / .tendiesx / .tendiex 的 zip（单个 .tendies / .tendiesx / .tendiex 也行），点一张壁纸就能看它的交互效果（动画、视差、锁屏状态）。左滑一张卡片可以删除它（删的是手机里导入的那份，重新导入还能回来）。
      </p>
      {importStatus && <p className="text-sm mb-4">{importStatus}</p>}
      {error && <p className="text-sm text-red-500 mb-4">{error}</p>}
      {projects.length === 0 ? (
        <div className="border rounded-lg p-8 text-center text-muted-foreground">
          还没有壁纸。点右上角“导入壁纸包 ZIP”，选一个装满 .tendies 的 zip 文件。
        </div>
      ) : (
        <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-2">
          {projects.map((project) => {
            const url = thumbUrls[project.id];
            return (
              <Card
                key={project.id}
                ref={(el) => observeCard(el, project)}
                data-project-id={project.id}
                className="relative p-0 cursor-pointer select-none"
                style={{ touchAction: "pan-y" }}
                onTouchStart={(e) => onCardTouchStart(e, project)}
                onTouchMove={(e) => onCardTouchMove(e, project)}
                onTouchEnd={() => onCardTouchEnd(project)}
                onClick={() => {
                  // 上滑刚结束别当成点开（只拦被滑过的那张）。
                  if (justSwipedIdRef.current === project.id) { justSwipedIdRef.current = null; return; }
                  window.location.href = `/editor/${project.id}?view=1`;
                }}
              >
                <CardContent className="p-2">
                  <div className="mb-1.5 overflow-hidden rounded-md border bg-black">
                    <AspectRatio ratio={4 / 3}>
                      {url ? (
                        <img src={url} alt={project.name} draggable={false} className="w-full h-full object-cover" loading="lazy" />
                      ) : (
                        <div className="w-full h-full bg-neutral-900" />
                      )}
                    </AspectRatio>
                  </div>
                  <h3 className="font-medium text-sm block truncate" title={project.name}>
                    {project.name}
                  </h3>
                  <p className="text-xs text-muted-foreground mt-1">
                    {new Date(project.createdAt).toLocaleDateString()}
                  </p>
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}
