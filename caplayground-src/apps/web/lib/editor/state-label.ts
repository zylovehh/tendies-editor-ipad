// 状态名界面显示中文，内部值不变（导出/真机认的还是英文状态名）。
const STATE_LABELS: Record<string, string> = {
  "Base State": "基础状态",
  "基础状态": "基础状态",
  Locked: "锁屏",
  Unlock: "解锁",
  Sleep: "休眠",
  "Locked Light": "锁屏",
  "Unlock Light": "解锁",
  "Sleep Light": "休眠",
  "Locked Dark": "锁屏深色",
  "Unlock Dark": "解锁深色",
  "Sleep Dark": "休眠深色",
};

export function stateLabel(state: string): string {
  return STATE_LABELS[state] ?? state;
}
