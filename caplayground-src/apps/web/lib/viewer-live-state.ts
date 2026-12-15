// 查看器里锁屏的实时状态（屏幕上的真机预览和录屏共用）：
// 录屏时不再自己按时间算解锁进度，而是跟着用户在屏幕上的手动上滑走——
// 用户手指滑多少，录出来的视频就滑多少，手动解锁的操作画面也录进去。
// 息屏也要跟着手走：用户按侧边键息屏、再点亮回到锁屏，录出来的视频也要有
// “息屏暗下去 → 点亮回锁屏 → 上滑解锁”这三步，时钟跟着亮屏出现。
export const viewerLiveState = {
  // 解锁进度 0-1：0 = 锁屏，1 = 已解锁到桌面。拖动、自动解锁、回弹都会改它。
  unlockProgress: 0,
  // 是不是已解锁到桌面。
  unlocked: false,
  // 息屏进度 0-1：0 = 亮屏（锁屏/解锁），1 = 息屏（屏幕暗了）。息屏/点亮的 0.5 秒动画会改它。
  sleepProgress: 0,
  // 是不是息屏。
  sleeping: false,
};

export function setViewerLiveUnlockProgress(progress: number, unlocked: boolean) {
  viewerLiveState.unlockProgress = Math.min(Math.max(progress, 0), 1);
  viewerLiveState.unlocked = unlocked;
}

export function setViewerLiveSleepProgress(progress: number, sleeping: boolean) {
  viewerLiveState.sleepProgress = Math.min(Math.max(progress, 0), 1);
  viewerLiveState.sleeping = sleeping;
}
