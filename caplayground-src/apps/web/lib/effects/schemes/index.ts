// 内置特效清单（玻璃雨滴 + 伦敦雨夜；加新特效写个方案文件再挂一行）。
import { rainScheme } from "./rain";
import { londonRainScheme } from "./london-rain";
import type { EffectScheme } from "../types";

export const BUILTIN_EFFECT_SCHEMES: EffectScheme[] = [rainScheme, londonRainScheme];
