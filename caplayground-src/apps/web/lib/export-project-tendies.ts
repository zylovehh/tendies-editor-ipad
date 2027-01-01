// 本机项目导出 .tendies：给列表页“用壁纸匣打开”和“下载”用。
// 产包流程跟编辑器里导出对话框是同一套（模板 → 现场生成 CAML → 深景两件套 → 加密），
// 区别只是文档来源：这里不依赖编辑器内存，直接从本机存储读 project.json；
// 还没进过编辑器的项目没有 project.json，就按空项目导（只含模板内容，仍是真包）。
// 默认加密导出（只有咱们的安装器能打开）；plaintext 为 true 时导出明文包。
import JSZip from "jszip";
import { getProject, getFile } from "@/lib/storage";
import { nsLoadBytesIfExists, nsLoadTextIfExists } from "@/lib/native-storage";
import { jsonToProjectDoc, emptyProjectJsonDoc, gyroDepthExportDoc } from "@/lib/project-json";
import type { ProjectJson } from "@/lib/project-json";
import { buildCaText } from "@/lib/export-ca";
import { buildDepthTendiesBlob, compressDepthPngs } from "@/lib/depth-engine/depth-export";
import { encryptWallive1 } from "@/lib/ca/wallive1";
import { exportVariantsFor, buildVariantDoc, copyTemplateIntoOutput, exportWallpaperFolderName, exportCaFolderName } from "@/lib/dual-size-export";
import { applyIssuanceMark } from "@/lib/issuance-mark";

// 导出用：某一份文档引用的共享文件名（图片、发射器图片、视频帧），按画布分开算，导出的 .ca 里只放该画布用到的文件。
function referencedFilenamesForDoc(layers: any[]): Set<string> {
  const out = new Set<string>();
  const walk = (list: any[]) => {
    for (const l of list) {
      if (l.type === "image" && l.src) {
        const n = String(l.src).split("/").pop();
        if (n) out.add(n);
      }
      if (l.type === "video") {
        const count = Math.max(0, Math.floor(l.frameCount || 0));
        // 前缀可能是空串（有的帧就叫 0.jpg、1.jpg…），空串是合法前缀，别用 || 吞掉。
        if (Array.isArray(l.frameFiles) && l.frameFiles.length === count && count > 0) {
          for (const f of l.frameFiles) out.add(String(f).split("/").pop() as string);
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
            const n = String(c.src).split("/").pop();
            if (n) out.add(n);
          }
        }
      }
      // 深景原图/深度图随包：导回编辑器能按原参数重新生成。
      if (l.depthSource) { const n = String(l.depthSource).split("/").pop(); if (n) out.add(n); }
      if (l.depthMap) { const n = String(l.depthMap).split("/").pop(); if (n) out.add(n); }
      if (Array.isArray(l.children)) walk(l.children);
    }
  };
  walk(layers);
  return out;
}

// 导出用：读一个共享图片/帧文件字节；共享里没有时再试旧版按画布分文件夹的位置。
async function readExportAsset(projectId: string, projectName: string, filename: string): Promise<ArrayBuffer | null> {
  try {
    const buf = await nsLoadBytesIfExists(projectId, `assets/${filename}`);
    if (buf) return buf;
  } catch { /* 共享读不到时走旧路径 */ }
  try {
    for (const caFolder of ["Floating.ca", "Background.ca", "Wallpaper.ca"]) {
      const rec = await getFile(projectId, `${projectName}.ca/${caFolder}/assets/${filename}`).catch(() => undefined);
      if (rec?.data instanceof ArrayBuffer) return rec.data;
      if (rec?.type === "text" && typeof rec.data === "string") return new TextEncoder().encode(rec.data).buffer as ArrayBuffer;
    }
  } catch { /* ignore */ }
  return null;
}

// 从本机存储读项目文档：有 project.json 就解析，没有就按空项目来（不报错、不现编图层）。
async function loadProjectDoc(projectId: string) {
  const proj = await getProject(projectId);
  if (!proj) throw new Error("找不到这个项目");
  const meta = {
    id: proj.id,
    name: proj.name,
    width: proj.width,
    height: proj.height,
    background: "#e5e7eb",
    geometryFlipped: 0 as 0 | 1,
    gyroEnabled: proj.gyroEnabled ?? false,
  };
  const text = await nsLoadTextIfExists(projectId, "project.json");
  if (text !== null) {
    return jsonToProjectDoc(JSON.parse(text), meta as any);
  }
  const fresh: ProjectJson = {
    version: 1,
    meta: meta as any,
    activeCA: meta.gyroEnabled ? "wallpaper" : "floating",
    docs: {
      background: emptyProjectJsonDoc(),
      floating: emptyProjectJsonDoc(),
      wallpaper: emptyProjectJsonDoc(),
    },
  };
  return jsonToProjectDoc(fresh, meta as any);
}

