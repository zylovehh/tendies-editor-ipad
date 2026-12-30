// project.json：一个项目只存一个文件，App Documents/Projects/<项目号>/project.json。
// 存 meta + background/floating/wallpaper 三份图层、状态、动画；图片只存文件名，
// 文件本身放在同项目文件夹的 assets/ 共享文件夹里（不按画布分文件夹）。
// 打开只读这一个文件：读到就有图层，读不到/解析失败就报错，绝不生成空图层去覆盖原文件。
// 注意：这里只做纯数据转换，不 import 编辑器上下文，避免循环引用。

import type { AnyLayer, GyroParallaxDictionary, CAStateTransitions } from "@/lib/ca/types";
import { normalizeIdleWrappers } from "@/lib/idle";

export type ProjectJsonDoc = {
  layers: AnyLayer[];
  selectedId?: string | null;
  states: string[];
  stateOverrides?: Record<string, Array<{ targetId: string; keyPath: string; value: string | number }>>;
  activeState?: string;
  appearanceSplit?: boolean;
  appearanceMode?: "light" | "dark";
  wallpaperParallaxGroups?: GyroParallaxDictionary[];
  camlHeaderComments?: string;
  // 状态切换动画（LKStateTransition，含关键帧 values/keyTimes）：兰叶花开这种开花、
  // 长大就是靠切换动画，之前没存，查看器播不出来。
  stateTransitions?: CAStateTransitions;
};

export type ProjectJsonMeta = {
  id: string;
  name: string;
  width: number;
  height: number;
  background?: string;
  geometryFlipped?: 0 | 1;
  gyroEnabled?: boolean;
};

export type ProjectJson = {
  version: 1;
  meta: ProjectJsonMeta;
  activeCA: "background" | "floating" | "wallpaper";
  docs: {
    background: ProjectJsonDoc;
    floating: ProjectJsonDoc;
    wallpaper: ProjectJsonDoc;
  };
};

export const PROJECT_JSON_PATH = "project.json";

// 一键深景/陀螺仪判定：导出必须走单文件陀螺仪结构（versions/0 +
// ParameterizedCA + wantsDeviceMotion + wallpaper.ca 里 BACKGROUND/FLOATING
// 两组 + style 视差表，照目录蜘蛛侠真机能动的包）。分层 LayeredAnimation
// 系统不喂陀螺仪：哥哥 build70 深景包与哥特都是分层、无视差表、
// 无 wantsDeviceMotion，真机倾斜不动（2026-12-23 实证），别再拆分层。
export function docHasDepthGyro(docLike: any): boolean {
  // 三份文档都查：分层包导入后视差表/深景层在 background/floating 里，
  // 只查 wallpaper 会把已导出的深景包判成没深景（build68 导回没深景的根子之一）。
  const walk = (list: any[]): boolean => (list || []).some((l: any) => l?.depthSettings || walk(l?.children || []));
  for (const key of ["wallpaper", "background", "floating"]) {
    const d = docLike?.docs?.[key];
    if (Array.isArray(d?.wallpaperParallaxGroups) && d.wallpaperParallaxGroups.length) return true;
    if (walk(d?.layers || [])) return true;
  }
  return false;
}

// 旧分层包重建深景参数（启发式）：变换层名 depthTransformN / Transform Layer N
// + 子图 depth-*-far.jpg / depth-*-N.png + 视差表 layerName 对号，三样齐才认。
// 幅度按视差表反推（far=第一层、near=最后一层、mid=中间层），
// 切层/边缘/拉伸包里没存，用默认值并标 depthRecovered，界面明说不是原值。
export function reconstructDepthSettings(layers: any[], dicts: any[]): void {
  const candidates: Array<{ layer: any; amp: number; stamp: string }> = [];
  const walk = (list: any[]) => {
    for (const l of list || []) {
      const nameOk = /^depthTransform\d+$/.test(l?.id || "") || /^Transform Layer \d+$/.test(l?.name || "");
      const img = (l?.children || []).find((c: any) => c?.type === "image" && typeof c?.src === "string");
      const base = img ? String(img.src).split("/").pop() || "" : "";
      const m = /^depth-(.+)-far\.jpg$/i.exec(base) || /^depth-(.+)-\d+\.png$/i.exec(base);
      const dict = (dicts || []).find((d: any) => d?.layerName === l?.name && d?.axis === "x")
        || (dicts || []).find((d: any) => d?.layerName === l?.name);
      if (nameOk && m && dict && !l.depthSettings) {
        candidates.push({ layer: l, amp: Math.round(Math.abs(Number(dict.mapMaxTo) - Number(dict.mapMinTo)) / 2), stamp: m[1] });
      }
      if (Array.isArray(l?.children)) walk(l.children);
    }
  };
  walk(layers);
  if (candidates.length < 2) return;
  const farAmp = candidates[0].amp;
  const nearAmp = candidates[candidates.length - 1].amp;
  const midAmp = candidates.length > 2 ? candidates[Math.floor(candidates.length / 2)].amp : Math.round((farAmp + nearAmp) / 2);
  const settings = { layers: candidates.length, nearAmp, midAmp, farAmp, cut: 0, edge: 6, stretch: 1 };
  for (const c of candidates) {
    c.layer.depthSettings = { ...settings };
    c.layer.depthRecovered = true;
    if (!c.layer.depthMap) c.layer.depthMap = `depth-${c.stamp}-map.png`;
  }
}

