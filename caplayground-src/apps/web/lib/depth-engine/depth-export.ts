// 深景导出：标准 .tendies + 深景两件套（只改导出，不改界面）。
// 由 ExportDialog.exportTendies 在生成 blob 前调用，对已建好的标准 .tendies zip 做两步变换：
//   (a) 加入 versions/1/com.apple.posterkit.provider.instance.renderingConfiguration.plist
//       （与 law 原文件字节一致，深景总开关 depthEffectDisabled=False）；
//   (b) Floating .ca 目录改名加 Clownfish_ 前缀，并按本次导出的身份重写 Wallpaper.plist
//       （XML 模板现拼，identifier/name/family 由调用方传入；无 Floating 目录时（如 gyro）跳过本步）。
// 不做 WALLIVE1 加密（加密由 ExportDialog 在拿到本模块产物后做，本模块只产标准 zip），
// 产物保持标准 .tendies（STORE 压缩）。
// 本模块不含任何密钥材料。
import type JSZip from "jszip";
import { IPHONE_SIZE_SUFFIX } from "@/lib/ca/wallpaper-size";

// law 原文件 com.apple.posterkit.provider.instance.renderingConfiguration.plist（282 字节）
const RENDERING_PLIST_B64 =
  "YnBsaXN0MDDUAQIDBAUGFBdZJGFyY2hpdmVyWCRvYmplY3RzVCR0b3BYJHZlcnNpb25fEA9OU0tleWVkQXJjaGl2ZXKjBwgOVSRudWxs0wkKCwwNDVYkY2xhc3NfEBNkZXB0aEVmZmVjdERpc2FibGVkXxAVbW90aW9uRWZmZWN0c0Rpc2FibGVkgAII0g8QERJYJGNsYXNzZXNaJGNsYXNzbmFtZaISE18QHlBSUG9zdGVyUmVuZGVyaW5nQ29uZmlndXJhdGlvblhOU09iamVjdNEVFlRyb290gAESAAGGoAgRGyQpMkRITlVccoqMjZKbpqnK09bb3QAAAAAAAAEBAAAAAAAAABgAAAAAAAAAAAAAAAAAAADi";
// 本次导出的壁纸身份（每次导出由调用方新生成，不写死）。
export interface WallpaperIdentity {
  identifier: number;
  name: string;
  family: string;
}

function b64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