// 导出用：从项目文档现场生成某一画布的 CAML 三件套 + 该画布用到的图片字节。
async function buildExportCa(
  doc: Awaited<ReturnType<typeof loadProjectDoc>>,
  key: "background" | "floating" | "wallpaper"
): Promise<{ mainCaml: string; indexXml: string; assetManifest: string; assets: Array<{ filename: string; data: ArrayBuffer }> }> {
  const caDoc = (doc as any).docs[key];
  const { mainCaml, indexXml, assetManifest } = buildCaText((doc as any).meta, key, caDoc);
  const assets: Array<{ filename: string; data: ArrayBuffer }> = [];
  const missing: string[] = [];
  for (const fn of referencedFilenamesForDoc(caDoc.layers || [])) {
    const buf = await readExportAsset((doc as any).meta.id, (doc as any).meta.name, fn);
    if (buf) assets.push({ filename: fn, data: buf }); else missing.push(fn);
  }
  // 深景原图/深度图缺了不拦导出（旧包没带时救回来的项目照样能导），其余图片缺了拦下。
  const optional = new Set<string>();
  const collectOptional = (list: any[]) => { for (const l of list || []) { if (l.depthSource) optional.add(String(l.depthSource).split("/").pop() as string); if (l.depthMap) optional.add(String(l.depthMap).split("/").pop() as string); if (Array.isArray(l.children)) collectOptional(l.children); } };
  collectOptional(caDoc.layers || []);
  const fatal = missing.filter((fn) => !optional.has(fn));
  if (fatal.length) throw new Error(`导出缺图片文件：${fatal.join("、")}，重新导入后再导出`);
  return { mainCaml, indexXml, assetManifest, assets };
}

// 原样直通导出：读回导入时存下的原包字节（original.tendies），只做打标和 UUID 换新，
// 场景数据一字不动。原包丢失（老项目、导入时没存下）返回 null，调用方回退重建链路。
export async function buildPassthroughTendiesBlob(
  projectId: string,
  opts?: { plaintext?: boolean }
): Promise<Blob | null> {
  const originalBytes = await nsLoadBytesIfExists(projectId, "original.tendies");
  if (!originalBytes || originalBytes.byteLength === 0) return null;
  const { maybeDecryptWallive1, encryptWallive1 } = await import("@/lib/ca/wallive1");
  const decrypted = await maybeDecryptWallive1(new Blob([originalBytes]));
  const plainBytes = new Uint8Array(await decrypted.arrayBuffer());
  const proj = await getProject(projectId);
  const baseName = proj?.name || "Wallpaper";
  const { buildPassthroughZipBytes } = await import("@/lib/passthrough-export");
  const outBytes = await buildPassthroughZipBytes(plainBytes, baseName);
  const blob = new Blob([outBytes as unknown as BlobPart], { type: "application/zip" });
  if (opts?.plaintext) return blob;
  return encryptWallive1(blob);
}

