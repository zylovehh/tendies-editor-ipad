// 特效工具箱：方案文件（不管是内置的还是运行时导入的）要用的工具都在这里，
// 由主流程在调 build 之前一次性备好，方案只管拿来用，不用自己 import。
import { decodeToCanvas, canvasToBlob } from "../bloom";

export type EffectHelpers = {
  decodeToCanvas: typeof decodeToCanvas;
  canvasToBlob: typeof canvasToBlob;
};

export const EFFECT_HELPERS: EffectHelpers = {
  decodeToCanvas,
  canvasToBlob,
};
