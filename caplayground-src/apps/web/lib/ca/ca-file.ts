import { CAProjectBundle, AnyLayer } from './types';
import { parseCAML, parseStates, parseStateOverrides, parseStateTransitions, parseWallpaperParallaxGroups } from './caml';
import { serializeCAML } from './serialize/serializeCAML';
import { maybeDecryptWallive1 } from './wallive1';
import { normalizeImportedVideoLayers } from '../video-frames';
import { bakedTransitionAnimation, holdThenFlipTransitionAnimation, transitionDurationFor } from './transition-anim';

const INDEX_XML_BASENAME = 'index.xml';
const DEFAULT_SCENE = 'main.caml';

function formatXml(xml: string): string {
  const normalized = xml.replace(/\?>\s*</, '?>\n<');
  const reg = /(>)(<)(\/*)/g;
  const xmlWithBreaks = normalized.replace(reg, '$1\n$2$3');
  let pad = 0;
  const lines = xmlWithBreaks.split('\n');
  const formatted = lines
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .map((line) => {
      let indentChange = 0;
      if (/^<\/.+>/.test(line)) {
        pad = Math.max(pad - 1, 0);
      } else if (/^<[^!?][^>]*[^\/]>$/.test(line)) {
        indentChange = 1;
      } else if (/^<[^!?].*\/>$/.test(line)) {
        indentChange = 0;
      } else if (/^<\?xml/.test(line) || /^<!/.test(line)) {
        indentChange = 0;
      } else if (/^<[^>]+>.*<\/[^>]+>$/.test(line)) {
        indentChange = 0;
      }
      const indented = `${'  '.repeat(pad)}${line}`;
      pad += indentChange;
      return indented;
    })
    .join('\n');
  return formatted + '\n';
}

export type DualCABundle = {
  project: { width: number; height: number; geometryFlipped: 0 | 1 };
  floating: Omit<CAProjectBundle, 'project'>;
  background: Omit<CAProjectBundle, 'project'>;
};

export type TendiesBundle = {
  project: { width: number; height: number; geometryFlipped: 0 | 1 };
  floating?: Omit<CAProjectBundle, 'project'>;
  background?: Omit<CAProjectBundle, 'project'>;
  wallpaper?: Omit<CAProjectBundle, 'project'>;
  // 深景/陀螺仪信号：视差表非空、Clownfish_ 前缀、wantsDeviceMotion、
  // renderingConfiguration 任一命中。分层包没有 wallpaper.ca，只看
  // wallpaper 在不在会把深景包判成普通包（导回没深景）。
  depthSignal?: boolean;
  // 导入时的原包字节（加密包已解密成 zip），导出「原样直通」直接用它打标，
  // 场景数据一字不动；调用方存进项目存储 original.tendies。
  originalBytes?: ArrayBuffer;
};


// 前景场景并进 floating 画布：编辑器没有单独前景画布，前景 .ca 不读
// 就整层丢（落雪雪在前景、导入导出后雪没了定案；旧版 V1.1.2 有这段
// 合并，后来网页重打包/源码同步时丢了）。图层追加到最后盖在最上面，
// 状态覆盖/切换/资源一起并，只并图层不并覆盖的话前景时间轴的
// timeOffset 覆盖没了、上滑 scrub 还是不动。
function mergeForegroundIntoFloating(target: Omit<CAProjectBundle, 'project'>, fg: Omit<CAProjectBundle, 'project'>) {
  const fgRoot = fg.root as AnyLayer;
  const fgChildren = Array.isArray(fgRoot?.children) ? fgRoot.children : (fgRoot ? [fgRoot] : []);
  if (!fgChildren.length) return;
  const tRoot = target.root as AnyLayer;
  tRoot.children = [
    ...(Array.isArray(tRoot?.children) ? tRoot.children : (tRoot ? [tRoot] : [])),
    ...fgChildren,
  ];
  for (const [k, v] of Object.entries(fg.assets || {})) {
    if (!target.assets) target.assets = {};
    if (!target.assets[k]) target.assets[k] = v;
  }
  const states = new Set([...(target.states || []), ...(fg.states || [])]);
  target.states = [...states];
  target.stateOverrides = target.stateOverrides || {};
  for (const [state, list] of Object.entries(fg.stateOverrides || {})) {
    const cur = target.stateOverrides[state] || (target.stateOverrides[state] = []);
    const have = new Set(cur.map((o: any) => `${o.targetId}\n${o.keyPath}`));
    for (const o of list as any[]) {
      const key = `${o.targetId}\n${o.keyPath}`;
      if (!have.has(key)) { cur.push(o); have.add(key); }
    }
  }
  const transitions: any[] = [...(target.stateTransitions || [])];
  for (const tr of (fg.stateTransitions || []) as any[]) {
    const existing = transitions.find((t) => t.fromState === tr.fromState && t.toState === tr.toState);
    if (existing) {
      const have = new Set((existing.elements || []).map((e: any) => `${e.targetId}\n${e.keyPath}`));
      existing.elements = [...(existing.elements || []), ...(tr.elements || []).filter((e: any) => !have.has(`${e.targetId}\n${e.keyPath}`))];
    } else transitions.push(tr);
  }
  target.stateTransitions = transitions as any;
  const groups = [...(target.wallpaperParallaxGroups || [])];
  const gHave = new Set(groups.map((d: any) => `${d.layerName}\n${d.axis}\n${d.keyPath}`));
  for (const d of fg.wallpaperParallaxGroups || []) {
    const key = `${(d as any).layerName}\n${(d as any).axis}\n${(d as any).keyPath}`;
    if (!gHave.has(key)) { groups.push(d); gHave.add(key); }
  }
  target.wallpaperParallaxGroups = groups;
}

// Import a .zip containing both Background.ca and Floating.ca. If both are not present, throw an error.
export async function unpackDualCAZip(file: Blob): Promise<DualCABundle> {
  const JSZip = (await import('jszip')).default;
  const zip = await JSZip.loadAsync(file);

  const paths = Object.keys(zip.files).map(p => p.replace(/\\/g, '/'));
  const findDir = (needle: 'Floating.ca' | 'Background.ca') => {
    const nl = needle.toLowerCase();
    // Find a path that contains a segment exactly matching needle (case-insensitive)
    const candidate = paths.find((p) => p.toLowerCase().split('/').includes(nl));
    if (!candidate) return null;
    const parts = candidate.split('/');
    const idx = parts.map(s => s.toLowerCase()).lastIndexOf(nl);
    if (idx < 0) return null;
    const dir = parts.slice(0, idx + 1).join('/') + '/';
    return dir;
  };
  const floatingDir = findDir('Floating.ca');
  const backgroundDir = findDir('Background.ca');
  if (!floatingDir || !backgroundDir) {
    throw new Error('UNSUPPORTED_ZIP_STRUCTURE: Expected Background.ca and Floating.ca');
  }

  const readDoc = async (baseDir: string) => {
    const norm = (p: string) => p.replace(/\\/g, '/');
    const byLower = new Map(paths.map((p) => [p.toLowerCase(), p] as const));
    const get = (rel: string) => {
      const full = norm(`${baseDir}${rel}`);
      const hit = byLower.get(full.toLowerCase());
      return zip.file(hit || full);
    };
    // index
    let indexXml = await get('index.xml')?.async('string');
    if (!indexXml) indexXml = await get('Index.xml')?.async('string');
    const rootDoc = indexXml ? parseIndexXml(indexXml) : null;
    const sceneName = (rootDoc || DEFAULT_SCENE).trim();
    // main caml
    let camlEntry = get(sceneName);
    if (!camlEntry) {
      const base = sceneName.split('/').pop() || sceneName;
      const candidate = paths.find((p) => p.toLowerCase().startsWith(baseDir.toLowerCase()) && (p.split('/').pop() || '') === base);
      if (candidate) camlEntry = zip.file(candidate);
    }
    if (!camlEntry) throw new Error(`Missing CAML in ${baseDir}`);
    const camlStrOriginal = await camlEntry.async('string');
    const { xml: camlStr, assets: inlineAssets } = await extractInlineAssetsToFiles(camlStrOriginal);
    const root = parseCAML(camlStr);
    const states = parseStates(camlStr);
    const stateOverrides = parseStateOverrides(camlStr);
    const stateTransitions = parseStateTransitions(camlStr);
    const wallpaperParallaxGroups = parseWallpaperParallaxGroups(camlStr);
    const assets: CAProjectBundle['assets'] = {};
    for (const p of paths) {
      if (!p.toLowerCase().startsWith(baseDir.toLowerCase())) continue;
      const entry = zip.files[p];
      if (!entry || entry.dir) continue;
      if (!/(^|\/)assets\//i.test(p)) continue;
      const fileObj = zip.file(p);
      if (!fileObj) continue;
      const data = await fileObj.async('blob');
      const afterAssets = p.split(/assets\//i)[1] || '';
      const filename = (afterAssets.split('/').pop() || '').trim();
      if (!filename) continue;
      if (data && data.size > 0 && !assets[filename]) assets[filename] = { path: `assets/${filename}`, data };
    }
    // 平级共用 assets：原版包的图在 .ca 外、与 .ca 平级的 assets/ 里（如 ../assets/m1024.png），
    // 只收 .ca 内的循环收不到。取 .ca 所在目录的 assets/，按文件名补收，已有的不覆盖（.ca 内的优先）。
    // 教训：V1.8.4 这段修复只打在编译出的 chunk 上、没进源码，V1.8.5 一重新编译就丢了，导入 0 张图。
    try {
      const dirNoSlash = baseDir.replace(/\/+$/, '');
      const parentDir = dirNoSlash.slice(0, dirNoSlash.lastIndexOf('/') + 1);
      const siblingAssetsDir = `${parentDir}assets/`;
      for (const p of paths) {
        if (!p.toLowerCase().startsWith(siblingAssetsDir.toLowerCase())) continue;
        const entry = zip.files[p];
        if (!entry || entry.dir) continue;
        const fileObj = zip.file(p);
        if (!fileObj) continue;
        const data = await fileObj.async('blob');
        const filename = (p.split('/').pop() || '').trim();
        if (!filename) continue;
        if (data && data.size > 0 && !assets[filename]) assets[filename] = { path: `assets/${filename}`, data };
      }
    } catch { }
    try {
      for (const [name, info] of Object.entries(inlineAssets || {})) {
        if (!assets[name]) assets[name] = { path: (info as any).path, data: (info as any).data };
      }
    } catch { }
    return { root, states, stateOverrides, stateTransitions, wallpaperParallaxGroups, assets } as Omit<CAProjectBundle, 'project'>;
  };

  const floating = await readDoc(floatingDir);
  const background = await readDoc(backgroundDir);
  const foregroundDir = (() => {
    const candidate = paths.find((p) => p.toLowerCase().split('/').some(seg => seg.includes('foreground') && seg.endsWith('.ca')));
    if (!candidate) return null;
    const parts = candidate.split('/');
    const idx = parts.findIndex(seg => seg.toLowerCase().includes('foreground') && seg.toLowerCase().endsWith('.ca'));
    return idx < 0 ? null : parts.slice(0, idx + 1).join('/') + '/';
  })();
  if (foregroundDir && foregroundDir !== floatingDir && foregroundDir !== backgroundDir) {
    try { mergeForegroundIntoFloating(floating, await readDoc(foregroundDir)); } catch { /* 前景读不出来不影响主画布导入 */ }
  }

  const width = Math.max(0, (floating.root as AnyLayer)?.size?.w || (background.root as AnyLayer)?.size?.w || 390);
  const height = Math.max(0, (floating.root as AnyLayer)?.size?.h || (background.root as AnyLayer)?.size?.h || 844);
  const geom = (((floating.root as any)?.geometryFlipped ?? (background.root as any)?.geometryFlipped) ?? 0) as 0 | 1;

  // 视频图层收成帧存：帧数按上限截断、超画布的帧缩到画布像素、视频文件不存。
  await normalizeImportedVideoLayers(floating, width, height);
  await normalizeImportedVideoLayers(background, width, height);

  return {
    project: { width, height, geometryFlipped: geom },
    floating,
    background,
  };
}

