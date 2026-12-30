import { CAEmitterCell } from '@/components/editor/emitter/emitter';
import { AnyLayer, TextLayer, VideoLayer, CAStateOverrides, CAStateTransitions, GyroParallaxDictionary, KeyPath, Animations, EmitterLayer, LayerBase, LayerAction, ReplicatorLayer, LiquidGlassLayer, TimingFunction, CalculationMode, ColorsKeyframeValue } from './types';
import { blendModes } from '../blending';
import { Filter, SupportedFilterTypes } from '../filters';
import { CAML_NS } from './serialize/serializeCAML';
import { radToDeg } from '../utils';

function attr(node: Element, name: string): string | undefined {
  const v = node.getAttribute(name);
  return v === null ? undefined : v;
}

function directChildByTagNS(el: Element, tag: string): Element | undefined {
  const kids = Array.from(el.children) as Element[];
  return kids.find((c) => (c as any).namespaceURI === CAML_NS && c.localName === tag);
}
function directChildrenByTagNS(el: Element, tag: string): Element[] {
  const kids = Array.from(el.children) as Element[];
  return kids.filter((c) => (c as any).namespaceURI === CAML_NS && c.localName === tag);
}

function parseNumericAttr(element: Element, attrName: string, fallback?: number): number | undefined {
  const value = attr(element, attrName);
  if (!value) return fallback;
  const num = Number(value);
  return Number.isFinite(num) ? num : fallback;
}

function parseBooleanAttr(element: Element, attrName: string): 0 | 1 | undefined {
  const value = attr(element, attrName);
  if (value === undefined) return undefined;
  return (value === '1' || value === 'true') ? 1 : 0;
}

export function parseStateTransitions(xml: string): CAStateTransitions {
  const out: CAStateTransitions = [];
  try {
    const doc = new DOMParser().parseFromString(xml, 'application/xml');
    const caml = doc.getElementsByTagNameNS(CAML_NS, 'caml')[0] || doc.documentElement;
    if (!caml) return out;
    const transEl = caml.getElementsByTagNameNS(CAML_NS, 'stateTransitions')[0];
    if (!transEl) return out;
    const transNodes = Array.from(transEl.getElementsByTagNameNS(CAML_NS, 'LKStateTransition'));
    for (const tn of transNodes) {
      const fromState = tn.getAttribute('fromState') || '';
      const toState = tn.getAttribute('toState') || '';
      const elementsEl = tn.getElementsByTagNameNS(CAML_NS, 'elements')[0];
      const elements: any[] = [];
      if (elementsEl) {
        const elNodes = Array.from(elementsEl.getElementsByTagNameNS(CAML_NS, 'LKStateTransitionElement'));
        for (const en of elNodes) {
          const targetId = en.getAttribute('targetId') || '';
          const keyPath = en.getAttribute('key') || en.getAttribute('keyPath') || '';
          let animation: any = undefined;
          const animEl = en.getElementsByTagNameNS(CAML_NS, 'animation')[0];
          if (animEl) {
            const type = animEl.getAttribute('type') || '';
            // 关键帧值：CAKeyframeAnimation 的 <values> 里是一串 <real value="..."/>，
            // 比如缩放从 0.001 长到 0.681；<keyTimes> 是每帧的时间点（0-1）。
            // 之前没读这部分，切换动画播不出来（兰叶花开那种开花、长大）。
            const valuesEl = animEl.getElementsByTagNameNS(CAML_NS, 'values')[0];
            const values: number[] = [];
            if (valuesEl) {
              const realNodes = Array.from(valuesEl.getElementsByTagNameNS(CAML_NS, 'real'));
              for (const rn of realNodes) {
                const v = Number(rn.getAttribute('value') || '');
                if (Number.isFinite(v)) values.push(v);
              }
            }
            const keyTimesEl = animEl.getElementsByTagNameNS(CAML_NS, 'keyTimes')[0];
            const keyTimes: number[] = [];
            if (keyTimesEl) {
              const realNodes = Array.from(keyTimesEl.getElementsByTagNameNS(CAML_NS, 'real'));
              for (const rn of realNodes) {
                const v = Number(rn.getAttribute('value') || '');
                if (Number.isFinite(v)) keyTimes.push(v);
              }
            }
            // 基础动画（CABasicAnimation）的起止值：<fromValue value="1"/> / <toValue value="2"/>。
            // 比奇堡的开箱切换就是这种（timeOffset 1→2），以前只读 <values>，这种全漏了。
            const readScalar = (tag: string): number | undefined => {
              const n = animEl.getElementsByTagNameNS(CAML_NS, tag)[0];
              // 两种写法都认：子元素 <fromValue value="0"/>（编辑器导出）和
              // 属性 fromValue="0"（落雪这种手写包，真机认属性写法）。
              // 只读子元素时属性写法的切换 from/to 全丢，导入上滑 scrub 不动。
              const raw = n ? (n.getAttribute('value') ?? n.textContent ?? '') : (animEl.getAttribute(tag) ?? '');
              if (raw === '') return undefined;
              const v = Number(raw);
              return Number.isFinite(v) ? v : undefined;
            };
            animation = {
              type,
              damping: Number(animEl.getAttribute('damping') || '') || undefined,
              mass: Number(animEl.getAttribute('mass') || '') || undefined,
              stiffness: Number(animEl.getAttribute('stiffness') || '') || undefined,
              velocity: Number(animEl.getAttribute('velocity') || '') || undefined,
              duration: Number(animEl.getAttribute('duration') || '') || undefined,
              fillMode: animEl.getAttribute('fillMode') || undefined,
              keyPath: animEl.getAttribute('keyPath') || undefined,
              values: values.length ? values : undefined,
              keyTimes: keyTimes.length ? keyTimes : undefined,
              fromValue: readScalar('fromValue'),
              toValue: readScalar('toValue'),
            };
          }
          if (targetId && keyPath) elements.push({ targetId, keyPath, animation });
        }
      }
      out.push({ fromState, toState, elements });
    }
  } catch {
  }
  return out;
}

export function parseWallpaperParallaxGroups(xml: string): GyroParallaxDictionary[] {
  const result: GyroParallaxDictionary[] = [];
  try {
    const doc = new DOMParser().parseFromString(xml, 'application/xml');
    const caml = doc.getElementsByTagNameNS(CAML_NS, 'caml')[0] || doc.documentElement;
    if (!caml) return result;

    const rootLayer = caml.getElementsByTagNameNS(CAML_NS, 'CALayer')[0];
    if (!rootLayer) return result;

    const style = rootLayer.getElementsByTagNameNS(CAML_NS, 'style')[0];
    if (!style) return result;

    const wallpaperParallaxGroups = style.getElementsByTagNameNS(CAML_NS, 'wallpaperParallaxGroups')[0];
    if (!wallpaperParallaxGroups) return result;

    const dicts = Array.from(wallpaperParallaxGroups.getElementsByTagNameNS(CAML_NS, 'NSDictionary'));
    const layerNames = Array.from(doc.querySelectorAll('[name]:not([name=""])')).map((el) => el.getAttribute('name'));
    for (const dict of dicts) {
      const layerName = dict.getElementsByTagNameNS(CAML_NS, 'layerName')[0]?.getAttribute('value') || '';
      if (!layerNames.includes(layerName)) continue;
      const axis = dict.getElementsByTagNameNS(CAML_NS, 'axis')[0]?.getAttribute('value') || 'x';
      const image = dict.getElementsByTagNameNS(CAML_NS, 'image')[0]?.getAttribute('value') || 'null';
      const keyPath = dict.getElementsByTagNameNS(CAML_NS, 'keyPath')[0]?.getAttribute('value') || 'position.x';
      const mapMaxTo = Number(dict.getElementsByTagNameNS(CAML_NS, 'mapMaxTo')[0]?.getAttribute('value') || '0');
      const mapMinTo = Number(dict.getElementsByTagNameNS(CAML_NS, 'mapMinTo')[0]?.getAttribute('value') || '0');
      const title = dict.getElementsByTagNameNS(CAML_NS, 'title')[0]?.getAttribute('value') || '';
      const view = dict.getElementsByTagNameNS(CAML_NS, 'view')[0]?.getAttribute('value') || 'Floating';

      result.push({
        axis: axis as 'x' | 'y',
        image,
        keyPath: keyPath as any,
        layerName,
        mapMaxTo,
        mapMinTo,
        title,
        view,
      });
    }
  } catch {
    return [];
  }
  return result;
}

