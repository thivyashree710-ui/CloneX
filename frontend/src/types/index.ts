export interface Root { id: number; path: string; added_at: number; exists?: boolean }
export interface Session { app: string; version: string; phase: number; home: string; roots: Root[]; recent: string[]; max_page_size: number }
export interface TreeChild { name: string; path: string; image_count: number; has_children: boolean }
export interface ImageItem {
  path: string; name: string; dir: string; rel: string; ext: string; size: number; mtime_ns: number;
  width: number | null; height: number | null; format: string | null; error: string | null;
}
export interface ImagePage { folder: string; total: number; offset: number; limit: number; ext_counts: Record<string, number>; items: ImageItem[] }
export interface ImageInfo extends Partial<ImageItem> { path: string; name: string; folder: string; size: number; sha256?: string | null; hash_error?: string }
export interface PickerListing { path: string; parent: string | null; dirs: { name: string; path: string }[] }
export type SortKey = "name" | "size" | "mtime" | "type" | "folder";
export type ViewMode = "grid" | "list";
export interface Query { folder: string; recursive: boolean; sort: SortKey; order: "asc" | "desc"; ext: string[]; q: string }
export type Sensitivity = "strict" | "balanced" | "loose" | "samevehicle" | "everything" | "label" | "folders" | "vehicle" | "dupeguru" | "modelfree";
export interface ScanStatus {
  id: number; folder: string; recursive: boolean; sensitivity: Sensitivity; status: "running" | "done" | "cancelled" | "error"; phase: "hashing" | "exact" | "hash" | "pixel" | "feature" | "deep" | "closest"; stage_done: number; stage_total: number; thorough: boolean; stage_groups: Record<string, number>;
  total: number; done: number; errors: number; message: string; paused: boolean; current: string; distinct: number; elapsed: number; started: number; finished: number | null;
  restored?: number | null; ungrouped_total?: number; exact_groups: number; exact_files: number; exact_redundant: number; near_groups: number; near_files: number; near_redundant: number;
}
export interface DupMember { path: string; name: string; dir: string; ext: string; size: number; mtime_ns: number; width: number | null; height: number | null; sha256: string; row?: boolean }
export type DupStage = "exact" | "hash" | "pixel" | "feature" | "deep" | "closest";
export interface DupGroup { id: number; method: "exact" | "near"; stage: DupStage; similarity: number; keep: string; members: DupMember[]; title?: string; name?: string; folder?: string; rel?: string; auto?: boolean; hidden?: number; hint?: number }   // name: a group the person made by hand