// 导入合并（layeredDepthExportDoc 的逆操作）：分层包的 background/floating
// 两份文档并回 wallpaper 的 BACKGROUND/FLOATING 两组，视差表按来源文件
// 强制 view（旧包 view 写错也救回来），三态覆盖合并。只在有深景/陀螺仪
// 信号时合并，普通分层壁纸不合并、行为不变。
export function mergeLayeredDepthDocs(
  docs: { background: ProjectJsonDoc; floating: ProjectJsonDoc; wallpaper: ProjectJsonDoc },
  opts: { width: number; height: number; background?: string; force?: boolean }
): { docs: { background: ProjectJsonDoc; floating: ProjectJsonDoc; wallpaper: ProjectJsonDoc }; merged: boolean } {
  const wp = docs.wallpaper;
  const hasGroups = (wp?.layers || []).some((l: any) => l.name === "BACKGROUND" || l.name === "FLOATING");
  if (hasGroups) {
    reconstructDepthSettings(wp.layers || [], wp.wallpaperParallaxGroups || []);
    return { docs, merged: false };
  }
  const bg = docs.background, fl = docs.floating;
  const walkDepth = (list: any[]): boolean => (list || []).some((l: any) => l?.depthSettings || walkDepth(l?.children || []));
  const signal = !!opts.force
    || (bg?.wallpaperParallaxGroups?.length ?? 0) > 0
    || (fl?.wallpaperParallaxGroups?.length ?? 0) > 0
    || walkDepth(bg?.layers || []) || walkDepth(fl?.layers || []);
  if (!signal || (!(bg?.layers?.length) && !(fl?.layers?.length))) return { docs, merged: false };
  const W = opts.width || 390, H = opts.height || 844;
  const group = (name: string, id: string, children: any[], extra: any = {}) => ({
    name, id, type: "basic",
    position: { x: W / 2, y: H / 2 }, size: { w: W, h: H },
    children: jsonClone(children || []), ...extra,
  });
  const dictMap = new Map<string, any>();
  for (const d of wp?.wallpaperParallaxGroups || []) dictMap.set(`${d.layerName}\n${d.axis}\n${d.keyPath}`, { ...d });
  for (const d of bg?.wallpaperParallaxGroups || []) dictMap.set(`${d.layerName}\n${d.axis}\n${d.keyPath}`, { ...d, view: "Background" });
  for (const d of fl?.wallpaperParallaxGroups || []) dictMap.set(`${d.layerName}\n${d.axis}\n${d.keyPath}`, { ...d, view: "Floating" });
  const dicts = [...dictMap.values()];
  const overrides: Record<string, any[]> = {};
  for (const src of [wp?.stateOverrides, bg?.stateOverrides, fl?.stateOverrides]) {
    for (const [state, list] of Object.entries(src || {})) {
      const map = new Map((overrides[state] || []).map((o: any) => [`${o.targetId}\n${o.keyPath}`, o]));
      for (const o of list as any[]) map.set(`${o.targetId}\n${o.keyPath}`, o);
      overrides[state] = [...map.values()];
    }
  }
  const layers = [
    group("BACKGROUND", "background", bg?.layers || [], opts.background ? { backgroundColor: opts.background } : {}),
    group("FLOATING", "floating", fl?.layers || []),
  ] as any[];
  reconstructDepthSettings(layers, dicts);
  const wallpaper: ProjectJsonDoc = {
    ...(wp || emptyProjectJsonDoc()),
    layers,
    states: (bg?.states?.length ? bg.states : fl?.states?.length ? fl.states : wp?.states) || [...FIXED_STATES],
    stateOverrides: overrides,
    wallpaperParallaxGroups: dicts,
    stateTransitions: wp?.stateTransitions || bg?.stateTransitions || fl?.stateTransitions,
  };
  return { docs: { ...docs, wallpaper }, merged: true };
}

