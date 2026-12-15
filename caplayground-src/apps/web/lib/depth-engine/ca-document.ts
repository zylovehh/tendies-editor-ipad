// 深景引擎：Background / Floating 类文档 builder（字符串版，不依赖 DOM）
//
// 结构对标原包 Background / Floating 文档，也就是导出器 serializeCAML 的输出结构：
// CAPlayground Root Layer（geometryFlipped=0）+ 内层 Root Layer + 图片层 + modules + states + 空过渡。
// 本 builder 只负责字符串拼接，不改导出器文件；导出器输出与本 builder 输出的文档结构一致，
// 将来接线时可直接把引擎产物喂给 buildCaText 的图层模型（见 index.ts）。
//
// 坐标：输入一律用设计坐标（距顶），本 builder 按 geometryFlipped=0 换算成文件值（底-up）。

import { fromTopToFileY } from './coordinates';
import { renderKeyframeAnimationXml, type KeyframeAnimationSpec } from './caml-animation';

export type CaImageLayerInput = {
  id: string;
  name: string;
  filename: string;
  pointWidth: number;
  pointHeight: number;
  centerX: number;
  // 设计坐标：距顶。
  centerFromTop: number;
  opacity?: number;
  animations?: KeyframeAnimationSpec[];
};

export type CaDocumentInput = {
  layers: CaImageLayerInput[];
  // 三态位置缺省一律取模型位置（距顶值）；传了才覆盖。
  statePositions?: Partial<
    Record<'Locked' | 'Unlock' | 'Sleep', Record<string, { x: number; fromTop: number }>>
  >;
  // 三态透明度：只在传了的态写 opacity 覆盖，其余态沿用模型 opacity。
  stateOpacity?: Partial<Record<'Locked' | 'Unlock' | 'Sleep', Record<string, number>>>;
  // 仅背景文档传（与导出器一致：floating 不带背景色）。
  backgroundColor?: string;
};

export const CA_INDEX_XML = `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0">\n<dict>\n  <key>rootDocument</key>\n  <string>main.caml</string>\n</dict>\n</plist>`;

export const CA_ASSET_MANIFEST = `<?xml version="1.0" encoding="UTF-8"?>\n\n<caml xmlns="http://www.apple.com/CoreAnimation/1.0">\n  <MicaAssetManifest>\n    <modules type="NSArray"/>\n  </MicaAssetManifest>\n</caml>`;

const CA_BANNER = `<!--
  ╔═══════════════════════════════════════════════════════════════╗
  ║                                                               ║
  ║                         CAPlayground                          ║
  ║                                                               ║
  ║      Create beautiful Core Animation wallpapers for iOS       ║
  ║                                                               ║
  ║          Website: https://caplayground.vercel.app             ║
  ║                                                               ║
  ╚═══════════════════════════════════════════════════════════════╝
-->`;

