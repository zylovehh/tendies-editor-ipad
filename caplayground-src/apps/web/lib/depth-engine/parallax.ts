// 深景引擎：视差计算（前后景不同位移量，陀螺仪视差参数）
//
// 规则：前景动得最多，背景动得最少，漂浮层居中。位移以点为单位，x 为主方向，y 取 x 的 0.75。
// 输出的 dict 结构与现有代码的 GyroParallaxDictionary 一致（axis / image / keyPath / layerName /
// mapMaxTo / mapMinTo / title / view），引擎不 import 那个类型，避免拉入编辑器运行时依赖。
// 注意：前景 dict 的 view 写 'Foreground'（与文档归属一致）；该值是否被安装路径认，仍需装机验证。

import type { DepthRole } from './depth-analysis';

export type ParallaxDict = {
  axis: 'x' | 'y';
  image: string;
  keyPath: 'position.x' | 'position.y';
  layerName: string;
  mapMaxTo: number;
  mapMinTo: number;
  title: string;
  view: string;
};

export const PARALLAX_FACTORS: Record<DepthRole, number> = {
  background: 0.25,
  floating: 0.5,
  foreground: 1,
};

// 前景点最大位移（点）：前景 ±32（x）/ ±24（y），背景 ±8/±6，漂浮 ±16/±12。
export const PARALLAX_MAX_SHIFT_X = 32;
export const PARALLAX_MAX_SHIFT_Y = 24;

export function parallaxDisplacement(role: DepthRole): { x: number; y: number } {
  const f = PARALLAX_FACTORS[role];
  return {
    x: Math.round(PARALLAX_MAX_SHIFT_X * f),
    y: Math.round(PARALLAX_MAX_SHIFT_Y * f),
  };
}

function viewForRole(role: DepthRole): string {
  if (role === 'background') return 'Background';
  if (role === 'floating') return 'Floating';
  return 'Foreground';
}

function titleForRole(role: DepthRole): string {
  if (role === 'background') return 'Background';
  if (role === 'floating') return 'Floating';
  return 'Foreground';
}

// 每层 x、y 各一条 dict；image 固定为 'null' 字符串，与现有解析器的缺省值一致。
export function buildParallaxDicts(layers: Array<{ layerName: string; role: DepthRole }>): ParallaxDict[] {
  const out: ParallaxDict[] = [];
  for (const layer of layers) {
    const d = parallaxDisplacement(layer.role);
    out.push({
      axis: 'x',
      image: 'null',
      keyPath: 'position.x',
      layerName: layer.layerName,
      mapMaxTo: d.x,
      mapMinTo: -d.x,
      title: titleForRole(layer.role),
      view: viewForRole(layer.role),
    });
    out.push({
      axis: 'y',
      image: 'null',
      keyPath: 'position.y',
      layerName: layer.layerName,
      mapMaxTo: d.y,
      mapMinTo: -d.y,
      title: titleForRole(layer.role),
      view: viewForRole(layer.role),
    });
  }
  return out;
}
