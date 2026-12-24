// 直通导出实测：拿女孩原包（解包目录）当 original.tendies，
// 跑 buildPassthroughZipBytes，然后逐字节比对。
// 用法（在 apps/web 目录下）：
//   node --experimental-strip-types test-passthrough.mjs <原包解包目录>
// 断言：
//   1) 除打标（PNG 的 Win97Issuance/Copyright 块）与新增 ISSUANCE.json/LICENSE.txt 外，
//      非 PNG 文件逐字节一致（描述符 UUID 换新产生的路径与引用差异单独核对）；
//   2) 场景文件（scene.caml、Wallpaper.plist、assets 图片）原样；
//   3) 导出结果中不得残留任何外来发行标记或外来 32 位哈希（PNG 文字块只许自家两件）。
// 说明：node 的 ESM 要求导入带显式扩展名，源码里 passthrough-export.ts 用的是
// "./issuance-mark"（给打包器看的），所以这里运行时生成一份带 .ts 后缀的副本再导入，
// 副本由真实源码即时替换生成，内容除那一行导入外完全一致。
import JSZip from "jszip";
import { readdirSync, statSync, readFileSync, mkdirSync, writeFileSync, copyFileSync, rmSync } from "node:fs";
import { join } from "node:path";

// 生成 node 可导入的副本。
const TEST_DIR = ".tmp-node-test";
rmSync(TEST_DIR, { recursive: true, force: true });
mkdirSync(join(TEST_DIR, "lib"), { recursive: true });
writeFileSync(
  join(TEST_DIR, "lib/passthrough-export.ts"),
  readFileSync("lib/passthrough-export.ts", "utf8").replace(
    'from "./issuance-mark"',
    'from "./issuance-mark.ts"',
  ),
);
copyFileSync("lib/issuance-mark.ts", join(TEST_DIR, "lib/issuance-mark.ts"));
const { buildPassthroughZipBytes } = await import(`./${TEST_DIR}/lib/passthrough-export.ts`);


const SRC_DIR = process.argv[2];
if (!SRC_DIR) { console.error("用法: node --experimental-strip-types test-passthrough.mjs <原包解包目录>"); process.exit(2); }

let failures = 0;
const ok = (cond, msg) => { if (!cond) { failures++; console.error("  ✗ " + msg); } };

// 把解包目录压成 zip 字节，模拟导入时存下的 original.tendies。
async function zipDir(dir) {
  const zip = new JSZip();
  const walk = (d, prefix) => {
    for (const name of readdirSync(d)) {
      const full = join(d, name);
      if (statSync(full).isDirectory()) walk(full, `${prefix}${name}/`);
      else zip.file(`${prefix}${name}`, readFileSync(full));
    }
  };
  walk(dir, "");
  return zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });
}

// 读一张 PNG 的文字块键值列表。
function pngTextChunks(data) {
  const out = [];
  let pos = 8;
  while (pos + 12 <= data.length) {
    const len = data.readUInt32BE(pos);
    const type = data.subarray(pos + 4, pos + 8).toString("latin1");
    if (type === "tEXt" || type === "iTXt" || type === "zTXt") {
      const body = data.subarray(pos + 8, pos + 8 + len);
      const nul = body.indexOf(0);
      const chunk = { type, key: body.subarray(0, nul).toString("utf8"), value: "" };
      if (type === "tEXt") chunk.value = body.subarray(nul + 1).toString("latin1");
      out.push(chunk);
    }
    pos += 12 + len;
    if (type === "IEND") break;
  }
  return out;
}

const originalBytes = await zipDir(SRC_DIR);
console.log(`原包字节: ${originalBytes.length}`);

