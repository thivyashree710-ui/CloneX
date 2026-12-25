import { ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight, Star, X } from "lucide-react";
import { useEffect, useState } from "react";
import type { DupGroup, DupMember } from "../types";
import { api } from "../services/api";
import { bytes, dims, when } from "../services/format";
import { FileName } from "./FileName";
import { Btn, IconBtn } from "./ui";

/** Pixel difference between two real pictures, worked out in the browser: both are resized to the same small size, then every pixel that
 *  changed by more than a few levels is painted amber over a dimmed copy of the first picture. Nothing here comes from a guess. */
function useDiff(a: string, b: string, on: boolean) {
  const [res, setRes] = useState<{ url: string; pct: number } | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    setRes(null); setFailed(false);
    if (!on) return;
    let dead = false;
    const load = (u: string) => new Promise<HTMLImageElement>((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = no; i.src = u; });
    Promise.all([load(a), load(b)]).then(([x, y]) => {
      if (dead) return;
      const W = Math.min(560, x.naturalWidth), H = Math.max(1, Math.round((W * x.naturalHeight) / x.naturalWidth));
      const read = (im: HTMLImageElement) => { const c = document.createElement("canvas"); c.width = W; c.height = H; const g = c.getContext("2d", { willReadFrequently: true })!; g.drawImage(im, 0, 0, W, H); return g.getImageData(0, 0, W, H).data; };
      const A = read(x), B = read(y), out = new ImageData(W, H);
      let n = 0;
      for (let i = 0; i < A.length; i += 4) {
        const d = (Math.abs(A[i] - B[i]) + Math.abs(A[i + 1] - B[i + 1]) + Math.abs(A[i + 2] - B[i + 2])) / 3;
        const base = (A[i] * 0.3 + A[i + 1] * 0.59 + A[i + 2] * 0.11) * 0.4 + 30;
        if (d > 24) { n++; const k = Math.min(1, d / 110); out.data[i] = base + (255 - base) * k; out.data[i + 1] = base + (150 - base) * k; out.data[i + 2] = base * (1 - k) + 10 * k; }
        else { out.data[i] = out.data[i + 1] = out.data[i + 2] = base; }
        out.data[i + 3] = 255;
      }
      const c = document.createElement("canvas"); c.width = W; c.height = H; c.getContext("2d")!.putImageData(out, 0, 0);
      setRes({ url: c.toDataURL("image/png"), pct: (n / (W * H)) * 100 });
    }).catch(() => { if (!dead) setFailed(true); });
    return () => { dead = true; };
  }, [a, b, on]);
  return { res, failed };
}

function Pane({ m, role, shown, diff, diffBusy, actual }: { m: DupMember; role: "keep" | "other"; shown: boolean; diff: string | null; diffBusy: boolean; actual: boolean }) {
  return (
    <section aria-label={role === "keep" ? "Picture you keep" : "Picture to compare"} className="flex min-h-0 min-w-0 flex-1 flex-col">
      <div className={`relative min-h-0 flex-1 bg-mat ${actual ? "overflow-auto" : ""}`}>
        {shown && diff ? <img src={diff} alt="Pixels that differ between the two pictures" className={actual ? "max-w-none p-3" : "absolute inset-0 h-full w-full object-contain p-3 [image-rendering:auto]"} />
          : <img src={api.imageUrl(m.path)} alt={m.name} draggable={false} className={actual ? "max-w-none p-3" : "absolute inset-0 h-full w-full object-contain p-3"} />}
        {shown && diffBusy && <span role="status" className="absolute inset-x-0 top-3 mx-auto w-fit rounded-xs bg-canvas/90 px-2 py-1 text-[13px] text-ink-dim">Comparing pixels…</span>}
        <span className={`absolute top-3 left-3 inline-flex items-center gap-1 rounded-xs px-1.5 text-[12px] leading-5 font-medium ${role === "keep" ? "bg-ink text-canvas" : "bg-card text-ink-dim ring-1 ring-line"}`}>
          {role === "keep" ? <><Star size={10} aria-hidden="true" />Keeping</> : "Compared"}
        </span>
      </div>
      <dl className="tabular shrink-0 space-y-0.5 border-t border-line bg-panel px-4 py-3 text-[13px]">
        <div title={`${m.dir}/${m.name}`}><FileName name={m.name} className="text-[14px] font-medium text-ink" /></div>
        <div className="grid grid-cols-[5.5rem_1fr] gap-y-0.5">
          <dt className="text-ink-dim">Resolution</dt><dd>{dims(m.width, m.height)}</dd>
          <dt className="text-ink-dim">Size</dt><dd>{bytes(m.size)}</dd>
          <dt className="text-ink-dim">Changed</dt><dd>{when(m.mtime_ns)}</dd>
          <dt className="text-ink-dim">Folder</dt><dd translate="no" className="min-w-0 truncate" title={m.dir}>{m.dir}</dd>
        </div>
      </dl>
    </section>
  );
}