function buildIndexXml(rootDocument: string): string {
  return `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0">\n<dict>\n  <key>rootDocument</key>\n  <string>${rootDocument}</string>\n</dict>\n</plist>`;
}

function parseIndexXml(xml: string): string | null {
  try {
    const doc = new DOMParser().parseFromString(xml, 'application/xml');
    const el = doc.getElementsByTagName('rootDocument')[0];
    if (el && el.textContent) return el.textContent.trim();

    const keys = Array.from(doc.getElementsByTagName('key'));
    for (const k of keys) {
      if ((k.textContent || '').trim() === 'rootDocument') {
        let vEl: Element | null = null;
        vEl = (k.nextElementSibling as Element | null);
        let s: Element | null = vEl;
        while (s && s.tagName.toLowerCase() !== 'string') s = s.nextElementSibling as Element | null;
        const txt = (s && s.textContent) ? s.textContent.trim() : (vEl && vEl.textContent ? vEl.textContent.trim() : '');
        if (txt) return txt;
      }
    }
    return null;
  } catch {
    return null;
  }
}

async function dataURLToBlob(dataURL: string): Promise<Blob> {
  try {
    const res = await fetch(dataURL);
    return await res.blob();
  } catch {
    try {
      const [meta, data] = dataURL.split(',');
      const isBase64 = /;base64/i.test(meta);
      const mimeMatch = meta.match(/^data:([^;]+)(;base64)?/i);
      const mime = mimeMatch ? mimeMatch[1] : 'application/octet-stream';
      if (isBase64) {
        const byteString = atob(data);
        const ia = new Uint8Array(byteString.length);
        for (let i = 0; i < byteString.length; i++) ia[i] = byteString.charCodeAt(i);
        return new Blob([ia], { type: mime });
      } else {
        return new Blob([decodeURIComponent(data)], { type: mime });
      }
    } catch {
      return new Blob([]);
    }
  }
}