export function parseStateOverrides(xml: string): CAStateOverrides {
  const result: CAStateOverrides = {};
  try {
    const doc = new DOMParser().parseFromString(xml, 'application/xml');
    const caml = doc.getElementsByTagNameNS(CAML_NS, 'caml')[0] || doc.documentElement;
    if (!caml) return result;
    const wallpaperPropertyGroups = caml.getElementsByTagNameNS(CAML_NS, 'wallpaperPropertyGroups')[0];
    if (wallpaperPropertyGroups) {
      const dictionaries = wallpaperPropertyGroups.getElementsByTagNameNS(CAML_NS, 'NSDictionary');
      for (const dict of dictionaries) {
        const layerName = directChildByTagNS(dict, 'layerName')?.getAttribute('value') || '';
        const layer = doc.querySelector(`[name="${layerName}"]`);
        const targetId = layer?.getAttribute('id') || '';
        const keyPath = directChildByTagNS(dict, 'keyPath')?.getAttribute('value') || '';
        let lockedValue = directChildByTagNS(dict, 'v_lock')?.getAttribute('value') || '';
        let homeValue = directChildByTagNS(dict, 'v_home')?.getAttribute('value') || '';
        let sleepValue = directChildByTagNS(dict, 'v_sleep')?.getAttribute('value') || '';
        const isRotation = keyPath === 'transform.rotation.z' || keyPath === 'transform.rotation.x' || keyPath === 'transform.rotation.y';

        if (isRotation) {
          homeValue = radToDeg(Number(homeValue)).toFixed(5);
          sleepValue = radToDeg(Number(sleepValue)).toFixed(5);
          lockedValue = radToDeg(Number(lockedValue)).toFixed(5);
        }
        result.Locked = [...(result.Locked || []), { targetId, keyPath, value: Number(lockedValue) }];
        result.Unlock = [...(result.Unlock || []), { targetId, keyPath, value: Number(homeValue) }];
        result.Sleep = [...(result.Sleep || []), { targetId, keyPath, value: Number(sleepValue) }];
      }
    } else {
      const statesEl = caml.getElementsByTagNameNS(CAML_NS, 'states')[0];
      if (!statesEl) return result;
      const stateNodes = Array.from(statesEl.getElementsByTagNameNS(CAML_NS, 'LKState'));
      for (const stateNode of stateNodes) {
        const name = stateNode.getAttribute('name') || '';
        const elements = stateNode.getElementsByTagNameNS(CAML_NS, 'elements')[0];
        const arr: { targetId: string; keyPath: string; value: string | number }[] = [];
        if (elements) {
          const setNodes = Array.from(elements.getElementsByTagNameNS(CAML_NS, 'LKStateSetValue'));
          for (const sn of setNodes) {
            const targetId = sn.getAttribute('targetId') || '';
            const keyPath = sn.getAttribute('keyPath') || '';
            let val: string | number = '';
            const valueNodes = sn.getElementsByTagNameNS(CAML_NS, 'value');
            if (valueNodes && valueNodes[0]) {
              const type = valueNodes[0].getAttribute('type') || '';
              const vAttr = valueNodes[0].getAttribute('value') || '';
              if (vAttr === "undefined") {
                continue;
              }
              if (/^(integer|float|real|number)$/i.test(type)) {
                const n = Number(vAttr);
                val = Number.isFinite(n) ? n : vAttr;
              } else if (type === 'CGColor') {
                val = floatsToHexColor(vAttr) ?? '#ffffff';
              } else {
                val = vAttr;
              }
            }
            if (typeof val === 'number') {
              const kp = keyPath || '';
              if (kp === 'transform.rotation.z' || kp === 'transform.rotation.x' || kp === 'transform.rotation.y') {
                val = radToDeg(val);
              }
            }
            if (targetId && keyPath) arr.push({ targetId, keyPath, value: val });
          }
        }
        result[name] = arr;
      }
    }
  } catch {
    // ignore
  }
  return result;
}

function parseNumberList(input?: string): number[] {
  if (!input) return [];
  return input
    .split(/[;\s]+/)
    .map((s) => s.trim())
    .filter(Boolean)
    .map((s) => Number(s));
}

export function floatsToHexColor(rgb: string | undefined): string | undefined {
  if (!rgb) return undefined;
  const parts = rgb.split(/[\s]+/).map((s) => Number(s));
  if (parts.length < 3) return undefined;
  const to255 = (f: number) => {
    const n = Math.max(0, Math.min(1, Number.isFinite(f) ? f : 0));
    return Math.round(n * 255);
  };
  const [r, g, b] = [to255(parts[0]), to255(parts[1]), to255(parts[2])];
  const hex = (n: number) => n.toString(16).padStart(2, '0');
  return `#${hex(r)}${hex(g)}${hex(b)}`;
}

export function parseCAML(xml: string): AnyLayer | null {
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  const caml = doc.getElementsByTagNameNS(CAML_NS, 'caml')[0] || doc.documentElement;
  if (!caml) return null;
  let root = caml.getElementsByTagNameNS(CAML_NS, 'CALayer')[0];
  if (!root) return null;
  if (root.id === '__capRootLayer__') {
    // 编辑器自己的包：capRootLayer 下只有一个真正的根（Root Layer），取它；
    // 第三方包（迎风花开）：capRootLayer 下直接就是 16 个分组，根就是它自己。
    // 旧代码直接取第一个子孙 CALayer，只拿到第一个分组，剩下 15 组全丢了。
    const subs = directChildByTagNS(root, 'sublayers');
    const kids = subs ? Array.from(subs.children).filter((n) => n.localName === 'CALayer') : [];
    if (kids.length === 1) root = kids[0] as Element;
  }
  return parseCALayer(root);
}

export function parseStates(xml: string): string[] {
  try {
    const doc = new DOMParser().parseFromString(xml, 'application/xml');
    const caml = doc.getElementsByTagNameNS(CAML_NS, 'caml')[0] || doc.documentElement;
    if (!caml) return [];
    const wallpaperPropertyGroups = caml.getElementsByTagNameNS(CAML_NS, 'wallpaperPropertyGroups')[0];
    if (wallpaperPropertyGroups) {
      return ['Locked', 'Unlock', 'Sleep']
    }

    const statesEl = caml.getElementsByTagNameNS(CAML_NS, 'states')[0];
    if (!statesEl) return [];
    const arr: string[] = [];
    const nodes = Array.from(statesEl.getElementsByTagNameNS(CAML_NS, 'LKState'));
    for (const n of nodes) {
      const name = n.getAttribute('name');
      if (name && name.trim()) arr.push(name.trim());
    }
    return arr;
  } catch {
    return [];
  }
}