// 把一个本机项目导成 .tendies 包（Blob）。默认加密，明文导出传 { plaintext: true }。
// 默认先试原样直通（导入时存了原包就用原包打标导出，场景数据一字不动）；
// 没有原包（老项目）或明确传 editMode: true 才走下面的重建链路。
export async function buildProjectTendiesBlob(
  projectId: string,
  opts?: { plaintext?: boolean; editMode?: boolean }
): Promise<Blob> {
  if (!opts?.editMode) {
    try {
      const passthrough = await buildPassthroughTendiesBlob(projectId, opts);
      if (passthrough) return passthrough;
    } catch (e) {
      // 直通失败（原包损坏等）回退重建链路，别让导出直接挂掉。
      console.warn("直通导出失败，回退重建链路", e);
    }
  }
  const loadedDoc = await loadProjectDoc(projectId);
  // 深景/陀螺仪导单文件陀螺仪格式（见 ExportDialog 同处说明）：
  // 合并 BACKGROUND/FLOATING 到 wallpaper 文档、gyro 模板、视差表驱动倾斜。
  const { doc, isGyro } = gyroDepthExportDoc(loadedDoc) as { doc: any; isGyro: boolean };
  const proj = await getProject(projectId);
  const baseName = proj?.name || doc.meta.name || "Project";
  const nameSafeRaw = baseName.replace(/[^a-z0-9\-_]+/gi, "-");
  const nameSafe = /[a-z0-9]/i.test(nameSafeRaw) ? nameSafeRaw : "Custom";

  // 本次导出要出的几套尺寸：只填一套图时就是画布本身那套（老行为）；
  // 哪套填了图就多出那套（多尺寸导出，见 lib/dual-size-export）。
  const variants = exportVariantsFor(doc as any);
  const sizeSuffix = variants[0].suffix;
  // 每套的文档：图层按画布比例缩过去，填了那套图片的图层换用那套的图；
  // 手机那套也要缩（Duo 画布 466×678 → 390×844），不然手机版 Background/Floating
  // 还是 Duo 尺寸、跟文件夹后缀对不上；手机那套不换图，仍用手机那张。
  // 单套时直接用原文档（老行为，不动）。
  const variantDocs = new Map<string, any>();
  if (variants.length > 1) {
    for (const v of variants) variantDocs.set(v.suffix, buildVariantDoc(doc as any, v));
  }

  // 每次导出生成唯一身份：新描述符 UUID + 1000–9999 随机四位数编号（排除 7400）。
  // 旧导出全写死 7400/WWDC 2022，系统会拿内置 WWDC 2022 顶掉自定义图层。
  const exportUuid = crypto.randomUUID().toUpperCase();
  let exportNumber = 7400;
  while (exportNumber === 7400) {
    exportNumber = 1000 + Math.floor(Math.random() * 9000);
  }
  const rawFamily = nameSafe.replace(/[^a-z0-9]/gi, "");
  // 家族名带 WWDC 痕迹会让壁纸匣把单文件包判旧格式弹转换（转换丢视差）。
  const exportFamily = !rawFamily || /^(wwdc_?2022|wwdc22)$/i.test(rawFamily) ? "Custom" : rawFamily;

  const templateEndpoint = isGyro ? "/templates/gyro-tendies.zip" : "/templates/tendies.zip";
  const templateResponse = await fetch(templateEndpoint, {
    method: "GET",
    headers: { Accept: "application/zip" },
    signal: AbortSignal.timeout(30000),
  });
  if (!templateResponse.ok) {
    throw new Error(`导出模板拉不到: ${templateResponse.status} ${templateResponse.statusText}`);
  }
  const templateArrayBuffer = await templateResponse.arrayBuffer();
  if (templateArrayBuffer.byteLength === 0) {
    throw new Error("导出模板是空的");
  }

  // 导出前自检：包里不许有写空的值（undefined/NaN），有就报错不导出，
  // 免得预览正常、真机人物消失（哥哥 2026-12-12 定）。
  const checkCaml = (caml: string) => {
    if (/value="(undefined|NaN)"/.test(caml)) {
      throw new Error("导出自检没过：有数值写空了，已拦下没导出");
    }
    return caml;
  };

  const templateZip = new JSZip();
  await templateZip.loadAsync(templateArrayBuffer);
  const outputZip = new JSZip();

  // 模板拷贝：带尺寸后缀的路径按每套各出一份（双尺寸就两份），其余文件只出一份。
  await copyTemplateIntoOutput(templateZip, outputZip, {
    exportUuid,
    exportNumber,
    exportFamily,
    nameSafe,
    isGyro,
    variants,
  });

  if (isGyro) {
    const caFolderPath =
      `descriptors/${exportUuid}/versions/0/contents/${exportWallpaperFolderName(exportNumber, exportFamily, sizeSuffix)}/wallpaper.ca`;
    const built = await buildExportCa(doc, "wallpaper");
    outputZip.file(`${caFolderPath}/main.caml`, checkCaml(built.mainCaml));
    outputZip.file(`${caFolderPath}/index.xml`, built.indexXml);
    outputZip.file(`${caFolderPath}/assetManifest.caml`, built.assetManifest);
    for (const a of built.assets) outputZip.file(`${caFolderPath}/assets/${a.filename}`, a.data);
  } else {
    const caKeys = ["background", "floating"] as const;
    for (const key of caKeys) {
      for (const variant of variants) {
        const variantDoc = variantDocs.get(variant.suffix) ?? doc;
        const caFolderPath =
          key === "floating"
            ? `descriptors/${exportUuid}/versions/1/contents/${exportWallpaperFolderName(exportNumber, exportFamily, variant.suffix)}/${exportCaFolderName(exportNumber, exportFamily, "Floating", variant.suffix)}`
            : `descriptors/${exportUuid}/versions/1/contents/${exportWallpaperFolderName(exportNumber, exportFamily, variant.suffix)}/${exportCaFolderName(exportNumber, exportFamily, "Background", variant.suffix)}`;
        const built = await buildExportCa(variantDoc as any, key);
        outputZip.file(`${caFolderPath}/main.caml`, checkCaml(built.mainCaml));
        outputZip.file(`${caFolderPath}/index.xml`, built.indexXml);
        outputZip.file(`${caFolderPath}/assetManifest.caml`, built.assetManifest);
        for (const a of built.assets) outputZip.file(`${caFolderPath}/assets/${a.filename}`, a.data);
      }
    }
  }

  // 深景 PNG 先压（清全透明处的颜色），再打发行标记。
  await compressDepthPngs(outputZip);

  // 原创发行标记：编辑器导出的都算原创，PNG 写文字块 + 包内登记编号（投稿不走这里）。
  await applyIssuanceMark(outputZip, baseName);

  // 导出收尾：按本次身份重写清单；普通分层包不加深景两件套（无陀螺仪不声明），真陀螺仪走单文件。
  const finalZipBlob = await buildDepthTendiesBlob(outputZip, sizeSuffix, {
    identifier: exportNumber,
    name: nameSafe,
    family: exportFamily,
  });
  // 明文导出：跳过加密那步，直接返回 zip；默认导出还是加密的。
  if (opts?.plaintext) return finalZipBlob;
  return encryptWallive1(finalZipBlob);
}
