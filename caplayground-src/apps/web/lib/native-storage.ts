// 新存储：App 内读写分两条通道，原因已实测：
// - 读/列文件走 fetch GET（cap://app/storage/load、list），GET 无请求体，老 WebKit 能正常送达；
// - 写/删改走 tendiesLocal 桥（WKScriptMessage saveChunk/delete），因为 fetch POST 到 cap:// 时，
//   老 WebKit 不把 POST 体交给自定义协议处理器，Swift 侧读不到 body、每次都回 400，保存永远失败。
//   桥接写盘已在真机小文件测试中全通（写/查/读），且 saveChunk 支持 50KB 分块，大图也能走。
// 普通浏览器下桥不存在，写/删回退到 fetch POST（网页预览用，不影响 App）。
// 存储位置：App Documents/Projects/<项目号>/<相对路径>，与旧 tendiesLocal 目录一致，
// 只是读写通道换成 fetch 请求/响应。
// 相对路径约定：project.json 在项目根；图片、视频帧等共享文件在 assets/ 下。

export class NativeStorageError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = "NativeStorageError";
    this.code = code;
  }
}

const SAVE_TIMEOUT_MS = 60000;
const READ_TIMEOUT_MS = 30000;

function assertSafePath(path: string) {
  if (!path || path.startsWith("/") || path.split("/").some((s) => s === ".." || s === "")) {
    throw new NativeStorageError("bad_path", `不合法的存储路径: ${path}`);
  }
}

function assertSafeProjectId(projectId: string) {
  if (!projectId || !/^[A-Za-z0-9\-_]+$/.test(projectId)) {
    throw new NativeStorageError("bad_project", `不合法的项目号: ${projectId}`);
  }
}

export function arrayBufferToBase64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let out = "";
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) {
    out += String.fromCharCode.apply(null, Array.from(bytes.subarray(i, i + CHUNK)) as any);
  }
  return btoa(out);
}

async function toArrayBuffer(data: string | Blob | ArrayBuffer): Promise<ArrayBuffer> {
  if (typeof data === "string") return new TextEncoder().encode(data).buffer as ArrayBuffer;
  if (data instanceof ArrayBuffer) return data;
  return data.arrayBuffer();
}

import { isNativeLocalAvailable, saveToNativeLocal, nativeLocalDelete } from "./local-storage-bridge";

async function fetchOnce(url: string, init: RequestInit, timeoutMs: number): Promise<Response> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: ctrl.signal });
  } finally {
    clearTimeout(timer);
  }
}

// 带一次重试的请求：第一次失败（网络错、超时、非 2xx）等 300ms 再试一次，仍失败就抛错。
async function fetchWithRetry(url: string, init: RequestInit, timeoutMs: number): Promise<Response> {
  let lastErr: unknown = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const resp = await fetchOnce(url, init, timeoutMs);
      if (resp.ok) return resp;
      lastErr = new NativeStorageError("http_status", `存储请求失败 ${resp.status}: ${url.split("?")[0]}`);
    } catch (e) {
      lastErr = e instanceof NativeStorageError ? e : new NativeStorageError("request_failed", `存储请求失败: ${e instanceof Error ? e.message : String(e)}`);
    }
    if (attempt === 0) await new Promise((r) => setTimeout(r, 300));
  }
  throw lastErr;
}

// 原子写 + 读回校验：写完后原生回文件大小，必须等于写入字节数，否则抛错。
export async function nsSave(
  projectId: string,
  path: string,
  data: string | Blob | ArrayBuffer,
  opts?: { verify?: boolean }
): Promise<{ size: number }> {
  assertSafeProjectId(projectId);
  assertSafePath(path);
  const buf = await toArrayBuffer(data);
  if (isNativeLocalAvailable()) {
    const ok = await saveToNativeLocal(projectId, path, buf);
    if (!ok) throw new NativeStorageError("bridge_save_failed", `桥接保存失败: ${path}`);
    // 原生只在写盘成功后回 true。批量导入的素材/原包不逐个读回整文件校验
    // （13 个包上千个素材，逐个读回等于把全部数据再搬一遍，是导入慢的主因之一）；
    // project.json 等关键小文件仍走默认读回校验。
    if (opts?.verify === false) return { size: buf.byteLength };
    // 桥接写盘后用 GET 读回校验（GET 无请求体，老 WebKit 可达）
    // 回读重试：桥回复与写盘落定之间可能差一拍，大文件尤其明显；
    // 等几拍再判失败，别把写成了的文件报成校验失败。
    let back: ArrayBuffer | null = null;
    for (let attempt = 0; attempt < 6; attempt++) {
      back = await nsLoadBytesIfExists(projectId, path);
      if (back && back.byteLength === buf.byteLength) break;
      await new Promise((r) => setTimeout(r, 250));
    }
    if (!back || back.byteLength !== buf.byteLength) {
      throw new NativeStorageError("save_verify_failed", `保存后校验失败: ${path}（写入 ${buf.byteLength}，回读 ${back?.byteLength ?? "?"}）`);
    }
    return { size: back.byteLength };
  }
  const resp = await fetchWithRetry(
    `${window.location.protocol}//app/storage/save`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ projectId, path, dataBase64: arrayBufferToBase64(buf) }),
    },
    SAVE_TIMEOUT_MS
  );
  let json: any = null;
  try { json = await resp.json(); } catch { /* 下面按失败处理 */ }
  if (!json || json.ok !== true || typeof json.size !== "number" || json.size !== buf.byteLength) {
    throw new NativeStorageError("save_verify_failed", `保存后校验失败: ${path}（写入 ${buf.byteLength}，回读 ${json?.size ?? "?"})`);
  }
  return { size: json.size };
}

