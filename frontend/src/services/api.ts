import type { DupGroup, DupMember, ImageInfo, ImagePage, PickerListing, Query, Root, ScanStatus, Session, TreeChild } from "../types";
import { getScanOpts } from "./scanOpts";

export interface Place { name: string; path: string }
export interface Places { can_add: boolean; native: boolean; home: string | null; library: string[]; places: Place[]; drives: Place[]; network: Place[] }
export interface FileResult { id: number | null; kind: "move" | "copy" | "delete" | "rename"; dest: string | null; moved: { from: string; to: string; renamed?: boolean }[]; labels: number; skipped: { path: string; reason: string }[] }


export interface SimilarPair { a: string; b: string; reid: number; colour: number; inliers: number; lineup: number; category: "exact" | "same" | "uncertain"; kind?: "two-wheeler" | "large" }
export interface SimilarJob { status: "running" | "done" | "error"; done: number; total: number; pairs: SimilarPair[]; error: string | null }

export class ApiError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

async function req<T>(url: string, init?: RequestInit): Promise<T> {
  const r = await fetch(url, { credentials: "same-origin", ...init, headers: { "Content-Type": "application/json", ...(init?.headers ?? {}) } });
  if (!r.ok) {
    let msg = r.statusText;
    try { const j = await r.json(); msg = typeof j.detail === "string" ? j.detail : JSON.stringify(j.detail); } catch { /* not json */ }
    throw new ApiError(r.status, msg);
  }
  return r.json() as Promise<T>;
}

