// 深景引擎测试包 runner（离线脚本，用 bun 跑，不被 App import，不进 Next 构建图）。
//
// 流程 = ExportDialog.exportTendies 的模板+覆盖流程，只多覆盖一个 Foreground.ca：
//   模板 tendies.zip 全量原样复制（描述符信封、Wallpaper.plist、各元数据 plist 不动）
//   → Background.ca / Floating.ca 写引擎生成的文档（ca-document 结构，与导出器一致）
//   → Foreground.ca 写引擎生成的标准前景文档（foreground-document 结构）+ 主体切图
//   → Wallpaper.plist 不动（模板里已正确声明 background / foreground / floating 三个 .ca）。
// 注意：现有导出器 buildCaText / serializeCAML 依赖浏览器 DOM（document.implementation），
// 无法在离线脚本里跑；引擎两个 builder 是字符串版，输出文档结构与导出器一致，因此这里
// 直接用它们组包，格式不变。压缩用 STORE（原包与之前装机成功的测试包同款），
// ExportDialog 默认是 DEFLATE——容器格式相同，只是压缩方式不同。
//
// 用法：cd apps/web && bun lib/depth-engine/run-test-package.ts
// 输入只读：用户 -.tendies（读素材，不修改）、模板 tendies.zip（读，不修改）。
// 输出：~/workspace/your_files/shenjing-engine-test.tendies

import * as fs from 'node:fs';
import * as path from 'node:path';
import { inflateSync } from 'node:zlib';
import JSZip from 'jszip';
import {
  runDepthEngine,
  acceptCutout,
  analyzeAlphaMask,
  type EngineLayerDesign,
} from './index';

const HOME = process.env.HOME || '/home/hatch';
const SCRIPT_DIR = import.meta.dir;
const TEMPLATE_ZIP = path.join(SCRIPT_DIR, '../../public/templates/tendies.zip');
const SOURCE_TENDIES = path.join(HOME, 'workspace/user/files/-.tendies');
const OUTPUT_PATH = path.join(HOME, 'workspace/your_files/shenjing-engine-test.tendies');

const WP_BASE =
  'descriptors/09E9B685-7456-4856-9C10-47DF26B76C33/versions/1/contents/7400.WWDC_2022-390w-844h@3x~iphone.wallpaper';
const BG_CA = `${WP_BASE}/7400.WWDC_2022_Background-390w-844h@3x~iphone.ca`;
const FL_CA = `${WP_BASE}/7400.WWDC_2022_Floating-390w-844h@3x~iphone.ca`;
const FG_CA = `${WP_BASE}/7400.WWDC_2022_Foreground-390w-844h@3x~iphone.ca`;

// ---- 最小 PNG 解码（IHDR + IDAT inflate + 反滤波），只要 8/16 位、非交错 ----
type DecodedPng = {
  width: number;
  height: number;
  hasAlpha: boolean;
  data: Uint8ClampedArray; // RGBA
};