// 深景/陀螺仪导出文档（build71）：统一合并成单文件陀螺仪的 wallpaper 文档。
// - 已是 BACKGROUND/FLOATING 两组：原样用，只补视差表/覆盖合并、保近景在 FLOATING；
// - 深景层在 background/floating 两份文档（导入的分层包）：mergeLayeredDepthDocs
//   并回 BACKGROUND/FLOATING 两组；
// - 普通分层项目（无深景/陀螺仪信号）：原样返回，isGyro=false，老路不变。
// 近景必须在 FLOATING（盖时钟）；FLOATING 没有深景层、BACKGROUND 有两层以上时
// 把最近一层挪过去，视差条目 view 跟着改 Floating。
export function gyroDepthExportDoc(docLike: any): { doc: any; isGyro: boolean } {
  const signal = !!(docLike?.meta?.gyroEnabled) || docHasDepthGyro(docLike) || docHasDepthScene(docLike);
  if (!signal) return { doc: docLike, isGyro: false };
  const W = docLike.meta?.width || 390, H = docLike.meta?.height || 844;
  // wallpaper 文档已经有 BACKGROUND/FLOATING 两组时，编辑和预览都只读
  // wallpaper 一份；background/floating 里留的是深景生成前的旧图层副本
  // 和旧覆盖。导出再把旧覆盖合并回来，预览里没有的位置/缩放装机就
  // 冒出来，人物变小、位置偏（2026-12-23 巨人包实证：浮动外壳的
  // scale/position 覆盖只在 floating 旧文档里，预览人物大、装机缩两次）。
  // 这种情况导出只认 wallpaper 的覆盖和视差表，和预览同一份。
  // 没分组（导入分层包）才合并三份，mergeLayeredDepthDocs 已把覆盖
  // 并进 wallpaper，合并结果不变。
  const hadGroups = (docLike.docs?.wallpaper?.layers || []).some(
    (l: any) => l.name === "BACKGROUND" || l.name === "FLOATING",
  );
  const { docs } = mergeLayeredDepthDocs(docLike.docs, {
    width: W, height: H, background: docLike.meta?.background, force: true,
  });
  const wp: any = { ...(docs.wallpaper || emptyProjectJsonDoc()) };
  let layers: any[] = jsonClone(wp.layers || []);
  let bgGroup = layers.find((l: any) => l.name === "BACKGROUND");
  let flGroup = layers.find((l: any) => l.name === "FLOATING");
  if (!bgGroup && !flGroup && layers.length) {
    // 图层直接摊在 wallpaper 文档里（没分组）：深景层按远→近分，
    // 最近一层进 FLOATING，其余（连同普通图层）进 BACKGROUND。
    const depthIdx = layers.map((l: any, i: number) => (l?.depthSettings ? i : -1)).filter((i: number) => i >= 0);
    const nearIdx = depthIdx.length > 1 ? depthIdx[depthIdx.length - 1] : -1;
    const group = (name: string, id: string, children: any[]) => ({
      name, id, type: "basic", position: { x: W / 2, y: H / 2 }, size: { w: W, h: H }, children,
    });
    bgGroup = group("BACKGROUND", "background", layers.filter((_: any, i: number) => i !== nearIdx));
    flGroup = group("FLOATING", "floating", nearIdx >= 0 ? [layers[nearIdx]] : []);
    layers = [bgGroup, flGroup];
  }
  if (bgGroup && !flGroup) {
    flGroup = { name: "FLOATING", id: "floating", type: "basic", position: { x: W / 2, y: H / 2 }, size: { w: W, h: H }, children: [] };
    layers = [...layers, flGroup];
  }
  if (flGroup && !bgGroup) {
    bgGroup = { name: "BACKGROUND", id: "background", type: "basic", position: { x: W / 2, y: H / 2 }, size: { w: W, h: H }, children: [] };
    layers = [bgGroup, ...layers];
  }
  // 保近景在 FLOATING 盖时钟。
  const bgDepth = (bgGroup?.children || []).filter((l: any) => l?.depthSettings);
  const flHasDepth = (flGroup?.children || []).some((l: any) => l?.depthSettings);
  if (bgGroup && flGroup && !flHasDepth && bgDepth.length >= 2) {
    const nearest = bgDepth[bgDepth.length - 1];
    const moved = bgDepth.length === 2
      ? { ...nearest, children: (nearest.children || []).map((c: any) => (c?.name === "中景" ? { ...c, name: "近景" } : c)) }
      : nearest;
    bgGroup = { ...bgGroup, children: (bgGroup.children || []).filter((l: any) => l !== nearest) };
    flGroup = { ...flGroup, children: [...(flGroup.children || []), moved] };
    layers = layers.map((l: any) => (l.name === "BACKGROUND" ? bgGroup : l.name === "FLOATING" ? flGroup : l));
  }
  // 视差表三份文档合并（wallpaper 优先），view 按图层实际所在组强制改对；
  // 缺条目的深景层由 buildCaText 导出时现补（幅度下限背景 15 / 漂浮 30）。
  const viewOf = new Map<string, string>();
  const mark = (list: any[], view: string) => {
    for (const l of list || []) { if (l?.name) viewOf.set(l.name, view); mark(l?.children || [], view); }
  };
  mark(bgGroup?.children || [], "Background");
  mark(flGroup?.children || [], "Floating");
  const dictMap = new Map<string, any>();
  const dictSources = hadGroups
    ? [[wp, null]] as const
    : [[docs.background, "Background"], [docs.floating, "Floating"], [wp, null]] as const;
  for (const [src, view] of dictSources) {
    for (const d of (src as any)?.wallpaperParallaxGroups || []) {
      dictMap.set(`${d.layerName}\n${d.axis}\n${d.keyPath}`, { ...d, view: viewOf.get(d.layerName) || view || d.view });
    }
  }
  // 三态覆盖合并：没分组时 background/floating 打底、wallpaper 优先；
  // 已有两组只认 wallpaper（见 hadGroups 注释，旧文档覆盖不许复活）。
  const overrides: Record<string, any[]> = {};
  const overrideSources = hadGroups
    ? [wp.stateOverrides]
    : [docs.background?.stateOverrides, docs.floating?.stateOverrides, wp.stateOverrides];
  for (const src of overrideSources) {
    for (const [state, list] of Object.entries(src || {})) {
      const map = new Map((overrides[state] || []).map((o: any) => [`${o.targetId}\n${o.keyPath}`, o]));
      for (const o of list as any[]) map.set(`${o.targetId}\n${o.keyPath}`, o);
      overrides[state] = [...map.values()];
    }
  }
  const wallpaper = {
    ...wp,
    layers,
    states: wp.states?.length ? wp.states : [...FIXED_STATES],
    stateOverrides: overrides,
    wallpaperParallaxGroups: [...dictMap.values()],
  };
  return {
    doc: {
      ...docLike,
      meta: { ...docLike.meta, gyroEnabled: true },
      activeCA: "wallpaper",
      docs: { ...docs, wallpaper },
    },
    isGyro: true,
  };
}

