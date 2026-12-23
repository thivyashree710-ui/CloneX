import { ArrowUpDown, FolderInput, FolderPlus, ListFilter, Pencil, RefreshCw, SlidersHorizontal, SquareCheckBig, Trash2, X } from "lucide-react";
import type { Query, SortKey } from "../types";
import { Btn, Menu, MenuItem, MenuLabel, MenuSep } from "./ui";

const SORTS: [SortKey, string][] = [["name", "Name"], ["size", "File size"], ["mtime", "Date modified"], ["type", "Type"], ["folder", "Folder"]];
const Sep = () => <span aria-hidden="true" className="mx-1.5 h-5 w-px shrink-0 bg-line" />;

export function CommandBar(p: {
  query: Query | null; setQuery: (f: (q: Query) => Query) => void; extCounts: Record<string, number>; total: number; selectedCount: number;
  cardMin: number; setCardMin: (n: number) => void; fit: "contain" | "cover"; setFit: (f: "contain" | "cover") => void;
  onOpenFolder: () => void; onAction: (kind: "move" | "delete" | "rename") => void; onSelectAll: () => void; onClearSelection: () => void; onRefresh: () => void;
}) {
  const q = p.query; const has = !!q;
  const allSelected = p.total > 0 && p.selectedCount >= p.total;
  const exts = Object.keys(p.extCounts).sort();
  const filterCount = q ? q.ext.length : 0;
  const sortLabel = SORTS.find(([k]) => k === q?.sort)?.[1] ?? "Name";
  return (
    <div role="toolbar" aria-label="Actions" className="@container flex h-11 shrink-0 items-center border-y border-line bg-panel px-4">
      {/* Primary */}
      <Btn variant="primary" icon={<FolderPlus size={15} />} onClick={p.onOpenFolder}>Open folder</Btn>
      <Sep />
      {/* Selection */}
      <Btn variant="ghost" icon={<SquareCheckBig size={15} />} disabled={!has || p.total === 0} onClick={allSelected ? p.onClearSelection : p.onSelectAll}>{allSelected ? "Select none" : "Select all"}</Btn>
      {p.selectedCount > 0 && (
        <span className="ml-1 inline-flex h-7 items-center gap-1 rounded-sm bg-ink pr-1 pl-2.5 text-[14px] font-semibold text-canvas" aria-live="polite">
          <span className="tabular">{p.selectedCount.toLocaleString()}</span>&nbsp;selected
          <button type="button" aria-label="Clear selection" onClick={p.onClearSelection} className="ml-0.5 flex h-5 w-5 items-center justify-center rounded-xs hover:bg-canvas/15"><X size={13} aria-hidden="true" /></button>
        </span>
      )}
      {p.selectedCount > 0 && <>
        <Btn variant="secondary" className="ml-1.5" icon={<FolderInput size={15} />} onClick={() => p.onAction("move")}>Move or copy…</Btn>
        {p.selectedCount === 1 && <Btn variant="ghost" icon={<Pencil size={15} />} onClick={() => p.onAction("rename")}>Rename…</Btn>}
        <Btn variant="ghost" icon={<Trash2 size={15} />} onClick={() => p.onAction("delete")}>Delete…</Btn>
      </>}
      <div className="ml-auto flex items-center gap-0.5">
        <Menu label="Sort" icon={<ArrowUpDown size={15} />} text={sortLabel} width={200} align="right">
          {() => (<>
            <MenuLabel>Sort by</MenuLabel>
            {SORTS.map(([k, l]) => <MenuItem key={k} role="menuitemradio" checked={q?.sort === k} disabled={!has} onSelect={() => p.setQuery((o) => ({ ...o, sort: k }))}>{l}</MenuItem>)}
            <MenuSep />
            <MenuItem role="menuitemradio" checked={q?.order === "asc"} disabled={!has} onSelect={() => p.setQuery((o) => ({ ...o, order: "asc" }))}>Ascending</MenuItem>
            <MenuItem role="menuitemradio" checked={q?.order === "desc"} disabled={!has} onSelect={() => p.setQuery((o) => ({ ...o, order: "desc" }))}>Descending</MenuItem>
          </>)}
        </Menu>
        <Menu label="Filter by file type" icon={<ListFilter size={15} />} text="Filter" badge={filterCount || null} width={220} align="right">
          {() => (<>
            <MenuLabel>File type</MenuLabel>
            {exts.length === 0 && <div className="px-2 pb-2 text-ink-dim">No images in this folder.</div>}
            {exts.map((e) => {
              const on = !!q?.ext.includes(e);
              return <MenuItem key={e} role="menuitemcheckbox" checked={on} disabled={!has} hint={p.extCounts[e].toLocaleString()} onSelect={() => p.setQuery((o) => ({ ...o, ext: on ? o.ext.filter((x) => x !== e) : [...o.ext, e] }))}>.{e}</MenuItem>;
            })}
            {filterCount > 0 && (<><MenuSep /><MenuItem icon={<X size={14} />} onSelect={() => p.setQuery((o) => ({ ...o, ext: [] }))}>Clear file types</MenuItem></>)}
          </>)}
        </Menu>
        <Menu label="View options" icon={<SlidersHorizontal size={15} />} text="View" width={248} align="right">
          {(close) => (<>
            <MenuLabel>Thumbnail size</MenuLabel>
            <div className="px-2 pb-2">
              <input type="range" name="thumb-size" aria-label="Thumbnail size" min={150} max={320} step={10} value={p.cardMin} onChange={(e) => p.setCardMin(+e.target.value)} className="w-full accent-[var(--color-ink)]" />
              <div className="tabular flex justify-between text-[13px] text-ink-dim"><span>Compact</span><span>{p.cardMin}&nbsp;px</span><span>Large</span></div>
            </div>
            <MenuSep />
            <MenuLabel>Image framing</MenuLabel>
            <MenuItem role="menuitemradio" checked={p.fit === "contain"} onSelect={() => p.setFit("contain")}>Show whole image</MenuItem>
            <MenuItem role="menuitemradio" checked={p.fit === "cover"} onSelect={() => p.setFit("cover")}>Fill Frame (Crops)</MenuItem>
            <MenuSep />
            <MenuItem role="menuitemcheckbox" checked={!!q?.recursive} disabled={!has} onSelect={() => p.setQuery((o) => ({ ...o, recursive: !o.recursive }))}>Include subfolders</MenuItem>
            <MenuItem icon={<RefreshCw size={14} />} disabled={!has} onSelect={() => { p.onRefresh(); close(); }}>Rescan Folder from Disk</MenuItem>
          </>)}
        </Menu>
      </div>
    </div>
  );
}