function parseLayerBase(el: Element): LayerBase {
  const id = attr(el, 'id') || crypto.randomUUID();
  const name = attr(el, 'name') || 'Layer';
  const bounds = parseNumberList(attr(el, 'bounds'));
  const position = parseNumberList(attr(el, 'position'));
  const zPosition = parseNumericAttr(el, 'zPosition') || 0;
  const anchorPt = parseNumberList(attr(el, 'anchorPoint'));
  const cornerRadius = parseNumericAttr(el, 'cornerRadius') || 0;

  const rotationZ = parseNumericAttr(el, 'transform.rotation.z');
  const rotationX = parseNumericAttr(el, 'transform.rotation.x');
  const rotationY = parseNumericAttr(el, 'transform.rotation.y');
  
  const speed = parseNumericAttr(el, 'speed') ?? 1;

  // timeOffset：时间轴定格点（bloomTimeline/skyTimeline 的 0/2），没写就不设，
  // 写了就原样读回来（重导不丢）；0 也要认，不能用 || 吞掉。
  const timeOffset = parseNumericAttr(el, 'timeOffset');

  // 默认动作（<actions>）：只认 timeOffset 那一种（开花时间轴），
  // 读回来重导才不丢；别的动作类型先不认。
  let actions: LayerAction[] | undefined;
  const actionsEl = directChildByTagNS(el, 'actions');
  if (actionsEl) {
    const parsed: LayerAction[] = [];
    for (const child of Array.from(actionsEl.children)) {
      const kp = (child as Element).getAttribute('keyPath');
      const ty = (child as Element).getAttribute('type');
      if (kp !== 'timeOffset' || ty !== 'CABasicAnimation') continue;
      const dur = parseNumericAttr(child as Element, 'duration');
      if (dur === undefined) continue;
      const roc = parseNumericAttr(child as Element, 'removedOnCompletion');
      parsed.push({
        type: 'CABasicAnimation',
        keyPath: 'timeOffset',
        duration: dur,
        fillMode: (child as Element).getAttribute('fillMode') || undefined,
        removedOnCompletion: roc === 0 || roc === 1 ? roc : undefined,
      });
    }
    if (parsed.length > 0) actions = parsed;
  }

  const base: LayerBase = {
    id,
    name,
    position: { x: position[0] ?? 0, y: position[1] ?? 0 },
    size: { w: bounds[2] ?? 0, h: bounds[3] ?? 0 },
    zPosition,
    opacity: parseNumericAttr(el, 'opacity') ?? 1,
    cornerRadius,
    rotation: radToDeg(rotationZ || 0),
    rotationX: radToDeg(rotationX || 0),
    rotationY: radToDeg(rotationY || 0),
    anchorPoint: (anchorPt.length === 2 && (anchorPt[0] !== 0.5 || anchorPt[1] !== 0.5))
      ? { x: anchorPt[0], y: anchorPt[1] }
      : undefined,
    geometryFlipped: parseBooleanAttr(el, 'geometryFlipped') || 0,
    masksToBounds: parseBooleanAttr(el, 'masksToBounds') || 0,
    scale: 1,
    speed,
    // 内容图摆法/裁切/像素倍率原样读回：以前全丢，contentsGravity=
    // resizeAspectFill 的背景图导进来按 fill 拉伸、contentsRect 裁切
    // 丢了整图挤进框、contentsScale 丢了导出清晰度对不上。
    ...((() => {
      const gravity = attr(el, 'contentsGravity');
      const rect = parseNumberList(attr(el, 'contentsRect'));
      const cScale = parseNumericAttr(el, 'contentsScale');
      return {
        ...(gravity ? { contentsGravity: gravity } : {}),
        ...(rect.length === 4 && rect[2] > 0 && rect[3] > 0
          ? { contentsRect: { x: rect[0], y: rect[1], w: rect[2], h: rect[3] } }
          : {}),
        ...(typeof cScale === 'number' && cScale > 0 ? { contentsScale: cScale } : {}),
      };
    })()),
    ...(timeOffset !== undefined ? { timeOffset } : {}),
    ...(actions ? { actions } : {}),
  };

  // Parse transform attribute for additional rotation values
  const transformAttr = attr(el, 'transform');
  if (transformAttr && /rotate\(/i.test(transformAttr)) {
    const rotations = parseTransformRotations(transformAttr);
    if (rotations.z !== undefined) base.rotation = base.rotation || rotations.z;
    if (rotations.x !== undefined) base.rotationX = base.rotationX || rotations.x;
    if (rotations.y !== undefined) base.rotationY = base.rotationY || rotations.y;
  }

  if (transformAttr && /scale\(/i.test(transformAttr)) {
    const scales = parseTransformScales(transformAttr);
    if (scales.x === scales.y) {
      base.scale = scales.x;
    } else {
      // 非等比缩放两个都存，只取 x 会把纵向压扁/拉长在往返里丢掉。
      base.scale = 1;
      base.scaleX = scales.x;
      base.scaleY = scales.y;
    }
  }

  // 缩放还有属性写法 transform.scale / transform.scale.xy /
  // transform.scale.x / transform.scale.y（和 transform.rotation.z
  // 同一套 keyPath 写法）：以前只认 transform="scale(...)"，属性写法
  // 全丢。靠它放大铺满的背景图（anchor 在角上、position 偏移）导进来
  // 缩回原尺寸，左偏、右露白、底露白，真机原包却铺满。属性写法后读、
  // 盖过 transform 里的 scale，两边写的是同一个缩放、不能叠乘。
  const scaleAttr = parseNumericAttr(el, 'transform.scale')
    ?? parseNumericAttr(el, 'transform.scale.xy');
  const scaleXAttr = parseNumericAttr(el, 'transform.scale.x');
  const scaleYAttr = parseNumericAttr(el, 'transform.scale.y');
  if (scaleAttr !== undefined || scaleXAttr !== undefined || scaleYAttr !== undefined) {
    const sx = scaleXAttr ?? scaleAttr ?? 1;
    const sy = scaleYAttr ?? scaleAttr ?? 1;
    if (sx === sy) {
      base.scale = sx;
      delete base.scaleX;
      delete base.scaleY;
    } else {
      base.scale = 1;
      base.scaleX = sx;
      base.scaleY = sy;
    }
  }

  const compositingFilter = directChildByTagNS(el, 'compositingFilter');
  if (compositingFilter) {
    const blendMode = attr(compositingFilter, 'filter') || 'normal';
    const isSupported = blendModes[blendMode];
    if (isSupported) {
      base.blendMode = blendMode;
    }
  }

  const filters = directChildByTagNS(el, 'filters');
  if (filters) {
    const parsedFilters: Filter[] = []
    const caFilters = filters.getElementsByTagNameNS(CAML_NS, 'CAFilter');
    const cifilters = filters.getElementsByTagNameNS(CAML_NS, 'CIFilter');
    for (const caFilter of [...caFilters, ...cifilters]) {
      const filterType = attr(caFilter, 'filter');
      if (!filterType) continue;
      const filterName = attr(caFilter, 'name');
      const enabled = attr(caFilter, 'enabled') !== '0';
      let value = 0
      if (filterType === "gaussianBlur") {
        value = parseNumericAttr(caFilter, 'inputRadius') ?? 0;
      }
      if (filterType === "colorContrast" || filterType === "colorSaturate") {
        value = parseNumericAttr(caFilter, 'inputAmount') ?? 1;
      }
      if (filterType === "colorHueRotate") {
        value = radToDeg(parseNumericAttr(caFilter, 'inputAngle') ?? 0);
      }
      if (filterType === "CISepiaTone") {
        const inputIntensity = caFilter.getElementsByTagNameNS(CAML_NS, 'inputIntensity')[0];
        value = parseNumericAttr(inputIntensity, 'value') ?? 1;
      }
      parsedFilters.push({
        name: filterName || 'Filter',
        type: filterType as SupportedFilterTypes,
        enabled,
        value,
      });
    }

    base.filters = parsedFilters;
  }
  // 深景自有属性读回：导出时写的 caplayDepthSettings/Source/Map，导回滑杆原样恢复。
  const depthSettingsAttr = attr(el, 'caplayDepthSettings');
  if (depthSettingsAttr) {
    try {
      const parsed = JSON.parse(depthSettingsAttr);
      const num = (v: any, fb: number) => Number.isFinite(Number(v)) ? Number(v) : fb;
      if (parsed && typeof parsed === 'object') {
        (base as any).depthSettings = {
          layers: num(parsed.layers, 3), nearAmp: num(parsed.nearAmp, 30),
          midAmp: num(parsed.midAmp, 15), farAmp: num(parsed.farAmp, 15),
          cut: num(parsed.cut, 0), edge: num(parsed.edge, 6), stretch: num(parsed.stretch, 1),
        };
        const src = attr(el, 'caplayDepthSource');
        const map = attr(el, 'caplayDepthMap');
        if (src) (base as any).depthSource = src.split('/').pop();
        if (map) (base as any).depthMap = map.split('/').pop();
        if (attr(el, 'caplayDepthRecovered') === '1') (base as any).depthRecovered = true;
      }
    } catch { /* 属性坏了就当没有，不挡导入 */ }
  }
  return base;
}

function parseTransformRotations(transformAttr: string): { x?: number; y?: number; z?: number } {
  const rotations: { x?: number; y?: number; z?: number } = {};

  try {
    const rx = /rotate\(([^)]+)\)/gi;
    let m: RegExpExecArray | null;

    while ((m = rx.exec(transformAttr)) !== null) {
      const inside = m[1].trim();
      const parts = inside.split(/\s*,\s*/);
      const angleStr = parts[0].trim();
      const angle = parseFloat(angleStr.replace(/deg/i, '').trim());
      const deg = Number.isFinite(angle) ? angle : 0;

      if (parts.length >= 4) {
        const ax = parseFloat(parts[1]);
        const ay = parseFloat(parts[2]);
        const az = parseFloat(parts[3]);

        if (Math.abs(ax - 1) < 1e-6 && Math.abs(ay) < 1e-6 && Math.abs(az) < 1e-6) {
          rotations.x = deg;
        } else if (Math.abs(ay - 1) < 1e-6 && Math.abs(ax) < 1e-6 && Math.abs(az) < 1e-6) {
          rotations.y = deg;
        } else if (Math.abs(az - 1) < 1e-6 && Math.abs(ax) < 1e-6 && Math.abs(ay) < 1e-6) {
          rotations.z = deg;
        }
      } else {
        rotations.z = deg;
      }
    }
  } catch { }

  return rotations;
}

function parseTransformScales(transformAttr: string) {
  const scales = { x: 1, y: 1, z: 1 };
  const match = transformAttr.match(/scale\(([^)]+)\)/);

  if (match) {
    const values = match[1].split(',').map(v => parseFloat(v.trim()));
    [scales.x, scales.y, scales.z] = [
      values[0] ?? 1,
      values[1] ?? 1,
      values[2] ?? 1
    ];
  }

  return scales;
}

