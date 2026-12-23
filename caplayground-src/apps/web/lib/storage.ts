import { isOPFSSupported, ensureDir, writeText, writeBlob, readText, readFile, listDir, remove, exists } from './fs';
import { isNativeLocalAvailable, nativeLocalList, nativeLocalDelete, nativeLocalFetch, saveToNativeLocal } from './local-storage-bridge';

const ROOT_DIR = 'caplayground';
const PROJECTS_DIR = `${ROOT_DIR}/projects`;

// 注意：类型形状与旧浏览器存储模块保持一致，但不再 import 它，旧浏览器存储调用路径已全部删除。
export type StorageProject = {
  id: string;
  name: string;
  createdAt: string;
  width: number;
  height: number;
  gyroEnabled?: boolean;
  // 导入时原包大小（字节），老项目没有这个字段，显示时有才显示。
  sizeBytes?: number;
};

export type StorageFileRecord = {
  id: string;
  projectId: string;
  path: string;
  type: 'text' | 'blob';
  data: string | ArrayBuffer;
};

let usingOPFS: boolean | null = null;
export async function isUsingOPFS(): Promise<boolean> {
  if (usingOPFS !== null) return usingOPFS;
  usingOPFS = await isOPFSSupported();
  return usingOPFS;
}

function useNative(): boolean {
  try {
    return isNativeLocalAvailable();
  } catch {
    return false;
  }
}

function noBackendError(): Error {
  return new Error('No storage backend available');
}

// OPFS
async function opfs_listProjects(): Promise<StorageProject[]> {
  await ensureDir(PROJECTS_DIR);
  const dirs = await listDir(PROJECTS_DIR);
  const out: StorageProject[] = [];
  for (const d of dirs) {
    if (d.kind !== 'directory') continue;
    const metaText = await readText(`${PROJECTS_DIR}/${d.name}/meta.json`);
    if (!metaText) continue;
    try {
      const m = JSON.parse(metaText) as StorageProject;
      out.push(m);
    } catch {}
  }
  return out.sort((a, b) => (a.createdAt || '').localeCompare(b.createdAt || ''));
}

async function opfs_getProject(id: string): Promise<StorageProject | undefined> {
  const t = await readText(`${PROJECTS_DIR}/${id}/meta.json`);
  if (!t) return undefined;
  try { return JSON.parse(t) as StorageProject; } catch { return undefined; }
}

async function opfs_createProject(p: StorageProject): Promise<void> {
  const base = `${PROJECTS_DIR}/${p.id}`;
  await ensureDir(base);
  await writeText(`${base}/meta.json`, JSON.stringify(p));
}

async function opfs_updateProject(p: StorageProject): Promise<void> {
  const base = `${PROJECTS_DIR}/${p.id}`;
  await ensureDir(base);
  await writeText(`${base}/meta.json`, JSON.stringify(p));
}

async function opfs_deleteProject(id: string): Promise<void> {
  const base = `${PROJECTS_DIR}/${id}`;
  await remove(base, { recursive: true });
}

async function opfs_putTextFile(projectId: string, path: string, data: string): Promise<void> {
  const base = `${PROJECTS_DIR}/${projectId}`;
  const meta = await opfs_getProject(projectId);
  const nameFolder = `${(meta?.name || projectId)}.ca/`;
  const rel = path.startsWith(nameFolder) ? path.slice(nameFolder.length) : path;
  const full = `${base}/${rel}`;
  await ensureDir(full.split('/').slice(0, -1).join('/'));
  await writeText(full, data);
}

async function opfs_putBlobFile(projectId: string, path: string, data: Blob | ArrayBuffer): Promise<void> {
  const base = `${PROJECTS_DIR}/${projectId}`;
  const meta = await opfs_getProject(projectId);
  const nameFolder = `${(meta?.name || projectId)}.ca/`;
  const rel = path.startsWith(nameFolder) ? path.slice(nameFolder.length) : path;
  const full = `${base}/${rel}`;
  await ensureDir(full.split('/').slice(0, -1).join('/'));
  await writeBlob(full, data);
}

async function opfs_putBlobFilesBatch(projectId: string, files: Array<{ path: string; data: Blob | ArrayBuffer }>): Promise<void> {
  for (const f of files) await opfs_putBlobFile(projectId, f.path, f.data);
}

async function opfs_getFile(projectId: string, path: string): Promise<StorageFileRecord | undefined> {
  const base = `${PROJECTS_DIR}/${projectId}`;
  const meta = await opfs_getProject(projectId);
  const nameFolder = `${(meta?.name || projectId)}.ca/`;
  const rel = path.startsWith(nameFolder) ? path.slice(nameFolder.length) : path;
  const full = `${base}/${rel}`;
  const isTextPath = (p: string) => /\.(caml|xml|plist|json|txt|md|svg)$/i.test(p);
  const b = await readFile(full);
  if (b !== null) {
    if (isTextPath(rel)) {
      const t = await readText(full);
      if (t !== null) return { id: `${projectId}:${path}`, projectId, path, type: 'text', data: t };
    }
    return { id: `${projectId}:${path}`, projectId, path, type: 'blob', data: b };
  }
  return undefined;
}