function mimeToExt(mime?: string): string {
  if (!mime) return 'bin';
  const m = mime.toLowerCase();
  if (m.includes('png')) return 'png';
  if (m.includes('jpeg') || m.includes('jpg')) return 'jpg';
  if (m.includes('webp')) return 'webp';
  if (m.includes('gif')) return 'gif';
  if (m.includes('svg')) return 'svg';
  return 'bin';
}

async function extractInlineAssetsToFiles(xml: string): Promise<{ xml: string; assets: Record<string, { path: string; data: Blob }> }> {
  try {
    const doc = new DOMParser().parseFromString(xml, 'application/xml');
    const outAssets: Record<string, { path: string; data: Blob }> = {};
    let counter = 0;
    const ensureUniqueName = (base: string): string => {
      let name = base;
      while (outAssets[name]) {
        const i = ++counter;
        const idx = base.lastIndexOf('.');
        if (idx > 0) name = `${base.slice(0, idx)}_${i}${base.slice(idx)}`;
        else name = `${base}_${i}`;
      }
      return name;
    };

    const replaceSrc = async (el: Element, attrName: string) => {
      const src = el.getAttribute(attrName) || '';
      if (!/^data:/i.test(src)) return;
      try {
        const blob = await dataURLToBlob(src);
        const meta = src.slice(0, src.indexOf(','));
        const mimeMatch = meta.match(/^data:([^;]+)(;base64)?/i);
        const ext = mimeToExt(mimeMatch ? mimeMatch[1] : undefined);
        const uid = (typeof crypto !== 'undefined' && crypto.randomUUID) ? crypto.randomUUID() : `${Date.now()}_${Math.random().toString(36).slice(2)}`;
        const filename = ensureUniqueName(`inline_${uid}.${ext}`);
        el.setAttribute(attrName, `assets/${filename}`);
        outAssets[filename] = { path: `assets/${filename}`, data: blob };
      } catch {
      }
    };

    const cgImages = Array.from(doc.getElementsByTagName('CGImage')) as Element[];
    for (const img of cgImages) {
      await replaceSrc(img, 'src');
    }

    const contents = Array.from(doc.getElementsByTagName('contents')) as Element[];
    for (const c of contents) {
      const t = (c.getAttribute('type') || '').toLowerCase();
      if (t === 'cgimage' && c.hasAttribute('src')) {
        await replaceSrc(c, 'src');
      }
    }

    const newXml = new XMLSerializer().serializeToString(doc);
    return { xml: newXml, assets: outAssets };
  } catch {
    return { xml, assets: {} };
  }
}