function parseCAVideoLayer(el: Element): VideoLayer {
  const base = parseLayerBase(el);
  const children = parseSublayers(el);

  const frameCountAttr = attr(el, 'caplayFrameCount') || attr(el, 'caplay.frameCount');
  const fpsAttr = attr(el, 'caplayFPS') || attr(el, 'caplay.fps');
  const durationAttr = attr(el, 'caplayDuration') || attr(el, 'caplay.duration');
  const autoReversesAttr = attr(el, 'caplayAutoReverses') || attr(el, 'caplay.autoReverses');
  const prefixAttr = attr(el, 'caplayFramePrefix') || attr(el, 'caplay.framePrefix');
  const extAttr = attr(el, 'caplayFrameExtension') || attr(el, 'caplay.frameExtension');
  const syncWWithStateAttr = attr(el, 'caplaySyncWWithState')
  const syncStateFrameModeAttr = attr(el, 'caplaySyncStateFrameMode')

  let frameCount = frameCountAttr ? Number(frameCountAttr) : undefined;
  let fps = fpsAttr ? Number(fpsAttr) : undefined;
  let duration = durationAttr ? Number(durationAttr) : undefined;
  const autoReverses = autoReversesAttr === '1' || autoReversesAttr === 'true';
  const syncWWithState = syncWWithStateAttr === '1' || syncWWithStateAttr === 'true';
  const syncStateFrameMode = syncStateFrameModeAttr ? JSON.parse(syncStateFrameModeAttr) : {};

  const animationsEl = directChildByTagNS(el, 'animations');
  const animNode = animationsEl?.getElementsByTagNameNS(CAML_NS, 'animation')[0];
  const frameRefs: string[] = [];

  if (animNode) {
    const valuesNode = animNode.getElementsByTagNameNS(CAML_NS, 'values')[0];
    if (valuesNode) {
      const images = Array.from(valuesNode.getElementsByTagNameNS(CAML_NS, 'CGImage'));
      for (const img of images) {
        const src = attr(img, 'src');
        if (src) frameRefs.push(src);
      }
    }
    if (!frameCount && frameRefs.length > 0) {
      frameCount = frameRefs.length;
    }
    if (!duration) {
      const durAttr = animNode.getAttribute('duration');
      if (durAttr) duration = Number(durAttr);
    }
    const cm = (animNode.getAttribute('calculationMode') || '').toLowerCase();
    if (cm === 'linear' || cm === 'discrete') {
      (base as any).calculationMode = cm as 'linear' | 'discrete';
    }
  }

  const contents = directChildByTagNS(el, 'contents');
  const firstFrameEl = contents?.getElementsByTagNameNS(CAML_NS, 'CGImage')[0];
  const contentsSrcAttr = (contents && (contents.getAttribute('type') || '').toLowerCase() === 'cgimage')
    ? (contents.getAttribute('src') || undefined)
    : undefined;

  let framePrefix = prefixAttr || undefined;
  let frameExtension = extAttr || undefined;

  const firstReference = frameRefs[0] || (firstFrameEl ? attr(firstFrameEl, 'src') : undefined) || contentsSrcAttr;
  if (firstReference) {
    const fileName = firstReference.split('/').pop() || firstReference;
    const match = fileName.match(/^(.*?)(\d+)(\.[a-z0-9]+)$/i);
    if (match) {
      if (!framePrefix) framePrefix = match[1];
      if (!frameExtension) frameExtension = match[3];
    } else {
      if (!frameExtension && fileName.includes('.')) frameExtension = fileName.slice(fileName.lastIndexOf('.'));
      if (!framePrefix) framePrefix = fileName.replace(frameExtension ?? '', '');
    }
  }

  // 前缀可能是空串（有的帧就叫 0.jpg、1.jpg…），空串是合法前缀，
  // 不能用 || 吞掉——只在没写时才补默认。
  framePrefix = framePrefix ?? `${base.id}_frame_`;
  frameExtension = frameExtension || '.jpg';

  // 显式帧清单：一键压缩合并过重复帧的包，帧引用不再是前缀+序号，
  // 按清单原样带回来，帧数不变、重复帧仍指同一份文件。
  let frameFiles: string[] | undefined;
  const frameFilesAttr = attr(el, 'caplayFrameFiles');
  if (frameFilesAttr) {
    try {
      const parsed = JSON.parse(frameFilesAttr);
      if (Array.isArray(parsed) && parsed.length === Math.max(0, Math.floor(frameCount ?? 0)) && parsed.length > 0) {
        frameFiles = parsed.map((f: any) => String(f).split('/').pop() as string);
      }
    } catch { /* 清单坏了退回前缀拼帧 */ }
  }
  if (!frameFiles && frameRefs.length > 0 && frameRefs.length === Math.max(0, Math.floor(frameCount ?? 0))) {
    const names = frameRefs.map((r) => r.split('/').pop() as string);
    const sequential = names.every((n, i) => n === `${framePrefix}${i}${frameExtension}`);
    if (!sequential) frameFiles = names;
  }
  // 同步视频没有 contents 关键帧动画，帧引用只在帧子层各自的 src 里。
  // 一键压缩合并过重复帧的包，子层 src 会重复指同一份文件（如第 2 帧指 _0.jpg、
  // 包里没有 _1.jpg），只按前缀+序号拼帧会拼到不存在的文件、那几帧白掉；
  // 子层数和帧数对得上时，按子层 src 原样带回显式清单（2026-12-30 FWMN 实证：
  // 206 帧里 _1/_5/_194/_200/_205 五个文件被合并掉）。
  if (!frameFiles && children.length > 0 && children.length === Math.max(0, Math.floor(frameCount ?? 0))) {
    const names = children.map((c) => {
      const src = (c as any).type === 'image' ? String((c as any).src || '') : '';
      return src.split('/').pop() as string;
    });
    if (names.every((n) => !!n)) {
      const sequential = names.every((n, i) => n === `${framePrefix}${i}${frameExtension}`);
      if (!sequential) frameFiles = names;
    }
  }

  const layer: VideoLayer = {
    ...base,
    type: 'video',
    frameCount: Math.max(0, Math.floor(frameCount ?? 0)),
    ...(typeof fps === 'number' ? { fps } : {}),
    ...(typeof duration === 'number' ? { duration } : {}),
    autoReverses,
    framePrefix,
    frameExtension,
    ...(frameFiles ? { frameFiles } : {}),
    syncWWithState,
    syncStateFrameMode,
    children,
  };

  return layer;
}

