// 特效「方案」制：每个特效是一个方案文件（见 lib/effects/schemes/）。
// 方案只做一件事：把一个环境特效（比如雨滴）排出来，返回 EffectPlan；
// 主流程（editor-context 的 applyEffect）只认注册表，不管方案内部怎么做。
// 加新特效 = 在 schemes/ 里写一个新文件 + 在 schemes/index.ts 里挂一行，
// 或走检查器里「导入特效」入口导一个 .js，主流程、检查器、导出都不用动。
// 注册表和人物变形（lib/morph）是分开的两张表：特效文件只能进特效列表，
// 变形方案文件只能进变形菜单，互不串。
import type { AnyLayer, CAStateOverride } from "../ca/types";
import type { EffectHelpers } from "./helpers";

export type EffectInput = {
  canvasWidth: number;
  canvasHeight: number;
  geometryFlipped: 0 | 1;
};

export type EffectPlan = {
  // 特效根图层的 id（比如 'fx-rain'）：主流程按它清上一轮、读写锁屏/桌面开关。
  rootId: string;
  // 要存进共享 assets/ 的文件（文件名 + 内容），主流程原样 nsSave。
  assets: { filename: string; data: Blob }[];
  // 追加到浮动画布根目录的图层（根图层在第一位，雨珠是它的 children）。
  floatingLayers: AnyLayer[];
  // 写进三态的覆盖：只写特效根图层的 opacity（锁屏开关 -> Locked/Sleep，桌面开关 -> Unlock）。
  floatingOverrides: Record<string, CAStateOverride[]>;
  stats: {
    dropletCount: number;
    fallSecondsMin: number;
    fallSecondsMax: number;
  };
};

export type EffectScheme = {
  // 唯一标识，小写字母/数字/短横线（比如 'rain'）。
  id: string;
  // 检查器特效列表里显示的名字（比如 '雨滴'）。
  label: string;
  // 一句话说明，列表里显示在名字下面。
  description: string;
  // 加上时默认带上滑进度（动画跟着手指走、不循环）。不写时：导入的特效
  // 默认带，内置的默认不带（雨滴这类环境特效本来就该一直下）。
  progressByDefault?: boolean;
  // 桌面循环层（飘雪/粒子/呼吸光/光环）：锁屏和桌面都动，休眠隐藏。
  // 不写时休眠跟锁屏开关走（老行为，比如雨滴）。
  desktopLoop?: boolean;
  // 生成特效：输入画布尺寸 + 工具箱，返回要加进文档的东西。
  // 注意：方案文件里不要自己 import 项目里的模块（运行时导入的方案文件解析不了
  // @/ 开头的路径），要用的画布工具都在 helpers 里。
  build: (input: EffectInput, helpers: EffectHelpers) => Promise<EffectPlan>;
};
