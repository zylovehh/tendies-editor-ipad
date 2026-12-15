// project.json：一个项目只存一个文件，App Documents/Projects/<项目号>/project.json。
// 存 meta + background/floating/wallpaper 三份图层、状态、动画；图片只存文件名，
// 文件本身放在同项目文件夹的 assets/ 共享文件夹里（不按画布分文件夹）。
// 打开只读这一个文件：读到就有图层，读不到/解析失败就报错，绝不生成空图层去覆盖原文件。
// 注意：这里只做纯数据转换，不 import 编辑器上下文，避免循环引用。

import type { AnyLayer, GyroParallaxDictionary, CAStateTransitions } from "@/lib/ca/types";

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

function normalizeDoc(doc: ProjectJsonDoc): ProjectJsonDoc {
  return {
    ...jsonClone(doc),
    layers: normalizeLayerSrcTree(doc.layers || []),
    states: Array.isArray(doc.states) && doc.states.length ? doc.states : [...FIXED_STATES],
    stateOverrides: doc.stateOverrides || {},
    activeState: doc.activeState || "Base State",
    appearanceSplit: !!doc.appearanceSplit,
    appearanceMode: doc.appearanceMode === "dark" ? "dark" : "light",
    stateTransitions: Array.isArray(doc.stateTransitions) ? doc.stateTransitions : undefined,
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
  return {
    meta,
    activeCA: j.activeCA === "background" || j.activeCA === "wallpaper" ? j.activeCA : "floating",
    docs: { background: docOf("background"), floating: docOf("floating"), wallpaper: docOf("wallpaper") },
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
        // 前缀可能是空串（Drift 的帧就叫 0.jpg、1.jpg…），空串是合法前缀，别用 || 吞掉。
        const prefix = l.framePrefix ?? `${l.id}_frame_`;
        let ext = l.frameExtension || ".jpg";
        if (!ext.startsWith(".")) ext = `.${ext}`;
        for (let i = 0; i < count; i++) out.add(`${prefix}${i}${ext}`);
      }
      if (l.type === "emitter" && Array.isArray(l.emitterCells)) {
        for (const c of l.emitterCells) {
          if (c.src) {
            const n = basename(String(c.src));
            if (n) out.add(n);
          }
        }
      }
      if (Array.isArray(l.children)) walk(l.children);
    }
  };
  walk(docLike.docs.background.layers);
  walk(docLike.docs.floating.layers);
  walk(docLike.docs.wallpaper.layers);
  return out;
}
