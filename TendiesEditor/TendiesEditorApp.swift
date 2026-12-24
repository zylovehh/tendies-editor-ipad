import SwiftUI
import UIKit

// App 入口：整个界面就是一个全屏 WKWebView，见 WebView.swift。
// 之前用 GeometryReader + .frame(geo) 会在启动时按竖屏尺寸定住，导致横屏后右侧留黑条。
// 现在直接让 WebView 铺满窗口并忽略安全区，尺寸由系统窗口决定，不再用启动时的 UIScreen 尺寸。

// 分享进来的 .tendies 文件：用户在“文件”或别处分享 .tendies 到壁纸坊时，
// 系统经 onOpenURL 把文件 URL 交给 App；这里读出数据交给 WebView，
// 由 WebView 转给网页里的 __nativeImportTendies 导入成新项目。
// 只接受 .tendies（zip 或 WALLIVE1 加密包都行，网页侧 unpackTendies 会处理）。
final class IncomingFileStore: ObservableObject {
    struct PendingImport {
        let data: Data
        let filename: String
    }
    @Published var pending: PendingImport?

    func handleIncomingURL(_ url: URL) {
        guard url.pathExtension.lowercased() == "tendies" else { return }
        // 分享进来的文件有两种：原地打开（安全范围，要 startAccessing 才读得到）
        // 和系统拷进沙盒 Inbox 的副本（不是安全范围，startAccessing 回 false
        // 但文件照样能读）。以前 startAccessing 回 false 就直接 return，
        // Inbox 副本那条路分享进来被静默丢掉，App 打开了却什么都不显示。
        // 现在两种都试着读，读不到才放弃。
        let accessed = url.startAccessingSecurityScopedResource()
        defer { if accessed { url.stopAccessingSecurityScopedResource() } }
        guard let data = try? Data(contentsOf: url), !data.isEmpty else { return }
        let filename = url.lastPathComponent.isEmpty ? "wallpaper.tendies" : url.lastPathComponent
        // 主线程改 @Published，避免后台线程改 UI 状态。
        DispatchQueue.main.async { [weak self] in
            self?.pending = PendingImport(data: data, filename: filename)
        }
    }
}

@main
struct TendiesEditorApp: App {
    @StateObject private var incomingFile = IncomingFileStore()
    // 检查更新：启动自动查和网页设置页手动查共用同一个 store（见 WebView.swift 的 tendiesUpdate 桥）。
    @StateObject private var updateStore = UpdateCheckStore()
    // 版本牌只留主页（哥哥 2026-12-24 定）：原生浮层按网页当前页面显隐，
    // 进编辑器/预览就收起，回主页再出现。页面由 WebView 观察 URL 回报。
    @State private var showVersionPlate = true
    @Environment(\.scenePhase) private var scenePhase

    var body: some Scene {
        WindowGroup {
            WebView(incomingFile: incomingFile, updateStore: updateStore, onHomePageChange: { isHome in
                    if showVersionPlate != isHome { showVersionPlate = isHome }
                })
                .ignoresSafeArea(.all, edges: .all)
                .onOpenURL { url in
                    incomingFile.handleIncomingURL(url)
                }
                .task {
                    // 打开 App 就拉 version.json 比一次，有新版弹提示框。
                    // 没连上不打扰，只记下来，回前台再试一次。
                    _ = await updateStore.check()
                }
                .onChange(of: scenePhase) { newPhase in
                    // 上次查更新没连上才重试：弹过提示框的不再打扰。
                    guard newPhase == .active, updateStore.lastCheckFailed else { return }
                    Task { _ = await updateStore.check() }
                }
                .overlay {
                    if let remote = updateStore.remote {
                        CenteredUpdatePopup(remote: remote) {
                            updateStore.remote = nil
                        }
                    }
                }
                // 原生版本牌：不依赖网页，右下角小胶囊（和原来网页注入的角标
                // 同位置同大小，不多挡画面）。装的是哪一版、覆盖装有没有
                // 真替换，一眼分清；网页跑旧缓存时牌子仍是新版的号。
                .overlay(alignment: .bottomTrailing) {
                    if showVersionPlate {
                    Text("壁纸坊 \(UpdateChecker.localTag) (\(UpdateChecker.localBuild))")
                        .font(.system(size: 11))
                        .foregroundStyle(.white)
                        .padding(.horizontal, 8)
                        .padding(.vertical, 3)
                        .background(Color.black.opacity(0.55), in: Capsule())
                        .padding(.trailing, 10)
                        .padding(.bottom, 10)
                        .allowsHitTesting(false)
                    }
                }
                // 小屏开大字体时外层原生界面（更新弹窗、版本牌）不被撑爆：
                // 字号封顶，和壁纸匣/令牌助手/查看器一致。网页编辑界面不受影响。
                .dynamicTypeSize(.small ... .large)
        }
    }
}