export function docHasDepthScene(docLike: any): boolean {
  const walk = (list: any[]): boolean => (list || []).some((l: any) => l?.depthSettings || walk(l?.children || []));
  return walk(docLike?.docs?.wallpaper?.layers || []) || walk(docLike?.docs?.background?.layers || []) || walk(docLike?.docs?.floating?.layers || []);
}

// 旧分层拆分（build70 以前导出用，真机证实分层不喂陀螺仪，已停用；
// 保留给导入/查看等老路参考）。状态覆盖按图层 id 分到各自文档。
export function layeredDepthExportDoc(docLike: any): any {
  const wp = docLike.docs?.wallpaper || {};
  const bgGroup = (wp.layers || []).find((l: any) => l.name === "BACKGROUND");
  const flGroup = (wp.layers || []).find((l: any) => l.name === "FLOATING");
  // 最近一层必须进 Floating 盖时钟，系统深景才有近层可动：2 层项目若远+中
  // 两层都落在 Background（旧生成/导入的存法）、Floating 空着，真机深景不动。
  // Floating 里没有深景层、Background 里有两层以上时，把最近一层（最后一层）
  // 挪过去，连它的三态覆盖一起；2 层时子图名「中景」改「近景」对上实际位置。
  const ensureNearestInFloating = (bgDoc: any, flDoc: any): { bgDoc: any; flDoc: any; moved: boolean } => {
    const bgLayers = bgDoc?.layers || [];
    const flLayers = flDoc?.layers || [];
    const bgDepth = bgLayers.filter((l: any) => l?.depthSettings);
    if (flLayers.some((l: any) => l?.depthSettings) || bgDepth.length < 2) return { bgDoc, flDoc, moved: false };
    const nearest = bgDepth[bgDepth.length - 1];
    const movedLayer = bgDepth.length === 2
      ? { ...nearest, children: (nearest.children || []).map((c: any) => c?.name === "中景" ? { ...c, name: "近景" } : c) }
      : nearest;
    const ids = new Set<string>();
    const collect = (l: any) => { ids.add(l.id); (l.children || []).forEach(collect); };
    collect(nearest);
    const bgOverrides: Record<string, any[]> = {};
    const flOverrides: Record<string, any[]> = { ...(flDoc?.stateOverrides || {}) };
    for (const [state, list] of Object.entries(bgDoc?.stateOverrides || {})) {
      bgOverrides[state] = (list as any[]).filter((o) => !ids.has(o.targetId));
      const movedOvs = (list as any[]).filter((o) => ids.has(o.targetId));
      if (movedOvs.length) flOverrides[state] = [...(flOverrides[state] || []), ...movedOvs];
    }
    return {
      bgDoc: { ...bgDoc, layers: bgLayers.filter((l: any) => l !== nearest), stateOverrides: bgOverrides },
      flDoc: { ...flDoc, layers: [...flLayers, movedLayer], stateOverrides: flOverrides },
      moved: true,
    };
  };
  if (!bgGroup && !flGroup) {
    // 深景层直接存在 background/floating 文档里（没走 BACKGROUND/FLOATING 组）
    // 同样保证近层进 Floating；没挪动就原样返回，单文件陀螺仪的
    // layeredDoc===doc 判定不受影响。
    const { bgDoc, flDoc, moved } = ensureNearestInFloating(docLike.docs?.background, docLike.docs?.floating);
    if (!moved) return docLike;
    return {
      ...docLike,
      meta: { ...docLike.meta, gyroEnabled: false },
      activeCA: "floating",
      docs: { ...docLike.docs, background: bgDoc, floating: flDoc },
    };
  }
  const idsOf = (layers: any[]) => { const ids = new Set<string>(); const w=(list:any[])=>{for(const l of list||[]){ids.add(l.id); w(l.children||[]);}}; w(layers); return ids; };
  const splitDoc = (group: any, fallback: any, view: string) => {
    const layers = group?.children || fallback?.layers || [];
    const ids = idsOf(layers);
    const stateOverrides: Record<string, any[]> = {};
    for (const [state, list] of Object.entries(wp.stateOverrides || {})) {
      stateOverrides[state] = (list as any[]).filter((o) => ids.has(o.targetId));
    }
    // 视差条目按图层实际在哪组分文件、view 强制改对：旧项目 view 写错时
    // 按 view 分会把背景条目塞进 Floating 文件，真机不动。
    const dicts = (wp.wallpaperParallaxGroups || [])
      .filter((d: any) => {
        const inGroup = (group?.children || []).some(function has(l: any): boolean {
          return l.name === d.layerName || (l.children || []).some(has);
        });
        return inGroup || (!bgGroup && !flGroup) || d.view === view && !(view === "Background" ? flGroup : bgGroup)?.children?.some(function has(l: any): boolean {
          return l.name === d.layerName || (l.children || []).some(has);
        });
      })
      .map((d: any) => ({ ...d, view }));
    return { ...(fallback || {}), layers, states: wp.states || fallback?.states || [...FIXED_STATES], stateOverrides, activeState: wp.activeState || fallback?.activeState || "Base State", appearanceSplit: wp.appearanceSplit ?? fallback?.appearanceSplit ?? false, appearanceMode: wp.appearanceMode || fallback?.appearanceMode || "light", wallpaperParallaxGroups: dicts };
  };
  const { bgDoc, flDoc } = ensureNearestInFloating(
    splitDoc(bgGroup, docLike.docs.background, "Background"),
    splitDoc(flGroup, docLike.docs.floating, "Floating"),
  );
  return {
    ...docLike,
    meta: { ...docLike.meta, gyroEnabled: false },
    activeCA: "floating",
    docs: {
      ...docLike.docs,
      background: bgDoc,
      floating: flDoc,
    },
  };
}