export async function packCA(bundle: CAProjectBundle): Promise<Blob> {
  const JSZip = (await import('jszip')).default;
  const zip = new JSZip();

  // Files need to be in root not [project-name]/ :p
  const makeGeneratedTransitions = () => {
    const states = (bundle.states || []).filter((n) => !/^base(\s*state)?$/i.test((n || '').trim()));
    const overrides = bundle.stateOverrides || {};
    const anyProvided = Array.isArray(bundle.stateTransitions) && bundle.stateTransitions.length > 0;
    // 导入包自带弹簧/通配切换不原样保留：那正是上滑抖的写法（旧版导出
    // 的包导回来再导出会把弹簧带回去，build75 修了默认却没修这条）。
    const hasSpring = anyProvided && bundle.stateTransitions!.some((tr: any) => tr.fromState === '*' || tr.toState === '*' || (tr.elements || []).some((e: any) => e.animation?.type === 'CASpringAnimation'));
    if (anyProvided && !hasSpring) {
      // speed 切换元素改保持型：慢慢插值 speed 会让浮动相位倒退来回
      // 跳，上滑抖；只剥掉也不行，状态控制器会自己按进度插值状态值
      // （2026-12-23 巨人对照包实证）。全程保持、末尾翻转。
      const speedValueOf = (state: string, targetId: string) => {
        const found = ((bundle.stateOverrides || {})[state] || []).find((o: any) => o.targetId === targetId && o.keyPath === 'speed');
        return typeof found?.value === 'number' ? found.value : undefined;
      };
      return bundle.stateTransitions!.map((tr: any) => ({
        ...tr,
        elements: (tr.elements || []).flatMap((e: any) => {
          if (e.keyPath !== 'speed') return [e];
          const from = speedValueOf(tr.fromState, e.targetId);
          const to = speedValueOf(tr.toState, e.targetId);
          if (typeof from !== 'number' || typeof to !== 'number' || from === to) return [];
          return [{ ...e, animation: holdThenFlipTransitionAnimation('speed', from, to, transitionDurationFor(tr.fromState, tr.toState)) }];
        }),
      }));
    }
    const gens: Array<{ fromState: string; toState: string; elements: Array<{ targetId: string; keyPath: string; animation?: any }> }> = [];
    const ensure = (fromState: string, toState: string) => {
      let tr = gens.find((t) => t.fromState === fromState && t.toState === toState);
      if (!tr) { tr = { fromState, toState, elements: [] }; gens.push(tr); }
      return tr;
    };
    // 显式状态对 + 烘焙关键帧，不用默认弹簧 + 通配：上滑 scrub 时弹簧
    // 时长被反复重算、画面抖（2026-12-23 真机实证）。见 transition-anim。
    const valueOf = (state: string, targetId: string, keyPath: string) => {
      const found = (overrides[state] || []).find((o: any) => o.targetId === targetId && o.keyPath === keyPath);
      return typeof found?.value === 'number' ? found.value : undefined;
    };
    const keys = new Set<string>();
    for (const s of states) {
      for (const ov of overrides[s] || []) {
        if (typeof ov.value === 'number' && ov.keyPath !== 'timeOffset') keys.add(`${ov.targetId}\n${ov.keyPath}`);
      }
    }
    for (const fromState of states) {
      for (const toState of states) {
        if (fromState === toState) continue;
        const tr = ensure(fromState, toState);
        for (const key of keys) {
          const [targetId, keyPath] = key.split('\n');
          const from = valueOf(fromState, targetId, keyPath);
          const to = valueOf(toState, targetId, keyPath);
          if (typeof from !== 'number' || typeof to !== 'number' || from === to) continue;
          tr.elements.push({ targetId, keyPath, animation: keyPath === 'speed' ? holdThenFlipTransitionAnimation(keyPath, from, to, transitionDurationFor(fromState, toState)) : bakedTransitionAnimation(keyPath, from, to, transitionDurationFor(fromState, toState)) });
        }
      }
    }
    return gens;
  };

  const generatedTransitions = makeGeneratedTransitions();
  const camlRaw = serializeCAML(
    bundle.root,
    bundle.project,
    bundle.states,
    bundle.stateOverrides,
    generatedTransitions,
  );
  const caml = formatXml(camlRaw);
  zip.file(DEFAULT_SCENE, caml);

  zip.file(INDEX_XML_BASENAME, buildIndexXml(DEFAULT_SCENE));

  // Add assetManifest.caml file, i think this is needed bc my other working tendies have it :p
  const assetManifestContent = `<?xml version="1.0" encoding="UTF-8"?>

<caml xmlns="http://www.apple.com/CoreAnimation/1.0">
  <MicaAssetManifest>
    <modules type="NSArray"/>
  </MicaAssetManifest>
</caml>`;
  zip.file('assetManifest.caml', assetManifestContent);

  const assets = bundle.assets || {};
  const assetsFolder = zip.folder('assets');
  if (assetsFolder) {
    for (const [name, asset] of Object.entries(assets)) {
      // 视频文件不打包：编辑器只存帧，不存视频文件（见 lib/video-frames.ts）。
      if (/\.(mp4|mov|m4v)$/i.test(name)) continue;
      const data = (asset.data instanceof Blob)
        ? await asset.data.arrayBuffer()
        : (asset.data as ArrayBuffer | string);
      assetsFolder.file(name, data as any);
    }
  }

  const blob = await zip.generateAsync({
    type: 'blob',
    compression: 'DEFLATE',
    compressionOptions: { level: 6 }
  });

  return new Blob([blob], { type: 'application/zip' });
}

