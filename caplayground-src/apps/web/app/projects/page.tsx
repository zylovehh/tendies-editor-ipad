"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState, Suspense } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogCancel,
  AlertDialogAction,
} from "@/components/ui/alert-dialog";
import { Trash2, Edit3, Plus, Folder, Check, Upload, ArrowRight, SlidersHorizontal, HardDrive, Cloud, MoreVertical, Smartphone, Grid3x3, List, Eye, Shrink } from "lucide-react";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { getDevicesByCategory } from "@/lib/devices";
import { CANVAS_PRESETS } from "@/lib/canvas-presets";
type DeviceSpec = { name: string; width: number; height: number; category?: string };
import { AspectRatio } from "@/components/ui/aspect-ratio";
import type { AnyLayer, CAProject, CAAsset, ImageLayer } from "@/lib/ca/types";
type DualCABundle = {
  project: { width: number; height: number; geometryFlipped: 0|1 };
  floating: { root: AnyLayer; assets?: Record<string, CAAsset>; states?: string[]; stateOverrides?: any; stateTransitions?: any; wallpaperParallaxGroups?: any };
  background: { root: AnyLayer; assets?: Record<string, CAAsset>; states?: string[]; stateOverrides?: any; stateTransitions?: any; wallpaperParallaxGroups?: any };
};
type TendiesBundle = {
  project: { width: number; height: number; geometryFlipped: 0|1 };
  depthSignal?: boolean;
  floating?: { root: AnyLayer; assets?: Record<string, CAAsset>; states?: string[]; stateOverrides?: any; stateTransitions?: any; wallpaperParallaxGroups?: any };
  background?: { root: AnyLayer; assets?: Record<string, CAAsset>; states?: string[]; stateOverrides?: any; stateTransitions?: any; wallpaperParallaxGroups?: any };
  wallpaper?: { root: AnyLayer; assets?: Record<string, CAAsset>; states?: string[]; stateOverrides?: any; stateTransitions?: any; wallpaperParallaxGroups?: any };
};
import { ensureUniqueProjectName, createProject, updateProject, deleteProject, getProject, listFiles, listProjects, putBlobFile, putTextFile } from "@/lib/storage";
import { nsSave, nsSaveVerified, nsLoadTextIfExists, nsLoadBytesIfExists, nsDelete } from "@/lib/native-storage";
import { emptyProjectJsonDoc, normalizeLayerSrcTree, jsonToProjectDoc, mergeLayeredDepthDocs, layersFromImportedRoot, projectDocToJson, PROJECT_JSON_PATH } from "@/lib/project-json";
import type { ProjectJson, ProjectJsonDoc } from "@/lib/project-json";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

interface Project { id: string; name: string; createdAt: string; width?: number; height?: number }


