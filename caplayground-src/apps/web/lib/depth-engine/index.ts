// 深景引擎：总装线（新文件，引擎各模块的唯一组装口）
//
// 流程：切图验收（调用方先做 acceptCutout，本线只认验收结果）→ 深度分析（定层级与遮挡）
// → 视差计算（前后景不同位移）→ 三文档生成（Background / Floating 用 ca-document 的
// CAPlayground 结构，Foreground 用 foreground-document 的标准前景文档结构）→ 校验输出。
// 本线不碰 DOM、不碰 UI、不碰导出器文件；导出接线见 run-test-package.ts（按
// ExportDialog.exportTendies 的模板+覆盖流程组包，只多覆盖一个 Foreground.ca）。
//
// 注意：现有导出器 buildCaText / serializeCAML 依赖浏览器 DOM（document.implementation），
// 无法在离线脚本里跑；本引擎的两个 builder 都是字符串版，与导出器输出的文档结构一致，
// 因此离线 runner 可以直接用它们组包，格式与导出器输出相同。

export * from './coordinates';
export * from './segmentation';
export * from './depth-analysis';
export * from './parallax';
export * from './caml-animation';
export * from './ca-document';
export * from './foreground-document';

import { analyzeDepth, type DepthLayerInput, type DepthPlan, type DepthRole } from './depth-analysis';
import { buildParallaxDicts, type ParallaxDict } from './parallax';
import { buildCaDocument, type CaDocumentInput } from './ca-document';
import { buildForegroundDocument } from './foreground-document';
import type { KeyframeAnimationSpec } from './caml-animation';
import type { SubjectCutout } from './segmentation';

export type EngineStateName = 'Locked' | 'Unlock' | 'Sleep';

export type EngineLayerState = {
  x?: number;
  fromTop?: number;
  opacity?: number;
};

export type EngineLayerDesign = {
  id: string;
  name: string;
  filename: string;
  role: DepthRole;
  pointWidth: number;
  pointHeight: number;
  centerX: number;
  // 设计坐标：距顶（编辑器里看到的样子）。
  centerFromTop: number;
  hasAlpha: boolean;
  opacity?: number;
  animations?: KeyframeAnimationSpec[];
  states?: Partial<Record<EngineStateName, EngineLayerState>>;
  // 调用方 acceptCutout 的验收结果；前景层必须有。
  cutout?: SubjectCutout;
};

export type EngineInput = {
  canvasWidth?: number;
  canvasHeight?: number;
  backgroundColor?: string;
  layers: EngineLayerDesign[];
};

export type EngineDoc = { mainCaml: string; indexXml: string; assetManifest: string };

export type EngineOutput = {
  plan: DepthPlan;
  backgroundDoc: EngineDoc;
  floatingDoc: EngineDoc;
  foregroundDoc: EngineDoc;
  parallaxDicts: ParallaxDict[];
  backgroundFiles: string[];
  floatingFiles: string[];
  foregroundFiles: string[];
  warnings: string[];
};

function toDepthInput(l: EngineLayerDesign): DepthLayerInput {
  return {
    id: l.id,
    name: l.name,
    filename: l.filename,
    role: l.role,
    pointWidth: l.pointWidth,
    pointHeight: l.pointHeight,
    centerX: l.centerX,
    centerFromTop: l.centerFromTop,
    hasAlpha: l.hasAlpha,
    opacity: l.opacity,
  };
}

function splitStateMaps(layers: EngineLayerDesign[]) {
  const positions: NonNullable<CaDocumentInput['statePositions']> = {};
  const opacities: NonNullable<CaDocumentInput['stateOpacity']> = {};
  for (const l of layers) {
    if (!l.states) continue;
    for (const state of ['Locked', 'Unlock', 'Sleep'] as const) {
      const st = l.states[state];
      if (!st) continue;
      if (st.x !== undefined || st.fromTop !== undefined) {
        (positions[state] ??= {})[l.id] = {
          x: st.x ?? l.centerX,
          fromTop: st.fromTop ?? l.centerFromTop,
        };
      }
      if (st.opacity !== undefined) {
        (opacities[state] ??= {})[l.id] = st.opacity;
      }
    }
  }
  return { positions, opacities };
}

export function runDepthEngine(input: EngineInput): EngineOutput {
  const canvasWidth = input.canvasWidth ?? 390;
  const canvasHeight = input.canvasHeight ?? 844;
  const warnings: string[] = [];

  // 前置验收：前景层必须有切图验收结果；漂浮层必须带 alpha。
  for (const l of input.layers) {
    if (l.role === 'foreground' && !l.cutout) {
      throw new Error(`前景层缺少切图验收结果（先走 acceptCutout）：${l.filename}`);
    }
    if (l.role === 'foreground' && l.cutout) {
      warnings.push(...l.cutout.warnings.map((w) => `${l.filename}：${w}`));
    }
    if (l.role === 'floating' && !l.hasAlpha) {
      throw new Error(`漂浮层必须带 alpha 通道（透明底）：${l.filename}`);
    }
  }

  const plan = analyzeDepth(input.layers.map(toDepthInput), canvasWidth, canvasHeight);
  const errors = plan.checks.filter((c) => c.level === 'error' && !c.ok);
  if (errors.length > 0) {
    throw new Error(`深度分析未通过：${errors.map((e) => e.detail).join('；')}`);
  }
  for (const c of plan.checks.filter((x) => x.level === 'warning' && !x.ok)) {
    warnings.push(`${c.rule}：${c.detail}`);
  }

  const byRole = (role: DepthRole) => input.layers.filter((l) => l.role === role);
  const toCaInput = (layers: EngineLayerDesign[], backgroundColor?: string): CaDocumentInput => {
    const { positions, opacities } = splitStateMaps(layers);
    return {
      layers: layers.map((l) => ({
        id: l.id,
        name: l.name,
        filename: l.filename,
        pointWidth: l.pointWidth,
        pointHeight: l.pointHeight,
        centerX: l.centerX,
        centerFromTop: l.centerFromTop,
        opacity: l.opacity,
        animations: l.animations,
      })),
      statePositions: positions,
      stateOpacity: opacities,
      backgroundColor,
    };
  };

  const backgroundDoc = buildCaDocument(
    toCaInput(byRole('background'), input.backgroundColor),
    canvasWidth,
    canvasHeight
  );
  const floatingDoc = buildCaDocument(toCaInput(byRole('floating')), canvasWidth, canvasHeight);

  const parallaxDicts = buildParallaxDicts(
    input.layers.map((l) => ({ layerName: l.name, role: l.role }))
  );

  const foregroundLayers = byRole('foreground');
  const { positions: fgPositions } = splitStateMaps(foregroundLayers);
  const foregroundDoc = buildForegroundDocument(
    {
      layers: foregroundLayers.map((l) => ({
        id: l.id,
        name: l.name,
        filename: l.filename,
        pointWidth: l.pointWidth,
        pointHeight: l.pointHeight,
        centerX: l.centerX,
        centerFromTop: l.centerFromTop,
        opacity: l.opacity,
        animations: l.animations,
      })),
      statePositions: fgPositions,
      parallaxDicts,
    },
    canvasWidth,
    canvasHeight
  );

  return {
    plan,
    backgroundDoc,
    floatingDoc,
    foregroundDoc,
    parallaxDicts,
    backgroundFiles: byRole('background').map((l) => l.filename),
    floatingFiles: byRole('floating').map((l) => l.filename),
    foregroundFiles: foregroundLayers.map((l) => l.filename),
    warnings,
  };
}