export const SHARED_ASSETS_PREFIX = "assets/";

const FIXED_STATES = ["Locked", "Unlock", "Sleep"];

export function emptyProjectJsonDoc(): ProjectJsonDoc {
  return {
    layers: [],
    selectedId: null,
    states: [...FIXED_STATES],
    stateOverrides: {},
    activeState: "Base State",
    appearanceSplit: false,
    appearanceMode: "light",
  };
}

function jsonClone<T>(v: T): T {
  return v === undefined ? v : JSON.parse(JSON.stringify(v));
}

function basename(p: string): string {
  return (p || "").split("/").pop() || p || "";
}

// 图层 src 只存文件名：把 assets/xxx、Floating.ca/assets/xxx 统一成 xxx。
export function normalizeLayerSrcTree(layers: AnyLayer[]): AnyLayer[] {
  const walk = (list: AnyLayer[]): AnyLayer[] =>
    list.map((l: any) => {
      const out: any = { ...l };
      if (l.type === "image" && typeof l.src === "string") out.src = basename(l.src);
      // iPad 版图片跟 src 一样只存文件名。
      if (l.type === "image" && typeof l.ipadSrc === "string") out.ipadSrc = basename(l.ipadSrc);
      // 多尺寸每套的图片也只存文件名。
      if (l.type === "image" && l.variantSrc && typeof l.variantSrc === "object") {
        const vs: any = {};
        for (const [k, v] of Object.entries(l.variantSrc)) {
          if (typeof v === "string" && basename(v)) vs[k] = basename(v);
        }
        out.variantSrc = vs;
      }
      if (l.type === "emitter" && Array.isArray(l.emitterCells)) {
        out.emitterCells = l.emitterCells.map((c: any) => (typeof c.src === "string" ? { ...c, src: basename(c.src) } : c));
      }
      if (Array.isArray(l.children)) out.children = walk(l.children);
      return out;
    });
  return walk(layers);
}

