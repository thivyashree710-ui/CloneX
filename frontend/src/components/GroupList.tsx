import { Check, ChevronDown, ChevronLeft, ChevronRight, Copy, Star } from "lucide-react";
import { Fragment, useCallback, useEffect, useRef, useState } from "react";
import type { DupGroup } from "../types";
import { bytes, dims } from "../services/format";
import { getZoom, wheelFactor } from "../services/zoom";
import { asItem, label, STAGE_HELP } from "./DuplicateFinder";
import { Thumb } from "./Thumb";
import { Btn } from "./ui";
import { NameDialog } from "./NameDialog";

/** Thumbnail size in the groups: 96 px is "100%". Zoom with the buttons, + and -, or Ctrl + mouse wheel. */
export const THUMB_BASE = 96, THUMB_MIN = 40, THUMB_MAX = 960;   // 40 to 960 px = 42% to 1000%
export const clampThumb = (n: number) => Math.round(Math.min(THUMB_MAX, Math.max(THUMB_MIN, n)) * 100) / 100;

/** Left column, under the Library: pick a group by its number from a dropdown. */
export function GroupPicker(p: { groups: DupGroup[]; activeId: number | null; setActiveId: (id: number) => void; labelled: number; total: number; doneCount: number; hideDone: boolean; setHideDone: (b: boolean) => void }) {
  const pct = p.total ? Math.round((p.labelled / p.total) * 100) : 0;
  const i = p.groups.findIndex((g) => g.id === p.activeId);
  const step = (d: number) => { const g = p.groups[Math.min(p.groups.length - 1, Math.max(0, (i < 0 ? 0 : i) + d))]; if (g) p.setActiveId(g.id); };
  return (
    <section aria-label="Choose a group" className="shrink-0 border-t border-line px-4 py-3">
      <label htmlFor="group-pick" className="mb-1.5 block text-[13px] font-medium text-ink-dim">Duplicate group</label>
      {!p.groups.length ? <p className="text-[13px] text-ink-dim">{p.total > 0 ? "Every group is marked done." : "Groups appear here after a scan."}</p> : (
        <div className="flex items-center gap-1.5">
          <button type="button" aria-label="Previous group" disabled={i <= 0} onClick={() => step(-1)} className="flex h-8 w-8 shrink-0 items-center justify-center rounded-sm border border-line bg-card enabled:hover:bg-panel disabled:opacity-40"><ChevronLeft size={16} /></button>
          <div className="relative min-w-0 flex-1">
            <select id="group-pick" value={p.activeId ?? ""} onChange={(e) => p.setActiveId(Number(e.target.value))} className="h-8 w-full appearance-none truncate rounded-sm border border-line bg-card pr-7 pl-2.5 text-[14px] text-ink">
              {i < 0 && <option value="">Choose a group…</option>}
              {p.groups.map((g) => <option key={g.id} value={g.id}>{g.name ?? g.rel ?? `Group ${g.id}`} · {g.members.length} pictures</option>)}
            </select>
            <ChevronDown size={14} aria-hidden="true" className="pointer-events-none absolute top-1/2 right-2 -translate-y-1/2 text-ink-dim" />
          </div>
          <button type="button" aria-label="Next group" disabled={i >= p.groups.length - 1} onClick={() => step(1)} className="flex h-8 w-8 shrink-0 items-center justify-center rounded-sm border border-line bg-card enabled:hover:bg-panel disabled:opacity-40"><ChevronRight size={16} /></button>
        </div>)}
      {p.total > 0 && (
        <div className="mt-3.5">
          <div className="mb-1 flex items-baseline justify-between text-[13px]"><span className="font-medium">Labelled</span><span className="tabular text-ink-dim">{p.labelled.toLocaleString()} of {p.total.toLocaleString()} · {pct}%</span></div>
          <div role="progressbar" aria-label="Pictures labelled" aria-valuemin={0} aria-valuemax={p.total} aria-valuenow={p.labelled} className="h-1.5 overflow-hidden rounded-full bg-line"><div style={{ width: `${pct}%` }} className="h-full rounded-full bg-ok transition-[width] duration-300" /></div>
          <label className="mt-2.5 flex cursor-pointer items-center gap-2 text-[13px] text-ink-dim select-none"><input type="checkbox" checked={p.hideDone} onChange={(e) => p.setHideDone(e.target.checked)} className="accent-[var(--color-ink)]" />Hide groups marked done{p.doneCount ? ` (${p.doneCount})` : ""}</label>
        </div>)}
    </section>
  );
}

