# 壁纸坊（TendiesEditor）

壁纸坊是一款在手机和平板上直接做动态壁纸的编辑器：一张图进来，在编辑器里分图层、排状态、加动画和特效，预览对了再导出成 `.tendies` 壁纸包。它的重点不是套模板，而是把锁屏、解锁、桌面这些状态一张张排好，让壁纸在装机之后动得对、位置对、时钟遮挡对。

## 现在的版本

- **公开版：V1.1.9 / build 87**，下载页和更新配置已同步到这一版，主链、备用链、旧文件名都核过是新包。
- 这一版修无陀螺仪包导入误显示深景、版本牌只留主页（编辑器/预览不挡检查器底部）、设备切换改图标不要字、同版本不提示更新；修导出往返丢前景雪层和云回弹动画，恢复原样直通导出（导入留底原包，默认直通打标、场景一字不动，可切编辑导出）。
- 这一版界面照紧凑密度改版：顶栏和左右面板磨砂虚化透四色渐变（深蓝、暗紫、橙黄、暗绿压沉），设置去掉键盘快捷键、面板尺寸可调宽窄并记住，版本号沉底不挡按键，按钮跟手；含涂抹界面放大、图放左侧按钮一列在右。
- 运行环境：系统 16.0 以上（以安装包声明为准）。

## 编辑器长什么样

![壁纸坊编辑器横屏界面：左侧图层与状态栏，中间画布，右侧涂抹按钮一列](docs/images/壁纸坊-编辑器横屏.png)

*图：横屏编辑界面。左边是图层和状态，中间是画布预览，右边一列是深景涂抹按钮，图尽量大、按钮不抢画布。*

编辑器分三块：左边图层/状态栏，中间画布，右边检查器。顶栏有项目名、撤销/重做、当前画布尺寸、设备切换、预览和导出。横屏时涂抹页贴在图层栏右边向检查器方向展开，检查器原位不动；竖屏时涂抹页全屏。界面整体是深蓝、暗紫、橙黄、暗绿四色渐变，深色模式下按钮是实底小圆角，不再是胶囊玻璃。

## 图层和状态

- **图层**：根图层下可以加图片图层、视频图层、文字图层、渐变图层、基础图层和变换图层；图层能改名、隐藏、置顶/置底、删除，检查器里调位置、尺寸、旋转、透明度、不透明度、饱和度、背景颜色和混合方式（正常、正片叠底、滤色、叠加、变暗、变亮、颜色加深、颜色减淡、差值、排除、色相、明度等）。
- **状态**：一张壁纸按基础状态、锁屏、解锁、休眠几个状态分别排版，状态之间切换时图层怎么动、停在哪，都在编辑器里定好；状态栏能查看全部状态。
- **对齐和几何**：靠左/靠右对齐、居中显示、翻转几何、拖动控制点缩放，画布尺寸可以切换（手机、平板、横屏、竖屏），尺寸切换走检查器左边的竖列。

## 深景：一键生成，再手动指定

深景是壁纸坊的主打功能。一张平面图一键生成深景，自动把画面切成背景、中景、近景，装机后倾斜手机，几层跟着陀螺仪错开动，人物能盖住时钟、背景退到时钟后面。

自动切得不合心意时，不用整张重切：点「深景」→「涂抹指定」，手动指定哪块去哪层。

![壁纸坊深景涂抹竖屏界面：只显示图片上半部分，真机比例时钟压在图上](docs/images/壁纸坊-涂抹竖屏.png)

*图：竖屏涂抹界面。只显示整张图的上边一半，日期和时钟按真机比例压在图上，涂哪块盖不盖时钟一眼对得上。*

- **涂抹 / 划线圈选 / 橡皮**三种工具，画笔大小和边缘虚化都能调，撤销、清空随时来。
- **蓝色涂的是「时钟后」**（中景），**绿色涂的是「盖时钟」**（近景）；没涂的地方照旧自动切，只挪涂的那块，整体不重切。
- 涂抹页只露图片上半截，时钟按真机比例对位，涂的位置和装机看到的位置对齐。
- 涂抹页左边有一条跟图层栏融合的箭头，点一下整页缩回去露出画布，再点展开回来，笔迹和滑杆设置都保留。
- 前景位置可以设靠上、居中、靠下，默认靠上盖时钟。
- 陀螺仪可以在编辑器里打开预览倾斜效果，位置放在检查器那边，不遮画布。

## 动画和特效

