// 人物变形门面：主流程（editor-context 的 runMorph）只认这里。
// 效果做成「方案」制——每个效果是一个方案文件（lib/morph/schemes/ 里，
// 第一个是切块版 tiles），注册表在 lib/morph/registry.ts 里；
// 加新效果 = 写个方案文件挂进 schemes/index.ts，或走「导入方案」入口导一个 .js，
// 主流程、图层面板、导出都不用动。
import { bloomTransitionsFor } from "./bloom";
import { getMorphScheme } from "./morph/registry";
import { MORPH_HELPERS } from "./morph/helpers";
import type { MorphInput, MorphPlan } from "./morph/types";

export * from "./morph/types";
export {
  listMorphSchemes,
  getMorphScheme,
  registerMorphScheme,
  importSchemeFile,
  restoreImportedSchemes,
} from "./morph/registry";
export { MORPH_HELPERS } from "./morph/helpers";

// 变形时间轴一律叫 morphTimeline（所有方案共用这一个 id；主流程按这个 id
// 清上一轮、生成切换；态里只认它）。
export const MORPH_TIMELINE_ID = "morphTimeline";
// 静止浮动外壳（不上滑时上下/左右循环动）：主流程生成变形时按选项包在时间轴外层。
export const MORPH_IDLE_ROOT_ID = "morphIdleRoot";
export const MORPH_FLOATING_IDS = [MORPH_TIMELINE_ID, MORPH_IDLE_ROOT_ID];
// 浮动外壳的 speed 覆盖也算变形这套的：重做变形时一起清，不留指向
// 已删外壳的旧覆盖。
export const MORPH_STATE_TARGET_IDS = [MORPH_TIMELINE_ID, MORPH_IDLE_ROOT_ID];

// 按方案 id 生成变形：找不到方案就报错，主流程弹 toast。
export async function buildMorphPlanFor(effectId: string, input: MorphInput): Promise<{ plan: MorphPlan; schemeId: string; label: string }> {
  const scheme = getMorphScheme(effectId);
  if (!scheme) throw new Error(`变形方案找不到了：${effectId}`);
  const plan = await scheme.build(input, MORPH_HELPERS);
  return { plan, schemeId: scheme.id, label: scheme.label };
}

// 导出给编辑器预览/导出复用：和一键开花同一套切换（解锁 2 秒、回锁 1.6 秒）。
export function morphTransitionsFor() {
  return bloomTransitionsFor(MORPH_TIMELINE_ID, true);
}
