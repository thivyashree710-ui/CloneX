import { drag } from "../services/dnd";
import { HomePage } from "./Home";
import { useVirtualizer } from "@tanstack/react-virtual";
import { Check, FolderOpen } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { ImageItem, Root, SortKey, ViewMode } from "../types";
import { bytes, dims, when } from "../services/format";
import { FileName } from "./FileName";
import { Thumb } from "./Thumb";

export interface GalleryProps {
  total: number; getItem: (i: number) => ImageItem | undefined; ensure: (a: number, b: number) => void; view: ViewMode; cardMin: number; fit: "contain" | "cover";
  selected: Set<string>; focusIdx: number | null; scrollTick: number;
  onClickItem: (idx: number, item: ImageItem, e: React.MouseEvent) => void; onToggle: (idx: number, item: ImageItem, shift: boolean) => void; onOpen: (idx: number) => void;
  onContext: (item: ImageItem, idx: number, e: React.MouseEvent) => void; onBlankContext: (e: React.MouseEvent) => void; onDragStart: (item: ImageItem, e: React.DragEvent) => void;
  canAdd: boolean | null; section: "home" | "folders"; search: string; onRemoveRoot: (r: Root) => void; onRemoveCopy: (path: string) => void; onOpenFolder: () => void; roots: Root[]; recent: string[]; onPickFolder: (path: string) => void; sort: SortKey; order: "asc" | "desc"; onSort: (k: SortKey) => void; loading: boolean; error: string | null; hasFolder: boolean; filtered: boolean;
}

function useWidth(el: HTMLDivElement | null) {
  const [w, setW] = useState(900);
  useLayoutEffect(() => {
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setW(e.contentRect.width)); ro.observe(el); setW(el.clientWidth);
    return () => ro.disconnect();
  }, [el]);
  return w;
}

const PAD = 20, GAP = 14, CAPTION = 58, LIST_ROW = 42;
const LIST_COLS = "grid-cols-[20px_32px_minmax(0,1fr)_minmax(0,16%)_92px_76px_52px_148px]";

function Check20({ on, label, onClick, always }: { on: boolean; label: string; onClick: (e: React.MouseEvent) => void; always: boolean }) {
  return (
    <button type="button" role="checkbox" aria-checked={on} aria-label={label} onClick={onClick}
      className={`t-colors absolute top-2 left-2 z-10 flex h-5 w-5 items-center justify-center rounded-xs border ${on ? "border-ink bg-ink text-canvas" : "border-line-strong bg-canvas/80 text-transparent hover:border-ink"} ${on || always ? "opacity-100" : "opacity-0 group-hover:opacity-100 focus-visible:opacity-100"}`}>
      <Check size={13} strokeWidth={3.2} aria-hidden="true" />
    </button>
  );
}