/** Only the groups near the screen draw their pictures; the others are an empty space of exactly the right height. This keeps the page fast with many thousands of pictures. */
function LazyRow({ root, n, px, cols, eager, render }: { root: HTMLElement | null; n: number; px: number; cols: number; eager: boolean; render: () => React.ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const [vis, setVis] = useState(eager);
  useEffect(() => {
    const el = box.current;
    if (typeof IntersectionObserver === "undefined") { setVis(true); return; }
    if (!el || !root) return;
    const io = new IntersectionObserver((es) => { for (const e of es) setVis(e.isIntersecting); }, { root, rootMargin: "1400px 0px 1400px 0px" });
    io.observe(el);
    return () => io.disconnect();
  }, [root]);
  const rows = Math.ceil(n / Math.max(1, cols));
  return <div ref={box} data-lazy={vis ? "on" : "off"} style={vis ? undefined : { height: rows * px + Math.max(0, rows - 1) * 6 }}>{vis ? render() : null}</div>;
}

export type Preview = { gid: number; path: string } | null;

/** Centre: every duplicate group in one scrolling list (no pages). Click a picture to preview it on the left; drag a box over pictures to select them. */
/** Pictures in the order shown: the scan's vehicle-by-vehicle order when it has rows, otherwise the one to keep first. */
const inOrder = (g: DupGroup, keep: string) => g.members.some((m) => m.row) ? g.members : [...g.members].sort((a, b) => Number(b.path === keep) - Number(a.path === keep));

export function GroupList(p: { sortBy: string; onFindSimilar: () => void; isUncertain: (g: DupGroup) => boolean; onApprove: (g: DupGroup) => void; onReject: (g: DupGroup) => void; thumbPx: number; setThumbPx: (f: (n: number) => number) => void; onCompare: (g: DupGroup) => void; canDeleteCopies: boolean; onDeleteExtras: (paths: string[]) => void; done: Set<number>; onToggleDone: (id: number) => void; onMerge: (from: number, to: number) => void; onMovePaths: (paths: Set<string>, target: number | "new") => void; onNoMatch: (paths: Set<string>) => void; classes: string[]; classCounts: Map<string, number>; onPickClass: (name: string) => void; onClassifyGroup: (id: number, name: string) => void; onPutClass: (name: string, paths?: Set<string>, gid?: number) => void; onCopyPaths: (paths: string[]) => void; suggestions: Map<number, { cls: string; conf: number; second: string; secondConf: number; folder?: boolean }>; onEditClasses: () => void; onDownloadList: (paths: string[]) => void; mergeTargets: DupGroup[]; onContext: (e: React.MouseEvent, path: string) => void; onPutBack: (paths: Set<string>) => void; onDelete: (id: number) => void; onRename: (id: number, name: string) => void; groups: DupGroup[]; activeId: number | null; setActiveId: (id: number) => void; selected: Set<string>; setSelected: (f: (s: Set<string>) => Set<string>) => void; keeps: Record<number, string>; preview: Preview; setPreview: (v: Preview) => void; status: "idle" | "running" | "done" }) {
  const px = p.thumbPx;
  const [renaming, setRenaming] = useState<DupGroup | null>(null);
  const [dragOverGid, setDragOverGid] = useState<number | null>(null);
  const [dragOverRow, setDragOverRow] = useState<string | null>(null);
  const dragData = useRef<{ fromGid: number; paths: string[] } | null>(null);
  const [rowOverrides, setRowOverrides] = useState<Record<number, DupGroup["members"]>>({});
  const membersOf = (g: DupGroup) => {
    const ov = rowOverrides[g.id];
    if (!ov) return inOrder(g, keepOf(g));
    const live = new Map(g.members.map((m) => [m.path, m]));
    const seen = new Set<string>();
    const kept: DupGroup["members"] = [];
    for (const m of ov) {
      const cur = live.get(m.path);
      if (cur) { kept.push({ ...cur, row: m.row }); seen.add(m.path); }
    }
    for (const m of inOrder(g, keepOf(g))) {
      if (!seen.has(m.path)) kept.push(m);
    }
    return kept;
  };
  const rowsOf = (g: DupGroup) => {
    const ms = membersOf(g), rows: DupGroup["members"][] = [];
    for (const m of ms) {
      if (m.row || !rows.length) rows.push([m]);
      else rows[rows.length - 1].push(m);
    }
    return rows;
  };
  const moveToRow = (g: DupGroup, paths: string[], targetPath: string) => {
    const cur = [...membersOf(g)], movingSet = new Set(paths);
    if (movingSet.has(targetPath)) return;
    const moving: DupGroup["members"] = [];
    const rest: DupGroup["members"] = [];
    for (let i = 0; i < cur.length; i++) {
      const m = cur[i];
      if (movingSet.has(m.path)) {
        moving.push({ ...m, row: false });
        if (m.row && i + 1 < cur.length && !movingSet.has(cur[i + 1].path)) cur[i + 1] = { ...cur[i + 1], row: true };
      } else rest.push(m);
    }
    const idx = rest.findIndex((m) => m.path === targetPath);
    if (idx < 0) return;
    rest.splice(idx + 1, 0, ...moving);
    setRowOverrides((prev) => ({ ...prev, [g.id]: rest }));
  };
  const folderView = p.groups.some((g) => g.folder);
  /** What "Merge into" and "Move to" offer: class names only (plus any other name you gave a group), never "Group 4". */
  const targetNames = (() => { const seen = new Set(p.classes.map((c) => c.toLowerCase())); return [...p.classes, ...p.mergeTargets.filter((x) => x.name && !x.auto && !seen.has(x.name.toLowerCase())).map((x) => x.name!)]; })();
  const ref = useRef<HTMLDivElement | null>(null);
  const [rootEl, setRootEl] = useState<HTMLDivElement | null>(null);
  const setRoot = useCallback((el: HTMLDivElement | null) => { ref.current = el; setRootEl(el); }, []);
  useEffect(() => {
    if (!rootEl) return;
    const onWinDragOver = (e: DragEvent) => {
      if (!dragData.current && !e.dataTransfer?.types.includes("application/x-clonex-paths")) return;
      const r = rootEl.getBoundingClientRect();
      if (e.clientY < r.top + 120) rootEl.scrollTop -= 24;
      else if (e.clientY > r.bottom - 120) rootEl.scrollTop += 24;
    };
    const onWinDragEnd = () => { dragData.current = null; setDragOverGid(null); setDragOverRow(null); };
    window.addEventListener("dragover", onWinDragOver);
    window.addEventListener("dragend", onWinDragEnd);
    return () => { window.removeEventListener("dragover", onWinDragOver); window.removeEventListener("dragend", onWinDragEnd); };
  }, [rootEl]);
  useEffect(() => { ref.current?.scrollTo({ top: 0 }); }, [p.sortBy]);   // a new sort order starts at the top, so its first groups are what you see
  const [cols, setCols] = useState(8);           // how many pictures fit in one row (the pictures are squares, so the height of a group is known without drawing it)
  useEffect(() => {
    const el = rootEl; if (!el) return;
    const measure = () => setCols(Math.max(1, Math.floor((el.clientWidth - 48 + 6) / (px + 6))));
    measure();
    const ro = new ResizeObserver(measure); ro.observe(el);
    return () => ro.disconnect();
  }, [rootEl, px]);
  const pickedPaths = p.groups.flatMap((g) => g.members.filter((m) => p.selected.has(m.path)).map((m) => m.path));
  const pickedGroups = p.groups.filter((g) => g.members.some((m) => p.selected.has(m.path))).length;
  const pickedList = p.groups.filter((g) => g.members.some((m) => p.selected.has(m.path)));
  /** Merge every group that has a picked picture into the first of them (the pictures of the others move over). */
  const mergePicked = () => {
    const [target, ...rest] = pickedList; if (!target || !rest.length) return;
    const paths = new Set(rest.flatMap((g) => g.members.filter((m) => p.selected.has(m.path)).map((m) => m.path)));
    p.onMovePaths(paths, target.id);
  };
  const keepOf = (g: DupGroup) => p.keeps[g.id] ?? g.keep;
  // Press on a group's tick box and drag over other groups: every group you pass is ticked (or unticked, when you started on a ticked one).
  const tickDrag = useRef(false);
  const startGroupDrag = (g: DupGroup, e: React.PointerEvent) => {
    if (e.button !== 0 || e.shiftKey || e.ctrlKey || e.metaKey) return;
    e.stopPropagation();
    const base = new Set(p.selected), mode = g.members.every((m) => base.has(m.path)) ? "remove" : "add";
    const list = p.groups, a = list.findIndex((x) => x.id === g.id), scroller = ref.current;
    let moved = false, lx = e.clientX, ly = e.clientY;
    const apply = () => {
      const row = document.elementFromPoint(lx, ly)?.closest<HTMLElement>("[data-gid]"); if (!row) return;
      const b = list.findIndex((x) => x.id === Number(row.dataset.gid)); if (b < 0) return;
      if (b !== a) moved = true;
      if (!moved) return;
      const [lo, hi] = a < b ? [a, b] : [b, a], n = new Set(base);
      list.slice(lo, hi + 1).forEach((x) => x.members.forEach((m) => (mode === "add" ? n.add(m.path) : n.delete(m.path))));
      p.setSelected(() => n);
      anchorG.current = g.id;
    };
    const mv = (ev: PointerEvent) => { lx = ev.clientX; ly = ev.clientY; apply(); };
    const timer = window.setInterval(() => {                         // near the top or bottom edge: keep scrolling so far-away groups can be reached
      if (!scroller) return;
      const r = scroller.getBoundingClientRect();
      if (ly < r.top + 40) scroller.scrollTop -= 18; else if (ly > r.bottom - 40) scroller.scrollTop += 18; else return;
      apply();
    }, 40);
    const end = () => {
      window.clearInterval(timer); window.removeEventListener("pointermove", mv); window.removeEventListener("pointerup", end); window.removeEventListener("pointercancel", end);
      if (moved) { tickDrag.current = true; window.setTimeout(() => { tickDrag.current = false; }, 60); }   // the click that follows a drag must not tick again
    };
    window.addEventListener("pointermove", mv); window.addEventListener("pointerup", end); window.addEventListener("pointercancel", end);
  };
  const anchorG = useRef<number | null>(null);      // the group you ticked last: Shift + click on another group ticks everything in between
  const tickGroup = (g: DupGroup, e: React.MouseEvent) => {
    e.stopPropagation();
    if (tickDrag.current) return;
    const idx = p.groups.findIndex((x) => x.id === g.id), a = anchorG.current === null ? -1 : p.groups.findIndex((x) => x.id === anchorG.current);
    if (e.shiftKey && a >= 0) {
      const [lo, hi] = a < idx ? [a, idx] : [idx, a];
      p.setSelected((s) => { const n = new Set(s); p.groups.slice(lo, hi + 1).forEach((x) => x.members.forEach((m) => n.add(m.path))); return n; });
    } else {
      const all = g.members.every((m) => p.selected.has(m.path));      // Ctrl + click, or a plain click: only this group, so groups with a gap between them work
      setGroup(g, all ? "none" : "all");
    }
    anchorG.current = g.id;
    (e.currentTarget as HTMLElement).blur();
  };
  const toggle = (path: string) => p.setSelected((s) => { const n = new Set(s); if (n.has(path)) n.delete(path); else n.add(path); return n; });
  const setGroup = (g: DupGroup, only: "all" | "extras" | "none") => p.setSelected((s) => { const n = new Set(s); g.members.forEach((m) => { if (only === "none" || (only === "extras" && m.path === keepOf(g))) n.delete(m.path); else n.add(m.path); }); return n; });

  // when another group becomes the open one (for example after "put the group in a class"), scroll it into view below the bars at the top
  useEffect(() => {
    const root = ref.current; if (!root || p.activeId === null) return;
    requestAnimationFrame(() => root.querySelector<HTMLElement>(`[data-gid="${p.activeId}"]`)?.scrollIntoView({ block: "nearest" }));
  }, [p.activeId]);   // eslint-disable-line react-hooks/exhaustive-deps

  // ---- arrow keys walk through ALL the pictures, one after the other, across groups (Page Up/Down jump a group)
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const t = e.target as HTMLElement | null;
      if (t && ((/^INPUT$/.test(t.tagName) && (t as HTMLInputElement).type !== "checkbox") || /^(SELECT|TEXTAREA)$/.test(t.tagName) || t.closest('[role="treeitem"]'))) return;
      if (document.querySelector('[aria-modal="true"], [role="menu"]')) return;
      const root = ref.current; if (!root) return;
      const k = e.key, isSpace = k === " ";
      if (!["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End", "PageUp", "PageDown"].includes(k) && !isSpace) return;
      if (isSpace && (t?.closest("button, a") || (t as HTMLInputElement | null)?.type === "checkbox")) return;
      // Work from the data, not from what is drawn: groups far from the screen are not drawn (see LazyRow)
      const gs = p.groups.filter((g) => g.members.length);
      if (!gs.length) return;
      const lists = gs.map((g) => [...g.members].sort((x, y) => Number(y.path === keepOf(g)) - Number(x.path === keepOf(g))).map((m) => m.path));
      let gi = -1, ii = -1;
      const cur = p.preview?.path;
      if (cur) lists.forEach((l, a) => { const b = l.indexOf(cur); if (b >= 0) { gi = a; ii = b; } });
      if (gi < 0) { gi = Math.max(0, gs.findIndex((g) => g.id === p.activeId)); ii = 0; if (isSpace) return; }
      e.preventDefault();
      if (isSpace) { toggle(lists[gi][ii]); return; }
      const n = lists[gi].length, col = ii % cols;
      const lastRow = (len: number) => Math.floor((len - 1) / cols);
      let ng = gi, ni = ii;
      if (k === "ArrowRight") { if (ii < n - 1) ni = ii + 1; else if (gi < lists.length - 1) { ng = gi + 1; ni = 0; } }
      else if (k === "ArrowLeft") { if (ii > 0) ni = ii - 1; else if (gi > 0) { ng = gi - 1; ni = lists[ng].length - 1; } }
      else if (k === "ArrowDown") {
        if (ii + cols < n) ni = ii + cols;
        else if (Math.floor(ii / cols) < lastRow(n)) ni = n - 1;                       // a shorter last row below
        else if (gi < lists.length - 1) { ng = gi + 1; ni = Math.min(col, lists[ng].length - 1); }
      } else if (k === "ArrowUp") {
        if (ii - cols >= 0) ni = ii - cols;
        else if (gi > 0) { ng = gi - 1; const m = lists[ng].length; ni = Math.min(lastRow(m) * cols + col, m - 1); }
      } else if (k === "Home") { ng = 0; ni = 0; } else if (k === "End") { ng = lists.length - 1; ni = lists[ng].length - 1; }
      else if (k === "PageDown") { ng = Math.min(lists.length - 1, gi + 1); ni = 0; } else if (k === "PageUp") { ng = Math.max(0, gi - 1); ni = 0; }
      // bring a picture into view even when its group is not drawn yet: scroll to the group first, then to the picture
      const reveal = (path: string, gid: number) => {
        const find = () => root.querySelector<HTMLElement>(`[data-path="${CSS.escape(path)}"]`);
        const el = find(); if (el) { el.scrollIntoView({ block: "nearest" }); return; }
        root.querySelector<HTMLElement>(`[data-gid="${gid}"]`)?.scrollIntoView({ block: "nearest" });
        requestAnimationFrame(() => requestAnimationFrame(() => find()?.scrollIntoView({ block: "nearest" })));
      };
      if (e.shiftKey && (k === "ArrowUp" || k === "ArrowDown" || k === "PageUp" || k === "PageDown")) {   // Shift + down takes whole groups, Shift + up unselects them again
        ng = Math.max(0, Math.min(lists.length - 1, gi + (k === "ArrowDown" || k === "PageDown" ? 1 : -1))); ni = 0;
        const gid2 = gs[ng].id, first = lists[ng][0];
        if (anchorG.current === null) anchorG.current = gs[gi].id;
        p.setActiveId(gid2); p.setPreview({ gid: gid2, path: first });
        const down = k === "ArrowDown" || k === "PageDown";   // Shift + down takes this group and the next one; Shift + up lets go of the group you are on and moves up
        p.setSelected((s) => { const x = new Set(s); if (down) [gi, ng].forEach((q) => lists[q].forEach((pp) => x.add(pp))); else lists[gi].forEach((pp) => x.delete(pp)); return x; });
        requestAnimationFrame(() => reveal(first, gid2));
        return;
      }
      const path = lists[ng][ni], gid = gs[ng].id;
      p.setActiveId(gid); p.setPreview({ gid, path });
      if (e.shiftKey) p.setSelected((s) => new Set(s).add(lists[gi][ii]).add(path));
      requestAnimationFrame(() => reveal(path, gid));
    };
    window.addEventListener("keydown", h); return () => window.removeEventListener("keydown", h);
  });   // no dependency list: it reads the newest state on every key press

  // ---- zoom the thumbnails: Ctrl + wheel over the list, or + / - / 0 on the keyboard
  const zoomRef = useRef(p.setThumbPx); zoomRef.current = p.setThumbPx;
  useEffect(() => {
    const el = ref.current; if (!el) return;
    const wheel = (e: WheelEvent) => { if (!(e.ctrlKey || e.metaKey)) return; e.preventDefault(); const f = wheelFactor(e); if (f !== 1) zoomRef.current((n) => clampThumb(n * f)); };
    el.addEventListener("wheel", wheel, { passive: false });
    const key = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const t = e.target as HTMLElement | null;
      if (t && (/^(INPUT|SELECT|TEXTAREA)$/.test(t.tagName) || t.closest('[role="treeitem"]'))) return;
      if (document.querySelector('[aria-modal="true"], [role="menu"]')) return;
      if (e.key === "+" || e.key === "=") zoomRef.current((n) => clampThumb(n * 1.2));
      else if (e.key === "-" || e.key === "_") zoomRef.current((n) => clampThumb(n / 1.2));
      else if (e.key === "0") zoomRef.current(() => THUMB_BASE);
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", key);
    return () => { el.removeEventListener("wheel", wheel); window.removeEventListener("keydown", key); };
  }, []);

  // ---- drag a box over pictures to select them (hold Ctrl to flip them instead)
  const drag = useRef<{ x: number; y: number; on: boolean; flip: boolean } | null>(null);
  const hotRef = useRef<Set<string>>(new Set());
  const [band, setBand] = useState<{ x1: number; y1: number; x2: number; y2: number } | null>(null);
  const [hot, setHot] = useState<Set<string>>(new Set());
  const suppress = useRef(false);
  const pt = (e: React.PointerEvent) => { const r = ref.current!.getBoundingClientRect(); const z = getZoom(); return { x: (e.clientX - r.left) / z + ref.current!.scrollLeft, y: (e.clientY - r.top) / z + ref.current!.scrollTop }; };   // mouse is in screen pixels, the page in zoomed pixels
  const down = (e: React.PointerEvent) => { if (e.button !== 0 || (e.target as HTMLElement).closest("button,a,select,input,label")) return; const { x, y } = pt(e); drag.current = { x, y, on: false, flip: e.ctrlKey || e.metaKey }; };
  const move = (e: React.PointerEvent) => {
    const d = drag.current; if (!d || !ref.current) return;
    const { x, y } = pt(e);
    if (!d.on) { if (Math.hypot(x - d.x, y - d.y) < 6) return; d.on = true; ref.current.setPointerCapture(e.pointerId); }
    const r = ref.current.getBoundingClientRect();
    if (e.clientY < r.top + 30) ref.current.scrollTop -= 18; else if (e.clientY > r.bottom - 30) ref.current.scrollTop += 18;
    const b = { x1: Math.min(d.x, x), y1: Math.min(d.y, y), x2: Math.max(d.x, x), y2: Math.max(d.y, y) };
    setBand(b);
    const found = new Set<string>();
    ref.current.querySelectorAll<HTMLElement>("[data-path]").forEach((el) => {
      const z = getZoom(), q = el.getBoundingClientRect(), l = (q.left - r.left) / z + ref.current!.scrollLeft, tp = (q.top - r.top) / z + ref.current!.scrollTop;
      if (l < b.x2 && l + q.width / z > b.x1 && tp < b.y2 && tp + q.height / z > b.y1) found.add(el.dataset.path!);
    });
    hotRef.current = found; setHot(found);
  };
  const up = () => {
    const d = drag.current; drag.current = null;
    if (!d?.on) return;
    suppress.current = true; setTimeout(() => { suppress.current = false; }, 0);
    const found = hotRef.current; hotRef.current = new Set(); setHot(new Set()); setBand(null);
    p.setSelected((s) => { const n = new Set(s); found.forEach((x) => { if (d.flip && n.has(x)) n.delete(x); else n.add(x); }); return n; });
  };
  const getDragPayload = (e: React.DragEvent): { fromGid: number; paths: string[] } | null => {
    if (dragData.current) return dragData.current;
    const raw = e.dataTransfer.getData("application/x-clonex-paths");
    if (!raw) return null;
    try { return JSON.parse(raw) as { fromGid: number; paths: string[] }; } catch { return null; }
  };
  const isDraggingPic = (e: React.DragEvent) => !!dragData.current || e.dataTransfer.types.includes("application/x-clonex-paths");
  return (
    <section aria-label="Duplicate groups" className="flex min-h-0 flex-1 flex-col">
      <div ref={setRoot} role="listbox" aria-label="Groups of duplicate pictures" title="Click a picture to select it (click again to unselect) and see it on the left. Arrow keys move between pictures, Space selects it. Drag a box to select several." tabIndex={0} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}
        onDragOver={(e) => {
          if (!rootEl || !isDraggingPic(e)) return;
          const r = rootEl.getBoundingClientRect();
          if (e.clientY < r.top + 80) rootEl.scrollTop -= 18;
          else if (e.clientY > r.bottom - 80) rootEl.scrollTop += 18;
        }}
        onClickCapture={(e) => { if (suppress.current) { e.stopPropagation(); e.preventDefault(); } }} className="relative min-h-0 flex-1 touch-pan-y overflow-auto select-none [overscroll-behavior:contain]">
        <div className="sticky top-0 z-20">
        {pickedPaths.length > 0 && (
          <div role="toolbar" aria-label="Actions for the selected pictures" onPointerDown={(e) => e.stopPropagation()} className="flex flex-wrap items-center gap-2 border-b border-line bg-accent-soft px-6 py-2 text-[13px]">
            <span className="tabular"><b className="font-semibold">{pickedPaths.length.toLocaleString()}</b> selected{pickedGroups > 1 ? ` in ${pickedGroups} groups` : ""}. What do you want to do with them?</span>
            <select name="picked-move" aria-label={folderView ? "Move the selected pictures to a folder" : "Put the selected pictures in a class"} value="" onChange={(e) => { const v = e.target.value; if (!v) return; if (v.startsWith("c:")) p.onPutClass(v.slice(2), new Set(pickedPaths)); else p.onMovePaths(new Set(pickedPaths), v === "new" ? "new" : Number(v)); }}
              className="h-7 max-w-[200px] rounded-sm border border-line bg-card px-2 text-[13px] text-ink">
              <option value="">{folderView ? "Move to folder…" : "Put in class…"}</option>
              {folderView ? <>
                <option value="new">+ New folder…</option>
                {p.mergeTargets.map((x) => <option key={x.id} value={x.id}>{x.rel ?? x.name} · {x.members.length}</option>)}
              </> : targetNames.map((c) => <option key={c} value={`c:${c}`}>{c}</option>)}
            </select>
            {!pickedList.some((g) => g.folder) && <Btn size="sm" variant="secondary" title="These pictures belong to no group: put them in a group called No match (N)" onClick={() => p.onNoMatch(new Set(pickedPaths))}>No match</Btn>}
            {pickedGroups > 1 && !pickedList.some((g) => g.folder) && <Btn size="sm" variant="secondary" title={`Put the selected pictures of these ${pickedGroups} groups into ${pickedList[0].name ?? "the first group"}`} onClick={mergePicked}>Merge {pickedGroups} groups</Btn>}
            <Btn size="sm" variant="secondary" title="Save the names of the selected pictures as a list (CSV) that opens in Excel" onClick={() => p.onDownloadList(pickedPaths)}>Download list</Btn>
            <Btn size="sm" variant="secondary" className="!text-danger" onClick={() => p.onDeleteExtras(pickedPaths)}>Delete…</Btn>
            <Btn size="sm" variant="ghost" title="Unselect everything (Esc)" onClick={() => p.setSelected(() => new Set())}>Clear (Esc)</Btn>
          </div>)}
        </div>
        {!p.groups.length && <p className="px-6 pb-3 text-[13px] text-ink-dim">{p.status === "done" ? "No duplicates found." : p.status === "running" ? "Groups appear here when the scan finishes." : "Groups appear here after a scan."}</p>}
        {p.groups.map((g, gIdx) => {
          const on = g.id === p.activeId, n = g.members.filter((m) => p.selected.has(m.path)).length;
          return (
            <div key={g.id} data-gid={g.id} role="option" aria-selected={on} onClick={(e) => { p.setActiveId(g.id); if (!(e.target as HTMLElement).closest("[data-path],button,select,input,a,label")) tickGroup(g, e); }}   /* a click on the empty part of a group ticks the whole group */
              onDragOver={(e) => { if (isDraggingPic(e)) { e.preventDefault(); e.dataTransfer.dropEffect = "move"; if (dragOverGid !== g.id) setDragOverGid(g.id); } }}
              onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null) && dragOverGid === g.id) setDragOverGid(null); }}
              onDrop={(e) => {
                const payload = getDragPayload(e);
                dragData.current = null; setDragOverGid(null); setDragOverRow(null);
                if (!payload || !payload.paths.length || payload.fromGid === g.id) return;
                e.preventDefault();
                p.onMovePaths(new Set(payload.paths), g.id);
              }}
              className={`scroll-mt-40 cursor-pointer border-b border-line px-6 py-3 ${dragOverGid === g.id ? "ring-2 ring-[var(--color-accent)] bg-card-hi" : on ? "bg-card shadow-[inset_3px_0_0_var(--color-accent)]" : "hover:bg-panel"}`}>
              <div onClick={(e) => { if ((e.target as HTMLElement).closest("button,select,input,a,label")) return; p.setActiveId(g.id); tickGroup(g, e); }}
                title="Click here to add this whole group to your selection. Click again to remove it. Other groups you already picked stay selected."
                className="-mx-2 mb-1 flex flex-nowrap items-center gap-x-2 overflow-x-auto whitespace-nowrap rounded-sm px-2 py-1.5 text-[13px] hover:bg-ink/5">
                <input type="checkbox" name={`pick-group-${g.id}`} aria-label={`Select every picture in ${g.name ?? g.rel ?? `Group ${g.id}`}`} title="Click to select or unselect the whole group. Other groups stay as they are. Press here and drag down or up over other groups to tick many at once."
                  checked={n === g.members.length && n > 0} ref={(el) => { if (el) el.indeterminate = n > 0 && n < g.members.length; }}
                  onPointerDown={(e) => startGroupDrag(g, e)} onClick={(e) => tickGroup(g, e)} onChange={() => { /* handled in onClick, which also knows about Shift and Ctrl */ }} className="size-5 shrink-0 cursor-pointer accent-[var(--color-accent)]" />
                {g.folder ? <><span className="font-semibold text-ink" title={g.folder}>{g.rel}</span><span className="rounded-xs border border-line px-1.5 text-[12px] leading-5 text-ink-dim">Folder</span></> : g.auto ? <><span className="font-semibold text-ink">{g.name}</span><span className="rounded-xs border border-line px-1.5 text-[12px] leading-5 text-ink-dim" title="The app found these pictures. They did not match any other picture at this setting.">Found by the app</span><Btn size="sm" variant="secondary" title="Look for pictures of the same vehicle among everything in this folder, including other groups. You approve or reject each pair." onClick={(e) => { e.stopPropagation(); p.onFindSimilar(); }}>Find similar vehicles</Btn></> : g.name ? <><span className="font-semibold text-ink">{g.name}</span><span className="rounded-xs bg-ink px-1.5 text-[12px] leading-5 text-canvas">Your group</span></> : <>{p.classes.length > 0 ? <select name={`class-${g.id}`} aria-label="Choose the class of this group" title="Choose the class for this whole group" value="" onClick={(e) => e.stopPropagation()} onChange={(e) => { if (e.target.value) p.onClassifyGroup(g.id, e.target.value); }} className="h-8 rounded-sm border border-line bg-card px-2 text-[13px] font-semibold text-ink-dim"><option value="">Choose class…</option>{p.classes.map((c) => <option key={c} value={c}>{c}</option>)}</select> : <span className="tabular font-semibold text-ink">Group {g.id}</span>}<span className={on ? "text-ink" : "text-ink-dim"} title={STAGE_HELP[g.stage]}>{label(g)}</span>{(() => { const sg = p.suggestions.get(g.id); if (!sg) return null; const sure = sg.conf >= 0.5; if (sg.folder) return <Btn size="sm" variant="primary" title={`These pictures are already in a folder called ${sg.cls}, so the app uses that name. Click to save it as the group name${on ? " (A)" : ""}.`} onClick={(e) => { e.stopPropagation(); p.onClassifyGroup(g.id, sg.cls); }}>{sg.cls} · from folder · Accept</Btn>; return <Btn size="sm" variant={sure ? "primary" : "secondary"} title={`The app compared this group with your labelled pictures. It is a guess, not a fact${sg.second ? ` (next best: ${sg.second} ${Math.round(sg.secondConf * 100)}%)` : ""}. Click to accept${on ? " (A)" : ""}.`} onClick={(e) => { e.stopPropagation(); p.onClassifyGroup(g.id, sg.cls); }}>{sure ? "" : "Maybe "}{sg.cls}? {Math.round(sg.conf * 100)}% · Accept</Btn>; })()}</>}
                <span className="tabular text-ink-dim">{g.members.length} pictures{g.hidden ? ` (the first ${g.members.length.toLocaleString()} of ${(g.members.length + g.hidden).toLocaleString()})` : ""}{n > 0 ? ` · ${n} selected` : ""}</span>
                {(() => { const h = g.hint ? p.groups.find((x) => x.id === g.hint) : undefined; const k = h?.members.find((m) => m.path === h.keep) ?? h?.members[0]; return h && k && !g.folder && !g.auto && !h.folder && !h.auto ? <button type="button" title={`These two groups may show the same vehicle (${h.members.length} pictures there). Click to merge this group into it. Nothing merges unless you click.`} onClick={(e) => { e.stopPropagation(); p.onMerge(g.id, h.id); }} className="t-colors inline-flex h-7 items-center gap-1.5 rounded-sm border border-line-strong px-1.5 text-[12px] text-ink hover:bg-card-hi"><Thumb item={asItem(k)} px={128} fit="contain" className="pointer-events-none h-5 w-7 shrink-0" />Maybe the same as this · Merge</button> : null; })()}
                {p.done.has(g.id) && <span className="inline-flex items-center gap-1 rounded-xs bg-ok/15 px-1.5 text-[12px] leading-5 font-medium text-ok"><Check size={11} aria-hidden="true" />Done</span>}
                {on && <span className="ml-auto flex shrink-0 gap-1.5">
                  {!g.folder && !g.auto && g.members.length > 1 && <Btn size="sm" variant="secondary" title="Put two pictures side by side (C)" onClick={(e) => { e.stopPropagation(); p.onCompare(g); }}>Compare</Btn>}
                  <Btn size="sm" variant="secondary" onClick={(e) => { e.stopPropagation(); setGroup(g, "all"); }}>Select all</Btn>
                  {!g.name && !g.folder && p.canDeleteCopies && g.members.length > 1 && <Btn size="sm" variant="secondary" className="!text-danger" title="Send every picture in this group to the Trash except the one you keep. You are asked first." onClick={(e) => { e.stopPropagation(); p.onDeleteExtras(g.members.filter((m) => m.path !== keepOf(g)).map((m) => m.path)); }}>Delete copies…</Btn>}
                  <Btn size="sm" variant="ghost" disabled={n === 0} onClick={(e) => { e.stopPropagation(); setGroup(g, "none"); }}>Clear</Btn>
                  {!g.folder && (
                    <select aria-label={n > 0 ? "Put the selected pictures in a class" : "Put this whole group in a class"} title={n > 0 ? `Put the ${n} selected picture${n > 1 ? "s" : ""} in a class` : "Put every picture of this group in a class. Select some pictures first to move only those."} value=""
                      onChange={(e) => {
                        const v = e.target.value; if (!v) return;
                        const sel = new Set(g.members.filter((m) => p.selected.has(m.path)).map((m) => m.path));
                        if (v === "remove") p.onDelete(g.id);
                        else if (sel.size) p.onPutClass(v.slice(2), sel);
                        else p.onPutClass(v.slice(2), undefined, g.id);
                      }}
                      className="h-7 max-w-[190px] rounded-sm border border-line bg-card px-2 text-[13px] text-ink">
                      <option value="">{n > 0 ? `Merge ${n} selected into…` : "Merge into…"}</option>
                      {targetNames.map((c) => <option key={c} value={`c:${c}`}>{c}</option>)}
                      {g.name && !g.auto && <option value="remove">Remove this group (pictures go back)</option>}
                    </select>)}
                  <Btn size="sm" variant="secondary" icon={<Copy size={13} />} title="Copy the file path of every picture in this group (or of the selected ones), one per line" onClick={(e) => { e.stopPropagation(); const sel = g.members.filter((m) => p.selected.has(m.path)); p.onCopyPaths((sel.length ? sel : g.members).map((m) => m.path)); }}>Copy path</Btn>
                  {p.isUncertain(g) && <>
                    <Btn size="sm" variant="primary" title="These pictures show the same subject: move this group to Same subject" onClick={(e) => { e.stopPropagation(); p.onApprove(g); }}>Same subject ✓</Btn>
                    <Btn size="sm" variant="secondary" title="Not the same: put every picture of this group in No match" onClick={(e) => { e.stopPropagation(); p.onReject(g); }}>Not the same</Btn>
                  </>}
                  <Btn size="sm" variant={p.done.has(g.id) ? "primary" : "secondary"} title="Mark this group as finished (D)" onClick={(e) => { e.stopPropagation(); p.onToggleDone(g.id); }}>{p.done.has(g.id) ? "Done ✓" : "Mark done"}</Btn>
                  {g.name && !g.auto && <>
                    <Btn size="sm" variant="secondary" disabled={n === 0} title="Send the selected pictures back to the groups the scan made" onClick={(e) => { e.stopPropagation(); p.onPutBack(new Set(g.members.filter((m) => p.selected.has(m.path)).map((m) => m.path))); }}>Put selected back</Btn>
                    <Btn size="sm" variant="ghost" onClick={(e) => { e.stopPropagation(); setRenaming(g); }}>Rename</Btn>
                  </>}
                </span>}
              </div>
              <LazyRow root={rootEl} n={g.members.length} px={px} cols={cols} eager={gIdx < 3} render={() => (
                <div className="flex flex-col gap-1.5">
                {rowsOf(g).map((rowMembers, rIdx) => {
                  const rowKey = `${g.id}:${rIdx}`;
                  return (
                  <div key={rIdx}
                    onDragOver={(e) => { if (isDraggingPic(e)) { e.preventDefault(); e.dataTransfer.dropEffect = "move"; if (dragData.current?.fromGid === g.id && dragOverRow !== rowKey) setDragOverRow(rowKey); } }}
                    onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null) && dragOverRow === rowKey) setDragOverRow(null); }}
                    onDrop={(e) => {
                      const payload = getDragPayload(e);
                      if (!payload || !payload.paths.length || payload.fromGid !== g.id) return;
                      e.preventDefault(); e.stopPropagation();
                      dragData.current = null; setDragOverGid(null); setDragOverRow(null);
                      moveToRow(g, payload.paths, rowMembers[rowMembers.length - 1].path);
                    }}
                    className={`flex flex-wrap gap-1.5 w-full rounded-xs ${rIdx > 0 ? "border-t border-line pt-2 mt-0.5" : ""} ${dragOverRow === rowKey ? "ring-2 ring-[var(--color-accent)] bg-accent-soft/40" : ""}`}>
                {rowMembers.map((m) => {
                  const keep = m.path === keepOf(g), mk = hot.has(m.path) ? (drag.current?.flip ? !p.selected.has(m.path) : true) : p.selected.has(m.path);
                  const view = p.preview?.path === m.path;
                  return (
                    <Fragment key={m.path}>
                    <span draggable onPointerDown={(e) => e.stopPropagation()}
                      onDragStart={(e) => {
                        e.stopPropagation();
                        const sel = g.members.filter((x) => p.selected.has(x.path)).map((x) => x.path);
                        const paths = p.selected.has(m.path) && sel.length ? sel : [m.path];
                        dragData.current = { fromGid: g.id, paths };
                        e.dataTransfer.setData("application/x-clonex-paths", JSON.stringify({ fromGid: g.id, paths }));
                        e.dataTransfer.setData("text/plain", paths[0]);
                        e.dataTransfer.effectAllowed = "move";
                      }}
                      onDragEnd={() => { dragData.current = null; setDragOverGid(null); setDragOverRow(null); }}
                      onDragOver={(e) => { if (isDraggingPic(e)) { e.preventDefault(); e.dataTransfer.dropEffect = "move"; } }}
                      onDrop={(e) => {
                        const payload = getDragPayload(e);
                        if (!payload || !payload.paths.length || payload.fromGid !== g.id) return;
                        e.preventDefault(); e.stopPropagation();
                        dragData.current = null; setDragOverGid(null); setDragOverRow(null);
                        moveToRow(g, payload.paths, m.path);
                      }}
                      onContextMenu={(e) => p.onContext(e, m.path)} data-path={m.path} title={`${m.name} · ${dims(m.width, m.height)} · ${bytes(m.size)}`} style={{ width: px, height: px }}
                      onClick={(e) => {
                        e.stopPropagation(); window.getSelection()?.removeAllRanges(); p.setActiveId(g.id);
                        if (e.shiftKey && p.preview?.gid === g.id && p.preview.path !== m.path) {                                    // Shift + click: tick the pictures between the open one and this one
                          const order = inOrder(g, keepOf(g)).map((x) => x.path);
                          const i = order.indexOf(p.preview.path), j = order.indexOf(m.path);
                          if (i >= 0 && j >= 0) { const [lo, hi] = i < j ? [i, j] : [j, i]; p.setSelected((s) => { const n = new Set(s); order.slice(lo, hi + 1).forEach((x) => n.add(x)); return n; }); }
                        } else toggle(m.path);                                                                                       // a click on the picture ticks it, a second click unticks it
                        p.setPreview({ gid: g.id, path: m.path });
                      }}
                      className={`group/t relative shrink-0 cursor-pointer select-none overflow-hidden rounded-xs bg-mat ${view ? "ring-2 ring-focus" : "ring-1 ring-line"} ${mk ? "outline-2 -outline-offset-2 outline-danger" : ""}`}>
                      <Thumb item={asItem(m)} px={px > 440 ? 1024 : px > 220 ? 512 : px > 110 ? 256 : 128} fit="contain" className={`pointer-events-none absolute inset-0 h-full w-full p-0.5 ${mk ? "opacity-50" : ""}`} />
                      <button type="button" aria-label={p.selected.has(m.path) ? `Unselect ${m.name}` : `Select ${m.name}`} aria-pressed={p.selected.has(m.path)} title={p.selected.has(m.path) ? "Unselect this picture" : "Select this picture"}
                        onClick={(e) => { e.stopPropagation(); toggle(m.path); }}
                        className={`absolute top-0.5 left-0.5 grid size-5 place-items-center rounded-xs border text-[13px] leading-none transition-opacity ${p.selected.has(m.path) ? "border-danger bg-danger text-white opacity-100" : "border-line-strong bg-card/90 text-transparent opacity-0 group-hover/t:opacity-100 focus-visible:opacity-100"}`}>✓</button>
                      {keep && !g.name && !g.folder && <span className="absolute bottom-0.5 left-0.5 rounded-xs bg-ink px-1 text-[11px] leading-4 text-canvas"><Star size={9} className="mr-0.5 inline" aria-hidden="true" />Keep</span>}
                    </span></Fragment>);
                })}
                  </div>
                  );
                })}
                </div>
              )} />
            </div>);
        })}
        {band && <div aria-hidden="true" style={{ left: band.x1, top: band.y1, width: band.x2 - band.x1, height: band.y2 - band.y1 }} className="pointer-events-none absolute z-10 border border-ink bg-ink/10" />}
      </div>
      {renaming && <NameDialog title="Rename group" label="Group name" initial={renaming.name} action="Rename" onClose={() => setRenaming(null)} onOk={(v) => p.onRename(renaming.id, v)} />}
    </section>
  );
}
