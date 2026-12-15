// 深景引擎：标准前景文档 builder（字符串版，不依赖 DOM）
//
// 结构对标原包 Foreground.ca（即模板 tendies.zip 里那个空壳前景文档），不是 Floating 的
// CAPlayground Root Layer 结构——上一版测试直接复制 Floating 根结构，疑似因此没被认作
// 标准前景文档。本 builder 只改内容，不改信封：
// - index.xml：原包标准前景 index.xml 全文（documentWidth 390 / documentHeight 844 /
//   rootDocument main.caml 等完整键），与模板字节一致；
// - assetManifest.caml：空 modules（与其余文档一致）；
// - main.caml：单个 Root Layer（name="Root Layer"，geometryFlipped="1"，无 id、无 __capRootLayer__
//   包装、无 modules、无 CAPlayground 横幅），<scriptComponents/> 在前，<sublayers> 放主体切图，
//   <states> 三态位置，<stateTransitions> 六条空过渡；可选 <style> 放视差 dict。
//
// 坐标：geometryFlipped=1 的文档用顶-down 坐标，文件 y = 距顶（与 geometryFlipped=0 的
// Background / Floating 文档相反，后者文件 y = 画布高 - 距顶）。输入一律用设计坐标（距顶），
// 本 builder 按 flip=1 换算（即直接取整），避免上一版“写到顶部却渲染到底部”的错误。

import { fromTopToFileY } from './coordinates';
import { renderKeyframeAnimationXml, type KeyframeAnimationSpec } from './caml-animation';
import type { ParallaxDict } from './parallax';