function ProjectsContent() {
  const searchParams = useSearchParams();
  const [projects, setProjects] = useState<Project[]>([]);

  useEffect(() => {
    document.title = "CAPlayground - Projects";
  }, []);
  const [newProjectName, setNewProjectName] = useState("");
  const [editingProjectId, setEditingProjectId] = useState<string | null>(null);
  const [editingName, setEditingName] = useState("");
  const [isRenameOpen, setIsRenameOpen] = useState(false);
  const [isCreateOpen, setIsCreateOpen] = useState(false);
  const [rootWidth, setRootWidth] = useState<number>(390);
  const [rootHeight, setRootHeight] = useState<number>(844);
  const [useDeviceSelector, setUseDeviceSelector] = useState(false);
  const [selectedDevice, setSelectedDevice] = useState<string>('iPhone 14');
  const devicesRef = useRef<DeviceSpec[] | null>(null);
  const [gyroEnabled, setGyroEnabled] = useState(false);
  const [isDeleteOpen, setIsDeleteOpen] = useState(false);
  const [pendingDeleteId, setPendingDeleteId] = useState<string | null>(null);
  const router = useRouter();
  const [isSelectMode, setIsSelectMode] = useState(false);
  // 一键压缩（项目列表顶栏）：没选项目时压全部本机项目，选了只压选中的。
  const [compressRunning, setCompressRunning] = useState(false);
  const compressRunningRef = useRef(false);
  const [compressStatus, setCompressStatus] = useState<string | null>(null);
  const [compressResult, setCompressResult] = useState<string | null>(null);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [uploadMode, setUploadMode] = useState(false);
  const [isBulkDeleteOpen, setIsBulkDeleteOpen] = useState(false);
  const importInputRef = useRef<HTMLInputElement | null>(null);
  const importTendiesInputRef = useRef<HTMLInputElement | null>(null);
  const [isImportDialogOpen, setIsImportDialogOpen] = useState(false);
  const [isImportLinkDialogOpen, setIsImportLinkDialogOpen] = useState(false);
  const [importLinkUrl, setImportLinkUrl] = useState("");
  const [importLinkName, setImportLinkName] = useState("");
  const [importLinkCreator, setImportLinkCreator] = useState("");
  const [importLinkBusy, setImportLinkBusy] = useState(false);
  const autoImportRanRef = useRef(false);
  const [isTosOpen, setIsTosOpen] = useState(false);
  const [isSignedIn, setIsSignedIn] = useState(false);
  // 卡片缩略图（查看器 v2 同款轻量做法）：每张卡只显示一张 240px 小图 thumb.jpg，
  // 不再把每个项目的整棵图层树 + 全尺寸原图全读进内存、每张卡挂一个 ProjectThumb。
  const [thumbUrls, setThumbUrls] = useState<Record<string, string>>({});
  const thumbLoadingRef = useRef<Set<string>>(new Set());
  const cardRefs = useRef<Record<string, HTMLDivElement | null>>({});

  const [query, setQuery] = useState("");
  const [dateFilter, setDateFilter] = useState<"all" | "7" | "30" | "year">("all");
  const [locationFilter, setLocationFilter] = useState<"all" | "device" | "cloud" | "both">("all");
  const [sortBy, setSortBy] = useState<"recent" | "oldest" | "name-asc" | "name-desc">("recent");
  const [viewMode, setViewMode] = useState<"grid" | "list">("grid");
  const PAGE_SIZE = 8;
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);
  const sentinelRef = useRef<HTMLDivElement | null>(null);

  const projectsArray = Array.isArray(projects) ? projects : [];
  const [cloudProjects, setCloudProjects] = useState<any[]>([]);
  const [loadingCloud, setLoadingCloud] = useState(false);
  const [cloudFetched, setCloudFetched] = useState(false);
  const [syncStatus, setSyncStatus] = useState<Record<string, any>>({});
  const [isSyncing, setIsSyncing] = useState(false);
  const [syncProgress, setSyncProgress] = useState({ current: 0, total: 0, projectName: '' });
  const [syncResultOpen, setSyncResultOpen] = useState(false);
  const [syncResultMessage, setSyncResultMessage] = useState('');
  const [deleteOptionsOpen, setDeleteOptionsOpen] = useState(false);
  const [deleteFromDevice, setDeleteFromDevice] = useState(true);
  const [deleteFromCloud, setDeleteFromCloud] = useState(false);
  const [projectToDelete, setProjectToDelete] = useState<any>(null);
  const [messageDialogOpen, setMessageDialogOpen] = useState(false);
  const [messageDialogTitle, setMessageDialogTitle] = useState('');
  const [messageDialogContent, setMessageDialogContent] = useState('');

  useEffect(() => {
    const mode = searchParams?.get('mode');
    if (mode === 'upload') {
      setUploadMode(true);
      setIsSelectMode(true);
    }
  }, [searchParams]);

  useEffect(() => {
    if (autoImportRanRef.current) return;
    const u = (searchParams?.get('importUrl') || '').trim();
    if (!u) return;
    autoImportRanRef.current = true;
    setImportLinkUrl(u);
    setImportLinkName((searchParams?.get('name') || '').trim());
    setImportLinkCreator((searchParams?.get('creator') || '').trim());
    setIsImportLinkDialogOpen(true);
  }, [searchParams]);

  const fetchCloudProjects = async () => {
    try {
      setLoadingCloud(true);
      const { getSupabaseBrowserClient } = await import("@/lib/supabase");
      const supabase = getSupabaseBrowserClient();
      const { data: { session } } = await supabase.auth.getSession();

      if (!session) {
        setCloudProjects([]);
        return;
      }

      const response = await fetch('/api/drive/list', {
        headers: {
          'Authorization': `Bearer ${session.access_token}`
        }
      });

      if (response.ok) {
        const data = await response.json();

        const syncData = JSON.parse(localStorage.getItem('caplayground-sync') || '{}');

        const cloudProjs = (data.files || []).map((file: any) => {
          const projectEntry = Object.entries(syncData).find(
            ([_, meta]: [string, any]) => meta.driveFileId === file.id
          );

          const projectId = projectEntry ? projectEntry[0] : null;
          const projectName = file.name.replace('.ca.zip', '');

          return {
            id: projectId || file.id,
            name: projectName,
            driveFileId: file.id,
            driveFileName: file.name,
            createdAt: file.createdTime,
            isCloudOnly: !projectId
          };
        });

        setCloudProjects(cloudProjs);
        setCloudFetched(true);
      }
    } catch (error) {
      console.error('Failed to fetch cloud projects:', error);
    } finally {
      setLoadingCloud(false);
    }
  };

  const getMergedProjects = () => {
    const merged: any[] = [];
    const processedIds = new Set<string>();

    projectsArray.forEach(localProj => {
      const cloudProj = cloudProjects.find(cp => cp.id === localProj.id);
      const sync = syncStatus[localProj.id];

      let storageLocation = 'Device';
      let needsSync = false;

      if (cloudProj) {
        storageLocation = 'Device and Cloud';
        if (sync && sync.lastModifiedAt && sync.lastSyncedAt) {
          needsSync = new Date(sync.lastModifiedAt) > new Date(sync.lastSyncedAt);
        }
      }

      merged.push({
        ...localProj,
        storageLocation,
        needsSync,
        driveFileId: sync?.driveFileId || cloudProj?.driveFileId,
        isLocal: true
      });
      processedIds.add(localProj.id);
    });

    cloudProjects.forEach(cloudProj => {
      if (!processedIds.has(cloudProj.id)) {
        merged.push({
          ...cloudProj,
          storageLocation: 'Cloud',
          needsSync: false,
          isLocal: false,
          isCloudOnly: true
        });
      }
    });

    return merged;
  };

  const [mergedProjects, setMergedProjects] = useState<any[]>([]);

  useEffect(() => {
    const merged = getMergedProjects();
    setMergedProjects(merged);
  }, [projectsArray.length, cloudProjects.length, Object.keys(syncStatus).length]);

  useEffect(() => {
    const syncData = JSON.parse(localStorage.getItem('caplayground-sync') || '{}');
    setSyncStatus(syncData);
  }, [projects]);

  useEffect(() => {
    if (projects && projects.length > 0 && !loadingCloud && !cloudFetched) {
      fetchCloudProjects();
    }
  }, [projects, cloudFetched]);

  useEffect(() => {
    (async () => {
      try {
        const ls = typeof window !== 'undefined' ? localStorage.getItem('caplayground-projects') : null;
        const list: Project[] = ls ? JSON.parse(ls) : [];
        if (!list || list.length === 0) {
          const idbList = await listProjects();
          setProjects(idbList.map(p => ({ id: p.id, name: p.name, createdAt: p.createdAt, width: p.width, height: p.height })));
          return;
        }

        const existing = await listProjects();
        const existingIds = new Set(existing.map(e => e.id));
        for (const p of list) {
          if (existingIds.has(p.id)) continue;
          const key = `caplayground-project:${p.id}`;
          const raw = typeof window !== 'undefined' ? localStorage.getItem(key) : null;
          const nameBase = p.name?.trim() || 'Project';
          const uniqueName = await ensureUniqueProjectName(nameBase);
          const meta = { id: p.id, name: uniqueName, createdAt: p.createdAt || new Date().toISOString(), width: Math.round(p.width || 390), height: Math.round(p.height || 844) };
          await createProject({ id: meta.id, name: meta.name, createdAt: meta.createdAt, width: meta.width!, height: meta.height! });
          const folder = `${meta.name}.ca`;
          let parsed: any = null;
          try { parsed = raw ? JSON.parse(raw) : null; } catch {}
          const fixedStates = ["Locked","Unlock","Sleep"] as const;
          const prepare = (layers: any[] | undefined, states?: string[], stateOverrides?: any, stateTransitions?: any) => ({
            layers: Array.isArray(layers) ? layers : [],
            states: (states && states.length ? states : [...fixedStates]) as any,
            stateOverrides: stateOverrides || {},
            stateTransitions: stateTransitions || [],
          });
          let backgroundDoc = prepare([]);
          let floatingDoc = prepare([]);
          if (parsed) {
            if (Array.isArray(parsed.layers)) {
              floatingDoc = prepare(parsed.layers, parsed.states, parsed.stateOverrides, parsed.stateTransitions);
            } else if (parsed.docs) {
              backgroundDoc = prepare(parsed.docs.background?.layers, parsed.docs.background?.states, parsed.docs.background?.stateOverrides, parsed.docs.background?.stateTransitions);
              floatingDoc = prepare(parsed.docs.floating?.layers, parsed.docs.floating?.states, parsed.docs.floating?.stateOverrides, parsed.docs.floating?.stateTransitions);
            }
          }
          const writeCA = async (caKey: 'Background.ca'|'Floating.ca', doc: ReturnType<typeof prepare>) => {
            if (caKey === 'Background.ca') {
              const emptyCaml = `<?xml version="1.0" encoding="UTF-8"?><caml xmlns="http://www.apple.com/CoreAnimation/1.0"/>`;
              await putTextFile(meta.id, `${folder}/${caKey}/main.caml`, emptyCaml);
            } else {
              const root = {
                id: meta.id,
                name: meta.name,
                type: 'basic',
                position: { x: Math.round((meta.width || 0)/2), y: Math.round((meta.height || 0)/2) },
                size: { w: meta.width || 0, h: meta.height || 0 },
                backgroundColor: '#e5e7eb',
                geometryFlipped: 0,
                children: (doc.layers || []) as any[],
              } as any;
              const { serializeCAML } = await import('@/lib/ca/serialize/serializeCAML');
              const caml = serializeCAML(root, { id: meta.id, name: meta.name, width: meta.width, height: meta.height, background: '#e5e7eb', geometryFlipped: 0 } as any, doc.states as any, doc.stateOverrides as any, doc.stateTransitions as any);
              await putTextFile(meta.id, `${folder}/${caKey}/main.caml`, caml);
            }
            const indexXml = `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0">\n<dict>\n  <key>rootDocument</key>\n  <string>main.caml</string>\n</dict>\n</plist>`;
            await putTextFile(meta.id, `${folder}/${caKey}/index.xml`, indexXml);
            const assetManifest = `<?xml version="1.0" encoding="UTF-8"?>\n\n<caml xmlns="http://www.apple.com/CoreAnimation/1.0">\n  <MicaAssetManifest>\n    <modules type="NSArray"/>\n  </MicaAssetManifest>\n</caml>`;
            await putTextFile(meta.id, `${folder}/${caKey}/assetManifest.caml`, assetManifest);
            const assets = (parsed?.docs?.[caKey === 'Floating.ca' ? 'floating' : 'background']?.assets) || parsed?.assets || {};
            for (const [_, info] of Object.entries(assets as Record<string, { filename: string; dataURL: string }>)) {
              try {
                const blob = await dataURLToBlob((info as any).dataURL);
                await putBlobFile(meta.id, `${folder}/${caKey}/assets/${(info as any).filename}`, blob);
              } catch {}
            }
          };
          await writeCA('Background.ca', backgroundDoc);
          await writeCA('Floating.ca', floatingDoc);
        }
        try {
          for (const p of list) localStorage.removeItem(`caplayground-project:${p.id}`);
          localStorage.removeItem('caplayground-projects');
        } catch {}
        const idbList = await listProjects();
        setProjects(idbList.map(p => ({ id: p.id, name: p.name, createdAt: p.createdAt, width: p.width, height: p.height })));
      } catch {
        const idbList = await listProjects();
        setProjects(idbList.map(p => ({ id: p.id, name: p.name, createdAt: p.createdAt, width: p.width, height: p.height })));
      }
    })();
  }, []);

  const renderHighlighted = (text: string, q: string) => {
    const query = (q || "").trim();
    if (!query) return text;
    const esc = query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    try {
      const re = new RegExp(esc, "ig");
      const parts: Array<{ str: string; match: boolean }> = [];
      let lastIndex = 0;
      let m: RegExpExecArray | null;
      while ((m = re.exec(text)) !== null) {
        if (m.index > lastIndex) parts.push({ str: text.slice(lastIndex, m.index), match: false });
        parts.push({ str: m[0], match: true });
        lastIndex = re.lastIndex;
      }
      if (lastIndex < text.length) parts.push({ str: text.slice(lastIndex), match: false });
      return (
        <>
          {parts.map((p, i) => p.match
            ? <span key={i} className="bg-yellow-200/60 dark:bg-yellow-300/20 rounded px-0.5">
                {p.str}
              </span>
            : <span key={i}>{p.str}</span>
          )}
        </>
      );
    } catch {
      return text;
    }
  };

  const recordProjectCreated = () => {
    try {
      fetch("/api/analytics/project-created", { method: "POST", keepalive: true }).catch(() => {})
    } catch {}
  };

  useEffect(() => {
    (async () => {
      try {
        const { getSupabaseBrowserClient } = await import("@/lib/supabase");
        const supabase = getSupabaseBrowserClient();
        const { data } = await supabase.auth.getSession();
        const hasSession = !!data.session;
        setIsSignedIn(hasSession);
        try {
          const accepted = localStorage.getItem("caplayground-tos-accepted") === "true";
          if (!hasSession && !accepted) setIsTosOpen(true);
        } catch {
          if (!hasSession) setIsTosOpen(true);
        }
      } catch {
        try {
          const accepted = localStorage.getItem("caplayground-tos-accepted") === "true";
          if (!accepted) setIsTosOpen(true);
        } catch {}
      }
    })();
  }, []);





  const filteredProjects = useMemo(() => {
    const now = new Date();
    const matchesQuery = (name: string) =>
      query.trim() === "" || name.toLowerCase().includes(query.trim().toLowerCase());
    const inDateRange = (createdAt: string) => {
      if (dateFilter === "all") return true;
      const created = new Date(createdAt);
      if (Number.isNaN(created.getTime())) return true;
      switch (dateFilter) {
        case "7": {
          const d = new Date(now);
          d.setDate(d.getDate() - 7);
          return created >= d;
        }
        case "30": {
          const d = new Date(now);
          d.setDate(d.getDate() - 30);
          return created >= d;
        }
        case "year": {
          return created.getFullYear() === now.getFullYear();
        }
        default:
          return true;
      }
    };

    const matchesLocation = (location: string) => {
      if (locationFilter === "all") return true;
      if (locationFilter === "device") return location === "Device";
      if (locationFilter === "cloud") return location === "Cloud";
      if (locationFilter === "both") return location === "Device and Cloud";
      return true;
    };

    const arr = mergedProjects.filter((p) => matchesQuery(p.name) && inDateRange(p.createdAt) && matchesLocation(p.storageLocation));

    const sorted = [...arr].sort((a, b) => {
      if (sortBy === "recent") {
        return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
      }
      if (sortBy === "oldest") {
        return new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
      }
      if (sortBy === "name-asc") return a.name.localeCompare(b.name);
      if (sortBy === "name-desc") return b.name.localeCompare(a.name);
      return 0;
    });
    return sorted;
  }, [mergedProjects, query, dateFilter, locationFilter, sortBy]);

  useEffect(() => {
    setVisibleCount(PAGE_SIZE);
  }, [query, dateFilter, locationFilter, sortBy, mergedProjects.length]);

  useEffect(() => {
    const el = sentinelRef.current;
    if (!el) return;
    const obs = new IntersectionObserver((entries) => {
      const e = entries[0];
      if (e.isIntersecting) {
        setVisibleCount((prev) => {
          const next = Math.min(prev + PAGE_SIZE, filteredProjects.length);
          return next;
        });
      }
    }, { root: null, rootMargin: "200px", threshold: 0 });
    obs.observe(el);
    return () => obs.disconnect();
  }, [filteredProjects.length]);

  // 读一张卡片的缩略图：有 thumb.jpg 就直接用；老项目没有就现画一张存下来再用（只画一次）。
  const loadThumb = useCallback(async (project: { id: string; name: string; width?: number; height?: number }) => {
    if (thumbUrls[project.id] || thumbLoadingRef.current.has(project.id)) return;
    thumbLoadingRef.current.add(project.id);
    try {
      let buf = await nsLoadBytesIfExists(project.id, "thumb.jpg");
      if (!buf) {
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
  const observeCard = useCallback((el: HTMLDivElement | null, project: { id: string; name: string; width?: number; height?: number }) => {
    if (!el) return;
    cardRefs.current[project.id] = el;
    if (!observerRef.current) {
      observerRef.current = new IntersectionObserver((entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          const id = (entry.target as HTMLElement).dataset.projectId;
          const p = filteredProjects.find((x) => x.id === id);
          if (p) loadThumb(p);
        }
      }, { rootMargin: "200px" });
    }
    observerRef.current.observe(el);
  }, [loadThumb, filteredProjects]);

  useEffect(() => () => {
    observerRef.current?.disconnect();
    Object.values(thumbUrls).forEach((u) => URL.revokeObjectURL(u));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // helper to convert dataURL -> Blob
  const dataURLToBlob = async (dataURL: string): Promise<Blob> => {
    const [meta, data] = dataURL.split(',');
    const isBase64 = /;base64$/i.test(meta);
    const mimeMatch = meta.match(/^data:([^;]+)(;base64)?$/i);
    const mime = mimeMatch ? mimeMatch[1] : 'application/octet-stream';
    if (isBase64) {
      const byteString = atob(data);
      const ia = new Uint8Array(byteString.length);
      for (let i = 0; i < byteString.length; i++) ia[i] = byteString.charCodeAt(i);
      return new Blob([ia], { type: mime });
    } else {
      return new Blob([decodeURIComponent(data)], { type: mime });
    }
  };

  const createProjectFromDialog = async () => {
    const name = newProjectName.trim();
    if (!name) return;

    let w: number, h: number;
    if (useDeviceSelector) {
      if (!devicesRef.current) {
        try {
          const mod = await import("@/lib/devices");
          devicesRef.current = mod.devices as DeviceSpec[];
        } catch { devicesRef.current = []; }
      }
      const device = (devicesRef.current || []).find(d => d.name === selectedDevice);
      if (!device) return;
      w = device.width;
      h = device.height;
    } else {
      w = Number(rootWidth);
      h = Number(rootHeight);
      if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) return;
    }

    const id = Date.now().toString();
    const uniqueName = await ensureUniqueProjectName(name);
    const createdAt = new Date().toISOString();
    await createProject({ id, name: uniqueName, createdAt, width: Math.round(w), height: Math.round(h), gyroEnabled });
    const idbList = await listProjects();
    setProjects(idbList.map(p => ({ id: p.id, name: p.name, createdAt: p.createdAt, width: p.width, height: p.height })));
    recordProjectCreated();
    setNewProjectName("");
    setRootWidth(390);
    setRootHeight(844);
    setUseDeviceSelector(false);
    setSelectedDevice('iPhone 14');
    setGyroEnabled(false);
    setIsCreateOpen(false);
  };

  const startEditing = (project: Project) => {
    setEditingProjectId(project.id);
    setEditingName(project.name);
    setIsRenameOpen(true);
  };

  const saveEdit = async () => {
    if (editingProjectId === null || editingName.trim() === "") return;
    const unique = await ensureUniqueProjectName(editingName.trim());
    const current = await getProject(editingProjectId);
    if (current) {
      await updateProject({ ...current, name: unique });
      const idbList = await listProjects();
      setProjects(idbList.map(p => ({ id: p.id, name: p.name, createdAt: p.createdAt, width: p.width, height: p.height })));
    }

    setEditingProjectId(null);
    setEditingName("");
    setIsRenameOpen(false);
  };

  const handleDeleteProject = async (id: string) => {
    await deleteProject(id);
    const idbList = await listProjects();
    setProjects(idbList.map(p => ({ id: p.id, name: p.name, createdAt: p.createdAt, width: p.width, height: p.height })));

    setPreviews(prev => {
      const next = { ...prev };
      delete next[id];
      return next;
    });
    setThumbDocs(prev => {
      const next = { ...prev };
      delete next[id];
      return next;
    });
    setVisibleCount(PAGE_SIZE);
  };

  const confirmDelete = (projectOrId: any) => {
    const project = typeof projectOrId === 'string'
      ? mergedProjects.find(p => p.id === projectOrId)
      : projectOrId;

    if (!project) return;

    if (project.storageLocation === 'Device and Cloud') {
      setProjectToDelete(project);
      setDeleteFromDevice(true);
      setDeleteFromCloud(false);
      setDeleteOptionsOpen(true);
    } else {
      setPendingDeleteId(project.id);
      setIsDeleteOpen(true);
    }
  };

  const performDeleteWithOptions = async () => {
    if (!projectToDelete) return;

    try {
      if (deleteFromDevice) {
        await deleteProject(projectToDelete.id);
        const idbList = await listProjects();
        setProjects(idbList.map(p => ({ id: p.id, name: p.name, createdAt: p.createdAt, width: p.width, height: p.height })));
      }

      if (deleteFromCloud && projectToDelete.driveFileId) {
        const { getSupabaseBrowserClient } = await import("@/lib/supabase");
        const supabase = getSupabaseBrowserClient();
        const { data: { session } } = await supabase.auth.getSession();

        if (session) {
          try {
            const response = await fetch('/api/drive/delete', {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${session.access_token}`
              },
              body: JSON.stringify({ fileId: projectToDelete.driveFileId })
            });

            if (response.ok) {
              const syncData = JSON.parse(localStorage.getItem('caplayground-sync') || '{}');
              delete syncData[projectToDelete.id];
              localStorage.setItem('caplayground-sync', JSON.stringify(syncData));

              setCloudFetched(false);
              fetchCloudProjects();
            }
          } catch (error) {
            console.error('Failed to delete from cloud:', error);
          }
        }
      }

      setDeleteOptionsOpen(false);
      setProjectToDelete(null);
      setDeleteFromDevice(true);
      setDeleteFromCloud(false);
    } catch (error) {
      console.error('删除 error:', error);
    }
  };

  const toggleSelectMode = () => {
    setIsSelectMode((v) => {
      const next = !v;
      if (!next) setSelectedIds([]);
      return next;
    });
  };

  const toggleSelection = (id: string) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const syncProjects = async (projectIds: string[]) => {
    if (projectIds.length === 0) return;

    try {
      setIsSyncing(true);
      setSyncProgress({ current: 0, total: projectIds.length, projectName: '' });

      const { getSupabaseBrowserClient } = await import("@/lib/supabase");
      const supabase = getSupabaseBrowserClient();
      const { data: { session } } = await supabase.auth.getSession();

      if (!session) {
        setSyncResultMessage('Please sign in to sync to Google Drive');
        setSyncResultOpen(true);
        return;
      }

      const JSZip = (await import('jszip')).default;
      const { getProject, listFiles } = await import('@/lib/storage');

      const projectsData = [];
      for (let i = 0; i < projectIds.length; i++) {
        const projectId = projectIds[i];
        try {
          const project = await getProject(projectId);
          if (!project) continue;

          setSyncProgress({ current: i, total: projectIds.length, projectName: project.name });

          const folderName = `${project.name}.ca`;
          const files = await listFiles(projectId, folderName);

          const zip = new JSZip();

          zip.file('metadata.json', JSON.stringify({
            id: project.id,
            name: project.name,
            width: project.width,
            height: project.height,
            createdAt: project.createdAt,
            uploadedAt: new Date().toISOString()
          }));

          for (const file of files) {
            const relativePath = file.path.replace(`${folderName}/`, '');
            if (file.type === 'text' && typeof file.data === 'string') {
              zip.file(relativePath, file.data);
            } else if (file.type === 'blob' && file.data instanceof ArrayBuffer) {
              zip.file(relativePath, file.data);
            }
          }

          const zipBase64 = await zip.generateAsync({ type: 'base64' });

          projectsData.push({
            id: projectId,
            name: project.name,
            zipData: zipBase64
          });
        } catch (error: any) {
          console.error(`Failed to prepare project ${projectId}:`, error);
        }
      }

      if (projectsData.length === 0) {
        setSyncResultMessage('No projects could be prepared for sync');
        setSyncResultOpen(true);
        return;
      }

      setSyncProgress({ current: projectIds.length, total: projectIds.length, projectName: 'Uploading...' });

      const response = await fetch('/api/drive/upload', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${session.access_token}`
        },
        body: JSON.stringify({ projects: projectsData })
      });

      const data = await response.json();

      if (!response.ok) {
        const errorMsg = data.error || 'Upload failed';
        throw new Error(errorMsg);
      }

      if (data.results && Array.isArray(data.results)) {
        const syncData = JSON.parse(localStorage.getItem('caplayground-sync') || '{}');
        const now = new Date().toISOString();

        let updatedCount = 0;
        let createdCount = 0;

        for (const result of data.results) {
          if (result.success && result.projectId && result.fileId) {
            syncData[result.projectId] = {
              driveFileId: result.fileId,
              lastSyncedAt: now,
              lastModifiedAt: now,
              fileName: result.fileName
            };

            if (result.updated) {
              updatedCount++;
            } else {
              createdCount++;
            }
          }
        }
        localStorage.setItem('caplayground-sync', JSON.stringify(syncData));

        let message = '';
        if (updatedCount > 0 && createdCount > 0) {
          message = `Updated ${updatedCount} and uploaded ${createdCount} new project${createdCount > 1 ? 's' : ''} to Google Drive!`;
        } else if (updatedCount > 0) {
          message = `Updated ${updatedCount} project${updatedCount > 1 ? 's' : ''} in Google Drive!`;
        } else if (createdCount > 0) {
          message = `Uploaded ${createdCount} new project${createdCount > 1 ? 's' : ''} to Google Drive!`;
        } else {
          message = `Successfully synced ${data.uploaded} of ${data.total} project${data.total > 1 ? 's' : ''} to Google Drive!`;
        }

        setSyncResultMessage(message);
      } else {
        setSyncResultMessage(`Successfully synced ${data.uploaded} of ${data.total} project${data.total > 1 ? 's' : ''} to Google Drive!`);
      }

      setSyncResultOpen(true);

      setCloudFetched(false);
      fetchCloudProjects();

    } catch (error: any) {
      console.error('Upload error:', error);
      setSyncResultMessage(`Failed to sync: ${error.message}`);
      setSyncResultOpen(true);
    } finally {
      setIsSyncing(false);
    }
  };

  const handleUploadToDrive = async () => {
    await syncProjects(selectedIds);
    setSelectedIds([]);
    setIsSelectMode(false);
    setUploadMode(false);
  };

  const syncSingleProject = async (projectId: string) => {
    await syncProjects([projectId]);
  };

  const openProject = async (project: any) => {
    if (project.isCloudOnly) {
      try {
        const { getSupabaseBrowserClient } = await import("@/lib/supabase");
        const supabase = getSupabaseBrowserClient();
        const { data: { session } } = await supabase.auth.getSession();

        if (!session) {
          setSyncResultMessage('Please sign in to access cloud projects');
          setSyncResultOpen(true);
          return;
        }

        setIsSyncing(true);
        setSyncProgress({ current: 0, total: 1, projectName: 'Downloading...' });

        const response = await fetch('/api/drive/download', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${session.access_token}`
          },
          body: JSON.stringify({ fileId: project.driveFileId })
        });

        const data = await response.json();
        if (!response.ok) throw new Error(data.error);

        const JSZip = (await import('jszip')).default;
        const { createProject, putTextFile, putBlobFile } = await import('@/lib/storage');

        const zipBuffer = Uint8Array.from(atob(data.zipData), c => c.charCodeAt(0));
        const zip = await JSZip.loadAsync(zipBuffer);
        const metadataFile = zip.file('metadata.json');
        if (!metadataFile) throw new Error('Invalid project file');

        const metadataText = await metadataFile.async('text');
        const metadata = JSON.parse(metadataText);

        await createProject({
          id: metadata.id,
          name: metadata.name,
          width: metadata.width,
          height: metadata.height,
          createdAt: metadata.createdAt
        });

        const folderName = `${metadata.name}.ca`;
        await Promise.all(
          Object.keys(zip.files).map(async (relativePath) => {
            if (relativePath === 'metadata.json') return;
            const file = zip.files[relativePath];
            if (file.dir) return;
            const fullPath = `${folderName}/${relativePath}`;
            if (relativePath.endsWith('.caml') || relativePath.endsWith('.json')) {
              const text = await file.async('text');
              await putTextFile(metadata.id, fullPath, text);
            } else {
              const buffer = await file.async('arraybuffer');
              await putBlobFile(metadata.id, fullPath, buffer);
            }
          })
        );

        const syncData = JSON.parse(localStorage.getItem('caplayground-sync') || '{}');
        syncData[metadata.id] = {
          driveFileId: project.driveFileId,
          lastSyncedAt: new Date().toISOString(),
          lastModifiedAt: new Date().toISOString()
        };
        localStorage.setItem('caplayground-sync', JSON.stringify(syncData));

        setIsSyncing(false);
        window.location.href = `/editor/${metadata.id}`;
      } catch (error: any) {
        setIsSyncing(false);
        setSyncResultMessage(`Failed to download: ${error.message}`);
        setSyncResultOpen(true);
      }
    } else {
      window.location.href = `/editor/${project.id}`;
    }
  };

  // 网页预览：进查看器的只看模式（锁屏样子 + 播放/时钟/录制），
  // from=projects 让预览页的返回回到项目列表，不去查看器图库。
  // 云端项目本机还没有文件，先打开下载到本机再预览，明说不静默跳走。
  const previewProject = (project: any) => {
    if (project.isCloudOnly) {
      setMessageDialogTitle('先下载到本机');
      setMessageDialogContent('这个项目只在云端，点“打开项目”下载到本机后，再点预览就能看锁屏效果。');
      setMessageDialogOpen(true);
      return;
    }
    window.location.href = `/editor/${project.id}?view=1&from=projects`;
  };

  const handleImportClick = () => setIsImportDialogOpen(true);
  const handleImportCAClick = () => {
    setIsImportDialogOpen(false);
    importInputRef.current?.click();
  };
  const handleImportTendiesClick = () => {
    setIsImportDialogOpen(false);
    importTendiesInputRef.current?.click();
  };
  const handleImportLinkClick = () => {
    setIsImportDialogOpen(false);
    setIsImportLinkDialogOpen(true);
  };

  const importTendiesFromUrl = async (sourceUrl: string, suggestedName?: string, suggestedCreator?: string) => {
    const cleaned = (sourceUrl || '').trim();
    if (!cleaned) throw new Error('Missing URL');
    let parsed: URL;
    try {
      parsed = new URL(cleaned);
    } catch {
      throw new Error('Invalid URL');
    }

    const response = await fetch(parsed.toString());
    if (!response.ok) throw new Error('Failed to download wallpaper');
    const blob = await response.blob();

    const { unpackTendies } = await import('@/lib/ca/ca-file');
    const tendies = await unpackTendies(blob);

    const id = Date.now().toString();
    const baseName = (suggestedName || '').trim() || 'Imported Wallpaper';
    const name = await ensureUniqueProjectName(baseName);
    const width = Math.round(tendies.project.width);
    const height = Math.round(tendies.project.height);

    await createProject({ id, name, createdAt: new Date().toISOString(), width, height, gyroEnabled: !!tendies.wallpaper || !!tendies.depthSignal });
    // 原包原样存一份：导出「原样直通」直接用它打标，场景数据一字不动。存不下不影响导入。
    if (tendies.originalBytes) {
      try { await nsSave(id, "original.tendies", tendies.originalBytes); } catch { }
    }
    const folder = `${name}.ca`;
    const indexXml = `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0">\n<dict>\n  <key>rootDocument</key>\n  <string>main.caml</string>\n</dict>\n</plist>`;
    const assetManifest = `<?xml version="1.0" encoding="UTF-8"?>\n\n<caml xmlns="http://www.apple.com/CoreAnimation/1.0">\n  <MicaAssetManifest>\n    <modules type="NSArray"/>\n  </MicaAssetManifest>\n</caml>`;

    const { serializeCAML } = await import('@/lib/ca/serialize/serializeCAML');
    const mkCaml = async (doc: { root: AnyLayer; assets?: Record<string, CAAsset>; states?: string[]; stateOverrides?: any; stateTransitions?: any; wallpaperParallaxGroups?: any }, docName: string) => {
      const root = doc.root as any;
      const layers = Array.isArray(root.children) ? root.children : (root ? [root] : []);
      const group = {
        id: `${id}-${docName}`,
        name: `Root Layer`,
        type: 'basic',
        position: { x: Math.round(width / 2), y: Math.round(height / 2) },
        size: { w: width, h: height },
        backgroundColor: root?.backgroundColor ?? '#e5e7eb',
        geometryFlipped: tendies.project.geometryFlipped,
        children: layers,
      } as any;
      return serializeCAML(
        group,
        { id, name, width, height, background: root?.backgroundColor ?? '#e5e7eb', geometryFlipped: tendies.project.geometryFlipped } as any,
        doc.states as any,
        doc.stateOverrides as any,
        doc.stateTransitions as any,
        doc.wallpaperParallaxGroups as any,
        docName === 'Background' ? 'Background' : docName === 'Floating' ? 'Floating' : undefined
      );
    };

    const creditComment = `<!--\n  Original wallpaper: ${baseName}\n  Created by: ${(suggestedCreator || '').trim() || 'Unknown'}\n  Imported from URL\n-->\n`;

    if (tendies.wallpaper) {
      const camlWallpaper = await mkCaml(tendies.wallpaper, 'Wallpaper');
      const camlWithCredit = camlWallpaper.replace('<?xml version="1.0" encoding="UTF-8"?>', `<?xml version="1.0" encoding="UTF-8"?>\n${creditComment}`);
      await putTextFile(id, `${folder}/Wallpaper.ca/main.caml`, camlWithCredit);
      await putTextFile(id, `${folder}/Wallpaper.ca/index.xml`, indexXml);
      await putTextFile(id, `${folder}/Wallpaper.ca/assetManifest.caml`, assetManifest);
      const flAssets = (tendies.wallpaper.assets || {}) as Record<string, CAAsset>;
      for (const [filename, asset] of Object.entries(flAssets)) {
        try {
          const data = asset.data instanceof Blob ? asset.data : new Blob([asset.data as ArrayBuffer]);
          await putBlobFile(id, `${folder}/Wallpaper.ca/assets/${filename}`, data);
        } catch {}
      }
    } else {
      const floatingDoc = tendies.floating;
      if (floatingDoc) {
        const camlFloating = await mkCaml(floatingDoc, 'Floating');
        const camlWithCredit = camlFloating.replace('<?xml version="1.0" encoding="UTF-8"?>', `<?xml version="1.0" encoding="UTF-8"?>\n${creditComment}`);
        await putTextFile(id, `${folder}/Floating.ca/main.caml`, camlWithCredit);
        await putTextFile(id, `${folder}/Floating.ca/index.xml`, indexXml);
        await putTextFile(id, `${folder}/Floating.ca/assetManifest.caml`, assetManifest);
        const flAssets = (floatingDoc.assets || {}) as Record<string, CAAsset>;
        for (const [filename, asset] of Object.entries(flAssets)) {
          try {
            const data = asset.data instanceof Blob ? asset.data : new Blob([asset.data as ArrayBuffer]);
            await putBlobFile(id, `${folder}/Floating.ca/assets/${filename}`, data);
          } catch {}
        }
      } else {
        const emptyFloatingCaml = `<?xml version="1.0" encoding="UTF-8"?><caml xmlns="http://www.apple.com/CoreAnimation/1.0"/>`;
        await putTextFile(id, `${folder}/Floating.ca/main.caml`, emptyFloatingCaml);
        await putTextFile(id, `${folder}/Floating.ca/index.xml`, indexXml);
        await putTextFile(id, `${folder}/Floating.ca/assetManifest.caml`, assetManifest);
      }

      if (tendies.background) {
        const camlBackground = await mkCaml(tendies.background, 'Background');
        const camlWithCredit = camlBackground.replace('<?xml version="1.0" encoding="UTF-8"?>', `<?xml version="1.0" encoding="UTF-8"?>\n${creditComment}`);
        await putTextFile(id, `${folder}/Background.ca/main.caml`, camlWithCredit);
        await putTextFile(id, `${folder}/Background.ca/index.xml`, indexXml);
        await putTextFile(id, `${folder}/Background.ca/assetManifest.caml`, assetManifest);
        const bgAssets = (tendies.background.assets || {}) as Record<string, CAAsset>;
        for (const [filename, asset] of Object.entries(bgAssets)) {
          try {
            const data = asset.data instanceof Blob ? asset.data : new Blob([asset.data as ArrayBuffer]);
            await putBlobFile(id, `${folder}/Background.ca/assets/${filename}`, data);
          } catch {}
        }
      } else {
        const emptyBackgroundCaml = `<?xml version="1.0" encoding="UTF-8"?><caml xmlns="http://www.apple.com/CoreAnimation/1.0"/>`;
        await putTextFile(id, `${folder}/Background.ca/main.caml`, emptyBackgroundCaml);
        await putTextFile(id, `${folder}/Background.ca/index.xml`, indexXml);
        await putTextFile(id, `${folder}/Background.ca/assetManifest.caml`, assetManifest);
      }
    }

    const idbList = await listProjects();
    setProjects(idbList.map(p => ({ id: p.id, name: p.name, createdAt: p.createdAt, width: p.width, height: p.height })));
    recordProjectCreated();
    window.location.href = `/editor/${id}`;
  };

  const handleImportChange: React.ChangeEventHandler<HTMLInputElement> = async (e) => {
    try {
      const file = e.target.files?.[0];
      if (!file) return;
      const isZip = /zip$/i.test(file.type) || /\.zip$/i.test(file.name);
      let dual: DualCABundle | null = null;
      let bundle: any = null;
      if (isZip) {
        try {
          const { unpackDualCAZip } = await import('@/lib/ca/ca-file');
          dual = await unpackDualCAZip(file);
        } catch (err: any) {
          const msg = String(err?.message || '');
          // Fallback: treat as a single .ca package (a zip with main.caml)
          try {
            const { unpackCA } = await import('@/lib/ca/ca-file');
            bundle = await unpackCA(file);
          } catch (fallbackErr) {
            if (msg.startsWith('UNSUPPORTED_ZIP_STRUCTURE')) {
              setMessageDialogTitle('导入 Error');
              setMessageDialogContent('不支持该 zip：需要同时包含 Background.ca 和 Floating.ca，也没法当成单个 .ca 包读取。');
              setMessageDialogOpen(true);
              return;
            }
            throw err;
          }
        }
      } else {
        const { unpackCA } = await import('@/lib/ca/ca-file');
        bundle = await unpackCA(file);
      }
      const id = Date.now().toString();
      const base = (bundle?.project?.name) || "Imported Project";
      const name = await ensureUniqueProjectName(base);
      const width = Math.round((dual?.project.width) ?? (bundle?.project.width || (bundle?.root?.size?.w ?? 0)));
      const height = Math.round((dual?.project.height) ?? (bundle?.project.height || (bundle?.root?.size?.h ?? 0)));
      const folder = `${name}.ca`;
      const indexXml = `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0">\n<dict>\n  <key>rootDocument</key>\n  <string>main.caml</string>\n</dict>\n</plist>`;
      const assetManifest = `<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n\n<caml xmlns=\"http://www.apple.com/CoreAnimation/1.0\">\n  <MicaAssetManifest>\n    <modules type=\"NSArray\"/>\n  </MicaAssetManifest>\n</caml>`;
      const root = dual ? dual.floating.root : bundle.root;
      const hasDepthLayer = (l: any): boolean => !!l?.depthSettings || (l?.children || []).some(hasDepthLayer);
      const gyroEnabled = (root?.children?.some((child: AnyLayer) => ['BACKGROUND', 'FLOATING'].includes(child.name)) ?? false)
        || (dual ? ((dual.floating.wallpaperParallaxGroups?.length ?? 0) > 0 || (dual.background.wallpaperParallaxGroups?.length ?? 0) > 0 || hasDepthLayer(dual.floating.root) || hasDepthLayer(dual.background.root))
                 : ((bundle?.wallpaperParallaxGroups?.length ?? 0) > 0 || hasDepthLayer(bundle?.root)));
      await createProject({ id,name, createdAt: new Date().toISOString(), width, height, gyroEnabled });
      // .ca 包的原始字节留底（存成 original.ca，不是完整 tendies，直通导出不认它）。
      if (bundle?.originalBytes) {
        try { await nsSave(id, "original.ca", bundle.originalBytes); } catch { }
      }

      const mkCaml = async (layers: AnyLayer[]) => {
        const { serializeCAML } = await import('@/lib/ca/serialize/serializeCAML');
        const group = {
          id,
          name: 'Root Layer',
          type: 'basic',
          position: { x: Math.round((width||0)/2), y: Math.round((height||0)/2) },
          size: { w: width||0, h: height||0 },
          backgroundColor: root?.backgroundColor ?? '#e5e7eb',
          geometryFlipped: ((dual?.project.geometryFlipped) ?? (bundle?.project.geometryFlipped ?? 0)) as 0|1,
          children: layers,
        } as any;
        const states = (dual ? dual.floating.states : bundle.states) as any;
        const stateOverrides = (dual ? dual.floating.stateOverrides : bundle.stateOverrides) as any;
        const stateTransitions = (dual ? dual.floating.stateTransitions : bundle.stateTransitions) as any;
        const wallpaperParallaxGroups = dual ? dual.floating.wallpaperParallaxGroups : bundle?.wallpaperParallaxGroups;
        return serializeCAML(
          group,
          { id, name, width, height, background: root?.backgroundColor ?? '#e5e7eb', geometryFlipped: ((dual?.project.geometryFlipped) ?? (bundle?.project.geometryFlipped ?? 0)) as 0|1 } as any,
          states,
          stateOverrides,
          stateTransitions,
          wallpaperParallaxGroups,
          dual ? 'Floating' : undefined
        );
      };
      if (dual) {
        // Floating from dual
        const flRoot = dual.floating.root as any;
        const flLayers = Array.isArray(flRoot.children) ? flRoot.children : (flRoot ? [flRoot] : []);
        const camlFloating = await mkCaml(flLayers);
        await putTextFile(id, `${folder}/Floating.ca/main.caml`, camlFloating);
        await putTextFile(id, `${folder}/Floating.ca/index.xml`, indexXml);
        await putTextFile(id, `${folder}/Floating.ca/assetManifest.caml`, assetManifest);
        // Background from dual
        const bgRoot = dual.background.root as any;
        const bgLayers = Array.isArray(bgRoot.children) ? bgRoot.children : (bgRoot ? [bgRoot] : []);
        const { serializeCAML } = await import('@/lib/ca/serialize/serializeCAML');
        const bgGroup = {
          id: `${id}-bg`,
          name: 'Root Layer',
          type: 'basic',
          position: { x: Math.round((width||0)/2), y: Math.round((height||0)/2) },
          size: { w: width||0, h: height||0 },
          backgroundColor: (bgRoot?.backgroundColor ?? '#e5e7eb'),
          geometryFlipped: ((dual.project.geometryFlipped) as 0|1),
          children: bgLayers,
        } as any;
        const camlBackground = serializeCAML(bgGroup, { id, name, width, height, background: (bgRoot?.backgroundColor ?? '#e5e7eb'), geometryFlipped: dual.project.geometryFlipped } as any, dual.background.states as any, dual.background.stateOverrides as any, dual.background.stateTransitions as any, dual.background.wallpaperParallaxGroups as any, 'Background');
        await putTextFile(id, `${folder}/Background.ca/main.caml`, camlBackground);
        await putTextFile(id, `${folder}/Background.ca/index.xml`, indexXml);
        await putTextFile(id, `${folder}/Background.ca/assetManifest.caml`, assetManifest);
      } else {
        const layers = Array.isArray(root.children) ? root.children : (root ? [root] : []);
        const camlFloating = await mkCaml(layers);
        const emptyBackgroundCaml = `<?xml version="1.0" encoding="UTF-8"?><caml xmlns="http://www.apple.com/CoreAnimation/1.0"/>`;
        if (gyroEnabled) {
          await putTextFile(id, `${folder}/Wallpaper.ca/main.caml`, camlFloating);
          await putTextFile(id, `${folder}/Wallpaper.ca/index.xml`, indexXml);
          await putTextFile(id, `${folder}/Wallpaper.ca/assetManifest.caml`, assetManifest);
        } else {
          await putTextFile(id, `${folder}/Floating.ca/main.caml`, camlFloating);
          await putTextFile(id, `${folder}/Floating.ca/index.xml`, indexXml);
          await putTextFile(id, `${folder}/Floating.ca/assetManifest.caml`, assetManifest);
          await putTextFile(id, `${folder}/Background.ca/main.caml`, emptyBackgroundCaml);
          await putTextFile(id, `${folder}/Background.ca/index.xml`, indexXml);
          await putTextFile(id, `${folder}/Background.ca/assetManifest.caml`, assetManifest);
        }
      }
      // assets
      if (dual) {
        const flAssets = (dual.floating.assets || {}) as Record<string, CAAsset>;
        for (const [filename, asset] of Object.entries(flAssets)) {
          try {
            const data = asset.data instanceof Blob ? asset.data : new Blob([asset.data as ArrayBuffer]);
            await putBlobFile(id, `${folder}/Floating.ca/assets/${filename}`, data);
          } catch {}
        }
        const bgAssets = (dual.background.assets || {}) as Record<string, CAAsset>;
        for (const [filename, asset] of Object.entries(bgAssets)) {
          try {
            const data = asset.data instanceof Blob ? asset.data : new Blob([asset.data as ArrayBuffer]);
            await putBlobFile(id, `${folder}/Background.ca/assets/${filename}`, data);
          } catch {}
        }
      } else if (bundle?.assets) {
        const assets = bundle.assets as Record<string, CAAsset>;
        for (const [filename, asset] of Object.entries(assets)) {
          try {
            const data = asset.data instanceof Blob ? asset.data : new Blob([asset.data as ArrayBuffer]);
            await putBlobFile(id, `${folder}/${gyroEnabled ? 'Wallpaper' : 'Floating'}.ca/assets/${filename}`, data);
          } catch {}
        }
      }
      const idbList = await listProjects();
      setProjects(idbList.map(p => ({ id: p.id, name: p.name, createdAt: p.createdAt, width: p.width, height: p.height })));
      recordProjectCreated();

      window.location.href = `/editor/${id}`;
    } catch (err) {
      console.error('导入 failed', err);
    } finally {
      if (importInputRef.current) importInputRef.current.value = '';
    }
  };

  // tendies 导入改走转换：解 zip、解析 CAML 得图层后，直接转成 project.json + 共享 assets，
  // 图片先写、project.json 最后写并校验，校验通过才进编辑器；不再先写一堆 main.caml 再靠编辑器加载时拼。
  // Shared .tendies import: the file input and the native share-sheet bridge
  // both go through this. blob is the .tendies package (zip or WALLIVE1),
  // filename is its original name (used for the project name).
  const importTendiesBlob = useCallback(async (blob: Blob, filename: string) => {
    try {
      const { unpackTendies } = await import('@/lib/ca/ca-file');
      const tendies = await unpackTendies(blob);

      const id = Date.now().toString();
      const fileName = filename.replace(/\.(ca|tendies)$/i, '');
      const name = await ensureUniqueProjectName(fileName);
      const width = Math.round(tendies.project.width);
      const height = Math.round(tendies.project.height);
      const gyroEnabled = !!tendies.wallpaper || !!tendies.depthSignal;
      await createProject({ id, name, createdAt: new Date().toISOString(), width, height, gyroEnabled });

      const toDoc = (bundle: { root: AnyLayer; assets?: Record<string, CAAsset>; states?: string[]; stateOverrides?: any; stateTransitions?: any; wallpaperParallaxGroups?: any } | undefined): ProjectJsonDoc => {
        if (!bundle) return emptyProjectJsonDoc();
        const root = bundle.root as any;
        const layers = layersFromImportedRoot(root, width, height);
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
      // 分层深景包合并回 BACKGROUND/FLOATING 两组（逆操作），导回就有深景。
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

      // 图片先写共享 assets/（同名先到先得，与迁移规则一致），写失败直接报错，不留半成品进编辑器。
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
      let assetCursor = 0;
      await Promise.all(Array.from({ length: Math.min(6, assetJobs.length) }, async () => {
        while (assetCursor < assetJobs.length) {
          const job = assetJobs[assetCursor++];
          await nsSave(id, `assets/${job.filename}`, job.data, { verify: false });
        }
      }));
      await nsSaveVerified(id, "project.json", JSON.stringify(json));

      // 原包原样存一份：导出「原样直通」直接用它打标，场景数据一字不动
      //（与查看器分享同款机制）。存不下不影响导入，只是直通导出拿不到原包。
      if (tendies.originalBytes) {
        try { await nsSave(id, "original.tendies", tendies.originalBytes); } catch { }
      }

      const idbList = await listProjects();
      setProjects(idbList.map(p => ({ id: p.id, name: p.name, createdAt: p.createdAt, width: p.width, height: p.height })));
      recordProjectCreated();

      window.location.href = `/editor/${id}`;
    } catch (err) {
      console.error('Tendies import failed', err);
      const errorMessage = err instanceof Error ? err.message : 'Unknown error';

      if (errorMessage.includes('MERCURY_POSTER_NOT_SUPPORTED')) {
        setMessageDialogTitle('Mercury Poster Not Supported');
        setMessageDialogContent('Mercury Poster wallpapers cannot be imported into CAPlayground. These wallpapers store their assets in system files that cannot be modified or extracted.');
      } else {
        setMessageDialogTitle('导入 Error');
        setMessageDialogContent(`Failed to import tendies file: ${errorMessage}`);
      }
      setMessageDialogOpen(true);
    }
  }, [setProjects, setMessageDialogTitle, setMessageDialogContent, setMessageDialogOpen]);

  const handleImportTendiesChange: React.ChangeEventHandler<HTMLInputElement> = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      await importTendiesBlob(file, file.name);
    } finally {
      if (importTendiesInputRef.current) importTendiesInputRef.current.value = '';
    }
  };

  // Native share-sheet bridge: the iOS wrapper calls this after the user shares
  // a .tendies file to the app. Base64 in, same import flow as the file input.
  // The wrapper waits for the page to load before calling, and retries are
  // harmless (a second import just creates a second project with a unique name).
  useEffect(() => {
    (window as any).__nativeImportTendies = async (base64: string, filename: string) => {
      try {
        // 分段解码：大包整段 atob 拼出几十 MB 二进制字符串，
        // WKWebView 里容易顶内存/卡死，分享进来就没反应。
        // 按 1MB（4 的倍数）一段段解进预分配的字节数组。
        const byteLength = Math.floor((base64.length * 3) / 4);
        const bytes = new Uint8Array(byteLength);
        let offset = 0;
        const SEGMENT = 1024 * 1024;
        for (let start = 0; start < base64.length; start += SEGMENT) {
          const binary = atob(base64.slice(start, start + SEGMENT));
          for (let i = 0; i < binary.length; i++) bytes[offset++] = binary.charCodeAt(i);
        }
        const blob = new Blob([bytes.subarray(0, offset)], { type: 'application/octet-stream' });
        await importTendiesBlob(blob, filename);
        return { ok: true };
      } catch (err) {
        console.error('Native tendies import failed', err);
        return { ok: false, error: err instanceof Error ? err.message : 'Unknown error' };
      }
    };
    return () => { delete (window as any).__nativeImportTendies; };
  }, [importTendiesBlob]);

  // 一键压缩图层素材：压工程本身，导出自然变小。画质优先，肉眼看不出为准：
  // 帧图缩到显示宽、重复素材合并、无透明转高质量 JPEG、透明保真彩、删垃圾。
  const runOneClickCompress = async () => {
    if (compressRunningRef.current) return;
    const targets = (isSelectMode && selectedIds.length > 0
      ? mergedProjects.filter((p) => selectedIds.includes(p.id))
      : mergedProjects
    ).filter((p) => !p.isCloudOnly);
    if (targets.length === 0) {
      setCompressResult("没有可压缩的本机项目。");
      return;
    }
    compressRunningRef.current = true;
    setCompressRunning(true);
    setCompressResult(null);
    try {
      const { compressProjectAssets, deleteObsoletePaths, formatBytes } = await import("@/lib/project-compress");
      let before = 0, after = 0, merged = 0, converted = 0, resized = 0, junk = 0;
      let doneProjects = 0, skipped = 0;
      const failed: string[] = [];
      for (const project of targets) {
        setCompressStatus(`正在压缩「${project.name}」…（${doneProjects + 1}/${targets.length}）`);
        try {
          const text = await nsLoadTextIfExists(project.id, PROJECT_JSON_PATH);
          if (!text) { skipped++; continue; }
          const proj = await getProject(project.id);
          const meta = {
            id: project.id,
            name: proj?.name || project.name,
            width: proj?.width || project.width || 390,
            height: proj?.height || project.height || 844,
            background: "#e5e7eb",
            geometryFlipped: 0 as 0 | 1,
            gyroEnabled: (proj as any)?.gyroEnabled ?? false,
          };
          const doc = jsonToProjectDoc(JSON.parse(text), meta as any);
          const { newDoc, result, obsoletePaths } = await compressProjectAssets(
            doc as any, project.id,
            (d, t) => setCompressStatus(`正在压缩「${project.name}」… 素材 ${d}/${t}`),
          );
          // 先存新引用，再删旧文件，中途失败不丢图。
          await nsSaveVerified(project.id, PROJECT_JSON_PATH, JSON.stringify(projectDocToJson(newDoc as any)));
          await deleteObsoletePaths(project.id, obsoletePaths);
          before += result.beforeBytes;
          after += result.afterBytes;
          merged += result.mergedCount;
          converted += result.convertedCount;
          resized += result.resizedCount;
          junk += result.junkCount;
          doneProjects++;
        } catch (e) {
          failed.push(project.name);
        }
      }
      const pct = before > 0 ? Math.round((1 - after / before) * 100) : 0;
      const parts: string[] = [];
      if (merged) parts.push(`合并重复 ${merged} 张`);
      if (converted) parts.push(`转高质量 JPEG ${converted} 张`);
      if (resized) parts.push(`缩到显示宽 ${resized} 张`);
      if (junk) parts.push(`删垃圾 ${junk} 个`);
      let text = after < before
        ? `压好了（${doneProjects} 个项目）：${formatBytes(before)} → ${formatBytes(after)}，小了 ${pct}%${parts.length ? `（${parts.join("、")}）` : ""}。画质优先，肉眼看不出。`
        : `已经很小了（${doneProjects} 个项目）：${formatBytes(before)}，没再压。画质优先，压不动就不硬压。`;
      if (skipped) text += ` ${skipped} 个项目还没在本机打开过，跳过了。`;
      if (failed.length) text += ` ${failed.length} 个没压成（${failed.join("、")}），工程没动。`;
      setCompressResult(text);
    } catch (e) {
      setCompressResult(`压缩没完成：${e instanceof Error ? e.message : String(e)}。工程没动。`);
    } finally {
      compressRunningRef.current = false;
      setCompressRunning(false);
      setCompressStatus(null);
    }
  };

  const openBulkDelete = () => {
    setDeleteFromDevice(true);
    setDeleteFromCloud(false);
    setIsBulkDeleteOpen(true);
  };

  const performBulkDelete = async () => {
    if (selectedIds.length === 0) return;
    if (!deleteFromDevice && !deleteFromCloud) return;

    try {
      const selectedProjects = mergedProjects.filter(p => selectedIds.includes(p.id));

      for (const project of selectedProjects) {
        if (deleteFromDevice) {
          await deleteProject(project.id);
        }

        if (deleteFromCloud && project.driveFileId) {
          const { getSupabaseBrowserClient } = await import("@/lib/supabase");
          const supabase = getSupabaseBrowserClient();
          const { data: { session } } = await supabase.auth.getSession();
          if (!session) continue;

          try {
            const response = await fetch('/api/drive/delete', {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${session.access_token}`
              },
              body: JSON.stringify({ fileId: project.driveFileId })
            });

            if (response.ok) {
              const syncData = JSON.parse(localStorage.getItem('caplayground-sync') || '{}');
              delete syncData[project.id];
              localStorage.setItem('caplayground-sync', JSON.stringify(syncData));
            }
          } catch (err) {
            console.error(`Failed to delete ${project.name} from cloud:`, err);
          }
        }
      }

      if (deleteFromDevice) {
        const idbList = await listProjects();
        setProjects(idbList.map(p => ({ id: p.id, name: p.name, createdAt: p.createdAt, width: p.width, height: p.height })));
      }

      if (deleteFromCloud) {
        await fetchCloudProjects();
      }
    } finally {
      setSelectedIds([]);
      setIsSelectMode(false);
      setIsBulkDeleteOpen(false);
    }
  };

  const handleKeyPress = (e: React.KeyboardEvent) => {
    if (e.key === "Enter") {
      createProjectFromDialog();
    }
  };

  const handleEditKeyPress = (e: React.KeyboardEvent) => {
    if (e.key === "Enter") {
      saveEdit();
    } else if (e.key === "Escape") {
      setEditingProjectId(null);
      setEditingName("");
    }
  };

  return (
    <div className="container mx-auto px-2 sm:px-4 pt-4 pb-24" style={{ paddingTop: "max(16px, env(safe-area-inset-top))" }}>
      {/* 顶栏别挡时间栏：页面顶部留出刘海/灵动岛的高度，内容从状态栏下面开始。
          “我的项目”大标题、说明文字、本地桥那行都已去掉（用户要求），顶上只剩搜索框那一行；
          桥本身的连接逻辑没动（存项目还走它），只删了界面上那一行。 */}
      {/* 壁纸交流群（壁纸匣同款）：左下角固定悬浮，不随列表滚动；
        蓝色企鹅 + 流光字，点整条跳 QQ 加群。列表底部留了空，滚动时不挡项目卡操作。 */}
      <a
        href="mqqapi://card/show_pslcard?src_type=internal&version=1&uin=153226955&card_type=group&source=qrcode"
        data-group-entry
        aria-label="壁纸交流群，QQ 群 153226955，点开加群"
        title="壁纸交流群 QQ 群 153226955"
        className="fixed left-3 z-40 flex items-center gap-2.5 rounded-xl border border-white/10 bg-black/55 px-3.5 py-2 backdrop-blur-md active:scale-[0.97] transition-transform"
        style={{ bottom: "calc(env(safe-area-inset-bottom) + 12px)" }}
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/qq-penguin-blue.png" alt="" className="h-7 w-7 object-contain" />
        <span className="caplay-qq-flow-text text-sm font-light">壁纸交流群</span>
      </a>
      <div className="max-w-7xl mx-auto">
        {/* 工具栏固定在顶部：下滑列表时搜索框和按钮不跟着滚走（sticky + 玻璃底，内容从下面滑过时能看清）。 */}
      <div className="caplay-glass sticky top-0 z-30 mb-4 flex flex-col gap-2 p-3 md:flex-row md:items-center md:justify-between">
          <div className="flex-1">
            {/* Search & filters */}
            <div className="flex gap-2 items-center">
              <Input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="按名称搜索项目…"
                className="max-w-md bg-white/5 border-white/20"
              />
              <div className="rounded-full border border-white/20 bg-white/5 p-0.5 flex">
                <Button
                  variant={viewMode === "grid" ? "secondary" : "ghost"}
                  size="icon"
                  className="caplay-pill h-10 w-10 text-foreground"
                  onClick={() => setViewMode("grid")}
                  title="网格视图"
                >
                  <Grid3x3 className="h-4 w-4" />
                </Button>
                <Button
                  variant={viewMode === "list" ? "secondary" : "ghost"}
                  size="icon"
                  className="caplay-pill h-10 w-10 text-foreground"
                  onClick={() => setViewMode("list")}
                  title="列表视图"
                >
                  <List className="h-4 w-4" />
                </Button>
              </div>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="outline" size="icon" className="bg-white/5 border-white/20">
                    <SlidersHorizontal className="h-4 w-4" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-48">
                  <DropdownMenuLabel>时间范围</DropdownMenuLabel>
                  <DropdownMenuItem
                    onClick={() => setDateFilter("all")}
                    className={dateFilter === "all" ? "bg-accent" : ""}
                  >
                    {dateFilter === "all" && <Check className="h-4 w-4 mr-2" />}
                    {dateFilter !== "all" && <span className="w-4 mr-2" />}
                    全部时间
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    onClick={() => setDateFilter("7")}
                    className={dateFilter === "7" ? "bg-accent" : ""}
                  >
                    {dateFilter === "7" && <Check className="h-4 w-4 mr-2" />}
                    {dateFilter !== "7" && <span className="w-4 mr-2" />}
                    最近7天
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    onClick={() => setDateFilter("30")}
                    className={dateFilter === "30" ? "bg-accent" : ""}
                  >
                    {dateFilter === "30" && <Check className="h-4 w-4 mr-2" />}
                    {dateFilter !== "30" && <span className="w-4 mr-2" />}
                    最近30天
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    onClick={() => setDateFilter("year")}
                    className={dateFilter === "year" ? "bg-accent" : ""}
                  >
                    {dateFilter === "year" && <Check className="h-4 w-4 mr-2" />}
                    {dateFilter !== "year" && <span className="w-4 mr-2" />}
                    今年
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuLabel>存储位置</DropdownMenuLabel>
                  <DropdownMenuItem
                    onClick={() => setLocationFilter("all")}
                    className={locationFilter === "all" ? "bg-accent" : ""}
                  >
                    {locationFilter === "all" && <Check className="h-4 w-4 mr-2" />}
                    {locationFilter !== "all" && <span className="w-4 mr-2" />}
                    All locations
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    onClick={() => setLocationFilter("device")}
                    className={locationFilter === "device" ? "bg-accent" : ""}
                  >
                    {locationFilter === "device" && <Check className="h-4 w-4 mr-2" />}
                    {locationFilter !== "device" && <span className="w-4 mr-2" />}
                    仅本机
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    onClick={() => setLocationFilter("cloud")}
                    className={locationFilter === "cloud" ? "bg-accent" : ""}
                  >
                    {locationFilter === "cloud" && <Check className="h-4 w-4 mr-2" />}
                    {locationFilter !== "cloud" && <span className="w-4 mr-2" />}
                    仅云端
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    onClick={() => setLocationFilter("both")}
                    className={locationFilter === "both" ? "bg-accent" : ""}
                  >
                    {locationFilter === "both" && <Check className="h-4 w-4 mr-2" />}
                    {locationFilter !== "both" && <span className="w-4 mr-2" />}
                    本机和云端
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuLabel>排序方式</DropdownMenuLabel>
                  <DropdownMenuItem
                    onClick={() => setSortBy("recent")}
                    className={sortBy === "recent" ? "bg-accent" : ""}
                  >
                    {sortBy === "recent" && <Check className="h-4 w-4 mr-2" />}
                    {sortBy !== "recent" && <span className="w-4 mr-2" />}
                    最新在前
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    onClick={() => setSortBy("oldest")}
                    className={sortBy === "oldest" ? "bg-accent" : ""}
                  >
                    {sortBy === "oldest" && <Check className="h-4 w-4 mr-2" />}
                    {sortBy !== "oldest" && <span className="w-4 mr-2" />}
                    最旧在前
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    onClick={() => setSortBy("name-asc")}
                    className={sortBy === "name-asc" ? "bg-accent" : ""}
                  >
                    {sortBy === "name-asc" && <Check className="h-4 w-4 mr-2" />}
                    {sortBy !== "name-asc" && <span className="w-4 mr-2" />}
                    名称 A→Z
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    onClick={() => setSortBy("name-desc")}
                    className={sortBy === "name-desc" ? "bg-accent" : ""}
                  >
                    {sortBy === "name-desc" && <Check className="h-4 w-4 mr-2" />}
                    {sortBy !== "name-desc" && <span className="w-4 mr-2" />}
                    名称 Z→A
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          </div>
          <div className="w-full md:w-auto flex flex-wrap gap-2 max-md:gap-1">
            <Button variant={isSelectMode ? "secondary" : "outline"} className="caplay-pill max-md:flex-1 max-md:min-w-0 max-md:px-1 max-md:justify-center whitespace-nowrap" onClick={toggleSelectMode}>
              {isSelectMode ? "完成" : "选择"}
            </Button>
            <input
              ref={importInputRef}
              type="file"
              accept=".ca,application/zip"
              onChange={handleImportChange}
              className="hidden"
            />
            <input
              ref={importTendiesInputRef}
              type="file"
              accept=".tendies"
              onChange={handleImportTendiesChange}
              className="hidden"
            />
            {!isSelectMode && (
              <>
                {/* 网页预览入口：进查看器图库（和项目同一套本机存储），
                    点任意一张看锁屏效果；from=projects 让图库顶上出“项目”返回键。 */}
                <Button variant="outline" className="caplay-pill max-md:flex-1 max-md:min-w-0 max-md:px-1 max-md:justify-center whitespace-nowrap" asChild>
                  <a href="/viewer.html?from=projects" aria-label="网页预览">
                    <Eye className="h-4 w-4 mr-1" /> 预览
                  </a>
                </Button>
                <Button variant="outline" className="caplay-pill max-md:flex-1 max-md:min-w-0 max-md:px-1 max-md:justify-center whitespace-nowrap" onClick={handleImportClick}>
                  <Upload className="h-4 w-4 mr-1" /> 导入
                </Button>
                <Button variant="outline" className="caplay-pill max-md:flex-1 max-md:min-w-0 max-md:px-1 max-md:justify-center whitespace-nowrap" onClick={() => setIsCreateOpen(true)}>
                  <Plus className="h-4 w-4 mr-1" /> 新建
                </Button>
                {/* 一键压缩：手机上单独第二行整行，不跟第一行挤。交流群在左下角固定悬浮。 */}
                <Button
                  variant="outline"
                  className="caplay-pill max-md:basis-full max-md:min-w-0 max-md:px-1 max-md:justify-center whitespace-nowrap"
                  disabled={compressRunning}
                  onClick={runOneClickCompress}
                  data-one-click-compress
                  title="把全部项目的图层素材压小：帧图缩到显示宽、重复的合并、无透明转高质量 JPEG、透明保真彩、删垃圾。画质优先，肉眼看不出；选了项目就只压选中的"
                >
                  <Shrink className="h-4 w-4 mr-1" /> {compressRunning ? "压缩中…" : "一键压缩"}
                </Button>
              </>
            )}
            {isSelectMode && (
              <>
                <Button
                  variant="destructive"
                  onClick={openBulkDelete}
                  disabled={selectedIds.length === 0}
                >
                  <Trash2 className="h-4 w-4 mr-2" /> 删除 ({selectedIds.length})
                </Button>
                <Button
                  onClick={runOneClickCompress}
                  disabled={selectedIds.length === 0 || compressRunning}
                  variant="outline"
                  className="caplay-pill"
                  data-one-click-compress
                  title="只压缩选中的项目，画质优先，肉眼看不出"
                >
                  <Shrink className="h-4 w-4 mr-2" /> {compressRunning ? "压缩中…" : `一键压缩 (${selectedIds.length})`}
                </Button>
                <Button
                  onClick={handleUploadToDrive}
                  disabled={selectedIds.length === 0}
                  variant="outline"
                  className="caplay-pill"
                >
                  <Cloud className="h-4 w-4 mr-2" /> 同步到云端 ({selectedIds.length})
                </Button>
              </>
            )}
          </div>
        </div>

        {(compressStatus || compressResult) && (
          <div
            className="rounded-md border px-3 py-2 text-sm leading-snug"
            data-compress-result
          >
            {compressStatus || compressResult}
          </div>
        )}

        {/* Create Project Dialog */}
        <Dialog open={isCreateOpen} onOpenChange={setIsCreateOpen}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>新建项目</DialogTitle>
            </DialogHeader>
            <div className="space-y-4">
              <div className="space-y-2">
                <label className="text-sm font-medium" htmlFor="project-name">项目名称</label>
                <Input
                  id="project-name"
                  value={newProjectName}
                  onChange={(e) => setNewProjectName(e.target.value)}
                  onKeyDown={handleKeyPress}
                  placeholder="新壁纸"
                  autoFocus
                />
              </div>

              <div className="space-y-1.5">
                <label className="text-sm font-medium">画布尺寸</label>
                <div className="grid grid-cols-3 gap-2" role="group" aria-label="画布尺寸">
                  {CANVAS_PRESETS.map((cp) => {
                    const active = !useDeviceSelector && rootWidth === cp.width && rootHeight === cp.height;
                    return (
                      <Button
                        key={cp.id}
                        type="button"
                        variant={active ? "default" : "outline"}
                        className="h-auto flex-col gap-0.5 py-2"
                        aria-pressed={active}
                        onClick={() => { setUseDeviceSelector(false); setRootWidth(cp.width); setRootHeight(cp.height); }}
                      >
                        <span className="text-sm font-medium">{cp.label}</span>
                        <span className="text-xs opacity-80">{cp.width}×{cp.height}</span>
                      </Button>
                    );
                  })}
                </div>
                <p className="text-xs text-muted-foreground">做 iPad 壁纸就选 iPad 竖屏或横屏，导入视频会按这个尺寸铺满。</p>
              </div>

              <div className="flex items-center space-x-2">
                <Checkbox
                  id="device-selector"
                  checked={useDeviceSelector}
                  onCheckedChange={(checked) => setUseDeviceSelector(!!checked)}
                />
                <Label htmlFor="device-selector" className="text-sm font-medium cursor-pointer">
                  按设备设置尺寸
                </Label>
              </div>

              <div className="flex items-center space-x-2">
                <Checkbox
                  id="gyro-enabled"
                  checked={gyroEnabled}
                  onCheckedChange={(checked) => setGyroEnabled(!!checked)}
                />
                <Label htmlFor="gyro-enabled" className="text-sm font-medium cursor-pointer">
                  [测试版] 开启陀螺仪（视差效果）
                </Label>
              </div>

              {useDeviceSelector ? (
                <div className="space-y-2">
                  <label className="text-sm font-medium" htmlFor="device-select">设备</label>
                  <Select value={selectedDevice} onValueChange={setSelectedDevice}>
                    <SelectTrigger id="device-select">
                      <SelectValue placeholder="选择设备" />
                    </SelectTrigger>
                    <SelectContent className="max-h-[300px]">
                      <div className="px-2 py-1.5 text-xs font-semibold text-muted-foreground">iPhone</div>
                      {getDevicesByCategory('iPhone').map((device) => (
                        <SelectItem key={device.name} value={device.name}>
                          {device.name} ({device.width} × {device.height})
                        </SelectItem>
                      ))}
                      <div className="px-2 py-1.5 text-xs font-semibold text-muted-foreground mt-2">iPad</div>
                      {getDevicesByCategory('iPad').map((device) => (
                        <SelectItem key={device.name} value={device.name}>
                          {device.name} ({device.width} × {device.height})
                        </SelectItem>
                      ))}
                      <div className="px-2 py-1.5 text-xs font-semibold text-muted-foreground mt-2">iPod touch</div>
                      {getDevicesByCategory('iPod touch').map((device) => (
                        <SelectItem key={device.name} value={device.name}>
                          {device.name} ({device.width} × {device.height})
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <p className="text-xs text-muted-foreground">390 × 844 是 iPhone 最兼容的默认尺寸。</p>
                </div>
              ) : (
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-2">
                    <label className="text-sm font-medium" htmlFor="root-width">宽度（像素）</label>
                    <Input
                      id="root-width"
                      type="number"
                      min={1}
                      value={rootWidth}
                      onChange={(e) => setRootWidth(Number(e.target.value))}
                      onKeyDown={handleKeyPress}
                    />
                  </div>
                  <div className="space-y-2">
                    <label className="text-sm font-medium" htmlFor="root-height">高度（像素）</label>
                    <Input
                      id="root-height"
                      type="number"
                      min={1}
                      value={rootHeight}
                      onChange={(e) => setRootHeight(Number(e.target.value))}
                      onKeyDown={handleKeyPress}
                    />
                  </div>
                </div>
              )}
            </div>
            <DialogFooter>
              <Button variant="outline" onClick={() => setIsCreateOpen(false)}>取消</Button>
              <Button
                onClick={createProjectFromDialog}
                disabled={!newProjectName.trim() || (!useDeviceSelector && (!Number.isFinite(rootWidth) || !Number.isFinite(rootHeight) || rootWidth <= 0 || rootHeight <= 0))}
              >
                创建
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        {/* Projects List */
        }
        <div className="space-y-2">
          <h2 className="text-xl font-semibold">
            你的项目 ({filteredProjects.length}
            {query || dateFilter !== "all" ? ` of ${projectsArray.length}` : ""})
          </h2>

          {projectsArray.length === 0 ? (
            <div className="caplay-glass-soft text-center py-12">
              <Folder className="h-12 w-12 mx-auto text-muted-foreground mb-4" />
              <p className="text-muted-foreground">还没有项目，先创建第一个项目吧！</p>
            </div>
          ) : filteredProjects.length === 0 ? (
            <div className="caplay-glass-soft text-center py-12">
              <Folder className="h-12 w-12 mx-auto text-muted-foreground mb-4" />
              <p className="text-muted-foreground">没有符合搜索/筛选的项目。</p>
              {(query || dateFilter !== "all") && (
                <div className="mt-4 flex justify-center gap-2">
                  <Button variant="outline" size="sm" onClick={() => setQuery("")}>清除搜索</Button>
                  <Button variant="outline" size="sm" onClick={() => setDateFilter("all")}>重置日期</Button>
                </div>
              )}
            </div>
          ) : viewMode === "grid" ? (
            <div className="grid grid-cols-4 md:grid-cols-6 lg:grid-cols-8 gap-2">
              {/* 卡片再缩小：手机 4 列、平板 6 列、桌面 8 列，一屏能看到更多项目；卡内边距和按钮也收紧。 */}
              {filteredProjects.slice(0, visibleCount).map((project) => {
                const isSelected = selectedIds.includes(project.id);
                return (
                  <Card
                    key={project.id}
                    ref={(el) => observeCard(el, project)}
                    data-project-id={project.id}
                    className={`caplay-glass-soft caplay-project-card relative p-0 ${isSelectMode && isSelected ? 'border-accent ring-2 ring-accent/30' : ''}`}
                    onClick={() => {
                      if (isSelectMode) {
                        toggleSelection(project.id);
                      } else {
                        openProject(project);
                      }
                    }}
                  >
                    <CardContent className="p-1.5">
                      {/* Selection checkmark */}
                      {isSelectMode && (
                        <div className="absolute top-2 right-2 h-6 w-6 rounded-full border flex items-center justify-center bg-background/70">
                          {isSelected && <Check className="h-4 w-4 text-accent" />}
                        </div>
                      )}
                      {/* Preview thumbnail：轻量小图 thumb.jpg，没读到先显示占位 */}
                      <div className="relative mb-1 overflow-hidden rounded-md border bg-muted">
                        <AspectRatio ratio={(project.width || 390) / (project.height || 844)}>
                          {thumbUrls[project.id] ? (
                            <img src={thumbUrls[project.id]} alt={project.name} loading="lazy" className="h-full w-full object-cover" />
                          ) : (
                            <div className="h-full w-full bg-muted" />
                          )}
                        </AspectRatio>
                        {/* 网页预览键压在缩略图右上角：卡片窄（手机 4 列），
                            再加一排按钮会把卡撑高；眼睛键不占布局、点开直接看锁屏。 */}
                        {!isSelectMode && (
                          <button
                            type="button"
                            aria-label={`网页预览 ${project.name}`}
                            title="网页预览"
                            className="absolute right-1 top-1 flex h-7 w-7 items-center justify-center rounded-full border border-white/35 bg-black/45 text-white backdrop-blur-md"
                            onClick={(e) => { e.stopPropagation(); previewProject(project); }}
                          >
                            <Eye className="h-4 w-4" />
                          </button>
                        )}
                      </div>
                      <div className="flex items-start justify-between">
                        <div
                          className="flex-1 min-w-0 cursor-pointer select-none"
                          onClick={(e) => {
                            e.stopPropagation();
                            if (isSelectMode) {
                              toggleSelection(project.id);
                            } else {
                              openProject(project);
                            }
                          }}
                        >
                          <h3 className="font-medium text-sm block truncate" title={project.name}>
                            {renderHighlighted(project.name, query)}
                          </h3>
                        </div>
                        {/* actions menu */}
                        <div className="ml-2">
                          <DropdownMenu>
                            <DropdownMenuTrigger asChild>
                              <Button
                                size="icon"
                                variant="ghost"
                                className={`h-8 w-8 ${isSelectMode ? 'opacity-50 pointer-events-none' : ''}`}
                                disabled={isSelectMode}
                                onClick={(e) => e.stopPropagation()}
                              >
                                <MoreVertical className="h-4 w-4" />
                              </Button>
                            </DropdownMenuTrigger>
                            <DropdownMenuContent align="end">
                              <DropdownMenuItem onClick={(e) => { e.stopPropagation(); startEditing(project); }}>
                                <Edit3 className="h-4 w-4 mr-2" />
                                重命名
                              </DropdownMenuItem>
                              {project.storageLocation !== 'Cloud' && (
                                <DropdownMenuItem onClick={async (e) => {
                                  e.stopPropagation();
                                  await syncSingleProject(project.id);
                                }}>
                                  <Cloud className="h-4 w-4 mr-2" />
                                  同步到云端
                                </DropdownMenuItem>
                              )}
                              <DropdownMenuItem
                                className="text-destructive focus:text-destructive"
                                onClick={(e) => { e.stopPropagation(); confirmDelete(project); }}
                              >
                                <Trash2 className="h-4 w-4 mr-2" />
                                删除
                              </DropdownMenuItem>
                            </DropdownMenuContent>
                          </DropdownMenu>
                        </div>
                      </div>
                      {/* 保存位置：单独一行、不换行（卡片窄时“已保存到本机”会被断成两行） */}
                      <div className="flex items-center gap-1 mt-1 whitespace-nowrap">
                        {project.storageLocation === 'Device and Cloud' ? (
                          <>
                            <div className="flex items-center gap-0.5 shrink-0">
                              <HardDrive className="h-3 w-3 text-muted-foreground" />
                              <Cloud className="h-3 w-3 text-muted-foreground" />
                            </div>
                            <span className="text-xs text-muted-foreground whitespace-nowrap truncate min-w-0">
                              {project.needsSync ? '未同步' : '已保存到本机和云端'}
                            </span>
                          </>
                        ) : project.storageLocation === 'Cloud' ? (
                          <>
                            <Cloud className="h-3 w-3 shrink-0 text-muted-foreground" />
                            <span className="text-xs text-muted-foreground whitespace-nowrap">已保存到云端</span>
                          </>
                        ) : (
                          <>
                            <HardDrive className="h-3 w-3 shrink-0 text-muted-foreground" />
                            <span className="text-xs text-muted-foreground whitespace-nowrap">已保存到本机</span>
                          </>
                        )}
                      </div>
                      {/* Open Project */}
                      <div className="mt-1.5">
                        <Button
                          variant="outline"
                          className={`w-full justify-center h-7 text-xs bg-white/10 border-white/30 backdrop-blur-md hover:bg-white/20 ${isSelectMode ? 'opacity-50 pointer-events-none' : ''}`}
                          disabled={isSelectMode}
                          onClick={(e) => { e.stopPropagation(); openProject(project); }}
                        >
                          打开项目 <ArrowRight className="h-4 w-4 ml-2" />
                        </Button>
                      </div>
                    </CardContent>
                  </Card>
                );
              })}
              {visibleCount < filteredProjects.length && (
                <>
                  <div className="col-span-full flex items-center justify-center text-xs text-muted-foreground py-3">
                    正在加载更多…
                  </div>
                  <div ref={sentinelRef} className="col-span-full h-1" />
                </>
              )}
            </div>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-2">
              {filteredProjects.slice(0, visibleCount).map((project) => {
                const isSelected = selectedIds.includes(project.id);
                return (
                  <Card
                    key={project.id}
                    ref={(el) => observeCard(el, project)}
                    data-project-id={project.id}
                    className={`caplay-glass-soft caplay-project-card relative p-0 ${isSelectMode && isSelected ? 'border-accent ring-2 ring-accent/30' : ''}`}
                    onClick={() => {
                      if (isSelectMode) {
                        toggleSelection(project.id);
                      } else {
                        openProject(project);
                      }
                    }}
                  >
                    <CardContent className="p-3">
                      <div className="flex flex-col gap-3">
                        <div className="flex gap-3 items-center">
                          {isSelectMode && (
                            <div className="flex-shrink-0 h-6 w-6 rounded-full border flex items-center justify-center">
                              {isSelected && <Check className="h-4 w-4 text-accent" />}
                            </div>
                          )}
                          <div className="flex-shrink-0 w-16 h-16 overflow-hidden rounded-md border bg-muted">
                            {thumbUrls[project.id] ? (
                              <img src={thumbUrls[project.id]} alt="" loading="lazy" className="h-full w-full object-cover" />
                            ) : (
                              <div className="h-full w-full bg-muted" />
                            )}
                          </div>
                          <div className="flex-1 min-w-0">
                            <h3 className="font-medium truncate" title={project.name}>
                              {renderHighlighted(project.name, query)}
                            </h3>
                            <div className="flex items-center gap-1 mt-1 whitespace-nowrap">
                              {project.storageLocation === 'Device and Cloud' ? (
                                <>
                                  <div className="flex items-center gap-0.5">
                                    <HardDrive className="h-3 w-3 text-muted-foreground" />
                                    <Cloud className="h-3 w-3 text-muted-foreground" />
                                  </div>
                                  <span className="text-xs text-muted-foreground whitespace-nowrap">
                                    {project.needsSync ? '未同步' : '已保存到本机和云端'}
                                  </span>
                                </>
                              ) : project.storageLocation === 'Cloud' ? (
                                <>
                                  <Cloud className="h-3 w-3 text-muted-foreground" />
                                  <span className="text-xs text-muted-foreground whitespace-nowrap">已保存到云端</span>
                                </>
                              ) : (
                                <>
                                  <HardDrive className="h-3 w-3 text-muted-foreground" />
                                  <span className="text-xs text-muted-foreground whitespace-nowrap">已保存到本机</span>
                                </>
                              )}
                            </div>
                          </div>
                          <div className="flex-shrink-0">
                            <DropdownMenu>
                              <DropdownMenuTrigger asChild>
                                <Button
                                  size="icon"
                                  variant="ghost"
                                  className={`h-8 w-8 ${isSelectMode ? 'opacity-50 pointer-events-none' : ''}`}
                                  disabled={isSelectMode}
                                  onClick={(e) => e.stopPropagation()}
                                >
                                  <MoreVertical className="h-4 w-4" />
                                </Button>
                              </DropdownMenuTrigger>
                              <DropdownMenuContent align="end">
                                <DropdownMenuItem onClick={(e) => { e.stopPropagation(); startEditing(project); }}>
                                  <Edit3 className="h-4 w-4 mr-2" />
                                  重命名
                                </DropdownMenuItem>
                                {project.storageLocation !== 'Cloud' && (
                                  <DropdownMenuItem onClick={async (e) => {
                                    e.stopPropagation();
                                    await syncSingleProject(project.id);
                                  }}>
                                    <Cloud className="h-4 w-4 mr-2" />
                                    同步到云端
                                  </DropdownMenuItem>
                                )}
                                <DropdownMenuItem
                                  className="text-destructive focus:text-destructive"
                                  onClick={(e) => { e.stopPropagation(); confirmDelete(project); }}
                                >
                                  <Trash2 className="h-4 w-4 mr-2" />
                                  删除
                                </DropdownMenuItem>
                              </DropdownMenuContent>
                            </DropdownMenu>
                          </div>
                        </div>
                        <div className="flex items-center gap-2">
                          <Button
                            size="sm"
                            variant="outline"
                            className={`flex-1 ${isSelectMode ? 'opacity-50 pointer-events-none' : ''}`}
                            disabled={isSelectMode}
                            onClick={(e) => { e.stopPropagation(); previewProject(project); }}
                          >
                            <Eye className="h-4 w-4 mr-1" /> 预览
                          </Button>
                          <Button
                            size="sm"
                            className={`flex-1 ${isSelectMode ? 'opacity-50 pointer-events-none' : ''}`}
                            disabled={isSelectMode}
                            onClick={(e) => { e.stopPropagation(); openProject(project); }}
                          >
                            打开 <ArrowRight className="h-4 w-4 ml-1" />
                          </Button>
                        </div>
                      </div>
                    </CardContent>
                  </Card>
                );
              })}
              {visibleCount < filteredProjects.length && (
                <>
                  <div className="flex items-center justify-center text-xs text-muted-foreground py-3">
                    正在加载更多项目…
                  </div>
                  <div ref={sentinelRef} className="h-8" />
                </>
              )}
            </div>
          )}
        </div>

        {/* 重命名项目 Dialog */}
        <Dialog open={isRenameOpen} onOpenChange={(open) => { setIsRenameOpen(open); if (!open) { setEditingProjectId(null); setEditingName(""); } }}>
          <DialogContent className="sm:max-w-sm">
            <DialogHeader>
              <DialogTitle>重命名项目</DialogTitle>
            </DialogHeader>
            <Input
              value={editingName}
              onChange={(e) => setEditingName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') saveEdit();
                if (e.key === 'Escape') { setIsRenameOpen(false); setEditingProjectId(null); setEditingName(""); }
              }}
              autoFocus
            />
            <DialogFooter>
              <Button variant="outline" onClick={() => { setIsRenameOpen(false); setEditingProjectId(null); setEditingName(""); }}>取消</Button>
              <Button onClick={saveEdit} disabled={!editingName.trim()}>保存</Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        {/* 导入 type */}
        <Dialog open={isImportDialogOpen} onOpenChange={setIsImportDialogOpen}>
          <DialogContent className="sm:max-w-md">
            <DialogHeader>
              <DialogTitle>导入项目</DialogTitle>
            </DialogHeader>
            <div className="space-y-3">
              <p className="text-sm text-muted-foreground">
                选择要导入的文件类型：
              </p>
              <div className="grid gap-3">
                <Button
                  variant="outline"
                  onClick={handleImportCAClick}
                  className="w-full justify-start text-left py-8"
                >
                  <div className="flex flex-col items-start gap-1">
                    <span className="font-medium">导入 .ca 文件</span>
                    <span className="text-xs text-muted-foreground">
                      导入 CoreAnimation 包或 zip 文件
                    </span>
                  </div>
                </Button>
                <Button
                  variant="outline"
                  onClick={handleImportTendiesClick}
                  className="w-full justify-start text-left py-8"
                >
                  <div className="flex flex-col items-start gap-1">
                    <span className="font-medium">导入 .tendies 文件</span>
                    <span className="text-xs text-muted-foreground">
                      导入 tendies 壁纸文件
                    </span>
                  </div>
                </Button>
                <Button
                  variant="outline"
                  onClick={handleImportLinkClick}
                  className="w-full justify-start text-left py-8"
                >
                  <div className="flex flex-col items-start gap-1">
                    <span className="font-medium">从链接导入</span>
                    <span className="text-xs text-muted-foreground">
                      粘贴 .tendies 文件的直接下载链接
                    </span>
                  </div>
                </Button>
              </div>
            </div>
            <DialogFooter>
              <Button variant="outline" onClick={() => setIsImportDialogOpen(false)}>取消</Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        <Dialog open={isImportLinkDialogOpen} onOpenChange={setIsImportLinkDialogOpen}>
          <DialogContent className="sm:max-w-md">
            <DialogHeader>
              <DialogTitle>从链接导入</DialogTitle>
            </DialogHeader>
            <div className="space-y-3">
              <div className="space-y-2">
                <Label htmlFor="import-link-url">.tendies 链接</Label>
                <Input
                  id="import-link-url"
                  value={importLinkUrl}
                  onChange={(e) => setImportLinkUrl(e.target.value)}
                  placeholder="https://.../wallpapers/your.tendies"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="import-link-name">名称</Label>
                <Input
                  id="import-link-name"
                  value={importLinkName}
                  onChange={(e) => setImportLinkName(e.target.value)}
                  placeholder="导入的壁纸"
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="import-link-creator">创建者</Label>
                <Input
                  id="import-link-creator"
                  value={importLinkCreator}
                  onChange={(e) => setImportLinkCreator(e.target.value)}
                  placeholder="未知"
                />
              </div>
            </div>
            <DialogFooter className="gap-2">
              <Button
                variant="outline"
                onClick={() => setIsImportLinkDialogOpen(false)}
                disabled={importLinkBusy}
              >
                取消
              </Button>
              <Button
                onClick={async () => {
                  try {
                    setImportLinkBusy(true);
                    await importTendiesFromUrl(importLinkUrl, importLinkName, importLinkCreator);
                    setIsImportLinkDialogOpen(false);
                  } catch (err: any) {
                    setMessageDialogTitle('导入 Error');
                    setMessageDialogContent(err?.message ? String(err.message) : 'Failed to import');
                    setMessageDialogOpen(true);
                  } finally {
                    setImportLinkBusy(false);
                  }
                }}
                disabled={importLinkBusy || !importLinkUrl.trim()}
              >
                导入
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        {/* 删除 Confirmation Dialog */}
        <AlertDialog open={isDeleteOpen} onOpenChange={setIsDeleteOpen}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>删除项目？</AlertDialogTitle>
              <AlertDialogDescription>
                {(() => {
                  const p = projectsArray.find(p => p.id === pendingDeleteId);
                  return (
                    <span>
                      这个操作无法撤销，将永久删除
                      {" "}
                      <span className="font-medium">{p?.name ?? "这个项目"}</span>.
                    </span>
                  );
                })()}
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel onClick={() => setPendingDeleteId(null)}>取消</AlertDialogCancel>
              <AlertDialogAction
                className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
                onClick={() => {
                  if (pendingDeleteId) {
                    handleDeleteProject(pendingDeleteId);
                  }
                  setPendingDeleteId(null);
                  setIsDeleteOpen(false);
                }}
              >
                删除
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>

        {/* Bulk 删除 options */}
        <Dialog open={isBulkDeleteOpen} onOpenChange={setIsBulkDeleteOpen}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>删除 {selectedIds.length} 个选中项目</DialogTitle>
            </DialogHeader>
            <div className="space-y-4">
              <p className="text-sm text-muted-foreground">
                选择从哪里删除所选项目：
              </p>
              <div className="space-y-3">
                <div className="flex items-center space-x-2">
                  <Checkbox
                    id="bulk-delete-device"
                    checked={deleteFromDevice}
                    onCheckedChange={(checked) => setDeleteFromDevice(!!checked)}
                  />
                  <Label htmlFor="bulk-delete-device" className="text-sm font-medium cursor-pointer flex items-center gap-2">
                    <Smartphone className="h-4 w-4" />
                    从本机删除
                  </Label>
                </div>
                <div className="flex items-center space-x-2">
                  <Checkbox
                    id="bulk-delete-cloud"
                    checked={deleteFromCloud}
                    onCheckedChange={(checked) => setDeleteFromCloud(!!checked)}
                  />
                  <Label htmlFor="bulk-delete-cloud" className="text-sm font-medium cursor-pointer flex items-center gap-2">
                    <Cloud className="h-4 w-4" />
                    从云端删除
                  </Label>
                </div>
              </div>
              {!deleteFromDevice && !deleteFromCloud && (
                <p className="text-sm text-amber-600">
                  请至少选择一个要删除的位置。
                </p>
              )}
            </div>
            <DialogFooter>
              <Button variant="outline" onClick={() => setIsBulkDeleteOpen(false)}>取消</Button>
              <Button
                variant="destructive"
                onClick={performBulkDelete}
                disabled={!deleteFromDevice && !deleteFromCloud}
              >
                删除
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        {/* Sync Progress Dialog */}
        <Dialog open={isSyncing} onOpenChange={() => {}}>
          <DialogContent className="sm:max-w-md" onPointerDownOutside={(e) => e.preventDefault()}>
            <DialogHeader>
              <DialogTitle>正在同步到云端</DialogTitle>
            </DialogHeader>
            <div className="space-y-4 py-4">
              <div className="space-y-2">
                <div className="flex items-center justify-between text-sm">
                  <span className="text-muted-foreground">
                    {syncProgress.current} / {syncProgress.total} 个项目
                  </span>
                  <span className="font-medium">
                    {Math.round((syncProgress.current / syncProgress.total) * 100)}%
                  </span>
                </div>
                <div className="h-2 bg-secondary rounded-full overflow-hidden">
                  <div
                    className="h-full bg-primary transition-all duration-300"
                    style={{ width: `${(syncProgress.current / syncProgress.total) * 100}%` }}
                  />
                </div>
              </div>
              {syncProgress.projectName && (
                <p className="text-sm text-muted-foreground">
                  {syncProgress.projectName}
                </p>
              )}
              <div className="flex items-center gap-2 text-sm text-muted-foreground">
                <div className="h-4 w-4 border-2 border-t-transparent border-primary rounded-full animate-spin" />
                <span>请稍候…</span>
              </div>
            </div>
          </DialogContent>
        </Dialog>

        {/* 删除 Options Dialog */}
        <Dialog open={deleteOptionsOpen} onOpenChange={setDeleteOptionsOpen}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>删除 "{projectToDelete?.name}"</DialogTitle>
            </DialogHeader>
            <div className="space-y-4 py-4">
              <p className="text-sm text-muted-foreground">
                该项目同时保存在本机和 Google 云端硬盘，请选择从哪里删除：
              </p>
              <div className="space-y-3">
                <div className="flex items-center space-x-2">
                  <Checkbox
                    id="delete-device"
                    checked={deleteFromDevice}
                    onCheckedChange={(checked) => setDeleteFromDevice(!!checked)}
                  />
                  <Label htmlFor="delete-device" className="text-sm font-medium cursor-pointer flex items-center gap-2">
                    <HardDrive className="h-4 w-4" />
                    从本机删除
                  </Label>
                </div>
                <div className="flex items-center space-x-2">
                  <Checkbox
                    id="delete-cloud"
                    checked={deleteFromCloud}
                    onCheckedChange={(checked) => setDeleteFromCloud(!!checked)}
                  />
                  <Label htmlFor="delete-cloud" className="text-sm font-medium cursor-pointer flex items-center gap-2">
                    <Cloud className="h-4 w-4" />
                    从 Google 云端硬盘删除
                  </Label>
                </div>
              </div>
              {!deleteFromDevice && !deleteFromCloud && (
                <p className="text-sm text-amber-600">
                  请至少选择一个要删除的位置。
                </p>
              )}
            </div>
            <DialogFooter>
              <Button variant="outline" onClick={() => setDeleteOptionsOpen(false)}>
                取消
              </Button>
              <Button
                variant="destructive"
                onClick={performDeleteWithOptions}
                disabled={!deleteFromDevice && !deleteFromCloud}
              >
                删除
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        {/* Sync Result Dialog */}
        <AlertDialog open={syncResultOpen} onOpenChange={setSyncResultOpen}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>同步完成</AlertDialogTitle>
              <AlertDialogDescription>
                {syncResultMessage}
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogAction onClick={() => setSyncResultOpen(false)}>
                确定
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>

        {/* accept tos or go away when signed out */}
        <AlertDialog open={isTosOpen && !isSignedIn}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>同意服务条款</AlertDialogTitle>
              <AlertDialogDescription>
                请查看并接受我们的
                {" "}
                <Link href="/tos" className="underline" target="_blank" rel="noopener noreferrer">
                  服务条款
                </Link>
                {" "}
                才能在未登录时使用项目页。你的项目保存在本机上。
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel
                onClick={() => {
                  setIsTosOpen(false)
                  router.push("/")
                }}
              >
                返回
              </AlertDialogCancel>
              <AlertDialogAction
                onClick={() => {
                  try { localStorage.setItem("caplayground-tos-accepted", "true") } catch {}
                  setIsTosOpen(false)
                }}
              >
                我同意
                </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>

        {/* Message Dialog */}
        <Dialog open={messageDialogOpen} onOpenChange={setMessageDialogOpen}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>{messageDialogTitle}</DialogTitle>
            </DialogHeader>
            <div className="py-4">
              <p className="text-sm text-muted-foreground">
                {messageDialogContent}
              </p>
            </div>
            <DialogFooter>
              <Button onClick={() => setMessageDialogOpen(false)}>
                OK
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </div>
    </div>
  );
}

export default function ProjectsPage() {
  return (
    <Suspense fallback={
      <div className="container mx-auto px-2 sm:px-4 py-8">
        <div className="max-w-7xl mx-auto">
          <div className="mb-8 flex flex-col gap-4 pt-6">
            <h1 className="font-sfpro text-3xl md:text-4xl font-bold">正在加载…</h1>
          </div>
        </div>
      </div>
    }>
      <ProjectsContent />
    </Suspense>
  );
}
