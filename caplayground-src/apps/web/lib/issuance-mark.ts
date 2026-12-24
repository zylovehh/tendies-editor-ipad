// 原创发行标记：壁纸坊导出的 .tendies 都算咱们原创，导出时自动打标记。
// 每包生成一个发行编号（32 位十六进制），写进包内每张 PNG 的文字块（tEXt），
// 键名 Win97Issuance，值格式 1.<编号>.<图片内容哈希>；
// 同时在包内 descriptors/ISSUANCE.json 登记一份（跟 LICENSE.txt 同位置，
// 系统和安装器都不读它，不影响安装），方便目录登记时直接读编号。
// 投稿不走编辑器导出，所以不会带标记。
import type JSZip from "jszip";

export const ISSUANCE_KEY = "Win97Issuance";
export const ISSUANCE_FILE = "descriptors/ISSUANCE.json";
// 版权声明：跟发行编号一起写进每张 PNG 的文字块（键名 Copyright）。
export const COPYRIGHT_TEXT =
  "本壁纸为原创作品，带发行标记。未经授权，请勿破解、AI 解密或提取、二次修改、传播或转售。";

// 生成发行编号：16 字节随机数写成 32 位十六进制。
export function generateIssuanceId(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

// MD5（图片内容哈希用，跟本地登记工具同一算法；浏览器没有现成的）。
const MD5_S = [
  7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22,
  5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20,
  4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23,
  6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21,
];
const MD5_K = Array.from({ length: 64 }, (_, i) =>
  Math.floor(Math.abs(Math.sin(i + 1)) * 4294967296),
);

export function md5Hex(data: Uint8Array): string {
  const origLen = data.length;
  const paddedLen = (((origLen + 8) >> 6) + 1) << 6;
  const buf = new Uint8Array(paddedLen);
  buf.set(data);
  buf[origLen] = 0x80;
  const view = new DataView(buf.buffer);
  view.setUint32(paddedLen - 8, (origLen << 3) >>> 0, true);
  view.setUint32(paddedLen - 4, Math.floor(origLen / 536870912), true);
  let a0 = 0x67452301, b0 = 0xefcdab89, c0 = 0x98badcfe, d0 = 0x10325476;
  const rotl = (x: number, c: number) => (x << c) | (x >>> (32 - c));
  for (let off = 0; off < paddedLen; off += 64) {
    let a = a0, b = b0, c = c0, d = d0;
    for (let i = 0; i < 64; i++) {
      let f: number, g: number;
      if (i < 16) { f = (b & c) | (~b & d); g = i; }
      else if (i < 32) { f = (d & b) | (~d & c); g = (5 * i + 1) % 16; }
      else if (i < 48) { f = b ^ c ^ d; g = (3 * i + 5) % 16; }
      else { f = c ^ (b | ~d); g = (7 * i) % 16; }
      const word = view.getUint32(off + g * 4, true);
      const tmp = d;
      d = c;
      c = b;
      b = (b + rotl((a + f + MD5_K[i] + word) | 0, MD5_S[i])) | 0;
      a = tmp;
    }
    a0 = (a0 + a) | 0; b0 = (b0 + b) | 0; c0 = (c0 + c) | 0; d0 = (d0 + d) | 0;
  }
  return [a0, b0, c0, d0]
    .map((n) => [0, 8, 16, 24].map((s) => ((n >>> s) & 0xff).toString(16).padStart(2, "0")).join(""))
    .join("");
}

// CRC32（PNG 块校验用）。
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(data: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < data.length; i++) {
    crc = CRC_TABLE[(crc ^ data[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

function isPng(data: Uint8Array): boolean {
  return data.length > 8 && PNG_SIGNATURE.every((b, i) => data[i] === b);
}

// 编号是纯英文数字走 tEXt；中文声明走 iTXt（UTF-8），不然读出来是乱码。
function buildTextChunk(key: string, value: string, utf8 = false): Uint8Array {
  const textData = new TextEncoder().encode(
    utf8 ? `${key}\0\0\0\0\0${value}` : `${key}\0${value}`,
  );
  const chunk = new Uint8Array(12 + textData.length);
  const chunkView = new DataView(chunk.buffer);
  chunkView.setUint32(0, textData.length);
  chunk.set(utf8 ? [0x69, 0x54, 0x58, 0x74] : [0x74, 0x45, 0x58, 0x74], 4); // iTXt / tEXt
  chunk.set(textData, 8);
  chunkView.setUint32(8 + textData.length, crc32(chunk.subarray(4, 8 + textData.length)));
  return chunk;
}

// 读一张 PNG 里某个文字块的键和值；不是文字块返回 null。
// tEXt：键\0值（Latin-1）；iTXt：键\0压缩标记\0压缩方式\0语言\0译名\0值（UTF-8）；
// zTXt：键\0压缩方式\0压缩数据——键能直接读，值是压缩的读不了（置空串），
// 剥外来标记只看键名，值读不出来不影响。
function readTextChunk(
  data: Uint8Array,
  type: string,
  start: number,
  end: number,
): { key: string; value: string } | null {
  if (type !== "tEXt" && type !== "iTXt" && type !== "zTXt") return null;
  const body = data.subarray(start, end);
  const nul = body.indexOf(0);
  if (nul < 0) return null;
  const key = new TextDecoder().decode(body.subarray(0, nul));
  if (type === "zTXt") {
    return { key, value: "" };
  }
  if (type === "tEXt") {
    return { key, value: new TextDecoder("iso-8859-1").decode(body.subarray(nul + 1)) };
  }
  // iTXt：跳过压缩标记+压缩方式两字节，再跳过语言、译名两个以 \0 结尾的字段。
  let p = nul + 3;
  for (let i = 0; i < 2; i++) {
    const next = body.indexOf(0, p);
    if (next < 0) return { key, value: "" };
    p = next + 1;
  }
  return { key, value: new TextDecoder().decode(body.subarray(p)) };
}

// 是不是咱们自己的标记文字块：Win97Issuance 一律是咱们的；
// Copyright 只认咱们那句声明，别家的 Copyright 不许动。
function isOwnMarkChunk(text: { key: string; value: string } | null): boolean {
  if (!text) return false;
  if (text.key === ISSUANCE_KEY) return true;
  if (text.key === "Copyright" && text.value === COPYRIGHT_TEXT) return true;
  return false;
}

// 遍历 PNG 块；结构不对返回 null。回调返回 false 表示摘掉这一块。
function rebuildPng(
  data: Uint8Array,
  keep: (type: string, text: { key: string; value: string } | null) => boolean,
  insertBeforeIend: Uint8Array[] = [],
): Uint8Array | null {
  if (!isPng(data)) return null;
  const parts: Uint8Array[] = [data.subarray(0, 8)];
  let pos = 8;
  let sawIend = false;
  while (pos + 12 <= data.length) {
    const len = new DataView(data.buffer, data.byteOffset + pos, 4).getUint32(0);
    const type = String.fromCharCode(data[pos + 4], data[pos + 5], data[pos + 6], data[pos + 7]);
    const end = pos + 12 + len;
    if (end > data.length) return null;
    if (type === "IEND") {
      parts.push(...insertBeforeIend);
      sawIend = true;
    }
    const text = readTextChunk(data, type, pos + 8, end - 4);
    if (keep(type, text)) parts.push(data.subarray(pos, end));
    pos = end;
    if (type === "IEND") break;
  }
  if (!sawIend) return null;
  const total = parts.reduce((sum, p) => sum + p.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

// 是不是要摘掉的标记文字块（直通导出专用）：任何发行标记都摘（键名以
// Issuance 结尾，咱家的和别家的都算），Copyright 文本块也一律摘——摘完
// 马上打咱家的标，保证直通导出包只带自家标记，不带别家哈希。编辑导出
// 的 markPngBytes 仍只摘自家标记、保留别家的，两条路别混。
function isAnyMarkChunk(text: { key: string; value: string } | null): boolean {
  if (!text) return false;
  if (/Issuance$/.test(text.key)) return true;
  if (text.key === "Copyright") return true;
  return false;
}

// 只剥不插：摘掉图里所有发行标记（键名以 Issuance 结尾）和版权声明块，
// 图片内容一字不动。直通导出先跑这个把外来标剥干净，再打自家标，
// 保证自家编号的图片哈希是剥标后整图的哈希，不掺外来块的字节。
export function stripPngMarks(data: Uint8Array): Uint8Array {
  if (!isPng(data)) return data;
  return rebuildPng(data, (_type, text) => !isAnyMarkChunk(text)) ?? data;
}

// 给一张 PNG 写发行标记 + 版权声明文字块：先摘掉咱们已有的旧标记
// （导入再导出不叠标记，别家的标记保留），再把新文字块插到 IEND 前。
// 不是 PNG 或结构不对就原样返回。
export function markPngBytes(data: Uint8Array, issuanceId: string): Uint8Array {
  if (!isPng(data)) return data;
  const value = `1.${issuanceId}.${md5Hex(data)}`;
  const chunks = [
    buildTextChunk(ISSUANCE_KEY, value),
    buildTextChunk("Copyright", COPYRIGHT_TEXT, true),
  ];
  return rebuildPng(data, (_type, text) => !isOwnMarkChunk(text), chunks) ?? data;
}

// 给整个导出包打标记：包内每张 PNG 写文字块，并登记 descriptors/ISSUANCE.json。
// 返回本次发行编号和标记图片数。
export async function applyIssuanceMark(
  zip: JSZip,
  name: string,
): Promise<{ issuanceId: string; markedImages: number }> {
  const issuanceId = generateIssuanceId();
  let markedImages = 0;
  for (const path of Object.keys(zip.files)) {
    const entry = zip.files[path];
    if (entry.dir || !path.toLowerCase().endsWith(".png")) continue;
    const data = await entry.async("uint8array");
    const marked = markPngBytes(data, issuanceId);
    if (marked !== data) {
      zip.file(path, marked);
      markedImages++;
    }
  }
  zip.file(
    ISSUANCE_FILE,
    JSON.stringify(
      {
        version: 1,
        issuanceId,
        name,
        copyright: COPYRIGHT_TEXT,
        time: new Date().toISOString(),
        markedImages,
      },
      null,
      1,
    ),
  );
  return { issuanceId, markedImages };
}