function parseCATextLayer(el: Element): AnyLayer {
  const base = parseLayerBase(el);
  const children = parseSublayers(el);

  const fontSizeAttr = attr(el, 'fontSize');
  const alignmentMode = attr(el, 'alignmentMode') as TextLayer['align'] | undefined;
  const wrappedAttr = attr(el, 'wrapped');
  let fontFamily: string | undefined;
  let textValue: string = '';
  const fontEl = el.getElementsByTagNameNS(CAML_NS, 'font')[0] as Element | undefined;
  if (fontEl) {
    fontFamily = fontEl.getAttribute('value') || undefined;
  }
  const stringEl = el.getElementsByTagNameNS(CAML_NS, 'string')[0] as Element | undefined;
  if (stringEl) {
    textValue = stringEl.getAttribute('value') || '';
  }
  const colorHex = floatsToHexColor(attr(el, 'foregroundColor'));

  const parsedAnimations = parseCALayerAnimations(el);

  const layer: AnyLayer = {
    ...base,
    type: 'text',
    text: textValue || '',
    fontFamily,
    fontSize: fontSizeAttr ? Number(fontSizeAttr) : undefined,
    color: colorHex,
    align: alignmentMode,
    wrapped: typeof wrappedAttr !== 'undefined' ? ((wrappedAttr === '1' ? 1 : 0) as 0 | 1) : undefined,
    children,
    ...(parsedAnimations ? { animations: parsedAnimations } : {} as any),
  } as AnyLayer;
  return layer;
}

function parseCAGradientLayer(el: Element): AnyLayer {
  const base = parseLayerBase(el);
  const children = parseSublayers(el);

  const startPointAttr = parseNumberList(attr(el, 'startPoint'));
  const endPointAttr = parseNumberList(attr(el, 'endPoint'));

  const startPoint = { x: startPointAttr[0] ?? 0, y: startPointAttr[1] ?? 0 };
  const endPoint = { x: endPointAttr[0] ?? 1, y: endPointAttr[1] ?? 1 };

  // Parse colors
  const colors: any[] = [];
  const colorsEl = el.getElementsByTagNameNS(CAML_NS, 'colors')[0] as Element | undefined;
  if (colorsEl) {
    const cgColors = directChildrenByTagNS(colorsEl, 'CGColor');
    for (const cgColor of cgColors) {
      const value = cgColor.getAttribute('value');
      const opacity = cgColor.getAttribute('opacity');
      const colorHex = floatsToHexColor(value || '');
      colors.push({
        color: colorHex || '#000000',
        opacity: opacity ? Number(opacity) : 1,
      });
    }
  }

  // Parse gradient type
  let gradientType: 'axial' | 'radial' | 'conic' = 'axial';
  const typeEl = el.getElementsByTagNameNS(CAML_NS, 'type')[0] as Element | undefined;
  if (typeEl) {
    const typeValue = typeEl.getAttribute('value');
    if (typeValue === 'radial' || typeValue === 'conic') {
      gradientType = typeValue;
    }
  }

  const parsedAnimations = parseCALayerAnimations(el);

  const layer: AnyLayer = {
    ...base,
    type: 'gradient',
    gradientType,
    startPoint,
    endPoint,
    colors,
    children,
    ...(parsedAnimations ? { animations: parsedAnimations } : {} as any),
  } as AnyLayer;

  return layer;
}

