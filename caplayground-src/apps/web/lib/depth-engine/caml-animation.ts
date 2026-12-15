// 深景引擎：动画转换（生成 CAML 动画配置）
//
// 输出格式与导出器 serializeLayer 一致：CAKeyframeAnimation，属性顺序与导出器相同。
// 关键：position.y 的值一律先按设计坐标（距顶）给，再按目标文档的 geometryFlipped 换算成文件值，
// 换算后四舍五入（与导出器一致）；position.x 不换算，只取整。

import { fromTopToFileY, type GeometryFlipped } from './coordinates';

export type KeyframeAnimationSpec = {
  keyPath: 'position.x' | 'position.y';
  // position.y 用距顶值；position.x 直接用 x 值。
  fromTopValues: number[];
  durationSeconds: number;
  infinite?: boolean;
  speed?: number;
  calculationMode?: 'linear' | 'discrete';
  timingFunction?: 'linear' | 'easeIn' | 'easeOut' | 'easeInEaseOut';
};

export type KeyframeAnimationModel = {
  enabled: boolean;
  keyPath: 'position.x' | 'position.y';
  values: number[];
  durationSeconds: number;
  infinite: 0 | 1;
  speed: number;
  calculationMode: 'linear' | 'discrete';
  timingFunction: 'linear' | 'easeIn' | 'easeOut' | 'easeInEaseOut';
};

// 距顶值 → 文件值（position.y 按文档 flip 换算；position.x 直接取整）。
export function toFileValues(
  spec: KeyframeAnimationSpec,
  geometryFlipped: GeometryFlipped,
  canvasHeight = 844
): number[] {
  if (spec.keyPath === 'position.y') {
    return spec.fromTopValues.map((v) => fromTopToFileY(v, geometryFlipped, canvasHeight));
  }
  return spec.fromTopValues.map((v) => Math.round(v));
}

// 与现有图层动画模型结构一致的模型版（供将来接导出器时直接喂 buildCaText 的图层用）。
export function keyframeAnimationModel(
  spec: KeyframeAnimationSpec,
  geometryFlipped: GeometryFlipped,
  canvasHeight = 844
): KeyframeAnimationModel {
  return {
    enabled: true,
    keyPath: spec.keyPath,
    values: toFileValues(spec, geometryFlipped, canvasHeight),
    durationSeconds: spec.durationSeconds,
    infinite: spec.infinite === false ? 0 : 1,
    speed: spec.speed ?? 1,
    calculationMode: spec.calculationMode ?? 'linear',
    timingFunction: spec.timingFunction ?? 'linear',
  };
}

// 直接可用的 <animation> 片段（供前景文档 builder 与 ca 文档 builder 使用）。
export function renderKeyframeAnimationXml(
  spec: KeyframeAnimationSpec,
  geometryFlipped: GeometryFlipped,
  key = 'animation-0',
  canvasHeight = 844
): string {
  const values = toFileValues(spec, geometryFlipped, canvasHeight);
  const infinite = spec.infinite !== false;
  const repeatAttrs = infinite ? ' repeatCount="inf" repeatDuration="inf"' : ` repeatDuration="${spec.durationSeconds}"`;
  const valuesXml = values.map((v) => `<integer value="${v}"/>`).join('');
  return (
    `<animation key="${key}" type="CAKeyframeAnimation" keyPath="${spec.keyPath}" autoreverses="0" beginTime="1e-100" ` +
    `duration="${spec.durationSeconds}" speed="${spec.speed ?? 1}" removedOnCompletion="0"${repeatAttrs} ` +
    `calculationMode="${spec.calculationMode ?? 'linear'}" timingFunction="${spec.timingFunction ?? 'linear'}">` +
    `<values>${valuesXml}</values></animation>`
  );
}
