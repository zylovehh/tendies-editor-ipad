"use client";

import { useEffect, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useToast } from "@/hooks/use-toast";
import JSZip from "jszip";
import { ArrowLeft, Star, Youtube } from "lucide-react";
import { useEditor } from "./editor-context";
import { getProject } from "@/lib/storage";
import { isDuoCanvas, checkLayersUnionCover } from "@/lib/editor/duo-cover";
import { exportVariantsFor, buildVariantDoc, copyTemplateIntoOutput, exportWallpaperFolderName, exportCaFolderName, variantDef } from "@/lib/dual-size-export";
import { applyIssuanceMark } from "@/lib/issuance-mark";
import type { VariantId } from "@/lib/dual-size-export";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Checkbox } from "@/components/ui/checkbox";
import { getSupabaseBrowserClient } from "@/lib/supabase";
import { SubmitWallpaperDialog } from "@/app/wallpapers/SubmitWallpaperDialog";

type ExportLicense = "win97";

async function loadLicenseText(license: ExportLicense): Promise<string | null> {
  // 只留咱们的许可：原创发行声明。
  return "本壁纸为原创作品，带发行标记。未经授权，请勿破解、AI 解密或提取、二次修改、传播或转售。";
}

export function ExportDialog() {
  const { doc, flushPersist, cleanupAssets } = useEditor();
  const { toast } = useToast();
  const supabase = getSupabaseBrowserClient();

  const [exportOpen, setExportOpen] = useState(false);
  const [exportingTendies, setExportingTendies] = useState(false);
  const [exportView, setExportView] = useState<"select" | "success">("select");
  const [exportFilename, setExportFilename] = useState("");
  const [exportLicense, setExportLicense] = useState<ExportLicense>("win97");
  // 导出模式：原样直通（默认，导入时存了原包就用原包打标导出，场景数据一字不动）
  // / 编辑导出（按当前编辑器图层重建）。没有原包时只有编辑导出可选。
  const [exportMode, setExportMode] = useState<"passthrough" | "edit">("edit");
  const [hasOriginal, setHasOriginal] = useState(false);
  // 导出前检查（D）：Duo 画布盖不住十字时先弹的提醒文案；null 表示没提醒。
  const [duoWarn, setDuoWarn] = useState<string | null>(null);
  const [duoPendingPlaintext, setDuoPendingPlaintext] = useState(false);
  const [isSubmitDialogOpen, setIsSubmitDialogOpen] = useState(false);
  const [username, setUsername] = useState<string>("");
  const [displayName, setDisplayName] = useState<string>("");
  const [isSignedIn, setIsSignedIn] = useState(false);

  // 导出尺寸手动勾选：这次会打的几套（填了图的那几套，手机那套永远在）。
  const allVariants = useMemo(
    () => (doc ? exportVariantsFor(doc as any) : []),
    [doc],
  );
  // 勾选的尺寸 id；默认全勾上（跟以前全打的行为一样）。
  const [selectedVariantIds, setSelectedVariantIds] = useState<VariantId[]>([]);
  // 打开对话框时重置为全选；编辑时 doc 变化不重置，避免把用户刚取消的勾选又勾回去。
  useEffect(() => {
    if (exportOpen) {
      setSelectedVariantIds(allVariants.map((v) => v.id));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [exportOpen]);
  // 勾选/取消勾选一套；至少留一套，不让全取消。
  const toggleVariant = (id: VariantId) => {
    setSelectedVariantIds((prev) => {
      if (prev.includes(id)) {
        if (prev.length <= 1) return prev;
        return prev.filter((x) => x !== id);
      }
      return [...prev, id];
    });
  };

  const starMessage = useMemo(() => {
    const messages = [
      "给仓库点个星，让我开心一整天，\n你的支持就是最大的帮助！🌟",
      "一颗星就能照亮前路，\n支持我写的这些代码！🚀",
      "别走开，点颗星吧，\n有了你，这个项目才能留下来！💪",
      "点星别犹豫，\n你会让我开心一整天！💫",
      "给仓库点星，一起来吧，\n这对我来说意义很大！🤝",
    ];
    return messages[Math.floor(Math.random() * messages.length)];
  }, [exportView]);

  useEffect(() => {
    if (exportOpen && doc?.meta.name) {
      setExportFilename(doc.meta.name);
    }
  }, [exportOpen, doc?.meta.name]);

  // 打开对话框时查一下项目里有没有导入时存下的原包（original.tendies）：
  // 有就默认原样直通，没有就只有编辑导出可选。
  useEffect(() => {
    if (!exportOpen || !doc) return;
    let cancelled = false;
    (async () => {
      try {
        const { nsLoadBytesIfExists } = await import("@/lib/native-storage");
        const buf = await nsLoadBytesIfExists(doc.meta.id, "original.tendies");
        if (cancelled) return;
        const ok = !!buf && buf.byteLength > 0;
        setHasOriginal(ok);
        setExportMode(ok ? "passthrough" : "edit");
      } catch {
        if (!cancelled) {
          setHasOriginal(false);
          setExportMode("edit");
        }
      }
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [exportOpen, doc?.meta.id]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const isMod = e.metaKey || e.ctrlKey;
      if (!isMod) return;
      const key = e.key.toLowerCase();
      if (key === "e") {
        e.preventDefault();
        setExportView("select");
        setExportOpen(true);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  useEffect(() => {
    let mounted = true;
    async function loadUser() {
      try {
        const { data } = await supabase.auth.getUser();
        const user = data.user;
        if (!user) {
          if (mounted) setIsSignedIn(false);
          return;
        }

        if (mounted) setIsSignedIn(true);

        const meta: any = user.user_metadata || {};
        const name = meta.full_name || meta.name || meta.username || user.email || "";
        if (mounted) setDisplayName(name as string);

        const { data: profile } = await supabase
          .from("profiles")
          .select("username")
          .eq("id", user.id)
          .maybeSingle();
        if (mounted && profile?.username) setUsername(profile.username as string);
      } catch { }
    }
    loadUser();
    return () => {
      mounted = false;
    };
  }, [supabase]);

  const tryNativeExport = async (blob: Blob, filename: string): Promise<boolean> => {
    try {
      const w = window as any;
      const handler = w.webkit?.messageHandlers?.tendiesExport;
      if (!handler) return false;
      // 流式发包：一次只读一块、转 base64、发出去，内存只留一块。
      // 以前是整包 arrayBuffer + 二进制串 + base64 全在内存里（约 4 倍包体积），
      // 包一大手机直接把网页进程杀了，一点导出就没、连报错都来不及弹。
      // 每块 150000 字节（3 的倍数）→ base64 正好 200000 字符，跟原来一个
      // chunk 的大小一样，原生桥收块拼回去的协议一个字不动。
      const BYTE_CHUNK = 150000;
      const id = `exp-${Date.now()}`;
      handler.postMessage({ id, type: "start", filename });
      const total = Math.max(1, Math.ceil(blob.size / BYTE_CHUNK));
      const C = 0x8000;
      for (let i = 0; i < total; i++) {
        const slice = blob.slice(i * BYTE_CHUNK, (i + 1) * BYTE_CHUNK);
        const buf = await slice.arrayBuffer();
        const bytes = new Uint8Array(buf);
        let bin = "";
        for (let j = 0; j < bytes.length; j += C) {
          bin += String.fromCharCode.apply(null, Array.from(bytes.subarray(j, j + C)) as any);
        }
        const data = btoa(bin);
        handler.postMessage({ id, type: "chunk", filename, index: i, total, isLast: i === total - 1, data });
      }
      return true;
    } catch { return false; }
  };

  const downloadBlob = (blob: Blob, filename: string) => {
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    // WKWebView 的下载委托是异步读 blob，立即 revoke 会把包撤掉导致导出无文件；延后 60 秒再撤
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  };


  // 导出用：某一份文档引用的共享文件名（图片、发射器图片、视频帧），按画布分开算，导出的 .ca 里只放该画布用到的文件。
  const referencedFilenamesForDoc = (layers: any[]): Set<string> => {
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
  };

  // 导出用：读一个共享图片/帧文件字节；共享里没有时再试旧版按画布分文件夹的位置。
  const readExportAsset = async (projectId: string, projectName: string, filename: string): Promise<ArrayBuffer | null> => {
    try {
      const { nsLoadBytesIfExists } = await import("@/lib/native-storage");
      const buf = await nsLoadBytesIfExists(projectId, `assets/${filename}`);
      if (buf) return buf;
    } catch { /* 共享读不到时走旧路径 */ }
    try {
      const { getFile } = await import("@/lib/storage");
      for (const caFolder of ["Floating.ca", "Background.ca", "Wallpaper.ca"]) {
        const rec = await getFile(projectId, `${projectName}.ca/${caFolder}/assets/${filename}`).catch(() => undefined);
        if (rec?.data instanceof ArrayBuffer) return rec.data;
        if (rec?.type === "text" && typeof rec.data === "string") return new TextEncoder().encode(rec.data).buffer as ArrayBuffer;
      }
    } catch { /* ignore */ }
    return null;
  };

  // 导出用：从内存图层现场生成某一画布的 CAML 三件套 + 该画布用到的图片字节。
  // docOverride 传了就用它（双尺寸导出时 iPad 那套是缩放后的文档），不传就用当前内存文档。
  const buildExportCa = async (key: "background" | "floating" | "wallpaper", docOverride?: any): Promise<{ mainCaml: string; indexXml: string; assetManifest: string; assets: Array<{ filename: string; data: ArrayBuffer }> }> => {
    const { buildCaText } = await import("@/lib/export-ca");
    const useDoc = docOverride ?? doc;
    const caDoc = (useDoc as any).docs[key];
    const { mainCaml, indexXml, assetManifest } = buildCaText((useDoc as any).meta, key, caDoc);
    const assets: Array<{ filename: string; data: ArrayBuffer }> = [];
    const missing: string[] = [];
    for (const fn of referencedFilenamesForDoc(caDoc.layers || [])) {
      const buf = await readExportAsset((useDoc as any).meta.id, (useDoc as any).meta.name, fn);
      if (buf) assets.push({ filename: fn, data: buf }); else missing.push(fn);
    }
    const optional = new Set<string>();
    const collectOptional = (list: any[]) => { for (const l of list || []) { if (l.depthSource) optional.add(String(l.depthSource).split("/").pop() as string); if (l.depthMap) optional.add(String(l.depthMap).split("/").pop() as string); if (Array.isArray(l.children)) collectOptional(l.children); } };
    collectOptional(caDoc.layers || []);
    const fatal = missing.filter((fn) => !optional.has(fn));
    if (fatal.length) throw new Error(`导出缺图片文件：${fatal.join("、")}，重新导入后再导出`);
    return { mainCaml, indexXml, assetManifest, assets };
  };

  // .tendies 导出：模板结构不变，里面的 .ca 内容从内存图层现场生成，图片从共享 assets/ 取。
  // plaintext 为 true 时导出明文包（跳过 WALLIVE1 加密）；默认还是加密导出。
  const exportTendies = async (downloadNameOverride?: string, plaintext = false): Promise<boolean> => {
    try {
      setExportingTendies(true);
      if (!doc) return false;
      try {
        await flushPersist();
        await cleanupAssets();
      } catch { }
      const proj = await getProject(doc.meta.id);
      const baseName =
        (downloadNameOverride && downloadNameOverride.trim()) ||
        proj?.name ||
        doc.meta.name ||
        "Project";
      const nameSafeRaw = baseName.replace(/[^a-z0-9\-_]+/gi, "-");
      const nameSafe = /[a-z0-9]/i.test(nameSafeRaw) ? nameSafeRaw : "Custom";
      // 下载文件名保留中文，只洗路径非法字符（包内标识仍用 nameSafe）。
      const fileName = baseName.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, "-").replace(/^[-.\s]+|[-.\s]+$/g, "") || "wallpaper";

      // 原样直通：直接用导入时的原包打标导出，场景数据一字不动。
      if (exportMode === "passthrough" && hasOriginal) {
        try {
          const { buildPassthroughTendiesBlob } = await import("@/lib/export-project-tendies");
          const blob = await buildPassthroughTendiesBlob(doc.meta.id, { plaintext });
          if (blob) {
            if (!(await tryNativeExport(blob, `${fileName}.tendies`))) return false;
            toast({
              title: "导出成功",
              description: plaintext
                ? `明文 Tendies 文件 "${nameSafe}.tendies" 已下载（原样直通，未加密）。`
                : `Tendies 文件 "${nameSafe}.tendies" 已下载（原样直通）。`,
            });
            return true;
          }
          // 原包拿不到了（老项目/存储丢失）→ 回退重建链路并提示。
          toast({ title: "原包已丢失", description: "找不到导入时的原始包，这次已改用编辑导出。" });
        } catch (e) {
          console.warn("Passthrough export failed, falling back to rebuild", e);
          toast({ title: "原包导出失败", description: "原样直通没走通，这次已改用编辑导出。" });
        }
      }

      const { gyroDepthExportDoc } = await import("@/lib/project-json");
      // 深景/陀螺仪导单文件陀螺仪格式（照目录蜘蛛侠真机能动的包）：
      // BACKGROUND/FLOATING 合并进 wallpaper 文档、gyro 模板 versions/0、
      // ParameterizedCA + wantsDeviceMotion、style 里视差表驱动倾斜，
      // 近景在 FLOATING 盖时钟。分层 LayeredAnimation 系统不喂陀螺仪
      // （build70 深景包与哥特分层无视差，真机倾斜不动，2026-12-23 实证）。
      const { doc: exportDoc, isGyro } = gyroDepthExportDoc(doc) as { doc: any; isGyro: boolean };

      // 本次导出要出的几套尺寸：只填一套图时就是画布本身那套（老行为）；
      // 哪套填了图就多出那套（多尺寸导出，见 lib/dual-size-export）。
      // 手动勾选：只打对话框里勾选的那几套，不勾的不打进包。
      const variants = exportVariantsFor(exportDoc as any, selectedVariantIds);
      const sizeSuffix = variants[0].suffix;
      // 每套的文档：图层按画布比例缩过去，填了那套图片的图层换用那套的图。
      // 手机那套也要缩（Duo 画布 466×678 → 390×844），不然手机版 Background/Floating
      // 还是 Duo 尺寸、跟文件夹后缀对不上；手机那套不换图，仍用手机那张。
      // 单套时直接用原文档（老行为，不动）。
      const variantDocs = new Map<string, any>();
      if (variants.length > 1) {
        for (const v of variants) variantDocs.set(v.suffix, buildVariantDoc(exportDoc as any, v));
      }

      // 每次导出生成唯一身份：新描述符 UUID + 1000–9999 随机四位数编号（排除 7400）。
      // 旧导出全写死 7400/WWDC 2022，系统会拿内置 WWDC 2022 顶掉自定义图层。
      const exportUuid = crypto.randomUUID().toUpperCase();
      let exportNumber = 7400;
      while (exportNumber === 7400) {
        exportNumber = 1000 + Math.floor(Math.random() * 9000);
      }
      const rawFamily = nameSafe.replace(/[^a-z0-9]/gi, "");
      // 家族名带 WWDC 痕迹会让壁纸匣把单文件包判旧格式弹转换（转换丢视差），
      // 随机编号（≠7400）+ 非 WWDC 家族名 + 随机描述符 UUID 三样齐才不弹。
      const exportFamily = !rawFamily || /^(wwdc_?2022|wwdc22)$/i.test(rawFamily) ? "Custom" : rawFamily;

      const templateEndpoint = isGyro
        ? "/templates/gyro-tendies.zip"
        : "/templates/tendies.zip";
      const templateResponse = await fetch(templateEndpoint, {
        method: "GET",
        headers: {
          Accept: "application/zip",
        },
        signal: AbortSignal.timeout(30000),
      });

      if (!templateResponse.ok) {
        throw new Error(
          `Failed to fetch tendies template: ${templateResponse.status} ${templateResponse.statusText}`
        );
      }

      const templateArrayBuffer = await templateResponse.arrayBuffer();

      if (templateArrayBuffer.byteLength === 0) {
        throw new Error("Error with length of tendies file");
      }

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
        const built = await buildExportCa("wallpaper", exportDoc);
        outputZip.file(`${caFolderPath}/main.caml`, built.mainCaml);
        outputZip.file(`${caFolderPath}/index.xml`, built.indexXml);
        outputZip.file(`${caFolderPath}/assetManifest.caml`, built.assetManifest);
        for (const a of built.assets) outputZip.file(`${caFolderPath}/assets/${a.filename}`, a.data);
      } else {
        const caKeys = ["background", "floating"] as const;
        for (const key of caKeys) {
          for (const variant of variants) {
            const variantDoc = variantDocs.get(variant.suffix) ?? exportDoc;
            const caFolderPath =
              key === "floating"
                ? `descriptors/${exportUuid}/versions/1/contents/${exportWallpaperFolderName(exportNumber, exportFamily, variant.suffix)}/${exportCaFolderName(exportNumber, exportFamily, "Floating", variant.suffix)}`
                : `descriptors/${exportUuid}/versions/1/contents/${exportWallpaperFolderName(exportNumber, exportFamily, variant.suffix)}/${exportCaFolderName(exportNumber, exportFamily, "Background", variant.suffix)}`;
            const built = await buildExportCa(key, variantDoc);
            outputZip.file(`${caFolderPath}/main.caml`, built.mainCaml);
            outputZip.file(`${caFolderPath}/index.xml`, built.indexXml);
            outputZip.file(`${caFolderPath}/assetManifest.caml`, built.assetManifest);
            for (const a of built.assets) outputZip.file(`${caFolderPath}/assets/${a.filename}`, a.data);
          }
        }
      }

      const licenseText = await loadLicenseText(exportLicense);
      if (licenseText) {
        outputZip.file("descriptors/LICENSE.txt", licenseText);
      }

      // 深景 PNG 先压（清全透明处的颜色），再打发行标记，标记不会被压掉。
      const { buildDepthTendiesBlob, compressDepthPngs } = await import("@/lib/depth-engine/depth-export");
      await compressDepthPngs(outputZip);

      // 原创发行标记：编辑器导出的都算原创，PNG 写文字块 + 包内登记编号（投稿不走这里）。
      await applyIssuanceMark(outputZip, baseName);

      // 导出收尾：按本次身份重写清单；普通分层包不加深景两件套（无陀螺仪不声明），真陀螺仪走单文件。
      const finalZipBlob = await buildDepthTendiesBlob(outputZip, sizeSuffix, {
        identifier: exportNumber,
        name: nameSafe,
        family: exportFamily,
      });
      // 明文导出：跳过 WALLIVE1 加密，直接把 zip 交原生桥下载；默认导出还是加密的。
      let finalBlob: Blob = finalZipBlob;
      if (!plaintext) {
        const { encryptWallive1 } = await import("@/lib/ca/wallive1");
        finalBlob = await encryptWallive1(finalZipBlob);
      }
      if (!(await tryNativeExport(finalBlob, `${fileName}.tendies`))) return false;

      toast({
        title: "导出成功",
        description: plaintext
          ? `明文 Tendies 文件 "${nameSafe}.tendies" 已下载（未加密）。`
          : `Tendies 文件 "${nameSafe}.tendies" 已下载。`,
      });
      return true;
    } catch (e) {
      console.error("Tendies export failed", e);
      toast({
        title: "导出失败",
        description: e instanceof Error ? e.message : "Tendies 文件导出失败，请再试一次。",
        variant: "destructive",
      });
      return false;
    } finally {
      setExportingTendies(false);
    }
  };

  // 导出前检查（D）：Duo 画布项目导出 .tendies 之前，先算一遍背景+漂浮两份画布里
  // 所有可见图层合起来盖不盖得住十字；有地方盖不住就先弹提醒，让用户选返回修改还是坚持导出。
  // 只拦 .tendies 两路，.ca 不动（项目互换格式，没有露黑边问题）；其他画布不打扰。
  const runTendiesExport = async (base: string, plaintext: boolean) => {
    const ok = await exportTendies(base, plaintext);
    if (ok) setExportView("success");
  };

  const requestTendiesExport = async (base: string, plaintext: boolean) => {
    if (!doc) return;
    // 原样直通不动图层，Duo 露黑边检查不适用，直接导。
    if (exportMode === "passthrough" && hasOriginal) {
      await runTendiesExport(base, plaintext);
      return;
    }
    const canvasW = (doc as any).meta?.width || 390;
    const canvasH = (doc as any).meta?.height || 844;
    const isGyro = ((doc as any).meta?.gyroEnabled ?? false) || !!(doc as any).docs?.wallpaper?.wallpaperParallaxGroups?.length;
    if (isDuoCanvas(canvasW, canvasH) && !isGyro) {
      const yUp = ((doc as any).meta?.geometryFlipped ?? 0) === 0;
      const layers = [
        ...((doc as any).docs?.background?.layers || []),
        ...((doc as any).docs?.floating?.layers || []),
      ];
      const check = checkLayersUnionCover(layers, canvasW, canvasH, yUp);
      if (!check.covered) {
        setDuoPendingPlaintext(plaintext);
        setDuoWarn(check.exposed.join("、"));
        return;
      }
    }
    await runTendiesExport(base, plaintext);
  };

  return (
    <div>
      <Button
        variant="secondary"
        disabled={!doc}
        onClick={() => {
          setExportView("select");
          setExportOpen(true);
        }}
        className="caplay-plain-btn h-8 sm:h-10 px-2 sm:px-4 no-compact"
      >
        导出
      </Button>
      <Dialog
        open={exportOpen}
        onOpenChange={(v) => {
          setExportOpen(v);
          if (!v) {
            setExportView("select");
            setDuoWarn(null);
          }
        }}
      >
        {/* 导出对话框：高度锁到视口内（留 2rem 边距），超了在框内滚，标题和按钮永远在视口里；
          矮屏下（高 ≤500px）收紧内边距和间距，932×430 里能整版塞下不用滚，844×390 滚一小截就到按钮
          （2026-12-09 手机横屏反馈，跟视频弹窗同一个毛病）。只改这个弹窗，不动共享 Dialog。 */}
        <DialogContent className="caplay-glass caplay-export-dialog sm:max-w-md p-4 max-h-[calc(100vh-2rem)] overflow-y-auto [@media(max-height:500px)]:gap-2 [@media(max-height:500px)]:p-4">
          <DialogHeader
            className={`${exportView === "success"
                ? "flex items-center justify-start py-1"
                : "py-2"
              }`}
          >
            {exportView === "success" ? (
              <Button
                variant="ghost"
                className="h-8 w-auto px-2 gap-1 self-start"
                onClick={() => setExportView("select")}
              >
                <ArrowLeft className="h-4 w-4" /> 返回
              </Button>
            ) : (
              <>
                <DialogTitle>导出</DialogTitle>
                <DialogDescription>
                  选择文件名、格式和授权，然后导出你的项目。
                </DialogDescription>
              </>
            )}
          </DialogHeader>
          <div className="relative overflow-hidden">
            <div
              className="flex w-[200%] transition-transform duration-300 ease-out"
              style={{
                transform:
                  exportView === "select" ? "translateX(0%)" : "translateX(-50%)",
              }}
            >
              <div
                className={`w-1/2 px-0 ${exportView === "success" ? "h-0 overflow-hidden" : ""
                  }`}
              >
                <div className="space-y-4 [@media(max-height:500px)]:space-y-2">
                  <div className="space-y-1">
                    <Label htmlFor="export-filename">文件名</Label>
                    <Input
                      id="export-filename"
                      value={exportFilename}
                      onChange={(e) => setExportFilename(e.target.value)}
                      placeholder={doc?.meta.name || "Project"}
                    />
                  </div>
                  <div className="space-y-1">
                    <p className="text-xs text-muted-foreground mt-1">
                      导出包带原创发行标记和版权声明。
                    </p>
                  </div>
                  {/* 导出模式：导入时存了原包的项目才出现。默认原样直通，
                    场景数据一字不动；明确选编辑导出才走重建链路。 */}
                  {hasOriginal && (
                    <div className="space-y-1">
                      <Label htmlFor="export-mode">导出模式</Label>
                      <Select
                        value={exportMode}
                        onValueChange={(value) =>
                          setExportMode(value as "passthrough" | "edit")
                        }
                      >
                        <SelectTrigger className="w-full" id="export-mode">
                          <SelectValue placeholder="选择导出模式" />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="passthrough">原样直通（推荐）</SelectItem>
                          <SelectItem value="edit">编辑导出</SelectItem>
                        </SelectContent>
                      </Select>
                      <p className="text-xs text-muted-foreground mt-1">
                        {exportMode === "passthrough"
                          ? "直接用导入时的原始包打标导出，场景数据一字不动，编辑器没还原的层也在。"
                          : "按当前编辑器里的图层重建导出；原包里有而编辑器没还原的部分会丢。"}
                      </p>
                    </div>
                  )}
                  <div className="space-y-1">
                    <Label htmlFor="export-license">许可</Label>
                    <Select
                      value={exportLicense}
                      onValueChange={(value) =>
                        setExportLicense(value as ExportLicense)
                      }
                    >
                      <SelectTrigger className="w-full" id="export-license">
                        <SelectValue placeholder="选择授权协议" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="win97">原创发行声明</SelectItem>
                      </SelectContent>
                    </Select>
                    {/* 矮屏下藏起这行许可说明，省两行高度，让按钮在横屏里露出来；许可名还在下拉框里看得到 */}
                    <p className="text-xs text-muted-foreground mt-1 [@media(max-height:500px)]:hidden">
                      本壁纸为原创作品，带发行标记。未经授权，请勿破解、AI 解密或提取、二次修改、传播或转售。
                    </p>
                  </div>
                  {/* 导出尺寸手动勾选：只在编辑导出且不止一套时出现（原样直通不动图层，没有尺寸可挑）；
                    只列会打的套，没填图的空套不列。默认全勾上（跟以前全打一样），不勾的不打进包。 */}
                  {exportMode === "edit" && allVariants.length > 1 && (
                    <div className="space-y-1">
                      <Label>导出尺寸</Label>
                      <div className="space-y-2 rounded-md border px-3 py-2">
                        {allVariants.map((v) => {
                          const def = variantDef(v.id);
                          const checked = selectedVariantIds.includes(v.id);
                          const isLastChecked = checked && selectedVariantIds.length <= 1;
                          return (
                            <div key={v.id} className="flex items-center gap-2">
                              <Checkbox
                                id={`export-variant-${v.id}`}
                                checked={checked}
                                disabled={isLastChecked}
                                onCheckedChange={() => toggleVariant(v.id)}
                              />
                              <label
                                htmlFor={`export-variant-${v.id}`}
                                className="text-sm cursor-pointer select-none"
                              >
                                {def.label} {v.width}×{v.height}
                              </label>
                            </div>
                          );
                        })}
                      </div>
                      <p className="text-xs text-muted-foreground mt-1">
                        只导出勾选的尺寸，不勾的不打进包。
                      </p>
                    </div>
                  )}
                  <div className="space-y-2 pt-2">
                      <p className="text-xs text-muted-foreground leading-snug">
                        导出即表示你确认你创建了这张壁纸里的全部内容或已获得使用许可。
                      </p>
                    {duoWarn && (
                      <div
                        className="rounded-md border border-amber-300 bg-amber-50 dark:border-amber-800 dark:bg-amber-950 px-3 py-2 space-y-2"
                        data-duo-export-warn
                      >
                        <p className="text-xs leading-snug text-amber-800 dark:text-amber-200">
                          导出前检查：{duoWarn}会露黑边。现在导出的话，那几处就是黑的。
                        </p>
                        <div className="flex gap-2">
                          <Button
                            type="button"
                            variant="outline"
                            className="flex-1"
                            onClick={() => setDuoWarn(null)}
                          >
                            返回修改
                          </Button>
                          <Button
                            type="button"
                            className="flex-1"
                            data-duo-export-force
                            onClick={async () => {
                              if (!doc) return;
                              const base =
                                exportFilename.trim() || doc.meta.name || "Project";
                              setDuoWarn(null);
                              await runTendiesExport(base, duoPendingPlaintext);
                            }}
                          >
                            坚持导出
                          </Button>
                        </div>
                      </div>
                    )}
                    <Button
                      className="w-full"
                      disabled={
                        !doc || exportingTendies
                      }
                      onClick={async () => {
                        if (!doc) return;
                        const base =
                          exportFilename.trim() || doc.meta.name || "Project";
                        await requestTendiesExport(base, false);
                      }}
                    >
                      {exportingTendies ? "正在导出 Tendies…" : "导出 Tendies"}
                    </Button>
                    <>
                        <Button
                          variant="outline"
                          className="w-full"
                          disabled={
                            !doc || exportingTendies
                          }
                          onClick={async () => {
                            if (!doc) return;
                                const base =
                              exportFilename.trim() || doc.meta.name || "Project";
                            await requestTendiesExport(base, true);
                          }}
                        >
                          {exportingTendies
                            ? "正在导出 Tendies…"
                            : "导出明文包（不加密）"}
                        </Button>
                    </>
                  </div>
                </div>
              </div>
              <div
                className={`w-1/2 px-0 ${exportView === "select" ? "h-0 overflow-hidden" : ""
                  }`}
              >
                <div className="pt-0 pb-4 flex flex-col items-center text-center gap-2.5">
                  <div className="text-2xl font-semibold">
                    感谢使用壁纸坊！
                  </div>
                  <div className="text-sm text-muted-foreground">
                    接下来做什么？
                  </div>
                  <div className="w-full max-w-md text-left space-y-3 text-sm sm:text-base">
                    <div className="flex gap-3 border rounded-md px-4 py-3">
                      <div className="font-medium">1.</div>
                      <div className="space-y-1">
                        <div className="font-medium">看视频</div>
                        <div>看视频了解如何使用。</div>
                        <a
                          href="https://www.youtube.com/watch?v=nSBQIwAaAEc"
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-2 rounded-md border px-3 py-1.5 text-xs hover:bg-muted"
                        >
                          <Youtube className="h-4 w-4" />
                          观看视频
                        </a>
                      </div>
                    </div>
                    <div className="flex gap-3 border rounded-md px-4 py-3">
                      <div className="font-medium">2.</div>
                      <div className="space-y-1">
                        <div className="font-medium">测试你的壁纸</div>
                        <div>把壁纸应用到设备上测试一下。</div>
                      </div>
                    </div>
                    <div className="flex gap-3 border rounded-md px-4 py-3">
                      <div className="font-medium">3.</div>
                      <div className="space-y-1">
                        <div className="font-medium">展示你的作品（可选）</div>
                        <div>想展示作品的话可以提交壁纸。</div>
                        <button
                          type="button"
                          onClick={() => setIsSubmitDialogOpen(true)}
                          className="inline-flex items-center gap-2 rounded-md border px-3 py-1.5 text-xs hover:bg-muted"
                        >
                          提交壁纸
                        </button>
                      </div>
                    </div>
                  </div>
                  <div className="flex flex-col sm:flex-row gap-2 pt-2">
                    <a
                      href="https://github.com/zylovehh/tendies-editor-ipad"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center justify-center gap-2 rounded-md border px-3 py-2 text-sm hover:bg-muted"
                    >
                      <Star className="h-4 w-4" />
                      给仓库点星
                    </a>
                    <Button
                      variant="default"
                      className="text-sm"
                      onClick={() => setExportOpen(false)}
                    >
                      完成
                    </Button>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </DialogContent>
      </Dialog>
      <SubmitWallpaperDialog
        open={isSubmitDialogOpen}
        onOpenChange={setIsSubmitDialogOpen}
        username={username || displayName || "Anonymous"}
        isSignedIn={isSignedIn}
      />
    </div>
  );
}
