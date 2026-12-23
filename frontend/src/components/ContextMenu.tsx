import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

export interface MenuItem { label?: string; kbd?: string; onClick?: () => void; disabled?: boolean; danger?: boolean; divider?: boolean; heading?: string }

/** The right-click menu. It sits outside the zoomed page, so it opens exactly under the mouse at any zoom. */
export function ContextMenu(p: { x: number; y: number; items: MenuItem[]; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ x: p.x, y: p.y });
  useLayoutEffect(() => {
    const r = ref.current!.getBoundingClientRect();
    setPos({ x: Math.max(4, Math.min(p.x, window.innerWidth - r.width - 4)), y: Math.max(4, Math.min(p.y, window.innerHeight - r.height - 4)) });
    ref.current!.querySelector<HTMLElement>("button:not(:disabled)")?.focus({ preventScroll: true });
  }, [p.x, p.y]);
  useEffect(() => {
    const down = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) p.onClose(); };
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") { e.stopPropagation(); p.onClose(); return; }
      if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
      e.preventDefault(); e.stopPropagation();
      const bs = [...(ref.current?.querySelectorAll<HTMLElement>("button:not(:disabled)") ?? [])];
      const i = bs.indexOf(document.activeElement as HTMLElement);
      bs[(i + (e.key === "ArrowDown" ? 1 : -1) + bs.length) % bs.length]?.focus();
    };
    const close = () => p.onClose();
    document.addEventListener("mousedown", down, true); document.addEventListener("keydown", key, true);
    window.addEventListener("blur", close); window.addEventListener("resize", close); window.addEventListener("scroll", close, true);
    return () => { document.removeEventListener("mousedown", down, true); document.removeEventListener("keydown", key, true); window.removeEventListener("blur", close); window.removeEventListener("resize", close); window.removeEventListener("scroll", close, true); };
  }, [p]);
  return createPortal(
    <div ref={ref} role="menu" aria-label="Actions" style={{ left: pos.x, top: pos.y }} onContextMenu={(e) => e.preventDefault()}
      className="fixed z-[70] max-h-[75vh] min-w-[230px] overflow-y-auto rounded-md border border-line bg-panel py-1 text-[14px] shadow-[var(--shadow-card)]">
      {p.items.map((it, i) => it.heading ? <div key={i} className="px-3 pb-0.5 pt-1.5 text-[12px] font-medium text-ink-dim">{it.heading}</div> : it.divider ? <div key={i} role="separator" className="my-1 h-px bg-line" /> : (
        <button key={i} type="button" role="menuitem" disabled={it.disabled} onClick={() => { p.onClose(); it.onClick?.(); }}
          className={`t-colors flex h-8 w-full items-center gap-6 px-3 text-left focus:outline-none enabled:hover:bg-card enabled:focus:bg-card disabled:text-ink-faint ${it.danger ? "text-danger" : ""}`}>
          <span className="flex-1">{it.label}</span>{it.kbd && <span className="text-[13px] text-ink-dim">{it.kbd}</span>}
        </button>))}
    </div>, document.body);
}
