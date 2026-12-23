import { ExternalLink, Maximize, Star, ZoomIn, ZoomOut } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { getZoom, wheelFactor } from "../services/zoom";
import type { DupGroup } from "../types";
import { api } from "../services/api";
import { bytes, dims, when } from "../services/format";
import { FileName } from "./FileName";
import { Btn, IconBtn } from "./ui";
import type { Preview } from "./GroupList";

/** Left column, under the Library: a big look at the picture clicked in the centre. Zoom works on the picture only: - / + / wheel, drag to move, double-click for 100%. */
export function PreviewPanel(p: { onMoveOne: (target: number | "new") => void; classes: string[]; onClassOne: (name: string) => void; groups: DupGroup[]; active: DupGroup | null; preview: Preview; keeps: Record<number, string>; setKeep: (gid: number, path: string) => void; selected: Set<string>; setSelected: (f: (s: Set<string>) => Set<string>) => void }) {
  const { active, selected } = p;
  const [scale, setScale] = useState<number | null>(null);          // null = fit to the box; otherwise 1 = 100% (real pixels)
  const [natRaw, setNat] = useState<{ path: string; w: number; h: number } | null>(null), [box, setBox] = useState({ w: 0, h: 0 });
  const boxRef = useRef<HTMLDivElement>(null), anchor = useRef<{ fx: number; fy: number; cx: number; cy: number } | null>(null), drag = useRef<{ x: number; y: number; l: number; t: number } | null>(null);
  const path = active ? (p.preview && p.preview.gid === active.id ? p.preview.path : p.keeps[active.id] ?? active.keep) : null;
  useEffect(() => { setScale(null); }, [path]);
  const nat = natRaw && natRaw.path === path ? natRaw : null;   // only trust the size of the picture on show
  const fitPct = nat && box.w && box.h ? Math.min(box.w / nat.w, box.h / nat.h) : 1;
  const cur = scale ?? fitPct;
  useLayoutEffect(() => {   // after the picture is resized, scroll so the anchored spot is back under the mouse
    const a = anchor.current, el = boxRef.current; anchor.current = null;
    if (!a || !el || !nat) return;
    el.scrollLeft = Math.max(0, a.fx * nat.w * cur - a.cx); el.scrollTop = Math.max(0, a.fy * nat.h * cur - a.cy);
  }, [cur, nat]);
  const zoomBy = useCallback((f: number) => setScale((s) => Math.min(16, Math.max(0.05, (s ?? fitPct) * f))), [fitPct]);
  useEffect(() => {
    const el = boxRef.current; if (!el) return;
    const ro = new ResizeObserver(() => setBox({ w: el.clientWidth, h: el.clientHeight })); ro.observe(el);
    const wheel = (e: WheelEvent) => {   // zoom around the mouse: the spot under the pointer stays under the pointer
      e.preventDefault();
      const img = el.querySelector("img"); if (!img) return;
      const z = getZoom(), r = el.getBoundingClientRect(), q = img.getBoundingClientRect();
      anchor.current = { fx: (e.clientX - q.left) / q.width, fy: (e.clientY - q.top) / q.height, cx: (e.clientX - r.left) / z, cy: (e.clientY - r.top) / z };
      zoomBy(wheelFactor(e));
    };
    el.addEventListener("wheel", wheel, { passive: false });
    return () => { ro.disconnect(); el.removeEventListener("wheel", wheel); };
  });
  const m = active?.members.find((x) => x.path === path);
  if (!active || !m) return <section aria-label="Preview" className="flex min-h-0 flex-1 items-center justify-center border-t border-line p-4 text-center text-[13px] text-ink-dim">Click a picture in the middle to see it here.</section>;
  const keep = (p.keeps[active.id] ?? active.keep) === m.path, mk = selected.has(m.path);
  const toggle = () => p.setSelected((s) => { const n = new Set(s); if (n.has(m.path)) n.delete(m.path); else n.add(m.path); return n; });
  return (
    <section aria-label="Preview" className="flex min-h-0 flex-1 flex-col border-t border-line">
      <div className="flex min-h-10 shrink-0 items-center gap-2 px-4 py-1.5">
        <h3 className="min-w-0 flex-1 truncate text-[14px] font-semibold">{active.name ?? active.rel ?? `Group ${active.id}`}</h3>
        {keep && !active.name && !active.folder && <span title="Suggested keep" aria-label="Suggested keep" className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-ink text-canvas"><Star size={11} aria-hidden="true" /></span>}
        <span className="flex shrink-0 gap-0.5">
          <IconBtn label="Zoom out" onClick={() => zoomBy(0.8)}><ZoomOut size={14} /></IconBtn>
          <button type="button" aria-label="Zoom level: click for 100%" title="Click for 100%" onClick={() => setScale(1)} className="tabular t-colors h-8 min-w-12 rounded-sm px-1 text-center text-[13px] text-ink-dim hover:bg-card hover:text-ink">{Math.round(cur * 100)}%</button>
          <IconBtn label="Zoom in" onClick={() => zoomBy(1.25)}><ZoomIn size={14} /></IconBtn>
          <IconBtn label="Fit to box" onClick={() => setScale(null)}><Maximize size={14} /></IconBtn>
          <a href={api.imageUrl(m.path)} target="_blank" rel="noopener" aria-label={`Open ${m.name} full size in a new tab`} className="t-colors flex h-8 w-8 items-center justify-center rounded-sm text-ink-dim hover:bg-card hover:text-ink"><ExternalLink size={14} aria-hidden="true" /></a>
        </span>
      </div>
      <div ref={boxRef} className={`flex min-h-0 flex-1 bg-mat select-none ${scale === null ? "overflow-hidden" : "cursor-grab overflow-auto"}`}
        onPointerDown={(e) => { if (scale === null || e.button !== 0) return; const el = e.currentTarget; el.setPointerCapture(e.pointerId); drag.current = { x: e.clientX, y: e.clientY, l: el.scrollLeft, t: el.scrollTop }; }}
        onPointerMove={(e) => { const d = drag.current; if (!d) return; const z = getZoom(); e.currentTarget.scrollLeft = d.l - (e.clientX - d.x) / z; e.currentTarget.scrollTop = d.t - (e.clientY - d.y) / z; }}
        onPointerUp={() => { drag.current = null; }} onPointerCancel={() => { drag.current = null; }}
        onDoubleClick={() => setScale((s) => (s === null ? 1 : null))}>
        <img key={m.path} src={api.imageUrl(m.path)} alt={m.name} draggable={false}
          ref={(el) => { if (el && el.complete && el.naturalWidth) setNat((n) => (n && n.path === m.path ? n : { path: m.path, w: el.naturalWidth, h: el.naturalHeight })); }}
          onLoad={(e) => setNat({ path: m.path, w: e.currentTarget.naturalWidth, h: e.currentTarget.naturalHeight })}
          className="m-auto max-w-none shrink-0"
          style={nat ? { width: nat.w * cur, height: nat.h * cur, imageRendering: cur > 3 ? "pixelated" : "auto" } : { maxWidth: "100%", maxHeight: "100%" }} />
      </div>
      <div className="shrink-0 space-y-1.5 border-t border-line px-4 py-2.5 text-[13px]">
        <div title={`${m.dir}/${m.name}`}><FileName name={m.name} className="mono text-[14px] text-ink" /></div>
        <dl className="tabular grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5">
          <dt className="text-ink-dim">Resolution</dt><dd>{dims(m.width, m.height)}</dd>
          <dt className="text-ink-dim">Size</dt><dd>{bytes(m.size)}</dd>
          <dt className="text-ink-dim">Changed</dt><dd>{when(m.mtime_ns)}</dd>
        </dl>
        <select aria-label="Move this picture to a group" value="" onChange={(e) => { const v = e.target.value; if (v.startsWith("class:")) p.onClassOne(v.slice(6)); else if (v) p.onMoveOne(v === "new" ? "new" : Number(v)); }}
          className="t-colors h-8 w-full rounded-sm border border-line bg-canvas px-2 text-[14px]"><option value="">{active.folder ? "Move this picture to a folder…" : "Move this picture to a group…"}</option>
          <option value="new">{active.folder ? "+ New folder…" : "+ New group…"}</option>
          {!active.folder && p.classes.length > 0 && <optgroup label="Put this picture in a class">{p.classes.map((c) => <option key={c} value={`class:${c}`}>{c}</option>)}</optgroup>}
          {p.groups.filter((g) => !!active.folder && g.id !== active.id && !!g.folder).map((g) => <option key={g.id} value={g.id}>{g.rel ?? g.name} · {g.members.length}</option>)}
        </select>
        <div className="flex h-8 items-center gap-2">
          <label className="flex cursor-pointer items-center gap-2 select-none"><input type="checkbox" name="select-preview" checked={mk} onChange={toggle} className="h-4 w-4 accent-[var(--color-ink)]" />Select</label>
          {!keep && !active.name && !active.folder && <Btn size="sm" variant="secondary" className="ml-auto" onClick={() => p.setKeep(active.id, m.path)}>Keep this one</Btn>}
        </div>
      </div>
    </section>
  );
}