function escapeXmlAttr(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

const ROT_ATTRS =
  'transform.rotation.z="0" transform.rotation.x="0" transform.rotation.y="0" ' +
  'transform="rotate(0deg) rotate(0deg, 0, 1, 0) rotate(0deg, 1, 0, 0)"';
const COMMON_ATTRS =
  'cornerRadius="0" allowsEdgeAntialiasing="1" allowsGroupOpacity="1" contentsFormat="RGBA8" cornerCurve="circular"';

function renderImageLayer(layer: CaImageLayerInput, canvasHeight: number): string {
  const fileY = fromTopToFileY(layer.centerFromTop, 0, canvasHeight);
  const opacity = layer.opacity ?? 1;
  const anims = (layer.animations || [])
    .map((spec, i) => renderKeyframeAnimationXml(spec, 0, `animation-${i}`, canvasHeight))
    .join('');
  const animXml = anims ? `<animations>${anims}</animations>` : '';
  return (
    `<CALayer id="${escapeXmlAttr(layer.id)}" name="${escapeXmlAttr(layer.name)}" ` +
    `bounds="0 0 ${layer.pointWidth} ${layer.pointHeight}" position="${layer.centerX} ${fileY}" zPosition="0" ` +
    `geometryFlipped="0" masksToBounds="0" opacity="${opacity}" ${ROT_ATTRS} ${COMMON_ATTRS}>` +
    `<contents><CGImage src="assets/${escapeXmlAttr(layer.filename)}"/></contents>${animXml}</CALayer>`
  );
}

const STATE_NAMES = ['Locked', 'Unlock', 'Sleep'] as const;
const TRANSITIONS: Array<[string, string]> = [
  ['*', 'Unlock'],
  ['Unlock', '*'],
  ['*', 'Locked'],
  ['Locked', '*'],
  ['*', 'Sleep'],
  ['Sleep', '*'],
];

export function buildCaDocument(
  input: CaDocumentInput,
  canvasWidth = 390,
  canvasHeight = 844
): { mainCaml: string; indexXml: string; assetManifest: string } {
  const centerX = Math.round(canvasWidth / 2);
  const centerY = Math.round(canvasHeight / 2);
  const bgAttr = input.backgroundColor ? ` backgroundColor="${escapeXmlAttr(input.backgroundColor)}"` : '';
  const imageLayersXml = input.layers.map((l) => renderImageLayer(l, canvasHeight)).join('');

  const statesXml = STATE_NAMES.map((state) => {
    const elements = input.layers
      .map((l) => {
        const override = input.statePositions?.[state]?.[l.id];
        const x = override ? override.x : l.centerX;
        const fileY = override
          ? fromTopToFileY(override.fromTop, 0, canvasHeight)
          : fromTopToFileY(l.centerFromTop, 0, canvasHeight);
        const opacityOverride = input.stateOpacity?.[state]?.[l.id];
        const opacityXml =
          opacityOverride === undefined
            ? ''
            : `<LKStateSetValue targetId="${escapeXmlAttr(l.id)}" keyPath="opacity">` +
              `<value type="${Number.isInteger(opacityOverride) ? 'integer' : 'real'}" value="${opacityOverride}"/></LKStateSetValue>`;
        return (
          `<LKStateSetValue targetId="${escapeXmlAttr(l.id)}" keyPath="position.x">` +
          `<value type="integer" value="${Math.round(x)}"/></LKStateSetValue>` +
          `<LKStateSetValue targetId="${escapeXmlAttr(l.id)}" keyPath="position.y">` +
          `<value type="integer" value="${fileY}"/></LKStateSetValue>` +
          opacityXml
        );
      })
      .join('');
    return `<LKState name="${state}"><elements>${elements}</elements></LKState>`;
  }).join('');

  const transitionsXml = TRANSITIONS.map(
    ([from, to]) => `<LKStateTransition fromState="${from}" toState="${to}"><elements/></LKStateTransition>`
  ).join('');

  const mainCaml =
    `<?xml version="1.0" encoding="UTF-8"?>\n${CA_BANNER}\n` +
    `<caml xmlns="http://www.apple.com/CoreAnimation/1.0">\n` +
    `  <CALayer id="__capRootLayer__" name="CAPlayground Root Layer" bounds="0 0 ${canvasWidth} ${canvasHeight}" ` +
    `position="${centerX} ${centerY}" zPosition="0" geometryFlipped="0" opacity="1" ${ROT_ATTRS}${bgAttr} ${COMMON_ATTRS}>\n` +
    `    <sublayers>\n` +
    `      <CALayer id="depth-root" name="Root Layer" bounds="0 0 ${canvasWidth} ${canvasHeight}" ` +
    `position="${centerX} ${centerY}" zPosition="0" geometryFlipped="0" opacity="1" ${ROT_ATTRS}${bgAttr} ${COMMON_ATTRS}>\n` +
    `        <sublayers>${imageLayersXml}</sublayers>\n` +
    `      </CALayer>\n` +
    `    </sublayers>\n` +
    `    <modules/>\n` +
    `    <states>${statesXml}</states>\n` +
    `    <stateTransitions>${transitionsXml}</stateTransitions>\n` +
    `  </CALayer>\n` +
    `</caml>`;

  return { mainCaml, indexXml: CA_INDEX_XML, assetManifest: CA_ASSET_MANIFEST };
}