export function Gallery(p: GalleryProps) {
  const scroller = useRef<HTMLDivElement | null>(null);
  const [scrollEl, setScrollEl] = useState<HTMLDivElement | null>(null);
  const width = useWidth(scrollEl);
  const grid = p.view === "grid";
  const usable = Math.max(200, width - PAD * 2);
  const cols = grid ? Math.max(1, Math.floor((usable + GAP) / (p.cardMin + GAP))) : 1;
  const cardW = grid ? (usable - GAP * (cols - 1)) / cols : 0;
  const imgH = Math.round(cardW * 0.75);
  const cardH = imgH + CAPTION;
  const rowH = grid ? cardH + GAP : LIST_ROW;
  const rows = Math.ceil(p.total / cols);
  const virt = useVirtualizer({ count: rows, getScrollElement: () => scroller.current, estimateSize: () => rowH, overscan: 4, paddingStart: grid ? PAD : 0, paddingEnd: grid ? PAD : 0 });
  useEffect(() => { virt.measure(); }, [rowH, cols]); // eslint-disable-line react-hooks/exhaustive-deps
  const vitems = virt.getVirtualItems();
  const first = vitems[0]?.index ?? 0, last = vitems[vitems.length - 1]?.index ?? 0;
  useEffect(() => { if (p.total) p.ensure(first * cols, (last + 1) * cols - 1); }, [first, last, cols, p.total]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (p.focusIdx !== null) virt.scrollToIndex(Math.floor(p.focusIdx / cols), { align: "auto" }); }, [p.scrollTick]); // eslint-disable-line react-hooks/exhaustive-deps
  const anySelected = p.selected.size > 0;
  const thumbPx = cardW > 260 ? 720 : 480;

  if (!p.hasFolder) return <HomePage section={p.section} search={p.search} onRemoveRoot={p.onRemoveRoot} canAdd={p.canAdd} onRemoveCopy={p.onRemoveCopy} onOpen={p.onOpenFolder} roots={p.roots} recent={p.recent} onPick={p.onPickFolder} />;
  if (p.error) return <Empty title="This folder can’t be opened" text={p.error} danger />;
  if (p.total === 0) return <Empty title={p.loading ? "Loading…" : p.filtered ? "No images match your search" : "No images in this folder"} text={p.loading ? "" : p.filtered ? "Clear the search or file-type filter to see everything." : "Supported types: JPG, PNG, BMP, TIFF, WEBP, GIF. Try View › Include Subfolders."} />;

  const SortHead = ({ k, label, cls = "" }: { k: SortKey; label: string; cls?: string }) => (
    <button type="button" onClick={() => p.onSort(k)} aria-sort={p.sort === k ? (p.order === "asc" ? "ascending" : "descending") : "none"}
      className={`t-colors truncate text-left hover:text-ink ${cls} ${p.sort === k ? "text-ink" : ""}`}>{label}{p.sort === k ? (p.order === "asc" ? " ↑" : " ↓") : ""}</button>
  );

  return (
    <div id="workspace" className="flex min-h-0 min-w-0 flex-1 flex-col bg-canvas">
      {!grid && (
        <div className={`grid ${LIST_COLS} items-center gap-3 border-b border-line bg-canvas px-5 py-2 text-[13px] font-medium text-ink-dim`}>
          <span /><span /><SortHead k="name" label="Name" /><SortHead k="folder" label="Folder" /><span>Resolution</span><SortHead k="size" label="Size" /><SortHead k="type" label="Type" /><SortHead k="mtime" label="Modified" />
        </div>
      )}
      <div ref={(n) => { scroller.current = n; setScrollEl(n); }} className="min-h-0 flex-1 overflow-auto [overscroll-behavior:contain]" onContextMenu={p.onBlankContext} role="listbox" data-cols={cols} aria-multiselectable="true" aria-label={`Images, ${p.total.toLocaleString()} items`}>
        <div style={{ height: virt.getTotalSize(), position: "relative", width: "100%" }}>
          {vitems.map((vr) => (
            <div key={vr.key} role="presentation" style={{ position: "absolute", top: 0, left: 0, width: "100%", height: vr.size, transform: `translateY(${vr.start}px)`, ...(grid ? { display: "grid", gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`, columnGap: GAP, padding: `0 ${PAD}px` } : {}) }}>
              {Array.from({ length: cols }, (_, c) => {
                const idx = vr.index * cols + c; if (idx >= p.total) return null;
                const it = p.getItem(idx);
                if (!it) return grid ? <div key={idx} style={{ height: cardH }} className="animate-pulse rounded-md border border-line bg-card/60" /> : <div key={idx} style={{ height: LIST_ROW }} />;
                const sel = p.selected.has(it.path), foc = p.focusIdx === idx;
                const toggle = (e: React.MouseEvent) => { e.stopPropagation(); p.onToggle(idx, it, e.shiftKey); };
                if (grid) return (
                  <div key={it.path} role="option" aria-selected={sel} aria-label={`${it.name}, ${dims(it.width, it.height)}, ${bytes(it.size)}`} onClick={(e) => p.onClickItem(idx, it, e)} onDoubleClick={() => p.onOpen(idx)} draggable onDragStart={(e) => p.onDragStart(it, e)} onDragEnd={() => { drag.paths = []; }} onContextMenu={(e) => p.onContext(it, idx, e)} style={{ height: cardH }}
                    className={`group relative flex min-w-0 cursor-default flex-col overflow-hidden rounded-md border t-colors ${sel ? "border-ink bg-card-hi shadow-[0_0_0_1px_var(--color-ink)]" : foc ? "border-line-strong bg-card-hi" : "border-line bg-card hover:border-line-strong hover:bg-card-hi"}`}>
                    <Check20 on={sel} always={anySelected} label={`${sel ? "Deselect" : "Select"} ${it.name}`} onClick={toggle} />
                    <span className="absolute top-2 right-2 z-10 rounded-xs bg-canvas/75 px-1.5 py-px text-[13px] font-medium text-ink-dim">{it.ext.toUpperCase()}</span>
                    <div style={{ height: imgH }} className="relative shrink-0 bg-mat"><Thumb item={it} px={thumbPx} fit={p.fit} className={`absolute inset-0 h-full w-full ${p.fit === "contain" ? "p-2.5" : ""}`} /></div>
                    <div className="flex min-w-0 flex-1 flex-col justify-center gap-0.5 px-3">
                      <FileName name={it.name} className="mono text-[13px] leading-[19px] text-ink" />
                      <div className="tabular flex justify-between text-[13px] leading-[19px] text-ink-dim"><span>{dims(it.width, it.height)}</span><span>{bytes(it.size)}</span></div>
                    </div>
                  </div>
                );
                return (
                  <div key={it.path} role="option" aria-selected={sel} onClick={(e) => p.onClickItem(idx, it, e)} onDoubleClick={() => p.onOpen(idx)} draggable onDragStart={(e) => p.onDragStart(it, e)} onDragEnd={() => { drag.paths = []; }} onContextMenu={(e) => p.onContext(it, idx, e)} title={it.path} style={{ height: LIST_ROW }}
                    className={`t-colors grid ${LIST_COLS} cursor-default items-center gap-3 px-5 ${sel ? "bg-card-hi shadow-[inset_2px_0_0_var(--color-ink)]" : foc ? "bg-card" : "hover:bg-panel"}`}>
                    <button type="button" role="checkbox" aria-checked={sel} aria-label={`${sel ? "Deselect" : "Select"} ${it.name}`} onClick={toggle}
                      className={`t-colors flex h-[18px] w-[18px] items-center justify-center rounded-xs border ${sel ? "border-ink bg-ink text-canvas" : "border-line-strong text-transparent hover:border-ink"}`}><Check size={12} strokeWidth={3.2} aria-hidden="true" /></button>
                    <div className="relative h-7 w-7 overflow-hidden rounded-xs bg-mat"><Thumb item={it} px={96} fit="cover" className="absolute inset-0 h-full w-full" /></div>
                    <FileName name={it.name} className="mono text-[14px] text-ink" tail={14} />
                    <span className="truncate text-ink-dim">{it.rel === "." ? "—" : it.rel}</span>
                    <span className="tabular text-ink-dim">{dims(it.width, it.height)}</span>
                    <span className="tabular text-ink-dim">{bytes(it.size)}</span>
                    <span className="text-ink-dim">{it.ext.toUpperCase()}</span>
                    <span className="tabular truncate text-ink-dim">{when(it.mtime_ns)}</span>
                  </div>
                );
              })}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

function Empty({ title, text, danger }: { title: string; text: string; danger?: boolean }) {
  return (
    <div id="workspace" className="flex flex-1 flex-col items-center justify-center gap-2 px-6 text-center">
      <FolderOpen size={36} strokeWidth={1.3} aria-hidden="true" className={danger ? "text-danger" : "text-ink-faint"} />
      <h2 className="text-[16px]">{title}</h2>
      {text && <p className="max-w-sm text-ink-dim">{text}</p>}
    </div>
  );
}
