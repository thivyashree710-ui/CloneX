import { Check, Copy, Minus, Square, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { appWindow } from "../services/desktop";
import { LogoMark } from "./Logo";

export interface BarItem { label?: string; kbd?: string; onClick?: () => void; disabled?: boolean; checked?: boolean; divider?: boolean }
export interface BarMenu { label: string; items: BarItem[] }

/** Menu bar (File Edit View Tools Actions Options Help). Click one to open it, then slide across the others. Arrow keys, Enter and Esc work too. */
function MenuBar({ menus }: { menus: BarMenu[] }) {
  const [open, setOpen] = useState<number | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const close = useCallback(() => setOpen(null), []);
  useEffect(() => {
    if (open === null) return;
    const down = (e: MouseEvent) => { if (!root.current?.contains(e.target as Node)) close(); };
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") { e.stopPropagation(); close(); return; }
      if (e.key === "ArrowLeft" || e.key === "ArrowRight") { e.preventDefault(); e.stopPropagation(); setOpen((o) => (o === null ? o : (o + (e.key === "ArrowRight" ? 1 : -1) + menus.length) % menus.length)); return; }
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault(); e.stopPropagation();
        const bs = [...(root.current?.querySelectorAll<HTMLElement>('[role="menu"] button:not(:disabled)') ?? [])], i = bs.indexOf(document.activeElement as HTMLElement);
        bs[(i + (e.key === "ArrowDown" ? 1 : -1) + bs.length) % bs.length]?.focus();
      }
    };
    document.addEventListener("mousedown", down, true); document.addEventListener("keydown", key, true); window.addEventListener("blur", close);
    return () => { document.removeEventListener("mousedown", down, true); document.removeEventListener("keydown", key, true); window.removeEventListener("blur", close); };
  }, [open, close, menus.length]);
  useEffect(() => { if (open !== null) requestAnimationFrame(() => root.current?.querySelector<HTMLElement>('[role="menu"] button:not(:disabled)')?.focus({ preventScroll: true })); }, [open]);
  return (
    <div ref={root} role="menubar" aria-label="Menu" className="flex h-full items-stretch">
      {menus.map((m, i) => (
        <div key={m.label} className="relative flex">
          <button type="button" role="menuitem" aria-haspopup="menu" aria-expanded={open === i}
            onClick={() => setOpen(open === i ? null : i)} onMouseEnter={() => { if (open !== null) setOpen(i); }}
            className={`t-colors px-2.5 text-[13px] ${open === i ? "bg-card-hi text-ink" : "text-ink-dim hover:bg-card hover:text-ink"}`}>{m.label}</button>
          {open === i && (
            <div role="menu" aria-label={m.label} className="anim-fade absolute top-full left-0 z-[80] max-h-[75vh] min-w-[240px] overflow-y-auto rounded-b-md border border-line bg-panel py-1 text-[14px] shadow-[var(--shadow-pop)]">
              {m.items.map((it, k) => it.divider ? <div key={k} role="separator" className="my-1 h-px bg-line" /> : (
                <button key={k} type="button" role="menuitem" disabled={it.disabled} onClick={() => { close(); it.onClick?.(); }}
                  className="t-colors flex h-8 w-full items-center gap-2 pr-4 pl-2 text-left focus:outline-none enabled:hover:bg-card enabled:focus:bg-card disabled:text-ink-faint">
                  <span className="flex w-4 shrink-0 justify-center" aria-hidden="true">{it.checked && <Check size={13} />}</span>
                  <span className="flex-1 whitespace-nowrap">{it.label}</span>{it.kbd && <span className="pl-6 text-[13px] text-ink-dim">{it.kbd}</span>}
                </button>))}
            </div>)}
        </div>))}
    </div>
  );
}

/** The window's own title bar for the desktop app: logo, menus, a drag area, and minimise / maximise / close. */
export function TitleBar({ menus, title }: { menus: BarMenu[]; title?: string }) {
  const w = appWindow();
  const [max, setMax] = useState(false);
  useEffect(() => {
    if (!w) return;
    const sync = () => { w.isMaximized().then(setMax).catch(() => {}); };
    sync(); window.addEventListener("resize", sync); return () => window.removeEventListener("resize", sync);
  }, [w]);
  if (!w) return null;
  const btn = "t-colors flex h-full w-[46px] items-center justify-center text-ink-dim hover:bg-card-hi hover:text-ink";
  return (
    <header className="flex h-9 shrink-0 items-stretch border-b border-line bg-side select-none">
      <div data-tauri-drag-region className="flex items-center gap-2 pr-2 pl-3 text-ink"><LogoMark size={16} /><span data-tauri-drag-region translate="no" className="text-[13px] font-semibold">CloneX <span className="font-normal text-ink-dim">&bull; Duplicate Finder</span></span></div>
      {(() => { try { return localStorage.getItem("dif.menus") === "1"; } catch { return false; } })() && <MenuBar menus={menus} />}
      <div data-tauri-drag-region className="flex min-w-0 flex-1 items-center justify-center px-3 text-[13px] text-ink-dim"><span data-tauri-drag-region className="truncate">{title}</span></div>
      <div className="flex items-stretch">
        <button type="button" aria-label="Minimize" title="Minimize" onClick={() => void w.minimize()} className={btn}><Minus size={15} aria-hidden="true" /></button>
        <button type="button" aria-label={max ? "Restore" : "Maximize"} title={max ? "Restore" : "Maximize"} onClick={() => void w.toggleMaximize()} className={btn}>{max ? <Copy size={13} aria-hidden="true" /> : <Square size={12} aria-hidden="true" />}</button>
        <button type="button" aria-label="Close" title="Close" onClick={() => void w.close()} className={`${btn} hover:!bg-danger hover:!text-white`}><X size={16} aria-hidden="true" /></button>
      </div>
    </header>
  );
}
