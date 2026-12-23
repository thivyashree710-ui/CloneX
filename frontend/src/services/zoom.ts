/** Whole-page zoom (70% to 160%). Uses the CSS zoom property on the app root, remembered between visits. */
const KEY = "dif.pageZoom";
export const ZOOM_MIN = 0.7, ZOOM_MAX = 1.6, ZOOM_STEP = 0.1;
const clamp = (v: number) => Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, Math.round(v * 100) / 100));
let level = 1;
try { const s = Number(localStorage.getItem(KEY)); if (s) level = clamp(s); } catch { /* private mode */ }

const apply = () => {
  const r = document.getElementById("root"); if (r) r.style.zoom = level === 1 ? "" : String(level);
  document.documentElement.style.setProperty("--zoom", String(level));          // lets the header keep a fixed gap for the floating zoom control
};
export const getZoom = () => level;
export function setZoom(v: number) {
  level = clamp(v); apply();
  try { localStorage.setItem(KEY, String(level)); } catch { /* private mode */ }
  window.dispatchEvent(new Event("dif-zoom"));
}
apply();

/** How much to scale for one wheel event: 1.116 for one mouse notch, smaller for the tiny steps of a touchpad,
 *  and the same on Windows, Linux and Mac (Firefox reports "lines", other browsers "pixels"). Above 1 = zoom in. */
export function wheelFactor(e: { deltaY: number; deltaX: number; deltaMode: number }): number {
  let d = e.deltaY || e.deltaX;
  if (e.deltaMode === 1) d *= 33; else if (e.deltaMode === 2) d *= 400;
  d = Math.max(-150, Math.min(150, d));
  return Math.exp(-d * 0.0011);
}
