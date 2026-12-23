import type { ScanStatus } from "../types";

/** One quiet line: how many pictures, how many selected, and the scan only while it is running. */
export function StatusBar({ folder, total, selected, loading, filtered, filteredTotal, scan }: { folder: string | null; total: number; selected: number; loading: boolean; filtered: boolean; filteredTotal: number; scan: ScanStatus | null }) {
  const running = scan?.status === "running";
  const n = filtered ? `${filteredTotal.toLocaleString()} of ${total.toLocaleString()}` : total.toLocaleString();
  return (
    <footer role="status" aria-label="Status" className="flex h-9 shrink-0 items-center gap-4 border-t border-line bg-side px-5 text-[13px] text-ink-dim">
      <span className="tabular">{folder ? `${n} ${total === 1 && !filtered ? "image" : "images"}` : "No folder open"}</span>
      {selected > 0 && <span className="tabular font-medium text-ink">{selected.toLocaleString()} selected</span>}
      {loading && <span>Loading…</span>}
      {running && <span className="mono min-w-0 flex-1 truncate" translate="no" title={scan?.current}>{scan?.paused ? "Paused" : "Scanning"}{scan?.current ? `: ${scan.current}` : "…"}</span>}
    </footer>
  );
}