// ---- 检查更新（照壁纸匣的做法：三态结果 + 居中弹窗 + 直下 IPA 再分享） ----
// 原 UpdateChecker.swift 并进来：新文件不进工程会编不到。
/// 查更新的结果：有新版 / 已是最新 / 没连上（几条线路都拉不到 version.json）。
enum UpdateCheckResult {
    case available(RemoteVersion)
    case upToDate
    case failed
}

/// 远端 version.json 的结构（放在下载页 docs/version.json 里）。
/// 顶层是壁纸匣那份，各 App 的号分节放：viewer / installer / editor。
/// 提示框要的就四个值：版本号、数字、下载页地址、安装包直链（editor.ipa，可选）。
struct RemoteVersion: Decodable {
    let tag: String
    let number: Double
    let url: String
    /// 未签名 IPA 直链（version.json 里 editor.ipa）；没有就不出直下按钮，改出“去下载页”。
    let ipa: String?
}

/// version.json 整份的结构，只取 editor 这一节和顶层的 url。
private struct VersionFile: Decodable {
    struct Section: Decodable {
        let tag: String
        let number: Double
        let ipa: String?
    }
    let editor: Section?
    let url: String?
    /// 镜像列表（服务器配置，挂了改 version.json 就行不用发新版）。
    let mirrors: MirrorList?
    struct MirrorList: Decodable {
        let proxy: [String]?
        let cdn: [String]?
    }
}

/// 镜像列表配置：优先服务器 version.json 的 mirrors，拉不到用内置兜底。
/// proxy：前缀 + raw 直链；cdn：前缀 + 用户/仓库@分支/路径。
enum MirrorConfig {
    static let fallbackProxy = ["https://gh-proxy.com/", "https://ghproxy.net/"]
    static let fallbackCDN = ["https://cdn.jsdmirror.com/gh/", "https://fastly.jsdelivr.net/gh/",
                              "https://gcore.jsdelivr.net/gh/", "https://cdn.jsdelivr.net/gh/"]
    static var proxy: [String] {
        let saved = UserDefaults.standard.stringArray(forKey: "editor-mirror-proxy") ?? []
        return saved.isEmpty ? fallbackProxy : saved
    }
    static var cdn: [String] {
        let saved = UserDefaults.standard.stringArray(forKey: "editor-mirror-cdn") ?? []
        return saved.isEmpty ? fallbackCDN : saved
    }
    static func save(proxy: [String]?, cdn: [String]?) {
        if let proxy, !proxy.isEmpty, proxy.allSatisfy({ $0.hasPrefix("https://") }) {
            UserDefaults.standard.set(proxy, forKey: "editor-mirror-proxy")
        }
        if let cdn, !cdn.isEmpty, cdn.allSatisfy({ $0.hasPrefix("https://") }) {
            UserDefaults.standard.set(cdn, forKey: "editor-mirror-cdn")
        }
    }
    /// 下载前自动测速：并发拉一小段计时，快的先下，挂的排最后自动跳过。
    static func fastestFirst(_ addresses: [String]) async -> [String] {
        guard addresses.count > 1 else { return addresses }
        let scored = await withTaskGroup(of: (String, TimeInterval).self) { group in
            for address in addresses {
                group.addTask {
                    guard let url = URL(string: address) else { return (address, .infinity) }
                    var request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData)
                    request.timeoutInterval = 5
                    request.setValue("bytes=0-65535", forHTTPHeaderField: "Range")
                    let start = Date()
                    if let (data, response) = try? await URLSession.shared.data(for: request),
                       let code = (response as? HTTPURLResponse)?.statusCode,
                       code == 200 || code == 206, !data.isEmpty {
                        return (address, Date().timeIntervalSince(start))
                    }
                    return (address, .infinity)
                }
            }
            var out: [(String, TimeInterval)] = []
            for await item in group { out.append(item) }
            return out
        }
        return scored.sorted { $0.1 < $1.1 }.map(\.0)
    }
    /// 一个包地址展开成全部镜像地址逐条试（认代理前缀、cdn、raw 三种写法）。
    static func expand(_ address: String) -> [String] {
        var raw = address
        for prefix in proxy + fallbackProxy + ["https://ghfast.top/"] where raw.hasPrefix(prefix) {
            raw = String(raw.dropFirst(prefix.count)); break
        }
        var slugBranchPath: (String, String, String)?
        for host in cdn + fallbackCDN where address.hasPrefix(host) {
            let rest = String(address.dropFirst(host.count))
            if let at = rest.firstIndex(of: "@"),
               let slash = rest[rest.index(after: at)...].firstIndex(of: "/") {
                slugBranchPath = (String(rest[..<at]),
                                  String(rest[rest.index(after: at)..<slash]),
                                  String(rest[rest.index(after: slash)...]))
            }
            break
        }
        if slugBranchPath == nil, raw.hasPrefix("https://raw.githubusercontent.com/") {
            let parts = String(raw.dropFirst("https://raw.githubusercontent.com/".count))
                .split(separator: "/", omittingEmptySubsequences: false)
            if parts.count >= 4 {
                slugBranchPath = ("\(parts[0])/\(parts[1])", String(parts[2]),
                                  parts[3...].joined(separator: "/"))
                raw = "https://raw.githubusercontent.com/\(parts[0])/\(parts[1])/\(parts[2])/\(parts[3...].joined(separator: "/"))"
            }
        }
        guard let (slug, branch, path) = slugBranchPath else { return [address] }
        var out = proxy.map { "\($0)\(raw)" } + cdn.map { "\($0)\(slug)@\(branch)/\(path)" } + [raw]
        if !out.contains(address) { out.insert(address, at: 0) }
        var seen = Set<String>()
        return out.filter { seen.insert($0).inserted }
    }
}