function paeth(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

function decodePng(buf: Buffer, filename: string): DecodedPng {
  if (buf.length < 8 || buf[0] !== 0x89 || buf[1] !== 0x50) {
    throw new Error(`不是 PNG：${filename}`);
  }
  let offset = 8;
  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;
  let interlace = 0;
  let palette: Buffer | null = null;
  let trns: Buffer | null = null;
  const idat: Buffer[] = [];
  while (offset + 8 <= buf.length) {
    const len = buf.readUInt32BE(offset);
    const type = buf.toString('ascii', offset + 4, offset + 8);
    const data = buf.subarray(offset + 8, offset + 8 + len);
    if (type === 'IHDR') {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      bitDepth = data[8];
      colorType = data[9];
      interlace = data[12];
    } else if (type === 'PLTE') {
      palette = Buffer.from(data);
    } else if (type === 'tRNS') {
      trns = Buffer.from(data);
    } else if (type === 'IDAT') {
      idat.push(Buffer.from(data));
    } else if (type === 'IEND') {
      break;
    }
    offset += 8 + len + 4;
  }
  if (interlace !== 0) throw new Error(`不支持交错 PNG：${filename}`);
  if (bitDepth !== 8 && bitDepth !== 16) throw new Error(`不支持位深 ${bitDepth}：${filename}`);
  const channels = colorType === 0 ? 1 : colorType === 2 ? 3 : colorType === 3 ? 1 : colorType === 4 ? 2 : colorType === 6 ? 4 : 0;
  if (channels === 0) throw new Error(`不支持颜色类型 ${colorType}：${filename}`);
  const raw = inflateSync(Buffer.concat(idat));
  const bytesPerSample = bitDepth === 16 ? 2 : 1;
  const bpp = channels * bytesPerSample; // 每像素字节数（滤波按字节算）
  const stride = width * bpp;
  const out = new Uint8ClampedArray(width * height * 4);
  let srcPos = 0;
  let prev = Buffer.alloc(stride);
  for (let y = 0; y < height; y++) {
    const filter = raw[srcPos++];
    const line = Buffer.from(raw.subarray(srcPos, srcPos + stride));
    srcPos += stride;
    for (let i = 0; i < stride; i++) {
      const a = i >= bpp ? line[i - bpp] : 0;
      const b = prev[i];
      const c = i >= bpp ? prev[i - bpp] : 0;
      if (filter === 1) line[i] = (line[i] + a) & 0xff;
      else if (filter === 2) line[i] = (line[i] + b) & 0xff;
      else if (filter === 3) line[i] = (line[i] + Math.floor((a + b) / 2)) & 0xff;
      else if (filter === 4) line[i] = (line[i] + paeth(a, b, c)) & 0xff;
      else if (filter !== 0) throw new Error(`未知滤波 ${filter}：${filename}`);
    }
    prev = line;
    for (let x = 0; x < width; x++) {
      const o = (y * width + x) * 4;
      const p = x * bpp;
      const sample = (i: number) => (bitDepth === 16 ? line[p + i * 2] : line[p + i]);
      if (colorType === 6) {
        out[o] = sample(0); out[o + 1] = sample(1); out[o + 2] = sample(2); out[o + 3] = sample(3);
      } else if (colorType === 2) {
        out[o] = sample(0); out[o + 1] = sample(1); out[o + 2] = sample(2); out[o + 3] = 255;
      } else if (colorType === 4) {
        out[o] = sample(0); out[o + 1] = sample(0); out[o + 2] = sample(0); out[o + 3] = sample(1);
      } else if (colorType === 0) {
        out[o] = sample(0); out[o + 1] = sample(0); out[o + 2] = sample(0); out[o + 3] = 255;
      } else if (colorType === 3) {
        const idx = sample(0);
        if (!palette) throw new Error(`调色板 PNG 缺 PLTE：${filename}`);
        out[o] = palette[idx * 3]; out[o + 1] = palette[idx * 3 + 1]; out[o + 2] = palette[idx * 3 + 2];
        out[o + 3] = trns && idx < trns.length ? trns[idx] : 255;
      }
    }
  }
  const hasAlpha = colorType === 6 || colorType === 4 || (colorType === 3 && !!trns);
  return { width, height, hasAlpha, data: out };
}

async function main(): Promise<void> {
  // 1) 读源包素材（只读）。
  const srcBuf = fs.readFileSync(SOURCE_TENDIES);
  const srcZip = await new JSZip().loadAsync(srcBuf);
  const assetPaths: Record<string, string> = {
    'bg2.png': `${BG_CA}/assets/bg2.png`,
    'bg3.png': `${BG_CA}/assets/bg3.png`,
    'yun.png': `${FL_CA}/assets/yun.png`,
    'muban.png': `${FL_CA}/assets/muban.png`,
    'guanghui.png': `${FL_CA}/assets/guanghui.png`,
  };
  const assetBytes: Record<string, Buffer> = {};
  const assetMeta: Record<string, DecodedPng> = {};
  for (const [fn, p] of Object.entries(assetPaths)) {
    const f = srcZip.file(p);
    if (!f) throw new Error(`源包里找不到 ${p}`);
    const buf = Buffer.from(await f.async('uint8array'));
    assetBytes[fn] = buf;
    assetMeta[fn] = decodePng(buf, fn);
    console.log(
      `素材 ${fn}：像素 ${assetMeta[fn].width}×${assetMeta[fn].height}，alpha=${assetMeta[fn].hasAlpha}`
    );
  }

  // 2) 切图验收（透明图三张走 acceptCutout + alpha 量测）。
  const cutouts: Record<string, ReturnType<typeof acceptCutout>> = {};
  for (const fn of ['yun.png', 'muban.png', 'guanghui.png']) {
    const m = assetMeta[fn];
    const analysis = analyzeAlphaMask(m.data, m.width, m.height);
    const cut = acceptCutout(
      {
        filename: fn,
        pixelWidth: m.width,
        pixelHeight: m.height,
        hasAlpha: m.hasAlpha,
        pointWidth: fn === 'muban.png' ? 311 : fn === 'yun.png' ? 282 : 290,
        pointHeight: fn === 'muban.png' ? 311 : fn === 'yun.png' ? 188 : 515,
      },
      analysis
    );
    cutouts[fn] = cut;
    console.log(
      `切图验收 ${fn}：bbox=${JSON.stringify(cut.bbox)} 覆盖率=${cut.coverage.toFixed(3)}` +
        (cut.warnings.length ? ` 警告：${cut.warnings.join('；')}` : '')
    );
  }

  // 3) 引擎输入（设计坐标一律距顶；时钟带距顶 110~464，中心 287）。
  // 背景：bg2 全幅天空（423×917 点，居中）；bg3 只在 Sleep 显形（与原包一致）。
  // 漂浮：云在屏中漂浮动画（距顶 400~425 浮动）；光在中下部静态。
  // 前景：模板主体切图 muban，311×311，居中压时钟带中心（距顶 287），三态同位。
  const layers: EngineLayerDesign[] = [
    {
      id: 'f29spbnlcpmmutehmav', name: 'bg2.png 1', filename: 'bg2.png', role: 'background',
      pointWidth: 423, pointHeight: 917, centerX: 195, centerFromTop: 422, hasAlpha: false, opacity: 1,
    },
    {
      id: 'r0gvndz8ekmuthefv3', name: 'bg3.png 1', filename: 'bg3.png', role: 'background',
      pointWidth: 398, pointHeight: 862, centerX: 195, centerFromTop: 422, hasAlpha: false, opacity: 0,
      states: { Locked: { opacity: 0 }, Unlock: { opacity: 0 }, Sleep: { opacity: 1 } },
    },
    {
      id: 'e2r0yigjqrhmutfftio', name: 'yun.png 1', filename: 'yun.png', role: 'floating',
      pointWidth: 282, pointHeight: 188, centerX: 194, centerFromTop: 413, hasAlpha: true, opacity: 1,
      cutout: cutouts['yun.png'],
      animations: [{ keyPath: 'position.y', fromTopValues: [400, 425, 400], durationSeconds: 3 }],
    },
    {
      id: 'u9z9vt7wuptmuthjjay', name: 'guanghui.png 1', filename: 'guanghui.png', role: 'floating',
      pointWidth: 290, pointHeight: 515, centerX: 195, centerFromTop: 620, hasAlpha: true, opacity: 1,
      cutout: cutouts['guanghui.png'],
    },
    {
      id: 'jlpzphjw61mutf1b9l', name: 'muban.png 1', filename: 'muban.png', role: 'foreground',
      pointWidth: 311, pointHeight: 311, centerX: 195, centerFromTop: 287, hasAlpha: true, opacity: 1,
      cutout: cutouts['muban.png'],
      states: {
        Locked: { x: 195, fromTop: 287 },
        Unlock: { x: 195, fromTop: 287 },
        Sleep: { x: 195, fromTop: 287 },
      },
    },
  ];

  const out = runDepthEngine({
    canvasWidth: 390,
    canvasHeight: 844,
    backgroundColor: '0.898 0.9059 0.9216',
    layers,
  });
  console.log('深度检查：');
  for (const c of out.plan.checks) {
    console.log(`  [${c.ok ? 'OK' : c.level}] ${c.rule}：${c.detail}`);
  }
  if (out.warnings.length) console.log(`警告：${out.warnings.join('；')}`);
  console.log('视差 dict：');
  for (const d of out.parallaxDicts) {
    console.log(`  ${d.layerName} view=${d.view} ${d.axis} ±${d.mapMaxTo}`);
  }

  // 4) 按 ExportDialog.exportTendies 组包：模板全量复制 + 覆盖三文档 + 图片。
  const tplBuf = fs.readFileSync(TEMPLATE_ZIP);
  const tplZip = await new JSZip().loadAsync(tplBuf);
  const outputZip = new JSZip();
  for (const [rel, file] of Object.entries(tplZip.files)) {
    if (file.dir) continue;
    outputZip.file(rel, await file.async('uint8array'));
  }
  // Foreground index.xml 必须与模板字节一致（标准信封），否则 loud fail。
  const tplFgIndex = await tplZip.file(`${FG_CA}/index.xml`)!.async('string');
  if (tplFgIndex !== out.foregroundDoc.indexXml) {
    throw new Error('前景 index.xml 与模板不一致，拒绝组包');
  }
  const tplFgManifest = await tplZip.file(`${FG_CA}/assetManifest.caml`)!.async('string');
  if (tplFgManifest !== out.foregroundDoc.assetManifest) {
    throw new Error('前景 assetManifest 与模板不一致，拒绝组包');
  }
  outputZip.file(`${BG_CA}/main.caml`, out.backgroundDoc.mainCaml);
  outputZip.file(`${BG_CA}/index.xml`, out.backgroundDoc.indexXml);
  outputZip.file(`${BG_CA}/assetManifest.caml`, out.backgroundDoc.assetManifest);
  outputZip.file(`${FL_CA}/main.caml`, out.floatingDoc.mainCaml);
  outputZip.file(`${FL_CA}/index.xml`, out.floatingDoc.indexXml);
  outputZip.file(`${FL_CA}/assetManifest.caml`, out.floatingDoc.assetManifest);
  outputZip.file(`${FG_CA}/main.caml`, out.foregroundDoc.mainCaml);
  outputZip.file(`${FG_CA}/index.xml`, out.foregroundDoc.indexXml);
  outputZip.file(`${FG_CA}/assetManifest.caml`, out.foregroundDoc.assetManifest);
  for (const fn of out.backgroundFiles) outputZip.file(`${BG_CA}/assets/${fn}`, assetBytes[fn]);
  for (const fn of out.floatingFiles) outputZip.file(`${FL_CA}/assets/${fn}`, assetBytes[fn]);
  for (const fn of out.foregroundFiles) outputZip.file(`${FG_CA}/assets/${fn}`, assetBytes[fn]);

  const buf = await outputZip.generateAsync({ type: 'nodebuffer', compression: 'STORE' });
  fs.writeFileSync(OUTPUT_PATH, buf);
  console.log(`测试包已写：${OUTPUT_PATH}（${buf.length} 字节）`);
}

main().catch((e) => {
  console.error('失败：', e);
  process.exit(1);
});
