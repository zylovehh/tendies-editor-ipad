// 导出用：从内存图层现场生成 CAML，不再读已存的 .ca 文件。
// 生成逻辑与旧版保存时的 CAML 生成保持一致（根图层、状态分 Light/Dark 归一到基础态、
// 只导出 opacity/cornerRadius/zPosition 三类过渡），导出格式不变。
// 图片/发射器 src 在导出时写回 assets/<文件名>（内存里只存文件名）。

import { serializeCAML } from "@/lib/ca/serialize/serializeCAML";
import { normalizeIdleWrappers } from "@/lib/idle";
import { bakedTransitionAnimation, holdThenFlipTransitionAnimation, transitionDurationFor } from "@/lib/ca/transition-anim";
import { effectiveStateValue } from "@/lib/ca/state-value";
import type { AnyLayer } from "@/lib/ca/types";
import type { ProjectJsonDoc, ProjectJsonMeta } from "@/lib/project-json";

export const INDEX_XML = `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0">\n<dict>\n  <key>rootDocument</key>\n  <string>main.caml</string>\n</dict>\n</plist>`;
export const ASSET_MANIFEST = `<?xml version="1.0" encoding="UTF-8"?>\n\n<caml xmlns="http://www.apple.com/CoreAnimation/1.0">\n  <MicaAssetManifest>\n    <modules type="NSArray"/>\n  </MicaAssetManifest>\n</caml>`;

function basename(p: string): string {
  return (p || "").split("/").pop() || p || "";
}

function rewriteSrcForExport(layers: AnyLayer[]): AnyLayer[] {
  const walk = (list: AnyLayer[]): AnyLayer[] =>
    list.map((l: any) => {
      const out: any = { ...l };
      if (l.type === "image" && typeof l.src === "string") out.src = `assets/${basename(l.src)}`;
      if (l.type === "emitter" && Array.isArray(l.emitterCells)) {
        out.emitterCells = l.emitterCells.map((c: any) => (typeof c.src === "string" ? { ...c, src: `assets/${basename(c.src)}` } : c));
      }
      if (Array.isArray(l.children)) out.children = walk(l.children);
      return out;
    });
  return walk(layers);
}

function mapVariantToBaseOverrides(docPart: ProjectJsonDoc): Record<string, Array<{ targetId: string; keyPath: string; value: string | number }>> {
  const baseStates = ["Locked", "Unlock", "Sleep"] as const;
  const out: Record<string, Array<{ targetId: string; keyPath: string; value: string | number }>> = {};
  let mode: "Light" | "Dark";
  const as = String(docPart.activeState || "");
  if (/\sDark$/.test(as)) mode = "Dark";
  else if (/\sLight$/.test(as)) mode = "Light";
  else if (docPart.appearanceMode === "dark") mode = "Dark";
  else mode = "Light";
  const src = (docPart.stateOverrides || {}) as Record<string, Array<{ targetId: string; keyPath: string; value: string | number }>>;
  for (const base of baseStates) {
    // 基础态和分态两边合并，分态同 target/keyPath 优先。只挑一边会把
    // 写在另一边的覆盖丢掉（特效开关以前只写基础态，项目有分态覆盖时
    // 导出就丢了特效的桌面关，2026-12-22 实证）。
    const merged = new Map<string, { targetId: string; keyPath: string; value: string | number }>();
    for (const o of src[base] || []) merged.set(`${o.targetId}\n${o.keyPath}`, o);
    for (const o of src[`${base} ${mode}`] || []) merged.set(`${o.targetId}\n${o.keyPath}`, o);
    out[base] = [...merged.values()];
  }
  return out;
}

