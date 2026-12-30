import { degToRad, hexToForegroundColor } from "@/lib/utils";
import { Animations, AnyLayer, CAProject, EmitterLayer, GyroParallaxDictionary, KeyPath, ReplicatorLayer, TextLayer, VideoLayer } from "../types";
import { CAML_NS } from "./serializeCAML";
import { findById } from "@/lib/editor/layer-utils";
import { findPathTo, findPathToByName } from "@/components/editor/canvas-preview/utils/layerTree";
import { effectiveStateValue } from "../state-value";

function setAttr(el: Element, name: string, value: string | number | undefined) {
  if (value === undefined || value === null || value === '') return;
  el.setAttribute(name, String(value));
}

function serializeLiquidGlassLayer(doc: XMLDocument, el: Element, layer: AnyLayer) {
  setAttr(el, 'caplayKind', 'liquidGlass');
  const filters = doc.createElementNS(CAML_NS, 'filters');
  const displacementMap = doc.createElementNS(CAML_NS, 'CAFilter');
  setAttr(displacementMap, 'filter', 'displacementMap');
  setAttr(displacementMap, 'name', 'displacementMap');
  setAttr(displacementMap, 'inputSourceSublayerName', 'sdfLayer');
  setAttr(displacementMap, 'inputOffset', '0 0');
  setAttr(displacementMap, 'inputAmount', '-80');
  filters.appendChild(displacementMap);
  const sublayers = doc.createElementNS(CAML_NS, 'sublayers');
  const sdfLayer = doc.createElementNS(CAML_NS, 'CASDFLayer');
  setAttr(sdfLayer, 'allowsEdgeAntialiasing', '1');
  setAttr(sdfLayer, 'allowsGroupOpacity', '1');
  setAttr(sdfLayer, 'bounds', `0 0 ${Math.max(0, layer.size.w)} ${Math.max(0, layer.size.h)}`);
  setAttr(sdfLayer, 'contentsFormat', 'RGBA8');
  setAttr(sdfLayer, 'cornerCurve', 'circular');
  setAttr(sdfLayer, 'id', layer.id + '_sdfLayer');
  setAttr(sdfLayer, 'name', 'sdfLayer');
  setAttr(sdfLayer, 'position', `${Math.round(layer.size.w / 2)} ${Math.round(layer.size.h / 2)}`);
  const effectEl = doc.createElementNS(CAML_NS, 'effect');
  setAttr(effectEl, 'type', 'CASDFGlassDisplacementEffect');
  setAttr(effectEl, 'height', '40');
  setAttr(effectEl, 'maskOffset', '0');
  sdfLayer.appendChild(effectEl);
  const sdfSublayers = doc.createElementNS(CAML_NS, 'sublayers');
  // const caLayer = doc.createElementNS(CAML_NS, 'CALayer');
  // setAttr(caLayer, 'allowsEdgeAntialiasing', '1');
  // setAttr(caLayer, 'allowsGroupOpacity', '1');
  // setAttr(caLayer, 'bounds', `0 0 ${Math.max(0, layer.size.w)} ${Math.max(0, layer.size.h)}`);
  // setAttr(caLayer, 'contentsFormat', 'RGBA8');
  // setAttr(caLayer, 'cornerCurve', 'circular');
  // setAttr(caLayer, 'name', 'caLayer');
  // setAttr(caLayer, 'position', `${Math.round(layer.size.w / 2)} ${Math.round(layer.size.h / 2)}`);
  // const caSubLayers = doc.createElementNS(CAML_NS, 'sublayers');
  const elementLayer = doc.createElementNS(CAML_NS, 'CASDFElementLayer');
  setAttr(elementLayer, 'allowsEdgeAntialiasing', '1');
  setAttr(elementLayer, 'allowsGroupOpacity', '1');
  setAttr(elementLayer, 'bounds', `0 0 ${Math.max(0, layer.size.w)} ${Math.max(0, layer.size.h)}`);
  setAttr(elementLayer, 'contentsFormat', 'RGBA8');
  setAttr(elementLayer, 'cornerCurve', 'continuous');
  setAttr(elementLayer, 'id', layer.id + '_elementLayer');
  setAttr(elementLayer, 'name', 'elementLayer');
  setAttr(elementLayer, 'cornerRadius', layer.cornerRadius);
  setAttr(elementLayer, 'position', `${Math.round(layer.size.w / 2)} ${Math.round(layer.size.h / 2)}`);
  // caSubLayers.appendChild(elementLayer);
  // caLayer.appendChild(caSubLayers);
  sdfSublayers.appendChild(elementLayer);
  sdfLayer.appendChild(sdfSublayers);
  sublayers.appendChild(sdfLayer);
  el.appendChild(filters);
  el.appendChild(sublayers);
}

