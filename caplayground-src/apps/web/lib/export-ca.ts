// 导出用：从内存图层现场生成 CAML，不再读已存的 .ca 文件。
// 生成逻辑与旧版保存时的 CAML 生成保持一致（根图层、状态分 Light/Dark 归一到基础态、
// 只导出 opacity/cornerRadius/zPosition 三类过渡），导出格式不变。
// 图片/发射器 src 在导出时写回 assets/<文件名>（内存里只存文件名）。

import { serializeCAML } from "@/lib/ca/serialize/serializeCAML";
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
    const prefer = `${base} ${mode}`;
    out[base] = src[prefer] || src[base] || [];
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
  const allowed = new Set(["opacity", "cornerRadius", "zPosition"]);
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
    //（缺的那态序列化时会按模型值补，补完可能不一样）。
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
  for (const st of names) {
    const ovs = (overrides[st] || []).filter((o) => allowed.has(o.keyPath) && !isNoOp(o.targetId, o.keyPath) && !(o.keyPath === "opacity" && scrubDrivenOpacity.has(o.targetId)));
    if (ovs.length === 0) continue;
    const els = ovs.map((o) => ({ targetId: o.targetId, keyPath: o.keyPath, animation: { type: "CASpringAnimation", damping: 50, mass: 2, stiffness: 300, velocity: 0, mica_autorecalculatesDuration: 1, keyPath: o.keyPath, duration: 0.8, fillMode: "backwards" } }));
    result.push({ fromState: "*", toState: st, elements: els });
    result.push({ fromState: st, toState: "*", elements: els });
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
  // 只有显式切换、没有通配切换时（Floating 那种：树透明度三态全是 1），
  // 补两条空的 Locked↔Sleep，和 9140 原包的 6 条对得上。
  const hasWildcard = result.some((t) => t.fromState === "*" || t.toState === "*");
  if (timeTargets.size > 0 && !hasWildcard) {
    result.push({ fromState: "Locked", toState: "Sleep", elements: [] });
    result.push({ fromState: "Sleep", toState: "Locked", elements: [] });
  }
  return result;
}

export function buildCaText(
  meta: ProjectJsonMeta,
  key: "background" | "floating" | "wallpaper",
  caDoc: ProjectJsonDoc
): { mainCaml: string; indexXml: string; assetManifest: string } {
  const rootBase: AnyLayer = {
    id: meta.id,
    name: "Root Layer",
    type: "basic",
    position: { x: Math.round((meta.width || 0) / 2), y: Math.round((meta.height || 0) / 2) },
    size: { w: meta.width || 0, h: meta.height || 0 },
    geometryFlipped: meta.geometryFlipped ?? 0,
    children: rewriteSrcForExport((caDoc.layers as AnyLayer[]) || []),
  } as any;
  const root = key === "floating" ? rootBase : { ...rootBase, backgroundColor: meta.background };
  const outputStates = (caDoc as any).states as any;
  const outputOverrides = mapVariantToBaseOverrides(caDoc);
  const transitions = buildTransitions(outputStates as any, outputOverrides as any, (caDoc.layers as AnyLayer[]) || []);
  let caml = serializeCAML(
    root,
    { id: meta.id, name: meta.name, width: meta.width, height: meta.height, background: meta.background, geometryFlipped: meta.geometryFlipped ?? 0 } as any,
    outputStates,
    outputOverrides,
    transitions as any,
    caDoc.wallpaperParallaxGroups
  );
  if (caDoc.camlHeaderComments) {
    caml = caml.replace('<?xml version="1.0" encoding="UTF-8"?>', `<?xml version="1.0" encoding="UTF-8"?>\n${caDoc.camlHeaderComments}`);
  }
  return { mainCaml: caml, indexXml: INDEX_XML, assetManifest: ASSET_MANIFEST };
}
