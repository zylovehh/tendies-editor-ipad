// 原样直通导出核心：拿导入时存下的原包字节，只做三件事——
//   1) 描述符 UUID 换成新随机 UUID（路径 + 包内引用同步替换，等长替换不破坏二进制）；
//   2) 每张 PNG 先剥外来标记（发行标记 / 版权块，tEXt/iTXt/zTXt 键名以 Issuance 结尾
//      或键为 Copyright 的一律算外来），再打自家 Win97Issuance + Copyright——
//      顺序不能反，自家编号里的图片哈希必须是剥标后整图的哈希；
//   3) 清掉包内所有 ISSUANCE.json / LICENSE.txt，写自家的。
// 其余文件（场景 .ca、Wallpaper.plist、RuntimeSnapshot、渲染配置、scratch 缓存等）原样写回。
// 纯函数不碰存储和加密：原包字节进、zip 字节出，浏览器和 node 实测都能跑。
import JSZip from "jszip";
import { applyIssuanceMark, stripPngMarks } from "./issuance-mark";

export const PASSTHROUGH_LICENSE_TEXT =
  "本壁纸为原创作品，带发行标记。未经授权，请勿破解、AI 解密或提取、二次修改、传播或转售。";

// 描述符 UUID：8-4-4-4-12 十六进制。
const UUID_PATTERN = /[0-9A-Fa-f]{8}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{12}/;

// 收集包内描述符路径里的 UUID（导入包的 UUID 就是外来身份痕迹，一律换新）。
function collectDescriptorUuids(zip: JSZip): Map<string, string> {
  const map = new Map<string, string>();
  for (const path of Object.keys(zip.files)) {
    const m = path.match(/descriptors\/([0-9A-Fa-f]{8}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{12})\//);
    if (!m) continue;
    const oldUuid = m[1].toUpperCase();
    if (!map.has(oldUuid)) map.set(oldUuid, crypto.randomUUID().toUpperCase());
  }
  return map;
}

// 等长字节替换：把 data 里所有 from 换成 to（长度必须相等，UUID 字符串等长所以二进制安全）。
function replaceAllBytes(data: Uint8Array, from: Uint8Array, to: Uint8Array): Uint8Array {
  if (from.length !== to.length || data.length < from.length) return data;
  const hits: number[] = [];
  const lastStart = data.length - from.length;
  for (let i = 0; i <= lastStart; i++) {
    if (data[i] !== from[0]) continue;
    let ok = true;
    for (let j = 1; j < from.length; j++) {
      if (data[i + j] !== from[j]) { ok = false; break; }
    }
    if (ok) hits.push(i);
  }
  if (!hits.length) return data;
  const out = new Uint8Array(data.length);
  out.set(data);
  for (const h of hits) out.set(to, h);
  return out;
}

// 路径里的 UUID 换新（大小写变体都换）。
function remapUuidPath(path: string, uuidMap: Map<string, string>): string {
  let out = path;
  for (const [oldUuid, newUuid] of uuidMap) {
    out = out.replace(new RegExp(oldUuid, "ig"), newUuid);
  }
  return out;
}

// 直通导出主流程。originalBytes 是解密后的原包 zip 字节；返回打完标的 zip 字节。
export async function buildPassthroughZipBytes(
  originalBytes: Uint8Array,
  baseName: string,
): Promise<Uint8Array> {
  let zip = new JSZip();
  await zip.loadAsync(originalBytes);

  // 1) 描述符 UUID 换新：非 PNG 文件里的引用同步替换（PNG 不动，免得碰坏块结构），
  //    路径整体重排到新 UUID 下。JSZip 没法原地改名，重建一个包。
  const uuidMap = collectDescriptorUuids(zip);
  if (uuidMap.size) {
    const enc = new TextEncoder();
    const pairs: Array<{ from: Uint8Array; to: Uint8Array }> = [];
    for (const [oldUuid, newUuid] of uuidMap) {
      pairs.push({ from: enc.encode(oldUuid), to: enc.encode(newUuid) });
      pairs.push({ from: enc.encode(oldUuid.toLowerCase()), to: enc.encode(newUuid.toLowerCase()) });
    }
    const replaced = new JSZip();
    for (const path of Object.keys(zip.files)) {
      const entry = zip.files[path];
      const newPath = remapUuidPath(path, uuidMap);
      if (entry.dir) {
        replaced.folder(newPath);
        continue;
      }
      let data = await entry.async("uint8array");
      if (!/\.png$/i.test(path)) {
        for (const p of pairs) data = replaceAllBytes(data, p.from, p.to);
      }
      replaced.file(newPath, data);
    }
    zip = replaced;
  }

  // 2) 清外来登记：任何位置的 ISSUANCE.json / LICENSE.txt 都删掉，下面写自家的。
  for (const path of Object.keys(zip.files)) {
    const base = (path.split("/").pop() || "").toLowerCase();
    if (base === "issuance.json" || base === "license.txt") zip.remove(path);
  }

  // 3) 先剥后打：每张 PNG 先剥外来标记，再统一打自家标（编号 + 剥标后哈希 + 版权）。
  for (const path of Object.keys(zip.files)) {
    const entry = zip.files[path];
    if (entry.dir || !/\.png$/i.test(path)) continue;
    const data = await entry.async("uint8array");
    const cleaned = stripPngMarks(data);
    if (cleaned !== data) zip.file(path, cleaned);
  }
  await applyIssuanceMark(zip, baseName);
  zip.file("descriptors/LICENSE.txt", PASSTHROUGH_LICENSE_TEXT);

  return await zip.generateAsync({
    type: "uint8array",
    compression: "DEFLATE",
    compressionOptions: { level: 6 },
  });
}
