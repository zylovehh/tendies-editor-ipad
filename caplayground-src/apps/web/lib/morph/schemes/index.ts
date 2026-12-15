// 内置变形方案清单：加新效果就写一个方案文件（见 schemes/tiles.ts 的样子），
// 再在这里挂一行。主流程、图层面板、导出都不用动。
import { tilesScheme } from "./tiles";
import { particlesScheme } from "./particles";
import { shardsScheme } from "./shards";
import type { MorphScheme } from "../types";

export const BUILTIN_MORPH_SCHEMES: MorphScheme[] = [tilesScheme, particlesScheme, shardsScheme];