// Wallpaper.plist（深景版，Floating 带 Clownfish_ 前缀）：
// iPhone 和 iPad 都走同一份 XML 模板，identifier/name/family 由调用方按本次导出传入；
// 不再写死 7400/WWDC 2022（写死会导致系统拿内置 WWDC 2022 顶掉自定义图层）。
// .ca 文件名跟导出身份走，不带旧布局痕迹。
// 系统读 XML 清单和二进制清单一样。
// 不写 wantsDeviceMotion：真机能动的分层深景包（哥特/伦敦）清单里没有这个键，
// 分层倾斜深景靠画布分工+Clownfish_ 前缀+renderingConfiguration，
// 这个键只属于单文件陀螺仪清单（dual-size-export 的 gyro 版）。
function buildClownfishWallpaperPlist(sizeSuffix: string, identity: WallpaperIdentity): Uint8Array {
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>appearanceAware</key>
  <false/>
  <key>assets</key>
  <dict>
    <key>lockAndHome</key>
    <dict>
      <key>default</key>
      <dict>
        <key>backgroundAnimationFileName</key>
        <string>${identity.identifier}_${identity.family}_Background-${sizeSuffix}.ca</string>
        <key>floatingAnimationFileNameKey</key>
        <string>Clownfish_${identity.identifier}_${identity.family}_Floating-${sizeSuffix}.ca</string>
        <key>foregroundAnimationFileName</key>
        <string>${identity.identifier}_${identity.family}_Foreground-${sizeSuffix}.ca</string>
        <key>identifier</key>
        <integer>${identity.identifier}</integer>
        <key>name</key>
        <string>${identity.name}</string>
        <key>type</key>
        <string>LayeredAnimation</string>
      </dict>
    </dict>
  </dict>
  <key>family</key>
  <string>${identity.family}</string>
  <key>identifier</key>
  <integer>${identity.identifier}</integer>
  <key>logicalScreenClass</key>
  <string>${sizeSuffix}</string>
  <key>name</key>
  <string>${identity.name}</string>
  <key>version</key>
  <integer>1</integer>
</dict>
</plist>`;
  return new TextEncoder().encode(xml);
}

// 导出前压深景 PNG：全透明处还留着原图颜色时 PNG 特别大（巨人样例中近两层
// 6.5MB，清掉看不见的颜色后约 3.8MB）。重新编码一遍清掉，只在变小时替换；
// 老项目不用重新生成深景，导出时自动压。发行标记在调用方于本步之后再打。
export async function compressDepthPngs(zip: JSZip): Promise<void> {
  for (const path of Object.keys(zip.files)) {
    const entry = zip.files[path];
    const base = path.split("/").pop() || "";
    if (entry.dir || !/^depth-.+-\d+\.png$/i.test(base)) continue;
    try {
      const data = await entry.async("uint8array");
      const bmp = await createImageBitmap(new Blob([data as BlobPart], { type: "image/png" }));
      const canvas = document.createElement("canvas");
      canvas.width = bmp.width; canvas.height = bmp.height;
      const ctx = canvas.getContext("2d")!;
      ctx.drawImage(bmp, 0, 0);
      const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
      for (let i = 0; i < img.data.length; i += 4) {
        if (img.data[i + 3] === 0) { img.data[i] = 0; img.data[i + 1] = 0; img.data[i + 2] = 0; }
      }
      ctx.putImageData(img, 0, 0);
      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
      if (blob && blob.size < data.length) {
        zip.file(path, new Uint8Array(await blob.arrayBuffer()));
      }
    } catch { /* 压不了就原样导出，不挡导出 */ }
  }
}

// 导出变换：标准 .tendies zip → 带深景两件套的标准 .tendies（DEFLATE 压缩，不加密）
// sizeSuffix 不传时默认 iPhone（老行为）；iPad 画布导出时由 ExportDialog 传入。
// identity 为本次导出的唯一身份（调用方新生成），写进 Wallpaper.plist。
// 双尺寸导出时包里有两个 .wallpaper 文件夹：两个 Floating 都改 Clownfish_ 前缀，
// 两份 Wallpaper.plist 各按自己文件夹里的后缀重写；单套时跟原来一样只处理一份。
export async function buildDepthTendiesBlob(
  zip: JSZip,
  sizeSuffix: string = IPHONE_SIZE_SUFFIX,
  identity: WallpaperIdentity,
): Promise<Blob> {
  let versionsDir: string | null = null;
  const floatingDirs: string[] = [];
  const wallpaperPlistPaths: string[] = [];
  for (const path of Object.keys(zip.files)) {
    if (zip.files[path].dir) continue;
    if (!versionsDir) {
      const m = path.match(/^(descriptors\/[^/]+\/versions\/[^/]+)\//);
      if (m) versionsDir = m[1];
    }
    const fm = path.match(/^(.*\/[^/]*_Floating-[^/]*\.ca)\//);
    if (fm && !floatingDirs.includes(fm[1])) floatingDirs.push(fm[1]);
    if (path.endsWith("/Wallpaper.plist")) wallpaperPlistPaths.push(path);
  }
  if (!versionsDir) throw new Error("depth export: descriptor structure not found in tendies zip");

  // (a) 渲染配置开关（与 law 原文件字节一致）：只给分层结构。
  // 单文件陀螺仪（versions/0、wallpaper.ca，照蜘蛛侠）没有 Floating 目录，
  // 也不带这个文件，倾斜靠清单 wantsDeviceMotion + style 视差表。
  if (floatingDirs.length > 0) {
    zip.file(
      `${versionsDir}/com.apple.posterkit.provider.instance.renderingConfiguration.plist`,
      b64ToBytes(RENDERING_PLIST_B64),
    );
  }

  // (b) 每个 Floating 改 Clownfish_ 前缀 + 每份 Wallpaper.plist 按自己文件夹的后缀重写
  //       （XML 模板现拼，identifier/name/family 由调用方传入；仅非 gyro 结构有 Floating 时做）
  // 注意：JSZip 的 file() 会为中间目录建显式目录条目，改名时须连旧目录条目一起删，
  // 否则生成包里会残留空的旧 Floating 目录条目。
  for (const floatingDir of floatingDirs) {
    const dirName = floatingDir.split("/").pop() as string;
    const newDir = floatingDir.slice(0, floatingDir.length - dirName.length) + "Clownfish_" + dirName;
    const moves: Array<{ oldPath: string; data: Uint8Array }> = [];
    const staleDirs: string[] = [];
    for (const path of Object.keys(zip.files)) {
      if (path === floatingDir || path.startsWith(floatingDir + "/")) {
        if (zip.files[path].dir) {
          staleDirs.push(path);
          continue;
        }
        moves.push({ oldPath: path, data: await zip.files[path].async("uint8array") });
      }
    }
    for (const d of staleDirs) zip.remove(d);
    for (const mv of moves) {
      zip.remove(mv.oldPath);
      zip.file(mv.oldPath.replace(floatingDir, newDir), mv.data);
    }
  }
  for (const wallpaperPlistPath of wallpaperPlistPaths) {
    // 只有带 Floating 的结构（非陀螺仪）才重写清单：陀螺仪的清单调用方已经写好了，
    // 这里重写会把它指到不存在的 Background/Floating 文件上。
    if (floatingDirs.length === 0) break;
    // 后缀从清单所在文件夹的名字里取（…-820w-1180h@2x~ipad.wallpaper），取不到就用调用方传的。
    const sm = wallpaperPlistPath.match(/-([^/]+)\.wallpaper\//);
    zip.file(wallpaperPlistPath, buildClownfishWallpaperPlist(sm ? sm[1] : sizeSuffix, identity));
  }

  // DEFLATE 打包（能动包就是这种压缩），不加密；STORE 会让包白大一截。
  const plain = await zip.generateAsync({ type: "uint8array", compression: "DEFLATE", compressionOptions: { level: 6 } });
  return new Blob([plain as BlobPart], { type: "application/octet-stream" });
}