export async function nsSaveText(projectId: string, path: string, text: string): Promise<{ size: number }> {
  return nsSave(projectId, path, text);
}

export async function nsSaveBytes(projectId: string, path: string, buf: ArrayBuffer | Blob): Promise<{ size: number }> {
  return nsSave(projectId, path, buf);
}

// 读文件字节；不存在抛 code 为 not_found 的错（调用方可据此区分“文件缺失”和“存储不可用”）。
export async function nsLoadBytes(projectId: string, path: string): Promise<ArrayBuffer> {
  assertSafeProjectId(projectId);
  assertSafePath(path);
  const url = `${window.location.protocol}//app/storage/load?projectId=${encodeURIComponent(projectId)}&path=${encodeURIComponent(path)}`;
  let resp: Response;
  try {
    resp = await fetchOnce(url, { method: "GET" }, READ_TIMEOUT_MS);
  } catch (e) {
    throw new NativeStorageError("request_failed", `读文件失败: ${path}（${e instanceof Error ? e.message : String(e)}）`);
  }
  if (resp.status === 404) throw new NativeStorageError("not_found", `文件不存在: ${path}`);
  if (!resp.ok) throw new NativeStorageError("http_status", `读文件失败 ${resp.status}: ${path}`);
  return resp.arrayBuffer();
}

export async function nsLoadText(projectId: string, path: string): Promise<string> {
  const buf = await nsLoadBytes(projectId, path);
  return new TextDecoder().decode(buf);
}

// 存在返回内容，不存在返回 null；网络/存储不可用时抛错（不把“不可用”当成“不存在”）。
export async function nsLoadTextIfExists(projectId: string, path: string): Promise<string | null> {
  try {
    return await nsLoadText(projectId, path);
  } catch (e) {
    if (e instanceof NativeStorageError && e.code === "not_found") return null;
    throw e;
  }
}

export async function nsLoadBytesIfExists(projectId: string, path: string): Promise<ArrayBuffer | null> {
  try {
    return await nsLoadBytes(projectId, path);
  } catch (e) {
    if (e instanceof NativeStorageError && e.code === "not_found") return null;
    throw e;
  }
}

export async function nsList(projectId: string): Promise<string[]> {
  assertSafeProjectId(projectId);
  const resp = await fetchWithRetry(
    `${window.location.protocol}//app/storage/list?projectId=${encodeURIComponent(projectId)}`,
    { method: "GET" },
    READ_TIMEOUT_MS
  );
  let json: any = null;
  try { json = await resp.json(); } catch { /* 失败处理在下 */ }
  if (!json || json.ok !== true || !Array.isArray(json.files)) {
    throw new NativeStorageError("list_failed", `列出项目文件失败: ${projectId}`);
  }
  return json.files.filter((x: any) => typeof x === "string");
}

export async function nsDelete(projectId: string, path: string): Promise<void> {
  assertSafeProjectId(projectId);
  if (path) assertSafePath(path);
  if (isNativeLocalAvailable()) {
    const ok = await nativeLocalDelete(projectId, path);
    if (!ok) throw new NativeStorageError("delete_failed", `删除失败: ${path || "(整个项目)"}`);
    return;
  }
  const resp = await fetchWithRetry(
    `${window.location.protocol}//app/storage/delete`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ projectId, path }),
    },
    READ_TIMEOUT_MS
  );
  let json: any = null;
  try { json = await resp.json(); } catch { /* 失败处理在下 */ }
  if (!json || json.ok !== true) {
    throw new NativeStorageError("delete_failed", `删除失败: ${path || "(整个项目)"}`);
  }
}

// 保存后立即读回比对字节长度：通过才算保存成功，失败抛错，调用方不得显示“已保存”。
export async function nsSaveVerified(
  projectId: string,
  path: string,
  data: string | Blob | ArrayBuffer
): Promise<{ size: number }> {
  const buf = await toArrayBuffer(data);
  const saved = await nsSave(projectId, path, buf);
  const back = await nsLoadBytes(projectId, path);
  if (back.byteLength !== buf.byteLength) {
    throw new NativeStorageError("save_verify_failed", `保存后读回长度不符: ${path}（写入 ${buf.byteLength}，读回 ${back.byteLength})`);
  }
  return saved;
}

// 共享图片地址：<img> 直接用 cap://app/local/... 读，路径就是共享 assets/，不需要按画布猜。
export function nsAssetUrl(projectId: string, filename: string): string {
  const safe = filename.split("/").pop() || filename;
  return `${window.location.protocol}//app/local/${encodeURIComponent(projectId)}/assets/${encodeURIComponent(safe)}`;
}
