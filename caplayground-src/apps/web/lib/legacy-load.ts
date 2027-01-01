// 一次性迁移：读旧版 .ca 文件（<项目名>.ca/Floating.ca/main.caml 等），转成 project.json。
// 只在第一次打开旧项目时跑一次：读出图层后立即写成 project.json + 共享 assets，之后只走新路径。
// 找不到任何旧文件时返回 null（调用方按全新项目处理）；读到文件但解析失败时抛错，调用方显示错误，
// 绝不生成空文档去覆盖原文件。外观偏好（Light/Dark 分态）沿用旧版的 localStorage 规则展开，行为不变。

import { listFiles, getFile } from "@/lib/storage";
import type { ProjectJson, ProjectJsonDoc, ProjectJsonMeta } from "@/lib/project-json";
import { emptyProjectJsonDoc, normalizeLayerSrcTree, layersFromImportedRoot } from "@/lib/project-json";
import type { AnyLayer } from "@/lib/ca/types";

const FIXED_STATES = ["Locked", "Unlock", "Sleep"] as const;

function caFolderOf(caType: "floating" | "background" | "wallpaper"): string {
  return caType === "floating" ? "Floating.ca" : caType === "wallpaper" ? "Wallpaper.ca" : "Background.ca";
}

async function readDocFromFiles(
  files: Awaited<ReturnType<typeof listFiles>>,
  folder: string,
  caType: "floating" | "background" | "wallpaper",
  meta: ProjectJsonMeta
): Promise<ProjectJsonDoc> {
  const byPath = new Map(files.map((f) => [f.path, f]));
  const caFolder = caFolderOf(caType);
  const main = byPath.get(`${folder}/${caFolder}/main.caml`);
  let layers: AnyLayer[] = [];
  let states: string[] = [...FIXED_STATES];
  let stateOverrides: Record<string, Array<{ targetId: string; keyPath: string; value: string | number }>> = {};
  let wallpaperParallaxGroups: any = [];
  let camlHeaderComments: string | undefined = undefined;
  if (main && main.type === "text" && typeof main.data === "string") {
    const camlContent = main.data as string;
    const xmlDeclMatch = camlContent.match(/^<\?xml[^>]+>/);
    const xmlDecl = xmlDeclMatch ? xmlDeclMatch[0] : "";
    const afterXmlDecl = xmlDecl ? camlContent.substring(xmlDecl.length) : camlContent;
    const commentMatch = afterXmlDecl.match(/^\s*(<!--[\s\S]*?-->\s*)/);
    if (commentMatch) camlHeaderComments = commentMatch[1].trim();
    const { parseCAML, parseStates, parseStateOverrides, parseWallpaperParallaxGroups } = await import("@/lib/ca/caml");
    const root = parseCAML(camlContent);
    if (root) {
      const rootLayer = root as any;
      // 根层和画布对不上时保留根层缩放对齐（见 layersFromImportedRoot），
      // 不能剥根硬塞子图层，背景会左偏露白。
      layers = layersFromImportedRoot(rootLayer, meta.width, meta.height);
      states = parseStates(main.data);
      stateOverrides = parseStateOverrides(main.data) as any;
      // 三画布都读视差表：分层深景包的视差表在 Background/Floating 文件里。
      wallpaperParallaxGroups = parseWallpaperParallaxGroups(main.data);
      if (typeof rootLayer?.geometryFlipped === "number") meta.geometryFlipped = rootLayer.geometryFlipped;
    }
  }
  if (!main && meta.gyroEnabled && caType === "wallpaper") {
    layers.push({
      name: "BACKGROUND",
      id: "background",
      type: "basic",
      position: { x: meta.width / 2, y: meta.height / 2 },
      size: { w: meta.width, h: meta.height },
      backgroundColor: "#e5e7eb",
      children: [],
    } as any);
    layers.push({
      name: "FLOATING",
      id: "floating",
      type: "basic",
      position: { x: meta.width / 2, y: meta.height / 2 },
      size: { w: meta.width, h: meta.height },
      children: [],
    } as any);
  }
  return {
    layers: normalizeLayerSrcTree(layers),
    selectedId: null,
    states: states.length ? states : [...FIXED_STATES],
    stateOverrides,
    activeState: "Base State",
    appearanceSplit: false,
    appearanceMode: "light",
    wallpaperParallaxGroups,
    camlHeaderComments,
  };
}