export async function unpackCA(file: Blob): Promise<CAProjectBundle> {
  const JSZip = (await import('jszip')).default;
  const zip = await JSZip.loadAsync(file);
  // 原始文件字节留底（.ca 包存成 original.ca，不冒充完整 tendies，直通导出不认它）。
  const originalBytes = await file.arrayBuffer();

  let indexXml = await zip.file(INDEX_XML_BASENAME)?.async('string');
  if (!indexXml) indexXml = await zip.file('Index.xml')?.async('string');
  if (!indexXml) indexXml = await zip.file('index.plist')?.async('string');

  if (!indexXml) {
    const files = Object.keys(zip.files);
    const indexFile = files.find(f => f.endsWith('index.xml') || f.endsWith('Index.xml'));
    if (indexFile) indexXml = await zip.file(indexFile)?.async('string');
  }

  const rootDoc = indexXml ? parseIndexXml(indexXml) : null;
  const sceneName = (rootDoc || DEFAULT_SCENE).trim();

  let camlFile = zip.file(sceneName);
  if (!camlFile) {
    const files = Object.keys(zip.files);
    const basename = sceneName.split('/')?.pop() || sceneName;
    const candidate = files.find((f) => (f.split('/')?.pop() || f) === basename);
    if (candidate) camlFile = zip.file(candidate);
  }
  if (!camlFile) {
    const anyCaml = Object.keys(zip.files).find((f) => {
      const lf = f.toLowerCase();
      return lf.endsWith('.caml') || lf.endsWith('.xml');
    });
    if (anyCaml) camlFile = zip.file(anyCaml);
  }
  const camlStrOriginal = camlFile ? await camlFile.async('string') : null;
  if (!camlStrOriginal) throw new Error('CAML scene not found in package');

  const { xml: camlStr, assets: inlineAssets } = await extractInlineAssetsToFiles(camlStrOriginal);

  const root = parseCAML(camlStr);
  if (!root) throw new Error('Failed to parse CAML');
  const states = parseStates(camlStr);
  const stateOverrides = parseStateOverrides(camlStr);
  const stateTransitions = parseStateTransitions(camlStr);
  const wallpaperParallaxGroups = parseWallpaperParallaxGroups(camlStr);

  const assets: CAProjectBundle['assets'] = {};
  try {
    const allPaths = Object.keys(zip.files);
    for (const p of allPaths) {
      const entry = zip.files[p];
      if (!entry || entry.dir) continue;
      if (!/(^|\/)assets\//i.test(p)) continue;
      const fileObj = zip.file(p);
      if (!fileObj) continue;
      const data = await fileObj.async('blob');
      const afterAssets = p.split(/assets\//i)[1] || '';
      const filename = (afterAssets.split('/').pop() || '').trim();
      if (!filename) continue;
      if (data && data.size > 0 && !assets[filename]) {
        assets[filename] = { path: `assets/${filename}`, data };
      }
    }
  } catch {
  }

  try {
    const inlineNames = Object.keys(inlineAssets || {});
    if (inlineNames.length) {
      for (const name of inlineNames) {
        const info = (inlineAssets as any)[name] as { path: string; data: Blob };
        if (!assets[name]) assets[name] = { path: info.path, data: info.data };
      }
      try { console.warn(`[import] Extracted ${inlineNames.length} inline image(s) from CAML into assets/`); } catch { }
    }
  } catch { }

  try {
    const doc = new DOMParser().parseFromString(camlStr, 'application/xml');
    const refNames = new Set<string>();
    // <CGImage src="assets/...">
    const cgImgs = Array.from(doc.getElementsByTagName('CGImage')) as Element[];
    for (const el of cgImgs) {
      const src = el.getAttribute('src') || '';
      if (/(^|\/)assets\//i.test(src)) {
        const name = (src.split(/assets\//i)[1] || '').split('/').pop() || '';
        if (name) refNames.add(name);
      }
    }
    // <contents type="CGImage" src="assets/...">
    const contentsEls = Array.from(doc.getElementsByTagName('contents')) as Element[];
    for (const c of contentsEls) {
      const t = (c.getAttribute('type') || '').toLowerCase();
      const src = c.getAttribute('src') || '';
      if (t === 'cgimage' && /(^|\/)assets\//i.test(src)) {
        const name = (src.split(/assets\//i)[1] || '').split('/').pop() || '';
        if (name) refNames.add(name);
      }
    }
    const have = new Set(Object.keys(assets));
    const missing = Array.from(refNames).filter(n => !have.has(n));
    if (missing.length) {
      try { console.warn(`[import] Missing ${missing.length} asset(s) referenced in CAML: ${missing.join(', ')}`); } catch { }
    }
  } catch { }

  const project = {
    id: crypto.randomUUID(),
    name: 'Imported Project',
    width: Math.max(0, root.size.w),
    height: Math.max(0, root.size.h),
    geometryFlipped: ((root as any).geometryFlipped ?? 0) as 0 | 1,
  };

  // 视频图层收成帧存：帧数按上限截断、超画布的帧缩到画布像素、视频文件不存。
  await normalizeImportedVideoLayers({ root, assets, states, stateOverrides, stateTransitions, wallpaperParallaxGroups }, project.width, project.height);

  return { project, root, assets, states, stateOverrides, stateTransitions, wallpaperParallaxGroups, originalBytes };
}

export async function unpackTendies(file: Blob): Promise<TendiesBundle> {
  // WALLIVE1 加密包先解密成 zip 再走现有流程；普通 zip 直接进。解密失败抛错，不静默吞掉。
  const zipFile = await maybeDecryptWallive1(file);
  const JSZip = (await import('jszip')).default;
  const zip = await JSZip.loadAsync(zipFile);
  // 原包字节留底：解密后的 zip 完整保留，导出直通模式直接用它（存进项目存储 original.tendies）。
  const originalBytes = await zipFile.arrayBuffer();

  const paths = Object.keys(zip.files).map(p => p.replace(/\\/g, '/'));

  const hasMercuryPoster = paths.some(path =>
    path.toLowerCase().includes('com.apple.mercuryposter')
  );

  if (hasMercuryPoster) {
    throw new Error('MERCURY_POSTER_NOT_SUPPORTED: Mercury Poster wallpapers cannot be imported as their assets are stored in system files and cannot be modified.');
  }

  let floatingPath: string | null = null;
  let backgroundPath: string | null = null;
  let wallpaperPath: string | null = null;
  // Wallpaper.plist 角色指派（foregroundAnimationFileName 等），比文件名猜测权威。
  const plistRoles: { background?: string; floating?: string; foreground?: string } = {};

  try {
    const plistPath = paths.find(p => p.toLowerCase().endsWith('wallpaper.plist'));
    if (plistPath) {
      const plistEntry = zip.file(plistPath);
      const xml = plistEntry ? await plistEntry.async('string') : null;
      if (xml) {
        const parser = new DOMParser();
        const doc = parser.parseFromString(xml, 'application/xml');
        const stringEls = Array.from(doc.getElementsByTagName('string')) as Element[];
        const caNames: string[] = [];
        for (const el of stringEls) {
          const text = (el.textContent || '').trim();
          if (!text.toLowerCase().endsWith('.ca')) continue;
          if (!caNames.includes(text)) caNames.push(text);
        }

        const resolveCaDir = (caRef: string): string | null => {
          const normRef = caRef.replace(/\\/g, '/');
          const lowerRef = normRef.toLowerCase();

          const direct = paths.find(p => p.toLowerCase().startsWith(lowerRef + '/'));
          if (direct) {
            const parts = direct.split('/');
            const idx = parts.findIndex(seg => seg.toLowerCase().endsWith('.ca'));
            if (idx >= 0) return parts.slice(0, idx + 1).join('/') + '/';
          }

          const base = normRef.split('/').pop() || normRef;
          const candidate = paths.find(p => {
            const segs = p.toLowerCase().split('/');
            return segs.some(seg => seg === base.toLowerCase());
          });
          if (!candidate) return null;
          const parts = candidate.split('/');
          const idx = parts.findIndex(seg => seg.toLowerCase().endsWith('.ca'));
          if (idx < 0) return null;
          return parts.slice(0, idx + 1).join('/') + '/';
        };

        const keyEls = Array.from(doc.getElementsByTagName('key')) as Element[];
        for (const k of keyEls) {
          const kt = (k.textContent || '').trim();
          let role: 'background' | 'floating' | 'foreground' | null = null;
          if (kt === 'backgroundAnimationFileName') role = 'background';
          else if (kt === 'floatingAnimationFileNameKey') role = 'floating';
          else if (kt === 'foregroundAnimationFileName') role = 'foreground';
          if (!role) continue;
          let vEl = k.nextElementSibling as Element | null;
          while (vEl && vEl.tagName.toLowerCase() !== 'string') vEl = vEl.nextElementSibling as Element | null;
          const txt = vEl?.textContent?.trim();
          if (txt) plistRoles[role] = txt;
        }

        const resolvedDirs: string[] = [];
        for (const caRef of caNames) {
          const dir = resolveCaDir(caRef);
          if (dir && !resolvedDirs.includes(dir)) resolvedDirs.push(dir);
        }

        if (resolvedDirs.length === 1) {
          wallpaperPath = resolvedDirs[0];
        } else if (resolvedDirs.length >= 2) {
          const pickBy = (keyword: string): string | null => {
            const hit = resolvedDirs.find(d => d.toLowerCase().includes(keyword));
            return hit || null;
          };

          floatingPath = pickBy('floating');
          backgroundPath = pickBy('background');
          wallpaperPath = pickBy('wallpaper.ca');

          const remaining = resolvedDirs.filter(d => d !== floatingPath && d !== backgroundPath && d !== wallpaperPath);
          const pickOr = (current: string | null, fallbackIndex: number): string | null => {
            if (current) return current;
            return resolvedDirs[fallbackIndex] || remaining[0] || null;
          };

          backgroundPath = pickOr(backgroundPath, 0);
          floatingPath = pickOr(floatingPath, 1);
          // 分文件（多 .ca、无 wallpaper.ca）时不硬指一个 .ca 当 wallpaper：
          // 之前这里把 resolvedDirs[2]（常是空壳 Foreground）当 wallpaper，
          // 导入后默认打开空画布、图层看不到。留空则默认打开 floating 画布，图层都在。
        }
      }
    }
  } catch {
  }

  const findCAPath = (pattern: 'floating' | 'background' | 'wallpaper.ca'): string | null => {
    if (pattern === 'wallpaper.ca') {
      const candidate = paths.find((p) => {
        const segments = p.toLowerCase().split('/');
        return segments.some(seg => seg === 'wallpaper.ca');
      });
      if (!candidate) return null;
      const parts = candidate.split('/');
      const idx = parts.map(s => s.toLowerCase()).lastIndexOf('wallpaper.ca');
      if (idx < 0) return null;
      return parts.slice(0, idx + 1).join('/') + '/';
    } else {
      const candidate = paths.find((p) => {
        const segments = p.toLowerCase().split('/');
        return segments.some(seg => seg.includes(pattern) && seg.endsWith('.ca'));
      });
      if (!candidate) return null;
      const parts = candidate.split('/');
      const idx = parts.findIndex(seg => seg.toLowerCase().includes(pattern) && seg.toLowerCase().endsWith('.ca'));
      if (idx < 0) return null;
      return parts.slice(0, idx + 1).join('/') + '/';
    }
  };
  if (!floatingPath) floatingPath = findCAPath('floating');
  if (!backgroundPath) backgroundPath = findCAPath('background');
  if (!wallpaperPath) wallpaperPath = findCAPath('wallpaper.ca');

  // 角色指派最后拍板；前景场景读出来并进 floating（见 mergeForegroundIntoFloating）。
  const resolveRoleDir = (caRef?: string): string | null => {
    if (!caRef) return null;
    const base = caRef.replace(/\\/g, '/').split('/').pop() || caRef;
    const candidate = paths.find((p) => p.toLowerCase().split('/').some(seg => seg === base.toLowerCase()));
    if (!candidate) return null;
    const parts = candidate.split('/');
    const idx = parts.findIndex(seg => seg.toLowerCase() === base.toLowerCase());
    return idx < 0 ? null : parts.slice(0, idx + 1).join('/') + '/';
  };
  backgroundPath = resolveRoleDir(plistRoles.background) || backgroundPath;
  floatingPath = resolveRoleDir(plistRoles.floating) || floatingPath;
  let foregroundPath = resolveRoleDir(plistRoles.foreground);
  if (!foregroundPath) {
    const candidate = paths.find((p) => p.toLowerCase().split('/').some(seg => seg.includes('foreground') && seg.endsWith('.ca')));
    if (candidate) {
      const parts = candidate.split('/');
      const idx = parts.findIndex(seg => seg.toLowerCase().includes('foreground') && seg.toLowerCase().endsWith('.ca'));
      if (idx >= 0) foregroundPath = parts.slice(0, idx + 1).join('/') + '/';
    }
  }
  if (foregroundPath && (foregroundPath === floatingPath || foregroundPath === backgroundPath || foregroundPath === wallpaperPath)) {
    foregroundPath = null;
  }

  if (!floatingPath && !backgroundPath && !wallpaperPath) {
    throw new Error('TENDIES_MISSING_CA_FILES: No floating.ca, background.ca, or wallpaper.ca found');
  }

  const readCADir = async (baseDir: string): Promise<Omit<CAProjectBundle, 'project'>> => {
    const norm = (p: string) => p.replace(/\\/g, '/');
    const byLower = new Map(paths.map((p) => [p.toLowerCase(), p] as const));
    const get = (rel: string) => {
      const full = norm(`${baseDir}${rel}`);
      const hit = byLower.get(full.toLowerCase());
      return zip.file(hit || full);
    };

    let indexXml = await get('index.xml')?.async('string');
    if (!indexXml) indexXml = await get('Index.xml')?.async('string');
    const rootDoc = indexXml ? parseIndexXml(indexXml) : null;
    const sceneName = (rootDoc || DEFAULT_SCENE).trim();

    let camlEntry = get(sceneName);
    if (!camlEntry) {
      const base = sceneName.split('/').pop() || sceneName;
      const candidate = paths.find((p) => p.toLowerCase().startsWith(baseDir.toLowerCase()) && (p.split('/').pop() || '') === base);
      if (candidate) camlEntry = zip.file(candidate);
    }
    if (!camlEntry) throw new Error(`Missing CAML in ${baseDir}`);

    const camlStrOriginal = await camlEntry.async('string');
    const { xml: camlStr, assets: inlineAssets } = await extractInlineAssetsToFiles(camlStrOriginal);
    const root = parseCAML(camlStr);
    if (!root) throw new Error(`Failed to parse CAML in ${baseDir}`);
    const states = parseStates(camlStr);
    const stateOverrides = parseStateOverrides(camlStr);
    const stateTransitions = parseStateTransitions(camlStr);
    const wallpaperParallaxGroups = parseWallpaperParallaxGroups(camlStr);

    const assets: CAProjectBundle['assets'] = {};
    for (const p of paths) {
      if (!p.toLowerCase().startsWith(baseDir.toLowerCase())) continue;
      const entry = zip.files[p];
      if (!entry || entry.dir) continue;
      if (!/(^|\/)assets\//i.test(p)) continue;
      const fileObj = zip.file(p);
      if (!fileObj) continue;
      const data = await fileObj.async('blob');
      const afterAssets = p.split(/assets\//i)[1] || '';
      const filename = (afterAssets.split('/').pop() || '').trim();
      if (!filename) continue;
      if (data && data.size > 0 && !assets[filename]) {
        assets[filename] = { path: `assets/${filename}`, data };
      }
    }
    // 平级共用 assets：原版包的图在 .ca 外、与 .ca 平级的 assets/ 里（如 ../assets/m1024.png），
    // 只收 .ca 内的循环收不到。取 .ca 所在目录的 assets/，按文件名补收，已有的不覆盖（.ca 内的优先）。
    // 教训：V1.8.4 这段修复只打在编译出的 chunk 上、没进源码，V1.8.5 一重新编译就丢了，导入 0 张图。
    try {
      const dirNoSlash = baseDir.replace(/\/+$/, '');
      const parentDir = dirNoSlash.slice(0, dirNoSlash.lastIndexOf('/') + 1);
      const siblingAssetsDir = `${parentDir}assets/`;
      for (const p of paths) {
        if (!p.toLowerCase().startsWith(siblingAssetsDir.toLowerCase())) continue;
        const entry = zip.files[p];
        if (!entry || entry.dir) continue;
        const fileObj = zip.file(p);
        if (!fileObj) continue;
        const data = await fileObj.async('blob');
        const filename = (p.split('/').pop() || '').trim();
        if (!filename) continue;
        if (data && data.size > 0 && !assets[filename]) assets[filename] = { path: `assets/${filename}`, data };
      }
    } catch { }

    try {
      for (const [name, info] of Object.entries(inlineAssets || {})) {
        if (!assets[name]) assets[name] = { path: (info as any).path, data: (info as any).data };
      }
    } catch { }

    return { root, states, stateOverrides, stateTransitions, wallpaperParallaxGroups, assets };
  };

  let floating = floatingPath ? await readCADir(floatingPath) : undefined;
  const background = backgroundPath ? await readCADir(backgroundPath) : undefined;
  const wallpaper = wallpaperPath ? await readCADir(wallpaperPath) : undefined;
  if (foregroundPath && !wallpaper) {
    try {
      const fg = await readCADir(foregroundPath);
      if (floating) mergeForegroundIntoFloating(floating, fg);
      else if (background) mergeForegroundIntoFloating(background, fg);
      else floating = fg;
    } catch { /* 前景读不出来不影响主画布导入 */ }
  }

  const anyRoot = (floating?.root || background?.root || wallpaper?.root) as AnyLayer | undefined;
  const width = Math.max(0, anyRoot?.size?.w || 390);
  const height = Math.max(0, anyRoot?.size?.h || 844);
  const geom = (((anyRoot as any)?.geometryFlipped) ?? 0) as 0 | 1;

  // 视频图层收成帧存：帧数按上限截断、超画布的帧缩到画布像素、视频文件不存。
  if (floating) await normalizeImportedVideoLayers(floating, width, height);
  if (background) await normalizeImportedVideoLayers(background, width, height);
  if (wallpaper) await normalizeImportedVideoLayers(wallpaper, width, height);

  // 深景/陀螺仪信号汇总：只认真信号——视差表非空、深景层自有属性、
  // 清单 wantsDeviceMotion。Clownfish_ 前缀目录和 renderingConfiguration
  // 文件只是深景开关两件套，旧版导出给每个分层包都加过，单独出现不能
  // 证明有陀螺仪（2026-12-24 哥哥导入多张无陀螺仪包全误显示深景定案）：
  // 拿它们当信号，无陀螺仪的分层包导入就被误判成深景/陀螺仪。
  let depthSignal = [floating, background, wallpaper].some(
    (b) => (b?.wallpaperParallaxGroups?.length ?? 0) > 0
  );
  if (!depthSignal) {
    const hasDepthLayer = (l: any): boolean =>
      !!l?.depthSettings || (l?.children || []).some(hasDepthLayer);
    depthSignal = [floating, background, wallpaper].some((b) => b?.root && hasDepthLayer(b.root));
  }
  if (!depthSignal) {
    try {
      const plistPath = paths.find((p) => p.toLowerCase().endsWith('wallpaper.plist'));
      const entry = plistPath ? zip.file(plistPath) : null;
      const raw = entry ? await entry.async('string') : '';
      // XML 清单要值是 true；二进制清单里出现这个键即算（普通模板没有这个键）。
      depthSignal = /<key>wantsDeviceMotion<\/key>\s*<true\/>/.test(raw)
        || (raw.includes('wantsDeviceMotion') && !raw.includes('<plist'));
    } catch { /* 清单读不到不挡导入 */ }
  }

  return {
    project: { width, height, geometryFlipped: geom },
    floating,
    background,
    wallpaper,
    depthSignal,
    originalBytes,
  };
}