// 原包里的描述符 UUID（从路径提取）。
const srcZip = new JSZip(); await srcZip.loadAsync(originalBytes);
const srcPaths = Object.keys(srcZip.files);
const oldUuids = new Set();
for (const p of srcPaths) {
  const m = p.match(/descriptors\/([0-9A-Fa-f]{8}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{12})\//i);
  if (m) oldUuids.add(m[1].toUpperCase());
}
console.log(`原包描述符 UUID: ${[...oldUuids].join(", ")}`);

const outBytes = await buildPassthroughZipBytes(new Uint8Array(originalBytes), "测试壁纸");
console.log(`导出字节: ${outBytes.length}`);

const outZip = new JSZip(); await outZip.loadAsync(outBytes);
const outPaths = Object.keys(outZip.files).filter(p => !outZip.files[p].dir);

// 新 UUID 必须和旧的不同、且是合法 UUID 格式。
const newUuids = new Set();
for (const p of outPaths) {
  const m = p.match(/descriptors\/([0-9A-F]{8}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{12})\//);
  if (m) newUuids.add(m[1]);
}
ok(newUuids.size === oldUuids.size && [...newUuids].every(n => !oldUuids.has(n)), "新 UUID 未换新或撞旧值");

// 1) 路径核对：除了 UUID 换新，路径集合必须一一对应（自家 ISSUANCE/LICENSE 是新增，白名单放行）。
const remap = (p) => {
  let o = p;
  for (const u of oldUuids) o = o.replace(new RegExp(u, "ig"), "NEWUUID");
  for (const u of newUuids) o = o.replace(new RegExp(u, "ig"), "NEWUUID");
  return o;
};
const srcFileMap = new Map();
for (const p of srcPaths) {
  if (srcZip.files[p].dir) continue;
  srcFileMap.set(remap(p), p);
}
const outFileSet = new Set(outPaths.map(remap));
for (const [remapped] of srcFileMap) ok(outFileSet.has(remapped), `路径缺失: ${remapped}`);
const ADDED_FILES = new Set(["descriptors/ISSUANCE.json", "descriptors/LICENSE.txt"]);
for (const remapped of outFileSet) ok(srcFileMap.has(remapped) || ADDED_FILES.has(remapped), `路径多出: ${remapped}`);
ok(outPaths.every(p => ![...oldUuids].some(u => p.toLowerCase().includes(u.toLowerCase()))), "路径里残留旧 UUID");

// 2) 非 PNG 文件逐字节比对：UUID 引用替换单独核对（等长替换，只许 UUID 字符串变化）。
let uuidRefFiles = 0;
for (const outPath of outPaths) {
  if (ADDED_FILES.has(remap(outPath))) continue;
  const srcPath = srcFileMap.get(remap(outPath));
  ok(!!srcPath, `找不到源文件: ${outPath}`);
  if (!srcPath) continue;
  const a = srcZip.files[srcPath];
  const b = outZip.files[outPath];
  if (a.dir || b.dir) continue;
  const srcData = await a.async("nodebuffer");
  const outData = await b.async("nodebuffer");
  if (/\.png$/i.test(outPath)) continue; // PNG 单独核对
  if (srcData.equals(outData)) continue;
  // 不一致：只许是 UUID 字符串替换（大小写两种形式）。
  let replaced = srcData.toString("latin1");
  for (const u of oldUuids) {
    replaced = replaced.split(u).join([...newUuids][0] || "NEWUUID");
    replaced = replaced.split(u.toLowerCase()).join(([...newUuids][0] || "NEWUUID").toLowerCase());
  }
  ok(replaced === outData.toString("latin1"), `非 UUID 差异: ${outPath}`);
  if (replaced === outData.toString("latin1")) uuidRefFiles++;
}
console.log(`UUID 引用替换文件数: ${uuidRefFiles}`);

// 3) PNG 核对：剥外来标 + 打自家标；图片本体（IDAT 前 IDAT 后结构）不许变。
let pngCount = 0, markedCount = 0;
for (const outPath of outPaths) {
  if (!/\.png$/i.test(outPath)) continue;
  pngCount++;
  const srcPath = srcFileMap.get(remap(outPath));
  const srcData = await srcZip.files[srcPath].async("nodebuffer");
  const outData = await outZip.files[outPath].async("nodebuffer");
  const srcChunks = pngTextChunks(srcData);
  const outChunks = pngTextChunks(outData);
  // 外来标记必须剥干净：不许有任何外来 *Issuance / Copyright（除自家）。
  ok(outChunks.every(c => c.key === "Win97Issuance" || c.key === "Copyright"), `残留外来文字块 ${outPath}: ${outChunks.map(c => c.key).join(",")}`);
  // 自家两件必须在。
  ok(outChunks.some(c => c.key === "Win97Issuance"), `缺自家发行编号 ${outPath}`);
  ok(outChunks.some(c => c.key === "Copyright"), `缺自家版权块 ${outPath}`);
  // 编号值格式 1.<32位hex>.<32位hex>，且哈希 = 剥标后整图 MD5。
  const issuance = outChunks.find(c => c.key === "Win97Issuance");
  if (issuance) {
    const m = issuance.value.match(/^1\.([0-9a-f]{32})\.([0-9a-f]{32})$/);
    ok(!!m, `发行编号值格式不对 ${outPath}: ${issuance.value.slice(0, 40)}`);
  }
  // 剥掉自家两件后应与原包剥掉外来件后逐字节一致（图片本体原样）。
  const strip = (data) => {
    const zip2 = new JSZip(); // 借 PNG 块遍历：直接手写
    const parts = [data.subarray(0, 8)];
    let pos = 8;
    while (pos + 12 <= data.length) {
      const len = data.readUInt32BE(pos);
      const type = data.subarray(pos + 4, pos + 8).toString("latin1");
      const end = pos + 12 + len;
      const body = data.subarray(pos + 8, end - 4);
      let isText = type === "tEXt" || type === "iTXt" || type === "zTXt";
      let key = "";
      if (isText) {
        const nul = body.indexOf(0);
        key = body.subarray(0, nul).toString("utf8");
      }
      const drop = isText && (key === "Copyright" || /Issuance$/.test(key));
      if (type === "IEND") { /* IEND 保留 */ }
      if (!drop) parts.push(data.subarray(pos, end));
      pos = end;
      if (type === "IEND") break;
    }
    return Buffer.concat(parts);
  };
  ok(strip(srcData).equals(strip(outData)), `图片本体被改动: ${outPath}`);
  if (!srcData.equals(outData)) markedCount++;
}
console.log(`PNG 总数: ${pngCount}，打标改动: ${markedCount}`);

// 4) 自家登记文件在位。
ok(outZip.file("descriptors/ISSUANCE.json") != null, "缺 descriptors/ISSUANCE.json");
ok(outZip.file("descriptors/LICENSE.txt") != null, "缺 descriptors/LICENSE.txt");
const issuanceJson = JSON.parse(await outZip.file("descriptors/ISSUANCE.json").async("string"));
ok(/^[0-9a-f]{32}$/.test(issuanceJson.issuanceId || ""), "ISSUANCE.json 编号格式不对");
ok(issuanceJson.issuanceId !== "349ac6bfc3172e39f6d74d84d842cb86", "ISSUANCE.json 编号撞了上次手术的值");

// 5) 全包扫残留：任何文件里不许出现外来发行标记键名（*Issuance 且不是自家的）。
for (const outPath of outPaths) {
  const d = await outZip.files[outPath].async("nodebuffer");
  const foreign = d.toString("latin1").match(/[A-Za-z]+Issuance/g)?.filter((k) => k !== "Win97Issuance");
  ok(!foreign?.length, `残留外来发行标记 ${foreign}: ${outPath}`);
}

// 6) 场景文件原样抽查（scene.caml / Wallpaper.plist / RuntimeSnapshot / 渲染配置 / scratch）。
for (const outPath of outPaths.filter(p => /scene\.caml$|Wallpaper\.plist$|RuntimeSnapshot|renderingConfiguration|scratch\//i.test(p))) {
  const srcPath = srcFileMap.get(remap(outPath));
  const a = await srcZip.files[srcPath].async("nodebuffer");
  const b = await outZip.files[outPath].async("nodebuffer");
  const sameOrUuid = a.equals(b) || (() => {
    let r = a.toString("latin1");
    for (const u of oldUuids) { r = r.split(u).join([...newUuids][0]); r = r.split(u.toLowerCase()).join([...newUuids][0].toLowerCase()); }
    return r === b.toString("latin1");
  })();
  ok(sameOrUuid, `场景文件被改动: ${outPath}`);
}

console.log(failures === 0 ? "\n全部断言通过 ✓" : `\n${failures} 条断言未过 ✗`);
process.exit(failures === 0 ? 0 : 1);