function parseCAEmitterLayer(el: Element): AnyLayer {
  const base = parseLayerBase(el);
  const emitterPosition = parseNumberList(attr(el, 'emitterPosition'));
  const emitterSize = parseNumberList(attr(el, 'emitterSize'));
  const renderMode = attr(el, 'renderMode') as 'unordered' | 'additive';
  const emitterShape = attr(el, 'emitterShape') as 'point' | 'line' | 'rectangle' | 'cuboid' | 'circle' | 'sphere';
  const emitterCellsEl = directChildByTagNS(el, 'emitterCells');
  const emitterMode = attr(el, 'emitterMode') as 'volume' | 'outline' | 'surface';
  const emitterCells = emitterCellsEl
    ? Array.from(emitterCellsEl.children).map((c) => {
      let imageSrc: string | undefined;
      const contents = c.getElementsByTagNameNS(CAML_NS, 'contents')[0];
      if (contents) {
        const images = contents.getElementsByTagNameNS(CAML_NS, 'CGImage');
        if (images && images[0]) {
          imageSrc = attr(images[0], 'src');
        } else {
          const t = (contents.getAttribute('type') || '').toLowerCase();
          const s = contents.getAttribute('src') || '';
          if (t === 'cgimage' && s) imageSrc = s;
        }
      }
      const newCell = new CAEmitterCell();
      newCell.id = String(attr(c, 'id') || crypto.randomUUID());
      newCell.src = imageSrc;
      const defaultCell = new CAEmitterCell();
      const parseNum = (key: keyof CAEmitterCell) => {
        const val = attr(c, key);
        const num = Number(val);
        return Number.isFinite(num) ? num : defaultCell[key];
      };
      
      const parseDeg = (key: keyof CAEmitterCell) => {
        return radToDeg(parseNum(key));
      };
      let color: string | undefined = undefined;
      let alpha: number | undefined = undefined;
      const colorAttr = attr(c, 'color');
      if (colorAttr) color = floatsToHexColor(colorAttr) || colorAttr || undefined;
      const colorChild = c.getElementsByTagNameNS(CAML_NS, 'color')[0];
      if (colorChild) {
        const v = colorChild.getAttribute('value') || undefined;
        const op = colorChild.getAttribute('opacity');
        const hex = floatsToHexColor(v || '');
        if (hex) color = hex;
        const opNum = typeof op === 'string' ? Number(op) : NaN;
        if (Number.isFinite(opNum)) alpha = opNum;
      }
      if (color) newCell.color = color;
      if (alpha !== undefined) newCell.alpha = alpha;
      newCell.contentsScale = parseNum('contentsScale');
      newCell.birthRate = parseNum('birthRate');
      newCell.lifetime = parseNum('lifetime');
      newCell.velocity = parseNum('velocity');
      newCell.scale = parseNum('scale');
      newCell.scaleRange = parseNum('scaleRange');
      newCell.scaleSpeed = parseNum('scaleSpeed');
      newCell.alphaRange = parseNum('alphaRange');
      newCell.alphaSpeed = parseNum('alphaSpeed');
      newCell.emissionRange = parseDeg('emissionRange');
      newCell.emissionLongitude = parseDeg('emissionLongitude');
      newCell.emissionLatitude = parseDeg('emissionLatitude');
      newCell.spin = parseDeg('spin');
      newCell.spinRange = parseDeg('spinRange');
      newCell.xAcceleration = parseNum('xAcceleration');
      newCell.yAcceleration = parseNum('yAcceleration');
      newCell.redRange = parseNum('redRange');
      newCell.greenRange = parseNum('greenRange');
      newCell.blueRange = parseNum('blueRange');
      newCell.redSpeed = parseNum('redSpeed');
      newCell.greenSpeed = parseNum('greenSpeed');
      newCell.blueSpeed = parseNum('blueSpeed');
      
      return newCell;
    })
    : [];

  return {
    ...base,
    type: 'emitter',
    emitterPosition: { x: emitterPosition[0] ?? 0, y: emitterPosition[1] ?? 0 },
    emitterSize: { w: emitterSize[0] ?? 0, h: emitterSize[1] ?? 0 },
    emitterShape,
    emitterMode,
    emitterCells,
    renderMode,
  } as AnyLayer;
}

function parseCATransformLayer(el: Element): AnyLayer {
  const base = parseLayerBase(el);
  const children = parseSublayers(el);
  const parsedAnimations = parseCALayerAnimations(el);
  const sublayerTransform = attr(el, 'sublayerTransform')
  const perspectiveMatch = sublayerTransform?.match(/perspective\(([^)]+)\)/);
  const perspective = perspectiveMatch ? Number(perspectiveMatch[1]) : null;
  return {
    ...base,
    type: 'transform',
    children,
    perspective,
    ...(parsedAnimations ? { animations: parsedAnimations } : {} as any),
  } as AnyLayer;
}

function parseCAReplicatorLayer(el: Element): AnyLayer {
  const base = parseLayerBase(el);
  const children = parseSublayers(el);
  const parsedAnimations = parseCALayerAnimations(el);

  const instanceCount = parseNumericAttr(el, 'instanceCount') || 1;
  const instanceDelay = parseNumericAttr(el, 'instanceDelay') || 0;

  // Parse instanceTransform attribute
  const instanceTransformAttr = attr(el, 'instanceTransform');
  let instanceTranslation = { x: 0, y: 0, z: 0 };
  let instanceRotation = 0;

  if (instanceTransformAttr) {
    // Parse translate(x, y, z)
    const translateMatch = instanceTransformAttr.match(/translate\s*\(\s*([^,)]+)\s*,\s*([^,)]+)\s*,\s*([^,)]+)\s*\)/);
    if (translateMatch) {
      instanceTranslation = {
        x: Number(translateMatch[1]) || 0,
        y: Number(translateMatch[2]) || 0,
        z: Number(translateMatch[3]) || 0,
      };
    }

    // Parse rotate(deg)
    const rotateMatch = instanceTransformAttr.match(/rotate\s*\(\s*([^)]+)deg\s*\)/);
    if (rotateMatch) {
      instanceRotation = Number(rotateMatch[1]) || 0;
    }
  }
  const sublayerTransform = attr(el, 'sublayerTransform')
  const perspectiveMatch = sublayerTransform?.match(/perspective\(([^)]+)\)/);
  const perspective = perspectiveMatch ? Number(perspectiveMatch[1]) : null;

  return {
    ...base,
    type: 'replicator',
    instanceCount,
    instanceTranslation,
    instanceRotation,
    instanceDelay,
    children,
    perspective,
    ...(parsedAnimations ? { animations: parsedAnimations } : {} as any),
  } as AnyLayer;
}

function parseCALiquidGlassLayer(el: Element): AnyLayer {
  const base = parseLayerBase(el);
  const children = parseSublayers(el);
  const parsedAnimations = parseCALayerAnimations(el);
  return {
    ...base,
    type: 'liquidGlass',
    children,
    ...(parsedAnimations ? { animations: parsedAnimations } : {} as any),
  } as LiquidGlassLayer;
}

function parseSublayers(el: Element): AnyLayer[] {
  const sublayersEl = directChildByTagNS(el, 'sublayers');
  const children = [];
  if (sublayersEl) {
    for (const n of sublayersEl.children) {
      if (n.localName === 'CALayer') children.push(parseCALayer(n));
      else if (n.localName === 'CATextLayer') children.push(parseCATextLayer(n));
      else if (n.localName === 'CAGradientLayer') children.push(parseCAGradientLayer(n));
      else if (n.localName === 'CAEmitterLayer') children.push(parseCAEmitterLayer(n));
      else if (n.localName === 'CATransformLayer') children.push(parseCATransformLayer(n));
      else if (n.localName === 'CAReplicatorLayer') children.push(parseCAReplicatorLayer(n));
      else if (n.localName === 'CABackdropLayer' && attr(n, 'caplayKind') === 'liquidGlass') children.push(parseCALiquidGlassLayer(n));
    }
  }
  return children;
}

function parseContentsKeyframeAnimation(el: Element): {
  frames: string[];
  duration?: number;
  calculationMode?: 'linear' | 'discrete';
  autoReverses?: boolean;
  repeatCount?: string;
} | null {
  // contents 关键帧动画：第三方包（如苹果 WWDC 2022 小丑鱼）把解锁动画存成
  // keyPath="contents" 的 CAKeyframeAnimation，<values> 里是一串 CGImage 帧。
  // 旧代码只读静态 contents（第 1 帧），动画帧全丢，导进来只剩静态图。
  const animationsEl = directChildByTagNS(el, 'animations');
  if (!animationsEl) return null;
  for (const child of Array.from(animationsEl.children)) {
    const keyPath = child.getAttribute('keyPath') || '';
    if (keyPath !== 'contents') continue;
    const type = child.getAttribute('type') || '';
    if (type && type !== 'CAKeyframeAnimation') continue;
    const valuesNode = child.getElementsByTagNameNS(CAML_NS, 'values')[0];
    if (!valuesNode) continue;
    const frames: string[] = [];
    for (const img of Array.from(valuesNode.getElementsByTagNameNS(CAML_NS, 'CGImage'))) {
      const src = attr(img, 'src');
      if (src) frames.push(src);
    }
    // 只有 1 帧就不是动画，走静态图的老路。
    if (frames.length < 2) continue;
    const cm = (child.getAttribute('calculationMode') || '').toLowerCase();
    const dur = Number(child.getAttribute('duration') || '');
    return {
      frames,
      duration: Number.isFinite(dur) && dur > 0 ? dur : undefined,
      calculationMode: cm === 'discrete' || cm === 'linear' ? cm : undefined,
      autoReverses: child.getAttribute('autoreverses') === '1' || child.getAttribute('autoreverses') === 'true',
      repeatCount: child.getAttribute('repeatCount') || undefined,
    };
  }
  return null;
}