// 导入时从根层取图层：根层正好就是画布（尺寸对齐、框贴边、无缩放）
// 时照老行为只取子图层；根层和画布对不上时不能剥掉根层硬塞子图层——
// 背景根层 360x780、浮动根层 390x844 的包，子图层坐标是按 360x780
// 摆的，剥根塞进 390x844 画布就左偏、右露白、底露白，真机是把每个
// 根层各自缩放铺满屏幕的。这种包把根层留作一层、缩放对齐画布
// （position 按 anchor 落到画布对应边、scale 补上画布/根层比例），
// 子图层坐标一字不动，画布和真机就对上了。
// BACKGROUND/FLOATING 分组包的根层只是场景容器，照旧取分组本身。
export function layersFromImportedRoot(root: any, canvasW: number, canvasH: number): AnyLayer[] {
  if (!root) return [];
  const children = Array.isArray(root.children) ? root.children : null;
  if (!children) return [root];
  if (children.some((c: any) => c?.name === "BACKGROUND" || c?.name === "FLOATING")) return children;
  const rootW = Number(root.size?.w ?? 0);
  const rootH = Number(root.size?.h ?? 0);
  if (!(rootW > 0) || !(rootH > 0) || !(canvasW > 0) || !(canvasH > 0)) return children;
  const ax = Number(root.anchorPoint?.x ?? 0.5);
  const ay = Number(root.anchorPoint?.y ?? 0.5);
  const sx = Number(root.scaleX ?? root.scale ?? 1);
  const sy = Number(root.scaleY ?? root.scale ?? 1);
  const frameLeft = Number(root.position?.x ?? 0) - ax * rootW * sx;
  const frameEdgeY = Number(root.position?.y ?? 0) - ay * rootH * sy;
  // 只有纯容器根层（basic）才能剥掉只取子图层；根层自己带内容/变换
  // （图片、视频、变换层等）剥掉就丢了那一层，留作一层缩放对齐。
  const ownContent = !!root.type && root.type !== "basic"
    && !(root.type === "shape" && !root.fill && !root.stroke);
  const standard = !ownContent
    && Math.abs(rootW - canvasW) < 1 && Math.abs(rootH - canvasH) < 1
    && Math.abs(frameLeft) < 1 && Math.abs(frameEdgeY) < 1
    && Math.abs(sx - 1) < 0.001 && Math.abs(sy - 1) < 0.001
    && !root.rotation && !root.rotationX && !root.rotationY;
  if (standard) return children;
  // 根层 bounds 对齐画布：缩放只按 bounds 比例，不叠根层自己的
  // transform.scale。方根套逻辑画布那种包，根层被剥掉后逻辑画布
  // bounds 正好是画布尺寸、scale 3 是给原方根像素坐标用的，
  // 再叠上去画面就放大三倍跑偏；bounds 对齐后 scale 归 1 才对。
  const fitX = canvasW / rootW;
  const fitY = canvasH / rootH;
  const wrapper: any = {
    ...root,
    position: { x: ax * canvasW, y: ay * canvasH },
  };
  if (Math.abs(fitX - fitY) < 0.0001) {
    wrapper.scale = fitX;
    delete wrapper.scaleX;
    delete wrapper.scaleY;
  } else {
    wrapper.scale = 1;
    wrapper.scaleX = fitX;
    wrapper.scaleY = fitY;
  }
  return [wrapper as AnyLayer];
}

// scene.caml 类壁纸（s5/s6/s7 画布）的状态名是
// "Sleep/Lock/Home PortraitUp Light|Dark"，网页播放器只认
// Sleep/Locked/Unlock 三态，不映射的话导入后状态值一条都对不上，
// 画面停在初始息屏样子、滑动也不动（2026-12-21 Nô en 真机实证：
// 网页里一直是息屏的圣诞树，真机锁屏是苹果标志+星星）。
// 加载/保存时统一映射：Lock->Locked、Home->Unlock、Sleep 不变，
// Light 优先、没有 Light 才用 Dark（两套值通常一样）。
function portraitUpBaseState(name: unknown): { base: string; dark: boolean } | null {
  const m = /^(Sleep|Lock|Home)\s+PortraitUp(?:\s+(Light|Dark))?$/.exec(String(name || "").trim());
  if (!m) return null;
  const base = m[1] === "Lock" ? "Locked" : m[1] === "Home" ? "Unlock" : "Sleep";
  return { base, dark: m[2] === "Dark" };
}

