// 工程内一键压缩图层素材：点一下把整个工程的图片/帧图全套优化，
// 压缩的是工程素材本身，导出自然变小，导出流程不动。
//
// 画质优先（宁可少压也不出色块糊边）：
// - JPEG 一律高质量 0.92；已经压得不错的 JPEG 不重压，只缩超宽的。
// - 透明图保真彩透明 PNG，绝不做 256 色量化（皮肤会出色块）。
// - 缩宽不低于显示需要：目标宽 = max(画布像素宽, 图层显示宽×倍率)，
//   多尺寸图按那套尺寸的像素宽算；只缩不放大。
// - 压完不变小就不替换，原图原样留着。
//
// 全套动作：帧图/背景图缩到显示宽重压、完全重复的素材合并引用
// （只存一份，图层改指同一份，帧数不变）、无透明 PNG 转高质量 JPEG
// 并同步改引用、透明层缩屏幕宽保真彩、删没人引用的孤儿文件和垃圾文件。
// 深景原图/深度图不动（深度图是数据，转格式会把深度值弄坏）。
import { nsList, nsLoadBytesIfExists, nsSave, nsDelete } from "@/lib/native-storage";
import { VARIANTS } from "@/lib/dual-size-export";

export interface CompressResult {
  beforeBytes: number;
  afterBytes: number;
  fileCount: number;
  mergedCount: number;
  convertedCount: number;
  resizedCount: number;
  junkCount: number;
  missingCount: number;
}

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`;
  return `${(n / 1024 / 1024).toFixed(2)} MB`;
}

const JPEG_QUALITY = 0.92;
const JUNK_NAMES = new Set([".ds_store", "thumbs.db", "desktop.ini", ".appledouble"]);

function basename(p: string): string {
  return (p || "").split("/").pop() || "";
}
function extOf(name: string): string {
  const i = name.lastIndexOf(".");
  return i >= 0 ? name.slice(i).toLowerCase() : "";
}
function stemOf(name: string): string {
  const i = name.lastIndexOf(".");
  return i >= 0 ? name.slice(0, i) : name;
}

// 画布像素倍率：手机 3 倍、iPad 2 倍（跟导出尺寸后缀同一套口径）。
function canvasScale(w: number, h: number): number {
  if (w === 964 && h === 678) return 3; // Duo 内屏
  return w >= 700 ? 2 : 3;
}
function variantPixelWidth(id: string): number {
  const v = VARIANTS.find((x) => x.id === id);
  if (!v) return 0;
  return v.width * canvasScale(v.width, v.height);
}

interface RefInfo {
  targetW: number; // 0 = 不缩宽
  protectedFile: boolean;
}

// 收集全部图层引用的素材和各自的显示需要宽。
function collectRefs(doc: any): Map<string, RefInfo> {
  const refs = new Map<string, RefInfo>();
  const canvasW = doc?.meta?.width || 390;
  const canvasH = doc?.meta?.height || 844;
  const scale = canvasScale(canvasW, canvasH);
  const canvasPixelW = Math.round(canvasW * scale);
  const add = (name: string, targetW: number, protectedFile = false) => {
    const n = basename(name);
    if (!n) return;
    const prev = refs.get(n);
    if (!prev) refs.set(n, { targetW, protectedFile });
    else {
      prev.targetW = Math.max(prev.targetW, targetW);
      prev.protectedFile = prev.protectedFile || protectedFile;
    }
  };
  // 图层显示需要宽：图层本身比画布大（视差层）按图层算，小图层按屏幕宽保底，
  // 以后放大图层也不糊。图层缩放倍率也算进去。
  const layerTarget = (l: any) => {
    const w = (l?.size?.w || canvasW) * Math.max(1, l?.scaleX || l?.scale || 1);
    return Math.ceil(Math.max(canvasPixelW, w * scale));
  };
  const walk = (list: any[]) => {
    for (const l of list || []) {
      if (l.type === "image") {
        if (l.src) add(l.src, layerTarget(l));
        if (l.ipadSrc) add(l.ipadSrc, Math.max(variantPixelWidth("ipadPortrait"), layerTarget(l)));
        if (l.variantSrc && typeof l.variantSrc === "object") {
          for (const [k, v] of Object.entries(l.variantSrc)) {
            if (typeof v === "string") add(v, Math.max(variantPixelWidth(k), layerTarget(l)));
          }
        }
      }
      if (l.type === "video") {
        const files = frameFilesOf(l);
        for (const f of files) add(f, layerTarget(l));
      }
      if (l.type === "emitter" && Array.isArray(l.emitterCells)) {
        // 粒子图不缩宽（放大看会糊），只去重/转格式。
        for (const c of l.emitterCells) if (c.src) add(c.src, 0);
      }
      if (l.depthSource) add(l.depthSource, 0, true);
      if (l.depthMap) add(l.depthMap, 0, true);
      if (Array.isArray(l.children)) walk(l.children);
    }
  };
  walk(doc?.docs?.background?.layers || []);
  walk(doc?.docs?.floating?.layers || []);
  walk(doc?.docs?.wallpaper?.layers || []);
  return refs;
}

// 视频图层的帧文件清单：有显式清单（压缩合并过重复帧）用清单，
// 没有就按前缀+序号+后缀拼（老行为）。
export function frameFilesOf(l: any): string[] {
  const count = Math.max(0, Math.floor(l?.frameCount || 0));
  if (Array.isArray(l?.frameFiles) && l.frameFiles.length === count && count > 0) {
    return l.frameFiles.map((f: any) => basename(String(f)));
  }
  const prefix = l?.framePrefix ?? `${l?.id}_frame_`;
  let ext = l?.frameExtension || ".jpg";
  if (!ext.startsWith(".")) ext = `.${ext}`;
  const out: string[] = [];
  for (let i = 0; i < count; i++) out.push(`${prefix}${i}${ext}`);
  return out;
}

// PNG 有没有透明通道：看 IHDR 颜色类型和 tRNS 块，没有就是肯定不透明。
function pngHasAlphaChannel(bytes: Uint8Array): boolean {
  if (bytes.length < 33) return true;
  const colorType = bytes[25];
  if (colorType === 4 || colorType === 6) return true;
  // 调色板/灰度/真彩带 tRNS 也有透明，扫一下块头。
  let off = 8;
  while (off + 12 <= bytes.length) {
    const len = (bytes[off] << 24) | (bytes[off + 1] << 16) | (bytes[off + 2] << 8) | bytes[off + 3];
    const type = String.fromCharCode(bytes[off + 4], bytes[off + 5], bytes[off + 6], bytes[off + 7]);
    if (type === "tRNS") return true;
    if (type === "IDAT" || type === "IEND") break;
    off += 12 + len;
  }
  return false;
}

// 全图逐条扫描有没有真透明像素（分条画，不占整图内存）。
// 误判透明为不透明会转 JPEG 丢透明，所以必须全扫，不能抽样。
function bitmapHasTransparency(bmp: ImageBitmap): boolean {
  const stripH = 128;
  const canvas = document.createElement("canvas");
  canvas.width = bmp.width;
  canvas.height = Math.min(stripH, bmp.height);
  const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
  for (let y = 0; y < bmp.height; y += stripH) {
    const h = Math.min(stripH, bmp.height - y);
    canvas.height = h;
    ctx.clearRect(0, 0, canvas.width, h);
    ctx.drawImage(bmp, 0, y, bmp.width, h, 0, 0, bmp.width, h);
    const data = ctx.getImageData(0, 0, canvas.width, h).data;
    for (let i = 3; i < data.length; i += 4) {
      if (data[i] < 255) return true;
    }
  }
  return false;
}

async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", bytes as BufferSource);
  return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

interface Candidate {
  data: Uint8Array;
  newExt: string | null; // null = 不改名
  resized: boolean;
  width: number;
  height: number;
}

// 对一张图试压：返回更小的结果，压不动/不变小返回 null（留原图）。
async function tryCompressImage(
  name: string,
  bytes: Uint8Array,
  targetW: number,
): Promise<Candidate | null> {
  const ext = extOf(name);
  if (![".png", ".jpg", ".jpeg", ".bmp"].includes(ext)) return null;
  let bmp: ImageBitmap;
  try {
    bmp = await createImageBitmap(new Blob([bytes as BlobPart]));
  } catch {
    return null;
  }
  try {
    const needResize = targetW > 0 && bmp.width > targetW;
    const outW = needResize ? targetW : bmp.width;
    const outH = needResize ? Math.max(1, Math.round((bmp.height * targetW) / bmp.width)) : bmp.height;

    let outType: "image/jpeg" | "image/png";
    let newExt: string | null = null;
    if (ext === ".jpg" || ext === ".jpeg") {
      // JPEG 已经压得不错就不重压（重压只会掉画质），超宽才缩了重压；
      // 每像素字节数特别高（接近无损存的）才试着重压，且只在变小时替换。
      const bytesPerPixel = bytes.length / Math.max(1, bmp.width * bmp.height);
      if (!needResize && bytesPerPixel < 0.4) return null;
      outType = "image/jpeg";
    } else {
      // PNG/BMP：先确认真不透明才转 JPEG，有一点透明都保 PNG 真彩。
      let transparent = false;
      if (ext === ".png" && !pngHasAlphaChannel(bytes)) transparent = false;
      else transparent = bitmapHasTransparency(bmp);
      if (transparent) {
        outType = "image/png";
        if (ext === ".bmp") newExt = ".png";
        // 不缩宽时只靠清掉全透明处的颜色变小，试了不变小就留原图。
      } else {
        outType = "image/jpeg";
        newExt = ".jpg";
      }
    }

    const canvas = document.createElement("canvas");
    canvas.width = outW;
    canvas.height = outH;
    const ctx = canvas.getContext("2d", { willReadFrequently: outType === "image/png" })!;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    if (outType === "image/jpeg") {
      // 不透明图转 JPEG 不需要底色，但画布默认透明黑，边缘半透明像素
      // （已确认无透明时不存在）以防万一垫白不如垫黑看得出来——这里图已确认不透明，直接画。
      ctx.drawImage(bmp, 0, 0, outW, outH);
    } else {
      ctx.drawImage(bmp, 0, 0, outW, outH);
      // 清掉全透明处残留的颜色：看不见，但 PNG 存着占地方。真彩透明不变。
      const img = ctx.getImageData(0, 0, outW, outH);
      let cleared = false;
      for (let i = 0; i < img.data.length; i += 4) {
        if (img.data[i + 3] === 0 && (img.data[i] || img.data[i + 1] || img.data[i + 2])) {
          img.data[i] = 0; img.data[i + 1] = 0; img.data[i + 2] = 0;
          cleared = true;
        }
      }
      if (cleared) ctx.putImageData(img, 0, 0);
      if (!needResize && !cleared && ext === ".png") return null;
    }
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, outType, outType === "image/jpeg" ? JPEG_QUALITY : undefined),
    );
    if (!blob || blob.size >= bytes.length) return null;
    return {
      data: new Uint8Array(await blob.arrayBuffer()),
      newExt,
      resized: needResize,
      width: outW,
      height: outH,
    };
  } finally {
    bmp.close?.();
  }
}

// 压缩整个工程素材。只写新文件、算好新文档和待删清单，不删旧文件、
// 不改传入的 doc：调用方先把新文档存盘，再删待删清单，中途失败旧引用还在。
export async function compressProjectAssets(
  doc: any,
  projectId: string,
  onProgress?: (done: number, total: number) => void,
): Promise<{ newDoc: any; result: CompressResult; obsoletePaths: string[] }> {
  const refs = collectRefs(doc);
  const allFiles = await nsList(projectId);
  const assetNames = allFiles
    .filter((f) => f.startsWith("assets/") && !f.slice("assets/".length).includes("/"))
    .map((f) => f.slice("assets/".length));
  const junkPaths = allFiles.filter((f) => {
    const base = basename(f).toLowerCase();
    return JUNK_NAMES.has(base) || f.includes("__MACOSX/");
  });
  const orphanNames = assetNames.filter((n) => !refs.has(n) && !JUNK_NAMES.has(n.toLowerCase()));

  const result: CompressResult = {
    beforeBytes: 0, afterBytes: 0, fileCount: refs.size,
    mergedCount: 0, convertedCount: 0, resizedCount: 0,
    junkCount: 0, missingCount: 0,
  };
  const obsolete = new Set<string>();
  const renameMap = new Map<string, string>(); // 旧名 -> 最终名
  const finalDims = new Map<string, { w: number; h: number }>();
  const hashToFinal = new Map<string, string>();
  const finalNames = new Set<string>();

  // 孤儿和垃圾只量体积，删的动作等新文档存盘后由调用方做。
  for (const name of orphanNames) {
    const buf = await nsLoadBytesIfExists(projectId, `assets/${name}`).catch(() => null);
    result.beforeBytes += buf?.byteLength || 0;
    obsolete.add(`assets/${name}`);
    result.junkCount++;
  }
  for (const path of junkPaths) {
    if (path.startsWith("assets/") && orphanNames.includes(basename(path))) continue;
    const buf = await nsLoadBytesIfExists(projectId, path).catch(() => null);
    result.beforeBytes += buf?.byteLength || 0;
    obsolete.add(path);
    result.junkCount++;
  }

  const names = Array.from(refs.keys()).sort((a, b) =>
    a.localeCompare(b, undefined, { numeric: true }),
  );
  let done = 0;
  for (const name of names) {
    done++;
    onProgress?.(done, names.length);
    const info = refs.get(name)!;
    const buf = await nsLoadBytesIfExists(projectId, `assets/${name}`).catch(() => null);
    if (!buf) {
      // 引用了但文件不在：原样留引用，不假装修好，导出时照旧报错提醒。
      result.missingCount++;
      renameMap.set(name, name);
      finalNames.add(name);
      continue;
    }
    const bytes = new Uint8Array(buf);
    result.beforeBytes += bytes.length;

    if (info.protectedFile) {
      renameMap.set(name, name);
      finalNames.add(name);
      result.afterBytes += bytes.length;
      continue;
    }

    // 完全重复的素材只存一份：后面的改指第一份，帧数和引用数不变。
    const hash = await sha256Hex(bytes);
    const kept = hashToFinal.get(hash);
    if (kept) {
      renameMap.set(name, kept);
      obsolete.add(`assets/${name}`);
      result.mergedCount++;
      continue;
    }

    let finalName = name;
    let finalSize = bytes.length;
    const cand = await tryCompressImage(name, bytes, info.targetW).catch(() => null);
    if (cand) {
      if (cand.newExt) {
        let candidateName = stemOf(name) + cand.newExt;
        // 改名不能撞上别的图层正在用的文件；撞了加后缀，引用同步改。
        let n = 1;
        while (candidateName !== name && refs.has(candidateName)) {
          candidateName = `${stemOf(name)}-c${n}${cand.newExt}`;
          n++;
        }
        finalName = candidateName;
      }
      await nsSave(projectId, `assets/${finalName}`, cand.data.buffer as ArrayBuffer, { verify: false });
      finalSize = cand.data.length;
      finalDims.set(finalName, { w: cand.width, h: cand.height });
      if (cand.newExt) result.convertedCount++;
      if (cand.resized) result.resizedCount++;
      if (finalName !== name) obsolete.add(`assets/${name}`);
    }
    renameMap.set(name, finalName);
    finalNames.add(finalName);
    hashToFinal.set(hash, finalName);
    result.afterBytes += finalSize;
  }

  // 待删清单里不能有最终还在用的文件（改名复用了孤儿文件名等情况）。
  for (const p of Array.from(obsolete)) {
    if (p.startsWith("assets/") && finalNames.has(p.slice("assets/".length))) obsolete.delete(p);
  }

  // 新文档：全部引用改指最终文件；视频帧有改名/合并就写显式帧清单，
  // 帧数一帧不减，导出和预览按清单找帧。
  const newDoc = structuredClone(doc);
  const mapName = (v: string) => {
    const base = basename(v);
    const final = renameMap.get(base);
    if (!final || final === base) return v;
    return v.includes("/") ? v.slice(0, v.length - base.length) + final : final;
  };
  const fixContentsScale = (l: any, file: string) => {
    const dims = finalDims.get(basename(file));
    if (dims && l?.size?.w > 0 && l.contentsScale !== undefined) {
      l.contentsScale = Math.round((dims.w / l.size.w) * 1000) / 1000;
    }
  };
  const walk = (list: any[]) => {
    for (const l of list || []) {
      if (l.type === "image") {
        if (l.src) { l.src = mapName(l.src); fixContentsScale(l, l.src); }
        if (l.ipadSrc) l.ipadSrc = mapName(l.ipadSrc);
        if (l.variantSrc && typeof l.variantSrc === "object") {
          for (const k of Object.keys(l.variantSrc)) {
            if (typeof l.variantSrc[k] === "string") l.variantSrc[k] = mapName(l.variantSrc[k]);
          }
        }
      }
      if (l.type === "video") {
        const before = frameFilesOf(l);
        const after = before.map((f) => renameMap.get(f) || f);
        if (after.some((f, i) => f !== before[i])) {
          l.frameFiles = after;
          const exts = new Set(after.map(extOf));
          if (exts.size === 1) l.frameExtension = after[0] ? extOf(after[0]) : l.frameExtension;
        }
        if (after[0]) fixContentsScale(l, after[0]);
      }
      if (l.type === "emitter" && Array.isArray(l.emitterCells)) {
        for (const c of l.emitterCells) if (c.src) c.src = mapName(c.src);
      }
      if (Array.isArray(l.children)) walk(l.children);
    }
  };
  walk(newDoc?.docs?.background?.layers || []);
  walk(newDoc?.docs?.floating?.layers || []);
  walk(newDoc?.docs?.wallpaper?.layers || []);

  return { newDoc, result, obsoletePaths: Array.from(obsolete) };
}

export async function deleteObsoletePaths(projectId: string, paths: string[]): Promise<void> {
  for (const p of paths) {
    try { await nsDelete(projectId, p); } catch { /* 删不掉留着，下次清理再删 */ }
  }
}