// 旧版外观偏好展开：与旧编辑器加载时的规则一致（localStorage 里的分态/明暗设置）。
function applyAppearancePrefs(
  projectId: string,
  docs: { background: ProjectJsonDoc; floating: ProjectJsonDoc; wallpaper: ProjectJsonDoc }
) {
  for (const k of ["background", "floating", "wallpaper"] as const) {
    const cur = docs[k];
    if (!cur) continue;
    let split = false;
    let mode: "light" | "dark" = cur.appearanceMode || "light";
    try {
      const s = localStorage.getItem(`caplay_states_appearance_split_${projectId}_${k}`);
      if (s === "1" || s === "0") split = s === "1";
      else {
        const st = Array.isArray(cur.states) ? cur.states : [];
        split = st.some((n) => /\s(Light|Dark)$/.test(String(n || "")));
      }
      const m = localStorage.getItem(`caplay_states_appearance_mode_${projectId}_${k}`);
      if (m === "dark" || m === "light") mode = m;
    } catch { /* ignore */ }
    cur.appearanceSplit = split;
    cur.appearanceMode = mode;
    const baseStates = ["Locked", "Unlock", "Sleep"] as const;
    if (split) {
      const lightStates = ["Locked Light", "Unlock Light", "Sleep Light"] as const;
      const darkStates = ["Locked Dark", "Unlock Dark", "Sleep Dark"] as const;
      cur.states = [...lightStates, ...darkStates] as any;
      const nextSO: Record<string, Array<{ targetId: string; keyPath: string; value: string | number }>> = {};
      const curSO = cur.stateOverrides || {};
      for (let i = 0; i < baseStates.length; i++) {
        const b = baseStates[i];
        const l = lightStates[i] as string;
        const d = darkStates[i] as string;
        const list = (curSO[b] || []).slice();
        nextSO[l] = curSO[l] || list;
        nextSO[d] = curSO[d] || list;
      }
      cur.stateOverrides = nextSO;
      if (cur.activeState && cur.activeState !== "Base State" && (baseStates as readonly string[]).includes(cur.activeState)) {
        cur.activeState = `${cur.activeState} ${mode === "dark" ? "Dark" : "Light"}`;
      }
    } else {
      cur.states = [...baseStates] as any;
      const nextSO: Record<string, Array<{ targetId: string; keyPath: string; value: string | number }>> = {};
      const curSO = cur.stateOverrides || {};
      const pick = mode === "dark" ? "Dark" : "Light";
      for (let i = 0; i < baseStates.length; i++) {
        const b = baseStates[i];
        const v = `${b} ${pick}`;
        nextSO[b] = (curSO as any)[v] || curSO[b] || [];
      }
      cur.stateOverrides = nextSO;
      if (cur.activeState && /\s(Light|Dark)$/.test(String(cur.activeState))) {
        cur.activeState = String(cur.activeState).replace(/\s(Light|Dark)$/, "");
      }
    }
  }
  return docs;
}