/** Keeper and one other picture side by side. ← → change the other picture, Page Up / Page Down change the group. */
export function CompareDialog(p: {
  group: DupGroup; keepPath: string; otherPath: string; marked: boolean; groupIndex: number; groupCount: number;
  onClose: () => void; onOther: (path: string) => void; onGroup: (delta: number) => void; onKeep: (path: string) => void; onToggleMark: (path: string) => void; onNotSame: (path: string) => void;
}) {
  const { group: g } = p;
  const keep = g.members.find((m) => m.path === p.keepPath) ?? g.members[0];
  const others = g.members.filter((m) => m.path !== keep.path);
  const other = others.find((m) => m.path === p.otherPath) ?? others[0];
  const oi = Math.max(0, others.findIndex((m) => m.path === other?.path));
  const [diffOn, setDiffOn] = useState(false);
  const [actual, setActual] = useState(false);   // false = fit to the window, true = real pixels (scroll to look around)
  const { res, failed } = useDiff(api.imageUrl(keep.path), other ? api.imageUrl(other.path) : "", diffOn && !!other);
  const step = (d: number) => { if (others.length) p.onOther(others[(oi + d + others.length) % others.length].path); };
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const k = e.key.toLowerCase();
      if (e.key === "Escape") p.onClose();
      else if (e.key === "ArrowRight") step(1); else if (e.key === "ArrowLeft") step(-1);
      else if (e.key === "PageDown") p.onGroup(1); else if (e.key === "PageUp") p.onGroup(-1);
      else if (k === "d") setDiffOn((v) => !v);
      else if (k === "z") setActual((v) => !v);
      else if (k === "n" && other) p.onNotSame(other.path);
      else if (k === "k" && other) p.onKeep(other.path);
      else if (k === "x" && other) p.onToggleMark(other.path);
      else return;
      e.preventDefault(); e.stopPropagation();
    };
    document.addEventListener("keydown", h, true); return () => document.removeEventListener("keydown", h, true);
  });   // reads the newest state on every key press
  if (!other) return null;
  const same = !!keep.sha256 && keep.sha256 === other.sha256;
  const facts = [
    same ? "Byte-for-byte identical files" : g.name ? null : g.method === "exact" ? "Exact match" : `Similar, ${Math.round(g.similarity)}% match`,
    keep.width && other.width && (keep.width !== other.width || keep.height !== other.height) ? `This one is ${other.width! * other.height! > keep.width * keep.height! ? "larger" : "smaller"} in pixels` : keep.width ? "Same resolution" : null,
    other.size !== keep.size ? `${bytes(Math.abs(other.size - keep.size))} ${other.size > keep.size ? "bigger" : "smaller"} on disk` : "Same file size",
  ].filter(Boolean) as string[];
  return (
    <div className="anim-fade fixed inset-0 z-50 flex flex-col bg-canvas [overscroll-behavior:contain]" role="dialog" aria-modal="true" aria-label={`Compare pictures in group ${g.id}`}>
      <header style={{ paddingRight: "calc(140px / var(--zoom, 1))" }} className="flex h-14 shrink-0 items-center gap-3 border-b border-line bg-side pl-4">
        <h2 className="text-[16px]">{g.name ?? `Group ${g.id}`}</h2>
        <span className="tabular text-ink-dim">Group {p.groupIndex + 1} of {p.groupCount}</span>
        <span className="mx-1 h-5 w-px bg-line" aria-hidden="true" />
        <IconBtn label="Previous group" kbd="PgUp" disabled={p.groupIndex <= 0} onClick={() => p.onGroup(-1)}><ChevronsLeft size={16} /></IconBtn>
        <IconBtn label="Next group" kbd="PgDn" disabled={p.groupIndex >= p.groupCount - 1} onClick={() => p.onGroup(1)}><ChevronsRight size={16} /></IconBtn>
        <span className="ml-auto flex items-center gap-2">
          <Btn size="sm" variant={actual ? "primary" : "secondary"} aria-pressed={actual} title="Switch between fit to window and real pixels (Z)" onClick={() => setActual((v) => !v)}>{actual ? "Fit to window" : "Real size"}</Btn>
          <Btn size="sm" variant={diffOn ? "primary" : "secondary"} aria-pressed={diffOn} title="Show which pixels differ (D)" onClick={() => setDiffOn((v) => !v)}>Show differences</Btn>
          <IconBtn label="Close" kbd="Esc" onClick={p.onClose}><X size={17} /></IconBtn>
        </span>
      </header>
      <div className="flex min-h-0 flex-1">
        <Pane m={keep} role="keep" shown={false} diff={null} diffBusy={false} actual={actual} />
        <div aria-hidden="true" className="w-px shrink-0 bg-line" />
        <Pane m={other} role="other" shown={diffOn} diff={res?.url ?? null} diffBusy={diffOn && !res && !failed} actual={actual} />
      </div>
      <footer className="flex min-h-14 shrink-0 flex-wrap items-center gap-x-4 gap-y-2 border-t border-line bg-side px-4 py-2">
        <IconBtn label="Previous picture" kbd="←" onClick={() => step(-1)} disabled={others.length < 2}><ChevronLeft size={16} /></IconBtn>
        <span className="tabular text-ink-dim" aria-live="polite">Picture {oi + 1} of {others.length} to compare</span>
        <IconBtn label="Next picture" kbd="→" onClick={() => step(1)} disabled={others.length < 2}><ChevronRight size={16} /></IconBtn>
        <span className="min-w-0 flex-1 truncate text-ink-dim" title={facts.join(" · ")}>
          {facts.join(" · ")}
          {diffOn && res && <span className="ml-3 text-accent-ink">{res.pct < 0.05 ? "No visible pixel differences" : `${res.pct.toFixed(res.pct < 10 ? 1 : 0)}% of pixels differ after resizing`}</span>}
          {diffOn && failed && <span className="ml-3 text-warn">The browser could not read one of the pictures.</span>}
        </span>
        <Btn size="sm" variant="secondary" onClick={() => p.onNotSame(other.path)} title="This picture is not the same: take it out of the group, into No match (N)">Not the same</Btn>
        <Btn size="sm" variant="secondary" onClick={() => p.onKeep(other.path)} title="Make this the picture you keep (K)">Keep this one instead</Btn>
        <Btn size="sm" variant={p.marked ? "primary" : "secondary"} aria-pressed={p.marked} onClick={() => p.onToggleMark(other.path)} title="Select it for removal, then delete from the group list (X)">{p.marked ? "Selected for removal" : "Select for removal"}</Btn>
      </footer>
    </div>
  );
}