function buildTransitions(
  stateNames: string[] | undefined,
  overrides: Record<string, Array<{ targetId: string; keyPath: string; value: string | number }>> | undefined,
  layers?: AnyLayer[],
) {
  const result: Array<{ fromState: string; toState: string; elements: Array<{ targetId: string; keyPath: string; animation?: any }> }> = [];
  if (!overrides) return result;
  // 位置/尺寸/缩放/旋转也要切换：以前只给 opacity/cornerRadius/zPosition，
  // position.x/y 三态覆盖没切换元素，上滑时透明度平滑走、人物位置却
  // 一格一格跳，就是抖（2026-12-23 build75 真机仍抖实证：巨人包三笠
  // 飞下巴靠 position 覆盖，导出里一条位置切换都没有）。timeOffset/speed
  // 是时间轴自己的，另走下面的专用切换，不进这里。
  // speed 绝不能慢慢插值：speed 是图层本地时间的倍率，上滑 scrub 时
  // speed 从 1 慢慢推向 0，本地时间倒退、浮动相位来回跳，上滑就抖。
  // 只删切换元素不够——没有切换元素时状态控制器自己按进度插值状态值
  // （2026-12-23 巨人对照包只删 speed 切换、状态值还在，真机仍抖）。
  // 所以 speed 给保持型切换：全程保持起始值、末尾一下翻过去，
  // 见 transition-anim 的 holdThenFlipTransitionAnimation。
  const excluded = new Set(["timeOffset", "speed"]);
  const names = (stateNames || []).filter((n) => n && n !== "Base State");
  // 各态值全一样的覆盖是没有变化的（比如树透明度三态都是 1），
  // 生成切换动画也是白播一通，9140 原包里也没有，跳过。
  const valueByTargetKey = new Map<string, Map<string, string | number>>();
  for (const st of names) {
    for (const o of overrides[st] || []) {
      const key = `${o.targetId}\n${o.keyPath}`;
      const m = valueByTargetKey.get(key) ?? new Map<string, string | number>();
      m.set(st, o.value);
      valueByTargetKey.set(key, m);
    }
  }
  const isNoOp = (targetId: string, keyPath: string) => {
    const m = valueByTargetKey.get(`${targetId}\n${keyPath}`);
    if (!m) return true;
    // 只在每个态都有值、且值全一样时才算没变化；只在一两个态里出现时不瞎跳过
    //（缺的那态按预览口径补值，补完可能不一样）。
    if (names.some((st) => !m.has(st))) return false;
    const vals = names.map((st) => m.get(st));
    return vals.every((v) => v === vals[0]);
  };
  // 自己带透明度关键帧动画的图层（黑遮罩，透明度靠时间轴 scrub 推）：
  // 切换里再给它加弹簧会跟 scrub 打架，9140 视频版里它也没有切换元素。
  const scrubDrivenOpacity = new Set<string>();
  const walk = (list: AnyLayer[] | undefined) => {
    for (const l of list || []) {
      if ((l.animations || []).some((a) => a?.enabled && a.keyPath === "opacity" && Array.isArray(a.values) && a.values.length > 1)) {
        scrubDrivenOpacity.add(l.id);
      }
      if (l.children?.length) walk(l.children);
    }
  };
  walk(layers);
  // 图层模型值：某态没写覆盖时按预览/属性组同一口径补（Locked 沿用、
  // Unlock 不外填、都没有才模型值），切换的起止值也要按同一个有效值
  // 算，不然烘焙曲线起止和状态值对不上、切完跳一下。
  const modelValue = new Map<string, number>();
  const walkModel = (list: AnyLayer[] | undefined) => {
    for (const l of list || []) {
      const anyL = l as any;
      modelValue.set(`${l.id}\nopacity`, typeof anyL.opacity === "number" ? anyL.opacity : 1);
      modelValue.set(`${l.id}\ncornerRadius`, typeof anyL.cornerRadius === "number" ? anyL.cornerRadius : 0);
      modelValue.set(`${l.id}\nzPosition`, typeof anyL.zPosition === "number" ? anyL.zPosition : 0);
      modelValue.set(`${l.id}\nspeed`, typeof anyL.speed === "number" ? anyL.speed : 1);
      modelValue.set(`${l.id}\nposition.x`, typeof anyL.position?.x === "number" ? anyL.position.x : 0);
      modelValue.set(`${l.id}\nposition.y`, typeof anyL.position?.y === "number" ? anyL.position.y : 0);
      modelValue.set(`${l.id}\nbounds.size.width`, typeof anyL.size?.w === "number" ? anyL.size.w : 0);
      modelValue.set(`${l.id}\nbounds.size.height`, typeof anyL.size?.h === "number" ? anyL.size.h : 0);
      // 缩放/旋转模型值认图层自己的（折叠后人物缩放/旋转就在模型里），
      // 写死 1/0 会让缺态的过渡起止和属性组、预览对不上。
      for (const kp of ["transform.scale", "transform.scale.xy"]) {
        modelValue.set(`${l.id}\n${kp}`, typeof anyL.scale === "number" ? anyL.scale : 1);
      }
      modelValue.set(`${l.id}\ntransform.scale.x`, typeof anyL.scaleX === "number" ? anyL.scaleX : (typeof anyL.scale === "number" ? anyL.scale : 1));
      modelValue.set(`${l.id}\ntransform.scale.y`, typeof anyL.scaleY === "number" ? anyL.scaleY : (typeof anyL.scale === "number" ? anyL.scale : 1));
      modelValue.set(`${l.id}\ntransform.rotation.z`, typeof anyL.rotation === "number" ? anyL.rotation : 0);
      modelValue.set(`${l.id}\ntransform.rotation.x`, typeof anyL.rotationX === "number" ? anyL.rotationX : 0);
      modelValue.set(`${l.id}\ntransform.rotation.y`, typeof anyL.rotationY === "number" ? anyL.rotationY : 0);
      if (l.children?.length) walkModel(l.children);
    }
  };
  walkModel(layers);
  // 显式状态对 + 烘焙关键帧，不再用默认弹簧 + 通配切换：上滑 scrub 时
  // 弹簧时长被反复重算、进度映射不单调，画面抖（2026-12-23 真机实证，
  // 根子在导出默认弹簧）。写法照伦敦雨夜原包，见 lib/ca/transition-anim。
  const pairKeys = new Set<string>();
  for (const st of names) {
    for (const o of overrides[st] || []) {
      if (excluded.has(o.keyPath) || typeof o.value !== "number" || isNoOp(o.targetId, o.keyPath)) continue;
      if (o.keyPath === "opacity" && scrubDrivenOpacity.has(o.targetId)) continue;
      pairKeys.add(`${o.targetId}\n${o.keyPath}`);
    }
  }
  for (const fromState of names) {
    for (const toState of names) {
      if (fromState === toState) continue;
      const els: Array<{ targetId: string; keyPath: string; animation: any }> = [];
      for (const key of pairKeys) {
        const [targetId, keyPath] = key.split("\n");
        const m = valueByTargetKey.get(key);
        const numeric: Partial<Record<string, number>> = {};
        for (const [st, v] of m ?? []) if (typeof v === "number") numeric[st] = v;
        const from = effectiveStateValue(numeric, fromState, modelValue.get(key));
        const to = effectiveStateValue(numeric, toState, modelValue.get(key));
        if (typeof from !== "number" || typeof to !== "number" || from === to) continue;
        els.push({ targetId, keyPath, animation: bakedTransitionAnimation(keyPath, from, to, transitionDurationFor(fromState, toState)) });
      }
      for (const [key, m] of valueByTargetKey) {
        const [targetId, keyPath] = key.split("\n");
        if (keyPath !== "speed") continue;
        const fromRaw = m.get(fromState);
        const toRaw = m.get(toState);
        const from = typeof fromRaw === "number" ? fromRaw : modelValue.get(key);
        const to = typeof toRaw === "number" ? toRaw : modelValue.get(key);
        if (typeof from !== "number" || typeof to !== "number" || from === to) continue;
        els.push({ targetId, keyPath, animation: holdThenFlipTransitionAnimation(keyPath, from, to, transitionDurationFor(fromState, toState)) });
      }
      if (els.length) result.push({ fromState, toState, elements: els });
    }
  }
  // timeOffset 切换（开花时间轴）：解锁 2 秒刷过去、回锁 1.6 秒刷回来，
  // 和 9140 原包一致；播完摘掉（removedOnCompletion=1），靠目标态的模型值留住。
  const timeTargets = new Set<string>();
  for (const st of names) {
    for (const o of overrides[st] || []) {
      if (o.keyPath === "timeOffset") timeTargets.add(o.targetId);
    }
  }
  const valOf = (targetId: string, state: string) => {
    const found = (overrides[state] || []).find((o) => o.targetId === targetId && o.keyPath === "timeOffset");
    return found ? found.value : undefined;
  };
  for (const targetId of timeTargets) {
    const locked = valOf(targetId, "Locked");
    const unlock = valOf(targetId, "Unlock");
    const sleep = valOf(targetId, "Sleep");
    if (typeof locked !== "number" || typeof unlock !== "number" || typeof sleep !== "number") continue;
    const el = (from: number, to: number, dur: number) => ({
      targetId,
      keyPath: "timeOffset",
      animation: { type: "CABasicAnimation", keyPath: "timeOffset", duration: dur, fillMode: "both", removedOnCompletion: 1 as const, fromValue: from, toValue: to },
    });
    result.push({ fromState: "Locked", toState: "Unlock", elements: [el(locked, unlock, 2)] });
    result.push({ fromState: "Sleep", toState: "Unlock", elements: [el(sleep, unlock, 2)] });
    result.push({ fromState: "Unlock", toState: "Locked", elements: [el(unlock, locked, 1.6)] });
    result.push({ fromState: "Unlock", toState: "Sleep", elements: [el(unlock, sleep, 1.6)] });
  }
  // timeOffset 切换只有进出 Unlock 的四条；Locked↔Sleep 没有任何元素时
  // （Floating 那种：树透明度三态全是 1）补两条空的，和 9140 原包的
  // 6 条对得上。已有同名对（上面烘焙切换生成的）就不重复补。
  if (timeTargets.size > 0) {
    for (const [f, t] of [["Locked", "Sleep"], ["Sleep", "Locked"]] as const) {
      if (!result.some((r) => r.fromState === f && r.toState === t)) {
        result.push({ fromState: f, toState: t, elements: [] });
      }
    }
  }
  // 同一状态对只能有一条 LKStateTransition（伦敦原包就是一条装全部
  // 元素）：以前烘焙切换和 timeOffset 切换各写一条同名对，系统只认
  // 其中一条时另一条的元素就跳变。合并成一条。
  const merged: typeof result = [];
  for (const r of result) {
    const existing = merged.find((m) => m.fromState === r.fromState && m.toState === r.toState);
    if (existing) existing.elements.push(...r.elements);
    else merged.push({ ...r, elements: [...r.elements] });
  }
  return merged;
}

