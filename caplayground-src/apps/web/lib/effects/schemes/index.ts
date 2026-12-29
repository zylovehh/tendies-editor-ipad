// 内置特效清单（玻璃雨滴 + 伦敦雨夜 + 桌面循环层四件；加新特效写个方案文件再挂一行）。
import { rainScheme } from "./rain";
import { londonRainScheme } from "./london-rain";
import {
  desktopSnowScheme, desktopParticlesScheme, desktopBreathingScheme, desktopHaloScheme,
} from "./desktop-loop";
import type { EffectScheme } from "../types";

export const BUILTIN_EFFECT_SCHEMES: EffectScheme[] = [
  rainScheme, londonRainScheme,
  desktopSnowScheme, desktopParticlesScheme, desktopBreathingScheme, desktopHaloScheme,
];