function normalizePortraitUpStates(doc: ProjectJsonDoc): ProjectJsonDoc {
  const states = Array.isArray(doc.states) ? doc.states : [];
  const overrides = doc.stateOverrides || {};
  const transitions = Array.isArray(doc.stateTransitions) ? doc.stateTransitions : undefined;
  const hasPortraitUp =
    states.some((s) => portraitUpBaseState(s)) ||
    Object.keys(overrides).some((s) => portraitUpBaseState(s)) ||
    (transitions || []).some(
      (t: any) => portraitUpBaseState(t?.fromState) || portraitUpBaseState(t?.toState)
    );
  if (!hasPortraitUp) return doc;

  const nextStates: string[] = [];
  for (const s of states) {
    const mapped = portraitUpBaseState(s)?.base || s;
    if (!nextStates.includes(mapped)) nextStates.push(mapped);
  }
  for (const s of FIXED_STATES) {
    if (!nextStates.includes(s)) nextStates.push(s);
  }

  // 覆盖值：Light 先占位，Dark 只补 Light 没有的态，不互相覆盖。
  const nextOverrides: Record<string, Array<{ targetId: string; keyPath: string; value: string | number }>> = {};
  const entries = Object.entries(overrides).sort(([a], [b]) => {
    const da = portraitUpBaseState(a)?.dark ? 1 : 0;
    const db = portraitUpBaseState(b)?.dark ? 1 : 0;
    return da - db;
  });
  for (const [name, list] of entries) {
    const mapped = portraitUpBaseState(name)?.base || name;
    if (!nextOverrides[mapped]) nextOverrides[mapped] = list;
  }

  // 切换动画：映射后 Light/Dark 两套会撞成同一条，按 from->to 去重留第一条（Light）。
  let nextTransitions = transitions;
  if (transitions) {
    const seen = new Set<string>();
    const sorted = [...transitions].sort((a: any, b: any) => {
      const da = portraitUpBaseState(a?.fromState)?.dark || portraitUpBaseState(a?.toState)?.dark ? 1 : 0;
      const db = portraitUpBaseState(b?.fromState)?.dark || portraitUpBaseState(b?.toState)?.dark ? 1 : 0;
      return da - db;
    });
    nextTransitions = [];
    for (const t of sorted as any[]) {
      const fromState = portraitUpBaseState(t?.fromState)?.base || t?.fromState;
      const toState = portraitUpBaseState(t?.toState)?.base || t?.toState;
      if (fromState === toState && t?.fromState !== t?.toState) continue;
      const key = `${fromState}->${toState}`;
      if (seen.has(key)) continue;
      seen.add(key);
      nextTransitions.push({ ...t, fromState, toState });
    }
  }

  return {
    ...doc,
    states: nextStates,
    stateOverrides: nextOverrides,
    stateTransitions: nextTransitions,
    activeState: portraitUpBaseState(doc.activeState)?.base || doc.activeState,
  };
}

function normalizeDoc(doc: ProjectJsonDoc): ProjectJsonDoc {
  const normalized = normalizePortraitUpStates(jsonClone(doc));
  // 脏浮动外壳折叠：外壳上的位置/缩放覆盖折进人物层，打开/保存时
  // 一次修好，预览和导出同一套数值（见 lib/idle normalizeIdleWrappers）。
  const idleFixed = normalizeIdleWrappers(
    normalizeLayerSrcTree(normalized.layers || []),
    normalized.stateOverrides || {},
  );
  return {
    ...normalized,
    layers: idleFixed.layers,
    states: Array.isArray(normalized.states) && normalized.states.length ? normalized.states : [...FIXED_STATES],
    stateOverrides: idleFixed.stateOverrides,
    activeState: normalized.activeState || "Base State",
    appearanceSplit: !!normalized.appearanceSplit,
    appearanceMode: normalized.appearanceMode === "dark" ? "dark" : "light",
    stateTransitions: Array.isArray(normalized.stateTransitions) ? normalized.stateTransitions : undefined,
  };
}

// 编辑器内存文档 -> 可存的 project.json（结构相同，只做深拷贝 + src 归一化）。
export function projectDocToJson(docLike: {
  meta: ProjectJsonMeta;
  activeCA: "background" | "floating" | "wallpaper";
  docs: { background: ProjectJsonDoc; floating: ProjectJsonDoc; wallpaper: ProjectJsonDoc };
}): ProjectJson {
  return {
    version: 1,
    meta: jsonClone(docLike.meta),
    activeCA: docLike.activeCA,
    docs: {
      background: normalizeDoc(docLike.docs.background),
      floating: normalizeDoc(docLike.docs.floating),
      wallpaper: normalizeDoc(docLike.docs.wallpaper),
    },
  };
}

