// 特效注册表：主流程只从这里拿特效。
// 内置特效在 lib/effects/schemes/index.ts 里挂；运行时导入的特效文件
// （检查器里「导入特效」入口）存在 localStorage 里，编辑器打开时自动恢复注册。
// 加新特效不用动这里：写个方案文件，内置的挂进 schemes/index.ts，
// 外来的走「导入特效」入口，都一样进这张表。
// 注意：这张表和人物变形（lib/morph/registry.ts）是分开的——
// 特效文件只能进特效列表，变形方案文件只能进变形菜单，互不串。
import type { EffectScheme } from "./types";
import { BUILTIN_EFFECT_SCHEMES } from "./schemes/index";

const STORAGE_KEY = "caplay-effects";
const ID_RE = /^[a-z0-9][a-z0-9-]*$/;

const runtimeSchemes = new Map<string, EffectScheme>();

export function listEffectSchemes(): EffectScheme[] {
  const map = new Map<string, EffectScheme>();
  for (const s of BUILTIN_EFFECT_SCHEMES) map.set(s.id, s);
  for (const [id, s] of runtimeSchemes) map.set(id, s);
  return [...map.values()];
}

export function getEffectScheme(id: string): EffectScheme | undefined {
  return listEffectSchemes().find((s) => s.id === id);
}

// 是不是运行时导入的特效（不是内置的）：导入的默认带上滑进度。
export function isImportedEffectScheme(id: string): boolean {
  return runtimeSchemes.has(id) && !BUILTIN_EFFECT_SCHEMES.some((s) => s.id === id);
}

function checkScheme(v: unknown): { ok: true; scheme: EffectScheme } | { ok: false; error: string } {
  if (!v || typeof v !== "object") return { ok: false, error: "特效文件没有导出特效对象" };
  const s = v as Partial<EffectScheme>;
  if (typeof s.id !== "string" || !ID_RE.test(s.id)) return { ok: false, error: "特效 id 不对（只认小写字母、数字、短横线）" };
  if (typeof s.label !== "string" || !s.label.trim()) return { ok: false, error: "特效没有名字（label）" };
  if (typeof s.description !== "string") return { ok: false, error: "特效没有说明（description）" };
  if (typeof s.build !== "function") return { ok: false, error: "特效没有 build 方法" };
  return { ok: true, scheme: s as EffectScheme };
}

export function registerEffectScheme(v: unknown): { ok: true; scheme: EffectScheme } | { ok: false; error: string } {
  const checked = checkScheme(v);
  if (!checked.ok) return checked;
  runtimeSchemes.set(checked.scheme.id, checked.scheme);
  return checked;
}

// 从一段特效代码文本里加载特效：文件是用户自己点的 .js，跑在编辑器自己的页面里，
// 跟他导进来的壁纸包一个信任级别——只导自己信得过的文件（比如妹妹写给他的）。
async function loadSchemeFromCode(code: string): Promise<unknown> {
  const url = URL.createObjectURL(new Blob([code], { type: "text/javascript" }));
  try {
    const mod = await import(/* webpackIgnore: true */ url);
    return (mod as any).default ?? (mod as any).scheme ?? mod;
  } finally {
    URL.revokeObjectURL(url);
  }
}

function readStored(): Record<string, { label: string; code: string }> {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

function writeStored(map: Record<string, { label: string; code: string }>) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(map));
  } catch {
    // 存不下（比如 localStorage 满了）也不拦导入，这次会话里能用就行。
  }
}

// 「导入特效」入口：哥哥点一个 .js 特效文件，校验通过就注册进表并存下来，
// 下次打开编辑器自动恢复，不用再导一遍。
export async function importEffectFile(file: File): Promise<{ ok: true; scheme: EffectScheme } | { ok: false; error: string }> {
  let code: string;
  try {
    code = await file.text();
  } catch {
    return { ok: false, error: "特效文件读不出来" };
  }
  let exported: unknown;
  try {
    exported = await loadSchemeFromCode(code);
  } catch (e) {
    return { ok: false, error: `特效文件跑不起来：${e instanceof Error ? e.message : String(e)}` };
  }
  const registered = registerEffectScheme(exported);
  if (!registered.ok) return registered;
  const stored = readStored();
  stored[registered.scheme.id] = { label: registered.scheme.label, code };
  writeStored(stored);
  return registered;
}

// 编辑器打开时恢复之前导入过的特效（失败的跳过，不拦编辑器启动）。
export async function restoreImportedEffects(): Promise<void> {
  const stored = readStored();
  for (const [id, entry] of Object.entries(stored)) {
    try {
      const exported = await loadSchemeFromCode(entry.code);
      const registered = registerEffectScheme(exported);
      if (!registered.ok) console.warn("[effects] 恢复特效失败", id, registered.error);
    } catch (e) {
      console.warn("[effects] 恢复特效失败", id, e);
    }
  }
}