enum UpdateChecker {
    /// 本版的对外版本号（下载页/version.json 里 editor 那节的号）。
    /// 版本号换 V1.1.0 起新纪元：localNumber 是单独递增的比大小编码（1.124），
    /// 不能按 V1.1.0 写 1.10，不然比旧版 1.1216 小、旧版查不出新版。以后每版 +0.001。
    /// 版本牌直接读包内 Info.plist（CFBundleShortVersionString），不写死：
    /// 写死时改了 Info.plist 忘了改这里，牌子就会显示旧号。读不到才用兜底号。
    static var localTag: String {
        if let v = Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String, !v.isEmpty {
            return "V" + v
        }
        return "V1.1.9"
    }
    /// build 号同样读 Info.plist（CFBundleVersion），版本牌带上它，
    /// 同版本号重编的包也能一眼分清装的是哪一编。
    static var localBuild: String {
        (Bundle.main.infoDictionary?["CFBundleVersion"] as? String) ?? "0"
    }
    static let localNumber = 1.132

    /// 下载页上的 version.json 地址。
    static let versionURL = URL(string: "https://zylovehh.github.io/win97/version.json")!
    /// 点“去下载”跳去的下载页。
    static let downloadPageURL = URL(string: "https://zylovehh.github.io/win97/")!
    /// version.json 的两个地址都拉同一份：下载页直链在前、原站直链在后，一条通了就行。
    static var versionURLs: [String] {
        ["https://zylovehh.github.io/win97/version.json"]
            + MirrorConfig.expand("https://raw.githubusercontent.com/zylovehh/win97/main/docs/version.json")
    }

    /// 版本号转整数码：1.120→1120。Double 直接比会出浮点误差，先 round 再比整数码就没这个毛病。
    static func versionCode(_ number: Double) -> Int { Int(round(number * 1000)) }

    /// 版本号语义比较："V1.1.9" > "V1.1.8" 才算新；相等或更旧都不算。
    /// 解析不了的号按不新处理，宁可不弹也不误弹同版本更新。
    static func isNewerTag(_ remote: String, than local: String) -> Bool {
        func parts(_ tag: String) -> [Int]? {
            let body = tag.hasPrefix("V") || tag.hasPrefix("v") ? String(tag.dropFirst()) : tag
            let nums = body.split(separator: ".").map { Int($0) }
            return nums.contains(nil) || nums.isEmpty ? nil : nums.compactMap { $0 }
        }
        guard let r = parts(remote), let l = parts(local) else { return false }
        for i in 0..<max(r.count, l.count) {
            let rv = i < r.count ? r[i] : 0
            let lv = i < l.count ? l[i] : 0
            if rv != lv { return rv > lv }
        }
        return false
    }

