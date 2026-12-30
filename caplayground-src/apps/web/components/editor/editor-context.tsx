"use client";

import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import type { AnyLayer, CAProject, CAStateTransitions, ImageLayer, LayerBase, ShapeLayer, TextLayer, VideoLayer, GyroParallaxDictionary, EmitterLayer, TransformLayer, ReplicatorLayer, LiquidGlassLayer } from "@/lib/ca/types";
import { getProject } from "@/lib/storage";
import { nsSave, nsSaveVerified, nsLoadTextIfExists, nsLoadBytesIfExists, nsDelete } from "@/lib/native-storage";
import { projectDocToJson, jsonToProjectDoc, collectSharedAssetFilenames, PROJECT_JSON_PATH, emptyProjectJsonDoc } from "@/lib/project-json";
import { loadLegacyProjectJson } from "@/lib/legacy-load";
import {
  genId,
  findById,
  cloneLayerDeep,
  updateInTree,
  removeFromTree,
  insertInTree,
  deleteInTree,
  containsId,
  insertIntoSelected,
  insertIntoNamedGroup,
  getNextLayerName,
} from "@/lib/editor/layer-utils";
import { sanitizeFilename, uniqueAssetFilename, dataURLToBlob, normalize, uploadSharedAssets, collectReferencedAssets, type CAView, convertSvgToPngIfNeeded } from "@/lib/editor/file-utils";
import { extractVideoFrames, extractGifFrames, MAX_LOOP_FRAMES } from "@/lib/video-frames";
import { buildSyncVideoChildren, buildFrameLoopChildren, syncVideoFrameZValues, DEFAULT_SYNC_STATE_FRAME_MODE, MAX_FRAME_LOOP_FRAMES, FRAME_LOOP_MAX_FPS } from "@/lib/video-sync";
import { CAEmitterCell } from "./emitter/emitter";
import { assetCache } from "@/hooks/use-asset-url";
import { toast } from "@/hooks/use-toast";
import { isDuoCanvas, checkSingleLayerCover, describeSingleLayerCover } from "@/lib/editor/duo-cover";
import { VARIANTS, type VariantId, buildScaledExportDoc } from "@/lib/dual-size-export";
import { switchDocOrientation, orientationOf, type Orientation } from "@/lib/orientation-layout";
import { computeAbsoluteLTFor, getParentAbsContextFor, cssToPosition } from "./canvas-preview/utils/coordinates";
import { applyInstantFade, INSTANT_FADE_STATE_OPACITY, instantFadeTimelineOverrides, instantFadeTransitionsFor } from "@/lib/ca/instantFade";
import { bloomTransitionsFor } from "@/lib/bloom";
import { applyEffectProgress, effectOverridesFor, effectProgressDuration, effectProgressOn, effectProgressTransitionsFor } from "@/lib/effects/progress";
import { getEffectScheme } from "@/lib/effects/registry";
import { findTimelineHolder, hasJumpAnimation, jumpDragSettings, jumpSettingsOf, planJumpChange, type JumpSettings } from "@/lib/jump";
import { idleStateOf, idleWrapperIdFor, isIdleWrapper, planIdleChange } from "@/lib/idle";

type CADoc = {
  layers: AnyLayer[];
  selectedId?: string | null;
  states: string[];
  stateOverrides?: Record<string, Array<{ targetId: string; keyPath: string; value: string | number }>>;
  activeState?: 'Base State' | 'Locked' | 'Unlock' | 'Sleep' | 'Locked Light' | 'Unlock Light' | 'Sleep Light' | 'Locked Dark' | 'Unlock Dark' | 'Sleep Dark';
  appearanceSplit?: boolean;
  appearanceMode?: 'light' | 'dark';
  wallpaperParallaxGroups?: GyroParallaxDictionary[];
  camlHeaderComments?: string;
  // 状态切换动画（LKStateTransition）：预览/录屏按它播解锁过渡，
  // 导出时按状态覆盖重新生成（见 lib/export-ca.ts），两边须一致。
  stateTransitions?: CAStateTransitions;
};

export type ProjectDocument = {
  meta: Pick<CAProject, "id" | "name" | "width" | "height" | "background" | "geometryFlipped" | "dualOrientation" | "activeOrientation"> & { gyroEnabled?: boolean };
  activeCA: 'background' | 'floating' | 'wallpaper';
  docs: {
    background: CADoc;
    floating: CADoc;
    wallpaper: CADoc;
  };
};

export type EditorContextValue = {
  projectId: string;
  doc: ProjectDocument | null;
  setDoc: React.Dispatch<React.SetStateAction<ProjectDocument | null>>;
  activeCA: 'background' | 'floating' | 'wallpaper';
  setActiveCA: (v: 'background' | 'floating' | 'wallpaper') => void;
  savingStatus: 'idle' | 'saving' | 'saved' | 'error';
  loadError: string | null;
  lastSavedAt?: number;
  flushPersist: () => Promise<void>;
  lastSaveError: string | null;
  cleanupAssets: () => Promise<void>;
  addTextLayer: () => void;
  addImageLayer: (src?: string) => void;
  addImageLayerFromFile: (file: File, explicitCa?: 'background' | 'floating' | 'wallpaper', targetGroup?: 'BACKGROUND' | 'FLOATING') => Promise<void>;
  addImageLayerFromBlob: (blob: Blob, filename?: string) => Promise<void>;
  replaceImageForLayer: (layerId: string, file: File) => Promise<void>;
  addEmitterCellImage: (layerId: string, file: File) => Promise<void>;
  replaceEmitterCellImage: (layerId: string, cellIndex: number, file: File) => Promise<void>;
  addShapeLayer: (shape?: ShapeLayer["shape"]) => void;
  addGradientLayer: () => void;
  addVideoLayerFromFile: (file: File) => Promise<void>;
  addVideoLayer: (videoLayer: Partial<VideoLayer>, width: number, height: number, frameAssets: Array<{ dataURL: string; filename: string }>) => void;
  // 已有单视频图层一键转帧图层（和导入时自动抽帧同一套）。
  convertVideoToFrameLayers: (layerId: string) => void;
  // 一键开花：选中树图图层后可用；没选就传文件进来（先导入再开花）。
  // 跑完切到浮动画布，浮动/背景两份文档一起换成开花结构。
  runOneClickBloom: (source?: { layerId: string } | { file: File }) => Promise<void>;
  bloomRunning: boolean;
  bloomStatus: string | null;
  // 人物变形：浮动画布里多选两张透明 PNG（先选锁屏 A、后选解锁 B），按方案生成变形。
  // 效果是方案制的（lib/morph/schemes/，默认切块版 'tiles'）；跑完切到浮动画布，
  // 浮动文档换成变形结构（背景不动，用户自己后期加）。
  runMorph: (layerIds?: [string, string], effectId?: string) => Promise<void>;


  // 静止浮动（动画页里编辑，变形之后也能改）：给选中图层加/改/删上下或左右循环动。
  // 统一包一层外壳挂浮动动画（lib/idle.ts），图层本身的位置/跳跃/时间轴不动。
  // transient=true 时不记历史（滑杆拖动中间值）。
  setLayerIdleMotion: (layerId: string, motion: "none" | "vertical" | "horizontal", amplitude?: number, durationSeconds?: number, lockedFloat?: boolean, homeFloat?: boolean, opts?: { transient?: boolean }) => void;
  // 跳跃动画（图层面板顶栏按钮）：选个图层点一下加上，跟上滑进度
  // 蹲蓄力、蹦、落地回弹；已经有跳跃的再点一次去掉。
  toggleJumpAnimation: () => void;
  // 改跳跃参数（检查器动画页滑杆）：没跳跃就按参数加上，有就按新参数
  // 重生成关键帧。transient=true 时不记历史（滑杆拖动中间值），
  // 拖动第一下记一次，撤销能回到拖之前。
  setJumpSettings: (patch: Partial<JumpSettings>, opts?: { transient?: boolean }) => void;
  // 手动拖跳跃图层：锁屏/休眠拖定起点（落点绝对位置不动），解锁拖定
  // 落点（起点不动）。dx/dy 是模型坐标拖动量。处理了返回 true，
  // 没跳跃/基础状态返回 false，调用方走普通拖动（整跳一起挪）。
  dragJumpLayer: (id: string, dx: number, dy: number) => boolean;
  // 变形时间（动画页里编辑，变形之后也能改）：解锁/回锁总时长改切换动画，
  // 解体结束/合体结束按比例缩放 A/B 块的 scrub 窗口（时间轴总长固定 2 秒）。
  setMorphTiming: (opts: { unlockSeconds?: number; relockSeconds?: number; dissolveEndSeconds?: number; assembleEndSeconds?: number }) => void;
  morphRunning: boolean;
  morphStatus: string | null;
  // 一键深景：选一张图片图层点深景，按远近切层挂陀螺仪；滑杆重生成走同一入口带参数。
  runDepthScene: (settings?: any) => Promise<void>;
  // 涂抹指定深景区域：拿原图给涂抹页显示（生成后才有），应用走 runDepthScene 带 depthMask。
  loadDepthMaskSource: () => Promise<{ url: string; mask?: any } | null>;
  depthRunning: boolean;
  depthStatus: string | null;
  // 特效：检查器里加到浮动画布上（比如雨滴），方案制（lib/effects/schemes/，默认雨滴 'rain'）。
  // 锁屏/桌面开关各管一个态：锁屏 -> Locked/Sleep，桌面 -> Unlock；默认两个都开。
  // 两个开关都关 = 特效拿掉，和主开关关掉一样。
  applyEffect: (effectId: string, opts?: { locked?: boolean; home?: boolean; progress?: boolean }) => Promise<void>;
  removeEffect: (effectId: string) => void;
  setEffectStates: (effectId: string, opts: { locked: boolean; home: boolean; progress?: boolean }) => void;
  effectRunning: boolean;
  effectStatus: string | null;
  addEmitterLayer: () => void;
  addTransformLayer: () => void;
  addReplicatorLayer: () => void;
  addLiquidGlassLayer: () => void;
  removeEmitterCell: (layerId: string, index: number) => void;
  updateLayer: (id: string, patch: Partial<AnyLayer>) => void;
  updateLayerTransient: (id: string, patch: Partial<AnyLayer>) => void;
  // 一滑就透明的提交入口：图层本身（不透明度 scrub + 顶层补时间轴）
  // + 状态覆盖（Locked 0 / Unlock 2 / Sleep 0）+ 状态切换，一次写好。
  // 检查器“自定义”下拉框、透明时间滑块松开、输入框失焦、选回其他模式都走这里。
  setInstantFade: (id: string, on: boolean, seconds: number) => void;
  // 只改基础图层（不管当前切到哪个状态）：铺满十字、iPad 版图片这类“改图层本身”的操作走这里，
  // 不能走 updateLayer——切到 Locked/Unlock 状态时 updateLayer 会写进状态覆盖里，基础图层根本没变。
  updateLayerBase: (id: string, patch: Partial<AnyLayer>) => void;
  // 给图片图层填/换 iPad 版图片（双尺寸导出用）：文件存进共享 assets/，图层上只记文件名。
  setIpadImageForLayer: (layerId: string, file: File) => Promise<void>;
  // 多尺寸壁纸 v1：当前选中的尺寸（画布切换器）；编辑和预览都跟它走。
  activeVariant: VariantId;
  setActiveVariant: (v: VariantId) => void;
  // 当前尺寸的预览文档：原文档按画布比例缩过去、换上那套的图；只用来显示和预览，不保存。
  viewDoc: ProjectDocument | null;
  // 画布坐标 → 当前尺寸坐标的缩放（x 轴、y 轴各一个）：拖图层、填几何数值时用它换算。
  viewScale: { sx: number; sy: number; s: number; baseW: number; baseH: number; targetW: number; targetH: number };
  // 给图片图层填/换某套尺寸的图（文件存进共享 assets/，图层上只记文件名）。
  setVariantImageForLayer: (layerId: string, variantId: VariantId, file: File) => Promise<void>;
  removeVariantImageForLayer: (layerId: string, variantId: VariantId) => void;
  // 把手机那套的图层拷到当前这套当底子（只填还没填图的图层）。
  copyFromPhoneVariant: () => void;
  selectLayer: (id: string | null) => void;
  setCanvasSize: (width: number, height: number) => void;
  // 横竖屏同时编辑：切方向记当前摆放、套另一方向摆放，图层共享。
  activeOrientation: Orientation;
  switchOrientation: (dir: Orientation) => void;
  // 双击图层打开详情页的请求号（每次双击 +1）+ 发请求的方法，见 selectLayer 旁的注释
  openLayerDetailRequest: number;
  requestOpenLayerDetail: (id: string) => void;
  deleteLayer: (id: string) => void;
  copySelectedLayer: () => void;
  pasteFromClipboard: (payload?: any) => void;
  duplicateLayer: (id?: string) => void;
  moveLayer: (sourceId: string, beforeId: string | null, position?: 'before' | 'after' | 'into') => void;
  persist: () => void;
  undo: () => void;
  redo: () => void;
  setActiveState: (state: 'Base State' | 'Locked' | 'Unlock' | 'Sleep' | 'Locked Light' | 'Unlock Light' | 'Sleep Light' | 'Locked Dark' | 'Unlock Dark' | 'Sleep Dark') => void;
  updateStateOverride: (targetId: string, keyPath: 'position.x' | 'position.y' | 'bounds.size.width' | 'bounds.size.height' | 'transform.rotation.z' | 'transform.rotation.x' | 'transform.rotation.y' | 'opacity' | 'cornerRadius', value: number) => void;
  updateStateOverrideTransient: (targetId: string, keyPath: 'position.x' | 'position.y' | 'bounds.size.width' | 'bounds.size.height' | 'transform.rotation.z' | 'transform.rotation.x' | 'transform.rotation.y' | 'opacity' | 'cornerRadius', value: number) => void;
  updateBatchSpecificStateOverride: (
    targetIds: string[],
    keyPath: 'position.x' | 'position.y' | 'zPosition' | 'bounds.size.width' | 'bounds.size.height' | 'transform.rotation.z' | 'transform.rotation.x' | 'transform.rotation.y' | 'opacity' | 'cornerRadius',
    valuesByState: Partial<{
      [state in 'Base State' | 'Locked' | 'Unlock' | 'Sleep' | 'Locked Light' | 'Unlock Light' | 'Sleep Light' | 'Locked Dark' | 'Unlock Dark' | 'Sleep Dark']: number[];
    }>,
  ) => void;
  animatedLayers: AnyLayer[];
  setAnimatedLayers: React.Dispatch<React.SetStateAction<AnyLayer[]>>;
  hiddenLayerIds: Set<string>;
  toggleLayerVisibility: (id: string) => void;
};

const EditorContext = createContext<EditorContextValue | undefined>(undefined);

