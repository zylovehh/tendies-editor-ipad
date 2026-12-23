// 查看器版本号：原生入口带 cap://app/viewer.html?v=<build> 进来，
// 网页把 build 号记住，后面点卡跳预览、返回列表都带上 v，
// 堵住第二跳命中旧网页缓存的口子（build18 真机跑旧网页的教训）。
// 界面顶栏也显示这个号，装的是哪一版一眼能确认。
// 兜底值和原生 Info.plist / 工程 build 号保持一致，编新版时三处一起改。
export const VIEWER_FALLBACK_BUILD = "25";
export const VIEWER_VERSION = "V1.7";
const BUILD_KEY = "caplay_viewer_build";

/** 读当前 build 号：地址里有 v 就用它并记住，没有就用记住的，再没有用兜底。 */
export function viewerBuild(): string {
  try {
    const fromUrl = new URLSearchParams(window.location.search).get("v");
    if (fromUrl && /^\d+$/.test(fromUrl)) {
      try { localStorage.setItem(BUILD_KEY, fromUrl); } catch { /* 存不上就用地址里的 */ }
      return fromUrl;
    }
    const stored = localStorage.getItem(BUILD_KEY);
    if (stored && /^\d+$/.test(stored)) return stored;
  } catch { /* 读不到就用兜底 */ }
  return VIEWER_FALLBACK_BUILD;
}

export function viewerVersionLabel(): string {
  return `${VIEWER_VERSION} build ${viewerBuild()}`;
}
