// 人物变形「方案」制：每个变形效果是一个方案文件（见 lib/morph/schemes/）。
// 方案只做一件事：把两张透明 PNG 的变形排出来，返回 MorphPlan；
// 主流程（editor-context 的 runMorph）只认注册表，不管方案内部怎么做。
// 加新效果 = 在 schemes/ 里写一个新文件 + 在 schemes/index.ts 里挂一行，
// 主流程、图层面板、导出都不用动。
import type { AnyLayer, CAStateOverride } from "../ca/types";
import type { MorphHelpers } from "./helpers";

export type MorphInput = {
  blobA: Blob;
  blobB: Blob;
  canvasWidth: number;
  canvasHeight: number;
  geometryFlipped: 0 | 1;
};

export type MorphPlan = {
  // 要存进共享 assets/ 的文件（文件名 + 内容），主流程原样 nsSave。
  assets: { filename: string; data: Blob }[];
  // 追加到浮动画布根目录的图层（时间轴在第一位，其余按绘制顺序排）。
  floatingLayers: AnyLayer[];
  // 写进三态的覆盖：按态名分，只写时间轴 timeOffset（别的图层一律不写）。
  floatingOverrides: Record<string, CAStateOverride[]>;
  stats: {
    cellCount: number;
    tileCountA: number;
    tileCountB: number;
    firstStartSec: number;
    lastStartSec: number;
    imgAW: number;
    imgAH: number;
    imgBW: number;
    imgBH: number;
  };
};

export type MorphScheme = {
  // 唯一标识，小写字母/数字/短横线（比如 'tiles'、'particles'）。
  id: string;
  // 菜单里显示的名字（比如 '切块变形'）。
  label: string;
  // 一句话说明，菜单里显示在名字下面。
  description: string;
  // 生成变形：输入两张图 + 工具箱，返回要加进文档的东西。
  // 注意：方案文件里不要自己 import 项目里的模块（运行时导入的方案文件解析不了
  // @/ 开头的路径），要用的画布/时间轴工具都在 helpers 里。
  build: (input: MorphInput, helpers: MorphHelpers) => Promise<MorphPlan>;
};