- **浮动 / 漂浮**：静止浮动分上下、左右，速度可调；浮动画布里可以多选图片图层，分别指定锁屏那张和解锁那张。
- **跳跃、变形**：图层在状态切换时跳跃、变形，变形有几何参数可调。
- **特效**：粒子、碎片、水珠、雨夜等特效可以叠加到图层上，数量、角度、加速度、范围可调；特效能保存和恢复。
- **时间轴**：动画时长、循环、自动倒放、帧/秒，时间轴可以显示/隐藏，播放、暂停、重新开始都在编辑器里。

## 导入、导出和预览

- **导入**：图片、视频、已有的 `.tendies` 壁纸包都能导入，也支持从链接导入；导入后点任意一张就能看它的锁屏效果。
- **导出**：导出 `.tendies` 壁纸包，导出前有预览确认；预览视频可以录制并保存，方便先看效果再装机。
- **预览**：网页预览和真机预览两种，画布上直接看锁屏时钟遮挡和倾斜运动；预览与导出共用同一套位置和缩放数值，预览里人物多大、在哪，装机后就是多大、在哪。
- **项目**：项目列表管理、重命名、删除，保存状态有提示（已保存到本机、已保存到云端等）；壁纸列表可以网格或列表显示。

## 一句话总结

壁纸坊做的事，是把「一张图」变成「一套在锁屏、解锁、桌面都排好、会动、能盖时钟的壁纸」，从分层、深景、动画到导出 `.tendies`，都在一个编辑器里完成。

---

# 壁纸坊 V1.1.8（build 85）

源码已同步到已发布版 V1.1.8/build 85：`caplayground-src/apps/web` 为网页真源码，`web-patch/` 为该版包内实际加载的编译网页，`TendiesEditor/Info.plist` 版本 1.1.8/85，版本牌读 Info.plist 显示 V1.1.8 (85)。含一键深景、涂抹/划线指定区域、紧凑磨砂四色渐变界面、面板调宽、陀螺仪与导出/预览修复。

---

# 兼容版说明（本目录为变体，原工程 ~/workspace/ipad-editor-app/ 不动）

本变体只为排除全能签在 iPad 上“签名成功、安装没反应”的常见装机卡点，不改编辑器功能、不改 WebView 逻辑、不改 index.html 内容。

与原工程不同的地方只有：
- Bundle ID：com.tendies.editor → com.zyl.tendieseditor
- App 显示名：中文“交互壁纸编辑器” → 英文 TendiesEditor（中文过不了就换英文）
- Info.plist 显式补齐 MinimumOSVersion 16.0、UIDeviceFamily [2]、UIRequiredDeviceCapabilities [arm64]
- AppIcon.appiconset 补了一个 1024x1024 纯色占位图（AppIcon-1024.png），未用用户角色图
- 其余全部不变：仅 iPad、横屏优先、全屏 WKWebView、最低 iPadOS 16、相册权限文案保留中文、工作流沿用原版

未验证：本机无 Xcode，未编过；最终验证靠 GitHub Actions 构建日志和用户在 iPad 上用全能签实测（签名成功后安装、点图标、信任证书三步）。

---

# 交互壁纸编辑器（iPad 版）

所有用户看得见的文案都用中文；代码里的英文标识符、文件名、路径不改。
App 显示名：**交互壁纸编辑器**（`Info.plist` 里 `CFBundleDisplayName`）。

这不是空壳：装好后在 iPad 上能完整走通——选图 → 编辑 → 导出 .tendies → 分享出去用 壁纸匣等安装工具 装锁屏。

## 完整使用流程（真机上就是这条线）

1. **选图**：编辑器里点选图，iPad 弹出系统相册选图框，选背景图和前景图。
   前提是 `Info.plist` 里有相册权限说明（已加，全中文，见下面）。
2. **编辑**：横屏三栏编辑——左边图层、中间画布、右边检查器。
   背景和前景都能在画布里拖动、双指捏合缩放，另有大小、左右、上下、旋转、透明度滑杆；
   锁屏 / 解锁 / 睡眠三态可预览切换，循环动画、文字、渐变、形状、液态玻璃、粒子、陀螺仪视差都在。
3. **导出**：点“导出 .tendies”，网页内原有导出逻辑原样跑（JSZip 在本地打包，见下面），
   生成 .tendies 后由原生层接管下载，不会悄悄失败。
4. **分享装机**：导出完成后自动弹出系统分享单，可存到“文件”、隔空投送，
   或直接用 壁纸匣等安装工具 打开，装到 iPhone / iPad 锁屏。
   装好后重点看：解锁上移、三态透明度、循环动画、视差层级（人物要在锁屏时钟前面）。