async function walkDir(rootPath: string, prefix: string): Promise<StorageFileRecord[]> {
  const out: StorageFileRecord[] = [];
  const entries = await listDir(rootPath);
  for (const e of entries) {
    const p = `${rootPath}/${e.name}`;
    if (e.kind === 'directory') {
      const nested = await walkDir(p, `${prefix}${e.name}/`);
      out.push(...nested);
    } else {
      const rel = `${prefix}${e.name}`;
      const isTextPath = (rp: string) => /\.(caml|xml|plist|json|txt|md|svg)$/i.test(rp);
      if (isTextPath(rel)) {
        const t = await readText(`${rootPath}/${e.name}`);
        if (t !== null) out.push({ id: `${rel}`, projectId: '', path: rel, type: 'text', data: t });
        else {
          const b = await readFile(`${rootPath}/${e.name}`);
          if (b !== null) out.push({ id: `${rel}`, projectId: '', path: rel, type: 'blob', data: b });
        }
      } else {
        const b = await readFile(`${rootPath}/${e.name}`);
        if (b !== null) out.push({ id: `${rel}`, projectId: '', path: rel, type: 'blob', data: b });
      }
    }
  }
  return out;
}

async function opfs_listFiles(projectId: string, prefix?: string): Promise<StorageFileRecord[]> {
  const base = `${PROJECTS_DIR}/${projectId}`;
  const existsBase = await exists(base);
  if (!existsBase) return [];
  const meta = await opfs_getProject(projectId);
  const nameFolder = `${(meta?.name || projectId)}.ca`;
  const all = await walkDir(base, '');
  const normalized = all.map(r => ({
    ...r,
    path: `${nameFolder}/${r.path}`,
  }));
  const withProj = normalized.map(r => ({ ...r, id: `${projectId}:${r.path}`, projectId }));
  return prefix ? withProj.filter(r => r.path.startsWith(prefix)) : withProj;
}

async function opfs_deleteFile(projectId: string, path: string): Promise<void> {
  const full = `${PROJECTS_DIR}/${projectId}/${path}`;
  await remove(full, { recursive: false });
}

// 原生本地后端（App 内唯一后端）：文件全部存在 App Documents/tendies-local/<项目号>/<调用方全路径>，
// 调用方全路径就是 `${项目名}.ca/Floating.ca/assets/...` 这种形式，原生侧原样存取，不做路径翻译。
// 项目列表是固定 projectId "meta"、路径 "projects.json" 的 JSON 文件。
const NATIVE_META_PROJECT = 'meta';
const NATIVE_PROJECTS_PATH = 'projects.json';

async function native_readProjects(): Promise<StorageProject[]> {
  const raw = await nativeLocalFetch(NATIVE_META_PROJECT, NATIVE_PROJECTS_PATH, true);
  if (typeof raw !== 'string' || !raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((p) => p && typeof p.id === 'string' && typeof p.name === 'string') as StorageProject[];
  } catch {
    return [];
  }
}

async function native_writeProjects(list: StorageProject[]): Promise<void> {
  const buf = new TextEncoder().encode(JSON.stringify(list)).buffer as ArrayBuffer;
  await saveToNativeLocal(NATIVE_META_PROJECT, NATIVE_PROJECTS_PATH, buf);
}

async function native_listProjects(): Promise<StorageProject[]> {
  const list = await native_readProjects();
  return list.sort((a, b) => (a.createdAt || '').localeCompare(b.createdAt || ''));
}

async function native_getProject(id: string): Promise<StorageProject | undefined> {
  const list = await native_readProjects();
  return list.find((p) => p.id === id);
}

async function native_upsertProject(p: StorageProject): Promise<void> {
  const list = await native_readProjects();
  const idx = list.findIndex((x) => x.id === p.id);
  if (idx >= 0) list[idx] = p;
  else list.push(p);
  await native_writeProjects(list);
}

async function native_deleteProject(id: string): Promise<void> {
  const list = await native_readProjects();
  await native_writeProjects(list.filter((x) => x.id !== id));
  // 删整个项目目录；已不存在也算成功（原生 delete 回 true 即幂等），失败不阻塞列表更新。
  try { await nativeLocalDelete(id, ''); } catch {}
}

async function native_putTextFile(projectId: string, path: string, data: string): Promise<void> {
  const buf = new TextEncoder().encode(data).buffer as ArrayBuffer;
  await saveToNativeLocal(projectId, path, buf);
}

async function native_putBlobFile(projectId: string, path: string, data: Blob | ArrayBuffer): Promise<void> {
  await saveToNativeLocal(projectId, path, data);
}

async function native_putBlobFilesBatch(projectId: string, files: Array<{ path: string; data: Blob | ArrayBuffer }>): Promise<void> {
  for (const f of files) await native_putBlobFile(projectId, f.path, f.data);
}