// project.json -> 编辑器内存文档；格式不对就抛错，调用方显示错误，不设空文档。
export function jsonToProjectDoc(
  raw: unknown,
  fallbackMeta: ProjectJsonMeta
): {
  meta: ProjectJsonMeta;
  activeCA: "background" | "floating" | "wallpaper";
  docs: { background: ProjectJsonDoc; floating: ProjectJsonDoc; wallpaper: ProjectJsonDoc };
} {
  const j = raw as any;
  if (!j || typeof j !== "object" || j.version !== 1 || !j.docs || typeof j.docs !== "object") {
    throw new Error("project.json 格式不对（不是 v1 项目文件）");
  }
  const meta: ProjectJsonMeta = {
    id: fallbackMeta.id,
    name: typeof j.meta?.name === "string" ? j.meta.name : fallbackMeta.name,
    width: typeof j.meta?.width === "number" ? j.meta.width : fallbackMeta.width,
    height: typeof j.meta?.height === "number" ? j.meta.height : fallbackMeta.height,
    background: j.meta?.background ?? fallbackMeta.background ?? "#e5e7eb",
    geometryFlipped: j.meta?.geometryFlipped ?? fallbackMeta.geometryFlipped ?? 0,
    gyroEnabled: j.meta?.gyroEnabled ?? fallbackMeta.gyroEnabled ?? false,
  };
  const docOf = (key: "background" | "floating" | "wallpaper"): ProjectJsonDoc => {
    const d = j.docs[key];
    if (!d || typeof d !== "object" || !Array.isArray(d.layers)) return emptyProjectJsonDoc();
    return normalizeDoc(d as ProjectJsonDoc);
  };
  const rawDocs = { background: docOf("background"), floating: docOf("floating"), wallpaper: docOf("wallpaper") };
  // 旧项目迁移：background/floating 有视差表或深景层、wallpaper 空的，
  // 合并回 BACKGROUND/FLOATING 两组，深景滑杆和导出都恢复。
  const { docs, merged } = mergeLayeredDepthDocs(rawDocs, {
    width: meta.width, height: meta.height, background: meta.background,
    force: !!meta.gyroEnabled && !(rawDocs.wallpaper.layers?.length),
  });
  const depthGyro = merged || docHasDepthGyro({ docs });
  return {
    meta: depthGyro ? { ...meta, gyroEnabled: true } : meta,
    activeCA: depthGyro ? "wallpaper" : j.activeCA === "background" || j.activeCA === "wallpaper" ? j.activeCA : "floating",
    docs,
  };
}

// 收集文档引用的全部共享文件名：图片、发射器图片、视频帧。
export function collectSharedAssetFilenames(docLike: {
  docs: { background: ProjectJsonDoc; floating: ProjectJsonDoc; wallpaper: ProjectJsonDoc };
}): Set<string> {
  const out = new Set<string>();
  const walk = (list: AnyLayer[]) => {
    for (const l of list as any[]) {
      if (l.type === "image" && l.src) {
        const n = basename(String(l.src));
        if (n) out.add(n);
      }
      // iPad 版图片也是被引用的文件，清理孤儿图片时不能删，导出时也要带上。
      if (l.type === "image" && (l as any).ipadSrc) {
        const n = basename(String((l as any).ipadSrc));
        if (n) out.add(n);
      }
      // 多尺寸每套的图片也是被引用的文件，同样不能删、导出时也要带上。
      if (l.type === "image" && (l as any).variantSrc && typeof (l as any).variantSrc === "object") {
        for (const v of Object.values((l as any).variantSrc)) {
          if (typeof v === "string") {
            const n = basename(v);
            if (n) out.add(n);
          }
        }
      }
      if (l.type === "video") {
        const count = Math.max(0, Math.floor(l.frameCount || 0));
        // 前缀可能是空串（有的帧就叫 0.jpg、1.jpg…），空串是合法前缀，别用 || 吞掉。
        if (Array.isArray(l.frameFiles) && l.frameFiles.length === count && count > 0) {
          for (const f of l.frameFiles) out.add(basename(String(f)));
        } else {
          const prefix = l.framePrefix ?? `${l.id}_frame_`;
          let ext = l.frameExtension || ".jpg";
          if (!ext.startsWith(".")) ext = `.${ext}`;
          for (let i = 0; i < count; i++) out.add(`${prefix}${i}${ext}`);
        }
      }
      if (l.type === "emitter" && Array.isArray(l.emitterCells)) {
        for (const c of l.emitterCells) {
          if (c.src) {
            const n = basename(String(c.src));
            if (n) out.add(n);
          }
        }
      }
      if (l.depthSource) out.add(basename(String(l.depthSource)));
      if (l.depthMap) out.add(basename(String(l.depthMap)));
      if (Array.isArray(l.children)) walk(l.children);
    }
  };
  walk(docLike.docs.background.layers);
  walk(docLike.docs.floating.layers);
  walk(docLike.docs.wallpaper.layers);
  return out;
}
