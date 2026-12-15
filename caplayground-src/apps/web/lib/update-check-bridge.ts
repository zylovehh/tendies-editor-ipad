// 检查更新桥：网页设置页点“检查更新”时走原生（WKScriptMessage tendiesUpdate），
// 原生拉 version.json 比 editor 那节，三态回话。普通浏览器里没有这个桥，
// 检查按钮会显示“在 App 里才能检查更新。”，不影响原有路径。
// 回话格式（原生拼的 JSON 字符串）：
//   {"status":"available"|"upToDate"|"failed","localTag":"V1.11.0","remoteTag":"V1.12.0"}

export type UpdateCheckStatus = "available" | "upToDate" | "failed";
export type UpdateCheckReply = {
  status: UpdateCheckStatus | "localVersion";
  localTag: string;
  remoteTag?: string;
};

export function isUpdateBridgeAvailable(): boolean {
  try {
    const w = window as any;
    return !!(w.webkit && w.webkit.messageHandlers && w.webkit.messageHandlers.tendiesUpdate);
  } catch {
    return false;
  }
}

type Pending = { resolve: (v: string | null) => void; timer: any };
const pending = new Map<string, Pending>();

function ensureCallback() {
  const w = window as any;
  if (!w.__tendiesUpdateResolve) {
    w.__tendiesUpdateResolve = (id: string, json: string) => {
      const p = pending.get(id);
      if (p) {
        clearTimeout(p.timer);
        pending.delete(id);
        p.resolve(typeof json === "string" ? json : null);
      }
    };
  }
}

function postAndWait(msg: any, timeoutMs = 40000): Promise<string | null> {
  ensureCallback();
  const w = window as any;
  const handler = w.webkit?.messageHandlers?.tendiesUpdate;
  if (!handler) return Promise.resolve(null);
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      pending.delete(msg.id);
      resolve(null);
    }, timeoutMs);
    pending.set(msg.id, { resolve, timer });
    try {
      handler.postMessage(msg);
    } catch {
      clearTimeout(timer);
      pending.delete(msg.id);
      resolve(null);
    }
  });
}

function newId(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function parseReply(json: string | null): UpdateCheckReply | null {
  if (!json) return null;
  try {
    const parsed = JSON.parse(json);
    if (parsed && typeof parsed.status === "string" && typeof parsed.localTag === "string") {
      return parsed as UpdateCheckReply;
    }
    return null;
  } catch {
    return null;
  }
}

/// 问原生要本版号（比如 "V1.11.0"）；没桥时回 null。
export async function requestLocalVersion(): Promise<string | null> {
  if (!isUpdateBridgeAvailable()) return null;
  const reply = parseReply(await postAndWait({ id: newId("ver"), action: "localVersion" }, 10000));
  return reply?.localTag ?? null;
}

/// 手动查一次更新：有新版时原生直接弹居中弹窗，这里只回三态给设置页显示状态行。
/// 没桥 / 超时 / 回话对不上时回 null（调用方按“没连上”显示）。
export async function requestUpdateCheck(): Promise<UpdateCheckReply | null> {
  if (!isUpdateBridgeAvailable()) return null;
  return parseReply(await postAndWait({ id: newId("chk"), action: "check" }, 40000));
}
