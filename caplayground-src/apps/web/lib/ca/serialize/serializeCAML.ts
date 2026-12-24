import { AnyLayer, CAProject, GyroParallaxDictionary } from "../types";
import { serializeLayer } from "./serializeLayer";
import { hexToForegroundColor } from "@/lib/utils";

export const CAML_NS = 'http://www.apple.com/CoreAnimation/1.0';

function formatXML(xml: string): string {
  const PADDING = '  ';
  const reg = /(>)(<)(\/*)/g;
  let pad = 0;

  xml = xml.replace(reg, '$1\n$2$3');

  return xml.split('\n').map((node) => {
    let indent = 0;
    if (node.match(/.+<\/\w[^>]*>$/)) {
      indent = 0;
    } else if (node.match(/^<\/\w/) && pad > 0) {
      pad -= 1;
    } else if (node.match(/^<\w[^>]*[^\/]>.*$/)) {
      indent = 1;
    } else {
      indent = 0;
    }

    const padding = PADDING.repeat(pad);
    pad += indent;

    return padding + node;
  }).join('\n');
}

export function serializeCAML(
  root: AnyLayer,
  project?: CAProject,
  stateNamesInput?: string[],
  stateOverridesInput?: Record<string, Array<{ targetId: string; keyPath: string; value: string | number }>>,
  stateTransitionsInput?: Array<{ fromState: string; toState: string; elements: Array<{ targetId: string; keyPath: string; animation?: any }>; }>,
  wallpaperParallaxGroupsInput?: GyroParallaxDictionary[],
  docView?: string
): string {
  const doc = document.implementation.createDocument(CAML_NS, 'caml', null);
  const caml = doc.documentElement;
  const isWallpaperCA = root.children?.some((c) => c.name === 'BACKGROUND' || c.name === 'FLOATING');
  // 分层新格式陀螺仪：Background/Floating 各自 main.caml 根层带本画布视差表，
  // 三态仍走 LKState（与巨人分层样板同构），不能像单文件那样写空 states。
  const isLayeredGyroCA = !isWallpaperCA && !!(wallpaperParallaxGroupsInput && wallpaperParallaxGroupsInput.length);
  const capRootLayer: AnyLayer = {
    ...root,
    id: '__capRootLayer__',
    name: 'CAPlayground Root Layer',
    geometryFlipped: 0,
    children: [root],
  }

  // 分层陀螺仪照真机验过的包走 capRoot 包装：__capRootLayer__（style 挂外层）
  // > Root Layer > 各变换层。旧写法根层直出、style 挂根层，真机不动。
  const layeredRoot: AnyLayer = { ...capRootLayer, children: [{ ...root, name: 'Root Layer' }] };
  const rootEl = serializeLayer(
    doc,
    isWallpaperCA ? root : isLayeredGyroCA ? layeredRoot : capRootLayer,
    project,
    isWallpaperCA || isLayeredGyroCA ? (wallpaperParallaxGroupsInput || []) : undefined,
    isWallpaperCA || isLayeredGyroCA ? stateOverridesInput : undefined,
    docView,
  );

  const scriptComponents = doc.createElementNS(CAML_NS, 'scriptComponents');
  const statesEl = doc.createElementNS(CAML_NS, 'states');
  const layerIndex: Record<string, AnyLayer> = {};
  const indexWalk = (l: AnyLayer) => {
    layerIndex[l.id] = l;
    if (l.type === 'liquidGlass') {
      layerIndex[l.id + '_sdfLayer'] = l;
      layerIndex[l.id + '_elementLayer'] = l;
    }
    if (Array.isArray(l.children)) {
      l.children.forEach(indexWalk);
    }
  };
  indexWalk(root);

  const filtered = (stateNamesInput || []).filter((n) => !/^base(\s*state)?$/i.test(n.trim()));
  const stateNames = (filtered.length ? filtered : ['Locked', 'Unlock', 'Sleep']);
  stateNames.forEach(stateName => {
    const state = doc.createElementNS(CAML_NS, 'LKState');
    state.setAttribute('name', stateName);
    const elements = doc.createElementNS(CAML_NS, 'elements');

    // state animations wont work unless every state overrides exists in every state. its really stupid and this next section of code should fix that problem when exporting from caplayground
    // - retronbv

    stateNames.forEach((stateName) => {
      let ovs = (stateOverridesInput || {})[stateName] || [];
      for (let override of ovs) {
        if (!layerIndex[override.targetId]) continue;
        let defaultVal: any;
        switch (override.keyPath) {
          case "position.x":
            defaultVal = layerIndex[override.targetId].position.x;
            break;
          case "position.y":
            defaultVal = layerIndex[override.targetId].position.y;
            break;
          case "bounds.size.width":
            defaultVal = layerIndex[override.targetId].size.w;
            break;
          case "bounds.size.height":
            defaultVal = layerIndex[override.targetId].size.h;
            break;
          case "transform.scale":
          case "transform.scale.xy":
            defaultVal = layerIndex[override.targetId].scale ?? 1;
            break;
          case "transform.scale.x":
            defaultVal = (layerIndex[override.targetId] as any).scaleX ?? layerIndex[override.targetId].scale ?? 1;
            break;
          case "transform.scale.y":
            defaultVal = (layerIndex[override.targetId] as any).scaleY ?? layerIndex[override.targetId].scale ?? 1;
            break;
          case "transform.rotation.z":
            defaultVal = layerIndex[override.targetId].rotation ?? 0;
            break;
          case "transform.rotation.x":
            defaultVal = layerIndex[override.targetId]?.rotationX ?? 0;
            break;
          case "transform.rotation.y":
            defaultVal = layerIndex[override.targetId]?.rotationY ?? 0;
            break;
          case "opacity":
            defaultVal = layerIndex[override.targetId].opacity ?? 1;
            break;
          case "cornerRadius":
            defaultVal = layerIndex[override.targetId]?.cornerRadius ?? 0;
            break;
          case "zPosition":
            defaultVal = layerIndex[override.targetId]?.zPosition ?? 0;
            break;
          case "backgroundColor":
            defaultVal = layerIndex[override.targetId]?.backgroundColor ?? '#ffffff';
            break;
          case "timeOffset":
            defaultVal = 0;
            break;
          case "speed":
            // 静止浮动锁屏/桌面开关：缺的态默认 1（飘）。
            defaultVal = layerIndex[override.targetId]?.speed ?? 1;
            break;
        }
        // 只在一个态设过的值（如锁屏放大 1.58），缺的态沿用同一个值，
        // 不能填图层默认值，更不能写出 undefined 把人物缩没。
        // 例外：解锁态的值不往锁屏/休眠沿用（解锁石洞放大+透明填过去
        // 所有状态一个样、没穿过动画），缺的态填图层基础值。
        if (!/^Unlock/.test(stateName) && override.keyPath !== "speed" && override.keyPath !== "timeOffset" && override.value != null) {
          defaultVal = override.value;
        }
        stateNames.forEach((checkState) => {
          let checkOverrides = (stateOverridesInput || {})[checkState] || [];
          let filtered = checkOverrides.filter(
            (o) =>
              o.targetId == override.targetId && o.keyPath == override.keyPath
          );
          if (filtered.length == 0) {
            checkOverrides.push({
              targetId: override.targetId,
              keyPath: override.keyPath,
              value: defaultVal,
            });
          }
          (stateOverridesInput || {})[checkState] = checkOverrides;
        });
      }
    });

    serializeLiquidGlassTransitions(stateName, layerIndex, stateOverridesInput);

    fixCornerRadiusTransitions(stateName, layerIndex, stateOverridesInput || {});

    // 静止浮动外壳只许带 speed 开关：外壳上的 position/scale 覆盖会和
    // 人物自己的叠着缩两次（2026-12-23 巨人包实证，见 serializeLayer）。
    const isIdleWrapperId = (id: string) => {
      const l: any = layerIndex[id];
      return !!l && (!!l.idleRootFor || l.id === 'morphIdleRoot' || String(l.id || '').startsWith('idleRoot-'));
    };
    const ovs = ((stateOverridesInput || {})[stateName] || []).filter((ov) =>
      !!layerIndex[ov.targetId] && !(isIdleWrapperId(ov.targetId) && ov.keyPath !== 'speed' && ov.keyPath !== 'timeOffset' && ov.keyPath !== 'zPosition'));
    for (const ov of ovs) {
      const el = doc.createElementNS(CAML_NS, 'LKStateSetValue');
      el.setAttribute('targetId', ov.targetId);
      el.setAttribute('keyPath', ov.keyPath);
      const vEl = doc.createElementNS(CAML_NS, 'value');
      if (ov.keyPath === 'backgroundColor' && typeof ov.value === 'string') {
        const floatTriplet = hexToForegroundColor(ov.value);
        vEl.setAttribute('type', 'CGColor');
        vEl.setAttribute('value', floatTriplet ?? '1 1 1');
      } else if (typeof ov.value === 'number') {
        let outVal = ov.value;
        if (ov.keyPath === 'transform.rotation.z') {
          outVal = Number((ov.value * Math.PI / 180).toFixed(5));
        }
        if (ov.keyPath === 'position.x' || ov.keyPath === 'position.y'
          || ov.keyPath === 'bounds.size.width' || ov.keyPath === 'bounds.size.height') {
          // 位置/尺寸三态值恒写 real 不取整（真机验过的分层包同款）。
          vEl.setAttribute('type', 'real');
        } else if (ov.keyPath === 'opacity' || ov.keyPath === 'speed') {
          // 透明度/速度覆盖写 real（雨滴开关、浮动开关）。
          vEl.setAttribute('type', 'real');
        } else {
          const isInt = Number.isInteger(outVal);
          vEl.setAttribute('type', isInt ? 'integer' : 'real');
        }
        vEl.setAttribute('value', vEl.getAttribute('type') === 'real' && Number.isInteger(outVal) ? `${outVal}.0` : String(outVal));
      } else {
        vEl.setAttribute('type', 'string');
        vEl.setAttribute('value', String(ov.value));
      }
      el.appendChild(vEl);
      elements.appendChild(el);
    }
    state.appendChild(elements);
    statesEl.appendChild(state);
  });

  const stateTransitions = doc.createElementNS(CAML_NS, 'stateTransitions');

  const transitionsToWrite = (stateTransitionsInput && stateTransitionsInput.length
    ? stateTransitionsInput
    : [
      { fromState: '*', toState: 'Unlock', elements: [] },
      { fromState: 'Unlock', toState: '*', elements: [] },
      { fromState: '*', toState: 'Locked', elements: [] },
      { fromState: 'Locked', toState: '*', elements: [] },
      { fromState: '*', toState: 'Sleep', elements: [] },
      { fromState: 'Sleep', toState: '*', elements: [] },
    ]);

  transitionsToWrite.forEach((t) => {
    const transition = doc.createElementNS(CAML_NS, 'LKStateTransition');
    transition.setAttribute('fromState', t.fromState);
    transition.setAttribute('toState', t.toState);
    const elements = doc.createElementNS(CAML_NS, 'elements');
    for (const elSpec of (t.elements || [])) {
      // 外壳的非 speed 切换一并剥掉，不然状态值剥了、切换动画还推外壳。
      const tl: any = layerIndex[elSpec.targetId];
      if (tl && (!!tl.idleRootFor || tl.id === 'morphIdleRoot' || String(tl.id || '').startsWith('idleRoot-'))
        && elSpec.keyPath !== 'speed' && elSpec.keyPath !== 'timeOffset' && elSpec.keyPath !== 'zPosition') continue;
      const el = doc.createElementNS(CAML_NS, 'LKStateTransitionElement');
      el.setAttribute('targetId', elSpec.targetId);
      el.setAttribute('key', elSpec.keyPath);
      if (elSpec.animation) {
        const a = doc.createElementNS(CAML_NS, 'animation');
        if (elSpec.animation.type) a.setAttribute('type', String(elSpec.animation.type));
        if (typeof elSpec.animation.damping === 'number') a.setAttribute('damping', String(elSpec.animation.damping));
        if (typeof elSpec.animation.mass === 'number') a.setAttribute('mass', String(elSpec.animation.mass));
        if (typeof elSpec.animation.stiffness === 'number') a.setAttribute('stiffness', String(elSpec.animation.stiffness));
        if (typeof elSpec.animation.velocity === 'number') a.setAttribute('velocity', String(elSpec.animation.velocity));
        if (typeof elSpec.animation.duration === 'number') a.setAttribute('duration', String(elSpec.animation.duration));
        if (elSpec.animation.fillMode) a.setAttribute('fillMode', String(elSpec.animation.fillMode));
        // calculationMode：烘焙关键帧切换要写 linear（原包写法），不写
        // 系统按默认曲线再插值一遍，scrub 映射就不是烘焙的那条了。
        if ((elSpec.animation as any).calculationMode) a.setAttribute('calculationMode', String((elSpec.animation as any).calculationMode));
        // removedOnCompletion：开花 timeOffset 切换要写 1（播完摘掉、靠目标态的
        // 模型值 timeOffset=2 留住）；不写时不输出（老行为不变）。
        if (typeof elSpec.animation.removedOnCompletion === 'number') a.setAttribute('removedOnCompletion', String(elSpec.animation.removedOnCompletion));
        if (elSpec.animation.keyPath) a.setAttribute('keyPath', String(elSpec.animation.keyPath));
        // 切换动画的值也要写回去，不然导进来的切换（开花关键帧、timeOffset 起止值）
        // 导出就丢了，手机上解锁那一下不动。只写解析时读的那几种。
        if (Array.isArray(elSpec.animation.values) && elSpec.animation.values.length) {
          const valuesEl = doc.createElementNS(CAML_NS, 'values');
          for (const v of elSpec.animation.values as Array<number>) {
            const r = doc.createElementNS(CAML_NS, 'real');
            r.setAttribute('value', String(v));
            valuesEl.appendChild(r);
          }
          a.appendChild(valuesEl);
        }
        if (Array.isArray(elSpec.animation.keyTimes) && elSpec.animation.keyTimes.length) {
          const ktEl = doc.createElementNS(CAML_NS, 'keyTimes');
          for (const v of elSpec.animation.keyTimes as Array<number>) {
            const r = doc.createElementNS(CAML_NS, 'real');
            r.setAttribute('value', String(v));
            ktEl.appendChild(r);
          }
          a.appendChild(ktEl);
        }
        if (typeof elSpec.animation.fromValue === 'number') {
          const f = doc.createElementNS(CAML_NS, 'fromValue');
          f.setAttribute('type', 'real');
          f.setAttribute('value', String(elSpec.animation.fromValue));
          a.appendChild(f);
        }
        if (typeof elSpec.animation.toValue === 'number') {
          const t2 = doc.createElementNS(CAML_NS, 'toValue');
          t2.setAttribute('type', 'real');
          t2.setAttribute('value', String(elSpec.animation.toValue));
          a.appendChild(t2);
        }
        if (typeof elSpec.animation.mica_autorecalculatesDuration !== 'undefined') a.setAttribute('mica_autorecalculatesDuration', String(elSpec.animation.mica_autorecalculatesDuration));
        el.appendChild(a);
      }
      elements.appendChild(el);
    }
    transition.appendChild(elements);
    stateTransitions.appendChild(transition);
  });

  // Append all elements
  const modules = doc.createElementNS(CAML_NS, 'modules');
  rootEl.appendChild(modules);
  // 陀螺仪单文件（ParameterizedCA）不能写 LKState：真机能动的单文件包
  // （岛屿/红烟/悟空）全是空 <states/>+空 <stateTransitions/>，三态值靠
  // wallpaperPropertyGroups 的 v_sleep/v_lock/v_home 驱动。混进 LKState
  // 系统渲染不了，收藏黑屏转圈（2026-12-22 build66 实证）。分层包照旧写满。
  if (isWallpaperCA) {
    rootEl.appendChild(doc.createElementNS(CAML_NS, 'states'));
    rootEl.appendChild(doc.createElementNS(CAML_NS, 'stateTransitions'));
  } else {
    rootEl.appendChild(statesEl);
    rootEl.appendChild(stateTransitions);
  }
  caml.appendChild(rootEl);

  const xml = new XMLSerializer().serializeToString(doc);
  const formatted = formatXML(xml);
  const asciiArt = `<!--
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
  return '<?xml version="1.0" encoding="UTF-8"?>\n' + asciiArt + '\n' + formatted;
}


function serializeLiquidGlassTransitions(
  stateName: string,
  layerIndex: Record<string, AnyLayer>,
  stateOverridesInput?: Record<string, Array<{ targetId: string; keyPath: string; value: string | number }>>,
) {
  let liquidGlassOverrides = (stateOverridesInput || {})[stateName] || [];
  for (const override of liquidGlassOverrides) {
    const currentLayer = layerIndex[override.targetId];
    if (currentLayer?.type === 'liquidGlass') {
      if (override.keyPath === 'bounds.size.width') {
        const sdfLayerBoundOverride = liquidGlassOverrides.find((o) => o.targetId === override.targetId + '_sdfLayer' && o.keyPath === 'bounds.size.width');
        if (sdfLayerBoundOverride) {
          sdfLayerBoundOverride.value = override.value;
        } else {
          liquidGlassOverrides.push({
            targetId: override.targetId + '_sdfLayer',
            keyPath: 'bounds.size.width',
            value: override.value,
          });
        }
        const sdfLayerPositionOverride = liquidGlassOverrides.find((o) => o.targetId === override.targetId + '_sdfLayer' && o.keyPath === 'position.x');
        if (sdfLayerPositionOverride) {
          sdfLayerPositionOverride.value = Number(override.value) / 2;
        } else {
          liquidGlassOverrides.push({
            targetId: override.targetId + '_sdfLayer',
            keyPath: 'position.x',
            value: Number(override.value) / 2,
          });
        }
        const elementLayerBoundOverride = liquidGlassOverrides.find((o) => o.targetId === override.targetId + '_elementLayer' && o.keyPath === 'bounds.size.width');

        if (elementLayerBoundOverride) {
          elementLayerBoundOverride.value = Number(override.value);
        } else {
          liquidGlassOverrides.push({
            targetId: override.targetId + '_elementLayer',
            keyPath: 'bounds.size.width',
            value: Number(override.value),
          });
        }
        const elementLayerPositionOverride = liquidGlassOverrides.find((o) => o.targetId === override.targetId + '_elementLayer' && o.keyPath === 'position.x');
        if (elementLayerPositionOverride) {
          elementLayerPositionOverride.value = Number(override.value) / 2;
        } else {
          liquidGlassOverrides.push({
            targetId: override.targetId + '_elementLayer',
            keyPath: 'position.x',
            value: Number(override.value) / 2,
          });
        }
      }

      if (override.keyPath === 'bounds.size.height') {
        const sdfLayerBoundOverride = liquidGlassOverrides.find((o) => o.targetId === override.targetId + '_sdfLayer' && o.keyPath === 'bounds.size.height');
        if (sdfLayerBoundOverride) {
          sdfLayerBoundOverride.value = Number(override.value);
        } else {
          liquidGlassOverrides.push({
            targetId: override.targetId + '_sdfLayer',
            keyPath: 'bounds.size.height',
            value: Number(override.value),
          });
        }
        const sdfLayerPositionOverride = liquidGlassOverrides.find((o) => o.targetId === override.targetId + '_sdfLayer' && o.keyPath === 'position.y');
        if (sdfLayerPositionOverride) {
          sdfLayerPositionOverride.value = Number(override.value) / 2;
        } else {
          liquidGlassOverrides.push({
            targetId: override.targetId + '_sdfLayer',
            keyPath: 'position.y',
            value: Number(override.value) / 2,
          });
        }
        const elementLayerBoundOverride = liquidGlassOverrides.find((o) => o.targetId === override.targetId + '_elementLayer' && o.keyPath === 'bounds.size.height');

        if (elementLayerBoundOverride) {
          elementLayerBoundOverride.value = Number(override.value);
        } else {
          liquidGlassOverrides.push({
            targetId: override.targetId + '_elementLayer',
            keyPath: 'bounds.size.height',
            value: Number(override.value),
          });
        }
        const elementLayerPositionOverride = liquidGlassOverrides.find((o) => o.targetId === override.targetId + '_elementLayer' && o.keyPath === 'position.y');
        if (elementLayerPositionOverride) {
          elementLayerPositionOverride.value = Number(override.value) / 2;
        } else {
          liquidGlassOverrides.push({
            targetId: override.targetId + '_elementLayer',
            keyPath: 'position.y',
            value: Number(override.value) / 2,
          });
        }
      }
      if (override.keyPath === 'cornerRadius') {
        const elementLayerOverride = liquidGlassOverrides.find((o) => o.targetId === override.targetId + '_elementLayer' && o.keyPath === 'cornerRadius');
        if (elementLayerOverride) {
          elementLayerOverride.value = override.value;
        } else {
          liquidGlassOverrides.push({
            targetId: override.targetId + '_elementLayer',
            keyPath: 'cornerRadius',
            value: override.value,
          });
        }
      }
    }
  }
}

function fixCornerRadiusTransitions(stateName: string, layerIndex: Record<string, AnyLayer>, stateOverridesInput: Record<string, Array<{ targetId: string; keyPath: string; value: string | number }>>) {
  const overrides = stateOverridesInput[stateName];
  if (!overrides) return;
  for (const override of overrides) {
    const currentLayer = layerIndex[override.targetId];
    if (override.keyPath === 'cornerRadius') {
      const widthOverride = overrides
        .find((o) => o.targetId === override.targetId && o.keyPath === 'bounds.size.width');
      const heightOverride = overrides
        .find((o) => o.targetId === override.targetId && o.keyPath === 'bounds.size.height');
      override.value = Math.min(
        Number(override.value),
        Number(widthOverride?.value ?? currentLayer?.size.w ?? 0) / 2,
        Number(heightOverride?.value ?? currentLayer?.size.h ?? 0) / 2,
      );
    }
  }
}