## 关键参数

- App 名：`TendiesEditor`，显示名：交互壁纸编辑器
- Bundle ID：`com.tendies.editor`（占位，用户重签时会改）
- 只支持 iPad：工程里 `TARGETED_DEVICE_FAMILY = 2`，`Info.plist` 里 `UIRequiresFullScreen = true`
  （不开分屏 / Slide Over，保证三栏布局不被压窄）
- 方向：横屏优先，也允许竖屏；UI 按横屏三栏设计
- 最低系统：iPadOS 16.0
- Swift 5.0，入口是 SwiftUI（不用 AppDelegate / SceneDelegate），全屏 WKWebView 见 `WebView.swift`

## 1. 相册权限（已改）

`TendiesEditor/Info.plist` 已加，全中文文案：

- `NSPhotoLibraryUsageDescription`：需要访问相册，以便你在编辑器里选择背景图和前景图，制作交互壁纸。
- `NSPhotoLibraryAddUsageDescription`：需要保存到相册，以便把做好的壁纸图片或导出的文件保存到你的相册里。

网页里的 `<input type="file" accept="image/*">` 由 WKWebView 原生接管，
iPad 上弹出的是系统相册选图框，不是网页里自己弹的框，这样才能拿到相册原图。
不要把选图改成自定义 JS 弹框。

## 2. 导出下载接管（已改，不是假按钮）

WKWebView 默认不支持 blob 下载，不处理就会悄悄失败。
`TendiesEditor/WebView.swift` 里已用 `WKNavigationDelegate` + `WKDownloadDelegate` 接管：

- 未知 MIME 类型（.tendies / zip / blob 下载）走 `.download`，不是直接打开；
- 响应变成下载后由 `WKDownloadDelegate` 决定目标：系统临时目录 + 建议文件名（就是 xxx.tendies）；
- 下载完成弹系统分享单（`UIActivityViewController`），iPad 上按 popover 方式弹出，
  已给 `sourceView` / `sourceRect`，不会因此闪退；
- 下载失败弹中文提示“导出失败，请再点一次导出 .tendies”，不悄悄失败。

网页内原有导出逻辑（JSZip 打包、生成 blob、触发下载）原样保留，
原生层只是把浏览器做不了的下载和分享那一步补上。

## 3. 离线 JSZip（已改，没有 CDN 兜底）

JSZip 已从 CDN 换成本地文件，断网也能导出：

- 本地文件：`TendiesEditor/jszip.min.js`（v3.10.1，97,630 字节，文件头可核对版本号）
- `TendiesEditor/index.html` 里第 10 行已改成 `<script src="./jszip.min.js"></script>`，
  全文已查过，没有再引用 cdnjs 或其他 CDN 地址，也没有 CDN 兜底；
  剩下两个 `http://www.apple.com/CoreAnimation/1.0` 只是生成 CAML 里的 XML 命名空间字符串，不是联网加载。
- `project.pbxproj` 里已给它加了 `PBXFileReference` + `PBXBuildFile`，
  并放进了 `Resources` 构建阶段，和 `index.html` 同一级，打包时会进 Bundle，
  WebView 用 `loadFileURL` 的读权限（Bundle 目录）能读到。

## 4. 最终版 HTML 占位说明（重要：现在这个不是最终版）

目前 `TendiesEditor/index.html` 还是 **v8 副本**，不是最终版。
网页版全中文复刻版（按 CAPlayground 截图做的那版）还在解决导出资源问题，
等它解决完，替换路径就是只换下面这一个文件：

```
TendiesEditor/index.html
```

要求：文件名必须还是 `index.html`，放在 `TendiesEditor/` 目录里。
文件名和目录不变时，`project.pbxproj` 不用改，推上去重新编译即是最终 IPA。
**不要把 v8 说成最终版**——v8 只是先用来验证工程能编通的占位。

换最终版时顺带核对两件事：最终版 HTML 里也不能再引 CDN（JSZip 已本地化，
最终版如果又引了 CDN，要同样换成本地 `./jszip.min.js` 再编）；最终版的导出
文件名和 blob 下载逻辑不变，原生下载接管不用改。

## 5. iPad 适配（已落实）

- 只支持 iPad、横屏三栏优先、全屏 WKWebView（见关键参数）。
- 画布拖动、双指捏合由网页内 pointer 事件处理，WKWebView 的滚动视图不拦截画布手势；
  右侧检查器自身的滚动仍正常。`scrollView.bounces` 已关，避免回弹干扰拖动。