    /// 拉 version.json，比版本号。几条线路都拉不到就报 failed（调用方决定要不要提示）。
    /// 每条线路 15 秒超时 + 时间戳破缓存（不然 CDN 缓存的旧 version.json 会让新版查不出来）。
    static func checkForUpdate() async -> UpdateCheckResult {
        for urlString in versionURLs {
            guard var components = URLComponents(string: urlString) else { continue }
            components.queryItems = [URLQueryItem(name: "ts", value: String(Int(Date().timeIntervalSince1970)))]
            guard let url = components.url else { continue }
            do {
                var request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData)
                request.timeoutInterval = 15
                let (data, _) = try await URLSession.shared.data(for: request)
                let file = try JSONDecoder().decode(VersionFile.self, from: data)
                MirrorConfig.save(proxy: file.mirrors?.proxy, cdn: file.mirrors?.cdn)
                guard let section = file.editor else { return .upToDate }
                // 同版本不提示更新（2026-12-24 哥哥截图：当前 V1.1.8、最新
                // V1.1.8 还弹保存安装包）。根子是旧壳 localNumber 没跟上
                // version.json，单比 number 会误判；现在版本号语义比较和
                // number 两个都大于本版才算有新版，任一不大于就是已是最新。
                if isNewerTag(section.tag, than: localTag)
                    && versionCode(section.number) > versionCode(localNumber) {
                    return .available(RemoteVersion(tag: section.tag, number: section.number, url: file.url ?? downloadPageURL.absoluteString, ipa: section.ipa))
                }
                return .upToDate
            } catch {
                continue
            }
        }
        return .failed
    }
}

/// 检查更新的状态：App 启动自动查和网页设置页手动查共用。
/// 有新版时 remote 有值，App 上层的居中弹窗就弹出来；没新版 / 没连上时 remote 是 nil。
@MainActor
final class UpdateCheckStore: ObservableObject {
    @Published var remote: RemoteVersion?
    /// 上次查更新没连上时记下来，回前台再试一次（只在失败后重试，弹过提示框的不再打扰）。
    private(set) var lastCheckFailed = false

    /// 查一次：有新版就把 remote 挂上（弹窗跟着弹），回传三态结果给调用方。
    /// 没连上时不弹东西、不谎报“已经是最新版了”，只记 flag。
    @discardableResult
    func check() async -> UpdateCheckResult {
        switch await UpdateChecker.checkForUpdate() {
        case .available(let remote):
            self.remote = remote
            lastCheckFailed = false
            return .available(remote)
        case .upToDate:
            lastCheckFailed = false
            return .upToDate
        case .failed:
            lastCheckFailed = true
            return .failed
        }
    }
}

/// 检查更新弹窗（照壁纸匣的居中弹窗）：当前/最新两行卡片 + 下载按钮，
/// 像系统弹窗那样居中显示（不是从底部滑上来的 sheet）。
/// 有安装包直链（version.json 里 editor.ipa）就直接把未签名 IPA 下到手机里、再弹分享去签名工具装；
/// 没有就出“去下载页”，跳下载页拿新包。
struct CenteredUpdatePopup: View {
    let remote: RemoteVersion
    let onClose: () -> Void

    var body: some View {
        ZStack {
            Color.black.opacity(0.5)
                .ignoresSafeArea()
                .onTapGesture { onClose() }
            EditorUpdateSheet(remote: remote, onClose: onClose)
                .frame(maxWidth: 420, maxHeight: 560)
                .clipShape(RoundedRectangle(cornerRadius: 24))
                .shadow(radius: 24)
        }
        .ignoresSafeArea()
    }
}

struct EditorUpdateSheet: View {
    @State private var remote: RemoteVersion
    /// 点“关闭”时调（居中弹窗里 dismiss 不管用，得靠这个关）。
    let onClose: () -> Void
    /// 下好的 IPA 文件（下完才有值，有了就弹分享）。
    @State private var downloadedIPA: URL?
    @State private var downloading = false
    @State private var downloadError: String?
    @Environment(\.openURL) private var openURL

    init(remote: RemoteVersion, onClose: @escaping () -> Void) {
        _remote = State(initialValue: remote)
        self.onClose = onClose
    }

    /// 最新版本那行：“壁纸坊 V1.12.0”。
    private var latestVersionText: String {
        "壁纸坊 \(remote.tag)"
    }