function buildVideoLayerFromContentsAnimation(
  base: LayerBase,
  children: AnyLayer[],
  anim: { frames: string[]; duration?: number; calculationMode?: 'linear' | 'discrete'; autoReverses?: boolean; repeatCount?: string },
): VideoLayer {
  // 帧前缀/后缀从第 1 帧文件名推（unlock_frame_0.jpg → 前缀 unlock_frame_、后缀 .jpg），
  // 画布和导出都按 assets/<前缀><序号><后缀> 找帧，和 parseCAVideoLayer 同一套规则。
  // 导出时视频层一律写 repeatCount="inf"（编辑器自己的视频层就是循环的），
  // WWDC 这支动画本身就是 inf，行为不变；duration 按原动画带上。
  const firstRef = anim.frames[0] || '';
  const fileName = firstRef.split('/').pop() || firstRef;
  const match = fileName.match(/^(.*?)(\d+)(\.[a-z0-9]+)$/i);
  let framePrefix: string | undefined;
  let frameExtension: string | undefined;
  if (match) {
    framePrefix = match[1];
    frameExtension = match[3];
  } else {
    if (fileName.includes('.')) frameExtension = fileName.slice(fileName.lastIndexOf('.'));
    framePrefix = fileName.replace(frameExtension ?? '', '');
  }
  const frameCount = anim.frames.length;
  const duration = anim.duration;
  const fps = duration && duration > 0 ? Math.round((frameCount / duration) * 100) / 100 : undefined;
  return {
    ...base,
    type: 'video',
    frameCount,
    ...(typeof fps === 'number' ? { fps } : {}),
    ...(typeof duration === 'number' ? { duration } : {}),
    autoReverses: !!anim.autoReverses,
    framePrefix: framePrefix ?? `${base.id}_frame_`,
    frameExtension: frameExtension || '.jpg',
    // 帧引用不是前缀+序号（合并过重复帧）就带显式清单，帧数不变。
    ...((() => {
      const names = anim.frames.map((r) => r.split('/').pop() as string);
      const sequential = names.every((n, i) => n === `${framePrefix ?? `${base.id}_frame_`}${i}${frameExtension || '.jpg'}`);
      return sequential ? {} : { frameFiles: names };
    })()),
    // 帧序列默认离散；原动画写明 linear 的才按 linear。
    calculationMode: anim.calculationMode ?? 'discrete',
    children,
  };
}

function parseCALayer(el: Element): AnyLayer {
  const caplayKind = attr(el, 'caplayKind') || attr(el, 'caplay.kind');
  if (caplayKind === 'video') {
    return parseCAVideoLayer(el);
  }

  const layerBase = parseLayerBase(el);
  const children = parseSublayers(el);
  // contents 关键帧动画（>= 2 帧）按视频图层导，不走静态图。
  const contentsAnim = parseContentsKeyframeAnimation(el);
  if (contentsAnim) {
    return buildVideoLayerFromContentsAnimation(layerBase, children, contentsAnim);
  }
  let backgroundColor: string | undefined = undefined;
  let backgroundOpacity: number | undefined = undefined;
  const bgAttr = attr(el, 'backgroundColor');
  if (bgAttr) backgroundColor = floatsToHexColor(bgAttr) || bgAttr || undefined;
  const bgChild = el.getElementsByTagNameNS(CAML_NS, 'backgroundColor')[0] as Element | undefined;
  if (bgChild) {
    const v = bgChild.getAttribute('value') || undefined;
    const op = bgChild.getAttribute('opacity');
    const hex = floatsToHexColor(v || '');
    if (hex) backgroundColor = hex;
    const opNum = typeof op === 'string' ? Number(op) : NaN;
    if (Number.isFinite(opNum)) backgroundOpacity = opNum;
  }
  const borderColorRaw = attr(el, 'borderColor');
  const borderColor = floatsToHexColor(borderColorRaw) || borderColorRaw || undefined;
  const borderWidth = attr(el, 'borderWidth') ? Number(attr(el, 'borderWidth')) : undefined;

  let imageSrc: string | undefined;
  const contents = directChildByTagNS(el, 'contents');
  if (contents) {
    const images = contents.getElementsByTagNameNS(CAML_NS, 'CGImage');
    if (images && images[0]) {
      imageSrc = attr(images[0], 'src');
    } else {
      const t = (contents.getAttribute('type') || '').toLowerCase();
      const s = contents.getAttribute('src') || '';
      if (t === 'cgimage' && s) imageSrc = s;
    }
  }
  let type = imageSrc ? 'image' : attr(el, 'type') || 'shape';
  const base = {
    ...layerBase,
    backgroundColor,
    backgroundOpacity,
    borderColor,
    borderWidth,
    src: imageSrc,
  } as const;

  const parsedAnimations = parseCALayerAnimations(el);

  return {
    ...base,
    type,
    children,
    ...(parsedAnimations ? { animations: parsedAnimations } : {}),
  } as AnyLayer;
}

