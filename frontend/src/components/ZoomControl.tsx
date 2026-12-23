import { Minus, Plus } from "lucide-react";
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { getZoom, setZoom, ZOOM_MAX, ZOOM_MIN, ZOOM_STEP } from "../services/zoom";

/** Zoom the whole page in or out. It floats in the top right corner, outside the zoomed page, so it keeps its size and place at any zoom. Click the percentage to go back to 100%. */
export function ZoomControl() {
  const [z, set] = useState(getZoom());
  useEffect(() => { const h = () => set(getZoom()); window.addEventListener("dif-zoom", h); return () => window.removeEventListener("dif-zoom", h); }, []);
  const btn = "t-colors flex h-6 w-6 items-center justify-center rounded-xs text-ink-dim enabled:hover:bg-card enabled:hover:text-ink disabled:opacity-40";
  return createPortal(
    <div role="group" aria-label="Page zoom" className="fixed bottom-10 right-4 z-[60] flex items-center gap-0.5 rounded-full border border-line bg-panel/95 px-1.5 py-0.5 text-[13px] text-ink shadow-[var(--shadow-card)] backdrop-blur">
      <button type="button" aria-label="Zoom out" title="Zoom out" disabled={z <= ZOOM_MIN} onClick={() => setZoom(z - ZOOM_STEP)} className={btn}><Minus size={14} aria-hidden="true" /></button>
      <button type="button" title="Back to 100%" aria-label={`Zoom ${Math.round(z * 100)} percent. Reset to 100 percent`} onClick={() => setZoom(1)} className="tabular t-colors h-6 min-w-[3.25rem] rounded-xs px-1 text-center hover:bg-card hover:text-ink">{Math.round(z * 100)}%</button>
      <button type="button" aria-label="Zoom in" title="Zoom in" disabled={z >= ZOOM_MAX} onClick={() => setZoom(z + ZOOM_STEP)} className={btn}><Plus size={14} aria-hidden="true" /></button>
    </div>, document.body);
}
