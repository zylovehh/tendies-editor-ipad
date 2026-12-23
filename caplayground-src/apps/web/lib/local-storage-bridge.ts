// App 本地储存桥：iPad 老 WebKit 下浏览器存储不可靠，
// 图改存到 App 自己的本地文件（Documents/tendies-local），原生按正确类型直接供图，
// 彻底绕过浏览器存储。网页在普通浏览器里没有这个桥时全部静默跳过，不影响原有路径。
export function isNativeLocalAvailable(): boolean {
  try {
    const w = window as any;
    return !!(w.webkit && w.webkit.messageHandlers && w.webkit.messageHandlers.tendiesLocal);
  } catch {
    return false;
  }
}

export function nativeLocalUrl(projectId: string, path: string): string {
  const parts = path.split("/").filter(Boolean).map((p) => encodeURIComponent(p));
  return `${window.location.protocol}//app/local/${encodeURIComponent(projectId)}/${parts.join("/")}`;
}

type Pending = { resolve: (v: boolean) => void; timer: any };
const pending = new Map<string, Pending>();
type PendingList = { resolve: (v: string | null) => void; timer: any };
const pendingList = new Map<string, PendingList>();

function ensureCallback() {
  const w = window as any;
  if (!w.__tendiesLocalResolve) {
    w.__tendiesLocalResolve = (id: string, ok: boolean) => {
      const p = pending.get(id);
      if (p) {
        clearTimeout(p.timer);
        pending.delete(id);
        p.resolve(!!ok);
      }
    };
  }
}

function ensureListCallback() {
  const w = window as any;
  if (!w.__tendiesLocalListResolve) {
    w.__tendiesLocalListResolve = (id: string, json: string) => {
      const p = pendingList.get(id);
      if (p) {
        clearTimeout(p.timer);
        pendingList.delete(id);
        p.resolve(typeof json === "string" ? json : null);
      }
    };
  }
}

function postAndWaitList(msg: any, timeoutMs = 10000): Promise<string | null> {
  ensureListCallback();
  const w = window as any;
  const handler = w.webkit?.messageHandlers?.tendiesLocal;
  if (!handler) return Promise.resolve(null);
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      pendingList.delete(msg.id);
      resolve(null);
    }, timeoutMs);
    pendingList.set(msg.id, { resolve, timer });
    try {
      handler.postMessage(msg);
    } catch {
      clearTimeout(timer);
      pendingList.delete(msg.id);
      resolve(null);
    }
  });
}

function postAndWait(msg: any, timeoutMs = 30000): Promise<boolean> {
  ensureCallback();
  const w = window as any;
  const handler = w.webkit?.messageHandlers?.tendiesLocal;
  if (!handler) return Promise.resolve(false);
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      pending.delete(msg.id);
      resolve(false);
    }, timeoutMs);
    pending.set(msg.id, { resolve, timer });
    try {
      handler.postMessage(msg);
    } catch {
      clearTimeout(timer);
      pending.delete(msg.id);
      resolve(false);
    }
  });
}

function arrayBufferToBase64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let out = "";
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) {
    out += String.fromCharCode.apply(null, Array.from(bytes.subarray(i, i + CHUNK)) as any);
  }
  return btoa(out);
}

export async function nativeLocalHas(projectId: string, path: string): Promise<boolean> {
  if (!isNativeLocalAvailable()) return false;
  const id = `has-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  return postAndWait({ id, action: "has", projectId, path }, 10000);
}

export async function saveToNativeLocal(
  projectId: string,
  path: string,
  data: Blob | ArrayBuffer
): Promise<boolean> {
  if (!isNativeLocalAvailable()) return false;
  try {
    const buf = data instanceof ArrayBuffer ? data : await data.arrayBuffer();
    const b64 = arrayBufferToBase64(buf);
    const id = `save-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    // 分块发：200k 一块（原 50k 太碎，152MB 批量导入要发四千多块、每块还等 5ms）；
    // 中间块不等待回复（回复一丢就整文件作废是致命点），
    // 最后一块等原生写盘回复才算成功——WKScriptMessage 投递本身可靠。
    const CHUNK = 200000;
    const total = Math.max(1, Math.ceil(b64.length / CHUNK));
    const w = window as any;
    const handler = w.webkit?.messageHandlers?.tendiesLocal;
    if (!handler) return false;
    for (let i = 0; i < total; i++) {
      const chunk = b64.slice(i * CHUNK, (i + 1) * CHUNK);
      const isLast = i === total - 1;
      if (isLast) {
        // 最后一块必须等原生写盘后回复才算成功（原生只在写盘后回 true），等 10 秒，超时则重发最后一块一次
        let ok = await postAndWait({ id, action: "saveChunk", index: i, isLast: true, projectId, path, data: chunk }, 10000);
        if (!ok) ok = await postAndWait({ id, action: "saveChunk", index: i, isLast: true, projectId, path, data: chunk }, 10000);
        return ok;
      }
      handler.postMessage({ id, action: "saveChunk", index: i, isLast: false, projectId, path, data: chunk });
      // 每 20 块让出一次主线程即可，不必每块都等。
      if (i % 20 === 19) await new Promise((r) => setTimeout(r, 0));
    }
    return true;
  } catch {
    return false;
  }
}

export async function nativeLocalList(projectId: string): Promise<string[]> {
  if (!isNativeLocalAvailable()) return [];
  const id = `list-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const json = await postAndWaitList({ id, action: "list", projectId, path: "" }, 10000);
  if (!json) return [];
  try {
    const parsed = JSON.parse(json);
    return Array.isArray(parsed) ? parsed.filter((x) => typeof x === "string") : [];
  } catch {
    return [];
  }
}

export async function nativeLocalDelete(projectId: string, path: string): Promise<boolean> {
  if (!isNativeLocalAvailable()) return false;
  const id = `del-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  return postAndWait({ id, action: "delete", projectId, path }, 10000);
}

// 用 cap://app/local/... 方案处理器直接读文件：asText 为真返回文本，否则返回 ArrayBuffer；
// 404 或取不到时返回 null。注意：该函数只在 App 内（桥可用时）有意义，普通浏览器下 cap:// 不存在。
export async function nativeLocalFetch(
  projectId: string,
  path: string,
  asText: boolean
): Promise<string | ArrayBuffer | null> {
  try {
    const resp = await fetch(nativeLocalUrl(projectId, path));
    if (!resp.ok) return null;
    return asText ? await resp.text() : await resp.arrayBuffer();
  } catch {
    return null;
  }
}
