// Extra scan options kept in the browser: 90-degree rotation scan and the loader's file-size limits (KB, 0 = no limit).
export type ScanOpts = { rotations: boolean; min_kb: number; max_kb: number };
const KEY = "dif.scanopts";
export const getScanOpts = (): ScanOpts => {
  try { const o = JSON.parse(localStorage.getItem(KEY) || "{}"); return { rotations: !!o.rotations, min_kb: Math.max(0, +o.min_kb || 0), max_kb: Math.max(0, +o.max_kb || 0) }; }
  catch { return { rotations: false, min_kb: 0, max_kb: 0 }; }
};
export const setScanOpts = (o: ScanOpts) => { try { localStorage.setItem(KEY, JSON.stringify(o)); } catch { /* private mode */ } };