export function serializeLayer(
  doc: XMLDocument,
  layer: AnyLayer,
  project?: CAProject,
  wallpaperParallaxGroupsInput?: GyroParallaxDictionary[],
  stateOverridesInput?: Record<string, Array<{ targetId: string; keyPath: string; value: string | number }>>,
  // 本文档属于哪张画布（分层导出 Background/Floating 各一份文件时显式传），
  // 视差表和属性组的 view 以它为准，不靠祖先组名推断（推断错了真机不动）。
  docView?: string,
): Element {
  const elementTypes: Record<string, string> = {
    text: 'CATextLayer',
    gradient: 'CAGradientLayer',
    emitter: 'CAEmitterLayer',
    transform: 'CATransformLayer',
    replicator: 'CAReplicatorLayer',
    liquidGlass: 'CABackdropLayer',
    default: 'CALayer',
  }

  const elementType = elementTypes[layer.type] || elementTypes[(layer as any)._displayType] || elementTypes.default;
  const el = doc.createElementNS(CAML_NS, elementType);
  setAttr(el, 'id', layer.id);
  setAttr(el, 'name', layer.name);
  // 深景自有属性：参数/原图/深度图随包走，导回编辑器滑杆原样恢复（往返不丢）。
  if ((layer as any).depthSettings) {
    setAttr(el, 'caplayDepthSettings', JSON.stringify((layer as any).depthSettings));
    if ((layer as any).depthSource) setAttr(el, 'caplayDepthSource', String((layer as any).depthSource).split('/').pop());
    if ((layer as any).depthMap) setAttr(el, 'caplayDepthMap', String((layer as any).depthMap).split('/').pop());
    if ((layer as any).depthRecovered) setAttr(el, 'caplayDepthRecovered', '1');
  }
  setAttr(el, 'bounds', `0 0 ${Math.max(0, layer.size.w)} ${Math.max(0, layer.size.h)}`);
  setAttr(el, 'position', `${layer.position.x} ${layer.position.y}`);
  setAttr(el, 'zPosition', layer.zPosition ?? 0);
  const ax = (layer as any).anchorPoint?.x;
  const ay = (layer as any).anchorPoint?.y;
  if (typeof ax === 'number' && typeof ay === 'number') {
    if (!(Math.abs(ax - 0.5) < 1e-6 && Math.abs(ay - 0.5) < 1e-6)) {
      setAttr(el, 'anchorPoint', `${ax} ${ay}`);
    }
  }
  if (layer.blendMode && layer.blendMode !== 'normal') {
    const compositingFilter = doc.createElementNS(CAML_NS, 'compositingFilter');
    compositingFilter.setAttribute('type', "CAFilter");
    compositingFilter.setAttribute('filter', layer.blendMode);
    compositingFilter.setAttribute('name', layer.blendMode);
    el.appendChild(compositingFilter);
  }

  if (layer.filters && layer.type !== 'liquidGlass') {
    const filters = doc.createElementNS(CAML_NS, 'filters');
    for (const filter of layer.filters) {
      const filterEl = filter.type === "CISepiaTone"
        ? doc.createElementNS(CAML_NS, 'CIFilter')
        : doc.createElementNS(CAML_NS, 'CAFilter');
      filterEl.setAttribute('filter', filter.type);
      filterEl.setAttribute('name', filter.name);
      filterEl.setAttribute('enabled', String(filter.enabled));
      if (filter.type === "gaussianBlur") {
        filterEl.setAttribute('inputRadius', String(filter.value));
      }
      if (filter.type === "colorContrast" || filter.type === "colorSaturate") {
        filterEl.setAttribute('inputAmount', String(filter.value));
      }
      if (filter.type === "colorHueRotate") {
        const inputAngle = degToRad(filter.value);
        filterEl.setAttribute('inputAngle', String(inputAngle));
      }
      if (filter.type === "CISepiaTone") {
        const inputIntensity = doc.createElementNS(CAML_NS, 'inputIntensity')
        inputIntensity.setAttribute('type', 'real');
        inputIntensity.setAttribute('value', String(filter.value));
        filterEl.appendChild(inputIntensity);
      }
      filters.appendChild(filterEl);
    }
    el.appendChild(filters);
  }
  const gf = (layer as any).geometryFlipped;
  if (gf === 0 || gf === 1) setAttr(el, 'geometryFlipped', String(gf));
  const mtb = (layer as any).masksToBounds;
  if (mtb === 0 || mtb === 1) setAttr(el, 'masksToBounds', String(mtb));
  setAttr(el, 'opacity', layer.opacity ?? 1);
  // 内容图像素倍率：视频帧标准 1 倍写 1、高清 3 倍写 3（关羽包同款）；
  // 没有就不写（老行为）。循环视频写视频图层本身，同步视频写每个帧子图层。
  if (typeof (layer as any).contentsScale === 'number') {
    setAttr(el, 'contentsScale', String((layer as any).contentsScale));
  }
  // contentsRect：只显示图里的一部分（单位坐标），铺满图层裁切用；
  // 有就写，没有就不写（老行为）。配合 fillFullBleed 导出：竖图进横屏包时
  // 靠它裁掉上下、只留中间横条，真机按默认拉伸填满框也不会变形。
  const cr = (layer as any).contentsRect;
  if (cr && typeof cr === 'object' &&
      typeof cr.x === 'number' && typeof cr.y === 'number' &&
      typeof cr.w === 'number' && typeof cr.h === 'number') {
    setAttr(el, 'contentsRect', `${cr.x} ${cr.y} ${cr.w} ${cr.h}`);
  }
  // contentsGravity：导入读回的摆法原样写回（resizeAspectFill 裁切铺满
  // 框、resizeAspect 完整放进框），不写真机就按默认拉伸填满框，
  // 和编辑器预览对不上。没存就不写（老行为）。
  if (typeof (layer as any).contentsGravity === 'string' && (layer as any).contentsGravity) {
    setAttr(el, 'contentsGravity', (layer as any).contentsGravity);
  }
  const rotZ = (layer as any).rotation || 0;
  const rotX = (layer as any).rotationX || 0;
  const rotY = (layer as any).rotationY || 0;
  setAttr(el, 'transform.rotation.z', (rotZ * Math.PI) / 180);
  setAttr(el, 'transform.rotation.x', (rotX * Math.PI) / 180);
  setAttr(el, 'transform.rotation.y', (rotY * Math.PI) / 180);

  const parts: string[] = [];
  parts.push(`rotate(${rotZ || 0}deg)`);
  parts.push(`rotate(${rotY || 0}deg, 0, 1, 0)`);
  parts.push(`rotate(${rotX || 0}deg, 1, 0, 0)`);
  const modelScaleX = (layer as any).scaleX ?? layer.scale ?? 1;
  const modelScaleY = (layer as any).scaleY ?? layer.scale ?? 1;
  if (modelScaleX !== 1 || modelScaleY !== 1) {
    parts.push(`scale(${modelScaleX}, ${modelScaleY}, 1)`);
  }
  setAttr(el, 'transform', parts.join(' '));
  const explicitBgHex = (layer as any).backgroundColor as string | undefined;
  const shapeFillHex = (layer as any).fill as string | undefined;
  const bgHex = explicitBgHex ?? shapeFillHex;
  const bgOp = (layer as any).backgroundOpacity as number | undefined;
  if (bgHex) {
    const floatTriplet = hexToForegroundColor(bgHex);
    const op = typeof bgOp === 'number' ? Math.max(0, Math.min(1, bgOp)) : undefined;
    if (typeof op === 'number' && op < 1) {
      const bg = doc.createElementNS(CAML_NS, 'backgroundColor');
      if (floatTriplet) bg.setAttribute('value', floatTriplet);
      const op2 = Math.round(op * 100) / 100; // 2 d.p.
      bg.setAttribute('opacity', String(op2));
      el.appendChild(bg);
    } else {
      if (floatTriplet) setAttr(el, 'backgroundColor', floatTriplet);
    }
  }
  setAttr(el, 'cornerRadius', Math.min(layer.cornerRadius || 0, layer.size.w / 2, layer.size.h / 2));
  setAttr(el, 'borderColor', layer.borderColor);
  setAttr(el, 'borderWidth', layer.borderWidth);
  setAttr(el, 'allowsEdgeAntialiasing', '1');
  setAttr(el, 'allowsGroupOpacity', '1');
  setAttr(el, 'contentsFormat', 'RGBA8');
  setAttr(el, 'cornerCurve', 'circular');
  
  // speed=0 是时间轴的定格开关（bloomTimeline/skyTimeline），0 也要写出来：
  // 旧代码 `layer.speed &&` 把 0 当假，时间轴导出去就丢了 speed、直接播起来。
  if (layer.speed !== undefined && layer.speed !== null && layer.speed !== 1) {
    setAttr(el, 'speed', String(layer.speed));
  }
  // timeOffset：时间轴当前定格点（0/2），有就写，0 也写（9140 原样）。
  if (layer.timeOffset !== undefined && layer.timeOffset !== null) {
    setAttr(el, 'timeOffset', String(layer.timeOffset));
  }

  // 默认动作（<actions>）：timeOffset 被改时按这条播（开花时间轴的 2 秒刷过）。
  if (layer.actions && layer.actions.length > 0) {
    const actionsEl = doc.createElementNS(CAML_NS, 'actions');
    for (const a of layer.actions) {
      const aEl = doc.createElementNS(CAML_NS, a.keyPath);
      aEl.setAttribute('type', a.type);
      aEl.setAttribute('keyPath', a.keyPath);
      aEl.setAttribute('duration', String(a.duration));
      if (a.fillMode) aEl.setAttribute('fillMode', a.fillMode);
      if (a.removedOnCompletion !== undefined) aEl.setAttribute('removedOnCompletion', String(a.removedOnCompletion));
      actionsEl.appendChild(aEl);
    }
    el.appendChild(actionsEl);
  }

  if (layer.type === 'liquidGlass') {
    serializeLiquidGlassLayer(doc, el, layer);
  }
  if (layer.type === 'image') {
    const contents = doc.createElementNS(CAML_NS, 'contents');
    const cg = doc.createElementNS(CAML_NS, 'CGImage');
    setAttr(cg, 'src', layer.src);
    contents.appendChild(cg);
    el.appendChild(contents);
  }

  if (layer.type === 'video') {
    const videoLayer = layer as VideoLayer;
    const frameCount = Math.max(0, Math.floor(videoLayer.frameCount || 0));
    const fps = typeof videoLayer.fps === 'number' && videoLayer.fps > 0 ? videoLayer.fps : 30;
    const duration = typeof videoLayer.duration === 'number' && videoLayer.duration > 0 ? videoLayer.duration : (frameCount / fps);
    const autoReverses = !!videoLayer.autoReverses;
    const syncWWithState = !!videoLayer.syncWWithState;
    const frameLoop = !!(videoLayer as any).frameLoop;
    const syncStateFrameMode = videoLayer.syncStateFrameMode || {};
    // 前缀可能是空串（有的帧就叫 0.jpg、1.jpg…），空串是合法前缀，别用 || 吞掉。
    let framePrefix = videoLayer.framePrefix ?? `${layer.id}_frame_`;
    let frameExtension = videoLayer.frameExtension || '.jpg';
    if (!frameExtension.startsWith('.')) frameExtension = `.${frameExtension}`;
    const explicitFrames = Array.isArray(videoLayer.frameFiles) && videoLayer.frameFiles.length === frameCount
      ? videoLayer.frameFiles : null;
    const framePath = (idx: number) => explicitFrames
      ? `assets/${String(explicitFrames[idx]).split('/').pop()}`
      : `assets/${framePrefix}${idx}${frameExtension}`;

    setAttr(el, 'caplayKind', 'video');
    setAttr(el, 'caplayFrameCount', frameCount);
    setAttr(el, 'caplayFPS', fps);
    setAttr(el, 'caplayDuration', duration);
    setAttr(el, 'caplayAutoReverses', autoReverses ? 1 : 0);
    setAttr(el, 'caplayFramePrefix', framePrefix);
    setAttr(el, 'caplayFrameExtension', frameExtension);
    if (explicitFrames) setAttr(el, 'caplayFrameFiles', JSON.stringify(explicitFrames.map((f: string) => String(f).split('/').pop())));
    setAttr(el, 'caplaySyncWWithState', syncWWithState ? 1 : 0);
    setAttr(el, 'caplayFrameLoop', frameLoop ? 1 : 0);
    setAttr(el, 'caplaySyncStateFrameMode', JSON.stringify(syncStateFrameMode));

    if (!syncWWithState && !frameLoop) {
      if (frameCount > 0) {
        const contents = doc.createElementNS(CAML_NS, 'contents');
        contents.setAttribute('type', 'CGImage');
        contents.setAttribute('src', framePath(0));
        el.appendChild(contents);
      }

      if (frameCount > 1) {
        const animationsEl = doc.createElementNS(CAML_NS, 'animations');
        const a = doc.createElementNS(CAML_NS, 'animation');
        a.setAttribute('type', 'CAKeyframeAnimation');
        // 帧序列默认离散：整张图直接跳帧，不用线性插值逐帧算过渡。
        const calcMode = (layer as any).calculationMode === 'linear' ? 'linear' : 'discrete';
        a.setAttribute('calculationMode', calcMode);
        a.setAttribute('keyPath', 'contents');
        a.setAttribute('beginTime', '1e-100');
        a.setAttribute('duration', String(duration));
        a.setAttribute('removedOnCompletion', '0');
        a.setAttribute('repeatCount', 'inf');
        a.setAttribute('repeatDuration', '0');
        a.setAttribute('speed', '1');
        a.setAttribute('timeOffset', '0');
        a.setAttribute('autoreverses', autoReverses ? '1' : '0');

        const valuesEl = doc.createElementNS(CAML_NS, 'values');
        for (let i = 0; i < frameCount; i++) {
          const cgImage = doc.createElementNS(CAML_NS, 'CGImage');
          cgImage.setAttribute('src', framePath(i));
          valuesEl.appendChild(cgImage);
        }

        a.appendChild(valuesEl);
        animationsEl.appendChild(a);
        el.appendChild(animationsEl);
      }
    }
  }

  if (layer.type === 'text') {
    const fg = hexToForegroundColor((layer as TextLayer).color || '#000000');
    setAttr(el, 'foregroundColor', fg);
    // font size
    setAttr(el, 'fontSize', (layer as TextLayer).fontSize ?? undefined);
    // alignment
    const align = (layer as TextLayer).align || 'left';
    const alignmentMode = align === 'justified' ? 'justified' : align;
    setAttr(el, 'alignmentMode', alignmentMode);
    // wrapping
    const wrapped = (layer as TextLayer).wrapped ?? 1;
    setAttr(el, 'wrapped', wrapped);
    setAttr(el, 'resizingMode', 'auto');
    setAttr(el, 'allowsEdgeAntialiasing', '1');
    setAttr(el, 'allowsGroupOpacity', '1');
    setAttr(el, 'contentsFormat', 'AutomaticAppKit');
    setAttr(el, 'cornerCurve', 'circular');
    const font = doc.createElementNS(CAML_NS, 'font');
    font.setAttribute('type', 'string');
    font.setAttribute('value', (layer as TextLayer).fontFamily || 'SFProText-Regular');
    el.appendChild(font);
    const str = doc.createElementNS(CAML_NS, 'string');
    str.setAttribute('type', 'string');
    str.setAttribute('value', (layer as TextLayer).text || '');
    el.appendChild(str);
  }
  if (layer.type === 'emitter') {
    const emitterLayer = layer as EmitterLayer;
    el.setAttribute('emitterPosition', `${emitterLayer.emitterPosition?.x || 0} ${emitterLayer.emitterPosition?.y || 0}`);
    el.setAttribute('emitterSize', `${emitterLayer.emitterSize?.w || 0} ${emitterLayer.emitterSize?.h || 0}`);
    el.setAttribute('emitterShape', emitterLayer.emitterShape || 'point');
    el.setAttribute('emitterMode', emitterLayer.emitterMode || 'volume');
    el.setAttribute('renderMode', emitterLayer.renderMode || 'unordered');
    el.setAttribute('birthRate', '1');
    const rad = (deg: number) => (deg * Math.PI) / 180;
    const num = (v: number) => String(Number(v));
    const emitterCells = doc.createElementNS(CAML_NS, 'emitterCells');
    emitterLayer.emitterCells?.forEach((cell, index) => {
      const emitterCell = doc.createElementNS(CAML_NS, 'CAEmitterCell');
      const contents = doc.createElementNS(CAML_NS, 'contents');
      const cg = doc.createElementNS(CAML_NS, 'CGImage');
      setAttr(cg, 'src', cell.src);
      contents.appendChild(cg);
      const alpha = cell.alpha;
      if (cell.color) {
        const floatTriplet = hexToForegroundColor(cell.color);
        const op = typeof alpha === 'number' ? Math.max(0, Math.min(1, alpha)) : undefined;
        if (typeof op === 'number' && op < 1) {
          const color = doc.createElementNS(CAML_NS, 'color');
          if (floatTriplet) color.setAttribute('value', floatTriplet);
          const op2 = Math.round(op * 100) / 100;
          color.setAttribute('opacity', String(op2));
          emitterCell.appendChild(color);
        } else {
          if (floatTriplet) setAttr(emitterCell, 'color', floatTriplet);
        }
      }
      emitterCell.appendChild(contents);
      emitterCell.setAttribute('id', cell.id);
      emitterCell.setAttribute('name', `Cell ${index + 1}`);
      emitterCell.setAttribute('contentsScale', num(cell.contentsScale));
      emitterCell.setAttribute('birthRate', num(cell.birthRate));
      emitterCell.setAttribute('lifetime', num(cell.lifetime));
      emitterCell.setAttribute('velocity', num(cell.velocity));
      emitterCell.setAttribute('emissionRange', num(rad(cell.emissionRange)));
      emitterCell.setAttribute('emissionLongitude', num(rad(cell.emissionLongitude)));
      emitterCell.setAttribute('emissionLatitude', num(rad(cell.emissionLatitude)));
      emitterCell.setAttribute('scale', num(cell.scale));
      emitterCell.setAttribute('scaleRange', num(cell.scaleRange));
      emitterCell.setAttribute('scaleSpeed', num(cell.scaleSpeed));
      emitterCell.setAttribute('alphaRange', num(cell.alphaRange));
      emitterCell.setAttribute('alphaSpeed', num(cell.alphaSpeed));
      emitterCell.setAttribute('spin', num(rad(cell.spin)));
      emitterCell.setAttribute('spinRange', num(rad(cell.spinRange)));
      emitterCell.setAttribute('xAcceleration', num(cell.xAcceleration));
      emitterCell.setAttribute('yAcceleration', num(cell.yAcceleration));
      emitterCell.setAttribute('redRange', num(cell.redRange));
      emitterCell.setAttribute('greenRange', num(cell.greenRange));
      emitterCell.setAttribute('blueRange', num(cell.blueRange));
      emitterCell.setAttribute('redSpeed', num(cell.redSpeed));
      emitterCell.setAttribute('greenSpeed', num(cell.greenSpeed));
      emitterCell.setAttribute('blueSpeed', num(cell.blueSpeed));
      emitterCells.appendChild(emitterCell);
    });
    el.appendChild(emitterCells);
  }

  if (layer.type === 'gradient') {
    const gradLayer = layer as any;
    const startX = gradLayer.startPoint?.x ?? 0;
    const startY = gradLayer.startPoint?.y ?? 0;
    const endX = gradLayer.endPoint?.x ?? 1;
    const endY = gradLayer.endPoint?.y ?? 1;

    setAttr(el, 'startPoint', `${startX} ${startY}`);
    setAttr(el, 'endPoint', `${endX} ${endY}`);

    if (gradLayer.colors && gradLayer.colors.length > 0) {
      const colorsEl = doc.createElementNS(CAML_NS, 'colors');
      for (const gradColor of gradLayer.colors) {
        const cgColor = doc.createElementNS(CAML_NS, 'CGColor');
        const colorValue = hexToForegroundColor(gradColor.color);
        if (colorValue) {
          cgColor.setAttribute('value', colorValue);
        }
        if (gradColor.opacity < 1) {
          const op = Math.round(gradColor.opacity * 100) / 100;
          cgColor.setAttribute('opacity', String(op));
        }
        colorsEl.appendChild(cgColor);
      }
      el.appendChild(colorsEl);
    }

    const typeEl = doc.createElementNS(CAML_NS, 'type');
    typeEl.setAttribute('value', gradLayer.gradientType || 'axial');
    el.appendChild(typeEl);
  }

  if (layer.type === 'replicator') {
    const replicatorLayer = layer as ReplicatorLayer;

    // instanceColor must be set to white (1 1 1) for sublayer colors to show through
    setAttr(el, 'instanceColor', '1 1 1');

    // Set instance count (default 1)
    setAttr(el, 'instanceCount', replicatorLayer.instanceCount ?? 1);

    // Set instance delay (default 0)
    if (typeof replicatorLayer.instanceDelay === 'number') {
      setAttr(el, 'instanceDelay', replicatorLayer.instanceDelay);
    }

    // Build instanceTransform string
    const parts: string[] = [];
    const trans = replicatorLayer.instanceTranslation;
    if (trans && (trans.x !== 0 || trans.y !== 0 || trans.z !== 0)) {
      parts.push(`translate(${trans.x}, ${trans.y}, ${trans.z})`);
    }

    const rot = replicatorLayer.instanceRotation;
    if (typeof rot === 'number' && rot !== 0) {
      parts.push(`rotate(${rot}deg)`);
    }

    if (parts.length > 0) {
      setAttr(el, 'instanceTransform', parts.join(' '));
    }
    setAttr(el, 'preservesDepth', '1');
  }
  if ((layer.type === 'transform' || layer.type === 'replicator') && layer.perspective) {
    setAttr(el, 'sublayerTransform', `perspective(${layer.perspective})`)
  }
  if (wallpaperParallaxGroupsInput) {
    const style = doc.createElementNS(CAML_NS, 'style');

    const wallpaperBackgroundAssetNames = doc.createElementNS(CAML_NS, 'wallpaperBackgroundAssetNames');
    wallpaperBackgroundAssetNames.setAttribute('type', 'NSArray');
    style.appendChild(wallpaperBackgroundAssetNames);

    const wallpaperFloatingAssetNames = doc.createElementNS(CAML_NS, 'wallpaperFloatingAssetNames');
    wallpaperFloatingAssetNames.setAttribute('type', 'NSArray');
    style.appendChild(wallpaperFloatingAssetNames);

    const wallpaperParallaxGroups = doc.createElementNS(CAML_NS, 'wallpaperParallaxGroups');
    wallpaperParallaxGroups.setAttribute('type', 'NSArray');
    for (const dict of wallpaperParallaxGroupsInput) {
      const nsDict = doc.createElementNS(CAML_NS, 'NSDictionary');

      const axis = doc.createElementNS(CAML_NS, 'axis');
      axis.setAttribute('type', 'string');
      axis.setAttribute('value', dict.axis);
      nsDict.appendChild(axis);

      const image = doc.createElementNS(CAML_NS, 'image');
      image.setAttribute('type', 'string');
      image.setAttribute('value', dict.image);
      nsDict.appendChild(image);

      const keyPath = doc.createElementNS(CAML_NS, 'keyPath');
      keyPath.setAttribute('type', 'string');
      keyPath.setAttribute('value', dict.keyPath);
      nsDict.appendChild(keyPath);

      const layerName = doc.createElementNS(CAML_NS, 'layerName');
      layerName.setAttribute('type', 'string');
      layerName.setAttribute('value', dict.layerName);
      nsDict.appendChild(layerName);

      // map 端点恒写 real（真机验过的分层包就是 real，integer 系统不驱动）。
      const realVal = (v: number) => Number.isInteger(v) ? `${v}.0` : String(v);
      const mapMaxTo = doc.createElementNS(CAML_NS, 'mapMaxTo');
      mapMaxTo.setAttribute('type', 'real');
      mapMaxTo.setAttribute('value', realVal(dict.mapMaxTo));
      nsDict.appendChild(mapMaxTo);

      const mapMinTo = doc.createElementNS(CAML_NS, 'mapMinTo');
      mapMinTo.setAttribute('type', 'real');
      mapMinTo.setAttribute('value', realVal(dict.mapMinTo));
      nsDict.appendChild(mapMinTo);

      const title = doc.createElementNS(CAML_NS, 'title');
      title.setAttribute('type', 'string');
      title.setAttribute('value', dict.title);
      nsDict.appendChild(title);

      const path = findPathToByName(layer.children || [], dict.layerName);
      // view 优先本文档画布（分层文件全文件一个 view），其次条目自带 view，
      // 最后才靠祖先组名推断。旧写法只靠推断，Background 文件里全写成了 Floating。
      const view = docView || (dict.view === 'Background' || dict.view === 'Floating' ? dict.view
        : path?.some((l) => l.name === 'BACKGROUND') ? 'Background' : 'Floating');
      const viewEl = doc.createElementNS(CAML_NS, 'view');
      viewEl.setAttribute('type', 'string');
      viewEl.setAttribute('value', view);
      nsDict.appendChild(viewEl);

      wallpaperParallaxGroups.appendChild(nsDict);
    }

    style.appendChild(wallpaperParallaxGroups);

    const wallpaperPropertyGroups = doc.createElementNS(CAML_NS, 'wallpaperPropertyGroups');
    wallpaperPropertyGroups.setAttribute('type', 'NSArray');

    // 单文件陀螺仪包没有 LKState/LKStateTransition，三态全靠这里的
    // v_sleep/v_lock/v_home 按上滑进度插值。以前只遍历 Locked 覆盖：
    // 只在 Unlock/Sleep 改过的位置整条丢掉、缺的态写出 undefined，
    // 上滑时那一层就一格一格跳（2026-12-23 巨人包 build75/76 仍抖：
    // 分层导入带深景信号，导出走单文件，LK 切换修复根本没进包）。
    // 改成三态并集 + 缺值按预览同一口径补（Locked 沿用、Unlock 不外填、
    // 都没有才模型值，见 lib/ca/state-value）+ 每层补齐
    // position/bounds/opacity 完整组（照真机能动的单文件包）。
    // speed/timeOffset 是时间轴自己的，不进属性组，免得系统按上滑
    // 进度插值速度/时间轴、和 scrub 动画互相打架。
    type PropEntry = { targetId: string; keyPath: string; values: Record<string, number> };
    // 静止浮动外壳只许带 speed 开关（见 lib/idle.ts）：外壳上若还留着
    // 人物同款 position/transform.scale 覆盖（选中外壳拖动/缩放写进去的），
    // 装机时外壳缩一次、人物再缩一次，人物就多缩一倍、位置也偏
    // （2026-12-23 巨人包实证：外壳和三笠各一份 scale 0.42，装机人物
    // 正好是预览的 0.42 倍；预览里外壳的浮动动画把缩放盖住，看不出来）。
    // 导出时剥掉外壳的非 speed 覆盖，人物自己的覆盖原样保留。
    const idleWrapperIds = new Set<string>();
    const collectIdleWrappers = (list: any[]) => {
      for (const l of list || []) {
        if (l?.idleRootFor || l?.id === 'morphIdleRoot' || String(l?.id || '').startsWith('idleRoot-')) idleWrapperIds.add(l.id);
        if (l?.children?.length) collectIdleWrappers(l.children);
      }
    };
    collectIdleWrappers(layer.children || []);
    const propMap = new Map<string, PropEntry>();
    const modelValOf = (l: any, keyPath: string): number | undefined => {
      switch (keyPath) {
        case 'position.x': return l?.position?.x;
        case 'position.y': return l?.position?.y;
        case 'bounds.size.width': return l?.size?.w;
        case 'bounds.size.height': return l?.size?.h;
        case 'opacity': return l?.opacity ?? 1;
        case 'cornerRadius': return l?.cornerRadius ?? 0;
        case 'zPosition': return l?.zPosition ?? 0;
        case 'transform.scale': case 'transform.scale.xy':
          // 模型缩放写在图层 transform 里（折叠后人物缩放就在这），
          // 写死 1 会把缺态补成原尺寸，和预览对不上。
          return typeof l?.scale === 'number' ? l.scale : 1;
        case 'transform.scale.x':
          return typeof l?.scaleX === 'number' ? l.scaleX : (typeof l?.scale === 'number' ? l.scale : 1);
        case 'transform.scale.y':
          return typeof l?.scaleY === 'number' ? l.scaleY : (typeof l?.scale === 'number' ? l.scale : 1);
        case 'transform.rotation.z': return l?.rotation ?? 0;
        case 'transform.rotation.x': return l?.rotationX ?? 0;
        case 'transform.rotation.y': return l?.rotationY ?? 0;
        default: return undefined;
      }
    };
    for (const state of ['Locked', 'Unlock', 'Sleep']) {
      for (const dict of stateOverridesInput?.[state] ?? []) {
        if (dict.keyPath === 'speed' || dict.keyPath === 'timeOffset') continue;
        if (idleWrapperIds.has(dict.targetId) && dict.keyPath !== 'zPosition') continue;
        if (typeof dict.value !== 'number') continue;
        const key = `${dict.targetId}\n${dict.keyPath}`;
        const entry = propMap.get(key) ?? { targetId: dict.targetId, keyPath: dict.keyPath, values: {} };
        entry.values[state] = dict.value;
        propMap.set(key, entry);
      }
    }
    // 完整组：BACKGROUND/FLOATING 下每层补 position/bounds/opacity。
    // 带同 keyPath 启用动画的层跳过那一条（浮动外壳/时间轴自己在动，
    // 属性组再写位置会和动画打架）；组本身不补（视差可能挂在组上）。
    const collectLayers = (list: any[]) => {
      for (const l of list || []) {
        if (l.name !== 'BACKGROUND' && l.name !== 'FLOATING' && !idleWrapperIds.has(l.id)) {
          for (const keyPath of ['position.x', 'position.y', 'bounds.size.width', 'bounds.size.height', 'opacity']) {
            const key = `${l.id}\n${keyPath}`;
            if (propMap.has(key)) continue;
            if ((l.animations || []).some((a: any) => a?.enabled && a.keyPath === keyPath)) continue;
            const v = modelValOf(l, keyPath);
            if (typeof v !== 'number') continue;
            propMap.set(key, { targetId: l.id, keyPath, values: { Locked: v, Unlock: v, Sleep: v } });
          }
        }
        if (l.children?.length) collectLayers(l.children);
      }
    };
    collectLayers(layer.children || []);

    const writtenProp = new Set<string>();
    for (const entry of propMap.values()) {
      const currentLayer = findById(layer.children || [], entry.targetId);
      if (!currentLayer) continue;
      // 属性组按图层名寻址，同名同属性只写一条，后写的会盖前写的。
      const nameKey = `${currentLayer.name}\n${entry.keyPath}`;
      if (writtenProp.has(nameKey)) continue;
      writtenProp.add(nameKey);
      const path = findPathTo(layer.children || [], entry.targetId);
      const view = docView || (path?.some((l) => l.name === 'BACKGROUND') ? 'Background' : 'Floating');
      const model = modelValOf(currentLayer, entry.keyPath);
      const pick = (state: string) => effectiveStateValue(entry.values, state, model) ?? 0;
      const isRotation = entry.keyPath.startsWith('transform.rotation.');
      const fmt = (v: number) => isRotation ? degToRad(v).toFixed(5) : String(v);
      const nsDict = doc.createElementNS(CAML_NS, 'NSDictionary');
      const image = doc.createElementNS(CAML_NS, 'image');
      image.setAttribute('type', 'null');
      nsDict.appendChild(image);
      const keyPath = doc.createElementNS(CAML_NS, 'keyPath');
      keyPath.setAttribute('type', 'string');
      keyPath.setAttribute('value', entry.keyPath);
      nsDict.appendChild(keyPath);
      const layerName = doc.createElementNS(CAML_NS, 'layerName');
      layerName.setAttribute('type', 'string');
      layerName.setAttribute('value', currentLayer.name);
      nsDict.appendChild(layerName);
      for (const [tag, state] of [['v_home', 'Unlock'], ['v_lock', 'Locked'], ['v_sleep', 'Sleep']] as const) {
        const el = doc.createElementNS(CAML_NS, tag);
        el.setAttribute('type', 'real');
        el.setAttribute('value', fmt(pick(state)));
        nsDict.appendChild(el);
      }
      const viewEl = doc.createElementNS(CAML_NS, 'view');
      viewEl.setAttribute('type', 'string');
      viewEl.setAttribute('value', view);
      nsDict.appendChild(viewEl);
      wallpaperPropertyGroups.appendChild(nsDict);
    }
    style.appendChild(wallpaperPropertyGroups);

    el.appendChild(style);
  }

  if (layer.children && layer.children.length > 0) {
    const sublayersEl = doc.createElementNS(CAML_NS, 'sublayers');
    layer.children.forEach((child) => {
      const childEl = serializeLayer(doc, child, project);
      sublayersEl.appendChild(childEl);
    });
    el.appendChild(sublayersEl);
  }

  const animations = layer.animations || []
  if (animations.length > 0) {
    const animationsEl = doc.createElementNS(CAML_NS, 'animations');
    // This ensures proper 3D transformation order: rotation.y must be processed before other rotation properties to avoid flickering
    const orderedAnimations = [...animations].sort((a, b) => {
      const priority = (kp: unknown) => {
        if (kp === 'transform.rotation.y') return 0;
        return 1;
      };
      return priority(a?.keyPath) - priority(b?.keyPath);
    });
    orderedAnimations.forEach((anim, index) => {
      if (anim?.enabled && Array.isArray(anim.values) && anim.values.length > 0) {
        const keyPath = (anim.keyPath ?? 'position') as KeyPath;
        // 环境循环动画（雨滴这种 infinite=1 的数值动画）必须照伦敦雨夜原包的写法导出，
        // 不然真机上静止不动（2026-12-11 真机逐项排除：错开方式、放哪层、整数/小数、
        // 稀疏/密集关键帧单独改都没用；把元素命名 animation0/1/2/3、values 在
        // keyTimes 前、图层属性、图片存放位置等整套对齐伦敦后才滑）。
        // scrub（infinite=0）和视频 contents 循环保持原写法，不动已验通的路子。
        const AMBIENT_KEYPATHS = ['position.x', 'position.y', 'transform.scale', 'transform.scale.xy', 'transform.scale.x', 'transform.scale.y', 'opacity', 'transform.rotation.z'];
        const isAmbientLoop = Number((anim as any).infinite ?? 1) === 1 && AMBIENT_KEYPATHS.includes(keyPath as string);
        if (isAmbientLoop && Array.isArray(anim.keyTimes) && anim.keyTimes.length === anim.values.length && anim.values.length > 1 && anim.values.length < 181) {
          // 密集烘焙：照伦敦一条动画 181 个数值，编辑器模型里仍存稀疏关键点。
          const srcValues = (anim.values as Array<any>).map((v) => Number(v));
          const srcKeyTimes = (anim.keyTimes as Array<any>).map((v) => Number(v));
          const denseValues: number[] = [];
          const denseKeyTimes: number[] = [];
          for (let i = 0; i < 181; i++) {
            const t = i / 180;
            denseKeyTimes.push(t);
            let val = srcValues[srcValues.length - 1];
            if (t <= srcKeyTimes[0]) val = srcValues[0];
            else {
              for (let j = 0; j < srcKeyTimes.length - 1; j++) {
                if (t >= srcKeyTimes[j] && t <= srcKeyTimes[j + 1]) {
                  const span = srcKeyTimes[j + 1] - srcKeyTimes[j];
                  const f = span === 0 ? 0 : (t - srcKeyTimes[j]) / span;
                  val = srcValues[j] + (srcValues[j + 1] - srcValues[j]) * f;
                  break;
                }
              }
            }
            denseValues.push(Math.round(val * 100000) / 100000);
          }
          anim = { ...anim, values: denseValues, keyTimes: denseKeyTimes } as typeof anim;
        }
        const a = doc.createElementNS(CAML_NS, isAmbientLoop ? `animation${index}` : 'animation');
        if (!isAmbientLoop) a.setAttribute('key', `animation-${index}`);
        a.setAttribute('type', 'CAKeyframeAnimation');
        a.setAttribute('keyPath', keyPath);
        if (!isAmbientLoop) a.setAttribute('autoreverses', String((anim.autoreverses ?? 0) as number));
        // beginTime / timeOffset：无限循环的环境动画（雨滴这种）错开靠 timeOffset（相位），
        // 不能靠 beginTime（未来开始时间）——真机上 beginTime 在未来的循环动画不跑、是静止的
        //（伦敦雨夜就是 beginTime=0 + timeOffset 错开）。编辑器内部用 beginTimeSeconds 存错开量，
        // 导出这类动画时转成 timeOffset、beginTime 写 0。非循环动画照原样写 beginTime。
        const beginTime = (anim as any).beginTimeSeconds;
        const isInfiniteLoop = Number((anim as any).infinite ?? 1) === 1;
        if (isInfiniteLoop && Number.isFinite(beginTime) && beginTime > 0) {
          a.setAttribute('beginTime', '1e-100');
          a.setAttribute('timeOffset', String(beginTime));
        } else {
          a.setAttribute('beginTime', Number.isFinite(beginTime) && beginTime > 0 ? String(beginTime) : '1e-100');
        }
        // fillMode：'both' 让动画开始前显示首帧、结束后留住末帧，
        // 9138 的花苞 scrub 靠它在锁屏（时间轴 0）时显示缩放 0，丢了锁屏就开花。
        if ((anim as any).fillMode) a.setAttribute('fillMode', String((anim as any).fillMode));
        const providedDur = Number((anim as any).durationSeconds);
        const duration = Number.isFinite(providedDur) && providedDur > 0
          ? providedDur
          : Math.max(1, (anim.values?.length || 1) - 1);
        a.setAttribute('duration', String(duration));
        if (!isAmbientLoop) a.setAttribute('speed', String(anim.speed || 1));
        a.setAttribute('removedOnCompletion', '0');
        const infinite = Number((anim as any).infinite ?? 1) === 1;
        const providedRepeat = Number((anim as any).repeatDurationSeconds);
        const repeatDuration = Number.isFinite(providedRepeat) && providedRepeat > 0 ? providedRepeat : duration;
        if (infinite) {
          a.setAttribute('repeatCount', 'inf');
          if (!isAmbientLoop) a.setAttribute('repeatDuration', 'inf');
        } else {
          a.setAttribute('repeatDuration', String(repeatDuration));
        }
        a.setAttribute('calculationMode', anim.calculationMode ?? 'linear');
        if (!isAmbientLoop) a.setAttribute('timingFunction', anim.timingFunction ?? 'linear');
        let pendingKeyTimesEl: Element | null = null;
        if (anim.keyTimes && anim.keyTimes.length > 0) {
          const keyTimesEl = doc.createElementNS(CAML_NS, 'keyTimes');
          for (const [i, kt] of anim.keyTimes.entries()) {
            const realEl = doc.createElementNS(CAML_NS, 'real');
            // keyTimes 原样写：旧代码把第一项强制写 0，会把苞的起始时间抹掉
            //（起始 0.3 的苞变成从 0 就开始开，全挤在开头一起开）。
            // 编辑器里建的动画第一项本来就是 0，原样写行为不变。
            realEl.setAttribute('value', String(kt));
            keyTimesEl.appendChild(realEl);
          }
          if (anim.calculationMode === 'discrete' && anim.keyTimes.length === (anim.values?.length ?? -1)) {
            const finalDiscreteEl = doc.createElementNS(CAML_NS, 'real');
            finalDiscreteEl.setAttribute('value', '1');
            keyTimesEl.appendChild(finalDiscreteEl);
          }
          pendingKeyTimesEl = keyTimesEl;
        }
        const valuesEl = doc.createElementNS(CAML_NS, 'values');
        if (keyPath === 'position') {
          for (const ptRaw of anim.values as Array<any>) {
            const pt = ptRaw || {};
            const p = doc.createElementNS(CAML_NS, 'CGPoint');
            const cx = Math.round(Number(pt?.x ?? 0));
            const cy = Math.round(Number(pt?.y ?? 0));
            p.setAttribute('value', `${cx} ${cy}`);
            valuesEl.appendChild(p);
          }
        } else if (keyPath === 'position.x' || keyPath === 'position.y') {
          // 位置动画数值照伦敦写 <real> 小数，不取整、不写 integer。
          for (const v of anim.values as Array<any>) {
            const n = Number(v);
            const realEl = doc.createElementNS(CAML_NS, 'real');
            realEl.setAttribute('value', String(Number.isFinite(n) ? n : 0));
            valuesEl.appendChild(realEl);
          }
        } else if (keyPath === 'transform.rotation.x' || keyPath === 'transform.rotation.y' || keyPath === 'transform.rotation.z') {
          for (const v of anim.values as Array<any>) {
            const deg = Number(v);
            const rad = (Number.isFinite(deg) ? deg : 0) * Math.PI / 180;
            const realEl = doc.createElementNS(CAML_NS, 'real');
            realEl.setAttribute('value', String(rad));
            valuesEl.appendChild(realEl);
          }
        } else if (keyPath === 'transform.scale' || keyPath === 'transform.scale.xy' || keyPath === 'transform.scale.x' || keyPath === 'transform.scale.y' || keyPath === 'anchorPoint.x' || keyPath === 'anchorPoint.y') {
          // 缩放 scrub（花苞开花 0→1）：按 <real> 写，和导入那边的读法对应。
          for (const v of anim.values as Array<any>) {
            const n = Number(v);
            const sc = Number.isFinite(n) ? n : 1;
            const realEl = doc.createElementNS(CAML_NS, 'real');
            realEl.setAttribute('value', String(sc));
            valuesEl.appendChild(realEl);
          }
        } else if (keyPath === 'transform.translation.x' || keyPath === 'transform.translation.y') {
          // 位移 scrub（粒子/碎片飞散）：值是相对家里的偏移差，按 <real> 写，
          // 不取整、不转弧度，和导入那边的读法对应。
          for (const v of anim.values as Array<any>) {
            const n = Number(v);
            const d = Number.isFinite(n) ? n : 0;
            const realEl = doc.createElementNS(CAML_NS, 'real');
            realEl.setAttribute('value', String(d));
            valuesEl.appendChild(realEl);
          }
        } else if (keyPath === 'contentsRect.origin.x' || keyPath === 'contentsRect.origin.y') {
          // 图集换帧的裁切框原点：单位坐标小数照原样写，不取整。
          for (const v of anim.values as Array<any>) {
            const n = Number(v);
            const realEl = doc.createElementNS(CAML_NS, 'real');
            realEl.setAttribute('value', String(Number.isFinite(n) ? n : 0));
            valuesEl.appendChild(realEl);
          }
        } else if (keyPath === 'opacity') {
          for (const v of anim.values as Array<any>) {
            const n = Number(v);
            const op = Number.isFinite(n) ? n : 1;
            const realEl = doc.createElementNS(CAML_NS, 'real');
            realEl.setAttribute('value', String(op));
            valuesEl.appendChild(realEl);
          }
        } else if (keyPath === 'bounds') {
          for (const ptRaw of anim.values as Array<any>) {
            const pt = ptRaw || {};
            const p = doc.createElementNS(CAML_NS, 'CGRect');
            const w = Math.round(Number(pt?.w ?? 0));
            const h = Math.round(Number(pt?.h ?? 0));
            p.setAttribute('value', `0 0 ${w} ${h}`);
            valuesEl.appendChild(p);
          }
        } else if (keyPath === 'colors') {
          const expectedLength = layer.type === 'gradient' ? (layer as any).colors?.length ?? 0 : 0;
          for (const stopsRaw of anim.values as Array<any>) {
            let stops = Array.isArray(stopsRaw) ? [...stopsRaw] : [];
            if (expectedLength > 0) {
              while (stops.length < expectedLength) {
                stops.push(stops[stops.length - 1] || { color: '#ffffff', opacity: 1 });
              }
              if (stops.length > expectedLength) {
                stops.length = expectedLength;
              }
            }
            const nsArray = doc.createElementNS(CAML_NS, 'NSArray');
            for (const stop of stops) {
              const cgColor = doc.createElementNS(CAML_NS, 'CGColor');
              const colorValue = hexToForegroundColor(stop.color);
              if (colorValue) cgColor.setAttribute('value', colorValue);
              const op = stop.opacity ?? 1;
              if (op < 1) cgColor.setAttribute('opacity', String(Math.round(op * 100) / 100));
              nsArray.appendChild(cgColor);
            }
            valuesEl.appendChild(nsArray);
          }
        } else if (keyPath === 'backgroundColor') {
          for (const v of anim.values as Array<any>) {
            const hexColor = typeof v === 'string' ? v : '#ffffff';
            const floatTriplet = hexToForegroundColor(hexColor);
            const cgColor = doc.createElementNS(CAML_NS, 'CGColor');
            if (floatTriplet) {
              cgColor.setAttribute('value', floatTriplet);
            }
            valuesEl.appendChild(cgColor);
          }
        }
        // 环境循环照伦敦 values 在 keyTimes 前；scrub 保持原顺序（已验通，不动）。
        if (isAmbientLoop) {
          a.appendChild(valuesEl);
          if (pendingKeyTimesEl) a.appendChild(pendingKeyTimesEl);
        } else {
          if (pendingKeyTimesEl) a.appendChild(pendingKeyTimesEl);
          a.appendChild(valuesEl);
        }
        animationsEl.appendChild(a);
      }
    });
    el.appendChild(animationsEl);
  }

  return el;
}