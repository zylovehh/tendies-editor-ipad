// 特效门面：主流程（editor-context 的 applyEffect）只认这里。
// 特效做成「方案」制——每个特效是一个方案文件（lib/effects/schemes/ 里，
// 第一个是雨滴 rain），注册表在 lib/effects/registry.ts 里；
// 加新特效 = 写个方案文件挂进 schemes/index.ts，或走检查器「导入特效」入口导一个 .js，
// 主流程、检查器、导出都不用动。
import { getEffectScheme, isImportedEffectScheme } from "./effects/registry";
import { EFFECT_HELPERS } from "./effects/helpers";
import type { EffectInput, EffectPlan } from "./effects/types";

export * from "./effects/types";
export {
  listEffectSchemes,
  getEffectScheme,
  registerEffectScheme,
  importEffectFile,
  restoreImportedEffects,
  isImportedEffectScheme,
} from "./effects/registry";
export {
  applyEffectProgress,
  effectProgressDuration,
  effectProgressOn,
  effectOverridesFor,
  effectProgressTransitionsFor,
} from "./effects/progress";
export { EFFECT_HELPERS } from "./effects/helpers";

// 特效根图层 id：一律叫 fx-<特效 id>（比如雨滴是 fx-rain）；
// 主流程按这个 id 清上一轮、读写锁屏/桌面开关。
export function effectRootId(effectId: string): string {
  return `fx-${effectId}`;
}

// 按特效 id 生成特效：找不到特效就报错，主流程弹 toast。
export async function buildEffectPlanFor(effectId: string, input: EffectInput): Promise<{ plan: EffectPlan; schemeId: string; label: string; progressByDefault: boolean; desktopLoop: boolean }> {
  const scheme = getEffectScheme(effectId);
  if (!scheme) throw new Error(`特效找不到了：${effectId}`);
  const plan = await scheme.build(input, EFFECT_HELPERS);
  if (!plan || plan.rootId !== effectRootId(effectId) || !Array.isArray(plan.floatingLayers)) {
    throw new Error(`特效 ${effectId} 生成的东西不对（根图层 id 须是 ${effectRootId(effectId)}）`);
  }
  return {
    plan,
    schemeId: scheme.id,
    label: scheme.label,
    // 导入的特效默认带上滑进度，内置的默认不带；方案自己写了就听方案的。
    progressByDefault: scheme.progressByDefault ?? isImportedEffectScheme(effectId),
    desktopLoop: scheme.desktopLoop === true,
  };
}