export type ForegroundImageLayerInput = {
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

export type ForegroundDocumentInput = {
  layers: ForegroundImageLayerInput[];
  // 三态位置缺省一律取模型位置（距顶值）；传了才覆盖。
  statePositions?: Partial<
    Record<'Locked' | 'Unlock' | 'Sleep', Record<string, { x: number; fromTop: number }>>
  >;
  // 视差 dict（全量：背景/漂浮/前景各层），有才写 <style>。
  parallaxDicts?: ParallaxDict[];
};

// 原包标准前景 index.xml 全文（与模板 tendies.zip 里的 Foreground index.xml 字节一致）。
export const FOREGROUND_INDEX_XML = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
\t<key>assetManifest</key>
\t<string>assetManifest.caml</string>
\t<key>documentHeight</key>
\t<real>844</real>
\t<key>documentResizesToView</key>
\t<false/>
\t<key>documentWidth</key>
\t<real>390</real>
\t<key>dynamicGuidesEnabled</key>
\t<true/>
\t<key>geometryFlipped</key>
\t<false/>
\t<key>guidesEnabled</key>
\t<true/>
\t<key>interactiveMouseEventsEnabled</key>
\t<true/>
\t<key>interactiveShowsCursor</key>
\t<true/>
\t<key>interactiveTouchEventsEnabled</key>
\t<false/>
\t<key>loopEnd</key>
\t<real>+infinity</real>
\t<key>loopStart</key>
\t<real>0.0</real>
\t<key>loopingEnabled</key>
\t<true/>
\t<key>multitouchDisablesMouse</key>
\t<false/>
\t<key>multitouchEnabled</key>
\t<false/>
\t<key>plugins</key>
\t<array/>
\t<key>presentationMouseEventsEnabled</key>
\t<true/>
\t<key>presentationShowsCursor</key>
\t<true/>
\t<key>presentationTouchEventsEnabled</key>
\t<false/>
\t<key>rootDocument</key>
\t<string>main.caml</string>
\t<key>savesWindowFrame</key>
\t<false/>
\t<key>scalesToFitInPlayer</key>
\t<true/>
\t<key>showsTouches</key>
\t<true/>
\t<key>snappingEnabled</key>
\t<true/>
\t<key>timelineMarkers</key>
\t<string>[(null)]</string>
\t<key>touchesColor</key>
\t<string>1 1 0 0.8</string>
\t<key>unitsInPixelsInPlayer</key>
\t<false/>
</dict>
</plist>
`;

export const FOREGROUND_ASSET_MANIFEST = `<?xml version="1.0" encoding="UTF-8"?>

<caml xmlns="http://www.apple.com/CoreAnimation/1.0">
  <MicaAssetManifest>
    <modules type="NSArray"/>
  </MicaAssetManifest>
</caml>
`;

function escapeXmlAttr(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

const ROT_ATTRS =
  'transform.rotation.z="0" transform.rotation.x="0" transform.rotation.y="0" ' +
  'transform="rotate(0deg) rotate(0deg, 0, 1, 0) rotate(0deg, 1, 0, 0)"';
const COMMON_ATTRS =
  'cornerRadius="0" allowsEdgeAntialiasing="1" allowsGroupOpacity="1" contentsFormat="RGBA8" cornerCurve="circular"';

function renderForegroundImageLayer(layer: ForegroundImageLayerInput): string {
  // flip=1：文件 y = 距顶。
  const fileY = fromTopToFileY(layer.centerFromTop, 1);
  const opacity = layer.opacity ?? 1;
  const anims = (layer.animations || [])
    .map((spec, i) => renderKeyframeAnimationXml(spec, 1, `animation-${i}`))
    .join('');
  const animXml = anims ? `<animations>${anims}</animations>` : '';
  return (
    `<CALayer id="${escapeXmlAttr(layer.id)}" name="${escapeXmlAttr(layer.name)}" ` +
    `bounds="0 0 ${layer.pointWidth} ${layer.pointHeight}" position="${layer.centerX} ${fileY}" zPosition="0" ` +
    `geometryFlipped="1" masksToBounds="0" opacity="${opacity}" ${ROT_ATTRS} ${COMMON_ATTRS}>` +
    `<contents><CGImage src="assets/${escapeXmlAttr(layer.filename)}"/></contents>${animXml}</CALayer>`
  );
}

function renderParallaxStyle(dicts: ParallaxDict[]): string {
  const dictXml = dicts
    .map((d) => {
      const maxIsInt = Number.isInteger(d.mapMaxTo);
      const minIsInt = Number.isInteger(d.mapMinTo);
      return (
        `<NSDictionary>` +
        `<axis type="string" value="${escapeXmlAttr(d.axis)}"/>` +
        `<image type="string" value="${escapeXmlAttr(d.image)}"/>` +
        `<keyPath type="string" value="${escapeXmlAttr(d.keyPath)}"/>` +
        `<layerName type="string" value="${escapeXmlAttr(d.layerName)}"/>` +
        `<mapMaxTo type="${maxIsInt ? 'integer' : 'real'}" value="${d.mapMaxTo}"/>` +
        `<mapMinTo type="${minIsInt ? 'integer' : 'real'}" value="${d.mapMinTo}"/>` +
        `<title type="string" value="${escapeXmlAttr(d.title)}"/>` +
        `<view type="string" value="${escapeXmlAttr(d.view)}"/>` +
        `</NSDictionary>`
      );
    })
    .join('');
  return (
    `<style>` +
    `<wallpaperBackgroundAssetNames type="NSArray"/>` +
    `<wallpaperFloatingAssetNames type="NSArray"/>` +
    `<wallpaperParallaxGroups type="NSArray">${dictXml}</wallpaperParallaxGroups>` +
    `<wallpaperPropertyGroups type="NSArray"/>` +
    `</style>`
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

export function buildForegroundDocument(
  input: ForegroundDocumentInput,
  canvasWidth = 390,
  canvasHeight = 844
): { mainCaml: string; indexXml: string; assetManifest: string } {
  const centerX = Math.round(canvasWidth / 2);
  const centerY = Math.round(canvasHeight / 2);
  const imageLayersXml = input.layers.map((l) => renderForegroundImageLayer(l)).join('');

  const statesXml = STATE_NAMES.map((state) => {
    const elements = input.layers
      .map((l) => {
        const override = input.statePositions?.[state]?.[l.id];
        const x = override ? override.x : l.centerX;
        // flip=1：文件 y = 距顶。
        const fileY = override ? Math.round(override.fromTop) : Math.round(l.centerFromTop);
        return (
          `<LKStateSetValue targetId="${escapeXmlAttr(l.id)}" keyPath="position.x">` +
          `<value type="integer" value="${Math.round(x)}"/></LKStateSetValue>` +
          `<LKStateSetValue targetId="${escapeXmlAttr(l.id)}" keyPath="position.y">` +
          `<value type="integer" value="${fileY}"/></LKStateSetValue>`
        );
      })
      .join('');
    return `<LKState name="${state}"><elements>${elements}</elements></LKState>`;
  }).join('');

  const transitionsXml = TRANSITIONS.map(
    ([from, to]) => `<LKStateTransition fromState="${from}" toState="${to}"><elements/></LKStateTransition>`
  ).join('');

  const styleXml =
    input.parallaxDicts && input.parallaxDicts.length > 0 ? renderParallaxStyle(input.parallaxDicts) : '';

  // 注意：没有 CAPlayground 横幅、没有 __capRootLayer__ 包装、没有 <modules/>——与原包前景文档一致。
  const mainCaml =
    `<?xml version="1.0" encoding="UTF-8"?>\n` +
    `<caml xmlns="http://www.apple.com/CoreAnimation/1.0">\n` +
    `  <CALayer allowsEdgeAntialiasing="1" allowsGroupOpacity="1" bounds="0 0 ${canvasWidth} ${canvasHeight}" ` +
    `contentsFormat="RGBA8" geometryFlipped="1" hidden="0" name="Root Layer" position="${centerX} ${centerY}">\n` +
    `    <scriptComponents/>\n` +
    (styleXml ? `    ${styleXml}\n` : '') +
    `    <sublayers>${imageLayersXml}</sublayers>\n` +
    `    <states>${statesXml}</states>\n` +
    `    <stateTransitions>${transitionsXml}</stateTransitions>\n` +
    `  </CALayer>\n` +
    `</caml>`;

  return { mainCaml, indexXml: FOREGROUND_INDEX_XML, assetManifest: FOREGROUND_ASSET_MANIFEST };
}