export async function loadLegacyProjectJson(
  projectId: string,
  meta: ProjectJsonMeta
): Promise<{ json: ProjectJson; assets: Array<{ filename: string; data: ArrayBuffer }> } | null> {
  const folder = `${meta.name}.ca`;
  const isGyro = !!meta.gyroEnabled;
  // 三画布文件都列：陀螺仪标记的项目也可能只有分层 Background/Floating 文件
  //（深景包导入就是这样），只读 Wallpaper.ca 会读成空项目。
  let [floatingFiles, backgroundFiles, wallpaperFiles] = await Promise.all([
    listFiles(projectId, `${folder}/Floating.ca/`),
    listFiles(projectId, `${folder}/Background.ca/`),
    listFiles(projectId, `${folder}/Wallpaper.ca/`),
  ]);
  if (floatingFiles.length + backgroundFiles.length + wallpaperFiles.length === 0) {
    const all = await listFiles(projectId);
    const anyMain = all.find((f) => /\.ca\/(Floating|Background|Wallpaper)\.ca\/main\.caml$/i.test(f.path));
    if (anyMain) {
      floatingFiles = all.filter((f) => f.path.startsWith(`${folder}/Floating.ca/`));
      backgroundFiles = all.filter((f) => f.path.startsWith(`${folder}/Background.ca/`));
      wallpaperFiles = all.filter((f) => f.path.startsWith(`${folder}/Wallpaper.ca/`));
    }
  }
  const total = floatingFiles.length + backgroundFiles.length + wallpaperFiles.length;
  if (total === 0) return null;

  const emptyDoc: ProjectJsonDoc = emptyProjectJsonDoc();
  const hasWallpaperMain = wallpaperFiles.some((f) => f.path === `${folder}/Wallpaper.ca/main.caml`);
  let floatingDoc: ProjectJsonDoc;
  let backgroundDoc: ProjectJsonDoc;
  let wallpaperDoc: ProjectJsonDoc;
  if (isGyro && hasWallpaperMain) {
    // 单文件陀螺仪老项目：照旧只读 Wallpaper.ca，不碰可能残留的分层文件。
    wallpaperDoc = await readDocFromFiles(wallpaperFiles, folder, "wallpaper", meta);
    floatingDoc = emptyDoc;
    backgroundDoc = emptyDoc;
  } else {
    floatingDoc = await readDocFromFiles(floatingFiles, folder, "floating", meta);
    backgroundDoc = await readDocFromFiles(backgroundFiles, folder, "background", meta);
    wallpaperDoc = hasWallpaperMain
      ? await readDocFromFiles(wallpaperFiles, folder, "wallpaper", meta)
      : emptyDoc;
  }
  const docs = applyAppearancePrefs(projectId, { background: backgroundDoc, floating: floatingDoc, wallpaper: wallpaperDoc });

  // 共享图片：把各画布 assets/ 下的文件按文件名合并到共享 assets/（同名先到先得）。
  const assets = new Map<string, ArrayBuffer>();
  const allFiles = [...floatingFiles, ...backgroundFiles, ...wallpaperFiles];
  for (const f of allFiles) {
    const m = f.path.match(/\/assets\/([^/]+)$/);
    if (!m) continue;
    const filename = m[1];
    if (assets.has(filename)) continue;
    if (f.type === "blob" && f.data instanceof ArrayBuffer) assets.set(filename, f.data);
    else if (f.type === "text" && typeof f.data === "string") assets.set(filename, new TextEncoder().encode(f.data).buffer as ArrayBuffer);
    else {
      // listFiles 的记录可能只有路径没有数据时，再按路径单独读一次
      try {
        const rec = await getFile(projectId, f.path);
        if (rec?.type === "blob" && rec.data instanceof ArrayBuffer) assets.set(filename, rec.data);
        else if (rec?.type === "text" && typeof rec.data === "string") assets.set(filename, new TextEncoder().encode(rec.data).buffer as ArrayBuffer);
      } catch { /* 缺一个文件不中断迁移 */ }
    }
  }

  const json: ProjectJson = {
    version: 1,
    meta: { ...meta },
    activeCA: isGyro ? "wallpaper" : "floating",
    docs,
  };
  return { json, assets: Array.from(assets.entries()).map(([filename, data]) => ({ filename, data })) };
}
