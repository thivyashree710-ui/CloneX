import { getZoom, wheelFactor } from "../services/zoom";
import { ChevronLeft, ChevronRight, Maximize, X, ZoomIn, ZoomOut } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../services/api";
import { bytes, dims } from "../services/format";
import type { ImageItem } from "../types";
import { FileName } from "./FileName";
import { IconBtn } from "./ui";

/** Full-resolution viewer: wheel or +/- to zoom, drag to pan, arrows to step through the folder, 0 to fit, Esc to close. */
export function Lightbox({ item, index, total, onClose, onStep }: { item: ImageItem; index: number; total: number; onClose: () => void; onStep: (d: number) => void }) {
  const [scale, setScale] = useState(1), [fit, setFit] = useState(true), [pos, setPos] = useState({ x: 0, y: 0 });
  const drag = useRef<{ x: number; y: number; px: number; py: number } | null>(null);
  const [bad, setBad] = useState(false);
  const reset = useCallback(() => { setFit(true); setScale(1); setPos({ x: 0, y: 0 }); }, []);
  const zoom = useCallback((f: number) => { setFit(false); setScale((s) => Math.min(16, Math.max(0.05, s * f))); }, []);
  useEffect(() => { reset(); setBad(false); }, [item.path, reset]);
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose(); else if (e.key === "ArrowRight") onStep(1); else if (e.key === "ArrowLeft") onStep(-1);
      else if (e.key === "+" || e.key === "=") zoom(1.25); else if (e.key === "-") zoom(0.8); else if (e.key === "0") reset();
    };
    window.addEventListener("keydown", h); return () => window.removeEventListener("keydown", h);
  }, [onClose, onStep, zoom, reset]);
  return (
    <div className="anim-fade fixed inset-0 z-50 flex flex-col bg-canvas [overscroll-behavior:contain]" role="dialog" aria-modal="true" aria-label={`Viewing ${item.name}`}>
      <div style={{ paddingRight: "calc(140px / var(--zoom, 1))" }} className="flex h-12 shrink-0 items-center gap-4 border-b border-line bg-side pl-4">
        <div className="min-w-0 max-w-[42%]"><FileName name={item.name} className="mono text-[14px] font-medium" tail={16} /></div>
        <span className="tabular shrink-0 text-ink-dim">{dims(item.width, item.height)} · {bytes(item.size)} · {item.format ?? item.ext.toUpperCase()}</span>
        <span className="tabular shrink-0 text-ink-dim" aria-live="polite">{(index + 1).toLocaleString()} of {total.toLocaleString()}</span>
        <span className="ml-auto flex items-center gap-0.5">
          <IconBtn label="Zoom out" kbd="-" onClick={() => zoom(0.8)}><ZoomOut size={16} /></IconBtn>
          <span className="tabular w-14 text-center text-ink-dim">{fit ? "Fit" : `${Math.round(scale * 100)}%`}</span>
          <IconBtn label="Zoom in" kbd="+" onClick={() => zoom(1.25)}><ZoomIn size={16} /></IconBtn>
          <IconBtn label="Fit to window" kbd="0" onClick={reset}><Maximize size={16} /></IconBtn>
          <span aria-hidden="true" className="mx-1.5 h-5 w-px bg-line" />
          <IconBtn label="Close viewer" kbd="Esc" onClick={onClose}><X size={17} /></IconBtn>
        </span>
      </div>
      <div className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden select-none"
        onWheel={(e) => zoom(wheelFactor(e))}
        onMouseDown={(e) => { drag.current = { x: e.clientX, y: e.clientY, px: pos.x, py: pos.y }; }}
        onMouseMove={(e) => { if (drag.current && !fit) setPos({ x: drag.current.px + (e.clientX - drag.current.x) / getZoom(), y: drag.current.py + (e.clientY - drag.current.y) / getZoom() }); }}
        onMouseUp={() => { drag.current = null; }} onMouseLeave={() => { drag.current = null; }}>
        {bad ? <p className="text-ink-dim">The browser can’t display this image.</p> :
          <img src={api.imageUrl(item.path)} alt={item.name} width={item.width ?? undefined} height={item.height ?? undefined} draggable={false} onError={() => setBad(true)}
            style={fit ? { maxWidth: "100%", maxHeight: "100%" } : { transform: `translate(${pos.x}px, ${pos.y}px) scale(${scale})`, maxWidth: "none", maxHeight: "none", imageRendering: scale > 3 ? "pixelated" : "auto" }}
            className={fit ? "object-contain" : "cursor-grab"} />}
        <button type="button" aria-label="Previous image" onClick={() => onStep(-1)} className="t-colors absolute left-3 flex h-10 w-10 items-center justify-center rounded-full border border-line bg-panel/90 text-ink-dim hover:bg-card hover:text-ink"><ChevronLeft size={20} aria-hidden="true" /></button>
        <button type="button" aria-label="Next image" onClick={() => onStep(1)} className="t-colors absolute right-3 flex h-10 w-10 items-center justify-center rounded-full border border-line bg-panel/90 text-ink-dim hover:bg-card hover:text-ink"><ChevronRight size={20} aria-hidden="true" /></button>
      </div>
    </div>
  );
}