export function buildCaText(
  meta: ProjectJsonMeta,
  key: "background" | "floating" | "wallpaper",
  caDocInput: ProjectJsonDoc
): { mainCaml: string; indexXml: string; assetManifest: string } {
  // 脏浮动外壳折叠兜底：文档没走过 normalizeDoc（查看器导入等）时
  // 导出前也折一遍，外壳覆盖折进人物层，和预览同一套数值。
  const idleFixed = normalizeIdleWrappers(
    (caDocInput.layers as AnyLayer[]) || [],
    caDocInput.stateOverrides || {},
  );
  const caDoc: ProjectJsonDoc = {
    ...caDocInput,
    layers: idleFixed.layers,
    stateOverrides: idleFixed.stateOverrides,
  };
  const rootBase: AnyLayer = {
    id: meta.id,
    name: key === "background" ? "Background" : key === "floating" ? "Floating" : "Root Layer",
    type: "basic",
    position: { x: Math.round((meta.width || 0) / 2), y: Math.round((meta.height || 0) / 2) },
    size: { w: meta.width || 0, h: meta.height || 0 },
    geometryFlipped: meta.geometryFlipped ?? 0,
    children: rewriteSrcForExport((caDoc.layers as AnyLayer[]) || []),
  } as any;
  const root = key === "floating" ? rootBase : { ...rootBase, backgroundColor: meta.background };
  // 状态名必须和覆盖值一起归一到基础态：覆盖值已由 mapVariantToBaseOverrides
  // 归成 Locked/Unlock/Sleep，状态名若原样留 "Locked Light" 等六态，
  // serializeCAML 按状态名查覆盖值一条都对不上，导出的 LKState 全是空的，
  // 主管不驱动 timeOffset，装机画面冻在初始帧不动（2026-12-21 看石穿海实证：
  // Background 六态全空、Floating 基础三态正常，所以只有背景不动）。
  const outputStates = ["Locked", "Unlock", "Sleep"];
  const outputOverrides = mapVariantToBaseOverrides(caDoc);
  // 深景层补三态属性组：能动包每张深景图都有 position/尺寸/opacity 三态同值，
  // 缺了系统可能不驱动视差。已有覆盖的不重复加。
  {
    const walkDepth = (list: any[]) => {
      for (const l of list || []) {
        if (l.depthSettings && Array.isArray(l.children)) {
          for (const c of l.children) {
            if (c.type !== "image") continue;
            const vals: Array<[string, number]> = [
              ["position.x", c.position?.x ?? 0], ["position.y", c.position?.y ?? 0],
              ["bounds.size.width", c.size?.w ?? 0], ["bounds.size.height", c.size?.h ?? 0],
              ["opacity", c.opacity ?? 1],
            ];
            for (const st of outputStates) {
              for (const [keyPath, value] of vals) {
                if (!(outputOverrides[st] || []).some((o) => o.targetId === c.id && o.keyPath === keyPath)) {
                  (outputOverrides[st] = outputOverrides[st] || []).push({ targetId: c.id, keyPath, value });
                }
              }
            }
          }
        }
        if (Array.isArray(l.children)) walkDepth(l.children);
      }
    };
    walkDepth((caDoc.layers as any[]) || []);
  }
  const transitions = buildTransitions(outputStates as any, outputOverrides as any, (caDoc.layers as AnyLayer[]) || []);
  // 视差表只给单文件陀螺仪（wallpaper.ca，照蜘蛛侠 style 写法）：
  // 已有条目用已有的、缺哪层现补哪层；深景条目下限抬升到真机能动的
  // 量级（Background ±15 / Floating ±30，保中心）；view 按图层实际
  // 所在组强制改对。分层导出不传视差表、不写 style。
  const parallaxDicts: any[] | undefined = key === "wallpaper" ? (() => {
const cx = (meta.width || 390) / 2, cy = (meta.height || 844) / 2;
const depthLayers: Array<{ layer: any; view: string }> = [];
const viewOf = new Map<string, string>();
const collect = (list: any[], view: string) => {
  for (const l of list || []) {
    const v = l.name === "BACKGROUND" ? "Background" : l.name === "FLOATING" ? "Floating" : view;
    if (l.name) viewOf.set(l.name, v);
    if (l.depthSettings) depthLayers.push({ layer: l, view: v });
    if (Array.isArray(l.children)) collect(l.children, v);
  }
};
collect((caDoc.layers as any[]) || [], "Background");
const dicts: any[] = (caDoc.wallpaperParallaxGroups || []).map((d: any) => ({ ...d }));
const has = (name: string, axis: string) => dicts.some((d) => d.layerName === name && d.axis === axis);
let bgCount = 0;
for (const { layer: l, view: v } of depthLayers) {
  const amp = v === "Floating" ? (l.depthSettings.nearAmp ?? 30) : bgCount++ === 0 ? (l.depthSettings.farAmp ?? 15) : (l.depthSettings.midAmp ?? 15);
  const px = l.position?.x ?? cx, py = l.position?.y ?? cy;
  if (!has(l.name, "x")) dicts.push({ axis: "x", image: "null", keyPath: "position.x", layerName: l.name, mapMaxTo: px + amp, mapMinTo: px - amp, title: "New Gyro Effect", view: v });
  if (!has(l.name, "y")) dicts.push({ axis: "y", image: "null", keyPath: "position.y", layerName: l.name, mapMaxTo: py + amp, mapMinTo: py - amp, title: "New Gyro Effect", view: v });
}
const depthNames = new Set(depthLayers.map(({ layer }) => layer.name));
for (const d of dicts) {
  const actualView = viewOf.get(d.layerName);
  if (actualView) d.view = actualView;
  if (!depthNames.has(d.layerName)) continue;
  const floor = d.view === "Floating" ? 30 : 15;
  const center = (Number(d.mapMaxTo) + Number(d.mapMinTo)) / 2;
  const amp = Math.max(Math.abs(Number(d.mapMaxTo) - Number(d.mapMinTo)) / 2, floor);
  d.mapMaxTo = center + amp;
  d.mapMinTo = center - amp;
}
return dicts.length ? dicts : caDoc.wallpaperParallaxGroups;
  })() : undefined;

  if (key === "wallpaper" && parallaxDicts?.length) {
    // 单文件包三态靠属性组按图层名寻址、视差也按图层名写 position：
    // 1) 同名图层改唯一名，不然属性组/视差全打到第一张同名图上；
    // 2) 视差映射是绝对坐标（照蜘蛛侠包：中心±幅度），编辑器里新建
    //    的条目默认 -50..50、BACKGROUND/FLOATING 幅度条目也是 ±v，
    //    不校正中心的话整层被拽到画布角上、倾斜时大幅横跳，就是抖；
    // 3) 同一层 position 既被视差写、又被三态属性组写（上滑飞下巴
    //    那种）时两个写者打架：把视差挪到一层铺满画布的外壳上，
    //    图层自己的三态位置不动（照蜘蛛侠 Transform 外壳写法）。
    const cx = (meta.width || 390) / 2, cy = (meta.height || 844) / 2;
    const seenNames = new Map<string, number>();
    const uniquify = (list: any[]) => {
      for (const l of list || []) {
        if (l.name) {
          const n = (seenNames.get(l.name) || 0) + 1;
          seenNames.set(l.name, n);
          if (n > 1) l.name = `${l.name} ${n}`;
        }
        if (Array.isArray(l.children)) uniquify(l.children);
      }
    };
    uniquify((root as any).children || []);
    const layerByName = new Map<string, any>();
    const indexLayers = (list: any[]) => {
      for (const l of list || []) {
        if (l.name && !layerByName.has(l.name)) layerByName.set(l.name, l);
        if (Array.isArray(l.children)) indexLayers(l.children);
      }
    };
    indexLayers((root as any).children || []);
    const stateVals = (targetId: string, keyPath: string) =>
      outputStates.map((st) => (outputOverrides[st] || []).find((o) => o.targetId === targetId && o.keyPath === keyPath)?.value)
        .filter((v) => typeof v === "number") as number[];
    const wrapIds = new Set<string>();
    for (const d of parallaxDicts) {
      const layer = layerByName.get(d.layerName);
      if (!layer) continue;
      const amp = Math.abs(Number(d.mapMaxTo) - Number(d.mapMinTo)) / 2;
      const center = (Number(d.mapMaxTo) + Number(d.mapMinTo)) / 2;
      const isGroup = d.layerName === "BACKGROUND" || d.layerName === "FLOATING";
      const vals = stateVals(layer.id, d.keyPath);
      const stateMoves = vals.length > 1 && Math.max(...vals) !== Math.min(...vals);
      if (!isGroup && stateMoves && (d.keyPath === "position.x" || d.keyPath === "position.y")) {
        wrapIds.add(layer.id);
        d.layerName = `${layer.name} Parallax`;
        const c = d.keyPath === "position.x" ? cx : cy;
        d.mapMaxTo = c + amp;
        d.mapMinTo = c - amp;
      } else if (Math.abs(center) < 0.001 && amp > 0) {
        // 映射中心在 0：按图层模型位置（组按画布中心）校正。
        const c = isGroup ? (d.keyPath === "position.x" ? cx : cy)
          : d.keyPath === "position.x" ? (layer.position?.x ?? cx)
          : d.keyPath === "position.y" ? (layer.position?.y ?? cy) : center;
        d.mapMaxTo = c + amp;
        d.mapMinTo = c - amp;
      }
    }
    if (wrapIds.size) {
      const wrapWalk = (list: any[]): any[] => (list || []).map((l) => {
        const out = Array.isArray(l.children) ? { ...l, children: wrapWalk(l.children) } : l;
        if (!wrapIds.has(l.id)) return out;
        return {
          id: `${l.id}-parallaxWrap`, name: `${l.name} Parallax`, type: "basic",
          position: { x: cx, y: cy }, size: { w: meta.width || 390, h: meta.height || 844 },
          opacity: 1, zPosition: l.zPosition ?? 0, children: [out],
        };
      });
      (root as any).children = wrapWalk((root as any).children || []);
    }
  }
  let caml = serializeCAML(
    root,
    { id: meta.id, name: meta.name, width: meta.width, height: meta.height, background: meta.background, geometryFlipped: meta.geometryFlipped ?? 0 } as any,
    outputStates,
    outputOverrides,
    transitions as any,
    // 视差表只给单文件陀螺仪（wallpaper.ca，照蜘蛛侠 style 写法）：
    // 已有条目用已有的、缺哪层现补哪层（旧逻辑只在整表为空时补，表里只剩
    // 背景条目时近景没视差、倾斜不动）；深景条目下限抬升到真机能动的量级
    // （Background ±15 / Floating ±30，保中心），旧项目存的 2/5/9 小幅度
    // 不用重新生成、导出直接能动。view 按图层实际所在组强制改对。
    // 分层导出（background/floating，普通壁纸）不传视差表、不写 style。
    parallaxDicts,
    key === "floating" ? "Floating" : key === "background" ? "Background" : undefined
  );
  if (caDoc.camlHeaderComments) {
    caml = caml.replace('<?xml version="1.0" encoding="UTF-8"?>', `<?xml version="1.0" encoding="UTF-8"?>\n${caDoc.camlHeaderComments}`);
  }
  return { mainCaml: caml, indexXml: INDEX_XML, assetManifest: ASSET_MANIFEST };
}