export function EditorProvider({
  projectId,
  initialMeta,
  children,
}: {
  projectId: string;
  initialMeta: Pick<CAProject, "id" | "name" | "width" | "height"> & { background?: string };
  children: React.ReactNode;
}) {
  const [doc, setDoc] = useState<ProjectDocument | null>(null);
  // 多尺寸壁纸 v1：当前选中的尺寸（画布切换器）；编辑和预览都跟它走。
  // 切尺寸只改这个状态，不动原文档、不重新缩放全套图层。
  const [activeVariant, setActiveVariant] = useState<VariantId>("phone");
  // 打开工程时默认显示它自己的尺寸：导入的 Duo 包（466×678）一打开
  // 就按 Duo 外屏铺满看，不用先在手机尺寸里看一条居中画面再手动切。
  // 只在文档第一次载入时对一次，之后手动切尺寸不受影响。
  const variantInitRef = useRef(false);
  useEffect(() => {
    if (!doc || variantInitRef.current) return;
    variantInitRef.current = true;
    const match = VARIANTS.find(
      (v) => Math.abs(v.width - doc.meta.width) <= 1 && Math.abs(v.height - doc.meta.height) <= 1,
    );
    if (match && match.id !== "phone") setActiveVariant(match.id);
  }, [doc]);
  // 画布坐标 → 当前尺寸坐标的缩放：和 viewDoc 的缩放同一套——等比一个因子
  // s=min(宽比,高比)、位置按画布中心挪。以前 sx/sy 各算各的（宽比和高比
  // 差很多时，比如 iPad 竖屏切横屏 sx=1.44、sy=0.69），几何数值和实际
  // 显示对不上，拖动/缩放写回时位置乱跳、尺寸越拖越小像被锁死。
  // 导入包的根画布不是编辑器尺寸时（根 440×956、方根套逻辑画布等），
  // 手机/Duo 外屏预览按真机做法铺满裁切显示，不按整根塞进画布留白边；
  // 编辑器自己建的项目画布就是某个尺寸，照常等比塞入，iPad 横竖屏
  // 预览也保持老行为（背景铺满、前景居中）。
  const coverCropView = useMemo(() => {
    if (!doc) return false;
    if (activeVariant !== "phone" && activeVariant !== "duoOuter") return false;
    return !VARIANTS.some(
      (v) => Math.abs(v.width - doc.meta.width) <= 1 && Math.abs(v.height - doc.meta.height) <= 1,
    );
  }, [doc, activeVariant]);
  const viewScale = useMemo(() => {
    const def = VARIANTS.find((v) => v.id === activeVariant) ?? VARIANTS[0];
    const baseW = doc?.meta.width || 390;
    const baseH = doc?.meta.height || 844;
    const s = coverCropView
      ? Math.max(def.width / baseW, def.height / baseH)
      : Math.min(def.width / baseW, def.height / baseH);
    return { sx: s, sy: s, s, baseW, baseH, targetW: def.width, targetH: def.height };
  }, [doc?.meta.width, doc?.meta.height, activeVariant, coverCropView]);
  // 当前尺寸的预览文档：原文档按画布比例缩过去、换上那套的图；
  // 只用来显示和预览，不保存（保存仍走原文档 doc）。
  const viewDoc = useMemo<ProjectDocument | null>(() => {
    if (!doc) return null;
    const def = VARIANTS.find((v) => v.id === activeVariant) ?? VARIANTS[0];
    if (activeVariant === "phone" && doc.meta.width === 390 && doc.meta.height === 844) return doc;
    const scaled = buildScaledExportDoc(doc as any, def.width, def.height, activeVariant, {
      fillFullBleed: true,
      coverCrop: coverCropView,
    });
    return { ...doc, meta: scaled.meta, docs: scaled.docs } as unknown as ProjectDocument;
  }, [doc, activeVariant, coverCropView]);
  const [savingStatus, setSavingStatus] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const [loadError, setLoadError] = useState<string | null>(null);
  const [lastSaveError, setLastSaveError] = useState<string | null>(null);
  const [lastSavedAt, setLastSavedAt] = useState<number | undefined>(undefined);
  const saveTimerRef = useRef<number | null>(null);
  const lastSavePromiseRef = useRef<Promise<void> | null>(null);
  const pastRef = useRef<ProjectDocument[]>([]);
  const futureRef = useRef<ProjectDocument[]>([]);
  const skipPersistRef = useRef(false);
  const clipboardRef = useRef<{
    type: 'layers';
    data: AnyLayer[];
    view: CAView;
    assets?: string[];
  } | null>(null);
  const lastAddRef = useRef<{ key: string; ts: number } | null>(null);

  const [animatedLayers, setAnimatedLayers] = useState<AnyLayer[]>([]);
  const [hiddenLayerIds, setHiddenLayerIds] = useState<Set<string>>(new Set());

  const currentKey = doc?.activeCA ?? 'floating';
  const currentDoc: CADoc | null = doc ? doc.docs[currentKey] : null;

  const pushHistory = useCallback((prev: ProjectDocument) => {
    pastRef.current.push(structuredClone(prev));
    futureRef.current = [];
  }, []);

  // 之前「导入方案」导过的变形方案文件，打开编辑器时自动恢复注册。
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const { restoreImportedSchemes } = await import("@/lib/morph");
        if (!cancelled) await restoreImportedSchemes();
      } catch { /* 恢复失败不拦编辑器启动，内置方案照常用 */ }
      try {
        const { restoreImportedEffects } = await import("@/lib/effects");
        if (!cancelled) await restoreImportedEffects();
      } catch { /* 恢复失败不拦编辑器启动，内置特效照常用 */ }
    })();
    return () => { cancelled = true; };
  }, []);

  // 加载只走 project.json：读到就有图层；读不到分三种情况，绝不生成空文档覆盖原文件。
  // 1) project.json 存在：直接解析设文档。2) 只有旧 .ca 文件：一次性迁移成 project.json + 共享图片再设文档。
  // 3) 两者都没有：全新项目，建空文档并立即保存 project.json，保存失败则报加载错误、不设文档。
  // project.json 解析失败、或存储本身不可用时同样报加载错误、不设文档。
  useEffect(() => {
    if (doc !== null) return;
    let cancelled = false;
    (async () => {
      try {
        const proj = await getProject(projectId);
        const meta = {
          id: initialMeta.id,
          name: proj?.name ?? initialMeta.name,
          width: proj?.width ?? initialMeta.width,
          height: proj?.height ?? initialMeta.height,
          background: initialMeta.background ?? "#e5e7eb",
          geometryFlipped: 0 as 0 | 1,
          gyroEnabled: proj?.gyroEnabled ?? false,
        };
        const text = await nsLoadTextIfExists(projectId, PROJECT_JSON_PATH);
        if (text !== null) {
          const parsed = jsonToProjectDoc(JSON.parse(text), meta as any);
          if (!cancelled) { skipPersistRef.current = true; setDoc(parsed as any); }
          return;
        }
        const legacy = await loadLegacyProjectJson(projectId, meta as any);
        if (legacy) {
          for (const a of legacy.assets) {
            try { await nsSave(projectId, `assets/${a.filename}`, a.data); } catch { /* 缺一个文件不中断迁移 */ }
          }
          await nsSaveVerified(projectId, PROJECT_JSON_PATH, JSON.stringify(legacy.json));
          if (!cancelled) {
            skipPersistRef.current = true;
            setDoc(jsonToProjectDoc(legacy.json, meta as any) as any);
          }
          return;
        }
        const fresh: any = {
          version: 1,
          meta,
          activeCA: meta.gyroEnabled ? "wallpaper" : "floating",
          docs: {
            background: emptyProjectJsonDoc(),
            floating: emptyProjectJsonDoc(),
            wallpaper: meta.gyroEnabled
              ? {
                  ...emptyProjectJsonDoc(),
                  layers: [
                    { name: "BACKGROUND", id: "background", type: "basic", position: { x: meta.width / 2, y: meta.height / 2 }, size: { w: meta.width, h: meta.height }, backgroundColor: "#e5e7eb", children: [] },
                    { name: "FLOATING", id: "floating", type: "basic", position: { x: meta.width / 2, y: meta.height / 2 }, size: { w: meta.width, h: meta.height }, children: [] },
                  ],
                }
              : emptyProjectJsonDoc(),
          },
        };
        await nsSaveVerified(projectId, PROJECT_JSON_PATH, JSON.stringify(fresh));
        if (!cancelled) { skipPersistRef.current = true; setDoc(jsonToProjectDoc(fresh, meta as any) as any); }
      } catch (e) {
        if (!cancelled) setLoadError(e instanceof Error ? e.message : String(e));
      }
    })();
    return () => { cancelled = true; };
  }, [doc, projectId, initialMeta.id, initialMeta.name, initialMeta.width, initialMeta.height, initialMeta.background]);

  // 保存只写 project.json，写完立即读回比对长度；通过才显示“已保存”，失败显示“保存失败”并抛错。
  // 调用方（返回项目列表）拿到失败时不得跳转，旧版 catch 吞错、永远显示已保存的行为已去掉。
  const doSave = useCallback((snapshot?: ProjectDocument): Promise<void> => {
    const snap = snapshot ?? doc;
    if (!snap) return Promise.resolve();
    setSavingStatus('saving');
    const p = (async () => {
      const json = projectDocToJson(snap as any);
      await nsSaveVerified(projectId, PROJECT_JSON_PATH, JSON.stringify(json));
      // 共享图片缺失不再卡住保存：旧项目图片本来就在旧按画布路径里，读图与导出都有旧路径回退，
      // 结构先存下来才是正事，否则旧项目永远存不上（迁移时共享拷图走 POST 已失败、共享一直是空的）。
      // 这里尽力把缺失图从旧路径拷到共享 assets，拷不上也不抛错。
      try {
        const referenced = collectSharedAssetFilenames(snap as any);
        if (referenced.size > 0) {
          const { nsList, nsSave } = await import("@/lib/native-storage");
          const files = new Set(await nsList(projectId));
          const missing = Array.from(referenced).filter((n) => !files.has(`assets/${n}`));
          if (missing.length > 0) {
            const { getFile } = await import("@/lib/storage");
            const projName = (snap as any)?.meta?.name ?? "";
            for (const fn of missing) {
              try {
                let data: ArrayBuffer | null = null;
                for (const caFolder of ["Floating.ca", "Background.ca", "Wallpaper.ca"]) {
                  const rec = await getFile(projectId, `${projName}.ca/${caFolder}/assets/${fn}`).catch(() => undefined);
                  if (rec?.data instanceof ArrayBuffer) { data = rec.data; break; }
                  if (rec?.type === "text" && typeof rec.data === "string") { data = new TextEncoder().encode(rec.data).buffer as ArrayBuffer; break; }
                }
                if (data) await nsSave(projectId, `assets/${fn}`, data);
              } catch { /* 单张拷不上不中断保存 */ }
            }
          }
        }
      } catch { /* 资产补拷失败不影响结构保存 */ }
      setSavingStatus('saved');
      setLastSaveError(null);
      setLastSavedAt(Date.now());
    })().catch((e) => {
      setSavingStatus('error');
      setLastSaveError(e instanceof Error ? e.message : String(e));
      throw e;
    });
    lastSavePromiseRef.current = p;
    return p;
  }, [doc, projectId]);

  const flushPersist = useCallback(async () => {
    if (saveTimerRef.current) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    await doSave();
  }, [doSave]);

  const persist = useCallback(() => {
    if (!doc) return;
    if (saveTimerRef.current) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    setSavingStatus('saving');
    saveTimerRef.current = window.setTimeout(() => {
      saveTimerRef.current = null;
      doSave().catch(() => { /* 状态已是 error，见 doSave */ });
    }, 500);
  }, [doc, doSave]);

  useEffect(() => {
    if (!doc) return;
    if (skipPersistRef.current) {
      skipPersistRef.current = false;
      return;
    }
    persist();
  }, [doc, persist]);

  useEffect(() => {
    const onVis = () => {
      if (document.visibilityState === 'hidden') {
        flushPersist().catch(() => { /* 状态已是 error */ });
      }
    };
    const onPageHide = () => {
      flushPersist().catch(() => { /* 状态已是 error */ });
    };
    window.addEventListener('visibilitychange', onVis);
    window.addEventListener('pagehide', onPageHide);
    return () => {
      window.removeEventListener('visibilitychange', onVis);
      window.removeEventListener('pagehide', onPageHide);
    };
  }, [flushPersist]);



  // 清理孤儿图片：只看共享 assets/，引用集合来自三份文档的全部图层；删掉未被引用的共享文件。
  // 旧版按画布分文件夹清理已不再适用（共享文件夹下各画布共用同一批文件）。
  const cleanupAssets = useCallback(async () => {
    if (!doc) return;
    const referenced = collectSharedAssetFilenames(doc as any);
    let totalDeleted = 0;
    try {
      const { nsList } = await import("@/lib/native-storage");
      const files = await nsList(projectId);
      for (const f of files) {
        if (!f.startsWith("assets/")) continue;
        const filename = f.slice("assets/".length);
        if (!filename || filename.includes("/")) continue;
        if (!referenced.has(filename)) {
          try { await nsDelete(projectId, f); totalDeleted++; } catch { /* 删不掉不中断 */ }
        }
      }
    } catch { /* 存储不可用时不清理，绝不误删 */ }
    if (totalDeleted > 0) {
      pastRef.current = [];
      futureRef.current = [];
    }
  }, [doc, projectId]);

  const selectLayer = useCallback((id: string | null) => {
    setDoc((prev) => {
      if (!prev) return prev;
      const key = prev.activeCA;
      // 静止浮动外壳铺满父层，画布上点哪都容易点中它；选中外壳再拖动/
      // 缩放，几何就写进外壳覆盖，装机和人物自己的叠着算两次、位置
      // 大小全偏（2026-12-23 巨人包实证）。点外壳等于点它包的那层，
      // 几何永远只写人物层，外壳只带浮动动画和 speed 开关。
      let nextId = id;
      if (id) {
        const layer: any = findById(prev.docs[key].layers, id);
        if (layer && isIdleWrapper(layer)) {
          nextId = layer.idleRootFor || layer.children?.[0]?.id || id;
        }
      }
      const nextDocs = { ...prev.docs, [key]: { ...prev.docs[key], selectedId: nextId } };
      return { ...prev, docs: nextDocs } as ProjectDocument;
    });
  }, []);

  // 改画布尺寸：只改 meta 宽高 + 各画布根容器（BACKGROUND/FLOATING）的尺寸和中心点，
  // 根容器的左上角始终在画布 (0,0)，所以里面的图层位置（画布坐标）不用动，
  // 改完用户在画布上把图层拖到新位置即可，导出即用新尺寸。
  const setCanvasSize = useCallback((width: number, height: number) => {
    const w = Math.round(width);
    const h = Math.round(height);
    if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) return;
    setDoc((prev) => {
      if (!prev) return prev;
      if (prev.meta.width === w && prev.meta.height === h) return prev;
      pushHistory(prev);
      const oldW = prev.meta.width || 390;
      const oldH = prev.meta.height || 844;
      // 等比缩放因子：取宽高比里小的那个，保证图层不变形、也不超出新画布
      const s = Math.min(w / oldW, h / oldH);
      // 深层图层（父级已等比缩放）：位置和尺寸直接乘 s
      const scaleDeep = (layers: AnyLayer[]): AnyLayer[] =>
        layers.map((l: any) => {
          const lw = l.size?.w ?? 0;
          const lh = l.size?.h ?? 0;
          const lx = l.position?.x ?? 0;
          const ly = l.position?.y ?? 0;
          let next: any = { ...l, position: { x: lx * s, y: ly * s }, size: { w: lw * s, h: lh * s } };
          if (l.children?.length) next = { ...next, children: scaleDeep(l.children) };
          return next;
        });
      // 画布直属图层：位置按画布中心等比挪（保持相对位置、整体居中），尺寸乘 s
      const scaleRootLayers = (layers: AnyLayer[]): AnyLayer[] =>
        layers.map((l: any) => {
          if (l && (l.id === 'background' || l.id === 'floating')) {
            // 根容器改成新画布尺寸并居中；它的子图层按画布中心等比挪
            let next: any = { ...l, position: { x: w / 2, y: h / 2 }, size: { w, h } };
            if (l.children?.length) {
              next = {
                ...next,
                children: l.children.map((c: any) => {
                  const cw = c.size?.w ?? 0;
                  const ch = c.size?.h ?? 0;
                  const cx = c.position?.x ?? 0;
                  const cy = c.position?.y ?? 0;
                  let cn: any = {
                    ...c,
                    position: { x: w / 2 + (cx - oldW / 2) * s, y: h / 2 + (cy - oldH / 2) * s },
                    size: { w: cw * s, h: ch * s },
                  };
                  if (c.children?.length) cn = { ...cn, children: scaleDeep(c.children) };
                  return cn;
                }),
              };
            }
            return next;
          }
          // 非根容器的顶层图层：同样按画布中心等比挪
          const lw = l.size?.w ?? 0;
          const lh = l.size?.h ?? 0;
          const lx = l.position?.x ?? 0;
          const ly = l.position?.y ?? 0;
          let next: any = {
            ...l,
            position: { x: w / 2 + (lx - oldW / 2) * s, y: h / 2 + (ly - oldH / 2) * s },
            size: { w: lw * s, h: lh * s },
          };
          if (l.children?.length) next = { ...next, children: scaleDeep(l.children) };
          return next;
        });
      // 状态里的位置和尺寸也跟着等比缩（只动位置和尺寸，旋转和透明度不动）
      const scaleOverrides = (
        so: Record<string, Array<{ targetId: string; keyPath: string; value: string | number }>> | undefined,
      ) => {
        if (!so) return so;
        const out: Record<string, Array<{ targetId: string; keyPath: string; value: string | number }>> = {};
        for (const [state, list] of Object.entries(so)) {
          out[state] = list.map((o) => {
            if (typeof o.value !== 'number') return o;
            if (o.keyPath === 'position.x') return { ...o, value: w / 2 + (o.value - oldW / 2) * s };
            if (o.keyPath === 'position.y') return { ...o, value: h / 2 + (o.value - oldH / 2) * s };
            if (o.keyPath === 'bounds.size.width' || o.keyPath === 'bounds.size.height') return { ...o, value: o.value * s };
            return o;
          });
        }
        return out;
      };
      const resizeDoc = (d: any) => ({
        ...d,
        layers: scaleRootLayers(d.layers as any),
        stateOverrides: scaleOverrides(d.stateOverrides),
      });
      const nextDocs = {
        background: resizeDoc(prev.docs.background),
        floating: resizeDoc(prev.docs.floating),
        wallpaper: resizeDoc(prev.docs.wallpaper),
      };
      return { ...prev, meta: { ...prev.meta, width: w, height: h }, docs: nextDocs } as ProjectDocument;
    });
  }, []);


  const activeOrientation: Orientation = doc?.meta.activeOrientation
    ?? orientationOf(doc?.meta.width || 390, doc?.meta.height || 844);
  const switchOrientation = useCallback((dir: Orientation) => {
    setDoc((prev) => {
      if (!prev) return prev;
      const cur = prev.meta.activeOrientation ?? orientationOf(prev.meta.width, prev.meta.height);
      if (cur === dir && prev.meta.dualOrientation) return prev;
      pushHistory(prev);
      return switchDocOrientation(prev, dir) as ProjectDocument;
    });
    // iPad 尺寸时预览尺寸跟方向走，免得 viewDoc 再缩一遍。
    setActiveVariant(dir === "landscape" ? "ipadLandscape" : "ipadPortrait");
  }, []);

  // 双击图层打开详情页（检查器）的请求：画布上的双击只发一个递增的请求号，
  // 具体跳哪一页由 EditorClient 按当前布局决定（手机竖屏切检查器屏，桌面端展开右侧检查器），
  // 这里不直接管面板，避免画布层去碰布局状态。
  const [openLayerDetailRequest, setOpenLayerDetailRequest] = useState(0);
  const requestOpenLayerDetail = useCallback((id: string) => {
    selectLayer(id);
    setOpenLayerDetailRequest((n) => n + 1);
  }, [selectLayer]);

  const addBase = useCallback((name: string): LayerBase => {
    const existingLayers = doc?.docs[doc.activeCA]?.layers ?? [];
    return {
      id: genId(),
      name: getNextLayerName(existingLayers, name),
      position: { x: 50, y: 50 },
      zPosition: 0,
      size: { w: 120, h: 40 },
      rotation: 0,
      rotationX: 0,
      rotationY: 0,
      cornerRadius: 0,
      opacity: 1,
      visible: true,
      speed: 1,
    };
  }, [doc]);

  const addTextLayer = useCallback(() => {
    setDoc((prev) => {
      if (!prev) return prev;
      pushHistory(prev);
      const canvasW = prev.meta.width || 390;
      const canvasH = prev.meta.height || 844;
      const key = prev.activeCA;
      const cur = prev.docs[key];
      const parentLayer = findById(cur.layers, cur.selectedId)
      const layer: TextLayer = {
        ...addBase("Text Layer"),
        type: "text",
        position: { x: (parentLayer?.size.w || canvasW) / 2, y: (parentLayer?.size.h || canvasH) / 2 },
        text: "Text Layer",
        color: "#111827",
        fontSize: 16,
        align: "center",
        fontFamily: "SFProText-Regular",
        wrapped: 1,
      };

      const selId = cur.selectedId || null;
      const nextLayers = insertIntoSelected(cur.layers, selId, layer);

      const next = { ...cur, layers: nextLayers, selectedId: layer.id };
      return { ...prev, docs: { ...prev.docs, [key]: next } } as ProjectDocument;
    });
  }, [addBase]);

  // 导入图片进 Duo 项目时如果盖不住十字，弹一次提示（B）。
  // 只管根目录居中放的那种导入（嵌进父图层里的，位置是相对的，这里不算）。
  const maybeToastDuoCover = useCallback((canvasW: number, canvasH: number, geometryFlipped: number | undefined, rectLayer: { position: { x: number; y: number }; size: { w: number; h: number } }) => {
    if (!isDuoCanvas(canvasW, canvasH)) return;
    const yUp = (geometryFlipped ?? 0) === 0;
    const check = checkSingleLayerCover(rectLayer, canvasW, canvasH, yUp);
    if (check.covered) return;
    toast({
      title: "图片盖不住十字",
      description: `${describeSingleLayerCover(check)}，点检查器里的“铺满十字”可以一键铺满。`,
    });
  }, []);

  const addImageLayerFromBlob = useCallback(async (blob: Blob, filename?: string) => {
    const isGif = /image\/gif/i.test((blob as any)?.type || '') || /\.gif$/i.test(filename || '');
    if (isGif) {
      throw new Error('GIFs must be imported via Video Layer');
    }

    let safeFilename = sanitizeFilename(filename || `pasted-${Date.now()}.png`);

    // Ensure we have a File object for the converter
    let candidateFile: File;
    if (blob instanceof File) {
      candidateFile = blob;
    } else {
      candidateFile = new File([blob], safeFilename, { type: blob.type });
    }

    const { file: fileToUpload, filename: convertedName } = await convertSvgToPngIfNeeded(candidateFile);
    const safe = uniqueAssetFilename(sanitizeFilename(convertedName));

    try {
      await nsSave(projectId, `assets/${safe}`, fileToUpload);
    } catch { }
    const dataURL = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = reject;
      reader.readAsDataURL(fileToUpload);
    });

    const { width: imgW, height: imgH } = await new Promise<{ width: number; height: number }>((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve({ width: img.naturalWidth, height: img.naturalHeight });
      img.onerror = reject;
      img.src = dataURL;
    });

    // 导入前先算好新图层落点（根目录居中放时才提示盖不住，嵌进父图层里的不管）。
    const blobCanvasW = doc?.meta.width || 390;
    const blobCanvasH = doc?.meta.height || 844;
    const blobParent = doc ? findById(doc.docs[doc.activeCA]?.layers ?? [], doc.docs[doc.activeCA]?.selectedId) : null;
    let blobImportRect: { position: { x: number; y: number }; size: { w: number; h: number } } | null = null;
    if (!blobParent) {
      let bw = imgW;
      let bh = imgH;
      if (bw > blobCanvasW || bh > blobCanvasH) {
        const s = Math.min(blobCanvasW / imgW, blobCanvasH / imgH);
        bw = imgW * s;
        bh = imgH * s;
      }
      blobImportRect = { position: { x: blobCanvasW / 2, y: blobCanvasH / 2 }, size: { w: bw, h: bh } };
    }

    setDoc((prev) => {
      if (!prev) return prev;
      pushHistory(prev);
      const key = prev.activeCA;
      const cur = prev.docs[key];
      const canvasW = prev.meta.width || 390;
      const canvasH = prev.meta.height || 844;
      const aspectRatio = imgW / imgH;
      let w = imgW;
      let h = imgH;

      if (targetGroup) {
        // 背景/浮动图铺满画布（cover 裁切），不能 contain 留透明边。
        const scale = Math.max(canvasW / imgW, canvasH / imgH);
        w = imgW * scale;
        h = imgH * scale;
      } else if (w > canvasW || h > canvasH) {
        const scaleW = canvasW / imgW;
        const scaleH = canvasH / imgH;
        const scale = Math.min(scaleW, scaleH);
        w = imgW * scale;
        h = imgH * scale;
      }

      const parentLayer = findById(cur.layers, cur.selectedId)
      const x = (parentLayer?.size.w || canvasW) / 2;
      const y = (parentLayer?.size.h || canvasH) / 2;

      const layer: ImageLayer = {
        ...addBase(filename || "Pasted Image"),
        type: "image",
        position: { x, y },
        size: { w, h },
        src: safe,
        fit: "fill",
      };

      const selId = cur.selectedId || null;
      const nextLayers = insertIntoSelected(cur.layers, selId, layer);
      const next = { ...cur, layers: nextLayers, selectedId: layer.id };
      return { ...prev, docs: { ...prev.docs, [key]: next } } as ProjectDocument;
    });
    if (blobImportRect) maybeToastDuoCover(blobCanvasW, blobCanvasH, doc?.meta.geometryFlipped, blobImportRect);
  }, [addBase, doc]);

  const replaceImageForLayer = useCallback(async (layerId: string, file: File) => {
    if (/image\/gif/i.test(file.type || '') || /\.gif$/i.test(file.name || '')) {
      throw new Error('Cannot replace image with a GIF. Please use Video Layer to import GIFs.');
    }
    // Eagerly write asset to storage
    const { file: fileToUpload, filename } = await convertSvgToPngIfNeeded(file);
    const safe = uniqueAssetFilename(sanitizeFilename(filename) || `image-${Date.now()}.png`);
    try {
      await nsSave(projectId, `assets/${safe}`, fileToUpload);
    } catch { }
    assetCache.set(layerId, '');

    setDoc((prev) => {
      if (!prev) return prev;
      pushHistory(prev);
      const key = prev.activeCA;
      const cur = prev.docs[key];
      const updateRec = (layers: AnyLayer[]): AnyLayer[] =>
        layers.map((l) => {
          if (l.id === layerId && l.type === "image") {
            return { ...l, src: safe } as AnyLayer;
          }
          if (l.children?.length) {
            return { ...l, children: updateRec(l.children) } as AnyLayer;
          }
          return l;
        });
      const next = { ...cur, layers: updateRec(cur.layers) };
      return { ...prev, docs: { ...prev.docs, [key]: next } } as ProjectDocument;
    });
  }, [doc]);

  const addEmitterCellImage = useCallback(async (layerId: string, file: File) => {
    if (/image\/gif/i.test(file.type || '') || /\.gif$/i.test(file.name || '')) {
      throw new Error('Cannot add emitter cell with a GIF. Please use Video Layer to import GIFs.');
    }

    const { file: fileToUpload, filename } = await convertSvgToPngIfNeeded(file);
    const safe = uniqueAssetFilename(sanitizeFilename(filename) || `image-${Date.now()}.png`);

    try {
      await nsSave(projectId, `assets/${safe}`, fileToUpload);
    } catch { }

    setDoc((prev) => {
      if (!prev) return prev;
      pushHistory(prev);
      const key = prev.activeCA;
      const cur = prev.docs[key];
      const cellId = genId();
      const updateRec = (layers: AnyLayer[]): AnyLayer[] =>
        layers.map((l) => {
          if (l.id === layerId) {
            const newCell = new CAEmitterCell()
            newCell.src = safe
            newCell.id = cellId
            return {
              ...l,
              emitterCells: [...((l as any).emitterCells || []), newCell],
            } as EmitterLayer;
          }
          if (l.children?.length) {
            return {
              ...l,
              children: updateRec(l.children),
            };
          }
          return l;
        });
      const next = { ...cur, layers: updateRec(cur.layers) };
      return { ...prev, docs: { ...prev.docs, [key]: next } } as ProjectDocument;
    });

  }, [doc]);

  const replaceEmitterCellImage = useCallback(async (layerId: string, cellIndex: number, file: File) => {
    if (/image\/gif/i.test(file.type || '') || /\.gif$/i.test(file.name || '')) {
      throw new Error('Cannot replace emitter cell image with a GIF. Please use Video Layer to import GIFs.');
    }

    const { file: fileToUpload, filename } = await convertSvgToPngIfNeeded(file);
    const safe = uniqueAssetFilename(sanitizeFilename(filename) || `image-${Date.now()}.png`);

    try {
      await nsSave(projectId, `assets/${safe}`, fileToUpload);
    } catch { }

    setDoc((prev) => {
      if (!prev) return prev;
      pushHistory(prev);
      const key = prev.activeCA;
      const cur = prev.docs[key];
      const updateRec = (layers: AnyLayer[]): AnyLayer[] =>
        layers.map((l) => {
          if (l.id === layerId) {
            const cells = [...((l as any).emitterCells || [])];
            if (cells[cellIndex]) {
              cells[cellIndex] = { ...cells[cellIndex], src: safe };
              assetCache.set(cells[cellIndex].id, '');
            }
            return {
              ...l,
              emitterCells: cells,
            } as EmitterLayer;
          }
          if (l.children?.length) {
            return {
              ...l,
              children: updateRec(l.children),
            };
          }
          return l;
        });
        
      const next = { ...cur, layers: updateRec(cur.layers) };
      return { ...prev, docs: { ...prev.docs, [key]: next } } as ProjectDocument;
    });

  }, [doc]);

  const removeEmitterCell = useCallback((layerId: string, index: number) => {
    setDoc((prev) => {
      if (!prev) return prev;
      pushHistory(prev);
      const key = prev.activeCA;
      const cur = prev.docs[key];
      const updateRec = (layers: AnyLayer[]): AnyLayer[] =>
        layers.map((l) => {
          if (l.id === layerId) {
            const newCells = [...((l as any).emitterCells || [])];
            newCells.splice(index, 1);
            return {
              ...l,
              emitterCells: newCells,
            } as EmitterLayer;
          }
          if (l.children?.length) {
            return {
              ...l,
              children: updateRec(l.children),
            };
          }
          return l;
        });
      const next = { ...cur, layers: updateRec(cur.layers) };
      return { ...prev, docs: { ...prev.docs, [key]: next } } as ProjectDocument;
    });
  }, []);

  const addImageLayer = useCallback((src?: string) => {
    setDoc((prev) => {
      if (!prev) return prev;
      pushHistory(prev);
      const canvasW = prev.meta.width || 390;
      const canvasH = prev.meta.height || 844;
      const key = prev.activeCA;
      const cur = prev.docs[key];
      const parentLayer = findById(cur.layers, cur.selectedId)
      const x = (parentLayer?.size.w || canvasW) / 2;
      const y = (parentLayer?.size.h || canvasH) / 2;

      const layer: ImageLayer = {
        ...addBase("Image Layer"),
        type: "image",
        position: { x, y },
        size: { w: 200, h: 120 },
        src: src ?? "https://placehold.co/200x120/png",
        fit: "fill",
      };
      const selId = cur.selectedId || null;
      const nextLayers = insertIntoSelected(cur.layers, selId, layer);
      const next = { ...cur, layers: nextLayers, selectedId: layer.id };
      return { ...prev, docs: { ...prev.docs, [key]: next } } as ProjectDocument;
    });
  }, [addBase]);

  const addImageLayerFromFile = useCallback(async (file: File, explicitCa?: 'background' | 'floating' | 'wallpaper', targetGroup?: 'BACKGROUND' | 'FLOATING') => {
    if (/image\/gif/i.test(file.type || '') || /\.gif$/i.test(file.name || '')) {
      throw new Error('GIFs must be imported via Video Layer');
    }

    const { file: fileToUpload, filename } = await convertSvgToPngIfNeeded(file);

    const dataURL = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = reject;
      reader.readAsDataURL(fileToUpload);
    });

    const { width: imgW, height: imgH } = await new Promise<{ width: number; height: number }>((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve({ width: img.naturalWidth, height: img.naturalHeight });
      img.onerror = reject;
      img.src = dataURL;
    });
    // Eagerly write asset to storage
    const safe = uniqueAssetFilename(sanitizeFilename(filename) || `image-${Date.now()}.png`);

    try {
      await nsSave(projectId, `assets/${safe}`, fileToUpload);
    } catch { }

    // 导入前先算好新图层落点（根目录居中放时才提示盖不住，嵌进父图层里的不管）。
    const fileCanvasW = doc?.meta.width || 390;
    const fileCanvasH = doc?.meta.height || 844;
    const fileParent = doc ? findById(doc.docs[doc.activeCA]?.layers ?? [], doc.docs[doc.activeCA]?.selectedId) : null;
    let fileImportRect: { position: { x: number; y: number }; size: { w: number; h: number } } | null = null;
    if (!fileParent) {
      let fw = imgW;
      let fh = imgH;
      if (fw > fileCanvasW || fh > fileCanvasH) {
        const s = Math.min(fileCanvasW / imgW, fileCanvasH / imgH);
        fw = imgW * s;
        fh = imgH * s;
      }
      fileImportRect = { position: { x: fileCanvasW / 2, y: fileCanvasH / 2 }, size: { w: fw, h: fh } };
    }

    setDoc((prev) => {
      if (!prev) return prev;
      pushHistory(prev);
      const key = prev.activeCA;
      const cur = prev.docs[key];
      const canvasW = prev.meta.width || 390;
      const canvasH = prev.meta.height || 844;
      const aspectRatio = imgW / imgH;
      let w = imgW;
      let h = imgH;

      if (targetGroup) {
        // 背景/浮动图铺满画布（cover 裁切），不能 contain 留透明边。
        const scale = Math.max(canvasW / imgW, canvasH / imgH);
        w = imgW * scale;
        h = imgH * scale;
      } else if (w > canvasW || h > canvasH) {
        const scaleW = canvasW / imgW;
        const scaleH = canvasH / imgH;
        const scale = Math.min(scaleW, scaleH);
        w = imgW * scale;
        h = imgH * scale;
      }
      const groupLayer = targetGroup ? cur.layers.find((l: any) => l.name === targetGroup) : undefined;
      const parentLayer = groupLayer || findById(cur.layers, cur.selectedId)
      const x = (parentLayer?.size.w || canvasW) / 2;
      const y = (parentLayer?.size.h || canvasH) / 2;

      const layer: ImageLayer = {
        ...addBase(file.name || "Image Layer"),
        type: "image",
        position: { x, y },
        size: { w, h },
        src: safe,
        fit: "fill",
      };

      const selId = cur.selectedId || null;
      // 背景图插到 BACKGROUND 最底下，不盖住深景远/中层；浮动图追加到 FLOATING 最上盖时钟。
      const nextLayers = targetGroup === 'BACKGROUND'
        ? cur.layers.map((l: any) => {
            if (l.name !== 'BACKGROUND') return l;
            const kids = [...(l.children || [])];
            // 深景远景是不透明整图，背景图插它底下会被盖没；插到远景上面、中/近景下面当新背景。
            const farIdx = kids.findIndex((c: any) => c.depthSettings);
            kids.splice(farIdx >= 0 ? farIdx + 1 : 0, 0, layer);
            return { ...l, children: kids };
          })
        : targetGroup
          ? insertIntoNamedGroup(cur.layers, targetGroup, layer, false)
          : insertIntoSelected(cur.layers, selId, layer);
      const next = { ...cur, layers: nextLayers, selectedId: layer.id };
      return { ...prev, docs: { ...prev.docs, [key]: next } } as ProjectDocument;
    });
    if (fileImportRect) maybeToastDuoCover(fileCanvasW, fileCanvasH, doc?.meta.geometryFlipped, fileImportRect);
  }, [addBase, doc]);

  const addGradientLayer = useCallback(() => {
    setDoc((prev) => {
      if (!prev) return prev;
      const canvasW = prev.meta.width || 390;
      const canvasH = prev.meta.height || 844;
      const key = prev.activeCA;
      const cur = prev.docs[key];
      const selId = cur.selectedId || null;
      const sig = `gradient:${selId || '__root__'}`;
      const now = Date.now();
      if (lastAddRef.current && lastAddRef.current.key === sig && (now - lastAddRef.current.ts) < 400) {
        return prev;
      }
      lastAddRef.current = { key: sig, ts: now };
      pushHistory(prev);
      const parentLayer = findById(cur.layers, cur.selectedId)
      const x = (parentLayer?.size.w || canvasW) / 2;
      const y = (parentLayer?.size.h || canvasH) / 2;
      const layer: any = {
        ...addBase("Gradient Layer"),
        type: "gradient",
        position: { x, y },
        size: { w: 200, h: 200 },
        gradientType: "axial",
        startPoint: { x: 0, y: 0 },
        endPoint: { x: 1, y: 1 },
        colors: [
          { color: "#ffffff", opacity: 1 },
          { color: "#000000", opacity: 1 },
        ],
      };
      const nextLayers = insertIntoSelected(cur.layers, selId, layer);

      return {
        ...prev,
        docs: {
          ...prev.docs,
          [key]: { ...cur, layers: nextLayers, selectedId: layer.id },
        },
      };
    });
  }, [addBase]);

  const addShapeLayer = useCallback((shape: ShapeLayer["shape"] = "rect") => {
    setDoc((prev) => {
      if (!prev) return prev;
      const canvasW = prev.meta.width || 390;
      const canvasH = prev.meta.height || 844;
      const key = prev.activeCA;
      const cur = prev.docs[key];
      const selId = cur.selectedId || null;
      const sig = `shape:${shape}:${selId || '__root__'}`;
      const now = Date.now();
      if (lastAddRef.current && lastAddRef.current.key === sig && (now - lastAddRef.current.ts) < 400) {
        return prev;
      }
      lastAddRef.current = { key: sig, ts: now };
      pushHistory(prev);
      const parentLayer = findById(cur.layers, cur.selectedId)
      const x = (parentLayer?.size.w || canvasW) / 2;
      const y = (parentLayer?.size.h || canvasH) / 2;
      const layer: ShapeLayer = {
        ...addBase("Basic Layer"),
        type: "shape",
        position: { x, y },
        size: { w: 120, h: 120 },
        shape,
        fill: "#60a5fa",
        backgroundColor: "#60a5fa",
        backgroundOpacity: 1,
        radius: shape === "rounded-rect" ? 8 : undefined,
      };
      const nextLayers = insertIntoSelected(cur.layers, selId, layer);

      const next = { ...cur, layers: nextLayers, selectedId: layer.id };
      return { ...prev, docs: { ...prev.docs, [key]: next } } as ProjectDocument;
    });
  }, [addBase]);

  const addLiquidGlassLayer = useCallback(() => {
    setDoc((prev) => {
      if (!prev) return prev;
      const canvasW = prev.meta.width || 390;
      const canvasH = prev.meta.height || 844;
      const key = prev.activeCA;
      const cur = prev.docs[key];
      const selId = cur.selectedId || null;
      const sig = `liquidGlass:${selId || '__root__'}`;
      const now = Date.now();
      if (lastAddRef.current && lastAddRef.current.key === sig && (now - lastAddRef.current.ts) < 400) {
        return prev;
      }
      lastAddRef.current = { key: sig, ts: now };
      pushHistory(prev);
      const parentLayer = findById(cur.layers, cur.selectedId)
      const x = (parentLayer?.size.w || canvasW) / 2;
      const y = (parentLayer?.size.h || canvasH) / 2;
      const layer: LiquidGlassLayer = {
        ...addBase("Liquid Glass Layer"),
        type: "liquidGlass",
        position: { x, y },
        size: { w: 200, h: 200 },
        cornerRadius: 40,
      };
      const nextLayers = insertIntoSelected(cur.layers, selId, layer);

      const next = { ...cur, layers: nextLayers, selectedId: layer.id };
      return { ...prev, docs: { ...prev.docs, [key]: next } } as ProjectDocument;
    });
  }, [addBase]);

  // 帧图层三态覆盖：锁屏/桌面都循环显示，休眠变暗（容器透明度 0.4）。
  const frameLoopOverrides = (videoId: string) => {
    const at = (v: number) => [{ targetId: videoId, keyPath: "opacity", value: v }];
    return {
      Locked: at(1), "Locked Light": at(1), "Locked Dark": at(1),
      Unlock: at(1), "Unlock Light": at(1), "Unlock Dark": at(1),
      Sleep: at(0.4), "Sleep Light": at(0.4), "Sleep Dark": at(0.4),
    } as Record<string, Array<{ targetId: string; keyPath: string; value: number }>>;
  };
  const mergeOverrides = (
    base: Record<string, Array<{ targetId: string; keyPath: string; value: string | number }>> | undefined,
    add: Record<string, Array<{ targetId: string; keyPath: string; value: string | number }>>,
  ) => {
    const next: Record<string, Array<{ targetId: string; keyPath: string; value: string | number }>> = { ...(base || {}) };
    for (const [state, list] of Object.entries(add)) {
      const cur = [...(next[state] || [])];
      for (const o of list) {
        const idx = cur.findIndex((x) => x.targetId === o.targetId && x.keyPath === o.keyPath);
        if (idx >= 0) cur[idx] = o; else cur.push(o);
      }
      next[state] = cur;
    }
    return next;
  };

  // 已有单视频图层一键转帧图层（不用重新导入）：帧变子图层轮流显示，
  // 和锁屏同步同一套帧子图层，桌面也能循环；同时铺满画布居中。
  const convertVideoToFrameLayers = useCallback((layerId: string) => {
    if (!doc) return;
    const key = doc.activeCA;
    const cur = doc.docs[key];
    const layer = findById(cur.layers, layerId) as VideoLayer | undefined;
    if (!layer || layer.type !== "video") {
      toast({ title: "先选一个视频图层", description: "选中视频图层再点转帧图层。" });
      return;
    }
    if (layer.frameLoop) {
      toast({ title: "已经是帧图层了", description: "图层面板展开这个视频图层就能看到每一帧。" });
      return;
    }
    const canvasW = doc.meta.width || 390;
    const canvasH = doc.meta.height || 844;
    const frameCount = Math.min(Math.max(1, layer.frameCount || 1), MAX_FRAME_LOOP_FRAMES);
    const fps = Math.min(layer.fps || FRAME_LOOP_MAX_FPS, FRAME_LOOP_MAX_FPS);
    const converted: VideoLayer = {
      ...layer,
      name: layer.name?.includes("自动抽帧") ? layer.name : `${layer.name || "视频"}（自动抽帧·${frameCount}帧）`,
      frameLoop: true,
      syncWWithState: false,
      frameCount,
      fps,
      duration: frameCount / fps,
      position: { x: canvasW / 2, y: canvasH / 2 },
      size: { w: canvasW, h: canvasH },
      children: buildFrameLoopChildren({
        videoId: layer.id, frameCount, fps,
        framePrefix: layer.framePrefix ?? `${layer.id}_frame_`,
        frameExtension: layer.frameExtension || ".jpg",
        frameFiles: layer.frameFiles,
        width: canvasW, height: canvasH,
        contentsScale: layer.contentsScale,
      }),
    } as VideoLayer;
    setDoc((prev) => {
      if (!prev) return prev;
      pushHistory(prev);
      const d = prev.docs[key];
      const next = {
        ...d,
        layers: updateInTree(d.layers, layerId, converted as Partial<AnyLayer>),
        selectedId: layerId,
        stateOverrides: mergeOverrides(d.stateOverrides as any, frameLoopOverrides(layerId)),
      } as CADoc;
      return { ...prev, docs: { ...prev.docs, [key]: next } } as ProjectDocument;
    });
    toast({ title: "转好了", description: `已抽成 ${frameCount} 个帧图层，桌面循环播；图层面板展开就能看。` });
  }, [doc, pushHistory]);

  const addVideoLayerFromFile = useCallback(async (file: File) => {
    const isGif = /image\/gif/i.test(file.type || '') || /\.gif$/i.test(file.name || '');
    const layerId = genId();
    const rawName = file.name && typeof file.name === 'string' ? file.name : 'Video Layer';
    const nameSansExt = rawName.replace(/\.[a-z0-9]+$/i, '');
    const safeName = sanitizeFilename(nameSansExt) || 'Video_Layer';
    const framePrefix = `${safeName}_`;
    const frameExtension = isGif ? '.png' : '.jpg';
    const canvasW = doc?.meta.width || 390;
    const canvasH = doc?.meta.height || 844;

    // 视频/GIF 都现场解成帧存：帧按画布像素存，循环视频最多 400 帧，不留视频文件。
    // 原帧率低于 30 就不硬升，抽帧帧率取小值，避免重复帧撑大包（见 lib/video-frames.ts）。
    const res = isGif
      ? await extractGifFrames(file, {
        maxFrames: MAX_LOOP_FRAMES,
        canvasWidth: canvasW,
        canvasHeight: canvasH,
        framePrefix,
        frameExtension,
        quality: 1,
      })
      : await extractVideoFrames(file, {
        // 自动抽帧转图层：帧率最高 15、最多 60 帧，控包体积。
        selectedFps: FRAME_LOOP_MAX_FPS,
        maxFrames: MAX_FRAME_LOOP_FRAMES,
        canvasWidth: canvasW,
        canvasHeight: canvasH,
        framePrefix,
        frameExtension,
        quality: 0.85,
        // 直接导入的视频按当前画布铺满居中裁切，不再是手机小条。
        coverCrop: true,
      });
    const frameAssets = res.assets;
    const fps = res.fps;
    const frameCount = res.frameCount;
    const duration = res.duration;
    const width = res.width;
    const height = res.height;
    const uploaded = await uploadSharedAssets(projectId, frameAssets);
    if (!uploaded) return;
    setDoc((prev) => {
      if (!prev) return prev;
      pushHistory(prev);
      const key = prev.activeCA;
      const cur = prev.docs[key];
      const canvasW2 = prev.meta.width || 390;
      const canvasH2 = prev.meta.height || 844;
      let w = width;
      let h = height;
      if (w > canvasW2 || h > canvasH2) {
        const scaleW = canvasW2 / width;
        const scaleH = canvasH2 / height;
        const scale = Math.min(scaleW, scaleH);
        w = width * scale;
        h = height * scale;
      }
      // GIF 原来按选中父层居中、视频按画布居中，各自保持。
      const parentLayer = findById(cur.layers, cur.selectedId);
      const x = isGif ? (parentLayer?.size.w || canvasW2) / 2 : canvasW2 / 2;
      const y = isGif ? (parentLayer?.size.h || canvasH2) / 2 : canvasH2 / 2;
      const layer: VideoLayer = {
        ...addBase(file.name || 'Video Layer'),
        id: layerId,
        type: 'video',
        position: { x, y },
        size: { w, h },
        frameCount,
        fps,
        duration,
        autoReverses: false,
        framePrefix,
        frameExtension,
        // 帧序列默认离散：整张图直接跳帧，不用线性插值。
        calculationMode: 'discrete',
        // 视频自己抽帧转图层（和锁屏同步同一套帧子图层），桌面循环播。
        ...(!isGif ? {
          name: `${file.name || '视频'}（自动抽帧·${frameCount}帧）`,
          frameLoop: true,
          children: buildFrameLoopChildren({
            videoId: layerId, frameCount, fps, framePrefix, frameExtension,
            width: w, height: h,
          }),
        } : {}),
      };
      const selId = cur.selectedId || null;
      const nextLayers = insertIntoSelected(cur.layers, selId, layer);

      const next = {
        ...cur, layers: nextLayers, selectedId: layer.id,
        ...(!isGif ? { stateOverrides: mergeOverrides(cur.stateOverrides as any, frameLoopOverrides(layerId)) } : {}),
      } as CADoc;
      return { ...prev, docs: { ...prev.docs, [key]: next } } as ProjectDocument;
    });
  }, [addBase, pushHistory]);

  const addVideoLayer = useCallback(async (
    {
      name,
      frameCount = 0,
      fps,
      duration,
      framePrefix,
      frameExtension,
      calculationMode,
      syncWWithState,
      syncStateFrameMode,
      contentsScale,
      frameLoop,
    }: Partial<VideoLayer>,
    videoWidth: number,
    videoHeight: number,
    frameAssets: Array<{ dataURL: string; filename: string }>
  ) => {
    const caFolder = (currentKey === 'floating') ? 'Floating.ca' : (currentKey === 'wallpaper') ? 'Wallpaper.ca' : 'Background.ca';
    const projName = doc?.meta.name || initialMeta.name;
    const folder = `${projName}.ca`;
    const uploaded = await uploadSharedAssets(projectId, frameAssets);
    if (!uploaded) return;
    // 与解锁同步播时帧子图层的 id 要挂在视频图层 id 下，先定好（和检查器开关同一套）。
    const layerId = genId();
    setDoc((prev) => {
      if (!prev) return prev;
      pushHistory(prev);
      const canvasW = prev.meta.width || 390;
      const canvasH = prev.meta.height || 844;
      const videoW = videoWidth;
      const videoH = videoHeight;
      let w = videoW;
      let h = videoH;
      if (w > canvasW || h > canvasH) {
        const scaleW = canvasW / videoW;
        const scaleH = canvasH / videoH;
        const scale = Math.min(scaleW, scaleH);
        w = videoW * scale;
        h = videoH * scale;
      }
      const x = canvasW / 2;
      const y = canvasH / 2;
      const layer: VideoLayer = {
        ...addBase(name || 'Video Layer'),
        id: layerId,
        type: 'video',
        position: { x, y },
        size: { w, h },
        frameCount,
        fps,
        duration,
        autoReverses: false,
        framePrefix,
        frameExtension,
        // 帧清晰度（对话框选的 1 倍/3 倍）：帧图像素是点尺寸的几倍，导出写 contentsScale。
        // 没传就不写（老行为）；循环视频写视频图层本身，同步视频还写每个帧子图层。
        ...(contentsScale !== undefined ? { contentsScale } : {}),
        // 帧序列默认离散；对话框传了就按传的来。
        calculationMode: calculationMode ?? 'discrete',
        // 与状态切换同步（开花视频）：帧图片子图层 + 三态 zPosition 覆盖，
        // 和检查器里那个开关同一套做法（见 lib/video-sync.ts）。
        ...(syncWWithState ? {
          syncWWithState: true,
          syncStateFrameMode: syncStateFrameMode ?? { ...DEFAULT_SYNC_STATE_FRAME_MODE },
          children: buildSyncVideoChildren({
            videoId: layerId,
            frameCount,
            framePrefix: framePrefix ?? `${layerId}_frame_`,
            frameExtension: frameExtension || '.jpg',
            width: w,
            height: h,
            contentsScale,
          }),
        } : frameLoop ? {
          // 自动抽帧转图层：帧子图层轮流显示，桌面（Unlock）循环播。
          frameLoop: true,
          children: buildFrameLoopChildren({
            videoId: layerId,
            frameCount,
            fps: fps || FRAME_LOOP_MAX_FPS,
            framePrefix: framePrefix ?? `${layerId}_frame_`,
            frameExtension: frameExtension || '.jpg',
            width: w,
            height: h,
            contentsScale,
          }),
        } : {}),
      };
      const key = prev.activeCA;
      const cur = prev.docs[key];
      const selId = cur.selectedId || null;
      const nextLayers = insertIntoSelected(cur.layers, selId, layer);

      let next = {
        ...cur, layers: nextLayers, selectedId: layer.id,
        ...(frameLoop && !syncWWithState
          ? { stateOverrides: mergeOverrides(cur.stateOverrides as any, frameLoopOverrides(layerId)) }
          : {}),
      } as CADoc;
      if (syncWWithState && frameCount > 0) {
        const { initial, final } = syncVideoFrameZValues(frameCount);
        const targetIds = Array.from({ length: frameCount }, (_, i) => `${layerId}_frame_${i}`);
        const nextOverrides = { ...((next.stateOverrides as any) || cur.stateOverrides || {}) } as Record<string, Array<{ targetId: string; keyPath: string; value: number | string }>>;
        const setState = (state: string, values: number[]) => {
          const states = cur.appearanceSplit ? [`${state} Dark`, `${state} Light`] : [state];
          for (const st of states) {
            const list = [...(nextOverrides[st] || [])];
            targetIds.forEach((tid, i) => {
              const idx = list.findIndex((o) => o.targetId === tid && o.keyPath === 'zPosition');
              if (idx >= 0) list[idx] = { ...list[idx], value: values[i] };
              else list.push({ targetId: tid, keyPath: 'zPosition', value: values[i] });
            });
            nextOverrides[st] = list;
          }
        };
        setState('Locked', initial);
        setState('Unlock', final);
        setState('Sleep', initial);
        next = { ...next, stateOverrides: nextOverrides };
      }
      return { ...prev, docs: { ...prev.docs, [key]: next } } as ProjectDocument;
    });
  }, [addBase, pushHistory, doc]);

  // 一键开花：树图 -> 抠图 -> 骨架撒苞 -> 时间轴/紫光/蓝天/黑遮罩，一次做完。
  // 浮动和背景两份文档一起换成开花结构（见 lib/bloom.ts，照 9140 紫藤视频版）；
  // 原有图层不动，只拿掉上一轮开花生成的层和选中的那张树图（换成新 trunkLayer）。
  const [bloomRunning, setBloomRunning] = useState(false);
  const [bloomStatus, setBloomStatus] = useState<string | null>(null);
  const bloomRunningRef = useRef(false);

  const runOneClickBloom = useCallback(async (source?: { layerId: string } | { file: File }) => {
    if (bloomRunningRef.current) return;
    if (!doc) {
      toast({ title: "项目还没加载好", description: "等项目打开再点一键开花。" });
      return;
    }
    const canvasW = doc.meta.width || 390;
    const canvasH = doc.meta.height || 844;
    const geometryFlipped = (doc.meta.geometryFlipped ?? 0) as 0 | 1;

    let treeBlob: Blob | null = null;
    let selectedLayerId: string | null = null;
    if (source && "file" in source) {
      treeBlob = source.file;
    } else {
      // 树图层只认浮动画布根目录下的图片图层（嵌在父图层里的位置是相对的，算不准）。
      const floating = doc.docs.floating;
      const layerId = (source && "layerId" in source ? source.layerId : floating.selectedId) || null;
      const treeLayer = layerId ? floating.layers.find((l) => l.id === layerId) : undefined;
      if (!treeLayer || treeLayer.type !== "image") {
        toast({ title: "先选一张树图", description: "在浮动画布里点一张树图图层，再点一键开花；没图就直接选文件导入。" });
        return;
      }
      selectedLayerId = treeLayer.id;
      const filename = String((treeLayer as ImageLayer).src || "").split("/").pop() || "";
      if (!filename) {
        toast({ title: "这张树图读不出来", description: "图层里没记文件名，重新导入一次再试。" });
        return;
      }
      try {
        const buf = await nsLoadBytesIfExists(projectId, `assets/${filename}`);
        if (!buf) {
          toast({ title: "树图文件找不到了", description: `共享里没有 ${filename}，重新导入一次再试。` });
          return;
        }
        treeBlob = new Blob([buf]);
      } catch (e) {
        toast({ title: "树图读不出来", description: e instanceof Error ? e.message : String(e) });
        return;
      }
    }
    if (!treeBlob) return;

    bloomRunningRef.current = true;
    setBloomRunning(true);
    setBloomStatus("正在抠图…");
    try {
      const { buildBloomPlan, bloomTransitionsFor, BLOOM_FLOATING_IDS, BLOOM_BACKGROUND_IDS, BLOOM_STATE_TARGET_IDS } = await import("@/lib/bloom");
      const plan = await buildBloomPlan({ treeBlob, canvasWidth: canvasW, canvasHeight: canvasH, geometryFlipped });
      if (!plan.stats.isWhiteBg) {
        toast({ title: "这张不是白底图", description: "已按原图开花，枝条位置可能不太准，效果可能差；白底树图效果最好。" });
      }
      setBloomStatus("正在存花苞…");
      for (const a of plan.assets) {
        try { await nsSave(projectId, `assets/${a.filename}`, a.data); } catch { /* 单张存不上不中断 */ }
      }
      setBloomStatus("正在摆花…");
      setDoc((prev) => {
        if (!prev) return prev;
        pushHistory(prev);
        const mergeOverrides = (
          base: Record<string, Array<{ targetId: string; keyPath: string; value: string | number }>> | undefined,
          add: Record<string, Array<{ targetId: string; keyPath: string; value: string | number }>>,
        ) => {
          const out: Record<string, Array<{ targetId: string; keyPath: string; value: string | number }>> = { ...(base || {}) };
          for (const [state, list] of Object.entries(add)) {
            const cur = [...(out[state] || [])];
            for (const o of list) {
              const idx = cur.findIndex((x) => x.targetId === o.targetId && x.keyPath === o.keyPath);
              if (idx >= 0) cur[idx] = o;
              else cur.push(o);
            }
            out[state] = cur;
          }
          return out;
        };
        const stripBloom = (d: CADoc, docKey: "floating" | "background"): CADoc => {
          const removeTopIds = docKey === "floating" ? BLOOM_FLOATING_IDS : BLOOM_BACKGROUND_IDS;
          let layers = d.layers.filter((l) => !removeTopIds.includes(l.id));
          if (selectedLayerId) layers = layers.filter((l) => l.id !== selectedLayerId);
          const nextOverrides: Record<string, Array<{ targetId: string; keyPath: string; value: string | number }>> = {};
          for (const [state, list] of Object.entries(d.stateOverrides || {})) {
            nextOverrides[state] = list.filter((o) => !BLOOM_STATE_TARGET_IDS.includes(o.targetId));
          }
          const nextTransitions = ((d.stateTransitions || []) as CAStateTransitions)
            .map((t) => ({ ...t, elements: (t.elements || []).filter((el) => !BLOOM_STATE_TARGET_IDS.includes(el.targetId)) }))
            .filter((t) => (t.elements || []).length > 0);
          return { ...d, layers, stateOverrides: nextOverrides, stateTransitions: nextTransitions };
        };
        const nextFloatingBase = stripBloom(prev.docs.floating, "floating");
        const nextFloating: CADoc = {
          ...nextFloatingBase,
          layers: [...nextFloatingBase.layers, ...plan.floatingLayers],
          selectedId: "bloomTimeline",
          stateOverrides: mergeOverrides(nextFloatingBase.stateOverrides, plan.floatingOverrides),
          stateTransitions: [...(nextFloatingBase.stateTransitions || []), ...bloomTransitionsFor("bloomTimeline", true)],
        };
        const nextBackgroundBase = stripBloom(prev.docs.background, "background");
        const nextBackground: CADoc = {
          ...nextBackgroundBase,
          layers: [...nextBackgroundBase.layers, ...plan.backgroundLayers],
          stateOverrides: mergeOverrides(nextBackgroundBase.stateOverrides, plan.backgroundOverrides),
          stateTransitions: [...(nextBackgroundBase.stateTransitions || []), ...bloomTransitionsFor("skyTimeline", false)],
        };
        return {
          ...prev,
          activeCA: "floating",
          docs: { ...prev.docs, floating: nextFloating, background: nextBackground },
        } as ProjectDocument;
      });
      toast({ title: "开花完成", description: `${plan.stats.budCount} 个花苞，首苞 ${plan.stats.firstStartSec} 秒、末苞 ${plan.stats.lastStartSec} 秒，紫光 ${plan.stats.lightKeys} 个关键帧。` });
    } catch (e) {
      console.error("[bloom] 一键开花失败", e);
      toast({ title: "一键开花没成", description: e instanceof Error ? e.message : String(e) });
    } finally {
      bloomRunningRef.current = false;
      setBloomRunning(false);
      setBloomStatus(null);
    }
  }, [doc, projectId, pushHistory]);

  // 人物变形：浮动画布里两张透明 PNG -> 切块 -> 时间轴 scrub，一次做完。
  // A（先选的）= 锁屏人物，B（后选的）= 解锁人物；背景不动（用户自己后期加）。
  // 原有图层不动，只拿掉上一轮变形生成的时间轴和选中的那两张原图（换成图块）。
  const [morphRunning, setMorphRunning] = useState(false);
  const [morphStatus, setMorphStatus] = useState<string | null>(null);
  const morphRunningRef = useRef(false);
  const [depthRunning, setDepthRunning] = useState(false);
  const [depthStatus, setDepthStatus] = useState<string | null>(null);
  const depthRunningRef = useRef(false);

  const runMorph = useCallback(async (layerIds?: [string, string], effectId?: string) => {
    if (morphRunningRef.current) return;
    if (!doc) {
      toast({ title: "项目还没加载好", description: "等项目打开再点人物变形。" });
      return;
    }
    // 浮动画布里的图片图层就行，不限根目录（连着导两张图时，第二张会嵌进第一张里当子图层；
    // 变形直接按图片文件铺满画布算，不用图层本身的位置，所以嵌套没关系）。
    const floating = doc.docs.floating;
    const [idA, idB] = layerIds || [];
    const layerA = findById(floating.layers, idA);
    const layerB = findById(floating.layers, idB);
    if (!layerA || !layerB || layerA.type !== "image" || layerB.type !== "image" || idA === idB) {
      toast({ title: "先选两张图片", description: "在浮动画布里多选两张图片图层：右键图层 → 选择，先勾锁屏那张、再勾解锁那张。" });
      return;
    }
    const canvasW = doc.meta.width || 390;
    const canvasH = doc.meta.height || 844;
    const geometryFlipped = (doc.meta.geometryFlipped ?? 0) as 0 | 1;
    const loadBlob = async (layer: AnyLayer): Promise<Blob | null> => {
      const filename = String((layer as ImageLayer).src || "").split("/").pop() || "";
      if (!filename) return null;
      try {
        const buf = await nsLoadBytesIfExists(projectId, `assets/${filename}`);
        if (!buf) return null;
        return new Blob([buf]);
      } catch {
        return null;
      }
    };
    const blobA = await loadBlob(layerA);
    const blobB = await loadBlob(layerB);
    if (!blobA || !blobB) {
      toast({ title: "图片文件找不到了", description: "共享里没有这两张图的文件，重新导入一次再试。" });
      return;
    }
    morphRunningRef.current = true;
    setMorphRunning(true);
    setMorphStatus("正在生成变形…");
    try {
      const { buildMorphPlanFor, morphTransitionsFor, MORPH_FLOATING_IDS, MORPH_STATE_TARGET_IDS } = await import("@/lib/morph");
      const { plan, label } = await buildMorphPlanFor(effectId || "tiles", { blobA, blobB, canvasWidth: canvasW, canvasHeight: canvasH, geometryFlipped });
      setMorphStatus("正在存变形文件…");
      for (const a of plan.assets) {
        try { await nsSave(projectId, `assets/${a.filename}`, a.data); } catch { /* 单张存不上不中断 */ }
      }
      setMorphStatus("正在排时间轴…");
      setDoc((prev) => {
        if (!prev) return prev;
        pushHistory(prev);
        const mergeOverrides = (
          base: Record<string, Array<{ targetId: string; keyPath: string; value: string | number }>> | undefined,
          add: Record<string, Array<{ targetId: string; keyPath: string; value: string | number }>>,
        ) => {
          const out: Record<string, Array<{ targetId: string; keyPath: string; value: string | number }>> = { ...(base || {}) };
          for (const [state, list] of Object.entries(add)) {
            const cur = [...(out[state] || [])];
            for (const o of list) {
              const idx = cur.findIndex((x) => x.targetId === o.targetId && x.keyPath === o.keyPath);
              if (idx >= 0) cur[idx] = o;
              else cur.push(o);
            }
            out[state] = cur;
          }
          return out;
        };
        const stripMorph = (d: CADoc): CADoc => {
          let layers = d.layers.filter((l) => !MORPH_FLOATING_IDS.includes(l.id));
          // 原图可能嵌在别的图层里（连着导图时会嵌套），整树删；A 里嵌着 B 时删 A 就顺带删了 B。
          layers = removeFromTree(layers, idA).layers;
          layers = removeFromTree(layers, idB).layers;
          const nextOverrides: Record<string, Array<{ targetId: string; keyPath: string; value: string | number }>> = {};
          for (const [state, list] of Object.entries(d.stateOverrides || {})) {
            nextOverrides[state] = list.filter((o) => !MORPH_STATE_TARGET_IDS.includes(o.targetId));
          }
          const nextTransitions = ((d.stateTransitions || []) as CAStateTransitions)
            .map((t) => ({ ...t, elements: (t.elements || []).filter((el) => !MORPH_STATE_TARGET_IDS.includes(el.targetId)) }))
            .filter((t) => (t.elements || []).length > 0);
          return { ...d, layers, stateOverrides: nextOverrides, stateTransitions: nextTransitions };
        };
        const nextFloatingBase = stripMorph(prev.docs.floating);
        const nextFloating: CADoc = {
          ...nextFloatingBase,
          layers: [...nextFloatingBase.layers, ...plan.floatingLayers],
          selectedId: "morphTimeline",
          stateOverrides: mergeOverrides(nextFloatingBase.stateOverrides, plan.floatingOverrides),
          stateTransitions: [...(nextFloatingBase.stateTransitions || []), ...morphTransitionsFor()],
        };
        return {
          ...prev,
          activeCA: "floating",
          docs: { ...prev.docs, floating: nextFloating },
        } as ProjectDocument;
      });
      toast({ title: `变形完成（${label}）`, description: `${plan.stats.tileCountA + plan.stats.tileCountB} 块（锁屏 ${plan.stats.tileCountA} 块、解锁 ${plan.stats.tileCountB} 块），首块 ${plan.stats.firstStartSec} 秒、末块 ${plan.stats.lastStartSec} 秒。` });
    } catch (e) {
      console.error("[morph] 人物变形失败", e);
      toast({ title: "人物变形没成", description: e instanceof Error ? e.message : String(e) });
    } finally {
      morphRunningRef.current = false;
      setMorphRunning(false);
      setMorphStatus(null);
    }
  }, [doc, projectId, pushHistory]);

  // 一键深景：选中图片图层（或已生成的深景层）点深景/拖滑杆重生成。
  // 非陀螺仪项目自动转陀螺仪：浮动层进 FLOATING、背景层进 BACKGROUND。
  const runDepthScene = useCallback(async (settingsPatch?: any) => {
    if (depthRunningRef.current) return;
    if (!doc) { toast({ title: "项目还没加载好", description: "等项目打开再点深景。" }); return; }
    const findDeep = (layers: AnyLayer[]): AnyLayer | undefined => {
      for (const l of layers) {
        if ((l as any).depthSettings) return l;
        const f = l.children ? findDeep(l.children) : undefined;
        if (f) return f;
      }
      return undefined;
    };
    const curKey = doc.activeCA;
    const cur = doc.docs[curKey];
    const selected = cur.selectedId ? findById(cur.layers, cur.selectedId) : undefined;
    const existing = findDeep(doc.docs.wallpaper?.layers || []) || findDeep(cur.layers);
    const isRegen = !!(selected as any)?.depthSettings || (!selected && !!existing) || !!settingsPatch;
    const sourceFilename = String(
      (selected as any)?.depthSource ||
      (isRegen ? (existing as any)?.depthSource : "") ||
      (selected?.type === "image" ? String((selected as any).src || "").split("/").pop() : "")
    );
    if (!sourceFilename) {
      if ((existing as any)?.depthRecovered) {
        toast({ title: "旧包没带原图", description: "深景参数已按视差表反推恢复，但包里没有原图，重新生成前先选一张原图图层点深景。" });
      } else {
        toast({ title: "先选一张图片", description: "选中一张图片图层，再点深景按远近切层。" });
      }
      return;
    }
    const settings = { ...((existing as any)?.depthSettings || {}), ...(settingsPatch || {}) };
    depthRunningRef.current = true;
    setDepthRunning(true);
    setDepthStatus("正在准备深景…");
    try {
      const buf = await nsLoadBytesIfExists(projectId, `assets/${sourceFilename}`);
      if (!buf) throw new Error("原图文件找不到了，重新导入一次再试");
      let depthBlob: Blob | null = null;
      const depthMapName = (existing as any)?.depthMap;
      if (isRegen && depthMapName) {
        const db = await nsLoadBytesIfExists(projectId, `assets/${depthMapName}`);
        if (db) depthBlob = new Blob([db]);
      }
      const { buildDepthPlan } = await import("@/lib/depth-scene");
      const plan = await buildDepthPlan({
        blob: new Blob([buf]),
        canvasW: doc.meta.width || 390,
        canvasH: doc.meta.height || 844,
        settings,
        sourceFilename,
        depthBlob,
        onStatus: setDepthStatus,
      });
      setDepthStatus("正在存深景图层…");
      for (const a of plan.assets) {
        await nsSave(projectId, `assets/${a.filename}`, a.data);
      }
      if (!doc.meta.gyroEnabled) {
        try {
          const { getProject, updateProject } = await import("@/lib/storage");
          const proj = await getProject(projectId);
          if (proj) await updateProject({ ...proj, gyroEnabled: true });
        } catch { /* 项目记录更新失败不挡本次生成 */ }
      }
      setDoc((prev) => {
        if (!prev) return prev;
        pushHistory(prev);
        const W = prev.meta.width || 390, H = prev.meta.height || 844;
        const stripDepth = (layers: AnyLayer[]): AnyLayer[] =>
          layers.filter((l) => !(l as any).depthSettings).map((l) =>
            l.children ? { ...l, children: stripDepth(l.children) } : l);
        let bgChildren: AnyLayer[] = [];
        let flChildren: AnyLayer[] = [];
        const wp = prev.docs.wallpaper;
        const wpBg = wp?.layers?.find((l) => l.name === "BACKGROUND");
        const wpFl = wp?.layers?.find((l) => l.name === "FLOATING");
        if (prev.meta.gyroEnabled && wpBg && wpFl) {
          bgChildren = stripDepth(wpBg.children || []);
          flChildren = stripDepth(wpFl.children || []);
        } else {
          bgChildren = stripDepth(prev.docs.background?.layers || []);
          flChildren = stripDepth(prev.docs.floating?.layers || []);
          // 原图层被深景层替代，拿掉（嵌套也删）
          if (selected && !(selected as any).depthSettings) {
            flChildren = removeFromTree(flChildren, selected.id).layers;
            bgChildren = removeFromTree(bgChildren, selected.id).layers;
          }
        }
        if (prev.meta.gyroEnabled && selected && !(selected as any).depthSettings) {
          flChildren = removeFromTree(flChildren, selected.id).layers;
          bgChildren = removeFromTree(bgChildren, selected.id).layers;
        }
        // 图层从 background/floating 搬进 wallpaper 两组，它们的三态
        // 覆盖也要跟着搬（wallpaper 已有的优先）。以前只搬图层不搬
        // 覆盖，生成后预览按模型值画、导出又把旧文档覆盖合并回来，
        // 预览和装机位置大小对不上（2026-12-23 巨人包实证）。
        const mergedOverrides: Record<string, Array<{ targetId: string; keyPath: string; value: string | number }>> = {};
        for (const src of [prev.docs.background?.stateOverrides, prev.docs.floating?.stateOverrides, wp?.stateOverrides]) {
          for (const [state, list] of Object.entries(src || {})) {
            const map = new Map((mergedOverrides[state] || []).map((o) => [`${o.targetId}\n${o.keyPath}`, o]));
            for (const o of list as any[]) map.set(`${o.targetId}\n${o.keyPath}`, o);
            mergedOverrides[state] = [...map.values()];
          }
        }
        const nextWallpaper: CADoc = {
          ...(wp || prev.docs.floating),
          stateOverrides: mergedOverrides,
          layers: [
            { name: "BACKGROUND", id: "background", type: "basic", position: { x: W / 2, y: H / 2 }, size: { w: W, h: H }, children: [...bgChildren, ...plan.backgroundLayers] } as AnyLayer,
            { name: "FLOATING", id: "floating", type: "basic", position: { x: W / 2, y: H / 2 }, size: { w: W, h: H }, children: [...flChildren, ...plan.floatingLayers] } as AnyLayer,
          ],
          selectedId: plan.floatingLayers[0]?.id || plan.backgroundLayers[0]?.id || null,
          wallpaperParallaxGroups: [
            ...((wp?.wallpaperParallaxGroups || []).filter((d: any) => !/^Transform Layer \d+$/.test(d.layerName || ""))),
            ...plan.dicts,
          ],
        } as CADoc;
        return {
          ...prev,
          meta: { ...prev.meta, gyroEnabled: true },
          activeCA: "wallpaper",
          docs: { ...prev.docs, wallpaper: nextWallpaper },
        } as ProjectDocument;
      });
      toast({ title: "深景生成好了", description: "倾斜手机看纵深；检查器里能调层数和幅度，幅度大了会层级分离。" });
    } catch (e) {
      console.error("[depth] 深景失败", e);
      toast({ title: "深景没成", description: e instanceof Error ? e.message : String(e) });
    } finally {
      depthRunningRef.current = false;
      setDepthRunning(false);
      setDepthStatus(null);
    }
  }, [doc, projectId, pushHistory]);


  // 静止浮动（动画页里编辑，变形之后也能改）：不上滑时上下/左右循环动。
  // 统一走外壳（lib/idle.ts planIdleChange）：浮动动画挂铺满父层的外壳上，
  // 图层位置/跳跃关键帧/时间轴 speed 一条不动。以前普通图层直接挂
  // position 循环动画，碰上跳跃就互相盖、被拽回固定位置，碰上时间轴
  // 定格就不动、speed 开关还把时间轴解冻。旧项目直接挂的那条，
  // 编辑时自动换成外壳。