    /// 安装包直链（version.json 里 editor.ipa）；没有就下不了，改去下载页。
    private var ipaURL: URL? {
        guard let ipa = remote.ipa, let url = URL(string: ipa) else { return nil }
        return url
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                HStack {
                    Text("检查更新").font(.headline)
                    Spacer()
                    Button("关闭") { onClose() }
                        .font(.subheadline).foregroundStyle(.secondary)
                }
                // 版本卡：当前 / 最新两行。
                VStack(alignment: .leading, spacing: 8) {
                    HStack {
                        Text("当前版本").foregroundStyle(.secondary)
                        Spacer()
                        Text("壁纸坊 \(UpdateChecker.localTag)")
                    }
                    Divider().background(.white.opacity(0.1))
                    HStack {
                        Text("最新版本").foregroundStyle(.secondary)
                        Spacer()
                        Text(latestVersionText)
                    }
                }
                .padding()
                .background(Color.black.opacity(0.35), in: RoundedRectangle(cornerRadius: 16))
                .overlay(RoundedRectangle(cornerRadius: 16).stroke(.white.opacity(0.1), lineWidth: 1))
                if !UpdateChecker.isNewerTag(remote.tag, than: UpdateChecker.localTag) {
                    // 同版本兜底：判定层已拦，这里再拦一道，只显示已是最新，
                    // 不出下载按钮（哥哥 2026-12-24 定）。
                    Text("已经是最新版了。")
                        .font(.subheadline).foregroundStyle(.secondary)
                } else {
                // 下载：有直链就直下 IPA 再分享，没有就去下载页。
                HStack {
                    Spacer()
                    if ipaURL != nil {
                        Button {
                            Task { await downloadAndShare() }
                        } label: {
                            Label(downloading ? "正在下载…" : "保存或分享安装包",
                                  systemImage: "square.and.arrow.up")
                        }
                        .buttonStyle(.borderedProminent)
                        .disabled(downloading)
                    } else {
                        Button("去下载页") {
                            openURL(UpdateChecker.downloadPageURL)
                            onClose()
                        }
                        .buttonStyle(.borderedProminent)
                    }
                    Spacer()
                }
                if ipaURL == nil {
                    Text("安装包直链还没发布，先去下载页拿新包。")
                        .font(.caption).foregroundStyle(.secondary)
                } else {
                    Text("下的是未签名 IPA，保存或分享到签名工具里，签好再装。")
                        .font(.caption).foregroundStyle(.secondary)
                }
                }
                if let downloadError {
                    Text(downloadError).font(.caption).foregroundStyle(.red)
                }
            }
            .padding()
        }
        .background(Color(.systemBackground))
        .sheet(isPresented: Binding(
            get: { downloadedIPA != nil },
            set: { if !$0 { downloadedIPA = nil } }
        )) {
            if let file = downloadedIPA {
                UpdateShareSheet(fileURL: file)
            }
        }
    }

    /// 按 version.json 里的安装包直链把未签名 IPA 下到手机本地，
    /// 下完弹系统分享（保存或分享到签名工具里）。
    private func downloadAndShare() async {
        guard let url = ipaURL else { return }
        downloading = true
        downloadError = nil
        defer { downloading = false }
        do {
            // 按服务器镜像列表逐条试，镜像挂了改配置就行。
            var data: Data?
            for candidate in await MirrorConfig.fastestFirst(MirrorConfig.expand(url.absoluteString)) {
                guard let candidateURL = URL(string: candidate) else { continue }
                var request = URLRequest(url: candidateURL)
                request.timeoutInterval = 60
                if let (d, r) = try? await URLSession.shared.data(for: request),
                   (r as? HTTPURLResponse)?.statusCode == 200, d.count > 100_000 {
                    data = d; break
                }
            }
            guard let data else { throw URLError(.badServerResponse) }
            let dest = FileManager.default.temporaryDirectory
                .appendingPathComponent("TendiesEditor-\(remote.tag)-unsigned.ipa")
            try data.write(to: dest, options: .atomic)
            downloadedIPA = dest
        } catch {
            downloadError = "安装包没下下来：\(error.localizedDescription)，稍后再试。"
        }
    }
}

/// 系统分享（UIActivityViewController；iPad 上锚在主窗口中央，免得没锚点闪退）。
private struct UpdateShareSheet: UIViewControllerRepresentable {
    let fileURL: URL

    func makeUIViewController(context: Context) -> UIActivityViewController {
        let controller = UIActivityViewController(activityItems: [fileURL], applicationActivities: nil)
        if let popover = controller.popoverPresentationController {
            let keyWindow = UIApplication.shared.connectedScenes
                .compactMap { $0 as? UIWindowScene }
                .flatMap { $0.windows }
                .first { $0.isKeyWindow }
            if let window = keyWindow {
                popover.sourceView = window.rootViewController?.view
                popover.sourceRect = CGRect(
                    x: window.bounds.midX, y: window.bounds.midY,
                    width: 0, height: 0
                )
            }
        }
        return controller
    }

    func updateUIViewController(_ uiViewController: UIActivityViewController, context: Context) {}
}