- 键盘：网页里的文字输入框由 WKWebView 原生键盘处理，不需要 App 另外写键盘逻辑。
- 所有用户看得见的文案用中文：App 显示名、权限说明、导出失败提示、分享单都是中文；
  代码标识符、文件名、路径保持英文。

## 编译（GitHub Actions 的 Mac 机，未签名）

1. 在用户 GitHub 账号下新建一个仓库，把本目录全部文件推上去（包括 `.github/workflows/build-ipa.yml`）；
2. 在仓库的 Actions 里跑“编译未签名 IPA”（推到 main 也会自动跑）；
3. 跑完在 Artifacts 里下载 `TendiesEditor-unsigned-ipa`，得到 `TendiesEditor-unsigned.ipa`；
4. 用户自己用 AltStore / SideStore / 其他签名方式签名安装到 iPad 上。

本地编译命令（有 Mac / Xcode 时，和 Actions 里同一条）：

```sh
xcodebuild -project TendiesEditor.xcodeproj -scheme TendiesEditor \
  -configuration Release -destination 'generic/platform=iOS' \
  -derivedDataPath build \
  CODE_SIGNING_ALLOWED=NO CODE_SIGNING_REQUIRED=NO CODE_SIGN_IDENTITY=""
```

## 未验证的事项（明说，不要说成已验证能用）

- 本机是 Linux，没有 Xcode，**没有本地验证过这个工程能编过**。
  最终验证靠 GitHub Actions 第一次构建的日志：如果报 `project.pbxproj` 引用错、
  Swift 语法错或 scheme 找不到，按日志里那一行改。
  尤其注意：`WKDownloadDelegate` 的下载接管、`UIActivityViewController` 的 iPad popover、
  系统相册选图框这三处，只有真机能最终验证，静态自查只能保证引用和语法层面没错。
- AppIcon 目前是空占位（`AppIcon.appiconset/Contents.json` 里没有图片），
  编译能过，但装机后图标是默认占位；要正式图标再补 1024×1024 的图进该目录。
- 没有 LaunchScreen：启动时会短暂黑屏再出 WebView，不影响使用，如需正式启动页再补。
- 真机验证清单（用户装机后逐项测，缺一不可才算真正能用）：
  1. 选图：能打开系统相册，背景图和前景图都能选进画布；
  2. 编辑：拖动、双指捏合、滑杆、三态切换、动画预览都跟手；
  3. 导出分享：点导出能弹出分享单，.tendies 能存到“文件”或隔空投送；
  4. 装机：用 壁纸匣等安装工具 装锁屏后，解锁上移、三态透明度、循环动画、视差层级都正常。


## 原生消息桥 tendiesExport（App 侧已注册，网页侧需真机对齐）

- WebView.swift 在 loadFileURL 之前用 `config.userContentController.add(coordinator, name: "tendiesExport")` 注册了桥，网页侧导出后可分块发 base64 的 .tendies 数据，App 侧按 index 排序、去重、连续性检查、zip 头（PK\x03\x04）校验后存临时目录并弹系统分享单。
- 假设的字段约定（未与网页侧最新版核对，需真机对齐）：字典 body，type 为 start/chunk/end/error/complete，id/exportId、index、total、isLast/last、filename、data/chunk/base64；start 丢弃旧传输，error 弹中文提示，缺块/解码失败/非 zip 头均报错不分享。
- 旧的 WKDownloadDelegate 下载拦截保留，两种导出路径都要能走；分享完成后删临时文件。
- 本机无 Xcode，未在真机验证桥接与 壁纸匣等安装工具 导入。

## iPad Tendies import (PosterKit CAML)

The editor now includes an **导入 .tendies** action in the top bar. It reads the selected package with the File API and the bundled local JSZip build; it does not use OPFS or IndexedDB for import or first preview. The importer scans `*.ca/main.caml`, resolves each `CGImage src` relative to its `.ca` directory, and applies `LKStateSetValue` overrides for Locked / Unlock / Sleep before drawing image-bearing CALayers into the phone preview. The three PosterKit groups are layered independently (Background, Floating, Foreground), so the Floating group can sit above the preview clock.

The preview reproduces common image-layer geometry, opacity, z-order, state overrides, and simple `position.y` keyframe loops. It is a web preview of PosterKit content, not Apple's Core Animation runtime: unsupported CAML nodes, filters, blend modes, 3D transforms, emitters, and some timing/state-transition semantics may not match iOS exactly. Original package data is not modified by import. Large packages are capped to protect iPad memory (250 MB compressed / 350 MB extracted image resources).