const loadDepthMaskSource = useCallback(async () => {
    if (!doc) return null;
    const findDeep = (layers: AnyLayer[]): AnyLayer | undefined => {
      for (const l of layers) {
        if ((l as any).depthSettings) return l;
        const f = l.children ? findDeep(l.children) : undefined;
        if (f) return f;
      }
      return undefined;
    };
    const existing = findDeep(doc.docs.wallpaper?.layers || []) || findDeep(doc.docs[doc.activeCA]?.layers || []);
    const src = (existing as any)?.depthSource;
    if (!src) return null;
    const buf = await nsLoadBytesIfExists(projectId, `assets/${src}`);
    if (!buf) return null;
    return { url: URL.createObjectURL(new Blob([buf])), mask: (existing as any)?.depthSettings?.depthMask };
  }, [doc, projectId]);

  const setLayerIdleMotion = useCallback((
    layerId: string,
    motion: "none" | "vertical" | "horizontal",
    amplitude = 6,
    durationSeconds = 3.2,
    lockedFloat = true,
    homeFloat = true,
    opts?: { transient?: boolean },
  ) => {
    setDoc((prev) => {
      if (!prev) return prev;
      const key = prev.activeCA;
      const cur = prev.docs[key];
      const plan = planIdleChange({
        layers: cur.layers,
        stateOverrides: cur.stateOverrides,
        selectedId: layerId,
        motion,
        amplitude,
        durationSeconds,
        lockedFloat,
        homeFloat,
        canvasWidth: prev.meta.width || 390,
        canvasHeight: prev.meta.height || 844,
      });
      if (!plan) return prev;
      if (!opts?.transient) pushHistory(prev);
      const nextCur = { ...cur, layers: plan.layers, stateOverrides: plan.stateOverrides } as CADoc;
      return { ...prev, docs: { ...prev.docs, [key]: nextCur } } as ProjectDocument;
    });
  }, [pushHistory]);

  // 跳跃动画：选个图层点一下加上，再点一次去掉；参数在检查器动画页调
  // （跳高/方向/落点/压扁回弹/旋转/空中透明度/时长/跟进度或循环）。
  // 变更怎么算在 lib/jump.ts planJumpChange，这里只管选中层和落文档。
  const applyJump = useCallback((
    settings: JumpSettings | null,
    opts?: { transient?: boolean },
  ): { ok: boolean; error?: string; layerName?: string } => {
    if (!doc) return { ok: false };
    const key = doc.activeCA;
    const cur = doc.docs[key];
    const layer = cur.selectedId ? findById(cur.layers, cur.selectedId) : undefined;
    if (!layer || layer.name === "FLOATING" || layer.name === "BACKGROUND") {
      return { ok: false, error: "先选个图层" };
    }
    const pathTo = (layers: AnyLayer[], id: string): AnyLayer[] | null => {
      for (const l of layers) {
        if (l.id === id) return [l];
        if (l.children?.length) {
          const sub = pathTo(l.children, id);
          if (sub) return [l, ...sub];
        }
      }
      return null;
    };
    const path = pathTo(cur.layers, layer.id) ?? [layer];
    const plan = planJumpChange({
      layer,
      ancestorTimeline: findTimelineHolder(path),
      stateOverrides: cur.stateOverrides,
      stateTransitions: cur.stateTransitions,
      settings,
      geometryFlipped: (doc.meta.geometryFlipped ?? 0) as 0 | 1,
      // 首次加跳跃时采用当前状态里摆好的位置当起点，不然图层弹回
      // 固定位置（摆好的位置在状态覆盖里，不在图层基础位置里）。
      activeState: cur.activeState,
    });
    if (plan.error) return { ok: false, error: plan.error, layerName: layer.name };
    // 旧版浮动直接挂在图层上时，加跳跃会跟它同写 position.y 互相盖。
    // 先把浮动换成外壳（设置原样保留），跳跃再加到外壳里面的图层上，
    // 两个能共存。跳跃 patch 里的动画把旧浮动那条去掉（外壳上有了）。
    const idle = settings ? idleStateOf(cur.layers, layer.id, cur.stateOverrides) : null;
    const idlePlan = idle?.legacyDirect && idle.motion !== "none"
      ? planIdleChange({
          layers: cur.layers,
          stateOverrides: cur.stateOverrides,
          selectedId: layer.id,
          motion: idle.motion,
          amplitude: idle.amplitude,
          durationSeconds: idle.duration,
          lockedFloat: idle.lockedFloat,
          homeFloat: idle.homeFloat,
          canvasWidth: doc.meta.width || 390,
          canvasHeight: doc.meta.height || 844,
        })
      : null;
    const patch = idlePlan && Array.isArray((plan.patch as any).animations)
      ? { ...plan.patch, animations: ((plan.patch as any).animations as any[]).filter((a) => !a.idleMotion) }
      : plan.patch;
    setDoc((prev) => {
      if (!prev) return prev;
      const prevCur = prev.docs[key];
      if (!findById(prevCur.layers, layer.id)) return prev;
      if (!opts?.transient) pushHistory(prev);
      const baseLayers = idlePlan ? idlePlan.layers : prevCur.layers;
      const nextLayers = updateInTree(baseLayers, layer.id, patch as Partial<AnyLayer>);
      // 覆盖合并：外壳 speed 保留，跳跃的 timeOffset 以 plan 为准
      // （去掉跳跃时 plan 里已经清掉，不能被外壳那份带回来）。
      let nextOverrides = plan.stateOverrides;
      if (idlePlan) {
        const merged: Record<string, Array<{ targetId: string; keyPath: string; value: string | number }>> = {};
        for (const [state, list] of Object.entries(idlePlan.stateOverrides)) {
          merged[state] = list.filter((o) => !(o.targetId === layer.id && o.keyPath === "timeOffset"));
        }
        for (const [state, list] of Object.entries(plan.stateOverrides || {})) {
          const curList = [...(merged[state] || [])];
          for (const o of list) {
            const idx = curList.findIndex((x) => x.targetId === o.targetId && x.keyPath === o.keyPath);
            if (idx >= 0) curList[idx] = o;
            else curList.push(o);
          }
          merged[state] = curList;
        }
        nextOverrides = merged;
      }
      const nextCur = {
        ...prevCur,
        layers: nextLayers,
        stateOverrides: nextOverrides,
        stateTransitions: plan.stateTransitions,
      } as CADoc;
      return { ...prev, docs: { ...prev.docs, [key]: nextCur } } as ProjectDocument;
    });
    return { ok: true, layerName: layer.name };
  }, [doc, pushHistory]);

  const toggleJumpAnimation = useCallback(() => {
    if (!doc) return;
    const cur = doc.docs[doc.activeCA];
    const layer = cur.selectedId ? findById(cur.layers, cur.selectedId) : undefined;
    if (!layer || layer.name === "FLOATING" || layer.name === "BACKGROUND") {
      toast({ title: "先选个图层", description: "在图层面板里点选一张图，再点跳跃动画。" });
      return;
    }
    const removing = hasJumpAnimation(layer);
    const r = applyJump(removing ? null : jumpSettingsOf(layer));
    if (!r.ok) {
      toast({ title: "跳跃动画没加上", description: r.error });
      return;
    }
    toast(removing
      ? { title: "跳跃动画去掉了", description: `「${layer.name}」恢复原样。` }
      : { title: "跳跃动画加上了", description: `「${layer.name}」上滑时蹲蓄力、蹦起来、落地回弹。锁屏拖图层定起点，切解锁拖图层定落点；检查器动画页能调跳高、压扁这些。再点一次去掉。` });
  }, [doc, applyJump]);

  const setJumpSettings = useCallback((
    patch: Partial<JumpSettings>,
    opts?: { transient?: boolean },
  ) => {
    if (!doc) return;
    const cur = doc.docs[doc.activeCA];
    const layer = cur.selectedId ? findById(cur.layers, cur.selectedId) : undefined;
    if (!layer || layer.name === "FLOATING" || layer.name === "BACKGROUND") return;
    const next: JumpSettings = { ...jumpSettingsOf(layer), ...patch };
    // 改方向顺手把落点左右摆到对应位置，之后滑杆还能细调。
    if (patch.direction && patch.landX === undefined) {
      next.landX = patch.direction === "left" ? -70 : patch.direction === "right" ? 70 : 0;
    }
    const r = applyJump(next, opts);
    if (!r.ok && r.error && !opts?.transient) {
      toast({ title: "这样切不了", description: r.error });
    }
  }, [doc, applyJump]);

  // 手动拖跳跃图层定起点/落点：锁屏/休眠态拖的是起点，解锁态拖的是
  // 落点。起点就是图层基础位置，落点是基础位置 + 落点偏移，所以拖
  // 起点时基础位置跟着走、落点偏移反着改（落点绝对位置不动）；拖
  // 落点时基础位置不动、只改落点偏移。关键帧按新起点/落点重生成。
  // 这层在各状态的 position 覆盖清掉：位置由基础位置 + 跳跃关键帧
  // 决定，旧覆盖留着会跟动画打架（预览松手弹回老地方）。
  const dragJumpLayer = useCallback((id: string, dx: number, dy: number): boolean => {
    if (!doc) return false;
    const key = doc.activeCA;
    const cur = doc.docs[key];
    const state = cur.activeState || "";
    const target = state.startsWith("Unlock")
      ? "landing"
      : state.startsWith("Locked") || state.startsWith("Sleep")
        ? "start"
        : null;
    if (!target) return false;
    const layer = findById(cur.layers, id);
    if (!layer || !hasJumpAnimation(layer)) return false;
    const geometryFlipped = (doc.meta.geometryFlipped ?? 0) as 0 | 1;
    const settings = jumpDragSettings(jumpSettingsOf(layer), dx, dy, target, geometryFlipped);
    const movedLayer = target === "start"
      ? { ...layer, position: { x: (layer.position?.x ?? 0) + dx, y: (layer.position?.y ?? 0) + dy } }
      : layer;
    const pathTo = (layers: AnyLayer[], targetId: string): AnyLayer[] | null => {
      for (const l of layers) {
        if (l.id === targetId) return [l];
        if (l.children?.length) {
          const sub = pathTo(l.children, targetId);
          if (sub) return [l, ...sub];
        }
      }
      return null;
    };
    const path = pathTo(cur.layers, id) ?? [layer];
    const plan = planJumpChange({
      layer: movedLayer,
      ancestorTimeline: findTimelineHolder(path),
      stateOverrides: cur.stateOverrides,
      stateTransitions: cur.stateTransitions,
      settings,
      geometryFlipped,
    });
    if (plan.error) return false;
    const nextOverrides: Record<string, Array<{ targetId: string; keyPath: string; value: string | number }>> = {};
    for (const [stateName, list] of Object.entries(plan.stateOverrides || {})) {
      nextOverrides[stateName] = list.filter(
        (o) => !(o.targetId === id && (o.keyPath === "position.x" || o.keyPath === "position.y")),
      );
    }
    setDoc((prev) => {
      if (!prev) return prev;
      const prevCur = prev.docs[key];
      if (!findById(prevCur.layers, id)) return prev;
      pushHistory(prev);
      const patch = target === "start"
        ? { ...plan.patch, position: movedLayer.position }
        : plan.patch;
      const nextCur = {
        ...prevCur,
        layers: updateInTree(prevCur.layers, id, patch as Partial<AnyLayer>),
        stateOverrides: nextOverrides,
        stateTransitions: plan.stateTransitions,
      } as CADoc;
      return { ...prev, docs: { ...prev.docs, [key]: nextCur } } as ProjectDocument;
    });
    return true;
  }, [doc, pushHistory]);

  // 变形时间：变形生成之后在动画页里改。解锁/回锁总时长是切换里刷
  // timeOffset 的动画时长；解体结束/合体结束是 A/B 块 scrub 窗口的末端，
  // 按比例缩放该类块所有 scrub 的 keyTimes（三个方案都认名字里的 A/B）。
  const setMorphTiming = useCallback((opts: {
    unlockSeconds?: number;
    relockSeconds?: number;
    dissolveEndSeconds?: number;
    assembleEndSeconds?: number;
  }) => {
    setDoc((prev) => {
      if (!prev) return prev;
      const key = prev.activeCA;
      const cur = prev.docs[key];
      const timeline = findById(cur.layers, "morphTimeline");
      if (!timeline) return prev;
      let nextLayers = cur.layers;
      if (opts.dissolveEndSeconds != null || opts.assembleEndSeconds != null || opts.unlockSeconds != null) {
        const classify = (name: string): "A" | "B" | null => {
          const m = name.match(/^(?:变形|粒子|碎片)(A|B)/);
          return m ? (m[1] as "A" | "B") : null;
        };
        const maxKt = { A: 0, B: 0 };
        const walkMax = (layers: AnyLayer[]) => {
          for (const l of layers) {
            const cls = classify(l.name || "");
            if (cls) {
              for (const a of l.animations || []) {
                if (a.infinite === 0 && a.keyTimes?.length) {
                  maxKt[cls] = Math.max(maxKt[cls], ...a.keyTimes);
                }
              }
            }
            if (l.children?.length) walkMax(l.children);
          }
        };
        walkMax(timeline.children || []);
        // 解体/合体秒数独立设置，不带动解锁总时长（哥哥 2026-12-12 定）。
        // 时间轴总长按两者较大值算：keyTime = 秒数 / 较大值；改一个时另一个
        // 的 keyTime 跟着重算，秒数保持不变。秒数存 doc.morphTiming。
        const stored = (cur as any).morphTiming || {};
        const curDissolve = stored.dissolveEndSeconds ?? Math.round(maxKt.A * 2 * 10) / 10;
        const curAssemble = stored.assembleEndSeconds ?? Math.round(maxKt.B * 2 * 10) / 10;
        const nextDissolve = opts.dissolveEndSeconds ?? curDissolve;
        const nextAssemble = opts.assembleEndSeconds ?? curAssemble;
        const total = Math.max(nextDissolve, nextAssemble, 0.1);
        (cur as any).__nextMorphTiming = {
          dissolveEndSeconds: nextDissolve,
          assembleEndSeconds: nextAssemble,
        };
        const mapKt = (cls: "A" | "B", kt: number): number => {
          const maxKtCls = cls === "A" ? maxKt.A : maxKt.B;
          const endSec = cls === "A" ? nextDissolve : nextAssemble;
          const n = maxKtCls > 0 ? kt / maxKtCls : kt;
          return Math.min(n * (Math.min(endSec, total) / total), 1);
        };
        const walkScale = (layers: AnyLayer[]): AnyLayer[] =>
          layers.map((l) => {
            const cls = classify(l.name || "");
            const animations = cls
              ? (l.animations || []).map((a) =>
                  a.infinite === 0 && a.keyTimes?.length
                    ? { ...a, keyTimes: a.keyTimes.map((kt) => mapKt(cls, kt)) }
                    : a)
              : l.animations;
            return {
              ...l,
              animations,
              children: l.children?.length ? walkScale(l.children) : l.children,
            } as AnyLayer;
          });
        const nextTimeline = { ...timeline, children: walkScale(timeline.children || []) } as AnyLayer;
        const replaceInTree = (layers: AnyLayer[]): AnyLayer[] =>
          layers.map((l) => {
            if (l.id === "morphTimeline") return nextTimeline;
            if (l.children?.length) return { ...l, children: replaceInTree(l.children) } as AnyLayer;
            return l;
          });
        nextLayers = replaceInTree(cur.layers);
      }
      let nextTransitions = cur.stateTransitions;
      if (opts.unlockSeconds != null || opts.relockSeconds != null) {
        const storedT = (cur as any).morphTiming || {};
        const curUnlockDur = (() => {
          const tr = (cur.stateTransitions || []).find(
            (x) => x.fromState === "Locked" && x.toState === "Unlock");
          const el = tr?.elements?.find(
            (e) => e.targetId === "morphTimeline" && e.keyPath === "timeOffset");
          return el?.animation?.duration ?? 2;
        })();
        const unlockBase = opts.unlockSeconds ?? curUnlockDur;
        nextTransitions = (cur.stateTransitions || []).map((t) => {
          const isUnlock = t.toState === "Unlock" && (t.fromState === "Locked" || t.fromState === "Sleep");
          const isRelock = t.fromState === "Unlock" && (t.toState === "Locked" || t.toState === "Sleep");
          if (!isUnlock && !isRelock) return t;
          const dur = isUnlock ? unlockBase : opts.relockSeconds;
          if (dur == null) return t;
          return {
            ...t,
            elements: (t.elements || []).map((el) =>
              el.targetId === "morphTimeline" && el.keyPath === "timeOffset" && el.animation
                ? { ...el, animation: { ...el.animation, duration: dur } }
                : el),
          };
        }) as typeof cur.stateTransitions;
      }
      pushHistory(prev);
      const nextCur = {
        ...cur,
        layers: nextLayers,
        stateTransitions: nextTransitions,
        morphTiming: {
          ...((cur as any).morphTiming || {}),
          ...((cur as any).__nextMorphTiming || {}),
          ...(opts.unlockSeconds != null ? { unlockSeconds: opts.unlockSeconds } : {}),
        },
      } as CADoc;
      delete (cur as any).__nextMorphTiming;
      return { ...prev, docs: { ...prev.docs, [key]: nextCur } } as ProjectDocument;
    });
  }, [pushHistory]);

  // 特效：检查器里点一下加到浮动画布上（雨滴这类环境特效），再点拿掉。
  // 锁屏/桌面开关各管一个态（锁屏 -> Locked/Sleep，桌面 -> Unlock），默认两个都开；
  // 两个都关 = 特效拿掉。特效根图层只认 fx-<特效 id>，和变形那套分开。
  const [effectRunning, setEffectRunning] = useState(false);
  const [effectStatus, setEffectStatus] = useState<string | null>(null);
  const effectRunningRef = useRef(false);

  // 特效态覆盖在 lib/effects/progress.ts：opacity 管锁屏/桌面开关（九个
  // 状态名全写，分态项目也生效），进度开时再加 timeOffset 跟上滑走。

  // 把一份覆盖并进现有覆盖（同 target/keyPath 覆盖旧值）。
  const mergeEffectOverrides = (
    base: Record<string, Array<{ targetId: string; keyPath: string; value: string | number }>>,
    add: Record<string, Array<{ targetId: string; keyPath: string; value: string | number }>>,
  ) => {
    const next = { ...base };
    for (const [state, list] of Object.entries(add)) {
      const cur = [...(next[state] || [])];
      for (const o of list) {
        const idx = cur.findIndex((x) => x.targetId === o.targetId && x.keyPath === o.keyPath);
        if (idx >= 0) cur[idx] = o;
        else cur.push(o);
      }
      next[state] = cur;
    }
    return next;
  };

  // 特效进度切换并进现有切换：先清掉这个特效根图层旧的 timeOffset 元素，
  // 进度开时再加新的；别的图层（开花/变形）的切换元素不动。
  const mergeEffectTransitions = (d: CADoc, rootId: string, progress: boolean, duration: number) => {
    const kept = ((d.stateTransitions || []) as CAStateTransitions)
      .map((t) => ({ ...t, elements: (t.elements || []).filter((el: any) => !(el.targetId === rootId && el.keyPath === "timeOffset")) }))
      .filter((t) => (t.elements || []).length > 0);
    if (!progress) return kept as CADoc["stateTransitions"];
    return [...kept, ...effectProgressTransitionsFor(rootId, duration)] as CADoc["stateTransitions"];
  };

  const stripEffect = (d: CADoc, rootId: string): CADoc => {
    // 特效根可能被静止浮动外壳包着：删特效连外壳一起删，不留空壳，
    // 外壳的 speed 覆盖一起清。
    const wrapperId = idleWrapperIdFor(rootId);
    let layers = removeFromTree(d.layers.filter((l) => l.id !== rootId && l.id !== wrapperId), rootId).layers;
    layers = removeFromTree(layers, wrapperId).layers;
    const nextOverrides: Record<string, Array<{ targetId: string; keyPath: string; value: string | number }>> = {};
    for (const [state, list] of Object.entries(d.stateOverrides || {})) {
      nextOverrides[state] = list.filter((o) => o.targetId !== rootId && o.targetId !== wrapperId);
    }
    return { ...d, layers, stateOverrides: nextOverrides, stateTransitions: mergeEffectTransitions(d, rootId, false, 0) };
  };

  const removeEffect = useCallback((effectId: string) => {
    if (!doc) return;
    const rootId = `fx-${effectId}`;
    setDoc((prev) => {
      if (!prev) return prev;
      pushHistory(prev);
      return {
        ...prev,
        activeCA: "floating",
        docs: { ...prev.docs, floating: stripEffect(prev.docs.floating, rootId) },
      } as ProjectDocument;
    });
  }, [doc, pushHistory]);

  const setEffectStates = useCallback((effectId: string, opts: { locked: boolean; home: boolean; progress?: boolean }) => {
    if (!doc) return;
    const rootId = `fx-${effectId}`;
    // 锁屏/桌面两个开关都关 = 特效拿掉，和主开关关掉一样。
    if (!opts.locked && !opts.home) {
      removeEffect(effectId);
      return;
    }
    setDoc((prev) => {
      if (!prev) return prev;
      const floating = prev.docs.floating;
      // 特效根可能在静止浮动外壳里，整树找。
      const root = findById(floating.layers, rootId);
      if (!root) return prev;
      pushHistory(prev);
      const progress = opts.progress ?? effectProgressOn(root);
      const duration = effectProgressDuration(root);
      const nextRoot = applyEffectProgress(root, progress);
      // 进度关时把旧 timeOffset 覆盖清掉，不然导出还会派生进度切换。
      const baseOverrides: Record<string, Array<{ targetId: string; keyPath: string; value: string | number }>> = {};
      for (const [state, list] of Object.entries(floating.stateOverrides || {})) {
        baseOverrides[state] = progress ? [...list] : list.filter((o) => !(o.targetId === rootId && o.keyPath === "timeOffset"));
      }
      const nextOverrides = mergeEffectOverrides(baseOverrides, effectOverridesFor(rootId, opts.locked, opts.home, progress, duration, getEffectScheme(effectId)?.desktopLoop ? 0 : undefined));
      return {
        ...prev,
        activeCA: "floating",
        docs: {
          ...prev.docs,
          floating: {
            ...floating,
            // updateInTree 是合并 patch：关进度删掉的 timeOffset/actions
            // 要显式写 undefined，不然旧值留着、进度关不掉。
            layers: updateInTree(floating.layers, rootId, {
              ...nextRoot,
              timeOffset: (nextRoot as any).timeOffset,
              actions: (nextRoot as any).actions,
            } as Partial<AnyLayer>),
            stateOverrides: nextOverrides,
            stateTransitions: mergeEffectTransitions(floating, rootId, progress, duration),
          },
        },
      } as ProjectDocument;
    });
  }, [doc, pushHistory, removeEffect]);

  const applyEffect = useCallback(async (effectId: string, opts?: { locked?: boolean; home?: boolean; progress?: boolean }) => {
    if (effectRunningRef.current) return;
    if (!doc) {
      toast({ title: "项目还没加载好", description: "等项目打开再加特效。" });
      return;
    }
    const locked = opts?.locked ?? true;
    const home = opts?.home ?? true;
    const canvasW = doc.meta.width || 390;
    const canvasH = doc.meta.height || 844;
    const geometryFlipped = (doc.meta.geometryFlipped ?? 0) as 0 | 1;
    effectRunningRef.current = true;
    setEffectRunning(true);
    setEffectStatus("正在加特效…");
    try {
      const { buildEffectPlanFor, effectRootId } = await import("@/lib/effects");
      const { plan, label, progressByDefault, desktopLoop } = await buildEffectPlanFor(effectId, { canvasWidth: canvasW, canvasHeight: canvasH, geometryFlipped });
      const rootId = effectRootId(effectId);
      // 导入的特效默认带上滑进度（动画跟着手指走、不循环），内置默认不带；
      // 调用方传了 progress 就听调用方的。
      const progress = opts?.progress ?? progressByDefault;
      const planRoot = plan.floatingLayers.find((l) => l.id === rootId) || plan.floatingLayers[0];
      const duration = planRoot ? effectProgressDuration(planRoot) : 2;
      const floatingLayers = plan.floatingLayers.map((l) => (l.id === rootId ? applyEffectProgress(l, progress) : l));
      setEffectStatus("正在存特效文件…");
      for (const a of plan.assets) {
        try { await nsSave(projectId, `assets/${a.filename}`, a.data); } catch { /* 单张存不上不中断 */ }
      }
      setDoc((prev) => {
        if (!prev) return prev;
        pushHistory(prev);
        const nextFloatingBase = stripEffect(prev.docs.floating, rootId);
        const nextOverrides = mergeEffectOverrides(
          { ...(nextFloatingBase.stateOverrides || {}) },
          effectOverridesFor(rootId, locked, home, progress, duration, desktopLoop ? 0 : undefined),
        );
        const nextFloating: CADoc = {
          ...nextFloatingBase,
          layers: [...nextFloatingBase.layers, ...floatingLayers],
          selectedId: rootId,
          stateOverrides: nextOverrides,
          stateTransitions: mergeEffectTransitions(nextFloatingBase, rootId, progress, duration),
        };
        return {
          ...prev,
          activeCA: "floating",
          docs: { ...prev.docs, floating: nextFloating },
        } as ProjectDocument;
      });
      toast({ title: `特效已加上（${label}）`, description: `锁屏${locked ? "开" : "关"}、桌面${home ? "开" : "关"}${progress ? "，跟着上滑进度走" : ""}，检查器里随时能改。` });
    } catch (e) {
      console.error("[effects] 特效没加上", e);
      toast({ title: "特效没加上", description: e instanceof Error ? e.message : String(e) });
    } finally {
      effectRunningRef.current = false;
      setEffectRunning(false);
      setEffectStatus(null);
    }
  }, [doc, projectId, pushHistory]);

  const moveLayer = useCallback((sourceId: string, beforeId: string | null, position: 'before' | 'after' | 'into' = 'before') => {
    if (!sourceId || sourceId === beforeId) return;
    setDoc((prev) => {
      if (!prev) return prev;
      const key = prev.activeCA;
      const cur = prev.docs[key];
      const docH = prev.meta.height || 844;
      const rootFlip = (prev.meta as any).geometryFlipped ?? 0;

      const absLT = computeAbsoluteLTFor(sourceId, cur.layers, docH, rootFlip);
      const nodeForSize = findById(cur.layers, sourceId);
      const nodeW = nodeForSize?.size?.w ?? 0;
      const nodeH = nodeForSize?.size?.h ?? 0;
      const absCenterX = absLT.left + nodeW / 2;
      const absCenterY = absLT.top + nodeH / 2;

      const removedRes = removeFromTree(cur.layers, sourceId);
      const node = removedRes.removed;
      if (!node) return prev;
      let nextLayers: AnyLayer[] = removedRes.layers;
      if (beforeId) {
        if (position === 'into') {
          nextLayers = insertIntoSelected(nextLayers, beforeId, node);
        } else {
          const ins = insertInTree(nextLayers, beforeId, node, position);
          nextLayers = ins.layers;
          if (!ins.inserted) {
            nextLayers = [...nextLayers, node];
          }
        }
      } else {
        nextLayers = [...nextLayers, node];
      }

      const parentCtx = getParentAbsContextFor(sourceId, nextLayers, docH, rootFlip);
      const localCssLeft = absCenterX - parentCtx.left - nodeW / 2;
      const localCssTop = absCenterY - parentCtx.top - nodeH / 2;
      const newPos = cssToPosition(localCssLeft, localCssTop, node, parentCtx.containerH, parentCtx.useYUp, docH);

      if (newPos.x !== node.position?.x || newPos.y !== node.position?.y) {
        nextLayers = updateInTree(nextLayers, sourceId, { position: newPos });
      }

      pushHistory(prev);
      const nextCur = { ...cur, layers: nextLayers } as CADoc;
      return { ...prev, docs: { ...prev.docs, [key]: nextCur } } as ProjectDocument;
    });
  }, [pushHistory]);

  const addEmitterLayer = useCallback(() => {
    setDoc((prev) => {
      if (!prev) return prev;
      const key = prev.activeCA;
      const cur = prev.docs[key];
      const selId = cur.selectedId || null;
      const canvasW = prev.meta.width || 390;
      const canvasH = prev.meta.height || 844;
      const layer: EmitterLayer = {
        ...addBase('Emitter Layer'),
        position: { x: canvasW / 2, y: canvasH / 2 },
        size: { w: canvasW, h: canvasH },
        emitterPosition: { x: 0, y: 0 },
        emitterSize: { w: 0, h: 0 },
        emitterShape: 'point',
        emitterMode: 'volume',
        renderMode: 'unordered',
        emitterCells: [],
        type: 'emitter',
      };
      const nextLayers = insertIntoSelected(cur.layers, selId, layer);
      const nextCur = { ...cur, layers: nextLayers } as CADoc;
      return { ...prev, docs: { ...prev.docs, [key]: nextCur } } as ProjectDocument;
    });
  }, [addBase]);

  const addTransformLayer = useCallback(() => {
    setDoc((prev) => {
      if (!prev) return prev;
      const key = prev.activeCA;
      const cur = prev.docs[key];
      const selId = cur.selectedId || null;
      const canvasW = prev.meta.width || 390;
      const canvasH = prev.meta.height || 844;
      const parentLayer = findById(cur.layers, cur.selectedId)
      const x = (parentLayer?.size.w || canvasW) / 2;
      const y = (parentLayer?.size.h || canvasH) / 2;
      const layer: TransformLayer = {
        ...addBase('Transform Layer'),
        position: { x, y },
        size: { w: 200, h: 200 },
        type: 'transform',
      };
      const nextLayers = insertIntoSelected(cur.layers, selId, layer);

      const next = { ...cur, layers: nextLayers, selectedId: layer.id };
      return { ...prev, docs: { ...prev.docs, [key]: next } } as ProjectDocument;
    });
  }, [addBase]);

  const addReplicatorLayer = useCallback(() => {
    setDoc((prev) => {
      if (!prev) return prev;
      const key = prev.activeCA;
      const cur = prev.docs[key];
      const selId = cur.selectedId || null;
      const canvasW = prev.meta.width || 390;
      const canvasH = prev.meta.height || 844;
      const parentLayer = findById(cur.layers, cur.selectedId);
      const x = (parentLayer?.size.w || canvasW) / 2;
      const y = (parentLayer?.size.h || canvasH) / 2;
      const layer: ReplicatorLayer = {
        ...addBase('Replicator'),
        position: { x, y },
        size: { w: canvasW, h: canvasH },
        type: 'replicator',
        instanceCount: 5,
        instanceTranslation: { x: 0, y: 0, z: 0 },
        instanceRotation: 0,
        instanceDelay: 0,
      };
      const nextLayers = insertIntoSelected(cur.layers, selId, layer);

      const next = { ...cur, layers: nextLayers, selectedId: layer.id };
      return { ...prev, docs: { ...prev.docs, [key]: next } } as ProjectDocument;
    });
  }, [addBase]);


  // 在某个状态改了图层值（比如解锁石洞放大+透明），其他状态还没记过
  // 这个属性时，把基础图层的值给其他状态记上。不然预览/导出的补值规则
  // 会把解锁的值填到锁屏/休眠，所有状态一个样，点状态图不动、
  // 上滑也没有穿过过程。已经记过的状态不碰。
  const seedOtherStates = (
    cur: CADoc,
    nextState: Record<string, Array<{ targetId: string; keyPath: string; value: number | string }>>,
    id: string,
    changed: Array<{ targetId: string; keyPath: string; value: number | string }>
  ) => {
    const base: any = findById(cur.layers, id);
    if (!base) return;
    const baseValue = (kp: string): number | string | undefined => {
      switch (kp) {
        case 'position.x': return base.position?.x;
        case 'position.y': return base.position?.y;
        case 'zPosition': return base.zPosition ?? 0;
        case 'bounds.size.width': return base.size?.w;
        case 'bounds.size.height': return base.size?.h;
        case 'transform.scale.xy': return base.scale ?? 1;
        case 'transform.rotation.z': return base.rotation ?? 0;
        case 'transform.rotation.x': return base.rotationX ?? 0;
        case 'transform.rotation.y': return base.rotationY ?? 0;
        case 'opacity': return base.opacity ?? 1;
        case 'cornerRadius': return base.cornerRadius ?? 0;
        case 'backgroundColor': return base.backgroundColor;
        default: return undefined;
      }
    };
    for (const st of cur.states || []) {
      if (st === cur.activeState) continue;
      const other = [...(nextState[st] || [])];
      let dirty = false;
      for (const o of changed) {
        if (other.some((x) => x.targetId === id && x.keyPath === o.keyPath)) continue;
        const v = baseValue(o.keyPath);
        if (v === undefined) continue;
        other.push({ targetId: id, keyPath: o.keyPath, value: v });
        dirty = true;
      }
      if (dirty) nextState[st] = other;
    }
  };

  const updateLayer = useCallback((id: string, patch: Partial<AnyLayer>) => {
    setDoc((prev) => {
      if (!prev) return prev;
      const key = prev.activeCA;
      const cur = prev.docs[key];
      // 静止浮动外壳不许写几何（见 selectLayer 注释）：外壳上的位置/
      // 缩放覆盖装机时会和人物自己的叠着算，预览和真机就对不上。
      // 选中已重定向到人物层，这里再兜一层，别的入口也写不进去。
      const targetLayer: any = findById(cur.layers, id);
      if (targetLayer && isIdleWrapper(targetLayer)) {
        const { position, size, scale, rotation, rotationX, rotationY, opacity, zPosition, cornerRadius, ...rest } = patch as any;
        if (!Object.keys(rest).length) return prev;
        patch = rest as Partial<AnyLayer>;
      }
      const shouldOnlyAffectState =
        !!cur.activeState &&
        cur.activeState !== 'Base State' &&
        !('name' in patch) &&
        !('syncStateFrameMode' in patch) &&
        !('syncWWithState' in patch) &&
        !('blendMode' in patch) &&
        !('filters' in patch) &&
        !('children' in patch) &&
        !('animations' in patch);
      if (shouldOnlyAffectState) {
        const p: any = patch;
        const nextState = { ...(cur.stateOverrides || {}) } as Record<string, Array<{ targetId: string; keyPath: string; value: number | string }>>;
        const list = [...(nextState[cur.activeState!] || [])];
        const upd = (keyPath: 'position.x' | 'position.y' | 'zPosition' | 'opacity' | 'bounds.size.width' | 'bounds.size.height' | 'transform.rotation.z' | 'transform.rotation.x' | 'transform.rotation.y' | 'cornerRadius' | 'transform.scale.xy' | 'backgroundColor', value: number | string) => {
          const idx = list.findIndex((o) => o.targetId === id && o.keyPath === keyPath);
          if (idx >= 0) list[idx] = { ...list[idx], value };
          else list.push({ targetId: id, keyPath, value });
        };
        if (p.position && typeof p.position.x === 'number') upd('position.x', p.position.x);
        if (p.position && typeof p.position.y === 'number') upd('position.y', p.position.y);
        if (p.zPosition && typeof p.zPosition === 'number') upd('zPosition', p.zPosition);
        if (p.size && typeof p.size.w === 'number') upd('bounds.size.width', p.size.w);
        if (p.size && typeof p.size.h === 'number') upd('bounds.size.height', p.size.h);
        if (p.scale && typeof p.scale === 'number') upd('transform.scale.xy', p.scale);
        if (typeof p.rotation === 'number') upd('transform.rotation.z', p.rotation as number);
        if (typeof (p as any).rotationX === 'number') upd('transform.rotation.x', (p as any).rotationX as number);
        if (typeof (p as any).rotationY === 'number') upd('transform.rotation.y', (p as any).rotationY as number);
        if (typeof p.opacity === 'number') upd('opacity', p.opacity as number);
        if (typeof (p as any).cornerRadius === 'number') upd('cornerRadius', (p as any).cornerRadius as number);
        if (typeof p.backgroundColor === 'string') upd('backgroundColor', p.backgroundColor);
        nextState[cur.activeState!] = list;
        seedOtherStates(cur, nextState, id, list.filter((o) => o.targetId === id));
        pushHistory(prev);
        const nextCur = { ...cur, stateOverrides: nextState } as CADoc;
        return { ...prev, docs: { ...prev.docs, [key]: nextCur } } as ProjectDocument;
      }
      pushHistory(prev);
      const nextLayers = updateInTree(cur.layers, id, patch);
      const nextCur = { ...cur, layers: nextLayers };
      return { ...prev, docs: { ...prev.docs, [key]: nextCur } } as ProjectDocument;
    });
  }, [pushHistory]);

  const updateLayerTransient = useCallback((id: string, patch: Partial<AnyLayer>) => {
    skipPersistRef.current = true;
    setDoc((prev) => {
      if (!prev) return prev;
      const key = prev.activeCA;
      const cur = prev.docs[key];
      // 同 updateLayer：浮动外壳不写几何，免得预览/装机叠着算。
      const targetLayer: any = findById(cur.layers, id);
      if (targetLayer && isIdleWrapper(targetLayer)) {
        const { position, size, scale, rotation, rotationX, rotationY, opacity, zPosition, cornerRadius, ...rest } = patch as any;
        if (!Object.keys(rest).length) return prev;
        patch = rest as Partial<AnyLayer>;
      }
      // 跟 updateLayer 同一个口径：patch 里带 animations/children（还有
      // name/blendMode/filters 这些）时直接写图层本身，不进状态覆盖。
      // 以前这里没这个判断，Locked/Unlock 态下拖“透明时间”滑块时，
      // instantFade/instantFadeSeconds/animations/children 全被丢掉，
      // 受控滑块的 value 不动，看着就是滑不动、拖了弹回去。
      const shouldOnlyAffectState =
        !!cur.activeState &&
        cur.activeState !== 'Base State' &&
        !('name' in patch) &&
        !('syncStateFrameMode' in patch) &&
        !('syncWWithState' in patch) &&
        !('blendMode' in patch) &&
        !('filters' in patch) &&
        !('children' in patch) &&
        !('animations' in patch);
      if (shouldOnlyAffectState) {
        const p: any = patch;
        const nextState = { ...(cur.stateOverrides || {}) } as Record<string, Array<{ targetId: string; keyPath: string; value: number | string }>>;
        const list = [...(nextState[cur.activeState] || [])];
        const upd = (keyPath: 'position.x' | 'position.y' | 'zPosition' | 'opacity' | 'bounds.size.width' | 'bounds.size.height' | 'transform.rotation.z' | 'transform.rotation.x' | 'transform.rotation.y' | 'cornerRadius' | 'transform.scale.xy', value: number) => {
          const idx = list.findIndex((o) => o.targetId === id && o.keyPath === keyPath);
          if (idx >= 0) list[idx] = { ...list[idx], value };
          else list.push({ targetId: id, keyPath, value });
        };
        if (p.position && typeof p.position.x === 'number') upd('position.x', p.position.x);
        if (p.position && typeof p.position.y === 'number') upd('position.y', p.position.y);
        if (p.zPosition && typeof p.zPosition === 'number') upd('zPosition', p.zPosition);
        if (p.size && typeof p.size.w === 'number') upd('bounds.size.width', p.size.w);
        if (p.size && typeof p.size.h === 'number') upd('bounds.size.height', p.size.h);
        if (p.scale && typeof p.scale === 'number') upd('transform.scale.xy', p.scale);
        if (typeof p.rotation === 'number') upd('transform.rotation.z', p.rotation as number);
        if (typeof (p as any).rotationX === 'number') upd('transform.rotation.x', (p as any).rotationX as number);
        if (typeof (p as any).rotationY === 'number') upd('transform.rotation.y', (p as any).rotationY as number);
        if (typeof p.opacity === 'number') upd('opacity', p.opacity as number);
        if (typeof (p as any).cornerRadius === 'number') upd('cornerRadius', (p as any).cornerRadius as number);
        nextState[cur.activeState] = list;
        seedOtherStates(cur, nextState, id, list.filter((o) => o.targetId === id));
        const nextCur = { ...cur, stateOverrides: nextState } as CADoc;
        return { ...prev, docs: { ...prev.docs, [key]: nextCur } } as ProjectDocument;
      }
      const nextLayers = updateInTree(cur.layers, id, patch);
      const nextCur = { ...cur, layers: nextLayers };
      return { ...prev, docs: { ...prev.docs, [key]: nextCur } } as ProjectDocument;
    });
  }, []);

  // 这层有没有落在某个时间轴里（祖先 speed 0）：有就不用再补时间轴，
  // 祖先的 timeOffset 已经在推它了；自己再补一个 timeOffset 会盖掉祖先的。
  const hasTimelineAncestor = (list: AnyLayer[], targetId: string): boolean => {
    const search = (nodes: AnyLayer[], ancestorSpeed0: boolean): boolean | undefined => {
      for (const n of nodes) {
        if (n.id === targetId) return ancestorSpeed0;
        if (n.children?.length) {
          const r = search(n.children, ancestorSpeed0 || (n as any).speed === 0);
          if (r !== undefined) return r;
        }
      }
      return undefined;
    };
    return search(list, false) ?? false;
  };

  // 一滑就透明的提交入口（检查器“自定义”下拉框用）：一次把三件事都写好——
  // 图层本身（不透明度 scrub + 顶层补时间轴）、状态覆盖（Locked 0 / Unlock 2 / Sleep 0）、
  // 状态切换（解锁 2 秒、回锁 1.6 秒，和 morphTimeline 同款）。
  // 不能只调 updateLayer：updateLayer 只写图层，不写覆盖和切换；
  // 也不能只在图层上补动画：单张静态图层不在任何时间轴里，解锁 scrub 没东西推它。
  const setInstantFade = useCallback((id: string, on: boolean, seconds: number) => {
    setDoc((prev) => {
      if (!prev) return prev;
      const key = prev.activeCA;
      const cur = prev.docs[key];
      const layer = findById(cur.layers, id);
      if (!layer) return prev;
      const hadTimelineAdded = !!(layer as any).instantFadeTimelineAdded;
      const addTimeline = on && (layer as any).speed !== 0 && !hasTimelineAncestor(cur.layers, id);
      const next = applyInstantFade(layer as AnyLayer, on, seconds, { addTimeline });
      pushHistory(prev);
      // 关掉时要把我们写的不透明度覆盖恢复成打开之前的样子（用户之前自己设过的
      // 不透明度不能丢）。打开时先把各态现有的不透明度覆盖抄一份存图层上；
      // 已经存过的不再重抄（重复提交时抄到的会是我们自己写的值）。
      // 只在要补时间轴（= 会写覆盖）的那次才存。
      const prevOrigOpacity = (layer as any).instantFadeOrigOpacity as Record<string, number | null> | undefined;
      let nextOrigOpacity = prevOrigOpacity;
      if (on && (next as any).instantFadeTimelineAdded && !prevOrigOpacity) {
        const cap: Record<string, number | null> = {};
        for (const s of ["Locked", "Unlock", "Sleep"]) {
          const hit = (cur.stateOverrides?.[s] || []).find((o: any) => o.targetId === id && o.keyPath === "opacity");
          cap[s] = hit ? Number(hit.value) : null;
        }
        nextOrigOpacity = cap;
      }
      const nextLayers = updateInTree(cur.layers, id, {
        instantFade: next.instantFade,
        instantFadeSeconds: next.instantFadeSeconds,
        animations: next.animations,
        children: next.children,
        speed: (next as any).speed,
        timeOffset: (next as any).timeOffset,
        actions: (next as any).actions,
        instantFadeTimelineAdded: (next as any).instantFadeTimelineAdded,
        instantFadeOrigTimeline: (next as any).instantFadeOrigTimeline,
        instantFadeOrigOpacity: on ? nextOrigOpacity : undefined,
      } as any);
      // 状态覆盖：打开且补了时间轴就写三态覆盖（timeOffset + 不透明度各一份：
      // Locked 0/1、Unlock 2/0、Sleep 2/0，见 instantFadeTimelineOverrides）；
      // 关掉且以前是我们补的就把这层的 timeOffset 覆盖删掉、不透明度按原件恢复。
      let nextOverrides = cur.stateOverrides;
      let nextTransitions = cur.stateTransitions;
      if (on && (next as any).instantFadeTimelineAdded) {
        const add = instantFadeTimelineOverrides(id);
        const merged: Record<string, Array<{ targetId: string; keyPath: string; value: string | number }>> = { ...(cur.stateOverrides || {}) };
        for (const [state, list] of Object.entries(add)) {
          const curList = [...(merged[state] || [])];
          for (const o of list) {
            const idx = curList.findIndex((x) => x.targetId === o.targetId && x.keyPath === o.keyPath);
            if (idx >= 0) curList[idx] = o;
            else curList.push(o);
          }
          merged[state] = curList;
        }
        nextOverrides = merged;
        // Sleep 的 timeOffset 是 2（不是开花那套的 0），切换不能再用
        // bloomTransitionsFor（它写的是 Sleep 0→2 / 2→0，播起来会先闪一下
        // 再透明/再出现）。先把这层旧的 timeOffset 切换清掉（重复提交和老
        // 版本残留都靠这一步归一），再写一滑就透明自己那套 6 条。
        const wanted = instantFadeTransitionsFor(id);
        let curTr = [...(cur.stateTransitions || [])] as CAStateTransitions;
        curTr = curTr.filter(
          (t) => !((t.elements || []).length > 0 && (t.elements || []).every((e) => e.targetId === id && e.keyPath === "timeOffset")),
        );
        for (const w of wanted) {
          // 去重：带元素的按 (fromState, toState, targetId, keyPath) 判重；
          // 空元素的那两条（Locked↔Sleep）按 (fromState, toState, 空) 判重——
          // 以前只判带元素的，空的那两条每次提交都重复加一条。
          const exists = curTr.some((t) => {
            if (t.fromState !== w.fromState || t.toState !== w.toState) return false;
            const we = w.elements || [];
            const te = t.elements || [];
            if (we.length === 0) return te.length === 0;
            return te.some((e) => e.targetId === id && e.keyPath === "timeOffset");
          });
          if (!exists) curTr.push(w);
        }
        nextTransitions = curTr;
      } else if (!on && hadTimelineAdded) {
        // 剥掉我们加的 timeOffset 覆盖；不透明度按打开时抄的原件恢复
        //（没有原件的就删掉我们写的那几个值，别留 0/1 在那儿，不然关了开关
        // 人影还在 Unlock/Sleep 里透明，等于没关掉）。老版本开的开关没抄过
        // 原件（prevOrigOpacity 为空）：不透明度覆盖一律不动——老版本根本
        // 没写过不透明度覆盖，留着的都是用户自己设的。
        const stripped: Record<string, Array<{ targetId: string; keyPath: string; value: string | number }>> = {};
        for (const [state, list] of Object.entries(cur.stateOverrides || {})) {
          let kept = (list as Array<{ targetId: string; keyPath: string; value: string | number }>).filter((o) => !(o.targetId === id && o.keyPath === "timeOffset"));
          if (prevOrigOpacity) {
            const origVal = prevOrigOpacity[state];
            const withoutOpacity = kept.filter((o) => !(o.targetId === id && o.keyPath === "opacity"));
            if (typeof origVal === "number") {
              withoutOpacity.push({ targetId: id, keyPath: "opacity", value: origVal });
            } else {
              // 没原件：只删我们写的那个值，用户开着开关时自己改过的不动。
              const curOp = kept.find((o) => o.targetId === id && o.keyPath === "opacity");
              if (curOp && Number(curOp.value) !== INSTANT_FADE_STATE_OPACITY[state]) withoutOpacity.push(curOp);
            }
            kept = withoutOpacity;
          }
          stripped[state] = kept;
        }
        nextOverrides = stripped;
        nextTransitions = ((cur.stateTransitions || []) as CAStateTransitions).filter(
          (t) => !((t.elements || []).length > 0 && (t.elements || []).every((e) => e.targetId === id && e.keyPath === "timeOffset")),
        );
      }
      const nextCur = { ...cur, layers: nextLayers, stateOverrides: nextOverrides, stateTransitions: nextTransitions } as CADoc;
      return { ...prev, docs: { ...prev.docs, [key]: nextCur } } as ProjectDocument;
    });
  }, [pushHistory]);

  // 只改基础图层（不管当前切到哪个状态）：铺满十字、iPad 版图片这类“改图层本身”的操作走这里。
  const updateLayerBase = useCallback((id: string, patch: Partial<AnyLayer>) => {
    setDoc((prev) => {
      if (!prev) return prev;
      pushHistory(prev);
      const key = prev.activeCA;
      const cur = prev.docs[key];
      const nextLayers = updateInTree(cur.layers, id, patch);
      const nextCur = { ...cur, layers: nextLayers };
      return { ...prev, docs: { ...prev.docs, [key]: nextCur } } as ProjectDocument;
    });
  }, [pushHistory]);

  // 给图片图层填/换 iPad 版图片（双尺寸导出用）：文件存进共享 assets/，图层上只记文件名。
  const setIpadImageForLayer = useCallback(async (layerId: string, file: File) => {
    if (/image\/gif/i.test(file.type || '') || /\.gif$/i.test(file.name || '')) {
      throw new Error('iPad 版图片不能用 GIF。');
    }
    const { file: fileToUpload, filename } = await convertSvgToPngIfNeeded(file);
    const safe = uniqueAssetFilename(sanitizeFilename(filename) || `image-${Date.now()}.png`);
    try {
      await nsSave(projectId, `assets/${safe}`, fileToUpload);
    } catch { }
    assetCache.set(`${layerId}-ipad`, '');
    updateLayerBase(layerId, { ipadSrc: safe } as Partial<AnyLayer>);
  }, [projectId, updateLayerBase]);

  // 给图片图层填/换某套尺寸的图（多尺寸导出用）：文件存进共享 assets/，图层上只记文件名。
  // 只改基础图层本身（不管当前切到哪个状态），跟 setIpadImageForLayer 同一个路子。
  // iPad 竖屏那套同时写老 ipadSrc（继续认，别弄坏已有项目）。
  const setVariantImageForLayer = useCallback(async (layerId: string, variantId: VariantId, file: File) => {
    if (/image\/gif/i.test(file.type || '') || /\.gif$/i.test(file.name || '')) {
      throw new Error('这套的图片不能用 GIF。');
    }
    const { file: fileToUpload, filename } = await convertSvgToPngIfNeeded(file);
    const safe = uniqueAssetFilename(sanitizeFilename(filename) || `image-${Date.now()}.png`);
    try {
      await nsSave(projectId, `assets/${safe}`, fileToUpload);
    } catch { }
    assetCache.set(`${layerId}-${variantId}`, '');
    setDoc((prev) => {
      if (!prev) return prev;
      pushHistory(prev);
      const key = prev.activeCA;
      const cur = prev.docs[key];
      const target = findById(cur.layers, layerId) as any;
      if (!target || target.type !== "image") return prev;
      const nextVariantSrc = { ...(target.variantSrc || {}), [variantId]: safe };
      const patch: any = { variantSrc: nextVariantSrc };
      if (variantId === "ipadPortrait") patch.ipadSrc = safe;
      const nextLayers = updateInTree(cur.layers, layerId, patch);
      const nextCur = { ...cur, layers: nextLayers };
      return { ...prev, docs: { ...prev.docs, [key]: nextCur } } as ProjectDocument;
    });
  }, [projectId, pushHistory]);

  // 撤掉某套尺寸的图：那套没图就自动用手机那张顶着；iPad 竖屏同时清掉老 ipadSrc。
  const removeVariantImageForLayer = useCallback((layerId: string, variantId: VariantId) => {
    setDoc((prev) => {
      if (!prev) return prev;
      pushHistory(prev);
      const key = prev.activeCA;
      const cur = prev.docs[key];
      const target = findById(cur.layers, layerId) as any;
      if (!target || target.type !== "image") return prev;
      const nextVariantSrc = { ...(target.variantSrc || {}) };
      delete nextVariantSrc[variantId];
      const patch: any = { variantSrc: nextVariantSrc };
      if (variantId === "ipadPortrait") patch.ipadSrc = undefined;
      const nextLayers = updateInTree(cur.layers, layerId, patch);
      const nextCur = { ...cur, layers: nextLayers };
      return { ...prev, docs: { ...prev.docs, [key]: nextCur } } as ProjectDocument;
    });
  }, [pushHistory]);

  // 把手机那套的图层拷到当前这套当底子：三个画布的图片图层里，
  // 还没给当前这套填图的，就把手机那张图（src 的文件名）填进去当那套的图；
  // 已经填过的那套不动。只填图，不改位置/尺寸。
  const copyFromPhoneVariant = useCallback(() => {
    if (activeVariant === "phone") return;
    setDoc((prev) => {
      if (!prev) return prev;
      pushHistory(prev);
      const nextDocs = { ...prev.docs } as ProjectDocument["docs"];
      const fillDoc = (d: CADoc): CADoc => {
        const walk = (list: AnyLayer[]): AnyLayer[] =>
          list.map((l) => {
            let out = l;
            if (l.type === "image" && typeof (l as any).src === "string") {
              const vs = (l as any).variantSrc || {};
              const hasThis = typeof vs[activeVariant] === "string" && vs[activeVariant];
              const hasLegacy = activeVariant === "ipadPortrait" && typeof (l as any).ipadSrc === "string" && (l as any).ipadSrc;
              if (!hasThis && !hasLegacy) {
                const base = (l as any).src.split("/").pop() || (l as any).src;
                const nextVs = { ...vs, [activeVariant]: base };
                const patch: any = { variantSrc: nextVs };
                if (activeVariant === "ipadPortrait") patch.ipadSrc = base;
                out = { ...l, ...patch } as AnyLayer;
              }
            }
            if (Array.isArray((l as any).children)) out = { ...out, children: walk((l as any).children) } as AnyLayer;
            return out;
          });
        return { ...d, layers: walk(d.layers) };
      };
      nextDocs.background = fillDoc(prev.docs.background);
      nextDocs.floating = fillDoc(prev.docs.floating);
      nextDocs.wallpaper = fillDoc(prev.docs.wallpaper);
      return { ...prev, docs: nextDocs } as ProjectDocument;
    });
  }, [activeVariant, pushHistory]);

  const deleteLayer = useCallback((id: string) => {
    setDoc((prev) => {
      if (!prev) return prev;
      pushHistory(prev);
      const key = prev.activeCA;
      const cur = prev.docs[key];
      const collectIds = (node: AnyLayer, out: Set<string>) => {
        out.add(node.id);
        if (node.children?.length) {
          for (const c of node.children) collectIds(c, out);
        }
      };
      const removedIds = new Set<string>();
      const target = findById(cur.layers, id);
      if (target) collectIds(target, removedIds);

      const nextLayers = deleteInTree(cur.layers, id);

      const nextStateOverrides: NonNullable<CADoc['stateOverrides']> = {};
      const curSO = cur.stateOverrides || {};
      for (const [stateName, list] of Object.entries(curSO)) {
        nextStateOverrides[stateName] = (list || []).filter((ov) => !removedIds.has(ov.targetId));
      }

      const nextSelected = cur.selectedId === id || (cur.selectedId ? !containsId(nextLayers, cur.selectedId) : false) ? null : cur.selectedId;
      const nextCur = { ...cur, layers: nextLayers, selectedId: nextSelected, stateOverrides: nextStateOverrides };
      return { ...prev, docs: { ...prev.docs, [key]: nextCur } } as ProjectDocument;
    });
  }, [pushHistory]);

  const copySelectedLayer = useCallback(() => {
    setDoc((prev) => {
      if (!prev) return prev;
      const cur = prev.docs[prev.activeCA];
      const sel = findById(cur.layers, cur.selectedId ?? null);
      if (!sel) return prev;
      const assets = collectReferencedAssets(cur.layers);
      clipboardRef.current = {
        type: 'layers',
        data: [JSON.parse(JSON.stringify(sel)) as AnyLayer],
        view: prev.activeCA,
        assets: Array.from(assets),
      };
      try {
        navigator.clipboard?.writeText?.(JSON.stringify({ __caplay__: true, ...clipboardRef.current }));
      } catch { }
      return prev;
    });
  }, []);

  const pasteFromClipboard = useCallback(async (payload?: any) => {
    if (!doc) return;
    const key = doc.activeCA;
    const projectName = doc.meta.name;
    const cur = doc.docs[key];
    const src = payload && payload.__caplay__ ? payload : clipboardRef.current;
    if (!src || src.type !== 'layers') return;
    // 共享 assets/ 下各画布共用同一批文件，跨画布粘贴不需要复制图片（旧版按画布分文件夹时才需要）。
    void projectName;
    setDoc((prev) => {
      if (!prev) return prev;
      const cloned: AnyLayer[] = (src.data || []).map((layer: AnyLayer) => cloneLayerDeep(layer, cur.layers));
      const idMap = new Map<string, string>();
      const collectMap = (orig: AnyLayer[], copies: AnyLayer[]) => {
        for (let i = 0; i < orig.length; i++) {
          const o = orig[i];
          const c = copies[i];
          if (o && c) {
            idMap.set((o as any).id, (c as any).id);
            if (o.children?.length && c.children?.length) {
              collectMap(o.children, c.children);
            }
          }
        }
      };
      collectMap(src.data as AnyLayer[], cloned);
      pushHistory(prev);
      const next = { ...cur, layers: [...cur.layers, ...cloned], selectedId: cloned[cloned.length - 1]?.id ?? cur.selectedId };
      return { ...prev, docs: { ...prev.docs, [key]: next } } as ProjectDocument;
    });
  }, [pushHistory, doc]);

  const duplicateLayer = useCallback((id?: string) => {
    setDoc((prev) => {
      if (!prev) return prev;
      const key = prev.activeCA;
      const cur = prev.docs[key];
      const targetId = id || cur.selectedId || null;
      if (!targetId) return prev;
      const sel = findById(cur.layers, targetId);
      if (!sel) return prev;
      const cloned = cloneLayerDeep(sel, cur.layers);
      const idMap = new Map<string, string>();
      const buildMap = (o: AnyLayer, c: AnyLayer) => {
        idMap.set((o as any).id, (c as any).id);
        if (o.children?.length && c.children?.length) {
          for (let i = 0; i < o.children.length; i++) buildMap(o.children[i], c.children[i]);
        }
      };
      buildMap(sel, cloned);
      pushHistory(prev);
      const next = { ...cur, layers: [...cur.layers, cloned], selectedId: (cloned as any).id };
      return { ...prev, docs: { ...prev.docs, [key]: next } } as ProjectDocument;
    });
  }, [pushHistory]);

  const undo = useCallback(() => {
    setDoc((current) => {
      if (!current) return current;
      const past = pastRef.current;
      if (past.length === 0) return current;
      const previous = past.pop() as ProjectDocument;
      futureRef.current.push(current);
      return previous;
    });
  }, []);

  const redo = useCallback(() => {
    setDoc((current) => {
      if (!current) return current;
      const future = futureRef.current;
      if (future.length === 0) return current;
      const next = future.pop() as ProjectDocument;
      pastRef.current.push(current);
      return next;
    });
  }, []);

  const setActiveState = useCallback((state: 'Base State' | 'Locked' | 'Unlock' | 'Sleep' | 'Locked Light' | 'Unlock Light' | 'Sleep Light' | 'Locked Dark' | 'Unlock Dark' | 'Sleep Dark') => {
    setDoc((prev) => {
      if (!prev) return prev;
      const key = prev.activeCA;
      const cur = prev.docs[key];
      let nextState = state as any;
      if (state && state !== 'Base State' && cur.appearanceSplit) {
        const isVariant = /\s(Light|Dark)$/.test(String(state));
        if (!isVariant) {
          const suffix = (cur.appearanceMode === 'dark') ? 'Dark' : 'Light';
          nextState = `${state} ${suffix}` as any;
        }
      }
      const next = { ...cur, activeState: nextState };
      return { ...prev, docs: { ...prev.docs, [key]: next } } as ProjectDocument;
    });
  }, []);

  const updateStateOverride = useCallback((targetId: string, keyPath: 'position.x' | 'position.y' | 'bounds.size.width' | 'bounds.size.height' | 'transform.rotation.z' | 'transform.rotation.x' | 'transform.rotation.y' | 'opacity' | 'cornerRadius', value: number) => {
    setDoc((prev) => {
      if (!prev) return prev;
      const key = prev.activeCA;
      const cur = prev.docs[key];
      const state = cur.activeState && cur.activeState !== 'Base State' ? cur.activeState : null;
      if (!state) return prev;
      const next = { ...(cur.stateOverrides || {}) } as Record<string, Array<{ targetId: string; keyPath: string; value: number | string }>>;
      const list = [...(next[state] || [])];
      const idx = list.findIndex((o) => o.targetId === targetId && o.keyPath === keyPath);
      if (idx >= 0) list[idx] = { ...list[idx], value };
      else list.push({ targetId, keyPath, value });
      next[state] = list;
      pushHistory(prev);
      const nextCur = { ...cur, stateOverrides: next } as CADoc;
      return { ...prev, docs: { ...prev.docs, [key]: nextCur } } as ProjectDocument;
    });
  }, [pushHistory]);

  const updateStateOverrideTransient = useCallback((targetId: string, keyPath: 'position.x' | 'position.y' | 'bounds.size.width' | 'bounds.size.height' | 'transform.rotation.z' | 'transform.rotation.x' | 'transform.rotation.y' | 'opacity' | 'cornerRadius', value: number) => {
    skipPersistRef.current = true;
    setDoc((prev) => {
      if (!prev) return prev;
      const key = prev.activeCA;
      const cur = prev.docs[key];
      const state = cur.activeState && cur.activeState !== 'Base State' ? cur.activeState : null;
      if (!state) return prev;
      const next = { ...(cur.stateOverrides || {}) } as Record<string, Array<{ targetId: string; keyPath: string; value: number | string }>>;
      const list = [...(next[state] || [])];
      const idx = list.findIndex((o) => o.targetId === targetId && o.keyPath === keyPath);
      if (idx >= 0) list[idx] = { ...list[idx], value };
      else list.push({ targetId, keyPath, value });
      next[state] = list;
      const nextCur = { ...cur, stateOverrides: next } as CADoc;
      return { ...prev, docs: { ...prev.docs, [key]: nextCur } } as ProjectDocument;
    });
  }, []);

  const updateBatchSpecificStateOverride = useCallback((
    targetIds: string[],
    keyPath: 'position.x' | 'position.y' | 'zPosition' | 'bounds.size.width' | 'bounds.size.height' | 'transform.rotation.z' | 'transform.rotation.x' | 'transform.rotation.y' | 'opacity' | 'cornerRadius',
    valuesByState: Partial<Record<'Base State' | 'Locked' | 'Unlock' | 'Sleep' | 'Locked Light' | 'Unlock Light' | 'Sleep Light' | 'Locked Dark' | 'Unlock Dark' | 'Sleep Dark', number[]>>,
  ) => {
    setDoc((prev) => {
      if (!prev) return prev;
      const key = prev.activeCA;
      const cur = prev.docs[key];
      const next = { ...(cur.stateOverrides || {}) } as Record<string, Array<{ targetId: string; keyPath: string; value: number | string }>>;
      for (const state of Object.keys(valuesByState)) {
        const values = valuesByState[state as keyof typeof valuesByState];
        if (!values) continue;
        const hasAppearanceSplit = cur.appearanceSplit;
        // 状态那栏可能还是空的（新项目没导过包）：没有就新建一栏，别直接返回丢掉整批。
        const nextState = next[hasAppearanceSplit ? `${state} Dark` : state];
        const list = [...(nextState || [])];
        for (let i = 0; i < targetIds.length; i++) {
          const targetId = targetIds[i];
          const value = values[i];
          const idx = list.findIndex((o) => o.targetId === targetId && o.keyPath === keyPath);
          if (idx >= 0) list[idx] = { ...list[idx], value };
          else list.push({ targetId, keyPath, value });
        }
        if (hasAppearanceSplit) {
          next[`${state} Dark`] = list;
          next[`${state} Light`] = list;
        } else {
          next[state] = list;
        }
      }
      pushHistory(prev);
      const nextCur = { ...cur, stateOverrides: next } as CADoc;
      return { ...prev, docs: { ...prev.docs, [key]: nextCur } } as ProjectDocument;
    });
  }, [pushHistory]);

  const toggleLayerVisibility = useCallback((id: string) => {
    setHiddenLayerIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  }, []);

  const value = useMemo<EditorContextValue>(() => ({
    projectId,
    doc,
    setDoc,
    activeCA: doc?.activeCA ?? 'floating',
    setActiveCA: (v) => setDoc((prev) => (prev ? { ...prev, activeCA: v } : prev)),
    savingStatus,
    loadError,
    lastSavedAt,
    flushPersist,
    lastSaveError,
    cleanupAssets,
    addTextLayer,
    addImageLayer,
    addImageLayerFromFile,
    addImageLayerFromBlob,
    replaceImageForLayer,
    replaceEmitterCellImage,
    addEmitterCellImage,
    removeEmitterCell,
    addShapeLayer,
    addGradientLayer,
    addVideoLayerFromFile,
    addVideoLayer,
    convertVideoToFrameLayers,
    runOneClickBloom,
    bloomRunning,
    bloomStatus,
    runMorph,
    setLayerIdleMotion,
    toggleJumpAnimation,
    setJumpSettings,
    dragJumpLayer,
    setMorphTiming,
    morphRunning,
    morphStatus,
    runDepthScene,
    loadDepthMaskSource,
    depthRunning,
    depthStatus,
    applyEffect,
    removeEffect,
    setEffectStates,
    effectRunning,
    effectStatus,
    addEmitterLayer,
    addTransformLayer,
    addReplicatorLayer,
    addLiquidGlassLayer,
    updateLayer,
    updateLayerTransient,
    setInstantFade,
    updateLayerBase,
    setIpadImageForLayer,
    activeVariant,
    setActiveVariant,
    viewDoc,
    viewScale,
    setVariantImageForLayer,
    removeVariantImageForLayer,
    copyFromPhoneVariant,
    selectLayer,
    setCanvasSize,
    activeOrientation,
    switchOrientation,
    openLayerDetailRequest,
    requestOpenLayerDetail,
    deleteLayer,
    copySelectedLayer,
    pasteFromClipboard,
    duplicateLayer,
    moveLayer,
    persist,
    undo,
    redo,
    setActiveState,
    updateStateOverride,
    updateStateOverrideTransient,
    updateBatchSpecificStateOverride,
    animatedLayers,
    setAnimatedLayers,
    hiddenLayerIds,
    toggleLayerVisibility,
  }), [
    projectId,
    doc,
    setDoc,
    savingStatus,
    loadError,
    lastSavedAt,
    flushPersist,
    cleanupAssets,
    addTextLayer,
    addImageLayer,
    addImageLayerFromFile,
    addImageLayerFromBlob,
    replaceImageForLayer,
    addEmitterCellImage,
    removeEmitterCell,
    addShapeLayer,
    addGradientLayer,
    addVideoLayerFromFile,
    addVideoLayer,
    convertVideoToFrameLayers,
    runOneClickBloom,
    bloomRunning,
    bloomStatus,
    runMorph,
    setLayerIdleMotion,
    toggleJumpAnimation,
    setJumpSettings,
    dragJumpLayer,
    setMorphTiming,
    morphRunning,
    morphStatus,
    runDepthScene,
    loadDepthMaskSource,
    depthRunning,
    depthStatus,
    applyEffect,
    removeEffect,
    setEffectStates,
    effectRunning,
    effectStatus,
    addEmitterLayer,
    addTransformLayer,
    addReplicatorLayer,
    addLiquidGlassLayer,
    updateLayer,
    updateLayerTransient,
    setInstantFade,
    updateLayerBase,
    setIpadImageForLayer,
    activeVariant,
    setActiveVariant,
    viewDoc,
    viewScale,
    setVariantImageForLayer,
    removeVariantImageForLayer,
    copyFromPhoneVariant,
    selectLayer,
    setCanvasSize,
    activeOrientation,
    switchOrientation,
    openLayerDetailRequest,
    requestOpenLayerDetail,
    deleteLayer,
    copySelectedLayer,
    pasteFromClipboard,
    duplicateLayer,
    moveLayer,
    persist,
    undo,
    redo,
    setActiveState,
    updateStateOverride,
    updateStateOverrideTransient,
    updateBatchSpecificStateOverride,
    animatedLayers,
    setAnimatedLayers,
    hiddenLayerIds,
    toggleLayerVisibility,
  ]);

  // 加载失败时不渲染空编辑器：显示错误，不设空文档、不触发保存，用户回项目列表重试。
  if (loadError) {
    return (
      <EditorContext.Provider value={value}>
        <div style={{ padding: 24, maxWidth: 560, margin: "0 auto", textAlign: "center" }}>
          <p style={{ fontWeight: 600, marginBottom: 8 }}>项目打不开</p>
          <p style={{ fontSize: 13, color: "#666", wordBreak: "break-all", marginBottom: 16 }}>{loadError}</p>
          <button
            style={{ padding: "8px 16px", border: "1px solid #ccc", borderRadius: 8 }}
            onClick={() => { window.location.href = "/projects"; }}
          >
            返回项目列表
          </button>
        </div>
      </EditorContext.Provider>
    );
  }
  return <EditorContext.Provider value={value}>{children}</EditorContext.Provider>;
}

export function useEditor() {
  const ctx = useContext(EditorContext);
  if (!ctx) throw new Error("useEditor must be used within EditorProvider");
  return ctx;
}