const qs = (o: Record<string, string | number | boolean | undefined | null>) =>
  Object.entries(o).filter(([, v]) => v !== undefined && v !== null && v !== "").map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`).join("&");

const filterParams = (q: Query) => ({ path: q.folder, recursive: q.recursive, sort: q.sort, order: q.order, ext: q.ext.join(","), q: q.q });

export const api = {
  session: () => req<Session>("/api/session"),
  roots: () => req<Root[]>("/api/roots"),
  suggestStatus: () => req<{ available: boolean }>("/api/suggest/status"),
  suggest: (paths: string[]) => req<{ class?: string; conf?: number; second?: string; second_conf?: number; error?: string }>("/api/suggest", { method: "POST", body: JSON.stringify({ paths }) }),
  netpaths: () => req<{ maps: { local: string; network: string }[] }>("/api/netpaths"),
  putNetpaths: (maps: { local: string; network: string }[]) => req<{ maps: { local: string; network: string }[] }>("/api/netpaths", { method: "PUT", body: JSON.stringify({ maps }) }),
  classes: () => req<{ classes: string[] | null }>("/api/classes"),
  putClasses: (classes: string[]) => req<{ classes: string[] }>("/api/classes", { method: "PUT", body: JSON.stringify({ classes }) }),
  uploadStart: (name: string, count: number, bytes: number) => req<{ session: string; path: string; name: string }>("/api/upload/start", { method: "POST", body: JSON.stringify({ name, count, bytes }) }),
  uploadFile: async (session: string, rel: string, file: File, signal?: AbortSignal) => {
    const r = await fetch(`/api/upload/${session}/file?${qs({ path: rel })}`, { method: "PUT", body: file, credentials: "same-origin", signal });
    if (!r.ok) { let m = r.statusText; try { const j = await r.json(); if (typeof j.detail === "string") m = j.detail; } catch { /* not json */ } throw new ApiError(r.status, m); }
    await r.text();                       // read the (tiny) reply so the connection is finished cleanly
  },
  uploadRemove: (session: string) => req<{ ok: boolean }>(`/api/upload/${session}`, { method: "DELETE" }),
  addRoot: (path: string) => req<Root & { opened: string }>("/api/roots", { method: "POST", body: JSON.stringify({ path }) }),
  removeRoot: (id: number) => req<{ ok: boolean }>(`/api/roots/${id}`, { method: "DELETE" }),
  recent: () => req<string[]>("/api/recent"),
  touchRecent: (path: string) => req<{ ok: boolean }>("/api/recent", { method: "POST", body: JSON.stringify({ path }) }),
  forgetRecent: (path: string) => req<{ ok: boolean }>("/api/recent", { method: "DELETE", body: JSON.stringify({ path }) }),
  moveFiles: (paths: string[], dest: string, newFolder: string | undefined, mode: "move" | "copy", withLabels: boolean, nameSuffix?: string) => req<FileResult>("/api/files/move", { method: "POST", body: JSON.stringify({ paths, dest, new_folder: newFolder || null, mode, with_labels: withLabels, name_suffix: nameSuffix || null }) }),
  exportLabels: (dest: string, rows: { file: string; class: string; original: string }[]) => req<{ path: string; rows: number }>("/api/export/labels", { method: "POST", body: JSON.stringify({ dest, rows }) }),
  exportZip: (groups: { name: string; paths: string[] }[]) => req<{ id: string; files: number; bytes: number; skipped: number }>("/api/export/zip", { method: "POST", body: JSON.stringify({ groups }) }),
  deleteFiles: (paths: string[], withLabels: boolean) => req<FileResult>("/api/files/delete", { method: "POST", body: JSON.stringify({ paths, with_labels: withLabels }) }),
  renameFile: (path: string, newName: string, withLabels: boolean) => req<FileResult>("/api/files/rename", { method: "POST", body: JSON.stringify({ path, new_name: newName, with_labels: withLabels }) }),
  places: () => req<Places>("/api/fs/places"),
  similarStart: (queries: string[], pool: string[]) => req<{ id: string }>("/api/similar", { method: "POST", body: JSON.stringify({ queries, pool }) }),
  similarGet: (id: string) => req<SimilarJob>(`/api/similar/${id}`),
  getWork: (path: string) => req<{ data: unknown; saved: number | null }>(`/api/work?${qs({ path })}`),
  learn: (name: string, paths: string[]) => req<{ queued: number }>("/api/learn", { method: "POST", body: JSON.stringify({ class: name, paths }) }),
  putWork: (path: string, data: unknown, keepalive = false) => req<{ ok: boolean }>("/api/work", { method: "PUT", body: JSON.stringify({ path, data }), keepalive }),
  makeFolder: (parent: string, name: string) => req<{ path: string }>("/api/files/mkdir", { method: "POST", body: JSON.stringify({ parent, name }) }),
  ops: () => req<{ id: number; ts: number; kind: string; dest: string | null; count: number; undone: boolean }[]>("/api/ops"),
  undoOp: (id: number) => req<{ restored: number; failed: { path: string; reason: string }[] }>(`/api/ops/${id}/undo`, { method: "POST" }),
  nativePick: (start?: string | null) => req<{ path?: string; cancelled?: boolean }>("/api/fs/native-pick", { method: "POST", body: JSON.stringify({ start }) }),
  pickDirs: (path?: string, showHidden = false) => req<PickerListing>(`/api/fs/dirs?${qs({ path, show_hidden: showHidden })}`),
  tree: (path: string) => req<{ path: string; children: TreeChild[] }>(`/api/tree?${qs({ path })}`),
  images: (q: Query, offset: number, limit: number, refresh = false) =>
    req<ImagePage>(`/api/images?${qs({ ...filterParams(q), offset, limit, refresh })}`),
  folder: (path: string, recursive: boolean) => req<{ path: string; total: number; bytes: number }>(`/api/folder?${qs({ path, recursive })}`),
  imagePaths: (q: Query) => req<{ total: number; paths: string[] }>(`/api/image-paths?${qs(filterParams(q))}`),
  info: (path: string) => req<ImageInfo>(`/api/image/info?${qs({ path })}`),
  startScan: (path: string, recursive: boolean, sensitivity: string, apart = false, force = false) => req<ScanStatus>("/api/scan", { method: "POST", body: JSON.stringify({ path, recursive, sensitivity, apart, force, ...getScanOpts() }) }),
  neverGroup: (paths: string[], on = true) => req<{ ok: boolean }>("/api/never-group", { method: "POST", body: JSON.stringify({ paths, on }) }),
  latestScan: (path: string) => req<ScanStatus | null>(`/api/scan/latest?${qs({ path })}`),
  scanStatus: (id: number) => req<ScanStatus>(`/api/scan/${id}`),
  cancelScan: (id: number) => req<ScanStatus>(`/api/scan/${id}/cancel`, { method: "POST" }),
  pauseScan: (id: number) => req<ScanStatus>(`/api/scan/${id}/pause`, { method: "POST" }),
  resumeScan: (id: number) => req<ScanStatus>(`/api/scan/${id}/resume`, { method: "POST" }),
  scanUngrouped: (id: number) => req<{ total: number; members: DupMember[] }>(`/api/scan/${id}/ungrouped`),
  scanGroups: (id: number, offset: number, limit = 500) => req<{ total: number; groups: DupGroup[] }>(`/api/scan/${id}/groups?${qs({ offset, limit })}`),
  thumbUrl: (path: string, px: number, v?: number | string) => `/api/thumb?${qs({ path, px, v })}`,
  imageUrl: (path: string) => `/api/image?${qs({ path })}`,
};