function native_isTextPath(p: string): boolean {
  return /\.(caml|xml|plist|json|txt|md|svg)$/i.test(p);
}

async function native_getFile(projectId: string, path: string): Promise<StorageFileRecord | undefined> {
  if (native_isTextPath(path)) {
    const t = await nativeLocalFetch(projectId, path, true);
    if (typeof t !== 'string') return undefined;
    return { id: `${projectId}:${path}`, projectId, path, type: 'text', data: t };
  }
  const b = await nativeLocalFetch(projectId, path, false);
  if (!(b instanceof ArrayBuffer)) return undefined;
  return { id: `${projectId}:${path}`, projectId, path, type: 'blob', data: b };
}

async function native_listFiles(projectId: string, prefix?: string): Promise<StorageFileRecord[]> {
  const all = await nativeLocalList(projectId);
  const paths = prefix ? all.filter((p) => p.startsWith(prefix)) : all;
  const out: StorageFileRecord[] = [];
  for (const path of paths) {
    const rec = await native_getFile(projectId, path);
    if (rec) out.push(rec);
  }
  return out;
}

async function native_deleteFile(projectId: string, path: string): Promise<void> {
  // 调用方有两种路径形式：全路径 `${项目名}.ca/...`（put/get/list 统一用它），
  // 以及孤儿清理传的短路径 `${caFolder}/assets/...`（不带项目名文件夹，OPFS 旧实现里这条本来就是错的）。
  // 原生侧两种都试，删掉一个即算成功；都删不到也不抛错，避免孤儿清理因缺文件而中断。
  const candidates: string[] = [path];
  try {
    const meta = await native_getProject(projectId);
    if (meta?.name) {
      const folder = `${meta.name}.ca/`;
      if (!path.startsWith(folder)) candidates.unshift(`${folder}${path}`);
    }
  } catch {}
  for (const c of candidates) {
    try {
      const ok = await nativeLocalDelete(projectId, c);
      if (ok) return;
    } catch {}
  }
}

// 公开函数：App 内（桥可用）走原生本地；否则走 OPFS；既无桥又无 OPFS 时读返回空、写抛错，
// 不再回退旧浏览器存储——旧浏览器存储调用路径已全部删除。
export async function listProjects(): Promise<StorageProject[]> {
  if (useNative()) return native_listProjects();
  if (await isUsingOPFS()) return opfs_listProjects();
  return [];
}

export async function getProject(id: string): Promise<StorageProject | undefined> {
  if (useNative()) return native_getProject(id);
  if (await isUsingOPFS()) return opfs_getProject(id);
  return undefined;
}

export async function createProject(p: StorageProject): Promise<void> {
  if (useNative()) return native_upsertProject(p);
  if (await isUsingOPFS()) return opfs_createProject(p);
  throw noBackendError();
}

export async function updateProject(p: StorageProject): Promise<void> {
  if (useNative()) return native_upsertProject(p);
  if (await isUsingOPFS()) return opfs_updateProject(p);
  throw noBackendError();
}

export async function deleteProject(id: string): Promise<void> {
  if (useNative()) return native_deleteProject(id);
  if (await isUsingOPFS()) return opfs_deleteProject(id);
  throw noBackendError();
}

export async function putTextFile(projectId: string, path: string, data: string): Promise<void> {
  if (useNative()) return native_putTextFile(projectId, path, data);
  if (await isUsingOPFS()) return opfs_putTextFile(projectId, path, data);
  throw noBackendError();
}

export async function putBlobFile(projectId: string, path: string, data: Blob | ArrayBuffer): Promise<void> {
  if (useNative()) return native_putBlobFile(projectId, path, data);
  if (await isUsingOPFS()) return opfs_putBlobFile(projectId, path, data);
  throw noBackendError();
}

export async function putBlobFilesBatch(projectId: string, files: Array<{ path: string; data: Blob | ArrayBuffer }>): Promise<void> {
  if (useNative()) return native_putBlobFilesBatch(projectId, files);
  if (await isUsingOPFS()) return opfs_putBlobFilesBatch(projectId, files);
  throw noBackendError();
}

export async function getFile(projectId: string, path: string): Promise<StorageFileRecord | undefined> {
  if (useNative()) return native_getFile(projectId, path);
  if (await isUsingOPFS()) return opfs_getFile(projectId, path);
  return undefined;
}

export async function listFiles(projectId: string, prefix?: string): Promise<StorageFileRecord[]> {
  if (useNative()) return native_listFiles(projectId, prefix);
  if (await isUsingOPFS()) return opfs_listFiles(projectId, prefix);
  return [];
}

export async function deleteFile(projectId: string, path: string): Promise<void> {
  if (useNative()) return native_deleteFile(projectId, path);
  if (await isUsingOPFS()) return opfs_deleteFile(projectId, path);
  return;
}

export async function ensureUniqueProjectName(base: string): Promise<string> {
  const existing = (await listProjects()).map(p => p.name);
  if (!existing.includes(base)) return base;
  let i = 1;
  while (existing.includes(`${base} (${i})`)) i++;
  return `${base} (${i})`;
}