function parseCALayerAnimations(el: Element): Animations | undefined {
  let parsedAnimations: Animations = [];
  try {
    const animationsEl = directChildByTagNS(el, 'animations');
    // 动画标签不只 <animation> 和 <p> 两种：第三方包用带名字的标签
    //（living-transform-rotation-z 这种），旧代码只认前两种，350 组动画全被跳过。
    // 认法：<animations> 的直接子元素里，带 keyPath 或 type 以 Animation 结尾的都是动画。
    const animNodes: Element[] = [];
    if (animationsEl) {
      for (const child of Array.from(animationsEl.children)) {
        const t = child.getAttribute('type') || '';
        if (child.hasAttribute('keyPath') || /Animation$/.test(t)) animNodes.push(child as Element);
      }
    }
    for (const animNode of animNodes) {
      const kp = (animNode.getAttribute('keyPath') || 'position') as KeyPath;
      const valuesNode = animNode.getElementsByTagNameNS(CAML_NS, 'values')[0];
      const vals: Array<{ x: number; y: number } | { w: number; h: number } | number | string | ColorsKeyframeValue> = [];
      if (valuesNode) {
        if (kp === 'backgroundColor') {
          const colors = Array.from(valuesNode.getElementsByTagNameNS(CAML_NS, 'CGColor'));
          for (const c of colors) {
            const v = c.getAttribute('value') || '';
            const parts = v.trim().split(/\s+/).map(Number);
            if (parts.length >= 3 && parts.every(Number.isFinite)) {
              const r = Math.round(parts[0] * 255);
              const g = Math.round(parts[1] * 255);
              const b = Math.round(parts[2] * 255);
              const hex = '#' + [r, g, b].map(n => n.toString(16).padStart(2, '0')).join('');
              vals.push(hex);
            }
          }
        } else if (kp === 'position') {
          const pts = Array.from(valuesNode.getElementsByTagNameNS(CAML_NS, 'CGPoint'));
          for (const p of pts) {
            const v = p.getAttribute('value') || '';
            const parts = v.split(/[\s]+/).map((s) => Number(s));
            const x = Math.round(Number.isFinite(parts[0]) ? parts[0] : 0);
            const y = Math.round(Number.isFinite(parts[1]) ? parts[1] : 0);
            vals.push({ x, y });
          }
        } else if (kp === 'position.x' || kp === 'position.y') {
          const values = Array.from(valuesNode.children);
          for (const n of values) {
            const v = Number(n.getAttribute('value') || '');
            vals.push(Math.round(Number.isFinite(v) ? v : 0));
          }
        } else if (kp === 'transform.rotation.x' || kp === 'transform.rotation.y' || kp === 'transform.rotation.z') {
          const values = Array.from(valuesNode.children);
          for (const r of values) {
            const rad = Number(r.getAttribute('value') || '');
            const deg = ((Number.isFinite(rad) ? rad : 0) * 180) / Math.PI;
            vals.push(deg);
          }
        } else if (kp === 'transform.scale' || kp === 'transform.scale.xy' || kp === 'transform.scale.x' || kp === 'transform.scale.y' || kp === 'anchorPoint.x' || kp === 'anchorPoint.y') {
          // 缩放 scrub：花苞开花的 0→1 就存在 <values> 的 <real> 里。
          // 旧代码没这个分支，值全丢、动画直接判死，导进编辑器锁屏就开花。
          const reals = Array.from(valuesNode.getElementsByTagNameNS(CAML_NS, 'real'));
          for (const n of reals) {
            const v = Number(n.getAttribute('value') || '');
            vals.push(Number.isFinite(v) ? v : 1);
          }
        } else if (kp === 'transform.translation.x' || kp === 'transform.translation.y') {
          // 位移 scrub：粒子/碎片飞散的偏移差，存在 <values> 的 <real> 里，照缩放那支读。
          const reals = Array.from(valuesNode.getElementsByTagNameNS(CAML_NS, 'real'));
          for (const n of reals) {
            const v = Number(n.getAttribute('value') || '');
            vals.push(Number.isFinite(v) ? v : 0);
          }
        } else if (kp === 'contentsRect.origin.x' || kp === 'contentsRect.origin.y') {
          // 图集换帧：裁切框原点一格一格挪（离散模式），值是单位坐标小数，
          // 不能取整。旧代码没这个分支，值全丢、动画判死，导入就僵住不动。
          const reals = Array.from(valuesNode.getElementsByTagNameNS(CAML_NS, 'real'));
          for (const n of reals) {
            const v = Number(n.getAttribute('value') || '');
            vals.push(Number.isFinite(v) ? v : 0);
          }
        } else if (kp === 'opacity') {
          const reals = Array.from(valuesNode.getElementsByTagNameNS(CAML_NS, 'real'));
          for (const n of reals) {
            const v = Number(n.getAttribute('value') || '');
            vals.push(Number.isFinite(v) ? v : 1);
          }
        } else if (kp === 'bounds') {
          const rects = Array.from(valuesNode.getElementsByTagNameNS(CAML_NS, 'CGRect'));
          for (const r of rects) {
            const v = r.getAttribute('value') || '';
            const parts = v.split(/[,\s]+/).map((s) => Number(s));
            const w = Math.round(Number.isFinite(parts[2]) ? parts[2] : 0);
            const h = Math.round(Number.isFinite(parts[3]) ? parts[3] : 0);
            vals.push({ w, h });
          }
        } else if (kp === 'colors') {
          const arrays = Array.from(valuesNode.getElementsByTagNameNS(CAML_NS, 'NSArray'));
          for (const arr of arrays) {
            const cgColors = Array.from(arr.getElementsByTagNameNS(CAML_NS, 'CGColor'));
            const stops = cgColors.map((cgc) => {
              const value = cgc.getAttribute('value') || '';
              const opacity = cgc.getAttribute('opacity');
              const colorHex = floatsToHexColor(value) || '#000000';
              return { color: colorHex, opacity: opacity ? Number(opacity) : 1 };
            });
            vals.push(stops);
          }
        }
      }
      const keyTimesNode = animNode.getElementsByTagNameNS(CAML_NS, 'keyTimes')[0];
      let keyTimes = keyTimesNode
        ? Array.from(keyTimesNode.children).map((k) => Number(k.getAttribute('value') || ''))
        : [];
      if (keyTimes.length > vals.length) {
        keyTimes = keyTimes.slice(0, vals.length);
      }
      const enabled = vals.length > 0;
      const autorevAttr = animNode.getAttribute('autoreverses');
      const autoreverses: 0 | 1 = (Number(autorevAttr) || 0) ? 1 : 0;
      const durAttr = animNode.getAttribute('duration');
      const durationSeconds = Number(durAttr);
      const speed = animNode.getAttribute('speed');
      const repCount = animNode.getAttribute('repeatCount');
      const repDurAttr = animNode.getAttribute('repeatDuration');
      // beginTime：动画在父图层时间里的开始时间（秒）。有的包用它错开动画；
      // 9138 的花苞是用 keyTimes 错开的，beginTime 都是 0，这里照原值存着、导出原样写回。
      // '1e-100' 就是 0。
      const beginAttr = animNode.getAttribute('beginTime');
      const beginNum = Number(beginAttr);
      // timeOffset：循环动画的相位错开（伦敦雨夜的雨滴）。编辑器内部用 beginTimeSeconds
      // 存错开量、导出时转回 timeOffset，所以导入时 beginTime 为 0 就把 timeOffset 读进来，
      // 不然这类包导进来再导出，错开就丢了、雨滴全挤在一起同时下。
      const timeOffsetNum = Number(animNode.getAttribute('timeOffset'));
      const beginTimeSeconds = Number.isFinite(beginNum) && beginNum > 1e-6
        ? beginNum
        : (Number.isFinite(timeOffsetNum) && timeOffsetNum > 1e-6 ? timeOffsetNum : undefined);
      const fillMode = animNode.getAttribute('fillMode') || undefined;
      const infinite: 0 | 1 = (repCount === 'inf' || repDurAttr === 'inf') ? 1 : 0;
      const repeatDurationSeconds = !infinite && Number.isFinite(Number(repDurAttr || '')) ? Number(repDurAttr) : undefined;
      const calcModeAttr = animNode.getAttribute('calculationMode');
      const timingAttr = animNode.getAttribute('timingFunction');
      const validCalculationModes: CalculationMode[] = ['linear', 'discrete'];
      const validTimingFunctions: TimingFunction[] = ['linear', 'easeIn', 'easeOut', 'easeInEaseOut'];
      const calculationMode: CalculationMode = validCalculationModes.includes(calcModeAttr as CalculationMode)
        ? (calcModeAttr as CalculationMode)
        : 'linear';
      const timingFunction: TimingFunction = validTimingFunctions.includes(timingAttr as TimingFunction)
        ? (timingAttr as TimingFunction)
        : 'linear';
      parsedAnimations.push({
        enabled,
        keyPath: kp,
        autoreverses,
        values: vals,
        durationSeconds: Number.isFinite(durationSeconds) && durationSeconds > 0 ? durationSeconds : undefined,
        infinite,
        repeatDurationSeconds: repeatDurationSeconds,
        speed: Number.isFinite(Number(speed)) ? Number(speed) : undefined,
        calculationMode,
        timingFunction,
        keyTimes,
        beginTimeSeconds,
        fillMode,
      });
    }
  } catch { }
  return parsedAnimations;
}
